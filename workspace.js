import {randomUUID} from 'node:crypto'
import {Engine, key} from './ds-core/src/core/index.ts'
import {Store} from './ds-core/src/app/store.ts'
import {model} from './deepseek.js'
import {advance,assessTool,catalog,completeExternal,completePlan,externalTool,fixedArgs,hasDelivery,inlineMail,isDeliverable,localReport,nextTool,requiredTools,requireThat,reviewDue,searchTerms,toolError} from './agent.js'
import {blockedReply,demoMailbox,mailKey,mailText,sentText} from './mail.js'

const examples = [
  ['德国经销商开发','筛选德国工业球阀经销商，跟进样品试用和采购反馈。','经销商希望下周安排产品演示，并提前收到球阀规格书。'],
  ['法国市场调研','整理法国客户需求，比较渠道覆盖与交付周期。','法国合作方希望了解当地服务范围，并确认样品交付周期。'],
  ['日本品牌推广','筹备新品发布，整理本地化文案与推广渠道。','日本团队希望周五前确认新品海报，并核对日文版产品介绍。']
]

function clean(value, max, optional=false) {
  requireThat(typeof value==='string' && value.length<=max && (optional || value.trim()), 'INVALID_INPUT')
  requireThat(!/\bsk-[a-zA-Z0-9_-]{16,}/.test(value),'SECRET_INPUT')
  return value.trim()
}

// Offline demonstrations never leave this computer.
function preview(p, task, history) {
  const target=p.goal || p.name
  const mail=p.sample || '合作方希望确认项目的下一步安排和预计完成时间。'
  if (/周报|进展|进度|汇报/.test(task)) {
    const done=history.filter(t=>t.ended?.outcome==='completed')
    const stopped=history.filter(t=>t.ended?.outcome==='stopped')
    const failed=stopped.filter(t=>t.assignments.at(-1).report?.state==='failed').length
    return [p.name+' · 项目简报','项目目标：'+target,
      '已完成 '+done.length+' 项，已停止 '+(stopped.length-failed)+' 项，失败 '+failed+' 项。',
      ...done.slice(0,3).map(t=>'✓ '+t.title),
      '下一步：'+(done.length?'复核以上交付结果，确认后续跟进人。':'确认任务范围，发出首份资料清单。')].join('\n')
  }
  if (/回复|回信|起草|草稿/.test(task))
    return '回复草稿 · 仅预览\n您好，感谢您就「'+p.name+'」与我们沟通。\n'+
      '关于您提到的事项（'+mail.replace(/[。！]$/,'')+'），我们会梳理所需资料和时间安排。请问您方便在什么时间进一步沟通？\n期待您的回复。'
  if (/邮件|摘要|总结/.test(task)) {
    const text=task.match(/[：:]\s*([\s\S]+)/)?.[1]?.trim()
    const points=(text||mail).split(/[\n。！？；]+/).filter(s=>s.trim())
    return (text?'输入内容摘录':'样例邮件摘要')+'\n'+points.slice(0,3).map(s=>'• '+s.trim()).join('\n')+
      '\n待办：确认需求与时间，准备回复草稿。'
  }
  return '执行计划 · '+p.name+'\n1. 明确目标：'+task+'\n2. 对照项目范围整理资料：'+target+
    '\n3. 列出待核实信息与责任人，确认后再跟进。\n当前仅生成本地计划，未查询外部资料或发送消息。'
}

export function openWorkspace(path,{mailbox=demoMailbox()}={}) {
  let closed=false
  const store=new Store(path)
  const db=store.db
  const online=new Map()
  db.exec(String.raw`
    CREATE TABLE IF NOT EXISTS x2_project (
      worker INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      goal TEXT NOT NULL, sample TEXT, paused INTEGER NOT NULL DEFAULT 0,
      created TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS x2_job (
      ticket TEXT PRIMARY KEY,
      worker INTEGER NOT NULL REFERENCES x2_project(worker)
    );
    CREATE TABLE IF NOT EXISTS x2_run (
      ticket TEXT PRIMARY KEY REFERENCES x2_job(ticket),
      trace TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS x2_permission (
      worker INTEGER NOT NULL REFERENCES x2_project(worker),
      tool TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('ask','deny')),
      PRIMARY KEY(worker,tool)
    );
    CREATE TABLE IF NOT EXISTS x2_mail_ref (
      id TEXT PRIMARY KEY,
      worker INTEGER NOT NULL REFERENCES x2_project(worker),
      account TEXT NOT NULL, live INTEGER NOT NULL,
      message TEXT NOT NULL, value TEXT NOT NULL,
      UNIQUE(worker,account,live,message)
    );
    CREATE TABLE IF NOT EXISTS x2_mail_pick (
      worker INTEGER PRIMARY KEY REFERENCES x2_project(worker),
      ref TEXT NOT NULL REFERENCES x2_mail_ref(id)
    );
    CREATE TABLE IF NOT EXISTS x2_external (
      id TEXT PRIMARY KEY,
      ticket TEXT NOT NULL REFERENCES x2_job(ticket),
      tool TEXT NOT NULL, key TEXT, mail TEXT,
      state TEXT NOT NULL CHECK (state IN ('sending','checking','done','failed','unknown')),
      result TEXT, at TEXT NOT NULL,
      UNIQUE(ticket,tool)
    );
  `)
  const list=()=>db.prepare('SELECT * FROM x2_project ORDER BY worker').all()
  function project(worker) {
    requireThat(Number.isSafeInteger(worker) && worker>0,'INVALID_INPUT')
    const row=db.prepare('SELECT * FROM x2_project WHERE worker=?').get(worker)
    requireThat(row,'DENIED')
    return row
  }
  function create(name,goal,sample=null) {
    name=clean(name,32)
    goal=clean(goal,160,true)
    requireThat(!db.prepare('SELECT 1 FROM x2_project WHERE name=?').get(name),'NAME_TAKEN')
    return db.prepare('INSERT INTO x2_project(name,goal,sample,created) VALUES(?,?,?,?)')
      .run(name,goal,sample,new Date().toISOString()).lastInsertRowid
  }
  store.atomic(()=>{if(!list().length)for(const data of examples) create(...data)})

  // Keep worker identity on the admitted event. An execution attempt never owns the project.
  const engine=new Engine({
    repo:store,
    scope:{scope:t=>t.source==='square' && !project(t.meta.worker).paused
      ? {listened:true,observed:false} : {listened:false,reason:'inactive'}},
    policy:()=>({version:'x2-demo-1',paused:false,evalTimeoutMs:60000,
      gate:t=>t.human && t.actor.id==='A'
        ? {admissible:true,strength:'explicit',basis:{via:'listed'}}
        : {admissible:false,reason:'not a demo member'},
      revalidate:mandate=>mandate.actor.id==='A', admitsInferred:()=>false}),
    assessor:{
      request(candidate) {
        const t=candidate.triggers[0]
        engine.decide(t.id,{evalId:candidate.evalId,kind:'accept',title:t.text,reason:'explicit request',scope:t.meta.auto?'project tools and local artifacts':t.meta.model===model?'DeepSeek text only':'local preview only',acknowledgement:'已接单'})
      },
      release(){}
    },
    executor:{
      start(ticket) {
        const {worker,auto}=store.triggers.get(ticket.origin.triggerId).meta
        db.prepare('INSERT INTO x2_job(ticket,worker) VALUES(?,?)').run(ticket.id,worker)
        if(auto)db.prepare('INSERT INTO x2_run(ticket,trace) VALUES(?,?)').run(ticket.id,JSON.stringify({steps:[],calls:0}))
      },
      deliver(){},
      stop(ticket){
        store.afterCommit(()=>{
          online.get(ticket.id)?.controller.abort()
          online.delete(ticket.id)
        })
      }
    },
    outbox:{send(){},status(){},withdraw(){}}
  })

  const jobs=worker=>db.prepare('SELECT ticket FROM x2_job WHERE worker=? ORDER BY rowid DESC')
    .all(worker).map(row=>store.tickets.get(row.ticket))
  const sourceOf=t=>store.triggers.get(t.origin.triggerId).meta.model || 'local'
  const readRun=db.prepare('SELECT trace FROM x2_run WHERE ticket=?')
  const runFor=id=>JSON.parse(readRun.get(id)?.trace??'null')
  const writeRun=db.prepare('UPDATE x2_run SET trace=? WHERE ticket=?')
  const permission=db.prepare('SELECT mode FROM x2_permission WHERE worker=? AND tool=?')
  function tools(worker){
    project(worker)
    return catalog().map(item=>({...item,mode:permission.get(worker,item.name)?.mode||'default'}))
  }
  // A reference belongs to one project and one mailbox. Switching accounts invalidates it.
  const hasMailbox=p=>!mailbox.project||mailbox.project===p.name
  function mailRef(p,id){
    if(!id||!hasMailbox(p))return
    const row=db.prepare('SELECT value FROM x2_mail_ref WHERE id=? AND worker=? AND account=? AND live=?')
      .get(id,p.worker,mailbox.account,Number(mailbox.live))
    return row&&JSON.parse(row.value)
  }
  const picked=db.prepare('SELECT ref FROM x2_mail_pick WHERE worker=?')
  const pickOf=p=>{
    const ref=picked.get(p.worker)?.ref
    const mail=mailRef(p,ref)
    return mail&&{ref,from:mail.from,name:mail.name,subject:mail.subject}
  }
  const upsertRef=db.prepare('INSERT INTO x2_mail_ref VALUES(?,?,?,?,?,?) ON CONFLICT(worker,account,live,message) DO UPDATE SET value=excluded.value RETURNING id')
  const saveRef=(worker,m)=>upsertRef.get(randomUUID(),worker,mailbox.account,Number(mailbox.live),m.id||m.date+' '+m.from,JSON.stringify(m)).id
  // Replies sent here count as answered even if the provider keeps no copy.
  const answered=()=>db.prepare("SELECT mail FROM x2_external WHERE tool='send_reply' AND state='done'").all()
    .map(row=>JSON.parse(row.mail)).filter(m=>m.from===mailbox.account&&m.live===mailbox.live&&m.inReplyTo).map(m=>m.inReplyTo)
  async function inbox(worker){
    const p=project(worker)
    const info={account:mailbox.account,label:mailbox.label,live:mailbox.live}
    if(!hasMailbox(p))return {...info,project:mailbox.project,messages:[]}
    let list
    try{list=await mailbox.list()}catch(e){throw Object.assign(e,{code:'MAIL_ERROR'})}
    requireThat(!closed,'MAIL_ERROR')
    return store.atomic(()=>{
      const messages=list.map(m=>{
        return {ref:saveRef(worker,m),from:m.from,name:m.name,subject:m.subject,date:m.date,unread:m.unread,repliesTo:m.repliesTo,attachments:m.attachments,excerpt:m.text.slice(0,160)}
      })
      return {...info,messages:messages.sort((a,b)=>b.date.localeCompare(a.date))}
    })
  }
  const externalOf=db.prepare('SELECT * FROM x2_external WHERE ticket=? AND tool=?')
  function settle(id,state,result){
    if(closed)return
    store.atomic(()=>db.prepare("UPDATE x2_external SET state=?,result=? WHERE id=? AND state IN ('sending','checking')").run(state,JSON.stringify(result),id))
  }
  const report=e=>console.error('外部操作:',e.message)
  function dispatch({id,tool,key,mail,args={}}){
    const sent=tool==='search_mail'?answered():undefined
    Promise.resolve().then(()=>externalTool(tool).execute(args,{mailbox,mail,key,answered:sent}))
      .then(output=>settle(id,'done',output),
        // An uncertain send may already have reached the recipient. Never retry it automatically.
        e=>settle(id,tool==='send_reply'&&!e.certain?'unknown':'failed',{message:e.message})).catch(report)
  }
  function file(worker,id,index){
    project(worker)
    requireThat(db.prepare('SELECT 1 FROM x2_job WHERE worker=? AND ticket=?').get(worker,id),'DENIED')
    requireThat(store.tickets.get(id)?.ended?.outcome==='completed','DENIED')
    const result=runFor(id)?.steps[index]?.file
    requireThat(result,'DENIED')
    return result
  }
  function finish(id,report){
    engine.report(id,report)
    // A failed report alone leaves a DS ticket open. End it so the next job can run.
    if(report.state==='failed')engine.stopTicket(id,'任务执行失败')
  }
  function disconnect(){
    store.atomic(()=>{
      for(const id of online.keys())finish(id,{state:'failed',summary:'已断开 DeepSeek，任务已终止，未自动重试。'})
    })
  }
  // A previous process may already have submitted these calls. Never bill twice on restart.
  store.atomic(()=>{
    for(const {ticket} of db.prepare('SELECT j.ticket FROM x2_job j JOIN ticket t ON t.id=j.ticket WHERE t.open=1').all()){
      if(sourceOf(store.tickets.get(ticket))===model)
        finish(ticket,{state:'failed',summary:'本地服务已重启。请检查用量后重新提交，未自动重试。'})
    }
  })
  // A send interrupted by a restart is checked against the send log, never sent again.
  store.atomic(()=>{
    db.prepare("DELETE FROM x2_external WHERE state='sending' AND tool<>'send_reply'").run()
    for(const op of db.prepare("SELECT * FROM x2_external WHERE state IN ('sending','checking')").all()){
      db.prepare("UPDATE x2_external SET state='checking' WHERE id=?").run(op.id)
      const mail=JSON.parse(op.mail)
      const same=mail.from===mailbox.account&&mail.live===mailbox.live
      store.afterCommit(()=>Promise.resolve().then(()=>same?mailbox.find(mail,op.at):undefined).catch(()=>undefined)
        .then(receipt=>receipt?settle(op.id,'done',{receipt,result:sentText(mail,receipt)}):settle(op.id,'unknown',{message:'服务重启，没有找到发送记录'})).catch(report))
    }
  })
  function outgoing(id){
    const op=externalOf.get(id,'send_reply')
    if(!op)return
    const {to,subject}=JSON.parse(op.mail)
    const value=JSON.parse(op.result??'null')
    return {state:op.state,to,subject,detail:value?.result||value?.message}
  }
  function snapshot() {
    return list().map(p=>({...p,mail:pickOf(p),tasks:jobs(p.worker).map(t=>{
      const a=t.assignments.at(-1)
      const run=runFor(t.id)
      if(run&&t.ended)delete run.approval
      if(run)for(const step of run.steps)if(step.file)step.file=t.ended?.outcome==='completed'?step.file.name:null
      return {id:t.id,title:t.title,outgoing:outgoing(t.id),created:t.createdAt,started:a.startedAt,updated:t.updatedAt,run,
        model:sourceOf(t),assignment:a.id,state:a.report?.state==='failed'?'failed':t.ended?.outcome || a.state,report:a.report?.summary}
    })}))
  }
  function change(action,body,client) {
    return store.atomic(()=>{
      if(action==='create')return create(body.name,body.goal??'')
      const p=project(body.worker)
      if(action==='permissions'){
        requireThat(!jobs(p.worker).some(t=>!t.ended),'CONFLICT')
        const modes=body.modes
        requireThat(modes&&typeof modes==='object'&&!Array.isArray(modes),'INVALID_INPUT')
        const entries=catalog()
        requireThat(Object.keys(modes).length===entries.length,'INVALID_INPUT')
        db.prepare('DELETE FROM x2_permission WHERE worker=?').run(p.worker)
        for(const {name} of entries){
          requireThat(Object.hasOwn(modes,name)&&['default','ask','deny'].includes(modes[name]),'INVALID_INPUT')
          if(modes[name]!=='default')db.prepare('INSERT INTO x2_permission VALUES(?,?,?)').run(p.worker,name,modes[name])
        }
      }else if(action==='pick'){
        if(body.ref===null)db.prepare('DELETE FROM x2_mail_pick WHERE worker=?').run(p.worker)
        else{
          const ref=clean(body.ref,36)
          requireThat(mailRef(p,ref),'DENIED')
          db.prepare('INSERT INTO x2_mail_pick VALUES(?,?) ON CONFLICT(worker) DO UPDATE SET ref=excluded.ref').run(p.worker,ref)
        }
      }else if(action==='decide'){
        const task=jobs(p.worker).find(t=>t.id===body.id)
        requireThat(task&&!task.ended,'DENIED')
        if(sourceOf(task)===model)requireThat(client&&online.get(task.id)?.client===client,'DENIED')
        const run=runFor(task.id)
        const pending=run?.approval
        const step=run?.steps.find(s=>!s.result)
        requireThat(pending&&pending.id===body.approval&&pending.tool===step?.tool&&!pending.approved,'CONFLICT')
        requireThat(typeof body.allow==='boolean','INVALID_INPUT')
        run.audit.push({tool:pending.tool,decision:body.allow?'approved':'rejected',at:new Date().toISOString()})
        if(body.allow)pending.approved=true
        else {delete run.approval;run.blocked=true}
        writeRun.run(JSON.stringify(run),task.id)
        if(!body.allow)finish(task.id,{state:'failed',summary:'已拒绝「'+step.label+'」，工单停止，未执行该操作。'})
      }else if(action==='pause'){
        requireThat(typeof body.paused==='boolean','INVALID_INPUT')
        db.prepare('UPDATE x2_project SET paused=? WHERE worker=?').run(Number(body.paused),p.worker)
      }else if(action==='stop'){
        const id=clean(body.id,80)
        const task=jobs(p.worker).find(t=>t.id===id)
        requireThat(task,'DENIED')
        if(!task.ended)engine.stopTicket(id,'用户停止')
      }else if(action==='task'||action==='resume'){
        let restore
        if(action==='resume'){
          const id=clean(body.id,80)
          const original=jobs(p.worker).find(t=>t.id===id)
          requireThat(original?.ended&&original.assignments.at(-1).report?.state==='failed'&&sourceOf(original)===model,'DENIED')
          const previous=runFor(id)
          requireThat(previous?.steps.length&&!previous.blocked,'INVALID_INPUT')
          restore={id,title:original.title,mail:store.triggers.get(original.origin.triggerId).meta.mail,trace:{steps:previous.steps,calls:0,from:id,
            reused:previous.steps.filter(s=>s.result).length,baseDate:previous.baseDate||original.createdAt}}
        }
        const text=restore?.title??clean(body.text,600)
        const mode=body.model??'local'
        const auto=restore?true:body.auto??false
        requireThat(typeof auto==='boolean','INVALID_INPUT')
        requireThat(mode==='local'||mode===model,'INVALID_INPUT')
        requireThat(mode==='local'||client,'MODEL_OFFLINE')
        const request=clean(body.request,36)
        requireThat(/^[a-f0-9-]{36}$/.test(request),'INVALID_INPUT')
        const id=key('square','A',String(p.worker),request)
        const old=store.triggers.get(id)
        if(old){requireThat(old.text===text&&(old.meta.model||'local')===mode&&!!old.meta.auto===auto&&old.meta.from===restore?.id,'CONFLICT');return p.worker}
        requireThat(!p.paused,'PAUSED')
        const source='square'
        // Freeze the selected message with the ticket. New mail never changes a running task.
        const mail=restore?restore.mail:inlineMail(text)?undefined:pickOf(p)?.ref
        engine.receive({source,id,threads:[{source,id}],actor:{source,id:'A'},human:true,
          text,at:new Date().toISOString(),meta:{worker:p.worker,model:mode,auto,from:restore?.id,mail}})
        engine.evaluateDue()
        requireThat(store.triggers.disposition(id)?.decisionId,'NO_DECISION')
        if(mode===model||restore){
          const ticket=jobs(p.worker).find(t=>t.origin.triggerId===id)
          requireThat(ticket,'NO_DECISION')
          if(restore)db.prepare('UPDATE x2_run SET trace=? WHERE ticket=?').run(JSON.stringify(restore.trace),ticket.id)
          if(mode===model)store.afterCommit(()=>online.set(ticket.id,{client,controller:new AbortController()}))
        }
      }else requireThat(false,'INVALID_INPUT')
      return p.worker
    })
  }
  function reply(run,mail){
    if(!mail)return {error:'请先在收件箱选中要回复的邮件，再提交发送任务。'}
    const draft=run.steps.find(s=>s.tool==='save_draft')?.file?.content.match(/^主题：([^\n]+)\n\n([\s\S]+)$/)
    if(!draft)return {error:'没有可发送的回复草稿。'}
    const value={live:mailbox.live,from:mailbox.account,to:mail.from,subject:draft[1],body:draft[2],
      inReplyTo:mail.id||undefined,references:mail.references}
    const error=blockedReply(value,mailbox)
    return error?{error}:{value}
  }
  function runExternal(t,run,step,args,{p,save,progress,failed,resetTurn}){
    const {tool}=step
    const op=externalOf.get(t.id,tool)
    const complete=({messages,...output})=>{
      if(messages)output.mails=messages.map(m=>({ref:saveRef(p.worker,m),name:m.name,from:m.from,subject:m.subject}))
      completeExternal(run,tool,output)
      if(!run.approval)run.audit.push({tool,decision:'allowed',at:step.at})
      delete run.approval
      save()
      progress('已执行 '+run.steps.filter(s=>s.result).length+'/'+run.steps.length+' · '+step.title)
      if(online.has(t.id))resetTurn()
    }
    const uncertain=detail=>{
      run.blocked=true
      save()
      failed('发送结果待核对，没有自动重发。请先查看邮箱的已发送记录。'+(detail?'原因 '+detail:''))
    }
    if(!op){
      if(!hasMailbox(p))return failed('邮箱只授权给项目「'+mailbox.project+'」使用。')
      const mail=run.approval?.mail
      const key=mail&&mailKey(mail)
      const earlier=key&&db.prepare("SELECT state,result FROM x2_external WHERE key=? AND state<>'failed' ORDER BY rowid DESC LIMIT 1").get(key)
      if(earlier?.state==='done')return complete({result:sentText(mail,{...JSON.parse(earlier.result).receipt,duplicate:true})})
      if(earlier)return uncertain('相同内容的上一次发送尚未确认')
      const next={id:randomUUID(),tool,key,mail,args}
      db.prepare("INSERT INTO x2_external VALUES(?,?,?,?,?,'sending',NULL,?)").run(next.id,t.id,tool,key??null,mail?JSON.stringify(mail):null,new Date().toISOString())
      progress('正在执行 · '+step.title)
      return store.afterCommit(()=>dispatch(next))
    }
    if(['sending','checking'].includes(op.state))return
    const output=JSON.parse(op.result)
    if(op.state==='unknown')return uncertain(output.message)
    if(op.state==='failed')return failed(step.label+'失败。'+output.message)
    complete(output)
  }
  function toolArgs(tool,title,call){
    if(tool!=='search_mail')return {}
    const proposed=call?call.args:{}
    if(call&&(call.name!==tool||!proposed||typeof proposed!=='object'))return
    const args={days:7,unreplied:false,customers:false,query:'',...proposed,...searchTerms(title)}
    const valid=Object.keys(args).length===4&&Number.isInteger(args.days)&&args.days>=1&&args.days<=90&&
      typeof args.unreplied==='boolean'&&typeof args.customers==='boolean'&&typeof args.query==='string'&&args.query.length<=100&&!/[\r\n\0]/.test(args.query)
    return valid?{...args,query:args.query.trim()}:undefined
  }
  function execute(worker,t,tasks){
    const run=runFor(t.id)
    const job=online.get(t.id)
    const cloud=sourceOf(t)===model
    if(cloud&&!job)return finish(t.id,{state:'failed',summary:'模型连接已断开，未自动重试。'})
    if(job?.started&&!job.result)return
    const source=project(worker)
    const ref=store.triggers.get(t.origin.triggerId).meta.mail
    const mail=mailRef(source,ref)
    // A connected mailbox never falls back to sample mail.
    const p={...source,sample:mailbox.live&&hasMailbox(source)||ref?null:source.sample,
      ...(mail&&{mail:mailText(mail),signature:mailbox.signature})}
    const save=()=>writeRun.run(JSON.stringify(run),t.id)
    const progress=summary=>engine.report(t.id,{state:'progress',summary})
    const failed=summary=>finish(t.id,{state:'failed',summary})
    const resetTurn=()=>store.afterCommit(()=>{job.result=undefined;job.started=false;job.review=false})
    function repair(step,reason){
      if(!job||!step||!isDeliverable(step.tool))return failed(reason)
      if(step.retry||run.calls>=6)return failed(step.label+'未通过验收。'+reason)
      step.retry=reason
      delete run.approval
      delete step.result
      delete step.file
      delete step.at
      save()
      progress('自动补做 · '+step.label+' · '+reason)
      resetTurn()
    }
    if(ref&&!mail)return failed('选中的邮件不属于当前连接的邮箱，请重新选择后提交。')
    if(job&&run){
      run.required??=requiredTools(t.title)
      if(run.steps.length&&!nextTool(run)){
        // Re-read persisted artifacts before summarizing and again before accepting the report.
        try{
          if(completePlan(run)){
            save()
            progress('验收发现遗漏，继续执行缺少的步骤')
            return resetTurn()
          }
        }catch(e){
          if(e.code!=='PLAN_LIMIT')throw e
          return failed(toolError(e.code))
        }
        const missing=run.steps.find(s=>!hasDelivery(s))
        if(missing)return repair(missing,'没有找到有效附件，请重新调用当前工具生成文件。')
      }
    }
    const found=run?.steps.find(s=>s.tool==='search_mail'&&s.result)?.mails
    const mails=found?.map(m=>mailRef(source,m.ref))
    if(mails?.some(m=>!m))return failed('搜索到的邮件不属于当前连接的邮箱，请重新提交。')
    if(mails)p.signature=mailbox.signature
    const review=job&&run&&(job.started?job.review:reviewDue(run,t.title))
    const tool=review?'review_plan':run&&nextTool(run)
    const fixed=job&&(fixedArgs(tool,t.title)||(tool==='save_drafts'&&!mails?.length?{drafts:[]}:undefined))
    const step=run?.steps.find(s=>!s.result)
    if(step&&!review){
      const mode=permission.get(worker,tool)?.mode
      const policy=assessTool(tool,run.required||requiredTools(t.title),mode)
      run.audit??=[]
      if(policy==='deny'){
        run.blocked=true
        run.audit.push({tool,decision:'denied',at:new Date().toISOString()})
        save()
        return failed('项目权限已禁用「'+step.label+'」，未执行该操作。')
      }
      if(policy==='ask'){
        if(!run.approval){
          const draft=tool==='send_reply'?reply(run,mail):{}
          if(draft.error)return failed(draft.error)
          run.approval={id:randomUUID(),tool,mail:draft.value,description:catalog().find(item=>item.name===tool).description,at:new Date().toISOString()}
          run.audit.push({tool,decision:'pending',at:run.approval.at})
          save()
          progress('等待审批 · '+step.label)
          return
        }
        if(!run.approval.approved||run.approval.tool!==tool)return
      }
      // A model may propose search terms first. Everything else runs without another call.
      const external=externalTool(tool)
      if(external&&(fixed||!job||job.result?.state==='call'||externalOf.get(t.id,tool))){
        const args=fixed||toolArgs(tool,t.title,job?.result)
        if(!args)return failed(toolError('BAD_TOOL'))
        return runExternal(t,run,step,args,{p,save,progress,failed,resetTurn})
      }
    }
    if(review&&job.result?.state==='failed')return failed(job.result.summary)
    if(job?.result?.retryable)return repair(step,job.result.summary)
    if(job?.result?.state==='failed')return finish(t.id,job.result)
    if(job?.result?.state==='ready'&&!tool){
      if(run){run.verified=true;save()}
      return finish(t.id,job.result)
    }
    if(job&&!job.result&&!fixed){
      if(run){
        if(run.calls>=7)return finish(t.id,{state:'failed',summary:'已达到 7 轮调用上限。'})
        run.calls++
        save()
      }
      progress(!run?'DeepSeek 正在生成结果':!run.steps.length?'正在拆解任务':review?'根据工具结果复核剩余计划':tool?(step.retry||step.added?'自动补做 · ':'正在执行 · ')+step.title:'正在验收并汇总工具结果')
      const turn=run?{tool,required:run.required,retry:step?.retry,observations:run.steps
        .filter(s=>s.result)
        .map(({tool,result})=>({tool,result}))}:undefined
      if(tool==='save_drafts')turn.mails=mails.map((m,i)=>({n:i+1,发件人:m.name||m.from,主题:m.subject,时间:m.date,附件:m.attachments,正文:m.text.slice(0,1500)}))
      if(review)turn.remaining=run.steps.filter(s=>!s.result).map(s=>s.tool)
      store.afterCommit(()=>{
        job.started=true
        job.review=review
        job.client(p,t.title,[],job.controller.signal,turn).then(result=>{job.result=result})
          .catch(()=>{job.result={state:'failed',summary:'模型调用失败，未自动重试。'}})
      })
      return
    }
    if(job&&!fixed&&(!tool||job.result.state!=='call'))return repair(step,'模型未按计划返回工具调用。')
    if(!run){
      if(!t.assignments.at(-1).report)return progress('正在生成本地结果')
      return finish(t.id,{state:'ready',summary:preview(mail?{...p,sample:mail.text}:p,t.title,tasks)})
    }
    if(!tool){
      if(run.steps.length===1&&run.steps[0].tool==='task_stats'&&/周报|汇报/.test(t.title))
        return finish(t.id,{state:'ready',summary:preview(mail?{...p,sample:mail.text}:p,t.title,tasks)})
      return finish(t.id,localReport(run,t))
    }
    const stats={completed:0,failed:0,stopped:0}
    if(tool==='task_stats')for(const item of tasks)if(item.ended){
      const state=item.assignments.at(-1).report?.state==='failed'?'failed':item.ended.outcome
      if(Object.hasOwn(stats,state))stats[state]++
    }
    const call=fixed?{name:tool,args:fixed}:job?.result
    let result
    try{
      result=advance(run,{mail,mails,signature:mailbox.signature,project:p,task:run.baseDate?{...t,createdAt:run.baseDate}:t,stats},call,review)
      if(step&&!review){
        if(!run.approval)run.audit.push({tool,decision:'allowed',at:step.at})
        delete run.approval
      }
      if(fixed)run.steps.find(s=>s.tool===tool).local=true
    }catch(e){
      if(['EMPTY_DRAFT','BAD_DRAFTS','EMPTY_CSV','CSV_DATE'].includes(e.code))return repair(step,toolError(e.code))
      if(!['BAD_TOOL','NO_MAIL','PLAN_LIMIT'].includes(e.code))throw e
      return finish(t.id,{state:'failed',summary:toolError(e.code)})
    }
    save()
    const done=run.steps.filter(s=>s.result).length
    progress(done&&!review?'已执行 '+done+'/'+run.steps.length+' · '+step.title:result)
    if(job&&!fixed)resetTurn()
  }
  function tick(){
    // A project processes one task at a time. Other projects advance independently.
    for(const {worker} of db.prepare('SELECT DISTINCT j.worker FROM x2_job j JOIN ticket t ON t.id=j.ticket JOIN x2_project p ON p.worker=j.worker WHERE t.open=1 AND p.paused=0').all()){
      store.atomic(()=>{
        const tasks=jobs(worker)
        const t=tasks.findLast(item=>!item.ended)
        if(!t)return
        const a=t.assignments.at(-1)
        if(a.state==='pending'){
          engine.assignmentStarted(t.id,a.id)
        }else if(t.undelivered.length){
          engine.inputsDelivered(t.id,a.id,t.undelivered)
        }else{
          execute(worker,t,tasks)
        }
      })
    }
  }
  return {snapshot,change,tick,disconnect,file,tools,inbox,close(){
    closed=true
    for(const job of online.values())job.controller.abort()
    online.clear()
    store.close()
  }}
}
