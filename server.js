import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {checksum,requireThat} from './agent.js'
import {connectModel,modelError} from './deepseek.js'
import {modelProfile} from './providers.js'
const files=new Map(['workspace.html','app.js','app.css','scenes.svg','logo.svg'].map(name=>['/'+name,readFileSync(new URL('./web/'+name,import.meta.url))]))
const types={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml'}

async function payload(req) {
  const chunks=[]
  let size=0
  for await(const part of req){
    size+=part.length
    requireThat(size<=8192,'INVALID_INPUT')
    chunks.push(part)
  }
  let body
  try{body=JSON.parse(Buffer.concat(chunks).toString())}catch{requireThat(false,'INVALID_INPUT')}
  requireThat(body && typeof body==='object' && !Array.isArray(body),'INVALID_INPUT')
  return body
}

export async function serve(workspace,port=4173,modelRequest){
  const sessions=new Map()
  let connection
  const server=createServer(async (req,res)=>{
    const json=(status,obj)=>{
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify(obj))
    }
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
    try{
      const host='127.0.0.1:'+server.address().port
      requireThat(req.headers.host===host && (!req.headers.origin || req.headers.origin==='http://'+host),'DENIED')
      const url=new URL(req.url,'http://'+host)
      const path=['/','/index.html'].includes(url.pathname)?'/workspace.html':url.pathname
      if(req.method==='GET' && files.has(path)){
        res.setHeader('Content-Type',types[path.split('.').pop()]+'; charset=utf-8')
        return res.end(files.get(path))
      }
      if(req.method==='POST'){
        requireThat(req.headers.origin==='http://'+host && req.headers['x-lab']==='demo','DENIED')
        if(path==='/session/A'||path==='/session/B'){
          const actor=path.at(-1)
          const token=randomUUID()
          sessions.set(token,{actor,expires:Date.now()+3600000})
          for(const [id,s] of sessions)if(s.expires<=Date.now())sessions.delete(id)
          res.setHeader('Set-Cookie','lab='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600')
          return json(200,{actor})
        }
      }
      const token=req.headers.cookie?.match(/(?:^|; *)lab=([a-f0-9-]+)/)?.[1]
      const session=sessions.get(token)
      requireThat(session && session.expires>Date.now(),'DENIED')
      if(!path.startsWith('/workspace/'))return json(404,{error:'NOT_FOUND'})
      requireThat(session.actor==='A','DENIED')
      const action=path.slice('/workspace/'.length)
      const owner=req.headers.cookie?.match(/(?:^|; *)x2model=([a-f0-9-]+)/)?.[1]
      const owns=()=>connection&&owner===connection.id
      const routeId=(worker,config)=>checksum(JSON.stringify([worker,config]))
      const getRoute=worker=>{
        const own=workspace.profile(worker)
        const scope=own?worker:0
        const config=own||workspace.profile(0)||{provider:'local',model:'local'}
        const route=routeId(scope,config)
        const connected=owns()&&connection.clients.get(scope)?.route===route
        return {...config,scope,route,connected:!!connected}
      }
      if(req.method==='GET' && action==='projects'){
        const defaults=getRoute(0)
        res.setHeader('X-X2-Model',defaults.connected?defaults.model:'local')
        return json(200,workspace.snapshot().map(p=>({...p,defaults,routing:getRoute(p.worker)})))
      }
      const memory=action.match(/^memory\/(\d+)$/)
      if(req.method==='GET'&&memory){
        requireThat(!connection||owns(),'DENIED')
        return json(200,workspace.listMemory(Number(memory[1])))
      }
      const settings=action.match(/^tools\/(\d+)$/)
      if(req.method==='GET'&&settings)return json(200,workspace.tools(Number(settings[1])))
      const rejected=action.match(/^rejections\/(\d+)\/([a-f0-9-]{1,80})$/)
      if(req.method==='GET'&&rejected)return json(200,workspace.rejectedSummaries(Number(rejected[1]),rejected[2]))
      const failures=action.match(/^arbitration-failures\/(\d+)\/([a-f0-9-]{1,80})$/)
      if(req.method==='GET'&&failures)return json(200,workspace.arbitrationFailures(Number(failures[1]),failures[2]))
      const artifact=action.match(/^file\/(\d+)\/([a-f0-9-]{1,80})\/(\d{1,2})$/)
      if(req.method==='GET'&&artifact){
        const {name,content}=workspace.file(Number(artifact[1]),artifact[2],Number(artifact[3]))
        res.setHeader('Content-Type',name.endsWith('.csv')?'text/csv; charset=utf-8':'text/plain; charset=utf-8')
        res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(name))
        return res.end(content)
      }
      requireThat(req.method==='POST','DENIED')
      const body=await payload(req)
      requireThat(sessions.get(token)?.expires>Date.now(),'DENIED')
      if(['permissions','decide','supply','amend','clear','compare','memory-save','memory-confirm','memory-delete'].includes(action)||
        action==='task'&&body.memoryMode==='project')requireThat(!connection||owns(),'DENIED')
      const flags='; Path=/workspace/; HttpOnly; SameSite=Strict'
      if(action==='connect'||action==='disconnect'){
        const worker=body.worker??0
        const previous=getRoute(worker)
        requireThat(body.previous===undefined||body.previous===previous.route,'CONFLICT')
        if(connection&&(!owns()||action==='connect'&&body.worker===undefined))return json(409,{error:'MODEL_BUSY'})
        const before=connection
        if(action==='connect'){
          let config,run
          try{
            config=modelProfile(body)
            if(config&&config.provider!=='local')run=await connectModel(body,modelRequest)
          }catch(e){return json(400,{error:'CONNECT_FAILED',message:modelError(e.code)})}
          requireThat(config||worker!==0,'INVALID_INPUT')
          requireThat(sessions.get(token)?.expires>Date.now(),'DENIED')
          requireThat(before===connection&&getRoute(worker).route===previous.route,'CONFLICT')
          workspace.setProfile(worker,config)
          if(run){
            connection??={id:randomUUID(),clients:new Map()}
            run.route=routeId(worker,config)
            connection.clients.set(worker,run)
            res.setHeader('Set-Cookie','x2model='+connection.id+flags)
          }else connection?.clients.delete(worker)
        }else{
          const run=connection?.clients.get(worker)
          requireThat(owns()&&run,'DENIED')
          workspace.disconnect(run)
          connection.clients.delete(worker)
        }
        if(connection&&!connection.clients.size){
          connection=undefined
          res.setHeader('Set-Cookie','x2model=; Max-Age=0'+flags)
        }
        const {model,route}=getRoute(worker)
        if(body.worker!==undefined)return json(200,{model,route})
        return json(200,{model:action==='disconnect'?'local':model})
      }
      let client
      if(['task','drill','resume','compare','decide','supply','amend'].includes(action)){
        const route=getRoute(body.worker)
        if(route.connected)client=connection.clients.get(route.scope)
        if(['task','drill','resume','compare'].includes(action)){
          if(action==='resume'&&body.model==='local')client=undefined
          else{
            requireThat((body.model??'local')===route.model&&(route.provider==='local'||client),'MODEL_OFFLINE')
            // Older clients can only select the original DeepSeek or local default.
            requireThat(body.route===route.route||body.route===undefined&&!route.scope&&
              (route.provider==='local'||route.provider==='deepseek'),'CONFLICT')
          }
        }
      }
      return json(200,{worker:workspace.change(action,body,client)})
    }catch(err){
      if(err.code==='DENIED')return json(403,{error:err.code})
      if(['INVALID_INPUT','SECRET_INPUT','RESTART_ISOLATED'].includes(err.code))return json(400,{error:err.code})
      if(['NAME_TAKEN','PAUSED','CONFLICT','MODEL_OFFLINE','MODEL_ACTIVE'].includes(err.code))return json(409,{error:err.code})
      console.error(err.message)
      json(500,{error:'LOCAL_ERROR'})
    }
  })
  await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve))
  return server
}
