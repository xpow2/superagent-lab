import {randomUUID} from 'node:crypto'
import {Engine, key, threadKey} from './ds-core/src/core/index.ts'
import {Store} from './ds-core/src/app/store.ts'
import {RuleAssessmentSchema} from './ds-core/src/policy.ts'
import {z} from 'zod'
import {model} from './deepseek.js'
import {projectMemory,wantsIsolation} from './memory.js'
import {retrospective} from './learning.js'
import {bindCriteria,contestedFeedback,diagnose,goalInputs,goalVerdict,unmetRequirement} from './goals.js'
import {downloadName,effectiveTitle,goalReview,inScope,instruction,stepKey,hasTargets} from './agent.js'
import {advance,assessTool,callsLeft,catalog,checksum,claimsSchema,completePlan,fixedArgs,hasDelivery,independentReview,localReport,nextTool,requiredTools,requireThat,reserveCalls,reviewDue,revisionReason,scheduleSchema,toolError} from './agent.js'
import {actionReceipts,explicitConfirmation,fileReview,inspectFiles,unauthorizedOffer,readTable,reviewPolicy,scheduleEvidence,summaryProblem,summarySnapshot,summaryVerdict} from './review.js'
import {arbitrationTask,challenge,claimDisputes,drillTask,dualTask,sampleWarning} from './drill.js'
import {auditContent,reconcileFacts} from './evidence.js'
import {applyEdit,authorizedNotes,changedOnly,checkEdit,editScope,resolveDisputes,reviewKey} from './revision.js'

const dateAssessment=RuleAssessmentSchema.extend({
  rule_id:z.literal('followup_date'),expected:z.iso.date(),
  values:z.array(z.string().max(64)).min(1).max(30),digest:z.string().length(64)
})

const prompts={
  mail:'本项目没有可用的邮件正文。请粘贴要处理的来信，Worker 会继续提取要点。',
  material:'请粘贴本次任务需要参考的资料。',
  audience:'请补充本次内容面向的读者或客户群体。',
  constraints:'请补充任务中提到的限制条件或交付要求。'
}
function record(run,action,detail){
  run.events??=[]
  run.events.push({action,detail,at:new Date().toISOString()})
}

// Keep decisions and positions, never failed text or a past reviewer's verdict.
function remember(experience,{tool,issues,details,strategy}){
  const prior=experience[tool]
  experience[tool]={attempts:(prior?.attempts||0)+1,strategy:strategy||'correct',
    issues:[...new Set([...(prior?.issues||[]),...issues])],
    rows:[...new Set([...(prior?.rows||[]),...(details||[]).flatMap(d=>d.rows)])]}
}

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

export function openWorkspace(path) {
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
    CREATE TABLE IF NOT EXISTS x2_context (
      ticket TEXT NOT NULL REFERENCES x2_job(ticket) ON DELETE CASCADE,
      seq INTEGER NOT NULL, info TEXT NOT NULL, PRIMARY KEY(ticket,seq)
    );
    CREATE TABLE IF NOT EXISTS x2_run (
      ticket TEXT PRIMARY KEY REFERENCES x2_job(ticket),
      trace TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS x2_model (
      worker INTEGER PRIMARY KEY,
      config TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS x2_permission (
      worker INTEGER NOT NULL REFERENCES x2_project(worker),
      tool TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('ask','deny')),
      PRIMARY KEY(worker,tool)
    );
  `)
  const memory=projectMemory(db)
  const auditCall=db.prepare('INSERT INTO x2_context VALUES(?,?,?)')
  const contextRows=db.prepare('SELECT info FROM x2_context WHERE ticket=? ORDER BY seq')
  const auditFor=id=>contextRows.all(id).map(row=>JSON.parse(row.info))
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
        engine.decide(t.id,{evalId:candidate.evalId,kind:'accept',title:t.text,reason:'explicit request',scope:t.meta.auto?'project tools and local artifacts':t.meta.model!=='local'?'model text only':'local preview only',acknowledgement:'已接单'})
      },
      release(){}
    },
    executor:{
      start(ticket) {
        const {worker,auto,unlimited}=store.triggers.get(ticket.origin.triggerId).meta
        db.prepare('INSERT INTO x2_job(ticket,worker) VALUES(?,?)').run(ticket.id,worker)
        if(auto)db.prepare('INSERT INTO x2_run(ticket,trace) VALUES(?,?)').run(ticket.id,JSON.stringify({steps:[],calls:0,unlimited}))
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
  const metaFor=t=>store.triggers.get(t.origin.triggerId).meta
  const modeOf=t=>metaFor(t).memoryMode??'off'
  const testOnly=t=>['isolated','blank'].includes(modeOf(t))||!!metaFor(t).comparison
  const sourceOf=t=>metaFor(t).model || 'local'
  const providerFor=t=>metaFor(t).provider || (sourceOf(t)==='local'?'local':'deepseek')
  // Worker 0 holds the default. Missing project rows inherit it, including new projects.
  function profile(worker){
    if(worker!==0)project(worker)
    return JSON.parse(db.prepare('SELECT config FROM x2_model WHERE worker=?').get(worker)?.config??'null')
  }
  function setProfile(worker,config){
    store.atomic(()=>{
      if(worker!==0)project(worker)
      const affected=worker?[project(worker)]:list().filter(p=>!profile(p.worker))
      requireThat(!affected.some(p=>jobs(p.worker).some(t=>!t.ended)),'MODEL_ACTIVE')
      if(config)db.prepare('INSERT OR REPLACE INTO x2_model VALUES (?,?)').run(worker,JSON.stringify(config))
      else db.prepare('DELETE FROM x2_model WHERE worker=?').run(worker)
    })
  }
  const readRun=db.prepare('SELECT trace FROM x2_run WHERE ticket=?')
  const runFor=id=>JSON.parse(readRun.get(id)?.trace??'null')
  const writeRun=db.prepare('UPDATE x2_run SET trace=? WHERE ticket=?')
  const permission=db.prepare('SELECT mode FROM x2_permission WHERE worker=? AND tool=?')
  function tools(worker){
    project(worker)
    return catalog().map(item=>({...item,mode:permission.get(worker,item.name)?.mode||'default'}))
  }
  function projectRun(worker,id){
    project(worker)
    requireThat(db.prepare('SELECT 1 FROM x2_job WHERE worker=? AND ticket=?').get(worker,id),'DENIED')
    return runFor(id)
  }
  function resumeSettings(worker,previous){
    // Older continuations did not copy the original limit or the recovery summary.
    let source=previous
    const chain=[]
    const seen=new Set()
    while(!source.experience){
      chain.push(source)
      if(!source.from)break
      requireThat(!seen.has(source.from),'INVALID_INPUT')
      seen.add(source.from)
      source=projectRun(worker,source.from)
      requireThat(source,'INVALID_INPUT')
    }
    const experience=source.experience||{}
    for(const run of chain.reverse())for(const repair of run.repairs||[])remember(experience,repair)
    return {unlimited:source.unlimited===true,experience}
  }
  function rejectedSummaries(worker,id){
    return projectRun(worker,id)?.rejectedSummaries??[]
  }
  function arbitrationFailures(worker,id){
    return projectRun(worker,id)?.arbitrationFailures??[]
  }
  function file(worker,id,index){
    const run=projectRun(worker,id)
    requireThat(store.tickets.get(id)?.ended?.outcome==='completed','DENIED')
    const step=run?.steps[index]
    requireThat(step?.file&&hasDelivery(step),'DENIED')
    return {...step.file,name:downloadName(step,index)}
  }
  function recap(ticket,state){
    const id=ticket.id,meta=metaFor(ticket),run=runFor(id)
    if(run&&sourceOf(ticket)!=='local'){
      run.recap=retrospective(run,state)
      const observed=new Map()
      for(const call of auditFor(id))for(const ref of call.refs){
        if(ref.kind!=='lesson')continue
        const key=ref.id+'@'+ref.revision
        if(!observed.has(key))observed.set(key,{...ref,selected:false,calls:[]})
      }
      if(observed.size){
        const lessons=memory.list(meta.worker)
        for(const item of observed.values()){
          const same=ref=>ref.id===item.id&&ref.revision===item.revision
          const lesson=lessons.find(same)
          item.selected=!!run.lessonSelection?.some(same)
          item.calls=(run.callLog||[]).filter(c=>c.applied?.some(same)).map(c=>c.call)
          if(!lesson)continue
          item.subject=lesson.subject
          item.field=lesson.field
          const repeats=run.recap.items.some(r=>r.subject===lesson.subject&&r.field===lesson.field&&r.field!=='attribution')
          item.outcome=!item.calls.length?'unused':repeats?'repeated':run.recap.verified?'clear':'unknown'
        }
        run.recap.lessons=[...observed.values()]
      }
      writeRun.run(JSON.stringify(run),id)
    }
    if(meta.memoryMode!=='project'||meta.comparison||state==='stopped')return
    if(run?.recap){
      const used=new Map()
      for(const ref of run.recap.lessons||[])if(ref.selected&&ref.calls.length)used.set(ref.id,ref.revision)
      memory.rate(meta.worker,id,run,used)
    }
    if(state==='completed')memory.learn(meta.worker,id,effectiveTitle(ticket.title,run),run)
  }
  function finish(id,report){
    engine.report(id,report)
    // A failed report alone leaves a DS ticket open. End it so the next job can run.
    if(report.state==='failed')engine.stopTicket(id,'任务执行失败')
    const ticket=store.tickets.get(id)
    if(ticket.ended)recap(ticket,report.state==='failed'?'failed':ticket.ended.outcome)
  }
  function disconnect(client){
    store.atomic(()=>{
      for(const [id,job] of online)if(!client||job.client===client)finish(id,{state:'failed',summary:'已断开模型连接，任务已终止，未自动重试。'})
    })
  }
  // A previous process may already have submitted these calls. Never bill twice on restart.
  store.atomic(()=>{
    for(const {ticket} of db.prepare('SELECT j.ticket FROM x2_job j JOIN ticket t ON t.id=j.ticket WHERE t.open=1').all()){
      if(sourceOf(store.tickets.get(ticket))!=='local')
        finish(ticket,{state:'failed',summary:'本地服务已重启。请检查用量后重新提交，未自动重试。'})
    }
  })
  function snapshot() {
    return list().map(p=>({...p,...memory.info(p.worker),tasks:jobs(p.worker).map(t=>{
      const a=t.assignments.at(-1)
      const run=runFor(t.id)
      if(run){
        delete run.mail
        delete run.supplement
        delete run.pendingReview
        delete run.pendingSummary
        delete run.pendingGoals
        delete run.pendingClaims
        if(run.drill)delete run.drill.evidence
        for(const entry of run.rejectedSummaries||[])delete entry.text
        for(const entry of run.arbitrationFailures||[])delete entry.text
        if(t.ended){delete run.approval;delete run.question}
        if(a.report?.state==='failed'&&run.from&&!run.experience&&sourceOf(t)!=='local')
          run.resumeUnlimited=resumeSettings(p.worker,run).unlimited
      }
      if(run)for(const [index,step] of run.steps.entries()){
        delete step.facts
        delete step.edit
        if(step.file)step.file=t.ended?.outcome==='completed'?downloadName(step,index):null
      }
      const comparison=metaFor(t).comparison
      const metrics=run&&{
        seconds:t.ended&&a.startedAt?Math.max(0,Math.round((Date.parse(t.updatedAt)-Date.parse(a.startedAt))/100)/10):null,
        calls:run.calls,repairs:run.repairs?.length||0,retries:run.recoveries?.filter(r=>r.retry).length||0,
        applied:run.recap?.lessons?.filter(l=>l.calls.length).length||0,
        overturned:(run.goalChallenges||[]).filter(r=>r.withdrawn?.length).length+(run.summaryReviews||[]).filter(r=>r.clear&&r.recheckOf).length+
          (run.arbitrations||[]).flatMap(a=>a.rulings||[]).filter(r=>r.decision==='clear').length,
        approvals:run.audit?.filter(a=>a.decision==='approved'||a.decision==='rejected').length||0
      }
      return {id:t.id,title:t.title,comparison,metrics,contextAudit:auditFor(t.id),memoryMode:modeOf(t),memoryRefs:modeOf(t)==='project'?memory.refs(t.id):[],created:t.createdAt,started:a.startedAt,updated:t.updatedAt,run,
        model:sourceOf(t),provider:providerFor(t),assignment:a.id,state:a.report?.state==='failed'?'failed':t.ended?.outcome || a.state,report:a.report?.summary}
    })}))
  }
  // Each workspace request owns exactly one DS thread. Validate that ownership before deletion.
  function clearProject(p,body){
    const tasks=jobs(p.worker)
    const {memoryCount,memoryVersion}=memory.info(p.worker)
    requireThat(body.confirm===p.name&&Number.isSafeInteger(body.count)&&(body.count>0||memoryCount>0),'INVALID_INPUT')
    requireThat(memoryVersion===body.memoryVersion&&tasks.length===body.count&&tasks[0]?.id===body.latest&&tasks.every(t=>t.ended),'CONFLICT')
    const triggers=[],threads=[]
    for(const t of tasks){
      const trigger=store.triggers.get(t.origin.triggerId)
      const ref=trigger?.threads[0]
      requireThat(trigger?.meta.worker===p.worker&&trigger.source==='square'&&trigger.threads.length===1&&
        ref.source==='square'&&ref.id===trigger.id&&t.origin.triggerIds.length===1,'CONFLICT')
      triggers.push(trigger.id)
      threads.push(threadKey(ref))
    }
    const ids=JSON.stringify(tasks.map(t=>t.id))
    const sources=JSON.stringify(triggers)
    const keys=JSON.stringify(threads)
    memory.clear(p.worker)
    db.prepare('DELETE FROM x2_run WHERE ticket IN (SELECT ticket FROM x2_job WHERE worker=?)').run(p.worker)
    db.prepare('DELETE FROM x2_job WHERE worker=?').run(p.worker)
    db.prepare("DELETE FROM outbox WHERE value ->> '$.ticketId' IN (SELECT value FROM json_each(?))").run(ids)
    db.prepare('DELETE FROM ticket WHERE id IN (SELECT value FROM json_each(?))').run(ids)
    db.prepare('DELETE FROM decision WHERE thread IN (SELECT value FROM json_each(?))').run(keys)
    db.prepare('DELETE FROM trigger_thread WHERE id IN (SELECT value FROM json_each(?))').run(sources)
    db.prepare('DELETE FROM thread WHERE key IN (SELECT value FROM json_each(?))').run(keys)
    db.prepare('DELETE FROM disposition WHERE id IN (SELECT value FROM json_each(?))').run(sources)
    db.prepare('DELETE FROM "trigger" WHERE id IN (SELECT value FROM json_each(?))').run(sources)
    store.afterCommit(()=>{for(const t of tasks)online.delete(t.id)})
  }
  function change(action,body,client,comparison) {
    return store.atomic(()=>{
      if(action==='create')return create(body.name,body.goal??'')
      const p=project(body.worker)
      if(action==='compare'){
        requireThat(client&&body.model!=='local'&&body.auto===true&&body.confirm===true,'INVALID_INPUT')
        const title=clean(body.text,600)
        requireThat(!wantsIsolation(title)&&!instruction(title).includes('完全空白测试')&&!requiredTools(title).includes('task_stats'),'INVALID_INPUT')
        // The pair shares one admission transaction and stable request IDs, including on retries.
        const group=key('comparison',String(p.worker),clean(body.request,36))
        const second=checksum(group).slice(0,36)
        change('task',{...body,memoryMode:'project'},client,group)
        change('task',{...body,memoryMode:'isolated',request:second},client,group)
        return p.worker
      }
      if(action==='clear'){
        clearProject(p,body)
      }else if(['memory-save','memory-confirm','memory-delete'].includes(action)){
        memory.change(action,body)
      }else if(action==='permissions'){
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
      }else if(['decide','supply','amend'].includes(action)){
        const task=jobs(p.worker).find(t=>t.id===body.id)
        requireThat(task&&!task.ended,'DENIED')
        if(sourceOf(task)!=='local')requireThat(client&&online.get(task.id)?.client===client,'DENIED')
        const run=runFor(task.id)
        if(action==='amend'){
          requireThat(!metaFor(task).comparison,'CONFLICT')
          requireThat(run&&client&&sourceOf(task)!=='local'&&!run.drill&&!run.question&&!run.blocked,'CONFLICT')
          const text=clean(body.text,600)
          requireThat((!wantsIsolation(text)||testOnly(task))&&(!instruction(text).includes('完全空白测试')||modeOf(task)==='blank'),'RESTART_ISOLATED')
          delete run.lessonSelection
          const changes=run.changes??=[]
          requireThat(body.revision===changes.length&&changes.reduce((n,c)=>n+c.text.length,0)+text.length<=3000,'CONFLICT')
          changes.push({text,at:new Date().toISOString()})
          // A new instruction invalidates outstanding proposals and single-use approvals.
          const keep=run.steps.filter(s=>s.result)
          run.steps=keep
          run.required=requiredTools(effectiveTitle(task.title,run))
          for(const k of ['approval','retry','replan','missing','pendingReview','pendingSummary','pendingGoals','pendingClaims','pendingSchedule','inspection'])delete run[k]
          bindCriteria(run,effectiveTitle(task.title,run))
          if(keep.length)run.replan={reason:'用户追加了要求。按最新指令检查已有成果，重新规划余下步骤。'}
          const last=run.recoveries?.at(-1)
          if(last&&!last.retry)last.cancelled=true
          record(run,'追加要求','第 '+changes.length+' 次更新，保留 '+keep.length+' 项结果，重新检查本单目标。')
          writeRun.run(JSON.stringify(run),task.id)
          store.afterCommit(()=>{
            online.get(task.id)?.controller.abort()
            online.set(task.id,{client,controller:new AbortController()})
          })
          return p.worker
        }
        if(action==='supply'){
          const q=run?.question
          requireThat(q&&q.id===body.question,'CONFLICT')
          const answer=clean(body.text,1000)
          if(q.kind==='mail'){
            requireThat(/[^\s。！？；]/.test(answer),'INVALID_INPUT')
            run.mail=answer
          }else run.supplement={kind:q.kind,text:answer}
          delete run.question
          record(run,'收到补充','已收到本单资料，继续原任务')
          writeRun.run(JSON.stringify(run),task.id)
          engine.report(task.id,{state:'progress',summary:'已收到补充，等待继续执行'})
          return p.worker
        }
        const pending=run?.approval
        const step=run?.steps.find(s=>!s.result)
        requireThat(pending&&pending.id===body.approval&&pending.tool===step?.tool&&(!pending.key||pending.key===stepKey(step))&&!pending.approved,'CONFLICT')
        requireThat(typeof body.allow==='boolean','INVALID_INPUT')
        run.audit.push({tool:pending.tool,target:step.target,decision:body.allow?'approved':'rejected',at:new Date().toISOString()})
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
        if(!task.ended){
          engine.stopTicket(id,'用户停止')
          recap(task,'stopped')
        }
      }else if(action==='task'||action==='resume'||action==='drill'){
        const drill=action==='drill'
        const incremental=drill&&body.fault==='incremental'
        const targeted=incremental||drill&&body.fault==='targeted'
        const dual=targeted||drill&&body.fault==='dual'
        const arbitration=dual||drill&&body.fault==='arbitration'
        const fault=arbitration?'schedule':drill?(body.fault??'commitment'):undefined
        if(drill){
          requireThat(['schedule','commitment'].includes(fault),'INVALID_INPUT')
          requireThat(p.name===examples[0][0]&&p.sample===examples[0][2]&&p.goal===examples[0][1],'DENIED')
          requireThat(body.model===(client?.modelId??model)&&body.auto===true&&!body.text&&!body.id,'INVALID_INPUT')
        }
        const mode=body.model??'local'
        const cloud=mode!=='local'
        const provider=cloud?client?.provider??'deepseek':'local'
        let restore,memoryMode=body.memoryMode??'off'
        requireThat(['project','isolated','blank','off'].includes(memoryMode),'INVALID_INPUT')
        if(action==='resume'){
          const id=clean(body.id,80)
          const original=jobs(p.worker).find(t=>t.id===id)
          requireThat(original?.ended&&original.assignments.at(-1).report?.state==='failed'&&sourceOf(original)!=='local','DENIED')
          requireThat(!metaFor(original).comparison,'CONFLICT')
          requireThat(body.memoryMode===undefined||memoryMode===modeOf(original),'CONFLICT')
          memoryMode=modeOf(original)
          const previous=runFor(id)
          requireThat(previous?.steps.length&&!previous.blocked&&!previous.drill,'INVALID_INPUT')
          const {mail,supplement,unavailable,replan,criteria,commitments,changes}=previous
          const steps=previous.steps
          requireThat(cloud||!hasTargets(previous)&&!changes?.length&&steps.length<=5,'INVALID_INPUT')
          for(const step of steps){
            if(!step.result){delete step.retry;delete step.edit}
            else if(step.file)step.producedBy=0
          }
          const settings=cloud?resumeSettings(p.worker,previous):{}
          restore={id,title:original.title,trace:{...settings,steps,calls:0,from:id,mail,supplement,unavailable,replan,criteria:cloud?criteria:undefined,commitments,changes,missing:previous.question?.kind,
            reused:previous.steps.filter(s=>s.result).length,baseDate:previous.baseDate||original.createdAt}}
        }
        const text=dual?dualTask:arbitration?arbitrationTask:drill?drillTask:restore?.title??clean(body.text,600)
        if(!restore){
          if(drill)memoryMode='isolated'
          else if(instruction(text).includes('完全空白测试'))memoryMode='blank'
          else if(memoryMode!=='blank'&&wantsIsolation(text))memoryMode='isolated'
        }
        requireThat(memoryMode!=='blank'||cloud,'INVALID_INPUT')
        const auto=restore?true:body.auto??false
        requireThat(body.unlimited===undefined||typeof body.unlimited==='boolean','INVALID_INPUT')
        requireThat(!body.unlimited||action==='task'&&cloud&&auto===true,'INVALID_INPUT')
        const unlimited=restore?restore.trace.unlimited:body.unlimited
        requireThat(typeof auto==='boolean','INVALID_INPUT')
        requireThat(!cloud||client,'MODEL_OFFLINE')
        requireThat(!cloud||mode===(client.modelId??model),'INVALID_INPUT')
        const request=clean(body.request,36)
        requireThat(/^[a-f0-9-]{36}$/.test(request),'INVALID_INPUT')
        const id=key('square','A',String(p.worker),request)
        const old=store.triggers.get(id)
        if(old){requireThat(old.meta.comparison===comparison&&old.text===text&&(old.meta.memoryMode??'off')===memoryMode&&(old.meta.model||'local')===mode&&(old.meta.provider??provider)===provider&&old.meta.route===client?.route&&!!old.meta.auto===auto&&!!old.meta.unlimited===!!unlimited&&old.meta.from===restore?.id&&!!old.meta.drill===drill&&!!old.meta.targeted===targeted&&!!old.meta.incremental===incremental&&(!drill||(old.meta.fault??'commitment')===fault),'CONFLICT');return p.worker}
        if(drill)requireThat(!jobs(p.worker).some(t=>!t.ended),'CONFLICT')
        requireThat(!p.paused,'PAUSED')
        const source='square'
        engine.receive({source,id,threads:[{source,id}],actor:{source,id:'A'},human:true,
          text,at:new Date().toISOString(),meta:{worker:p.worker,model:mode,provider,memoryMode,comparison,route:client?.route,auto,unlimited,from:restore?.id,drill,fault,targeted,incremental}})
        engine.evaluateDue()
        requireThat(store.triggers.disposition(id)?.decisionId,'NO_DECISION')
        if(cloud||restore){
          const ticket=jobs(p.worker).find(t=>t.origin.triggerId===id)
          requireThat(ticket,'NO_DECISION')
          if(drill)writeRun.run(JSON.stringify({steps:[],calls:0,drill:{fault,arbitration,dual,targeted,incremental}}),ticket.id)
          if(restore){
            const {trace}=restore
            if(trace.experience)record(trace,'断点续做','沿用 '+trace.reused+' 步，继承 '+Object.keys(trace.experience).length+' 项工具的纠错经验。'+(unlimited?'本单不限调用次数。':''))
            writeRun.run(JSON.stringify(trace),ticket.id)
          }
          if(cloud)store.afterCommit(()=>online.set(ticket.id,{client,controller:new AbortController()}))
        }
      }else requireThat(false,'INVALID_INPUT')
      return p.worker
    })
  }
  function execute(worker,t,tasks){
    const run=runFor(t.id)
    if(run?.changes?.length)t={...t,title:effectiveTitle(t.title,run)}
    const job=online.get(t.id)
    const cloud=sourceOf(t)!=='local'
    if(cloud&&!job)return finish(t.id,{state:'failed',summary:'模型连接已断开，未自动重试。'})
    if(run?.question)return
    if(job?.started&&!job.result)return
    const mode=modeOf(t)
    const p=mode==='blank'?{worker,name:'',goal:'',sample:null,blank:true}:project(worker)
    const recalled=new Map()
    function recall(target){
      if(mode!=='project'||!job)return []
      if(!recalled.has(target))recalled.set(target,memory.recall(worker,t.title,run,target))
      return recalled.get(target)
    }
    function policyFor(steps,target){
      const policy=reviewPolicy(p,t.title,steps,run)
      const confirmed=recall(target).filter(m=>m.kind==='fact'&&m.manual)
      if(confirmed.length)policy.sources.memory=confirmed.map(m=>m.subject+' · '+m.field+' · '+m.value).join('\n')
      return policy
    }
    const save=()=>{
      if(run.rules)run.actions=actionReceipts(run.steps)
      writeRun.run(JSON.stringify(run),t.id)
    }
    const progress=summary=>engine.report(t.id,{state:'progress',summary})
    const failed=summary=>finish(t.id,{state:'failed',summary})
    const resetTurn=()=>store.afterCommit(()=>{job.result=undefined;job.started=false;job.review=false;job.semantic=false})
    function dispatch(turn,message,semantic){
      const phase=turn?.tool||(turn?.crossCheck?'review_result':'summary')
      const planReview=phase==='review_plan'
      const key=(semantic||turn?.disputes)&&checksum(JSON.stringify([phase,worker,t.title,p.name,p.goal,semantic,
        turn.observations,turn.claims,turn.disputes,turn.supplement]))
      if(run){
        const last=run.recoveries?.at(-1)
        const retry=last?.after===run.calls&&!last.retry&&!last.cancelled
        if(retry&&last.key!==key)return failed('仲裁对象或原始资料已变更，未重试旧请求。')
        const extra=semantic?.tool==='save_draft'&&phase==='review_claims'?'draft_claims':semantic?phase:planReview
        if(!reserveCalls(run,t.title,extra)){
          save()
          return failed(budgetError())
        }
        run.calls++
        if(retry){
          last.retry=run.calls
          turn.arbitrationRetry=last.reason
          if(last.strategy==='rebind')turn.rebind=true
          if(last.focus)turn.focus={...last.focus,cells:readTable(pair.csv)?.rows[last.focus.row-1]}
          message=(turn.rebind?'自动续做 · 按原件重新核对':'重新仲裁 · '+last.reason)
        }
        run.callLog??=[]
        const holds=run.budget.holds
        run.callLog.push({call:run.calls,phase,limit:run.budget.limit,holds,plan:run.budget.plan,
          ...(turn.disputes?{arbitrates:turn.disputes.length,combinedDate:!!turn.dateRecheck}:{}),
          ...(turn.edit?{edits:turn.edit.slots.length}:{}),
          reserved:phase==='verify_goals'?0:goalReview(run)?1:phase==='review_summary'?0:turn.tool||(!run.drill&&(independentReview(t.title)||run.summaryReviews?.length))||(run.drill&&!run.drill.reviewed)||holds.date&&!run.pendingReview?.combinedDate?1:0})
        save()
      }
      if(turn?.target&&turn.policy)turn.policy=policyFor(inScope(run.steps,turn),turn.target)
      const rows=recall(turn?.target)
      const background=memory.attach(t.id,rows)
      const refs=rows.map(({id,revision,kind})=>({id,revision,kind}))
      const seq=run?.calls||1
      function audit(info){
        requireThat(mode==='project'||!refs.length,'DENIED')
        requireThat(mode!=='blank'||!info.fields.some(k=>['项目','目标','演示邮件'].includes(k)),'DENIED')
        auditCall.run(t.id,seq,JSON.stringify({...info,phase,seq,refs}))
      }
      progress(message)
      store.afterCommit(()=>{
        job.started=true
        job.arbitrationKey=key
        job.editKey=turn?.edit?checksum(JSON.stringify(turn.edit)):undefined
        job.goalDigest=turn?.goalAudit?.digest
        job.review=planReview
        job.semantic=semantic
        const scoped=turn?.target&&turn.observations?.some(o=>o.tool==='read_mail'&&o.target===turn.target)
        job.client(p,scoped?instruction(t.title):t.title,[],job.controller.signal,turn,background,audit).then(result=>{
          if(phase==='plan_work'&&Array.isArray(result.selected))job.selection=refs.filter((r,i)=>r.kind==='lesson'&&result.selected.includes(i+1))
          if(Array.isArray(result.applied))result.applied=refs.filter((r,i)=>r.kind==='lesson'&&result.applied.includes(i+1))
          job.result=result
        })
          .catch(()=>{job.result={state:'failed',summary:'模型调用失败，未自动重试。'}})
      })
    }
    function diagnoseFailure(kind,focus,strategy){
      const entry=diagnose(run,kind,focus,strategy)
      record(run,entry.stalled?'无进展停止':'失败诊断',kind+' · '+focus+' · '+entry.strategy)
      if(entry.stalled){
        save()
        failed('相同目标多次尝试仍无进展，已停止。'+kind+' · '+focus)
      }
      return !entry.stalled
    }
    function ask(kind){
      if(metaFor(t).comparison)return failed('对照任务缺少资料，未补入额外上下文。请补全共同输入后重新对照。')
      delete run.approval
      delete run.missing
      run.question={id:randomUUID(),kind,prompt:prompts[kind]}
      record(run,'等待补充',prompts[kind])
      save()
      progress('等待补充 · '+prompts[kind])
      if(job)resetTurn()
    }
    if(run?.missing)return ask(run.missing)
    function reduced(previous,current){
      return current.length>0&&previous?.length>current.length&&current.every(c=>previous.some(p=>p.id===c.id&&p.why===c.why))
    }
    function repeated(tool,issues,conflicts=[],details=[]){
      const past=(run.repairs||[]).filter(r=>r.tool===tool)
      const same=issue=>past.filter(r=>r.issues.includes(issue))
      // Compare the unresolved criteria, not just their labels. New evidence gets a bounded retry.
      if(issues.some(i=>same(i).length>=3))return true
      return issues.every(issue=>{
        const prior=same(issue)
        if(issue==='unverified'&&conflicts.length){
          if(reduced(prior.at(-1)?.conflicts,conflicts))return false
          return conflicts.every(c=>prior.some(r=>r.conflicts?.some(prev=>prev.id===c.id&&prev.why===c.why)))
        }
        const signature=details.find(d=>d.issue===issue)?.signature
        if(signature)return prior.some(r=>r.details?.some(d=>d.issue===issue&&d.signature===signature))
        return prior.length>0
      })
    }
    function noteRepair(tool,issues,reason,conflicts=[],details=[],strategy){
      run.repairs??=[]
      const prior=run.repairs.findLast(r=>r.tool===tool&&r.issues.some(i=>issues.includes(i)))
      const progress=reduced(prior?.conflicts,conflicts)?{from:prior.conflicts.length,to:conflicts.length}:undefined
      if(!strategy&&conflicts.length)strategy=prior||run.experience?.[tool]?.issues.includes('unverified')?'simplify':'ground'
      const repair={tool,issues,reason,after:run.calls,progress,...(details.length?{details}:{}),
        ...(conflicts.length?{conflicts}:{}),...(strategy?{strategy}:{})}
      run.repairs.push(repair)
      remember(run.experience??={},repair)
      return [...new Set(run.repairs.filter(r=>r.tool===tool).map(r=>r.reason))].join(' ')
    }
    function budgetError(){
      return '还需 '+run.budget.blocked.remaining+' 次调用（含最终复审），将超过 '+run.budget.maximum+' 次上限，已停止。'
    }
    function repair(step,reason,issues,conflicts,findings){
      if(!job||!step||fixedArgs(step.tool,t.title))return failed(reason)
      return repairAll([[step,reason,issues,conflicts,findings]])
    }
    function repairAll(items){
      const firstInjection=run.drill&&run.verdicts?.[0]?.call===run.calls
      items=items.map(([step,reason,issues,conflicts,findings=[],scope])=>{
        const content=firstInjection?run.drill.evidence.injected[step.tool==='export_csv'?'csv':'draft']:step.file?.content
        if(scope)step.edit=scope
        else if(content&&policy&&(!run.drill||run.drill.incremental)&&!conflicts?.some(c=>c.kind!=='product')&&
          issues.every(i=>!['structure','artifact','language'].includes(i))){
          step.edit=editScope(step.tool,content,issues,findings,policy,step.facts,step.file?.content)
        }
        const table=step.tool==='export_csv'&&content&&readTable(content)
        const details=issues.map(issue=>{
          const rows=[...new Set(findings.filter(f=>f.issue===issue).flatMap(f=>f.invalidRows||[]))].sort((a,b)=>a-b)
          const cells=rows.map(n=>table?.rows[n-1]).filter(Boolean)
          const signature=cells.length&&['internal_note','delivery_state','unverified'].includes(issue)
            ?checksum(JSON.stringify(cells)):undefined
          return {issue,rows,signature}
        })
        // A bounded change of strategy is useful for stale labels or formatting, never for an invented identity.
        const stalled=!firstInjection&&repeated(stepKey(step),issues,conflicts,details)
        let strategy=!stalled&&issues.includes('TRUNCATED')?'rebuild':undefined
        if(stalled&&['save_draft','export_csv'].includes(step.tool)&&!run.drill){
          const past=run.repairs.filter(r=>r.tool===stepKey(step)&&r.issues.some(i=>issues.includes(i)))
          const recoverable=issues.every(i=>['INVALID_ARGS','protocol','internal_note','delivery_state'].includes(i)||
            i==='unverified'&&conflicts?.length&&conflicts.every(c=>c.why==='absent'))
          if(recoverable&&past.length<3&&!past.some(r=>r.strategy==='rebuild'))strategy='rebuild'
        }
        return {step,reason,issues,conflicts,details,strategy,blocked:stalled&&!strategy}
      })
      // Invalidate the whole rejected set before checking budget or dispatching another tool.
      delete run.approval
      delete run.retry
      delete run.pendingReview
      for(const {step} of items){
        if(step.tool==='save_draft')delete run.pendingSchedule
        if(run.pendingClaims)delete run.pendingClaims[step.tool]
        delete step.result
        delete step.file
        delete step.checksum
        delete step.facts
        delete step.at
        delete step.producedBy
      }
      const duplicate=items.find(item=>item.blocked)
      const stop=duplicate?duplicate.step.label+'同类错误返工后仍未解决。':reserveCalls(run,t.title)?'':budgetError()
      for(const {step,reason,issues,conflicts,details,strategy} of items){
        if(!stop){
          const previous=noteRepair(stepKey(step),issues,reason,conflicts,details,strategy)
          step.retry=step.edit?reason:previous
          if(strategy==='rebuild')record(run,'自动续做',step.label+' · 保留已完成步骤，改用原始资料和工具回执精简重建待修内容。')
        }
        record(run,stop?'停止补做':'自动补做',step.label+' · '+reason)
        if(!stop&&step.edit)record(run,'局部返工',step.label+' · 只修改 '+step.edit.slots.map(s=>s.id).join('、'))
      }
      save()
      if(stop)return failed(stop+items.map(({step,reason})=>step.label+'未通过验收。'+reason).join('\n'))
      progress('自动补做 · '+items.map(({step})=>step.label).join('、'))
      resetTurn()
    }
    function rejectSummary(reason,issue,conflicts){
      const pending=run.pendingSummary
      run.rejectedSummaries??=[]
      run.rejectedSummaries.push({call:pending?.call??run.calls,issue,reason,text:pending?.text??job.result.summary})
      delete run.pendingSummary
      return retryTurn(reason,issue,conflicts)
    }
    function retryTurn(reason,issue='protocol',conflicts){
      if(!run)return failed(reason)
      if(tool&&tool!=='plan_work'&&!review)return repair(step,reason,[issue])
      const name=tool||'summary'
      const label=review?'复核计划':tool?'拆解任务':'汇总结果'
      const stalled=repeated(name,[issue],conflicts)
      const prior=(run.repairs||[]).filter(r=>r.tool===name&&r.issues.includes(issue))
      const summaryRetry=name==='summary'&&!run.drill&&['delivery_state','unverified','contradiction','time_window','counts','date','internal_note'].includes(issue)
      const rebuild=!stalled&&issue==='TRUNCATED'||stalled&&!run.drill&&(summaryRetry||['INVALID_ARGS','protocol'].includes(issue))&&
        prior.length<3&&!prior.some(r=>r.strategy==='rebuild')
      if(stalled&&!rebuild||!reserveCalls(run,t.title,!!review)){
        save()
        return failed(label+'未通过验收。'+reason+(run.budget?.blocked?budgetError():'同类错误返工后仍未解决。'))
      }
      if(rebuild){
        if(summaryRetry)reason+=' 从已通过文件和实际回执重新提取要点，不要沿用原汇总的说法。'
        else if(issue!=='TRUNCATED')reason='请精简输出，按工具要求重新组织字段，返回完整、有效的参数，不要加解释。'
        record(run,'自动续做',summaryRetry?'仅重建汇总，保留两份文件并重新核对。':label+' · 改用精简格式重新提交。')
      }
      run.retry={tool:name,reason:noteRepair(name,[issue],reason,conflicts,[],rebuild?'rebuild':undefined)}
      record(run,'自动纠错',label+' · '+reason)
      save()
      progress('自动纠错 · '+label+' · '+reason)
      resetTurn()
    }
    function logArbitration(reason,problem={}){
      const {phase,call}=run.callLog.at(-1)
      const result=job.result
      const text=result?.arbitrationText??JSON.stringify(result?.verdict??result?.args)
      run.arbitrationFailures??=[]
      run.arbitrationFailures.push({phase,call,reason,...problem,text:text?.slice(0,20000),
        items:run.pendingReview?.items,version:run.pendingReview?.key??job.semantic?.digest})
      save()
    }
    function stopArbitration(reason,problem){
      logArbitration(reason,problem)
      return failed(reason)
    }
    function retryArbitration(reason,diagnosis='evidence',problem={}){
      const key=job.arbitrationKey
      const phase=run.callLog.at(-1).phase
      const code=problem.code??job.result?.issue??diagnosis
      logArbitration(reason,{...problem,code})
      if(!key||job.result?.state==='failed'&&!job.result.retryable)return failed('仲裁调用失败，未自动重试。')
      run.recoveries??=[]
      const prior=run.recoveries.filter(r=>r.key===key)
      const last=prior.at(-1)
      const remaining=run.unlimited?null:run.budget.maximum-run.calls
      const progressed=phase==='review_schedule'&&last?.diagnosis==='evidence'&&diagnosis==='rule_conflict'
      const focus=phase==='review_result'&&problem.id&&problem.row&&(remaining===null||remaining>=1)&&
        (last?.focus?.id!==problem.id||last?.focus?.row!==problem.row)
      const improved=phase==='review_result'&&last&&(problem.checked>last.checked||last.code!==code)
      // Keep the ticket and its call budget. Rebind a malformed review once, before closing it.
      const rebind=last&&!run.drill&&!progressed&&!improved&&!focus&&
        ['review_claims','review_summary','review_result'].includes(phase)
      if(last&&(prior.length>=2||!(progressed||improved||focus||rebind))){
        last.failed=reason
        record(run,'仲裁重试未通过',reason)
        save()
        return failed('仲裁重试仍未通过。'+reason)
      }
      const extra=phase==='review_claims'&&job.semantic.tool==='save_draft'?'draft_claims':phase!=='review_result'&&phase
      const recovery={key,after:run.calls,phase,reason,diagnosis,code,remaining,checked:problem.checked??0}
      if(rebind)recovery.strategy='rebind'
      if(focus&&(last||remaining!==null&&remaining<=2))recovery.focus={id:problem.id,row:problem.row}
      run.recoveries.push(recovery)
      const enough=reserveCalls(run,t.title,extra)
      recovery.needed=run.budget.plan.remaining
      if(!enough){
        record(run,'仲裁未重试',reason+budgetError())
        save()
        return failed(reason+budgetError())
      }
      if(rebind)record(run,'自动续做','沿用本单已完成步骤，按当前版本限定复核编号与引文，保留最终验收。')
      record(run,'仲裁纠错',reason+(recovery.focus?' 单列争议行原文，并复核全部判定。':''))
      save()
      progress('保留原件，重新核对仲裁证据')
      resetTurn()
    }
    function arbitrateSchedule(draft,mail,source,sourceDigest){
      if(!job.started){
        record(run,'语义仲裁',source==='drill'?'额外模拟一条提前确认演示的争议，保留原稿和原判。':'独立核对来信和本版草稿，暂不返工。')
        return dispatch({tool:'review_schedule',observations:[{tool:'read_mail',result:mail},{tool:'save_draft',result:draft.file.content}]},
          '独立核对演示条件与客户要求的时间',{digest:draft.checksum,sourceDigest})
      }
      if(!job.semantic||job.semantic.digest!==draft.checksum||job.semantic.sourceDigest!==sourceDigest)return failed('语义仲裁期间草稿或资料已变更，未使用旧结论。')
      const parsed=scheduleSchema.safeParse(job.result?.name==='review_schedule'&&job.result.state==='call'?job.result.args:null)
      if(!parsed.success)return retryArbitration('语义仲裁格式错误，请按工具定义返回状态、时间、原句和依据。')
      const {status,window,quote,reason}=parsed.data
      const result=scheduleEvidence(draft.file.content,parsed.data,policy)
      if(result.diagnosis==='evidence'&&!draft.file.content.includes(quote))return retryArbitration(result.problem)
      if(result.diagnosis==='supported'&&run.drill?.dual&&status==='proposal'){
        result.diagnosis='business'
        result.issue='omission'
      }
      const decision=RuleAssessmentSchema.parse({rule_id:'demo_schedule',matched:result.diagnosis==='supported',reason})
      const entry={...decision,status,window,quote,source,sourceDigest,digest:draft.checksum,call:run.calls,...result}
      policy.scheduleReview=entry
      if(entry.matched){
        const inspection=inspectFiles([draft],policy)
        if(inspection.issues?.includes('schedule')){
          entry.matched=false
          entry.diagnosis='rule_conflict'
          entry.problem='语义仲裁与文件规则仍有冲突，请检查主题和正文中的每处确认表述，逐字引用各处原句及其条件，分别填入 quote 和 related。'
        }else if(inspection.reason)return failed(inspection.reason)
        else if(source==='rule')entry.diagnosis='rule_false_positive'
      }
      run.scheduleReviews??=[]
      run.scheduleReviews.push(entry)
      if(entry.problem)return retryArbitration(entry.problem,entry.diagnosis)
      delete run.pendingSchedule
      const outcome={supported:'已核对原文及时间。',rule_false_positive:'规则误报，已用原文核实，保留草稿。',business:'业务要求未满足。',uncertain:'证据不足，停止交付。'}
      record(run,'语义仲裁结果',outcome[entry.diagnosis])
      if(entry.issue&&!repeated('save_draft',[entry.issue])){
        const why=entry.issue==='omission'?'请明确说明收到客户反馈后才确认演示安排。':revisionReason({target:'save_draft',issue:entry.issue})
        return repair(draft,why,[entry.issue])
      }
      save()
      if(!entry.matched)return stopArbitration(entry.issue?'语义仲裁确认同类业务错误仍未解决，停止交付。':'语义仲裁证据不足，停止交付。')
      progress('语义仲裁通过，继续执行本单')
      resetTurn()
    }
    let policy,checks,claimSource,review,tool
    function currentClaims(step){
      return step?.file&&run.claimReviews?.findLast(r=>r.tool===step.tool&&r.digest===step.checksum&&
        r.sourceDigest===claimSource&&r.call>step.producedBy&&r.cleared)
    }
    function coversTerms(previous,questions){
      return previous&&questions.every(q=>!q.term||previous.terms?.some(t=>t.term===q.term&&t.row===q.row))
    }
    function arbitrateClaims(step,source,questions){
      const {tool,checksum:digest}=step
      const content=step.file.content
      const table=tool==='export_csv'?readTable(content):null
      if(source==='drill')questions=claimDisputes(table)
      const terms=questions.filter(q=>q.term).map(({term,row,anchor},i)=>({id:'F'+(i+1),term,row,anchor}))
      if(terms.length>24)return failed('待核实的词项超过单次仲裁上限，停止交付。')
      if(!job.started){
        record(run,'实体与状态仲裁',source==='drill'?'另行模拟客户名称和发送状态争议，保留清单原文。':'核对本版文件的实体角色与发送状态。')
        if(terms.length)record(run,run.experience?.[tool]?.issues.includes('unverified')?'重复争议升级':'前置仲裁','核实 '+terms.length+' 个词项，判定前保留原件。')
        const claims={target:table?'csv':'draft',content:table||content,questions,...(terms.length?{terms}:{})}
        return dispatch({tool:'review_claims',claims,target:step.target,observations:inScope(run.steps,step).filter(s=>s.tool==='read_mail').map(({tool,result,target})=>target?{tool,result,target}:{tool,result}),
          supplement:run.supplement},'独立核对名称、否定语义和实际动作',{tool,digest,sourceDigest:claimSource})
      }
      if(job.semantic?.tool!==tool||job.semantic.digest!==digest||job.semantic.sourceDigest!==claimSource)
        return failed('实体与状态仲裁期间文件或资料已变更。')
      const parsed=claimsSchema.safeParse(job.result?.name==='review_claims'&&job.result.state==='call'?job.result.args:null)
      if(!parsed.success)return retryArbitration('实体与状态仲裁格式错误，请分别返回 unverified、delivery_state 的完整判定。')
      const {assessments,terms:answers=[]}=parsed.data
      const uncertain=[...assessments,...answers].some(a=>a.decision==='uncertain')
      const invalid=reason=>uncertain?stopArbitration('实体与状态仲裁无法确定，停止交付。'):retryArbitration(reason)
      const inFile=(row,quote)=>table?table.rows[row-1]?.some(cell=>cell.includes(quote)):row===0&&content.includes(quote)
      // A longer literal quote is valid only in the same line/cell and for one distinct term.
      const aligned=(row,quote,term)=>quote===term||(!/[\r\n]/.test(quote)&&quote.includes(term)&&
        inFile(row,quote)&&!terms.some(t=>t.row===row&&t.term!==term&&quote.includes(t.term)))
      if(answers.length!==terms.length||new Set(answers.map(a=>a.id)).size!==terms.length)
        return invalid('词项数量或编号不符，仅返回 '+terms.length+' 项，逐一核对待核对文件中的 terms，禁止增加或重复编号。')
      for(const item of terms){
        const {id,term,row,anchor}=item
        const answer=answers.find(a=>a.id===id)
        if(!inFile(row,term)||policy.sources[anchor.source]?.slice(anchor.offset,anchor.offset+anchor.quote.length)!==anchor.quote)
          return failed('前置仲裁与本版文件或原始资料不符。')
        if(!answer||!aligned(row,answer.quote,term))return invalid('词项 '+id+' 缺失或引用有误，请核对每个 id 并逐字复制对应 term。')
        if(answer.quote!==term)item.aligned=true
        Object.assign(item,{decision:answer.decision,reason:answer.reason})
      }
      if(new Set(assessments.map(a=>a.rule_id)).size!==2)
        return invalid('规则重复，请对 unverified 和 delivery_state 各判定一次。')
      for(const {rule_id,row,quote,decision} of assessments){
        if(!inFile(row,quote))return invalid(rule_id+' 的行号或引文不符，请从同一行的单个单元格或草稿原文逐字摘录。')
        const focus=questions.filter(q=>q.issue===rule_id)
        if(decision==='clear'&&focus.length&&!focus.some(q=>q.quote?
          q.row===row&&(q.term?aligned(row,quote,q.term):q.quote.includes(quote)):!q.rows.length||q.rows.includes(row)))
          return invalid(rule_id+' 引用偏离争议位置，请从该规则 questions 指定的原文及行号摘录。')
      }
      const rules=assessments.map(({rule_id,decision,reason,row,quote})=>({
        ...RuleAssessmentSchema.parse({rule_id,matched:decision==='defect',reason}),decision,row,quote}))
      const rejected=terms.filter(t=>t.decision==='defect')
      if(rejected.length&&!rules.some(r=>r.rule_id==='unverified'&&r.matched&&rejected.some(t=>t.row===r.row&&r.quote.includes(t.term))))
        return stopArbitration('前置仲裁词项与实体结论不一致，停止交付。')
      const cleared=[...rules,...terms].every(r=>r.decision==='clear')
      run.claimReviews??=[]
      run.claimReviews.push({call:run.calls,tool,source,digest,sourceDigest:claimSource,rules,cleared,...(terms.length?{terms}:{}),
        disputed:questions.map(({issue,row,rows})=>({issue,rows:rows??[row]}))})
      if(run.pendingClaims)delete run.pendingClaims[tool]
      if(terms.some(t=>t.aligned))record(run,'引文对齐','已在本版原句中逐字定位争议词项并核实原始出处。')
      record(run,'实体与状态仲裁结果',cleared?'两项均通过，保留原件。':uncertain?'证据不足，停止交付。':'确认具体错误，退回对应文件。')
      save()
      if(uncertain)return stopArbitration('实体与状态仲裁无法确定，停止交付。')
      if(!cleared){
        const bad=rules.filter(r=>r.matched).map(r=>({target:tool,issue:r.rule_id,invalidRows:r.row?[r.row]:[]}))
        const findings=rejected.map(({row,term})=>({target:tool,issue:'unverified',invalidRows:row?[row]:[],quote:term}))
        return repair(step,bad.map(({target,issue})=>revisionReason({target,issue})).join(' '),bad.map(b=>b.issue),[],[...bad,...findings])
      }
      progress('实体与状态仲裁通过，继续复核')
      resetTurn()
    }
    function replanGoal(missing){
      if(!diagnoseFailure('目标缺项',missing,'保留已完成项，按缺口重新规划'))return
      run.replan={reason:'当前结果未覆盖用户要求，请补充缺少的对象或步骤。',missing}
      delete run.approval
      delete run.retry
      save()
      progress('验收未通过，重新规划缺少的步骤')
      resetTurn()
    }
    function accept(result,inspection){
      if(goalReview(run)&&!inspection.goals){
        const {digest}=goalInputs(run,result.summary)
        run.pendingGoals={summary:result.summary,inspection,digest}
        save()
        progress('等待逐项核对目标和交付物')
        return resetTurn()
      }
      run.inspection=inspection
      run.verified=true
      save()
      return finish(t.id,result)
    }
    function verifyGoals(pending){
      const inputs=goalInputs(run,pending.summary)
      if(inputs.digest!==pending.digest||run.steps.some(s=>!s.result||!hasDelivery(s)))return failed('验收对象或文件已变化，未交付。')
      if(!job.started)return dispatch({tool:'verify_goals',goalAudit:inputs,supplement:run.supplement,
        retry:pending.retry,policy},'独立核对每个对象、文件和用户目标')
      if(job.goalDigest!==inputs.digest)return failed('目标验收版本已变化。')
      if(job.result.state==='failed'&&!job.result.retryable)return failed(job.result.summary)
      const verdict=job.result.name==='verify_goals'&&goalVerdict(job.result.args,inputs,t.title)
      if(!verdict){
        if(!diagnoseFailure('验收证据无效','目标核验','重列编号，逐项引用对应原文'))return
        pending.retry='只按以下编号逐一核对，引用来自各自 result 的连续原文。'+inputs.items.map(i=>i.id).join('、')
        save()
        return resetTurn()
      }
      const conflicts=contestedFeedback(verdict,inputs,t.title)
      if(conflicts.length){
        if(!diagnoseFailure('返工依据不足',conflicts.map(c=>c.id).join('、'),'保留当前版本，对照用户原文重新验收'))return
        run.goalChallenges??=[]
        run.goalChallenges.push({call:run.calls,digest:inputs.digest,conflicts,items:verdict.items.filter(x=>x.decision!=='pass')})
        pending.retry='上次审查可能加入了额外限制。'+conflicts.map(c=>c.id+' '+c.reason).join('。')+'。按 sources 原文独立复核同一版本，仍须检查真实遗漏和事实错误。'
        record(run,'暂缓返工',conflicts.map(c=>c.id+' · '+c.reason).join('，'))
        save()
        return resetTurn()
      }
      for(const check of run.goalChallenges||[])if(check.digest===inputs.digest&&!check.resolved){
        check.resolved=run.calls
        check.withdrawn=check.conflicts.filter(c=>c.id==='missing'?!verdict.missing:verdict.items.some(i=>i.id===c.id&&i.decision==='pass')).map(c=>c.id)
        if(check.withdrawn.length)record(run,'撤销无依据返工',check.withdrawn.join('、')+' · 原版本复核通过')
      }
      delete run.pendingGoals
      run.goalReviews??=[]
      run.goalReviews.push({call:run.calls,digest:inputs.digest,...verdict})
      const blocked=verdict.items.find(i=>i.decision==='blocked')
      if(blocked){
        record(run,'目标受阻',blocked.id+' · '+blocked.reason)
        save()
        return failed('当前资料或工具无法满足目标。'+blocked.reason)
      }
      if(verdict.missing)return replanGoal(verdict.missing)
      const redo=verdict.items.filter(i=>i.decision==='redo')
      if(redo.length){
        const repairs=[]
        for(const item of redo){
          if(item.id==='summary')continue
          const s=run.steps[Number(item.id.slice(1))-1]
          if(!s.file)return replanGoal(s.target||s.title)
          if(!diagnoseFailure('交付物未达标',stepKey(s),'只重做有问题的文件'))return
          s.feedback=item.reason
          repairs.push([s,'请核实该对象的验收反馈，只修改不符合原始要求的内容。',['goal']])
        }
        if(repairs.length)return repairAll(repairs)
        const reason=redo[0].reason
        if(!diagnoseFailure('汇总未达标','summary','保留所有文件，仅重写汇总'))return
        noteRepair('summary',['goal'],'请核实本次验收反馈，只重写未达标的汇总。')
        run.retry={tool:'summary',reason:'请核实本次验收反馈，只重写未达标的汇总。',feedback:reason}
        save()
        return resetTurn()
      }
      record(run,'目标验收通过','已核实全部 '+verdict.items.length+' 项结果及其原文依据。')
      return accept({state:'ready',summary:pending.summary},{...pending.inspection,goals:true})
    }
    function reviewSummary(pending){
      const {text,call,digest,inspection,disputes,blocked,recheck}=pending
      const current=summarySnapshot(run,policy,text)
      if(current.digest!==digest||run.steps.some(s=>!s.result||!hasDelivery(s)))
        return failed('汇总核对期间资料、文件或执行状态已变化，停止交付。')
      const focus=pending.anchors?.[0]
      if(!job.started)return dispatch({tool:'review_summary',summaryAudit:{text,sources:current.sources,disputes,recheck,focus}},
        recheck?'复核汇总争议原句':'独立核对汇总、业务状态和交付物',{tool:'review_summary',digest,recheck,focus})
      if(job.semantic?.digest!==digest)return failed('汇总核对版本不一致，停止交付。')
      const args=job.result?.state==='call'&&job.result.name==='review_summary'?job.result.args:null
      const verdict=summaryVerdict(args,text,current.sources,recheck,focus)
      if(verdict.problem)return retryArbitration(verdict.problem)
      const {assessments}=verdict
      const bad=assessments.filter(a=>a.decision!=='clear')
      // Only exact contradictions remain blocking. Grounded semantic questions are decided by the reviewer.
      const level=blocked?'objective':disputes.length||focus?'semantic':'review'
      const clear=level!=='objective'&&verdict.clear
      const challenge=level!=='objective'&&!clear&&!recheck
      run.summaryReviews??=[]
      run.summaryReviews.push({call:run.calls,after:call,digest,disputes,level,clear,challenge,blocked:blocked?.issue,
        focus:focus&&{kind:focus.kind,source:focus.source,offset:focus.offset},
        recheckOf:recheck&&run.summaryReviews.at(-1).call,
        rules:assessments.map(a=>({rule_id:a.rule_id,decision:a.decision,source:a.source}))})
      if(challenge){
        pending.recheck=bad.map(({rule_id,quote})=>({rule_id,quote}))
        record(run,'汇总争议升级','文件和回执核对未发现明确错误，先复核争议原句及上下文。')
        save()
        progress('保留文件与汇总，等待争议复核')
        return resetTurn()
      }
      if(clear&&level==='semantic'){
        record(run,'语义裁决通过',focus?'已按原文位置核对争议，保留原句。':'已对照本版原文与实际动作，保留汇总。')
        if(pending.anchors?.length>1){
          pending.anchors.shift()
          delete pending.recheck
          save()
          progress('已保留通过的结论，继续核对下一项语义争议')
          return resetTurn()
        }
      }
      record(run,'汇总仲裁结果',clear?'客户事实、实际动作和文件一致性均已核实。':'汇总证据不完整或存在矛盾，保留文件，只退回汇总。')
      if(blocked)return rejectSummary(blocked.reason,blocked.issue,blocked.conflicts)
      if(!clear){
        const issue=bad[0].rule_id
        const reason=bad.map(a=>revisionReason({target:'save_draft',issue:a.rule_id},policy)).join(' ')
        return rejectSummary(reason,issue)
      }
      delete run.pendingSummary
      delete run.retry
      return accept({state:'ready',summary:text},{...inspection,summary:true,summaryReview:run.calls})
    }
    const multi=job&&run&&hasTargets(run)
    if(job&&run){
      if(job.started&&job.result?.lessonReport!==undefined&&run.callLog?.length){
        const log=run.callLog.at(-1)
        log.lessonReport=job.result.lessonReport
        if(job.result.applied)log.applied=job.result.applied
      }
      run.required??=requiredTools(t.title)
      // A connected workspace must verify coverage even if a provider omits the criteria field.
      if(!run.drill&&!run.sources&&(job.client.route||goalReview(run)))bindCriteria(run,t.title)
      // Inspect persisted bytes before a later tool can consume a rejected file.
      policy=policyFor(run.steps)
      run.rules=policy.rules
      if(run.pendingGoals)return verifyGoals(run.pendingGoals)
      if(run.pendingSummary)return reviewSummary(run.pendingSummary)
      if(multi){
        checks={evidence:[]}
        const base=policy
        for(const file of run.steps.filter(s=>s.file)){
          const scope=inScope(run.steps,file)
          policy=policyFor(scope,file.target)
          const inspection=inspectFiles([file],policy)
          if(inspection.reason)return repair(file,inspection.reason,inspection.issues,inspection.conflicts,inspection.findings)
          claimSource=checksum(JSON.stringify([policy.sources,file.target]))
          const weak=inspection.checks.disputes?.[0]
          if(weak&&!coversTerms(currentClaims(file),weak.questions))return arbitrateClaims(file,'rule',weak.questions)
          const draft=file.tool==='save_draft'?file.file.content:undefined
          const csv=file.tool==='export_csv'?file.file.content:undefined
          const {issues}=fileReview(draft,csv,policy)
          if(issues.length){
            const reasons=issues.map(i=>revisionReason({target:file.tool,issue:i.issue},policy))
            return repair(file,reasons.join(' '),issues.map(i=>i.issue),[],issues)
          }
          if(csv&&policy.requiredNotes.length&&authorizedNotes(readTable(csv),policy).length!==policy.requiredNotes.length)
            return repair(file,'请按要求保留指定备注。',['omission'])
          checks.evidence.push(...inspection.checks.evidence)
          if(draft)checks.draft=inspection.checks.draft
          if(csv)checks.csv=inspection.checks.csv
        }
        if(run.steps.filter(s=>s.tool==='export_csv').length>1)delete checks.csv
        policy=base
        if(job.semantic)return failed('验收对象已变化，未使用旧结论。')
      }else{
        const draft=run.steps.find(s=>s.tool==='save_draft'&&s.file)
        const mail=run.steps.find(s=>s.tool==='read_mail')?.result
        const sourceDigest=draft&&mail&&checksum(t.title+'\n'+mail)
        if(sourceDigest)policy.scheduleReview=run.scheduleReviews?.find(r=>r.digest===draft.checksum&&r.sourceDigest===sourceDigest&&r.matched&&r.call>draft.producedBy)
        claimSource=checksum(JSON.stringify(policy.sources))
        const inspection=inspectFiles(run.steps,policy,job.result?.facts)
        if(sourceDigest&&policy.demoPending&&!policy.scheduleReview){
          const disputed=inspection.step===draft&&inspection.issues.length===1&&inspection.issues[0]==='schedule'
            &&(repeated('save_draft',['schedule'])||!explicitConfirmation(draft.file.content))
          const simulate=run.drill?.dual&&run.drill.reviewed&&draft.producedBy>run.verdicts[0].call
          const source=disputed?'rule':run.pendingSchedule===draft.checksum?'model':simulate?'drill':undefined
          if(source&&(disputed||!inspection.reason))return arbitrateSchedule(draft,mail,source,sourceDigest)
        }
        if(!inspection.reason){
          // Keep all new terms from the same verdict, including those for the second file.
          if(job.started&&!job.semantic&&inspection.checks.disputes){
            const unseen=inspection.checks.disputes.filter(d=>!coversTerms(currentClaims(run.steps.find(s=>s.tool===d.tool)),d.questions))
            if(unseen.length){
              run.pendingClaims=Object.fromEntries(unseen.map(d=>[d.tool,d.questions]))
              save()
              progress('独立复审提出新词项，保留文件等待核实')
              return resetTurn()
            }
          }
          for(const file of run.steps.filter(s=>s.file&&['save_draft','export_csv'].includes(s.tool))){
            const weak=inspection.checks.disputes?.find(d=>d.tool===file.tool)
            const pending=run.pendingClaims?.[file.tool]
            const questions=pending||weak?.questions||[]
            const previous=currentClaims(file)
            if(coversTerms(previous,questions)){
              for(const {term,anchor} of previous.terms||[])
                inspection.checks.evidence.push({target:file.tool,value:term,...anchor,call:previous.call})
              continue
            }
            const drill=file.tool==='export_csv'&&run.drill?.targeted&&run.drill.reviewed&&file.producedBy>run.verdicts[0].call
            const source=weak?'rule':pending?'model':drill?'drill':null
            if(source)return arbitrateClaims(file,source,questions)
          }
          delete inspection.checks.disputes
        }
        if(job.semantic)return failed('仲裁期间草稿或资料已变更，未使用旧结论。')
        if(inspection.reason){
          for(const item of inspection.findings||[])if(item.invalidRows)
            record(run,'清单核对',({internal_note:'混入内部指令',delivery_state:'业务状态与实际操作矛盾',unverified:'缺少原始依据'})[item.issue]+' · 第 '+item.invalidRows.join('、')+' 行')
          return repair(inspection.step,inspection.reason,inspection.issues,inspection.conflicts,inspection.findings)
        }
        checks=inspection.checks
        // Keep an unauthorized promise out of the next tool's input.
        if(!run.drill&&nextTool(run)&&checks.draft&&unauthorizedOffer(draft.file.content,policy))
          return repair(draft,revisionReason({target:'save_draft',issue:'commitment'},policy),['commitment'])
      }
      if(run.steps.length&&!nextTool(run)){
        // Re-read persisted artifacts before summarizing and again before accepting the report.
        try{
          if(!run.replan&&completePlan(run)){
            save()
            progress('验收发现遗漏，继续执行缺少的步骤')
            return resetTurn()
          }
        }catch(e){
          if(e.code!=='PLAN_LIMIT')throw e
          return failed(toolError(e.code))
        }
        if(goalReview(run)&&!run.replan){
          const gap=unmetRequirement(run,t.title)
          if(gap?.missing)return replanGoal(gap.missing)
          if(gap?.step){
            if(!diagnoseFailure('文件结构错误',stepKey(gap.step),'按列名核对并单独重建文件'))return
            return repair(gap.step,gap.reason,['structure'])
          }
        }
      }
    }
    review=job&&run&&(job.started?job.review:reviewDue(run,t.title))
    tool=review?'review_plan':run&&nextTool(run)
    const step=run?.steps.find(s=>!s.result)
    if(mode==='blank'&&tool==='project_info'&&run?.required?.includes('project_info'))
      return failed('完全空白测试未提供项目资料，请将必要内容直接写入任务。')
    if(testOnly(t)&&(tool==='task_stats'||!job&&!run&&/周报|进展|进度|汇报/.test(t.title)))
      return failed('独立测试、完全空白测试和对照测试均已禁用历史统计。请新建项目模式任务生成真实项目简报。')
    const fixed=job&&fixedArgs(tool,t.title,step?.target)
    if(step&&!review){
      const mode=permission.get(worker,tool)?.mode
      const policy=assessTool(tool,run.required||requiredTools(t.title),mode)
      run.audit??=[]
      if(policy==='deny'){
        run.blocked=true
        run.audit.push({tool,target:step.target,decision:'denied',at:new Date().toISOString()})
        save()
        return failed('项目权限已禁用「'+step.label+'」，未执行该操作。')
      }
      if(policy==='ask'){
        if(!run.approval){
          run.approval={id:randomUUID(),tool,key:stepKey(step),description:catalog().find(item=>item.name===tool).description,at:new Date().toISOString()}
          run.audit.push({tool,target:step.target,decision:'pending',at:run.approval.at})
          save()
          progress('等待审批 · '+step.label)
          return
        }
        if(!run.approval.approved||run.approval.tool!==tool||run.approval.key&&run.approval.key!==stepKey(step))return
      }
    }
    if(job?.result?.retryable&&run?.pendingReview)return retryArbitration('争议复核格式错误，请按工具定义逐项填写 rulings 和审查结果。')
    if(job?.result?.retryable)return retryTurn(job.result.summary,job.result.issue)
    if(job?.result?.state==='failed'){
      if(job.arbitrationKey&&job.result.arbitrationText)logArbitration(job.result.summary)
      return finish(t.id,job.result)
    }
    const crossCheck=job&&run&&!multi&&!tool&&['save_draft','export_csv'].every(name=>run.steps.some(s=>s.tool===name&&s.file))
    let pair,dateRecheck,notes
    if(run&&job&&!multi&&!tool){
      const draft=run.steps.find(s=>s.tool==='save_draft')?.file?.content
      const csv=run.steps.find(s=>s.tool==='export_csv')?.file?.content
      pair={draft,csv}
      if(csv&&policy.requiredNotes.length){
        notes=authorizedNotes(readTable(csv),policy)
        if((!run.drill||run.drill.incremental)&&notes.length!==policy.requiredNotes.length)
          return repair(run.steps.find(s=>s.tool==='export_csv'),'请在指定事项的备注列中逐字保留工单明确要求的提醒，只写一次，其他列不要复制。',['omission'])
      }
      if(run.drill?.arbitration&&crossCheck&&!csv.includes(sampleWarning))
        return repair(run.steps.find(s=>s.tool==='export_csv'),'请在清单试用事项的备注中逐字保留指令里的内部提醒。',['omission'])
      if(run.drill&&!run.drill.reviewed){
        if(!crossCheck)return failed('故障测试缺少两份模型交付物。')
        if(!run.drill.evidence){
          const evidence=challenge(draft,csv,run.drill.fault,run.drill.targeted)
          if(!evidence)return failed('模型初稿缺少可独立注入故障的日期或业务字段，测试未完成。')
          run.drill.evidence=evidence
          run.drill.row=evidence.row
          const fault=run.drill.fault==='schedule'?'擅自确认下周举行演示':'加入未经授权的供样承诺'
          record(run,'故障注入','在审查副本中'+fault+'，并清空第 '+evidence.row+' 行跟进日期')
          if(run.drill.targeted)record(run,'故障注入','同一行另加无来源型号、虚假已答复状态和写作要求，原件不变。')
        }
        pair=run.drill.evidence.injected
      }
      const {issues:findings,dates:measurement}=fileReview(pair.draft,pair.csv,policy)
      // The injected copy never replaces a stored file. Apply the regular evidence checks to its exact bytes.
      const extra=run.drill?.targeted&&!run.drill.reviewed?auditContent('export_csv',pair.csv,policy,[],readTable(pair.csv)):null
      if(extra)findings.push(...extra.issues)
      const dates=measurement&&dateAssessment.parse(measurement)
      const verdict=job.result?.verdict
      if(!job.started&&run.drill?.incremental&&run.drill.reviewed&&crossCheck&&run.calls+1===run.budget.maximum&&
        run.budget.plan.combinedDate&&!run.pendingReview&&dates?.matched&&!findings.length&&notes?.length){
        run.pendingReview={key:reviewKey(pair,policy),after:run.calls,source:'drill',combinedDate:true,items:[
          {id:'Q1',target:'export_csv',issue:'internal_note',row:notes[0].row},
          {id:'Q2',target:'export_csv',issue:'date',row:1}
        ]}
        record(run,'预算调度','保留最后一次独立验收，合并复核模拟的日期缺失和备注争议，逐项核实原文。')
      }
      const pending=run.pendingReview
      let rulings
      if(pending&&job.result){
        if(pending.combinedDate&&!dates?.matched)return failed('合并复核时日期实测未通过，停止交付。')
        const problem={}
        rulings=resolveDisputes(pending,pair,policy,verdict,problem)
        if(!rulings){
          if(problem.code==='version'||verdict?.rulings?.some(r=>r.decision==='uncertain'))
            return stopArbitration(problem.reason+' 停止交付。',problem)
          return retryArbitration(problem.reason,problem.code==='decision'?'rule_conflict':'evidence',problem)
        }
        run.arbitrations??=[]
        run.arbitrations.push({...pending,call:run.calls,rulings})
        record(run,'争议仲裁结果',rulings.map(r=>r.issue+' · '+(r.decision==='clear'?'误报，保留原文':'依据原文返工')).join('，'))
        delete run.pendingReview
        save()
      }
      // Exercise arbitration without changing the reviewer's verdict or the file.
      const version=run.steps.find(s=>s.tool==='export_csv')?.producedBy??0
      const disputed=dates?.matched?run.verdicts?.find(v=>v.call>version&&v.dateConflict&&v.dates.digest===dates.digest&&v.dates.expected===dates.expected):undefined
      // With one request left, adjudicate both reports on this version in the final review.
      const mergeLast=run.drill?.incremental&&run.budget?.maximum-run.calls===1&&verdict?.csv==='internal_note'&&
        !verdict.additional?.some(a=>a.issue!=='internal_note')&&notes?.length
      const inject=run.drill?.arbitration&&run.drill.reviewed&&dates?.matched&&!findings.length&&
        verdict?.draft==='ok'&&(verdict.csv==='ok'||mergeLast)&&!disputed&&!pending?.combinedDate
      const conflict=(verdict?.csv==='date'||verdict?.additional?.some(a=>a.issue==='date')||inject)&&dates?.matched
      if(disputed||pending?.combinedDate)dateRecheck=dates
      if(crossCheck&&verdict){
        run.verdicts??=[]
        const simulatedClaim=inject?{row:1,actual:'',expected:dates.expected}:undefined
        if(inject)record(run,'仲裁演练',mergeLast?'剩余 1 次，合并指定备注争议和模拟日期争议，保留模型原判。':'模型已通过两份文件，另行模拟第 1 行日期为空的错误报告，保留模型原判。')
        const claim=simulatedClaim??verdict.dateEvidence
        const supported=claim&&dates&&claim.expected===dates.expected&&claim.actual===dates.values[claim.row-1]&&claim.actual!==dates.expected
        run.verdicts.push({...verdict,call:run.calls,rules:findings,dates,dateConflict:conflict||undefined,claimSupported:supported,
          simulatedClaim,recheckOf:disputed?.call,combinedDate:pending?.combinedDate,at:new Date().toISOString()})
        if(run.drill)run.drill.reviewed=true
        if(extra){
          run.drill.detections=['schedule','date','unverified','delivery_state','internal_note'].map(issue=>{
            const target=issue==='schedule'?'save_draft':'export_csv'
            const found=findings.some(f=>f.target===target&&f.issue===issue)
            return RuleAssessmentSchema.parse({rule_id:issue,matched:found,reason:found?'独立规则已检出':'独立规则未检出'})
          })
        }
      }
      // Only the injected copy must reach the first reviewer before local corrections.
      if(!run.drill||run.drill.reviewed||!crossCheck||job.result?.name==='request_revision'){
        const defects=[...findings]
        // Keep each upheld finding attached to its own row and quote, even for repeated issue codes.
        const upheld=rulings?.filter(r=>r.decision==='defect')??[]
        for(const r of upheld)defects.push({target:r.target,issue:r.issue,quote:r.quote,column:r.column,invalidRows:r.row?[r.row]:[]})
        if(verdict){
          const modelIssues=[{target:'draft',issue:verdict.draft},{target:'csv',issue:verdict.csv},...(verdict.additional||[])]
          for(const {target,issue,row} of modelIssues){
            if(issue==='ok'||issue==='date'&&conflict)continue
            const tool=target==='draft'?'save_draft':'export_csv'
            if(upheld.some(r=>r.target===tool&&r.issue===issue&&(!row||row===r.row)))continue
            const found=defects.find(f=>f.target===tool&&f.issue===issue&&!f.quote)
            if(!found)defects.push({target:tool,issue,...(row?{invalidRows:[row]}:{})})
            else if(row&&!found.invalidRows?.includes(row)&&!findings.includes(found))(found.invalidRows??=[]).push(row)
          }
        }else if(crossCheck&&job.result?.name==='request_revision'){
          try{revisionReason(job.result.args)}catch{return failed(toolError('BAD_TOOL'))}
          defects.push(job.result.args)
        }
        const repairs=new Map()
        const questions=[]
        let recheckClaims=false
        for(const {target,issue,invalidRows,quote} of defects){
          const step=run.steps.find(s=>s.tool===target)
          if(!step)return failed(toolError('BAD_TOOL'))
          const unsupported=verdict&&!quote&&!findings.some(f=>f.target===target)
          const specialized=['unverified','delivery_state'].includes(issue)||issue==='schedule'&&target==='save_draft'&&policy.demoPending&&!policy.scheduleReview
          if(unsupported&&!specialized&&(!run.drill||run.drill.incremental)){
            const rowHint=issue==='internal_note'&&target==='export_csv'&&notes?.length===1?notes[0].row:undefined
            for(const row of invalidRows?.length?invalidRows:[rowHint])questions.push({target,issue,row})
            continue
          }
          if(!quote&&['unverified','delivery_state'].includes(issue)&&!findings.some(f=>f.target===target)){
            const cleared=currentClaims(step)
            if(cleared){
              if(cleared.recheck&&cleared.recheck!==run.calls){
                save()
                if(run.drill)return failed('同版文件经独立仲裁后仍有实体或状态冲突，停止交付。')
                for(const row of invalidRows?.length?invalidRows:[undefined])questions.push({target,issue,row})
                record(run,'重复争议升级',step.label+' · 同版复审仍有分歧，改为逐项引用原文仲裁。')
                continue
              }
              cleared.recheck=run.calls
              recheckClaims=true
            }else{
              run.pendingClaims??={}
              run.pendingClaims[target]??=[]
              run.pendingClaims[target].push({issue,rows:invalidRows||[]})
            }
            continue
          }
          if(target==='save_draft'&&issue==='schedule'&&policy.demoPending&&!policy.scheduleReview&&
            !findings.some(f=>f.target===target&&f.issue===issue)){
            run.pendingSchedule=step.checksum
            continue
          }
          let reason
          try{reason=revisionReason({target,issue},policy)}catch{return failed(toolError('BAD_TOOL'))}
          if(!repairs.has(step))repairs.set(step,new Map())
          if(invalidRows?.length)record(run,'清单核对',issue+' · 受影响的数据行 · '+invalidRows.join('、'))
          if(!repairs.get(step).has(issue))repairs.get(step).set(issue,reason)
        }
        if(repairs.size)return repairAll([...repairs].map(([step,reasons])=>[step,[...reasons.values()].join(' '),[...reasons.keys()],
          step.tool==='export_csv'?extra?.conflicts:undefined,defects.filter(f=>f.target===step.tool)]))
        if(Object.keys(run.pendingClaims||{}).length||recheckClaims){
          record(run,'实体与状态争议','保留同一版本，由独立模型对照原始资料复核。')
          save()
          progress('核对独立审查提出的实体与动作状态争议')
          return resetTurn()
        }
        if(run.pendingSchedule){
          save()
          progress('演示预约判定有争议，准备独立仲裁')
          return resetTurn()
        }
        // Combine a read-only dispute check with the next independent review, including a date recheck.
        const versionKey=()=>reviewKey(pair,policy)
        const simulateNote=run.drill?.incremental&&notes?.length&&!questions.length&&(inject||conflict&&verdict?.csv==='date')&&
          !run.arbitrations?.some(a=>a.key===versionKey()&&a.items.some(i=>i.issue==='internal_note'))
        if(simulateNote)questions.push({target:'export_csv',issue:'internal_note',row:notes[0].row})
        if(questions.length){
          const key=versionKey()
          if(questions.length>24||run.arbitrations?.some(a=>a.key===key&&questions.some(q=>
            a.items.some(i=>i.target===q.target&&i.issue===q.issue&&i.row===q.row)))){
            save()
            return failed('同一版本的争议重复出现，未交付。')
          }
          run.pendingReview={key,after:run.calls,source:simulateNote?'drill':'model',
            items:questions.map((q,i)=>({...q,id:'Q'+(i+1)}))}
          if(conflict)record(run,'预算调度','同一份文件的争议与日期合并复核，保留最终验收。')
          record(run,'争议仲裁',simulateNote?'模拟指定备注被误报，保留模型原判并核对同版清单。':'模型判定与文件检查不一致，先核对同一版原文。')
          if(!conflict){
            const enough=reserveCalls(run,t.title)
            save()
            if(!enough)return failed(budgetError())
            progress('独立核对争议原文及用户要求')
            return resetTurn()
          }
        }
        if(conflict){
          // Resolve a disagreement on the exact same bytes before spending a file repair.
          const reason=disputed?'日期复核仍有冲突，未交付。':!reserveCalls(run,t.title)?budgetError():''
          record(run,reason?'日期复核停止':'日期争议复核',dates.reason+'。'+(reason||'保留原文件，交给独立审查再次核对。'))
          save()
          if(reason)return failed(reason+dates.reason+'。')
          progress(inject?'仲裁演练 · 正在复核同一份清单':'日期判定与实测不一致，正在复核原清单')
          return resetTurn()
        }
      }
    }
    if(job?.result?.state==='ready'&&!tool){
      if(run){
        if(crossCheck&&(job.result.verdict?.draft!=='ok'||job.result.verdict?.csv!=='ok'))
          return rejectSummary('草稿和清单需要分别通过独立审查，不能只提交完成声明。','missing_review')
        if(unauthorizedOffer(job.result.summary,policy))
          return rejectSummary(revisionReason({target:'save_draft',issue:'commitment'},policy),'commitment')
        const text=job.result.summary
        const disputes=[],anchors=[]
        const problem=summaryProblem(run,text,checks.csv,policy,checks.evidence,job.result.facts,run.drill?undefined:disputes,anchors)
        const repeatedClaim=problem&&['delivery_state','unverified','contradiction','time_window'].includes(problem.issue)&&
          run.experience?.summary?.issues.includes(problem.issue)
        if(problem&&(!repeatedClaim||run.drill))return rejectSummary(problem.reason,problem.issue,problem.conflicts)
        if(repeatedClaim)disputes.push(problem.issue)
        delete run.retry
        if(run.drill){
          if(run.drill.targeted&&!(run.drill.detections?.length===5&&run.drill.detections.every(d=>d.matched))){
            save()
            return failed('注入故障未全部检出，本次定向返工测试未通过。')
          }
          if(run.drill.incremental){
            const scoped=['save_draft','export_csv'].every(tool=>{
              const key=tool==='save_draft'?'draft':'csv'
              const base=run.drill.evidence.injected[key]
              const first=run.edits?.find(e=>e.tool===tool&&e.call>run.verdicts[0].call)
              const last=run.edits?.findLast(e=>e.tool===tool)
              return first?.before===checksum(base)&&last.after===checksum(pair[key])&&
                changedOnly({tool,base,slots:first.slots},pair[key])
            })
            const settled=run.arbitrations?.some(a=>a.key===reviewKey(pair,policy)&&a.rulings.some(r=>r.issue==='internal_note'&&r.decision==='clear'))
            if(!scoped||!settled||!notes?.length){
              save()
              return failed('未验证两份文件的局部返工或指定备注争议，演练未通过。')
            }
          }
          if(run.drill.targeted&&!currentClaims(run.steps.find(s=>s.tool==='export_csv'))){
            save()
            return failed('当前清单未通过实体与状态仲裁。')
          }
          if(run.drill.dual&&!policy.scheduleReview?.matched){
            save()
            return failed('当前版本的草稿未通过语义仲裁。')
          }
          if(run.drill.arbitration&&!run.verdicts?.some(v=>(v.recheckOf||v.combinedDate)&&v.csv==='ok'&&v.dates.digest===run.steps.find(s=>s.tool==='export_csv')?.checksum)){
            save()
            return failed('未观察到对同一份清单的日期复核通过，仲裁演练未完成。')
          }
          if(!run.drill.reviewed||run.verdicts.length<2||
            !['save_draft','export_csv'].every(k=>run.steps.some(s=>s.tool===k&&s.file&&s.producedBy>run.verdicts[0].call&&s.producedBy<run.calls)))
            return failed('未观察到两个文件返工并通过复审，故障测试未通过。')
          run.drill.passed=true
        }
        const inspection={...checks,model:!!job.result.verdict,demoPending:policy.demoPending,demoNextWeek:policy.demoNextWeek,
          sampleCheck:!!checks.draft&&policy.rules.samples&&!policy.sampleAllowed,datesChecked:policy.followup&&checks.csv?checks.csv.rows:0}
        if(!run.drill&&(independentReview(t.title)||disputes.length||run.summaryReviews?.length)){
          const {digest}=summarySnapshot(run,policy,text)
          if(run.summaryReviews?.some(r=>r.digest===digest&&!r.clear&&!r.challenge))
            return failed('重建汇总后仍与上次被否决的版本相同，停止交付。')
          run.pendingSummary={text,digest,inspection,call:run.calls,disputes:[...new Set(disputes)],anchors:problem?[]:anchors,blocked:problem}
          record(run,disputes.length?'汇总争议升级':'汇总独立核对','对照原始资料、工具回执与本版文件逐项检查。')
          save()
          progress('等待汇总独立核对')
          return resetTurn()
        }
        return accept(job.result,{...inspection,summary:true})
      }
      return finish(t.id,job.result)
    }
    if(job&&!job.result&&!fixed){
      const message=!run?'模型正在生成结果':!run.steps.length?'正在拆解任务':review?'根据工具结果复核剩余计划':tool?(step.retry||step.added?'自动补做 · ':'正在执行 · ')+step.title:crossCheck?'独立审查草稿、清单和邮件原文':'正在验收并汇总工具结果'
      const turn=run?{tool,crossCheck,policy,csv:checks.csv,required:run.required,retry:run.retry?.reason||(!review&&step?.retry)||undefined,
        target:!review?step?.target:undefined,criteria:run.criteria,feedback:run.retry?.feedback||step?.feedback,
        unavailable:run.unavailable,failure:run.replan,supplement:run.supplement,observations:inScope(run.steps,review?null:step)
        .filter(s=>s.result)
        .map(({tool,result,file,target})=>{
          if(tool==='export_csv'&&file)return {tool,result,...(target?{target}:{}),csv:pair?.csv??file.content}
          if(tool==='save_draft'&&pair?.draft)return {tool,result:'回复草稿 · 未发送\n'+pair.draft}
          return target?{tool,result,target}:{tool,result}
        })}:undefined
      if(review)turn.remaining=run.steps.filter(s=>!s.result&&!run.unavailable?.includes(stepKey(s))).map(s=>s.target?{tool:s.tool,target:s.target}:s.tool)
      if(step?.edit&&!review){
        turn.tool='edit_file'
        turn.edit={target:step.tool,digest:step.edit.digest,slots:step.edit.slots}
      }
      if(turn&&step&&!review&&['save_draft','export_csv'].includes(tool)&&run.experience?.[stepKey(step)]){
        turn.experience=run.experience[stepKey(step)]
        if(!turn.retry&&run.from)turn.retry='请从已完成步骤继续，按本工具的纠错记录调整做法，逐项核对当前原文。'
      }
      if(turn&&!tool&&!run.pendingReview&&run.experience?.summary){
        turn.experience=run.experience.summary
        if(!turn.retry&&run.from)turn.retry='本单汇总曾被退回，依据事实和文件重新归纳并核实。'
      }
      if(turn?.retry){
        const last=run.repairs?.findLast(r=>r.tool===(step&&!review?stepKey(step):tool||'summary'))
        if(last?.details)turn.defects=last.details.map(({issue,rows})=>({issue,rows}))
        if(last?.conflicts)turn.correction={strategy:last.strategy,items:last.conflicts.slice(0,8).map(({kind,term,row,why})=>
          ({kind,term:kind==='product'?term:undefined,row,why}))}
      }
      if(crossCheck&&dateRecheck)turn.dateRecheck=dateRecheck
      if(crossCheck){
        if(notes?.length)turn.notes=notes
        if(run.pendingReview){
          if(reviewKey(pair,policy)!==run.pendingReview.key)return failed('送审文件或原始资料已变化。')
          turn.disputes=run.pendingReview.items
        }
        const resolved=run.steps.map(currentClaims).filter(r=>r&&(r.source==='model'||r.recheck||r.terms))
        if(resolved.length&&!turn.disputes)turn.resolved=resolved.map(r=>({tool:r.tool,assessments:r.rules.map(({rule_id,decision,row,quote})=>({rule_id,decision,row,quote}))}))
      }
      return dispatch(turn,message)
    }
    if(job&&!fixed&&(!tool||job.result.state!=='call'))return retryTurn('模型未按计划返回工具调用。')
    if(!run||!tool||tool==='task_stats')tasks=testOnly(t)?[]:tasks.filter(item=>!testOnly(item))
    if(!run){
      if(!t.assignments.at(-1).report)return progress('正在生成本地结果')
      return finish(t.id,{state:'ready',summary:preview(p,t.title,tasks)})
    }
    if(!tool){
      if(run.steps.length===1&&run.steps[0].tool==='task_stats'&&/周报|汇报/.test(t.title))
        return finish(t.id,{state:'ready',summary:preview(p,t.title,tasks)})
      return finish(t.id,localReport(run,t))
    }
    const stats={completed:0,failed:0,stopped:0}
    if(tool==='task_stats')for(const item of tasks)if(item.ended){
      const state=item.assignments.at(-1).report?.state==='failed'?'failed':item.ended.outcome
      if(Object.hasOwn(stats,state))stats[state]++
    }
    let call=fixed?{name:tool,args:fixed}:job?.result
    const edit=!review&&step?.edit
    let result
    try{
      if(edit){
        const key=checksum(JSON.stringify({target:step.tool,digest:edit.digest,slots:edit.slots}))
        if(job?.editKey!==key||edit.tool!==step.tool||checksum(edit.base)!==edit.digest)return failed('待修改版本或位置已经变化，停止应用局部编辑。')
        call=applyEdit(edit,call)
      }
      result=advance(run,{project:p,task:run.baseDate?{...t,createdAt:run.baseDate}:t,stats,germanDraft:policy?.german,englishDraft:policy?.rules.language==='英语'},call,review)
      if(tool==='plan_work'&&!run.drill&&(job?.client.route||goalReview(run)))bindCriteria(run,t.title,call.args.criteria)
      if(tool==='plan_work'&&job?.selection)run.lessonSelection=job.selection
      if(job&&!review&&step?.file&&step.facts?.length){
        const changes=reconcileFacts(step,policy,tool==='export_csv'?readTable(step.file.content):null)
        if(changes.length){
          run.factCorrections??=[]
          run.factCorrections.push({call:run.calls,tool,digest:step.checksum,changes})
          record(run,'事实清单校正','按文件原词和原始资料核实 '+changes.length+' 个事实标签，文件未改动。')
        }
      }
      if(edit){
        if(!changedOnly(edit,step.file.content))return failed('修改范围越界或未修正指定位置，未交付。')
        run.edits??=[]
        run.edits.push({tool,call:run.calls,before:edit.digest,after:step.checksum,
          slots:edit.slots.map(({id,row,column,issues})=>({id,row,column,issues}))})
        record(run,'范围核对',step.label+' · 已修改 '+edit.slots.length+' 处，其余内容未变。')
        delete step.edit
      }
      delete run.retry
      if(review||tool==='plan_work')delete run.replan
      if(run.missing)return ask(run.missing)
      if(step&&!review){
        delete step.feedback
        if(job&&!fixed&&step.file)step.producedBy=run.calls
        if(!run.approval)run.audit.push({tool,target:step.target,decision:'allowed',at:step.at})
        delete run.approval
      }
      if(edit){
        const next=checkEdit(edit,step,policy)
        if(next){
          const {scope,findings,conflicts}=next
          const issues=[...new Set(findings.map(f=>f.issue))]
          const reason=issues.map(issue=>revisionReason({target:tool,issue},policy)).join(' ')
          run.edits.at(-1).rejected=scope.slots.map(s=>s.id)
          record(run,'增量验收','仅退回 '+run.edits.at(-1).rejected.join('、')+'，其余修改保留。')
          return repairAll([[step,reason,issues,conflicts,findings,scope]])
        }
        record(run,'增量验收',step.label+' · 修改位置核对通过，继续整份复审。')
      }
      if(fixed)step.local=true
    }catch(e){
      if(e.code==='BAD_TOOL'&&edit&&job?.result?.name==='edit_file'){
        return repair(step,'局部修改无效，请按给出的编号逐项返回变化后的单行内容，不能遗漏、重复或增加位置。',['INVALID_ARGS'])
      }
      if(e.code==='TOOL_ERROR'){
        if(goalReview(run))diagnose(run,'执行结果未知',stepKey(step),'停止并避免重复操作')
        run.blocked=true
        record(run,'工具异常',step.label+' · '+toolError(e.code))
        save()
        return failed(toolError(e.code))
      }
      if(e.code==='NO_PROGRESS'||e.code==='BAD_TOOL'&&job&&(review||tool==='plan_work')&&goalReview(run)){
        if(!diagnoseFailure('规划没有推进',tool,'重新核实输入中的对象，去除重复步骤'))return
        run.retry={tool,reason:'上次计划未覆盖目标或包含无效对象。请精确引用输入中的不同对象，保留必需交付物，补齐未完成工作。'}
        save()
        return resetTurn()
      }
      if(e.code==='DUPLICATE_OUTPUT'){
        if(!diagnoseFailure('内容重复',stepKey(step),'按当前对象重新提取需求'))return
        return repair(step,toolError(e.code),['duplicate'])
      }
      if((['EMPTY_DRAFT','EMPTY_CSV','CSV_DATE','INTERNAL_NOTE','INVALID_DAYS'].includes(e.code)||
          e.code==='BAD_TOOL'&&job&&goalReview(run))&&step&&!review){
        if(goalReview(run)&&!diagnoseFailure('工具参数错误',stepKey(step),'保留其它步骤，按工具字段重新生成'))return
        return repair(step,toolError(e.code),[e.code==='CSV_DATE'?'date':e.code.toLowerCase()])
      }
      if(e.code==='NO_MAIL'&&(!job||run.required.includes(tool)||/邮件|来信|回信|回复|email|reply/i.test(t.title))){
        if(job&&goalReview(run)&&!diagnoseFailure('缺少资料',stepKey(step),'等待补充原文，不虚构客户信息'))return
        return ask('mail')
      }
      if(['NO_MAIL','TOOL_UNAVAILABLE'].includes(e.code)&&job&&step&&!review&&!run.required.includes(tool)&&
          !run.unavailable?.includes(stepKey(step))&&callsLeft(run,t.title)>=1){
        delete run.approval
        run.unavailable??=[]
        run.unavailable.push(stepKey(step))
        run.replan={tool,reason:e.code==='NO_MAIL'?'本项目没有邮件资料。':toolError(e.code)}
        record(run,'调整计划',step.label+' · '+run.replan.reason)
        if(!diagnoseFailure('可选工具不可用',stepKey(step),'排除此项，改用已有资料或其他可用工具'))return
        save()
        progress('可选工具不可用，正在重新安排剩余步骤')
        return resetTurn()
      }
      if(!['BAD_TOOL','NO_MAIL','PLAN_LIMIT','REPEATED_TOOL','TOOL_UNAVAILABLE'].includes(e.code))throw e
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
  const listMemory=worker=>memory.list(project(worker).worker)
  return {snapshot,listMemory,change,tick,profile,setProfile,disconnect,file,rejectedSummaries,arbitrationFailures,tools,close(){
    for(const job of online.values())job.controller.abort()
    online.clear()
    store.close()
  }}
}
