import { localDate, shiftDate, validFixed } from './calendar'
import { slots, type CognitiveLoad, type Slot, type WorkSession } from './companionTypes'
import { cognitiveLoad, initialCompanion, preferredSlot, remainingMinutes } from './memory'
import type { Energy, Item, State } from './types'

const limits: Record<Energy, Record<Slot, number>> = {
  low: { morning: 65, afternoon: 75, evening: 35 },
  normal: { morning: 100, afternoon: 130, evening: 60 },
  high: { morning: 135, afternoon: 170, evening: 80 }
}
const rank = { high: 0, normal: 1, low: 2 }
const horizon = 90
const endDate = '9999-12-31'
const minDate = (...dates: (string | undefined)[]) => dates.filter((value): value is string => !!value).sort()[0]
const highLoad = (load: CognitiveLoad) => load.intensity === 'high' || load.energyCost === 'high'

function reserveBlock(load: CognitiveLoad, left: number, room: number, focus = 0, recovery = 10, blockLimit = 90) {
  const heavy = highLoad(load) && load.kind !== 'recovery'
  const minimum = !load.interruptible ? left : load.continuous ? Math.min(left, load.kind === 'creative' ? 50 : 45)
    : load.batchable ? Math.min(left, 25) : 1
  const ceiling = load.continuous && load.interruptible ? (heavy ? load.kind === 'creative' ? blockLimit : Math.min(90, blockLimit) : 110) : left
  let minutes = Math.min(left, room, ceiling)
  if (heavy && focus + minutes >= 45) minutes = Math.min(minutes, Math.max(0, room - recovery))
  if (load.continuous && load.interruptible && left > ceiling) {
    const blockSize = Math.ceil(left / Math.ceil(left / ceiling))
    if (blockSize >= minimum) minutes = Math.min(minutes, blockSize)
  }
  // Avoid leaving a token-sized follow-up when two full blocks are possible.
  if (load.continuous && left - minutes > 0 && left - minutes < minimum && left >= minimum * 2) minutes = left - minimum
  const rest = heavy && focus + minutes >= 45 ? recovery : 0
  return minutes < minimum ? undefined : { minutes, rest }
}

export interface Segment {
  id: string
  item: Item
  goal?: string
  slot: Slot
  date: string
  minutes: number
  start: number
  end: number
  required: boolean
  movedSlot: boolean
  load: CognitiveLoad
  breakBefore: number
  breakAfter: number
}
export interface Risk { id: string; title: string; reason: string; hard: boolean }

export function schedule(state: State, date?: string, now = new Date()) {
  const today = date && date > localDate(now) ? date : localDate(now)
  const companion = state.companion ?? initialCompanion()
  const energy = state.preferences.energy
  const blockLimit = energy === 'low' ? 65 : energy === 'high' ? 110 : 90
  const restPreference = [...companion.memories].reverse().find(memory => memory.evidence === 'explicit'
    && memory.kind === 'preference' && /专注休息|恢复时间|休息间隔/.test(memory.topic))?.minutes
  const recovery = (minutes: number) => restPreference ? Math.max(5, Math.min(25, restPreference))
    : minutes >= 75 || energy === 'low' ? 15 : minutes < 55 ? 8 : 10
  const items = new Map(state.items.map(item => [item.id, item]))
  const goals = new Map(companion.goals.map(goal => [goal.id, goal]))
  const allOpen = state.items.filter(item => item.category === 'task' && item.status === 'active' && !validFixed(item.fixed))
  const fixed = state.items.filter(item => item.category === 'task' && item.status !== 'archived' && validFixed(item.fixed))
    .map(item => ({ ...item.fixed!, item }))
  const open = allOpen.filter(item => remainingMinutes(item) != null)
  const profiles = new Map(open.map(item => [item.id, cognitiveLoad(item)]))
  const profile = (item: Item) => profiles.get(item.id)!
  const days = Array.from({ length: horizon }, (_, index) => shiftDate(today, index))
  const used = new Map<string, number>()
  for (const session of companion.sessions) {
    const key = session.date + session.slot
    used.set(key, (used.get(key) ?? 0) + session.plannedMinutes + (session.recoveryMinutes ?? 0))
  }
  const clock = now.getHours() * 60 + now.getMinutes() + Number(now.getSeconds() > 0 || now.getMilliseconds() > 0)
  const windows = (date: string, slot: Slot) => {
    const extension = slot === 'evening' ? companion.eveningExtension[date] ?? 0 : 0
    const [start, defaultEnd] = { morning: [480, 720], afternoon: [720, 1080], evening: [1080, Math.min(1440,1260 + extension)] }[slot]
    const end = Math.min(defaultEnd,companion.availableUntil?.[date]?.[slot] ?? defaultEnd)
    const earliest = date === localDate(now) ? Math.max(start, clock) : start
    if (date < localDate(now) || earliest >= end) return { gaps: [] as {start:number; end:number}[], minutes: 0 }
    const busy = fixed.filter(event => event.date === date && event.start < end && event.start + event.minutes > earliest)
      .sort((a,b) => a.start - b.start)
    const gaps: { start: number; end: number }[] = []
    let cursor = earliest
    for (const event of busy) {
      if (event.start > cursor) gaps.push({ start: cursor, end: event.start })
      cursor = Math.max(cursor, Math.min(end, event.start + event.minutes))
    }
    if (cursor < end) gaps.push({ start: cursor, end })
    const available = gaps.reduce((sum, gap) => sum + gap.end - gap.start, 0)
    const fixedMinutes = end - earliest - available
    const limit = Math.max(0, Math.min(limits[energy][slot] + extension, companion.availability[date]?.[slot] ?? Infinity) - fixedMinutes)
    const reserve = (minutes: number) => minutes >= 25 ? Math.ceil(minutes * (energy === 'low' ? 0.16 : energy === 'high' ? 0.08 : 0.10)) : 0
    return { gaps, minutes: Math.max(0, Math.min(limit - reserve(limit) - (used.get(date + slot) ?? 0), available - reserve(available))) }
  }
  const cache = new Map(days.flatMap(day => slots.map(slot => [day + slot, windows(day, slot)] as const)))
  const capacity = (day: string, slot: Slot) => cache.get(day + slot)?.minutes ?? 0
  const amount = (item: Item) => remainingMinutes(item) ?? 0
  const remains = new Map(open.map(item => [item.id, amount(item)]))
  const hard = (item: Item) => minDate(item.due, goals.get(item.work?.goalId ?? '')?.due)
  const target = (item: Item) => {
    const goal = goals.get(item.work?.goalId ?? '')
    const due = hard(item)
    const buffer = due ? shiftDate(due, -(goal?.bufferDays ?? 0)) : undefined
    return minDate(item.work?.targetDay, goal?.target, buffer)
  }
  const notBefore = (item: Item) => [today, item.work?.executionDate ?? item.scheduled, item.work?.notBefore].filter(Boolean).sort().at(-1)!
  const timeLimit = (item:Item, day:string) => hard(item)===day ? item.work?.deadlineMinute : undefined
  const timeFloor = (item:Item, day:string) =>
    day === (item.work?.executionDate ?? item.scheduled ?? item.work?.targetDay) ? item.work?.notBeforeMinute ?? 0 : 0
  const workRequired = (item: Item, date: string, latest: string | undefined) =>
    Boolean((item.work?.requiredOn && item.work.requiredOn<=date) || (hard(item) && hard(item)! <= date)
      || (latest && latest <= date)
      || (item.work?.targetDay && item.work.targetDay <= date)
      || (item.work?.required && notBefore(item) <= date && !hard(item) && !target(item)))
  const empty = new Map(days.flatMap(date => slots.map(slot => [date + slot, capacity(date, slot)] as const)))
  const childEnds = new Map<string, string>()
  const latest = new Map<string, string>()
  const cannotReserve = new Set<string>()
  const successors = new Map<string, Item[]>()
  for (const item of open) for (const id of item.work?.dependsOn ?? []) {
    successors.set(id, [...(successors.get(id) ?? []), item])
  }
  // Reserve minutes backwards on the shared calendar, visiting successors first.
  const visited = new Set<string>()
  function reserve(item: Item) {
    if (visited.has(item.id)) return
    visited.add(item.id)
    for (const child of successors.get(item.id) ?? []) reserve(child)
    const bound = minDate(hard(item), target(item), item.work?.requiredOn, childEnds.get(item.id))
    if (!bound || bound > days.at(-1)!) return
    let left = amount(item)
    const first = notBefore(item)
    let lastStart: string | undefined
    const reservations: [string, number][] = []
    for (let index = days.length - 1; index >= 0 && left > 0; index--) {
      const date = days[index]
      if (date > bound || date < first) continue
      for (const slot of [...slots].reverse()) {
        const key = date + slot
        let room = empty.get(key) ?? 0
        const cutoff=timeLimit(item,date)
        const floor = timeFloor(item,date)
        if(cutoff!=null||floor) room=Math.min(room,(cache.get(key)?.gaps??[]).reduce((total,gap)=>total+Math.max(0,Math.min(cutoff??1440,gap.end)-Math.max(gap.start,floor)),0))
        let used = 0
        while (left > 0 && room > 0) {
          const block = reserveBlock(profile(item), left, room, 0, recovery(Math.min(left, room)), blockLimit)
          if (!block) break
          const cost = block.minutes + block.rest
          used += cost
          room -= cost
          left -= block.minutes
          lastStart = date
        }
        if (used) reservations.push([key, used])
      }
    }
    if (!left && lastStart) {
      for (const [key, minutes] of reservations) empty.set(key, empty.get(key)! - minutes)
      latest.set(item.id, lastStart)
    } else if (left) {
      latest.set(item.id, today)
      cannotReserve.add(item.id)
    }
    for (const id of item.work?.dependsOn ?? []) {
      childEnds.set(id, minDate(childEnds.get(id), !left && lastStart ? lastStart : bound)!)
    }
  }
  const byDeadline = [...open].sort((a, b) => (minDate(target(a), hard(a)) ?? endDate).localeCompare(minDate(target(b), hard(b)) ?? endDate)
    || rank[a.priority] - rank[b.priority])
  for (const item of byDeadline) reserve(item)

  const segments: Segment[] = []
  const finishes = new Map<string, string>()
  const finishMinutes = new Map<string,number>()
  for (const date of days) {
    for (const slot of slots) {
      let remaining = capacity(date, slot)
      const gaps = cache.get(date + slot)?.gaps ?? []
      let windowIndex = 0
      let cursor = gaps[0]?.start ?? 0
      let focus = 0
      let batch: string | undefined
      while (remaining > 0 && windowIndex < gaps.length) {
        const room = Math.min(remaining, gaps[windowIndex].end - cursor)
        const hasDependency = (item: Item) => (item.work?.dependsOn ?? []).every(id => items.get(id)?.status === 'done' || finishes.has(id))
        const isNeeded = (item: Item) => workRequired(item, date, latest.get(item.id))
        const preferred = (item: Item) => preferredSlot(item, companion.memories)
        const breakBefore = (item: Item) => focus >= 30 && highLoad(profile(item)) ? recovery(focus) : 0
        const startAt = (item:Item) => Math.max(cursor,timeFloor(item,date))
        const fit = (item: Item) => {
          const rest = breakBefore(item)
          const left = remains.get(item.id)!
          const cutoff=timeLimit(item,date)
          const start = startAt(item)
          if (cutoff!=null && start>=cutoff) return
          const usable = Math.min(remaining,gaps[windowIndex].end-start,cutoff==null?room:cutoff-start)
          return reserveBlock(profile(item), left, usable - rest, rest ? 0 : focus, recovery(Math.min(left, usable - rest)), blockLimit)
        }
        const fitsPreferredHours = (item: Item) => {
          const preferredIndex = slots.indexOf(preferred(item))
          const cutoff=timeLimit(item,date)
          if (cutoff!=null && cursor<cutoff) return true
          if (slots.indexOf(slot) >= preferredIndex) return true
          if (!isNeeded(item)) return false
          const left = remains.get(item.id) ?? 0
          const laterSlots = slots.slice(preferredIndex)
          const later = laterSlots.reduce((sum, value) => {
            const available = capacity(date, value)
            return sum + Math.max(0, available - (highLoad(profile(item)) && left >= 45 ? 10 : 0))
          }, 0)
          // A date preference alone does not move focused work ahead of the user's preferred slot.
          return later < left || !laterSlots.some(value => reserveBlock(profile(item), left, capacity(date, value), 0, 10, blockLimit))
        }
        const choices = open.filter(item => (remains.get(item.id) ?? 0) > 0 && notBefore(item) <= date && hasDependency(item)
          && fitsPreferredHours(item)
          && (energy !== 'low' || isNeeded(item) || item.work?.executionDate===date || profile(item).kind === 'recovery')
          && (energy === 'high' || item.priority !== 'low' || isNeeded(item) || item.scheduled === date))
        const item = choices.sort((a, b) => Number(isNeeded(b)) - Number(isNeeded(a))
          || (hard(a) ?? endDate).localeCompare(hard(b) ?? endDate)
          || (latest.get(a.id) ?? endDate).localeCompare(latest.get(b.id) ?? endDate)
          || (batch ? Number(profile(b).batchGroup === batch) - Number(profile(a).batchGroup === batch) : 0)
          || (focus >= 25 ? Number(highLoad(profile(a))) - Number(highLoad(profile(b))) : 0)
          || rank[a.priority] - rank[b.priority]
          || Number(preferred(b) === slot) - Number(preferred(a) === slot))
          .find(fit)
        if (!item) {
          windowIndex++
          cursor = gaps[windowIndex]?.start ?? 0
          focus = 0
          batch = undefined
          continue
        }
        const left = remains.get(item.id)!
        const load = profile(item)
        const { minutes, rest } = fit(item)!
        const before = breakBefore(item)
        cursor = startAt(item)
        const required = isNeeded(item)
        segments.push({ id: item.id + ':' + date + ':' + slot + ':' + segments.length,
          item, goal: goals.get(item.work?.goalId ?? '')?.title, date, slot, minutes, start: cursor + before, end: cursor + before + minutes,
          load, breakBefore: before, breakAfter: rest,
          required, movedSlot: required && slots.indexOf(preferred(item)) > slots.indexOf(slot) })
        batch = load.batchable ? load.batchGroup : undefined
        focus = highLoad(load) && !rest ? (before ? 0 : focus) + minutes : 0
        remaining -= minutes + before + rest
        cursor += minutes + before + rest
        remains.set(item.id, left - minutes)
        if (left === minutes) { finishes.set(item.id,date); finishMinutes.set(item.id,cursor-rest) }
      }
    }
    if (finishes.size === open.length) break
  }

  const risks: Risk[] = fixed.flatMap((event, index) => fixed.slice(0, index).some(other => other.date === event.date
    && other.start < event.start + event.minutes && event.start < other.start + other.minutes)
    ? [{ id: event.item.id, title: event.item.title, reason: '与另一固定事项的时间重叠。', hard: true }] : [])
  const details = allOpen.map(item => {
    const due = hard(item)
    const wanted = target(item)
    const finish = finishes.get(item.id)
    const start = latest.get(item.id)
    const slack = start ? Math.max(0, days.indexOf(start) - days.indexOf(notBefore(item))) : undefined
    const blocked = (item.work?.dependsOn ?? []).some(id => {
      const dependency = items.get(id)
      return dependency?.status !== 'done' && (!dependency || dependency.status === 'archived' || remainingMinutes(dependency) == null)
    })
    if (remainingMinutes(item) == null) risks.push({ id: item.id, title: item.title, reason: '剩余工作量或耗时未确定。请补充估算后再排期。', hard: Boolean(due && due <= today || item.work?.required) })
    else if ((item.work?.dependsOn??[]).some(id=>items.get(id)?.category==='waiting' && items.get(id)?.status==='active')) {
      risks.push({ id:item.id,title:item.title,reason:'正在等待前置反馈，收到回复后才可排入执行。',hard:Boolean(due && due<=today) })
    } else if (blocked) risks.push({ id: item.id, title: item.title, reason: '有前置事项缺失、已归档或耗时待估，请先处理依赖。', hard: true })
    else if (due && (due < today || (due <= days.at(-1)! && (!finish || finish > due
      || finish===due && item.work?.deadlineMinute!=null && (finishMinutes.get(item.id)??1440)>item.work.deadlineMinute)))) {
      risks.push({ id: item.id, title: item.title, reason: '当前剩余工时或依赖超过真实截止前的容量。可缩减范围、挪出时间或协商期限。', hard: true })
    } else if (item.work?.requiredOn && item.work.requiredOn<=today && (!finish||finish>item.work.requiredOn)) {
      risks.push({id:item.id,title:item.title,reason:'用户要求的当日工作超出剩余容量或依赖尚未满足。',hard:true})
    } else if (wanted && wanted <= days.at(-1)! && (!finish || finish > wanted)) {
      risks.push({ id: item.id, title: item.title, reason: '会用完缓冲或错过目标日期。可减少非必要内容或调整其他事项。', hard: false })
    } else if (item.work?.required && !wanted && !due && notBefore(item) === today && (!finish || finish > today)) {
      risks.push({ id: item.id, title: item.title, reason: '今天的可用时间不足以完成最低必要工作。可缩减范围、请人协助或重定期限。', hard: true })
    } else if (!finish && profile(item)?.interruptible === false) {
      risks.push({ id: item.id, title: item.title, reason: '没有足够长的连续工作时段，可调整可用时间或重新确认是否能按阶段拆分。', hard: false })
    } else if (start === today && (due || wanted) && (!finish || finish > today || wanted === today)) {
      risks.push({ id: item.id, title: item.title, reason: '今天已到最晚可行启动日。若要推迟，请先释放时间或缩减范围。', hard: false })
    }
    return { item, goal: goals.get(item.work?.goalId ?? '')?.title, remaining: remainingMinutes(item),
      latestStart: cannotReserve.has(item.id) ? undefined : start, infeasibleStart: cannotReserve.has(item.id), slack,
      dates: [...new Set(segments.filter(segment => segment.item.id === item.id).map(segment => segment.date))], due, target: wanted }
  })
  return { fixed, segments, today: segments.filter(segment => segment.date === today),
    done: companion.sessions.filter(session => session.date === today), risks, details,
    capacity: slots.map(slot => ({ slot, minutes: capacity(today, slot) })) }
}

export function postpone(state: State, ids: string[], date: string, today: string) {
  const changed = new Set(ids)
  return { ...state, items: state.items.map(item => changed.has(item.id) && item.status === 'active' && item.category === 'task'
    ? { ...item, fixed: item.fixed && { ...item.fixed, date }, scheduled: item.calendarLink ? item.scheduled : date,
      work: { ...item.work, executionDate: date }, updatedAt: new Date().toISOString() } : item),
    plan: state.plan?.date === today ? undefined : state.plan }
}

export function completeSegment(state: State, segment: Segment): State {
  const companion = state.companion ?? initialCompanion()
  const current = state.items.find(item => item.id === segment.item.id)
  if (!current || current.status !== 'active' || companion.sessions.some(row => row.segmentId === segment.id)) return state
  const worked = (current.work?.worked ?? 0) + Math.min(segment.minutes, remainingMinutes(current) ?? segment.minutes)
  const session: WorkSession = { id: crypto.randomUUID(), itemId: current.id, date: segment.date, slot: segment.slot,
    plannedMinutes: segment.minutes, segmentId: segment.id, recoveryMinutes: segment.breakBefore + segment.breakAfter }
  return {
    ...state, companion: { ...companion, sessions: [...companion.sessions, session] },
    items: state.items.map(item => item.id === current.id ? { ...item, work: { ...item.work, worked },
      status: segment.minutes >= (remainingMinutes(current) ?? Infinity) ? 'done' : 'active', updatedAt: new Date().toISOString() } : item)
  }
}

