import {backup, running, stop, admin, local} from './db.js'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {open} from './lab.js'
import {event,A} from './contracts.js'
import {serve} from './server.js'

const command=process.argv[2]
const marker=join(local,'server.pid')
function serverPid(){
  if(!existsSync(marker))return 0
  const pid=Number(readFileSync(marker,'utf8'))
  if(!Number.isSafeInteger(pid)||pid<1)return 0
  try{process.kill(pid,0);return pid}catch{return 0}
}
if(command==='stop'){
  if(serverPid()){
    writeFileSync(marker,'stop')
    for(let i=0;i<50 && readFileSync(marker,'utf8')==='stop';i++)await wait(100)
    if(readFileSync(marker,'utf8')!=='0')throw Error('请先关闭正在使用的演示窗口。')
  }
  stop()
  console.log('本机实验库已关闭。')
}else if(command==='backup'){
  if(serverPid())throw Error('演示正在运行。请先执行 npm run stop 和 npm run setup。')
  await backup()
}else if(command==='status'){
  if(!running())console.log('数据库已停止。执行 npm start 可重新启动。')
  else console.log(await admin('superagent_lab',async c=>(await c.query("select current_setting('server_version') as postgres, inet_server_addr() as host,inet_server_port() as port,count(*) as tasks from lab.task")).rows[0]))
}else if(['setup','demo','start'].includes(command)){
  if(command==='start' && serverPid()){
    console.log('本机演示正在运行  http://127.0.0.1:4173')
    process.exit(0)
  }
  const lab=await open()
  let workspace
  let ownsServer=false
  try{
    if(command==='setup')console.log('已就绪：PostgreSQL 16 · pg-boss · 模拟账号 A 和 B')
    if(command==='demo'){
      const r=await lab.submit(A,event)
      while(await lab.workOnce()){}
      console.log(JSON.stringify(await lab.read(A,r.id,'c1'),null,2))
    }
    if(command==='start'){
      const {openWorkspace}=await import('./workspace.js')
      workspace=openWorkspace(join(local,'projects.sqlite'))
      const server=await serve(lab,4173,workspace)
      const workTimer=setInterval(()=>{
        try{workspace.tick()}catch(e){console.error('DS Core:',e.message)}
      },800)
      writeFileSync(marker,String(process.pid))
      ownsServer=true
      console.log('SuperAgent 本机演示  http://127.0.0.1:4173  |  Ctrl+C 结束演示')
      let active=false
      const shutdown=()=>{clearInterval(workTimer);clearInterval(timer);server.close()}
      const timer=setInterval(async()=>{
        if(active)return
        if(readFileSync(marker,'utf8')==='stop')return shutdown()
        active=true
        try{await lab.workOnce()}catch(e){console.error(e.message)}
        finally{active=false}
      },1200)
      await new Promise(resolve=>{
        server.once('close',resolve)
        process.once('SIGINT',shutdown)
        process.once('SIGTERM',shutdown)
      })
    }
  }finally{
    workspace?.close()
    await lab.close()
    if(ownsServer)writeFileSync(marker,'0')
  }
}else throw Error('unknown command')
