import { actionsInClauses, correctionsAreReferenced, planChallenge, vagueCompetition } from './taskLanguage'
import type { State } from './types'

export function repairAutoTasks(state:State) {
  if(state.taskRepair041) return
  const removed=new Set<string>()
  let retained=0
  const sources=new Map(state.sources.map(source=>[source.id,source.text]))
  for(const item of state.items){
    if(item.origin!=='agent'||item.category!=='task') continue
    const raw=sources.get(item.sourceId??'')??item.notes
    const title=item.title.trim()
    const copied=raw.trim().startsWith(title)||raw.replace(/\s/g,'')===title.replace(/\s/g,'')
    const bad=copied&&(planChallenge.test(title)||correctionsAreReferenced(title)
      ||vagueCompetition.test(raw.trim())&&/比赛.*准备/.test(title)
      || /[，,；;！？]/.test(title) && actionsInClauses(raw).length>=2)
    if(!bad) continue
    const reference=state.items.some(row=>row.work?.dependsOn?.includes(item.id))
      ||state.companion?.sessions.some(row=>row.itemId===item.id)
      ||state.companion?.memories.some(row=>row.taskId===item.id)
    if(item.calendarLink||item.fixed||reference||item.status!=='active'||item.createdAt!==item.updatedAt||
      item.work?.goalId||item.work?.startedAt||item.work?.worked||item.work?.actualMinutes||item.work?.dependsOn?.length){
      retained++;continue
    }
    removed.add(item.id)
  }
  const dialogue=state.companion?.dialogue
  const draft=dialogue?.pendingProposal
  return { backup:state.items.filter(row=>removed.has(row.id)), state:{ ...state,taskRepair041:{removed:removed.size,retained},
    items:state.items.filter(row=>!removed.has(row.id)),
    companion:removed.size&&state.companion&&dialogue?{...state.companion,dialogue:{...dialogue,
      activeGoals:dialogue.activeGoals.filter(id=>!removed.has(id)),
      pendingProposal:draft?.taskIds.some(id=>removed.has(id))?undefined:draft}}:state.companion } }
}

