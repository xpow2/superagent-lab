import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {openWorkspace} from '../workspace.js'
import {openContent,demoContent} from '../content.js'
import {requiredTools} from '../agent.js'

const flush=()=>new Promise(resolve=>setImmediate(resolve))
async function drive(ws,count=20){
  for(let i=0;i<count;i++){ws.tick();await flush()}
}
const autonomous=(text,worker=1)=>({worker,text,auto:true,request:randomUUID()})
const reply=(status,body)=>new Response(typeof body==='string'?body:JSON.stringify(body),{status})

// A fake provider that records every request. Tests never reach the network.
function provider(routes){
  const calls=[]
  const request=async(url,options={})=>{
    const href=String(url)
    calls.push({url:href,method:options.method||'GET',headers:options.headers||{},body:options.body})
    for(const [pattern,answer] of routes)if(pattern.test(href))return typeof answer==='function'?answer(href,options):answer()
    throw new Error('unexpected '+href)
  }
  return {calls,request}
}
const falImage=(status=['IN_QUEUE','COMPLETED'])=>{
  let polls=0
  return [
    [/^https:\/\/queue\.fal\.run\/fal-ai\/flux\/dev$/,()=>reply(200,{request_id:'req-1',
      status_url:'https://queue.fal.run/fal-ai/flux/requests/req-1/status',response_url:'https://queue.fal.run/fal-ai/flux/requests/req-1'})],
    [/requests\/req-1\/status$/,()=>reply(200,{status:status[Math.min(polls++,status.length-1)]})],
    [/requests\/req-1$/,()=>reply(200,{images:[{url:'https://v3.fal.media/files/poster.png',width:1024,height:1024}]})]
  ]
}
function database(t,content){
  const dir=mkdtempSync(join(tmpdir(),'x2-content-'))
  const file=join(dir,'project.sqlite')
  let ws=openWorkspace(file,{content})
  t.after(()=>{ws.close();rmSync(dir,{recursive:true,force:true})})
  return {get ws(){return ws},reopen(next=content){ws.close();return ws=openWorkspace(file,{content:next})}}
}

test('只有用户指令要求素材、图片或视频时才列入必交工具，否定和引用的邮件不算',()=>{
  assert.deepEqual(requiredTools('生成一张新品发布的主视觉海报'),['generate_image'])
  assert.deepEqual(requiredTools('帮我为这个产品制作一个 30 秒的社交媒体宣传视频'),['generate_video'])
  assert.deepEqual(requiredTools('找几张工业阀门的素材照片'),['search_assets'])
  assert.deepEqual(requiredTools('总结邮件，不要生成海报'),['read_mail'])
  assert.deepEqual(requiredTools('总结邮件：客户希望我们生成一段宣传视频'),['read_mail'])
})

test('本地规则检索素材时只保留主题词',async t=>{
  const {calls,request}=provider([[/pixabay\.com\/api\//,()=>reply(200,{hits:[{pageURL:'https://pixabay.com/photos/v-1/',user:'a',tags:'valve',largeImageURL:'https://cdn.pixabay.com/1.jpg'}]})]])
  const ws=database(t,openContent({PIXABAY_KEY:'k'},{request})).ws
  ws.change('task',autonomous('找几张工业阀门的素材照片'))
  await drive(ws,30)
  assert.equal(ws.snapshot()[0].tasks[0].state,'completed')
  const url=new URL(calls[0].url)
  assert.equal(url.searchParams.get('q'),'工业阀门')
  assert.equal(url.searchParams.get('image_type'),'photo')
})

test('演示模式不联网，结果标明是演示并附带清单',async()=>{
  const content=demoContent()
  assert.deepEqual(content.live,{search:false,image:false,video:false})
  const out=await content.image({prompt:'valve poster',size:'square'})
  assert.match(out.result,/演示/)
  assert.equal(out.file.name,'图片结果.txt')
  assert.equal(out.media,undefined)
  assert.match(content.detail('video'),/不计费/)
})

test('Pixabay 检索只带安全搜索和必要参数，过滤非 https 链接，错误码转成可读原因',async()=>{
  const {calls,request}=provider([[/pixabay\.com\/api\/videos\//,()=>reply(200,{hits:[
    {pageURL:'https://pixabay.com/videos/valve-1/',user:'anna',tags:'valve, pipe',duration:12,videos:{medium:{url:'https://cdn.pixabay.com/video/1.mp4'}}},
    {pageURL:'https://pixabay.com/videos/bad/',user:'x',tags:'bad',videos:{medium:{url:'http://insecure/2.mp4'}}}
  ]})]])
  const content=openContent({PIXABAY_KEY:'pixabay-test-key'},{request})
  const out=await content.search({query:'industrial valve',kind:'video'})
  const url=new URL(calls[0].url)
  assert.equal(url.searchParams.get('safesearch'),'true')
  assert.equal(url.searchParams.get('q'),'industrial valve')
  assert.equal(url.searchParams.get('lang'),null)
  await content.search({query:'工业阀门',kind:'video'})
  assert.equal(new URL(calls[1].url).searchParams.get('lang'),'zh')
  assert.match(out.result,/找到 1 条视频/)
  assert.deepEqual(out.media,[{kind:'video',url:'https://cdn.pixabay.com/video/1.mp4',page:'https://pixabay.com/videos/valve-1/'}])
  assert.doesNotMatch(out.result+out.file.content,/pixabay-test-key/)
  const denied=openContent({PIXABAY_KEY:'k'},{request:async()=>reply(401,'bad key')})
  await assert.rejects(denied.search({query:'a',kind:'photo'}),{code:'CONTENT_KEY'})
  const empty=openContent({PIXABAY_KEY:'k'},{request:async()=>reply(200,{hits:[]})})
  await assert.rejects(empty.search({query:'a',kind:'photo'}),{code:'CONTENT_EMPTY'})
})

test('fal.ai 队列：提交、轮询到完成再取结果，只跟随 queue.fal.run 的地址',async()=>{
  const {calls,request}=provider(falImage(['IN_QUEUE','IN_PROGRESS','COMPLETED']))
  const content=openContent({FAL_KEY:'fal-test-key'},{request,interval:1})
  const out=await content.image({prompt:'a steel ball valve on a dark background',size:'landscape'})
  assert.deepEqual(calls.map(c=>c.method),['POST','GET','GET','GET','GET'])
  assert.equal(calls[0].headers.Authorization,'Key fal-test-key')
  assert.deepEqual(JSON.parse(calls[0].body),{prompt:'a steel ball valve on a dark background',image_size:'landscape_16_9',num_images:1})
  assert.deepEqual(out.media,[{kind:'image',url:'https://v3.fal.media/files/poster.png'}])
  assert.match(out.file.content,/请求号 req-1/)
  assert.doesNotMatch(out.result+out.file.content,/fal-test-key/)

  const hijack=provider([[/queue\.fal\.run/,()=>reply(200,{request_id:'r',status_url:'https://evil.example/status',response_url:'https://queue.fal.run/x'})]])
  await assert.rejects(openContent({FAL_KEY:'k'},{request:hijack.request}).image({prompt:'p',size:'square'}),{code:'CONTENT_RESPONSE'})
  assert.equal(hijack.calls.length,1)
  const failed=provider(falImage(['IN_QUEUE','FAILED']))
  await assert.rejects(openContent({FAL_KEY:'k'},{request:failed.request,interval:1}).image({prompt:'p',size:'square'}),{code:'CONTENT_FAILED'})
})

test('档位决定模型，只有支持的视频模型才传画幅',async()=>{
  const seen=[]
  const request=async(url,options)=>{
    const href=String(url)
    if(options.method==='POST'){seen.push({href,body:JSON.parse(options.body)});return reply(200,{request_id:'v',status_url:'https://queue.fal.run/s',response_url:'https://queue.fal.run/r'})}
    if(href.endsWith('/s'))return reply(200,{status:'COMPLETED'})
    return reply(200,{video:{url:'https://v3.fal.media/files/clip.mp4'}})
  }
  await openContent({FAL_KEY:'k',X2_CONTENT_TIER:'performance'},{request,interval:1}).video({prompt:'p',aspect:'9:16'})
  await openContent({FAL_KEY:'k',X2_CONTENT_TIER:'economy'},{request,interval:1}).video({prompt:'p',aspect:'9:16'})
  assert.match(seen[0].href,/kling-video/)
  assert.deepEqual(seen[0].body,{prompt:'p',aspect_ratio:'9:16'})
  assert.match(seen[1].href,/ltx-video/)
  assert.deepEqual(seen[1].body,{prompt:'p'})
  assert.equal(openContent({X2_CONTENT_TIER:'unknown'}).tier,'balanced')
})

test('没有 fal.ai 时改用硅基流动：图片直接返回，视频提交后查询状态',async()=>{
  const {calls,request}=provider([
    [/siliconflow\.cn\/v1\/images\/generations$/,()=>reply(200,{images:[{url:'https://sc-maas.oss.example.com/kolors.png'}]})],
    [/siliconflow\.cn\/v1\/video\/submit$/,()=>reply(200,{requestId:'sf-1'})],
    [/siliconflow\.cn\/v1\/video\/status$/,(()=>{let n=0;return ()=>reply(200,n++?{status:'Succeed',results:{videos:[{url:'https://sc-maas.oss.example.com/wan.mp4'}]}}:{status:'InQueue'})})()]
  ])
  const content=openContent({SILICONFLOW_KEY:'sf-test-key'},{request,interval:1})
  assert.equal(content.provider,'siliconflow')
  assert.match(content.detail('image'),/硅基流动 · Kwai-Kolors\/Kolors · 均衡档/)
  const image=await content.image({prompt:'valve',size:'portrait'})
  assert.equal(calls[0].headers.Authorization,'Bearer sf-test-key')
  assert.deepEqual(JSON.parse(calls[0].body),{model:'Kwai-Kolors/Kolors',prompt:'valve',image_size:'768x1024',batch_size:1})
  assert.deepEqual(image.media,[{kind:'image',url:'https://sc-maas.oss.example.com/kolors.png'}])
  const video=await content.video({prompt:'valve turning',aspect:'9:16'})
  assert.deepEqual(JSON.parse(calls[1].body),{model:'Wan-AI/Wan2.2-T2V-A14B',prompt:'valve turning',image_size:'720x1280'})
  assert.deepEqual(calls.slice(2).map(c=>JSON.parse(c.body)),[{requestId:'sf-1'},{requestId:'sf-1'}])
  assert.match(video.file.content,/请求号 sf-1/)
  assert.doesNotMatch(image.file.content+video.file.content,/sf-test-key/)
  assert.equal(openContent({FAL_KEY:'a',SILICONFLOW_KEY:'b'}).provider,'fal')
  assert.equal(openContent({FAL_KEY:'a',SILICONFLOW_KEY:'b',X2_CONTENT_PROVIDER:'siliconflow'}).provider,'siliconflow')
  const failed=openContent({SILICONFLOW_KEY:'k'},{request:async(url)=>String(url).endsWith('submit')?reply(200,{requestId:'x'}):reply(200,{status:'Failed',reason:'nsfw'}),interval:1})
  await assert.rejects(failed.video({prompt:'p',aspect:'16:9'}),{code:'CONTENT_FAILED'})
})

const png=Buffer.from('89504e470d0a1a0a0000000d49484452','hex')
test('OpenAI：图片返回文件内容，视频用表单提交、查询状态再下载，只在本机保存',async t=>{
  let polls=0
  const {calls,request}=provider([
    [/api\.openai\.com\/v1\/images\/generations$/,()=>reply(200,{data:[{b64_json:png.toString('base64')}],usage:{total_tokens:1234}})],
    [/api\.openai\.com\/v1\/videos$/,()=>reply(200,{id:'video_abc',status:'queued'})],
    [/api\.openai\.com\/v1\/videos\/video_abc$/,()=>reply(200,{id:'video_abc',status:polls++?'completed':'in_progress'})],
    [/api\.openai\.com\/v1\/videos\/video_abc\/content$/,()=>new Response(Buffer.from('fake-mp4'))]
  ])
  const content=openContent({OPENAI_API_KEY:'sk-openai-test',X2_CONTENT_TIER:'economy'},{request,interval:1})
  assert.equal(content.provider,'openai')
  assert.match(content.detail('video'),/OpenAI · sora-2 · 4 秒 · 经济档/)
  const image=await content.image({prompt:'valve',size:'landscape'})
  assert.deepEqual(JSON.parse(calls[0].body),{model:'gpt-image-1-mini',prompt:'valve',size:'1536x1024',quality:'low',n:1})
  assert.equal(calls[0].headers.Authorization,'Bearer sk-openai-test')
  assert.deepEqual(image.asset.data,png)
  assert.match(image.result,/1234 tokens/)
  const video=await content.video({prompt:'valve turning',aspect:'9:16'})
  const form=calls[1].body
  assert.ok(form instanceof FormData)
  assert.deepEqual(Object.fromEntries(form),{model:'sora-2',prompt:'valve turning',size:'720x1280',seconds:'4'})
  assert.equal(video.asset.data.toString(),'fake-mp4')
  assert.equal(video.asset.mime,'video/mp4')
  assert.doesNotMatch(image.file.content+video.file.content+image.result,/sk-openai-test/)
  assert.equal(openContent({OPENAI_API_KEY:'a',SILICONFLOW_KEY:'b'}).provider,'openai')
  const bad=openContent({OPENAI_API_KEY:'k'},{request:async()=>reply(200,{id:'../etc',status:'queued'}),interval:1})
  await assert.rejects(bad.video({prompt:'p',aspect:'16:9'}),{code:'CONTENT_RESPONSE'})
})

test('OpenAI 图片在工作台完成后保存在本机，只有本项目已完成的工单能打开',async t=>{
  const {request}=provider([[/images\/generations$/,()=>reply(200,{data:[{b64_json:png.toString('base64')}]})]])
  const ws=database(t,openContent({OPENAI_API_KEY:'k'},{request,interval:1})).ws
  ws.change('task',autonomous('生成一张海报'))
  const view=()=>ws.snapshot()[0].tasks[0]
  await drive(ws)
  assert.match(view().run.approval.detail,/OpenAI · gpt-image-1 · medium 质量/)
  ws.change('decide',{worker:1,id:view().id,approval:view().run.approval.id,allow:true})
  await drive(ws,30)
  assert.equal(view().state,'completed')
  assert.deepEqual(view().run.steps[1].asset,{name:'生成图片.png',mime:'image/png'})
  const saved=ws.asset(1,view().id,1)
  assert.deepEqual(readFileSync(saved.path),png)
  assert.throws(()=>ws.asset(2,view().id,1),/DENIED/)
  assert.throws(()=>ws.asset(1,view().id,0),/DENIED/)
})

test('本地规则生成海报：先审批再计费，审批框显示服务商和模型，完成后可下载清单和查看图片',async t=>{
  const {calls,request}=provider(falImage())
  const fixture=database(t,openContent({FAL_KEY:'fal-test-key'},{request,interval:1}))
  const ws=fixture.ws
  ws.change('task',autonomous('生成一张新品发布的主视觉海报'))
  const view=()=>ws.snapshot()[0].tasks[0]
  await drive(ws)
  assert.deepEqual(view().run.steps.map(s=>s.tool),['project_info','generate_image'])
  assert.equal(view().run.approval.tool,'generate_image')
  assert.match(view().run.approval.detail,/fal\.ai · fal-ai\/flux\/dev · 均衡档/)
  assert.equal(calls.length,0)
  ws.change('decide',{worker:1,id:view().id,approval:view().run.approval.id,allow:true})
  await drive(ws,40)
  assert.equal(view().state,'completed')
  const step=view().run.steps[1]
  assert.match(step.result,/图片已生成/)
  assert.deepEqual(step.media,[{kind:'image',url:'https://v3.fal.media/files/poster.png'}])
  assert.equal(calls.filter(c=>c.method==='POST').length,1)
  assert.match(ws.file(1,view().id,1).content,/fal-ai\/flux\/dev/)
  assert.deepEqual(view().run.audit.map(a=>a.decision),['allowed','pending','approved'])
  assert.doesNotMatch(JSON.stringify(ws.snapshot()),/fal-test-key/)
})

test('拒绝生成不调用服务商；服务商失败不重试；重启时未完成的生成标记失败且不重新提交',async t=>{
  let answer=()=>reply(402,'no credit')
  const {calls,request}=provider([[/queue\.fal\.run/,()=>answer()]])
  const fixture=database(t,openContent({FAL_KEY:'k'},{request,interval:1}))
  let ws=fixture.ws
  const view=()=>ws.snapshot()[0].tasks[0]
  const approve=allow=>ws.change('decide',{worker:1,id:view().id,approval:view().run.approval.id,allow})

  ws.change('task',autonomous('生成一张海报'))
  await drive(ws)
  approve(false)
  assert.equal(view().state,'failed')
  assert.equal(calls.length,0)

  ws.change('task',autonomous('生成一张海报'))
  await drive(ws)
  approve(true)
  await drive(ws,30)
  assert.equal(view().state,'failed')
  assert.match(view().report,/余额或额度不足/)
  assert.equal(calls.length,1)

  answer=()=>new Promise(()=>{})
  ws.change('task',autonomous('帮我做一个竖屏宣传视频'))
  await drive(ws)
  approve(true)
  await drive(ws,10)
  assert.equal(view().state,'running')
  assert.equal(calls.length,2)
  assert.match(calls[1].url,/hailuo/)
  ws=fixture.reopen()
  await drive(ws,10)
  assert.equal(view().state,'failed')
  assert.match(view().report,/没有自动重试/)
  assert.equal(calls.length,2)
})

test('连接模型时由模型写英文提示词，参数不合规则停止且不计费',async t=>{
  const {calls,request}=provider(falImage())
  const ws=database(t,openContent({FAL_KEY:'k'},{request,interval:1})).ws
  const turns=[]
  let args={prompt:'A sleek industrial ball valve, studio lighting, dark background',size:'portrait'}
  const client=async(p,q,h,s,turn)=>{
    turns.push(turn?.tool)
    if(turn?.tool==='plan_work')return {state:'call',name:'plan_work',args:{steps:[{tool:'generate_image',title:'生成海报'}]}}
    if(turn?.tool==='generate_image')return {state:'call',name:'generate_image',args}
    return {state:'ready',summary:'海报已生成。'}
  }
  const view=()=>ws.snapshot()[0].tasks[0]
  ws.change('task',{...autonomous('生成一张竖版海报'),model:'deepseek-flash'},client)
  await drive(ws)
  ws.change('decide',{worker:1,id:view().id,approval:view().run.approval.id,allow:true},client)
  await drive(ws,40)
  assert.equal(view().state,'completed')
  assert.deepEqual(turns,['plan_work','generate_image',undefined])
  assert.deepEqual(JSON.parse(calls[0].body),{prompt:args.prompt,image_size:'portrait_16_9',num_images:1})

  args={prompt:'p',size:'huge'}
  ws.change('task',{...autonomous('生成一张海报'),model:'deepseek-flash'},client)
  await drive(ws)
  ws.change('decide',{worker:1,id:view().id,approval:view().run.approval.id,allow:true},client)
  await drive(ws,20)
  assert.equal(view().state,'failed')
  assert.equal(calls.filter(c=>c.method==='POST').length,1)
})
