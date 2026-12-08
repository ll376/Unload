import type { State } from './types'

export function removeSeedCalendar(state: State) {
  const seeds = (state.calendar ?? []).filter(entry => entry.source === 'mock-seed')
  const seedIds = new Set(seeds.map(entry => entry.id))
  const byId = new Map(seeds.map(entry => [entry.id, entry]))
  const removed = new Set<string>()
  let retained = 0
  const items = state.items.flatMap(item => {
    const entry = item.calendarLink && byId.get(item.calendarLink.id)
    if (!entry) return [item]
    const work = item.work
    const hasReference = state.items.some(other => other.work?.dependsOn?.includes(item.id))
      || state.companion?.sessions.some(session => session.itemId === item.id)
      || state.companion?.memories.some(memory => memory.taskId === item.id)
    const untouched = item.id === 'calendar-task:' + entry.id && item.calendarLink?.imported
      && item.status === 'active' && item.createdAt === item.updatedAt && item.title === entry.title
      && item.notes === entry.notes && item.scheduled === entry.target && item.due === entry.due
      && item.priority === (entry.due ? 'high' : 'normal') && item.category === 'task'
      && !item.sourceId && !item.origin && !hasReference && !work?.goalId && !work?.dependsOn?.length
      && !work?.worked && !work?.startedAt && !work?.pausedAt && !work?.actualMinutes
      && !work?.executionDate && !work?.required && !work?.notBefore && !work?.estimate?.confirmed
      && work?.estimate?.source !== 'user'
    if (untouched) { removed.add(item.id); return [] }
    retained++
    const { calendarLink: _link, ...copy } = item
    return [{ ...copy, origin: copy.origin ?? 'user' as const }]
  })
  if (!seeds.length && state.calendarMigration) return
  const report = { ranAt: new Date().toISOString(), seeds: seeds.length, removed: removed.size, retained,
    custom: (state.calendar ?? []).filter(entry => entry.source === 'mock-user').length }
  const affected = state.items.filter(item => item.calendarLink && seedIds.has(item.calendarLink.id))
  const companion = state.companion && { ...state.companion,
    goals: state.companion.goals.map(goal => goal.calendarId && seedIds.has(goal.calendarId) ? { ...goal, calendarId: undefined } : goal),
    recognizedCalendar: state.companion.recognizedCalendar?.filter(id => !seedIds.has(id)) }
  return {
    backup: { entries: seeds, items: affected, goals: state.companion?.goals.filter(goal => goal.calendarId && seedIds.has(goal.calendarId)) ?? [] },
    state: { ...state, items, calendar: (state.calendar ?? []).filter(entry => !seedIds.has(entry.id)), companion,
      plan: state.plan && { ...state.plan, ids: state.plan.ids.filter(id => !removed.has(id)) },
      calendarMigration: report }
  }
}

