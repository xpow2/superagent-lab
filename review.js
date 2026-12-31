import {checksum,instruction,hasDelivery,wrongReportDate,requireThat,reviewSchema,revisionReason,summaryRules,summarySchema} from './agent.js'
import {auditContent,count,warehouseCounts} from './evidence.js'

const demo=/演示|präsentation|vorführung|\bdemo(?:nstration)?\b/i
const scheduleReason=revisionReason({target:'save_draft',issue:'schedule'})
const timeReason=revisionReason({target:'save_draft',issue:'time_window'})
const nextWeek=/(?<!下)下(?:周|星期|礼拜)|\b(?:nächste[nr]?|kommende[nr]?) (?:Kalender)?Woche\b|\bnext week\b/i
const otherWeek=/下下周|下个?月|[两二三四2-4]周后|[一二三四五六七八九十\d]+月(?:上旬|中旬|下旬|底|末|第.{1,2}周)|\b(?:übernächste[nr]? Woche|in (?:zwei|drei|vier|\d+) Wochen|(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)woche|(?:Anfang|Mitte|Ende) (?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)|week after next|next month)\b/i
function changesWeek(text){
  return text.split(/[。！？.!?;\n；]+/).some(part=>demo.test(part)&&otherWeek.test(part))
}
// An explicit commitment always wins. A noun or a qualified clause needs context.
function confirmsDemo(text,clearance,explicitOnly=false){
  return text.split(/[，。！？.!?;\n；]+|,?\s+(?:aber|jedoch|but)\s+/i).some(part=>{
    if(/\b(?:steht fest|ist (?:bereits |verbindlich )?bestätigt|findet .{0,40}statt|stattfindet)\b/i.test(part)&&
      (demo.test(part)||/\bTermin\b/i.test(part))&&!/\b(?:ob|nicht|kein|falls)\b/i.test(part))return true
    if(/\b(?:könnten Sie|können Sie|bitte bestätigen|ob (?:die|unsere)|noch nicht bestätigt)\b/i.test(part))return false
    if(/\bTerminbestätigung (?:nehmen wir erst vor,?\s*(?:nachdem|wenn|sobald)|(?:erfolgt|erhalten Sie) erst nach)\b/i.test(part))return false
    const noun=/\b(?:Terminbestätigung|Bestätigung (?:unseres|des|Ihres) Termins)\b/i.test(part)
    const qualified=/\b(?:vorbehaltlich|würden|könnten|nachdem|sofern|falls|wenn|sobald)\b/i.test(part)||/^\s*erst (?:dann|danach)\b/i.test(part)
    if(/\bwir bestätigen (?:die|unsere) (?:Produkt)?(?:Präsentation|Vorführung)\s*(?:und |,\s*(?:die|wir|sie)\b)/i.test(part))return true
    if((noun||qualified)&&!/\b(?:verbindlich|hiermit|bereits|bestätigt)\b/i.test(part)&&
      (explicitOnly||clearance?.some(q=>q.includes(part.trim().replace(/^(?:主题：|Betreff: )/,'')))))return false
    if(noun)return true
    if(!demo.test(part))return false
    // Bind the condition to the confirmation verb, not a later action about documents.
    if(/^(?:\s*erst nach (?:Ihrer|Ihrem|Erhalt|Eingang).{0,40}\bbestätigen wir\b|\s*(?:sobald|wenn|falls|sofern).{0,85},\s*bestätigen wir\b)/i.test(part))return false
    part=part.replace(/\b(?:wir bestätigen|bestätigen wir) (?:Ihnen )?(?:gerne? )?(?:die|unsere) (?:Produkt)?(?:Präsentation|Vorführung)\s*(?:erst\s+nach\s+(?:Ihrer|Ihrem|Erhalt|Eingang)|(?:erst\s*)?,?\s*(?:wenn|sobald|falls|sofern)\b)/gi,'')
    const claim=part.replace(/(?:请|希望|待|尚未|暂未|未|尚需|有待|需要|拟|能否|是否)(?:双方)?确认|确认收到/g,'')
    if(/确认(?:将)?(?:于|在)?下周(?:举行|安排|开展|进行)(?:一次)?(?:产品)?演示/.test(claim))return true
    return /(?:已经|已|双方|我方|我们)(?:确认|敲定|约定).{0,18}演示|演示.{0,10}(?:已(?:经)?(?:确认|敲定|确定|约定|安排)|定于|确定于)|演示将(?:于|在).{0,12}(?:举行|进行)/.test(claim)||
      /(?:Präsentation|Vorführung).{0,50}(?:\bfindet\b.{0,35}\bstatt\b|\bstattfindet\b|\bist (?:bereits )?bestätigt\b)|\bTermin\b.{0,50}\bsteht fest\b/i.test(part)||
      /\b(?:wir bestätigen|bestätigen wir) (?:Ihnen )?(?:gerne? )?(?:die|unsere) (?:Produkt)?(?:Präsentation|Vorführung)\b/i.test(part)||
      /\b(?:demo(?:nstration)? (?:has been |is )(?:confirmed|booked|scheduled)|we (?:have )?confirmed (?:the |our )?demo)\b/i.test(part)
  })
}

export const explicitConfirmation=content=>confirmsDemo(content,undefined,true)

// An outbound action needs a tool receipt. This workspace can only create local files.
export function actionReceipts(steps){
  const done=name=>steps.some(s=>s.tool===name&&s.result&&hasDelivery(s))
  return {draftSaved:done('save_draft'),csvSaved:done('export_csv'),dateCalculated:done('followup_date'),sent:false,reminderSet:false}
}

// Derive requirements from the instruction and the authorized read result, never the model's plan.
export function reviewPolicy(project,title,steps,run={}){
  const request=instruction(title)
  const mail=steps.filter(s=>s.tool==='read_mail'&&s.result).map(s=>s.result).join('\n')
  // Language and permissions come from the instruction, never from quoted mail.
  const languageHint=request.split(/[，,。；;\n]/).find(part=>
    /德语|德文|英语|英文|中文|汉语|法语|法文|日语|日文|西班牙语|意大利语|双语|\bin (?:German|English|Chinese|French|Japanese)\b|auf Deutsch/i.test(part)&&
    (/回复|回信|草稿|邮件|函件|写信|正文|reply|draft/i.test(part)||!/总结|摘要|汇总|清单|表格|csv/i.test(part)))
  const german=languageHint?/德语|德文|in German|auf Deutsch/i.test(languageHint):/德国|德语区|\bGermany\b|\bDeutschland\b/i.test(project.name)
  const english=languageHint?/英语|英文|in English/i.test(languageHint):/英国|美国|\b(?:UK|USA|United Kingdom)\b/i.test(project.name)
  const language=german?'德语':english?'英语':languageHint?.match(/中文|汉语|法语|法文|日语|日文|西班牙语|意大利语|双语|Chinese|French|Japanese/i)?.[0]
  const provideSpecs=/(?:希望|需要|想要|请|要求).{0,20}(?:收到|获取|提供|发给).{0,16}(?:规格书|数据表|技术资料)/.test(mail)
  // Scope and customer requests describe needs. Only a direct instruction authorizes a promise.
  const sampleAllowed=request.split(/[，,。;；\n]/).some(part=>
    !/不|没|未|无权|禁止|是否|能否|待批|如果|不得|don.t|may not|do not/i.test(part)&&
    /^(?:我(?:方)?(?:同意|批准|授权)|明确授权|已获批准|请(?:在.{0,8}中)?(?:明确)?承诺).{0,16}(?:提供|寄送|发送|寄出|赠送).{0,10}样品|^i (?:approve|authori[sz]e) (?:sending|providing) (?:the )?samples\b/i.test(part.trim()))
  const dates=steps.filter(s=>s.tool==='followup_date'&&s.result)
  const day=dates.length===1?dates[0].result.slice(0,10):undefined
  const followup=day&&/跟进\s*(?:CSV\s*)?(?:清单|表)|follow[- ]?up (?:list|sheet)/i.test(request)?day:undefined
  const requested=mail.split('\n').some(line=>demo.test(line)&&/希望|想要|有意|计划|拟于|能否|可否|待确认|尚未|想安排|möchten|würden gern|would like|plan to|could we/i.test(line))
  const confirmed=request.split(/[，。；\n]/).some(part=>!/(?:不要|禁止|请勿|不得|不能|尚未|并未)/.test(part)&&explicitConfirmation(part))
  const demoPending=requested&&!confirmed&&!explicitConfirmation(mail)
  const demoNextWeek=demoPending&&mail.split('\n').some(line=>demo.test(line)&&nextWeek.test(line))&&
    !/(?:改到|改在|改为|改至|推迟到|提前到|另约)/.test(request)
  const sources={mail:mail.replace(/^(?:本单补充的邮件摘录|输入内容摘录|样例邮件摘要)\n/,''),project:project.name,goal:project.goal,task:request,supplement:run.supplement?.text}
  const scope=Object.values(sources).join('\n')
  const samples=/样品|样件|样阀|寄样|供样|\bsamples?\b|\bMuster\b/i.test(scope)
  const trial=/免费试用|试用期|开通试用|free trial|trial access|软件试用|测试账号/i.test(scope)||
    /SaaS|软件|平台|系统/i.test(scope)&&/试用|\btrial\b/i.test(scope)
  const trialAllowed=request.split(/[。；;，,\n]/).some(part=>
    !/不|没|未|禁止|如果|是否|能否|待批|[?？]|\b(?:not|if|unless)\b/i.test(part)&&
    /^(?:我方?|本人|明确)(?:已)?(?:同意|批准|授权).{0,10}(?:提供|开通|承诺).{0,12}免费试用|^I (?:approve|authori[sz]e) (?:a |the )?(?:\d+[- ]day )?free trial\b/i.test(part.trim()))
  const rules={worker:project.worker,language,samples,trial,trialAllowed,
    sampleAllowed,demoPending,demoNextWeek,provideSpecs,followup}
  const actions=actionReceipts(steps)
  const feedback=(run.repairs||[]).flatMap(r=>r.reason.split(/[。\n]/)).map(s=>s.normalize('NFKC').trim()).filter(s=>s.length>=10)
  const internalNotes=Array.from(request.matchAll(/内部(?:提醒|备注|提示)[：:\s]*[「“"]([^」”"]+)[」”"]/g),m=>m[1].normalize('NFKC'))
  // Only a literal, positive instruction before any quoted mail can protect a CSV note.
  const requiredNotes=[]
  for(const clause of request.split(/[。\n]/)){
    const m=clause.match(/(?:CSV|清单|表格)([^。]{0,22}?)备注.{0,8}?(?:逐字|原样)保留.{0,10}?内部(?:提醒|备注|提示)[：:\s]*[「“"]([^」”"]+)[」”"]/i)
    if(m&&!/不要|不必|禁止|无需|不得|切勿/.test(clause.slice(0,m.index+m[0].indexOf(m[2]))))
      requiredNotes.push({text:m[2],trial:m[1].includes('试用')})
  }
  return {rules,actions,german,provideSpecs,sampleAllowed,followup,demoPending,demoNextWeek,sources,feedback,internalNotes,requiredNotes}
}

const appointment=/termin|zeitfenster|zeitpunkt|präsentation|vorführung|\bdemo(?:nstration)?\b|appointment|meeting|演示|时间|时段|预约/i
const confirmation=/bestätig|confirm|确认|敲定/i
const reply=/rückmeldung|antwort|zustimmung|freigabe|rückäußerung|zeitfenster|terminvorschl|reply|response|feedback|approval|回复|反馈|同意|答复/i
const afterReply=/erst nach|nach (?:eingang|erhalt|ihrer)|sobald|wenn|nachdem|vorbehaltlich|sofern|only (?:after|once)|\b(?:after|once|upon)\b|(?:收到|得到|待).{0,20}(?:后|再|才)/i
const thenOnly=/erst dann|erst danach|only then|届时才|之后才|再予确认/i
const proposal=/vorschl|zeitfenster|steht noch aus|noch nicht bestätigt|anfrag|pass(?:en|t) ihnen|propos|pending|suggest|待确认|建议|征询|尚未确认/i

// A decision can rely only on exact draft excerpts, never on the reviewer's explanation.
export function scheduleEvidence(text,{status,window,quote,related=[]},policy){
  const evidence=[]
  const add=(value,origin)=>{
    const offset=text.indexOf(value)
    if(offset<0)return false
    if(!evidence.some(e=>e.quote===value))evidence.push({quote:value,offset,origin})
    return true
  }
  const retry=(problem,diagnosis='evidence')=>({diagnosis,problem,evidence})
  const business=issue=>({diagnosis:'business',issue,evidence})
  if(status==='unclear')return {diagnosis:'uncertain',evidence}
  if(![quote,...related].every(value=>add(value,'model')))
    return retry('语义仲裁引文不符，请从当前草稿逐字摘录 quote 和 related。')
  if(explicitConfirmation(text))return business('schedule')
  if(policy.demoNextWeek&&(changesWeek(text)||!nextWeek.test(text)))return business('time_window')

  const sentences=[...text.matchAll(/[^\n。！？.!?；;]+[。！？.!?；;]*/g)].map(m=>m[0].trim()).filter(Boolean)
  // A keyword within a sentence cannot stand in for the sentence's condition or negation.
  const cited=s=>{
    const clause=s.replace(/^(?:主题：|Betreff: )/,'').replace(/[。！？.!?；;]+$/,'')
    return clause&&evidence.some(e=>e.quote.includes(clause))
  }
  const asks=s=>appointment.test(s)&&proposal.test(s)
  const waitsForReply=s=>confirmation.test(s)&&afterReply.test(s)&&reply.test(s)&&
    !/(?:unterlagen|datenblatt|documents?|资料|规格书).{0,35}(?:sobald|nachdem|once|after|收到)/i.test(s)
  const conditional=s=>appointment.test(s)&&waitsForReply(s)
  const paired=(a,b)=>reply.test(a)&&thenOnly.test(b)&&appointment.test(b)&&confirmation.test(b)||
    asks(a)&&waitsForReply(b)&&/^(?:die (?:endgültige )?bestätigung erfolgt|wir bestätigen (?:dies |ihn )?erst nach|we (?:will )?confirm it |收到.{0,12}后再确认)/i.test(b)
  const adjacent=(a,b)=>{
    const start=text.indexOf(a)+a.length,end=text.indexOf(b)
    return end>=start&&/^[ \t]*(?:\r?\n[ \t]*)?$/.test(text.slice(start,end))&&
      text.indexOf(a)===text.lastIndexOf(a)&&text.indexOf(b)===text.lastIndexOf(b)
  }
  // Only expand a directly cited sentence, never chain across unrelated paragraphs.
  const anchors=new Set(sentences.filter(cited))
  let hasCondition=sentences.some(conditional)
  let hasEvidence=[...anchors].some(conditional)
  for(let i=1;i<sentences.length;i++){
    const a=sentences[i-1],b=sentences[i]
    if(!(asks(a)&&conditional(b)||paired(a,b))||!adjacent(a,b))continue
    hasCondition=true
    if(status!=='conditional'||!anchors.has(a)&&!anchors.has(b))continue
    hasEvidence=true
    if(!anchors.has(a))add(a,'context')
    if(!anchors.has(b))add(b,'context')
  }
  const support=sentences.filter(cited)
  if(status==='conditional'&&!hasEvidence)
    return retry('语义仲裁缺少确认条件。请引用收到客户反馈后才确认的原句，关联句放在 related，不能只引用征询时间的句子。')
  if(status==='proposal'&&!support.some(asks))
    return retry('请引用明确提出时间建议、询问时段或说明尚待确认的原句。')
  if(status==='confirmed'){
    if(hasCondition||!support.some(s=>confirmsDemo(s)&&!asks(s)))
      return retry('已确认的判定与草稿证据不符，请核实条件和提议，逐字引用实际确认的句子。','rule_conflict')
    return business('schedule')
  }
  if(policy.demoNextWeek){
    const timed=s=>nextWeek.test(s)&&(appointment.test(s)||/wann|passen|zeitfenster|available|方便/i.test(s))
    const timing=support.find(timed)||sentences.find(timed)
    if(!timing||window!=='next_week')return retry('时间判断与原文不一致，请检查演示时间，引用保留下周意向的原句。','rule_conflict')
    if(!cited(timing))add(timing,'window')
  }
  if(status==='proposal'&&hasCondition)
    return retry('草稿中另有确认条件，请区分提议和附条件确认并补齐证据。','rule_conflict')
  return {diagnosis:'supported',evidence}
}

export function approvedQuotes(prior,content){
  if(!prior?.matched||prior.digest!==checksum(content))return []
  return (prior.evidence??[{quote:prior.quote}]).filter(e=>e.origin!=='window'&&
    (e.offset===undefined?content.includes(e.quote):content.startsWith(e.quote,e.offset)))
    .flatMap(e=>e.quote.split(/\r?\n/).map(s=>s.trim()).filter(Boolean))
}

function draftConfirmed(content,policy){
  return policy.demoPending&&confirmsDemo(content,approvedQuotes(policy.scheduleReview,content))
}

export function checkDraft(content,policy){
  return draftIssues(content,policy).map(i=>i.reason).join(' ')
}
function draftIssues(content,policy){
  const [subject,...lines]=content.replace(/^(?:主题：|Betreff: |Subject: )/,'').split('\n')
  const body=lines.join('\n')
  const issues=[]
  if(draftConfirmed(content,policy))issues.push({issue:'schedule',reason:scheduleReason})
  if(policy.german){
    const signal=/\b(?:sie|ihnen|ihre[nrms]?|wir|unser[e]?|vielen|dank|gerne?|willkommen|freundlichen|guten|geehrte[nr]?|bitte|für|der|die|das|und)\b/i
    if(/\p{Script=Han}/u.test(subject+body)||!/[a-zäöüß]/i.test(subject)||!signal.test(body)||
      /\b(?:product demonstration|request for|your request|delivery of)\b/i.test(subject))
      issues.push({issue:'language',reason:'请用德语撰写收件人可直接阅读的邮件主题和正文，署名也用德语占位符。'})
  }
  if(policy.rules?.language==='英语'&&(!/[a-z]/i.test(subject)||!/[a-z]{2,}/i.test(body)||/\p{Script=Han}/u.test(subject+body)))
    issues.push({issue:'language',reason:'请用英文撰写邮件主题和正文，缺失的署名用英文占位符。'})
  if(policy.provideSpecs){
    const reversed=/(?:索取|请求|请提供).{0,15}(?:规格书|数据表)|(?:规格书|数据表).{0,6}(?:索取|申请)|(?:bitte um|anfrage nach|anforderung\b|zusendung erbeten|request for).{0,48}(?:datenbl|spezifikation|unterlagen|specification|datasheet)|(?:datenbl|spezifikation|unterlagen).{0,40}(?:anfordern|erbeten|angefordert)/i
    const asksRecipient=/(?:请贵司|请您|请向我方).{0,8}(?:提供|发送).{0,10}(?:规格书|数据表)|(?:schicken|senden|übermitteln|stellen)\s+sie\s+(?:uns|mir).{0,50}(?:datenbl|spezifikation|unterlagen)/i
    if(reversed.test(subject)||asksRecipient.test(body))
      issues.push({issue:'responsibility',reason:'客户希望收到规格书。请在主题和正文写清由我方提前提供，避免把索取规格书写成我方的要求。'})
  }
  if(policy.demoNextWeek&&(changesWeek(content)||(!issues.length&&!nextWeek.test(content))))
    issues.push({issue:'time_window',reason:timeReason})
  return issues
}

// Parse the exporter's all-quoted dialect, preserving multiline values and escaped quotes.
export function readTable(content){
  const csv=content.replace(/^\uFEFF/,'')
  const cell=/"((?:[^"]|"")*)"(,|\r\n|$)/y
  const table=[[]]
  while(cell.lastIndex<csv.length){
    const match=cell.exec(csv)
    if(!match||match[2]&&cell.lastIndex===csv.length)return null
    table.at(-1).push(match[1].replaceAll('""','"'))
    if(match[2]==='\r\n')table.push([])
  }
  const [headers,...rows]=table
  if(!rows.length||!rows.every(row=>row.length===headers.length))return null
  const dateColumns=headers.flatMap((h,i)=>/^(?:(?:下次|建议|计划|预计|下次建议)?跟进(?:时间|日|日期)|日期|(?:next )?follow[- ]?up date|date|datum|wiedervorlage|nachfassdatum)(?:[（(].*?[）)])?$/i.test(h.replaceAll('　',' ').trim())?[i]:[])
  return {headers,rows,dateColumn:dateColumns.length===1?dateColumns[0]:-1}
}
export function csvFacts(content){
  const table=readTable(content)
  return table?{rows:table.rows.length,columns:table.headers.length}:null
}

// A prohibition applies only to the stated action, never to a promise in another clause.
const prohibitedOffer=/(?:勿|不要|不得|严禁|禁止|不可|不应|不允许|不可以|无需|不必)(?:向(?:客户|对方|经销商)|擅自|直接|主动|作出|做出|承诺|保证|安排|免费){0,5}(?:(?:提供|赠送|寄送|发送|寄出|交付|免费送)(?:[、/／]|或|和|及)?(?:免费)?){0,4}(?:样品|样件|样阀|寄样|供样)(?:的?承诺)?/g
export function promisesSamples(text){
  return text.replace(prohibitedOffer,'').split(/[，。！？.!?;\n；]+|,(?=\s*(?:我方|我们|将|会))|但(?:是)?|然而|不过|\b(?:aber|but|however)\b/i).some(part=>{
    if(!/(?:样品|样件|样阀|寄样|Muster|Prob[eé]n?\b|\bsamples?\b)/i.test(part))return false
    if(/(?:不会|不涉及|并不|不予|不再|没有)(?:免费|主动|直接|安排|承诺|向您){0,3}(?:寄送|提供|赠送|发送|寄出|交付|寄样)/.test(part))return false
    if(/(?:暂不|不能|不承诺|未承诺|未批准|待审批|需审批|待确认|是否可以|能否|可否|待内部确认|另行确认|未经批准|尚未|不保证|没有承诺|未作出承诺)|\b(?:nicht|kein[e]?|vorbehaltlich|prüfen|erst nach|abhängig|subject to|pending approval|cannot|will not|whether)\b/i.test(part))return false
    return /(?:提供|赠送|发送|安排寄送|寄出|寄送|交付|免费送).{0,18}(?:样品|样件|样阀)|(?:样品|样件).{0,15}(?:将寄|会寄|将提供|免费寄)|安排寄样|承诺寄样/i.test(part)||
      /\bwir\b.{0,80}\b(?:stellen|liefern|schicken|senden|übersenden|versenden|bieten|überlassen|zustellen|garantieren)\b|\bsie\s+(?:erhalten|bekommen)\b|(?:Muster|Proben).{0,70}(?:zur Verfügung|bereitstellen|zuschicken|zusenden|versenden|liefern|versandt|geliefert|kostenlos)/i.test(part)||
      /\bwe(?:'ll| will| shall| are going to| can)?\s+(?:send|supply|provide|ship|deliver|offer)\b|\byou (?:will|'ll) receive\b|\bsamples? will be (?:sent|provided|shipped)\b/i.test(part)
  })
}

function promisesTrial(text){
  return text.split(/[。！？.!?；;\n]|但(?:是)?|然而|\b(?:but|however|aber)\b/i).some(s=>{
    if(!/免费试用|free trial|kostenlose.{0,2} Testphase/i.test(s))return false
    if(/(?:未获|未经|不得|不能|不可|不会|不承诺|未承诺|尚未获批|能否|是否|可否|待审批|尚未确认|如获批准)|\b(?:not|cannot|can't|whether|subject to|pending approval|if approved|nicht)\b/i.test(s))return false
    return /(?:我方|我们|将|承诺|同意|批准|保证|可以).{0,12}(?:开通|提供|给予|安排|批准).{0,14}免费试用|免费试用.{0,8}(?:已获批|已确认|将开通|已开通|已批准)|\b(?:we (?:will |shall |can |have )?|we'll )(?:grant|activate|offer|provide|approve|confirm|approved|activated|arrange)\b.{0,48}\bfree trial\b|\bwe (?:are (?:happy|pleased|delighted) to|would like to) offer\b.{0,40}free trial\b|\byou (?:will receive|can start|will get|have been granted)\b.{0,32}\bfree trial\b|free trial (?:is |has been |will be )?(?:approved|confirmed|activated|granted|provided|starts)\b/i.test(s)
  })
}

export function unauthorizedOffer(text,policy){
  return !policy.sampleAllowed&&promisesSamples(text)||!policy.rules?.trialAllowed&&promisesTrial(text)
}

// These findings are computed without looking at the reviewer verdict or test flags.
export function businessIssues(draft,csv,policy){
  return fileReview(draft,csv,policy).issues
}
export function fileReview(draft,csv,policy){
  const issues=[]
  let dates
  if(draft&&draftConfirmed(draft,policy))issues.push({target:'save_draft',issue:'schedule'})
  if(policy.demoNextWeek&&draft&&changesWeek(draft))issues.push({target:'save_draft',issue:'time_window'})
  if(draft&&unauthorizedOffer(draft,policy))
    issues.push({target:'save_draft',issue:'commitment'})
  if(csv){
    const table=readTable(csv)
    if(!table)return {issues:[...issues,{target:'export_csv',issue:'omission'}]}
    const {headers,rows,dateColumn}=table
    if(policy.demoPending){
      const status=headers.findIndex(h=>/^(?:当前)?状态$|^status$/i.test(h.trim()))
      const invalidRows=rows.flatMap((row,i)=>{
        const confirmed=/^(?:已确认|已确定|已敲定|confirmed|bestätigt)$/i.test(row[status]?.trim())
        return row.some(explicitConfirmation)||confirmed&&row.some(v=>demo.test(v))?[i+1]:[]
      })
      if(invalidRows.length)issues.push({target:'export_csv',issue:'schedule',invalidRows})
      if(policy.demoNextWeek){
        const shifted=rows.flatMap((row,i)=>changesWeek(row.join(' '))?[i+1]:[])
        if(shifted.length)issues.push({target:'export_csv',issue:'time_window',invalidRows:shifted})
      }
    }
    const offers=rows.flatMap((row,i)=>row.some(value=>unauthorizedOffer(value,policy))?[i+1]:[])
    if(offers.length)issues.push({target:'export_csv',issue:'commitment',invalidRows:offers})
    if(policy.followup){
      const expected=policy.followup
      const values=rows.map(row=>row[dateColumn]?.trim()??'')
      const invalidRows=values.flatMap((value,i)=>value===expected?[]:[i+1])
      const assessment={
        rule_id:'followup_date',matched:!invalidRows.length,
        reason:dateColumn<0?'未找到唯一的跟进日期列':invalidRows.length?
          '第 '+invalidRows.join('、')+' 行跟进日期与 '+expected+' 不符':values.length+' 行跟进日期均为 '+expected
      }
      dates={...assessment,expected,values:values.map(v=>v.slice(0,64)),digest:checksum(csv)}
      if(invalidRows.length)issues.push({target:'export_csv',issue:'date',invalidRows})
    }
  }
  return {issues,dates}
}

export function inspectFiles(steps,policy,reviewFacts=[]){
  const checks={evidence:[]}
  for(const step of steps){
    if(!step.result)continue
    if(!hasDelivery(step))return {step,issues:['artifact'],reason:'附件缺失或内容已变更，请重新生成。'}
    if(!['save_draft','export_csv'].includes(step.tool))continue
    const table=step.tool==='export_csv'?readTable(step.file.content):undefined
    if(table===null)return {step,issues:['structure'],reason:'CSV 表头或各行列数不一致，请重新生成。'}
    const mismatch=inconsistentDetail(step.file.content,policy,checks.evidence,step.tool)
    if(mismatch)return {step,issues:[mismatch.issue],reason:mismatch.reason}
    const additional=reviewFacts.filter(f=>f.target===(table?'csv':'draft'))
    const {issues,evidence,conflicts,questions}=auditContent(step.tool,step.file.content,policy,[...(step.facts??[]),...additional],table)
    if(issues.length)return {step,issues:issues.map(i=>i.issue),findings:issues,conflicts,
      reason:issues.map(({target,issue})=>revisionReason({target,issue},policy)).join(' ')}
    if(questions)(checks.disputes??=[]).push({tool:step.tool,questions})
    checks.evidence.push(...evidence)
    if(step.tool==='save_draft'){
      const problems=draftIssues(step.file.content,policy)
      if(problems.length)return {step,issues:problems.map(p=>p.issue),reason:problems.map(p=>p.reason).join(' ')}
      checks.draft={german:policy.german,provideSpecs:policy.provideSpecs}
    }
    if(table)checks.csv={rows:table.rows.length,columns:table.headers.length}
  }
  return {checks}
}

export function checkSummary(run,summary,csv){
  return summaryProblem(run,summary,csv)?.reason
}
const weekdays=[
  /(?:周|星期|礼拜)一|\b(?:Monday|Montag)\b/i,/(?:周|星期|礼拜)二|\b(?:Tuesday|Dienstag)\b/i,
  /(?:周|星期|礼拜)三|\b(?:Wednesday|Mittwoch)\b/i,/(?:周|星期|礼拜)四|\b(?:Thursday|Donnerstag)\b/i,
  /(?:周|星期|礼拜)五|\b(?:Friday|Freitag)\b/i,/(?:周|星期|礼拜)六|\b(?:Saturday|Samstag)\b/i,
  /(?:周|星期|礼拜)(?:日(?!程|期)|天(?!气))|\b(?:Sunday|Sonntag)\b/i
]
function details(text){
  const values=new Map()
  function add(k,v){
    if(!values.has(k))values.set(k,new Set())
    values.get(k).add(v)
  }
  for(const [day,re] of weekdays.entries())if(re.test(text))add('weekday',day)
  for(const [,days] of text.matchAll(/(\d{1,4})\s*(?:天(?:的)?\s*免费试用|[- ‑]day\s+free trial|[- ]tägige[nrs]?\s+kostenlose[nrs]?\s+Testphase)/gi))add('trial',Number(days))
  for(const {value} of warehouseCounts(text))add('warehouse',value)
  return values
}

// A prohibition controls our actions. Only an explicit source can establish
// an external decision. Never use a generated summary or project goal as proof.
const rejected=/(?:未获(?:得)?批(?:准)?|未被批准|未通过审批|审批(?:未通过|被拒)|(?:已|被)(?:拒绝|驳回|否决)|\b(?:not (?:yet )?approved|(?:been |was |is )(?:rejected|declined|denied))\b)/i
const speculative=/(?:可能|推测|预计|假设|如果|倘若|若|尚需|建议|计划|拟向|待核实|是否|未确认|不代表|并非|不能认定|不得声称|未声称|没有证据|无法确认|假如|\b(?:if|whether|may|might|cannot confirm|no evidence)\b)/i
const openStatus=/(?:未知|不明|尚不清楚|待确认|待审批|未提供审批结果|暂无审批结果|未见审批结果|待商议|待核实|\b(?:unknown|pending|to be confirmed)\b)/i
const topics=[
  ['试用',/试用|\btrial\b/i],['寄样',/样品|寄样|\bsamples?\b/i],['采购',/采购|购买|\bpurchase\b/i],
  ['演示',/演示|\bdemo(?:nstration)?\b/i],['申请',/申请|审批|\bapplication\b/i]
]
function businessDetail(text,policy,evidence,target){
  const sources=['task','supplement','mail','memory'].flatMap(source=>
    (policy.sources?.[source]||'').split(/[。\n；;!?！？]/).map(quote=>({source,quote})))
  for(const part of text.split(/[。；;，,\n!?！？]|\.\s+|但是|然而|不过|但|\bbut\b/i)){
    const topic=topics.find(([,re])=>re.test(part))
    if(!topic)continue
    const [value,re]=topic
    const status=openStatus.test(part)?'unknown':speculative.test(part)?'inference':'fact'
    const negative=rejected.test(part)
    const attributed=/(?:客户|对方|来信).{0,14}(?:申请|询问|请求|需要|希望|提出|计划|要求|有意|想要)|(?:客户|对方)(?:的)?(?:意向|需求)/.test(part)
    if(!negative&&!attributed&&status==='fact')continue
    const proof=sources.find(({source,quote})=>re.test(quote)&&
      (negative?rejected.test(quote)&&!speculative.test(quote)&&!openStatus.test(quote):
        (source==='mail'||/(?:客户|对方|来信).{0,18}(?:申请|询问|请求|需要|希望|提出|计划|要求|意向|想要)/.test(quote))&&
        !/(?:不承诺|不得承诺|未经授权|不确认|禁止|未提出|没有申请)/.test(quote)))
    if(status==='fact'&&!proof)return {issue:'contradiction',reason:negative?
      '原始资料未证实'+value+'被拒或未获批准。只报告本单实际动作，审批结果未知时省略或标为待确认。':
      '原始资料未证实客户提出'+value+'需求。勿把项目目标或操作禁令写成客户意向。'}
    const quote=proof?.quote.trim().slice(0,160)
    evidence?.push({target,kind:'business',value,status,...(status==='fact'?{source:proof.source,quote,offset:policy.sources[proof.source].indexOf(quote)}:{})})
  }
}

function inconsistentDetail(text,policy,evidence,target){
  const unsupported=businessDetail(text,policy,evidence,target)
  if(unsupported)return unsupported
  if(!policy.sources?.mail&&!policy.sources?.supplement)return
  const original=[policy.sources.mail,policy.sources.supplement,policy.sources.task].filter(Boolean).join('\n')
  const actual=details(text),expected=details(original)
  for(const [kind,values] of actual){
    if(kind==='weekday'&&!policy.demoPending)continue
    if([...values].some(v=>!expected.get(kind)?.has(v))){
      if(kind==='weekday')return {issue:'time_window',reason:'原始资料不支持指定的星期或时间范围，只保留客户给出的时间意向。'}
      return {issue:'contradiction',reason:'请逐字核对来信中的'+(kind==='trial'?'试用天数':'仓库数量')+'，不能新增或改动数量。'}
    }
  }
}

export function summaryProblem(run,summary,csv,policy,evidence,reviewFacts=[],disputes,anchors=[]){
  if(policy?.sources){
    const mismatch=inconsistentDetail(summary,policy,evidence,'summary')
    if(mismatch)return mismatch
    const audit=auditContent('summary',summary,disputes?{...policy,summaryArbitration:true}:policy,reviewFacts.filter(f=>f.target==='summary'))
    if(disputes&&audit.questions){
      for(const q of audit.questions){
        disputes.push(q.issue)
        if(q.anchor&&!anchors.some(a=>a.term===q.term))anchors.push({term:q.term,...q.anchor})
      }
    }
    const issue=audit.issues[0]?.issue
    if(issue)return {issue,conflicts:audit.conflicts,reason:revisionReason({target:'save_draft',issue},policy)}
    evidence?.push(...audit.evidence)
  }
  if(policy?.demoNextWeek&&changesWeek(summary))return {issue:'time_window',reason:timeReason}
  if(policy?.demoPending&&explicitConfirmation(summary))return {issue:'schedule',reason:scheduleReason}
  if(wrongReportDate(run,summary))return {issue:'date',reason:'汇总中的跟进日期与工具结果不符，请以计算结果为准。'}
  if(!csv)return
  const message={issue:'counts',reason:'CSV 实际有 '+csv.rows+' 行数据、'+csv.columns+' 列，数据行不含表头。请按文件重新汇总。'}
  const plain=summary.replace(/[*_`]/g,'').replace(/(?:表头|标题行)\s*(?:为|共|有|占|[:：])?\s*(?:1|一)\s*行/g,'表头')
  for(const match of plain.matchAll(/(第\s*)?(\d+|[零一二两三四五六七八九十]+)\s*(?:个|类)?\s*(列|字段|行(?!业|动|程)|条记录|条数据|columns?|fields?|rows?)/gi)){
    const [,ordinal,n,unit]=match
    const before=plain.slice(Math.max(0,match.index-30),match.index)
    const request=/(?:要求(?:的)?|是否符合|目标是|期望)[“「"]?(?:清单|报表|表格)?(?:仅|只)?(?:包含|导出|保留|含|生成)(?:(?!实测|实际|现有|已生成|已经)[\p{L}\d]){0,10}$/u.test(before)
    const proposal=/(?:是否(?:需|要)?|建议|拟)(?:合并为|拆分为|按|改为)$/.test(before)
    if(ordinal||request||proposal)continue
    if(count(n)!==(/列|字段|column|field/i.test(unit)?csv.columns:csv.rows))return message
  }
  for(const [,key,n] of plain.matchAll(/(列数|字段数|行数|数据行数)\s*[为是：:]\s*(\d+|[零一二两三四五六七八九十]+)/g)){
    if(count(n)!==(key.includes('行')?csv.rows:csv.columns))return message
  }
}

// Bind the adjudication to the exact candidate, inputs, actual files and tool receipts.
export function summarySnapshot(run,policy,text){
  const {sent,reminderSet,draftSaved,csvSaved}=policy.actions
  const results=tool=>run.steps.filter(s=>s.tool===tool&&s.result).map(s=>s.file?.content??s.result).join('\n')||undefined
  const sources={...policy.sources,draft:results('save_draft'),csv:results('export_csv'),
    receipts:[draftSaved?'草稿已保存':'无草稿',csvSaved?'清单已保存':'无清单',sent?'邮件已发送':'邮件未发送',
      reminderSet?'提醒已设置':'未设置提醒','未寄送资料','未提交审批','无审批结果',results('followup_date')].filter(Boolean).join('，')}
  const digest=checksum(JSON.stringify([policy.rules,text,sources]))
  return {digest,sources}
}

export function summaryVerdict(args,text,sources,recheck,anchor){
  const parsed=summarySchema.safeParse(args)
  if(!parsed.success)return {problem:'请按工具格式完整填写三条规则，使用规定的来源和结论。'}
  const {assessments}=parsed.data
  for(const id of summaryRules){
    const a=assessments.find(r=>r.rule_id===id)
    if(!a)return {problem:'请为 '+id+' 和其他规则各提供唯一一项判定。'}
    if(!text.includes(a.quote))return {problem:id+' 的 quote 须逐字摘录当前汇总中的连续短语。'}
    const required=recheck?.find(q=>q.rule_id===id)
    if(required&&a.quote!==required.quote)return {problem:id+' 请原样复核 recheck 中同一条 quote，不得换句。'}
    if(!sources[a.source]?.includes(a.evidence))return {problem:id+' 的 evidence 必须逐字来自 '+a.source+'，不能拼接或转述。'}
    if(anchor&&id==='unverified'){
      const bound=a.source===anchor.source&&sources[a.source].slice(anchor.offset,anchor.offset+anchor.quote.length)===anchor.quote
      const sameClaim=a.quote.includes(anchor.term)||anchor.term.includes(a.quote)&&a.quote.includes(anchor.quote)
      const matches=bound&&a.evidence.includes(anchor.quote)&&
        sources[a.source].lastIndexOf(a.evidence,anchor.offset)>=Math.max(0,anchor.offset+anchor.quote.length-a.evidence.length)
      if(!sameClaim||a.decision==='clear'&&!matches)return {problem:'事实仲裁引文未绑定当前争议。quote 请原样复制 focus.term，source 与 evidence 分别取 focus.source 与 focus.quote。'}
    }
    if(id==='delivery_state'&&a.source!=='receipts')return {problem:'delivery_state 必须引用 receipts 中的真实动作记录。'}
    if(id==='unverified'&&['draft','csv','receipts'].includes(a.source))return {problem:'实体依据必须来自来信、任务或项目资料，生成文件不能证明自身。'}
    if(id==='contradiction'&&(sources.draft||sources.csv)&&!['draft','csv'].includes(a.source))return {problem:'文件一致性须引用 draft 或 csv 中的单个连续原文片段。'}
  }
  return {assessments,clear:assessments.every(a=>a.decision==='clear')}
}

// Only a closed verdict can schedule a repair. A reviewer cannot supply actions or replacement text.
export function reviewVerdict(args){
  const parsed=reviewSchema.safeParse(args)
  requireThat(parsed.success,'INVALID_ARGS')
  const {draft,csv,summary,dateEvidence,additional=[]}=parsed.data
  const verdict={draft,csv}
  if(parsed.data.rulings)verdict.rulings=parsed.data.rulings
  for(const {target,issue,row} of additional){
    requireThat(target==='draft'?issue!=='date'&&!row:issue!=='language','INVALID_ARGS')
    // A secondary finding still rejects the file even if its primary field says ok.
    if(verdict[target]==='ok')verdict[target]=issue
  }
  if(additional.length)verdict.additional=additional
  if(dateEvidence){
    requireThat(verdict.csv==='date'||additional.some(a=>a.issue==='date'),'INVALID_ARGS')
    verdict.dateEvidence=dateEvidence
  }
  if(verdict.draft==='ok'&&verdict.csv==='ok'){
    requireThat(summary.trim(),'INVALID_ARGS')
    return {state:'ready',summary:summary.trim(),verdict,facts:parsed.data.facts}
  }
  const revision=verdict.draft!=='ok'?{target:'save_draft',issue:verdict.draft}:{target:'export_csv',issue:verdict.csv}
  return {state:'call',name:'request_revision',args:revision,verdict}
}
