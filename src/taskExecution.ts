import { clockLabel } from './calendar'
import { initialCompanion, cognitiveLoad, provisionalEstimate } from './memory'
import { dateInText } from './naturalActions'
import { singleDuration } from './planningDialogue'
import { taskAlias, taskLabel } from './taskLanguage'
import { availabilityInText, energyInText, minuteInText } from './timeIntent'
import type { Item, State } from './types'
import type { Slot } from './companionTypes'

type Action = { title:string; text:string; day?:string; due?:string; cutoff?:number; minutes?:number; after?:number; slot?:Slot }

const leadingTime = /^(?:我)?(?:今天|今晚|明天|后天)?(?:上午|下午|晚上|凌晨)?\s*(?:\d{1,2}[:：]\d{2}|[\d零一二两三四五六七八九十]+点(?:半)?)(?:之前|以前|前|截止)?\s*(?=(?:需要|得|要|必须)?(?:交|提交|把|完成|做|学|背|复习))/

function phraseName(clause:string) {
  const body=clause.replace(/^(?:请)?(?:帮我)?(?:把|将)?(?:先)?(?:排一下|安排一下|记一下|记录一下)(?:今晚|今天)?[：:\s]+/,'')
    .replace(/^我(?=今天|今日|今晚|明天|后天)/,'')
    .replace(/^(?:然后|之后|接着|再|接下来|另外|还要|同时)?(?:今天|今日|今晚|明天|后天)?(?:上午|下午|晚上)?\s*/,'')
    .replace(leadingTime,'')
    .replace(/^(?:我)?(?:还)?(?:需要|得|要|帮我)?\s*/,'')
    .replace(/(?:\d+(?:\.\d+)?|[零一二两三四五六七八九十半]+)\s*(?:个)?(?:小时|分钟)\s*/,'')
  const finish=body.match(/^把(.{2,30}?)(做完|写完|整理完|学完|复习完|完成|收尾)$/)
  if(finish) return taskLabel((/学|复习/.test(finish[2])?'学习':'完成')+finish[1])
  const language=body.match(/^(?:学|学习|复习)(?:[\d零一二两三四五六七八九十半]+\s*(?:个)?(?:小时|分钟))?\s*英语$/)
  if(language) return '学习英语'
  const make=body.match(/^(?:做|制作)(.{2,27})$/)
  if(make) return taskLabel('制作'+make[1])
  const timedSubmit=body.match(/^(.{2,20}?)(?:在)?(?:\d{1,2}[:：]\d{2}|[\d一二两三四五六七八九十]+点)(?:之前|前)?(?:要|得)?交$/)
  const submit=body.match(/^(?:提交|交)(.{2,26})$/)
  if(timedSubmit||submit) return taskLabel('提交'+(timedSubmit??submit)![1])
  const send=body.match(/^(.{2,22}?)(?:要)?发(?:给)?(甲方|老师|同学|组员|客户)$/)
  if(send) return taskLabel('发送'+send[1]+'给'+send[2])
  const vocabulary=body.match(/^背(?:完|诵)?(单词|英语单词)$/)
  if(vocabulary) return '背单词'
  const ongoing=body.match(/^(完成|复习|学习|整理|检查|写|背(?:诵)?|回(?:复)?|准备|处理)(.{2,26})$/)
  return ongoing ? taskLabel(body) : undefined
}

export function compoundTasks(state:State,text:string,today:string,clock:Date) {
  const scope=text.match(/^(?:小云[，、\s]*)?(?:请)?(?:帮我)?(?:把|将)?(?:先)?(?:安排|排|记|记录|录入|放进)(?:一下)?(?:今天|今晚|今日|明天)?[：:]/)?.[0]
  const clauses=text.slice(scope?.length??0)
    .split(/[、，,；;。！？\n]|\s+(?=(?:(?:今天|今晚|明天|后天)?(?:上午|下午|晚上)?\s*)?(?:\d{1,2}[:：]\d{2}|[\d零一二两三四五六七八九十]+点(?:半)?)\s*(?:之前|以前|前|截止))/)
    .map(row=>row.trim()).filter(Boolean)
  if(clauses.length<2 || /(?:或者|或是|假如|假设|如果|不需要|不必|不用|别安排|只是讨论)/.test(text)) return
  const parsed:Action[]=[]
  let day:string|undefined=dateInText(scope??'',clock), slot:Slot|undefined=/今晚/.test(scope??'')?'evening':undefined, timeFragments=0
  for(const clause of clauses){
    const specified=dateInText(clause,clock)
    if(specified && specified!==day){day=specified;slot=undefined}
    if(/上午|早上|明早/.test(clause)) slot='morning'
    else if(/下午/.test(clause)) slot='afternoon'
    else if(/今晚|晚上|夜里|明晚/.test(clause)) slot='evening'
    const cutoff=minuteInText(clause,slot==='evening')
    const previous=parsed.at(-1)
    const title=phraseName(clause)
    if(previous&&!title&&!specified&&cutoff!=null&&/^(?:截止(?:到|是)?|(?:凌晨|早上|上午|中午|下午|晚上|今晚)?\s*[\d一二三四五六七八九十两零])/.test(clause)
      && /交|截止|之前|前完成/.test(clause)){
      previous.due=day??today; previous.cutoff=cutoff; previous.text+='，'+clause;timeFragments++
      continue
    }
    if(!title) continue
    const after=previous&&/^(?:然后|之后|接着|再|接下来)/.test(clause)?parsed.length-1:undefined
    const inlineDue=cutoff!=null && (leadingTime.test(clause) || /(?:前|截止|到期).{0,14}(?:要|得|交|提交|完成|背|做|发)|(?:交|提交|完成).{0,15}截止|(?:[:：]\d{2}|点)(?:之前|前)?(?:要|得)?交$/.test(clause))
    parsed.push({ title,text:clause,day:day??today,slot,minutes:singleDuration(clause),after,
      due:inlineDue?(day??today):undefined,cutoff:inlineDue?cutoff:undefined })
  }
  if(!timeFragments&&!(parsed.length>=2&&(scope||parsed.some(row=>row.due||/今天|今晚|明天|后天|然后|之后|接着/.test(row.text))))) return
  if(!parsed.length) return
  const at=clock.toISOString(),source={id:crypto.randomUUID(),text,createdAt:at}
  const records:Item[]=[]
  for(const row of parsed){
    const old=state.items.filter(item=>{
      if(item.category!=='task'||item.status!=='active')return false
      const historicalEnglish=item.origin==='agent' && row.title==='学习英语' && /^一下\s*明天需要学英语$/.test(item.title)
      const taskDate=item.work?.executionDate??item.work?.targetDay??item.scheduled??item.due
      return historicalEnglish ? row.day!==today : taskAlias(item.title)===taskAlias(row.title)
        && (!taskDate||taskDate===row.day)
    })
    if(old.length>1) return { ambiguity:row.title }
    const prior=old[0]
    const item:Item=prior??{id:crypto.randomUUID(),title:row.title,notes:row.text,category:'task',status:'active',priority:'normal',
      createdAt:at,updatedAt:at,origin:'agent',sourceId:source.id}
    const estimate=row.minutes!=null?{...(item.work?.estimate??provisionalEstimate(item,state.companion?.memories??[])),
      minutes:row.minutes,min:row.minutes,max:row.minutes,basis:'用户提供的剩余耗时',source:'user' as const,confidence:'high' as const,
      confirmed:true,workedAtEstimate:item.work?.worked??0}:item.work?.estimate??(item.minutes==null?provisionalEstimate(item,state.companion?.memories??[]):undefined)
    const predecessor=row.after==null?undefined:records[row.after]?.id
    const dependsOn=[...new Set([...(item.work?.dependsOn??[]),...(predecessor&&predecessor!==item.id?[predecessor]:[])])]
    records.push({...item,title:/^一下\s*明天需要学英语$/.test(item.title)?row.title:item.title,minutes:estimate?.minutes??item.minutes,updatedAt:at,due:row.due??item.due,
      priority:row.due?'high':item.priority,
      work:{...item.work,estimate,estimated:row.minutes==null&&item.work?.estimated!==false,load:cognitiveLoad(item),
        targetDay:row.day,executionDate:row.day,slot:row.slot??item.work?.slot,
        notBeforeMinute:row.slot==='evening'?1080:row.slot==='afternoon'?720:row.slot==='morning'?480:undefined,
        deadlineMinute:row.cutoff??item.work?.deadlineMinute,
        requiredOn:row.day===today&&row.slot==='evening'?today:item.work?.requiredOn,dependsOn:dependsOn.length?dependsOn:undefined}})
  }
  const ids=records.map(row=>row.id)
  return { next:{...state,sources:[...state.sources,source],items:[...records,...state.items.filter(row=>!ids.includes(row.id))],plan:undefined},
    ids,summary:records.map((row,i)=>'「'+row.title+'」'+(row.work?.deadlineMinute!=null
      ?' '+clockLabel(row.work.deadlineMinute)+' 截止':row.work?.targetDay===today?' 今天':' '+row.work?.targetDay)
      +(parsed[i].minutes?' · '+parsed[i].minutes+' 分钟':'')).join('；')+'。' }
}

export function contextUpdate(state:State,text:string,targets:Item[],today:string,now:Date) {
  const companion=state.companion??initialCompanion()
  const window=availabilityInText(text,today,now)
  const energy=energyInText(text)
  let next=state
  const summary:string[]=[]
  if(window){
    const {date,slot,minutes,end}=window
    const start={morning:480,afternoon:720,evening:1080}[slot]
    const boundary={morning:720,afternoon:1080,evening:1440}[slot]
    if(date<today||end!=null&&(end<start||end>boundary)) return {question:'你说的是哪个日期、时段可以工作到几点？'}
    if(end!=null||minutes!=null){
      const availability=minutes==null?companion.availability:{...companion.availability,[date]:{...companion.availability[date],[slot]:minutes}}
      const availableUntil=end==null?companion.availableUntil:{...companion.availableUntil,[date]:{...companion.availableUntil?.[date],[slot]:end}}
      const eveningExtension=end!=null&&slot==='evening'?{...companion.eveningExtension,[date]:Math.max(0,end-1260)}:companion.eveningExtension
      next={...state,companion:{...companion,availability,availableUntil,eveningExtension},plan:undefined}
      summary.push((date===today?'今天':date)+({morning:'上午',afternoon:'下午',evening:'晚上'})[slot]+
        (end!=null?'可安排至 '+(end===1440?'00:00（次日）':clockLabel(end)):('可用 '+minutes+' 分钟')))
    }
  }
  if(energy&&energy!==state.preferences.energy){
    next={...next,preferences:{...next.preferences,energy},plan:undefined,energyLog:[{value:energy,at:now.toISOString()},...state.energyLog]}
    summary.push('已切换'+({low:'低精力',normal:'正常精力',high:'充足精力'})[energy])
  }
  const explicitDeadline=/(?:截止|到期|交付时间|提交时间).{0,9}(?:改|调整|延到|提前|更新|设为|是|为)|(?:修改|调整|更新|记录|设置).{0,10}(?:截止|到期)|(?:改成|改为|调整到).{0,20}(?:截止|到期)/.test(text)
  if(!explicitDeadline) return summary.length?{next,ids:[],summary:summary.join('；')+'，已重新规划。'}:undefined
  if(targets.length!==1) return {question:'要更新哪项任务的截止时间？'}
  const item=targets[0], date=dateInText(text,now)??item.due
  const cutoff=minuteInText(text,/晚上|今晚/.test(text))
  if(!date||date<today) return {question:'请告诉我新的截止日期。'}
  const updated={...item,due:date,work:{...item.work,deadlineMinute:cutoff??item.work?.deadlineMinute},updatedAt:now.toISOString()}
  summary.push('「'+item.title+'」截止已更新为 '+date+(updated.work.deadlineMinute!=null?' '+clockLabel(updated.work.deadlineMinute):''))
  return {next:{...next,items:next.items.map(row=>row.id===item.id?updated:row),plan:undefined},ids:[item.id],summary:summary.join('；')+'，已重新规划。'}
}

