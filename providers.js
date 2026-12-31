import {lookup} from 'node:dns'
import {request} from 'node:https'
import {BlockList,isIP} from 'node:net'
import {requireThat} from './agent.js'

export const model='deepseek-flash'
export function modelProfile({provider='deepseek',model:id,baseUrl,apiKey}){
  if(provider==='inherit')return null
  if(provider==='local')return {provider,model:'local'}
  if(provider==='deepseek'){
    baseUrl='https://api.deepseek.com'
    id??=model
  }else if(provider==='openai')baseUrl='https://api.openai.com/v1'
  else{
    requireThat(['qwen','compatible'].includes(provider),'INVALID_INPUT')
    requireThat(typeof baseUrl==='string'&&baseUrl.length<=256&&
      /^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[a-z0-9._~-]+)*\/?$/i.test(baseUrl)&&URL.canParse(baseUrl),'INVALID_ENDPOINT')
    const url=new URL(baseUrl)
    requireThat(url.hostname.includes('.')&&!isIP(url.hostname)&&!url.hostname.endsWith('.localhost'),'INVALID_ENDPOINT')
    baseUrl=url.href.replace(/\/$/,'')
    if(provider==='qwen')requireThat(/^https:\/\/(?:dashscope(?:-intl|-us)?|[a-z0-9-]+\.(?:cn-beijing|cn-hongkong|ap-southeast-1|us-east-1|ap-northeast-1|eu-central-1)\.maas)\.aliyuncs\.com\/compatible-mode\/v1$/.test(baseUrl),'INVALID_ENDPOINT')
  }
  requireThat(typeof id==='string'&&/^[a-z0-9][a-z0-9_./:-]{0,127}$/i.test(id)&&id!=='local','INVALID_MODEL')
  requireThat(!/sk-[a-z0-9_-]{10,}/i.test(id+baseUrl)&&
    !(typeof apiKey==='string'&&apiKey.trim()&&(id+baseUrl).includes(apiKey.trim())),'SECRET_INPUT')
  return {provider,model:id,baseUrl}
}

// Resolve at socket creation so a custom host cannot switch to an internal IP after validation.
const blocked=new BlockList()
for(const [ip,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
  ['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],
  ['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]])
  blocked.addSubnet(ip,bits)

export function compatibleRequest(url,{headers,method,body,signal}){
  return new Promise((resolve,reject)=>{
    const req=request(url,{headers,method,signal,agent:false,family:4,
      lookup(host,_,done){
        lookup(host,4,(error,ip)=>{
          if(error||blocked.check(ip))return done(error||new Error('INVALID_ENDPOINT'))
          done(null,ip,4)
        })
      }
    },res=>{
      if(res.statusCode!==200){
        res.destroy()
        return resolve({ok:false,status:res.statusCode})
      }
      const chunks=[]
      let size=0
      res.on('error',reject)
      res.on('data',chunk=>{
        size+=chunk.length
        if(size>4*1024*1024)return res.destroy(new Error('INVALID_RESPONSE'))
        chunks.push(chunk)
      })
      res.on('end',()=>resolve({ok:true,json:()=>JSON.parse(Buffer.concat(chunks).toString())}))
    })
    req.on('error',reject)
    req.end(body)
  })
}
