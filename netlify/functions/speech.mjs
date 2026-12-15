const MODELS = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"];
const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };
function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:JSON_HEADERS})}
async function synthesize(model,text,key){
  const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),24000);
  try{
    const response=await fetch("https://generativelanguage.googleapis.com/v1beta/interactions",{
      method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":key},signal:controller.signal,
      body:JSON.stringify({
        model,
        input:[{type:"user_input",content:[{type:"text",text,annotations:[{type:"speech_metadata",style:"Warm, friendly, natural British English accent. Light, clear mid-range masculine voice, relaxed and conversational, polished and reassuring. Gentle natural inflection and an easy pace. Never robotic, overly deep, or theatrical."}]}]}],
        response_format:{type:"audio"},
        generation_config:{speech_config:[{voice:"Puck"}]}
      })
    });
    const result=await response.json().catch(()=>({}));
    if(!response.ok)return {ok:false,status:response.status};
    const audio=result?.output_audio?.data || result?.steps?.flatMap(step=>Array.isArray(step.content)?step.content:[]).find(part=>part?.type==="audio"&&part.data)?.data;
    if(!audio)return {ok:false,status:502};
    return {ok:true,bytes:Buffer.from(audio,"base64")};
  } finally {clearTimeout(timeout)}
}
export default async (request)=>{
  if(request.method!=="POST")return json({error:"Method not allowed."},405);
  const key=process.env.GEMINI_API_KEY;
  if(!key)return json({error:"Neural voice is not configured on the server. The device voice will be used instead."},503);
  let text;
  try{const body=await request.json();text=typeof body.text==="string"?body.text.trim():""}catch(e){return json({error:"Please send text for speech."},400)}
  if(!text||text.length>1800)return json({error:"Speech text must contain between 1 and 1,800 characters."},400);
  let status=503;
  for(const model of MODELS){
    try{
      const result=await synthesize(model,text,key);
      if(result.ok)return new Response(result.bytes,{status:200,headers:{"Content-Type":"audio/wav","Cache-Control":"no-store","X-Jarvis-Voice":"gemini-3.8-neural"}});
      status=result.status;console.warn("JARVIS TTS model unavailable",JSON.stringify({model,status}));
      if(![400,403,404,429,500,502,503,504].includes(status))break;
    }catch(error){status=error?.name==="AbortError"?504:502;console.warn("JARVIS TTS request failed",JSON.stringify({model,status}));}
  }
  const message=status===429?"Neural voice is temporarily rate-limited. The device voice will be used instead.":status===401||status===403?"The Gemini key does not currently have access to neural speech. The device voice will be used instead.":"Neural speech is temporarily unavailable. The device voice will be used instead.";
  return json({error:message,providerStatus:status},503);
};
