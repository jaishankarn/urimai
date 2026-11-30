import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { getFillPlan, understandReply, type Content, type FillPlan, type FormSummary, type Lang } from '../api'
import Chat, { Bot, type Turn } from '../journey/Chat'
import { chip, pill, primary } from '../journey/ui'
import type { Part } from '../voice'
import { runFill, type Answer, type Prompt } from './agent'
import FormPanel from './FormPanel'
import { FrameDriver } from './frame'

type Props = {
  ui: Content['ui']
  lang: Lang
  form: FormSummary
  facts: Record<string, string | number>
  /** The conversation so far, kept above the form-filling. */
  history: Turn[]
  /** The microphone and typing box, with the person's voice choice. Anything said or typed comes back through `onSaid`. */
  renderMic: (key: string, hint: string, onSaid: (text: string, spoken: boolean) => void) => ReactNode
  /** Says fixed lines aloud, if the person has been talking. */
  say: (parts: Part[]) => void
  /** Tells the conversation the person spoke, so replies are read aloud from now on. */
  heard: () => void
  /** Where the form is shown: a place on the right side of the page. */
  host: HTMLElement | null
  /** Shows the results again in that place; the form stays loaded. */
  onResults: () => void
  /** On a phone the form is on another tab: goes to it. */
  onShowForm: () => void
  onClose: () => void
}

type Phase = 'consent' | 'starting' | 'running' | 'ended'

/**
 * Filling an application with the agent: asks first, then opens the real form in the dock and fills it while
 * talking in the same conversation. Nothing happens in the form until the person agrees.
 */
export default function FillSession({ ui, lang, form, facts, history, renderMic, say, heard, host, onResults, onShowForm, onClose }: Props) {
  const [turns, setTurns] = useState<Turn[]>([{ from: 'urimai', text: ui.fill_consent }])
  const [phase, setPhase] = useState<Phase>('consent')
  const [plan, setPlan] = useState<FillPlan | null>(null)
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [status, setStatus] = useState('')
  const frame = useRef<HTMLIFrameElement | null>(null)
  const resolver = useRef<((answer: Answer) => void) | null>(null)
  const abort = useRef(new AbortController())

  const add = useCallback((...more: Turn[]) => setTurns((earlier) => [...earlier, ...more]), [])

  // The question about starting is read aloud to someone who has been talking.
  useEffect(() => {
    say([ui.fill_consent])
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // A new one each time this is set up: in development React sets up, cleans up and sets up again, and a
  // cancelled controller would stop the filling before it began.
  useEffect(() => {
    const stop = new AbortController()
    abort.current = stop
    return () => stop.abort()
  }, [])

  function reply(answer: Answer, shown: string, spoken = false) {
    if (spoken) heard()
    add({ from: 'me', text: shown, spoken })
    setPrompt(null)
    resolver.current?.(answer)
    resolver.current = null
  }

  async function agree(said?: string, spoken = false) {
    add({ from: 'me', text: said ?? ui.fill_consent_yes, spoken }, { from: 'urimai', text: ui.fill_opening })
    say([ui.fill_opening])
    setPhase('starting')
    try {
      setPlan(await getFillPlan(form.form_id, facts))
    } catch {
      add({ from: 'urimai', text: ui.fill_error_plan })
      setPhase('ended')
    }
  }

  function decline() {
    add({ from: 'me', text: ui.fill_consent_no })
    onClose()
  }

  /** "Yes" or "no" to starting, said or typed. Anything else asks again; the buttons stay. */
  async function consentSaid(text: string, spoken: boolean) {
    if (spoken) heard()
    let intent = ''
    try {
      intent = (await understandReply({ key: 'agree', kind: null, label: '', options: [], aliases: null }, 'done', text, lang)).intent
    } catch {
      intent = ''
    }
    if (intent === 'done' || intent === 'yes') return agree(text, spoken)
    if (intent === 'no' || intent === 'stop') {
      add({ from: 'me', text, spoken })
      return onClose()
    }
    add({ from: 'me', text, spoken }, { from: 'urimai', text: ui.fill_consent_again })
    say([ui.fill_consent_again])
  }

  // Once the form is on screen, hand it to the agent.
  const ready = Boolean(plan && host)
  useEffect(() => {
    if (!plan || !host || !frame.current) return
    const driver = new FrameDriver(frame.current)
    setPhase('running')
    const signal = abort.current.signal
    runFill(plan, lang, ui, driver, {
      say: (text, badge, speak) => {
        add({ from: 'urimai', text, badge })
        if (speak) say([typeof speak === 'string' ? { text: speak, shows: text } : text])
      },
      ask: (next) =>
        new Promise<Answer>((resolve) => {
          if (next.text) {
            add({ from: 'urimai', text: next.text })
            // Some steps are spoken in other words than shown (they name what the person typed or attaches).
            say([next.speech ? { text: next.speech, shows: next.text } : next.text])
          }
          setStatus('')
          resolver.current = resolve
          setPrompt(next)
        }),
      release: () => {
        resolver.current = null
        setPrompt(null)
      },
      status: setStatus,
    }, signal)
      .catch(() => add({ from: 'urimai', text: ui.error_check }))
      .finally(() => {
        if (signal.aborted) return
        setPrompt(null)
        setStatus('')
        setPhase('ended')
      })
    return () => driver.dispose()
  }, [ready]) // eslint-disable-line react-hooks/exhaustive-deps

  const stop = (
    <button type="button" className={chip} onClick={() => reply({ kind: 'stop' }, ui.fill_stop)}>
      {ui.fill_stop}
    </button>
  )

  let replies = null
  if (phase === 'consent') {
    replies = (
      <>
        <button type="button" className={primary} onClick={() => agree()} data-fill="agree">
          {ui.fill_consent_yes}
        </button>
        <button type="button" className={chip} onClick={decline}>
          {ui.fill_consent_no}
        </button>
      </>
    )
  } else if (phase === 'ended') {
    replies = (
      <button type="button" className={chip} onClick={onClose}>
        {ui.back_to_results}
      </button>
    )
  } else if (prompt?.yours) {
    replies = (
      <>
        <button type="button" className={primary} data-fill="done" onClick={() => reply({ kind: 'done' }, ui.fill_done)}>
          {ui.fill_done}
        </button>
        {stop}
      </>
    )
  } else if (prompt?.hold) {
    replies = stop
  } else if (prompt) {
    replies = (
      <>
        {prompt.choices?.map((choice) => (
          <button key={choice.value} type="button" className={pill} onClick={() => reply({ kind: 'choice', value: choice.value }, choice.label)}>
            {choice.label}
          </button>
        ))}
        {prompt.skippable && (
          <button type="button" className={chip} onClick={() => reply({ kind: 'skip' }, ui.fill_skip)}>
            {ui.fill_skip}
          </button>
        )}
        {stop}
      </>
    )
  }

  const typing = phase === 'running' && prompt && !prompt.yours && !prompt.hold

  return (
    <>
      <Chat
        log={[...history, ...turns]}
        subLang={lang === 'en' ? 'ta' : 'en'}
        at={`fill-${turns.length}`}
        replies={
          replies ? (
            <>
              {replies}
              {phase === 'running' && (
                <button type="button" lang="en" className={`${chip} min-[861px]:hidden`} onClick={onShowForm}>
                  Show the form
                </button>
              )}
            </>
          ) : undefined
        }
        mic={
          phase === 'consent' ? (
            renderMic('fill-consent', ui.fill_typed_answer, (text, spoken) => void consentSaid(text, spoken))
          ) : typing ? (
            renderMic(prompt.text, ui.fill_typed_answer, (text, spoken) => reply({ kind: 'text', text }, text, spoken))
          ) : undefined
        }
      >
        {phase === 'running' && !prompt && status && (
          <Bot>
            <span role="status">{status}</span>
          </Bot>
        )}
      </Chat>
      {plan && host && (
        <FormPanel
          ref={frame}
          ui={ui}
          title={plan.title[lang]}
          src={`${plan.start_url}?embed=1`}
          status={status}
          host={host}
          onResults={onResults}
          onClose={() => {
            abort.current.abort()
            onClose()
          }}
        />
      )}
    </>
  )
}
