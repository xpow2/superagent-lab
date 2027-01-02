// 邮件助理的适配层。收发信、去重、每日上限都由私有仓库 x2-mail 的邮件模块完成，这里只做对接。
// 没有配置时使用合成邮箱，不依赖私有源码，也不访问外部服务。
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {MAX_DRAFTS,registerTool} from './agent.js'

const EMAIL=/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/
const NOREPLY=/^(?:no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounces?|newsletter|notifications?)(?:[+._-].*)?@/i
const fail=(message,certain=true)=>Object.assign(new Error(message),{certain})

/** 一封外发邮件的去重键。同一账号对同一封来信发同样的内容，不论来自哪张工单都算同一次操作。 */
export function mailKey({live,from,to,subject,body,inReplyTo}){
  return 'lab-'+createHash('sha256').update(JSON.stringify([live,from,to,subject,body,inReplyTo])).digest('hex').slice(0,40)
}

/** 返回阻止外发的原因，没有问题时返回 undefined。 */
export function blockedReply({to,subject,body},mailbox){
  if(!EMAIL.test(to||''))return '来信没有可用的发件地址，无法回复。'
  if(NOREPLY.test(to))return '来信地址 '+to+' 是系统或订阅地址，不回复。'
  if(!mailbox.allowed(to))return to+' 不在允许的收件人名单中。请在 .env.mail 的 X2_MAIL_ALLOW_TO 中添加后重启。'
  const blank=(subject+'\n'+body).match(/\[[^\]\n]{1,40}\]|【[^】\n]{1,40}】|\{\{[^}\n]*\}\}|<(?!https?:)[^>@\n]{1,40}>/)
  if(blank)return '草稿中还有未替换的占位内容 '+blank[0]+'，已阻止发送。'
  if(/paperclip/i.test(subject+body))return '草稿中出现了内部工具名，对外统一使用 X²，已阻止发送。'
}

export function mailText(m){
  return '发件人 '+(m.name&&m.name!==m.from?m.name+' <'+m.from+'>':m.from)+'\n主题 '+m.subject+
    (m.attachments?.length?'\n附件 '+m.attachments.join('、')+'（未读取内容）':'')+'\n'+m.text
}

const demoMail=[
  {id:'<demo-ball-valve@dealer.example>',from:'einkauf@dealer.example',name:'Anna Keller（示例经销商）',hours:5,
    subject:'Anfrage: Kugelhähne DN50 und Produktvorführung',attachments:[],
    text:'Guten Tag,\nwir interessieren uns für Ihre Industriekugelhähne DN50.\nKönnen Sie uns nächste Woche eine Produktvorführung anbieten?\nBitte senden Sie uns vorab das Datenblatt.\nMit freundlichen Grüßen\nAnna Keller'},
  {id:'<demo-reply@partner.example>',from:'li@partner.example',name:'李娜（示例合作方）',hours:3,repliesTo:'下周演示时间',
    subject:'Re: 下周演示时间',attachments:['参会名单.xlsx'],text:'周二上午 10 点可以，我会带两位同事参加。\n请提前发一下会议链接。'},
  {id:'<demo-old@client.example>',from:'j.weber@client.example',name:'Jonas Weber（示例客户）',hours:100,
    subject:'Lieferzeit DN80',attachments:[],text:'Hallo,\nwie lange ist die Lieferzeit für 40 Kugelhähne DN80?\nDanke und Gruß\nJonas Weber'},
  {id:'<demo-done@client.example>',from:'chen@client.example',name:'陈总（示例客户）',hours:50,replied:true,
    subject:'合同盖章版',attachments:[],text:'合同已经盖好章寄出，请查收。'},
  {id:'<demo-weekly@news.example>',from:'newsletter@news.example',name:'行业周报（示例）',hours:1,
    subject:'本周工业阀门行业动态',attachments:[],text:'本期内容包括欧洲阀门市场的交付周期变化。\n这是一封订阅邮件。'}
]
const demoList=()=>demoMail.map(({hours,...m})=>({...m,references:[],unread:true,date:new Date(Date.now()-hours*3600000).toISOString()}))
  .sort((a,b)=>b.date.localeCompare(a.date))
export function demoMailbox(){
  return {
    live:false,account:'demo@x2.example',label:'合成邮箱',project:null,signature:'X² 团队',
    allowed:()=>true,
    async list(){
      return demoList().filter(m=>Date.now()-Date.parse(m.date)<72*3600000)
    },
    async search({days,unreplied,customers,query,limit}){
      const since=new Date(Date.now()-days*86400000).toISOString()
      const all=demoList().filter(m=>m.date>=since&&(!query||(m.subject+m.text+m.name).toLowerCase().includes(query.toLowerCase())))
      const people=customers?all.filter(m=>!NOREPLY.test(m.from)):all
      const hits=unreplied?people.filter(m=>!m.replied):people
      return {scanned:all.length,truncated:false,sentChecked:true,matched:hits.length,messages:hits.slice(0,limit),
        excluded:{bulk:all.length-people.length,internal:0,replied:people.length-hits.length}}
    },
    async send(_,key){return {id:'demo-'+key.slice(4,16),live:false}},
    async find(){}
  }
}

// 邮件模块只用到宿主的键值存储和工具注册，这里用本机文件代替，不需要启动 Paperclip。
function fileState(path){
  let data={}
  try{data=JSON.parse(readFileSync(path,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
  const name=k=>[k.scopeKind,k.scopeId,k.namespace,k.stateKey].join('/')
  return {
    async get(k){return structuredClone(data[name(k)]??null)},
    async set(k,value){
      data[name(k)]=value
      writeFileSync(path+'.tmp',JSON.stringify(data),{mode:0o600})
      renameSync(path+'.tmp',path)
    }
  }
}

/** 接入私有邮件模块。env 来自 .env.mail，密钥只留在本进程内存，不写入工单、日志或模型上下文。 */
export async function openMailbox(env,dir){
  if(!env.X2_MAIL_DIR)return demoMailbox()
  const entry=resolve(env.X2_MAIL_DIR,'dist/worker.js')
  if(!existsSync(entry))throw Error('没有找到邮件模块 '+entry+'。请先在 x2-mail-plugin 中运行 corepack pnpm build。')
  const via=env.X2_MAIL_VIA||'demo'
  if(!['demo','gmail','smtp'].includes(via))throw Error('X2_MAIL_VIA 只能是 demo、gmail 或 smtp。')
  const live=via!=='demo'
  const account=(env.X2_MAIL_ADDRESS||(live?'':'demo@x2.example')).trim().toLowerCase()
  if(!EMAIL.test(account))throw Error('请在 .env.mail 中填写 X2_MAIL_ADDRESS。')
  if(live&&!env.X2_MAIL_PASSWORD)throw Error('请在 .env.mail 中填写 X2_MAIL_PASSWORD。')
  if(live&&!env.X2_MAIL_PROJECT)throw Error('请在 .env.mail 中用 X2_MAIL_PROJECT 指定可以使用该邮箱的项目。')
  const allow=(env.X2_MAIL_ALLOW_TO||'').split(/[,;\s]+/).filter(Boolean).map(s=>s.toLowerCase())

  mkdirSync(dir,{recursive:true,mode:0o700})
  // 与本机 Paperclip 的流水和退订名单分开存放，须在加载模块前设置。
  process.env.X2_MAIL_DATA_DIR=dir
  const {default:plugin,searchMailbox}=await import(pathToFileURL(entry))
  const handlers=new Map()
  const quiet=()=>{}
  await plugin.definition.setup({
    state:fileState(join(dir,'state.json')),
    connectors:{register:(connector,tool,run)=>handlers.set(connector+'.'+tool,run)},
    data:{register:quiet},actions:{register:quiet},
    logger:{info:quiet,warn:quiet,error:quiet,debug:quiet}
  })
  const context={companyId:'superagent-lab',agentId:'superagent-lab',connection:{
    id:via+':'+account,methodKey:via,credential:live?{value:env.X2_MAIL_PASSWORD}:undefined,
    settings:{provider:via,fromAddress:account,fromName:env.X2_MAIL_NAME||'',
      host:env.X2_MAIL_SMTP_HOST,port:env.X2_MAIL_SMTP_PORT,username:env.X2_MAIL_USERNAME,
      imapHost:env.X2_MAIL_IMAP_HOST,imapPort:env.X2_MAIL_IMAP_PORT}
  }}
  async function call(tool,params){
    const run=handlers.get('personal.'+tool)
    if(!run)throw fail('邮件模块缺少 '+tool+'，请更新 x2-mail。')
    return run(params,context)
  }
  const plain=m=>({id:m.messageId,from:m.from,name:m.fromName,subject:m.subject,date:m.date,unread:m.unread,
    text:m.text,references:m.references,attachments:m.attachments.map(a=>a.name),repliesTo:m.repliesTo,replied:m.replied})
  return {
    live,account,label:live?'真实邮箱':'邮件模块演示模式',project:env.X2_MAIL_PROJECT||null,signature:env.X2_MAIL_NAME||'',
    allowed:to=>!live||allow.includes(to.toLowerCase()),
    async list(){
      const r=await call('check_inbox',{sinceHours:72,limit:20,onlyNew:false})
      if(r.error)throw fail(r.error)
      return r.data.messages.map(plain)
    },
    async search({days,unreplied,customers,query,limit,answered}){
      if(!searchMailbox)throw fail('邮件模块版本较旧，不支持搜索。请更新 x2-mail 并重新构建。')
      const r=await searchMailbox(context.connection,{days,unreplied,customersOnly:customers,query,limit,answered})
      return {...r,messages:r.messages.map(plain)}
    },
    async send(mail,key){
      const r=await call('send_email',{to:[mail.to],subject:mail.subject,text:mail.body,idempotencyKey:key,
        ...(mail.inReplyTo?{inReplyTo:mail.inReplyTo,references:[...(mail.references||[]),mail.inReplyTo].slice(-50)}:{})})
      // 只有确定没有发出时才算失败。超时、断线等情况无法判断，交给人工核对。
      if(r.error)throw fail(r.error,/登录失败|拒绝了登录|服务商拒收|每日上限|格式不对|不能为空|太长|不能有换行|没有保存密码|请在连接设置里/.test(r.error))
      return {id:r.data.messageId||'',live:!!r.data.live,duplicate:!!r.data.duplicate}
    },
    // 重启后按发送流水对账，只查询，不发送。
    async find(mail,since){
      const r=await call('list_recent_sends',{limit:50})
      const hit=(r.data||[]).find(e=>e.status==='sent'&&e.at>=since&&e.subject===mail.subject&&e.to.length===1&&e.to[0]===mail.to.toLowerCase())
      return hit&&{id:hit.messageId||'',live:hit.live}
    }
  }
}

// 外部工具由 workspace.js 在事务提交后执行，结果通过新事务写回。
registerTool({name:'check_inbox',label:'查收邮件',policy:'request',external:true,
  description:'只读列出项目邮箱最近的来信时间、发件人和主题，不含正文，不改变未读状态。',
  execute:async(_,{mailbox})=>{
    const list=await mailbox.list()
    const day=new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
    const row=m=>'• '+day.format(new Date(m.date))+' '+(m.name||m.from)+' · '+m.subject
    const quiet=m=>NOREPLY.test(m.from)
    const groups=[
      ['对方回复了我们',list.filter(m=>m.repliesTo&&!quiet(m))],
      ['其他来信',list.filter(m=>!m.repliesTo&&!quiet(m))],
      ['通知与订阅',list.filter(quiet)]
    ].filter(([,items])=>items.length)
    return {result:mailbox.account+' · '+mailbox.label+' · 最近 72 小时 '+list.length+' 封'+
      groups.map(([name,items])=>'\n'+name+'\n'+items.map(row).join('\n')).join('')}
  }
})
registerTool({name:'search_mail',label:'搜索邮件',policy:'request',external:true,
  description:'只读搜索项目邮箱，可按天数、关键词、是否未回复、是否客户来信筛选，返回命中邮件供起草回复。',
  properties:{
    days:{type:'integer',minimum:1,maximum:90,description:'最近多少天，用户没说时填 7'},
    unreplied:{type:'boolean',description:'只要还没回复过的'},
    customers:{type:'boolean',description:'只要外部真人来信，排除订阅、系统通知和本公司同事'},
    query:{type:'string',description:'用户明确要求的关键词，没有就填空字符串'}
  },
  execute:async(args,{mailbox,answered})=>{
    const {days,unreplied,customers,query}=args
    const r=await mailbox.search({days,unreplied,customers,query,limit:MAX_DRAFTS,answered})
    const day=new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
    const {bulk,internal,replied}=r.excluded
    const out=[bulk&&'订阅和通知 '+bulk+' 封',internal&&'同事 '+internal+' 封',replied&&'已回复 '+replied+' 封'].filter(Boolean)
    const lines=['最近 '+days+' 天'+(unreplied?' · 未回复':'')+(customers?' · 客户来信':'')+(query?' · 关键词「'+query+'」':'')+
      ' · 检查 '+r.scanned+' 封，符合 '+r.matched+' 封'+(out.length?'，排除'+out.join('、'):'')]
    r.messages.forEach((m,i)=>lines.push((i+1)+'. '+day.format(new Date(m.date))+' '+(m.name||m.from)+' · '+m.subject+'\n   '+m.text.replace(/\s+/g,' ').slice(0,100)))
    if(r.matched>r.messages.length)lines.push('其余 '+(r.matched-r.messages.length)+' 封未列出，每单最多处理 '+MAX_DRAFTS+' 封，请缩小范围后再提交。')
    if(r.truncated)lines.push('范围内邮件较多，只检查了最新的 '+r.scanned+' 封，结果可能不全。')
    if(unreplied&&!r.sentChecked)lines.push('没有找到“已发送”文件夹，是否回复过只按邮箱自带标记判断，可能不准。')
    return {result:lines.join('\n'),messages:r.messages}
  }
})
registerTool({name:'send_reply',label:'发送回复',policy:'ask',external:true,
  description:'把本工单的回复草稿发给选中邮件的发件人，每次都需要人工核对完整内容后批准。',
  execute:async(_,{mailbox,mail,key})=>{
    if(mailbox.account!==mail.from||mailbox.live!==mail.live)throw fail('发信账号在批准后发生了变化，没有发送，请重新提交。')
    const receipt=await mailbox.send(mail,key)
    return {receipt,result:sentText(mail,receipt)}
  }
})
export function sentText(mail,receipt){
  return (receipt.duplicate?'相同内容此前已发送，本次没有重复发送':receipt.live?'邮件服务已受理':'演示发送，邮件没有真的发出')+
    ' · 收件人 '+mail.to+' · 主题 '+mail.subject+(receipt.id?' · 编号 '+receipt.id:'')
}
