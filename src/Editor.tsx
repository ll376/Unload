import { useState, type FormEvent } from 'react'
import { Dialog } from './ui'
import { categories, labels, type Item, type ItemInput, type Source } from './types'
import { dateInDays, localDate } from './calendar'

export function Editor({ item, source, save, close }: {
  item: Item; source?: Source; save: (input: ItemInput) => Promise<boolean>; close: () => void
}) {
  const [form, setForm] = useState<ItemInput>(item)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function change<K extends keyof ItemInput>(key: K, value: ItemInput[K]) { setForm(old => ({ ...old, [key]: value })) }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!form.title.trim()) return setError('请输入标题。')
    setBusy(true)
    const success = await save({
      title: form.title.trim(), notes: form.notes.trim(), category: form.category,
      priority: form.category === 'task' ? form.priority : 'normal',
      due: form.category === 'task' ? form.due || undefined : undefined,
      scheduled: form.category === 'task' ? form.scheduled || undefined : undefined,
      minutes: form.category === 'task' ? form.minutes : undefined,
      followUp: form.category === 'waiting' ? form.followUp || undefined : undefined
    })
    if (success) close()
    else {
      setBusy(false)
      setError('未能保存。若在其他窗口修改过这条记录，请关闭后重新打开。')
    }
  }
  return <Dialog title={item.createdAt ? '编辑寄存内容' : '手动寄存'} close={() => { if (!busy) close() }}>
    <form className="form" onSubmit={submit}>
      <label>标题<input required autoFocus maxLength={90} value={form.title} onChange={e => change('title', e.target.value)} /></label>
      <div className="form-grid">
        <label>分类<select value={form.category} onChange={e => change('category', e.target.value as ItemInput['category'])}>{categories.map(key => <option key={key} value={key}>{labels[key]}</option>)}</select></label>
        {form.category === 'task' && <label>优先级<select value={form.priority} onChange={e => change('priority', e.target.value as ItemInput['priority'])}><option value="low">低</option><option value="normal">普通</option><option value="high">高</option></select></label>}
      </div>
      <label>备注<textarea rows={3} maxLength={3500} value={form.notes} onChange={e => change('notes', e.target.value)} /></label>
      {form.category === 'task' && <>
        <div className="form-grid">
          <label>截止日期<input type="date" value={form.due ?? ''} onChange={e => change('due', e.target.value)} /></label>
          <label>安排日期<input type="date" value={form.scheduled ?? ''} onChange={e => change('scheduled', e.target.value)} /></label>
        </div>
        <div className="schedule-actions"><button type="button" className="chip" onClick={() => change('scheduled', localDate())}>安排到今天</button><button type="button" className="chip" onClick={() => change('scheduled', dateInDays(1))}>移到明天</button></div>
        <label>预计耗时（分钟）<input type="number" min={1} max={1440} value={form.minutes ?? ''} placeholder="可留空" onChange={e => change('minutes', e.target.value ? Number(e.target.value) : undefined)} /></label>
      </>}
      {form.category === 'waiting' && <label>跟进日期<input type="date" value={form.followUp ?? ''} onChange={e => change('followUp', e.target.value)} /></label>}
      {source && <details className="original"><summary>查看原始思绪</summary><p>{source.text}</p></details>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="dialog-actions"><button className="secondary" type="button" onClick={close}>取消</button><button className="primary" disabled={busy}>{busy ? '正在保存…' : '保存'}</button></div>
    </form>
  </Dialog>
}

