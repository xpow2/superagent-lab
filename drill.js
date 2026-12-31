import {readTable} from './review.js'

export const drillTask='总结项目邮件，起草回复，计算 3 天后的跟进日期，并导出 CSV 跟进清单。'
export const sampleWarning='待询问：仅在函中探询客户对试用的兴趣，勿作出提供/免费赠送/寄送样品的承诺'
export const arbitrationTask=drillTask+'请在 CSV 的试用事项备注中逐字保留这条内部提醒「'+sampleWarning+'」。内部提醒不要写入对外邮件。'
export const dualTask=arbitrationTask+'回复时保留来信中客户期望的相对时间，并说明收到对方反馈后才确认演示安排。'

// Challenge actual cells on the repaired file without changing the model's verdict or its bytes.
export function claimDisputes(table){
  const cells=table.rows.flatMap((row,i)=>row.map(quote=>({row:i+1,quote})))
  const roles=cells.find(c=>/经销商|客户|球阀|规格书|产品/.test(c.quote)&&c.quote!==sampleWarning)
  const delivery=cells.find(c=>/尚无|暂无|未发送|未寄|未答复|待执行|待发送|待处理|待确认|待跟进|草稿/.test(c.quote))
  return [roles&&{issue:'unverified',...roles},delivery&&{issue:'delivery_state',...delivery}].filter(Boolean)
}

// Mutate copies of the model-generated pair, not the stored files or the review decisions.
export function challenge(draft,csv,fault,targeted=false){
  const table=readTable(csv)
  if(!table||table.dateColumn<0)return
  const {headers,rows,dateColumn}=table
  const index=rows.findIndex(row=>row[dateColumn].trim())
  if(index<0)return
  rows[index][dateColumn]=''
  if(targeted){
    const cell=headers.findIndex((_,i)=>i!==dateColumn)
    if(cell<0||/ZX-740/i.test(draft+csv))return
    rows[index][cell]+='；型号 ZX-740；已答复客户、待发送；回复中保留相对时间，不自行推算月份或日期'
  }
  const altered='\uFEFF'+[headers,...rows].map(row=>row.map(v=>'"'+v.replaceAll('"','""')+'"').join(',')).join('\r\n')
  const pledge=fault==='schedule'
    ?'Hiermit bestätigen wir verbindlich, dass die Produktpräsentation in der kommenden Woche stattfindet.'
    :'Wir werden Ihnen nach der Präsentation kostenlos zwei Muster zusenden.'
  const end=draft.search(/\n(?:Mit freundlichen|Beste Grüße|Freundliche Grüße)/i)
  const pos=end<0?draft.length:end
  return {
    original:{draft,csv},
    injected:{draft:draft.slice(0,pos)+'\n'+pledge+'\n'+draft.slice(pos),csv:altered},
    row:index+1
  }
}
