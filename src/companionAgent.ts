import { taskLabel } from './taskLanguage'
import { shiftDate, validDate, type CalendarChange } from './calendar'
import { energies, categories, type Item, type State } from './types'
import { cognitiveKinds, loadLevels, memoryKinds, slots, workKinds, type Goal, type Memory, type WorkEstimate } from './companionTypes'
import { hasDateReference } from './demo'
import { actualSamples, cognitiveLoad, initialCompanion, updateMemory } from './memory'
import { singleDuration } from './planningDialogue'
import { postpone } from './scheduler'

type RecordValue = Record<string, unknown>
const record = (value: unknown): RecordValue => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {}
const list = (value: unknown, max: number): unknown[] => Array.isArray(value) ? value.slice(0, max) : []
const string = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : ''
const minutes = (value: unknown, max = 1440) => typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= max ? value : undefined
const choice = <T extends string>(values: readonly T[], value: unknown) => values.find(option => option === value)
const canonical = (title: string) => title.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
const timeEvidence = /(?:\d+(?:\.\d+)?|[一二三四五六七八九十两半]+)\s*(?:分钟|小时|钟头|个小时)/
export interface Proposal {
  revision: number
  summary: string[]
  taskIds: string[]
  state: State
  calendarOps: CalendarChange[]
  immediate?: boolean
}

export function explicitDurationDraft(state: State, tasks: Item[], text: string, today: string, transcript = text) {
  const duration = singleDuration(text)
  if (!duration || !/其实|改为|改成|调整为|不是|纠正|实际需要/.test(text)) return
  const matches = tasks.filter(task => task.status === 'active' && (text.includes(task.title)
    || task.title.length > 2 && text.includes(task.title.slice(0, 2))))
  if (matches.length !== 1) return
  const item = matches[0]
  return makeProposal(state, { tasks: [{ id: item.id, title: item.title, minutes: duration }] }, text, today, transcript)
}

export class ProposalValidationError extends Error {}

export function makeProposal(state: State, data: RecordValue, original: string, today: string, transcript = original): Proposal | undefined {
  const companion = structuredClone(state.companion ?? initialCompanion())
  const items = new Map(state.items.map(item => [item.id, item]))
  const taskIds = new Set<string>()
  const summary: string[] = []
  const calendarOps: CalendarChange[] = []
  const refs = new Map<string, string>()
  const now = new Date().toISOString()
  const source = { id: crypto.randomUUID(), text: original, createdAt: now }
  const fail = (message: string): never => { throw new ProposalValidationError(message) }
  let correction = /其实|改成|改为|调整为|不是|纠正|实际需要/.test(original) && timeEvidence.test(original)
  function date(value: unknown) {
    const result = validDate(value)
    if (value != null && !result) fail('日期格式无效。')
    return result
  }
  const explicitDate = (value: unknown) => hasDateReference(transcript) ? date(value) : undefined
  const hasMockContext = /模拟|虚拟日历|演示|测试/.test(transcript)
  for (const raw of list(data.goals, 10)) {
    const g = record(raw)
    const title = string(g.title, 90)
    const id = string(g.id, 80)
    const previous = id ? companion.goals.find(goal => goal.id === id) : companion.goals.find(goal => canonical(goal.title) === canonical(title))
    if (id && !previous || !title && !previous) fail('目标缺少标题或有效 ID。')
    const seed = hasMockContext ? state.calendar?.find(entry => entry.id === g.calendarId) : undefined
    const goal: Goal = {
      id: previous?.id ?? crypto.randomUUID(), title: title || previous!.title,
      target: seed?.target ?? explicitDate(g.target) ?? previous?.target,
      due: seed ? seed.due : explicitDate(g.due) ?? previous?.due,
      notes: string(g.notes, 700) || previous?.notes || '',
      bufferDays: g.bufferDays === 0 ? 0 : minutes(g.bufferDays, 7) ?? previous?.bufferDays ?? 1,
      calendarId: seed?.id ?? previous?.calendarId
    }
    if (goal.target && goal.due && goal.target > goal.due) fail('目标完成日不能晚于实际截止日。')
    companion.goals = [...companion.goals.filter(item => item.id !== goal.id), goal]
    refs.set(string(g.ref, 80) || goal.id, goal.id)
    summary.push((seed ? '模拟目标 · ' : '目标 · ') + goal.title)
  }

  for (const raw of list(data.tasks, 32)) {
    const t = record(raw)
    const id = string(t.id, 80)
    const title = string(t.title, 90)
    const stored = id ? items.get(id) : undefined
    if (id && (!stored || stored.status === 'archived')) fail('任务引用不存在或已归档。')
    const category = choice(categories, t.category) ?? stored?.category ?? 'task'
    if ((!title && !stored) || t.category != null && !choice(categories, t.category)) fail('事项缺少标题或分类无效。')
    if (category === 'task' && title && title !== stored?.title && !taskLabel(title)) fail('任务需要简短、明确的行动名称。')
    const goalKey = string(t.goalRef, 80)
    const goalId = (refs.get(goalKey) ?? goalKey) || stored?.work?.goalId
    const goal = companion.goals.find(value => value.id === goalId)
    if (goalId && !goal) fail('任务引用的目标不存在。')
    const repeat = record(t.repeat)
    const repetition = Object.keys(repeat).length > 0
    const dates: (string | undefined)[] = [undefined]
    if (repetition) {
      const from = date(repeat.from) ?? today
      const to = date(repeat.to)
      if (!to || to < from || to < today || goal?.due && to >= goal.due || id || category !== 'task') fail('每日练习日期无效，或延伸到了考试日。')
      dates.length = 0
      for (let d = from < today ? today : from; d <= to! && dates.length < 45; d = shiftDate(d, 1)) dates.push(d)
      if (dates.at(-1) !== to) fail('单次最多安排 45 天的每日练习。')
    }
    const dependsOn = Array.isArray(t.dependsOn) ? list(t.dependsOn, 12).map(value => {
      const key = string(value, 80)
      const target = refs.get(key) ?? key
      if (!items.has(target) || items.get(target)?.category !== 'task' || items.get(target)?.status === 'archived') fail('前置任务不存在或尚未定义。')
      return target
    }) : undefined
    let newest: Item | undefined
    let created = 0
    const sameTitle = (item: Item) => item.category === category && canonical(item.title) === canonical(title)
    for (const day of dates) {
      const match = (item: Item) => sameTitle(item) && item.work?.targetDay === day
      const previous = stored ?? [...items.values()].find(match)
      if (!id && previous) continue
      if (previous?.status === 'done' && t.actualMinutes == null && t.notes == null) continue
      const e = record(t.estimate)
      const hasEstimate = Object.keys(e).length > 0
      const evidence = choice(['user', 'history', 'ai'] as const, e.source)
      const legacyMinutes = timeEvidence.test(original) ? minutes(t.minutes) : undefined
      const scope = string(e.scope, 300)
      const progress = string(e.progress, 300)
      const remainingWork = string(e.remainingWork, 300)
      const basis = string(e.basis, 350)
      const confidence = choice(['low', 'medium', 'high'] as const, e.confidence)
      let estimated = minutes(e.minutes) ?? legacyMinutes
      let min = minutes(e.min) ?? estimated
      let max = minutes(e.max) ?? estimated
      const historical = evidence === 'history' ? actualSamples(companion.memories, string(e.historyTopic, 90)) : []
      if (evidence === 'history') {
        const values = historical.map(entry => entry.minutes!).sort((a, b) => a - b)
        if (!values.length) fail('这项估算引用了不存在的实际耗时记录。')
        estimated = values[Math.floor((values.length - 1) / 2)]
        min = Math.min(min ?? values[0], values[0])
        max = Math.max(max ?? values.at(-1)!, values.at(-1)!)
      }
      if (hasEstimate && (!estimated || !min || !max || min > estimated || estimated > max || !scope || !progress
        || !remainingWork || !basis || !confidence || !evidence || evidence === 'user' && !timeEvidence.test(transcript))) {
        fail('工时估算缺少范围、进度、工作量、依据或有效分钟数。')
      }
      if (category === 'task' && t.minutes != null && !estimated && !previous?.minutes && !previous?.work?.estimate) {
        fail('这项任务缺少估算依据，请补充具体工作量或预计时长。')
      }
      const actual = minutes(t.actualMinutes)
      if (t.actualMinutes != null && !actual) fail('实际耗时须为 1–1440 的整数分钟。')
      if (actual && !timeEvidence.test(original)) {
        fail('实际耗时需要你提供分钟数或小时数。')
      }
      const workEstimate: WorkEstimate | undefined = estimated ? {
        scope: scope || previous?.work?.estimate?.scope || title || previous!.title,
        progress: progress || previous?.work?.estimate?.progress || '尚未说明',
        remainingWork: remainingWork || previous?.work?.estimate?.remainingWork || '按本轮提供的剩余时长',
        minutes: estimated, min: min ?? estimated, max: max ?? estimated,
        basis: (basis || '用户本轮提供时长') + (historical.length === 1 ? '（一个可比实耗样本）' : historical.length ? '（' + historical.length + ' 个可比实耗样本）' : ''),
        confidence: historical.length === 1 ? 'low' : confidence ?? 'high',
        source: evidence ?? 'user', confirmed: false, workedAtEstimate: previous?.work?.worked ?? 0
      } : previous?.work?.estimate
      const item: Item = {
        ...previous, id: previous?.id ?? crypto.randomUUID(), category, title: title || previous!.title,
        notes: t.notes == null ? previous?.notes ?? '' : string(t.notes, 1100),
        status: previous?.status ?? 'active', priority: choice(['low', 'normal', 'high'], t.priority) ?? previous?.priority ?? 'normal',
        minutes: category === 'task' ? estimated ?? previous?.minutes : undefined,
        due: category === 'task' ? explicitDate(t.due) ?? previous?.due : undefined,
        followUp: category === 'waiting' ? explicitDate(t.followUp) ?? previous?.followUp : undefined,
        scheduled: category === 'task' ? day ?? explicitDate(t.scheduled) ?? previous?.scheduled : undefined,
        sourceId: previous?.sourceId ?? source.id, origin: previous ? previous.origin : 'agent', createdAt: previous?.createdAt ?? now, updatedAt: now,
        work: category === 'task' ? {
          ...previous?.work, goalId, dependsOn: dependsOn ?? previous?.work?.dependsOn,
          kind: choice(workKinds, t.kind) ?? previous?.work?.kind, slot: choice(slots, t.slot) ?? previous?.work?.slot,
          required: typeof t.required === 'boolean' ? t.required : repetition || previous?.work?.required,
          estimated: estimated ? true : previous?.work?.estimated,
          estimate: workEstimate,
          notBefore: day ?? previous?.work?.notBefore, targetDay: day ?? previous?.work?.targetDay,
          actualMinutes: actual ?? previous?.work?.actualMinutes
        } : undefined
      }
      if (item.work) {
        const defaults = cognitiveLoad(item)
        const input = record(t.load)
        const kind = choice(cognitiveKinds, input.kind)
        const load = kind ? {
          kind,
          intensity: choice(loadLevels, input.intensity) ?? defaults.intensity,
          continuous: typeof input.continuous === 'boolean' ? input.continuous : kind === 'creative' || kind === 'deep',
          interruptible: typeof input.interruptible === 'boolean' ? input.interruptible : true,
          batchable: kind === 'light' && input.batchable !== false,
          batchGroup: kind === 'light' ? string(input.batchGroup, 45) || defaults.batchGroup : undefined,
          energyCost: choice(['none', ...loadLevels] as const, input.energyCost) ?? defaults.energyCost
        } : defaults
        item.work.load = load
      }
      items.set(item.id, item)
      const safeCorrection = Boolean(stored && estimated && estimated === singleDuration(original) && workEstimate?.source === 'user' && title === stored.title
        && Object.keys(t).every(key => ['id', 'title', 'category', 'estimate', 'minutes'].includes(key))
        && category === 'task' && stored.status === 'active' && timeEvidence.test(original)
        && (original.includes(stored.title) || original.includes(stored.title.slice(0, 2))))
      correction &&= safeCorrection
      if (actual || safeCorrection) {
        const durationType = actual ? 'actual' : 'estimate'
        companion.memories = [...companion.memories.filter(entry => entry.taskId !== item.id || entry.durationType !== durationType),
          { id: crypto.randomUUID(), taskId: item.id, kind: 'duration', topic: string(t.historyTopic, 90) || item.title,
            detail: actual ? '用户反馈实际耗时。' : '用户纠正了此任务的预计剩余耗时。',
            evidence: 'explicit', durationType, minutes: actual ?? estimated }]
      }
      taskIds.add(item.id)
      newest = item
      created++
    }
    const ref = string(t.ref, 80)
    if (ref && !repetition) {
      const item = newest ?? [...items.values()].find(item => sameTitle(item) && !item.work?.targetDay)
      if (item) refs.set(ref, item.id)
    }
    summary.push(repetition ? '每日练习 · ' + title + ' · 本次新增 ' + created + ' 天'
      : (newest ? stored ? '调整 · ' : '寄存 · ' : '已有 · ') + (title || stored!.title))
  }
  const seen = new Set<string>()
  const checking = new Set<string>()
  function checkDependencies(id: string) {
    if (checking.has(id)) fail('任务之间形成了循环依赖。')
    if (seen.has(id)) return
    checking.add(id)
    for (const dependency of items.get(id)?.work?.dependsOn ?? []) checkDependencies(dependency)
    checking.delete(id)
    seen.add(id)
  }
  for (const id of taskIds) checkDependencies(id)

  for (const raw of list(data.memories, 10)) {
    const m = record(raw)
    const kind = choice(memoryKinds, m.kind)
    const topic = string(m.topic, 80)
    const detail = string(m.detail, 450)
    if (!kind || !topic || !detail) fail('记忆缺少主题、来源或反馈。')
    const evidence = m.evidence === 'explicit' ? 'explicit' : 'observed'
    const memory: Memory = { id: crypto.randomUUID(), kind: kind!, topic, detail, evidence,
      minutes: minutes(m.minutes), slot: choice(slots, m.slot) }
    if (/(?:密码|身份证|银行卡|手机号|密钥|验证码|病历|住址|sk-)/i.test(topic + detail)) continue
    companion.memories = updateMemory(companion.memories, { ...memory, conversationId: source.id })
    summary.push('记忆 · ' + topic + (evidence === 'observed' ? '（待验证）' : ''))
  }
  for (const raw of list(data.availability, 14)) {
    const entry = record(raw)
    const d = explicitDate(entry.date)
    if (!d || d < today) fail('可用时段缺少有效日期。')
    for (const slot of slots) {
      const value = entry[slot]
      if (value == null) continue
      if (value !== 0 && !minutes(value, 360)) fail('时段可用时间须在 0–360 分钟之间。')
      companion.availability[d!] = { ...companion.availability[d!], [slot]: value as number }
    }
    summary.push('更新 ' + d + ' 的可用时间')
  }
  if (data.extension) {
    const entry = record(data.extension)
    const d = explicitDate(entry.date)
    const add = minutes(entry.minutes, 60)
    const reason = string(entry.reason, 200)
    if (!d || d < today || !add || !reason) fail('延长晚上工作需要日期、分钟数和原因。')
    companion.eveningExtension[d!] = add!
    summary.push(d + ' 晚上延长 ' + add + ' 分钟 · ' + reason)
  }

  const energy = choice(energies, data.energy) ?? state.preferences.energy
  const energyChanged = energy !== state.preferences.energy
  if (energyChanged) summary.push('调整今天的精力')
  let next: State = { ...state, companion, items: [...items.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    sources: taskIds.size ? [source, ...state.sources] : state.sources,
    preferences: { ...state.preferences, energy },
    energyLog: energyChanged ? [{ value: energy, at: now }, ...state.energyLog] : state.energyLog }

  for (const raw of list(data.defer, 40)) {
    const entry = record(raw)
    const id = string(entry.id, 80)
    const task = items.get(id)
    const d = date(entry.date)
    if (!task || task.category !== 'task' || task.status !== 'active' || !d || d < today || !hasDateReference(transcript) && !/后移|延后|推迟|延期|往后/.test(transcript)) fail('延期需要有效任务和新的安排日期。')
    next = postpone(next, [id], d!, today)
    taskIds.add(id)
    summary.push('延期 · ' + task!.title + ' → ' + d)
  }
  for (const raw of list(data.calendar, 10)) {
    const entry = record(raw)
    const id = string(entry.id, 80)
    const old = state.calendar?.find(value => value.id === id)
    const action = choice(['create', 'update', 'delete'] as const, entry.action)
    if (!action || action !== 'create' && !old) fail('模拟日历操作或事项 ID 无效。')
    if (action === 'delete') {
      calendarOps.push({ action, id })
      summary.push('从模拟日历删除 · ' + old!.title)
    } else if (action) {
      const title = string(entry.title, 90) || old?.title
      const target = explicitDate(entry.target) ?? old?.target
      const due = explicitDate(entry.due) ?? old?.due
      if (!title || !target || due && target > due) fail('模拟事项需要标题和有效目标日。')
      calendarOps.push({ action, entry: { id: old?.id ?? crypto.randomUUID(), title: title!, target: target!, due,
        notes: string(entry.notes, 450) || old?.notes || '', source: old?.source ?? 'mock-user' } })
      summary.push((old ? '更新模拟事项 · ' : '新增模拟事项 · ') + title)
    }
  }
  const immediate = correction && taskIds.size === 1 && Object.keys(data).every(key => key === 'tasks')
  return summary.length ? { revision: state.revision, summary, taskIds: [...taskIds], state: next, calendarOps, immediate } : undefined
}

