import { localDate, validFixed } from './calendar'
import { syncCalendarTasks } from './calendarSync'
import { mentionedDate } from './demo'
import { cognitiveLoad, provisionalEstimate, updateMemory } from './memory'
import { singleDuration } from './planningDialogue'
import { postpone, schedule } from './scheduler'
import { correctionsAreReferenced, namedTasks, planChallenge, priorityCorrection, taskLabel, vagueCompetition } from './taskLanguage'
import type { AgentSession } from './agentSession'
import type { Proposal } from './companionAgent'
import { captureNatural, captureResponsibility, dateInText, naturalSignals } from './naturalActions'
import { compoundTasks, contextUpdate } from './taskExecution'
import { discussionOnly, minuteInText } from './timeIntent'
import type { Item, State } from './types'

const canonical = (text: string) => text.normalize('NFKC').replace(/[\s\p{P}]/gu, '').toLowerCase()

export function understandTurn(input: string, state: State, session: AgentSession) {
  const text = input.trim().replace(/^小云[，、,:：\s]*/, '')
  const conceptual = discussionOnly(text) || /^(?:怎么|如何).{0,24}(?:安排|规划|排期)/.test(text)
  const change = !conceptual && !/别(?:帮我)?(?:安排|修改|保存|添加|标记)|不要(?:帮我)?(?:安排|修改|保存|添加|标记)/.test(text)
  const reviewSchedule = !conceptual && planChallenge.test(text)
  const planning = change && /帮我.{0,28}(?:安排|规划|排程|拆解|重排)|(?:集中|重新|怎么|如何).{0,12}(?:安排|排期|规划)|排一下|排个计划|安排一下|把.{1,25}(?:排进去|排进计划|排进今天|排进今晚|安排进|纳入计划)|(?:给|替)我.{0,15}(?:排|安排)|先做什么|先做哪|帮我看看.{0,45}安排/.test(text)
  const completion = change && /标记完成|(?:已经|刚刚|刚才)?(?:做完了|完成了|已经完成|已经交|做好了|已经做好)/.test(text)
    && !/没(?:有)?(?:做完|完成)|未完成|还没交|(?:做完|完成)了吗|什么时候.{0,8}完成/.test(text)
  const editing = change && /改成|改为|调整为|其实.{0,25}(?:需要|小时|分钟)|实际(?:上)?(?:花|用|需要)|进度.{0,6}(?:更新|改成)|改到|推到|后移|延后|延期|挪到/.test(text)
  const reschedule = editing && /改到|推到|后移|延到|延后|延期|挪到/.test(text)
  const signals = naturalSignals(text.replace(/^(?:请)?(?:帮我)?(?:记|记录|安排)(?:一下)?[：:\s]+/,''),state)
  const create = change && !reviewSchedule && (signals.responsibility || Boolean(signals.conversion) || /(?:添加|加入|加进|加到|新增|创建|建个|列为|记成).{0,12}(?:任务|待办)|(?:添加|新增|创建|新建)(?:一个|一项)?(?:任务|待办)/.test(text))
  const stash = change ? text.match(/^(?:请|帮我|请帮我)?(?:寄存|放进收件箱|保存到收件箱)[：:，,\s]+(.{1,3500})$/s)?.[1]?.trim() : undefined
  const question = [...session.askedQuestions].reverse().find(row => !row.answer)
  const continuation = change && Boolean(question) && !/[？?]$/.test(text)
    && /^(?:要交|需要|还差|已经有|还没有|素材|展板|是在|进度|大概|差不多|是做|[一二两三四五六七八九十\d]+(?:个)?(?:小时|分钟))/.test(text)
  const external = change && /(?:删除|清空|发邮件|发送消息|vivo.{0,10}写入|真机.{0,10}日历)/i.test(text)
  const memory = /^(?:请|帮我|请帮我)?(?:记住|记下我的偏好|忘掉|忘记|不要再记住)|不要反复问我|^我(?:更)?(?:喜欢|习惯|倾向于).{0,10}(?:上午|下午|晚上)|(?:上午|下午|晚上)适合/.test(text)
  const actualFeedback = /实际(?:上)?(?:花|用|耗时)/.test(text)
  const active = state.items.filter(item => item.category === 'task' && (item.status === 'active' || actualFeedback && item.status === 'done'))
  const allNamed = namedTasks(text, active)
  const focused = allNamed.filter(item=>session.activeGoals.includes(item.id))
  const named = focused.length===1 && allNamed.length>1 && new Set(allNamed.map(item=>canonical(item.title))).size===1 ? focused : allNamed
  const priorityLevel: Item['priority'] | undefined = /(?:优先级|优先程度).{0,8}(?:降|调低|设为低|改为低)|(?:降|调低).{0,8}优先级/.test(text) ? 'low'
    : /(?:优先级|优先程度).{0,8}(?:正常|普通|中等)/.test(text) ? 'normal'
    : /(?:优先级|优先程度).{0,8}(?:提|调高|设为高|改为高)|(?:调高|提高|提升).{0,8}优先级/.test(text) ? 'high' : undefined
  const priority = change && (Boolean(priorityLevel) || correctionsAreReferenced(text) || priorityCorrection.test(text) && named.length>0)
  const supplement = change && !completion && !editing && !priority && named.length===1 &&
    /(?:预计|大约|大概|还要|还需要|需要).{0,10}(?:分钟|小时)/.test(text) && singleDuration(text)!=null
  const referenced = /这项|这件事|这个|它|刚才那个|这些|那些|这几项|这[一二两三四五六七八九十0-9]+(?:个|项|件)|上面/.test(text) || reviewSchedule
  const contextIds = [...(session.activeGoals??[])]
  const referred = referenced ? active.filter(item=>contextIds.includes(item.id) || contextIds.includes(item.work?.goalId??'')) : []
  return { text, planning, readOnly: !change, reviewSchedule, priority, priorityLevel, supplement, completion, editing, reschedule, create:create&&!priority&&!supplement, stash, external, memory, continuation, signals,
    askedTarget: question ? state.items.find(item=>item.id===question.topic && item.status==='active') : undefined,
    targets: named.length ? named : referred, source: named.length ? 'user' as const : referred.length ? 'session' as const : 'unknown' as const }
}

type Understanding = ReturnType<typeof understandTurn>
type LocalAction = { proposal?: Proposal; reply?: string; question?: string; focus?:string[] }

export function resolveLocalAction(state: State, command: Understanding, today = localDate(), clock = new Date()): LocalAction {
  const { text, targets } = command
  if (command.external || command.readOnly) return {}
  const now = clock.toISOString()
  function result(next: State, itemIds: string[], summary: string): LocalAction {
    return { proposal: { state: syncCalendarTasks(next), revision: state.revision, taskIds: itemIds,
      summary: [summary], calendarOps: [], immediate: true } }
  }
  if (command.priority) {
    if (command.priorityLevel) {
      if (targets.length!==1) return {reply:'要调整哪项任务的优先级？'}
      const item=targets[0], priority=command.priorityLevel
      return result({...state,items:state.items.map(row=>row.id===item.id?{...row,priority,updatedAt:now}:row)},[item.id],
        '已将「'+item.title+'」的优先级调为'+({low:'低',normal:'正常',high:'高'})[priority]+'。')
    }
    const dates = [dateInText(text,clock), /今天|今日|今晚/.test(text) ? today : undefined]
    const requiredOn = dates.find(Boolean) ?? today
    const count = /这(?:两|二|2)(?:个|项|件)/.test(text) ? 2 : undefined
    if (count && targets.length!==count) return {reply:'你指的是哪两项任务？告诉我名称，我会按今天必须完成来重排。'}
    const resolved = targets.length ? targets : state.items.filter(item=>item.category==='task'&&item.status==='active'
      && [item.due,item.scheduled,item.work?.targetDay,item.work?.executionDate,item.fixed?.date].includes(requiredOn))
    if (!resolved.length) return { reply:'你指的是哪些任务？告诉我名称，我会更新已有任务并重排。' }
    const ids = resolved.map(item=>item.id)
    const next = { ...state,items:state.items.map(item=>ids.includes(item.id)?{...item,priority:'high' as const,updatedAt:now,
      work:{...item.work,required:true,requiredOn}}:item) }
    return result(next,ids,'已把「'+resolved.map(item=>item.title).join('、')+'」标为'+(requiredOn===today?'今天':requiredOn)+'必须推进，并重新计算计划。')
  }
  if (command.reviewSchedule) {
    const plan=schedule(state,today,clock)
    const asked=new Set(targets.map(item=>item.id))
    const rows=plan.details.filter(row=>!asked.size||asked.has(row.item.id))
    const pending=rows.filter(row=>!plan.today.some(segment=>segment.item.id===row.item.id))
    return { reply:!rows.length?'今日计划里没有找到相关的未完成任务。你要检查哪项任务？'
      : !pending.length?'这些任务已排进今日精力，首页显示的是现在之后的执行时段。'
      : pending.slice(0,3).map(row=>'「'+row.item.title+'」'+(row.remaining==null?'耗时待估'
        : plan.risks.find(risk=>risk.id===row.item.id)?.reason??'没有可用的今日执行块，已在待安排区列出')).join('；')+'。' }
  }
  const update = contextUpdate(state,text,targets,today,clock)
  if (update?.question) return { reply:update.question, question:update.question }
  const batch = command.completion || command.editing ? undefined : compoundTasks(update?.next ?? state,text,today,clock)
  if (batch && 'ambiguity' in batch) return { reply:'有多项同名任务。你指的是哪一项「'+batch.ambiguity+'」？' }
  if (batch && 'next' in batch && batch.next) return result(batch.next,[...new Set([...batch.ids,...(update?.ids??[])])],
    [update?.summary,'已记录 '+batch.summary].filter(Boolean).join(' '))
  if (update?.next) return result(update.next,update.ids,update.summary)
  if (vagueCompetition.test(text)) return {
    reply:'这个比赛需要准备什么？告诉我交付物，我再拆步骤和估时。',
    question:'这个比赛需要准备什么？'
  }
  if (command.continuation && command.askedTarget?.title === '比赛提交') {
    const direct = captureResponsibility(state,command.askedTarget.notes+'，'+text,clock)
    if (direct && !direct.unchanged && !direct.question) return result(direct.state,direct.ids,direct.summary)
  }
  if (command.continuation) return {}
  const intake = !command.stash && captureNatural(state,text,clock)
  if (intake) return intake.state === state ? { reply:intake.summary } : result(intake.state,[intake.id],intake.summary)
  if (command.stash) {
    const source = { id: crypto.randomUUID(), text: command.stash, createdAt: now }
    const category = /焦虑|难过|疲惫|委屈|心情|很累|烦躁/.test(command.stash) ? 'emotion' : 'idea'
    const item: Item = { id: crypto.randomUUID(), title: command.stash.slice(0, 90), notes: command.stash, category, status: 'active',
      priority: 'normal', createdAt: now, updatedAt: now, sourceId: source.id, origin: 'user' }
    return result({ ...state, items: [item,...state.items], sources: [source,...state.sources] }, [item.id], '已寄存到收件箱。')
  }
  if (command.completion && command.editing || targets.length>1 && !command.create) {
    const clauses=text.split(/[，,、；;。！？]/).map(value=>value.trim()).filter(Boolean)
    const session=state.companion?.dialogue
    if (session && clauses.length>1) {
      let next=state
      const summaries:string[]=[]
      const ids:string[]=[]
      const matched=clauses.map(clause=>understandTurn(clause,state,session))
        .filter(part=>!part.readOnly&&(part.completion||part.editing||part.supplement))
      if (matched.some(part=>part.completion&&!part.editing) && matched.some(part=>part.editing&&!part.completion)
        || matched.length>=2 && matched.every(part=>part.supplement && part.targets.length===1)) {
        for (const part of matched) {
          const applied=resolveLocalAction(next,understandTurn(part.text,next,session),today,clock)
          if (!applied.proposal?.immediate) {
            return {reply:applied.reply??'有一处改动还需要核对。请告诉我对应的任务名称。'}
          }
          next=applied.proposal.state
          ids.push(...applied.proposal.taskIds)
          summaries.push(...applied.proposal.summary)
        }
        return result(next,[...new Set(ids)],summaries.join(' '))
      }
    }
  }
  if (command.completion || command.editing || command.supplement) {
    if (targets.length > 1) return { reply: '你指的是哪一项？' + [...new Set(targets.map(item => item.title + (item.due ? '（' + item.due + ' 截止）' : '')))].join('、') + '。' }
    const [item] = targets
    if (!item) return {}
    if (command.completion && !command.editing) {
      return result({ ...state, items: state.items.map(row => row.id !== item.id ? row : { ...row, status: 'done', updatedAt: now,
        work: row.work && { ...row.work, startedAt: undefined, pausedAt: undefined } }) }, [item.id], '已完成「' + item.title + '」。')
    }
    if (command.completion) return {}
    const duration = singleDuration(text)
    const date = dateInText(text,clock)
    const actual = duration && /实际(?:上)?(?:花|用)|总共花|实际耗时/.test(text)
    if (!command.reschedule && actual && state.companion) {
      const updated = { ...item, updatedAt: now, work: { ...item.work, actualMinutes: duration } }
      const memories = updateMemory(state.companion.memories, { id: crypto.randomUUID(), kind: 'duration', topic: item.title,
        detail: '用户反馈的实际耗时', evidence: 'explicit', minutes: duration, durationType: 'actual', taskId: item.id })
      return result({ ...state, items: state.items.map(row => row.id === item.id ? updated : row),
        companion: { ...state.companion, memories } }, [item.id], '已记录「' + item.title + '」实际用时 ' + duration + ' 分钟。')
    }
    if (!command.reschedule && duration && (command.supplement || /改成|改为|调整为|其实|实际.{0,8}需要/.test(text))) {
      const old = item.work?.estimate ?? provisionalEstimate(item, state.companion?.memories ?? [])
      const updated = { ...item, updatedAt: now, minutes: duration, work: { ...item.work,
        estimate: { ...old, minutes: duration, min: duration, max: duration, basis: '用户明确纠正预计剩余耗时',
          source: 'user' as const, confidence: 'high' as const, confirmed: true, workedAtEstimate: item.work?.worked ?? 0 } } }
      return result({ ...state, items: state.items.map(row => row.id === item.id ? updated : row) }, [item.id],
        '已把「' + item.title + '」的预计剩余时间改为 ' + duration + ' 分钟。')
    }
    const progress = text.match(/进度.{0,6}(?:改成|改为|更新为)\s*(\d{1,3})\s*[%％]/)?.[1]
    if (!command.reschedule && progress && Number(progress) <= 100) {
      const old = item.work?.estimate ?? provisionalEstimate(item, state.companion?.memories ?? [])
      const estimated = old.minutes ?? item.minutes
      const remaining = estimated == null ? undefined : Math.ceil(estimated * (100 - Number(progress)) / 100)
      return result({ ...state, items: state.items.map(row => row.id === item.id ? {
        ...row, updatedAt: now, status:Number(progress)===100?'done':row.status, work: { ...row.work,
          worked: remaining==null||estimated==null?row.work?.worked:Math.max(row.work?.worked??0,estimated-remaining+(old.workedAtEstimate??0)),
          estimate: { ...old, progress: progress + '%（用户反馈）' } }
      } : row) }, [item.id], '已记录「' + item.title + '」当前进度 ' + progress + '%。')
    }
    const minute = minuteInText(text,/今晚|晚上/.test(text))
    const moveDate = date ?? (minute!=null ? item.fixed?.date ?? item.work?.executionDate ?? today : undefined)
    const moveWords = text.replace(item.title,'')
    if (command.reschedule && moveDate && moveDate >= today && !duration && !/截止|到期|或|还是/.test(moveWords)) {
      if (item.fixed && minute!=null && minute+item.fixed.minutes>1440) return {reply:'这个固定事项会跨过午夜。请给出仍能放入同一天的开始时间。'}
      const moved = postpone(state, [item.id], moveDate, today)
      const calendar = item.calendarLink && item.fixed && minute!=null
        ? moved.calendar?.map(entry=>entry.id===item.calendarLink!.id && entry.fixed
          ? {...entry,fixed:{...entry.fixed,start:minute,date:moveDate}} : entry) : moved.calendar
      const updated = syncCalendarTasks({ ...moved,calendar,items:moved.items.map(row=>row.id!==item.id?row:{
        ...row, fixed:row.fixed&&minute!=null?{...row.fixed,start:minute}:row.fixed,
        work:{...row.work,notBeforeMinute:minute}
      }) })
      const before = new Set(schedule(state, today,clock).risks.filter(risk => risk.hard).map(risk => risk.id + risk.reason))
      const after = schedule(updated, today,clock)
      const risk = after.risks.find(row => row.hard && !before.has(row.id + row.reason))
        ?? (item.due && moveDate>item.due ? {title:item.title,reason:'期望执行日已晚于实际截止日期 '+item.due+'。'} : undefined)
      const placement = validFixed(item.fixed) ? moveDate : after.details.find(detail => detail.item.id === item.id)?.dates[0]
      if (!risk) return result(updated,[item.id],'已把「' + item.title + '」的期望执行日改为 ' + moveDate + '。'
        +(placement===moveDate?'':'当前容量或依赖不足，未能在该日期排入全部工时。'))
      const change = '「' + item.title + '」的期望执行日改到 ' + moveDate + '。'
      const warning = risk ? risk.title + ' ' + risk.reason : placement ? '实际可排到 ' + placement + '，晚于要求的日期。' : '可用时间或依赖不足，尚未排入执行时段。'
      return { proposal: { state: updated, revision: state.revision, summary: [change, warning], taskIds: [item.id], calendarOps: [] },
        reply: warning + ' 确认前不会改动原安排。' }
    }
  }
  if (!command.create || command.editing || command.completion) return {}
  if (command.signals.responsibility || command.signals.conversion) {
    const direct = captureResponsibility(state,text,clock)
    if (direct?.unchanged) return { reply: direct.summary,focus:direct.ids }
    if (direct) {
      const saved=result(direct.state,direct.ids,direct.summary)
      const fixed=direct.state.items.find(item=>item.id===direct.ids[0])?.fixed
      if (fixed && state.items.some(item=>item.status!=='archived' && item.id!==direct.ids[0] && item.fixed?.date===fixed.date
        && item.fixed.start<fixed.start+fixed.minutes && fixed.start<item.fixed.start+item.fixed.minutes)) {
        return { reply:'这个时间与已有固定事项重叠。先确认冲突，再把它加入日历。',
          proposal: { ...saved.proposal!, immediate:false, summary:['新增固定事项与现有时间重叠。',...saved.proposal!.summary] } }
      }
      return { ...saved, question:direct.question }
    }
  }
  if (command.planning) return {}
  const content = text.match(/^(?:请|帮我|请帮我)?(?:添加|新增|创建|新建)(?:一个|一项)?(?:任务|待办)[：:，,\s]+(.+)$/)?.[1]
    ?? text.match(/^(?:请|帮我|请帮我)?把[「“]?(.+?)[」”]?(?:加进|加到|添加到|加入)(?:我的)?(?:任务|待办)(?:里|列表)?[。！]?$/)?.[1]
  if (!content || /[、；;?？]|(?:或者|或是|还有|以及|同时|再加)|[和及与].{0,6}(?:任务|回复|提交|写|做)/.test(content)) return {}
  const due = /截止|到期|(?:今天|明天|后天|明日|\d{1,2}[日号])(?:必须)?(?:要)?交/.test(content) ? dateInText(content,clock) : undefined
  if (/截止|到期/.test(content) && !due) return { reply: '这项任务的实际截止是哪一天？' }
  const title = content.replace(/^(?:今天|明天|后天|明日)(?:必须)?(?:要)?(?=交)/, '').replace(/[，,。！]$/, '').trim().slice(0, 90)
  if (!taskLabel(title)) return { reply:'请告诉我一个具体的任务名称，我会单独记录。' }
  const existing = state.items.filter(item => item.category === 'task' && item.status !== 'archived' && canonical(item.title) === canonical(title))
  if (existing.length) return { reply: existing.length === 1 ? '任务里已经有「' + title + '」。' : '有几项同名任务。你想沿用哪一项？' }
  const item: Item = { id: crypto.randomUUID(), title, category: 'task', notes: content, status: 'active', priority: due ? 'high' : 'normal',
    due, createdAt: now, updatedAt: now, origin: 'agent' }
  const estimate = provisionalEstimate(item, state.companion?.memories ?? [])
  item.minutes = estimate.minutes
  item.work = { estimate, estimated: true, load: cognitiveLoad(item), targetDay: due }
  return result({ ...state, items: [item,...state.items] }, [item.id], '已添加「' + title + '」。')
}

