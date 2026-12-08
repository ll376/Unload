const assert=require('node:assert/strict')
const {chromium}=require(process.env.UNLOAD_PLAYWRIGHT||'playwright')
const url=new URL(process.env.UNLOAD_URL||'http://127.0.0.1:5173/')
url.searchParams.set('workspace','unload-qa-loop-'+Date.now().toString(36))
const day='2026-12-08', tomorrow='2026-12-09'
const clock=new Date(day+'T20:30:00+08:00')
const mix='我今晚需要把策划案做完，11点交，然后还要做封面，明天需要学40分钟英语。'
async function run(){
  const browser=await chromium.launch({executablePath:process.env.UNLOAD_BROWSER})
  try{
    const context=await browser.newContext({timezoneId:'Asia/Shanghai',viewport:{width:390,height:844}})
    let page=await context.newPage()
    const errors=[]
    await page.clock.setFixedTime(clock)
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(8500)
    await page.goto(url.href)
    const read=()=>page.evaluate(async()=> (await import('/src/storage.ts')).loadState())
    const button=(name)=>page.getByRole('button',{name,exact:true})
    const inbox=()=>page.locator('#thought')
    const nav=(name)=>page.getByRole('navigation').getByRole('link',{name,exact:true}).click()
    let toolResults=0
    await context.route('**/api/deepseek',async route=>{
      const messages=route.request().postDataJSON().payload.messages
      if(messages.some(row=>row.role==='tool')) toolResults++
      const text=messages.findLast(row=>row.role==='user').content
      if(text==='帮我安排今天剩下的任务'&&!messages.some(row=>row.role==='tool')){
        return route.fulfill({json:{choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[{id:'check',type:'function',function:{name:'submit_turn',arguments:'{"intents":["plan"]}'}}]}}]}})
      }
      if(text.startsWith('如果')) return route.fulfill({json:{choices:[{finish_reason:'stop',message:{content:'可以先评估所需时间。'}}]}})
      return route.fulfill({json:{choices:[{finish_reason:'stop',message:{content:'我来核对。'}}]}})
    })
    await page.getByRole('link',{name:'设置',exact:true}).click()
    await page.locator('#api-key').fill('transport-fixture')
    await button('保存配置').click()
    await nav('今天')
    async function send(text){
      await inbox().fill(text)
      await inbox().press('Enter')
      await page.waitForFunction(()=>document.querySelector('#thought')?.value==='' || document.querySelector('.chat-failure [role=alert]'))
      assert.equal(await inbox().inputValue(),'',
        text+' '+(await page.locator('.chat-failure [role=alert]').allTextContents()).join(''))
      const state=await read()
      assert(!state.companion.dialogue.pendingProposal)
      assert.equal(state.companion.chat.at(-2).text,text)
      return state
    }
    let state=await send(mix)
    const find=(name)=>state.items.find(row=>row.title===name)
    const draft=find('完成策划案'), cover=find('制作封面'), english=find('学习英语')
    assert(draft&&cover&&english,JSON.stringify(state.items.map(row=>row.title)))
    assert.equal(draft.due,day)
    assert.equal(draft.work.deadlineMinute,1380)
    assert.equal(cover.work.targetDay,day)
    assert.deepEqual(cover.work.dependsOn,[draft.id])
    assert.equal(english.work.executionDate,tomorrow)
    assert.equal(english.minutes,40)
    assert(Object.values(state.plan.modes).every(mode=>!mode.blocks.some(row=>row.id===english.id)))
    const before=state.plan.modes.normal.minutes
    state=await send('我今晚能工作到00:00')
    assert.equal(state.companion.availableUntil[day].evening,1440)
    assert(state.plan.modes.normal.minutes>before)
    const blocks=state.plan.modes.normal.blocks
    assert(blocks.every(row=>row.start>=1230))
    assert(blocks.some(row=>row.id===cover.id))
    assert(blocks.find(row=>row.id===cover.id).start>=Math.max(...blocks.filter(row=>row.id===draft.id).map(row=>row.end)))
    assert((await page.getByLabel('今日安排').textContent()).includes('制作封面'))
    state=await send('策划案的截止时间改为今晚10点半')
    assert.equal(find('完成策划案').work.deadlineMinute,1350)
    assert(state.plan.modes.normal.blocks.filter(row=>row.id===draft.id).every(row=>row.end<=1350))
    state=await send('封面预计还需要30分钟')
    assert.equal(find('制作封面').minutes,30)
    assert.equal(find('制作封面').id,cover.id)
    state=await send('封面进度改成50%')
    assert.equal(find('制作封面').work.worked,15)
    state=await send('现在还需要回复老师的消息')
    assert(state.items.some(row=>row.title.includes('老师')))
    assert((await page.getByLabel('今日安排').textContent()).includes('老师'))
    state=await send('如果我明天再做封面，你怎么看？')
    assert.equal(find('制作封面').work.executionDate,day)
    for(const [mode,phrase] of [['low','切换低精力'],['normal','切换正常精力'],['high','切换充足精力']]){
      state=await send(phrase)
      assert.equal(state.preferences.energy,mode)
      assert.deepEqual(state.plan.ids,state.plan.modes[mode].ids)
    }
    state=await send('封面已经做好了')
    assert.equal(find('制作封面').status,'done')
    assert(Object.values(state.plan.modes).every(mode=>!mode.ids.includes(cover.id)&&!mode.pending.some(row=>row.id===cover.id)))
    await button('撤销').click()
    await page.getByText('已撤销上一次改动。',{exact:true}).waitFor()
    state=await read()
    assert.equal(find('制作封面').status,'active')
    state=await send('记录我的想法：用拼贴设计社团海报')
    assert(state.items.some(row=>row.category==='idea'&&row.title.includes('拼贴')))
    state=await send('记录我的情绪：今天很累')
    assert(state.items.some(row=>row.category==='emotion'&&row.title.includes('很累')))
    state=await send('帮我安排今天剩下的任务')
    assert(toolResults>=1)
    await nav('日历')
    await page.getByRole('button',{name:/^2026-12-09/}).click()
    await page.getByRole('button',{name:/学习英语/}).first().waitFor()
    await nav('今天')
    await page.reload()
    let snapshot=await read()
    assert.equal(snapshot.plan.modes.normal.minutes,state.plan.modes.normal.minutes)
    await page.close()
    page=await context.newPage()
    await page.clock.setFixedTime(clock)
    await page.goto(url.href)
    assert.equal((await read()).items.length,state.items.length)
    assert.equal((await read()).companion.chat.length,state.companion.chat.length)
    await page.evaluate(()=>{
      const put=IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put=function(...args){
        if(this.name==='workspace'&&args[0]?.items?.some(row=>row.title.includes('核对付款凭证'))){
          this.transaction.abort()
          return
        }
        return put.apply(this,args)
      }
    })
    const failing='新增任务：核对付款凭证'
    await inbox().fill(failing)
    await inbox().press('Enter')
    await page.getByRole('alert').getByText(/无法保存到本地/).waitFor()
    assert.equal(await inbox().inputValue(),failing)
    snapshot=await read()
    assert(!snapshot.items.some(row=>row.title.includes('核对付款凭证')))
    assert(!snapshot.companion.chat.some(row=>row.text===failing))
    assert.deepEqual(errors,[])
    console.log('PASS 390px 浏览器。混合句、截止改动、固定顺序、今晚可用时间、三档、撤销、进度、无意图不写入、日历与次日、想法与情绪、工具回传、刷新和关闭重开、事务中止原文保留。DeepSeek 协议使用可控测试响应。')
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
