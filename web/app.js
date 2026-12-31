const $=id=>document.getElementById(id)
const paths={
  trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  flow:'M4 3h5v5H4zM15 16h5v5h-5zM6.5 8v7a3.5 3.5 0 0 0 3.5 3.5h5M9 5.5h11m-3-3 3 3-3 3',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  grid:'M3 4a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM14 4a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1zM3 15a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM14 15a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1z',
  panel:'M3 5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM9 4v16',
  bot:'M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM12 7V3h-2M8 12v3m8-3v3M1 12v3m22-3v3',
  history:'M3 11a9 9 0 1 1 2 7M3 5v6h5m4-4v5l3 2',
  help:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3h.01',
  info:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0M12 11v5m0-9v.3',
  right:'M9 6l6 6-6 6',
  plus:'M12 5v14M5 12h14',check:'m5 12 5 5L20 6',close:'M6 6l12 12M6 18 18 6',
  folder:'M2 7V6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z',
  mail:'M2.5 7a2 2 0 0 1 2-2h15a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2zM3 7l9 6 9-6',
  pause:'M8 5v14m8-14v14',play:'M6 4l14 8-14 8z',activity:'M2 12h5l4-9 4 18 3-9h4',
  pen:'m4 16 12-12a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1zM14 6l4 4M14 20h7',
  chart:'M4 3v17h17M9 15v-5m5 5V5m5 10V8',
  send:'M21 3 10 14M21 3l-7 18-4-7-7-4z',
  shield:'M12 2q4 3 8 3v6q0 7-8 11-8-4-8-11V5q4 0 8-3zm-3 10 2 2 4-4',
  copy:'M9 8h11v13H9zM5 16H3V3h11v2',
}
const icon=name=>`<svg aria-hidden="true" class="icon" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`
document.querySelectorAll('[data-icon]').forEach(i=>i.innerHTML=icon(i.dataset.icon))
const bot=`<svg class="bot" aria-hidden="true" viewBox="0 0 40 40">
 <rect width="40" height="40" rx="13" fill="var(--tint)"/>
 <path d="M20 8v6" stroke="var(--accent)" stroke-width="2"/><circle cx="20" cy="8" r="2" fill="var(--accent)"/>
 <rect x="5" y="19" width="30" height="7" rx="3" fill="var(--dark)"/>
 <rect x="8" y="12" width="24" height="19" rx="7" fill="var(--accent)"/>
 <rect x="11" y="16" width="18" height="11" rx="5.5" fill="white"/>
 <path d="M16 20v3m8-3v3" stroke="var(--dark)" stroke-width="2.6" stroke-linecap="round"/>
</svg>`
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const color=p=>'c'+((p.worker-1)%3)
const label=p=>'Worker '+String(p.worker).padStart(2,'0')
const stateNames={running:'执行中',pending:'排队中',completed:'已完成',stopped:'已停止',paused:'已暂停',idle:'空闲',failed:'失败',approval:'待审批',input:'待补充'}
const active=t=>['running','pending'].includes(t.state)
const waiting=t=>active(t)&&t.run?.approval&&!t.run.approval.approved
const needsInput=t=>active(t)&&t.run?.question
const taskState=t=>needsInput(t)?'input':waiting(t)?'approval':t.state
const state=p=>p.paused?'paused':p.tasks.some(needsInput)?'input':p.tasks.some(waiting)?'approval':p.tasks.some(active)?'running':'idle'
const badge=s=>`<span class="status ${s}"><span class="dot"></span>${stateNames[s]}</span>`
const pauseButton=p=>`<button class="secondary" data-pause="${p.worker}">${icon(p.paused?'play':'pause')}${p.paused?'恢复':'暂停'} Worker</button>`
const time=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false})
const errors={DENIED:'演示会话已过期，请刷新页面',NAME_TAKEN:'项目名称已存在，请换一个名称',PAUSED:'请先恢复 Worker',INVALID_INPUT:'请检查名称或输入内容',CONFLICT:'请求已变更，请重新提交'}
errors.RESTART_ISOLATED='当前工单已开始，请新建独立测试以确保不读取任何历史。'
errors.MODEL_OFFLINE='请检查当前项目的模型设置并重新连接'
errors.MODEL_ACTIVE='受影响的项目仍有任务，请完成或停止任务后再切换模型'
errors.MODEL_BUSY='已有浏览器连接，请先在那里断开或重启本机服务'
errors.SECRET_INPUT='请勿在项目或任务中输入密钥，请使用右上角的连接入口'
const names={local:'本地演示',deepseek:'DeepSeek',openai:'OpenAI GPT',qwen:'通义千问',compatible:'兼容接口'}
const modelName=t=>t.model==='local'?names.local:(names[t.provider]||names.deepseek)+' · '+t.model
const provider=t=>modelName(t)+(t.comparison?(t.memoryMode==='project'?' · 对照 A 带记忆':' · 对照 B 独立'):t.memoryMode==='blank'?' · 完全空白测试':t.memoryMode==='isolated'?' · 独立测试':t.memoryMode==='project'?' · 项目模式':'')+(t.run?.drill?' · 故障测试':t.run?.from?' · 续做':'')
const routeLabel=r=>modelName(r)+(r.provider==='compatible'?' · '+new URL(r.baseUrl).host:'')+
  (r.model==='local'?'':r.connected?' · 已连接':' · 待连接')
let model='local',lastRoute
function updateModel(p){
  const r=p.routing
  const key=p.worker+'-'+r.route+'-'+r.connected
  if(lastRoute===key)return
  lastRoute=key
  model=r.model
  const button=$('modelSettings')
  button.disabled=false
  button.classList.toggle('connected',r.connected)
  button.textContent=r.model==='local'?'模型设置 · 本地演示':r.connected?modelName(r):'待连接 · '+names[r.provider]
  button.title=p.name+' · '+(r.scope?'单独设置':'沿用默认')+' · '+routeLabel(r)
  setAuto(model==='local')
}
async function api(path,data){
  const r=await fetch(path,data===undefined?{}:{method:'POST',headers:{'X-Lab':'demo','Content-Type':'application/json'},body:JSON.stringify(data)})
  const value=await r.json()
  if(!r.ok)throw Error(value.message||errors[value.error]||'操作失败，请检查本地服务')
  return value
}
let items=[],selected=Number(localStorage.getItem('x2-selected')),view='desk',busy=false,version=0,lastRender='',toastTime
const drafts=new Map()
const current=()=>items.find(p=>p.worker===selected)
const taskById=id=>items.flatMap(p=>p.tasks.map(t=>({...t,p}))).find(t=>t.id===id)
function toast(message){
  $('toast').textContent=message
  $('toast').hidden=false
  clearTimeout(toastTime)
  toastTime=setTimeout(()=>$('toast').hidden=true,3000)
}
function info(title,body){
  $('infoTitle').textContent=title
  $('description').textContent=body
  $('infoFiles').replaceChildren()
  $('info').showModal()
}
function setAuto(on){
  $('autoMode').setAttribute('aria-pressed',String(on))
  $('callLimit').value='default'
  $('callLimit').hidden=model==='local'||!on
  $('modelHint').hidden=!$('callLimit').hidden
  $('modelHint').textContent=model==='local'?(on?'本地工具 · 不发送邮件':'本地规则 · 不发送邮件'):(current().routing.connected?names[current().routing.provider]+' · 单次回答':'待连接 · 请打开模型设置')
}
const isAuto=()=>$('autoMode').getAttribute('aria-pressed')==='true'
$('autoMode').onclick=()=>setAuto(!isAuto())

function files(t,worker){
  const links=t.run?.steps.map((s,i)=>s.file?`<a href="/workspace/file/${worker}/${t.id}/${i}" download>${icon('download')}${escape(s.file)}</a>`:'').join('')
  return links?'<div class="files">'+links+'</div>':''
}
function recovery(t){
  if(t.comparison||t.state!=='failed'||t.model==='local'||!t.run?.steps.length||t.run.blocked||t.run.drill)return ''
  const done=t.run.steps.filter(s=>s.result).length
  const next=done===t.run.steps.length?'汇总结果':'从第 '+(done+1)+' 步继续'
  const route=(t.p||current()).routing
  const onlineOnly=t.memoryMode==='blank'||t.run.changes?.length||t.run.steps.length>5||t.run.steps.some(s=>s.target)
  const limit=t.run.unlimited||t.run.resumeUnlimited?'不限次数，按量计费':'按量计费'
  return `<div class="recovery"><small>${next}，保留原记录。${onlineOnly?'本单需连接模型复核。':'使用本地模板不调用模型。'}</small>
    ${onlineOnly?'':`<button class="secondary" data-resume="${t.id}" data-mode="local">本地续做</button>`}
    <button class="secondary" data-resume="${t.id}" data-mode="online">${route.connected?names[route.provider]+' 续做':'连接并自动续做'}（${limit}）</button></div>`
}
const decisions={pending:'请求审批',allowed:'按规则放行',approved:'已批准一次',rejected:'已拒绝',denied:'已禁用'}
function actionBox(t){
  if(needsInput(t))return `<div class="approvalBox supply" role="group" aria-label="补充资料">
    <strong>等待你补充资料</strong>
    <p>${escape(t.run.question.prompt)}</p>
    <div><button class="primary" data-supply="${t.id}">补充资料</button></div></div>`
  if(!waiting(t))return ''
  const a=t.run.approval
  const step=t.run.steps.find(s=>!s.result&&s.tool===a.tool)
  return `<div class="approvalBox" role="group" aria-label="工具审批">
    <strong>${icon('shield')}等待审批 · ${escape(step.label)}${step.target?' · '+escape(step.target):''}</strong>
    <p>${escape(a.description)} 本次授权只对当前工单的这一次操作有效。</p>
    <div><button class="secondary" data-decision="reject" data-id="${t.id}" data-approval="${a.id}">拒绝并停止</button>
    <button class="primary" data-decision="allow" data-id="${t.id}" data-approval="${a.id}">允许一次</button></div></div>`
}
function steps(t,paused){
  const {steps:items,calls}=t.run
  const done=items.filter(s=>s.result).length
  const running=active(t)&&!paused&&!waiting(t)&&!needsInput(t)
  const status=paused&&active(t)?'已暂停':needsInput(t)?'待补充':waiting(t)?'待审批':t.state==='running'?(items.length?'执行中':'规划中'):t.run.verified?'已完成 · 验收通过':stateNames[t.state]
  const count=items.length?done+' / '+items.length+' 步':'等待计划'
  const pending=items.find(s=>!s.result)
  const rows=items.map((s,i)=>{
    const current=s===pending&&running
    const detail=s.result?.replaceAll('\n',' · ')||(current?'执行中':s===pending&&t.state==='failed'?t.report:active(t)?'等待执行':'未执行')
    return `<button class="step ${s.result?'done':current?'now':''}" data-step="${i}" data-id="${t.id}">
      <i>${s.result?icon('check'):i+1}</i>
      <span><b>${escape(s.title)}${s.target?' · '+escape(s.target):''}</b><small>${s.retry?'自动补做 · ':s.added?'自动补齐 · ':i<t.run.reused?'沿用 · ':s.local?'本机工具 · ':''}${escape(detail)}</small></span>${icon('right')}</button>`
  }).join('')
  return `<div class="plan">
    <div class="planMeta">${provider(t)} · ${status}<b>${count}</b></div>
    <div class="segments">${items.map(s=>`<i class="${s.result?'done':s===pending&&running?'now':''}"></i>`).join('')}</div>
    ${actionBox(t)}
    ${t.run.reviews?.length?`<small class="reviewNote">动态复核 ${t.run.reviews.length} 次 · ${t.run.reviews.some(r=>r.before.join()!==r.after.join())?'已调整后续计划':'已确认后续计划'}</small>`:''}
    ${t.run.criteria?.length?`<details class="goalList"><summary>验收条件 · ${t.run.criteria.length} 项</summary><ol>${t.run.criteria.map(c=>'<li>'+escape(c)+'</li>').join('')}</ol></details>`:''}
    ${rows||'<p>'+escape(t.report||'正在等待 Worker 接单')+'</p>'}
    ${t.run.goalReviews?.length?`<small class="reviewNote">逐项目标验收 · ${t.run.goalReviews.length} 轮 · ${t.run.inspection?.goals?'通过':'见任务详情'}</small>`:''}
    ${t.run.inspection?.model?`<small class="reviewNote">独立审查通过 · ${t.run.verdicts.length} 次审查 · ${t.run.events?.filter(e=>['自动纠错','自动补做'].includes(e.action)).length||0} 次返工</small>`:''}
    ${paused?'':recovery(t)}
    <button class="planDetail" data-task="${t.id}">${calls?'模型已调用 '+calls+' 次 · ':''}查看任务详情 ${icon('right')}</button>
  </div>`
}
const findings={ok:'通过',delivery_state:'业务状态与实际操作不符',language:'语言不符',responsibility:'责任方错误',contradiction:'内容矛盾',omission:'要求遗漏',commitment:'未经授权的业务承诺',date:'日期缺失或错误',schedule:'把演示意向写成已确认',time_window:'演示时间偏离来信',
  goal:'目标未达标',duplicate:'对象内容重复',bad_tool:'工具参数有误',TRUNCATED:'模型输出被截断',counts:'行列数不符',artifact:'附件缺失或变更',structure:'表格格式错误',unverified:'名称或产品缺少依据',internal_note:'混入内部指令',empty_draft:'草稿不完整',empty_csv:'表格不完整',invalid_days:'天数无效',missing_review:'缺少审查'}
function budgetDetails({budget,calls,callLog,repairs,edits,verified,recoveries,factCorrections,experience},state){
  if(!budget)return ''
  const phase={plan_work:'拆解',review_plan:'复核计划',save_draft:'草稿',export_csv:'清单',edit_file:'局部编辑',followup_date:'计算日期',review_schedule:'演示仲裁',review_claims:'实体与状态仲裁',review_result:'独立审查',review_summary:'汇总仲裁',verify_goals:'目标验收',summary:'汇总'}
  const cap=budget.maximum===null?'本单不限次数':'上限 '+budget.maximum+' 次'
  const notes=['模型调用 · 已用 '+calls+' / '+budget.limit+' 次 · '+cap+' · '+(verified?'已完成最终验收':budget.blocked||budget.maximum!==null&&calls>=budget.maximum||state==='failed'||state==='stopped'?'未通过最终验收':callLog?.at(-1)?.reserved===0?'本次调用含最终验收':'最终验收预留 1 次')]
  const p=budget.plan
  if(p)notes.push('最近一次调度 · 计划 '+p.planning+' · 生成与返工 '+p.generations+' · 首审与演练返工 '+p.exercise+' · 其他核对 '+p.checks+' · 最终验收 '+p.final)
  for(const c of budget.changes)notes.push('第 '+c.after+' 次后还需 '+c.remaining+' 次，预算 '+c.from+' → '+c.to)
  if(callLog?.length)notes.push(callLog.map(c=>c.call+'. '+phase[c.phase]+(c.arbitrates?(c.combinedDate?'（合并争议与日期复核）':'（争议仲裁）'):'')).join(' → '))
  for(const f of factCorrections||[])notes.push('第 '+f.call+' 次调用 · '+phase[f.tool]+'事实标签校正 · 文件未改动\n'+f.changes.map(c=>c.from+' → '+c.to+'（依据「'+c.quote+'」）').join('，'))
  for(const r of recoveries||[])notes.push('第 '+r.after+' 次调用 · '+phase[r.phase]+' · '+r.reason+
    (r.needed?'\n'+(r.remaining===null?'本单不限次数':'距上限还有 '+r.remaining+' 次')+'，恢复及后续验收需 '+r.needed+' 次':'')+
    (r.strategy==='rebind'&&r.retry?'\n自动续做 · 依据原件重新核实指定项':'')+
    (r.focus?'\n单列核对 '+r.focus.id+' · 第 '+r.focus.row+' 行':'')+
    (r.retry?'\n第 '+r.retry+' 次调用重新仲裁'+(r.failed?' · '+r.failed:''):' · 未重试'))
  for(const e of edits||[]){
    const slots=e.slots.map(s=>s.id.replace(/^R(\d+)C(\d+)$/,'第 $1 行第 $2 列').replace(/^L(\d+)$/,'第 $1 行'))
    notes.push('第 '+e.call+' 次调用 · '+phase[e.tool]+'局部返工 · '+slots.join('、')+' · 其他位置未改动')
    if(e.rejected)notes.push('增量验收仅退回 '+e.rejected.join('、'))
  }
  for(const [tool,memory] of Object.entries(experience||{})){
    const strategy={ground:'核对原始资料',simplify:'改用通称',rebuild:'依据原始资料重建',correct:'定向纠正'}[memory.strategy]
    notes.push('纠错经验 · '+phase[tool]+' · 累计 '+memory.attempts+' 次 · '+strategy+' · '+memory.issues.map(i=>findings[i]||'格式或参数').join('、'))
  }
  const first=callLog?.[0]?.holds
  if(first?.date)notes.push('起始已计入'+(first.semantic?'演示仲裁、':'')+(first.claims?'实体与状态仲裁、':'')+'日期复核与最终审查')
  for(const r of repairs||[]){
    notes.push('第 '+r.after+' 次后返工 · '+(phase[r.tool]||r.tool)+' · '+r.issues.map(i=>findings[i]||'模型返回格式错误').join('、'))
    for(const item of r.details||[])if(item.rows.length)notes.push((findings[item.issue]||item.issue)+' · 第 '+item.rows.join('、')+' 行')
    if(r.progress)notes.push('未核实词项已从 '+r.progress.from+' 项降至 '+r.progress.to+' 项，继续修正剩余项')
    if(r.conflicts)notes.push((r.strategy==='rebuild'?'重建待修内容':r.strategy==='simplify'?'改用通称':'核对原始资料')+' · '+r.conflicts.map(c=>(c.row?'第 '+c.row+' 行 ':'')+(c.term||'未核实词项')).join('、'))
  }
  return '\n\n'+notes.join('\n')
}
function dateDetails({dates,dateEvidence:claim,csv,claimSupported,dateConflict,recheckOf,simulatedClaim}){
  if(!dates)return ''
  const notes=[(recheckOf?'复核第 '+recheckOf+' 次调用的同一份清单':'日期实测')+' · '+dates.reason]
  if(simulatedClaim)notes.push('模拟争议 · 测试程序另报第 1 行为空，保留模型原判')
  else if(claim){
    const actual=dates.values[claim.row-1]
    notes.push('模型指出第 '+claim.row+' 行 · 模型读数 '+(claim.actual||'空')+' · 文件实测 '+(actual===undefined?'行号越界':actual||'空')+
      ' · 应为 '+dates.expected+(claimSupported?'（证据一致）':'（证据不符）'))
  }else if(csv==='date')notes.push('模型未提供具体错误行')
  if(dateConflict)notes.push('日期判定冲突 · 保留原清单，不计入文件返工')
  return '\n'+notes.join('\n')
}
function inspectionDetails({inspection,verdicts,drill,rejectedSummaries,scheduleReviews,claimReviews,summaryReviews,arbitrations}){
  if(!inspection&&!verdicts?.length&&!scheduleReviews?.length&&!claimReviews?.length&&!summaryReviews?.length)return ''
  const notes=(verdicts||[]).map((v,i)=>{
    const rules=v.rules?.map(r=>(r.target==='save_draft'?'草稿':'清单')+' · '+findings[r.issue]+(r.invalidRows?'（第 '+r.invalidRows.join('、')+' 行）':''))
    const rejected=rejectedSummaries?.find(r=>r.call===v.call)
    return '第 '+(i+1)+' 轮 · '+(v.call?'第 '+v.call+' 次调用 · ':'')+time(v.at)+'\n模型审查 · 草稿'+findings[v.draft]+' · 清单'+findings[v.csv]+
      (v.additional?.length?'\n模型补充 · '+v.additional.map(a=>(a.target==='draft'?'草稿':'清单')+(a.row?'第 '+a.row+' 行':'')+' · '+findings[a.issue]).join('，'):'')+
      (rules?'\n文件规则核对 · '+(rules.join('，')||'通过'):'')+dateDetails(v)+
      (rejected?'\n汇总已退回 · '+findings[rejected.issue]:'')
  })
  for(const r of scheduleReviews||[]){
    const source={rule:'规则争议',model:'模型争议',drill:'模拟争议'}[r.source]
    const decision={conditional:'附条件确认',proposal:'提议',confirmed:'已经确认',unclear:'无法判断'}[r.status]
    const window={next_week:'保留下周',different:'发生改期',missing:'时间遗漏',other:'未指定下周'}[r.window]
    const diagnosis={supported:'证据充分',rule_false_positive:'排除规则误判',evidence:'引文证据不完整',rule_conflict:'规则与判定冲突',business:'业务错误',uncertain:'无法判断'}[r.diagnosis]
    const excerpts=r.evidence?.length?r.evidence.map(e=>({model:'模型引用',context:'相邻原句',window:'时间依据'})[e.origin]+' · '+e.quote).join('\n'):'原句 · '+r.quote
    notes.push('第 '+r.call+' 次调用 · 语义仲裁 · '+source+' · '+(r.matched?'通过':'未通过')+(diagnosis?' · '+diagnosis:'')+
      '\n'+decision+' · '+window+'\n'+excerpts+'\n依据 · '+r.reason+(r.problem?'\n需核实 · '+r.problem:''))
  }
  for(const a of arbitrations||[]){
    notes.push('第 '+a.call+' 次调用 · 争议复核 · '+(a.source==='drill'?'模拟争议':'模型争议')+
      (a.combinedDate?' · 日期及备注与最终验收合并核实':' · 复核第 '+a.after+' 次送审的原件'))
    for(const r of a.rulings)notes.push(findings[r.issue]+(r.row?' · 第 '+r.row+' 行':'')+' · '+(r.decision==='clear'?'误报，保留原文':'确认问题，返工')+'\n引用 · '+r.quote+'\n依据 · '+r.reason)
  }
  for(const review of claimReviews||[]){
    const source={rule:'规则争议',model:'模型争议',drill:'模拟争议'}[review.source]
    notes.push('第 '+review.call+' 次调用 · 实体与状态仲裁 · '+source+' · '+(review.cleared?'保留原件':'未通过'))
    for(const t of review.terms||[])notes.push('前置仲裁'+(t.aligned?' · 原句已对齐':'')+(t.row?' · 第 '+t.row+' 行':'')+' · '+t.term+' ↔ 「'+t.anchor.quote+'」 · '+({clear:'保留',defect:'返工',uncertain:'证据不足'})[t.decision]+'\n依据 · '+t.reason)
    for(const r of review.rules){
      const title=r.rule_id==='unverified'?'实体依据':'发送状态'
      notes.push(title+' · '+({clear:'通过',defect:'需返工',uncertain:'证据不足'})[r.decision]+(r.row?' · 第 '+r.row+' 行':'')+' · 「'+r.quote+'」\n依据 · '+r.reason)
    }
  }
  for(const review of summaryReviews||[]){
    const sources={task:'任务',mail:'客户来信',goal:'项目目标',project:'项目',supplement:'补充资料',memory:'已确认的项目记忆',draft:'草稿',csv:'清单',receipts:'工具回执'}
    const result=review.challenge?'存在争议，保留原文待复核':review.clear?'通过':'只退回汇总'
    notes.push('第 '+review.call+' 次调用 · 汇总仲裁 · 核对第 '+review.after+' 次生成的汇总 · '+result)
    if(review.recheckOf)notes.push('复核第 '+review.recheckOf+' 次争议原句'+(review.clear?' · 排除误判，保留汇总':''))
    if(review.level==='semantic')notes.push('语义裁决 · '+(review.clear?'原文依据已核实':'需要复核或返工'))
    if(review.blocked)notes.push('客观约束未通过 · '+findings[review.blocked])
    for(const r of review.rules)notes.push(({unverified:'事实来源',delivery_state:'业务状态',contradiction:'文件一致性'})[r.rule_id]+
      ' · '+sources[r.source]+' · '+({clear:'通过',defect:'需返工',uncertain:'证据不足'})[r.decision])
  }
  if(drill?.fault&&verdicts?.length){
    const first=verdicts[0]
    const hit=(target,issue)=>first[target]===issue||first.additional?.some(a=>a.target===target&&a.issue===issue)
    const expected=[drill.fault,'date',...(drill.targeted?['unverified','delivery_state','internal_note']:[])]
    const found=expected.filter((issue,i)=>hit(i?'csv':'draft',issue))
    notes.push('首轮模型识别 '+found.length+' / '+expected.length+' 项 · '+expected.map(i=>findings[i]+(found.includes(i)?'（命中）':'（未准确识别）')).join('、'))
  }
  if(drill?.detections)notes.push('注入副本 · 独立规则检出 '+drill.detections.filter(d=>d.matched).length+' / '+drill.detections.length+' 项')
  if(drill?.passed)notes.push(drill.incremental?'局部返工通过 · 两份文件均已核对修改范围和最终内容':'返工验收通过 · 草稿与清单均已重新生成并通过复审')
  if(inspection?.draft?.german)notes.push('邮件语言检查通过 · 德语')
  if(inspection?.sampleCheck)notes.push('未发现未经授权的供样承诺')
  if(inspection?.demoPending)notes.push('已核对来信 · 客户希望'+(inspection.demoNextWeek?'下周':'')+'安排演示，双方尚未确认')
  if(inspection?.datesChecked)notes.push('已核对全部 '+inspection.datesChecked+' 行跟进日期')
  if(inspection?.draft?.provideSpecs)notes.push('已核对资料交付方向 · 我方提供')
  if(inspection?.csv)notes.push('CSV 文件实测 · '+inspection.csv.rows+' 行数据 · '+inspection.csv.columns+' 列')
  if(inspection?.evidence){
    notes.push('已检查内部纠错指令 · 已溯源 '+inspection.evidence.filter(e=>e.source).length+' 项')
    const source={project:'项目名称',goal:'项目目标',task:'任务原文',mail:'来信摘录',supplement:'本单补充资料',memory:'已确认的项目记忆'}
    const target={save_draft:'草稿',export_csv:'清单',summary:'汇总'}
    const citation=f=>source[f.source]+'「'+f.quote+'」'
    for(const f of inspection.evidence)if(f.kind!=='business')notes.push(target[f.target]+' · '+f.value+' ← '+(f.subject?citation(f.subject)+' + ':'')+citation(f)+(f.call?'（第 '+f.call+' 次仲裁）':''))
  }
  if(inspection?.summary)notes.push('汇总核对通过')
  return '\n\n'+(verdicts?.length?'独立结果审查':'结果核对')+'\n'+notes.join('\n')
}
function showRejections(t,arbitration=false){
  const box=document.createElement('details')
  box.className='rejections'
  const title=document.createElement('summary')
  title.textContent=arbitration?'查看仲裁失败原文（'+t.run.arbitrationFailures.length+'）':'查看退回的汇总原文（'+t.run.rejectedSummaries.length+'）'
  box.append(title)
  box.ontoggle=async()=>{
    if(!box.open||box.childElementCount>1)return
    const content=document.createElement('div')
    content.textContent='正在读取本机记录…'
    box.append(content)
    try{
      const entries=await api('/workspace/'+(arbitration?'arbitration-failures':'rejections')+'/'+t.p.worker+'/'+t.id)
      content.textContent=entries.map(r=>'第 '+r.call+' 次调用 · '+(arbitration?r.phase:findings[r.issue])+'\n'+r.reason+
        (r.items?'\n争议编号 · '+r.items.map(i=>i.id+' '+(findings[i.issue]||i.issue)+(i.row?' 第 '+i.row+' 行':'')).join('、'):'')+
        '\n\n退回原文（未通过验收）\n'+(r.text||'无可用的模型原文')).join('\n\n────────\n\n')
    }catch(e){
      content.remove()
      box.open=false
      toast(e.message)
    }
  }
  $('infoFiles').append(box)
}
function ruleDetails({rules:r,actions:a}){
  if(!r||!a)return ''
  const rules=[r.language&&r.language+'邮件',r.samples&&(r.sampleAllowed?'供样已获授权':'供样须授权'),
    r.trial&&(r.trialAllowed?'免费试用已获授权':'免费试用待审批'),r.demoPending&&(r.demoNextWeek?'下周演示待确认':'演示待确认'),
    r.provideSpecs&&'我方提供资料',r.followup&&'跟进日 '+r.followup].filter(Boolean)
  const facts=[a.draftSaved&&'草稿已保存',a.csvSaved&&'清单已保存',a.dateCalculated&&'已计算日期',
    a.sent?'已发信':'未发信',a.reminderSet?'已设置提醒':'未设置提醒'].filter(Boolean)
  return '\n\n本单约束 · '+(rules.join(' · ')||'按原始任务核对')+'\n工具实际完成情况 · '+facts.join(' · ')
}
function taskSteps(t){
  const memory=t.memoryMode==='blank'?'\n\n完全空白测试 · 排除项目名称、目标、样例、项目记忆和历史统计。':t.memoryMode==='isolated'?'\n\n独立测试 · 未读写项目记忆，已禁用历史统计。':
    t.memoryMode==='project'?'\n\n项目模式 · 向模型提供 '+t.memoryRefs.length+' 条相关记忆'+t.memoryRefs.map(r=>' · '+r.id.slice(0,8)+' v'+r.revision).join(''):''
  if(!t.run)return memory
  return memory+(t.run.from?'\n\n沿用前 '+t.run.reused+' 步 · 原工单 '+t.run.from:'')+'\n\n执行步骤 · '+provider(t)+(t.run.calls?' · '+t.run.calls+' 次调用':'')+'\n'+
    t.run.steps.map((s,i)=>(i+1)+'. '+s.title+'（'+s.label+(s.target?' · '+s.target:'')+'）'+(s.added?' · 自动补齐':'')+
      (s.retry?'\n自动补做原因 · '+s.retry:'')+'\n'+(s.result||'未完成')).join('\n\n')+
    (t.run.reviews||[]).map(r=>'\n\n动态复核 · 第 '+r.done+' 步后\n原计划 '+r.before.join(' → ')+'\n新计划 '+(r.after.join(' → ')||'进入验收')).join('')+
    (t.run.changes||[]).map(c=>'\n\n追加要求 · '+time(c.at)+'\n'+c.text).join('')+
    (t.run.sources?.length?'\n\n验收依据 · 本单用户原文\n'+t.run.sources.map(s=>s.id+' · '+s.quote).join('\n'):
      t.run.criteria?.length?'\n\n本单验收条件\n'+t.run.criteria.map(c=>'• '+c).join('\n'):'')+
    (t.run.discardedCriteria||[]).map(c=>'\n未采用 · '+c.claim+'（'+c.reason+'）').join('')+
    (t.run.goalChallenges||[]).map(c=>'\n\n返工前复核 · 第 '+c.call+' 次调用\n'+c.conflicts.map(i=>i.id+' · '+i.reason).join('\n')+
      (c.withdrawn?.length?'\n原版本通过 · 撤销返工 '+c.withdrawn.join('、'):c.resolved?'\n已再次核对':'\n尚未解决')).join('')+
    (t.run.inspection?.evidence||[]).filter(e=>e.kind==='business').map(e=>'\n'+e.value+' · '+({fact:'原文事实',unknown:'待确认',inference:'推测或计划'})[e.status]+(e.quote?' · '+e.quote:'')).join('')+
    (t.run.goalReviews||[]).map((r,i)=>'\n\n目标验收 · 第 '+(i+1)+' 轮 · 第 '+r.call+' 次调用'+(r.missing?'\n缺少步骤 · '+r.missing:'')+
      r.items.map(x=>'\n'+x.id+(x.basis?' 对应 '+x.basis:'')+' · '+({pass:'通过',redo:'返工',blocked:'受阻'})[x.decision]+' · '+x.reason+(x.quote?'\n结果原文 · '+x.quote:'')).join('')).join('')+
    ruleDetails(t.run)+budgetDetails(t.run,t.state)+inspectionDetails(t.run)+
    (t.run.events?.length?'\n\n调整与纠错记录\n'+t.run.events.map(a=>time(a.at)+'  '+a.action+' · '+a.detail).join('\n'):'')+
    (t.run.audit?.length?'\n\n工具权限记录\n'+t.run.audit.map(a=>time(a.at)+'  '+a.tool+(a.target?' · '+a.target:'')+' · '+decisions[a.decision]).join('\n'):'')+
    (t.run.verified?'\n\n验收通过 · '+(t.run.steps.filter(s=>s.file).map(s=>s.file).join('、')||'已核对工具结果'):'')+
    (t.memoryMode==='off'&&t.run.required&&!t.run.from?'\n本次工单未引用历史问答。':'')
}
function panels(p){
  renderComparisons(p)
  $('showMemory').disabled=false
  $('showMemory').textContent='项目记忆 · '+(p.memoryCount||0)
  $('memoryMode').value=memoryModes.get(p.worker)||'project'
  memoryHint()
  $('worker').innerHTML=bot+'<h2>'+label(p)+'</h2>'+badge(state(p))+pauseButton(p)
  $('worker').className='bar '+color(p)
  $('chat').className=color(p)
  const welcome=`<div class="turn">${bot}<div class="bubble"><b>你好，我是 ${escape(p.name)} 的专属 Worker。</b>${escape(p.goal||'我会在这里记录项目任务和结果。')}<br>你可以直接输入任务，或从下方选择快捷操作。</div></div>`
  const turns=p.tasks.slice().reverse().map(t=>{
    const content=t.state==='stopped'?'已停止本次任务。':p.paused&&active(t)?'Worker 已暂停，恢复后继续处理。':t.report||(t.state==='pending'?'任务已加入队列…':'正在读取任务…')
    return `<div class="mine"><div class="bubble">${escape(t.title)}</div></div><div class="turn">${bot}<div class="bubble">${escape(content)}${files(t,p.worker)}<div class="sub"><small>${provider(t)} · ${time(t.updated)}</small>${needsInput(t)?`<button data-supply="${t.id}">补充资料</button>`:''}${active(t)&&t.run&&t.model!=='local'&&!t.run.drill&&!t.comparison&&!needsInput(t)?`<button data-amend="${t.id}">追加要求</button>`:''}${active(t)?stopButton(t):t.state==='completed'?`<button data-copy="${t.id}">${icon('copy')}复制结果</button>`:''}<button data-task="${t.id}">详情</button></div></div></div>`
  }).join('')
  const chat=$('chat')
  const nearBottom=chat.scrollHeight-chat.scrollTop-chat.clientHeight<75
  const changed=chat.dataset.worker!==String(selected)
  if(changed || chat.dataset.content!==turns){
    chat.innerHTML=welcome+turns
    chat.dataset.worker=selected
    chat.dataset.content=turns
    if(changed||nearBottom)chat.scrollTop=chat.scrollHeight
  }
  const events=[]
  const add=(at,title,detail,symbol,cls='')=>events.push({at,title,detail,symbol,cls})
  add(p.created,'项目已创建',p.name,'folder','grey')
  add(p.created,'已绑定 '+label(p),'该 Worker 只处理本项目的任务','bot')
  for(const t of [...p.tasks].reverse()){
    add(t.created,'DS Core 已派工',t.title,'send')
    for(const event of t.run?.events||[])add(event.at,event.action,event.detail,'activity')
    if(t.started)add(t.started,label(p)+' 开始执行',t.title,'activity')
    if(t.state==='completed')add(t.updated,'任务已完成',t.title,'check','green')
    if(t.state==='stopped')add(t.updated,'任务已停止',t.title,'pause','grey')
    if(t.state==='failed')add(t.updated,'任务执行失败',t.report,'info','grey')
    if(t.state==='running'&&t.report&&!needsInput(t))add(t.updated,t.report,t.title,'activity')
  }
  const html=events.reverse().sort((a,b)=>b.at.localeCompare(a.at)).slice(0,40).map(e=>
    `<div class="event"><i class="${e.cls}">${icon(e.symbol)}</i><b>${escape(e.title)}</b><time title="${new Date(e.at).toLocaleString()}">${time(e.at)}</time><p>${escape(e.detail)}</p></div>`).join('')
  const latest=p.tasks.findLast(active)||p.tasks[0]
  const run=latest?.run
  $('activityTitle').textContent=run?'执行步骤':'执行动态'
  const example=`<button id="example" data-example><b>${icon('flow')} 试试多步任务 ${icon('right')}</b><small>读邮件、起草回复、导出跟进表</small></button>`
  const timeline=$('timeline')
  const body=(p.paused?'<p class="notice">Worker 已暂停，任务进度已保留。</p>':'')+
    (run?steps(latest,p.paused)+'<div class="eventTitle">项目动态</div>':!p.paused?example:'')+html
  if(timeline.dataset.content!==body){
    timeline.innerHTML=body
    timeline.dataset.content=body
    timeline.scrollTop=0
  }
  $('message').placeholder=p.paused?'恢复 Worker 后可分配新任务':'给 '+label(p)+' 分配任务…'
  $('message').disabled=!!p.paused
  controls()
}
function controls(){
  const tasks=current()?.tasks||[]
  const empty=!tasks.length&&!current()?.memoryCount
  $('clearProject').disabled=busy||empty||tasks.some(active)
  $('clearProject').title=empty?'当前项目暂无任务或记忆':tasks.some(active)?'请先完成或停止所有任务':'清空当前项目的任务、附件和记忆'
  $('confirmClear').disabled=busy
  $('sendSupply').disabled=busy
  $('send').disabled=busy||!$('message').value.trim()||!!current()?.paused
  document.querySelectorAll('[data-quick]').forEach(b=>b.disabled=busy||!!current()?.paused)
}
const stopButton=t=>`<button class="secondary" data-stop="${t.id}">停止任务</button>`
function render(){
  if(!items.length)return
  const p=current()
  updateModel(p)
  const desk=view==='desk', history=view==='history'
  $('pageLabel').textContent={desk:'项目工作台',history:'任务记录',workers:'Worker 列表'}[view]
  $('title').textContent=desk?'我的项目':$('pageLabel').textContent
  $('desk').hidden=!desk
  $('other').hidden=desk
  $('status').hidden=!history
  $('count').textContent=items.length
  document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',view===b.dataset.view))
  $('projectNav').innerHTML=items.map(q=>`<button class="${color(q)} ${p===q&&desk?'chosen':''}" data-select="${q.worker}">${icon('folder')}<span class="cut">${escape(q.name)}</span></button>`).join('')
  if(desk){
    const projects=$('projects')
    if(projects.childElementCount!==items.length)projects.innerHTML=items.map(q=>`<button class="project ${color(q)}" data-select="${q.worker}">
      <svg class="scene" aria-hidden="true"><use href="/scenes.svg#${['berlin','paris','tokyo'][q.worker-1]||'city'}" width="100%" height="100%"/></svg>
      <span class="check">${icon('check')}</span>
      <strong class="cut">${escape(q.name)}</strong><span class="meta">${bot}${label(q)}${badge(state(q))}</span></button>`).join('')
    items.forEach((q,i)=>{
      const card=projects.children[i]
      card.setAttribute('aria-pressed',String(p===q))
      card.classList.toggle('chosen',p===q)
      card.querySelector('.check').hidden=p!==q
      const status=card.querySelector('.status')
      if(!status.classList.contains(state(q)))status.outerHTML=badge(state(q))
    })
    panels(p)
    return
  }
  const filter=$('filter').value
  $('filter').innerHTML='<option value="">全部项目</option>'+items.map(q=>`<option value="${q.worker}">${escape(q.name)}</option>`).join('')
  $('filter').value=filter
  const matching=items.filter(q=>!filter||q.worker===Number(filter))
  const tasks=matching.flatMap(q=>q.tasks.map(t=>({...t,p:q}))).filter(t=>$('status').value==='all'||taskState(t)===$('status').value).sort((a,b)=>b.created.localeCompare(a.created))
  $('count').textContent=history?tasks.length:matching.length
  $('records').innerHTML=history?tasks.map(t=>`<div class="row ${color(t.p)}">${bot}<button data-task="${t.id}" class="person"><b>${escape(t.title)}</b><small>${escape(t.p.name)} · ${label(t.p)} · ${new Date(t.created).toLocaleString()}</small></button>${badge(t.p.paused&&active(t)?'paused':taskState(t))}${active(t)?stopButton(t):`<button class="secondary" data-task="${t.id}">详情</button>`}</div>`).join('')||'<div class="empty">暂无符合条件的任务<button class="primary" data-view="desk">前往项目工作台</button></div>':
    matching.map(q=>`<div class="row ${color(q)}">${bot}<button data-select="${q.worker}" class="person"><b>${label(q)} · ${escape(q.name)}</b><small>${escape(routeLabel(q.routing))} · 已完成 ${q.tasks.filter(t=>t.state==='completed').length} 项　待处理 ${q.tasks.filter(active).length} 项</small></button>${badge(state(q))}${pauseButton(q)}</div>`).join('')
}
function reveal(){
  const card=$('projects').querySelector('.chosen')
  if(!card||view!=='desk')return
  const parent=$('projects'),offset=card.getBoundingClientRect().left-parent.getBoundingClientRect().left
  if(offset<0||offset+card.offsetWidth>parent.clientWidth)parent.scrollLeft+=offset-3
}
new ResizeObserver(reveal).observe($('projects'))
function navigate(next,worker=selected,filter=''){
  $('callLimit').value='default'
  drafts.set(selected,$('message').value)
  selected=worker
  localStorage.setItem('x2-selected',worker)
  view=next
  $('message').value=drafts.get(selected)||''
  document.body.classList.remove('expanded')
  $('filter').value=''
  $('status').value='all'
  render()
  if(filter){$('filter').value=filter;render()}
  reveal()
}
async function refresh(force=false){
  const v=++version
  try{
    const data=await api('/workspace/projects')
    if(v!==version)return
    $('connectionText').textContent='DS Core 已连接'
    $('connection').classList.remove('off')
    $('error').hidden=true
    const value=JSON.stringify(data)
    if(lastRender===value&&!force)return true
    const first=!lastRender
    items=data
    if(!current())selected=items[0].worker
    render()
    if(first)reveal()
    lastRender=value
    return true
  }catch(e){
    $('connectionText').textContent='连接中断'
    $('connection').classList.add('off')
    $('error').textContent=e.message==='Failed to fetch'?'本机服务未连接，请检查启动窗口。':e.message
    $('error').hidden=false
  }
}
async function act(action,body,done){
  if(busy)return
  busy=true
  controls()
  try{
    const result=await api('/workspace/'+action,body)
    if(await refresh(true))done?.(result)
  }catch(e){
    if($('memoryDialog').open)$('memoryError').textContent=e.message===errors.CONFLICT?'记忆已变化或存在相同记录，请关闭后重新查看。':e.message===errors.INVALID_INPUT?'请检查字段、日期和记忆内容，不能包含密钥或操作指令。':e.message
    else if($('clearDialog').open)$('clearError').textContent=e.message===errors.CONFLICT?'任务或记忆已变更，或任务仍在执行。请取消后重新查看。':e.message
    else if($('supplyDialog').open)$('supplyError').textContent=e.message===errors.CONFLICT?'任务状态或要求已变化，请关闭后重新查看。':e.message
    else if($('toolsDialog').open)$('policyNote').textContent=e.message
    else if($('newProject').open)$('formError').textContent=e.message
    else toast(e.message)
  }finally{busy=false;controls()}
}
function send(text,typed=false){
  const worker=selected
  if(!text.trim()||current()?.paused)return
  if(model!=='local'&&!current().routing.connected)return showModelDialog(false,null,true)
  const memoryMode=$('memoryMode').value,compare=memoryMode==='compare'
  if((compare||memoryMode==='blank')&&model==='local')return toast('请先连接线上模型，此模式不调用本地模板')
  if(compare&&!isAuto())return toast('请打开自主执行后再进行对照')
  const unlimited=typed&&!$('callLimit').hidden&&$('callLimit').value==='unlimited'
  if(compare&&!confirm('自动对照会把同一指令交给 '+modelName(current().routing)+' 执行两次，按两单计费。带记忆组会提供相关记忆，独立组不读取。两组均不学习。'+(unlimited?'两单均不限次数。':'每单最多 10 次。')+'确认开始？'))return
  $('callLimit').value='default'
  act(compare?'compare':'task',{text:text.trim(),worker,model,memoryMode,confirm:compare,route:current().routing.route,auto:isAuto(),unlimited,request:crypto.randomUUID()},()=>{
    if(compare&&worker===selected){memoryModes.set(worker,'project');$('memoryMode').value='project';memoryHint();$('showComparison').click()}
    if(typed){drafts.delete(worker);if(worker===selected&&$('message').value===text)$('message').value=''}
    if(worker===selected)$('chat').scrollTop=$('chat').scrollHeight
  })
}
$('modelSettings').onclick=()=>showModelDialog(false,null,model!=='local'&&!current().routing.connected)
$('startDrill').onclick=()=>{
  $('toolsDialog').close()
  showModelDialog(true)
}
let editingProject,resumeOnConnect,drillRequest
const presets={deepseek:'deepseek-flash',openai:'gpt-4.1-mini',qwen:'qwen-plus'}
const editingDefault=()=>$('modelScope').value==='default'
const savedRoute=()=>editingDefault()?editingProject.defaults:editingProject.routing
function loadScope(){
  const route=savedRoute()
  const launch=!!(resumeOnConnect||drillRequest)
  const inherit=!editingDefault()&&!route.scope&&!launch
  const select=$('modelProvider')
  for(const option of select.options){
    option.disabled=option.value==='inherit'&&(editingDefault()||launch)||option.value==='local'&&launch
  }
  select.value=inherit?'inherit':launch&&route.model==='local'?'deepseek':route.provider
  $('scopeNote').textContent=editingDefault()?'影响所有沿用默认设置的项目。单独设置的项目保持不变。':
    '工作台默认 · '+routeLabel(editingProject.defaults)
  loadProvider()
}
function loadProvider(){
  const service=$('modelProvider').value
  const route=savedRoute()
  const saved=service===route.provider
  $('apiKey').value=''
  $('modelId').value=saved?route.model:presets[service]||''
  $('baseUrl').value=saved?route.baseUrl||'':service==='qwen'?'https://dashscope.aliyuncs.com/compatible-mode/v1':''
  $('endpointNote').textContent=service==='qwen'?'使用百炼控制台中与密钥同地域的地址，结尾为 /compatible-mode/v1。':
    service==='compatible'?'仅填写可信的公网 HTTPS 地址。该服务将收到密钥和任务内容，须支持 /models 和 /chat/completions。':''
  $('endpointNote').hidden=!$('endpointNote').textContent
  $('modelError').textContent=''
  modelFields()
}
function modelFields(){
  const service=$('modelProvider').value
  const remote=!['local','inherit'].includes(service)
  const custom=['qwen','compatible'].includes(service)
  const route=savedRoute()
  const launch=!!(resumeOnConnect||drillRequest)
  const same=route.connected&&route.provider===service&&route.model===$('modelId').value.trim()&&
    (!custom||route.baseUrl===$('baseUrl').value.trim().replace(/\/$/,''))&&
    (editingDefault()||route.scope!==0||launch)
  $('modelScope').disabled=launch
  $('modelProvider').disabled=launch&&route.connected
  $('modelIdField').hidden=!remote
  $('modelId').disabled=!remote||launch&&route.connected
  $('endpointField').hidden=!custom
  $('baseUrl').disabled=!custom||launch&&route.connected
  $('usageNote').hidden=!remote
  $('credentials').hidden=$('apiKey').disabled=!remote||!!same
  $('disconnectNote').hidden=$('disconnectModel').hidden=!same||launch
  $('applyModel').textContent=launch?(same?'':'验证并')+(resumeOnConnect?'自动续做':'运行故障测试'):
    same?'完成':remote?'验证并连接':service==='inherit'?'沿用工作台默认':'使用本地演示'
}
$('modelScope').onchange=loadScope
$('modelProvider').onchange=loadProvider
$('modelId').oninput=modelFields
$('baseUrl').oninput=()=>{$('apiKey').value='';modelFields()}
function showModelDialog(drill,task,reconnect=false){
  editingProject=task?.p||current()
  const {worker,name,routing}=editingProject
  resumeOnConnect=task?{id:task.id,worker,request:crypto.randomUUID()}:null
  drillRequest=drill?{worker,auto:true,request:crypto.randomUUID()}:null
  $('resumeNote').hidden=!task
  if(task){
    const count=task.run.steps.filter(s=>s.result).length
    const limit=task.run.unlimited||task.run.resumeUnlimited?'不限次数':'沿用原调用上限'
    $('resumeNote').textContent='原工单使用 '+modelName(task)+'。续做会将本单资料和已完成的 '+count+' 步交给上方模型重新复核。'+limit+'，按量计费。'
  }
  $('drillNote').hidden=!drill
  $('modelTitle').textContent=task?'自动续做':drill?'故障注入测试':'模型设置'
  $('modelProject').textContent=name+' · '+(routing.scope?'单独设置':'沿用默认')+' · '+routeLabel(routing)
  $('modelScope').value=reconnect&&!routing.scope?'default':'project'
  loadScope()
  $('modelDialog').showModal()
}
$('modelDialog').onclose=()=>{editingProject=resumeOnConnect=drillRequest=null;$('modelForm').reset()}
$('modelDialog').oncancel=e=>{if($('applyModel').disabled)e.preventDefault()}
$('modelForm').onsubmit=async e=>{
  e.preventDefault()
  if($('applyModel').disabled)return
  const disconnect=e.submitter===$('disconnectModel')
  const worker=editingDefault()?0:editingProject.worker
  const saved=savedRoute()
  const provider=$('modelProvider').value
  const verify=!$('apiKey').disabled
  const data={worker,provider,previous:saved.route}
  if(verify)Object.assign(data,{model:$('modelId').value.trim(),baseUrl:$('baseUrl').value.trim(),apiKey:$('apiKey').value})
  $('apiKey').value=''
  const fields=[...e.target.elements].filter(b=>!b.disabled)
  fields.forEach(b=>b.disabled=true)
  $('modelError').textContent=''
  $('applyModel').textContent=verify?'验证中…':'处理中…'
  try{
    let target=saved
    if(disconnect)await api('/workspace/disconnect',{worker,previous:saved.route})
    else if(verify||provider==='inherit'||provider==='local')target=await api('/workspace/connect',data)
    if(resumeOnConnect||drillRequest){
      const job=resumeOnConnect||{...drillRequest,fault:$('draftFault').value}
      await api(resumeOnConnect?'/workspace/resume':'/workspace/drill',{...job,model:target.model,route:target.route})
      navigate('desk',job.worker)
    }
    const launch=!!(resumeOnConnect||drillRequest)
    toast(resumeOnConnect?'已接续原工单，正在自动复核':drillRequest?'已新建故障测试工单':disconnect?'已断开，模型设置已保留':verify?'已验证模型并连接':'已应用模型设置')
    await refresh(true)
    if(launch)setAuto(true)
    $('modelDialog').close()
  }catch(error){
    $('modelError').textContent=error.message
  }finally{
    fields.forEach(b=>b.disabled=false)
    if($('modelDialog').open)modelFields()
  }
}
$('create').onsubmit=e=>{
  e.preventDefault()
  act('create',Object.fromEntries(new FormData(e.target)),({worker})=>{
    $('newProject').close()
    navigate('desk',worker)
    toast('项目已创建，已绑定 '+label(current()))
  })
}
$('message').oninput=controls
$('compose').onsubmit=e=>{e.preventDefault();send($('message').value,true)}
$('message').onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
    e.preventDefault();$('compose').requestSubmit()
  }
}
$('filter').onchange=$('status').onchange=render
function contextDetails(t){
  const recap=t.run?.recap
  const lines=[]
  if(recap){
    lines.push('执行复盘 · '+(recap.verified?'已验收':recap.state==='failed'?'失败':recap.state==='stopped'?'已停止':'未独立验收')+
      (recap.intervened?' · 有补充或续做':'')+(recap.diagnosis?' · '+recap.diagnosis:''))
    for(const item of recap.items){
      lines.push(item.subject+' · '+item.cause+' · '+item.attempts+' 次')
      if(item.previous.length)lines.push('此前尝试 · '+item.previous.join(' → '))
      lines.push((recap.verified?'通过前的处理 · ':'尝试过的处理 · ')+item.strategy)
    }
    if(!recap.items.length)lines.push('未记录需要纠错的步骤')
  }
  if(t.run?.lessonSelection)lines.push('规划时选用经验 · '+(t.run.lessonSelection.map(m=>m.id.slice(0,8)+' v'+m.revision).join('、')||'无匹配'))
  for(const l of recap?.lessons||[])lines.push('经验 '+l.id.slice(0,8)+' · '+(l.selected?'已选用':'已召回')+
    (l.calls.length?' · 模型报告在第 '+l.calls.join('、')+' 次调用采用':' · 未报告采用')+
    (l.outcome==='clear'?' · 验收通过且同类问题未复发':l.outcome==='repeated'?' · 同类问题复发':''))
  if(t.run?.callLog?.some(c=>c.lessonReport===false))lines.push('有经验回报缺失或编号无效，未计入对应调用的采用次数。')
  if(t.metrics){
    const m=t.metrics
    lines.push('执行统计 · '+m.calls+' 次调用 · '+m.repairs+' 次返工 · '+m.retries+' 次仲裁重试 · '+m.overturned+' 次复核撤销 · '+m.approvals+' 次人工审批'+(m.seconds==null?'':' · '+m.seconds+' 秒'))
  }
  if(t.comparison)lines.push('对照组 '+t.comparison.slice(0,8)+' · '+(t.memoryMode==='project'?'带记忆':'独立')+' · 两组不回写记忆')
  if(!lines.length)return ''
  return '\n\n'+lines.join('\n')
}
function showContext(t){
  const audit=t.contextAudit||[]
  if(!audit.length)return
  const block=document.createElement('details'),head=document.createElement('summary'),body=document.createElement('div')
  head.textContent='查看模型上下文审计（'+audit.length+' 次）'
  body.className='contextAudit'
  body.textContent=audit.map(a=>'第 '+a.seq+' 次 · '+a.phase+' · '+a.bytes+' 字节 · '+a.messageCount+' 条消息\n'+
    '历史问答 '+a.history+' 条 · '+(a.input?'附本单指令':'仅读取本版核对资料')+' · 记忆 '+a.refs.length+' 条'+
    a.refs.map(m=>' · '+m.id.slice(0,8)+' v'+m.revision).join('')+'\n'+
    '资料字段 · '+(a.fields.join('、')||'无')+(a.sources?.length?'\n核对来源 · '+a.sources.join('、'):'')+(a.observations.length?'\n工具结果 · '+a.observations.join('、'):'')+
    '\n请求摘要 SHA-256 · '+a.digest).join('\n\n')
  block.append(head,body)
  $('infoFiles').append(block)
}
function renderComparisons(p){
  const groups=new Map()
  for(const t of p.tasks){
    if(!t.comparison)continue
    if(!groups.has(t.comparison))groups.set(t.comparison,{})
    groups.get(t.comparison)[t.memoryMode]=t
  }
  $('showComparison').hidden=!groups.size
  if(!$('compareDialog').open)return
  const pairs=[...groups.values()].filter(g=>g.project&&g.isolated)
  const closed=pairs.filter(g=>!active(g.project)&&!active(g.isolated))
  const passed=t=>t.state==='completed'&&t.run?.verified
  const rate=mode=>closed.filter(g=>passed(g[mode])).length+'/'+closed.length
  const avg=(mode,key)=>(closed.reduce((n,g)=>n+g[mode].metrics[key],0)/closed.length).toFixed(1)
  const total=closed.length?'已结束 '+closed.length+' 组 · 验收通过　带记忆 '+rate('project')+'　独立 '+rate('isolated')+
    ' · 平均调用 '+avg('project','calls')+' / '+avg('isolated','calls')+' · 平均返工 '+avg('project','repairs')+' / '+avg('isolated','repairs'):'暂无完整结果'
  function row(t){
    const m=t.metrics
    const values=[t.memoryMode==='project'?'带记忆':'独立',passed(t)?'通过':stateNames[taskState(t)],m.calls,m.seconds??'—',m.repairs,m.retries,m.overturned,m.approvals,t.memoryRefs.length,m.applied??'—']
    return '<tr>'+values.map(x=>'<td>'+x+'</td>').join('')+'</tr>'
  }
  $('compareTitle').textContent=p.name+' · 记忆对照报告'
  $('compareList').innerHTML='<p>'+total+'</p>'+pairs.map(({project:a,isolated:b})=>
    '<article><b>'+escape(a.title.slice(0,100))+'</b><p>'+escape(modelName(a))+' · '+a.comparison.slice(0,8)+(a.run?.unlimited?' · 不限次数':'')+'</p>'+
    '<div class="compareTable"><table><thead><tr><th>分组</th><th>验收</th><th>调用</th><th>秒</th><th>返工</th><th>仲裁重试</th><th>复核撤销</th><th>审批</th><th>记忆</th><th>采用经验</th></tr></thead><tbody>'+
    row(a)+row(b)+'</tbody></table></div>'+
    (!active(a)&&!active(b)&&!a.memoryRefs.length?'<p>带记忆组未命中记忆，本组不能说明记忆是否有效。</p>':'')+
    '<div class="memoryButtons"><button data-task="'+a.id+'">带记忆组详情</button><button data-task="'+b.id+'">独立组详情</button></div></article>').join('')
}
$('showComparison').onclick=()=>{
  $('compareDialog').showModal()
  renderComparisons(current())
}
const memoryModes=new Map()
function memoryHint(){
  const mode=$('memoryMode').value
  $('memoryHint').textContent=mode==='blank'?'只用本单输入，不带项目资料':mode==='compare'?'两单计费，比较带记忆和独立执行':mode==='isolated'?'不读写记忆，禁用历史统计':
    model==='local'?'完成后提取事实':'相关记忆发给模型，完成后提取事实'
}
$('memoryMode').onchange=()=>{
  if($('memoryMode').value==='compare'&&!isAuto()&&model!=='local')setAuto(true)
  memoryModes.set(selected,$('memoryMode').value)
  memoryHint()
}
async function showMemory(){
  const {worker,name,memoryVersion}=current()
  const dialog=$('memoryDialog'),form=$('memoryEditor'),list=$('memoryList'),search=$('memorySearch')
  $('memoryTitle').textContent=name+' · 项目记忆'
  $('memoryError').textContent=''
  if(!dialog.open){search.value='';dialog.showModal()}
  list.textContent='正在读取…'
  form.hidden=true
  $('newMemory').disabled=true
  let rows
  try{rows=await api('/workspace/memory/'+worker)}
  catch(e){list.textContent=e.message;return}
  if(selected!==worker||!dialog.open)return
  const states={active:'可用',expired:'已过期',conflict:'待解决冲突',retired:'已替代'}
  const tools={save_draft:'起草回复',export_csv:'导出清单',summary:'结果汇总',review:'审查',plan_work:'规划',review_plan:'复核计划'}
  function draw(){
    const query=search.value.trim().toLowerCase()
    list.innerHTML=rows.map((m,i)=>{
      const status=states[m.status],lesson=m.kind==='lesson'
      const title=lesson?'执行经验 · '+(tools[m.subject]||m.subject)+' · '+(findings[m.field]||m.field):m.subject+' · '+m.field
      const source=m.id.slice(0,8)+' v'+m.revision+' · '+m.source+' · 可信度'+m.confidence+(m.count?' · '+m.count+' 单':'')+' · '+(m.expires?'有效至 '+m.expires:'长期有效')
      if(![title,m.id,m.value,source,status,m.quote,m.ticket].join(' ').toLowerCase().includes(query))return ''
      const analysis=lesson&&m.cause?'<div class="memoryNote">'+escape(m.cause)+' · '+escape(m.strategy)+'</div>':''
      const score=lesson?'<div class="memoryNote">经验评分 '+(m.score??50)+'/100 · 后续未复发 '+(m.wins||0)+' 单 · 复发 '+(m.misses||0)+' 单'+(m.score<25&&!m.manual?' · 暂停推荐':'')+'</div>':''
      const evidence=m.quote?'<div class="memoryNote">原始摘录 · '+escape(m.quote)+'</div>':''
      const task=m.ticket?'<button data-task="'+m.ticket+'">来源工单 '+m.ticket.slice(0,8)+'</button>':''
      const confirmable=m.status==='conflict'||m.status==='active'&&!m.manual
      return '<article><div class="memoryHead"><b>'+escape(title)+'</b><span class="'+m.status+'">'+status+'</span></div>'+
        '<div>'+escape(m.value)+'</div><div class="memoryNote">'+escape(source)+'</div>'+analysis+score+evidence+
        '<div class="memoryButtons" data-index="'+i+'">'+task+
        (confirmable?'<button data-memory="confirm">'+(m.status==='conflict'?'采用此值':'确认')+'</button>':'')+
        '<button data-memory="edit">修改</button><button data-memory="delete">删除</button></div></article>'
    }).join('')
    if(!list.innerHTML)list.textContent=query?'没有匹配的记忆':'还没有项目记忆。可手动新增，或在项目模式中提交“客户甲的联系人是小王”这样的明确事实。'
  }
  function edit(m){
    form.hidden=false
    list.hidden=true
    $('memoryError').textContent=''
    $('memorySubject').value=m?.subject||'本项目'
    $('memoryField').value=m?.field||''
    $('memorySubject').readOnly=$('memoryField').readOnly=m?.kind==='lesson'
    $('memoryValue').value=m?.value||''
    $('memoryExpires').value=m?.expires||''
    $(m?'memoryValue':'memorySubject').focus()
    form.onsubmit=e=>{
      e.preventDefault()
      act('memory-save',{worker,id:m?.id,revision:m?.revision,subject:$('memorySubject').value,field:$('memoryField').value,
        value:$('memoryValue').value,expires:$('memoryExpires').value},()=>{if(dialog.open)showMemory()})
    }
  }
  $('cancelMemory').onclick=()=>{form.hidden=true;list.hidden=false;$('memoryError').textContent=''}
  $('newMemory').disabled=false
  $('newMemory').onclick=()=>edit()
  list.onclick=e=>{
    const action=e.target.dataset.memory
    if(!action||busy)return
    const m=rows[e.target.parentElement.dataset.index]
    if(action==='edit')return edit(m)
    if(action==='delete'&&!confirm('删除这条记忆？原任务将保留。删除冲突项后，剩余的唯一有效值会恢复使用。'))return
    if(action==='confirm'&&m.status==='conflict'&&!confirm('采用该值并停用同一对象、同一字段的其他冲突值？'))return
    act('memory-'+action,{worker,id:m.id,revision:m.revision,memoryVersion},()=>{if(dialog.open)showMemory()})
  }
  list.hidden=false
  search.oninput=draw
  draw()
}
$('showMemory').onclick=showMemory
$('memoryDialog').onclose=()=>{
  $('memoryList').replaceChildren()
  $('memoryList').onclick=$('memorySearch').oninput=$('newMemory').onclick=$('memoryEditor').onsubmit=null
  $('memoryEditor').reset()
}
$('historyLink').onclick=()=>navigate('history',selected,String(selected))
$('clearProject').onclick=()=>{
  const p=current()
  if(busy||!p.tasks.length&&!p.memoryCount||p.tasks.some(active))return
  const body={worker:p.worker,confirm:p.name,count:p.tasks.length,latest:p.tasks[0]?.id,memoryVersion:p.memoryVersion}
  $('clearScope').textContent=p.name+' · '+label(p)+' · 共 '+body.count+' 条任务、'+p.memoryCount+' 条记忆，清空后无法恢复。'
  $('clearError').textContent=''
  $('confirmClear').onclick=()=>act('clear',body,()=>{
    $('clearDialog').close()
    $('records').replaceChildren()
    $('infoFiles').replaceChildren()
    $('description').textContent=''
    toast('已清空「'+body.confirm+'」的 '+body.count+' 条任务及附件、项目记忆')
  })
  $('clearDialog').showModal()
}
$('details').onclick=()=>{
  const p=current()
  info(p.name,[label(p)+' · '+stateNames[state(p)],'项目目标\n'+(p.goal||'尚未填写'),'演示邮件\n'+(p.sample||'暂无。开启自主执行后，可用“邮件：”附上正文。'),'创建于 '+new Date(p.created).toLocaleString()].join('\n\n'))
}
$('connection').onclick=$('guide').onclick=()=>info('使用指南','每个项目绑定一位 Worker。输入任务按 Enter 提交，Shift + Enter 换行。\n\n点“试试多步任务”填入示例，确认后发送。也可打开输入框下方的“自主执行”，输入“总结邮件，起草回复，计算 3 天后的跟进日期并导出 CSV”。点击执行步骤查看结果，已完成的文件可从任务详情下载。\n\n本地模式按关键词选择工具。点击右上角的模型设置，可选择仅当前项目或工作台默认。连接模型后默认单次回答，打开“自主执行”可由模型拆解任务并按任务目标动态选择步骤，同一工具可处理不同对象。任务执行时可点“追加要求”让 Worker 重新规划，每单基础预算 7 次模型调用，默认按需增加至最多 10 次，手动输入任务时可选“本单不限次数”。按实际用量计费，保留最终验收。双仲裁、定向返工和局部返工最多 12 次。局部返工会核对用户指定内容，记录改动位置，必要时合并同一版本的争议与日期复核。项目模式会向所选模型提供相关记忆。选择独立测试可禁用记忆和历史统计，仍保留本次工单。关闭开关恢复单次回答。\n\n可选工具不可用时，Worker 可调整剩余计划。遇到“待补充”请在原任务中点“补充资料”。等待期间不会调用模型。草稿和 CSV 会一起核对，一次可以报告多项错误。实体与发送状态有争议时，先对照本版原文仲裁。新词项、新问题行可以继续返工，同类最多三轮。遇到重复误判会升级仲裁。引用或编号错误时，Worker 会在本单内自动续做，按原件限定复核位置。多次仍无进展时停止，避免反复计费。无法继续核实时停止，仍需遵守原有审批。模型续做沿用原工单的次数设置和纠错经验。打开任务详情可查看调整与纠错记录。\n\n暂停后不会发起下一轮调用，已经发出的请求可能继续计费。停止任务会取消本机等待，不自动重试。\n\n工作台不访问真实邮箱、不发送邮件、不联网搜索、不创建提醒。历史保存在本机演示工作区，请勿输入密钥或敏感客户资料。')
$('toggle').onclick=()=>document.body.classList.toggle(matchMedia('(max-width:960px)').matches?'expanded':'collapsed')
$('shade').onclick=()=>document.body.classList.remove('expanded')
async function showTools(){
  const p=current()
  const locked=p.tasks.some(active)
  const defaults={allow:'自动允许',request:'指令明确时允许',ask:'每次询问'}
  try{
    const tools=await api('/workspace/tools/'+p.worker)
    if(p.worker!==selected)return
    $('toolsForm').dataset.worker=String(p.worker)
    $('toolsScope').textContent=p.name+' · '+label(p)+' · '+tools.length+' 个已注册工具'
    $('toolList').innerHTML=tools.map(tool=>`<label class="toolRow">
      <span><b>${escape(tool.label)}</b><code>${escape(tool.name)}</code><small>${escape(tool.description)}</small></span>
      <select name="${tool.name}" aria-label="${escape(tool.label)}权限" ${locked?'disabled':''}>
        ${Object.entries({default:defaults[tool.policy],ask:'每次询问',deny:'禁用'}).map(([mode,label])=>`<option value="${mode}" ${tool.mode===mode?'selected':''}>${mode==='default'?'默认 · ':''}${label}</option>`).join('')}
      </select></label>`).join('')
    $('saveTools').disabled=locked
    $('startDrill').hidden=p.name!=='德国经销商开发'||!p.sample
    $('startDrill').disabled=locked||!!p.paused
    $('policyNote').textContent=locked?'当前项目有未结束的工单，完成或停止后可修改权限。':'设置只作用于当前项目的工具。任务文字、项目名和目标仍会随模型请求发送。'
    $('toolsDialog').showModal()
  }catch(e){toast(e.message)}
}
$('toolsForm').onsubmit=e=>{
  e.preventDefault()
  const worker=Number(e.target.dataset.worker)
  const modes=Object.fromEntries(new FormData(e.target))
  act('permissions',{worker,modes},()=>{$('toolsDialog').close();toast('已保存项目工具权限')})
}
$('supplyDialog').onclose=()=>$('supplyForm').reset()
$('supplyForm').onsubmit=e=>{
  e.preventDefault()
  const {id,question,worker,revision}=e.target.dataset
  const amend=revision!==undefined
  const text=$('supplyText').value.trim()
  if(!text){$('supplyError').textContent='请填写本次任务需要的资料';return}
  act(amend?'amend':'supply',{id,question,worker:Number(worker),text,...(amend?{revision:Number(revision)}:{})},()=>{
    $('supplyDialog').close()
    toast(amend?'已追加要求，原任务会重新规划':'已收到资料，原任务将继续执行')
  })
}
document.addEventListener('click',async e=>{
  const b=e.target.closest('button')
  if(!b)return
  const d=b.dataset
  if('close' in d)b.closest('dialog').close()
  if(!items.length)return
  if('tools' in d)return showTools()
  if(d.supply||d.amend){
    const t=taskById(d.supply||d.amend)
    if($('info').open)$('info').close()
    if(!t||!active(t)||!t.run||d.supply&&!needsInput(t))return toast('此任务已无需补充')
    const data=$('supplyForm').dataset
    delete data.revision
    delete data.question
    Object.assign(data,{id:t.id,worker:t.p.worker})
    if(d.amend)data.revision=t.run.changes?.length||0
    else data.question=t.run.question.id
    $('supplyTitle').textContent=d.amend?'追加本单要求':'补充本次任务资料'
    $('supplyText').maxLength=d.amend?600:1000
    $('sendSupply').textContent=d.amend?'追加并重新规划':'提交并继续'
    $('supplyText').placeholder=d.amend?'例如：同时导出 CSV，包含事项、状态和备注。':'请输入本次所需资料，最多 1000 字'
    $('supplyTask').textContent=t.p.name+' · '+t.title
    $('supplyPrompt').textContent=d.amend?'保留已有结果，按新要求重新核验。待审批操作将重新申请，已发出的模型请求可能计费。':t.run.question.prompt
    $('supplyNote').textContent=(t.memoryMode==='project'?'任务成功后可从补充资料中提取项目事实。':'资料仅用于本单和明确选择的续做任务，保存在本机。')+(t.model==='local'?'本次为本地演示。':'相关内容会发送给 '+modelName(t)+'。')+'请勿填写密钥或敏感信息。'
    $('supplyError').textContent=''
    $('supplyDialog').showModal()
    $('supplyText').focus()
    return
  }
  if(d.decision){
    const t=taskById(d.id)
    if($('info').open)$('info').close()
    if(!t||!waiting(t)||d.approval!==t.run.approval.id)return toast('审批已失效')
    const allow=d.decision==='allow'
    return act('decide',{worker:t.p.worker,id:t.id,approval:d.approval,allow},()=>toast(allow?'已授权本次操作':'已拒绝，工单已停止'))
  }
  if(d.view)navigate(d.view)
  if(d.select)navigate('desk',Number(d.select))
  if('new' in d){
    $('create').reset()
    $('formError').textContent=''
    $('newProject').showModal()
    $('create').elements.name.focus()
  }
  if(d.pause){
    const p=items.find(q=>q.worker===Number(d.pause))
    act('pause',{worker:p.worker,paused:!p.paused},()=>toast(label(p)+(p.paused?' 已恢复':' 已暂停')))
  }
  if(d.quick)send(d.quick)
  if(d.resume){
    const t=taskById(d.resume)
    if($('info').open)$('info').close()
    if(d.mode==='online')return showModelDialog(false,t)
    act('resume',{id:t.id,worker:t.p.worker,model:'local',request:crypto.randomUUID()},()=>{
      navigate('desk',t.p.worker)
      $('chat').scrollTop=$('chat').scrollHeight
      toast('已创建续做任务，保留原记录')
    })
  }
  if('example' in d){
    if($('message').value.trim())return toast('请先提交或清空当前输入')
    setAuto(true)
    $('message').value='总结项目邮件，起草回复，计算 3 天后的跟进日期，并导出 CSV 跟进清单。'+(current().sample?'':'\n邮件：客户希望下周安排一次产品演示。')
    controls()
    $('message').focus()
  }
  if('step' in d){
    const t=taskById(d.id),step=t.run.steps[Number(d.step)]
    const failed=t.state==='failed'&&step===t.run.steps.find(s=>!s.result)
    info(step.title,t.p.name+' · '+label(t.p)+'\n工具 · '+step.label+' ('+step.tool+')\n\n'+(step.result||(failed?t.report:'此步骤尚未完成。')))
    $('infoFiles').innerHTML=files(t,t.p.worker)+(failed&&!t.p.paused?recovery(t):'')
  }
  if(d.stop)act('stop',{id:d.stop,worker:taskById(d.stop).p.worker},()=>toast('任务已停止'))
  if(d.task){
    const t=taskById(d.task)
    info('任务详情',t.p.name+' · '+label(t.p)+'\n'+modelName(t)+' · '+stateNames[taskState(t)]+' · '+new Date(t.created).toLocaleString()+'\n\n'+t.title+'\n\n'+(t.state==='stopped'?'已停止':t.report||'等待执行')+taskSteps(t)+contextDetails(t)+'\n\nDS Core 工单号\n'+t.id+'\n派工号\n'+t.assignment)
    $('infoFiles').innerHTML=actionBox(t)+files(t,t.p.worker)+(t.p.paused?'':recovery(t))
    showContext(t)
    if(t.run?.rejectedSummaries?.length)showRejections(t)
    if(t.run?.arbitrationFailures?.length)showRejections(t,true)
  }
  if(d.copy){
    try{await navigator.clipboard.writeText(taskById(d.copy).report);toast('已复制结果')}catch{toast('请选中结果后手动复制')}
  }
})
async function start(){
  try{
    await api('/session/A',{})
    await refresh()
    setInterval(()=>{if(!document.hidden&&!busy)refresh()},800)
    document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!busy)refresh()})
  }catch{toast('请检查本地服务并刷新页面')}
}
start()
