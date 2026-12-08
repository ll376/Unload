import { dateInDays, localDate, validDate } from './calendar'
import type { Category, ItemInput } from './types'

export const example = '明天要交作业，广告还没做完，客户还没回复，最近太累了，还有一个新的产品想法以后想做。'

export function hasDateReference(text: string) {
  return /\d{1,4}[-/.]\d{1,2}|[0-9一二三四五六七八九十]+\s*(?:月|号|日|天后|周后)|(?:本|这|下|上)?(?:周|星期|礼拜)[一二三四五六日天]|(?:今天|今晚|今早|明天|后天|明早|明晚|今日|明日|昨日|昨天|月底|月初|周末|周内|本周|下周|这周|下个月|本月|这个月|下月|元旦|除夕|春节|中秋|国庆|圣诞)/.test(text)
}

export function mentionedDate(text: string, now = new Date()) {
  const iso = text.match(/\d{4}-\d{2}-\d{2}/)?.[0]
  if (iso) return validDate(iso)
  const fixed = text.match(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]/)
  if (fixed) return validDate([fixed[1] ?? now.getFullYear(), fixed[2].padStart(2, '0'), fixed[3].padStart(2, '0')].join('-'))
  const relative = text.match(/大后天|后天|明天|今天|今晚|明早|明晚|今日|明日/)?.[0]
  if (relative) return dateInDays(({ 大后天: 3, 后天: 2, 明天: 1, 明日: 1, 明早: 1, 明晚: 1 } as Record<string, number>)[relative] ?? 0, now)
  const week = text.match(/((?:本|下|这)?[周星期]{1,2})([一二三四五六日天])/)
  if (week) {
    const target = '一二三四五六日'.indexOf(week[2] === '天' ? '日' : week[2])
    const weekday = (now.getDay() + 6) % 7
    const delta = target - weekday
    return dateInDays(delta + (week[1].startsWith('下') || delta < 0 && !/^[本这]/.test(week[1]) ? 7 : 0), now)
  }
  return undefined
}

function categorize(text: string): Category {
  if (/(?:还没|尚未|没有|未)(?:给)?(?:回复|回我|回信|反馈|答复)|等.{0,12}(?:回复|回信|反馈|确认|通知|结果|答复|批准)|等.{1,12}寄出|等待|催.{0,8}(?:回复|反馈|结果)/.test(text)) return 'waiting'
  if (/焦虑|压力|太累|好累|很累|疲惫|难过|烦躁|沮丧|紧张|开心|烦恼|失落|崩溃|心情|担心|很烦|没精力|好烦|很烦|觉得累|感到累|有点累|有点烦|很生气|很伤心|心累|精疲力尽|^累$/.test(text)) return 'emotion'
  if (/想法|点子|灵感|以后想|也许可以|有空想|将来想|想过做|^想(?:做|试|设计|开发)/.test(text)) return 'idea'
  if (/要|必须|需要|截止|前交|准备|没(?:做|写|改|画|看|发)完|完成|记得|安排|整理|^交|^做|^写|^买|^联系|^预约|^提交|^开会|^发|^修|^缴|^付|^打印|^复习|^打电话|^取|^去/.test(text)) return 'task'
  return 'idea'
}

export function demoItems(text: string, now = new Date()): ItemInput[] {
  const chunks = text.split(/[，、,；;。！？!?\n]+|(?:还有(?=.{2,})|另外[，,]?)/).map(part => part.trim()).filter(Boolean)
  return (chunks.length ? chunks : [text]).slice(0, 16).map(notes => {
    const category = categorize(notes)
    const date = mentionedDate(notes, now)
    const hasDeadline = /截止|最晚|之前|前(?:要|得|交|完成)|到期|当天交|要交|提交|交付|交作业|必须/.test(notes)
    const title = (category === 'task'
      ? notes.replace(/^(今天|明天|后天|今晚|明早|明晚|今日|明日)(?:前)?(?:要|得|需要|必须)?/, '').replace(/^(?:记得|需要|必须|要)/, '')
        .replace(/(?:还没|没)(?:做|写|改|画)完$/, '')
      : notes).trim() || notes
    const duration = notes.match(/(\d+(?:\.\d+)?)\s*(分钟|小时)/)
    const minutes = duration ? Math.round(Number(duration[1]) * (duration[2] === '小时' ? 60 : 1)) : undefined
    return {
      title: title.slice(0, 90), notes, category,
      priority: category === 'task' && /重要|紧急|必须|尽快/.test(notes) ? 'high' : 'normal',
      due: category === 'task' && hasDeadline ? date : undefined,
      scheduled: category === 'task' && !hasDeadline ? date : undefined,
      followUp: category === 'waiting' ? date : undefined,
      minutes: category === 'task' && minutes && minutes <= 1440 ? minutes : undefined
    }
  })
}

export function timeContext() {
  const now = new Date()
  return { today: localDate(now), tomorrow: dateInDays(1, now), localTime: now.toLocaleString('zh-CN'), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }
}

