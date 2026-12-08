import { useEffect, useState, type FormEvent } from 'react'
import { localDate, MockCalendarAdapter, validDate, type CalendarChange, type CalendarEntry } from './calendar'
import type { State } from './types'
import { Dialog } from './ui'
import { readContextTrace } from './agentContext'

export const DEV_MODE = import.meta.env.DEV && import.meta.env.VITE_UNLOAD_DEV_MODE !== 'false'

export function CalendarDebug({ state, save }: { state: State; save: (state: State, status: string) => Promise<boolean> }) {
  const [entries, setEntries] = useState<CalendarEntry[]>([])
  const [editing, setEditing] = useState<CalendarEntry>()
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const trace = readContextTrace()
  useEffect(() => {
    let current = true
    void new MockCalendarAdapter(state.calendar ?? []).list().then(list => {
      if (current) setEntries(list.sort((a, b) => a.target.localeCompare(b.target)))
    })
    return () => { current = false }
  }, [state.calendar])

  async function persist(operation: CalendarChange | 'reset') {
    if (busy) return false
    setBusy(true)
    setError('')
    try {
      const adapter = new MockCalendarAdapter(state.calendar ?? [])
      const calendar = operation === 'reset' ? await adapter.reset() : await adapter.apply([operation])
      const companion = operation === 'reset' && state.companion
        ? { ...state.companion, recognizedCalendar: [] } : state.companion
      const success = await save({ ...state, calendar, companion }, operation === 'reset' ? '模拟日历已重置。' : '模拟日历已保存。')
      if (!success) setError('未保存模拟事项，请刷新后重试。')
      return success
    } catch (failure) { setError((failure as Error).message); return false }
    finally { setBusy(false) }
  }

  return <details className="panel planning-details mock-calendar">
    <summary>开发调试 · 模拟日历</summary>
    <p className="muted">这是小云读取的模拟数据。它与真实 vivo 日历无关。</p>
    {state.calendarMigration && <p className="small muted">0.3 迁移 · 移除种子 {state.calendarMigration.seeds} 条与未修改导入任务 {state.calendarMigration.removed} 条，保留自建事项 {state.calendarMigration.custom} 条与有用户记录的关联任务 {state.calendarMigration.retained} 条。</p>}
    <details className="original">
      <summary>最近一次 Agent 数据读取</summary>
      {trace?.window ? <>
        <p>{new Date(trace.at).toLocaleString('zh-CN')} · 查询日期 {trace.window}</p>
        <p>来源：{trace.sources.join('、')}</p>
        <p>模拟日历 {trace.calendarCount} 条命中／共 {trace.calendarTotal} 条，传入 {trace.calendarSent} 条。任务共 {trace.taskCount} 条，传入 {trace.taskSent} 条。</p>
        <p>个人偏好：{trace.preferenceRead ? '已读取' : '未读取'}。模型上下文：{trace.status}。</p>
      </> : <p>这个标签页还没有 Agent 读取记录。</p>}
    </details>
    <div className="item-actions">
      <button className="secondary" disabled={busy} onClick={() => setCreating(true)}>新增模拟事项</button>
      <button className="quiet danger" disabled={busy} onClick={() => {
        if (window.confirm('清空全部模拟事项？这个操作会移除自建日历条目。已保存的目标和任务会保留。')) void persist('reset')
      }}>重置模拟数据</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {entries.map(entry => {
      const goals = state.companion?.goals.filter(goal => goal.calendarId === entry.id) ?? []
      const known = goals.length > 0 || state.companion?.recognizedCalendar?.includes(entry.id)
      return <article className="detail-row" key={entry.id}>
        <strong>{entry.title}</strong>
        <p>目标完成 {entry.target} · 实际截止 {entry.due ?? '未知'}</p>
        <p>{known ? 'Agent 已识别' : '暂无识别记录'} · {entry.source === 'mock-seed' ? 'DEMO · 预置模拟' : '自定义模拟'}</p>
        {entry.taskStatus && <p>任务同步：{({ active: '已关联', done: '已完成', archived: '已归档', removed: '已移除' })[entry.taskStatus]}{entry.taskIds?.length ? ' · ' + entry.taskIds.length + ' 条任务' : ''}</p>}
        {entry.notes && <p>{entry.notes}</p>}
        {goals.map(goal => <div key={goal.id}><p>关联目标：{goal.title}</p>
          {state.items.filter(item => item.work?.goalId === goal.id).map(item => <p key={item.id}>↳ {item.title}{item.scheduled && ' · ' + item.scheduled}</p>)}
        </div>)}
        <div className="item-actions">
          <button className="quiet" disabled={busy} aria-label={'修改 ' + entry.title} onClick={() => setEditing(entry)}>修改</button>
          <button className="quiet danger" disabled={busy} aria-label={'删除 ' + entry.title} onClick={() => {
            if (window.confirm('删除模拟事项「' + entry.title + '」？关联任务会保留。')) void persist({ action: 'delete', id: entry.id })
          }}>删除</button>
        </div>
      </article>
    })}
    {!entries.length && <p className="muted">目前没有模拟事项。</p>}
    {(editing || creating) && <CalendarEditor original={editing} busy={busy}
      close={() => { if (!busy) { setEditing(undefined); setCreating(false) } }}
      save={async entry => {
        if (await persist({ action: editing ? 'update' : 'create', entry })) { setEditing(undefined); setCreating(false) }
      }} />}
  </details>
}

export function CalendarEditor({ original, date, busy, close, save }: { original?: CalendarEntry; date?: string; busy: boolean; close: () => void; save: (entry: CalendarEntry) => Promise<void> }) {
  const [draft, setDraft] = useState<CalendarEntry>(() => original ?? {
    id: crypto.randomUUID(), title: '', target: date ?? localDate(), due: undefined, notes: '', source: 'mock-user'
  })
  const [message, setMessage] = useState('')
  const [time,setTime]=useState(original?.fixed ? String(Math.floor(original.fixed.start/60)).padStart(2,'0')+':'+String(original.fixed.start%60).padStart(2,'0') : '')
  const [minutes,setMinutes]=useState(original?.fixed?.minutes ?? 60)
  function submit(event: FormEvent) {
    event.preventDefault()
    const target = validDate(draft.target)
    const due = validDate(draft.due)
    if (!draft.title.trim() || !target || draft.due && !due) return setMessage('请填写标题和有效的目标日期。')
    if (due && target > due) return setMessage('目标日期应在实际截止日期当天或之前。')
    const pieces = time.split(':').map(Number)
    const start = pieces[0]*60+pieces[1]
    if (time && (!Number.isInteger(start) || start < 0 || minutes < 1 || start + minutes > 1440)) return setMessage('固定事项需要当天内有效的开始时间和时长。')
    void save({ ...draft, title: draft.title.trim(), target, due, fixed:time ? {date:target,start,minutes} : undefined })
  }
  return <Dialog title={original ? '修改模拟事项' : '新增模拟事项'} close={close}>
    <form className="form" onSubmit={submit}>
      <label>事项名称<input required autoFocus maxLength={90} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
      <label>目标完成日期<input type="date" required value={draft.target} onChange={event => setDraft({ ...draft, target: event.target.value })} /></label>
      <label>实际截止日期<input type="date" value={draft.due ?? ''} onChange={event => setDraft({ ...draft, due: event.target.value || undefined })} /></label>
      <label>固定开始时间（可选）<input type="time" value={time} onChange={event=>setTime(event.target.value)}/></label>
      {time && <label>时长（分钟）<input type="number" required min="1" max="1440" value={minutes} onChange={event=>setMinutes(Number(event.target.value))}/></label>}
      <label>补充说明<textarea rows={3} maxLength={450} value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })} /></label>
      {message && <p className="error" role="alert">{message}</p>}
      <div className="dialog-actions"><button type="button" className="secondary" disabled={busy} onClick={close}>取消</button><button className="primary" disabled={busy}>保存模拟事项</button></div>
    </form>
  </Dialog>
}

