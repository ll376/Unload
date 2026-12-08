import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react'
import { CalendarDays, Check, ChevronRight, Clock3, Cloud, Send, Sparkles } from 'lucide-react'
import { clockLabel, displayDate, shiftDate } from './calendar'
import { syncCalendarTasks } from './calendarSync'
import { cognitiveLabels, slots, slotLabels, type ChatTurn } from './companionTypes'
import type { Proposal } from './companionAgent'
import { postpone, schedule, type Segment } from './scheduler'
import { energies, energyLabels, type Energy, type Item, type State } from './types'
import { Dialog } from './ui'
import { businessKey } from './workspaceState'
import { ideaPattern } from './naturalActions'
import { cognitiveLoad } from './memory'

export function EnergySelect({ energy, change, disabled }: { energy: Energy; change: (energy: Energy) => void; disabled?: boolean }) {
  return <div className="energy-choices" aria-label="今天的精力">
    {energies.map(option => <button key={option} className="chip" disabled={disabled}
      aria-pressed={option === energy} onClick={() => change(option)}>{energyLabels[option]}</button>)}
  </div>
}

const inputKey = businessKey('unsent-message')

export type ChatStatus =
  | { phase: 'idle' }
  | { phase: 'completed'; text: string }
  | { phase: 'sending' | 'retrying'; text: string; stage: 'reading' | 'thinking' | 'planning' | 'saving' }
  | { phase: 'failed'; text: string; error: string }

export function Conversation({ chat, pending, expired, status, ready, send, stop, review, starter, useStarter }: {
  chat: ChatTurn[]; pending?: Proposal; expired?: boolean; status: ChatStatus; ready: boolean;
  send: (text: string, retry?: boolean) => Promise<boolean>; stop: () => void; review: () => void;
  starter?: { text: string }; useStarter: () => void
}) {
  const [input, setInput] = useState(() => {
    try { return sessionStorage.getItem(inputKey) ?? '' } catch { return '' }
  })
  const feed = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const surface = useRef<HTMLElement>(null)
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const resize = () => {
      const node = surface.current
      if (!node) return
      const keyboard = document.activeElement === composer.current && viewport.height < window.innerHeight - 90
      node.style.setProperty('--chat-window', Math.floor(viewport.height) + 'px')
      node.classList.toggle('keyboard-open', keyboard)
      if (keyboard) composer.current?.scrollIntoView({ block: 'nearest' })
    }
    resize()
    viewport.addEventListener('resize', resize)
    composer.current?.addEventListener('blur', resize)
    const field = composer.current
    return () => { viewport.removeEventListener('resize', resize); field?.removeEventListener('blur', resize) }
  }, [])
  const submitting = useRef(false)
  const waiting = status.phase === 'sending' || status.phase === 'retrying' ? status : undefined
  const [limit, setLimit] = useState(36)
  useEffect(() => {
    if (status.phase === 'completed') setInput(current => current.trim() === status.text ? '' : current)
  }, [status])
  const beforeReveal = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!feed.current) return
    if (beforeReveal.current != null) {
      feed.current.scrollTop = feed.current.scrollHeight - beforeReveal.current
      beforeReveal.current = undefined
    } else feed.current.scrollTop = feed.current.scrollHeight
  }, [chat.length, waiting?.text, limit])
  useEffect(() => {
    if (!starter) return
    setInput(previous => previous.trim() ? previous + '\n' + starter.text : starter.text)
    useStarter()
    composer.current?.focus()
  }, [starter, useStarter])
  useEffect(() => {
    try {
      if (input) sessionStorage.setItem(inputKey, input)
      else sessionStorage.removeItem(inputKey)
    } catch { /* current input remains in memory */ }
  }, [input])
  async function submit(event?: FormEvent, retryText?: string) {
    event?.preventDefault()
    const message = (retryText ?? input).trim()
    if (!message || waiting || submitting.current) return
    submitting.current = true
    try {
      const saved = await send(message, Boolean(retryText))
      if (saved) setInput(current => current.trim() === message ? '' : current)
    } finally { submitting.current = false }
  }
  function prompt(text: string) { setInput(text); composer.current?.focus() }
  const presence = waiting ? { reading: '正在查看相关记录', thinking: '正在回复', planning: '正在核算安排', saving: '正在保存对话' }[waiting.stage]
    : ready ? '在这里，随时可以说' : '本地查询可用 · 连接后可自由聊天'
  return <section ref={surface} className="panel conversation cloud-page">
    <header className="cloud-header">
      <div className={'cloud-avatar' + (waiting ? ' cloud-active' : '')}><img src="./cloud.svg" alt="" /></div>
      <div><h1>小云</h1><p className="small muted" role="status">{presence}</p></div>
      {!ready && <a href="#settings" className="quiet">连接 DeepSeek <ChevronRight size={15} /></a>}
    </header>
    <div className="chat-feed" ref={feed} role="log" aria-label="与小云的对话" aria-live="polite">
      {chat.length > limit && <button className="quiet earlier" onClick={() => {
        if (feed.current) beforeReveal.current = feed.current.scrollHeight - feed.current.scrollTop
        setLimit(count => count + 36)
      }}>查看更早消息</button>}
      {!chat.length && !waiting && <div className="chat-empty"><img src="./cloud.svg" alt="" /><h2>今天想先放下什么？</h2>
        <p className="muted">说说正在烦心的事，也可以让小云看看今天怎么安排。</p>
        <div className="chips"><button className="secondary" onClick={() => prompt('今天有什么安排？')}>看看今日安排</button>
          {ready && <button className="secondary" onClick={() => prompt('我今天有点累，帮我安排一下。')}>轻一点的计划</button>}</div>
      </div>}
      {chat.slice(-limit).map(turn => <div key={turn.id} className={'message ' + turn.role}><strong>{turn.role === 'user' ? '你' : '小云'}</strong>
        {turn.text.length > 330 ? <details className="long-message"><summary>{turn.text.slice(0, 110)}… 展开</summary><p>{turn.text}</p></details> : <p>{turn.text}</p>}
        {turn.role==='user' && ideaPattern.test(turn.text) && !/^(?:如果|假如|比如|举例)/.test(turn.text) &&
          <button type="button" className="quiet small" onClick={() => prompt('寄存：' + turn.text)}>收录这个想法</button>}</div>)}
      {waiting && <div className="message user"><strong>你</strong><p>{waiting.text}</p></div>}
    </div>
    {pending && <div className="proposal-bar"><span>{pending.summary.slice(0, 1).join('') || '有一份待确认的草稿'}</span><button className="secondary" onClick={review}>查看草稿</button></div>}
    {expired && <div className="proposal-bar"><span>已按最新记录重新计算。旧草稿未应用。</span><button className="secondary" onClick={() => prompt('请根据最新任务和进度重新拟定计划。')}>重新拟定</button></div>}
    {status.phase === 'failed' && <div className="chat-failure"><p className="error" role="alert">{status.error}</p>
      <button className="secondary" onClick={() => void submit(undefined, status.text)}>重试上条</button></div>}
    <form onSubmit={submit} className="chat-compose">
      <label className="sr-only" htmlFor="thought">给小云的消息</label>
      <textarea id="thought" ref={composer} rows={2} maxLength={3500} value={input}
        onChange={event => setInput(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
            event.preventDefault(); void submit()
          }
        }}
        placeholder={ready ? '给小云发消息…' : '可以先问：今天有什么安排？'} />
      <div className="compose-actions">
        {waiting && waiting.stage !== 'saving' && <button type="button" className="secondary" onClick={stop}>停止</button>}
        <button className="primary" disabled={!input.trim() || Boolean(waiting)}><Send size={17} />发送</button>
      </div>
    </form>
  </section>
}


export function RiskList({ risks, plan }: { risks: ReturnType<typeof schedule>['risks']; plan?: ReturnType<typeof schedule> }) {
  if (!risks.length) return null
  return <section className="risk-list" aria-label="延期风险"><h3>需要留意</h3>
    <ul>{risks.slice(0, 8).map(risk => <li key={risk.id}><strong>{risk.title}{risk.hard ? ' · 有截止风险' : ' · 缓冲提醒'}</strong><p>{risk.reason}</p>{(() => {
        const detail=plan?.details.find(row=>row.item.id===risk.id)
        return detail && <p className="small muted">{[
          detail.due && '截止 '+detail.due+(detail.item.work?.deadlineMinute!=null?' '+clockLabel(detail.item.work.deadlineMinute):''),
          detail.remaining==null?'剩余工时待估':'剩余 '+detail.remaining+' 分钟',
          detail.latestStart ? '最晚启动 '+detail.latestStart : detail.infeasibleStart ? '当前容量下无可行启动日' : '',
          detail.item.work?.dependsOn?.length ? '有 '+detail.item.work.dependsOn.length+' 项前置任务' : ''
        ].filter(Boolean).join(' · ')}</p>
      })()}</li>)}</ul>
    {risks.length > 8 && <p className="small muted">另有 {risks.length - 8} 项风险，可在任务安排中核对。</p>}
  </section>
}

function EstimateDetails({ item }: { item: Item }) {
  const e = item.work?.estimate
  if (!e && item.work?.actualMinutes == null) return null
  return <details className="original"><summary>耗时依据</summary>
    {e && <>
      <p>{e.scope} · 进度：{e.progress}</p>
      <p>剩余工作：{e.remainingWork}</p>
      <p>估算时范围 {e.min === e.max ? e.min : e.min + '–' + e.max} 分钟 · {({ low: '低', medium: '中', high: '高' })[e.confidence]}可信度 · {e.confirmed ? '已确认' : '待确认'}</p>
      <p>{e.basis}</p>
    </>}
    {item.work?.actualMinutes != null && <p>用户反馈实际耗时 {item.work.actualMinutes} 分钟</p>}
  </details>
}

export function DailyBoard({ state, date, plan, busy, finish, edit, delay, compact = false }: {
  state: State; date: string; plan: ReturnType<typeof schedule>; busy: boolean; compact?: boolean
  finish: (segment: Segment) => void; edit: (item: Item) => void; delay: (item: Item) => void
}) {
  const lookup = new Map(state.items.map(item => [item.id, item]))
  const extension = state.companion?.eveningExtension[date]
  return <>
    {compact ? !!plan.risks.length && <details className="panel risk-summary"><summary>查看排程风险 · {plan.risks.length} 项</summary><RiskList risks={plan.risks} plan={plan} /></details> : <RiskList risks={plan.risks} plan={plan} />}
    {extension && <p className="feedback muted">已确认允许晚间延长 {extension} 分钟，原定 21:00 休息可能顺延。</p>}
    <div className="day-board">{slots.map(slot => {
      const assigned = plan.today.filter(segment => segment.slot === slot)
      const fixed = plan.fixed.filter(row=>row.date===date && (row.start<720?'morning':row.start<1080?'afternoon':'evening')===slot)
      const done = plan.done.filter(session => session.slot === slot && lookup.has(session.itemId))
      return <section className="panel slot-panel" key={slot}>
        <div className="section-heading"><h2><Clock3 size={18} />{slotLabels[slot]}</h2><span className="count">{assigned.reduce((sum, segment) => sum + segment.minutes, 0)} 分钟待安排执行</span></div>
        {fixed.map(row=><button className="task-line fixed-line" key={row.item.id} onClick={()=>edit(row.item)}>
          <span><strong>{row.item.title}</strong><small>{clockLabel(row.start)}–{clockLabel(row.start+row.minutes)} · 固定事项{row.item.status==='done'?' · 已完成':''}</small></span></button>)}
        {!assigned.length && !done.length && !fixed.length && <p className="muted slot-empty">这个时段留空。</p>}
        {done.map(session => <div className="slot-row done" key={session.id}><Check size={17} /><div><strong>{lookup.get(session.itemId)?.title}</strong><p>已完成此段 · 计划 {session.plannedMinutes} 分钟</p></div></div>)}
        {assigned.map((segment, index) => {
          const depends = segment.item.work?.dependsOn?.some(id => lookup.get(id)?.status !== 'done')
          const earlier = plan.today.slice(0, plan.today.indexOf(segment)).some(other => other.item.id === segment.item.id)
          const group = segment.load.batchable ? segment.load.batchGroup : undefined
          const isGroupStart = group && assigned[index - 1]?.load.batchGroup !== group && assigned[index + 1]?.load.batchGroup === group
          let batchMinutes = 0
          if (isGroupStart) for (let next = index; assigned[next]?.load.batchGroup === group; next++) {
            batchMinutes += assigned[next].minutes
          }
          return <Fragment key={segment.id}>
          {isGroupStart && <p className="slot-batch"><strong>{group}</strong> · {batchMinutes} 分钟</p>}
          {segment.breakBefore > 0 && <p className="slot-recovery">恢复 · 休息 {segment.breakBefore} 分钟</p>}
          <article className="slot-row">
          <div className="slot-copy"><h3>{segment.item.title}</h3>
            <p className="small muted">{clockLabel(segment.start)}–{clockLabel(segment.end)}</p>
            <p>{cognitiveLabels[segment.load.kind]} · {segment.load.continuous ? '连续约 ' : '约 '}{segment.minutes} 分钟{segment.goal && ' · ' + segment.goal}</p>
            <p className="small">{segment.required ? <span className="needed">优先推进</span> : '可调整'}{segment.movedSlot && ' · 临近期限或依赖需要提前处理'}</p>
            {(depends || earlier) && <p className="small">先完成前置任务或本任务的上一时段。</p>}
          </div>
          <div className="item-actions">
            <button className="secondary" disabled={busy || depends || earlier} onClick={() => finish(segment)} aria-label={'完成时段 ' + segment.item.title}><Check size={15} />完成</button>
            <button className="quiet" disabled={busy} onClick={() => delay(segment.item)} aria-label={'延期 ' + segment.item.title}>延期</button>
            <button className="quiet" disabled={busy} onClick={() => edit(segment.item)} aria-label={'修改 ' + segment.item.title}>修改</button>
          </div>
          </article>
          {segment.breakAfter > 0 && <p className="slot-recovery">恢复 · 休息 {segment.breakAfter} 分钟</p>}
          </Fragment>
        })}
      </section>
    })}</div>
    {!!plan.details.length && <details className="panel planning-details"><summary><CalendarDays size={17} /> 查看任务安排和最晚启动日</summary>
      {plan.details.slice(0, 60).map(detail => <div className="detail-row" key={detail.item.id}>
        <strong>{detail.item.title}{detail.goal && ' · ' + detail.goal}</strong>
        <p>{detail.remaining == null ? '剩余耗时待估' : '剩余约 ' + detail.remaining + ' 分钟'} · {detail.dates.length ? '执行从 ' + displayDate(detail.dates[0]) + (detail.dates.length > 1 ? ' 至 ' + displayDate(detail.dates.at(-1)!) : '') : '当前未排入'}</p>
        <p>{detail.latestStart ? '最晚启动 ' + displayDate(detail.latestStart) + ' · 可延期约 ' + detail.slack + ' 天' : detail.infeasibleStart ? '目标前没有可行启动日' : '最晚启动待定'}{detail.target && ' · 目标 ' + displayDate(detail.target)}{detail.due && ' · 截止 ' + displayDate(detail.due)}</p>
        {plan.risks.find(risk => risk.id === detail.item.id) && <p className="error">{plan.risks.find(risk => risk.id === detail.item.id)?.reason}</p>}
        <EstimateDetails item={detail.item} />
        <p>{(() => {
          const load = cognitiveLoad(detail.item)
          const labels = { low: '低', medium: '中', high: '高', none: '无' }
          return cognitiveLabels[load.kind] + ' · 强度' + labels[load.intensity] + ' · 预计消耗' + labels[load.energyCost]
            + (load.continuous ? ' · 需连续' : '') + (load.interruptible ? ' · 可分阶段' : ' · 不可中断')
            + (load.batchable ? ' · 可集中处理' : '') + (detail.item.work?.dependsOn?.length ? ' · 有前置依赖' : '')
        })()}</p>
        {detail.dates[0] !== date && <div className="item-actions"><button className="quiet" onClick={() => edit(detail.item)} disabled={busy}>修改</button><button className="quiet" onClick={() => delay(detail.item)} disabled={busy}>延期</button></div>}
      </div>)}
    </details>}
  </>
}

export function DelayDialog({ state, item, today, preferredDate, close, save }: {
  state: State; item: Item; today: string; preferredDate?: string; close: () => void; save: (state: State) => Promise<boolean>
}) {
  const previous = item.work?.executionDate ?? item.scheduled
  const [date, setDate] = useState(() => preferredDate ?? shiftDate(previous && previous > today ? previous : today, 1))
  const [busy, setBusy] = useState(false)
  const valid = date >= today && state.items.some(entry => entry.id === item.id && entry.status === 'active')
  const next = valid ? syncCalendarTasks(postpone(state, [item.id], date, today)) : state
  const preview = valid ? schedule(next, today) : undefined
  return <Dialog title={'调整日期 · ' + item.title} close={() => { if (!busy) close() }}>
    <form className="form" onSubmit={async event => {
      event.preventDefault()
      if (!valid) return
      setBusy(true)
      try { if (await save(next)) close() }
      finally { setBusy(false) }
    }}>
      <label>新的执行日期<input type="date" min={today} required value={date} onChange={event => setDate(event.target.value)} /></label>
      <p className="muted">按新日期重新分配剩余工时。原截止日期仍然有效。</p>
      {!!preview?.risks.length && <RiskList risks={preview.risks} />}
      {preview && <p className="muted">{preview.details.find(detail => detail.item.id === item.id)?.dates[0]
        ? '重算后预计从 ' + displayDate(preview.details.find(detail => detail.item.id === item.id)!.dates[0]) + ' 开始。' : '当前强度及依赖下没有可用安排。'}</p>}
      <div className="dialog-actions"><button type="button" className="secondary" disabled={busy} onClick={close}>取消</button><button className="primary" disabled={busy || !valid}>确认调整</button></div>
    </form>
  </Dialog>
}

export function ReviewDialog({ proposal, today, close, confirm, busy, error }: {
  proposal: Proposal; today: string; close: () => void; confirm: () => void; busy: boolean; error: string
}) {
  const preview = schedule(proposal.state, today)
  const touched = new Set(proposal.taskIds)
  const detail = preview.details.filter(entry => touched.has(entry.item.id))
  return <Dialog title="确认小云的草稿" close={close}>
    <p className="muted">确认后才会更新本地记录。</p>
    <ul className="proposal-summary">{proposal.summary.map((row, index) => <li key={index}>{row}</li>)}</ul>
    <details className="original"><summary>查看今日时段与恢复安排</summary>
      <p>可用约 {preview.capacity.reduce((total, slot) => total + slot.minutes, 0)} 分钟，计划工作和恢复合计 {preview.today.reduce((total, row) => total + row.minutes + row.breakBefore + row.breakAfter, 0)} 分钟。</p>
      {preview.today.map(row => <p key={row.id}>{slotLabels[row.slot]} · {row.item.title} · {row.minutes} 分钟{row.required && ' · 优先推进'}{(row.breakBefore || row.breakAfter) ? ' · 恢复 ' + (row.breakBefore + row.breakAfter) + ' 分钟' : ''}</p>)}
    </details>
    {!!detail.length && <details className="original"><summary>查看工时与执行日期</summary>
      {detail.map(entry => <div key={entry.item.id}><p>{entry.item.title} · {entry.remaining == null ? '耗时待估' : '约 ' + entry.remaining + ' 分钟'} · {entry.dates[0] ? displayDate(entry.dates[0]) : '未排入'}{entry.latestStart && ' · 最晚启动 ' + displayDate(entry.latestStart)}</p><EstimateDetails item={entry.item} /></div>)}
    </details>}
    <RiskList risks={preview.risks} />
    {error && <p className="error" role="alert">{error}</p>}
    <div className="dialog-actions"><button className="secondary" disabled={busy} onClick={close}>继续对话</button><button className="primary" disabled={busy} onClick={confirm}>确认并保存</button></div>
  </Dialog>
}

