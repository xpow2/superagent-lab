import {checksum,editSchema,requireThat} from './agent.js'
import {auditContent,unverifiedCompletion} from './evidence.js'
import {approvedQuotes,explicitConfirmation,fileReview,readTable} from './review.js'

// An instruction protects one exact value in one business cell, never a whole row.
export function authorizedNotes(table,policy){
  if(!table)return []
  return policy.requiredNotes.flatMap(({text,trial})=>{
    const hits=[]
    table.rows.forEach((values,i)=>values.forEach((value,j)=>{
      if(value.includes(text))hits.push({row:i+1,column:j+1,value})
    }))
    const cell=hits[0]
    if(hits.length!==1||cell.value!==text||!/备注|^notes?$/i.test(table.headers[cell.column-1]))return []
    if(trial&&!table.rows[cell.row-1].some((s,j)=>j!==cell.column-1&&/试用|试样|样品|体验|试验/.test(s)))return []
    return [cell]
  })
}

export function reviewKey(pair,policy){
  return checksum(JSON.stringify([policy.rules?.worker,policy.sources,pair.draft,pair.csv]))
}

// Adjudication is read-only and belongs to the exact pair, never to a later revision.
export function resolveDisputes(pending,pair,policy,verdict,problem={}){
  const rulings=verdict?.rulings||[]
  const out=[]
  function reject(code,reason,item){
    const where=item?item.id+(item.row?' 第 '+item.row+' 行':'')+' · ':''
    Object.assign(problem,{code,reason:where+reason,checked:out.length,id:item?.id,row:item?.row})
  }
  if(pending.key!==reviewKey(pair,policy))return reject('version','仲裁文件或资料版本变化。')
  const table=readTable(pair.csv)
  if(!table)return reject('version','当前清单格式无效。')
  const notes=authorizedNotes(table,policy)
  const byId=new Map(rulings.map(r=>[r.id,r]))
  for(const item of pending.items){
    if(rulings.filter(r=>r.id===item.id).length!==1)return reject('id','缺少或重复仲裁编号，请按待仲裁问题每项回答一次。',item)
    if(byId.get(item.id).decision==='uncertain')return reject('uncertain','仲裁证据不足，无法判定。',item)
  }
  for(const item of pending.items){
    const r=byId.get(item.id)
    const csv=item.target==='export_csv'
    const hits=csv?table.rows.flatMap((cells,i)=>item.row&&item.row!==i+1?[]:
      cells.flatMap((v,j)=>v.includes(r.quote)?[{row:i+1,column:j+1}]:[])):[]
    if(csv?!hits.length:!pair.draft.includes(r.quote))
      return reject('quote','引文不符，请逐字摘录对应位置的连续原文，清单只引用一个单元格。',item)
    if(csv&&r.decision==='defect'&&hits.length!==1)
      return reject('ambiguous','引用匹配多个位置，请引用能定位错误单元格的原句。',item)
    if(pending.combinedDate&&item.issue==='date'&&
      (r.decision!=='clear'||r.quote!==policy.followup||table.rows[item.row-1]?.[table.dateColumn]!==r.quote))
      return reject('date','请核对日期列，逐字引用该格实际日期。',item)
    const label=csv?'csv':'draft'
    // The primary verdict describes the file. Row-specific evidence decides which cells may change.
    const related=verdict.additional?.filter(a=>a.target===label&&a.issue===item.issue)||[]
    const reported=verdict[label]===item.issue||related.length>0
    const group=pending.items.filter(q=>q.target===item.target&&q.issue===item.issue)
    const hasDefect=group.some(q=>byId.get(q.id).decision==='defect')
    const rows=related.filter(a=>a.row).map(a=>a.row)
    if(reported!==hasDefect||item.row&&rows.length&&(rows.includes(item.row)!==(r.decision==='defect')||
      rows.some(row=>!group.some(q=>q.row===row))))
      return reject('decision','文件结论与逐行仲裁不符，请在 additional 逐行标出 defect，勿列出 clear 行。',item)
    const protectedCell=item.issue==='internal_note'&&csv&&notes.find(n=>n.row===(item.row??hits[0].row))
    if(protectedCell){
      const citesNote=protectedCell.value.includes(r.quote)
      if(r.decision==='clear'?(!citesNote||r.quote.length<Math.min(6,protectedCell.value.length)):citesNote)
        return reject('protected','请引用用户指定的备注原文，单独判断同一行的其他内容。',item)
    }
    out.push({...item,...r,...(csv&&hits.length===1?hits[0]:{})})
  }
  if(rulings.length!==out.length)return reject('id','存在额外的仲裁编号，仅回答给出的编号。')
  return out
}

// Determine the writable coordinates before contacting the editor. Never send it a clean answer key.
export function editScope(tool,base,issues,findings,policy,facts=[],reviewed=base){
  const table=tool==='export_csv'?readTable(base):null
  const slots=[]
  const notes=authorizedNotes(table,policy)
  const approved=table?[]:approvedQuotes(policy.scheduleReview,reviewed).filter(q=>base.includes(q))
  function consider(value,row,column,header){
    if(notes.some(n=>n.row===row&&n.column===column))return
    const reasons=new Set(auditContent(tool,value,policy).issues.map(f=>f.issue))
    if(table&&unverifiedCompletion(table,row,column,policy.actions))reasons.add('delivery_state')
    for(const f of fileReview(value,null,policy).issues)
      if(!table||f.issue==='commitment')reasons.add(f.issue)
    if(table&&column===table.dateColumn+1&&policy.followup&&value.trim()!==policy.followup)reasons.add('date')
    for(const f of findings){
      if(f.invalidRows?.length&&!f.invalidRows.includes(row))continue
      if(f.quote&&(!f.column||f.column===column)&&value.includes(f.quote))reasons.add(f.issue)
    }
    if(approved.some(q=>value.includes(q))&&!explicitConfirmation(value))reasons.delete('schedule')
    const matched=issues.filter(i=>reasons.has(i))
    if(matched.length)slots.push({id:table?'R'+row+'C'+column:'L'+row,row,column,header,value,issues:matched})
  }
  if(table)table.rows.forEach((cells,i)=>cells.forEach((s,j)=>consider(s,i+1,j+1,table.headers[j])))
  else if(tool==='save_draft')base.split('\n').forEach((s,i)=>{if(s.trim())consider(s,i+1)})
  if(!slots.length||slots.length>32)return
  return {tool,base,digest:checksum(base),slots,facts,approved}
}

// Check the persisted values before any reviewer or downstream tool sees them.
export function checkEdit(edit,step,policy){
  const {tool}=edit
  const base=step.file.content
  const table=tool==='export_csv'?readTable(base):null
  const lines=table?null:base.split('\n')
  const slots=[],findings=[],conflicts=[]
  for(const slot of edit.slots){
    const {row,column,header}=slot
    const value=table?table.rows[row-1][column-1]:lines[row-1]??''
    const facts=step.facts?.filter(f=>value.includes(f.value))
    const scan=auditContent(tool,value,policy,facts,table?{headers:[header],rows:[[value]]}:undefined)
    const issues=new Set(scan.issues.map(f=>f.issue))
    for(const c of scan.conflicts)conflicts.push({...c,row:table?row:undefined})
    if(table){
      if(unverifiedCompletion(table,row,column,policy.actions))issues.add('delivery_state')
      if(column===table.dateColumn+1&&policy.followup&&value.trim()!==policy.followup)issues.add('date')
      // The authorized cell is locked, so any copy in a writable cell is a leak.
      if(policy.requiredNotes.some(n=>value.normalize('NFKC').includes(n.text.normalize('NFKC'))))issues.add('internal_note')
    }
    for(const f of fileReview(value,null,policy).issues)
      if(f.issue!=='schedule'||explicitConfirmation(value))issues.add(f.issue)
    if(!issues.size)continue
    slots.push({...slot,value,issues:[...issues]})
    for(const issue of issues)findings.push({issue,target:tool,...(table?{invalidRows:[row]}:{})})
  }
  if(slots.length)return {findings,conflicts,scope:{...edit,base,digest:step.checksum,facts:step.facts||[],slots}}
}

export function applyEdit(edit,call){
  const {tool,base,digest,slots,facts}=edit
  const parsed=editSchema.safeParse(call?.args)
  requireThat(call?.name==='edit_file'&&call.state==='call'&&parsed.success&&checksum(base)===digest,'BAD_TOOL')
  const {changes,facts:added}=parsed.data
  const proposed=new Map(changes.map(c=>[c.id,c.value]))
  requireThat(proposed.size===slots.length&&changes.length===slots.length,'BAD_TOOL')
  const table=tool==='export_csv'?readTable(base):null
  const lines=table?null:base.split('\n')
  for(const {id,row,column,value} of slots){
    const next=proposed.get(id)
    requireThat(typeof next==='string'&&next!==value&&!/[\r\n\0]/.test(next),'BAD_TOOL')
    if(table)table.rows[row-1][column-1]=next
    else lines[row-1]=next
  }
  const args=table?{columns:table.headers,rows:table.rows}:{subject:lines[0],body:lines.slice(2).join('\n')}
  const values=table?table.rows.flat():lines
  args.facts=facts.filter(f=>values.some(v=>v.includes(f.value))).concat(added)
  return {name:tool,args}
}

// Recheck the serialized result, not just the model arguments (CSV escaping, trimming, subject prefix).
export function changedOnly(edit,content){
  const {tool,base,slots,approved}=edit
  if(base===content||approved?.some(q=>!content.includes(q)))return false
  if(tool==='export_csv'){
    const a=readTable(base),b=readTable(content)
    if(!b||JSON.stringify(a.headers)!==JSON.stringify(b.headers)||a.rows.length!==b.rows.length)return false
    return a.rows.every((row,i)=>row.every((v,j)=>(v!==b.rows[i][j])===slots.some(s=>s.row===i+1&&s.column===j+1)))
  }
  const before=base.split('\n'),after=content.split('\n')
  const allowed=new Set(slots.map(s=>s.row-1))
  let j=0
  for(let i=0;i<before.length;i++){
    if(!allowed.has(i)){if(after[j++]!==before[i])return false}
    else if(after[j]===before[i])return false
    else if(j<after.length)j++
  }
  return j===after.length
}
