import { useEffect, useRef, type ReactNode } from 'react'
import { Check, CircleCheck, Clock3, Heart, Hourglass, Lightbulb, X } from 'lucide-react'
import { displayDate, localDate } from './calendar'
import { labels, type Category, type Item } from './types'

export const icons = { task: CircleCheck, idea: Lightbulb, waiting: Hourglass, emotion: Heart }

export function CategoryTag({ category }: { category: Category }) {
  const Icon = icons[category]
  return <span className={'tag ' + category}><Icon size={14} />{labels[category]}</span>
}

export function Cloud() {
  return <svg className="hero-cloud" aria-hidden="true" viewBox="0 0 290 183" fill="none">
    <ellipse cx="150" cy="157" rx="83" ry="12" fill="#E5EBDD"/>
    <path d="M78 135c-18 0-30-12-30-27 0-16 12-28 28-29 3-23 23-40 46-40 21 0 36 11 43 29 16-5 32 2 39 15 18 0 32 11 32 26s-14 26-32 26H78Z" fill="#98B18D" opacity=".23" transform="translate(1 8)"/>
    <path d="M78 135c-18 0-30-12-30-27 0-16 12-28 28-29 3-23 23-40 46-40 21 0 36 11 43 29 16-5 32 2 39 15 18 0 32 11 32 26s-14 26-32 26H78Z" fill="#CBDAC3" stroke="#74896C" strokeWidth="1.7" strokeLinejoin="round"/>
    <path d="M87 75c5-15 18-25 33-27M58 106c1-8 5-13 11-16" stroke="#ECF2E8" strokeWidth="3" strokeLinecap="round"/>
    <path d="M112 99c2-3 6-3 8 0m33 0c2-3 6-3 8 0m-28 6c2 5 9 5 11 0" stroke="#4A6346" strokeWidth="2.5" strokeLinecap="round"/>
    <ellipse cx="104" cy="107" rx="7" ry="3.5" fill="#D0AF9C" opacity=".74"/>
    <ellipse cx="169" cy="107" rx="7" ry="3.5" fill="#D0AF9C" opacity=".74"/>
    <path d="M213 37v20m-10-10h20M62 42v12m-6-6h12M248 112v14m-7-7h14" stroke="#9CB093" strokeWidth="1.7" strokeLinecap="round"/>
    <circle cx="36" cy="94" r="2.5" fill="#BCAD88"/>
    <circle cx="191" cy="31" r="2.5" fill="#BCAD88"/>
  </svg>
}

export function Metadata({ item }: { item: Item }) {
  return <div className="metadata">
    {item.due && <span className={item.due < localDate() && item.status === 'active' ? 'overdue' : ''}>截止 {displayDate(item.due)}</span>}
    {item.scheduled && <span>安排 {displayDate(item.scheduled)}</span>}
    {item.followUp && <span>跟进 {displayDate(item.followUp)}</span>}
    {item.minutes && <span><Clock3 size={13} />{item.minutes} 分钟</span>}
    {item.priority === 'high' && item.category === 'task' && <span>高优先级</span>}
  </div>
}

export function FocusRow({ item, onDone, onEdit }: { item: Item; onDone: () => void; onEdit: () => void }) {
  return <div className="focus-row">
    <button className="check-button" aria-label={'完成 ' + item.title} title="标记完成" onClick={onDone}><Check size={15} /></button>
    <button className="focus-title" onClick={onEdit}><strong>{item.title}</strong><Metadata item={item} /></button>
  </div>
}

export function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog ref={ref} className="dialog" onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === event.currentTarget) close() }} aria-label={title}>
    <div className="dialog-inner">
      <div className="section-heading"><h2>{title}</h2><button className="icon-button" aria-label="关闭" onClick={close}><X size={21} /></button></div>
      {children}
    </div>
  </dialog>
}

