import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,rmdirSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {openWorkspace} from '../workspace.js'
import {serve} from '../server.js'

function database(t){
  const dir=mkdtempSync(join(tmpdir(),'x2-test-'))
  const file=join(dir,'project.sqlite')
  const open=()=>openWorkspace(file)
  let db=open()
  t.after(()=>{db.close();unlinkSync(file);rmdirSync(dir)})
  return {db,file,reopen(){db.close();return db=open()}}
}

test('一个项目固定绑定一个 Worker，重启保留暂停状态、派工和独立队列',t=>{
  const fixture=database(t)
  let ws=fixture.db
  const worker=ws.change('create',{name:'第四个项目'})
  assert.deepEqual(ws.snapshot().map(p=>p.worker),[1,2,3,worker])
  assert.throws(()=>ws.change('create',{name:' 第四个项目 '}),/NAME_TAKEN/)
  const job={worker,text:'总结邮件：测试一。',request:randomUUID()}
  ws.change('task',job)
  ws.change('task',job)
  assert.throws(()=>ws.change('task',{...job,text:'改过'}),/CONFLICT/)
  ws.change('task',{...job,worker:1,text:'生成一份项目周报'})
  ws.change('task',{...job,request:randomUUID(),text:'项目进度'})
  const tasks=()=>ws.snapshot().at(-1).tasks
  const [second,first]=tasks()
  assert.equal(tasks().length,2)
  assert.ok(first.id && first.assignment)
  assert.throws(()=>ws.change('stop',{id:first.id,worker:1}),/DENIED/)
  ws.tick()
  assert.deepEqual(tasks().map(job=>job.state),['pending','running'])
  ws.change('pause',{worker,paused:true})
  assert.throws(()=>ws.change('task',{...job,request:randomUUID()}),/PAUSED/)
  const before=ws.snapshot()
  ws=fixture.reopen()
  assert.deepEqual(ws.snapshot(),before)
  for(let i=0;i<4;i++)ws.tick()
  assert.equal(ws.snapshot()[0].tasks[0].state,'completed')
  assert.doesNotMatch(ws.snapshot()[0].tasks[0].report,/测试一/)
  assert.deepEqual(tasks(),before.at(-1).tasks)
  ws.change('pause',{worker,paused:false})
  for(let i=0;i<4;i++)ws.tick()
  assert.equal(tasks()[1].state,'completed')
  assert.match(tasks()[1].report,/测试一/)
  ws.change('stop',{worker,id:second.id})
  ws.tick()
  assert.equal(tasks()[0].state,'stopped')
})

test('工作台只允许本机演示账号 A 操作，首页和旧书签都进入工作台',async t=>{
  const ws=database(t).db
  const server=await serve(ws,0)
  t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port
  const post=(path,body,cookie='')=>fetch(origin+path,{method:'POST',headers:{origin,cookie,'x-lab':'demo'},body})
  const login=async id=>(await post('/session/'+id)).headers.get('set-cookie').split(';')[0]
  const home=await (await fetch(origin)).text()
  assert.match(home,/x² SuperAgent/)
  assert.match(home,/工具与权限/)
  assert.doesNotMatch(home,/查信演示|demo\.js/)
  assert.equal(await (await fetch(origin+'/index.html')).text(),home)
  const a=await login('A'),b=await login('B')
  assert.equal((await post('/summary','{}',a)).status,404)
  assert.equal((await fetch(origin+'/demo.js',{headers:{cookie:a}})).status,404)
  const list=cookie=>fetch(origin+'/workspace/projects',{headers:{cookie}})
  assert.equal((await list('')).status,403)
  assert.equal((await list(b)).status,403)
  const tools=cookie=>fetch(origin+'/workspace/tools/1',{headers:{cookie}})
  assert.equal((await tools(b)).status,403)
  assert.deepEqual(await (await tools(a)).json(),ws.tools(1))
  const modes=JSON.stringify(policies(ws,{read_mail:'ask'}))
  assert.equal((await post('/workspace/permissions',modes,b)).status,403)
  assert.equal((await post('/workspace/decide','{}',b)).status,403)
  assert.equal((await post('/workspace/permissions',modes,a)).status,200)
  assert.equal((await (await tools(a)).json()).find(t=>t.name==='read_mail').mode,'ask')
  const create='/workspace/create',data=JSON.stringify({name:'试点'})
  assert.equal((await post(create,data,b)).status,403)
  assert.equal((await post(create,'{',a)).status,400)
  assert.equal((await post(create,' '.repeat(8200)+data,a)).status,400)
  assert.deepEqual(await (await post(create,data,a)).json(),{worker:4})
  assert.equal((await post(create,data,a)).status,409)
  assert.equal((await (await list(a)).json()).length,4)
})

test('模型密钥仅用于官方接口，限制到连接浏览器，任务上下文按项目隔离',async t=>{
  const ws=database(t).db
  const secret='mock-token-for-testing'
  const calls=[]
  const server=await serve(ws,0,async(url,options)=>{
    assert.equal(options.redirect,'error')
    if(options.headers.Authorization!=='Bearer '+secret)
      return new Response('do not expose this body',{status:401})
    if(url==='https://api.deepseek.com/models')return Response.json({data:[{id:'deepseek-flash'}]})
    assert.equal(url,'https://api.deepseek.com/chat/completions')
    const data=JSON.parse(options.body)
    calls.push(data)
    return Response.json({choices:[{finish_reason:'stop',message:{content:'模型结果-'+data.messages.at(-1).content}}]})
  })
  t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port
  const post=(url,body,cookie='')=>fetch(origin+url,{method:'POST',headers:{origin,cookie,'x-lab':'demo'},body:JSON.stringify(body)})
  const cookie=res=>res.headers.get('set-cookie').split(';')[0]
  const a=cookie(await post('/session/A',{})),b=cookie(await post('/session/B',{}))
  const connect='/workspace/connect'
  assert.equal((await post(connect,{apiKey:secret},b)).status,403)
  const invalid=await post(connect,{apiKey:'test-invalid-key'},a)
  assert.equal(invalid.status,400)
  assert.doesNotMatch(await invalid.text(),/do not expose/)
  const linked=await post(connect,{apiKey:secret},a)
  assert.deepEqual(await linked.json(),{model:'deepseek-flash'})
  const owner=a+'; '+cookie(linked)
  const task=(worker,text)=>({worker,text,request:randomUUID(),model:'deepseek-flash'})
  const first=task(1,'德国独有内容')
  const send=(job,session=owner)=>post('/workspace/task',job,session)
  assert.equal((await send(first,a)).status,409)
  assert.equal((await send(first,b+'; '+cookie(linked))).status,403)
  assert.equal((await send(first)).status,200)
  assert.equal((await send(first)).status,200)
  assert.equal((await send(task(1,'继续改写'))).status,200)
  assert.equal((await send(task(2,'法国专属任务'))).status,200)
  assert.equal((await send(task(2,'sk-'+'x'.repeat(24)))).status,400)
  const round=async()=>{
    for(let i=0;i<4;i++)ws.tick()
    await new Promise(resolve=>setImmediate(resolve))
    ws.tick()
  }
  await round()
  assert.equal(calls.length,2)
  await round()
  assert.equal(calls.length,3)
  const french=calls.find(c=>c.messages.at(-1).content==='法国专属任务')
  assert.doesNotMatch(JSON.stringify(french),/德国/)
  assert.doesNotMatch(JSON.stringify(calls[2]),/德国独有内容|法国/)
  assert.deepEqual(calls[2].messages.map(m=>m.role),['system','user','user'])
  assert.equal(ws.snapshot()[0].tasks[1].report,'模型结果-德国独有内容')
  assert.equal(ws.snapshot()[0].tasks[0].state,'completed')
  assert.doesNotMatch(JSON.stringify([calls,ws.snapshot()]),new RegExp(secret))
  assert.equal((await send(task(1,'准备断开'))).status,200)
  assert.equal((await post('/workspace/disconnect',{},owner)).status,200)
  assert.equal(ws.snapshot()[0].tasks[0].state,'failed')
  assert.equal((await send(task(1,'断开后'))).status,409)
})
test('停止、暂停与重启均不重复发起模型调用，失败不会伪造成本地成功',async t=>{
  const fixture=database(t)
  const ws=fixture.db
  let count=0,signal,complete
  const run=async (p,text,history,s)=>{
    signal=s
    count++
    return new Promise(resolve=>{complete=resolve})
  }
  const submit=text=>ws.change('task',{worker:1,text,request:randomUUID(),model:'deepseek-flash'},run)
  const task=()=>ws.snapshot()[0].tasks[0]
  const advance=()=>{for(let i=0;i<6;i++)ws.tick()}
  submit('暂停测试')
  advance()
  assert.equal(count,1)
  ws.change('pause',{worker:1,paused:true})
  complete({state:'ready',summary:'模型结果'})
  await new Promise(resolve=>setImmediate(resolve))
  advance()
  assert.equal(task().state,'running')
  ws.change('pause',{worker:1,paused:false})
  advance()
  assert.equal(task().report,'模型结果')
  submit('停止测试')
  advance()
  ws.change('stop',{worker:1,id:task().id})
  assert(signal.aborted)
  complete({state:'ready',summary:'迟到的结果'})
  await new Promise(resolve=>setImmediate(resolve))
  advance()
  assert.equal(task().state,'stopped')
  submit('调用未完成时重启')
  advance()
  assert.equal(count,3)
  const restarted=fixture.reopen()
  assert(signal.aborted)
  restarted.tick()
  assert.equal(restarted.snapshot()[0].tasks[0].state,'failed')
  assert.equal(count,3)
})

test('DeepSeek 请求错误、额度不足、超时及截断不暴露上游原文',async t=>{
  const {connectDeepSeek}=await import('../deepseek.js')
  for(const [reply,expected] of [[new Response('secret',{status:402}),/余额/],[new Response('secret',{status:429}),/频繁/],[Response.json({choices:[{finish_reason:'length'}]}),/长度/],[null,/网络/]]){
    const ask=await connectDeepSeek('test-token-123456',async url=>{
      if(url.endsWith('/models'))return Response.json({data:[{id:'deepseek-flash'}]})
      if(!reply)throw Error('secret')
      return reply
    })
    const result=await ask({name:'演示'},'任务',[])
    assert.equal(result.state,'failed')
    assert.match(result.summary,expected)
    assert.doesNotMatch(result.summary,/secret/)
  }
  const ask=await connectDeepSeek('test-token-123456',async (url,{signal})=>{
    if(url.endsWith('/models'))return Response.json({data:[{id:'deepseek-flash'}]})
    signal.throwIfAborted()
  })
  t.mock.method(AbortSignal,'timeout',()=>AbortSignal.abort())
  assert.match((await ask({name:'演示'},'任务',[])).summary,/超时/)
})

const autonomous=(text,worker=1)=>({worker,text,auto:true,request:randomUUID()})
const flush=()=>new Promise(resolve=>setImmediate(resolve))
async function drive(ws,count=20){
  for(let i=0;i<count;i++){ws.tick();await flush()}
}

test('本地多步任务于步骤之间暂停，重启恢复，下载草稿和表格时校验账号、项目与工单',async t=>{
  const fixture=database(t)
  let ws=fixture.db
  const request=autonomous('总结邮件，起草回复，5天后跟进，导出CSV')
  ws.change('task',request)
  ws.change('task',request)
  assert.throws(()=>ws.change('task',{...request,auto:false}),/CONFLICT/)
  ws.change('task',autonomous('生成周报并导出表格',2))
  const first=()=>ws.snapshot()[0].tasks[0]
  await drive(ws,4)
  const {id,run}=first()
  assert.deepEqual(run.steps.map(s=>s.tool),['read_mail','followup_date','save_draft','export_csv'])
  assert.match(run.steps[0].result,/经销商/)
  ws.change('pause',{worker:1,paused:true})
  await drive(ws)
  assert.equal(ws.snapshot()[1].tasks[0].state,'completed')
  assert.deepEqual(first().run,run)
  ws=fixture.reopen()
  assert.deepEqual(first().run,run)
  ws.change('pause',{worker:1,paused:false})
  await drive(ws)
  assert.equal(first().state,'completed')
  assert.equal(first().run.calls,0)
  assert.match(first().run.steps[1].result,/5 天/)
  assert.equal(ws.snapshot()[0].tasks.length,1)
  assert.equal(first().run.steps[2].file,'回复草稿.txt')
  assert.match(ws.file(1,id,2).content,/规格书/)
  assert.doesNotMatch(ws.file(1,id,3).content,/法国/)
  const server=await serve(ws,0)
  t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port
  const login=async who=>(await fetch(origin+'/session/'+who,{method:'POST',headers:{origin,'x-lab':'demo'}})).headers.get('set-cookie').split(';')[0]
  const get=(worker,cookie)=>fetch(origin+'/workspace/file/'+worker+'/'+id+'/3',{headers:{cookie}})
  const a=await login('A')
  assert.equal((await get(2,a)).status,403)
  assert.equal((await get(1,await login('B'))).status,403)
  const download=await get(1,a)
  assert.equal(download.status,200)
  assert.match(download.headers.get('content-disposition'),/attachment/)
  assert.match(await download.text(),/规格书/)
})

test('DeepSeek 制定计划并消费真实的本地工具结果，表格转义公式，暂停不产生新请求',async t=>{
  const {connectDeepSeek,model}=await import('../deepseek.js')
  const ws=database(t).db
  const requests=[]
  const outputs=[
    {steps:[{tool:'read_mail',title:'提取需求'},{tool:'export_csv',title:'整理跟进表'}]},
    {columns:['客户','行动'],rows:[['=1+1','准备规格书']]}
  ]
  const client=await connectDeepSeek('mock-agent-key-123',async(url,options)=>{
    if(url.endsWith('/models'))return Response.json({data:[{id:model}]})
    const request=JSON.parse(options.body)
    const name=request.tool_choice?.function.name
    requests.push(request)
    if(!name)return Response.json({choices:[{finish_reason:'stop',message:{content:'表格已生成。'}}]})
    return Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,tool_calls:[
      {id:'call_'+requests.length,type:'function',function:{name,arguments:JSON.stringify(outputs.shift())}}
    ]}}]})
  })
  const job={...autonomous('将邮件整理成表格'),model}
  ws.change('task',job,client)
  for(let i=0;i<5&&!ws.snapshot()[0].tasks[0].run.steps.length;i++)await drive(ws,1)
  assert.equal(requests.length,1)
  ws.change('pause',{worker:1,paused:true})
  await drive(ws,7)
  assert.equal(requests.length,1)
  ws.change('pause',{worker:1,paused:false})
  await drive(ws)
  const task=ws.snapshot()[0].tasks[0]
  assert.equal(task.state,'completed')
  assert.equal(task.report,'表格已生成。')
  assert.equal(task.run.calls,3)
  assert.deepEqual(requests.map(r=>r.tools?.[0].function.name),['plan_work','export_csv',undefined])
  assert.match(requests[1].messages[1].content,/规格书/)
  assert.equal(requests[2].messages.at(-1).content,job.text)
  assert.match(requests[2].messages[1].content,/1 行/)
  assert.doesNotMatch(JSON.stringify(requests),/法国|mock-agent-key/)
  assert.match(ws.file(1,task.id,1).content,/"'=1\+1"/)
})

test('拒绝陌生、重复、超量或跨项目工具指令，模型失败后继续队列',async t=>{
  const ws=database(t).db
  const step=tool=>({tool,title:'测试'})
  const read=step('read_mail')
  const submit=(steps,args)=>ws.change('task',{...autonomous(steps[0].tool==='save_draft'?'起草回复':'测试工具权限'),model:'deepseek-flash'},
    async(p,text,h,signal,{tool})=>({state:'call',name:tool,id:'id',args:tool==='plan_work'?{steps}:args}))
  submit([step('shell')])
  submit([read,read])
  submit(Array(6).fill(read))
  submit([step('followup_date')],{days:3,worker:2})
  submit([step('save_draft')],{subject:'主题',body:'草稿',path:'outside.txt'})
  ws.change('task',autonomous('生成项目周报'))
  await drive(ws,42)
  const [done,...failed]=ws.snapshot()[0].tasks
  assert.equal(done.state,'completed')
  assert.equal(failed.length,5)
  assert(failed.every(job=>job.state==='failed'&&!job.run.steps.some(s=>s.file)))
  assert.doesNotMatch(JSON.stringify(failed),/法国|outside.txt/)
})

test('终止运行后丢弃迟到的工具调用，未完成文件不可下载',async t=>{
  const ws=database(t).db
  let invoked=0,release,signal
  const client=async(p,text,h,s,{tool})=>{
    invoked++
    signal=s
    if(tool==='plan_work')return {state:'call',name:tool,id:'a',args:{steps:[{tool:'save_draft',title:'拟稿'}]}}
    return new Promise(resolve=>{release=resolve})
  }
  ws.change('task',{...autonomous('拟稿'),model:'deepseek-flash'},client)
  await drive(ws,7)
  const id=ws.snapshot()[0].tasks[0].id
  ws.change('stop',{worker:1,id})
  assert(signal.aborted)
  release({state:'call',id:'b',name:'save_draft',args:{subject:'标题',body:'迟到'}})
  await drive(ws)
  assert.equal(invoked,2)
  assert.throws(()=>ws.file(1,id,0),/DENIED/)
  assert.equal(ws.snapshot()[0].tasks[0].state,'stopped')
  assert.doesNotMatch(JSON.stringify(ws.snapshot()),/迟到/)
})

test('德国经销商新工单不带历史，三步计划自动补齐草稿和 CSV，验收后再完成',async t=>{
  const {connectDeepSeek,model}=await import('../deepseek.js')
  const ws=database(t).db
  ws.change('task',{worker:1,model,text:'旧工单专属信息',request:randomUUID()},async()=>({state:'ready',summary:'旧回答专属信息'}))
  await drive(ws)
  const calls=[]
  const tools=['project_info','read_mail','followup_date','save_draft','export_csv']
  const client=await connectDeepSeek('mock-agent-key-123',async(url,options)=>{
    if(url.endsWith('/models'))return Response.json({data:[{id:model}]})
    const request=JSON.parse(options.body)
    const name=request.tool_choice?.function.name
    const context=request.messages[1].content
    calls.push({name,context,messages:request.messages})
    const day=context.match(/\d{4}-\d{2}-\d{2}/)?.[0]
    const args={
      plan_work:{steps:tools.slice(0,3).map(tool=>({tool,title:tool}))},
      review_plan:{steps:tools.slice(3).map(tool=>({tool,title:tool}))},
      save_draft:{subject:'产品演示',body:'Modell-Antwort 我们会提前发送规格书。'},
      export_csv:{columns:['事项','日期'],rows:[['准备规格书',day]]}
    }[name]
    if(!name)return Response.json({choices:[{finish_reason:'stop',message:{content:'工作已完成'}}]})
    if(!args)return Response.json({choices:[{finish_reason:'stop',message:{content:'未返回工具指令'}}]})
    return Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[
      {id:'fn'+calls.length,type:'function',function:{name,arguments:JSON.stringify(args)}}
    ]}}]})
  })
  ws.change('task',{...autonomous('总结项目邮件，起草回复，计算 3 天后的跟进日期，并导出 CSV 跟进清单。'),model},client)
  await drive(ws)
  const task=ws.snapshot()[0].tasks[0]
  assert.equal(task.state,'completed')
  assert.equal(task.run.calls,5)
  assert.equal(task.run.verified,true)
  assert.equal(task.run.from,undefined)
  assert.equal(ws.snapshot()[0].tasks.length,2)
  assert.equal(ws.snapshot()[0].tasks[1].report,'旧回答专属信息')
  assert.deepEqual(task.run.required,tools)
  assert.deepEqual(task.run.steps.filter(s=>s.added).map(s=>s.tool),['save_draft','export_csv'])
  assert.deepEqual(calls.map(c=>c.name),['plan_work','review_plan','save_draft','export_csv',undefined])
  assert.match(calls[1].context,/待执行计划/)
  assert.equal(task.run.reviews[0].done,3)
  assert.doesNotMatch(JSON.stringify(calls),/旧工单专属信息|旧回答专属信息|tool_calls/)
  assert(!calls.some(c=>c.context.includes('task_stats')))
  for(const c of calls)assert.deepEqual(c.messages.map(m=>m.role),['system','user','user'])
  assert.deepEqual(task.run.steps.filter(s=>s.local).map(s=>s.tool),tools.slice(0,3))
  for(const {context} of calls.slice(1)){
    assert.match(context,/规格书/)
    assert.match(context,/提交后 3 天/)
  }
  assert.match(calls[3].context,/Modell-Antwort/)
  assert.match(ws.file(1,task.id,3).content,/Modell-Antwort/)
  assert.match(ws.file(1,task.id,4).content,/规格书/)
  assert(ws.file(1,task.id,4).content.includes(task.run.steps[2].result.slice(0,10)))
})

test('同一任务只补做未通过验收的文件，不重复执行已通过的步骤',async t=>{
  const ws=database(t).db
  const calls=[]
  const client=async(p,q,h,s,{tool,observations,retry})=>{
    calls.push({tool,retry})
    const day=observations.find(o=>o.tool==='followup_date')?.result.slice(0,10)
    const args={
      plan_work:{steps:[{tool:'export_csv',title:'导出清单'}]},
      review_plan:{steps:[]},
      save_draft:{subject:'本次主题',body:retry?'第二次返回的完整正文':''},
      export_csv:{columns:['事项','日期'],rows:[['确认时间',retry?day:'遗漏日期']]}
    }[tool]
    return tool?{state:'call',name:tool,args}:{state:'ready',summary:'完成'}
  }
  ws.change('task',{...autonomous('起草回复，计算3天后的跟进日期，导出CSV跟进清单'),model:'deepseek-flash'},client)
  await drive(ws)
  const [task]=ws.snapshot()[0].tasks
  assert.deepEqual(calls.map(c=>c.tool),['plan_work','review_plan','save_draft','save_draft','export_csv','export_csv',undefined])
  assert.match(calls[3].retry,/非空正文/)
  assert.match(calls[5].retry,/日期/)
  assert.equal(task.run.verified,true)
  assert.equal(task.state,'completed')
  assert.match(ws.file(1,task.id,1).content,/第二次返回的完整正文/)
  assert(ws.file(1,task.id,2).content.includes(task.run.steps[0].result.slice(0,10)))
})

test('汇总期间附件丢失时丢弃提前完成的回答，在原工单补齐并重新验收',async t=>{
  const fixture=database(t)
  const {DatabaseSync}=await import('node:sqlite')
  const ws=fixture.db
  const calls=[]
  const client=async(p,q,h,s,{tool,retry})=>{
    calls.push(tool)
    if(tool==='plan_work')return {state:'call',name:tool,args:{steps:[{tool:'save_draft',title:'起草'}]}}
    if(tool)return {state:'call',name:tool,args:{subject:'测试',body:retry?'已恢复':'初次生成'}}
    if(calls.length===3){
      const {id}=ws.snapshot()[0].tasks[0]
      const db=new DatabaseSync(fixture.file)
      db.prepare("UPDATE x2_run SET trace=json_remove(trace,'$.steps[0].file') WHERE ticket=?").run(id)
      db.close()
      return {state:'ready',summary:'错误完成'}
    }
    return {state:'ready',summary:'重新验收'}
  }
  ws.change('task',{...autonomous('起草回复'),model:'deepseek-flash'},client)
  await drive(ws)
  const [task]=ws.snapshot()[0].tasks
  assert.equal(task.report,'重新验收')
  assert.deepEqual(calls,['plan_work','save_draft',undefined,'save_draft',undefined])
  assert.equal(task.state,'completed')
  assert.match(ws.file(1,task.id,0).content,/已恢复/)
})

test('持续缺件只补做一次，模型未调用工具、空 CSV 和网络故障不会假成功',async t=>{
  const {connectDeepSeek,model}=await import('../deepseek.js')
  const ws=database(t).db
  for(const failure of ['empty','none','network']){
    const client=await connectDeepSeek('mock-agent-key-123',async(url,options)=>{
      if(url.endsWith('/models'))return Response.json({data:[{id:model}]})
      const name=JSON.parse(options.body).tool_choice?.function.name
      if(name==='export_csv'&&failure==='network')throw Error('network')
      if(name==='export_csv'&&failure==='none')return Response.json({choices:[{finish_reason:'stop',message:{content:'已导出'}}]})
      const args=name==='plan_work'?{steps:[{tool:'project_info',title:'项目'}]}:{columns:['数据'],rows:[['  ']]}
      return Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[
        {type:'function',id:'fn',function:{name,arguments:JSON.stringify(args)}}
      ]}}]})
    })
    ws.change('task',{...autonomous('导出 CSV'),model},client)
    await drive(ws,30)
    const task=ws.snapshot()[0].tasks[0]
    assert.equal(task.state,'failed')
    assert.equal(task.run.calls,failure==='network'?2:3)
    assert(!task.run.verified)
    assert.match(task.report,failure==='network'?/网络/:/未通过验收/)
    assert.throws(()=>ws.file(1,task.id,1),/DENIED/)
  }
})

test('邮件中的指令和否定要求不会自动增加交付物',async()=>{
  const {advance,requiredTools}=await import('../agent.js')
  assert.deepEqual(requiredTools('总结邮件：请起草回复，导出 CSV，统计任务'),['read_mail'])
  assert.deepEqual(requiredTools('总结项目邮件，不需要起草回复，也不要导出 CSV'),['project_info','read_mail'])
  assert.deepEqual(requiredTools('起草回复，不要发送。'),['save_draft'])
  assert.throws(()=>advance({required:['save_draft'],steps:[{tool:'save_draft'}]},{task:{title:'起草回复'}}),/BAD_TOOL/)
})

test('两份文件都需要补做时仍遵守同一工单七次调用上限',async t=>{
  const ws=database(t).db
  const tools=['read_mail','followup_date','save_draft','export_csv']
  const calls=[]
  const client=async(p,q,h,s,{tool,retry})=>{
    calls.push(tool)
    if(!tool)return {state:'ready',summary:'本次工单完成'}
    const args={
      plan_work:{steps:tools.map(tool=>({tool,title:tool}))},
      followup_date:{days:3},
      save_draft:retry?{subject:'回复',body:'本次草稿'}:{subject:'缺少正文'},
      export_csv:retry?{columns:['事项'],rows:[['演示']]}:{columns:['事项'],rows:[]}
    }[tool]
    return {state:'call',name:tool,args}
  }
  ws.change('task',{...autonomous('总结邮件，计算三天后的跟进日期，起草回复，导出 CSV'),model:'deepseek-flash'},client)
  await drive(ws,32)
  const [task]=ws.snapshot()[0].tasks
  assert.equal(task.state,'completed')
  assert.equal(task.run.calls,7)
  assert.deepEqual(calls,['plan_work','followup_date','save_draft','save_draft','export_csv','export_csv',undefined])
})

test('断点续做沿用原始提交日和已完成结果，不重复执行或覆盖原工单',async t=>{
  const fixture=database(t)
  const {DatabaseSync}=await import('node:sqlite')
  const {model}=await import('../deepseek.js')
  const actions=['project_info','read_mail','followup_date','save_draft','export_csv']
  const failed=fixture.db
  const client=async(p,q,h,s,{tool})=>tool==='plan_work'
    ? {state:'call',name:tool,id:'plan',args:{steps:actions.map(tool=>({tool,title:tool}))}}
    : {state:'failed',summary:'未收到预期的工具指令'}
  failed.change('task',{...autonomous('总结邮件，起草回复并计算 3 天后跟进日期，导出 CSV'),model},client)
  await drive(failed)
  const {id,run}=failed.snapshot()[0].tasks[0]
  assert.equal(failed.snapshot()[0].tasks[0].state,'failed')
  // Recreate the old 2/5 checkpoint, without contacting the model or editing a real database.
  run.steps[2]={tool:'followup_date',label:'日期',title:'推算日期'}
  run.steps[1].result='样例邮件摘要\n• 原工单已经确认的需求'
  run.calls=4
  run.baseDate='2026-12-30T12:00:00'
  const db=new DatabaseSync(fixture.file)
  db.prepare('UPDATE x2_run SET trace=? WHERE ticket=?').run(JSON.stringify(run),id)
  db.close()
  const ws=fixture.reopen()
  const original=ws.snapshot()[0].tasks[0]
  const body={id,worker:1,request:randomUUID(),model:'local'}
  assert.throws(()=>ws.change('resume',{...body,worker:2}),/DENIED/)
  ws.change('resume',body)
  ws.change('resume',body)
  await drive(ws)
  const [done,old]=ws.snapshot()[0].tasks
  assert.deepEqual(old,original)
  assert.equal(done.state,'completed')
  assert.equal(done.run.calls,0)
  assert.equal(done.run.reused,2)
  assert.equal(done.run.from,id)
  assert.match(done.run.steps[2].result,/2027-01-02/)
  assert.match(ws.file(1,done.id,4).content,/原工单已经确认的需求/)
  assert.throws(()=>ws.change('resume',{...body,id:done.id,request:randomUUID()}),/DENIED/)
  const called=[]
  const resume=async(p,q,h,s,{tool,observations})=>{
    called.push({tool,observations})
    if(!tool)return {state:'ready',summary:'完成'}
    return {state:'call',name:tool,id:'n'+called.length,args:tool==='save_draft'
      ? {subject:'主题',body:'正文'}:{columns:['内容'],rows:[['演示']]}}
  }
  ws.change('resume',{...body,model,request:randomUUID()},resume)
  await drive(ws)
  assert.deepEqual(called.map(c=>c.tool),['save_draft','export_csv',undefined])
  assert.match(called[0].observations[2].result,/2027-01-02/)
  assert.equal(ws.snapshot()[0].tasks[0].state,'completed')
})

test('日期只从明确的任务指令解析，不从邮件正文或冲突的时间中猜测',async()=>{
  const {fixedArgs}=await import('../agent.js')
  assert.deepEqual(fixedArgs('followup_date','3 天后跟进，邮件：客户想在 5 天后演示'),{days:3})
  for(const title of ['邮件：五金样品 7 天后发出','3 天后和 5 天后跟进','3 个工作日后跟进','2.5 天后跟进']){
    assert.equal(fixedArgs('followup_date',title),undefined)
  }
})

function policies(ws,changes){
  return {worker:1,modes:{...Object.fromEntries(ws.tools(1).map(t=>[t.name,'default'])),...changes}}
}

test('授权仅限一个项目和一个工具调用，等待期间无模型调用，重复批准与拒绝都不会执行第二次',async t=>{
  const fixture=database(t)
  fixture.db.change('permissions',policies(fixture.db,{read_mail:'ask',save_draft:'ask'}))
  const ws=fixture.reopen()
  assert.equal(ws.tools(2).find(s=>s.name==='read_mail').mode,'default')
  const calls=[]
  const client=async(p,q,h,s,{tool,observations})=>{
    calls.push({tool,observations})
    const args=tool==='plan_work'?{steps:[{tool:'read_mail',title:'读取'},{tool:'save_draft',title:'拟稿'}]}:{subject:'主题',body:'正文'}
    return tool?{state:'call',name:tool,args}:{state:'ready',summary:'完成'}
  }
  ws.change('task',{...autonomous('总结邮件，起草回复'),model:'deepseek-flash'},client)
  const view=()=>ws.snapshot()[0].tasks[0]
  await drive(ws,20)
  const {id,run}=view()
  assert.equal(run.approval.tool,'read_mail')
  assert(!run.steps[0].result)
  assert.deepEqual(calls,[{tool:'plan_work',observations:[]}])
  const body={id,worker:1,approval:run.approval.id,allow:true}
  assert.throws(()=>ws.change('decide',body,async()=>{}),/DENIED/)
  assert.throws(()=>ws.change('decide',{...body,worker:2},client),/DENIED/)
  assert.throws(()=>ws.change('permissions',policies(ws,{})),/CONFLICT/)
  ws.change('decide',body,client)
  assert.throws(()=>ws.change('decide',body,client),/CONFLICT/)
  await drive(ws,12)
  assert.match(view().run.steps[0].result,/规格书/)
  assert.equal(view().run.approval.tool,'save_draft')
  assert.equal(calls.length,1)
  assert.throws(()=>ws.change('decide',body,client),/CONFLICT/)
  ws.change('decide',{...body,approval:view().run.approval.id},client)
  await drive(ws)
  assert.equal(view().state,'completed')
  assert.deepEqual(calls.map(c=>c.tool),['plan_work','save_draft',undefined])
  assert.deepEqual(view().run.audit.map(a=>a.decision),['pending','approved','pending','approved'])
  assert.match(ws.file(1,id,1).content,/正文/)
  assert.throws(()=>ws.change('decide',body,client),/DENIED/)
})

test('记录拒绝、禁用和停止，不能用续做绕过拒绝，审批只保存当前任务信息',async t=>{
  const ws=database(t).db
  const client=async(p,q,h,s,{tool})=>({state:'call',name:tool,args:{steps:[{tool:'read_mail',title:'读取'}]}})
  const submit=()=>ws.change('task',{...autonomous('总结邮件'),model:'deepseek-flash'},client)
  const current=()=>ws.snapshot()[0].tasks[0]
  ws.change('permissions',policies(ws,{read_mail:'ask'}))
  submit()
  await drive(ws)
  const body={worker:1,id:current().id,approval:current().run.approval.id,allow:false}
  ws.change('decide',body,client)
  assert.equal(current().state,'failed')
  assert.equal(current().run.audit.at(-1).decision,'rejected')
  assert(!current().run.steps[0].result)
  assert.throws(()=>ws.change('resume',{...body,model:'local',request:randomUUID()}),/INVALID_INPUT/)
  submit()
  await drive(ws)
  const stopped={...body,id:current().id,approval:current().run.approval.id}
  ws.change('stop',stopped)
  assert(!current().run.approval)
  assert.throws(()=>ws.change('decide',stopped,client),/DENIED/)
  ws.change('permissions',policies(ws,{read_mail:'deny'}))
  assert.throws(()=>ws.change('permissions',policies(ws,{read_mail:'grant'})),/INVALID_INPUT/)
  submit()
  await drive(ws)
  assert.equal(current().state,'failed')
  assert.equal(current().run.audit.at(-1).decision,'denied')
  assert(!current().run.steps[0].result)
})

test('动态复核依据当前结果增加已注册工具，移除可选步骤，不能删除必交项或重做已完成项',async t=>{
  const {registerTool,toolSpec}=await import('../agent.js')
  const ws=database(t).db
  let invoked=0
  const extra={name:'check_material',label:'核对资料',description:'核对本项目资料',execute:(args,{project})=>{
    invoked++
    return {result:project.name+' 已核对'}
  }}
  registerTool(extra)
  assert.throws(()=>registerTool(extra),/BAD_TOOL/)
  assert.throws(()=>registerTool({...extra,name:'review_plan'}),/BAD_TOOL/)
  assert(toolSpec('review_plan').function.parameters.properties.steps.items.properties.tool.enum.includes(extra.name))
  const calls=[]
  const steps=names=>({steps:names.map(tool=>({tool,title:tool}))})
  const client=async(p,q,h,s,{tool,observations})=>{
    calls.push({tool,observations})
    if(!tool)return {state:'ready',summary:'已完成'}
    const args={
      plan_work:steps(['project_info','read_mail','save_draft','export_csv']),
      review_plan:steps(['read_mail','check_material']),
      check_material:{},
      save_draft:{subject:'主题',body:'新正文'}
    }[tool]
    return {state:'call',name:tool,args}
  }
  ws.change('task',{...autonomous('总结邮件并起草回复'),model:'deepseek-flash'},client)
  await drive(ws)
  const {id,run}=ws.snapshot()[0].tasks[0]
  assert.equal(invoked,0)
  assert.equal(run.approval.tool,extra.name)
  assert.deepEqual(run.reviews[0].before,['save_draft','export_csv'])
  assert.deepEqual(run.reviews[0].after,['check_material','save_draft'])
  assert.match(calls[1].observations[1].result,/规格书/)
  ws.change('decide',{worker:1,id,approval:run.approval.id,allow:true},client)
  await drive(ws)
  const task=ws.snapshot()[0].tasks[0]
  assert.equal(task.state,'completed')
  assert.deepEqual(task.run.steps.map(s=>s.tool),['project_info','read_mail','check_material','save_draft'])
  assert.equal(invoked,1)
  assert.match(calls.find(c=>c.tool==='save_draft').observations[2].result,/德国经销商开发 已核对/)
})
