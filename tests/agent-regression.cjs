const assert = require('node:assert/strict')
const { chromium } = require(process.env.UNLOAD_PLAYWRIGHT || 'playwright')
const base = process.env.UNLOAD_URL || 'http://127.0.0.1:5173/'
const response = (content, calls) => ({ choices: [{ finish_reason: calls ? 'tool_calls' : 'stop', message: { content, tool_calls: calls } }] })
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.UNLOAD_BROWSER })
  try {
    const page = await browser.newPage({ timezoneId: 'Asia/Shanghai', viewport: { width: 390, height: 840 } })
    await page.clock.setFixedTime(new Date('2026-12-08T08:30:00+08:00'))
    await page.goto(base)
    const click = name => page.getByRole('button', { name, exact: true }).click()
    const nav = name => page.getByRole('navigation').getByRole('link', { name, exact: true }).click()
    const input = page.locator('#thought')
    const read = () => page.evaluate(async () => (await import('/src/storage.ts')).loadState())
    const send = async (text, marker, button = '发送') => {
      await input.fill(text); await click(button)
      await page.waitForFunction(() => document.querySelector('#thought')?.value === '' || document.querySelector('.chat-failure [role=alert]'), {timeout:6500})
      if (await input.inputValue()) throw new Error('输入 '+text+' 失败：'+await page.locator('.chat-failure [role=alert]').textContent())
      if(marker) await page.getByText(marker, { exact: typeof marker === 'string' }).last().waitFor({timeout:6500})
    }
    assert.deepEqual((await read()).calendar, [])
    await page.evaluate(async () => {
      const { loadState, commitState } = await import('/src/storage.ts')
      const state = await loadState()
      await commitState({ ...state, calendar: [{ id: 'protocol-calendar', title: '协议回归事项',
        target: '2026-12-08', notes: '独立测试数据', source: 'mock-user' }] })
    })
    const initial = await read()
    assert(initial.calendar.some(row => row.taskIds?.length))
    assert.equal((await read()).items.length, initial.items.length)
    await nav('小云')
    await send('我今天有什么安排', /以下是本地记录/)
    await page.getByRole('link', { name: '设置', exact: true }).click()
    await page.locator('#api-key').fill('fixture-only')
    await click('保存配置')
    await nav('小云')
    let failures = 0, toolResults = 0, turns = 0, retry = 0, clarified = false
    const first = '有一个比赛月底截止，帮我安排'
    const second = '需要六个角色、A3 展板和调研报告'
    const mixed = '今天好累。帮我安排今天，场景图需要四小时，英语一个半小时'
    await page.route('**/api/deepseek', async route => {
      const body = route.request().postDataJSON()
      const { messages, tools } = body.payload
      const last = messages.at(-1)
      if (last.role === 'tool') {
        if (last.tool_call_id === 'read') {
          assert(JSON.parse(last.content).tasks.length > 0)
          toolResults++
          return route.fulfill({json:response(null,[call('plan-submit','submit_turn',{ intents:['vent','plan'], summary:'场景图四小时、英语九十分钟，用户觉得累', emotionalCue:'tired' })])})
        }
        assert(JSON.parse(last.content).accepted)
        return route.fulfill({json:response('我先给你腾一点空间。')})
      }
      const text = messages.filter(value => value.role === 'user').at(-1).content
      if (!tools && messages[0].content.includes('实际校验结果')) {
        const payload = JSON.parse(text)
        assert(payload.validated.capacity > 0)
        return route.fulfill({json:response('我建议先保住最重要的部分，具体工作量和时段在草稿里。')})
      }
      if (text === mixed) return route.fulfill({json:response(null,[call('read','read_tasks',{})])})
      if (text === '将来的无凭据日期帮我安排') {
        return route.fulfill({json:response(null,[call('unsupported','submit_turn',{intents:['plan','create'],proposal:{tasks:[{title:'无凭据任务',due:'2030-01-01'}]}})])})
      }
      if (text === first) {
        clarified = true
        return route.fulfill({json:response(null,[call('ask','submit_turn',{intents:['plan','create'],activeGoals:['比赛'],
          questions:[{key:'contest-deliverables',topic:'比赛',text:'比赛需要提交哪些内容？',reason:'交付物决定工作量'}]})])})
      }
      if (text === second) {
        assert(messages[0].content.includes('交付物') || messages[0].content.includes('deliverable'))
        return route.fulfill({json:response(null,[call('contest','submit_turn',{
          intents:['create','plan'], activeGoals:['比赛'], proposal:{
            goals:[{ref:'contest',title:'设计比赛',due:'2026-12-31',notes:second}],
            tasks:[{title:'六个角色',ref:'roles',kind:'design',goalRef:'contest'},
              {title:'A3 展板',dependsOn:['roles'],goalRef:'contest'},{title:'调研报告',goalRef:'contest'}]
          }
        })])})
      }
      if (text === '服务故障验证' || text === '今天有什么安排') {
        failures++
        return route.fulfill({status:429,json:{error:'DeepSeek 限流（HTTP 429）。'}})
      }
      if (text === '超时异常验证') return route.fulfill({status:504,json:{error:'连接 API 超时，请稍后重试。'}})
      if (text === '空回复恢复') {
        if (tools) return route.fulfill({json:response(' ')})
        retry++
        return route.fulfill({json:response('恢复后的普通回复。')})
      }
      if (text === '把回复老师、回复同学、确认报名和发文件集中安排') {
        return route.fulfill({json:response(null,[call('batch','submit_turn',{
          intents:['create','batch'],proposal:{tasks:['回复老师','回复同学','确认报名','发文件'].map(title=>({title,kind:'admin'}))}
        })])})
      }
      if (text === '场景图改成两小时，改到明天' || text === '标记完成场景图') {
        const local = JSON.parse(messages[0].content.split('只读上下文：').at(-1))
        const row = local.tasks.find(item => item.title === '场景图')
        assert(row)
        const changed = text.startsWith('场景图')
        return route.fulfill({json:response(null,[call('modify','submit_turn',changed
          ? {intents:['update','reschedule'],proposal:{tasks:[{id:row.id,title:row.title,minutes:120}],defer:[{id:row.id,date:'2026-12-09'}]}}
          : {intents:['complete'],proposal:{complete:[row.id]}})])})
      }
      turns++
      return route.fulfill({json:response('对话回合 ' + turns)})
    })
    await send(mixed)
    let state = await read()
    assert.deepEqual(state.companion.dialogue.currentIntent,['vent','plan'])
    assert.equal(state.companion.dialogue.userState.mood,'tired')
    assert.equal(toolResults,1)
    assert(!state.companion.dialogue.pendingProposal)
    const draftTasks = state.items
    assert(draftTasks.some(item => item.title === '场景图' && item.minutes === 240))
    assert(draftTasks.some(item => item.title.includes('英语') && item.minutes === 90))
    await page.reload()
    for (let index = 1; index <= 15; index++) await send('随便聊一句 ' + index, '对话回合 ' + index)
    state = await read()
    assert(state.items.some(item => item.title === '场景图' && item.minutes === 240))
    assert(!state.companion.dialogue.pendingProposal)
    assert.equal(state.companion.dialogue.lastActionResult.status,'correction')
    await send(first, /这场比赛明确要交什么|比赛需要提交哪些内容/)
    await send(second)
    state = await read()
    assert.equal(state.companion.dialogue.askedQuestions.length,1)
    assert((state.companion.dialogue.pendingProposal?.state.items??state.items).some(item=>item.title.includes('展板')&&item.due==='2026-12-31'))
    await send('将来的无凭据日期帮我安排')
    state = await read()
    assert.equal((state.companion.dialogue.pendingProposal?.state.items ?? state.items).find(item => item.title === '无凭据任务').due,undefined)
    await input.fill('服务故障验证')
    await click('发送')
    await page.getByRole('alert').getByText(/429/).waitFor()
    assert.equal(await input.inputValue(),'服务故障验证')
    await send('今天有什么安排', /模型暂时无法回复。以下是本地记录/)
    await send('空回复恢复','恢复后的普通回复。')
    assert.equal(retry,1)
    assert.equal(failures,2)
    await send('取消草稿', '对话回合 16')
    await send('把回复老师、回复同学、确认报名和发文件集中安排')
    state = await read()
    assert(!state.companion.dialogue.pendingProposal)
    const communication = state.items
      .filter(item => ['回复老师','回复同学','确认报名','发文件'].includes(item.title))
    assert.equal(communication.length,4)
    assert(communication.every(item => item.work.load.batchGroup === '集中沟通' && item.work.estimate.minutes > 0))
    await send('场景图改成两小时，改到明天')
    state = await read()
    assert(!state.companion.dialogue.pendingProposal)
    const correction = state.items.find(item => item.title === '场景图')
    assert.equal(correction.minutes,120)
    assert.equal(correction.scheduled,'2026-12-09')
    await send('标记完成场景图')
    assert.equal((await read()).items.find(item => item.title === '场景图').status,'done')
    await click('撤销')
    await page.getByText('已撤销上一次改动。',{exact:true}).waitFor()
    assert.equal((await read()).items.find(item => item.title === '场景图').status,'active')
    await input.fill('超时异常验证')
    await click('发送')
    await page.getByRole('alert').getByText(/超时/).waitFor()
    assert.equal(await input.inputValue(),'超时异常验证')
    console.log('PASS 390px browser, IndexedDB/calendar idempotence, mixed intent, tool loop, 15 fixture turns, automatic commits and reload, clarification, date evidence, batch, duration correction, reschedule, direct completion and undo, 429, 504 and empty fallback')
    console.log('Provider responses in this regression are local protocol fixtures. Live DeepSeek was not called.')
  } finally { await browser.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })

