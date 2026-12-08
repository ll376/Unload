import { useMemo, useState } from 'react'
import { ArrowRight, CalendarDays, ChevronLeft, ChevronRight, Cloud, Plus, Sprout } from 'lucide-react'
import { clockLabel, localDate, shiftDate } from './calendar'
import { EnergySelect, RiskList } from './CompanionUI'
import { cognitiveLabels } from './companionTypes'
import { cognitiveLoad, remainingMinutes } from './memory'
import { schedule } from './scheduler'
import { energyLabels, type Energy, type Item, type State } from './types'
import { Dialog } from './ui'

type Plan = ReturnType<typeof schedule>

export function HomeSummaries({ state, today, open, enter, add }: {
  state:State; today:string; open:(item:Item)=>void; enter:(category:'task'|'idea'|'emotion')=>void; add:(category:'task'|'idea'|'emotion')=>void
}) {
  const views = [
    { key:'task', title:'任务', add:'添加任务', more:'查看任务', empty:'这里会显示要推进的事。' },
    { key:'idea', title:'想法', add:'添加想法', more:'查看想法', empty:'留一个位置给突然冒出的灵感。' },
    { key:'emotion', title:'情绪', add:'记录心情', more:'查看记录', empty:'想记录时，可以给当下的感受留一句话。' }
  ] as const
  return <section className="home-summaries" aria-label="任务、想法与情绪">
    {views.map(view=>{
      const rows=state.items.filter(row=>row.category===view.key&&row.status==='active')
        .sort((a,b)=>view.key==='task' ? (taskDates(a,state).due??'9999').localeCompare(taskDates(b,state).due??'9999') : b.updatedAt.localeCompare(a.updatedAt))
      return <section key={view.key} className={'panel home-summary '+view.key} aria-label={view.title+'摘要'}>
        <div className="section-heading"><h2>{view.title}</h2><button className="quiet" onClick={()=>enter(view.key)}>{view.more}<ChevronRight size={16}/></button></div>
        {view.key==='task' && rows.length>0 && <p className="small muted">待完成 {rows.length} 项</p>}
        {rows.length===0 ? <p className="muted">{view.empty}</p> : rows.slice(0,3).map(item=><TaskLine key={item.id} item={item}
          state={state} open={open} text={view.key==='task' && mustAdvance(item,state,today)?'近期必要 · '+taskStatus(item,state):undefined}/>)}
        <button className="secondary" onClick={()=>add(view.key)}><Plus size={16}/>{view.add}</button>
      </section>
    })}
  </section>
}
type Open = (item: Item) => void
const dateFmt = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })
const fullDate = (date: string) => dateFmt.format(new Date(date + 'T12:00:00'))
export const taskStatus = (item: Item, state: State) =>
  item.status === 'done' ? '已完成' : item.status === 'archived' ? '已归档' : item.category === 'waiting'
    || item.work?.dependsOn?.some(id => state.items.find(other => other.id === id)?.status !== 'done') ? '等待'
    : item.work?.startedAt ? '进行中' : item.work?.worked || item.work?.pausedAt ? '已暂停' : '待开始'

export function taskDates(item: Item, state: State) {
  const goal = state.companion?.goals.find(row => row.id === item.work?.goalId)
  return { target: item.calendarLink?.target ?? item.work?.targetDay ?? goal?.target, due: item.due ?? goal?.due }
}

function mustAdvance(item: Item, state: State, date: string, prioritized = false) {
  const { due } = taskDates(item, state)
  const starts = item.work?.executionDate ?? item.scheduled
  return Boolean(due && (due <= date || prioritized) || item.work?.requiredOn && item.work.requiredOn <= date
    || item.work?.required && !item.work.requiredOn && (!starts || starts <= date))
}

export function TaskLine({ item, state, open, text }: { item: Item; state: State; open: Open; text?: string }) {
  const minutes = remainingMinutes(item)
  const { target, due } = taskDates(item, state)
  return <button className="task-line" onClick={() => open(item)}>
    <span><strong>{item.title}</strong><small>{text || [taskStatus(item, state),
      item.status === 'active' && item.category === 'task' ? (minutes == null ? '耗时待估' : '剩余 ' + minutes + ' 分钟') : '',
      item.category === 'task' ? cognitiveLabels[cognitiveLoad(item).kind] : ''].filter(Boolean).join(' · ')}</small>
      {!text && item.category === 'task' && (target || due || item.work?.required) && <small>
        {[target && '目标 ' + target.slice(5), due && '截止 ' + due.slice(5) + (item.work?.deadlineMinute!=null?' '+clockLabel(item.work.deadlineMinute):''), item.work?.required || due && due <= localDate() ? '必须推进' : '可弹性调整'].filter(Boolean).join(' · ')}
      </small>}</span>
    <ChevronRight size={17} aria-hidden="true" />
  </button>
}

export function TodayFocus({ plan, state, today, clock, open, change, busy, ask }: {
  plan: Plan; state: State; today: string; clock: Date; open: Open; change: (energy: Energy) => void; busy: boolean; ask: (text: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const required = new Set(plan.today.filter(segment => mustAdvance(segment.item, state, today, segment.required)).map(segment => segment.item.id))
  const selected = new Set(plan.today.map(segment => segment.item.id))
  const compare = useMemo(() => (['low','normal','high'] as const).map(energy => schedule({
    ...state, preferences: { ...state.preferences, energy }
  }, today, clock)), [state, today, clock])
  const signature = (value: Plan) => value.today.map(row => [row.item.id, row.slot, row.minutes, row.breakAfter, row.breakBefore].join(':')).join('|')
  const same = compare.every(value => signature(value) === signature(plan))
  const deferred = [...new Map(compare.flatMap(value => value.today.map(row => [row.item.id, row.item] as const))).values()]
    .filter(item => !selected.has(item.id) && !mustAdvance(item, state, today))
  const previewMinutes = plan.today.reduce((sum, row) => sum + row.minutes, 0)
  const recovery = plan.today.reduce((sum, row) => sum + row.breakBefore + row.breakAfter, 0)
  const rest = Math.max(0, plan.capacity.reduce((sum,row) => sum + row.minutes, 0) - previewMinutes - recovery)
  const future = new Set(plan.today.filter(row => !compare[1].today.some(normal => normal.item.id === row.item.id)).map(row => row.item.id)).size
  for (const item of state.items) {
    if (item.category !== 'task' || item.status !== 'active') continue
    if (mustAdvance(item, state, today)) {
      required.add(item.id); selected.add(item.id)
    }
  }
  const rows = [...selected].map(id => state.items.find(item => item.id === id)!).sort((a,b) => Number(required.has(b.id)) - Number(required.has(a.id)))
  const risks = plan.risks.filter(risk => risk.hard && required.has(risk.id))
  const pending = plan.details.filter(row=>!plan.today.some(segment=>segment.item.id===row.item.id))
  const unplanned = pending.filter(row=>!selected.has(row.item.id))
  const pendingReasons = new Map(plan.risks.map(row=>[row.id,row.reason]))
  const gap = rows.filter(item => risks.some(risk => risk.id === item.id) && (taskDates(item, state).due ?? today) <= today)
    .reduce((sum, item) => sum + Math.max(0, (remainingMinutes(item) ?? 0) - plan.today.filter(row => row.item.id === item.id)
      .reduce((placed, row) => placed + row.minutes, 0)), 0)
  return <section className="panel energy-panel">
    <div className="section-heading"><h2><Sprout size={20} /> 今日精力</h2><span className="small muted">{energyLabels[state.preferences.energy]}</span></div>
    <EnergySelect energy={state.preferences.energy} change={change} disabled={busy} />
    <p className="energy-difference" role="status">{same
      ? (plan.today.length ? '三档安排相同。当前任务与可用时段已限定执行顺序。' : '今天还没有符合排入条件的任务或可用时段。')
      : state.preferences.energy === 'low' ? '先守住必要任务。' + (deferred.length ? deferred.length + ' 项弹性任务可以顺延。' : '剩余时间留给恢复。')
      : state.preferences.energy === 'high' && future ? '今天可多推进 ' + future + ' 项任务，仍保留恢复时间。'
      : '先推进必要事项，今天还可安排 ' + [...selected].filter(id => !required.has(id)).length + ' 项弹性任务。'}</p>
    <p className="small muted">执行 {previewMinutes} 分钟 · 恢复 {recovery} 分钟 · 未占用 {rest} 分钟</p>
    <details open className="focus-details"><summary>必须推进 {required.size} 项 · 可弹性调整 {rows.length - required.size} 项</summary>
      {rows.length ? rows.slice(0, expanded ? undefined : 5).map(item => <TaskLine key={item.id} item={item} state={state} open={open}
        text={[required.has(item.id) ? '必须推进' : '可弹性调整', remainingMinutes(item) == null ? '耗时待估' : '剩余 ' + remainingMinutes(item) + ' 分钟',
          taskStatus(item, state), !plan.today.some(row=>row.item.id===item.id) ? (remainingMinutes(item)==null?'等待估算':'今日尚未排入') : '已排入今日'].filter(Boolean).join(' · ')} />) : <p className="muted">今天还没有排入任务。</p>}
      {rows.length > 5 && <button className="quiet" onClick={() => setExpanded(value => !value)}>{expanded ? '收起其余任务' : '查看其余任务'}</button>}
    </details>
    {!!unplanned.length && <details open className="focus-details"><summary>待安排 · {unplanned.length} 项</summary>
      {unplanned.slice(0,expanded?undefined:6).map(row=><TaskLine key={row.item.id} item={row.item} state={state} open={open}
        text={row.remaining==null?'耗时待估 · 工作量还未确认':pendingReasons.get(row.item.id) ?? (row.dates.length?'今日未排入 · 首个执行日 '+row.dates[0]:'今日未排入 · 需核对可用时段或依赖')}/>)}
      {unplanned.length>6 && !expanded && <button className="quiet" onClick={()=>setExpanded(true)}>显示全部待安排</button>}
    </details>}
    {!!deferred.length && <details className="focus-details"><summary>可顺延 · {deferred.length} 项</summary>
      {deferred.map(item => <TaskLine key={item.id} item={item} state={state} open={open} />)}</details>}
    {!!risks.length && <>{gap > 0 && <p className="small muted">今天还有 {gap} 分钟必要工作未能排入。</p>}<RiskList risks={risks} plan={plan} /><button className="secondary" onClick={() => ask('请检查今天必须推进但排不下的任务，给我一个低负荷调整方案。')}>请小云协助 <ArrowRight size={16} /></button></>}
  </section>
}

type CalendarView = 'month' | 'week' | 'day'
const weekdays = ['一','二','三','四','五','六','日']
const views = { month: '月', week: '周', day: '日' }
const eventNames = { fixed:'固定事项', plan: '计划执行', target: '目标完成', due: '实际截止', done: '已完成', wait: '等待跟进' }
type EventKind = keyof typeof eventNames
type CalendarEvent = { item: Item; kind: EventKind; minutes?: number; start?:number; end?:number }

export function CalendarPage({ today, state, plan, open, create, arrange, ask, addEntry }: {
  today: string; state: State; plan: Plan; open: Open; create: (date: string) => void; arrange: (date: string) => void;
  addEntry: (date: string) => void; ask: (text: string) => void
}) {
  const [selected, select] = useState(today)
  const [view, setView] = useState<CalendarView>(() => matchMedia('(max-width: 720px)').matches ? 'week' : 'month')
  const actual = new Date(selected + 'T12:00:00')
  const month = actual.getMonth()
  const first = localDate(new Date(actual.getFullYear(), month, 1, 12))
  const anchor = view === 'month' ? first : selected
  const weekday = (new Date(anchor + 'T12:00:00').getDay() + 6) % 7
  const dates = view === 'day' ? [selected] : Array.from({ length: view === 'week' ? 7 : 42 }, (_, index) => shiftDate(anchor, index - weekday))
  const events = new Map<string, CalendarEvent[]>()
  const add = (date: string | undefined, event: CalendarEvent) => {
    if (!date) return
    const existing = events.get(date) ?? []
    const equal = existing.find(entry => entry.item.id === event.item.id && entry.kind === event.kind && entry.start===event.start)
    if (equal) { if (event.minutes) equal.minutes = (equal.minutes ?? 0) + event.minutes; return }
    events.set(date, [...existing, event])
  }
  for (const item of state.items) {
    if (item.status === 'archived') continue
    if (item.fixed) {
      add(item.fixed.date,{item,kind:'fixed',start:item.fixed.start,end:item.fixed.start+item.fixed.minutes,minutes:item.fixed.minutes})
      continue
    }
    if (item.status === 'done' || item.category === 'waiting' && item.status === 'active') {
      add(item.status === 'done' ? item.updatedAt && localDate(new Date(item.updatedAt)) : item.followUp, { item, kind: item.status === 'done' ? 'done' : 'wait' })
      continue
    }
    if (item.category !== 'task') continue
    const { target, due } = taskDates(item, state)
    add(target ?? item.scheduled ?? item.work?.executionDate, { item, kind: 'target' })
    add(due, { item, kind: 'due' })
  }
  for (const segment of plan.segments) add(segment.date, { item: segment.item, kind: 'plan', minutes: segment.minutes, start:segment.start,end:segment.end })
  for (const session of state.companion?.sessions ?? []) {
    const item = state.items.find(row => row.id === session.itemId)
    if (item && item.status !== 'archived') add(session.date, { item, kind: 'done', minutes: session.plannedMinutes })
  }
  const rows = events.get(selected) ?? []
  const planned = plan.segments.filter(segment => segment.date === selected)
  const plannedCount = new Set(planned.map(segment => segment.item.id)).size
  const must = new Set([...planned.filter(segment => mustAdvance(segment.item, state, selected, segment.required)).map(segment => segment.item.id),
    ...rows.filter(row => row.kind === 'due').map(row => row.item.id)])
  const move = (offset: number) => select(view === 'month'
    ? localDate(new Date(actual.getFullYear(), month + offset, 1, 12))
    : shiftDate(selected, offset * (view === 'week' ? 7 : 1)))
  return <>
    <div className="page-heading page-heading-action"><div><p className="date-line"><span />模拟日历</p><h1>日历</h1></div>
      <button className="primary" onClick={() => create(selected)}><Plus size={18} />新建任务</button></div>
    <section className="panel calendar-panel">
      <div className="calendar-toolbar"><div className="calendar-nav">
        <button className="icon-button" aria-label="上一段日期" onClick={() => move(-1)}><ChevronLeft size={20} /></button>
        <strong>{view === 'month' ? actual.getFullYear() + '年' + (month + 1) + '月' : fullDate(selected)}</strong>
        <button className="icon-button" aria-label="下一段日期" onClick={() => move(1)}><ChevronRight size={20} /></button>
      </div><div className="calendar-nav">
        <button className="quiet" onClick={() => select(today)}>今天</button>
        {(Object.keys(views) as CalendarView[]).map(key => <button className="chip" key={key} aria-label={views[key] + '视图'} aria-pressed={key === view} onClick={() => setView(key)}>{views[key]}</button>)}
      </div></div>
      {view !== 'day' && <div className="calendar-grid">
        {weekdays.map(day => <span key={day} className="calendar-weekday">{day}</span>)}
        {dates.map(date => {
          const entries = events.get(date) ?? []
          return <button key={date} className={'calendar-day ' + (view === 'month' && Number(date.slice(5,7)) !== month + 1 ? 'outside' : '')}
            aria-label={date + (entries.length ? '，' + entries.length + ' 项' : '')} aria-pressed={selected === date}
            aria-current={date === today ? 'date' : undefined} onClick={() => select(date)}>
            <span>{Number(date.slice(-2))}</span><span className="calendar-dots">{[...new Set(entries.map(event => event.kind))].map(kind => <i key={kind} className={kind} />)}</span>
          </button>
        })}
      </div>}
      <div className="calendar-legend">{Object.entries(eventNames).map(([key, value]) => <span key={key}><i className={key} />{value}</span>)}</div>
    </section>
    <section className="panel calendar-agenda">
      <div className="section-heading"><h2><CalendarDays size={18} />{fullDate(selected)}</h2><button className="secondary" onClick={() => arrange(selected)}>安排已有任务</button></div>
      <p className="small muted">预计执行 {planned.reduce((sum, row) => sum + row.minutes, 0)} 分钟 · 必须推进 {must.size} 项 · 弹性 {plannedCount - [...must].filter(id => planned.some(row => row.item.id === id)).length} 项</p>
      {!rows.length && <p className="muted">{events.size ? '这一天还没有任务或日期记录。' : '日历还没有事项。添加一件事，或告诉小云帮你安排。'}</p>}
      <div className="item-actions calendar-entry-actions"><button className="secondary" onClick={() => addEntry(selected)}>添加事项</button>
        <button className="quiet" onClick={() => ask('请帮我看看 ' + selected + ' 的安排。')}>告诉小云</button></div>
      {rows.map(({item, kind, minutes,start,end}) => <TaskLine key={item.id + kind + (start??'')} item={item} state={state} open={open}
        text={eventNames[kind] + (kind==='due'&&item.work?.deadlineMinute!=null?' · '+clockLabel(item.work.deadlineMinute):'') + (start!=null && end!=null ? ' · '+clockLabel(start)+'–'+clockLabel(end) : '') +
          (minutes ? ' · ' + minutes + ' 分钟' : '') + (item.status==='done' && kind==='fixed'?' · 已完成':'') + (item.calendarLink ? ' · 模拟日历' : '')} />)}
    </section>
  </>
}

export function TaskDetails({ item, state, plan, close, edit, arrange, ask, act }: {
  item: Item; state: State; plan: Plan; close: () => void; edit: () => void; arrange: () => void; ask: () => void
  act: (action: 'start' | 'pause' | 'done' | 'archive' | 'restore' | 'delete') => Promise<boolean>
}) {
  const [busy, setBusy] = useState(false)
  const { target, due } = taskDates(item, state)
  const minutes = remainingMinutes(item)
  const estimate = item.work?.estimate
  const same = plan.details.find(detail => detail.item.id === item.id)
  const dependencies = (item.work?.dependsOn ?? []).map(id => state.items.find(value => value.id === id))
  const blocked = dependencies.some(row => row?.status !== 'done')
  const children = item.work?.goalId ? state.items.filter(row => row.id !== item.id && row.work?.goalId === item.work?.goalId) : []
  const run = async (action: Parameters<typeof act>[0]) => {
    setBusy(true)
    try { if (await act(action) && action !== 'start' && action !== 'pause') close() }
    finally { setBusy(false) }
  }
  return <Dialog title={item.title} close={close}>
    <p className="task-detail-status">{taskStatus(item, state)} · {item.calendarLink ? state.calendar?.find(row => row.id === item.calendarLink?.id)?.source === 'android' ? 'Android 日历' : '模拟日历' : item.origin === 'agent' ? '小云建议' : '用户创建'}</p>
    {item.notes && <p className="task-notes">{item.notes}</p>}
    <dl className="task-facts">
      {item.fixed && <><dt>固定时间</dt><dd>{item.fixed.date} {clockLabel(item.fixed.start)}–{clockLabel(item.fixed.start+item.fixed.minutes)}</dd></>}
      {target && <><dt>目标完成日</dt><dd>{target}</dd></>}
      {due && <><dt>实际截止</dt><dd>{due}{item.work?.deadlineMinute!=null?' '+clockLabel(item.work.deadlineMinute):''}</dd></>}
      {item.category === 'task' && <><dt>预计剩余</dt><dd>{minutes == null ? '待估' : minutes + ' 分钟'} · {cognitiveLabels[cognitiveLoad(item).kind]}</dd></>}
      {(item.work?.executionDate ?? item.scheduled) && <><dt>期望执行日</dt><dd>{item.work?.executionDate ?? item.scheduled}</dd></>}
      {!!same?.dates.length && <><dt>排程执行日</dt><dd>{same.dates.slice(0, 4).join('、')}</dd></>}
      {same?.latestStart && <><dt>最晚启动</dt><dd>{same.latestStart}</dd></>}
      {item.followUp && <><dt>跟进日期</dt><dd>{item.followUp}</dd></>}
      {item.work?.actualMinutes != null && <><dt>已反馈实耗</dt><dd>{item.work.actualMinutes} 分钟</dd></>}
      {!!item.work?.worked && <><dt>已完成计划工作</dt><dd>{item.work.worked} 分钟</dd></>}
    </dl>
    {!!dependencies.length && <p className="small muted">前置任务　{dependencies.map(row => row?.title ?? '缺失任务').join('、')}</p>}
    {!!children.length && <details><summary>查看同目标任务</summary>{children.map(row => <p key={row.id}>{row.title} · {taskStatus(row, state)}</p>)}</details>}
    {estimate && <details><summary>查看估时依据</summary><p>{estimate.min}–{estimate.max} 分钟 · {estimate.confirmed ? '已确认' : '暂估'} · 可信度 {({low:'低',medium:'中',high:'高'})[estimate.confidence]}</p><p>{estimate.basis}</p><p>剩余工作　{estimate.remainingWork}</p></details>}
    <RiskList risks={plan.risks.filter(risk => risk.id === item.id)} />
    <div className="dialog-actions wrap">
      {item.status === 'active' && item.category === 'task' && <button className="secondary" disabled={busy || blocked} onClick={() => void run(item.work?.startedAt ? 'pause' : 'start')}>{item.work?.startedAt ? '暂停' : item.work?.pausedAt ? '继续任务' : '开始任务'}</button>}
      {item.status === 'active' && (item.category === 'task' || item.category === 'waiting') && <button className="primary" disabled={busy || blocked} onClick={() => void run('done')}>标记完成</button>}
      <button className="secondary" disabled={busy} onClick={edit}>编辑</button>
      {item.status === 'active' && item.category === 'task' && <button className="secondary" disabled={busy} onClick={arrange}>调整日期</button>}
      <button className="quiet" disabled={busy} onClick={ask}><Cloud size={16} />{item.category==='idea'?'交给小云转为任务':'请小云调整'}</button>
      <button className="quiet" disabled={busy} onClick={() => void run(item.status === 'active' ? 'archive' : 'restore')}>{item.status === 'active' ? '归档' : '恢复'}</button>
      <button className="quiet danger" disabled={busy} onClick={() => void run('delete')}>删除</button>
    </div>
  </Dialog>
}

