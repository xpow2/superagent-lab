export function requireThat(ok,code){
  if(!ok)throw Object.assign(new Error(code),{code})
}

const string={type:'string'}
const fields=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
// Trusted server modules register handlers. Clients can only tighten a project's policy.
const registry=new Map()
export function registerTool({name,label,description,properties={},policy='ask',external=false,execute}){
  valid(typeof name==='string'&&/^[a-z][a-z0-9_]{0,47}$/.test(name)&&!registry.has(name)&&!['plan_work','review_plan'].includes(name))
  valid(['allow','request','ask'].includes(policy)&&typeof execute==='function')
  valid(properties&&typeof properties==='object'&&!Array.isArray(properties))
  registry.set(name,{name,label:text(label,64),description:text(description,500),properties:structuredClone(properties),policy,external,execute})
}
export function catalog(){
  return Array.from(registry.values(),({name,label,description,policy})=>({name,label,description,policy}))
}
// External tools run outside the database transaction. See workspace.js.
export function externalTool(name){
  const entry=registry.get(name)
  return entry?.external?entry:undefined
}
export function assessTool(name,required,override){
  const entry=registry.get(name)
  if(!entry||override==='deny')return 'deny'
  if(override==='ask'||entry.policy==='ask'||entry.policy==='request'&&!required.includes(name))return 'ask'
  return 'allow'
}
const instruction=title=>title.split(/(?<=(?:邮件|正文|来信|摘要|总结))[：:]/,1)[0]

// Only the user's instruction can require outputs. Never interpret a quoted email as a task.
export function requiredTools(title){
  const request=instruction(title).split(/[，,。；;\n]/)
    .filter(part=>!/不要|不用|无需|不必|禁止|不需要|不(?:导出|生成|保存|起草|发送|发出|查收)|暂不|先不|未发送|别发|\b(?:no|without|don't)\b/i.test(part)).join('，')
  const tools=[]
  if(/项目(?:名称|资料|目标|邮件)/.test(request))tools.push('project_info')
  if(/(?:总结|读取|分析|提取|整理|根据|查看|将).{0,12}(?:邮件|来信)|项目邮件|邮件摘要|summarize.{0,12}email/i.test(request))tools.push('read_mail')
  if(/周报|进度|进展|任务统计|统计任务/.test(request))tools.push('task_stats')
  if(/跟进日期|跟进时间|天\s*(?:以)?后.{0,6}跟进|follow.up date/i.test(request))tools.push('followup_date')
  if(/拟稿|(?:起草|草拟|拟写|撰写|写|生成|保存).{0,12}(?:回复|回信|复函|邮件|草稿|确认函)|回复草稿|draft.{0,12}(?:reply|email|response)/i.test(request))tools.push('save_draft')
  if(/(?:导出|生成|保存|制作|整理成|输出|下载|export|create).{0,18}(?:csv|表格|清单|跟进表)|csv\s*(?:跟进)?清单/i.test(request))tools.push('export_csv')
  if(/(?:查收|检查|查看|刷新|看看).{0,8}(?:邮箱|收件箱|新邮件)|查收.{0,4}(?:邮件|来信)|谁回了?信/.test(request))tools.push('check_inbox')
  if(/(?:发送|发出|寄出)(?!的|来).{0,10}(?:回复|回信|邮件|草稿|客户|对方)|(?:回复|回信|草稿).{0,10}(?:发送|发出|寄出|发给(?!我))(?!的)|\bsend\b.{0,12}(?:reply|email)/i.test(request)){
    // A reply always needs its source message and a draft to approve.
    for(const tool of ['read_mail','save_draft'])if(!tools.includes(tool))tools.push(tool)
    tools.push('send_reply')
  }
  if(!searchesMail(request))return tools
  // A search supplies its own messages. Sending stays a separate, one-message approval.
  const drafts=tools.includes('save_draft')
  return [...tools.filter(t=>!['check_inbox','read_mail','save_draft','send_reply'].includes(t)),'search_mail',...(drafts?['save_drafts']:[])]
}
const searchesMail=request=>/(?:查找|搜索|查询|搜一下|找出|找一下|找到|检索|筛选|列出|\bsearch\b|\bfind\b).{0,24}(?:邮件|来信|email)|(?:未回复?|没有?回复?|待回复).{0,10}(?:邮件|来信)|unanswered.{0,12}email/i.test(request)
const count={一:1,两:2,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10,半:0.5}
// Conditions the user states outright win over whatever a model proposes.
export function searchTerms(title){
  const request=instruction(title)
  const terms={}
  const unit='(\\d+|[一两二三四五六七八九十半])?\\s*个?\\s*(天|日|周|星期|礼拜|月)'
  const range=request.match(new RegExp('(?:最近|近|过去|这|上)\\s*'+unit))||request.match(new RegExp(unit.replace(')?',')')+'(?:之?内|以来|来|里)'))
  if(range){
    const n=range[1]?Number(range[1])||count[range[1]]:1
    terms.days=Math.min(90,Math.max(1,Math.ceil(n*({天:1,日:1,月:30}[range[2]]??7))))
  }else if(/今天|今日/.test(request))terms.days=1
  if(/未回复?|没有?回复?|待回复|unanswered/i.test(request))terms.unreplied=true
  if(/客户|经销商|买家|customer|client/i.test(request))terms.customers=true
  const query=request.match(/[「“"']([^」”"']{1,60})[」”"']/)?.[1]||request.match(/(?:关于|提到|包含)\s*([^，,。；;\s]{1,30}?)\s*的(?:所有)?(?:未回复|客户)*(?:邮件|来信)/)?.[1]
  if(query)terms.query=query.trim()
  return terms
}
// Read first, produce files next, act on the outside world last.
const order=['project_info','search_mail','check_inbox','read_mail','task_stats','followup_date','save_draft','save_drafts','export_csv']
const rank=tool=>tool==='send_reply'?99:order.includes(tool)?order.indexOf(tool):order.length
const DELIVERABLES=['save_draft','save_drafts','export_csv']
export const isDeliverable=tool=>DELIVERABLES.includes(tool)

// The plan is a proposal. Only insert approved tools, never fabricate their output.
export function completePlan(run){
  const missing=run.required.filter(tool=>!run.steps.some(s=>s.tool===tool))
  requireThat(run.steps.length+missing.length<=5,'PLAN_LIMIT')
  for(const tool of missing)run.steps.push({tool,title:registry.get(tool).label,label:registry.get(tool).label,added:true})
  if(!run.steps.some(s=>s.result)){
    run.steps.sort((a,b)=>rank(a.tool)-rank(b.tool))
  }
  return missing.length>0
}

// Text supplied in the instruction always wins over a selected message.
export const inlineMail=title=>title.match(/(?:邮件|正文|来信|摘要|总结)[：:]\s*([\s\S]+)/)?.[1]?.trim()

export function hasDelivery(step){
  const file=step.file
  if(step.tool==='save_draft')return file?.name==='回复草稿.txt'&&/^主题：\S[^\n]*\n\n\S/.test(file.content)&&step.result.endsWith(file.content)
  if(step.tool==='save_drafts')return step.result===NO_DRAFTS||file?.name==='批量回复草稿.txt'&&step.result.startsWith('已处理 ')&&!!file.content.trim()
  if(step.tool==='export_csv')return file?.name==='项目清单.csv'&&typeof file.content==='string'&&file.content.startsWith('\uFEFF"')&&file.content.includes('\r\n"')
  return true
}
// Reconsider the unfinished part only when the model has a real choice and budget.
export function reviewDue(run,title){
  const pending=run.steps.filter(s=>!s.result)
  const done=run.steps.length-pending.length
  if(!done||pending.length<2||run.from||pending[0].retry||fixedArgs(pending[0].tool,title))return false
  if(run.reviews?.some(r=>r.done===done)||run.reviews?.length>=2)return false
  const repairs=pending.filter(s=>isDeliverable(s.tool)).length
  return run.calls+pending.filter(s=>!fixedArgs(s.tool,title)).length+repairs+2<=7
}
export function nextTool(run){
  if(!run.steps.length)return 'plan_work'
  return run.steps.find(s=>!s.result)?.tool
}
// A validated plan already authorizes these reads. Never ask the model to restate fixed inputs.
export function fixedArgs(name,title){
  if(['project_info','read_mail','task_stats'].includes(name)||['check_inbox','send_reply'].includes(name))return {}
  if(name!=='followup_date')return
  const request=instruction(title)
  const days=[...request.matchAll(/(?<![\d.\-])(\d+)\s*(?:个)?(?:自然)?天/g)]
  if(days.length===1&&/天\s*(?:以?后|跟进)|跟进.{0,6}天/.test(request))return {days:Number(days[0][1])}
}
export function toolSpec(name){
  const review=name==='review_plan'
  if(name==='plan_work'||review){
    const entries=catalog()
    const description=(review?'根据本次已完成结果重新安排剩余步骤，可增加、删除或调整尚未执行的工具。不要重复已完成项。':'按依赖顺序选择 1 至 5 个不重复的工具，先读取再生成。纯文本任务选择 project_info 后归纳。')+
      '只填简短操作标题。可用工具为 '+entries.map(t=>t.name+' '+t.description).join(' ')
    const steps={type:'array',minItems:review?0:1,maxItems:5,items:fields({tool:{type:'string',enum:entries.map(t=>t.name)},title:string})}
    return {type:'function',function:{name,description,parameters:fields({steps})}}
  }
  const entry=registry.get(name)
  valid(entry)
  return {type:'function',function:{name,description:entry.description,parameters:fields(structuredClone(entry.properties))}}
}

function valid(ok){requireThat(ok,'BAD_TOOL')}
function text(value,max){
  valid(typeof value==='string'&&value.trim()&&value.length<=max&&!/\bsk-[a-zA-Z0-9_-]{16,}/.test(value))
  return value.trim()
}
function exact(value,keys){
  valid(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k)))
}
function offlinePlan(task){
  const picks=[]
  const required=requiredTools(task)
  if(required.includes('search_mail'))
    return {steps:required.toSorted((a,b)=>rank(a)-rank(b)).map(tool=>({tool,title:registry.get(tool).label}))}
  if(required.includes('check_inbox')){
    picks.push('check_inbox')
    if(required.length===1)return {steps:[{tool:'check_inbox',title:registry.get('check_inbox').label}]}
  }
  if(/邮件|摘要|回信|总结/.test(task)||required.includes('read_mail'))picks.push('read_mail')
  if(/周报|进度|进展|汇报|统计/.test(task))picks.push('task_stats')
  if(/跟进|提醒|天后|日期/.test(task))picks.push('followup_date')
  if(/起草|草稿|回信|回复|写.{0,6}(?:邮件|信)/.test(task)||required.includes('save_draft'))picks.push('save_draft')
  if(/表格|清单|csv|excel|导出/i.test(task))picks.push('export_csv')
  if(required.includes('send_reply'))picks.push('send_reply')
  if(!picks.length||!picks.some(k=>['read_mail','task_stats'].includes(k)))picks.unshift('project_info')
  return {steps:picks.map(tool=>({tool,title:registry.get(tool).label}))}
}
const replySubject=subject=>(/^(?:re|回复)[:：]/i.test(subject)?subject:'Re: '+subject).slice(0,120)
function offlineArgs(name,{project,task,mail:source,signature,mails},run){
  if(name==='search_mail')return {days:7,unreplied:false,customers:false,query:'',...searchTerms(task.title)}
  const get=key=>run.steps.find(s=>s.tool===key)?.result
  const mail=get('read_mail')
  if(name==='followup_date')return fixedArgs(name,task.title)??{days:3}
  const demo=mail?.includes('产品演示')&&mail.includes('规格书')
  if(name==='save_draft')return {subject:source?replySubject(source.subject):demo?'确认产品演示时间及规格书需求':project.name+' · 后续安排',body:
    '您好，\n\n感谢您的来信。'+(demo?
      '为方便安排产品演示，能否请您提供'+(mail.includes('下周')?'下周':'')+'两个合适的时间段，并注明时区？\n\n我们会在演示前将规格书发给您。如有希望重点了解的型号或参数，也请一并告知。':
      '我们已收到您关于「'+project.name+'」的需求，将整理相关资料。请问您方便在什么时间进一步沟通？')+
    '\n\n期待您的回复。'+(source&&signature?'\n\n'+signature:'')}
  if(name==='save_drafts')return {drafts:(mails||[]).map((m,i)=>({n:i+1,subject:replySubject(m.subject),skip:'',
    body:(/[\u4e00-\u9fff]/.test(m.subject+m.text)?'您好，\n\n感谢您的来信。我们已收到您关于「'+m.subject+'」的邮件，正在核实相关信息，确认后尽快答复您。':
      'Hello,\n\nThank you for your email regarding "'+m.subject+'". We are checking the details and will get back to you shortly.')+(signature?'\n\n'+signature:'')}))}
  if(name==='export_csv'){
    if(mails?.length)return {columns:['序号','来信时间','发件人','邮箱','主题','建议跟进日期'],
      rows:mails.map((m,i)=>[String(i+1),m.date.slice(0,16).replace('T',' ')+' UTC',m.name||m.from,m.from,m.subject||'（无主题）',get('followup_date')?.slice(0,10)||''])}
    const date=get('followup_date')?.slice(0,10)
    if(date&&mail&&get('save_draft')){
      const rows=[
        [project.name,'核对并发送回复',date,'草稿待确认',mail.replace(/\n• /g,' ')],
        [project.name,demo?'确认演示时间与时区':'确认下一步安排',date,'待跟进',demo?'核对客户提供的两个备选时间，确认最终时间。':'核对客户回信，确定下一步安排。']
      ]
      if(demo)rows.push([project.name,'准备并发送规格书',date,'待准备','核对型号与参数，在演示前发给客户。'])
      return {columns:['项目','跟进事项','建议跟进日期','状态','备注'],rows}
    }
    const rows=run.steps.filter(s=>s.result).map(s=>[project.name,s.label,s.result])
    return {columns:['项目','事项','内容'],rows:rows.length?rows:[[project.name,'项目目标',project.goal||task.title]]}
  }
  return {}
}
function csvCell(value){
  valid(typeof value==='string'&&value.length<=4000&&!value.includes('\0'))
  const safe=/^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/u.test(value)?"'"+value:value
  return '"'+safe.replaceAll('"','""')+'"'
}
registerTool({name:'project_info',label:'读取项目资料',policy:'allow',
  description:'读取本项目名称和目标。',
  execute:(_,{project})=>{
    return {result:project.name+'\n'+(project.goal||'项目目标未填写')}
  }
})
registerTool({name:'read_mail',label:'提取邮件要点',policy:'request',
  description:'读取任务中的邮件正文、用户为本项目选中的邮件或演示邮件。',
  execute:(_,{task,project,mail:source})=>{
    const inline=inlineMail(task.title)
    const mail=inline||source?.text||project.sample
    requireThat(mail,'NO_MAIL')
    const excerpts=mail.split(/[\n。！？；]+/).map(s=>s.trim()).filter(Boolean).slice(0,source&&!inline?20:5)
    requireThat(excerpts.length,'NO_MAIL')
    const head=inline?'输入内容摘录':source?'选中邮件 · '+source.from+' · '+source.subject+
      (source.attachments?.length?'\n附件 '+source.attachments.join('、')+'（未读取内容）':''):'样例邮件摘要'
    return {result:head+'\n'+excerpts.map(s=>'• '+s).join('\n')}
  }
})
registerTool({name:'task_stats',label:'统计项目进度',policy:'request',
  description:'统计本项目已完成、停止和失败的任务数量。',
  execute:(_,{stats})=>{
    return {result:'已完成 '+stats.completed+' 项，已停止 '+stats.stopped+' 项，失败 '+stats.failed+' 项。'}
  }
})
registerTool({name:'followup_date',label:'计算跟进日期',policy:'allow',
  description:'从任务提交日期往后推指定的自然日数，不创建提醒。',
  properties:{days:{type:'integer',minimum:0,maximum:365}},
  execute:(args,{task})=>{
    valid(Number.isInteger(args.days)&&args.days>=0&&args.days<=365)
    const date=new Date(task.createdAt)
    date.setDate(date.getDate()+args.days)
    const day=[date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-')
    return {result:day+'（提交后 '+args.days+' 天，未设置提醒）'}
  }
})
registerTool({name:'save_draft',label:'生成回复草稿',policy:'request',
  description:'将完整的邮件主题和正文保存为本地草稿，不会发出。',
  properties:{subject:string,body:string},
  execute:args=>{
    requireThat(typeof args.subject==='string'&&args.subject.trim()&&!/[\r\n]/.test(args.subject.trim())&&typeof args.body==='string'&&args.body.trim(),'EMPTY_DRAFT')
    const draft='主题：'+text(args.subject,120)+'\n\n'+text(args.body,3500)
    return {result:'回复草稿 · 未发送\n'+draft,file:{name:'回复草稿.txt',content:draft}}
  }
})
const NO_DRAFTS='没有符合条件的邮件，未生成草稿。'
export const MAX_DRAFTS=8
registerTool({name:'save_drafts',label:'批量生成回复草稿',policy:'request',
  description:'为 search_mail 找到的每封邮件各写一份回复草稿，保存到一个本地文件，不会发出。',
  properties:{drafts:{type:'array',maxItems:MAX_DRAFTS,items:fields({
    n:{type:'integer',description:'邮件序号'},subject:string,body:string,
    skip:{type:'string',description:'需要回复时填空字符串。确实不需要回复时写明原因，subject 和 body 填空字符串'}
  })}},
  execute:({drafts},{mails=[]})=>{
    requireThat(Array.isArray(drafts)&&drafts.length===mails.length,'BAD_DRAFTS')
    if(!mails.length)return {result:NO_DRAFTS}
    const sorted=mails.map((_,i)=>drafts.find(d=>d?.n===i+1))
    requireThat(sorted.every(d=>d&&['subject','body','skip'].every(k=>typeof d[k]==='string')),'BAD_DRAFTS')
    const parts=sorted.map((d,i)=>{
      const m=mails[i]
      const head='【'+(i+1)+'】'+(m.name&&m.name!==m.from?m.name+' <'+m.from+'>':m.from)+' · '+m.subject
      if(d.skip.trim())return head+'\n未起草：'+text(d.skip,200)
      requireThat(d.subject.trim()&&!/[\r\n]/.test(d.subject.trim())&&d.body.trim(),'BAD_DRAFTS')
      return head+'\n主题：'+text(d.subject,160)+'\n\n'+text(d.body,3000)
    })
    const written=sorted.filter(d=>!d.skip.trim()).length
    return {result:'已处理 '+mails.length+' 封，起草 '+written+' 份，均未发送。需要发送时请逐封选中来信，再用“回复并发送”审批。\n\n'+parts.join('\n\n'),
      file:{name:'批量回复草稿.txt',content:parts.join('\n\n――――――――――\n\n')}}
  }
})
registerTool({name:'export_csv',label:'生成 CSV 表格',policy:'request',
  description:'根据前面得到的资料生成可下载表格。所有单元格必须是字符串，每行与列数一致。',
  properties:{
    columns:{type:'array',items:string,minItems:1,maxItems:8},
    rows:{type:'array',items:{type:'array',items:string},minItems:1,maxItems:30}
  },
  execute:(args,{task},run)=>{
    const {columns,rows}=args
    requireThat(Array.isArray(columns)&&columns.length&&Array.isArray(rows)&&rows.length,'EMPTY_CSV')
    valid(columns.length<=8&&rows.length<=30)
    const csv=[columns.map(c=>text(c,64)),...rows].map(row=>{
      requireThat(Array.isArray(row)&&row.length===columns.length&&row.every(v=>typeof v==='string')&&row.some(v=>v.trim()),'EMPTY_CSV')
      return row.map(csvCell).join(',')
    }).join('\r\n')
    valid(csv.length<=16000&&!/\bsk-[a-zA-Z0-9_-]{16,}/.test(csv))
    const follow=run.steps.find(s=>s.tool==='followup_date')?.result?.slice(0,10)
    if(run.required&&follow&&/跟进(?:清单|表)/.test(instruction(task.title)))
      requireThat(rows.some(row=>row.some(cell=>cell.includes(follow))),'CSV_DATE')
    return {result:rows.length+' 行 · '+columns.join(' / '),file:{name:'项目清单.csv',content:'\uFEFF'+csv}}
  }
})

function invoke(name,args,context,run){
  const tool=registry.get(name)
  valid(tool)
  if(name==='save_drafts')requireThat(args&&Object.keys(args).join()==='drafts','BAD_DRAFTS')
  const keys=Object.keys(tool.properties)
  if(name==='save_draft'||name==='export_csv'){
    valid(args&&typeof args==='object'&&!Array.isArray(args)&&Object.keys(args).every(k=>keys.includes(k)))
    requireThat(keys.every(k=>Object.hasOwn(args,k)),name==='save_draft'?'EMPTY_DRAFT':'EMPTY_CSV')
  }
  exact(args,keys)
  const output=tool.execute(args,context,run)
  valid(output&&typeof output.result==='string'&&output.result.trim())
  return output
}

// Record the outcome of an external tool on the step that requested it.
export function completeExternal(run,name,output){
  const step=run.steps.find(s=>!s.result)
  valid(step?.tool===name&&typeof output?.result==='string'&&output.result.trim())
  step.result=output.result
  if(output.mails)step.mails=output.mails
  step.at=new Date().toISOString()
  return step
}

// A turn advances just one step. Only DS Core's current ticket supplies project identity.
export function advance(run,context,call,review=false){
  const name=review?'review_plan':nextTool(run)
  if(run.required)valid(call)
  const args=call?call.args:name==='plan_work'?offlinePlan(context.task.title):offlineArgs(name,context,run)
  if(call)valid(name===call.name)
  if(name==='plan_work'||review){
    exact(args,['steps'])
    valid(Array.isArray(args.steps)&&(review||args.steps.length)&&args.steps.length<=5)
    const done=run.steps.filter(s=>s.result)
    const before=run.steps.filter(s=>!s.result)
    const used=new Set()
    const proposed=args.steps.map(s=>{
      exact(s,['tool','title'])
      valid(registry.has(s.tool)&&!used.has(s.tool))
      used.add(s.tool)
      return {tool:s.tool,title:text(s.title,64),label:registry.get(s.tool).label}
    })
    const pending=proposed.filter(s=>!done.some(d=>d.tool===s.tool))
    for(const s of pending){
      const prior=before.find(b=>b.tool===s.tool)
      if(prior?.added)s.added=true
    }
    run.steps=[...done,...pending]
    if(run.required){
      if(!run.required.includes('task_stats'))run.steps=run.steps.filter(s=>s.tool!=='task_stats')
      // Mail content may talk a model into sending. Only the user's instruction can.
      // Batch drafts need search results, which also replace the single-message tools.
      if(!run.steps.some(s=>s.tool==='search_mail'))run.steps=run.steps.filter(s=>s.tool!=='save_drafts')
      if(run.required.includes('search_mail'))run.steps=run.steps.filter(s=>s.result||run.required.includes(s.tool)||!['read_mail','check_inbox','save_draft','save_drafts'].includes(s.tool))
      if(!run.required.includes('send_reply'))run.steps=run.steps.filter(s=>s.tool!=='send_reply')
      completePlan(run)
      valid(run.steps.length)
      if(review){
        const remaining=run.steps.slice(done.length)
        // Read and compute before generating either file; keep completed file indexes stable.
        const output=s=>s.tool==='send_reply'?2:Number(isDeliverable(s.tool))
        remaining.sort((a,b)=>output(a)-output(b))
        run.steps=[...done,...remaining]
        const after=remaining.map(s=>s.tool)
        const previous=before.map(s=>s.tool)
        run.reviews??=[]
        run.reviews.push({done:done.length,before:previous,after,at:new Date().toISOString()})
        return previous.join()===after.join()?'根据已完成结果确认剩余计划':'已根据工具结果调整后续计划'
      }
    }
    return '计划已创建，共 '+run.steps.length+' 步'
  }
  const step=run.steps.find(s=>!s.result)
  const output=invoke(name,args,context,run)
  Object.assign(step,output,{at:new Date().toISOString()})
  return step.result
}

export function localReport(run,task){
  if(run.steps.length===1&&run.steps[0].tool==='project_info'&&!/项目资料|项目目标|项目名称|项目信息|介绍项目|查看项目/.test(task.title))
    return {state:'failed',summary:'已读取项目资料。本地规则无法完成这项自由文本任务，请连接 DeepSeek 后重新提交。'}
  const results=run.steps.map(s=>{
    if(s.tool==='save_draft'&&run.steps.length>1)return run.steps.some(x=>x.tool==='send_reply')?'回复草稿已生成。':'回复草稿已生成，未发送。'
    if(s.tool==='export_csv')return '跟进清单已生成（'+s.result.split(' · ')[0]+'）。'
    if(s.tool==='followup_date')return '建议跟进日期 '+s.result
    return s.result
  })
  return {state:'ready',summary:results.join('\n')}
}
export function toolError(code){
  if(code==='PLAN_LIMIT')return '计划无法在 5 步内交付所有要求，请拆分任务。'
  if(code==='BAD_DRAFTS')return '必须按序号为每封邮件各给一份草稿，包含单行主题和非空正文，不需要回复的写明原因。'
  if(code==='EMPTY_DRAFT')return '草稿必须包含单行主题和非空正文。'
  if(code==='EMPTY_CSV')return 'CSV 必须包含表头和非空数据行，每行与表头等宽，每格用字符串。'
  if(code==='CSV_DATE')return '请在 CSV 数据行中写入日期工具返回的跟进日期，格式为 YYYY-MM-DD。'
  return code==='NO_MAIL'?'没有可用的邮件。请先在收件箱选中一封，或在任务中用“邮件：”附上正文。':'工具名称、步骤或参数不符合要求，任务已停止。'
}
