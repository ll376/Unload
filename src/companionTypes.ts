export const slots = ['morning', 'afternoon', 'evening'] as const
export type Slot = typeof slots[number]
export const slotLabels: Record<Slot, string> = { morning: '上午', afternoon: '下午', evening: '晚上' }
export const workKinds = ['study', 'design', 'focus', 'admin'] as const
export type WorkKind = typeof workKinds[number]
export const cognitiveKinds = ['deep', 'light', 'creative', 'recovery'] as const
export type CognitiveKind = typeof cognitiveKinds[number]
export const cognitiveLabels: Record<CognitiveKind, string> = { deep: '深度专注', light: '轻量执行', creative: '创意', recovery: '恢复' }
export const loadLevels = ['low', 'medium', 'high'] as const
export interface CognitiveLoad {
  kind: CognitiveKind
  intensity: typeof loadLevels[number]
  continuous: boolean
  interruptible: boolean
  batchable: boolean
  batchGroup?: string
  energyCost: 'none' | typeof loadLevels[number]
}

export interface WorkEstimate {
  scope: string
  progress: string
  remainingWork: string
  minutes: number
  min: number
  max: number
  basis: string
  confidence: 'low' | 'medium' | 'high'
  source: 'user' | 'history' | 'rule' | 'ai'
  confirmed: boolean
  workedAtEstimate: number
}

export interface Work {
  goalId?: string
  dependsOn?: string[]
  kind?: WorkKind
  slot?: Slot
  required?: boolean
  requiredOn?: string
  deadlineMinute?: number
  estimated?: boolean
  notBefore?: string
  executionDate?: string
  notBeforeMinute?: number
  targetDay?: string
  startedAt?: string
  pausedAt?: string
  worked?: number
  actualMinutes?: number
  estimate?: WorkEstimate
  load?: CognitiveLoad
}

export interface Goal {
  id: string
  title: string
  target?: string
  due?: string
  notes: string
  bufferDays: number
  calendarId?: string
}

export const memoryKinds = ['habit', 'skill', 'preference', 'duration', 'difficulty', 'pairing', 'longterm', 'context', 'feedback'] as const
export type MemoryKind = typeof memoryKinds[number]
export interface Memory {
  id: string
  kind: MemoryKind
  topic: string
  detail: string
  evidence: 'initial' | 'explicit' | 'observed'
  minutes?: number
  slot?: Slot
  durationType?: 'actual' | 'estimate'
  taskId?: string
  goalId?: string
  conversationId?: string
  createdAt?: string
  verifiedAt?: string
  confidence?: 'low' | 'medium' | 'high'
  status?: 'confirmed' | 'unverified' | 'expired'
  sensitive?: boolean
}

export interface ChatTurn { id: string; role: 'user' | 'assistant'; text: string; at?:string }
export interface PlanningQuestion { topic: string; day: string; prompt: string }
export interface WorkSession { id: string; itemId: string; date: string; slot: Slot; plannedMinutes: number; recoveryMinutes?: number; segmentId?: string }
export interface Companion {
  chat: ChatTurn[]
  goals: Goal[]
  memories: Memory[]
  sessions: WorkSession[]
  availability: Record<string, Partial<Record<Slot, number>>>
  eveningExtension: Record<string, number>
  availableUntil?: Record<string, Partial<Record<Slot, number>>>
  recognizedCalendar?: string[]
  planningQuestion?: PlanningQuestion
  askedPlanningTopics?: string[]
  dialogue?: import('./agentSession').AgentSession
}

