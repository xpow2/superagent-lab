const el=id=>document.getElementById(id)
let key,id,stream,seq=0
function note(text){el('note').textContent=text}
async function post(path){
  const res=await fetch(path,{method:'POST',headers:{'X-Lab':'demo'}})
  if(!res.ok)throw Error('请求未通过，请检查本地服务或重新提交。')
  return res.json()
}
function subscribe(){
  stream?.close()
  stream=new EventSource('/events/'+id+'?after='+seq)
  stream.onmessage=e=>{
    const p=JSON.parse(e.data)
    seq=p.seq
    el('state').textContent={queued:'已入队',done:'已完成',stopped:'已停止'}[p.state]
    el('counts').textContent='实际执行 '+p.executions+' 次'
    el('summary').textContent=p.result || (p.state==='stopped'?'任务已停止。':'正在核对选中的邮件…')
    el('stop').disabled=p.state!=='queued'
    if(p.state!=='queued')stream.close()
  }
}
async function submit(fresh){
  if(fresh){stream?.close();seq=0;key=crypto.randomUUID()}
  await post('/session/A')
  const result=await post('/summary?request='+key)
  id=result.id
  for(const button of ['repeat','deny','reconnect'])el(button).disabled=false
  note(result.decision==='duplicate'?'已识别重复请求，沿用原任务。':'已提交给本机队列。')
  subscribe()
}
const actions={
  send:()=>submit(true),repeat:()=>submit(false),
  stop:async()=>{await post('/stop/'+id);subscribe()},
  reconnect:async()=>{await post('/session/A');subscribe();note('已从第 '+seq+' 条进度后继续读取。')},
  deny:async()=>{
    stream?.close()
    await post('/session/B')
    try{
      const res=await fetch('/events/'+id)
      note(res.status===403?'隔离验证通过，账号 B 无权读取该任务。':'未通过隔离检查。')
    }finally{await post('/session/A');subscribe()}
  }
}
for(const [name,action] of Object.entries(actions)){
  el(name).onclick=()=>action().catch(err=>note(err.message))
}
