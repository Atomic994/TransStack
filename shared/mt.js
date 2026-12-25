export const mtOrigins=Object.freeze({
  google_v2:"https://translation.googleapis.com",
  azure_v3:"https://api.cognitive.microsofttranslator.com",
  deepl_free:"https://api-free.deepl.com",
  deepl_pro:"https://api.deepl.com",
});
export const isMT=protocol=>Object.hasOwn(mtOrigins,protocol);
export const mtCapabilities=Object.freeze({text:true,batch:true,autoDetect:true,context:false,glossary:false,
  prompt:false,structured:false,streaming:false,vision:false,tts:false,asr:false,systemInstruction:false,supportsUsage:false});

export function mtLanguage(protocol,code,source=false){
  if(source && (!code || code==="auto"))return undefined;
  const tag=String(code).toLowerCase();
  const base=tag.split("-")[0];
  if(tag.includes("-") && !/^(zh-(cn|tw|hans|hant|hk)|pt-(pt|br)|en-(us|gb))$/.test(tag))throw Error("mt_language");
  if(!/^(en|fr|de|it|es|ja|ko|nl|pl|ru|pt|zh|ar|bg|cs|da|el|et|fi|hu|id|lt|lv|nb|ro|sk|sl|sv|tr|uk|vi|hi|th|he|yue)(-(cn|tw|hans|hant|br|pt|gb|us|hk))?$/.test(tag))
    throw Error("mt_language");
  if(base==="yue" && protocol!=="azure_v3")throw Error("mt_language");
  const traditional=/^zh-(tw|hant|hk)$/.test(tag);
  if(protocol.startsWith("deepl_")){
    if(["vi","hi","th","he"].includes(base))throw Error("mt_language");
    if(source)return base.toUpperCase();
    if(base==="zh")return traditional?"ZH-HANT":"ZH-HANS";
    if(base==="pt")return tag==="pt-br"?"PT-BR":"PT-PT";
    if(base==="en")return tag==="en-gb"?"EN-GB":"EN-US";
    return base.toUpperCase();
  }
  if(base==="zh")return protocol==="azure_v3"?(traditional?"zh-Hant":"zh-Hans"):(traditional?"zh-TW":"zh-CN");
  if(protocol==="azure_v3" && tag==="pt-pt")return "pt-pt";
  return base;
}

export function mtRequest(provider,texts,from,to){
  const {protocol,baseUrl,apiKey,region}=provider;
  if(!isMT(protocol)||mtOrigins[protocol]!==baseUrl)throw Error("invalid_provider_url");
  if(!apiKey)throw Error("invalid_provider_key");
  const source=mtLanguage(protocol,from,true),target=mtLanguage(protocol,to);
  const headers={"Content-Type":"application/json"};
  let url=baseUrl,body;
  if(protocol==="google_v2"){
    url+="/language/translate/v2";
    headers["X-Goog-Api-Key"]=apiKey;
    body={q:texts,target,source,format:"text"};
  }else if(protocol==="azure_v3"){
    const params=new URLSearchParams({"api-version":"3.0",to:target});
    if(source)params.set("from",source);
    url+="/translate?"+params;
    headers["Ocp-Apim-Subscription-Key"]=apiKey;
    if(region)headers["Ocp-Apim-Subscription-Region"]=region;
    body=texts.map(Text=>({Text}));
  }else{
    url+="/v2/translate";
    headers.Authorization="DeepL-Auth-Key "+apiKey;
    body={text:texts,target_lang:target,source_lang:source};
  }
  body=JSON.stringify(body);
  if(!texts.length || texts.length>50 || texts.some(t=>typeof t!=="string"||!t.trim()) ||
    [...texts.join("")].length>30000 || new TextEncoder().encode(body).length>120000)throw Error("input_too_large");
  return {url,headers,body};
}

export function mtResponse(protocol,payload,count){
  const rows=protocol==="google_v2"?payload?.data?.translations:protocol==="azure_v3"?payload:payload?.translations;
  if(!Array.isArray(rows)||rows.length!==count)throw Error("provider_bad_response");
  return rows.map(row=>{
    const text=protocol==="google_v2"?row?.translatedText:protocol==="azure_v3"?row?.translations?.[0]?.text:row?.text;
    return typeof text==="string" && text.trim() && text.length<=20000?text:null;
  });
}
