import { useRef, useState } from 'react'
import { Download, Pencil, Trash2, Upload } from 'lucide-react'
import type { Memory } from './companionTypes'
import { updateMemory } from './memory'
import { readBackup, writeBackup } from './storage'
import type { State } from './types'
import { Dialog } from './ui'

export function MemoryPanel({ state, save }: { state: State; save: (next: State, message: string) => Promise<boolean> }) {
  const [editing, setEditing] = useState<Memory>()
  const [busy, setBusy] = useState(false)
  const companion = state.companion
  const memories = companion?.memories.filter(memory => memory.status !== 'expired') ?? []
  if (!companion) return null
  return <details className="panel memory-panel">
    <summary>小云记住的事 <span className="small muted">{memories.length}</span></summary>
    {memories.length ? memories.map(memory => <div className="memory-row" key={memory.id}>
      <div><strong>{memory.topic}</strong><p>{memory.detail}</p><small className="muted">{memory.evidence === 'initial' ? '初始偏好' : memory.evidence === 'observed' ? '待验证观察' : '已确认'}</small></div>
      <div className="item-actions"><button className="quiet" aria-label={'编辑记忆 ' + memory.topic} onClick={() => setEditing(memory)}><Pencil size={16} />编辑</button>
        <button className="quiet danger" aria-label={'删除记忆 ' + memory.topic} onClick={() => {
          if (window.confirm('让小云忘记「' + memory.topic + '」？')) void save({
            ...state, companion: { ...companion, memories: companion.memories.filter(row => row.id !== memory.id) }
          }, '记忆已删除。')
        }}><Trash2 size={16} />删除</button></div>
    </div>) : <p className="muted">这里还没有记忆。你可以在对话中告诉小云希望它记住什么。</p>}
    {editing && <Dialog title="修改记忆" close={() => { if (!busy) setEditing(undefined) }}><form className="form" onSubmit={async event => {
      event.preventDefault()
      if (!editing.detail.trim() || !editing.topic.trim()) return
      setBusy(true)
      try {
        if (await save({ ...state, companion: { ...companion, memories: updateMemory(companion.memories, {
          ...editing, topic: editing.topic.trim(), detail: editing.detail.trim(), evidence: 'explicit', status: 'confirmed', confidence: 'high'
        }) } }, '记忆已更新。')) setEditing(undefined)
      } finally { setBusy(false) }
    }}>
      <label htmlFor="memory-topic">主题</label><input id="memory-topic" autoFocus required maxLength={80} value={editing.topic} onChange={event => setEditing({ ...editing, topic: event.target.value })} />
      <label htmlFor="memory-content">内容</label><textarea id="memory-content" required maxLength={450} value={editing.detail} onChange={event => setEditing({ ...editing, detail: event.target.value })} />
      <div className="dialog-actions"><button type="button" className="secondary" onClick={() => setEditing(undefined)} disabled={busy}>取消</button><button className="primary" disabled={busy}>保存记忆</button></div>
    </form></Dialog>}
  </details>
}

export function BackupPanel({ state, restore }: { state: State; restore: (state: State) => Promise<boolean> }) {
  const picker = useRef<HTMLInputElement>(null)
  const [backup, setBackup] = useState<State>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <details className="panel data-panel"><summary>本地数据备份</summary>
    <p className="muted">备份包含任务、聊天、记忆和日历。API Key 保留在当前浏览器会话。</p>
    <div className="item-actions">
      <button className="secondary" onClick={() => writeBackup(state)}><Download size={16} />下载备份</button>
      <button className="secondary" onClick={() => picker.current?.click()}><Upload size={16} />选择备份</button>
      <input type="file" hidden ref={picker} accept=".json,application/json" onChange={async event => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        try { setBackup(readBackup(await file.text())); setError('') }
        catch (failure) { setError((failure as Error).message); setBackup(undefined) }
      }} />
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {backup && <Dialog title="恢复备份" close={() => { if (!busy) setBackup(undefined) }}>
      <p>将用备份里的 {backup.items.length} 条寄存记录和 {backup.companion?.chat.length ?? 0} 条对话替换当前工作区。</p>
      <p className="muted">恢复前会自动下载当前工作区备份。</p>
      <div className="dialog-actions"><button className="secondary" disabled={busy} onClick={() => setBackup(undefined)}>取消</button>
        <button className="primary" disabled={busy} onClick={async () => {
          setBusy(true)
          try {
            writeBackup(state)
            if (await restore({ ...backup, revision: state.revision })) setBackup(undefined)
          } finally { setBusy(false) }
        }}>确认恢复</button></div>
    </Dialog>}
  </details>
}

export function ResetPanel({state,reset,error}: {state:State; reset:(revision:number)=>Promise<boolean>; error:string}) {
  const [confirming,setConfirming]=useState(false)
  const [text,setText]=useState('')
  const [busy,setBusy]=useState(false)
  return <details className="panel data-panel">
    <summary>重置业务数据</summary>
    <p className="muted">清除任务、日历、聊天、记忆、寄存、计划及历史，保留当前 API 配置。可先在上方自行导出。</p>
    <button className="quiet danger" onClick={()=>{setText('');setConfirming(true)}}>清零业务数据</button>
    {confirming && <Dialog title="清零业务数据" close={()=>{if(!busy)setConfirming(false)}}>
      <form className="form" onSubmit={async event=>{
        event.preventDefault()
        if (text.trim()!=='清零'||busy) return
        setBusy(true)
        try { await reset(state.revision) } finally { setBusy(false) }
      }}>
        <p>该操作会永久移除本工作区的业务数据和内部历史快照。API 配置保留。</p>
        <label>输入「清零」确认<input autoFocus value={text} onChange={event=>setText(event.target.value)} /></label>
        {error&&<p className="error" role="alert">{error}</p>}
        <div className="dialog-actions"><button className="secondary" type="button" disabled={busy} onClick={()=>setConfirming(false)}>取消</button>
          <button className="primary" disabled={busy||text.trim()!=='清零'}>确认清零</button></div>
      </form>
    </Dialog>}
  </details>
}
