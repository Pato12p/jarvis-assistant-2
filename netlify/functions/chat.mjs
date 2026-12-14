export default async (request) => {
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed." }), { status: 405, headers: { "Content-Type": "application/json", "Allow": "POST" } });
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return new Response(JSON.stringify({ error: "The Gemini key is not available to the server. Check the Netlify environment variable and redeploy." }), { status: 503, headers: { "Content-Type": "application/json" } });
  }
  try {
    const body = await request.json();
    if (!Array.isArray(body.history) || body.history.length === 0 || body.history.length > 12) {
      return new Response(JSON.stringify({ error: "Please send a valid message." }), { status: 400, headers: { "Content-Type": "application/json" } });
    }
    const contents = body.history.map((item) => {
      if (!item || !["user", "model"].includes(item.role) || typeof item.text !== "string" || item.text.length > 3000) throw new Error("Invalid chat history.");
      return { role: item.role, parts: [{ text: item.text }] };
    });
    const upstream = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: "You are JARVIS, a capable personal AI assistant. Address the user as Sir naturally, but not in every sentence. Be calm, precise, helpful, honest, and concise. Do not claim to control devices, access accounts, see the camera, browse live information, or remember things unless those capabilities are actually provided. Ask before consequential external actions. The user is a teenager; keep responses age-appropriate and safe." }] },
        contents,
        generationConfig: { temperature: 0.7, maxOutputTokens: 900 }
      })
    });
    const result = await upstream.json();
    if (!upstream.ok) {
      const message = result?.error?.message || "Gemini could not complete the request.";
      const status = upstream.status === 429 ? 429 : 502;
      return new Response(JSON.stringify({ error: message }), { status, headers: { "Content-Type": "application/json" } });
    }
    const text = result?.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim();
    if (!text) return new Response(JSON.stringify({ error: "Gemini returned no text. Please try again." }), { status: 502, headers: { "Content-Type": "application/json" } });
    return new Response(JSON.stringify({ text }), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message === "Invalid chat history." ? error.message : "JARVIS could not process that request." }), { status: 400, headers: { "Content-Type": "application/json" } });
  }
};
