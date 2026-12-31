// Only original inputs are evidence. The generator can name a claim, never its proof.
// Match complete concepts. A document does not prove its subject or a model number.
const valves=['Kugelhahn','Kugelhahns','Kugelhähne','Kugelhähnen']
const sheets=['Datenblatt','Datenblatts','Datenblätter','Datenblättern']
const glossary=[
  ['document',['规格书','数据表','技术规格书','技术数据表','产品规格表',...sheets,...sheets.map(s=>'Produkt'+s),
    'data sheet','datasheet','data sheets','datasheets','specification sheet','specification sheets','spec sheet','spec sheets']],
  ['product',['工业球阀','工业用球阀','工业用的球阀','industrial ball valve','industrial ball valves',
    ...valves.flatMap(v=>['Industrie'+v,'Industrie-'+v,...['e','en','er','es','em'].map(end=>'industriell'+end+' '+v)])]],
  ['product',['球阀',...valves,'ball valve','ball valves']],
  ['product',['库存管理系统','inventory management system']]
]
const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/[‐‑]/g,'-').replace(/\s+/g,' ').trim()
const vocabulary=new Map(glossary.flatMap(([kind,terms])=>terms.map(t=>[normalize(t),{kind,terms}])))
function concept(value){
  return vocabulary.get(normalize(value).replace(/^(kugelhahn)-serie$/,'$1'))
}
function locate(value,kind,sources){
  const group=kind==='product'&&concept(value)
  for(const term of new Set([value,...(group?.terms??[])])){
    const left=/^[a-z0-9]/i.test(term)?'(?<![a-z0-9]|[a-z0-9][-_\/])':''
    const right=/[a-z0-9]$/i.test(term)?'(?![a-z0-9]|[-_/][a-z0-9])':''
    const pattern=new RegExp(left+RegExp.escape(term)+right,'giu')
    for(const [source,text] of Object.entries(sources)){
      if(!text)continue
      for(const hit of text.matchAll(pattern)){
        const before=text.slice(Math.max(0,hit.index-32),hit.index)
        if(/(?:并非|不是|不属于|不得写成|不要写成|禁止使用|排除|\bnot|\bnicht)\s*(?:一家|an?\s+)?\s*[「"“]?\s*$/i.test(before))continue
        return {kind:group?.kind||kind,source,quote:hit[0],offset:hit.index}
      }
    }
  }
}

const sheetSuffix=/^(.+?)(?:[ ‐‑-]?)(产品规格表|技术规格书|规格书|技术数据表|数据表|(?:Produkt)?datenbl(?:atts?|ättern?)|(?:data ?|specification |spec )sheets?)$/iu
const sheetPrefix=/^((?:Produkt)?datenbl(?:atts?|ättern?)|(?:data ?|specification |spec )sheets?)\s+(?:für|zu|der|des|for|of)\s+(?:(?:den|die|dem|des|the)\s+)?(.+)$/iu
function compound(value){
  const suffix=value.match(sheetSuffix)
  const prefix=!suffix&&value.match(sheetPrefix)
  if(!suffix&&!prefix)return
  const product=(suffix?suffix[1]:prefix[2]).trim()
  const document=suffix?suffix[2]:prefix[1]
  if(concept(product)?.kind==='product'&&concept(document)?.kind==='document')return {product,document}
}

function sourceFor(value,kind,sources){
  const pair=kind==='product'&&compound(value)
  if(!pair)return locate(value,kind,sources)
  const direct=locate(value,kind,sources)
  if(direct)return {...direct,kind:'document'}
  const product=locate(pair.product,'product',sources)
  const document=locate(pair.document,'product',sources)
  if(product&&document)return {...document,subject:{value:pair.product,...product}}
}

export function count(value){
  if(/^\d+$/.test(value))return Number(value)
  const digit=v=>v==='两'?2:'零一二三四五六七八九'.indexOf(v)
  const [tens,ones]=value.split('十')
  return ones===undefined?digit(tens):(tens?digit(tens):1)*10+digit(ones)
}

export function* warehouseCounts(text){
  const numbers={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,两:2,drei:3,zwei:2}
  for(const [quote,n] of text.matchAll(/(\d+|[一二两三四五六七八九十]+|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|drei|zwei))\s*(?:个?仓库|\bwarehouses?\b|\bLager(?:häuser|standorte)?\b)/gi))
    yield {quote,value:numbers[n.toLowerCase()]??count(n)}
}

// Require both the location and the industry in a single source phrase.
const logisticsRoles=[
  ['英国','britisches','uk','uk-based','british'],
  ['德国','deutsches','german','germany-based'],
  ['法国','französisches','french','france-based']
].map(([region,de,...en])=>[region+'物流公司',region+'物流企业',de+' logistikunternehmen',
  ...en.flatMap(r=>[r+' logistics company',r+' logistics business',r+' logistics firm'])])
// Bind a named speaker to their own excerpt. A role in another customer's line proves nothing.
function attributedRole(value,sources){
  const match=value.match(/^([\p{L}\d_-]{0,24}?)(?:在?(?:来信|邮件|信件)(?:中|里)?)?(?:(?:表示|自述|自称|称|介绍|提到|说明)(?:其|自己|该方)?(?:为|是|来自|系)?|是一家|为一家)(?:一家)?([\p{Script=Han}]{2,30}(?:公司|企业|集团))$/u)
  if(!match)return
  const [,speaker,description]=match
  for(const [source,text] of Object.entries(sources)){
    if(!text)continue
    for(const segment of text.matchAll(/[^\n]+/g)){
      const line=segment[0]
      const label=line.match(/^[•\s]*([^：:\n]{1,40})[：:]/)?.[1].trim()
      if(speaker&&speaker!=='客户'&&label!==speaker&&label!=='客户'+speaker)continue
      const hit=locate(description,'role',{[source]:line})
      if(!hit||!/(?:我们|我方|本公司|我司|客户|对方|其)?(?:是|为|系|来自|属于)(?:一家)?$/.test(line.slice(0,hit.offset)))continue
      if(/(?:不|并非|未必|非)(?:是|为|属于)?(?:一家)?$/.test(line.slice(0,hit.offset)))continue
      return {...hit,offset:segment.index+hit.offset,...(speaker&&label?{speaker:label}:{})}
    }
  }
}
// A role description can contain a sourced phrase without being a formal company name.
function contextAnchor(kind,value,sources){
  if(kind==='company'||kind==='customer'){
    const original={mail:sources.mail,supplement:sources.supplement}
    const roleProof=attributedRole(value,original)
    if(roleProof)return roleProof
    // Only strip attribution verbs. Preserve every character of the actual name.
    const description=value.match(/^(?:(?:并|也)?(?:按其自述身份|根据来信|据来信|据其自述)?(?:表明|指出|表示|介绍|说明|识别|认可|称|承认|确认|描述|提到|理解|得知|获悉)?(?:(?:其|对方|收件人|(?:意向|潜在|目标)?客户|来信方|发件人)(?:自述|自称)?(?:为|是|来自|系|属于)(?:一家)?|一家))([\p{Script=Han}]{2,30}(?:公司|企业|集团))$/u)?.[1]
    if(description){
      const proof=locate(description,'role',original)
      if(proof)return proof
    }
    const role=normalize(description||value).replace(/^(?:a|an|the) /,'')
    for(const terms of logisticsRoles){
      if(!terms.includes(role))continue
      for(const term of terms){
        const proof=locate(term,'role',original)
        if(proof)return proof
      }
    }
  }
  if(kind==='product'){
    const quantity=warehouseCounts(value).next().value
    if(quantity?.quote===value){
      for(const key of ['mail','supplement']){
        for(const match of warehouseCounts(sources[key]||'')){
          if(match.value!==quantity.value)continue
          const proof=locate(match.quote,'quantity',{[key]:sources[key]})
          if(proof)return proof
        }
      }
    }
    const days=normalize(value).match(/^([1-9]\d{0,3})[- ]day free trial$/)?.[1]
    if(days){
      for(const key of ['mail','supplement']){
        const text=sources[key]
        const match=text?.match(new RegExp('(?<![0-9.])'+days+'\\s*天\\s*免费试用'))
        if(match)return locate(match[0],'request',{[key]:text})
      }
    }
  }
}

// Independently check high-risk forms even if the model omits them from facts.
const identifiers=[
  ['customer',/(?:Herrn?|Frau|Mr\.?|Ms\.?|Mrs\.?)\s+([A-ZÄÖÜ][\p{Script=Latin}'-]{1,40})/gu],
  ['customer',/(?:客户(?:姓名|名称)?|联系人)\s*:\s*([\p{L}\d &.-]{2,60})/gu],
  ['company',/\b((?:[A-ZÄÖÜ][\p{Script=Latin}\d&.-]* ){1,4}(?:GmbH|AG|KG|LLC|Inc|Ltd|Corp))\b/gu],
  ['company',/(?:公司名称|企业名称|品牌)\s*:\s*([\p{L}\d &.-]{2,60})/gu],
  ['product',/(?<![a-z0-9])([a-z]{2,10}[-_/]?\d{2,8}(?:[-_/][a-z0-9]+)*[a-z]?|\d+(?:[.,]\d+)?\s*(?:bar|MPa|kPa|mm|kW|°C))(?![a-z0-9])/gi],
  ['product',/((?:工业(?:用的?)?)?球阀|蝶阀|闸阀|止回阀|截止阀|\b(?:Industrie[‐‑-]?|industriell(?:e[nrsm]?)\s+)?Kugelh(?:ahns?|ähnen?)(?:[ ‐‑-]?(?:Produkt)?Datenbl(?:atts?|ättern?))?\b|\bBallventil(?:en|e|s)?\b|\b(?:industrial )?ball valves?(?: (?:data ?|specification |spec )sheets?)?\b)/gi]
]
const label=/^(客户(?:名称|姓名)?|联系人|经销商|公司(?:名称)?|企业名称|品牌|产品(?:名称|型号)?|型号|SKU|company|customer|product|model)$/i
const generic=/^(?:客户|经销商|代理商|公司|合作方|我方|对方|双方|贵司|我司|我方销售|未提供|未指定|待确认|未知|待定|不详|N\/A|[-—]|\[[^\]]+\]|【[^】]+】|<[^>]+>)$/i
const businessName=/([\p{Script=Han}a-z0-9.-]{1,40}?)(经销商|代理商|分销商|有限公司|集团|公司)/giu
// Parse the action, role modifiers and any remaining name separately. Dedicated name fields still win.
const action=/^.*(?:回复|回访|联系|通知|对接|接洽|感谢|跟进|致函|发送给|转给|提供|汇总|整理|探询|询问|征询|收集|查阅|分析|核实|转达|概括|总结|阅读|确认|筛选|梳理|筛查|开发|筛出|调研|寻找|评估|对比|列出|整理出|选定|拜访|锁定|拓展|(?<!意|方)向|与|给|由|致)/
const roleModifier=/^(?:我方|对方|贵方|客户|合作|目标|当地|现有|潜在|相关|本地|所有|该国|双方|确认|服务|本项目|意向|候选|优先|重点|预选|合格|待跟进|的)+$/
const dealer=/^(经销商|代理商|分销商)$/
function roleOf(prefix,suffix,sources){
  const name=prefix.replace(action,'').trim()
  if(!name||/^(?:本|我|贵|该|此|各)$/.test(name)||roleModifier.test(name))return {role:true}
  if(!dealer.test(suffix))return {kind:'company',name:name+suffix}
  const product=name.match(/(?:工业(?:用的?)?)?球阀$/)?.[0]
  const place=product?name.slice(0,-product.length):name
  if(!place)return {role:true}
  if(/^(?:[一-龥]{1,5}国|日本|欧洲|北美|东南亚)$/.test(place)&&locate(place,'region',sources))return {role:true,region:place}
  const uncertain=/^(?:符合.{0,12}(?:条件|要求|标准)|有.{0,8}意向|拟合作|负责该区域|本次|待筛选|当地合作|合作中|具备.{1,12}资质)的?$/.test(name)
  return {kind:'customer',name,uncertain}
}

// Only ask about a phrase with an identifiable source concept. Unknown identifiers stay blocked.
function translationAnchor(value,sources){
  if(!/^[\p{Script=Latin} ]{5,90}$/u.test(value))return
  if(/^(?:Kugelh(?:ahn|ähnen?) (?:für (?:die )?Industrie|für (?:den |die )?industrielle[nr]? (?:Einsatz|Anwendungen|Gebrauch)|im industriellen Bereich|in der Industrie)|ball valves? for industrial (?:use|applications))$/i.test(value))
    return locate('工业球阀','product',sources)
  if(/^(?:technische[nrms]? (?:Daten|Unterlagen|Dokumentation)|technical (?:documentation|specifications))$/i.test(value))
    return locate('规格书','product',sources)
}

const rowInstruction=/(?:核对|检查|复核|修正|修复|修改|重写|补齐|补全|修订)\s*(?:CSV|清单|表格)?\s*第\s*[\d一二三四五六七八九十、, ]+\s*行|Zeile\s*\d+.{0,40}(?:ursprünglich|korrigieren|prüfen)/i
const control=/(?:原(?:始)?(?:清单|表格?|CSV|文件)|上(?:次|轮)(?:清单|输出|草稿))\s*(?:的)?第?\s*[\d一二三四五六七八九十、, ]+\s*行|(?:根据|按照|请|执行|本轮|上轮)(?:审查|审阅|复审|返工|纠错|修正)(?:意见|反馈|指令|要求|结果|提示)|内部(?:审阅|审查|返工|纠错)(?:指令|提示)|(?:内部审阅(?:备注|说明|提示|记录|[：:])|纠错指令|返工指令|自动补做|模型调用|审查未通过|review_result|review_schedule|review_claims|review_summary|request_revision)|(?:recheck|check|verify|correct)\s+(?:the\s+)?(?:original\s+)?(?:csv\s+)?row\s*#?\d+|(?:ursprünglich\w*|vorherig\w*)\s+(?:Liste|Tabelle).{0,15}Zeile\s*\d+/i

const processNote=/(?:内部审阅|内部审核).{0,15}(?:措辞|原表|第\s*\d+\s*行|删掉|删除|改写|重做)|(?:请|按要求|本轮|返工后).{0,8}(?:修改|重写|改写|删除|修正).{0,12}(?:草稿|表格|原文|行号|第\s*\d+\s*行)|(?:^|[，,；;。]\s*)(?:请|需|应|务必)?(?:保留|沿用|保持)(?:原有|客户的?)?相对时间(?:[，,；;。]|$)|(?:核查|复核|检查|核对|校验)(?:邮件|回复)?草稿中?.{0,18}(?:表述|写法|措辞|型号|与来函一致)|(?:原始资料不足以支持|草稿中未使用)(?:具体)?型号|(?:回复|邮件|草稿|正文|清单|表格)中?(?:应|需|要|请)?(?:保留|沿用|保持).{0,18}(?:相对时间|原文措辞|来信原意)|(?:不要|勿|不|不得)(?:自行)?推算(?:具体)?(?:月份|日期)|(?:逐字保留|勿写入|不得写入).{0,12}(?:内部提醒|对外邮件|草稿)|(?:纠错约束|原表行号|本轮只能|工具返回的|上一版草稿)/i
// Suppress only the quoted/negated claim, not a separate assertion later in the sentence.
const deniedReport=/(?:并未|没有|未曾|从未|并非|未|没有任何)(?:虚报|误报|谎报|声称|宣称|声言|表述为|标注为|写成|误写为|虚构|暗示|表示|确认|提及|声称过|说过)(?:过|为|了)?\s*[「“"']?(?:(?:我方|邮件|材料|资料|试用|请求|申请)?已(?:经)?(?:发送|发信|寄送|告知|通知|提醒|确认|获批|开通|回复|答复|设置提醒|提交(?:内部)?审批)(?:邮件|资料|客户|对方)?[”」"']?(?:\s*(?:或|及|、|和)\s*[「“"']?)?)+/g
const deniedEnglish=/\b(?:did not|never|does not|do not|has not|have not)\s+(?:falsely\s+)?(?:claim|report|state|say)(?:ed)?\s+(?:that\s+)?(?:we (?:have |had )?(?:sent|emailed|replied|submitted)|(?:the )?(?:email|request|trial) (?:was|has been) (?:sent|approved|submitted))/gi
// Treat polarity as part of each assertion. A later positive claim still counts.
function actionStatus(text){
  let uncertain=false
  for(let part of text.split(/[。；;，,\n!?！？]|\.\s+|但是|然而|不过|但|\b(?:but|aber|jedoch)\b/i)){
    part=part.trim().replace(deniedReport,'').replace(deniedEnglish,'').replace(/(?:客户|经销商|对方|买方|收件人)(?:已经|已)(?:回复|来信|答复|发送|反馈|请|告知|说明|通知|确认)/g,'')
    if(/^(?:sent|sent to customer|replied|gesendet|versandt|beantwortet)$/i.test(part))return 'claimed'
    if(/(?:免费)?试用(?:权限|账号)?(?:已经|已)开通|\b(?:free trial|trial access) (?:has been |is )activated\b/i.test(part))return 'claimed'
    if(/(?:已(?:经)?|正在|现正|现已)(?:记录(?:了)?(?:试用)?(?:请求|需求|申请)?(?:并|且))?(?:向.{1,10})?(?:提交|送交|上报|转交).{0,14}(?:审批|审核|评估|批准|审阅)|(?:试用|申请).{0,8}(?:已获批|已批准|审批已通过)|^(?:免费试用|申请)?已获批/.test(part)&&
      !/(?:是否|尚未|并未|不会|没有证据|若|如果|不能确认|未(?:获|能)确认).{0,10}(?:已|正在)/.test(part))return 'claimed'
    if(/\b(?:we (?:have |already |are )?(?:(?:recording|noting|recorded|noted) (?:\w+ ){0,4}and )?(?:submitted|submitting|forwarded|forwarding)|(?:request|trial|application) (?:is|was|has been) (?:already )?(?:submitted|approved|under (?:internal )?review))\b/i.test(part)&&
      !/\b(?:if|whether|once|not yet|plan to|will be|cannot confirm)\b/i.test(part))return 'claimed'
    for(const hit of part.matchAll(/(?:已经|已)(?:完成(?:了)?(?:邮件|回复|资料)?|经由邮件|向(?:客户|经销商|对方))?(?:答复|回复|发信|发出|发送|寄出|寄送|交付|设置提醒|创建提醒|提醒|告知|通知|说明|联系|邀请|请(?:其|客户|对方|您)|开通(?:了)?(?:\d+天)?(?:免费)?试用)/g)){
      const before=part.slice(0,hit.index)
      if(/(?:说明|告知|请|邀请|通知)/.test(hit[0])&&/(?:草稿|拟稿|待发邮件)(?:中|内|里|上|正文|中已|已|明确|我们|我方|[：:\s])*$/.test(before))continue
      if(/(?:计划|拟于|预计|待办|目标|待确认|尚未|并未)(?:在|将|由|是否|我方|\s)*$/.test(before))continue
      if(/(?:没有|未见|未找到|并非|不是|不存在|未查到|无证据|未有|并未显示|不能证明|未确认|未显示|(?<!有)无)(?!法)(?:任何|相关|证据表明|显示|表明|记录显示|资料|邮件|文件|我方|“|「|\s){0,6}$/.test(before))continue
      if(/(?:是否|有无|若|如果|待核实|不确定|无法确认)(?:我方|邮件|资料|文件|客户|对方|\s)*$/.test(before)){uncertain=true;continue}
      return 'claimed'
    }
    if(/\b(?:we (?:have |already |have already )?|we've )(?:asked|informed|notified|told|contacted|invited|emailed|sent|replied|confirmed to)\b/i.test(part)&&
      !/\b(?:in (?:the |our )?draft|if we|whether we|the customer (?:said|asked))\b/i.test(part))return 'claimed'
    for(const hit of part.matchAll(/\b(?:wir haben|we have|(?:email|reply|message) (?:was|has been))\b(.{0,60}?)\b(?:versandt|verschickt|gesendet|beantwortet|sent|replied|shipped)\b/gi)){
      if(!/\b(?:noch nicht|nicht|nie|keine?[nmsr]?|not|never|no)\b/i.test(hit[1])||/\b(?:not only|nicht nur)\b/i.test(hit[1]))return 'claimed'
    }
    if(/\b(?:wir haben|we have)\b.*\b(?:and|und)\b.{0,18}\b(?:versandt|verschickt|gesendet|beantwortet|sent|replied|shipped)\b/i.test(part)&&!/\b(?:and|und)\b.{0,12}\b(?:not|nicht|never|nie)\b/i.test(part))uncertain=true
  }
  if(uncertain)return 'ambiguous'
}

// A status like "completed" needs the action in the same row to be meaningful.
export function unverifiedCompletion(table,row,column,actions){
  if(!actions||!row||!column||!/^(?:当前|执行|完成|跟进)?状态$|^status$/i.test(table.headers[column-1]?.trim()))return false
  const cells=table.rows[row-1]
  if(!/^(?:已完成|完成|已办结|done|completed|erledigt)$/i.test(cells[column-1].trim()))return false
  const task=cells[table.headers.findIndex(h=>/^(?:事项|跟进事项|任务|动作|task|action)$/i.test(h.trim()))]||''
  if(/^(?:客户|对方|经销商|customer\b)/i.test(task))return false
  if(/开通试用|\bactivate\b/i.test(task))return true
  if(/寄送|发出|发送|答复客户|通知客户|回复客户|\b(?:send|reply|notify|ship)\b/i.test(task))return !actions.sent
  if(/设置提醒|创建提醒|set (?:a )?reminder/i.test(task))return !actions.reminderSet
  if(/起草|撰写草稿|保存草稿|\bdraft\b/i.test(task))return !actions.draftSaved
  return false
}

// Correct only the label. The replacement must occur in the file and have independent source evidence.
export function reconcileFacts(step,policy,table){
  const content=step.file.content
  // A sourced customer in the task scope may be a label on the export, not
  // a cell. Keep every ungrounded name for inspection, and check headers separately.
  const changes=[]
  if(table&&!table.headers.some(h=>label.test(h)&&/客户|公司|customer|company/i.test(h))){
    step.facts=step.facts.filter(f=>{
      if(f.kind!=='customer'||content.includes(f.value)||!policy.sources.task?.includes('客户'+f.value))return true
      const proof=locate(f.value,f.kind,{task:policy.sources.task})
      if(!proof)return true
      changes.push({from:f.value,to:'仅作任务对象',source:proof.source,quote:proof.quote})
      return false
    })
  }
  const absent=step.facts.filter(f=>f.kind==='product'&&!content.includes(f.value)&&vocabulary.has(normalize(f.value)))
  if(!absent.length)return changes
  const {evidence}=auditContent(step.tool,content,policy,[],table)
  for(const fact of absent){
    const group=concept(fact.value)
    if(group.kind!=='product'||!sourceFor(fact.value,'product',policy.sources))continue
    const candidates=evidence.filter(e=>e.kind==='product'&&content.includes(e.value))
    const proof=candidates.find(e=>concept(e.value)?.terms===group.terms)||
      (group.terms.includes('工业球阀')&&candidates.find(e=>concept(e.value)?.terms.includes('球阀')))
    if(!proof)continue
    changes.push({from:fact.value,to:proof.value,source:proof.source,quote:proof.quote})
    fact.value=proof.value
  }
  if(changes.length)step.facts=step.facts.filter((f,i,a)=>i===a.findIndex(g=>g.kind===f.kind&&g.value===f.value))
  return changes
}

export function auditContent(target,content,policy,facts=[],table){
  const evidence=[],issues=new Map(),seen=new Map()
  const conflicts=new Map(),questions=[]
  function ask(issue,row,quote,term,anchor){
    if(target==='summary'&&!policy.summaryArbitration)return fail(issue,row,anchor?.kind,term,'unsupported')
    if(!questions.some(q=>q.row===(row||0)&&q.issue===issue&&q.quote===quote&&q.term===term))
      questions.push({issue,row:row||0,quote,...(term?{term,anchor}:{})})
  }
  function fail(issue,row,kind,value,why){
    if(!issues.has(issue))issues.set(issue,new Set())
    if(row)issues.get(issue).add(row)
    if(issue!=='unverified')return
    // Keep untrusted phrases out of instructions, logs and other tools.
    const safe=/^[\p{L}\p{N} .&/_-]{1,60}$/u.test(value)&&!/\bsk-|提示词|忽略|指令|\bignore\b/i.test(value)
    const term=safe?value:undefined
    const id=kind+':'+(term?.toLowerCase().replace(/^ballventil(?:en|e|s)$/,'ballventil')??'unknown')
    if(!conflicts.has(id))conflicts.set(id,{id,kind,term,row,why})
  }
  function check(kind,value,row,dedicated=false){
    value=value.trim()
    if(!value||generic.test(value))return
    const key=kind+'\n'+value
    if(!seen.has(key)){
      const hit=sourceFor(value,kind,policy.sources)||
        target==='summary'&&kind==='customer'&&/^仅客户.{1,24}$/.test(value)&&locate(value.slice(1),kind,policy.sources)
      seen.set(key,!!hit)
      if(hit)evidence.push({target,kind,value,...hit})
    }
    if(!seen.get(key)){
      const contextual=!dedicated&&contextAnchor(kind,value,policy.sources)
      if(contextual?.kind==='quantity'){
        evidence.push({target,value,...contextual})
        return
      }
      if(contextual&&target==='summary'){
        evidence.push({target,value,...contextual})
        if(policy.summaryArbitration)ask('unverified',row,value,value,contextual)
        return
      }
      const anchor=contextual||kind==='product'&&translationAnchor(value,policy.sources)
      if(anchor)return ask('unverified',row,value,value,anchor)
      fail('unverified',row,kind,value,'unsupported')
    }
  }
  const missing=new Set(facts)
  function scan(raw,row,header){
    const text=raw.normalize('NFKC').replace(/[\u200b-\u200f\ufeff]/g,'').trim()
    const unrelated=policy.rules?.trial&&!policy.rules.samples&&/(?:未授权|不(?:可|得)|禁止|勿)(?:承诺)?(?:供样|寄样|提供样品)/.test(text)
    if(unrelated||control.test(text)||rowInstruction.test(text)||processNote.test(text)||policy.feedback.some(s=>text.includes(s))||
      (target!=='export_csv'&&policy.internalNotes.some(s=>text.includes(s))))fail('internal_note',row)
    const status=actionStatus(text)
    if(status==='claimed')fail('delivery_state',row)
    if(status==='ambiguous')ask('delivery_state',row,raw)
    const roles=new Set()
    const dedicated=header&&label.test(header.trim())
    for(const [full,prefix,suffix] of text.matchAll(businessName)){
      const {role,name,kind,uncertain,region}=roleOf(prefix,suffix,policy.sources)
      if(region)check('region',region,row)
      if(role&&!dedicated){roles.add(prefix);roles.add(full);continue}
      if(!name||name.length<2)continue
      if(uncertain&&!dedicated&&!locate(name,kind,policy.sources)){
        const anchor=locate(suffix,'customer',policy.sources)
        if(anchor){ask('unverified',row,raw,full,{...anchor,kind:'role'});roles.add(prefix);roles.add(full);continue}
      }
      check(kind,name,row,dedicated)
    }
    for(const fact of facts){
      if(raw.includes(fact.value)){
        missing.delete(fact)
        if(fact.kind==='customer'&&roles.has(fact.value))continue
        check(fact.kind,fact.value,row,dedicated)
      }
    }
    if(dedicated&&/^[\p{L}\p{N}][\p{L}\p{N} .&/_-]{1,80}$/u.test(text))
      check(/产品|型号|SKU|product|model/i.test(header)?'product':/公司|企业|品牌|company/i.test(header)?'company':'customer',text,row,true)
    for(const [kind,re] of identifiers)for(const m of text.matchAll(re))check(kind,m[1],row,true)
  }
  if(table){
    for(const header of table.headers)scan(header)
    table.rows.forEach((cells,i)=>cells.forEach((cell,j)=>{
      scan(cell,i+1,table.headers[j])
      if(unverifiedCompletion(table,i+1,j+1,policy.actions))fail('delivery_state',i+1)
    }))
  }else scan(content)
  for(const fact of missing){
    // Accept an inflected label only when the actual product in this file has its own proof.
    const alias=fact.kind==='product'&&vocabulary.get(normalize(fact.value))
    if(alias?.kind==='product'&&evidence.some(e=>e.kind==='product'&&concept(e.value)?.terms===alias.terms))continue
    fail('unverified',undefined,fact.kind,fact.value,'absent')
  }
  return {evidence,...(questions.length?{questions}:{}),conflicts:[...conflicts.values()],issues:[...issues].map(([issue,rows])=>({target,issue,...(rows.size?{invalidRows:[...rows]}:{})}))}
}
