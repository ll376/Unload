import { validDate, type CalendarEntry } from './calendar'
import { cognitiveLoad, provisionalEstimate } from './memory'
import type { Item, State } from './types'

function canonical(title: string) {
  return title.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
}

function calendarTask(entry: CalendarEntry, state: State): Item {
  const now = new Date().toISOString()
  const item: Item = {
    id: 'calendar-task:' + entry.id, title: entry.title, notes: entry.notes, category: 'task',
    status: entry.taskStatus === 'done' ? 'done' : entry.taskStatus === 'archived' ? 'archived' : 'active',
    scheduled: entry.target, due: entry.due, fixed: entry.fixed, priority: entry.due ? 'high' : 'normal',
    createdAt: now, updatedAt: entry.completedAt ?? now
  }
  const estimate = provisionalEstimate(item, state.companion?.memories ?? [])
  item.minutes = estimate.minutes
  item.work = { load: cognitiveLoad(item), estimate, estimated: true, targetDay: entry.target }
  return item
}

// Reconcile both directions before putting either object store. Task IDs and the
// last resolved dates keep repeated reads and concurrent writes idempotent.
export function syncCalendarTasks(state: State): State {
  if (!state.calendar?.length) return state
  const items = new Map(state.items.map(item => [item.id, item]))
  let goals = state.companion?.goals ?? []
  let changed = false
  const calendar = state.calendar.map(entry => {
    if (entry.source === 'android' || !entry.title.trim() || !validDate(entry.target)) return entry
    if (entry.taskStatus === 'removed') return entry
    const linked = [...items.values()].filter(item => item.category === 'task' && item.calendarLink?.id === entry.id)
    const goal = goals.find(value => value.calendarId === entry.id)
    let group = linked.length ? linked : [...items.values()].filter(item => item.category === 'task' && !item.calendarLink && goal && item.work?.goalId === goal.id)
    if (!group.length && entry.taskIds?.length) {
      changed = true
      return { ...entry, taskIds: [], taskStatus: 'removed' as const, completedAt: undefined }
    }

    let imported = false
    if (!group.length) {
      const matches = [...items.values()].filter(item => item.category === 'task' && !item.calendarLink
        && canonical(item.title) === canonical(entry.title) && (item.scheduled === entry.target || !item.scheduled && item.status === 'active'))
      const withDate = matches.find(item => item.scheduled === entry.target)
      const member = withDate ?? (matches.length === 1 ? matches[0] : undefined)
      imported = !member
      group = [member ?? calendarTask(entry, state)]
    }
    const lead = group[0]
    const old = lead.calendarLink
    const single = group.length === 1
    const nextTarget = single && old && entry.target === old.target ? validDate(lead.scheduled) ?? entry.target : entry.target
    const nextDue = single && old && entry.due === old.due ? validDate(lead.due)
      : validDate(entry.due) ?? (!old && single ? validDate(lead.due) : undefined)

    if (goal && (goal.target !== nextTarget || goal.due !== nextDue)) {
      goals = goals.map(value => value.id === goal.id ? { ...value, target: nextTarget, due: nextDue } : value)
      changed = true
    }

    const resolved = group.map(item => {
      const previous = item.calendarLink
      const createdFromCalendar = previous?.imported ?? imported
      const scheduled = single || previous && item.scheduled === previous.target || !previous && !item.scheduled
        ? nextTarget : item.scheduled
      const title = createdFromCalendar && previous && item.title === previous.title ? entry.title : item.title
      const link = { id: entry.id, target: nextTarget, due: nextDue, title: entry.title, imported: createdFromCalendar,
        needsDetails: createdFromCalendar && !item.work?.estimate?.confirmed
          && (!entry.notes.trim() || entry.notes.includes('普通大学生日常模拟。') || /作业|作品|设计|汇报/.test(entry.title)) }
      const estimate = item.status === 'active' && item.minutes == null && !item.work?.estimate
        ? provisionalEstimate(item, state.companion?.memories ?? []) : undefined
      const updated: Item = {
        ...item, title, scheduled, fixed: single ? entry.fixed && { ...entry.fixed, date: item.work?.executionDate ?? nextTarget } : item.fixed, due: single ? nextDue ?? (!old ? item.due : undefined) : item.due,
        minutes: item.minutes ?? estimate?.minutes,
        calendarLink: link, work: { ...item.work, load: item.work?.load ?? cognitiveLoad(item),
          ...(estimate ? { estimate, estimated: true } : {}), targetDay: single ? nextTarget : item.work?.targetDay }
      }
      const current = items.get(item.id)
      if (JSON.stringify(current) !== JSON.stringify(updated)) {
        items.set(item.id, updated)
        changed = true
      }
      return updated
    })
    const taskIds = resolved.map(item => item.id)
    const taskStatus: CalendarEntry['taskStatus'] = resolved.every(item => item.status === 'done' || item.status === 'archived' && item.archivedFrom === 'done') ? 'done'
      : resolved.every(item => item.status === 'archived') ? 'archived' : 'active'
    const completedAt = taskStatus === 'done'
      ? entry.completedAt ?? resolved.map(item => item.updatedAt).sort().at(-1) : undefined
    const result = { ...entry, target: nextTarget, due: nextDue, taskIds, taskStatus, completedAt }
    if (JSON.stringify(result) !== JSON.stringify(entry)) changed = true
    return result
  })
  return changed ? { ...state, items: [...items.values()], calendar,
    companion: state.companion && goals !== state.companion.goals ? { ...state.companion, goals } : state.companion } : state
}

