import type { Lang, Reply, Result } from './api'

/** What the browser keeps between turns. The server checks it each time and stores none of it. */
export type AgentState = {
  stage: 'name' | 'idle' | 'which' | 'asking' | 'confirm' | 'results'
  checking: string[]
  /** The name the person gave; kept here only, sent back each turn. */
  name?: string | null
  facts: Record<string, string | number | null>
  skipped: string[]
  answered: string[]
  asking: string | null
  about: string | null
  offered: boolean
}

export type AgentInput = {
  type: 'start' | 'message' | 'answer' | 'check' | 'choose' | 'find' | 'confirm' | 'change' | 'back' | 'stop' | 'check_others'
  text?: string | null
  spoken?: boolean
  question_id?: string | null
  value?: string | null
  schemes?: string[]
}

export type First = { key: string; scheme_ids: string[]; title: string; reasons: string[]; check: string; note: string | null }

export type AgentTurn = {
  state: AgentState
  messages: { text: string; sub: string | null; badge: string | null }[]
  quick: { label: string; input: AgentInput }[]
  reply: Reply | null
  results: Result[] | null
  first: First | null
  facts: Record<string, string | number>
  speech: string[]
  /** The person asked to fill an application: the schemes it could be for, best first. */
  fill: string[]
}

/** The state and what was said go in the body, so nothing personal appears in an address or a log. */
export async function agentTurn(lang: Lang, state: AgentState | null, input: AgentInput, consent: boolean): Promise<AgentTurn> {
  const response = await fetch('/api/agent/turn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lang, state, input, consent }),
  })
  if (!response.ok) throw new Error(`/api/agent/turn returned ${response.status}`)
  return response.json()
}
