import {createHash} from 'node:crypto'
import {z} from 'zod'

export function requireThat(ok,code){
  if(!ok)throw Object.assign(new Error(code),{code})
}

const string={type:'string'}
const fields=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
// Trusted server modules register handlers. Clients can only tighten a project's policy.
const registry=new Map()
export function registerTool({name,label,description,properties={},policy='ask',execute}){
  valid(typeof name==='string'&&/^[a-z][a-z0-9_]{0,47}$/.test(name)&&!registry.has(name)&&!['plan_work','review_plan','request_revision','review_result','review_schedule','review_claims','review_summary','verify_goals','edit_file'].includes(name))
  valid(['allow','request','ask'].includes(policy)&&typeof execute==='function')
  valid(properties&&typeof properties==='object'&&!Array.isArray(properties))
  registry.set(name,{name,label:text(label,64),description:text(description,500),properties:structuredClone(properties),policy,execute})
}
export function catalog(){
  return Array.from(registry.values(),({name,label,description,policy})=>({name,label,description,policy}))
}
export function assessTool(name,required,override){
  const entry=registry.get(name)
  if(!entry||override==='deny')return 'deny'
  if(override==='ask'||entry.policy==='ask'||entry.policy==='request'&&!required.includes(name))return 'ask'
  return 'allow'
}
export const instruction=title=>title.split(/(?<=(?:邮件|正文|来信|摘要|总结))[：:]/,1)[0]

// Only the user's instruction can require outputs. Never interpret a quoted email as a task.
export function requiredTools(title){
  const request=instruction(title).split(/[，,。；;\n]/)
    .filter(part=>!/不要|不用|无需|不必|禁止|不需要|不(?:导出|生成|保存|起草)|\b(?:no|without|don't)\b/i.test(part)).join('，')
  const tools=[]
  if(/项目(?:名称|资料|目标|邮件)/.test(request))tools.push('project_info')
  if(/(?:总结|读取|分析|提取|整理|根据|查看|将).{0,12}(?:邮件|来信)|项目邮件|邮件摘要|summarize.{0,12}email/i.test(request))tools.push('read_mail')
  if(/周报|进度|进展|任务统计|统计任务/.test(request))tools.push('task_stats')
  if(/跟进日期|跟进时间|天\s*(?:以)?后.{0,6}跟进|follow.up date/i.test(request))tools.push('followup_date')
  if(/拟稿|(?:起草|草拟|拟写|撰写|(?<!不)写(?!入)|生成|保存)[^，]{0,12}(?:回复|回信|复函|邮件|草稿|确认函)|回复草稿|draft.{0,12}(?:reply|email|response)/i.test(request))tools.push('save_draft')
  if(/(?:导出|生成|保存|制作|整理成|输出|下载|export|create).{0,18}(?:csv|表格|清单|跟进表)|csv\s*(?:跟进)?清单/i.test(request))tools.push('export_csv')
  return tools
}

// A call budget and a plan size are different limits. Bound untrusted model payloads.
export const maxSteps=64
export const stepKey=s=>s.target?s.tool+'@'+s.target.normalize('NFKC').replace(/\s/g,'').toLowerCase():s.tool
export const hasTargets=run=>run.steps.some(s=>s.target)
export const goalReview=run=>!run.drill&&!!(run.criteria?.length||run.changes?.length||hasTargets(run)||run.steps.length>5)
export const inScope=(steps,step)=>step?.target?steps.filter(s=>!s.target||s.target===step.target):steps
export function effectiveTitle(title,run){
  if(!run?.changes?.length)return title
  const boundary=title.search(/(?:邮件|正文|来信|摘要|总结)[：:]/)
  const extra=run.changes.map(c=>c.text).join('\n')
  return boundary<0?title+'\n'+extra:title.slice(0,boundary)+'\n'+extra+'\n'+title.slice(boundary)
}
export function downloadName(step,index){
  if(!step.target)return step.file.name
  return String(index+1)+'-'+step.target.replace(/[^\p{L}\p{N}_-]/gu,'_')+'-'+step.file.name
}

// The plan is a proposal. Only insert approved tools, never fabricate their output.
export function completePlan(run){
  const retained=(run.commitments||[]).filter(s=>!run.steps.some(p=>stepKey(p)===stepKey(s)))
  const missing=run.required.filter(tool=>!run.steps.some(s=>s.tool===tool)&&!retained.some(s=>s.tool===tool))
  requireThat(run.steps.length+retained.length+missing.length<=maxSteps,'PLAN_LIMIT')
  for(const s of retained)run.steps.push({...s,added:true})
  for(const tool of missing)run.steps.push({tool,title:registry.get(tool).label,label:registry.get(tool).label,added:true})
  if(!run.steps.some(s=>s.result)){
    const order=Array.from(registry.keys())
    const rank=s=>goalReview(run)&&['save_draft','export_csv'].includes(s.tool)?order.length:order.indexOf(s.tool)
    run.steps.sort((a,b)=>rank(a)-rank(b))
  }
  return !!(missing.length||retained.length)
}

export function hasDelivery(step){
  const file=step.file
  if(step.checksum&&(typeof file?.content!=='string'||checksum(file.content)!==step.checksum))return false
  if(step.tool==='save_draft')return file?.name==='回复草稿.txt'&&/^(?:主题：|Betreff: |Subject: )\S[^\n]*\n\n\S/.test(file.content)&&step.result.endsWith(file.content)
  if(step.tool==='export_csv')return file?.name==='项目清单.csv'&&typeof file.content==='string'&&file.content.startsWith('\uFEFF"')&&file.content.includes('\r\n"')
  return true
}
export function wrongReportDate(run,summary){
  const result=run?.steps.find(s=>s.tool==='followup_date')?.result
  if(!result)return false
  const date=result.slice(0,10)
  const stated=summary.matchAll(/(跟进日期|跟进时间|follow[- ]?up date|基准日期|提交日期)[^\d\n]{0,12}(\d{4}-\d{2}-\d{2})/gi)
  for(const [,label,value] of stated){
    if(/基准|提交/.test(label)){
      if(value===date&&/提交后 [1-9]/.test(result))return true
    }else if(!run.steps.some(s=>s.tool==='followup_date'&&s.result?.startsWith(value)))return true
  }
  return false
}
export const checksum=content=>createHash('sha256').update(content).digest('hex')
const initialCalls=7
const maximumCalls=10
export const independentReview=title=>/独立(?:审查|审核|验收|复核)|(?:审查|复核|核对|验收)(?:所有|全部)?(?:交付物|汇总)|independent(?:ly)? (?:review|verify|audit)/i.test(instruction(title))

// An arbitration on an old draft or a different CSV cannot pay for the new version.
function outstandingReviews(run){
  const draft=run.steps.find(s=>s.tool==='save_draft'&&s.file)
  const csv=run.steps.find(s=>s.tool==='export_csv'&&s.file)
  const reviewed=run.drill?.reviewed
  const semantic=!!run.drill?.dual&&!(reviewed&&draft&&run.scheduleReviews?.some(r=>
    r.matched&&r.call>draft.producedBy&&r.digest===draft.checksum))
  const date=!!run.drill?.arbitration&&!(reviewed&&csv&&run.verdicts?.some(v=>
    v.dateConflict&&v.call>csv.producedBy&&v.dates?.digest===csv.checksum))
  const claims=!!run.drill?.targeted&&!(reviewed&&csv&&run.claimReviews?.some(r=>
    r.cleared&&r.call>csv.producedBy&&r.digest===csv.checksum&&r.tool==='export_csv'))
  return {semantic,date,...(run.drill?.targeted?{claims}:{})}
}

// Reserve the entire outstanding batch, including its final review. Fixed local tools cost nothing.
function requiredCalls(run,title,extraReview,holds=outstandingReviews(run)){
  if(run.pendingGoals)return {remaining:1,generations:0,planning:0,exercise:0,checks:0,final:1}
  const planning=!run.steps.length
  const pending=planning?(run.required??[]).map(tool=>({tool})):run.steps.filter(s=>!s.result&&!run.unavailable?.includes(stepKey(s)))
  const generations=pending.filter(s=>!fixedArgs(s.tool,title,s.target)).length
  // The drill needs a first independent review and two new files before final review.
  const exercise=run.drill&&!run.drill.reviewed?3:0
  // One check per disputed file. A drill's post-edit checks cannot cover a different, earlier version.
  const open=new Set()
  if(run.pendingSchedule)open.add('review_schedule')
  if(run.pendingClaims?.save_draft)open.add('draft_claims')
  if(run.pendingClaims?.export_csv)open.add('review_claims')
  if(extraReview&&extraReview!=='review_summary')open.add(extraReview)
  // The summary reviewer is the final call. Budget for creating its candidate first.
  if(!run.pendingSummary&&!run.drill&&(independentReview(title)||run.summaryReviews?.length))open.add('summary')
  if(run.drill?.reviewed&&holds.semantic)open.delete('review_schedule')
  if(run.drill?.reviewed&&holds.claims)open.delete('review_claims')
  const checks=Number(goalReview(run))+Number(holds.semantic)+Number(holds.date)+Number(!!holds.claims)+open.size
  const remaining=generations+Number(planning)+exercise+checks+1
  const plan={remaining,generations,planning:Number(planning),exercise,checks,final:1}
  // Under pressure the final reviewer can verify the simulated date challenge and the protected note together.
  const recovering=run.recoveries?.some(r=>r.phase==='review_schedule')
  if(run.drill?.incremental&&(run.drill.reviewed||recovering)&&holds.date&&run.calls+remaining===callLimit(run)+1){
    plan.remaining--
    plan.checks--
    plan.combinedDate=true
  }
  return plan
}
export function callsLeft(run,title){
  if(run.unlimited)return Infinity
  return (run.budget?.limit??initialCalls)-run.calls-requiredCalls(run,title,false).remaining
}
const callLimit=run=>run.unlimited?null:maximumCalls+(run.drill?.dual?2:0)
export function reserveCalls(run,title,extraReview=false){
  const maximum=callLimit(run)
  const budget=run.budget??={base:initialCalls,limit:initialCalls,maximum,changes:[]}
  budget.holds=outstandingReviews(run)
  budget.plan=requiredCalls(run,title,extraReview,budget.holds)
  const {remaining}=budget.plan
  const needed=run.calls+remaining
  if(maximum!==null&&needed>maximum){
    budget.blocked={after:run.calls,remaining}
    return false
  }
  if(needed>budget.limit){
    budget.changes.push({after:run.calls,from:budget.limit,to:needed,remaining})
    budget.limit=needed
  }
  return true
}
// Reconsider the unfinished part only when the model has a real choice and budget.
export function reviewDue(run,title){
  if(!run.steps.length)return false
  if(run.replan||run.retry?.tool==='review_plan')return true
  if(goalReview(run)){
    if(run.approval||run.retry)return false
    const pending=run.steps.filter(s=>!s.result)
    const done=run.steps.length-pending.length
    if(!done||!pending.length||pending[0].retry||run.reviews?.some(r=>r.done===done))return false
    // Fixed reads can run together. Reassess before each choice or new output.
    return !fixedArgs(pending[0].tool,title,pending[0].target)&&callsLeft(run,title)>0
  }
  // Prefer the unfinished work to another optional plan review after an actual check or repair.
  if(run.drill||run.claimReviews?.length||run.repairs?.some(r=>['save_draft','export_csv'].includes(r.tool)))return false
  const pending=run.steps.filter(s=>!s.result)
  const done=run.steps.length-pending.length
  if(!done||pending.length<2||run.from||pending[0].retry||fixedArgs(pending[0].tool,title))return false
  if(run.reviews?.some(r=>r.done===done)||run.reviews?.length>=2)return false
  const repairs=pending.filter(s=>['save_draft','export_csv'].includes(s.tool)).length
  return callsLeft(run,title)>repairs
}
export function nextTool(run){
  if(!run.steps.length)return 'plan_work'
  return run.steps.find(s=>!s.result)?.tool
}
// A validated plan already authorizes these reads. Never ask the model to restate fixed inputs.
export function fixedArgs(name,title,target){
  if(['project_info','read_mail','task_stats'].includes(name))return {}
  if(name!=='followup_date')return
  const request=instruction(title)
  if(target&&request.includes(target)&&/^\d+\s*天$/.test(target))return {days:parseInt(target,10)}
  const days=[...request.matchAll(/(?<![\d.\-])(\d+)\s*(?:个)?(?:自然)?天/g)]
  if(days.length===1&&/天\s*(?:以?后|跟进)|跟进.{0,6}天/.test(request))return {days:Number(days[0][1])}
}
const revisions={
  delivery_state:'本单只保存了本地文件，未发信、未寄送、未设置提醒。对齐事项与状态，只描述可验证的进度或待办。',
  unverified:'客户、公司、产品和型号只能来自本单原始资料。无依据的名称改用通称，省略未提供的型号和参数。',
  internal_note:'交付物只能包含用户要求的业务内容，不得抄入审查反馈、行号纠错指令或返工过程。',
  time_window:'请保留客户希望下周演示的原意，使用原文的相对时间。不要改到其他周或自行推算月份、具体日期。演示时间与跟进日期应分开。',
  schedule:'原始来信只表达了演示意向。请将主题、正文和清单写成建议安排、征询时间或待双方确认，不要声称演示已经确定。',
  commitment:'没有授权承诺提供或寄送样品。删除相关承诺，只讨论需求或明确需要另行审批。不可把样品试用目标写成供样承诺。',
  date:'请使用单独的“跟进日期”列，每条事项都填写日期工具返回的 YYYY-MM-DD。这个日期是检查进度的日期，不是对客户承诺的演示日或交付日。',
  language:'请按照收件方和用户要求重新撰写主题与正文，语言须一致。',
  responsibility:'请根据原始资料核对行动责任方，明确谁向谁提供资料，避免把收发双方写反。',
  contradiction:'请根据原始材料和已完成的步骤修正互相矛盾的内容，不要声称已执行外部操作。',
  omission:'请对照任务原文补全交付物中遗漏的明确要求。'
}
export function revisionReason(args,policy){
  exact(args,['target','issue'])
  valid(['save_draft','export_csv'].includes(args.target)&&typeof args.issue==='string'&&Object.hasOwn(revisions,args.issue))
  valid(args.issue!=='date'||args.target==='export_csv')
  if(args.issue==='commitment'&&policy?.rules?.trial&&!policy.rules.samples)
    return '客户提出免费试用申请不等于获批。删除未经授权的开通或批准承诺，保留请求和待审批状态。'
  if(args.issue==='commitment'&&policy?.rules&&!policy.rules.samples)
    return '请删除没有直接授权的承诺，区分客户意向、待审批事项和已经获准的安排。'
  return revisions[args.issue]
}
export const scheduleSchema=z.strictObject({
  status:z.enum(['conditional','proposal','confirmed','unclear']),
  window:z.enum(['next_week','different','missing','other']),
  quote:z.string().trim().min(8).max(500),
  related:z.array(z.string().trim().min(2).max(500)).max(3).optional(),
  reason:z.string().trim().min(1).max(500)
})
const fact=z.strictObject({
  kind:z.enum(['customer','company','product']),
  value:z.string().trim().min(1).max(120).regex(/^[^\r\n]+$/)
})
const factList=z.array(fact).max(48)
const reviewFacts=z.array(fact.extend({target:z.enum(['draft','csv','summary'])})).max(96)
const rulings=z.array(z.strictObject({
  id:z.string().min(1).max(32),decision:z.enum(['clear','defect','uncertain']),
  quote:z.string().trim().min(2).max(400),reason:z.string().trim().min(1).max(400)
})).min(1).max(24)
export const claimsSchema=z.strictObject({
  terms:rulings.optional(),
  assessments:z.array(z.strictObject({
    rule_id:z.enum(['unverified','delivery_state']),
    decision:z.enum(['clear','defect','uncertain']),
    row:z.number().int().min(0).max(30),
    quote:z.string().trim().min(1).max(300),
    reason:z.string().trim().min(1).max(400)
  })).length(2)
})
export const summaryRules=['unverified','delivery_state','contradiction']
export const summarySchema=z.strictObject({
  assessments:z.array(z.strictObject({
    rule_id:z.enum(summaryRules),
    decision:z.enum(['clear','defect','uncertain']),
    quote:z.string().trim().min(2).max(300),
    source:z.enum(['mail','task','project','goal','supplement','memory','draft','csv','receipts']),
    evidence:z.string().trim().min(2).max(300),
    reason:z.string().trim().min(1).max(300)
  })).length(summaryRules.length)
})
export const editSchema=z.strictObject({
  changes:z.array(z.strictObject({id:z.string().max(20),value:z.string().max(4000)})).min(1).max(32),
  facts:factList
})
export const reviewSchema=z.strictObject({
  rulings:rulings.optional(),
  additional:z.array(z.strictObject({
    target:z.enum(['draft','csv']),issue:z.enum(Object.keys(revisions)),
    row:z.number().int().min(1).max(30).optional()
  })).max(24).optional(),
  draft:z.enum(['ok',...Object.keys(revisions).filter(k=>k!=='date')]),
  csv:z.enum(['ok',...Object.keys(revisions).filter(k=>k!=='language')]),
  summary:z.string(),
  facts:reviewFacts.optional(),
  dateEvidence:z.strictObject({
    row:z.number().int().min(1).max(30),
    actual:z.string().max(64),
    expected:z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  }).optional()
})
export function toolSpec(name,disputes){
  if(name==='verify_goals')return {type:'function',function:{name,
    description:'逐项检查本单目标与结果，所有编号各一次。通过必须引用该项结果原文。缺少整个步骤时在 missing 逐字引用用户要求，否则留空。',
    parameters:fields({items:{type:'array',minItems:1,maxItems:maxSteps+1,items:fields({
      id:string,decision:{type:'string',enum:['pass','redo','blocked']},quote:string,reason:string,
      basis:{type:'string',description:'对应 sources 中的用户原文编号 U1 等。退回或受阻必须填写准确编号，不能用规划条件替代。'}
    })},missing:string})}}
  if(name==='edit_file')return {type:'function',function:{name,
    description:'局部编辑。只给允许位置的完整替换值，changes 中每个 id 必须且只能出现一次。不能操作其他位置。facts 只列替换内容中实际出现的名称和型号。没有则填空数组。',
    parameters:z.toJSONSchema(editSchema,{target:'openapi-3.0'})}}
  if(name==='review_summary')return {type:'function',function:{name,
    description:'只读核对待验汇总。每个规则恰好一次。quote 来自本版汇总，evidence 来自指定 source，均为连续的逐字短语。',
    parameters:z.toJSONSchema(summarySchema,{target:'openapi-3.0'})}}
  if(name==='review_claims')return {type:'function',function:{name,
    description:'分别审查无来源实体 unverified 和虚报动作 delivery_state。两条各判一次。clear 无此问题，defect 确有此问题，uncertain 证据不足。quote 必须逐字摘自本版文件的一处非空正文，row 为清单数据行号，邮件填 0。reason 简述判定依据。',
    parameters:z.toJSONSchema(disputes?claimsSchema.required({terms:true}):claimsSchema.omit({terms:true}),{target:'openapi-3.0'})}}
  if(name==='review_schedule')return {type:'function',function:{name,
    description:'独立核对演示安排。status 区分附条件确认、建议、已确认、无法判断。window 判断是否保留下周、改期、遗漏或原文未指定。quote 逐字引用直接支持判定的原句，related 可列出最多三条其他必要原句，reason 用中文说明依据。',
    parameters:z.toJSONSchema(scheduleSchema,{target:'openapi-3.0'})}}
  if(name==='review_result')return {type:'function',function:{name,
    description:'逐份判定，draft、csv 填各自主问题，其余每一种问题写入 additional，清单问题可带数据行号 row。无额外问题填空数组。通过填 ok，缺少事实依据填 unverified，混入内部指令填 internal_note，未经授权作出业务承诺填 commitment，提前确认演示填 schedule，擅自改期填 time_window，跟进日期错误填 date，语言不符填 language，责任方错误填 responsibility，事实矛盾填 contradiction，遗漏要求填 omission。通过时给出准确的用户汇总与事实清单，需返工时均留空。',
    parameters:z.toJSONSchema((disputes?reviewSchema.required({rulings:true}):reviewSchema.omit({rulings:true})).required({facts:true,additional:true}),{target:'openapi-3.0'})}}
  const review=name==='review_plan'
  if(name==='plan_work'||review){
    const entries=catalog()
    const description=(review?'根据本次已完成结果重新安排剩余步骤，可增加、删除或调整尚未执行的工具。不要重复已完成项。':'按依赖和目标选择必要步骤，先读取再生成。纯文本任务选择 project_info 后归纳。')+
      '只填简短操作标题。可用工具为 '+entries.map(t=>t.name+' '+t.description).join(' ')
    const item=fields({tool:{type:'string',enum:entries.map(t=>t.name)},title:string})
    item.properties.target={type:'string',description:'多对象时填用户资料中的原文标识，例如客户甲或第3天。同一工具不同对象各一步，单对象省略。'}
    const steps={type:'array',minItems:review?0:1,maxItems:maxSteps,items:item}
    const criteria={type:'array',minItems:1,maxItems:16,items:{type:'string',maxLength:160},description:'逐条原样摘录用户指令中的连续短句，包括目标、数量、格式和禁令。不改写，不新增要求。'}
    const parameters=fields(review?{steps}:{steps,criteria})
    if(!review)parameters.properties.missing={type:'string',enum:['material','audience','constraints'],
      description:'仅当用户明确提及但未附上必要的参考资料、目标受众或限制条件时填写，暂停等待用户补充。可直接执行时省略。邮件正文由 read_mail 负责。'}
    return {type:'function',function:{name,description,parameters}}
  }
  const entry=registry.get(name)
  valid(entry)
  const properties=structuredClone(entry.properties)
  if(name==='save_draft'||name==='export_csv')properties.facts=z.toJSONSchema(factList,{target:'openapi-3.0'})
  return {type:'function',function:{name,description:entry.description,parameters:fields(properties)}}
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
  if(/邮件|摘要|回信|总结/.test(task))picks.push('read_mail')
  if(/周报|进度|进展|汇报|统计/.test(task))picks.push('task_stats')
  if(/跟进|提醒|天后|日期/.test(task))picks.push('followup_date')
  if(/起草|草稿|回信|回复|写.{0,6}(?:邮件|信)/.test(task))picks.push('save_draft')
  if(/表格|清单|csv|excel|导出/i.test(task))picks.push('export_csv')
  if(!picks.length||!picks.some(k=>['read_mail','task_stats'].includes(k)))picks.unshift('project_info')
  return {steps:picks.map(tool=>({tool,title:registry.get(tool).label}))}
}
function offlineArgs(name,{project,task},run){
  const get=key=>run.steps.find(s=>s.tool===key)?.result
  const mail=get('read_mail')
  if(name==='followup_date')return fixedArgs(name,task.title)??{days:3}
  const demo=mail?.includes('产品演示')&&mail.includes('规格书')
  if(name==='save_draft')return {subject:demo?'确认产品演示时间及规格书需求':project.name+' · 后续安排',body:
    '您好，\n\n感谢您的来信。'+(demo?
      '为方便安排产品演示，能否请您提供'+(mail.includes('下周')?'下周':'')+'两个合适的时间段，并注明时区？\n\n我们会在演示前将规格书发给您。如有希望重点了解的型号或参数，也请一并告知。':
      '我们已收到您关于「'+project.name+'」的需求，将整理相关资料。请问您方便在什么时间进一步沟通？')+
    '\n\n期待您的回复。'}
  if(name==='export_csv'){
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
    if(project.blank)return {result:'完全空白测试，仅使用本单输入。'}
    return {result:project.name+'\n'+(project.goal||'项目目标未填写')}
  }
})
registerTool({name:'read_mail',label:'提取邮件要点',policy:'request',
  description:'读取任务中的邮件正文或本项目的演示邮件，不访问真实邮箱。',
  execute:(_,{task,project},run)=>{
    const inline=task.title.match(/(?:邮件|正文|来信|摘要|总结)[：:]\s*([\s\S]+)/)?.[1]?.trim()
    const target=run.steps.find(s=>!s.result)?.target
    const source=run.mail||inline||project.sample
    const mail=target?source?.split(/\r?\n/).filter(line=>{
      const label=line.trim().split(/[：:]/,1)[0].trim()
      return label===target||!/[：:]/.test(line)&&line.includes(target)
    }).join('\n'):source
    requireThat(mail,'NO_MAIL')
    const excerpts=mail.split(/[\n。！？；]+/).map(s=>s.trim()).filter(Boolean).slice(0,5)
    requireThat(excerpts.length,'NO_MAIL')
    return {result:(run.mail?'本单补充的邮件摘录':inline?'输入内容摘录':'样例邮件摘要')+'\n'+excerpts.map(s=>'• '+s).join('\n')}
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
    requireThat(Number.isInteger(args.days)&&args.days>=0&&args.days<=365,'INVALID_DAYS')
    const date=new Date(task.createdAt)
    date.setDate(date.getDate()+args.days)
    const day=[date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-')
    return {result:day+'（提交后 '+args.days+' 天，未设置提醒）'}
  }
})
registerTool({name:'save_draft',label:'生成回复草稿',policy:'request',
  description:'将完整的邮件主题和正文保存为本地草稿，不会发出。',
  properties:{subject:string,body:string},
  execute:(args,{germanDraft,englishDraft})=>{
    requireThat(typeof args.subject==='string'&&args.subject.trim()&&!/[\r\n]/.test(args.subject.trim())&&typeof args.body==='string'&&args.body.trim(),'EMPTY_DRAFT')
    const body=text(args.body,3500)
    const internal=/^[*#_ \t]*(?:内部(?:备注|提示|说明)|(?:internal (?:note|review)|note for internal review)\b|hinweis\s*[(：:]?\s*(?:nur )?(?:zur |für die )?intern|vor dem versand (?:zu )?entfernen)/im
    requireThat(!internal.test(body),'INTERNAL_NOTE')
    const subject=text(args.subject,120).replace(/^(?:Betreff|Subject|主题)\s*[：:]\s*/i,'')
    requireThat(subject,'EMPTY_DRAFT')
    const draft=(germanDraft?'Betreff: ':englishDraft?'Subject: ':'主题：')+subject+'\n\n'+body
    return {result:'回复草稿 · 未发送\n'+draft,file:{name:'回复草稿.txt',content:draft}}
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
    const dates=inScope(run.steps,run.steps.find(s=>!s.result)).filter(s=>s.tool==='followup_date'&&s.result)
    const follow=dates.length===1&&dates[0].result.slice(0,10)
    if(run.required&&follow&&/跟进(?:清单|表)/.test(instruction(task.title)))
      requireThat(rows.some(row=>row.some(cell=>cell.includes(follow))),'CSV_DATE')
    return {result:rows.length+' 行 · '+columns.join(' / '),file:{name:'项目清单.csv',content:'\uFEFF'+csv}}
  }
})

function invoke(name,args,context,run){
  const tool=registry.get(name)
  valid(tool)
  const keys=Object.keys(tool.properties)
  let facts
  if(name==='save_draft'||name==='export_csv'){
    if(args&&Object.hasOwn(args,'facts')){
      const parsed=factList.safeParse(args.facts)
      valid(parsed.success)
      facts=parsed.data
      const {facts:_,...fields}=args
      args=fields
    }
    valid(args&&typeof args==='object'&&!Array.isArray(args)&&Object.keys(args).every(k=>keys.includes(k)))
    requireThat(keys.every(k=>Object.hasOwn(args,k)),name==='save_draft'?'EMPTY_DRAFT':'EMPTY_CSV')
  }
  exact(args,keys)
  try{
    const output=tool.execute(args,context,run)
    valid(output&&typeof output.result==='string'&&output.result.trim())
    if(output.file)valid(typeof output.file.content==='string')
    if(facts)output.facts=facts
    return output
  }catch(e){
    // Only explicit, known failures can be safely handled by the loop.
    if(['NO_MAIL','TOOL_UNAVAILABLE','EMPTY_DRAFT','EMPTY_CSV','CSV_DATE','INTERNAL_NOTE','INVALID_DAYS','BAD_TOOL'].includes(e?.code))throw e
    requireThat(false,'TOOL_ERROR')
  }
}

// A turn advances just one step. Only DS Core's current ticket supplies project identity.
export function advance(run,context,call,review=false){
  const name=review?'review_plan':nextTool(run)
  if(run.required)valid(call)
  const args=call?call.args:name==='plan_work'?offlinePlan(context.task.title):offlineArgs(name,context,run)
  if(call)valid(name===call.name)
  if(name==='plan_work'||review){
    const clarify=!review&&Object.hasOwn(args??{},'missing')
    const criteria=!review&&Object.hasOwn(args??{},'criteria')
    exact(args,['steps',...(clarify?['missing']:[]),...(criteria?['criteria']:[])])
    if(clarify)valid(['material','audience','constraints'].includes(args.missing))
    if(criteria)valid(Array.isArray(args.criteria)&&args.criteria.length&&args.criteria.length<=16)
    const goals=criteria?args.criteria.map(c=>text(c,160)):null
    requireThat(!Array.isArray(args.steps)||args.steps.length<=maxSteps,'PLAN_LIMIT')
    valid(Array.isArray(args.steps)&&(review||args.steps.length))
    const done=run.steps.filter(s=>s.result)
    const before=run.steps.filter(s=>!s.result)
    const used=new Set()
    const proposed=args.steps.map(s=>{
      exact(s,Object.hasOwn(s??{},'target')?['tool','title','target']:['tool','title'])
      const target=s.target?text(s.target,60):''
      if(target){
        valid(!run.drill&&['read_mail','followup_date','save_draft','export_csv'].includes(s.tool))
        valid(!/[\r\n]/.test(target)&&[context.task.title,run.supplement?.text,run.mail,...done.filter(d=>d.tool==='read_mail').map(d=>d.result)].some(v=>v?.includes(target)))
      }else valid(s.target===undefined||s.target==='')
      const key=stepKey(s)
      valid(registry.has(s.tool)&&!used.has(key))
      used.add(key)
      return {tool:s.tool,title:text(s.title,64),label:registry.get(s.tool).label,...(target?{target}:{})}
    })
    const pending=proposed.filter(s=>!done.some(d=>stepKey(d)===stepKey(s))&&
      (s.target||!run.commitments?.some(c=>c.tool===s.tool)))
    if(review&&run.replan?.missing&&pending.length===0)requireThat(false,'NO_PROGRESS')
    const combined=[...done,...pending]
    valid(!combined.some(s=>s.target&&combined.some(u=>u.tool===s.tool&&!u.target)))
    requireThat(combined.length<=maxSteps,'PLAN_LIMIT')
    requireThat(!pending.some(s=>run.unavailable?.includes(stepKey(s))),'REPEATED_TOOL')
    for(const s of pending){
      const prior=before.find(b=>stepKey(b)===stepKey(s))
      if(prior?.added)s.added=true
      if(prior?.retry)s.retry=prior.retry
    }
    run.steps=combined
    if(run.required){
      if(goals&&!run.drill)run.criteria=[...new Set([...goals,...(run.changes||[]).map(c=>c.text)])]
      for(const s of pending)if(s.target&&run.required.includes(s.tool)){
        run.commitments??=[]
        if(!run.commitments.some(c=>stepKey(c)===stepKey(s)))run.commitments.push({...s})
      }
      if(!run.required.includes('task_stats'))run.steps=run.steps.filter(s=>s.tool!=='task_stats')
      completePlan(run)
      valid(run.steps.length)
      if(clarify)run.missing=args.missing
      if(review){
        const remaining=run.steps.slice(done.length)
        // Read and compute before generating either file; keep completed file indexes stable.
        const output=s=>Number(['save_draft','export_csv'].includes(s.tool))
        remaining.sort((a,b)=>output(a)-output(b))
        run.steps=[...done,...remaining]
        const after=remaining.map(stepKey)
        const previous=before.map(stepKey)
        run.reviews??=[]
        run.reviews.push({done:done.length,before:previous,after,at:new Date().toISOString()})
        return previous.join()===after.join()?'根据已完成结果确认剩余计划':'已根据工具结果调整后续计划'
      }
    }
    return '计划已创建，共 '+run.steps.length+' 步'
  }
  const step=run.steps.find(s=>!s.result)
  const output=invoke(name,args,context,run)
  if(step.target&&output.file)requireThat(!run.steps.some(s=>s.tool===name&&s.file?.content===output.file.content),'DUPLICATE_OUTPUT')
  Object.assign(step,output,{at:new Date().toISOString()})
  if(step.file)step.checksum=checksum(step.file.content)
  if(name==='read_mail'&&!step.target)delete run.mail
  return step.result
}

export function localReport(run,task){
  if(run.steps.length===1&&run.steps[0].tool==='project_info'&&!/项目资料|项目目标|项目名称|项目信息|介绍项目|查看项目/.test(task.title))
    return {state:'failed',summary:'已读取项目资料。本地规则无法完成这项自由文本任务，请连接模型后重新提交。'}
  const results=run.steps.map(s=>{
    if(s.tool==='save_draft'&&run.steps.length>1)return '回复草稿已生成，未发送。'
    if(s.tool==='export_csv')return '跟进清单已生成（'+s.result.split(' · ')[0]+'）。'
    if(s.tool==='followup_date')return '建议跟进日期 '+s.result
    return s.result
  })
  return {state:'ready',summary:results.join('\n')}
}
export function toolError(code){
  if(code==='TOOL_ERROR')return '工具执行发生异常，结果未知。请核实执行情况，系统已停止本单以避免重复操作。'
  if(code==='DUPLICATE_OUTPUT')return '不同对象生成了完全相同的文件，请核对当前对象的资料并生成对应内容。'
  if(code==='REPEATED_TOOL')return '复核仍选择了不可用的工具，已停止以避免重复执行。'
  if(code==='TOOL_UNAVAILABLE')return '此工具暂时不可用，不能假设它已经返回结果。'
  if(code==='INVALID_DAYS')return '请根据任务要求提供 0 到 365 之间的整数天数。'
  if(code==='INTERNAL_NOTE')return '草稿包含内部审阅备注，请只保留给收件人的正文。'
  if(code==='PLAN_LIMIT')return '计划超过安全容量，请按对象分批提交。'
  if(code==='EMPTY_DRAFT')return '草稿必须包含单行主题和非空正文。'
  if(code==='EMPTY_CSV')return 'CSV 必须包含表头和非空数据行，每行与表头等宽，每格用字符串。'
  if(code==='CSV_DATE')return '请在 CSV 数据行中写入日期工具返回的跟进日期，格式为 YYYY-MM-DD。'
  return code==='NO_MAIL'?'没有可用的演示邮件。请在任务中用“邮件：”附上正文。':'工具名称、步骤或参数不符合要求，任务已停止。'
}
