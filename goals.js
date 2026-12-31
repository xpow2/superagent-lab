import {checksum,hasDelivery,instruction,stepKey} from './agent.js'
import {readTable} from './review.js'

// Only spans of the effective user instruction can set requirements. The planner
// may omit a clause or add a preference, so rebuild the whole list from source.
const rowLimit=/(?<!第)(?:\d+|[一二两三四五六七八九十]+)\s*(?:条(?:数据|记录)|行(?!业|动|程))|(?:one|exactly \d+|only \d+) rows?\b/i
const fieldLimit=/(?:仅|只|严格|限定|恰好|不多不少|不得增加|不要其他|禁止额外|不允许额外)[^，,。；\n]{0,9}(?:包含|包括|列|字段|表头)|(?:字段|列名|表头)(?:必须)?(?:严格)?(?:为|如下|是)|(?:only|exactly) .{0,20}(?:columns|fields)|no extra (?:columns|fields)/i
function restriction(text,request){
  if(/(?:多出|额外|多余|超出|不应有|删去|去掉|移除|只能|仅限|限定|多了|仅含|只含|只保留|严格|仅包含|只包含).{0,45}(?:列|字段|表头)|列数.{0,8}(?:不符|超|偏差)|extra (?:columns?|fields?)/i.test(text)&&!fieldLimit.test(request))return '原文未禁止附加列'
  if(/(?:单行|行数|合并为一|single row|row count)|(?<!第)(?:1|一)\s*(?:行(?!业|动|程)|条(?:记录|数据))/i.test(text)&&!rowLimit.test(request))return '原文未限定数据行数'
  if(/建议(?:改为|增加|添加|使用)|最好|更美观|preferably|nice to have/i.test(text))return '建议不构成验收缺口'
}

export function bindCriteria(run,title,proposals=[]){
  const head=instruction(title)
  const request=head===title?head:head.replace(/(?<=[。；;\n])\s*(?:邮件|正文|来信|摘要|总结)$/u,'')
  const spans=[]
  for(const match of request.matchAll(/[^。；;\n]+/g)){
    const quote=match[0].trim()
    if(quote)spans.push({id:'U'+(spans.length+1),offset:match.index+match[0].indexOf(quote),quote})
  }
  run.sources=spans
  run.criteria=spans.map(s=>s.quote)
  const discarded=proposals.filter(c=>!request.includes(c))
  if(discarded.length){
    run.discardedCriteria??=[]
    for(const claim of discarded)run.discardedCriteria.push({claim,reason:restriction(claim,request)||'规划转述，改用用户原文',call:run.calls})
  }
}

// Re-read the actual receipts for every check. No model-provided file names or step IDs.
export function goalInputs(run,summary){
  const items=run.steps.map((s,i)=>({id:'S'+(i+1),tool:s.tool,target:s.target,
    title:s.title,result:s.file?.content??s.result}))
  items.push({id:'summary',result:summary})
  const criteria=run.criteria||[]
  const sources=run.sources||[]
  return {criteria,sources,items,digest:checksum(JSON.stringify([criteria,sources,items,run.changes]))}
}

// Disputed feedback cannot mutate a file. Re-read the same version, including
// all other requirements, so a false positive cannot hide a real omission.
export function contestedFeedback(verdict,inputs,title){
  const request=instruction(title)
  const conflicts=[]
  for(const item of verdict.items){
    if(item.decision==='pass')continue
    const basis=inputs.sources.find(s=>s.id===item.basis)
    const reason=restriction(item.reason,request)
    if(reason||!basis)conflicts.push({id:item.id,reason:reason||'缺少有效的用户原文编号'})
  }
  if(verdict.missing&&inputs.items.some(i=>i.tool==='export_csv')&&/^(?:CSV|清单|导出(?:一份)?(?:内部)?\s*CSV)$/i.test(verdict.missing))
    conflicts.push({id:'missing',reason:'已有对应文件，请核对用户明确要求的对象与份数'})
  return conflicts
}

export function goalVerdict(args,inputs,title){
  if(!args||!Array.isArray(args.items)||args.items.length!==inputs.items.length||
    typeof args.missing!=='string'||args.missing.length>160||
    args.missing&&!instruction(title).includes(args.missing.trim()))return
  const items=[]
  for(const source of inputs.items){
    const row=args.items.find(r=>r?.id===source.id)
    if(!row||!['pass','redo','blocked'].includes(row.decision)||typeof row.reason!=='string'||
      row.reason.length>240||typeof row.quote!=='string'||row.quote.length>300||
      row.decision!=='pass'&&!row.reason.trim()||row.decision!=='blocked'&&!row.quote.trim()||
      row.quote&&!source.result.includes(row.quote))return
    const basis=typeof row.basis==='string'&&/^U\d{1,4}$/.test(row.basis)?row.basis:''
    items.push({id:source.id,decision:row.decision,reason:row.reason,quote:row.quote,basis})
  }
  return {items,missing:args.missing.trim()}
}

// Check explicit quantities and headers independently of what the planner remembered.
export function unmetRequirement(run,title){
  const request=instruction(title)
  for(const step of run.steps)if(!hasDelivery(step))return {step,reason:'文件内容缺失或版本变化'}
  for(const match of request.matchAll(/(\d+|[二两三四五六七八九十])\s*(?:份|封|个|张)\s*(?:不同的?|独立的?|单独的?|中文|英文|英语|德语|德文|客户)?\s*(回复草稿|草稿|回复邮件|回信|CSV|清单|表格)/gi)){
    const tool=/CSV|清单|表格/i.test(match[2])?'export_csv':'save_draft'
    const expected=Number(match[1])||'零一二三四五六七八九十'.indexOf(match[1].replace('两','二'))
    if(run.required.includes(tool)&&run.steps.filter(s=>s.tool===tool&&s.file).length<expected)return {missing:match[0]}
  }
  const declaration=request.match(/(?:CSV|清单|表格)[^。\n；]{0,30}?(?:包含|列名为|字段为|列为|包括)[：:\s]*([^。\n；]+)/i)
  const fields=declaration?.[1].split(/[，,](?=请|并|需要|不要|不得|不能|禁止|只|按|每|且|其中|使用)/)[0]
  if(!fields)return
  const names=fields.replace(/(?:等)?(?:[一二两三四五六七八九十]|\d+)?(?:个)?(?:字段|列)\s*$/,'').split(/[、，,和及]/).map(s=>s.trim())
  if(names.length<2||names.some(n=>!n||n.length>12||/[要须应请]/.test(n)))return
  for(const step of run.steps.filter(s=>s.tool==='export_csv')){
    const headers=readTable(step.file.content)?.headers||[]
    const missing=names.filter(n=>!headers.some(h=>h.trim().toLowerCase()===n.toLowerCase()))
    if(missing.length)return {step,reason:'CSV 缺少明确要求的列 '+missing.join('、')}
    if(/(?:仅|只)(?:能|允许)?(?:包含|包括)|(?:不得|禁止)(?:增加|添加|额外)(?:其他)?(?:列|字段)/.test(declaration[0])&&headers.length>names.length)
      return {step,reason:'用户明确限定了列范围，请仅保留 '+names.join('、')}
  }
}

// Count repeated failures against the same unfinished work, even under unlimited billing.
export function diagnose(run,kind,focus,strategy){
  const state=run.steps.filter(s=>s.result).map(s=>[stepKey(s),s.checksum||checksum(s.result)]).sort()
  const progress=checksum(JSON.stringify([run.changes?.length,state]))
  const key=checksum(JSON.stringify([kind,focus,progress]))
  const history=run.diagnoses??=[]
  const repeated=history.filter(d=>d.key===key).length
  const stalled=repeated>=2||history.filter(d=>d.progress===progress).length>=4||history.filter(d=>d.revision===(run.changes?.length||0)&&d.kind===kind&&d.focus===focus).length>=5
  const entry={key,progress,kind,focus,after:run.calls,revision:run.changes?.length||0,
    strategy:stalled?'无进展，停止重复执行':strategy,stalled}
  history.push(entry)
  return entry
}
