export type Lang = 'en' | 'ta'
export type Text = { en: string; ta: string }

export type Question = {
  id: string
  type: 'choice' | 'number' | 'select'
  text: string
  options: { value: string; label: string }[] | null
  show_if: Record<string, string[]> | null
  min: number | null
  max: number | null
  /** Other wording by an earlier answer: {fact: {value: text}}, as the server words it (contracts/content.py). */
  text_by?: Record<string, Record<string, string>> | null
}
export type Content = { ui: Record<string, string>; questions: Question[] }

export type Outcome = 'potentially_eligible' | 'needs_more_information' | 'appears_ineligible'
export type Source = { id: string; title: string; url: string; source_date: string | null; checked_on: string }
export type Note = { id: string; text: Text; source: string | null }
export type Documents = { confirmed: boolean; note: Text | null; items: { id: string; text: Text; how: Text | null }[] }
export type Result = {
  scheme_id: string
  name: Text
  outcome: Outcome
  reviewed: boolean
  amounts: Text[]
  conditions: { id: string; text: Text; status: 'met' | 'not_met' | 'unknown' | 'needs_check'; source: string }[]
  checks: Note[]
  conflicts: Note[]
  documents: Documents
  apply: { text: Text; service_code: string | null; charge_rupees: number | null }
  sources: Source[]
}

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  if (!response.ok) throw new Error(`${url} returned ${response.status}`)
  return response.json()
}

export const getContent = (lang: Lang) => json<Content>(`/api/content/${lang}`)

export const getHealth = () => json<{ voice_ready: boolean }>('/api/health')

export type Passage = { text: string; title: string; url: string; source_date: string | null }
export type Reply = {
  kind: 'benefits' | 'schemes' | 'passages' | 'followup_unknown' | 'greeting' | 'outside'
  text: string
  speech: string
  results: Result[]
  passages: Passage[]
  /** The topic, sent back with the next message so "what documents do I need?" has a subject. */
  about: string | null
}

export type FormSummary = { form_id: string; title: Text; start_url: string; demo: boolean; agent: boolean }

export const getForms = (schemeId: string) => json<FormSummary[]>(`/api/forms?scheme_id=${encodeURIComponent(schemeId)}`)

/** Confirmed answers go to the server in the body and come back as a one-time link for the application page. */
export const startHandoff = (formId: string, lang: Lang, facts: Record<string, string | number>) =>
  json<{ url: string }>('/api/handoff', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ form_id: formId, lang, facts }),
  }).then((body) => body.url)

export type FillField = {
  key: string
  find: { selector: string | null; labels: string[] }
  mode: 'fill' | 'check' | 'attach' | 'user' | 'next' | 'submit'
  kind: string | null
  format: string | null
  source: string | null
  /** Known from the confirmed details. Never set for boxes the person fills themselves. */
  value: string | null
  aliases: Record<string, string[]> | null
  page: string
  optional: boolean
  reloads: boolean
  /** Read back (spelt out, digit by digit) and filled only after a yes. */
  confirm: boolean
  frame: string | null
  label: Text | null
  ask: Text | null
  say: Text | null
  help: Text | null
}
export type FillPlan = {
  form_id: string
  title: Text
  demo: boolean
  start_url: string
  pages: string[]
  finish_page: string
  fields: FillField[]
}

/** The form's fields in order, with the values already known from the confirmed details. */
export const getFillPlan = (formId: string, facts: Record<string, string | number>, name?: string | null) =>
  json<FillPlan>(`/api/forms/${encodeURIComponent(formId)}/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ facts, name: name ?? null }),
  })

export type Understood = { intent: 'yes' | 'no' | 'value' | 'done' | 'repeat' | 'skip' | 'stop' | 'back' | 'help' | 'unclear'; value: string | null; problem: string | null }

/** Turns words into a value (digits, a date, an option). It never judges whether a value is acceptable. */
export const understandReply = (
  field: { key: string; kind: string | null; label: string; options: string[]; aliases: Record<string, string[]> | null },
  expecting: 'value' | 'confirm' | 'done',
  utterance: string,
  lang: Lang,
) =>
  json<Understood>('/api/forms/understand', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ field, expecting, utterance, lang }),
  })

/** The person's answer read back before it is filled. The server words it, so it may be spoken; `value` is what to fill. */
export const readBack = (formId: string, key: string, value: string, lang: Lang) =>
  json<{ text: string; value: string }>(`/api/forms/${encodeURIComponent(formId)}/readback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, value, lang }),
  })

/** A name in Tamil letters written in English letters, for a form's English-letter name box. */
export const toEnglish = (formId: string, key: string, text: string, lang: Lang) =>
  json<{ text: string }>(`/api/forms/${encodeURIComponent(formId)}/english`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, text, lang }),
  })

/** A scheme as the screen may show it before anything is confirmed: no rules, so it cannot judge. */
export type SchemeInfo = { id: string; name: Text; reviewed: boolean; facts: string[]; sources: Source[] }

export const getSchemes = () => json<SchemeInfo[]>('/api/schemes')
