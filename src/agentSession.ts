import type { Proposal } from './companionAgent'
import type { State } from './types'

export const turnIntents = ['chat','vent','query','create','update','complete','reschedule','plan','energy_change','availability','batch'] as const
export type TurnIntent = typeof turnIntents[number]
export interface AgentFact { key: string; value: string; source: 'user' | 'task' | 'goal' | 'calendar'; id?: string }
export interface AgentQuestion { key: string; topic: string; text: string; answer?: string }
export type StoredProposal = Omit<Proposal, 'state'> & { state: State; format?: 1 }
export interface AgentSession {
  conversationSummary: string
  currentIntent: TurnIntent[]
  activeGoals: string[]
  knownFacts: AgentFact[]
  assumptions: string[]
  missingCriticalInfo: string[]
  askedQuestions: AgentQuestion[]
  pendingProposal?: StoredProposal
  lastActionResult?: { status: 'saved' | 'correction'; at: string; summary: string[]; messageId?:string; taskIds?:string[] }
  userState?: { mood: string }
}

export function initialSession(): AgentSession {
  return { conversationSummary: '', currentIntent: [], activeGoals: [], knownFacts: [], assumptions: [], missingCriticalInfo: [], askedQuestions: [] }
}

export function storeProposal(proposal: Proposal, revision: number): StoredProposal {
  const { companion, ...state } = proposal.state
  const { dialogue, chat, ...record } = companion ?? { dialogue: undefined, chat: [] }
  return {
    ...proposal, revision, format:1,
    state: { ...state, revision, companion: companion ? { ...record, chat: [] } as typeof companion : undefined }
  }
}

export function readyProposal(state?: State): Proposal | undefined {
  const draft = state?.companion?.dialogue?.pendingProposal
  if (!state || !draft || draft.revision !== state.revision) return
  return { ...draft, state: { ...draft.state, companion: draft.state.companion && {
    ...draft.state.companion, chat: state.companion!.chat
  } } }
}

