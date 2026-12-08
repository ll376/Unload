import { localDate, calendarSource, shiftDate, validDate } from './calendar'
import { cognitiveLoad, initialCompanion, relatedMemories, remainingMinutes, textRelevance } from './memory'
import { businessKey } from './workspaceState'
import { dateInText } from './naturalActions'
import { schedule } from './scheduler'
import { slotLabels } from './companionTypes'
import { energyLabels, type Energy, type Item, type State } from './types'

export type Intent = 'today' | 'due' | 'plan' | 'add' | 'modify' | 'defer' | 'energy' | 'batch' | 'vent' | 'unknown'

export function readIntent(input: string): Intent {
  const text = input.trim()
  if (/延期|改到|推迟|往后/.test(text)) return 'defer'
  if (/精力.{0,6}(?:低|正常|中等|好|高|充足)|(?:低|中|高)精力/.test(text)) return 'energy'
  if (/(?:集中|一起|合并|批量).{0,14}(?:安排|处理|回复|消息)|(?:回复|消息).{0,14}(?:集中|一起|合并|批量)/.test(text)) return 'batch'
  if (/^(?:(?:小云[，,：:]?)?帮我|我想|把|将|请)|其实|不是/.test(text)
    && /改为|改成|修改|调整|纠正|其实|不是/.test(text)) return 'modify'
  if (/帮我安排|请.{0,2}安排|怎么安排|结合.{0,8}日历.{0,6}安排|帮我.{0,5}规划|排一下|排个计划|重新规划/.test(text)) return 'plan'
  if (/快到期|即将到期|什么.{0,6}(?:到期|截止)|(?:截止日期|截止事项|临近截止|快截止)/.test(text)) return 'due'
  if (/(?:今天|明天|后天|本周|下周|近期|最近|\d{4}-\d{2}-\d{2}).{0,14}(?:有(?:什么|哪些)|什么安排|行程|安排|计划)|(?:现在|已有).{0,6}任务/.test(text)
    || /(?:模拟|虚拟)日历/.test(text) && /看|有|查/.test(text)) return 'today'
  if (/新增|添加|加一个|我要(?:做|交|参加)|我还(要|需要)|我(?:要|想).{0,8}(?:比赛|参赛)|新.{0,4}目标/.test(text)) return 'add'
  if (/^(?:只是|只想|想)(?:聊聊|倾诉)|我(?:好累|难过|心烦|焦虑|很累)/.test(text)
    && !/帮我|安排|目标|任务|需要|我还|计划/.test(text)) return 'vent'
  return 'unknown'
}

const verifyKey = businessKey('agent-read')
type ContextStatus = '尚未发送' | '已发出' | '模型已响应' | '请求失败'
export interface ContextTrace {
  at: string
  intent: Intent
  sources: string[]
  calendarCount: number
  calendarTotal: number
  calendarSent: number
  taskCount: number
  taskSent: number
  window: string
  preferenceRead: boolean
  status: ContextStatus
}

export function readContextTrace(): ContextTrace | undefined {
  if (!import.meta.env.DEV) return
  try { return JSON.parse(sessionStorage.getItem(verifyKey) ?? 'null') ?? undefined } catch { return undefined }
}

export function saveContextTrace(trace: ContextTrace) {
  if (!import.meta.env.DEV) return
  try { sessionStorage.setItem(verifyKey, JSON.stringify(trace)) } catch { /* diagnostics are optional */ }
}

const words = /截止|交付|提交|交稿|参赛作品|汇报形式/

export async function readAgentContext(state: State, input: string, transcript: string, now = new Date()) {
  const today = localDate(now)
  const companion = state.companion ?? initialCompanion()
  const adapter = calendarSource.adapter(state.calendar ?? [])
  const allCalendar = (await adapter.list()).filter(entry=>entry.taskStatus!=='removed')
  const intent = readIntent(input)
  const dateMatch = input.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0]
  const specified = validDate(dateMatch) ?? (/\d{1,2}[号日]/.test(input) ? dateInText(input,now) : undefined)
  const day = specified ?? (/后天/.test(input) ? shiftDate(today, 2) : /明天/.test(input) ? shiftDate(today, 1) : today)
  const weekday = (now.getDay() + 6) % 7
  const weekStart = /下周/.test(input) ? shiftDate(today, 7 - weekday) : /本周|这周/.test(input) ? shiftDate(today, -weekday) : undefined
  const queryRange = weekStart ? { from: weekStart, to: shiftDate(weekStart, 6) } : { from: day, to: day }
  const range = intent === 'today' ? queryRange : { from: shiftDate(today, -7), to: shiftDate(today, 90) }
  const inRange = (await adapter.list(range.from, range.to)).filter(entry=>entry.taskStatus!=='removed')
  const relevance = (title: string) => textRelevance(input, title) * 2 + textRelevance(transcript, title)
  const sortCalendar = (a: typeof allCalendar[number], b: typeof allCalendar[number]) =>
    relevance(b.title) - relevance(a.title) || Number(a.target < today) - Number(b.target < today) || a.target.localeCompare(b.target)
  const datedCalendar = [...inRange].sort(sortCalendar).slice(0, 32)
  // An empty date range is different from an empty database. Keep both facts explicit.
  const calendar = datedCalendar.length ? datedCalendar : [...allCalendar].sort(sortCalendar).slice(0, 8)
  const plan = schedule(state, today, now)
  const availableTasks = state.items.filter(item => item.category === 'task' && item.status !== 'archived')
  const tasks = [...availableTasks].sort((a, b) => relevance(b.title) - relevance(a.title)
    || Number(a.status === 'done') - Number(b.status === 'done') || (a.due ?? '9999').localeCompare(b.due ?? '9999')).slice(0, 36)
    .map(item => ({ ...item, notes: item.notes.slice(0, 350), cognitiveLoad: cognitiveLoad(item),
      remaining: plan.details.find(detail => detail.item.id === item.id)?.remaining }))
  const goals = [...companion.goals].sort((a, b) => relevance(b.title) - relevance(a.title)
    || (a.due ?? a.target ?? '9999').localeCompare(b.due ?? b.target ?? '9999')).slice(0, 24)
  const memory = relatedMemories(companion.memories, transcript)
  const actual = companion.memories.filter(entry => entry.durationType === 'actual' && entry.minutes != null)
  const actualTimes = relatedMemories(actual, transcript, 12)
  const relatedIdeas = state.items.filter(item => item.category === 'idea' && item.status === 'active'
    && textRelevance(transcript,item.title) >= 3).slice(0,8).map(item => ({id:item.id,title:item.title,summary:item.record?.summary ?? item.notes.slice(0,160)}))
  const lateOrNear = shiftDate(today, 7)
  const due = [
    ...goals.filter(goal => goal.due && goal.due <= lateOrNear
      && !(availableTasks.some(task => task.work?.goalId === goal.id) && availableTasks.filter(task => task.work?.goalId === goal.id).every(task => task.status === 'done')))
      .map(goal => ({ id: goal.id, title: goal.title, date: goal.due!, source: '目标' })),
    ...availableTasks.filter(task => task.status === 'active' && task.due && task.due <= lateOrNear)
      .map(task => ({ id: task.id, title: task.title, date: task.due!, source: task.calendarLink ? '模拟日历关联任务' : '任务' })),
    ...allCalendar.filter(entry => entry.due && entry.due >= today && entry.due <= lateOrNear
      && !['done','archived','removed'].includes(entry.taskStatus ?? '')
      && !availableTasks.some(task => task.status === 'active' && task.calendarLink?.id === entry.id && task.due === entry.due))
      .map(entry => ({ id: entry.id, title: entry.title, date: entry.due!, source: '模拟日历' }))
  ].sort((a, b) => a.date.localeCompare(b.date))
  const contact = availableTasks.filter(item => item.status === 'active' && cognitiveLoad(item).kind === 'light'
    && cognitiveLoad(item).batchable && /回复|消息|邮件|确认|发给|发送|沟通/.test(item.title))
  const context = {
    today, dateTime: { at: now.toISOString(), local: now.toLocaleString('zh-CN'), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    intent, contextStatus: 'available', energy: state.preferences.energy, goals, tasks, allTaskCount: availableTasks.length,
    preferences: { ...state.preferences, availability: companion.availability[today] ?? {}, restAt: '21:00',
      eveningExtension: companion.eveningExtension[today] ?? 0,
      habits: memory.filter(value => value.kind === 'preference' || value.kind === 'habit' || value.kind === 'pairing') },
    actualTimes, memory, relatedIdeas, calendar, calendarIsMock: true, calendarRange: { ...range, matched: inRange.length, total: allCalendar.length },
    nearDeadlines: due.slice(0, 12), risks: plan.risks.slice(0, 10),
    savedPlan: state.plan?.date === today ? state.plan : undefined,
    todayPlan: plan.today.map(segment => ({ id: segment.item.id, title: segment.item.title, slot: segment.slot,
      minutes: segment.minutes, required: segment.required, load: segment.load, breakBefore: segment.breakBefore, breakAfter: segment.breakAfter })),
    todayFixed: plan.fixed.filter(row => row.date === today).map(row => ({ id:row.item.id,title:row.item.title,start:row.start,minutes:row.minutes })),
    todayMinutes: plan.capacity
  }
  const trace: ContextTrace = { at: now.toISOString(), intent, calendarCount: inRange.length, calendarTotal: allCalendar.length,
    calendarSent: calendar.length, taskCount: availableTasks.length, taskSent: tasks.length,
    window: range.from + ' 至 ' + range.to, preferenceRead: Boolean(state.preferences), status: '尚未发送',
    sources: ['本地时钟', '模拟日历', '目标', '任务和完成状态', '个人偏好和精力', '实际耗时记忆', '当日计划'] }
  const todayCalendar = (await adapter.list(queryRange.from, queryRange.to)).filter(entry=>entry.taskStatus!=='removed')
  const currentTarget = goals.find(goal => input.includes(goal.title))
  const known = tasks.filter(task => input.includes(task.title) || currentTarget && task.work?.goalId === currentTarget.id)
  const contest = /比赛|竞赛|参赛/.test(input) && intent === 'add'
  const researched = [input, currentTarget?.notes, ...known.map(task => [task.title, task.notes, task.work?.estimate?.scope].join(' '))].join(' ')
  const missingDeliverable = contest && !/展板|报名表|策划书|成片|报告|样机|视频|海报|提案|讲稿|模型|PPT/i.test(researched)
    && !words.test(currentTarget?.notes ?? '')
  const clarification = missingDeliverable ? '比赛的交付内容尚未记录，先问用户需要提交什么。' : undefined
  return { context, trace, plan, contact, adapter, allCalendar, todayCalendar, due, day, queryRange, clarification,
    scopedTasks: availableTasks.filter(item => item.status !== 'archived' && [item.fixed?.date,item.due,item.work?.targetDay,item.scheduled]
      .some(date => date && date >= queryRange.from && date <= queryRange.to)) }
}

export function savedTaskField(task: Item | undefined, field: string) {
  if (!task) return undefined
  const estimate = task.work?.estimate
  const value = field === 'due' ? task.due : field === 'minutes' ? remainingMinutes(task)
    : field === 'scope' || field === 'progress' || field === 'remainingWork' ? estimate?.[field] : undefined
  if (value != null && !/^(?:未知|尚未说明|待确认)$/.test(String(value))) return value
  if (field === 'progress') return task.notes.match(/(?:素材|材料|资料).{0,8}(?:已齐|已备齐|已完成|准备好了|已就绪|已整理)/)?.[0]
  if (field === 'scope') return task.notes.match(/(?:[0-9一二三四五六七八九十两]+)\s*(?:张|页|份).{0,4}(?:展板|报告|材料|页面)?/)?.[0]
}

export function alreadyKnownQuestion(items: Item[], transcript: string, reply: string) {
  const question = reply.match(/[^。！？!?\n]*[？?]/)?.[0]
  if (!question) return undefined
  const field = /几张|多少张|多少页|几页/.test(question) ? 'scope'
    : /素材|材料|进度|完成到/.test(question) ? 'progress' : /多久|多少分钟|几个小时/.test(question) ? 'minutes'
      : /何时截止|什么时候截止|截止日是哪/.test(question) ? 'due' : ''
  if (!field) return
  const related = items.filter(item => item.status === 'active' && (transcript.includes(item.title)
    || item.title.length >= 3 && transcript.includes(item.title.slice(0, 2))))
  if (related.length !== 1) return
  const item = related[0]
  const value = savedTaskField(item, field)
  if (value != null) {
    const label = { scope: '范围', progress: '进度', minutes: '预计耗时', due: '截止日期' }[field]
    return item.title + '已有' + label + '记录：' + value + (field === 'minutes' ? ' 分钟。' : '。')
  }
}

export function localPlanIntent(state: State, intent: Intent, input: string, contact: Item[]) {
  if (!['plan', 'energy', 'batch'].includes(intent)) return undefined
  const energy: Energy | undefined = intent !== 'energy' ? undefined
    : /低|不足|疲惫|状态.{0,4}差|很累|没精神/.test(input) ? 'low' : /充足|高精力|精力.{0,5}(?:高|好)/.test(input) ? 'high' : 'normal'
  const ids = new Set(intent === 'batch' ? contact.map(item => item.id) : [])
  if (intent === 'batch' && !ids.size) return undefined
  const tasks = state.items.map(item => !ids.has(item.id) ? item : {
    ...item, work: { ...item.work, load: { ...cognitiveLoad(item), batchGroup: '集中沟通' } }
  })
  return {
    state: { ...state, items: tasks, preferences: { ...state.preferences, energy: energy ?? state.preferences.energy },
      energyLog: energy && energy !== state.preferences.energy ? [{ value: energy, at: new Date().toISOString() }, ...state.energyLog] : state.energyLog },
    ids: [...ids],
    summary: intent === 'batch' ? ['集中安排 ' + [...ids].length + ' 项轻量沟通']
      : energy ? ['切换到' + energyLabels[energy] + '后重算今日计划'] : ['核对今日安排']
  }
}

export function planEvidence(plan: ReturnType<typeof schedule>) {
  return plan.today.map(segment => slotLabels[segment.slot] + ' ' + segment.item.title + '（' + segment.minutes + ' 分钟）')
}

export function groundedRead(data: Awaited<ReturnType<typeof readAgentContext>>, intent: 'today' | 'due') {
  const { context, plan, day, due, todayCalendar, queryRange } = data
  if (intent === 'due') {
    if (!due.length) return '本地记录里没有未来 7 天的已知截止事项，也没有尚未完成的逾期任务。'
    return '本地记录中的截止事项：\n' + due.map(entry => '· ' + entry.date + ' ' + entry.title
      + '（' + entry.source + (entry.date < context.today ? '，已逾期' : '') + '）').join('\n')
  }
  const week = queryRange.from !== queryRange.to
  const items = day === context.today && !week ? planEvidence(plan) : plan.segments
    .filter(segment => segment.date >= queryRange.from && segment.date <= queryRange.to)
    .map(segment => (week ? segment.date + ' ' : '') + slotLabels[segment.slot] + ' ' + segment.item.title + '（' + segment.minutes + ' 分钟）')
  const direct = data.scopedTasks.filter(task => task.status === 'active' && !task.calendarLink && [
    task.fixed?.date, task.due, task.work?.targetDay, task.scheduled
  ].some(date => date && date >= queryRange.from && date <= queryRange.to))
  const fixed = plan.fixed.filter(row => row.date >= queryRange.from && row.date <= queryRange.to)
  const extra = [...direct.filter(task=>!task.fixed).map(task => task.title +
    (task.due ? '（截止 ' + task.due + '）' : '（目标 ' + (task.work?.targetDay ?? task.scheduled) + '）')),
    ...fixed.map(row => row.date + ' ' + String(Math.floor(row.start/60)).padStart(2,'0') + ':' + String(row.start%60).padStart(2,'0') + ' ' + row.item.title)]
  const calendar = todayCalendar.filter(entry=>!fixed.some(row=>row.item.calendarLink?.id===entry.id)).map(entry => entry.title
    + '（' + (entry.due === day ? '实际截止 ' + entry.due : '目标 ' + entry.target) + '）')
  const calendarText = calendar.length ? '\n模拟日历：' + calendar.join('、')
    : '\n' + (context.calendarRange.total ? '这个日期没有模拟日历安排。' : '模拟日历目前没有记录。')
  return (items.length ? '已有计划：\n' + items.map(item => '· ' + item).join('\n') : '这个日期没有剩余的执行块。')
    + (extra.length ? '\n日期事项：' + extra.join('、') : '') + calendarText
}

export function validatePlan(state: State, today: string, now = new Date()) {
  const plan = schedule(state, today, now)
  const tasks = new Map(state.items.map(item => [item.id, item]))
  const work = new Map<string, number>()
  let streak = 0
  let slotKey = ''
  for (const segment of plan.segments) {
    if (segment.date < localDate(now) || segment.date === localDate(now) &&
      segment.start - segment.breakBefore < now.getHours()*60 + now.getMinutes() + Number(now.getSeconds() > 0 || now.getMilliseconds() > 0)) {
      throw new Error('重新排程时发现已过去的时间块，请重试。')
    }
    const key = segment.date + segment.slot
    if (key !== slotKey) { slotKey = key; streak = 0 }
    const load = segment.load
    const high = load.kind !== 'recovery' && (load.intensity === 'high' || load.energyCost === 'high')
    if (segment.breakBefore > 0) streak = 0
    if (high && streak >= 30) throw new Error('计划未留下必要的切换时间。')
    if (high && streak + segment.minutes >= 45 && segment.breakAfter <= 0) throw new Error('长时间专注后缺少恢复时间。')
    streak = high && segment.breakAfter <= 0 ? streak + segment.minutes : 0
    for (const dependency of segment.item.work?.dependsOn ?? []) {
      const required = plan.details.find(detail => detail.item.id === dependency)?.remaining
      if (tasks.get(dependency)?.status !== 'done' && (required == null || (work.get(dependency) ?? 0) < required)) {
        throw new Error('计划包含未完成的前置任务。')
      }
    }
    work.set(segment.item.id, (work.get(segment.item.id) ?? 0) + segment.minutes)
  }
  for (const slot of plan.capacity) {
    const total = plan.today.filter(segment => segment.slot === slot.slot)
      .reduce((sum, segment) => sum + segment.minutes + segment.breakBefore + segment.breakAfter, 0)
    if (total > slot.minutes) throw new Error('计划超出' + slotLabels[slot.slot] + '的可用时间。')
  }
  return plan
}

