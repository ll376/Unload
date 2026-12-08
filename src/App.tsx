import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, Check, ChevronRight, Cloud as CloudIcon, Inbox, LayoutList, Plus, Search, Settings2, Sun } from 'lucide-react'
import { applyDraft, runAgent, type Draft } from './agent'
import { validatePlan } from './agentContext'
import { readConfig } from './api'
import { calendarSource, clockLabel, localDate } from './calendar'
import { syncCalendarTasks } from './calendarSync'
import { type Proposal } from './companionAgent'
import { talk } from './agentOrchestrator'
import { initialSession, readyProposal, storeProposal } from './agentSession'
import { Conversation, DailyBoard, DelayDialog, ReviewDialog, type ChatStatus } from './CompanionUI'
import { CalendarDebug, CalendarEditor, DEV_MODE } from './CalendarDebug'
import { Editor } from './Editor'
import { cognitiveLoad, explicitMemory } from './memory'
import { resolveLocalAction, understandTurn } from './turnPolicy'
import { dueWaiting } from './planning'
import { completeSegment, schedule } from './scheduler'
import { Settings } from './Settings'
import { CalendarPage, HomeSummaries, TaskDetails, TaskLine, TodayFocus, taskStatus } from './Product'
import { MemoryPanel, BackupPanel, ResetPanel } from './PersonalData'
import { commitState, loadState, resetBusinessData } from './storage'
import { clearBusinessSession, workspaceSignal } from './workspaceState'
import { categories, energyLabels, labels, type Category, type Item, type ItemInput, type State, type Status } from './types'
import { CategoryTag, Dialog, Metadata } from './ui'

const navigation = [
  { page: 'home', label: '今天', Icon: Sun },
  { page: 'calendar', label: '日历', Icon: CalendarDays },
  { page: 'inbox', label: '任务', Icon: LayoutList },
  { page: 'cloud', label: '小云', Icon: CloudIcon }
] as const
type Page = typeof navigation[number]['page'] | 'settings'
type Filter = Category | 'all'
type View = Status | 'all'

function getPage(): Page {
  if (window.location.hash === '#settings') return 'settings'
  return navigation.find(entry => '#' + entry.page === window.location.hash)?.page ?? 'home'
}

function describeFreshPlan(plan: ReturnType<typeof schedule>, ids: string[], whole: boolean, day: string) {
  const rows = whole ? plan.segments.filter(row=>row.date===day) : plan.segments.filter(row=>ids.includes(row.item.id))
  const relevant = plan.risks.filter(row => (whole || ids.includes(row.id)) && row.hard)
  const upcoming = rows.slice(0,3).map(row=>row.date.slice(5)+' '+clockLabel(row.start)+' '+row.item.title).join('、')
  return [upcoming ? '接下来可安排 ' + upcoming + '。' : whole ? (day===localDate()?'今天':day)+'没有可排入的执行块。' : '',
    relevant.length ? '需留意「' + relevant.slice(0,2).map(row=>row.title).join('、') + '」的时间缺口。' : ''].filter(Boolean).join('')
}

function approveEstimates(proposal: Proposal): State {
  const ids = new Set(proposal.taskIds)
  return { ...proposal.state, items: proposal.state.items.map(item => item.work?.estimate && ids.has(item.id)
    ? { ...item, work: { ...item.work, estimate: { ...item.work.estimate, confirmed: true } } } : item) }
}

export function App() {
  const [page, setPage] = useState(getPage)
  const [state, setState] = useState<State>()
  const [config, setConfig] = useState(readConfig)
  const [working, setWorking] = useState(false)
  const [chatStatus, setChatStatus] = useState<ChatStatus>({ phase: 'idle' })
  const chatRequest = useRef<AbortController | undefined>(undefined)
  const [starter, setStarter] = useState<{ text: string }>()
  const [reviewError, setReviewError] = useState('')
  const [detailId, setDetailId] = useState<string>()
  const [arrangeDate, setArrangeDate] = useState<string>()
  const [calendarDate, setCalendarDate] = useState<string>()
  const [taskStage, setTaskStage] = useState('all')
  const [groupLimits, setGroupLimits] = useState<Record<string, number>>({})
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [undo, setUndo] = useState<{ before: State; revision: number }>()
  const [draft, setDraft] = useState<Draft>()
  const [capture, setCapture] = useState(false)
  const [captureText, setCaptureText] = useState('')
  const proposal = readyProposal(state)
  const [reviewing, setReviewing] = useState(false)
  const [delaying, setDelaying] = useState<Item>()
  const [preferredDate, setPreferredDate] = useState<string>()
  const [selected, setSelected] = useState<string[]>([])
  const [saveEnergy, setSaveEnergy] = useState(true)
  const [editing, setEditing] = useState<Item>()
  const [filter, setFilter] = useState<Filter>('all')
  const [view, setView] = useState<View>('all')
  const [query, setQuery] = useState('')
  const [showOriginals, setShowOriginals] = useState(false)
  const [clock, setClock] = useState(() => new Date())
  const today = localDate(clock)
  const [bootError, setBootError] = useState('')
  const lock = useRef(false)
  const epoch = useRef<string | undefined>(undefined)
  const resetting = useRef(false)

  useEffect(() => {
    const refresh = () => {
      void loadState().then(next => {
        if (epoch.current !== undefined && epoch.current !== (next.resetEpoch ?? '')) {
          resetting.current = true
          chatRequest.current?.abort()
          clearBusinessSession()
          location.reload()
          return
        }
        epoch.current = next.resetEpoch ?? ''
        setState(previous => previous && previous.revision > next.revision ? previous : next)
        setBootError('')
      }).catch(failure => setBootError(failure.message))
      setClock(new Date())
    }
    const remote = (event: StorageEvent) => { if (event.key === workspaceSignal) refresh() }
    const visible = () => { if (document.visibilityState === 'visible') refresh() }
    refresh()
    const hash = () => { setPage(getPage()); setError(''); setNotice(''); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', hash)
    window.addEventListener('focus', refresh)
    window.addEventListener('storage',remote)
    document.addEventListener('visibilitychange',visible)
    const clock = window.setInterval(() => setClock(new Date()), 5000)
    return () => {
      window.removeEventListener('hashchange', hash)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('storage',remote)
      document.removeEventListener('visibilitychange',visible)
      chatRequest.current?.abort()
      window.clearInterval(clock)
    }
  }, [])

  useEffect(() => {
    if (!proposal && !working) setReviewing(false)
  }, [Boolean(proposal), working])

  function openInbox(category: Filter = 'all') {
    setFilter(category)
    setView('active')
    setTaskStage('all')
    setGroupLimits({})
    setQuery('')
    setShowOriginals(false)
    window.location.hash = 'inbox'
  }

  function openTask(item: Item) { setDetailId(item.id) }
  function askCloud(text: string) { setStarter({ text }); window.location.hash = 'home' }
  function newItem(category: Category = 'task', scheduled?: string) {
    setEditing({ id: crypto.randomUUID(), title: '', notes: '', category, status: 'active', priority: 'normal',
      origin: 'user', scheduled, createdAt: '', updatedAt: '' })
  }

  async function save(next: State, message: string, onError = setError) {
    try {
      await commitState(next)
      setState(await loadState())
      setClock(new Date())
      setError('')
      setNotice(message)
      return true
    } catch (failure) {
      onError((failure as Error).message)
      void loadState().then(setState).catch(refreshError => setBootError(refreshError.message))
      return false
    }
  }

  async function unload(input: string) {
    if (!state || lock.current || !input.trim()) return false
    lock.current = true
    setWorking(true)
    setError('')
    setNotice('')
    try {
      const result = await runAgent(state, { ...config, key: '' }, 'unload', input.trim())
      setCapture(false)
      setDraft(result)
      setSelected(result.changes.map(change => change.after.id))
      setSaveEnergy(true)
      return false
    } catch (failure) { setError((failure as Error).message); return false }
    finally { lock.current = false; setWorking(false) }
  }

  async function confirmDraft() {
    if (!state || !draft || lock.current) return
    lock.current = true
    setWorking(true)
    const changed = draft.changes.filter(change => selected.includes(change.after.id))
    try {
      if (draft.source && state.sources.some(source => source.id === draft.source?.id)) throw new Error('这条思绪已保存，请关闭预览。')
      // Recheck the snapshot after time spent reviewing.
      const existing = new Map(state.items.map(item => [item.id, item]))
      const canonical = (title: string) => title.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
      const conflict = changed.some(({ before, after }) => before
        ? JSON.stringify(existing.get(before.id)) !== JSON.stringify(before)
        : state.items.some(item => item.category === after.category && canonical(item.title) === canonical(after.title)))
      if (conflict) throw new Error('相关记录已变化，请取消预览并重新整理。')
      if (await save(applyDraft(state, { ...draft, energy: saveEnergy ? draft.energy : undefined }, selected), changed.length
        ? '已寄存 ' + changed.length + ' 条内容。' : '原始思绪已保存。')) {
        setCaptureText('')
        setDraft(undefined)
      }
    } catch (failure) { setError((failure as Error).message) }
    finally { lock.current = false; setWorking(false) }
  }

  function stopChat() {
    const request = chatRequest.current
    if (!request) return
    request.abort()
  }

  async function send(text: string, retry = false) {
    if (!state?.companion || chatRequest.current) return false
    const controller = new AbortController()
    chatRequest.current = controller
    const active = () => chatRequest.current === controller && !controller.signal.aborted
    const phase = retry ? 'retrying' : 'sending'
    setChatStatus({ phase, text, stage: 'reading' })
    setNotice('')
    try {
      const current = await loadState()
      const result = await talk(current, config, text, readyProposal(current), {
        signal: controller.signal, stage: stage => { if (active()) setChatStatus({ phase, text, stage }) }
      })
      if (!active()) throw new Error('已停止等待小云。')
      const latest = await loadState()
      if (!active()) throw new Error('已停止等待小云。')
      if (latest.resetEpoch !== current.resetEpoch) { resetting.current=true; clearBusinessSession(); location.reload(); return false }
      const changed = latest.revision !== current.revision
      const actionTime = new Date()
      const session = latest.companion!.dialogue ?? initialSession()
      const command = understandTurn(text,latest,session)
      let immediate = result.proposal?.immediate ? result.proposal : undefined
      if (changed && result.proposal) {
        const rechecked = result.locallyResolved && !result.resumedMessageId && immediate && resolveLocalAction(latest,command,localDate(actionTime),actionTime).proposal
        const sameTargets = rechecked && immediate && (command.create && command.source!=='session'
          ? rechecked.taskIds.length===immediate.taskIds.length
          : JSON.stringify([...rechecked.taskIds].sort())===JSON.stringify([...immediate.taskIds].sort()))
        if (!rechecked || !rechecked.immediate || !sameTargets) {
          throw new Error('另一处刚更新了记录。这次没有应用，请重试，我会按最新记录核算。')
        }
        immediate = rechecked
      }
      const action = immediate ? syncCalendarTasks(immediate.state) : latest
      const planNow = immediate ? validatePlan(action,localDate(actionTime),actionTime) : undefined
      const next = planNow ? { ...action, plan: {date:localDate(actionTime),energy:action.preferences.energy,
        ids:[...new Set(planNow.today.map(row=>row.item.id))]} } : action
      const cancel = /取消草稿|丢弃草稿/.test(text)
      const candidate = immediate || cancel || changed ? undefined : result.proposal ?? readyProposal(latest)
      const updateMemory = !command.readOnly
      const memories = updateMemory ? explicitMemory(next.companion!.memories,text,result.turns[0].id) : next.companion!.memories
      const pending = candidate ? storeProposal(memories === next.companion!.memories ? candidate : {
        ...candidate, state: { ...candidate.state, companion: { ...candidate.state.companion!,
          memories: explicitMemory(candidate.state.companion!.memories, text, result.turns[0].id) } }
      }, latest.revision + 1) : undefined
      setChatStatus({ phase, text, stage: 'saving' })
      const learned = memories !== next.companion!.memories
      const [userTurn, response] = result.turns
      const details = planNow && (result.useLivePlan || immediate?.taskIds.some(id=>next.items.find(item=>item.id===id)?.category==='task'))
        ? describeFreshPlan(planNow, immediate?.taskIds ?? [],result.useLivePlan,result.planDate) : ''
      const spoken = immediate ? [result.emotionalCapture && !/已.{0,10}(?:保存|记录|安排|完成|更新|添加|寄存|记下|写入)/.test(response.text) ? response.text : '',
        immediate.summary.join(' '), details, result.question].filter(Boolean).join('\n')
        : learned ? '记住了。之后我会按这个偏好来。'
        : response.text
      const withSource=immediate ? next.items.map(item=>immediate.taskIds.includes(item.id)&&!item.sourceMessageId&&!latest.items.some(previous=>previous.id===item.id)
        ? {...item,sourceMessageId:result.resumedMessageId??userTurn.id}:item) : next.items
      const committed = await commitState({ ...next, items:withSource, companion: { ...next.companion!, memories,
        chat: [...latest.companion!.chat, userTurn, { ...response, text: spoken }],
        dialogue: { ...result.dialogue,
          activeGoals:immediate?.taskIds.length?immediate.taskIds:result.dialogue.activeGoals, pendingProposal: pending,
          lastActionResult: immediate ? { status: 'correction', at: new Date().toISOString(), summary: immediate.summary, messageId:userTurn.id, taskIds:immediate.taskIds }
            : latest.companion!.dialogue?.lastActionResult }
      } })
      const saved = await loadState()
      if (!saved.companion?.chat.some(turn => turn.id === response.id)) throw new Error('对话写入未通过校验。请重新发送。')
      for (const id of immediate?.taskIds ?? []) {
        if (JSON.stringify(saved.items.find(row=>row.id===id)) !== JSON.stringify(committed.items.find(row=>row.id===id))) {
          throw new Error('记录在复读时发生了变化。请查看最新工作区。')
        }
      }
      if (immediate && saved.revision === committed.revision
        && JSON.stringify([saved.plan,saved.calendar,saved.preferences,saved.companion?.availability,saved.companion?.availableUntil])
          !== JSON.stringify([committed.plan,committed.calendar,committed.preferences,committed.companion?.availability,committed.companion?.availableUntil])) {
        throw new Error('计划或日历写入未通过校验。请重新查看当前记录。')
      }
      setState(currentState=>currentState && currentState.revision>saved.revision ? currentState : saved)
      setClock(new Date())
      setChatStatus({ phase: 'completed', text })
      if (immediate || learned) {
        setUndo({ before: latest, revision: committed.revision })
        setNotice(immediate ? immediate.summary.join(' ') : '小云的记忆已更新。')
      }
      return true
    } catch (failure) {
      if (resetting.current) { clearBusinessSession(); return false }
      setChatStatus({ phase: 'failed', text, error: controller.signal.aborted ? '已停止等待小云。消息已保留。' : (failure as Error).message })
      return false
    } finally { if (chatRequest.current === controller) chatRequest.current = undefined }
  }

  async function resetWorkspace(revision: number) {
    resetting.current = true
    chatRequest.current?.abort()
    try {
      await resetBusinessData(revision)
      location.reload()
      return true
    } catch (error) {
      resetting.current = false
      setError((error as Error).message)
      setState(await loadState())
      return false
    }
  }

  async function undoLast() {
    if (!undo || chatRequest.current || lock.current) return
    const current = await loadState().catch(() => undefined)
    if (!current?.companion || current.revision !== undo.revision) {
      setError('记录已继续变化。可在任务或记忆中手动调整。')
      setUndo(undefined)
      return
    }
    const before = undo.before
    const companion = { ...before.companion!, chat: current.companion.chat, dialogue: {
      ...(current.companion.dialogue ?? initialSession()), pendingProposal: undefined, lastActionResult: undefined
    } }
    if (await save({ ...before, revision: current.revision, companion }, '已撤销上一次改动。')) setUndo(undefined)
  }

  async function confirmProposal() {
    if (!state || !proposal || lock.current) return
    if (state.revision !== proposal.revision) {
      setReviewError('本地记录已更新，请继续对话让小云按最新数据重新拟定。')
      return
    }
    lock.current = true
    setWorking(true)
    setReviewError('')
    try {
      const current = await loadState()
      if (current.revision !== proposal.revision) {
        setState(current)
        setReviewing(false)
        return
      }
      const calendar = proposal.calendarOps.length
        ? await calendarSource.adapter(current.calendar ?? []).apply(proposal.calendarOps) : current.calendar
      const updated = syncCalendarTasks({ ...approveEstimates(proposal), calendar })
      updated.companion = { ...updated.companion!, chat: state.companion!.chat, dialogue: {
        ...(state.companion?.dialogue ?? initialSession()), pendingProposal: undefined,
        lastActionResult: { status: 'saved', at: new Date().toISOString(), summary: proposal.summary }
      } }
      const date = localDate()
      const checked = validatePlan(updated, date)
      if (updated.plan) updated.plan = { date, energy: updated.preferences.energy,
        ids: [...new Set(checked.today.map(segment => segment.item.id))] }
      if (await save(updated, '小云的调整已保存。', setReviewError)) {
        setReviewing(false)
        await loadState().then(setState)
      }
    } catch (failure) { setReviewError((failure as Error).message) }
    finally { lock.current = false; setWorking(false) }
  }

  async function editItem(fields: ItemInput) {
    if (!state || !editing) return false
    const old = state.items.find(item => item.id === editing.id)
    if (editing.createdAt && JSON.stringify(old) !== JSON.stringify(editing)) {
      setError('这条记录在另一个操作中已更新，请重新打开。')
      return false
    }
    const now = new Date().toISOString()
    const estimate = editing.work?.estimate
    const work = fields.category !== 'task' ? undefined : fields.minutes === editing.minutes ? editing.work
      : { ...editing.work, estimate: fields.minutes == null ? undefined : {
        scope: estimate?.scope || fields.title, progress: estimate?.progress || '尚未说明',
        remainingWork: estimate?.remainingWork || '用户填写剩余时长', basis: '用户在任务内设置',
        minutes: fields.minutes, min: fields.minutes, max: fields.minutes, confidence: 'high' as const,
        source: 'user' as const, confirmed: true, workedAtEstimate: editing.work?.worked ?? 0
      } }
    const item: Item = { ...editing, ...fields, work,
      createdAt: editing.createdAt || now, updatedAt: now }
    if (item.category === 'task') item.work = { ...item.work, load: cognitiveLoad(item) }
    const next = syncCalendarTasks({ ...state, items: old ? state.items.map(value => value.id === old.id ? item : value) : [item, ...state.items] })
    if (item.category === 'task' && fields.scheduled && (!old || fields.scheduled !== old.scheduled)) {
      const checked = schedule(next, today)
      const risk = checked.risks.filter(row => row.id === item.id || row.hard)
      if (risk.length && !window.confirm('重算发现风险：' + risk.slice(0, 3).map(row => row.title + ' · ' + row.reason).join('\n') + '\n仍要保存？')) return false
    }
    return save(next, item.category === 'task' ? '任务已保存，安排已更新。' : '寄存内容已保存。')
  }

  async function itemAction(item: Item, action: 'start' | 'pause' | 'done' | 'archive' | 'restore' | 'delete') {
    if (!state) return false
    if (action === 'delete' && !window.confirm('永久删除「' + item.title + '」？这条寄存记录将无法恢复。')) return false
    const now = new Date().toISOString()
    const updated: Item = { ...item, updatedAt: now }
    if (action === 'start') updated.work = { ...item.work, startedAt: now, pausedAt: undefined }
    if (action === 'pause') updated.work = { ...item.work, startedAt: undefined, pausedAt: now }
    if (action === 'done') { updated.status = 'done'; if (updated.work) updated.work = { ...updated.work, startedAt: undefined, pausedAt: undefined } }
    if (action === 'archive') {
      updated.archivedFrom = item.status === 'done' ? 'done' : 'active'
      updated.status = 'archived'
    }
    if (action === 'restore') {
      updated.status = item.status === 'archived' ? item.archivedFrom ?? 'active' : 'active'
      updated.archivedFrom = undefined
    }
    const items = action === 'delete' ? state.items.filter(value => value.id !== item.id)
      : state.items.map(value => value.id === item.id ? updated : value)
    return save({ ...state, items }, { start: '已开始任务。', pause: '任务已暂停。', done: '已标记完成。', archive: '已归档。', restore: '已恢复。', delete: '已删除寄存记录。' }[action])
  }

  async function setPreferences(preferences: State['preferences']) {
    if (!state) return false
    const changed = preferences.energy !== state.preferences.energy
    return save({
      ...state, preferences, plan: changed ? undefined : state.plan,
      energyLog: changed ? [{ value: preferences.energy, at: new Date().toISOString() }, ...state.energyLog] : state.energyLog
    }, changed ? '精力状态已更新。' : '偏好已保存。')
  }

  const plan = useMemo(() => state ? schedule(state, today, clock) : undefined, [state, today, clock])
  const waiting = state ? dueWaiting(state, today) : []
  const opened = state?.items.find(item => item.id === detailId)
  const results = state?.items.filter(item => {
    if (view !== 'all' && item.status !== view || filter !== 'all' && item.category !== filter) return false
    if (taskStage !== 'all' && taskStatus(item, state) !== taskStage) return false
    const source = state.sources.find(value => value.id === item.sourceId)
    return !query.trim() || (item.title + ' ' + item.notes + ' ' + (source?.text ?? '')).toLowerCase().includes(query.trim().toLowerCase())
  }) ?? []
  const dateLabel = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date(today + 'T12:00:00'))

  return <div className="app">
    <header className="site-header"><div className="header-inner">
      <a href="#home" className="brand" aria-label="Unload 首页"><img src="./cloud.svg" alt="" /><span>Unload<span className="brand-dot">.</span><small>大脑卸载</small></span></a>
      <nav className="navigation" aria-label="主要导航">{navigation.map(({ page: destination, label, Icon }) =>
        <a href={'#' + destination} key={destination} aria-current={page === destination ? 'page' : undefined}><Icon size={18} />{label}</a>)}</nav>
      <a href="#settings" className="settings-link" aria-current={page === 'settings' ? 'page' : undefined}><Settings2 size={18} />设置</a>
    </div></header>

    <main className="shell">
      {bootError && <p className="error" role="alert">{bootError}</p>}
      {!bootError && !state && <p className="muted" role="status">正在读取本地记录…</p>}
      {state && <>
        {!draft && !reviewing && error && <div className="feedback error" role="alert">{error}</div>}
        {notice && <p className="feedback success" role="status"><Check size={17} />{notice}
          {undo && undo.revision === state.revision && <button className="quiet" onClick={() => void undoLast()}>撤销</button>}</p>}

        {(page === 'home' || page === 'cloud') && plan && <div className={page === 'home' ? 'workspace-grid' : 'workspace-cloud'}>
          <Conversation chat={state.companion?.chat ?? []} pending={proposal} status={chatStatus} ready={Boolean(config.key)}
            expired={Boolean(state.companion?.dialogue?.pendingProposal && !proposal)} starter={starter} useStarter={() => setStarter(undefined)}
            send={send} stop={stopChat} review={() => { setReviewError(''); setReviewing(true) }} />
          {page === 'home' && <aside className="today-rail" aria-label="今日安排">
            <div className="today-rail-title"><p className="date-line"><span />{dateLabel}</p><h1>今天</h1><a className="quiet" href="#calendar">日历 <ChevronRight size={16} /></a></div>
            <TodayFocus plan={plan} state={state} today={today} clock={clock} open={openTask} busy={working}
              change={energy => void setPreferences({ ...state.preferences, energy })} ask={askCloud} />
            <DailyBoard state={state} date={today} plan={plan} busy={working} compact
              finish={segment => void save(completeSegment(state, segment), '进度已保存。')} edit={openTask}
              delay={item => { setPreferredDate(undefined); setDelaying(item) }} />
            {!!waiting.length && <details className="panel"><summary>到了跟进日期 · {waiting.length} 项</summary>
              {waiting.map(item => <TaskLine key={item.id} item={item} state={state} open={openTask} />)}</details>}
          </aside>}
        </div>}

        {page === 'home' && <HomeSummaries state={state} today={today} open={openTask} enter={openInbox} add={newItem} />}

        {page === 'calendar' && plan && <CalendarPage today={today} plan={plan} state={state} open={openTask}
          create={date => newItem('task', date)} arrange={setArrangeDate} ask={askCloud} addEntry={setCalendarDate} />}


        {page === 'inbox' && <>
          <div className="page-heading page-heading-action"><div><h1>任务</h1><p>今天要做的事和暂时放下的思绪。</p></div><button className="primary" onClick={() => newItem(filter === 'all' ? 'task' : filter)}><Plus size={18} />{filter === 'all' || filter === 'task' ? '新建任务' : '手动寄存'}</button></div>
          <button className="secondary capture-button" onClick={() => setCapture(true)}><Inbox size={17} />寄存思绪</button>
          <section className="inbox-tools">
            <div className="search-field"><Search size={19} /><input aria-label="搜索寄存内容" placeholder="搜索标题、备注或原始思绪" value={query} onChange={event => setQuery(event.target.value)} /></div>
            {!showOriginals && <select aria-label="筛选状态" value={taskStage === 'all' ? view : taskStage} onChange={event => {
              const value = event.target.value
              if (['active','done','archived','all'].includes(value)) { setTaskStage('all'); setView(value as View) }
              else { setTaskStage(value); setView('active') }
            }}><option value="all">全部状态</option><option value="active">未完成</option><option value="待开始">待开始</option><option value="进行中">进行中</option><option value="已暂停">已暂停</option><option value="等待">等待</option><option value="done">已完成</option><option value="archived">已归档</option></select>}
          </section>
          <div className="chips" aria-label="寄存视图"><button className="chip" aria-pressed={!showOriginals && filter === 'all'} onClick={() => { setShowOriginals(false); setFilter('all') }}>全部</button>{categories.map(category => <button key={category} className="chip" aria-pressed={!showOriginals && filter === category} onClick={() => { setShowOriginals(false); setFilter(category) }}>{labels[category]}</button>)}<button className="chip" aria-pressed={showOriginals} onClick={() => setShowOriginals(!showOriginals)}>原始思绪</button></div>
          {showOriginals ? <div className="item-list">
            {state.sources.filter(source => source.text.toLowerCase().includes(query.trim().toLowerCase())).map(source =>
              <article className="panel source-entry" key={source.id}>
                <time className="small muted" dateTime={source.createdAt}>{new Date(source.createdAt).toLocaleString('zh-CN')}</time>
                <p>{source.text}</p>
                <button className="quiet danger" onClick={() => {
                  if (!window.confirm('永久删除这条原始思绪？已分类的寄存记录会保留。')) return
                  void save({ ...state, sources: state.sources.filter(value => value.id !== source.id) }, '已删除原始思绪。')
                }}>删除原文</button>
              </article>
            )}
            {!state.sources.some(source => source.text.toLowerCase().includes(query.trim().toLowerCase())) && <div className="panel empty"><Inbox size={34} strokeWidth={1.5} /><h2>{query ? '没有匹配的原始思绪' : '还没有原始思绪'}</h2></div>}
          </div> : results.length ? <div className="task-groups">{(() => {
            const when = new Set(plan?.today.map(row => row.item.id))
            const groups = [
              { title: '今天要做', rows: results.filter(item => item.status === 'active' && item.category === 'task' && (when.has(item.id) || (item.due != null && item.due <= today) || item.scheduled === today) && taskStatus(item, state) !== '等待') },
              { title: '等待与依赖', rows: results.filter(item => item.status === 'active' && taskStatus(item, state) === '等待') },
              { title: '待整理收件箱', rows: results.filter(item => item.status === 'active' && item.category !== 'task' && item.category !== 'waiting') },
              { title: '已完成', rows: results.filter(item => item.status === 'done') },
              { title: '已归档', rows: results.filter(item => item.status === 'archived') }
            ]
            const grouped = new Set(groups.flatMap(group => group.rows.map(item => item.id)))
            groups.splice(1, 0, { title: '接下来', rows: results.filter(item => !grouped.has(item.id)) })
            return groups.filter(group => group.rows.length).map(group => <details className="panel task-group" key={group.title}
              open={query.trim() || filter !== 'all' || view === 'done' || view === 'archived' || !['已完成','已归档','待整理收件箱'].includes(group.title) ? true : undefined}>
              <summary>{group.title} <span className="small muted">{group.rows.length}</span></summary>
              {group.rows.slice(0, groupLimits[group.title] ?? 5).map(item => <TaskLine key={item.id} item={item} state={state} open={openTask} />)}
              {group.rows.length > (groupLimits[group.title] ?? 5) && <button className="quiet" onClick={() => setGroupLimits(limits => ({ ...limits, [group.title]: (limits[group.title] ?? 5) + 10 }))}>显示更多</button>}
            </details>)
          })()}</div> : <div className="panel empty"><Inbox size={32} /><h2>{query ? '没有匹配的内容' : '这个视图还没有任务'}</h2></div>}
        </>}


        {page === 'settings' && <>
          <Settings config={config} onConfig={setConfig} preferences={state.preferences} onPreferences={setPreferences} />
          <section className="panel"><h2>日历连接</h2><p>当前使用模拟日历。网页端尚未接入 vivo 手机日历。</p></section>
          <MemoryPanel state={state} save={save} />
          <BackupPanel state={state} restore={next => save({...next,resetEpoch:state.resetEpoch}, '备份已恢复。')} />
          <ResetPanel state={state} reset={resetWorkspace} error={error} />
          {DEV_MODE && <CalendarDebug state={state} save={save} />}
        </>}
        {opened && plan && <TaskDetails key={opened.id} item={opened} state={state} plan={plan}
          close={() => setDetailId(undefined)} act={action => itemAction(opened, action)}
          edit={() => { setDetailId(undefined); setEditing(opened) }}
          arrange={() => { setDetailId(undefined); setPreferredDate(undefined); setDelaying(opened) }}
          ask={() => { setDetailId(undefined); askCloud(opened.category==='idea' ? '把「'+opened.title+'」转成任务' : '请帮我看看「' + opened.title + '」，需要的话帮我拆解并安排。') }} />}
        {calendarDate && <CalendarEditor date={calendarDate} busy={working} close={() => { if (!working) setCalendarDate(undefined) }} save={async entry => {
          if (lock.current) return
          lock.current = true
          setWorking(true)
          try {
            const current = await loadState()
            const calendar = await calendarSource.adapter(current.calendar ?? []).apply([{ action: 'create', entry }])
            if (await save({ ...current, calendar }, '事项已保存到模拟日历。')) setCalendarDate(undefined)
          } catch (failure) { setError((failure as Error).message) }
          finally { lock.current = false; setWorking(false) }
        }} />}
        {arrangeDate && <Dialog title={'安排到 ' + arrangeDate} close={() => setArrangeDate(undefined)}>
          {state.items.filter(item => item.category === 'task' && item.status === 'active').map(item =>
            <TaskLine key={item.id} item={item} state={state} open={() => { setPreferredDate(arrangeDate); setDelaying(item); setArrangeDate(undefined) }} />)}
          {!state.items.some(item => item.category === 'task' && item.status === 'active') && <p className="muted">目前没有可安排的任务。</p>}
        </Dialog>}
        {editing && <Editor item={editing} source={state.sources.find(value => value.id === editing.sourceId)} close={() => setEditing(undefined)} save={editItem} />}
        {delaying && <DelayDialog state={state} item={delaying} today={today} preferredDate={preferredDate} close={() => setDelaying(undefined)} save={next => save(next, '安排已保存，计划已重新计算。')} />}
        {reviewing && proposal && <ReviewDialog proposal={proposal} today={today} error={reviewError} busy={working}
          close={() => { if (!working) { setReviewing(false); setReviewError('') } }} confirm={() => void confirmProposal()} />}
        {capture && <Dialog title="寄存思绪" close={() => setCapture(false)}>
          <form className="form" onSubmit={event => { event.preventDefault(); void unload(captureText) }}>
            <label htmlFor="capture-text">要放进收件箱的内容</label>
            <textarea id="capture-text" autoFocus value={captureText} onChange={event => setCaptureText(event.target.value)} maxLength={3500} />
            <div className="dialog-actions"><button className="primary" disabled={working || !captureText.trim()}>预览寄存</button></div>
          </form>
        </Dialog>}
        {draft && <Dialog title="确认寄存"  close={() => { if (!working) { setDraft(undefined); setError('') } }}>
          <p className="muted">选择要寄存的内容。原始思绪会一并保存。</p>
          {draft.changes.length > 0 && <div className="draft-list">{draft.changes.map(({ before, after }) => <label className="draft-row" key={after.id}>
            <input type="checkbox" checked={selected.includes(after.id)} onChange={event => setSelected(event.target.checked ? [...selected, after.id] : selected.filter(id => id !== after.id))} />
            <div><div className="item-tags"><CategoryTag category={after.category} />{before && <strong className="small">更新已有事项</strong>}</div>
              <strong>{after.title}</strong>{after.notes && after.notes !== after.title && <p>{after.notes}</p>}<Metadata item={after} />{before && <details className="original"><summary>查看更新前内容</summary><p>{before.title}{before.notes ? ' · ' + before.notes : ''}</p><Metadata item={before} /></details>}</div>
          </label>)}</div>}
          {draft.duplicates.length > 0 && <p className="muted">已有相同寄存记录，已跳过：{draft.duplicates.join('、')}</p>}
          {draft.energy && <label className="energy-confirm"><input type="checkbox" checked={saveEnergy} onChange={event => setSaveEnergy(event.target.checked)} />同时记录{energyLabels[draft.energy]}</label>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="dialog-actions"><button className="secondary" disabled={working} onClick={() => { setDraft(undefined); setError('') }}>返回修改</button><button className="primary" disabled={working} onClick={() => void confirmDraft()}>{selected.length ? '确认寄存 ' + selected.length + ' 条' : '保存原始思绪'}</button></div>
        </Dialog>}
      </>}
      <footer className="site-footer"><img src="./cloud.svg" alt="" />Unload<span>·</span>本地寄存</footer>
    </main>
  </div>
}

