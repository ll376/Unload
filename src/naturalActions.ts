import { localDate, shiftDate, validDate, validFixed, type FixedEvent } from './calendar'
import { mentionedDate } from './demo'
import { cognitiveLoad, provisionalEstimate, textRelevance } from './memory'
import { singleDuration } from './planningDialogue'
import { actionsInClauses, deadlineMinute, planChallenge, correctionsAreReferenced, taskAlias, taskLabel, vagueCompetition } from './taskLanguage'
import type { Item, State } from './types'

export const canonicalTitle = (text: string) => text.normalize('NFKC').replace(/[\s\p{P}]/gu, '').toLowerCase()

export function dateInText(text: string, now: Date) {
  const exact = mentionedDate(text, now)
  if (exact) return exact
  const inDays = text.match(/(\d{1,2}|[一二两三四五六七八九十])天后/)
  if (inDays) {
    const days = Number(inDays[1]) || '一二三四五六七八九十'.indexOf(inDays[1]==='两'?'二':inDays[1])+1
    if (days > 0 && days <= 90) return shiftDate(localDate(now),days)
  }
  if (/月底/.test(text)) return localDate(new Date(now.getFullYear(), now.getMonth() + 1, 0, 12))
  const day = Number(text.match(/(?:^|[^\d])(\d{1,2})[号日]/)?.[1])
  if (!day || day > 31 || /下下月|上月|去年|或|还是/.test(text)) return
  const offset = /下个月|下月/.test(text) ? 1 : day < now.getDate() && !/本月|这个月/.test(text) ? 1 : 0
  const yearMonth = localDate(new Date(now.getFullYear(), now.getMonth() + offset, 1, 12)).slice(0, 7)
  return validDate(yearMonth + '-' + String(day).padStart(2, '0'))
}

function eventTime(text: string, date: string, duration: number | undefined): FixedEvent | undefined {
  const match = text.match(/(凌晨|早上|上午|中午|下午|傍晚|晚上|今晚)?\s*(\d{1,2}|[零一二三四五六七八九十两]{1,3})(?:(?:[:：](\d{2}))|点(?:(半)|(\d{1,2})分?)?)/)
  if (!match) return
  const number = (value: string) => {
    if (/^\d+$/.test(value)) return Number(value)
    const cn = '零一二三四五六七八九'
    const digit = (raw: string) => raw === '两' ? 2 : cn.indexOf(raw)
    if (!value.includes('十')) return digit(value)
    const [first, last] = value.split('十')
    return (first ? digit(first) : 1) * 10 + (last ? digit(last) : 0)
  }
  let hour = number(match[2])
  const minutes = match[4] ? 30 : Number(match[3] ?? match[5] ?? 0)
  if (/(下午|傍晚|晚上|今晚)/.test(match[1] || text.slice(0, match.index)) && hour < 12) hour += 12
  if (hour < 0 || hour >= 24 || minutes >= 60) return
  const start = hour * 60 + minutes
  const event = { date, start, minutes: Math.min(duration ?? 60, 1440 - start) }
  return validFixed(event) ? event : undefined
}

export const ideaPattern = /(?:以后|将来|有空)想(?:做|试|设计|开发)|突然想到(?:一个)?(?:创意|点子|想法)|(?:记录|保存|记下)这个(?:想法|创意)/
export const emotionPattern = /焦虑|难过|疲惫|委屈|心情|很累|有点累|烦躁|很烦|开心|伤心|失落/
const sensitive = /密码|验证码|密钥|病历|身份证|银行卡|住址|手机号|sk-/i
const responsibility = /(?:\d{1,2}|[一二两三四五六七八九十])天后.{0,16}(?:考试|提交|截止)|(?:今天|明天|后天|大后天|本周|下周|月底|\d{1,2}[号日]|\d{4}-\d{2}-\d{2}).{0,24}(?:要交|得交|必须|截止|到期|开会|组会|考试|上课)|(?:还有|我还|我得|我要|我需要).{0,24}(?:交|提交|做|写|准备|回复|回.{0,5}消息|整理)|^(?:(?:我)?(?:现在|临时)?(?:还)?(?:需要|得|要)\s*)?(?:回复?|答复|确认).{1,24}(?:消息|邮件|信息)|(?:晚上|今晚|上午|下午|中午|\d{1,2}[:：]\d{2}).{0,16}(?:有?组会|开会|会议|上课|面试|约会|考试)/
const noCommitment = /^(?:如果|假如|比如|举例|举个例子|别人|听说|我只是|假设)|^(?:他|她|他们|同学|老师|组员|朋友).{0,8}(?:要|得|有|去)|(?:已经|昨天).{0,8}(?:交了|做完|结束|完成)|之前.{0,8}(?:交了|做完了|结束了|完成了)|不(?:用|要|会|必)(?:交|做|开会)|是不是|[？?]$/
const implement = /(?:把|将).{1,48}(?:变成|转成|转为|加入|加进|加到).{0,6}(?:任务|待办)|(?:决定|现在就|开始)做/
export function naturalSignals(text: string, state: State) {
  const commit = !noCommitment.test(text)
  const idea = commit && ideaPattern.test(text)
  const emotion = emotionPattern.test(text) && !sensitive.test(text)
  const recordMood = /(?:记录|记下|保存|寄存).{0,10}(?:情绪|心情)|(?:情绪|心情).{0,10}(?:记录|记下|保存)/.test(text)
  const related = state.items.filter(item => item.category === 'idea' && (text.includes(item.title) || textRelevance(text, item.title) >= 3.1))
  return { idea, emotion, recordMood, related, commit, responsibility: commit && !idea && !planChallenge.test(text) && !correctionsAreReferenced(text) && !vagueCompetition.test(text)
      && (responsibility.test(text) || actionsInClauses(text).length>0 || /(?:今天|今晚|明天|后天).{0,15}(?:前|之前|以前).{0,8}(?:帮我)?完成|^(?:我)?(?:今天|今晚|明天|后天)\s*(?:还)?(?:需要|要|想安排|得)\s*(?:学|复习|做|写|整理|回复|制作|把)/.test(text)),
    conversion: commit && implement.test(text) && related.length === 1 ? related[0] : undefined }
}

export function captureNatural(state: State, text: string, now: Date) {
  const signal = naturalSignals(text,state)
  if (!signal.commit || sensitive.test(text)) return
  const recordIdea = /^(?:请帮我|帮我|请)?(?:保存|记录|记下|寄存)(?:一下|这个|我的|个人的)?(?:想法|创意)/.test(text)
  const type = recordIdea || signal.idea && state.preferences.captureIdeas ? 'idea'
    : signal.recordMood || signal.emotion && state.preferences.captureEmotions ? 'emotion' : undefined
  if (!/(?:情绪|心情|想法|创意)[：:，,\s]*\S{2,}/.test(text) && (recordIdea || signal.recordMood) && !signal.emotion) return
  if (!type) return
  const title = text.replace(/^(?:请帮我|帮我|请)?(?:(?:我)?(?:以后|将来|有空)想(?:做|试|设计|开发)(?:一个)?|(?:记录|保存|记下|寄存)(?:一下|这个|我的|个人的)?(?:想法|创意|心情|情绪)[：:，,\s]*)/, '')
    .replace(/[。！？]+$/, '').trim().slice(0, 90) || text.slice(0,90)
  const exact = state.items.find(item => item.category === type && item.status === 'active' && canonicalTitle(item.title) === canonicalTitle(title))
  if (exact) return { state, id: exact.id, summary: type === 'idea' ? '这个想法已经在想法库里。' : '这条心情已经记录。' }
  const at = now.toISOString()
  const raw = { id: crypto.randomUUID(), text, createdAt: at }
  const item: Item = { id: crypto.randomUUID(), title, category: type, status:'active', priority:'normal', origin:'agent',
    notes: text, createdAt: at, updatedAt: at, sourceId:raw.id,
    record: { summary:title.slice(0,70), topic: type === 'idea' ? '灵感' : '心情', relatedId: signal.related[0]?.id } }
  return { state: { ...state, sources: [...state.sources,raw], items: [item,...state.items] }, id:item.id,
    summary:type === 'idea' ? '已收进想法库。' : '已记下这次心情。' }
}

export function captureResponsibility(state: State, text: string, now: Date) {
  const signal = naturalSignals(text,state)
  if (!signal.responsibility && !signal.conversion) return
  const clauses=actionsInClauses(text)
  if (clauses.length && !signal.conversion && !/截止|之前|组会/.test(text)) {
    const at=now.toISOString()
    const raw={id:crypto.randomUUID(),text,createdAt:at}
    const additions:Item[]=[]
    const ids:string[]=[]
    for (const action of clauses) {
      const same=state.items.filter(item=>item.status==='active' && item.category===(action.waiting?'waiting':'task') && taskAlias(item.title)===taskAlias(action.title))
      if(same.length===1){ if(!action.waiting) ids.push(same[0].id); continue }
      if(same.length>1) continue
      const item:Item={id:crypto.randomUUID(),title:action.title,notes:action.clause,category:action.waiting?'waiting':'task',status:'active',
        priority:'normal',origin:'agent',sourceId:raw.id,createdAt:at,updatedAt:at}
      if(!action.waiting){
        const estimate=provisionalEstimate(item,state.companion?.memories??[])
        item.minutes=estimate.minutes
        item.work={estimate,load:cognitiveLoad(item),estimated:true}
        ids.push(item.id)
      }
      additions.push(item)
    }
    if(!additions.length) return ids.length ? {state,ids,summary:'这些事项已经记录。',unchanged:true,question:undefined}:undefined
    return {state:{...state,items:[...additions,...state.items],sources:[...state.sources,raw]},ids,
      summary:'已分别记录'+additions.map(item=>'「'+item.title+'」').join('、')+'。',question:undefined,unchanged:false}
  }
  const today = localDate(now)
  const date = dateInText(text,now)
  const duration = singleDuration(text.replace(/(\d{1,2})点(?:半|\d{1,2}分?)?/g,''))
  const fixed = /组会|会议|开会|上课|面试|约会|考试/.test(text) && !/截止|到期|提交/.test(text)
    ? eventTime(text, date ?? today, duration) : undefined
  const cutoff=deadlineMinute(text)
  const hard = /截止|到期|要交|得交|必须交|考试/.test(text) || cutoff!=null ? date : undefined
  const contest = /比赛|竞赛/.test(text) && /截止|到期/.test(text)
  const exam = /考试|测验/.test(text) && Boolean(date) && !fixed
  const title = signal.conversion?.title ?? (contest ? '比赛提交' : exam ? '考试复习' :
    text.split(/[，,；;。！？]/)[0]
      .replace(/^(?:请)?(?:帮我)?(?:安排|记|记录)(?:一下)?\s*/, '')
      .replace(/^我(?=今天|今晚|明天|后天)/,'')
      .replace(/^(?:我)?(?:现在|临时)?(?:还有|还需要|还要|得|需要|要)\s*/, '')
      .replace(/^(?:今天|明天|后天|大后天|今晚|\d{4}-\d{2}-\d{2}|\d{1,2}[号日])\s*(?:必须|还需要|还要|需要|得|要)?/, '')
      .replace(/^(?:凌晨|早上|上午|中午|下午|傍晚|晚上)?\s*(?:\d{1,2}|[一二三四五六七八九十两]{1,3})(?:[:：]\d{2}|点(?:半|\d{1,2}分?)?)\s*有?/, '')
      .replace(/^(?:上午|下午|中午|晚上)(?:之前|以前|前)\s*(?:请|帮我|请帮我)?完成\s*/, '')
      .replace(/^有(?=组会|会议|考试|面试)/,'')
      .replace(/^把(.+?)(?:做完|写完|完成)$/,'完成$1')
      .replace(/^(?:学|学习|复习)[\d零一二两三四五六七八九十半]+(?:个)?(?:小时|分钟)\s*英语$/,'学习英语').replace(/\s*(?:大概|大约|预计|要)?(?:[一二三四五六七八九十两半\d.]+(?:个)?(?:小时|分钟)).*$/,'').trim().slice(0,90))
  if (!taskLabel(title) || (text.startsWith(title) && /[，,；;]\s*(?!大概|约|预计|需要|耗时|工时|要展板|要PPT|需要展板)/.test(text) && !fixed && !contest && !exam && !signal.conversion)) return
  const key = canonicalTitle(title)
  const existing = state.items.filter(row => row.category === 'task' && row.status === 'active' && canonicalTitle(row.title) === key)
  const matched = existing.find(row => fixed ? row.fixed?.date === fixed.date && row.fixed.start === fixed.start
    : (!date || row.due === hard && row.work?.targetDay === date))
    ?? (!fixed && existing.length===1 && !existing[0].fixed ? existing[0] : undefined)
  const additionalDeliverables = contest && matched && /展板|PPT|讲稿|报告|样机|海报|视频|模型|答辩/i.test(text) && !matched.work?.dependsOn?.length
  if (matched && !additionalDeliverables && (!duration || matched.minutes === duration)
    && (!date || matched.work?.targetDay===date) && (!hard || matched.due===hard)) return { state, ids:[matched.id], summary: '已记录过「' + title + '」。',
    question: undefined, unchanged:true }
  if (existing.length > 1 && !matched) return
  const at = now.toISOString()
  const raw = { id:crypto.randomUUID(),text,createdAt:at }
  const id = matched?.id ?? crypto.randomUUID()
  const task = (name: string, minutes?:number, dependency?:string[], targetDay?:string): Item => {
    const item: Item = { id: crypto.randomUUID(), title:name, notes:text, category:'task', status:'active', priority: hard ? 'high' : 'normal',
      due: hard, origin:'agent', sourceId:raw.id, createdAt:at, updatedAt:at,
      work:{ targetDay, dependsOn:dependency } }
    const base = provisionalEstimate(item,state.companion?.memories ?? [])
    const estimate = minutes ? { ...base, minutes, min:minutes, max:minutes, basis:'用户提供', source:'user' as const, confidence:'high' as const,
      confirmed:true, workedAtEstimate:matched?.work?.worked ?? 0 } : base
    item.minutes=estimate.minutes
    item.work={...item.work,estimate,load:cognitiveLoad(item),estimated:!minutes,deadlineMinute:cutoff,
      ...(targetDay && /明天|后天|今晚/.test(text) ? {executionDate:targetDay,notBeforeMinute:/今晚/.test(text)?1080:undefined} : {})}
    return item
  }
  const children: Item[] = []
  let question: string | undefined
  const deliverables = [...new Set(text.match(/展板|PPT|讲稿|报告|样机|海报|视频|模型|答辩/gi) ?? [])]
  if (contest && !deliverables.length) question='这场比赛明确要交什么？知道交付物后，我就可以把它拆成可执行的步骤。'
  for (const deliverable of contest ? deliverables : []) {
    const phases = deliverable === '展板' ? ['构思','整理素材','排版','检查与导出']
      : /^ppt$/i.test(deliverable) ? ['梳理结构','制作页面','检查与导出']
        : [ '准备与制作', '检查' ]
    let dependency: string[]|undefined
    for (const phase of phases) {
      const child = task(deliverable + ' · ' + phase, undefined, dependency, date)
      dependency = [child.id]
      children.push(child)
    }
  }
  if (exam && date && date > shiftDate(today,1)) {
    const titleText = text.replace(/(?:今天|明天|后天|\d{4}-\d{2}-\d{2}|\d{1,2}[号日])/g,'').split(/[，,。]/)[0].slice(0,30)
    const milestones = ['梳理薄弱点','练习与订正','复盘易错点']
    const days = Math.min(3, Math.ceil((new Date(date+'T12:00:00').valueOf()-new Date(today+'T12:00:00').valueOf())/86_400_000))
    for(let i=0;i<days;i++) {
      const day=shiftDate(today,i)
      const child=task(titleText+' · '+milestones[i],undefined,children.length?[children.at(-1)!.id]:undefined,day)
      child.work={...child.work,kind:'study',notBefore:day}
      child.due=shiftDate(date,-1)
      children.push(child)
    }
  }
  const item = task(title, duration, children.length ? children.filter(child => !children.some(other=>other.work?.dependsOn?.includes(child.id))).map(child=>child.id) : undefined,date)
  item.id=id
  if (matched) {
    item.createdAt=matched.createdAt
    item.due=hard??matched.due
    item.scheduled=matched.scheduled
    item.calendarLink=matched.calendarLink
    item.sourceMessageId=matched.sourceMessageId
    item.work={...matched.work,...item.work,dependsOn:item.work?.dependsOn ?? matched.work?.dependsOn,
      targetDay:date??matched.work?.targetDay,deadlineMinute:cutoff??matched.work?.deadlineMinute}
    if(!duration && matched.work?.estimate){item.work.estimate=matched.work.estimate;item.minutes=matched.minutes}
  }
  if (fixed) { item.fixed=fixed; item.minutes=fixed.minutes; item.work=undefined }
  if (signal.conversion) item.record={summary:signal.conversion.title,relatedId:signal.conversion.id}
  if (children.length && !duration && item.work?.estimate) {
    item.minutes=15
    item.work.estimate={...item.work.estimate,minutes:15,min:10,max:25,basis:'提交／复核缓冲',confidence:'low'}
  }
  return { state:{...state,sources:[...state.sources,raw],items:[item,...children,...state.items.filter(row=>row.id!==item.id)
    .map(row=>row.id===signal.conversion?.id?{...row,record:{summary:row.record?.summary??row.title,relatedId:item.id}}:row)]},
    ids:[item.id,...children.map(row=>row.id)], summary:fixed?'已添加固定事项「'+title+'」。':'已记下「'+title+'」'+(children.length?'，拆成 '+children.length+' 个执行步骤。':'。'),
    question, unchanged:false }
}

