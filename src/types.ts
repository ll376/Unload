import type { CalendarEntry } from './calendar'
import type { Companion, Work } from './companionTypes'

export const categories = ['task', 'idea', 'waiting', 'emotion'] as const
export type Category = typeof categories[number]
export const labels: Record<Category, string> = { task: '任务', idea: '想法', waiting: '等待', emotion: '情绪' }
export const energies = ['low', 'normal', 'high'] as const
export type Energy = typeof energies[number]
export const energyLabels: Record<Energy, string> = { low: '低精力', normal: '正常精力', high: '充足精力' }
export type Status = 'active' | 'done' | 'archived'
export type Priority = 'low' | 'normal' | 'high'

export interface Item {
  id: string
  category: Category
  title: string
  notes: string
  status: Status
  fixed?: import('./calendar').FixedEvent
  record?: { summary: string; topic?: string; relatedId?: string }
  due?: string
  followUp?: string
  scheduled?: string
  minutes?: number
  priority: Priority
  sourceId?: string
  sourceMessageId?: string
  origin?: 'user' | 'agent'
  calendarLink?: { id: string; target: string; due?: string; title: string; imported: boolean; needsDetails?: boolean }
  createdAt: string
  updatedAt: string
  archivedFrom?: 'active' | 'done'
  work?: Work
}

export interface Source { id: string; text: string; createdAt: string }
export interface State {
  revision: number
  items: Item[]
  sources: Source[]
  preferences: { energy: Energy; name: string; captureIdeas?: boolean; captureEmotions?: boolean }
  energyLog: { value: Energy; at: string }[]
  plan?: { date: string; ids: string[]; energy: Energy; calculatedAt?: string; modes?: Record<Energy,{
    ids:string[]; minutes:number
    blocks?: {id:string;slot:import('./companionTypes').Slot;start:number;end:number;minutes:number}[]
    risks?: {id:string;reason:string;hard:boolean}[]
    pending:{id:string;status:'unplanned'|'needs-estimate';remaining?:number;reason?:string}[]
  }> }
  resetEpoch?: string
  companion?: Companion
  calendar?: CalendarEntry[]
  taskRepair041?: { removed:number; retained:number }
  calendarMigration?: { ranAt: string; seeds: number; removed: number; retained: number; custom: number }
}

export type ItemInput = Pick<Item, 'category' | 'title' | 'notes' | 'priority' | 'due' | 'followUp' | 'scheduled' | 'minutes'>
export interface ApiConfig { key: string; baseUrl: string; model: string }
export const defaultConfig: ApiConfig = { key: '', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash' }
