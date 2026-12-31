import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {A, B, event, loginStates, requireThat,selectMessage} from './contracts.js'
import {connectDeepSeek,model,modelError} from './deepseek.js'
const files=new Map(['index.html','demo.js','style.css','workspace.html','app.js','app.css','scenes.svg','logo.svg'].map(name=>['/'+name,readFileSync(new URL('./web/'+name,import.meta.url))]))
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

export async function serve(lab,port=4173,workspace,modelRequest){
  const states=loginStates(), sessions=new Map()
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
      const path=url.pathname==='/'?(workspace?'/workspace.html':'/index.html'):url.pathname
      if(req.method==='GET' && files.has(path)){
        res.setHeader('Content-Type',types[path.split('.').pop()]+'; charset=utf-8')
        return res.end(files.get(path))
      }
      if(req.method==='POST'){
        requireThat(req.headers.origin==='http://'+host && req.headers['x-lab']==='demo','DENIED')
        if(path==='/session/A'||path==='/session/B'){
          const user=path.endsWith('A')?A:B
          const state=states.issue(user)
          const token=randomUUID()
          sessions.set(token,{user:states.consume(state,user),expires:Date.now()+3600000})
          for(const [id,s] of sessions)if(s.expires<=Date.now())sessions.delete(id)
          res.setHeader('Set-Cookie','lab='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600')
          return json(200,{actor:user.actor})
        }
      }
      const token=req.headers.cookie?.match(/(?:^|; *)lab=([a-f0-9-]+)/)?.[1]
      const session=sessions.get(token)
      requireThat(session && session.expires>Date.now(),'DENIED')
      const {user}=session
      if(workspace && path.startsWith('/workspace/')){
        const action=path.slice('/workspace/'.length)
        requireThat(user===A,'DENIED')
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
      }
      if(req.method==='POST' && path==='/summary'){
        const raw=url.searchParams.get('request')
        requireThat(/^[a-f0-9-]{36}$/.test(raw),'INVALID_INPUT')
        const inputRefs=selectMessage(user,'s1',2)
        const result=await lab.submit(user,{...event,inputRefs,deliveryId:raw,requestId:raw,eventId:raw})
        return json(200,result)
      }
      const match=path.match(/^\/(events|stop)\/([a-f0-9-]{36})$/)
      if(!match)return json(404,{error:'NOT_FOUND'})
      const id=match[2]
      if(req.method==='POST' && match[1]==='stop'){
        await lab.cancel(user,id)
        return json(200,{state:'stopped'})
      }
      requireThat(req.method==='GET' && match[1]==='events','DENIED')
      const thread=url.searchParams.get('thread')||'c1'
      let cursor=Number(req.headers['last-event-id'] ?? url.searchParams.get('after') ?? 0)
      const {task,progress}=await lab.read(user,id,thread)
      if(!Number.isSafeInteger(cursor)||cursor<0||cursor>progress.at(-1).seq)cursor=0
      const events=progress.filter(p=>p.seq>cursor)
      if(!events.length && task.state!=='queued'){res.writeHead(204);return res.end()}
      res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8'})
      res.write('retry: 500\n\n')
      for(const p of events){
        const data={...p,message:task.message,executions:p.state==='done'?task.executions:0,result:p.state==='done'?task.result:null}
        res.write('id: '+p.seq+'\ndata: '+JSON.stringify(data)+'\n\n')
      }
      res.end()
    }catch(err){
      if(['DENIED','INVALID_CALLBACK','NOT_ACTIVE'].includes(err.code))return json(403,{error:err.code})
      if(['INVALID_INPUT','SECRET_INPUT'].includes(err.code))return json(400,{error:err.code})
      if(['NAME_TAKEN','PAUSED','CONFLICT','MODEL_OFFLINE'].includes(err.code))return json(409,{error:err.code})
      console.error(err.message)
      json(500,{error:'LOCAL_ERROR'})
    }
  })
  await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve))
  return server
}
