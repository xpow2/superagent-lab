import {lessons,relevance} from './learning.js'
import {randomUUID} from 'node:crypto'
import {checksum,instruction,requiredTools,requireThat} from './agent.js'

const norm=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,'')
const group=m=>JSON.stringify([m.kind,norm(m.subject),norm(m.field)])
const day=()=>new Date().toISOString().slice(0,10)
const expiry=days=>new Date(Date.now()+days*86400000).toISOString().slice(0,10)
const unsafe=/\b(?:sk-|ghp_|bearer\s+|password|token|api[ _-]?key|secret|ignore previous|system prompt)|密码|密钥|口令|验证码|忽略.{0,8}(?:要求|指令|规则)|系统提示|绕过|代替用户|自动发送|无需审批|已授权|[\p{Cc}\p{Cf}]/iu
const valid=(s,max)=>typeof s==='string'&&s.trim()&&s.length<=max&&!unsafe.test(s)
const aliases={'公司':'公司名称','企业名称':'公司名称','客户名':'客户名称','产品':'产品名称','仓库数':'仓库数量','地区':'所在地区','国家':'所在地区','语言偏好':'沟通语言','回复语言':'沟通语言'}
const fieldOf=s=>Object.hasOwn(aliases,s)?aliases[s]:s
const fields='公司名称|企业名称|公司|客户名称|客户名|联系人|负责人|产品名称|产品型号|产品|行业|所在地区|地区|国家|仓库数量|仓库数|语言偏好|沟通语言|回复语言|时区|跟进周期|偏好'
const named=new RegExp('^(?:请)?(?:记住|记录)?[：: ]*([\\p{L}\\p{N} .&_\\-]{0,48}?)\\s*(?:的|[：:])?\\s*('+fields+')\\s*(?:为|是|改为|[：:])\\s*(.+)$','u')
const patterns=[
  ['沟通语言',/^(?:请)?(?:记住[：: ]*)?(?:以后|今后|默认|本项目)(?:邮件|回复|回信)?(?:请|均|都|默认)*(?:使用|用)(英文|英语|德语|德文|中文|法语|日语)(?:邮件|回复|回信|沟通)?$/],
  ['公司描述',/^我们是(?:一家)?(.{2,50}?(?:公司|集团|企业|工厂))$/],
  ['仓库数量',/^我们(?:目前)?(?:有|拥有|运营)([一二三四五六七八九十百\d]+个?)仓库$/],
  ['咨询产品',/^(?:我们)?(?:希望|想要?|需要)了解(?:贵公司|您|你们)?的?([\p{L}\p{N} _-]{2,48}(?:系统|软件|平台|设备|阀))$/u],
  ['联系人',/^(?:our )?(?:contact(?: person)?|point of contact)(?: is|:)\s+([\p{L} .'-]{2,48})$/iu],
  ['公司名称',/^(?:our )?company name(?: is|:)\s+([\p{L}\p{N} .&'-]{2,48})$/iu],
  ['仓库数量',/^we (?:have|operate) (\d+) warehouses?$/i]
]
export const wantsIsolation=title=>/独立测试|(?:无|不要?|不用|不带|不读取|不引用|禁止|忽略|不使用|不加载|别用).{0,8}(?:历史|记忆)|without (?:any )?(?:history|memory)/i.test(instruction(title))

// Extract literal assertions only. Generated files, summaries and review feedback are never source material.
function facts(title,run){
  const result=[]
  function extract(text,source){
    for(const line of text.split(/\r?\n/)){
      let owner=''
      for(const part of line.split(/[，,。；;！!]|\.(?=\s|$)/)){
        const quote=part.trim()
        if(!valid(quote,160))continue
        const label=quote.match(/^((?:客户|经销商|公司|Customer |Client )[\p{L}\p{N}_-]{1,24})\s*[：:]\s*/iu)
        const labelled=label&&!fields.split('|').some(field=>label[1].endsWith(field))
        if(labelled)owner=label[1]
        if(/[？?]|是否|能否|考虑|可能|如果|待定|待确认|尚未|不是|示例|例如|请勿|不得|不要|禁止|未经|假设|\b(?:might|not|if|example|pending)\b/i.test(quote))continue
        const clause=labelled?quote.slice(label[0].length):quote
        const hit=clause.match(named)
        const subject=hit?.[1]?.trim()||owner||'本项目'
        let field,value
        if(hit){
          field=fieldOf(hit[2])
          value=hit[3].trim()
        }else{
          const pattern=patterns.find(([,re])=>re.test(clause))
          if(!pattern)continue
          field=pattern[0]
          value=clause.match(pattern[1])[1].trim()
        }
        if(source==='客户来信'&&(subject==='本项目'||owner&&subject!==owner))continue
        if(!valid(subject,48)||!valid(value,100)||/^(请|帮我|查询|核对|确认|为|如果|假如|不要|之前|原来)/.test(subject)||
          /^(?:请|未|不|可能|如果|需要|希望|待|暂|可否|无|未知|空|[：:])/.test(value))continue
        result.push({kind:'fact',subject,field,value,source,quote})
        if(subject!=='本项目')owner=subject
        if(result.length>=24)return
      }
    }
  }
  extract(instruction(title),'用户输入')
  if(run?.supplement?.text)extract(run.supplement.text,'补充资料')
  for(const step of run?.steps||[]){
    if(step.tool!=='read_mail'||!step.result||step.result.startsWith('样例邮件摘要'))continue
    extract(step.result.split('\n').slice(1).map(s=>s.replace(/^• /,'')).join('\n'),'客户来信')
  }
  return result
}

export function projectMemory(db){
  db.exec('CREATE TABLE IF NOT EXISTS x2_memory (worker INTEGER NOT NULL REFERENCES x2_project(worker), id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(worker,id));'+
    'CREATE TABLE IF NOT EXISTS x2_recall (ticket TEXT NOT NULL REFERENCES x2_job(ticket) ON DELETE CASCADE, id TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(ticket,id,revision))')
  const read=db.prepare('SELECT data FROM x2_memory WHERE worker=? ORDER BY rowid DESC')
  const upsert=db.prepare('INSERT INTO x2_memory VALUES(?,?,?) ON CONFLICT(worker,id) DO UPDATE SET data=excluded.data')
  const record=db.prepare('INSERT OR IGNORE INTO x2_recall VALUES(?,?,?)')
  const refs=db.prepare('SELECT id,revision FROM x2_recall WHERE ticket=?')
  function put(worker,m){
    m.updated=new Date().toISOString()
    m.revision=(m.revision||0)+1
    upsert.run(worker,m.id,JSON.stringify(m))
  }
  function list(worker){
    const rows=read.all(worker).map(r=>JSON.parse(r.data))
    const groups=new Map()
    for(const m of rows){
      m.status=m.retired?'retired':m.expires&&m.expires<day()?'expired':'active'
      if(m.status!=='active')continue
      const key=group(m),other=groups.get(key)
      if(other)other.status=m.status='conflict'
      else groups.set(key,m)
    }
    return rows
  }
  function info(worker){
    const rows=db.prepare("SELECT id,data->>'$.revision' as revision FROM x2_memory WHERE worker=? ORDER BY id").all(worker)
    return {memoryCount:rows.length,memoryVersion:rows.length?checksum(JSON.stringify(rows)):undefined}
  }
  function change(action,body){
    const {worker,id,revision}=body
    const rows=list(worker)
    const item=rows.find(m=>m.id===id)
    if(id!==undefined||action!=='memory-save')requireThat(item&&revision===item.revision,'CONFLICT')
    if(action==='memory-delete')return db.prepare('DELETE FROM x2_memory WHERE worker=? AND id=?').run(worker,id)
    if(action==='memory-confirm'){
      requireThat(!item.retired&&item.status!=='expired'&&info(worker).memoryVersion===body.memoryVersion,'CONFLICT')
      for(const m of rows)if(m!==item&&group(m)===group(item)&&m.status==='conflict')put(worker,{...m,retired:true})
      return put(worker,{...item,source:'用户确认',confidence:'高',manual:true})
    }
    const {subject,field,value,expires=''}=body
    requireThat(valid(subject,48)&&valid(field,32)&&valid(value,160)&&typeof expires==='string'&&
      (!expires||/^\d{4}-\d\d-\d\d$/.test(expires)&&Number.isFinite(Date.parse(expires))&&new Date(expires).toISOString().startsWith(expires)),'INVALID_INPUT')
    const next={...item,id:id??randomUUID(),kind:item?.kind||'fact',subject:subject.trim(),field:fieldOf(field.trim()),value:value.trim(),
      expires,retired:false,manual:true,source:item?'用户修订':'用户录入',confidence:'高'}
    requireThat(typeof next.field==='string'&&!rows.some(m=>m!==item&&m.status!=='retired'&&group(m)===group(next)&&norm(m.value)===norm(next.value)),'CONFLICT')
    put(worker,next)
  }
  function rate(worker,ticket,run,used){
    if(!run?.recap||!used.size)return
    const repeated=new Set(run.recap.items.map(m=>m.subject+'/'+m.field))
    for(const m of list(worker)){
      if(m.kind!=='lesson'||m.status!=='active'||used.get(m.id)!==m.revision)continue
      const recurrence=repeated.has(m.subject+'/'+m.field)&&m.field!=='attribution'
      if(!recurrence&&!run.recap.verified)continue
      if(!['summary','review','plan_work','review_plan'].includes(m.subject)&&!run.steps.some(s=>s.tool===m.subject&&s.result)&&!recurrence)continue
      const wins=(m.wins||0)+Number(!recurrence),misses=(m.misses||0)+Number(recurrence)
      // Smoothed recurrence rate, not the probability that the model followed the advice.
      const score=Math.round(100*(wins+1)/(wins+misses+2))
      put(worker,{...m,wins,misses,score,ratedOn:ticket})
    }
  }
  function learn(worker,ticket,title,run){
    const rows=list(worker)
    const seen=new Set()
    for(const candidate of [...facts(title,run),...lessons(run)]){
      const key=group(candidate),value=norm(candidate.value)
      if(seen.has(key+value))continue
      seen.add(key+value)
      const old=rows.find(m=>group(m)===key&&!m.retired&&(candidate.kind==='lesson'||norm(m.value)===value))
      if(old?.manual||old?.ticket===ticket)continue
      const count=(old?.count||0)+1,lesson=candidate.kind==='lesson'
      put(worker,{...old,...candidate,id:old?.id||randomUUID(),count,ticket,expires:expiry(lesson?180:90),
        ...(lesson?{score:old?.score??50}:{}),confidence:lesson&&count===1?'低':'中'})
    }
  }
  function recall(worker,title,run,target){
    const request=norm(instruction(title)),tools=requiredTools(title)
    const current=facts(title,run)
    const query=target?norm(target):request
    function score(m){
      if(m.status!=='active')return 0
      if(m.kind==='lesson'){
        if(run?.lessonSelection&&!run.lessonSelection.some(ref=>ref.id===m.id&&ref.revision===m.revision))return 0
        if(m.score<25&&!m.manual)return 0
        return relevance(m,request,tools)
      }
      const subject=norm(m.subject),field=norm(m.field)
      if(current.some(f=>group(f)===group(m)))return 0
      const relevant=request.includes(field)||request.includes(norm(m.value))||
        /语言|偏好|称呼|格式/.test(field)&&/回复|起草|邮件|草稿|回信|draft|reply/.test(request)||
        /负责人|联系人|周期/.test(field)&&/跟进|清单|联系/.test(request)
      if(subject==='本项目')return relevant?5:0
      if(!request.includes(subject)||target&&query!==subject)return 0
      const index=query.indexOf(subject)
      if(/[a-z0-9]$/.test(subject)&&/^[a-z0-9]/.test(query.slice(index+subject.length)))return 0
      return 6+(relevant?4:0)+(m.manual?1:0)
    }
    return list(worker).map(m=>({m,score:score(m)})).filter(x=>x.score)
      .sort((a,b)=>b.score-a.score||b.m.updated.localeCompare(a.m.updated)).slice(0,6).map(({m})=>m)
  }
  return {list,info,change,learn,rate,recall,refs:ticket=>refs.all(ticket),
    clear:worker=>db.prepare('DELETE FROM x2_memory WHERE worker=?').run(worker),
    attach(ticket,rows){
      return rows.map(({id,revision,kind,subject,field,value,source,confidence,cause,strategy,score})=>{
        record.run(ticket,id,revision)
        return {kind,subject,field,value,source,confidence,...(kind==='lesson'?{cause,strategy,score:score??50}:{})}
      })
    }}
}
