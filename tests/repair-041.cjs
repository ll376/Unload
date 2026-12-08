const assert=require('node:assert/strict')
const {chromium}=require(process.env.UNLOAD_PLAYWRIGHT||'playwright')
const url=new URL(process.env.UNLOAD_URL||'http://127.0.0.1:5173/')
url.searchParams.set('workspace','unload-qa-041-'+Date.now().toString(36))
const correction='为什么没有排进我的今日精力中？这些都是今天必须完成的。'
const mix='交策划案，在此期间还要学英语，封面一直没做完，好心烦。'
const ppt='明天下午之前帮我完成课程PPT。'
async function run(){
  const browser=await chromium.launch({executablePath:process.env.UNLOAD_BROWSER})
  try{
    const page=await browser.newPage({timezoneId:'Asia/Shanghai',viewport:{width:1280,height:900}})
    const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    await page.clock.setFixedTime(new Date('2026-12-08T15:00:00+08:00'))
    page.setDefaultTimeout(6000)
    await page.goto(url.href)
    const button=name=>page.getByRole('button',{name,exact:true})
    const read=()=>page.evaluate(async()=> (await import('/src/storage.ts')).loadState())
    const input=page.locator('#thought')
    async function send(text){
      await input.fill(text);await input.press('Enter')
      await page.waitForFunction(()=>document.querySelector('#thought')?.value===''||document.querySelector('.chat-failure [role=alert]'))
      if(await input.inputValue()) throw Error(text+' '+await page.locator('.chat-failure [role=alert]').textContent())
      return read()
    }
    await page.getByRole('link',{name:'设置',exact:true}).click()
    await page.locator('#api-key').fill('fixture-041')
    await button('保存配置').click()
    await page.getByRole('navigation').getByRole('link',{name:'今天',exact:true}).click()
    let completedTool=0
    await page.route('**/api/deepseek',async route=>{
      const payload=route.request().postDataJSON().payload
      const text=payload.messages.findLast(msg=>msg.role==='user')?.content
      const replied=payload.messages.some(msg=>msg.role==='tool')
      if(replied) completedTool++
      if(!replied&&(text===correction||text==='帮我安排今天剩下的事情。')){
        const args={intents:['plan'],proposal:text===correction?{tasks:[{title:'为什么没有排进我的今日精力中'}]}:{}}
        return route.fulfill({json:{choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[{id:'plan',type:'function',function:{name:'submit_turn',arguments:JSON.stringify(args)}}]}}]}})
      }
      return route.fulfill({json:{choices:[{finish_reason:'stop',message:{content:'我来看看手上的事项。'}}]}})
    })
    let state=await send(mix)
    assert.deepEqual(state.items.map(row=>row.title).sort(),['完成封面','完成策划案','英语学习'].sort())
    assert(state.items.every(row=>row.sourceMessageId===state.companion.chat[0].id))
    assert(state.companion.dialogue.activeGoals.length===3)
    const ids=state.items.map(row=>row.id).sort()
    state=await send('封面大概还需要两个小时')
    assert.equal(state.items.find(row=>row.title==='完成封面').minutes,120)
    // Re-state mixed tasks, verifying idempotency and restoring the current conversation group.
    state=await send(mix)
    await send('我先喝口水。')
    state=await send(correction)
    assert.deepEqual(state.items.map(row=>row.id).sort(),ids)
    assert(state.items.every(row=>row.priority==='high'&&row.work.requiredOn==='2026-12-08'))
    assert(state.items.every(row=>row.due===undefined))
    assert(state.plan.modes.low.ids.length+state.plan.modes.low.pending.length===3)
    assert(state.plan.modes.normal.ids.length+state.plan.modes.normal.pending.length===3)
    assert(state.plan.modes.high.ids.length+state.plan.modes.high.pending.length===3)
    assert((await page.getByLabel('今日安排').textContent()).includes('完成封面'))
    assert(!state.companion.dialogue.pendingProposal)
    assert(state.companion.chat.at(-1).text.includes('重新计算计划'))
    state=await send('为什么没有排进我的今日精力？')
    assert.deepEqual(state.items.map(row=>row.id).sort(),ids)
    assert(state.companion.chat.at(-1).text.length>10)
    state=await send(ppt)
    const course=state.items.find(row=>row.title==='课程PPT')
    assert(course,JSON.stringify({titles:state.items.map(item=>item.title),reply:state.companion.chat.at(-1)?.text}))
    assert.equal(course.due,'2026-12-09')
    assert.equal(course.work.targetDay,'2026-12-09')
    assert.equal(course.work.deadlineMinute,720)
    await page.getByRole('navigation').getByRole('link',{name:'日历',exact:true}).click()
    await page.getByRole('button',{name:/^2026-12-09/}).click()
    await page.getByRole('button',{name:/课程PPT.*实际截止.*12:00/}).waitFor()
    await page.getByRole('navigation').getByRole('link',{name:'今天',exact:true}).click()
    state=await send('封面已经做好了。')
    const cover=state.items.find(row=>row.title==='完成封面')
    assert.equal(cover.status,'done')
    assert(Object.values(state.plan.modes).every(mode=>!mode.ids.includes(cover.id)&&!mode.pending.some(row=>row.id===cover.id)))
    const count=state.items.length
    state=await send('还有一个比赛要准备。')
    assert.equal(state.items.length,count)
    assert(state.companion.chat.at(-1).text.includes('需要准备什么'))
    await page.evaluate(async()=>{
      const {loadState,commitState}=await import('/src/storage.ts')
      const current=await loadState(), time=new Date().toISOString()
      await commitState({...current,items:[...current.items,{id:'manual-unknown',title:'准备调研记录',notes:'尚未掌握工作量',category:'task',
        status:'active',priority:'normal',createdAt:time,updatedAt:time,origin:'user'}]})
    })
    await page.reload()
    await page.getByRole('button',{name:/准备调研记录.*耗时待估/}).waitFor()
    state=await send('帮我安排今天剩下的事情。')
    assert(completedTool>=2)
    const timeline=await page.evaluate(async()=>{
      const {loadState}=await import('/src/storage.ts'),{schedule}=await import('/src/scheduler.ts')
      const current=await loadState()
      return ['low','normal','high'].map(energy=>{
        const plan=schedule({...current,preferences:{...current.preferences,energy}})
        return {allValid:plan.today.every(row=>row.start>=900),pending:plan.details.some(row=>row.item.id==='manual-unknown'&&row.remaining==null),
          cutoff:(()=>{const final=plan.segments.filter(row=>row.item.title==='课程PPT').at(-1);return final&&(final.date<'2026-12-09'||final.date==='2026-12-09'&&final.end<=720)})(),
          risk:plan.risks.some(row=>row.title==='课程PPT'&&row.hard)}
      })
    })
    assert(timeline.every(row=>row.allValid&&row.pending&&(row.cutoff||row.risk)),JSON.stringify(timeline))
    await page.reload()
    state=await read()
    assert(state.plan.modes.normal.pending.some(row=>row.id==='manual-unknown'))
    assert(state.items.some(row=>row.title==='课程PPT'&&row.work.deadlineMinute===720))
    assert(!state.items.some(row=>row.category==='task'&&/为什么|还有一个比赛/.test(row.title)))
    assert.deepEqual(errors,[])
    const repaired=await page.evaluate(async()=>{
      const {loadState}=await import('/src/storage.ts')
      const previous=await loadState()
      const raw='为什么没有排进我的今日精力中，这些都是今天必须要完成的'
      const stamp='2026-12-08T05:00:00.000Z'
      const base={title:'为什么没有排进我的今日精力中',category:'task',notes:raw,status:'active',priority:'normal',createdAt:stamp,updatedAt:stamp,
        origin:'agent',sourceId:'old-041'}
      await new Promise((resolve,reject)=>{
        const opening=indexedDB.open(new URLSearchParams(location.search).get('workspace'),2)
        opening.onerror=reject
        opening.onsuccess=()=>{
          const db=opening.result
          const tx=db.transaction('workspace','readwrite'), store=tx.objectStore('workspace'), get=store.get('state')
          get.onsuccess=()=>{const record=get.result;delete record.taskRepair041
            store.put({...record,sources:[...record.sources,{id:'old-041',text:raw,createdAt:stamp}],
              items:[...record.items,{...base,id:'bad-041'},{...base,id:'edited-041',updatedAt:'2026-12-08T06:00:00.000Z'}]},'state')}
          tx.oncomplete=()=>{db.close();resolve()};tx.onabort=reject
        }
      })
      const state=await loadState()
      const entry=await new Promise((resolve,reject)=>{
        const opening=indexedDB.open(new URLSearchParams(location.search).get('workspace'),2)
        opening.onerror=reject
        opening.onsuccess=()=>{const request=opening.result.transaction('workspace').objectStore('workspace').get('task-repair-041')
          request.onsuccess=()=>{opening.result.close();resolve(request.result)};request.onerror=reject}
      })
      return {receipt:state.taskRepair041, backup:entry?.items.map(row=>row.id), removed:!state.items.some(row=>row.id==='bad-041'),
        preserved:state.items.some(row=>row.id==='edited-041')&&state.items.some(row=>row.id==='manual-unknown'),
        hadValid:previous.items.some(row=>row.id==='manual-unknown')}
    })
    assert.deepEqual(repaired,{receipt:{removed:1,retained:1},backup:['bad-041'],removed:true,preserved:true,hadValid:true})
    console.log('PASS 迁移备份明确误写，保留编辑项、真实任务及原始消息')
    console.log('PASS A–G：分句提取、来源消息、既有任务优先级及完成、PPT 日期与 12:00 约束、澄清、三档实时与待估、日历及刷新')
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})

