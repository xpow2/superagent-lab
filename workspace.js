import {randomUUID} from 'node:crypto'
import {mkdirSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {Engine, key} from './ds-core/src/core/index.ts'
import {Store} from './ds-core/src/app/store.ts'
import {model} from './deepseek.js'
import {advance,assessTool,catalog,completeExternal,completePlan,externalArgs,externalTool,fixedArgs,hasDelivery,localReport,nextTool,requiredTools,requireThat,reviewDue,toolError} from './agent.js'
import {contentError,demoContent} from './content.js'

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

export function openWorkspace(path,{content=demoContent()}={}) {
  let closed=false
  const store=new Store(path)
  const db=store.db
  const online=new Map()
  // Provider calls in flight, by operation id. Stopping a ticket aborts its calls.
  const generating=new Map()
  // Files returned by a provider (OpenAI images and videos) live next to the database.
  const assets=join(dirname(path),'content')
  const kinds={'image/png':'.png','video/mp4':'.mp4'}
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
    CREATE TABLE IF NOT EXISTS x2_content_job (
      id TEXT PRIMARY KEY,
      ticket TEXT NOT NULL REFERENCES x2_job(ticket),
      step INTEGER NOT NULL, tool TEXT NOT NULL, args TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('running','done','failed')),
      result TEXT, at TEXT NOT NULL,
      UNIQUE(ticket,step)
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
          for(const job of generating.values())if(job.ticket===ticket.id)job.controller.abort()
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
  function asset(worker,id,index){
    project(worker)
    requireThat(db.prepare('SELECT 1 FROM x2_job WHERE worker=? AND ticket=?').get(worker,id),'DENIED')
    requireThat(store.tickets.get(id)?.ended?.outcome==='completed','DENIED')
    const result=runFor(id)?.steps[index]?.asset
    requireThat(result&&/^[a-f0-9-]{36}\.(?:png|mp4)$/.test(result.file)&&Object.hasOwn(kinds,result.mime),'DENIED')
    return {name:result.name,mime:result.mime,path:join(assets,result.file)}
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
  // A paid request interrupted by a restart may still be billed. Report it, never resubmit it.
  store.atomic(()=>{
    db.prepare("UPDATE x2_content_job SET state='failed',result=? WHERE state='running'")
      .run(JSON.stringify({message:'服务重启时生成尚未完成。为避免重复计费没有自动重试，请到服务商后台核对。'}))
  })
  const contentOf=db.prepare('SELECT * FROM x2_content_job WHERE ticket=? AND step=?')
  function settle(id,state,result){
    if(closed)return
    store.atomic(()=>db.prepare("UPDATE x2_content_job SET state=?,result=? WHERE id=? AND state='running'").run(state,JSON.stringify(result),id))
  }
  function dispatch({id,ticket,tool,args}){
    const controller=new AbortController()
    generating.set(id,{ticket,controller})
    Promise.resolve().then(()=>externalTool(tool).execute(args,{content,signal:controller.signal}))
      .then(output=>{
        if(output?.asset){
          const {name,mime,data}=output.asset
          requireThat(Object.hasOwn(kinds,mime)&&Buffer.isBuffer(data)&&typeof name==='string','CONTENT_RESPONSE')
          const file=id+kinds[mime]
          if(closed)return
          mkdirSync(assets,{recursive:true,mode:0o700})
          writeFileSync(join(assets,file),data,{mode:0o600})
          output={...output,asset:{name,mime,file}}
        }
        settle(id,'done',output)
      },e=>settle(id,'failed',{message:controller.signal.aborted?'已停止，服务商处可能仍在运行。':contentError(e)}))
      .catch(e=>console.error('内容生成:',e.message))
      .finally(()=>generating.delete(id))
  }
  function snapshot() {
    return list().map(p=>({...p,tasks:jobs(p.worker).map(t=>{
      const a=t.assignments.at(-1)
      const run=runFor(t.id)
      if(run&&t.ended)delete run.approval
      if(run)for(const step of run.steps){
        if(step.file)step.file=t.ended?.outcome==='completed'?step.file.name:null
        if(step.asset)step.asset=t.ended?.outcome==='completed'?{name:step.asset.name,mime:step.asset.mime}:null
      }
      return {id:t.id,title:t.title,created:t.createdAt,started:a.startedAt,updated:t.updatedAt,run,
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
          restore={id,title:original.title,trace:{steps:previous.steps,calls:0,from:id,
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
        engine.receive({source,id,threads:[{source,id}],actor:{source,id:'A'},human:true,
          text,at:new Date().toISOString(),meta:{worker:p.worker,model:mode,auto,from:restore?.id}})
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
  // Fix the arguments in the transaction, then call the provider after commit. Later ticks read the outcome.
  function generate(t,run,step,call,{p,save,progress,failed,resetTurn}){
    const index=run.steps.indexOf(step)
    const op=contentOf.get(t.id,index)
    if(!op){
      let args
      try{args=externalArgs(run,{project:p,task:t},call)}
      catch(e){
        if(e.code!=='BAD_TOOL')throw e
        return failed(toolError(e.code))
      }
      const id=randomUUID()
      db.prepare("INSERT INTO x2_content_job VALUES(?,?,?,?,?,'running',NULL,?)").run(id,t.id,index,step.tool,JSON.stringify(args),new Date().toISOString())
      progress('正在执行 · '+step.title+' · 等待服务商返回')
      return store.afterCommit(()=>dispatch({id,ticket:t.id,tool:step.tool,args}))
    }
    if(op.state==='running')return
    const output=JSON.parse(op.result)
    if(op.state==='failed')return failed(step.label+'失败。'+output.message)
    completeExternal(run,step.tool,output)
    if(!run.approval)run.audit.push({tool:step.tool,decision:'allowed',at:step.at})
    delete run.approval
    save()
    progress('已执行 '+run.steps.filter(s=>s.result).length+'/'+run.steps.length+' · '+step.title)
    if(online.has(t.id))resetTurn()
  }
  function execute(worker,t,tasks){
    const run=runFor(t.id)
    const job=online.get(t.id)
    const cloud=sourceOf(t)===model
    if(cloud&&!job)return finish(t.id,{state:'failed',summary:'模型连接已断开，未自动重试。'})
    if(job?.started&&!job.result)return
    const p=project(worker)
    const save=()=>writeRun.run(JSON.stringify(run),t.id)
    const progress=summary=>engine.report(t.id,{state:'progress',summary})
    const failed=summary=>finish(t.id,{state:'failed',summary})
    const resetTurn=()=>store.afterCommit(()=>{job.result=undefined;job.started=false;job.review=false})
    function repair(step,reason){
      if(!job||!step||!['save_draft','export_csv'].includes(step.tool))return failed(reason)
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
    const review=job&&run&&(job.started?job.review:reviewDue(run,t.title))
    const tool=review?'review_plan':run&&nextTool(run)
    const fixed=job&&fixedArgs(tool,t.title)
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
          run.approval={id:randomUUID(),tool,description:catalog().find(item=>item.name===tool).description,at:new Date().toISOString()}
          const detail=externalTool(tool)?.detail?.(content)
          if(detail)run.approval.detail=detail
          run.audit.push({tool,decision:'pending',at:run.approval.at})
          save()
          progress('等待审批 · '+step.label)
          return
        }
        if(!run.approval.approved||run.approval.tool!==tool)return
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
    const call=fixed?{name:tool,args:fixed}:job?.result
    if(step&&!review&&externalTool(tool))return generate(t,run,step,call,{p,save,progress,failed,resetTurn})
    let result
    try{
      result=advance(run,{project:p,task:run.baseDate?{...t,createdAt:run.baseDate}:t,stats},call,review)
      if(step&&!review){
        if(!run.approval)run.audit.push({tool,decision:'allowed',at:step.at})
        delete run.approval
      }
      if(fixed)run.steps.find(s=>s.tool===tool).local=true
    }catch(e){
      if(['EMPTY_DRAFT','EMPTY_CSV','CSV_DATE'].includes(e.code))return repair(step,toolError(e.code))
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
  return {snapshot,change,tick,disconnect,file,asset,tools,content:content.label,close(){
    closed=true
    for(const job of online.values())job.controller.abort()
    for(const job of generating.values())job.controller.abort()
    online.clear()
    store.close()
  }}
}
