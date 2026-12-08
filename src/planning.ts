import { localDate } from './calendar'
import type { Energy, Item, State } from './types'

export const planSize: Record<Energy, number> = { low: 1, normal: 2, high: 3 }

export function planTasks(items: Item[], energy: Energy, preferred: string[] = [], today = localDate()) {
  const priority = { high: 0, normal: 1, low: 2 }
  const eligible = items.filter(item => item.category === 'task' && item.status === 'active'
    && (!item.scheduled || item.scheduled <= today || Boolean(item.due && item.due <= today)))
  function urgency(item: Item) {
    if (item.due && item.due <= today) return 0
    if (item.scheduled && item.scheduled <= today) return 1
    return 2
  }
  function preference(item: Item) {
    const index = preferred.indexOf(item.id)
    return index < 0 ? Number.MAX_SAFE_INTEGER : index
  }
  return eligible.sort((a, b) =>
    urgency(a) - urgency(b)
    || (a.due ?? '9999').localeCompare(b.due ?? '9999')
    || priority[a.priority] - priority[b.priority]
    || preference(a) - preference(b)
    || (energy === 'low' ? (a.minutes ?? 30) - (b.minutes ?? 30) : 0)
    || a.createdAt.localeCompare(b.createdAt)
  ).slice(0, planSize[energy])
}

export function currentPlan(state: State, today = localDate()) {
  const preferred = state.plan?.date === today && state.plan.energy === state.preferences.energy ? state.plan.ids : []
  return planTasks(state.items, state.preferences.energy, preferred, today)
}

export function dueWaiting(state: State, today = localDate()) {
  return state.items.filter(item => item.category === 'waiting' && item.status === 'active' && item.followUp && item.followUp <= today)
}
