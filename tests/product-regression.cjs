const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const { chromium, devices } = require(process.env.UNLOAD_PLAYWRIGHT || 'playwright')
const base = (process.env.UNLOAD_URL || 'http://127.0.0.1:5173/').replace(/\/$/, '')
const date = '2026-12-08'
const fixed = new Date('2026-12-08T08:30:00+08:00')
const report = result => console.log('PASS ' + result)
const response = (content, calls) => ({ choices: [{ finish_reason: calls ? 'tool_calls' : 'stop', message: { content, tool_calls: calls } }] })

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.UNLOAD_BROWSER })
  try {
    const context = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 840 }, timezoneId: 'Asia/Shanghai' })
    const page = await context.newPage()
    page.setDefaultTimeout(6500)
    const failures = []
    page.on('pageerror', e => failures.push(e.message))
    await page.clock.setFixedTime(fixed)
    await page.route('**/prepare-legacy.html', route => route.fulfill({ contentType: 'text/html', body: '<title>Isolated v2 fixture</title>' }))
    await page.goto(base + '/prepare-legacy.html')
    await page.evaluate(async today => {
      const make = (id, title, category, fields = {}) => ({ id,title,category,status:'active',priority:'normal',notes:'',
        updatedAt: today + 'T07:00:00+08:00',createdAt:today + 'T07:00:00+08:00',...fields })
      const fixture = { revision: 11, preferences: { energy:'normal',name:'验收用户' }, energyLog: [],
        items: [make('hard','验收硬截止','task',{due:today,minutes:155}), make('light-a','回复考试答疑','task',{minutes:10,scheduled:today}),
          make('light-b','确认组员交接','task',{minutes:15,scheduled:today}), make('creative','场景图制作','task',{minutes:175,scheduled:today}),
          make('external','等同学回复','waiting',{followUp:today}), make('unknown','还未估时的工作','task',{scheduled:today}),
          make('finished','已完成的记录','task',{status:'done',minutes:15})],
        sources: [{ id:'legacy-source', text:'旧版原始思绪', createdAt:today + 'T07:00:00+08:00' }] }
      await new Promise((resolve,reject) => {
        const request = indexedDB.open('unload-local', 2)
        request.onupgradeneeded = () => {
          for (const name of ['workspace','companion','mockCalendar']) request.result.createObjectStore(name)
        }
        request.onsuccess = () => {
          const db = request.result
          const transaction = db.transaction(['workspace','companion','mockCalendar'],'readwrite')
          transaction.objectStore('workspace').put(fixture,'state')
          transaction.objectStore('companion').put({ chat:[{id:'legacy-turn',role:'user',text:'旧版对话保留'}], goals: [],
            memories:[{id:'legacy-pref',kind:'preference',topic:'原记忆',detail:'旧版保留',evidence:'explicit'}],
            sessions:[], availability:{},eveningExtension:{} },'state')
          transaction.objectStore('mockCalendar').put([
            {id:'calendar-1',title:'今天关联模拟',target:today,due:'2026-12-10',notes:'验收模拟',source:'mock-user'},
            {id:'calendar-2',title:'未来关联模拟',target:'2026-12-11',notes:'验收模拟',source:'mock-user'}
          ],'state')
          transaction.oncomplete = () => { db.close(); resolve() }
          transaction.onabort = reject
        }
        request.onerror = reject
      })
    }, date)
    await page.goto(base)
    const nav = name => page.getByRole('navigation').getByRole('link', { name, exact:true }).click()
    const button = name => page.getByRole('button',{name,exact:true})
    const click = name => button(name).click()
    const read = () => page.evaluate(async () => (await import('/src/storage.ts')).loadState())
    const title = text => page.getByRole('heading',{name:text,exact:true})
    let state = await read()
    assert.equal(state.companion.chat[0].text, '旧版对话保留')
    assert.equal(state.companion.memories[0].id, 'legacy-pref')
    assert.equal(state.sources[0].id, 'legacy-source')
    assert.deepEqual(state.calendar.map(row => row.taskIds.length), [1,1])
    assert.equal(state.items.length, (await read()).items.length)
    const initialIds = state.items.map(row => row.id)
    await button('低精力').click()
    await page.getByText('精力状态已更新。').waitFor()
    await page.locator('.energy-panel').getByRole('button',{name:/验收硬截止/}).waitFor()
    assert((await read()).items.find(row => row.id === 'hard').minutes === 155)
    assert((await page.locator('.energy-panel').innerText()).includes('有截止风险'))
    await page.locator('.energy-panel').getByRole('button',{name:/验收硬截止/}).click()
    await click('开始任务')
    await click('暂停')
    await click('继续任务')
    await click('关闭')
    await click('充足精力')
    await page.getByText('精力状态已更新。').waitFor()
    assert.deepEqual((await read()).items.map(row => row.id),initialIds)
    report('v2 原始数据与 ID 保留、模拟日历去重、三档任务重排、必要工作与风险、任务开始及暂停')

    await nav('日历')
    await title('日历').waitFor()
    await button('月视图').click()
    assert.equal(await page.locator('.calendar-day').count(),42)
    await button('周视图').click()
    assert.equal(await page.locator('.calendar-day').count(),7)
    await page.getByRole('button',{name:/^2026-12-11/}).click()
    await page.getByRole('button',{name:/未来关联模拟.*目标完成/}).waitFor()
    await button('日视图').click()
    assert.equal(await page.locator('.calendar-day').count(),0)
    await click('新建任务')
    await page.getByLabel('标题').fill('日历创建回归')
    assert.equal(await page.getByLabel('安排日期').inputValue(),'2026-12-11')
    await page.getByLabel('预计耗时（分钟）').fill('20')
    await click('保存')
    await page.getByText('任务已保存，安排已更新。').waitFor()
    await click('今天')
    await click('安排已有任务')
    await page.getByRole('dialog').getByRole('button',{name:/未来关联模拟/}).click()
    assert.equal(await page.getByLabel('新的执行日期').inputValue(), date)
    await click('确认调整')
    state = await read()
    assert.equal(state.calendar.find(row => row.id === 'calendar-2').target,'2026-12-11')
    assert.equal(state.items.find(row => row.calendarLink?.id === 'calendar-2').work.executionDate,date)
    await page.getByRole('button',{name:/今天关联模拟.*目标完成/}).click()
    await click('标记完成')
    state = await read()
    assert.equal(state.calendar.find(row => row.id === 'calendar-1').taskStatus,'done')
    assert.equal(state.calendar.find(row => row.id === 'calendar-1').due,'2026-12-10')
    report('月周日视图、选日、创建和安排任务、目标日与硬截止保留、完成同步')

    await nav('任务')
    await page.getByLabel('搜索寄存内容').fill('日历创建回归')
    await page.getByRole('button',{name:/日历创建回归/}).click()
    await click('归档')
    await page.getByLabel('筛选状态').selectOption('archived')
    await page.getByRole('button',{name:/日历创建回归/}).click()
    await click('恢复')
    await page.getByLabel('筛选状态').selectOption('all')
    await page.getByRole('button',{name:/日历创建回归/}).waitFor()
    await button('原始思绪').click()
    await page.getByLabel('搜索寄存内容').fill('旧版原始')
    await page.getByText('旧版原始思绪',{exact:true}).waitFor()
    report('任务搜索、状态筛选、归档恢复、旧思绪可查看')

    await page.getByRole('link',{name:'设置',exact:true}).click()
    await page.locator('#api-key').fill('fixture-only')
    await click('保存配置')
    await nav('小云')
    let secondPlan = false
    let readsMemory = false
    let aborted, releasePlan
    await page.route('**/api/deepseek', async route => {
      const payload = route.request().postDataJSON().payload
      const message = [...payload.messages].reverse().find(turn => turn.role === 'user').content
      if (message === '坏的上一条') return route.fulfill({status:429,json:{error:'测试 HTTP 429'}})
      if (message === '网络断开验证') return route.abort('internetdisconnected')
      if (message === '延迟的计划请帮我安排' && !payload.messages.some(turn => turn.role === 'tool')) {
        return new Promise(resolve => { releasePlan = () => route.fulfill({json:response(null,[{
          id:'late-plan',type:'function',function:{name:'submit_turn',arguments:JSON.stringify({intents:['plan'],summary:'延迟计划'})}
        }])}).finally(resolve) })
      }
      if (message === '暂停当前请求') return new Promise(resolve => { aborted = () => route.fulfill({json:response('过时回复')}).catch(() => {}).finally(resolve) })
      if (payload.messages[0].content.includes('追问偏好')) readsMemory = true
      if (message === '帮我安排今天' && !payload.messages.some(turn => turn.role === 'tool')) {
        return route.fulfill({json:response(null,[{ id:'plan',type:'function',function:{name:'submit_turn',arguments:JSON.stringify({intents:['plan'],summary:'测试计划草稿',proposal:{ tasks:[{ id:'hard', estimate:{ minutes:55 } },{title:'草稿拆解甲'},{title:'草稿拆解乙'}] }})} }])})
      }
      if (message === '帮我安排今天' || payload.messages[0].content.includes('校验')) secondPlan = true
      return route.fulfill({json:response('答复 · ' + message)})
    })
    const input = page.locator('#thought')
    const send = async text => {
      await input.fill(text)
      await input.press('Enter')
      await page.waitForFunction(() => document.querySelector('#thought')?.value === '')
    }
    await input.fill('坏的上一条')
    await click('发送')
    await page.getByRole('alert').getByText('测试 HTTP 429').waitFor()
    assert.equal(await input.inputValue(),'坏的上一条')
    await send('新的输入')
    assert((await read()).companion.chat.some(row => row.text === '新的输入'))
    await send('不要反复问我开始时间。')
    state = await read()
    const savedMemory = state.companion.memories.find(row => row.topic === '追问偏好')
    assert(savedMemory?.createdAt && savedMemory?.conversationId)
    readsMemory = false
    await send('继续聊聊开始时间')
    assert(readsMemory)
    await send('帮我安排今天')
    assert(secondPlan)
    state=await read()
    assert.equal(state.items.find(row=>row.id==='hard').minutes,155)
    assert(!state.items.some(row=>row.title==='草稿拆解甲'))
    assert(!state.companion.dialogue.pendingProposal)
    await page.reload()
    state=await read()
    assert(!state.items.some(row=>row.title==='草稿拆解乙'))
    await send('把验收硬截止推到明天')
    await button('查看草稿').waitFor()
    assert((await read()).companion.dialogue.pendingProposal)
    await nav('今天')
    await click('低精力')
    await page.getByText('精力状态已更新。').waitFor()
    await nav('小云')
    assert(!(await read()).companion.dialogue.pendingProposal)
    assert.equal(await button('重新拟定').count(),0)
    await send('草稿过期后的新消息')
    await input.fill('延迟的计划请帮我安排')
    await click('发送')
    await button('停止').waitFor()
    for (let attempt = 0; !releasePlan && attempt < 40; attempt++) await new Promise(resolve => setTimeout(resolve, 25))
    assert(releasePlan)
    await nav('今天')
    await click('正常精力')
    await page.getByText('精力状态已更新。').waitFor()
    releasePlan()
    await nav('小云')
    await page.getByRole('alert').getByText(/另一处刚更新了记录/).waitFor()
    assert.equal(await input.inputValue(),'延迟的计划请帮我安排')
    assert(!(await read()).companion.chat.some(row=>row.text==='延迟的计划请帮我安排'))
    assert.equal((await read()).preferences.energy,'normal')
    await input.fill('网络断开验证')
    await click('发送')
    await page.getByRole('alert').getByText(/无法访问本地 API 代理/).waitFor()
    assert.equal(await input.inputValue(),'网络断开验证')
    await input.fill('暂停当前请求')
    await click('发送')
    await button('停止').waitFor()
    await click('停止')
    await page.getByRole('alert').getByText(/已停止/).waitFor()
    await send('停止后继续')
    aborted?.()
    assert(!(await read()).companion.chat.some(row => row.text === '过时回复'))
    report('回车、429 保留原文、失败后发送新消息、取消旧请求、自动保存与刷新、重大冲突草稿、并发旧方案保护')

    await page.getByRole('link',{name:'设置',exact:true}).click()
    await page.locator('.memory-panel summary').click()
    await click('编辑记忆 追问偏好')
    await page.getByLabel('内容',{exact:true}).fill('对话中只问必要问题')
    await click('保存记忆')
    assert.equal((await read()).companion.memories.find(row => row.topic === '追问偏好').id,savedMemory.id)
    await page.reload()
    await page.locator('.memory-panel summary').click()
    await page.getByText('对话中只问必要问题',{exact:true}).waitFor()
    page.once('dialog', d => d.accept())
    await click('删除记忆 追问偏好')
    await page.getByText('记忆已删除。').waitFor()
    await nav('小云')
    readsMemory = false
    await send('继续聊聊开始时间')
    assert(!readsMemory)
    await page.getByRole('link',{name:'设置',exact:true}).click()
    await page.getByText('本地数据备份',{exact:true}).click()
    const download = page.waitForEvent('download')
    await click('下载备份')
    const downloaded = await download
    const exported = await fs.readFile(await downloaded.path(),'utf8')
    assert(!exported.includes('fixture-only'))
    assert.equal(JSON.parse(exported).version,2)
    await page.locator('input[type=file]').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(exported)})
    await page.getByRole('dialog',{name:'恢复备份'}).waitFor()
    await click('确认恢复')
    await page.getByText('备份已恢复。').waitFor()
    assert((await read()).items.some(row => row.id === 'hard'))
    report('相关记忆检索、纠正覆盖、刷新、删除停止注入、v2 备份恢复且不含 Key')

    const contract = await page.evaluate(async () => {
      const { AndroidCalendarAdapter } = await import('/src/calendar.ts')
      let permission = 'denied', query, write
      const item = { id:'provider:sample', title:'样例', source:'android', target:'2026-12-08', notes:'' }
      const adapter = new AndroidCalendarAdapter({
        permission: async () => permission,
        requestPermission: async scope => (permission = scope),
        listAllDay: async args => { query = args; return [item,{...item,source:'mock-user'}] },
        apply: async args => { write = args; return [item] }
      }, 'Asia/Shanghai')
      const denied = await adapter.list().then(() => false, () => true)
      await adapter.requestPermission('read')
      const accepted = await adapter.list('2026-12-08','2026-12-09')
      const readOnly = await adapter.apply([{action:'create',entry:item}]).then(() => false, () => true)
      await adapter.requestPermission('read-write')
      await adapter.apply([{action:'create',entry:item}],'fixture-transaction')
      return { denied, readOnly, count: accepted.length, tz:query.timeZone, op:write.operationId }
    })
    assert.deepEqual(contract,{denied:true,readOnly:true,count:1,tz:'Asia/Shanghai',op:'fixture-transaction'})
    for (const width of [360,390,430,1280]) {
      await page.setViewportSize({ width,height: width < 600 ? 800 : 900 })
      for (const name of ['今天','日历','任务','小云']) {
        await nav(name)
        await page.waitForFunction(() => document.querySelector('main h1'))
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), width + ' width: ' + name)
      }
      await input.focus()
      const bounds = await input.evaluate(el => {
        const box = el.getBoundingClientRect()
        return { top: box.top, bottom: box.bottom, height: window.visualViewport.height, scroll: scrollY }
      })
      assert(bounds.bottom <= bounds.height && bounds.top >= 0, width + ' width input bounds ' + JSON.stringify(bounds))
    }
    assert.deepEqual(failures,[])
    report('360/390/430/1280px 四入口、焦点可见、无横向溢出、无未捕获异常、Android 桥接契约模拟测试')
  } finally { await browser.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })

