import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {requireThat} from './agent.js'
import {connectDeepSeek,model,modelError} from './deepseek.js'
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
      const client=connection && owner===connection.id ? connection.client : undefined
      if(req.method==='GET' && action==='projects'){
        res.setHeader('X-X2-Model',client?model:'local')
        return json(200,workspace.snapshot())
      }
      const settings=action.match(/^tools\/(\d+)$/)
      if(req.method==='GET'&&settings)return json(200,workspace.tools(Number(settings[1])))
      const artifact=action.match(/^file\/(\d+)\/([a-f0-9-]{1,80})\/([0-4])$/)
      if(req.method==='GET'&&artifact){
        const {name,content}=workspace.file(Number(artifact[1]),artifact[2],Number(artifact[3]))
        res.setHeader('Content-Type',name.endsWith('.csv')?'text/csv; charset=utf-8':'text/plain; charset=utf-8')
        res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(name))
        return res.end(content)
      }
      const media=action.match(/^asset\/(\d+)\/([a-f0-9-]{1,80})\/([0-4])$/)
      if(req.method==='GET'&&media){
        const {name,mime,path}=workspace.asset(Number(media[1]),media[2],Number(media[3]))
        const data=await readFile(path).catch(()=>null)
        requireThat(data,'DENIED')
        res.setHeader('Content-Type',mime)
        res.setHeader('Content-Disposition',"inline; filename*=UTF-8''"+encodeURIComponent(name))
        return res.end(data)
      }
      requireThat(req.method==='POST','DENIED')
      const body=await payload(req)
      requireThat(sessions.get(token)?.expires>Date.now(),'DENIED')
      if(action==='permissions'||action==='decide')requireThat(!connection||client,'DENIED')
      const flags='; Path=/workspace/; HttpOnly; SameSite=Strict'
      if(action==='connect'){
        if(connection)return json(409,{error:'MODEL_BUSY'})
        let run
        try{run=await connectDeepSeek(body.apiKey,modelRequest)}
        catch(e){return json(400,{error:'CONNECT_FAILED',message:modelError(e.code)})}
        if(connection)return json(409,{error:'MODEL_BUSY'})
        requireThat(sessions.get(token)?.expires>Date.now(),'DENIED')
        connection={id:randomUUID(),client:run}
        res.setHeader('Set-Cookie','x2model='+connection.id+flags)
        return json(200,{model})
      }
      if(action==='disconnect'){
        requireThat(client,'DENIED')
        workspace.disconnect()
        connection=undefined
        res.setHeader('Set-Cookie','x2model=; Max-Age=0'+flags)
        return json(200,{model:'local'})
      }
      return json(200,{worker:workspace.change(action,body,client)})
    }catch(err){
      if(err.code==='DENIED')return json(403,{error:err.code})
      if(['INVALID_INPUT','SECRET_INPUT'].includes(err.code))return json(400,{error:err.code})
      if(['NAME_TAKEN','PAUSED','CONFLICT','MODEL_OFFLINE'].includes(err.code))return json(409,{error:err.code})
      console.error(err.message)
      json(500,{error:'LOCAL_ERROR'})
    }
  })
  await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve))
  return server
}
