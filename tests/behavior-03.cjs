const assert = require('node:assert/strict')
const { chromium } = require(process.env.UNLOAD_PLAYWRIGHT || 'playwright')
const base = process.env.UNLOAD_URL || 'http://127.0.0.1:5173/'
const date = new Date('2026-12-08T08:30:00+08:00')
const response = (content, tools) => ({ choices: [{finish_reason: tools ? 'tool_calls' : 'stop', message: {content, tool_calls: tools}}] })
const call = (id, name, args) => ({id, type:'function', function:{name,arguments:JSON.stringify(args)}})

async function run() {
  const browser = await chromium.launch({executablePath:process.env.UNLOAD_BROWSER})
  try {
    const page = await browser.newPage({viewport:{width:1280,height:900},timezoneId:'Asia/Shanghai'})
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(6500)
    await page.clock.setFixedTime(date)
    await page.goto(base)
    const input = page.locator('#thought')
    const button = name => page.getByRole('button',{name,exact:true})
    const read = () => page.evaluate(async () => (await import('/src/storage.ts')).loadState())
    assert.deepEqual((await read()).calendar, [])
    await input.fill('今天有点累，不想动。')
    await button('发送').click()
    await page.getByRole('alert').getByText(/需要 DeepSeek/).waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0)
    assert.equal((await read()).items.length, 0)
    await page.evaluate(async () => {
      const { loadState } = await import('/src/storage.ts')
      const { syncCalendarTasks } = await import('/src/calendarSync.ts')
      const state = await loadState()
      const task = (id,title,minutes,fields={}) => ({id,title,minutes,category:'task',status:'active',priority:'normal',notes:'',
        createdAt:'2026-12-08T00:00:00.000Z',updatedAt:'2026-12-08T00:00:00.000Z',...fields})
      const seed = id => ({id,title:'试验种子 '+id,target:'2026-12-08',notes:'DEMO',source:'mock-seed'})
      const calendar = [seed('pristine'), seed('edited'), {id:'custom',title:'用户手动日历',target:'2026-12-08',notes:'',source:'mock-user'}]
      const fixture = syncCalendarTasks({...state,calendar,items:[
        task('hard','课程作业交稿',45,{due:'2026-12-08',priority:'high',work:{kind:'focus'}}),
        task('art','展板排版',140,{work:{kind:'design',targetDay:'2026-12-10'}}),
        task('msg1','回复老师',10),task('msg2','回复同学',12),
        task('study','英语复习',60,{work:{kind:'study'}}),
        task('depends','确认提交材料',15,{work:{dependsOn:['art'],kind:'admin'}}),
        task('small','整理图书借阅资料',15,{priority:'low'}),
        task('done','旧完成任务',25,{status:'done'})
      ]})
      fixture.items.find(row => row.id === 'calendar-task:edited').work.worked = 4
      fixture.companion.chat = [{id:'old-turn',role:'user',text:'迁移历史对话'}]
      fixture.companion.goals = [{id:'goal-old',title:'用户目标',notes:'',bufferDays:1,calendarId:'edited'}]
      fixture.companion.memories.push({id:'old-memory',kind:'habit',topic:'旧记忆',detail:'保留',evidence:'explicit'})
      fixture.sources = [{id:'old-source',text:'旧思绪',createdAt:'2026-12-08T00:00:00.000Z'}]
      const { calendar: calendarRows, companion, calendarMigration, ...workspace } = fixture
      await new Promise((resolve,reject) => {
        const req=indexedDB.open('unload-local',2)
        req.onerror=reject
        req.onsuccess=()=>{
          const tx=req.result.transaction(['workspace','companion','mockCalendar'],'readwrite')
          for (const [key,val] of Object.entries({workspace,companion,mockCalendar:calendarRows})) tx.objectStore(key).put(val,'state')
          tx.oncomplete=()=>{req.result.close();resolve()}
          tx.onabort=reject
        }
      })
    })
    await page.reload()
    let state = await read()
    assert.deepEqual(state.calendarMigration && {seeds:state.calendarMigration.seeds, removed:state.calendarMigration.removed, retained:state.calendarMigration.retained, custom:state.calendarMigration.custom},{seeds:2,removed:1,retained:1,custom:1})
    assert.deepEqual(state.calendar.map(row=>row.id),['custom'])
    assert(!state.items.some(row=>row.id === 'calendar-task:pristine'))
    const edited = state.items.find(row=>row.id === 'calendar-task:edited')
    assert.equal(edited.work.worked,4)
    assert.equal(edited.calendarLink,undefined)
    assert.equal(state.companion.goals[0].calendarId,undefined)
    assert.equal(state.companion.goals[0].id,'goal-old')
    assert(state.companion.memories.some(row=>row.id==='old-memory'))
    assert(state.companion.chat.some(row=>row.id==='old-turn'))
    const revision = state.revision
    const archives = await page.evaluate(() => new Promise((resolve,reject) => {
      const req = indexedDB.open('unload-local',2)
      req.onerror=reject
      req.onsuccess=()=>{
        const keys=req.result.transaction('workspace').objectStore('workspace').getAllKeys()
        keys.onsuccess=()=>{req.result.close();resolve(keys.result.filter(key=>String(key).startsWith('seed-archive-')).length)}
      }
    }))
    assert.equal(archives,1)
    assert.equal((await read()).revision,revision)
    console.log('PASS migration 2 seed / 1 clean task removed / 1 edited task and 1 custom event retained; backup, user records, refresh')

    const layouts = []
    for (const width of [360,390,430,768,1024,1280,1440]) {
      await page.setViewportSize({width,height:900})
      const layout = await page.evaluate(()=>{
        const cloud=document.querySelector('.workspace-grid > .cloud-page').getBoundingClientRect()
        const rail=document.querySelector('.today-rail').getBoundingClientRect()
        return {side:rail.x > cloud.right && Math.abs(cloud.top-rail.top)<8,
          stacked:rail.y >= cloud.bottom, clear:document.documentElement.scrollWidth<=innerWidth}
      })
      assert(layout.clear && (width>=960 ? layout.side : layout.stacked),width+' '+JSON.stringify(layout))
      layouts.push(width)
    }
    console.log('PASS home layouts ' + layouts.join('/'))

    await page.getByRole('link',{name:'设置',exact:true}).click()
    await page.locator('#api-key').fill('fixture-only')
    await button('保存配置').click()
    await page.getByRole('navigation').getByRole('link',{name:'今天',exact:true}).click()
    let toolLoops=0, remembered=false, focus=false
    await page.route('**/api/deepseek', async route=>{
      const payload=route.request().postDataJSON().payload
      const user=payload.messages.findLast(msg=>msg.role==='user')?.content
      const sys=payload.messages[0].content
      if (sys.includes('沟通与确认')) remembered=true
      if (user==='那刚才那个先做什么？') focus=sys.includes('"activeGoals":["art"]')
      if (payload.messages.at(-1).role==='tool') toolLoops++
      if (user==='今天怎么样？' && !payload.messages.some(msg=>msg.role==='tool')) {
        return route.fulfill({json:response(null,[call('calendar-read','read_calendar',{})])})
      }
      if (user==='今天有点累，不想动。' && !payload.messages.some(msg=>msg.role==='tool')) {
        return route.fulfill({json:response(null,[call('unauthorized','submit_turn',{
          intents:['vent','create','plan'], proposal:{ tasks:[{title:'误建任务'}],memories:[{kind:'preference',topic:'误存',detail:'误存'}]}
        })])})
      }
      if (/精力很低|先做什么/.test(user) && payload.tools && !payload.messages.some(msg=>msg.role==='tool')) {
        return route.fulfill({json:response(null,[call('plan','submit_turn',{intents:['plan','energy_change'],summary:'低负荷安排'})])})
      }
      return route.fulfill({json:response('我们先留一点余地。')})
    })
    async function send(text) {
      await input.fill(text)
      await button('发送').click()
      await page.waitForFunction(()=>document.querySelector('#thought')?.value==='')
      return read()
    }
    const count=state.items.length, memories=state.companion.memories.length
    state=await send('今天有点累，不想动。')
    assert.equal(state.items.length,count)
    assert.equal(state.companion.memories.length,memories)
    assert(!state.companion.dialogue.pendingProposal)
    assert.equal(await page.getByRole('dialog').count(),0)
    await send('我刚才突然想到一个点子。')
    assert.equal((await read()).items.length,count)
    state=await send('帮我记住，我不喜欢每句话都要确认。')
    assert(state.companion.memories.some(row=>row.topic==='沟通与确认'))
    await send('最近有点焦虑，只想聊聊。')
    assert(remembered)
    assert.equal(await page.getByRole('dialog').count(),0)
    state=await send('今天怎么样？')
    assert(toolLoops>=2)
    assert(state.companion.chat.at(-1).text.includes('课程作业交稿'))
    await send('展板排版的素材我已经准备好了。')
    await send('我去泡杯茶。')
    await send('今天外面很安静。')
    state=await send('那刚才那个先做什么？')
    assert(focus)
    assert(state.companion.dialogue.pendingProposal)
    await send('取消草稿')
    state=await send('我今天精力很低，帮我安排。')
    assert.equal(state.companion.dialogue.pendingProposal?.state.preferences.energy ?? state.preferences.energy,'low')
    const modes=await page.evaluate(async () => {
      const { loadState }=await import('/src/storage.ts')
      const { schedule }=await import('/src/scheduler.ts')
      const state=await loadState()
      return ['low','normal','high'].map(energy=> {
        const result=schedule({...state,preferences:{...state.preferences,energy}},'2026-12-08',new Date())
        return {energy,rows:result.today.map(row=>[row.item.id,row.slot,row.minutes,row.breakAfter]),
          capacity:result.capacity.reduce((a,b)=>a+b.minutes,0)}
      })
    })
    assert(modes.every(mode=>mode.rows.some(row=>row[0]==='hard')))
    assert(modes[0].capacity<modes[1].capacity && modes[1].capacity<modes[2].capacity)
    assert(new Set(modes.map(mode=>JSON.stringify(mode.rows))).size>1)
    console.log('PASS three energy schedules ' + modes.map(mode=>mode.energy+' '+mode.rows.reduce((n,row)=>n+row[2],0)+'/'+mode.capacity+' min').join(', '))
    await send('取消草稿')
    state=await send('把明天交摄影作业加进任务')
    let created=state.items.find(item=>item.title==='交摄影作业')
    assert.equal(created?.due,'2026-12-09')
    assert(!state.companion.dialogue.pendingProposal)
    assert.equal(await page.getByRole('dialog').count(),0)
    await button('撤销').click()
    await page.getByText('已撤销上一次改动。',{exact:true}).waitFor()
    assert(!(await read()).items.some(row=>row.id===created.id))
    state=await send('回复老师改成20分钟。')
    assert.equal(state.items.find(row=>row.id==='msg1').minutes,20)
    state=await send('这项我已经做完了。')
    assert.equal(state.items.find(row=>row.id==='msg1').status,'done')
    state=await send('我把回复同学推到明天')
    assert.equal(state.items.find(row=>row.id==='msg2').scheduled,'2026-12-09')
    state=await send('我把课程作业交稿推到明天')
    assert.equal(state.items.find(row=>row.id==='hard').due,'2026-12-08')
    assert.equal(state.items.find(row=>row.id==='hard').scheduled,undefined)
    assert(state.companion.dialogue.pendingProposal || /还没有|风险|核对/.test(state.companion.chat.at(-1).text))
    state=await send('上午适合学不喜欢但重要的内容，下午适合创意工作。')
    const preference=await page.evaluate(async ()=>{
      const { loadState }=await import('/src/storage.ts')
      const { preferredSlot }=await import('/src/memory.ts')
      const state=await loadState()
      return ['study','art'].map(id=>preferredSlot(state.items.find(row=>row.id===id),state.companion.memories))
    })
    assert.deepEqual(preference,['morning','afternoon'])
    await page.reload()
    assert((await read()).companion.memories.some(row=>row.topic==='沟通与确认'))
    assert.equal((await read()).items.find(row=>row.id==='msg1').status,'done')
    assert.deepEqual(errors,[])
    console.log('PASS chat/authorization, genuine reads, contextual continuation, direct writes and undo, ambiguous impact guard, explicit memories, no console exceptions')
  } finally { await browser.close() }
}
run().catch(error => { console.error(error); process.exitCode=1 })

