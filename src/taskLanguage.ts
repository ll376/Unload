export const priorityCorrection = /(?:今天|今晚|今日).{0,9}(?:必须|务必|一定|优先|先做)(?:要)?(?:完成|做完|处理|搞定)?|(?:都|这几项|这些).{0,8}(?:必须|优先|最紧急)|(?:调高|提高|提升|设为).{0,9}优先级/
export const planChallenge = /(?:为什么|怎么|咋|没看到).{0,16}(?:没[有被]?|未|不|没看到).{0,6}(?:排进|排入|安排|显示|算进)|(?:没有|没|未)(?:排进|排入).{0,12}(?:今日|今天|精力|计划)|(?:今日精力|今日计划).{0,12}(?:为什么|怎么|不对|有问题)/
export const correctionsAreReferenced = (text:string) => priorityCorrection.test(text) &&
  (/这些|那些|这几|这[一二两三四五六七八九十0-9]+(?:个|项|件)|上面|刚才|优先级|^把/.test(text) || planChallenge.test(text))
export const vagueCompetition = /^(?:我)?(?:还有|有|得|要|还要)?(?:一[个项])?(?:比赛|竞赛)(?:要|得|需要)?准备[。！]?$/

export function taskLabel(text:string) {
  const value=text.trim().replace(/^[「“"]|[」”"]$/g,'')
  if (value.length<2 || value.length>40 || /[，,。！？!?；;\n]|^(?:为什么|怎么|如果|假如|这些|那些|还有一个|我好|我很|根本不知道|一下(?:\s|今天|明天|后天|今晚))|(?:期间我|哪里|今日精力|你刚才|心烦|不想动|好焦虑|什么时候)/.test(value)) return
  return value
}

export function taskAlias(text:string) {
  return text.normalize('NFKC').replace(/[\s\p{P}]/gu,'').toLowerCase().replace(/^(?:完成|制作|设计|提交|交|复习|学习|做好)/,'')
}

export function namedTasks<T extends {title:string}>(text:string, tasks:T[]) {
  const normalized=text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'')
  const alias=(task:T)=>taskAlias(task.title)
  const short=(task:T)=>alias(task).replace(/^(?:发送|发给|撰写|修改|准备)/,'')
    .replace(/(?:给|发给)(?:甲方|客户|老师|同学|组员)$/,'').replace(/(?:初版|最终版|终稿|初稿)$/,'')
  const matches=tasks.filter(task=>alias(task).length>=2&&normalized.includes(alias(task))
    || short(task).length>=2 && normalized.includes(short(task)))
  return matches.filter(task=>!matches.some(other=>other!==task&&alias(other)!==alias(task)&&alias(other).includes(alias(task))))
}

export function actionsInClauses(text:string) {
  const clauses=text.split(/[，,；;。！？!\n]/).filter(Boolean)
  const actions:{title:string; clause:string; waiting?:boolean}[]=[]
  for(const clause of clauses){
    const content=clause.trim().replace(/^(?:在此期间|同时|另外|还有|然后)?(?:我)?(?:还)?(?:得|要|需要)?\s*/,'')
    let title:string|undefined
    let waiting=false
    const submit=content.match(/^(?:交|提交)(.{2,22})$/)
    const english=content.match(/^(?:学|学习|复习)英语(?:学习)?$/)
    const incomplete=content.match(/^(.{2,22}?)(?:一直|还|都)?(?:没有|没|未)(?:做|改|写|画)?完$/)
    if (submit && clauses.length>1) title='完成'+submit[1]
    else if(english) title='英语学习'
    else if(incomplete) title='完成'+incomplete[1]
    else if(/甲方.{0,6}(?:确认|反馈|回复)/.test(content)&&/未知|不确定|不知道|没|等/.test(content)) {
      title='等待甲方反馈';waiting=true
    }
    if(title && taskLabel(title) && !actions.some(row=>row.title===title)) actions.push({title,clause,waiting})
  }
  return actions
}

export function deadlineMinute(text:string) {
  if (/下午(?:前|之前|以前)/.test(text)) return 720
  if (/中午(?:前|之前|以前)/.test(text)) return 720
  if (/晚上(?:前|之前|以前)/.test(text)) return 1080
  const time=text.match(/(上午|下午|中午|晚上)?\s*(\d{1,2})(?:[:：](\d{2})|点(半)?)(?:前|之前|以前|截止)/)
  if (!time) return
  let hour=Number(time[2])
  const minute=Number(time[3]??(time[4]?'30':'0'))
  if (/下午|晚上/.test(time[1]??'')&&hour<12) hour+=12
  if (/上午/.test(time[1]??'')&&hour===12) hour=0
  if (hour<24&&minute<60) return hour*60+minute
}

