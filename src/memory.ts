import type { CognitiveKind, CognitiveLoad, Companion, Memory, Slot, WorkEstimate } from './companionTypes'
import type { Item } from './types'

const initialMemories: Omit<Memory, 'id' | 'evidence'>[] = [
  { kind: 'habit', topic: '背景', detail: '设计专业学生，同时处理课程、比赛、商业项目和学习任务。' },
  { kind: 'skill', topic: '英语', detail: '英语相对薄弱，以持续学习为主。' },
  { kind: 'preference', topic: '英语与高认知任务', slot: 'morning', detail: '上午优先不喜欢但重要的高认知任务，例如英语。' },
  { kind: 'preference', topic: '创意设计', slot: 'afternoon', detail: '下午优先创意、设计、视觉制作。' },
  { kind: 'preference', topic: '收尾沟通', slot: 'evening', detail: '晚上灵活用于收尾、整理、沟通。' },
  { kind: 'preference', topic: '休息', detail: '通常 21:00 休息。延长晚上工作需说明必要性并获得确认。' },
  { kind: 'preference', topic: '留缓冲', detail: '在真实截止日期前预留缓冲。' },
  { kind: 'pairing', topic: '连续工作', detail: '希望相似任务集中处理，减少切换。' }
]

export function initialCompanion(): Companion {
  return {
    chat: [], goals: [], sessions: [], availability: {}, eveningExtension: {},
    memories: initialMemories.map((memory, index) => ({ ...memory, id: 'initial-' + index, evidence: 'initial' }))
  }
}

export function taskKind(item: Item) {
  if (item.work?.kind) return item.work.kind
  if (/英语|四级|阅读|词汇|听力|复习|翻译/.test(item.title)) return 'study'
  if (/场景图|建模|渲染|插画|展板|海报|封面|设计|排版|视觉|广告|剪辑/.test(item.title)) return 'design'
  if (/回复|回.{1,12}消息|确认|发给|发文件|沟通|跟进|提交|发送|整理|检查|收尾/.test(item.title)) return 'admin'
  return 'focus'
}

export function cognitiveLoad(item: Item): CognitiveLoad {
  if (item.work?.load) return item.work.load
  const title = item.title
  const kind: CognitiveKind = /^(休息|散步|午休|吃饭|拉伸|放松|补水)/.test(title) ? 'recovery'
    : /协商|关键决策|复杂沟通|争议|报告撰写|复杂设计/.test(title) ? 'deep'
    : taskKind(item) === 'design' ? 'creative' : taskKind(item) === 'admin' ? 'light' : 'deep'
  return {
    kind, intensity: kind === 'recovery' || kind === 'light' ? 'low' : 'high',
    continuous: kind === 'creative' || kind === 'deep',
    interruptible: true, batchable: kind === 'light',
    batchGroup: kind === 'light' && /回复|确认|发给|发文件|沟通|消息|跟进|发送/.test(title) ? '集中沟通'
      : kind === 'light' && /整理|归档/.test(title) ? '资料整理' : undefined,
    energyCost: kind === 'recovery' ? 'none' : kind === 'light' ? 'low' : 'high'
  }
}

export function textRelevance(input: string, title: string) {
  const compact = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const source = compact(input), subject = compact(title)
  if (subject.length < 2) return 0
  if (source.includes(subject)) return 8
  const grams = Array.from({ length: subject.length - 1 }, (_, index) => subject.slice(index, index + 2))
  return Math.min(5, 5 * grams.filter(gram => source.includes(gram)).length / grams.length)
}

export function usableMemories(memories: Memory[]) {
  return memories.filter(memory => memory.status !== 'expired' && !memory.sensitive)
}

export function updateMemory(memories: Memory[], next: Memory) {
  const compact = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu, '')
  const prior = memories.find(memory => memory.id === next.id) ?? (next.evidence === 'explicit' && next.durationType !== 'actual'
    ? memories.find(memory => memory.kind === next.kind && memory.evidence !== 'observed' && memory.status !== 'expired'
      && compact(memory.topic) === compact(next.topic)) : undefined)
  const now = new Date().toISOString()
  const updated: Memory = { ...next, id: prior?.id ?? next.id, createdAt: prior?.createdAt ?? next.createdAt ?? now,
    verifiedAt: next.evidence === 'explicit' ? now : prior?.verifiedAt, confidence: next.confidence ?? (next.evidence === 'observed' ? 'low' : 'high'),
    status: next.status ?? (next.evidence === 'observed' ? 'unverified' : 'confirmed'), sensitive: next.sensitive ?? false }
  return [...memories.filter(memory => memory.id !== updated.id), updated]
}

export function explicitMemory(memories: Memory[], input: string, conversationId: string) {
  if (/(?:密码|地址|身份证|银行卡|手机号|密钥|验证码|病历|手机号码|住址|sk-)/i.test(input)) return memories
  input = input.trim().replace(/^小云[，、,:：\s]*/, '')
  if (/^(?:如果|假如|比如|举例|我在测试)/.test(input)) return memories
  const forget = input.trim().match(/^(?:请)?(?:不要再记住|别再记住|忘掉|忘记|删除记忆)[「“‘：: ]*(.+?)["”’」？！。]*$/)
  if (forget) {
    const subject = forget[1].trim()
    return memories.filter(memory => memory.topic !== subject && memory.detail !== subject)
  }
  const feedback = /(?:不要|不用|别)(?:再|总是|一直|反复)*问我(?:几点|开始时间)/.test(input)
  const explicit = input.trim().match(/^(?:请帮我|请|帮我)?(?:记住|记下我的偏好)[：:，, ]*(.{3,130})$/)
  const slotRules = [
    { slot: 'morning' as const, topic: '英语与高认知任务', pattern: /上午.{0,32}(?:重要|高强度|高认知|不喜欢|英语|学习)/ },
    { slot: 'afternoon' as const, topic: '创意设计', pattern: /下午.{0,32}(?:创意|设计|视觉|创作)/ },
    { slot: 'evening' as const, topic: '收尾沟通', pattern: /晚上.{0,32}(?:轻量|行政|沟通|收尾)/ }
  ]
  const statedHabit = Boolean(explicit) || /(?:我习惯|我喜欢|适合|优先)/.test(input)
  const matched = statedHabit ? slotRules.filter(rule => rule.pattern.test(input)) : []
  if (matched.length && !/[？?]|不适合|不喜欢(?:在|把)/.test(input)) return matched.reduce((next, rule) => updateMemory(next, {
    id: crypto.randomUUID(), kind: 'preference', topic: rule.topic, slot: rule.slot, detail: input.slice(0, 300),
    evidence: 'explicit', conversationId
  }), memories)
  const confirmation = /(?:(?:不喜欢|不想|不用|无需|不要).{0,26}(?:确认)|普通聊天.{0,12}直接聊)/.test(input)
    && /(?:每句|每句话|普通聊天|每次|总是|反复)/.test(input)
  const timePreference = input.trim().match(/^我(?:更)?(?:喜欢|习惯|倾向于)(上午|下午|晚上)(?:来|做|安排)?(.{2,32}?)[。！]?$/)
  const detail = feedback ? '不要反复询问开始时间，先按可用时间安排。' : confirmation ? '普通对话直接聊，只有需要执行重要变更时再确认。' : explicit?.[1] ?? (timePreference ? input.trim() : '')
  if (!detail) return memories
  const timeSlot = ({ 上午: 'morning', 下午: 'afternoon', 晚上: 'evening' } as const)[timePreference?.[1] as '上午' | '下午' | '晚上']
  const topic = feedback ? '追问偏好' : confirmation ? '沟通与确认' : timePreference?.[2] ?? (detail.includes('：') ? detail.split('：')[0] : detail.slice(0, 32))
  return updateMemory(memories, { id: crypto.randomUUID(), kind: feedback || confirmation ? 'feedback' : 'preference',
    detail, topic, evidence: 'explicit', slot: timeSlot, conversationId })
}

export function relatedMemories(memories: Memory[], input: string, limit = 16) {
  const score = (memory: Memory) => textRelevance(input, memory.topic)
    + (memory.evidence === 'initial' ? 2 : memory.evidence === 'explicit' ? 3 : 0)
  return [...usableMemories(memories)].reverse().filter(memory => memory.evidence !== 'observed' || score(memory) > 0)
    .sort((a, b) => score(b) - score(a)).slice(0, limit)
}

export function remainingMinutes(item: Item) {
  const worked = item.work?.worked ?? 0
  const estimate = item.work?.estimate
  if (estimate) return Math.max(0, estimate.minutes - Math.max(0, worked - estimate.workedAtEstimate))
  return item.minutes == null ? undefined : Math.max(0, item.minutes - worked)
}

export function actualSamples(memories: Memory[], topic: string) {
  return usableMemories(memories).filter(memory => memory.kind === 'duration' && memory.durationType === 'actual'
    && memory.topic.trim() === topic.trim() && memory.minutes != null).slice(-5)
}

export function provisionalEstimate(item: Item, memories: Memory[]): WorkEstimate {
  const relevant = usableMemories(memories).filter(entry => entry.kind === 'duration' && entry.minutes != null
    && (entry.evidence === 'explicit' || entry.durationType === 'actual') && entry.topic.length >= 2
    && (item.title.includes(entry.topic) || entry.topic.includes(item.title)))
  const sample = relevant.find(entry => entry.durationType === 'actual') ?? relevant[0]
  const kind = cognitiveLoad(item).kind
  const [min, max] = sample?.minutes ? [Math.max(5, Math.round(sample.minutes * .8)), Math.round(sample.minutes * 1.3)]
    : /提交|发送|回复|确认/.test(item.title) ? [8, 20]
      : /场景图|建模|渲染/.test(item.title) ? [120, 240]
        : /展板|设计作业|课程作品/.test(item.title) ? [55, 110]
          : /图书馆|英语/.test(item.title) ? [35, 65]
            : /课程|社团|讨论/.test(item.title) ? [35, 75]
              : kind === 'recovery' ? [15, 30] : kind === 'light' ? [15, 35] : kind === 'creative' ? [60, 120] : [35, 70]
  return {
    scope: item.title, progress: item.work?.estimate?.progress ?? '尚未说明', remainingWork: item.work?.estimate?.remainingWork ?? item.title,
    minutes: sample?.minutes ?? Math.round((min + max) / 2), min, max,
    basis: sample ? '参考已有耗时记录，范围待调整' : '按事项特点暂估，实际工作量可调整',
    confidence: 'low', source: sample ? 'history' : 'rule', confirmed: false, workedAtEstimate: item.work?.worked ?? 0
  }
}

export function preferredSlot(item: Item, memories: Memory[]): Slot {
  const explicit = [...usableMemories(memories)].reverse().find(memory => memory.kind === 'preference' && memory.evidence === 'explicit'
    && memory.slot && item.title.includes(memory.topic))
  const kind = cognitiveLoad(item).kind
  const group = ({ creative: '创意设计', deep: '英语与高认知任务', light: '收尾沟通' } as const)[kind as 'creative' | 'deep' | 'light']
  const category = [...usableMemories(memories)].reverse().find(memory => memory.evidence === 'explicit' && memory.topic === group && memory.slot)
  return explicit?.slot ?? item.work?.slot ?? category?.slot ?? ({ creative: 'afternoon', deep: 'morning', light: 'evening', recovery: 'afternoon' } as const)[kind]
}

