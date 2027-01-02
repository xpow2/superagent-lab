import {setTimeout as wait} from 'node:timers/promises'
import {registerTool,requireThat} from './agent.js'

// Content generation is bought from SaaS providers, never built here.
// Pixabay finds free stock media. fal.ai runs paid image and video models through one queue API.
// Model ids and inputs follow fal.ai's public docs and may change: override them in .env.content.
export const tiers={
  economy:{label:'经济',image:'fal-ai/flux/schnell',video:'fal-ai/ltx-video'},
  balanced:{label:'均衡',image:'fal-ai/flux/dev',video:'fal-ai/minimax/hailuo-02/standard/text-to-video'},
  performance:{label:'性能',image:'fal-ai/flux-pro/v1.1',video:'fal-ai/kling-video/v2.1/master/text-to-video',videoAspect:true}
}
const sizes={square:'square_hd',portrait:'portrait_16_9',landscape:'landscape_16_9'}
// SiliconFlow (siliconflow.cn) is the fallback: new accounts get free credit.
export const sfTiers={
  economy:{image:'black-forest-labs/FLUX.1-schnell',video:'Wan-AI/Wan2.2-T2V-A14B'},
  balanced:{image:'Kwai-Kolors/Kolors',video:'Wan-AI/Wan2.2-T2V-A14B'},
  performance:{image:'black-forest-labs/FLUX.1-dev',video:'Wan-AI/Wan2.2-T2V-A14B'}
}
const sfSizes={square:'1024x1024',portrait:'768x1024',landscape:'1024x768'}
const sfVideoSizes={'16:9':'1280x720','9:16':'720x1280','1:1':'960x960'}
const SF='https://api.siliconflow.cn/v1/'
const messages={
  CONTENT_KEY:'服务商拒绝了密钥，请检查 .env.content 中的密钥。',
  CONTENT_CREDIT:'服务商账户余额或额度不足。',
  CONTENT_LIMITED:'服务商请求过于频繁，请稍后重新提交。',
  CONTENT_INPUT:'服务商不接受这组参数，请检查模型设置。',
  CONTENT_NETWORK:'无法连接内容服务商，请检查网络。',
  CONTENT_TIMEOUT:'等待生成结果超时。任务可能仍在服务商处运行并计费，请到服务商后台核对，未自动重试。',
  CONTENT_FAILED:'服务商报告生成失败。',
  CONTENT_RESPONSE:'服务商返回的结果不完整。',
  CONTENT_EMPTY:'没有找到符合条件的素材，请换关键词。'
}
export const contentError=e=>messages[e?.code]||'内容生成失败，未自动重试。'

function fail(code){throw Object.assign(new Error(code),{code})}
const https=url=>typeof url==='string'&&/^https:\/\/[^\s"'<>]+$/.test(url)&&URL.canParse(url)
function clip(value,max){return String(value??'').replace(/\s+/g,' ').trim().slice(0,max)}

async function json(request,url,options){
  let response
  try{response=await request(url,{redirect:'error',...options})}
  catch(e){if(options.signal?.aborted)throw e;fail('CONTENT_NETWORK')}
  if(response.ok){
    try{return await response.json()}catch{fail('CONTENT_RESPONSE')}
  }
  await response.body?.cancel().catch(()=>{})
  fail(({400:'CONTENT_INPUT',401:'CONTENT_KEY',402:'CONTENT_CREDIT',403:'CONTENT_KEY',422:'CONTENT_INPUT',429:'CONTENT_LIMITED'})[response.status]||'CONTENT_FAILED')
}

// Only follow queue URLs on fal's own host, so a response cannot redirect the key elsewhere.
function falUrl(url){
  requireThat(https(url)&&new URL(url).hostname==='queue.fal.run','CONTENT_RESPONSE')
  return url
}
async function falQueue({key,request,model,input,signal,timeoutMs,interval}){
  const headers={Authorization:'Key '+key,'Content-Type':'application/json'}
  const started=Date.now()
  const job=await json(request,'https://queue.fal.run/'+model,{method:'POST',headers,body:JSON.stringify(input),signal})
  if(typeof job?.request_id!=='string'||!job.request_id)fail('CONTENT_RESPONSE')
  const status=falUrl(job.status_url),result=falUrl(job.response_url)
  for(;;){
    const state=await json(request,status,{headers,signal})
    if(state?.status==='COMPLETED')break
    if(!['IN_QUEUE','IN_PROGRESS'].includes(state?.status))fail('CONTENT_FAILED')
    if(Date.now()-started>timeoutMs)fail('CONTENT_TIMEOUT')
    await wait(interval,undefined,{signal})
  }
  return {request:job.request_id,output:await json(request,result,{headers,signal}),ms:Date.now()-started}
}

async function sfVideo({key,request,model,input,signal,timeoutMs,interval}){
  const headers={Authorization:'Bearer '+key,'Content-Type':'application/json'}
  const started=Date.now()
  const job=await json(request,SF+'video/submit',{method:'POST',headers,body:JSON.stringify({model,...input}),signal})
  const id=job?.requestId
  if(typeof id!=='string'||!id)fail('CONTENT_RESPONSE')
  for(;;){
    const state=await json(request,SF+'video/status',{method:'POST',headers,body:JSON.stringify({requestId:id}),signal})
    if(state?.status==='Succeed')return {request:id,output:state.results,ms:Date.now()-started}
    if(!['InQueue','InProgress'].includes(state?.status))fail('CONTENT_FAILED')
    if(Date.now()-started>timeoutMs)fail('CONTENT_TIMEOUT')
    await wait(interval,undefined,{signal})
  }
}

function listing(title,lines){return {name:title+'.txt',content:lines.join('\n')+'\n'}}

// Keys come from the server's environment only. They never reach the model, the page or a log.
export function openContent(env={},{request=fetch,interval=4000}={}){
  const tierName=Object.hasOwn(tiers,env.X2_CONTENT_TIER)?env.X2_CONTENT_TIER:'balanced'
  const tier={...tiers[tierName]}
  if(env.X2_FAL_IMAGE_MODEL)tier.image=env.X2_FAL_IMAGE_MODEL
  if(env.X2_FAL_VIDEO_MODEL){tier.video=env.X2_FAL_VIDEO_MODEL;tier.videoAspect=env.X2_FAL_VIDEO_ASPECT==='1'}
  for(const id of [tier.image,tier.video])requireThat(/^[a-z0-9][a-z0-9._/-]{2,120}$/i.test(id),'INVALID_INPUT')
  const pixabay=env.PIXABAY_KEY?.trim()||''
  // fal.ai first, then SiliconFlow. X2_CONTENT_PROVIDER picks one when both keys are set.
  const keys={fal:env.FAL_KEY?.trim()||'',siliconflow:env.SILICONFLOW_KEY?.trim()||''}
  const chosen=keys[env.X2_CONTENT_PROVIDER]?env.X2_CONTENT_PROVIDER:keys.fal?'fal':keys.siliconflow?'siliconflow':''
  const fal=chosen==='fal'?keys.fal:'',sf=chosen==='siliconflow'?keys.siliconflow:''
  const sfTier={...sfTiers[tierName]}
  if(env.X2_SF_IMAGE_MODEL)sfTier.image=env.X2_SF_IMAGE_MODEL
  if(env.X2_SF_VIDEO_MODEL)sfTier.video=env.X2_SF_VIDEO_MODEL
  for(const id of [sfTier.image,sfTier.video])requireThat(/^[a-z0-9][a-z0-9._/-]{2,120}$/i.test(id),'INVALID_INPUT')
  const vendor=fal?'fal.ai':sf?'硅基流动':'演示'
  const who={search:pixabay?'Pixabay':'演示素材',image:vendor,video:vendor}
  return {
    tier:tierName,
    provider:chosen||'demo',
    live:{search:!!pixabay,image:!!chosen,video:!!chosen},
    label:'素材 '+who.search+' · 生成 '+who.image+' · '+tiers[tierName].label+'档',
    detail(kind){
      if(kind==='search')return pixabay?'Pixabay 免费素材库，按关键词检索，不计费。':'演示素材，不联网。'
      if(!chosen)return '演示模式，不联网、不计费。'
      return vendor+' · '+(fal?tier:sfTier)[kind]+' · '+tiers[tierName].label+'档 · 按次计费，以服务商账单为准。'
    },
    async search({query,kind},{signal}={}){
      const q=clip(query,100)
      if(!pixabay){
        return {result:'演示素材 · 未联网\n'+kind+' · '+q+'\n• 示例素材 A（演示）\n• 示例素材 B（演示）\n• 示例素材 C（演示）',
          file:listing('素材清单',['演示素材，未调用 Pixabay。','关键词 '+q,'类型 '+kind])}
      }
      const url=new URL(kind==='video'?'https://pixabay.com/api/videos/':'https://pixabay.com/api/')
      url.search=new URLSearchParams({key:pixabay,q,safesearch:'true',per_page:'5',...(/[\u4e00-\u9fff]/.test(q)&&{lang:'zh'}),...(kind==='photo'&&{image_type:'photo'})})
      const data=await json(request,url,{signal})
      const hits=(Array.isArray(data?.hits)?data.hits:[]).slice(0,5).map(h=>({
        page:h.pageURL,user:clip(h.user,40),tags:clip(h.tags,80),
        url:kind==='video'?(h.videos?.medium?.url||h.videos?.small?.url):(h.largeImageURL||h.webformatURL),
        seconds:kind==='video'?Number(h.duration)||undefined:undefined
      })).filter(h=>https(h.url)&&https(h.page))
      if(!hits.length)fail('CONTENT_EMPTY')
      return {
        result:'Pixabay 找到 '+hits.length+' 条'+(kind==='video'?'视频':'图片')+' · '+q+'\n'+
          hits.map((h,i)=>'• '+(i+1)+'. '+h.tags+' · 作者 '+h.user+(h.seconds?' · '+h.seconds+' 秒':'')).join('\n'),
        file:listing('素材清单',['来源 Pixabay（使用前请核对授权说明）','关键词 '+q,'',
          ...hits.map((h,i)=>(i+1)+'. '+h.tags+' · 作者 '+h.user+'\n   预览 '+h.page+'\n   文件 '+h.url)]),
        media:hits.map(h=>({kind:kind==='video'?'video':'image',url:h.url,page:h.page}))
      }
    },
    async image({prompt,size},{signal}={}){
      const text=clip(prompt,800)
      if(!chosen)return {result:'演示图片 · 未调用服务商\n'+text,file:listing('图片结果',['演示模式，没有生成真实图片。','提示词 '+text])}
      if(sf){
        const started=Date.now()
        const out=await json(request,SF+'images/generations',{method:'POST',signal,
          headers:{Authorization:'Bearer '+sf,'Content-Type':'application/json'},
          body:JSON.stringify({model:sfTier.image,prompt:text,image_size:sfSizes[size],batch_size:1})})
        const url=out?.images?.[0]?.url||out?.data?.[0]?.url
        if(!https(url))fail('CONTENT_RESPONSE')
        const ms=Date.now()-started
        return {result:'图片已生成 · 硅基流动 '+sfTier.image+' · 用时 '+Math.round(ms/1000)+' 秒\n'+text,
          file:listing('图片结果',['服务商 硅基流动','模型 '+sfTier.image,'用时 '+ms+' 毫秒','提示词 '+text,'图片 '+url,'链接为临时地址，请尽快下载保存。']),
          media:[{kind:'image',url}]}
      }
      const {request:id,output,ms}=await falQueue({key:fal,request,model:tier.image,signal,timeoutMs:180000,interval,
        input:{prompt:text,image_size:sizes[size],num_images:1}})
      const url=output?.images?.[0]?.url
      if(!https(url))fail('CONTENT_RESPONSE')
      return {result:'图片已生成 · fal.ai '+tier.image+' · 用时 '+Math.round(ms/1000)+' 秒\n'+text,
        file:listing('图片结果',['服务商 fal.ai','模型 '+tier.image,'请求号 '+id,'用时 '+ms+' 毫秒','提示词 '+text,'图片 '+url]),
        media:[{kind:'image',url}]}
    },
    async video({prompt,aspect},{signal}={}){
      const text=clip(prompt,1200)
      if(!chosen)return {result:'演示视频 · 未调用服务商\n'+text,file:listing('视频结果',['演示模式，没有生成真实视频。','提示词 '+text])}
      if(sf){
        const {request:id,output,ms}=await sfVideo({key:sf,request,model:sfTier.video,signal,timeoutMs:900000,interval:interval*2,
          input:{prompt:text,image_size:sfVideoSizes[aspect]}})
        const url=output?.videos?.[0]?.url
        if(!https(url))fail('CONTENT_RESPONSE')
        return {result:'视频已生成 · 硅基流动 '+sfTier.video+' · 用时 '+Math.round(ms/1000)+' 秒\n'+text,
          file:listing('视频结果',['服务商 硅基流动','模型 '+sfTier.video,'请求号 '+id,'用时 '+ms+' 毫秒','提示词 '+text,'视频 '+url,'链接为临时地址，请尽快下载保存。']),
          media:[{kind:'video',url}]}
      }
      const {request:id,output,ms}=await falQueue({key:fal,request,model:tier.video,signal,timeoutMs:900000,interval:interval*2,
        input:{prompt:text,...(tier.videoAspect&&{aspect_ratio:aspect})}})
      const url=output?.video?.url
      if(!https(url))fail('CONTENT_RESPONSE')
      return {result:'视频已生成 · fal.ai '+tier.video+' · 用时 '+Math.round(ms/1000)+' 秒\n'+text,
        file:listing('视频结果',['服务商 fal.ai','模型 '+tier.video,'请求号 '+id,'用时 '+ms+' 毫秒','提示词 '+text,'视频 '+url]),
        media:[{kind:'video',url}]}
    }
  }
}
export const demoContent=()=>openContent({})

const string={type:'string'}
registerTool({name:'search_assets',label:'检索素材库',policy:'request',external:true,detail:c=>c.detail('search'),
  description:'在免费素材库中按英文关键词检索图片或视频素材，返回预览链接和作者。',
  properties:{query:string,kind:{type:'string',enum:['photo','video']}},
  validate:a=>requireThat(typeof a.query==='string'&&a.query.trim()&&a.query.length<=100&&['photo','video'].includes(a.kind),'BAD_TOOL'),
  execute:(args,{content,signal})=>content.search(args,{signal})
})
registerTool({name:'generate_image',label:'生成图片',policy:'ask',external:true,detail:c=>c.detail('image'),
  description:'调用图片生成服务生成一张海报、配图或主视觉。会计费，需要审批。',
  properties:{prompt:string,size:{type:'string',enum:['square','portrait','landscape']}},
  validate:a=>requireThat(typeof a.prompt==='string'&&a.prompt.trim()&&a.prompt.length<=800&&Object.hasOwn(sizes,a.size),'BAD_TOOL'),
  execute:(args,{content,signal})=>content.image(args,{signal})
})
registerTool({name:'generate_video',label:'生成视频',policy:'ask',external:true,detail:c=>c.detail('video'),
  description:'调用视频生成服务生成一段短视频，需要几分钟。费用较高，需要审批。',
  properties:{prompt:string,aspect:{type:'string',enum:['16:9','9:16','1:1']}},
  validate:a=>requireThat(typeof a.prompt==='string'&&a.prompt.trim()&&a.prompt.length<=1200&&['16:9','9:16','1:1'].includes(a.aspect),'BAD_TOOL'),
  execute:(args,{content,signal})=>content.video(args,{signal})
})
