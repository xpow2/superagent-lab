const $=id=>document.getElementById(id)
const paths={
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
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const color=p=>'c'+((p.worker-1)%3)
const label=p=>'Worker '+String(p.worker).padStart(2,'0')
const stateNames={running:'执行中',pending:'排队中',completed:'已完成',stopped:'已停止',paused:'已暂停',idle:'空闲',failed:'失败',approval:'待审批'}
const active=t=>['running','pending'].includes(t.state)
const waiting=t=>active(t)&&t.run?.approval&&!t.run.approval.approved
const state=p=>p.paused?'paused':p.tasks.some(waiting)?'approval':p.tasks.some(active)?'running':'idle'
const badge=s=>`<span class="status ${s}"><span class="dot"></span>${stateNames[s]}</span>`
const pauseButton=p=>`<button class="secondary" data-pause="${p.worker}">${icon(p.paused?'play':'pause')}${p.paused?'恢复':'暂停'} Worker</button>`
const time=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false})
const errors={DENIED:'演示会话已过期，请刷新页面',NAME_TAKEN:'项目名称已存在，请换一个名称',PAUSED:'请先恢复 Worker',INVALID_INPUT:'请检查名称或输入内容',CONFLICT:'请求已变更，请重新提交'}
errors.MODEL_OFFLINE='模型连接已断开，请重新连接 DeepSeek'
errors.MODEL_BUSY='已有浏览器连接，请先在那里断开或重启本机服务'
errors.SECRET_INPUT='请勿在项目或任务中输入密钥，请使用右上角的连接入口'
let model='local'
const provider=t=>(t.model==='local'?'本地演示':'DeepSeek')+(t.run?.from?' · 续做':'')
function updateModel(value){
  model=value
  const connected=model!=='local'
  $('modelSettings').disabled=false
  $('modelSettings').classList.toggle('connected',connected)
  $('modelSettings').textContent=connected?'DeepSeek 已连接':'连接 DeepSeek'
  setAuto(!connected)
}
async function api(path,data){
  const r=await fetch(path,data===undefined?{}:{method:'POST',headers:{'X-Lab':'demo','Content-Type':'application/json'},body:JSON.stringify(data)})
  const value=await r.json()
  if(!r.ok)throw Error(value.message||errors[value.error]||'操作失败，请检查本地服务')
  if(path==='/workspace/projects'){
    const next=r.headers.get('X-X2-Model')||'local'
    if(model!==next||$('modelSettings').disabled)updateModel(next)
  }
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
  $('modelHint').textContent=model==='local'?(on?'本地工具 · 发信需审批':'本地规则 · 不发送邮件'):(on?'DeepSeek · 最多 7 次调用':'DeepSeek · 单次回答')
}
const isAuto=()=>$('autoMode').getAttribute('aria-pressed')==='true'
$('autoMode').onclick=()=>setAuto(!isAuto())

function files(t,worker){
  const links=t.run?.steps.map((s,i)=>s.file?`<a href="/workspace/file/${worker}/${t.id}/${i}" download>${icon('download')}${escape(s.file)}</a>`:'').join('')
  return links?'<div class="files">'+links+'</div>':''
}
function recovery(t){
  if(t.state!=='failed'||t.model==='local'||!t.run?.steps.length||t.run.blocked)return ''
  const done=t.run.steps.filter(s=>s.result).length
  const next=done===t.run.steps.length?'汇总结果':'从第 '+(done+1)+' 步继续'
  return `<div class="recovery"><small>${next}，保留原记录。使用本地模板不调用模型。</small>
    <button class="secondary" data-resume="${t.id}" data-mode="local">本地续做</button>
    ${model!=='local'?`<button class="secondary" data-resume="${t.id}" data-mode="${model}">DeepSeek 续做（计费）</button>`:''}</div>`
}
const decisions={pending:'请求审批',allowed:'按规则放行',approved:'已批准一次',rejected:'已拒绝',denied:'已禁用'}
function approvalBox(t){
  if(!waiting(t))return ''
  const a=t.run.approval
  const step=t.run.steps.find(s=>s.tool===a.tool)
  return `<div class="approvalBox" role="group" aria-label="工具审批">
    <strong>${icon('shield')}等待审批 · ${escape(step.label)}</strong>
    ${a.mail?`<dl class="mailPreview"><dt>发件账号</dt><dd>${escape(a.mail.from)}${a.mail.live?'':'（演示，不会真的发出）'}</dd><dt>收件人</dt><dd>${escape(a.mail.to)}</dd><dt>主题</dt><dd>${escape(a.mail.subject)}</dd><dt>正文</dt><dd class="mailBody">${escape(a.mail.body)}</dd></dl>`:''}
    <p>${escape(a.description)} 本次授权只对当前工单的这一次操作有效。</p>
    <div><button class="secondary" data-decision="reject" data-id="${t.id}" data-approval="${a.id}">拒绝并停止</button>
    <button class="primary" data-decision="allow" data-id="${t.id}" data-approval="${a.id}">${a.mail?'批准并发送':'允许一次'}</button></div></div>`
}
function steps(t,paused){
  const {steps:items,calls}=t.run
  const done=items.filter(s=>s.result).length
  const running=active(t)&&!paused&&!waiting(t)
  const status=paused&&active(t)?'已暂停':waiting(t)?'待审批':t.state==='running'?(items.length?'执行中':'规划中'):t.run.verified?'已完成 · 验收通过':stateNames[t.state]
  const count=items.length?done+' / '+items.length+' 步':'等待计划'
  const pending=items.find(s=>!s.result)
  const rows=items.map((s,i)=>{
    const current=s===pending&&running
    const detail=s.result?.replaceAll('\n',' · ')||(current?'执行中':s===pending&&t.state==='failed'?t.report:active(t)?'等待执行':'未执行')
    return `<button class="step ${s.result?'done':current?'now':''}" data-step="${i}" data-id="${t.id}">
      <i>${s.result?icon('check'):i+1}</i>
      <span><b>${escape(s.title)}</b><small>${s.retry?'自动补做 · ':s.added?'自动补齐 · ':i<t.run.reused?'沿用 · ':s.local?'本机工具 · ':''}${escape(detail)}</small></span>${icon('right')}</button>`
  }).join('')
  return `<div class="plan">
    <div class="planMeta">${provider(t)} · ${status}<b>${count}</b></div>
    <div class="segments">${items.map(s=>`<i class="${s.result?'done':s===pending&&running?'now':''}"></i>`).join('')}</div>
    ${approvalBox(t)}
    ${t.run.reviews?.length?`<small class="reviewNote">动态复核 ${t.run.reviews.length} 次 · ${t.run.reviews.some(r=>r.before.join()!==r.after.join())?'已调整后续计划':'已确认后续计划'}</small>`:''}
    ${rows||'<p>'+escape(t.report||'正在等待 Worker 接单')+'</p>'}
    ${paused?'':recovery(t)}
    <button class="planDetail" data-task="${t.id}">${calls?'模型已调用 '+calls+' 次 · ':''}查看任务详情 ${icon('right')}</button>
  </div>`
}
const sendStates={sending:'正在提交',checking:'正在核对',done:'已完成',failed:'失败',unknown:'待核对，未自动重发'}
function taskSteps(t){
  if(!t.run)return ''
  return (t.outgoing?'\n\n外发记录 · '+sendStates[t.outgoing.state]+'\n收件人 '+t.outgoing.to+'\n主题 '+t.outgoing.subject+(t.outgoing.detail?'\n'+t.outgoing.detail:''):'')+(t.run.from?'\n\n沿用前 '+t.run.reused+' 步 · 原工单 '+t.run.from:'')+'\n\n执行步骤 · '+provider(t)+(t.run.calls?' · '+t.run.calls+' 次调用':'')+'\n'+
    t.run.steps.map((s,i)=>(i+1)+'. '+s.title+'（'+s.label+'）'+(s.added?' · 自动补齐':'')+
      (s.retry?'\n自动补做原因 · '+s.retry:'')+'\n'+(s.result||'未完成')).join('\n\n')+
    (t.run.reviews||[]).map(r=>'\n\n动态复核 · 第 '+r.done+' 步后\n原计划 '+r.before.join(' → ')+'\n新计划 '+(r.after.join(' → ')||'进入验收')).join('')+
    (t.run.audit?.length?'\n\n工具权限记录\n'+t.run.audit.map(a=>time(a.at)+'  '+a.tool+' · '+decisions[a.decision]).join('\n'):'')+
    (t.run.verified?'\n\n验收通过 · '+(t.run.steps.filter(s=>s.file).map(s=>s.file).join('、')||'已核对工具结果'):'')+
    (t.run.required&&!t.run.from?'\n本次工单未引用历史问答。':'')
}
function panels(p){
  $('worker').innerHTML=bot+'<h2>'+label(p)+'</h2>'+badge(state(p))+pauseButton(p)
  $('worker').className='bar '+color(p)
  $('chat').className=color(p)
  const welcome=`<div class="turn">${bot}<div class="bubble"><b>你好，我是 ${escape(p.name)} 的专属 Worker。</b>${escape(p.goal||'我会在这里记录项目任务和结果。')}<br>你可以直接输入任务，或从下方选择快捷操作。</div></div>`
  const turns=p.tasks.slice().reverse().map(t=>{
    const content=t.state==='stopped'?'已停止本次任务。':p.paused&&active(t)?'Worker 已暂停，恢复后继续处理。':t.report||(t.state==='pending'?'任务已加入队列…':'正在读取任务…')
    return `<div class="mine"><div class="bubble">${escape(t.title)}</div></div><div class="turn">${bot}<div class="bubble">${escape(content)}${files(t,p.worker)}<div class="sub"><small>${provider(t)} · ${time(t.updated)}</small>${active(t)?stopButton(t):t.state==='completed'?`<button data-copy="${t.id}">${icon('copy')}复制结果</button>`:''}<button data-task="${t.id}">详情</button></div></div></div>`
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
    if(t.started)add(t.started,label(p)+' 开始执行',t.title,'activity')
    if(t.state==='completed')add(t.updated,'任务已完成',t.title,'check','green')
    if(t.state==='stopped')add(t.updated,'任务已停止',t.title,'pause','grey')
    if(t.state==='failed')add(t.updated,'任务执行失败',t.report,'info','grey')
    if(t.state==='running'&&t.report)add(t.updated,t.report,t.title,'activity')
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
  $('pickedMail').hidden=!p.mail
  if(p.mail)$('pickedText').textContent='已选邮件 · '+(p.mail.name||p.mail.from)+' · '+p.mail.subject
  $('message').placeholder=p.paused?'恢复 Worker 后可分配新任务':'给 '+label(p)+' 分配任务…'
  $('message').disabled=!!p.paused
  controls()
}
function controls(){
  $('send').disabled=busy||!$('message').value.trim()||!!current()?.paused
  document.querySelectorAll('[data-quick],[data-sendreply],[data-search]').forEach(b=>b.disabled=busy||!!current()?.paused)
}
const stopButton=t=>`<button class="secondary" data-stop="${t.id}">停止任务</button>`
function render(){
  if(!items.length)return
  const p=current()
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
  const tasks=matching.flatMap(q=>q.tasks.map(t=>({...t,p:q}))).filter(t=>$('status').value==='all'||t.state===$('status').value).sort((a,b)=>b.created.localeCompare(a.created))
  $('count').textContent=history?tasks.length:matching.length
  $('records').innerHTML=history?tasks.map(t=>`<div class="row ${color(t.p)}">${bot}<button data-task="${t.id}" class="person"><b>${escape(t.title)}</b><small>${escape(t.p.name)} · ${label(t.p)} · ${new Date(t.created).toLocaleString()}</small></button>${badge(t.p.paused&&active(t)?'paused':t.state)}${active(t)?stopButton(t):`<button class="secondary" data-task="${t.id}">详情</button>`}</div>`).join('')||'<div class="empty">暂无符合条件的任务<button class="primary" data-view="desk">前往项目工作台</button></div>':
    matching.map(q=>`<div class="row ${color(q)}">${bot}<button data-select="${q.worker}" class="person"><b>${label(q)} · ${escape(q.name)}</b><small>已完成 ${q.tasks.filter(t=>t.state==='completed').length} 项　待处理 ${q.tasks.filter(active).length} 项</small></button>${badge(state(q))}${pauseButton(q)}</div>`).join('')
}
function reveal(){
  const card=$('projects').querySelector('.chosen')
  if(!card||view!=='desk')return
  const parent=$('projects'),offset=card.getBoundingClientRect().left-parent.getBoundingClientRect().left
  if(offset<0||offset+card.offsetWidth>parent.clientWidth)parent.scrollLeft+=offset-3
}
new ResizeObserver(reveal).observe($('projects'))
function navigate(next,worker=selected,filter=''){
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
    if($('toolsDialog').open)$('policyNote').textContent=e.message
    else if($('newProject').open)$('formError').textContent=e.message
    else toast(e.message)
  }finally{busy=false;controls()}
}
function send(text,typed=false){
  const worker=selected
  if(!text.trim()||current()?.paused)return
  act('task',{text:text.trim(),worker,model,auto:isAuto(),request:crypto.randomUUID()},()=>{
    if(typed){drafts.delete(worker);if(worker===selected&&$('message').value===text)$('message').value=''}
    if(worker===selected)$('chat').scrollTop=$('chat').scrollHeight
  })
}
$('modelSettings').onclick=()=>{
  const connected=model!=='local'
  $('modelTitle').textContent=connected?'DeepSeek 已连接':'连接 DeepSeek'
  $('credentials').hidden=connected
  $('apiKey').disabled=connected
  $('disconnectNote').hidden=!connected
  $('modelError').textContent=''
  $('applyModel').textContent=connected?'断开连接':'验证并连接'
  $('modelDialog').showModal()
  if(!connected)$('apiKey').focus()
}
$('modelDialog').onclose=()=>{$('modelForm').reset()}
$('modelDialog').oncancel=e=>{if($('applyModel').disabled)e.preventDefault()}
$('modelForm').onsubmit=async e=>{
  e.preventDefault()
  const connect=!$('credentials').hidden
  const buttons=e.target.querySelectorAll('button')
  buttons.forEach(b=>b.disabled=true)
  $('modelError').textContent=''
  $('applyModel').textContent=connect?'验证中…':'断开中…'
  try{
    const pending=api('/workspace/'+(connect?'connect':'disconnect'),connect?{apiKey:$('apiKey').value}:{})
    $('apiKey').value=''
    const result=await pending
    updateModel(result.model)
    $('modelDialog').close()
    toast(connect?'DeepSeek 已连接，所有项目的新任务将调用模型':'已断开，恢复本地演示')
    await refresh(true)
  }catch(error){
    $('modelError').textContent=error.message
  }finally{
    buttons.forEach(b=>b.disabled=false)
    $('applyModel').textContent=connect?'验证并连接':'断开连接'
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
$('historyLink').onclick=()=>navigate('history',selected,String(selected))
$('details').onclick=()=>{
  const p=current()
  info(p.name,[label(p)+' · '+stateNames[state(p)],'项目目标\n'+(p.goal||'尚未填写'),'演示邮件\n'+(p.sample||'暂无。开启自主执行后，可用“邮件：”附上正文。'),'创建于 '+new Date(p.created).toLocaleString()].join('\n\n'))
}
$('connection').onclick=$('guide').onclick=()=>info('使用指南','每个项目绑定一位 Worker。输入任务按 Enter 提交，Shift + Enter 换行。\n\n点“试试多步任务”填入示例，确认后发送。也可打开输入框下方的“自主执行”，输入“总结邮件，起草回复，计算 3 天后的跟进日期并导出 CSV”。点击执行步骤查看结果，已完成的文件可从任务详情下载。\n\n本地模式按关键词选择工具。连接 DeepSeek 后默认单次回答，打开“自主执行”可由模型拆解任务并使用最多 5 个工具，每项最多 7 次模型调用。新工单不引用历史问答。Worker 会核对实际附件，自动补齐缺少的步骤。每个文件最多补做一次，计入 7 次上限。关闭开关恢复单次回答。\n\n暂停后不会发起下一轮调用，已经发出的请求可能继续计费。停止任务会取消本机等待，不自动重试。\n\n在“收件箱”选中一封来信后，邮件摘要和回复都以它为准。发送回复时会先展示账号、收件人、主题和完整正文，批准后才会发出。点“未回复客户邮件”会搜索最近一周的来信并逐封起草，不会发送。没有配置邮箱时使用合成邮件，不会真的发信。连接 DeepSeek 后，选中或搜索命中的邮件正文会随任务发送给模型。\n\n工作台不联网搜索、不创建提醒。历史保存在本机演示工作区，请勿输入密钥或敏感客户资料。')
$('toggle').onclick=()=>document.body.classList.toggle(matchMedia('(max-width:960px)').matches?'expanded':'collapsed')
$('shade').onclick=()=>document.body.classList.remove('expanded')
let inboxLoad=0
async function showInbox(){
  const p=current(),load=++inboxLoad
  $('inboxScope').textContent='正在读取邮箱…'
  $('inboxList').replaceChildren()
  if(!$('inboxDialog').open)$('inboxDialog').showModal()
  try{
    const box=await api('/workspace/inbox/'+p.worker)
    if(load!==inboxLoad)return
    $('inboxScope').textContent=box.project?'邮箱只授权给项目「'+box.project+'」使用。':p.name+' · '+box.account+' · '+box.label+' · 最近 72 小时 '+box.messages.length+' 封'
    $('inboxList').innerHTML=box.messages.map(m=>`<button type="button" class="mailRow ${p.mail?.ref===m.ref?'chosen':''}" data-pick="${m.ref}" data-worker="${p.worker}">
      <span><b class="cut">${escape(m.name||m.from)}</b><time>${new Date(m.date).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time></span>
      <strong>${escape(m.subject)}</strong><small>${m.repliesTo?'对方回复了我们 · ':''}${m.attachments.length?'附件 '+escape(m.attachments.join('、'))+' · ':''}${escape(m.excerpt)}</small></button>`).join('')||(box.project?'':'<p class="empty">没有新邮件</p>')
  }catch(e){if(load===inboxLoad)$('inboxScope').textContent=e.message}
}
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
document.addEventListener('click',async e=>{
  const b=e.target.closest('button')
  if(!b)return
  const d=b.dataset
  if('close' in d)b.closest('dialog').close()
  if(!items.length)return
  if('tools' in d)return showTools()
  if('inbox' in d)return showInbox()
  if('unpick' in d)return act('pick',{worker:selected,ref:null})
  if(d.pick)return act('pick',{worker:Number(d.worker),ref:d.pick},()=>{$('inboxDialog').close();$('info').close();toast('已选中邮件，新任务以它为准')})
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
  if('search' in d){
    setAuto(true)
    return send('帮我查找最近一周未回复的客户邮件，并生成回复草稿')
  }
  if('sendreply' in d){
    if(!current().mail)return showInbox()
    setAuto(true)
    send('读取邮件，起草回复，审批后发送回复')
  }
  if(d.quick)send(d.quick)
  if(d.resume){
    const t=taskById(d.resume)
    if($('info').open)$('info').close()
    act('resume',{id:t.id,worker:t.p.worker,model:d.mode,request:crypto.randomUUID()},()=>{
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
    $('infoFiles').innerHTML=(step.mails?.length?'<div class="pickRow"><small>选中一封，再点“回复并发送”单独审批</small>'+step.mails.map((m,i)=>`<button type="button" class="secondary" data-pick="${m.ref}" data-worker="${t.p.worker}">${i+1}. ${escape(m.name||m.from)}</button>`).join('')+'</div>':'')+files(t,t.p.worker)+(failed&&!t.p.paused?recovery(t):'')
  }
  if(d.stop)act('stop',{id:d.stop,worker:taskById(d.stop).p.worker},()=>toast('任务已停止'))
  if(d.task){
    const t=taskById(d.task)
    info('任务详情',t.p.name+' · '+label(t.p)+'\n'+(t.model==='local'?'本地演示':t.model)+' · '+stateNames[t.state]+' · '+new Date(t.created).toLocaleString()+'\n\n'+t.title+'\n\n'+(t.state==='stopped'?'已停止':t.report||'等待执行')+taskSteps(t)+'\n\nDS Core 工单号\n'+t.id+'\n派工号\n'+t.assignment)
    $('infoFiles').innerHTML=approvalBox(t)+files(t,t.p.worker)+(t.p.paused?'':recovery(t))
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
