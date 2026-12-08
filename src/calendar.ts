export interface FixedEvent { date: string; start: number; minutes: number }

export function clockLabel(minute: number) {
  return String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0')
}

export function validFixed(event: FixedEvent | undefined): event is FixedEvent {
  return Boolean(event && validDate(event.date) && Number.isInteger(event.start) && Number.isInteger(event.minutes)
    && event.start >= 0 && event.minutes > 0 && event.start + event.minutes <= 1440)
}

export interface CalendarEntry {
  id: string
  title: string
  target: string
  due?: string
  fixed?: FixedEvent
  notes: string
  source: 'mock-seed' | 'mock-user' | 'android'
  taskIds?: string[]
  taskStatus?: 'active' | 'done' | 'archived' | 'removed'
  completedAt?: string
}

export type CalendarChange = { action: 'create' | 'update'; entry: CalendarEntry }
  | { action: 'delete'; id: string }

export interface CalendarAdapter {
  list(from?: string, to?: string): Promise<CalendarEntry[]>
  apply(changes: CalendarChange[]): Promise<CalendarEntry[]>
}

export type CalendarPermission = 'unavailable' | 'prompt' | 'denied' | 'read' | 'read-write'

export interface AndroidCalendarBridge {
  permission(): Promise<CalendarPermission>
  requestPermission(scope: 'read' | 'read-write'): Promise<CalendarPermission>
  listAllDay(input: { from: string; to: string; timeZone: string }): Promise<CalendarEntry[]>
  apply(input: { operationId: string; timeZone: string; changes: CalendarChange[] }): Promise<CalendarEntry[]>
}

export class AndroidCalendarAdapter implements CalendarAdapter {
  constructor(private readonly bridge: AndroidCalendarBridge,
    private readonly timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {}

  permission() { return this.bridge.permission() }
  requestPermission(scope: 'read' | 'read-write') { return this.bridge.requestPermission(scope) }

  async list(from = '0001-01-01', to = '9999-12-31') {
    const permission = await this.permission()
    if (permission !== 'read' && permission !== 'read-write') throw new Error('尚未授予日历读取权限。')
    if (!validDate(from) || !validDate(to) || from > to) throw new Error('日历日期范围无效。')
    const rows = await this.bridge.listAllDay({ from, to, timeZone: this.timeZone })
    return rows.filter(row => row.source === 'android' && validDate(row.target))
  }

  async apply(changes: CalendarChange[], operationId = crypto.randomUUID()) {
    if (await this.permission() !== 'read-write') throw new Error('尚未授予日历写入权限。')
    if (changes.some(change => change.action !== 'delete' && (change.entry.source !== 'android'
      || !validDate(change.entry.target) || change.entry.due && !validDate(change.entry.due)))) {
      throw new Error('写入的日历日期或来源无效。')
    }
    return this.bridge.apply({ changes, operationId, timeZone: this.timeZone })
  }
}

export const calendarSource = {
  label: '模拟日历',
  permission: 'unavailable' as CalendarPermission,
  adapter: (entries: CalendarEntry[]): CalendarAdapter => new MockCalendarAdapter(entries)
}

export class MockCalendarAdapter implements CalendarAdapter {
  constructor(private readonly entries: CalendarEntry[]) {}

  async list(from = '0001-01-01', to = '9999-12-31') {
    return this.entries.filter(entry => [entry.target, entry.due].some(date => date && date >= from && date <= to))
  }

  async reset() {
    return [] as CalendarEntry[]
  }

  async apply(changes: CalendarChange[]) {
    const entries = new Map(this.entries.map(entry => [entry.id, entry]))
    for (const change of changes) {
      const id = change.action === 'delete' ? change.id : change.entry.id
      if (change.action === 'create' ? entries.has(id) : !entries.has(id)) throw new Error('模拟日历事项已变化，请重新核对。')
      if (change.action === 'delete') entries.delete(id)
      else entries.set(id, { ...entries.get(id), ...change.entry, source: 'mock-user' })
    }
    return [...entries.values()]
  }
}

const campusWeek = [
  [['course', '专业课程'], ['english', '英语阅读与词汇'], ['homework', '课程作业', 2]],
  [['library', '图书馆学习'], ['design', '设计作业', 3]],
  [['group', '小组讨论'], ['materials', '整理小组资料']],
  [['competition', '比赛作品制作', 3], ['club', '社团活动']],
  [['presentation', '课程汇报准备', 3]],
  [['polish', '完善课程作品'], ['personal', '个人事务']],
  [['rest', '散步和休息']]
] satisfies [string, string, number?][][]

export function seedCalendar(today = localDate()): CalendarEntry[] {
  const weekday = (new Date(today + 'T12:00:00').getDay() + 6) % 7
  return campusWeek.flatMap((entries, index) => {
    const day = (index - weekday + 7) % 7
    return entries.map(([id, title, delay]) => ({
      id: 'campus-' + id, title, target: shiftDate(today, day),
      due: delay == null ? undefined : shiftDate(today, day + delay),
      notes: 'DEMO · 普通大学生日常模拟。', source: 'mock-seed' as const
    }))
  }).sort((a, b) => a.target.localeCompare(b.target))
}

const previousExamples: Record<string, { title: string; notes: string; offset: number; due?: number }> = {
  'mock-english': { title: '英语四级考试', notes: '模拟情境。考试前逐日准备，练习项目与可用时长需询问。', offset: 11, due: 12 },
  'mock-contest': { title: 'IP 设计比赛提交', notes: '模拟情境。提交物、进度和比赛形式未知。', offset: 4, due: 5 },
  'mock-course': { title: '课程作业提交', notes: '模拟情境。课程和剩余作业未知。', offset: 2, due: 3 },
  'mock-ad': { title: '商业广告交付', notes: '模拟情境。可能涉及客户反馈，交付物需确认。', offset: 5, due: 7 },
  'mock-presentation': { title: '项目汇报', notes: '模拟情境。汇报形式、素材、时长需确认。', offset: 8, due: 10 },
  'mock-studio': { title: '工作室事项跟进', notes: '模拟情境。只指定目标日期，实际期限未知。', offset: 2 }
}

export function refreshCalendarExamples(entries: CalendarEntry[] | undefined): CalendarEntry[] {
  if (!entries) return seedCalendar()
  if (!entries.some(entry => entry.source === 'mock-seed' && Object.hasOwn(previousExamples, entry.id))
    || entries.some(entry => entry.id.startsWith('campus-') && entry.source === 'mock-seed')) return entries
  const anchors = new Map<string, number>()
  for (const entry of entries) {
    const old = previousExamples[entry.id]
    if (entry.source !== 'mock-seed' || !old || old.title !== entry.title || old.notes !== entry.notes || !validDate(entry.target)) continue
    const anchor = shiftDate(entry.target, -old.offset)
    if (entry.due === (old.due == null ? undefined : shiftDate(anchor, old.due))) anchors.set(anchor, (anchors.get(anchor) ?? 0) + 1)
  }
  const anchor = [...anchors].sort((a, b) => b[1] - a[1]).find(([, count]) => count >= 2)?.[0]
  const personal = entries.flatMap(entry => {
    if (entry.source !== 'mock-seed' || !Object.hasOwn(previousExamples, entry.id)) return [entry]
    const old = previousExamples[entry.id]
    const base = anchor ?? (validDate(entry.target) && shiftDate(entry.target, -old.offset))
    if (entry.title !== old.title || entry.notes !== old.notes || !base || entry.target !== shiftDate(base, old.offset)
      || entry.due !== (old.due == null ? undefined : shiftDate(base, old.due))) {
      return [{ ...entry, source: 'mock-user' as const }]
    }
    return []
  })
  return [...personal, ...seedCalendar().filter(entry => !personal.some(saved => saved.id === entry.id))]
}

export function localDate(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

export function dateInDays(days: number, now = new Date()) {
  const date = new Date(now)
  date.setDate(date.getDate() + days)
  return localDate(date)
}

export function shiftDate(date: string, offset: number) {
  return dateInDays(offset, new Date(date + 'T12:00:00'))
}

export function validDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return
  const date = new Date(value + 'T12:00:00')
  if (!Number.isNaN(date.getTime()) && localDate(date) === value) return value
}

export function displayDate(value: string) {
  if (value === localDate()) return '今天'
  if (value === dateInDays(1)) return '明天'
  const [year, month, day] = value.split('-').map(Number)
  return (year === new Date().getFullYear() ? '' : year + '年') + month + '月' + day + '日'
}
