import { localDate, validDate } from './calendar'
import { categories, energies } from './types'
import { syncCalendarTasks } from './calendarSync'
import { removeSeedCalendar } from './calendarMigration'
import { schedule } from './scheduler'
import { repairAutoTasks } from './taskRepair041'
import { initialCompanion } from './memory'
import type { State } from './types'
import { clearBusinessSession, notifyWorkspace, workspaceId } from './workspaceState'
import { initialSession } from './agentSession'

const initial = (): State => ({ revision: 0, items: [], sources: [], preferences: { energy: 'normal', name: '' }, energyLog: [] })
const stores = ['workspace', 'companion', 'mockCalendar']
const key = 'state'
let connection: Promise<IDBDatabase> | undefined

function database() {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(workspaceId || 'unload-local', 2)
    request.onupgradeneeded = () => {
      for (const name of stores) if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name)
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); connection = undefined }
      resolve(db)
    }
    request.onblocked = () => {
      connection = undefined
      reject(new Error('另一个 Unload 标签页还在使用旧版存储。关闭旧标签页后刷新这里。'))
    }
    request.onerror = () => { connection = undefined; reject(new Error('无法打开本地存储，请检查浏览器权限。')) }
  })
  return connection
}

function refreshPlans(state:State):State {
  if (!state.items.some(item=>item.status==='active'&&item.category==='task')) return {...state,plan:undefined}
  const now=new Date(), date=localDate(now)
  const modes=Object.fromEntries(energies.map(energy=>{
    const plan=schedule({...state,preferences:{...state.preferences,energy}},date,now)
    const ids=[...new Set(plan.today.map(row=>row.item.id))]
    const reasons=new Map(plan.risks.map(row=>[row.id,row.reason]))
    return [energy,{ids,minutes:plan.today.reduce((sum,row)=>sum+row.minutes,0),
      blocks:plan.today.map(row=>({id:row.item.id,slot:row.slot,start:row.start,end:row.end,minutes:row.minutes})),
      risks:plan.risks.map(({id,reason,hard})=>({id,reason,hard})),
      pending:plan.details.filter(row=>!ids.includes(row.item.id)).map(row=>({id:row.item.id,
        status:row.remaining==null?'needs-estimate':'unplanned',remaining:row.remaining,reason:reasons.get(row.item.id)}))}]
  })) as NonNullable<NonNullable<State['plan']>['modes']>
  return {...state,plan:{date,energy:state.preferences.energy,ids:modes[state.preferences.energy].ids,calculatedAt:now.toISOString(),modes}}
}

function storeState(transaction: IDBTransaction, state: State) {
  const { companion, calendar, ...workspace } = state
  transaction.objectStore('workspace').put(workspace, key)
  if (companion) transaction.objectStore('companion').put(companion, key)
  if (calendar) transaction.objectStore('mockCalendar').put(calendar, key)
}

export async function loadState(): Promise<State> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(stores, 'readwrite')
    const workspace = transaction.objectStore('workspace').get(key)
    const companionStore = transaction.objectStore('companion')
    const calendarStore = transaction.objectStore('mockCalendar')
    const companion = companionStore.get(key)
    const calendar = calendarStore.get(key)
    let loaded: State
    calendar.onsuccess = () => {
      const current: State = { ...(workspace.result ?? initial()), companion: companion.result ?? { ...initialCompanion(),memories:[] },
        calendar: calendar.result ?? [] }
      if (current.resetEpoch && !companion.result) current.companion = { ...initialCompanion(), memories:[] }
      const migration = removeSeedCalendar(current)
      if (migration) storeMigrationBackup(transaction, migration)
      const merged=migration?.state??current
      const repair=repairAutoTasks(merged)
      if(repair?.backup.length) transaction.objectStore('workspace').add({items:repair.backup,plan:current.plan,
        pending:current.companion?.dialogue?.pendingProposal,backedUpAt:new Date().toISOString()},'task-repair-041')
      let compatible = repair?.state??merged
      const savedSession = compatible.companion?.dialogue
      if (savedSession) {
        const defaults = initialSession()
        const invalid = Object.entries(defaults).some(([field,value])=>Array.isArray(value)
          ? !Array.isArray(savedSession[field as keyof typeof savedSession])
          : typeof savedSession[field as keyof typeof savedSession]!==typeof value)
        const draft = savedSession.pendingProposal
        const expired = Boolean(draft && (draft.format!==1 || draft.revision!==current.revision
          || current.plan?.date && current.plan.date!==localDate()))
        if (invalid || expired) {
          transaction.objectStore('workspace').add({state:current,backedUpAt:new Date().toISOString()},'session-repair-'+crypto.randomUUID())
          const dialogue = {...savedSession}
          Object.assign(dialogue,Object.fromEntries(Object.entries(defaults).filter(([field,value])=>Array.isArray(value)
            ? !Array.isArray(savedSession[field as keyof typeof savedSession])
            : typeof savedSession[field as keyof typeof savedSession]!==typeof value)))
          compatible = {...compatible,companion:{...compatible.companion!,dialogue:{...dialogue,pendingProposal:undefined}}}
        }
      }
      const synced = syncCalendarTasks(compatible)
      const planNeedsRefresh = synced.items.some(row=>row.category==='task'&&row.status==='active')
        && (synced.plan?.date!==localDate() || !synced.plan?.modes?.normal.blocks)
      loaded = synced !== current || planNeedsRefresh ? { ...refreshPlans(synced), revision: current.revision + 1 } : current
      if (loaded !== current || !companion.result || !calendar.result) storeState(transaction, loaded)
    }
    transaction.oncomplete = () => resolve(loaded)
    transaction.onabort = () => reject(new Error('无法读取本地记录。'))
  })
}

function storeMigrationBackup(transaction: IDBTransaction, migration: NonNullable<ReturnType<typeof removeSeedCalendar>>) {
  if (!migration.backup.entries.length) return
  transaction.objectStore('workspace').add(migration.backup, 'seed-archive-' + crypto.randomUUID())
}

export function writeBackup(state: State) {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ format: 'unload-local', version: 2, state }, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'unload-' + localDate() + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function readBackup(raw: string): State {
  try {
    const { format, version, state } = JSON.parse(raw)
    const itemsValid = Array.isArray(state?.items) && state.items.every((item: State['items'][number]) =>
      item && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.notes === 'string'
      && categories.includes(item.category) && ['active','done','archived'].includes(item.status))
    const sourcesValid = Array.isArray(state?.sources) && state.sources.every((source: State['sources'][number]) =>
      typeof source?.id === 'string' && typeof source.text === 'string')
    const companion = state?.companion
    const companionValid = !companion || ['chat','goals','memories','sessions'].every(key =>
      Array.isArray(companion[key]) && companion[key].every((row: { id?: unknown }) => typeof row?.id === 'string'))
      && companion.availability && companion.eveningExtension
      && companion.chat.every((row: { text?: unknown; role?: unknown }) => typeof row.text === 'string' && ['user','assistant'].includes(String(row.role)))
      && companion.memories.every((row: { topic?: unknown; detail?: unknown }) => typeof row.topic === 'string' && typeof row.detail === 'string')
    const calendarValid = !state?.calendar || Array.isArray(state.calendar) && state.calendar.every((entry: NonNullable<State['calendar']>[number]) =>
      typeof entry?.id === 'string' && typeof entry.title === 'string' && typeof entry.notes === 'string' && validDate(entry.target))
    if (format !== 'unload-local' || version !== 2 || !itemsValid || !sourcesValid || !companionValid || !calendarValid
      || !energies.includes(state.preferences?.energy) || typeof state.preferences.name !== 'string' || !Array.isArray(state.energyLog)) throw new Error()
    return { revision: state.revision, items: state.items, sources: state.sources, preferences: state.preferences,
      energyLog: state.energyLog, plan: state.plan, calendar: state.calendar ?? [], companion: companion ?? initialCompanion() }
  } catch { throw new Error('无法读取此文件。请选择 Unload 导出的备份。') }
}

export async function commitState(next: State): Promise<State> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(stores, 'readwrite')
    const store = transaction.objectStore('workspace')
    const current = store.get(key)
    const companion = transaction.objectStore('companion').get(key)
    let saved: State
    let conflict = false
    companion.onsuccess = () => {
      if ((current.result?.revision ?? 0) !== next.revision || current.result?.resetEpoch !== next.resetEpoch) {
        conflict = true
        transaction.abort()
        return
      }
      try {
        const withMarker = { ...next, calendarMigration: next.calendarMigration ?? current.result?.calendarMigration }
        const migration = removeSeedCalendar(withMarker)
        if (migration) storeMigrationBackup(transaction, migration)
        const synced = syncCalendarTasks(migration?.state ?? withMarker)
        const previous = current.result as State | undefined
        const planningInput = (data:State['companion']) => [
          data?.availability, data?.availableUntil, data?.eveningExtension, data?.sessions, data?.goals, data?.memories
        ]
        const refresh = JSON.stringify(previous?.items)!==JSON.stringify(synced.items)
          || previous?.preferences.energy!==synced.preferences.energy || !synced.plan?.modes || synced.plan.date!==localDate()
          || JSON.stringify(previous?.plan)!==JSON.stringify(synced.plan)
          || JSON.stringify(planningInput(companion.result))!==JSON.stringify(planningInput(synced.companion))
        saved = { ...(refresh ? refreshPlans(synced) : synced), revision: next.revision + 1 }
        storeState(transaction, saved)
      } catch {
        transaction.abort()
      }
    }
    transaction.oncomplete = () => { notifyWorkspace(saved.resetEpoch); resolve(saved) }
    transaction.onabort = () => reject(new Error(conflict ? '另一窗口刚保存了更改，已刷新本地记录，请重试。' : '无法保存到本地，请检查浏览器存储空间。'))
  })
}

export async function resetBusinessData(expectedRevision?: number): Promise<State> {
  const db = await database()
  const epoch = crypto.randomUUID()
  const saved = await new Promise<State>((resolve,reject) => {
    const transaction = db.transaction(stores,'readwrite')
    const current = transaction.objectStore('workspace').get(key)
    let next: State
    let outdated = false
    current.onsuccess = () => {
      const revision = current.result?.revision ?? 0
      if (expectedRevision != null && expectedRevision !== revision) { outdated=true; transaction.abort(); return }
      next = { ...initial(), revision:revision+1, resetEpoch:epoch, calendar:[],
        companion:{ ...initialCompanion(), memories:[] },
        calendarMigration:{ranAt:new Date().toISOString(),seeds:0,removed:0,retained:0,custom:0} }
      for (const name of stores) transaction.objectStore(name).clear()
      storeState(transaction,next)
    }
    transaction.oncomplete = () => resolve(next)
    transaction.onabort = () => reject(new Error(outdated ? '业务数据刚有更新。请重新查看后确认清零。' : '清零事务没有完成。'))
  })
  clearBusinessSession()
  notifyWorkspace(epoch)
  return saved
}

export async function inspectBusinessCounts() {
  const db = await database()
  return new Promise<Record<string,number>>((resolve,reject) => {
    const tx = db.transaction(stores,'readonly')
    const workspace = tx.objectStore('workspace').get(key)
    const companion = tx.objectStore('companion').get(key)
    const calendar = tx.objectStore('mockCalendar').get(key)
    const keyRequests = stores.map(name => tx.objectStore(name).getAllKeys())
    tx.oncomplete = () => {
      const state = workspace.result as State | undefined
      const data = companion.result as NonNullable<State['companion']> | undefined
      const items = state?.items ?? []
      resolve({ tasks:items.filter(row=>row.category==='task').length, ideas:items.filter(row=>row.category==='idea').length,
        emotions:items.filter(row=>row.category==='emotion').length, waiting:items.filter(row=>row.category==='waiting').length,
        archived:items.filter(row=>row.status==='archived').length, done:items.filter(row=>row.status==='done').length,
        calendar:calendar.result?.length??0,sources:state?.sources.length??0,plans:Number(Boolean(state?.plan)),
        chats:data?.chat.length??0,memories:data?.memories.length??0,goals:data?.goals.length??0,progress:data?.sessions.length??0,
        energyHistory:state?.energyLog.length??0, availability:Object.keys(data?.availability??{}).length,
        extensions:Object.keys(data?.eveningExtension??{}).length, session:Number(Boolean(data?.dialogue)),
        drafts:Number(Boolean(data?.dialogue?.pendingProposal)), snapshots:keyRequests.flatMap(request=>request.result).filter(id=>id!==key).length })
    }
    tx.onabort = () => reject(new Error('无法读取业务清零统计。'))
  })
}
