import { dateInText } from './naturalActions'
import { singleDuration } from './planningDialogue'
import type { Slot } from './companionTypes'
import type { Energy } from './types'

const numerals='零一二三四五六七八九'
function number(value:string) {
  if (/^\d+$/.test(value)) return Number(value)
  const digit=(v:string)=>v==='两'?2:numerals.indexOf(v)
  if(!value.includes('十')) return digit(value)
  const [a,b]=value.split('十')
  return (a?digit(a):1)*10+(b?digit(b):0)
}

export function minuteInText(text:string, inheritEvening=false) {
  if(/(?:零点|午夜|24[:：]00)/.test(text)) return /(?:凌晨|次日|今天早上)零点/.test(text)?0:1440
  const m=text.match(/(凌晨|早上|上午|中午|下午|傍晚|晚上|今晚)?\s*(\d{1,2}|[一二两三四五六七八九十]{1,3})(?:[:：](\d{2})|点(?:(半)|(\d{1,2})分?)?)/)
  if(!m) return
  let hour=number(m[2])
  const minute=Number(m[3]??m[5]??(m[4]?'30':'0'))
  if(hour>23||hour<0||minute>59) return
  const evening=m[1] ? /下午|傍晚|晚上|今晚/.test(m[1]) : inheritEvening
  if(evening&&hour===12&&minute===0&&!/下午|中午/.test(m[1]??'')) return 1440
  if(evening&&hour<12&&hour>0) hour+=12
  if(evening&&hour===0&&minute===0) return 1440
  return hour*60+minute
}

export const discussionOnly = (text:string) => /^(?:如果|假如|比如|举个例子|我在测试|假设|假定)|(?:我)?(?:只是|只想|先)[^。，；]{0,9}(?:讨论|聊聊|听听建议|问问|了解)|^(?:想|来|能不能先)?(?:讨论一下|听听建议)|暂时不(?:改|记|保存|安排|执行)|(?:先|请|但)?(?:不要|不用|别)(?:再|先|帮我)?(?:写入|保存|执行|改动|调整|安排|添加)/.test(text)

export function availabilityInText(text:string,today:string,now:Date) {
  const update=/(?:可用时间|有空|空闲时间|只能工作|只能做|没空|忙到|做到|工作到|可用到|有空到|(?:延长|延后|推迟).{0,11}(?:可用|工作|休息|今晚|晚上)|(?:还能|可以再|可以继续|只能)(?:再)?(?:做|工作).{0,12}(?:小时|分钟)|(?:休息|睡觉).{0,8}(?:提前|推迟|改到|延后|改为)|(?:零点|午夜|00[:：]00|12点).{0,5}(?:休息|睡觉?))/.test(text)
  if(!update) return
  text = text.split(/[、，,；;。！？]/).find(clause=>/(?:可用时间|有空|空闲时间|只能工作|只能做|没空|忙到|做到|工作到|可用到|休息|睡觉?|(?:零点|午夜|00[:：]00|12点)睡)/.test(clause)) ?? text
  const date=dateInText(text,now)??today
  const slot:Slot=/上午|早上/.test(text)?'morning':/下午/.test(text)?'afternoon':/晚上|夜里|今晚|明晚|休息|睡觉?|零点|午夜/.test(text)?'evening':now.getHours()<12?'morning':now.getHours()<18?'afternoon':'evening'
  const duration=singleDuration(text)
  const hasEnd=/(?:到|至).{0,14}(?:点|午夜|[:：]\d{2})|(?:点|午夜|[:：]\d{2}).{0,5}(?:休息|睡觉?)/.test(text)
  const remaining = date===today && slot==='evening' && duration && /还能|可以再|可以继续/.test(text)
    ? Math.min(1440,now.getHours()*60+now.getMinutes()+duration) : undefined
  const end=hasEnd?minuteInText(text,slot==='evening'):remaining
  const minutes=/没空|没有可用时间/.test(text)?0:duration
  return {date,slot,end,minutes}
}

export function energyInText(text:string):Energy|undefined {
  const match=text.match(/(?:切换|调成|调到|调整为|改成|改为|用|设为|(?:我)?(?:现在|今天|今晚)是)\s*(低|正常|中等|中|充足|高)精力|(?:今天|现在|今晚|我)(?:的)?精力(?:很|比较|不太)?(低|正常|充足|高)/)
  const level=match?.[1]??match?.[2]
  return level==='低'?'low':level==='高'||level==='充足'?'high':level?'normal':undefined
}

