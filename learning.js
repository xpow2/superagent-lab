const tips={
  unverified:'按原文逐项核对客户、产品和型号，缺少出处时保留通称。',
  delivery_state:'用工具回执核对状态，草稿和计划不能写成已发送或已完成。',
  commitment:'承诺前核对当前任务是否明确授权。',
  date:'逐行核对跟进日期与日期工具的结果。',
  schedule:'区分演示意向与双方已确认的时间。',
  responsibility:'核对每项的负责人，未知时保留待确认。',
  language:'按本次要求核对交付语言。',
  omission:'逐项检查要求，补齐遗漏的交付内容。',
  structure:'先校验列名与行数，再核对每行内容。',
  TRUNCATED:'控制单次输出长度，优先填写必需字段，检查结果是否完整。',
  counts:'从实际文件统计数据行和列，不把表头算入数据行。',
  internal_note:'删除审查指令和返工过程，只保留业务内容。',
  attribution:'先核对说话人和所属来信，再区分行业描述与正式名称，逐字引用来源，保留有依据的原句。',
  columns:'按用户列名逐项检查表头，保持顺序，区分字段缺失和单元格缺值。',
  scope:'先按客户标识拆分输入，确认每份文件和摘要只含其对应对象。',
  goal:'逐项对照用户指令和验收反馈，保留已通过内容，仅修正目标缺口。',
  duplicate:'对照不同对象的原始资料，避免为不同客户生成相同文件。',
  time_window:'按来信保留时间范围，未确定的日期不自行换算。',
  contradiction:'用原始资料与实测结果核对数量、时间和限制条件。',
  protocol:'检查工具名、参数和返回结构，按当前工具声明重新组织输出。',
  arbitration:'仲裁前对齐争议编号、行号与当前版本的连续原文。'
}
const topics={
  identity:/客户|联系人|企业|公司|名称|身份|行业|品牌|型号|收件人|customer|client|contact|company|supplier|model number|Kunde/i,
  schedule:/演示|排期|预约|日程|演练|会面|demo|schedule|meeting|Termin/i,
  date:/日期|天后|跟进|截止|提醒|追踪|回访|date|deadline|follow.up|Frist/i,
  state:/状态|已发|待办|执行情况|进展|发送|status|sent|pending|gesendet/i,
  trial:/许可|审批|授权|承诺|免费|试用|样品|试用期|trial|sample|approval|Muster/i,
  table:/表格|表单|跟进表|清单|台账|报表|名册|明细|导出|csv|spreadsheet|checklist|worksheet|Tabelle/i,
  letter:/回信|邮件|草稿|复函|函件|回函|答复|拟信|回复|reply|draft|respond|e-?mail|Antwort/i
}
const issueTopic={scope:'identity',columns:'table',attribution:'identity',unverified:'identity',schedule:'schedule',time_window:'schedule',delivery_state:'state',date:'date',commitment:'trial',structure:'table',counts:'table'}
const strategies={ground:'回查原始证据',simplify:'去除无依据的限定词',rebuild:'依据原始资料精简重建',correct:'定向修正',rebind:'按编号重新绑定引文',adjudicate:'按争议原句和证据复核',patch:'按指定位置局部编辑'}
const causes={
  unverified:'名称或参数缺少可核实来源',attribution:'客户身份描述被当作名称争议',delivery_state:'报告的动作与工具回执不符',
  columns:'输出字段与要求不符',scope:'对象归属或范围不符',goal:'交付内容遗漏目标或未满足约束',counts:'汇总行列数和实测不符',structure:'表格结构未满足要求',duplicate:'不同对象产出重复',
  arbitration:'仲裁引用、编号或证据不匹配',date:'跟进日期与工具结果不符',TRUNCATED:'模型输出截断',commitment:'承诺超出授权',
  schedule:'意向被写成已确认',time_window:'时间范围发生变化',language:'语言不符合指令',internal_note:'交付物含内部说明',
  omission:'缺少要求的内容',contradiction:'叙述和原件不一致',responsibility:'责任方错误',protocol:'工具输出未满足接口要求'
}
export function relevance(m,text,tools){
  const active=key=>key&&topics[key]?.test(text)
  const tool=tools.includes(m.subject)||m.subject==='export_csv'&&active('table')||m.subject==='save_draft'&&active('letter')
  const topic=active(issueTopic[m.field])
  const common=['review','summary','plan_work','review_plan'].includes(m.subject)
  if(!tool&&!(common&&(topic||tools.length||active('table')||active('letter'))))return 0
  return (topic?5:0)+(tool?3:1)+(m.score??50)/50
}

// Only retain signals that can be derived from the trace. Never learn the reviewer's free text.
export function retrospective(run,state){
  const entries=new Map()
  function add(tool,issue,strategy){
    const subject=tool.split('@')[0]
    if(!/^[a-z_]{1,48}$/.test(subject))return
    const field=Object.hasOwn(tips,issue)?issue:'protocol'
    const key=subject+'/'+field
    const item=entries.get(key)??{subject,field,cause:causes[field],attempts:0,previous:[]}
    if(item.strategy)item.previous.push(item.strategy)
    item.strategy=Object.hasOwn(strategies,strategy)?strategies[strategy]:strategies.correct
    item.attempts++
    entries.set(key,item)
  }
  const repairs=run.repairs||[]
  for(const [i,repair] of repairs.entries()){
    const next=repairs.slice(i+1).find(r=>r.tool===repair.tool)
    const patched=run.edits?.some(e=>e.call>repair.after&&(!next||e.call<=next.after)&&e.tool===repair.tool.split('@')[0])
    for(const issue of repair.issues){
      let field=issue
      if(issue==='goal'){
        const round=run.goalReviews?.find(r=>r.call===repair.after)
        const reason=round?.items.find(item=>item.decision==='redo'&&(item.id==='summary'?'summary':run.steps[Number(item.id.slice(1))-1]?.tool)===repair.tool.split('@')[0])?.reason||''
        if(/混入|另一客户|其他客户|串入|错用客户|wrong (?:customer|client)/i.test(reason))field='scope'
        else if(/列名|缺列|表头|字段缺失|缺少.{0,16}列|missing column|header/i.test(reason))field='columns'
      }
      add(repair.tool,field,patched?'patch':repair.strategy)
    }
  }
  for(const retry of run.recoveries||[])if(!retry.cancelled)add('review','arbitration',retry.strategy||'adjudicate')
  for(const review of run.summaryReviews||[])if(review.clear&&review.focus?.kind==='role')add('summary','attribution','adjudicate')
  const verified=state==='completed'&&!!run.verified
  const last=run.diagnoses?.at(-1)
  return {verified,state,intervened:!!(run.changes?.length||run.from||run.supplement||run.mail),
    diagnosis:last?.kind||(state==='failed'?(run.budget?.blocked?'调用预算不足':run.blocked?'工具受阻':entries.size?'纠错未通过验收':'执行中断，原因未确认'):undefined),
    items:[...entries.values()]}
}

export function lessons(run){
  if(!run?.recap?.verified)return []
  return run.recap.items.map(({subject,field,cause,strategy,attempts,previous})=>({
    kind:'lesson',subject,field,cause,strategy,attempts,previous,
    value:tips[field],source:'验收通过的纠错记录'
  }))
}
