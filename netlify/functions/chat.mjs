const MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
const TRANSIENT_STATUSES = new Set([429, 500, 502, 503, 504]);
const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function retryDelay(response, attempt) {
  const retryAfter = response?.headers?.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    const dateDelay = Number.isNaN(seconds) ? Date.parse(retryAfter) - Date.now() : seconds * 1000;
    if (Number.isFinite(dateDelay) && dateDelay > 0) return Math.min(dateDelay, 900);
  }
  return Math.min(250 * (2 ** attempt) + Math.floor(Math.random() * 180), 850);
}

async function requestModel(model, contents, apiKey) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: "You are JARVIS, a capable personal AI assistant. Address the user as Sir naturally, but not in every sentence. Be calm, precise, helpful, honest, and concise. Do not claim to control devices, access accounts, see the camera, browse live information, or remember things unless those capabilities are actually provided. Ask before consequential external actions. The user is a teenager; keep responses age-appropriate and safe." }] },
        contents,
        generationConfig: { temperature: 0.7, maxOutputTokens: 900 }
      })
    });
    const result = await response.json().catch(() => ({}));
    return { response, result, model };
  } finally {
    clearTimeout(timeout);
  }
}

export default async (request) => {
  if (request.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return json({ error: "JARVIS's AI connection is not configured on the server. Please check the secure Netlify key setting." }, 503);
  }

  let contents;
  try {
    const body = await request.json();
    if (!Array.isArray(body.history) || body.history.length === 0 || body.history.length > 12) {
      return json({ error: "Please send a valid message." }, 400);
    }
    contents = body.history.map((item) => {
      if (!item || !["user", "model"].includes(item.role) || typeof item.text !== "string" || item.text.length > 3000) {
        throw new Error("Invalid chat history.");
      }
      return { role: item.role, parts: [{ text: item.text }] };
    });
  } catch (error) {
    return json({ error: error.message === "Invalid chat history." ? error.message : "Please send a valid message." }, 400);
  }

  let lastStatus = 503;
  let lastModel = MODELS[0];
  for (let modelIndex = 0; modelIndex < MODELS.length; modelIndex++) {
    const model = MODELS[modelIndex];
    const attempts = modelIndex === 0 ? 2 : 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const { response, result } = await requestModel(model, contents, apiKey);
        if (response.ok) {
          const answer = result?.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim();
          if (answer) {
            console.info("JARVIS Gemini request succeeded", JSON.stringify({ model, status: response.status }));
            return json({ text: answer, model });
          }
          lastStatus = 502;
          break;
        }

        lastStatus = response.status;
        lastModel = model;
        console.warn("JARVIS Gemini request failed", JSON.stringify({ model, status: response.status }));

        if (!TRANSIENT_STATUSES.has(response.status)) {
          const status = response.status === 400 ? 400 : response.status === 401 || response.status === 403 ? 502 : 502;
          const message = response.status === 401 || response.status === 403
            ? "JARVIS's AI service rejected the server credentials. Please check the Gemini key in Netlify."
            : response.status === 400
              ? "JARVIS couldn't understand that request. Please try rephrasing it."
              : "JARVIS's AI service returned an error. Please try again shortly.";
          return json({ error: message, diagnostic: { providerStatus: response.status } }, status);
        }

        if (attempt + 1 < attempts) {
          await new Promise((resolve) => setTimeout(resolve, retryDelay(response, attempt)));
        }
      } catch (error) {
        lastStatus = error?.name === "AbortError" ? 504 : 502;
        lastModel = model;
        console.warn("JARVIS Gemini request exception", JSON.stringify({ model, status: lastStatus }));
        if (attempt + 1 < attempts) {
          await new Promise((resolve) => setTimeout(resolve, 350 + Math.floor(Math.random() * 150)));
        }
      }
    }
  }

  console.warn("JARVIS Gemini fallback exhausted", JSON.stringify({ model: lastModel, status: lastStatus }));
  return json({
    error: "JARVIS's primary AI service is temporarily busy, and the backup model could not respond. Please try again in a moment.",
    diagnostic: { providerStatus: lastStatus }
  }, 503);
};
