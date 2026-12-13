import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { getFillPlan, type Content, type FillPlan, type FormSummary, type Lang } from '../api'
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
  /** The name the person gave, to fill a name box. */
  name: string | null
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

type Phase = 'starting' | 'running' | 'ended'

/**
 * Filling an application with the agent: opens the real form in the dock and fills it while
 * talking in the same conversation. Choosing the application is the yes, so filling starts at once.
 */
export default function FillSession({ ui, lang, form, facts, name, history, renderMic, say, heard, host, onResults, onShowForm, onClose }: Props) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [phase, setPhase] = useState<Phase>('starting')
  const [plan, setPlan] = useState<FillPlan | null>(null)
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [status, setStatus] = useState('')
  const frame = useRef<HTMLIFrameElement | null>(null)
  const resolver = useRef<((answer: Answer) => void) | null>(null)
  const abort = useRef(new AbortController())

  const add = useCallback((...more: Turn[]) => setTurns((earlier) => [...earlier, ...more]), [])

  // Choosing this application is the yes: filling starts at once, and the opening is read aloud.
  useEffect(() => {
    add({ from: 'urimai', text: ui.fill_opening })
    say([ui.fill_opening])
    getFillPlan(form.form_id, facts, name)
      .then(setPlan)
      .catch(() => {
        add({ from: 'urimai', text: ui.fill_error_plan })
        setPhase('ended')
      })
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
  if (phase === 'ended') {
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
          typing ? renderMic(prompt.text, ui.fill_typed_answer, (text, spoken) => reply({ kind: 'text', text }, text, spoken)) : undefined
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
