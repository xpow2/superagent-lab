import {existsSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {parseEnv} from 'node:util'
import {setTimeout as wait} from 'node:timers/promises'
import {serve} from './server.js'

if(process.env.NODE_ENV==='production')throw Error('仅供本机演示使用')
const local=join(import.meta.dirname,'.local')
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
    if(readFileSync(marker,'utf8')!=='0')throw Error('服务未正常停止，请检查启动窗口。')
  }
  console.log('工作台已停止。')
}else if(command==='status'){
  console.log(serverPid()?'工作台运行中 http://127.0.0.1:4173':'工作台已停止。')
}else if(command==='start'){
  if(serverPid()){
    console.log('工作台已在运行 http://127.0.0.1:4173')
    process.exit(0)
  }
  if(!existsSync(join(import.meta.dirname,'ds-core/src/app/store.ts')))
    throw Error('请先运行 git submodule update --init 和 npm ci')
  const {openWorkspace}=await import('./workspace.js')
  if(!existsSync(local)){
    mkdirSync(local,{mode:0o700})
    if(process.platform==='win32'){
      const sid=execFileSync('whoami.exe',['/user','/fo','csv','/nh'],{encoding:'utf8',windowsHide:true}).match(/S-1-[0-9-]+/)[0]
      execFileSync('icacls.exe',[local,'/inheritance:r','/grant:r','*'+sid+':(OI)(CI)F','*S-1-5-18:(OI)(CI)F'],{windowsHide:true})
    }
  }
  const {openMailbox}=await import('./mail.js')
  const settings=join(import.meta.dirname,'.env.mail')
  const mailbox=await openMailbox(existsSync(settings)?parseEnv(readFileSync(settings,'utf8')):{},join(local,'mail'))
  const workspace=openWorkspace(join(local,'projects.sqlite'),{mailbox})
  let server,timer
  try{
    server=await serve(workspace)
    writeFileSync(marker,String(process.pid))
    console.log('邮箱 '+mailbox.label+' · '+mailbox.account+(mailbox.project?' · 仅限项目「'+mailbox.project+'」':''))
    console.log('x² SuperAgent http://127.0.0.1:4173  |  Ctrl+C 结束演示')
    const shutdown=()=>{clearInterval(timer);server.close()}
    timer=setInterval(()=>{
      try{
        if(readFileSync(marker,'utf8')==='stop')return shutdown()
        workspace.tick()
      }catch(e){console.error('DS Core:',e.message)}
    },800)
    process.once('SIGINT',shutdown)
    process.once('SIGTERM',shutdown)
    await new Promise(resolve=>server.once('close',resolve))
  }finally{
    clearInterval(timer)
    workspace.close()
    if(server)writeFileSync(marker,'0')
  }
}else throw Error('unknown command')
