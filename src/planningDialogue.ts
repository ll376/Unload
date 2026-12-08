import { taskLabel } from './taskLanguage'
import type { PlanningQuestion } from './companionTypes'
import { validDate, shiftDate } from './calendar'
import { cognitiveLoad, provisionalEstimate } from './memory'
import type { Item, State } from './types'
import type { Intent } from './agentContext'

const amount = '[0-9０-９]+(?:[.．][0-9０-９]+)?|[零一二三四五六七八九十两半]+'
const duration = new RegExp('(' + amount + ')\\s*(?:个\\s*)?(半)?\\s*(小时|钟头|分钟)(?:\\s*(?:(' + amount + ')\\s*分钟|(半)))?', 'gu')

function numeral(input: string) {
  if (input === '半') return .5
  const fixed = input.normalize('NFKC')
  if (/^\d/.test(fixed)) return Number(fixed)
  const digit = (value: string) => value === '两' ? 2 : '零一二三四五六七八九'.indexOf(value)
  const [a, b] = fixed.split('十')
  return b != null ? (a ? digit(a) : 1) * 10 + (b ? digit(b) : 0) : digit(a)
}

function durationMinutes(match: RegExpMatchArray) {
  const [, amount, leadingHalf, unit, extra, trailingHalf] = match
  const value = numeral(amount)
  const result = unit === '分钟' ? value : (value + (leadingHalf || trailingHalf ? .5 : 0)) * 60 + (extra == null ? 0 : numeral(extra))
  return Number.isFinite(result) && result >= 1 && result <= 1440 ? Math.round(result) : undefined
}

export function singleDuration(input: string) {
  const all = [...input.matchAll(duration)].filter(match => !/不是\s*$/.test(input.slice(0, match.index)))
  return all.length === 1 ? durationMinutes(all[0]) : undefined
}

function cleanName(text: string) {
  return text.trim().replace(/^[、，,。；;和及再并]+/, '')
    .replace(/^(?:我)?(?:今天|明天|后天)?(?:还)?(?:需要|想要|要|得|帮我|安排|做|写|制作|准备|复习)+/, '')
    .replace(/^(?:今天|明天|后天)(?:还要|继续)?/, '')
    .replace(/(?:预计|大约|大概|需要|花|耗时|用|做|为|还要|得|是|约|共|改成|改为|调整为|其实|剩下|剩|再用|至少|要|了|[ :：])+$|[ :：]+$/g, '').trim()
}

type Hint = { title: string; minutes?: number }
const taskNames = /场景图|展板|海报|英语(?:复习|阅读|学习|词汇|作业)?|设计作业|图书馆学习|报告|汇报|回复[^，,。；;和及并\s]{1,10}|确认[^，,。；;和及并\s]{1,12}|发送文件|把文件发给[^，,。；;和及并\s]{1,8}/g

export function workHints(input: string) {
  const hints: Hint[] = []
  for (const clause of input.split(/[，,。；;！？!?\n]+/)) {
    if (/^\s*不是/.test(clause)) continue
    let cursor = 0
    for (const match of clause.matchAll(duration)) {
      const title = cleanName(clause.slice(cursor, match.index).replace(/^.*?[:：]/, ''))
      const minutes = durationMinutes(match)
      cursor = match.index! + match[0].length
      if (minutes && title.length >= 2 && title.length <= 24 && !/^(?:大概|大约|一个|时间|安排|需要|估计|合计|大致|就用)/.test(title)) {
        hints.push({ title, minutes })
      }
    }
  }
  const mentions = [...input.matchAll(taskNames)].map(match => match[0])
  for (const title of mentions) {
    if (!hints.some(hint => hint.title.includes(title) || title.includes(hint.title))) hints.push({ title })
  }
  const seen = new Map<string, Hint>()
  for (const hint of hints) seen.set(hint.title, hint)
  return [...seen.values()].slice(0, 8)
}

function topicKey(value: string) {
  return value.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '').slice(0, 64)
}

export function planningTurn(state: State, input: string, today: string, intent: Intent, missing: string | undefined) {
  const companion = state.companion
  const previous = companion?.planningQuestion?.day === today ? companion.planningQuestion : undefined
  const explicitPlan = /安排|排一下|规划|怎么排/.test(input) && !/有什么|哪些|查看/.test(input)
  const timed = workHints(input)
  const planning = ['plan', 'energy', 'batch', 'add'].includes(intent) || explicitPlan
    || intent !== 'modify' && timed.some(hint => hint.minutes)
    || !!previous && intent === 'unknown' && (/准备|素材|完成|还剩|提交|需要|不确定|不知道/.test(input) || singleDuration(input) != null)
  const hints = planning && !['energy', 'batch'].includes(intent) ? timed : []
  const continuing = previous && intent !== 'add' && planning
  if (continuing) {
    const fromPrevious = workHints(previous.prompt)
    const explicit = hints.filter(hint => hint.minutes)
    const minutes = explicit.length ? undefined : singleDuration(input)
    const unanswered = fromPrevious.filter(old => !hints.some(hint => old.title.includes(hint.title) || hint.title.includes(old.title)))
    if (minutes && unanswered.length === 1) unanswered[0] = { ...unanswered[0], minutes }
    hints.push(...unanswered)
  }
  const topic = continuing ? previous.topic : topicKey(missing ? input.replace(/^(?:我想|帮我|请|我还要|我要|新增|添加|加一个)+/, '') : hints.map(hint => hint.title).sort().join('、') || input)
  const asked = companion?.askedPlanningTopics ?? []
  const hasDuration = hints.some(hint => hint.minutes)
  const clarify = planning && missing && !hasDuration && !asked.includes(topic)
    ? { topic, day: today, prompt: input } satisfies PlanningQuestion : undefined
  return { planning: planning && !['vent', 'due', 'today', 'defer'].includes(intent), hints, clarify, continuing: Boolean(continuing), hasDuration }
}

function findTask(tasks: Item[], name: string, date: string) {
  const key = topicKey(name)
  const applicable = tasks.filter(item => item.category === 'task' && item.status === 'active')
  const exact = applicable.filter(item => topicKey(item.title) === key)
  const sameDay = (items: Item[]) => items.find(item => item.scheduled === date || item.calendarLink?.target === date)
  if (exact.length) return sameDay(exact) ?? exact.find(item => !item.scheduled) ?? (exact.length === 1 ? exact[0] : undefined)
  const close = applicable.filter(item => key.length >= 2 && (topicKey(item.title).includes(key) || key.includes(topicKey(item.title))))
    .filter(item => !item.scheduled || item.scheduled === date || item.calendarLink?.target === date)
  return close.length === 1 ? close[0] : undefined
}

export function applyPlanningHints(state: State, hints: Hint[], input: string, today: string) {
  const requested = validDate(input.match(/\d{4}-\d{2}-\d{2}/)?.[0])
    ?? (/明天/.test(input) ? shiftDate(today, 1) : /后天/.test(input) ? shiftDate(today, 2) : /今天|今日/.test(input) ? today : undefined)
  const items = new Map(state.items.map(item => [item.id, item]))
  const changed: string[] = []
  const estimates: string[] = []
  const now = new Date().toISOString()
  for (const hint of hints) {
    if (!taskLabel(hint.title)) continue
    const prior = findTask([...items.values()], hint.title, requested ?? today)
    if (!hint.minutes && prior?.minutes != null) continue
    const item: Item = prior ? { ...prior, updatedAt: now } : {
      title: hint.title, category: 'task', id: crypto.randomUUID(), notes: '', status: 'active', priority: 'normal',
      scheduled: requested, createdAt: now, updatedAt: now, origin:'agent'
    }
    const provisional = provisionalEstimate(item, state.companion?.memories ?? [])
    const estimate = hint.minutes ? {
      ...provisional, minutes: hint.minutes, min: hint.minutes, max: hint.minutes,
      basis: '用户本轮提供剩余耗时', source: 'user' as const, confidence: 'high' as const
    } : provisional
    if (hint.minutes != null && hint.minutes === prior?.work?.estimate?.minutes && prior?.work?.estimate?.source === 'user') continue
    item.minutes = estimate.minutes
    item.work = { ...item.work, load: cognitiveLoad(item), estimate, estimated: true }
    items.set(item.id, item)
    changed.push(item.id)
    if (!hint.minutes) estimates.push(item.title + '约 ' + estimate.min + '–' + estimate.max + ' 分钟，待调整')
  }
  return { state: changed.length ? { ...state, items: [...items.values()] } : state, changed, estimates }
}

