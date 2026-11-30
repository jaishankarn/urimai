import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import type { Content, Lang } from '../api'
import { handsFree, hush, isTalking, onQuiet, onVoicePhase, record, transcribe, voicePhase, type Recording } from '../voice'
import Icon from './icons'
import { field } from './ui'

type Props = {
  ui: Content['ui']
  /** The screen text in the other language, shown under the main button's words. */
  otherUi: Content['ui']
  lang: Lang
  busy: boolean
  /** False when there is no Sarvam key, or the person has not agreed to use voice. Typing still works. */
  voice?: boolean
  /** The words in the empty typing box. */
  hint?: string
  /** False when the step has its own box to type in, so that there are never two. */
  typing?: boolean
  /** What the person said or typed. `spoken` is false for typing; `heard` is the language it was spoken in. */
  onSaid: (text: string, spoken: boolean, heard?: Lang) => void
  /** Start paused on "Tap to speak" instead of listening by itself (back from a finished form: nothing is asked). */
  rest?: boolean
}

type Problem = 'not_caught' | 'voice_down' | 'mic_blocked'

/**
 * Tap to speak, tap to stop. Typing always works too. Give it a new key for each step.
 * Hands-free: the microphone opens by itself once Urimai has finished speaking, and a pause sends what was said.
 * Everything the microphone has to say is inside one button that never changes size, so nothing around it moves.
 */
export default function Mic({ ui, otherUi, lang, busy, voice = true, hint = ui.type_instead, typing = true, onSaid, rest = false }: Props) {
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'hearing'>('idle')
  const [problem, setProblem] = useState<Problem | null>(null)
  const [typed, setTyped] = useState('')
  const recording = useRef<Recording | null>(null)
  const free = useSyncExternalStore(handsFree.on, handsFree.get)
  const speech = useSyncExternalStore(onVoicePhase, voicePhase)
  // Hands-free waits after hearing nothing (or after a problem), so it does not open the microphone again and
  // again. A tap, or switching hands-free on again, starts it. 'tap' is a plain pause, with nothing gone wrong.
  const [resting, setResting] = useState<false | 'nothing' | 'tap'>(rest ? 'tap' : false)
  // Speech that came back as no words. One more try by itself, then it waits for a tap instead of looping.
  const misses = useRef(0)
  const bars = useRef<HTMLSpanElement>(null)
  const alive = useRef(true)
  // Set before waiting for the microphone, so a second tap cannot start a second, hidden recording.
  const starting = useRef(false)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      recording.current?.cancel()
    }
  }, [])

  useEffect(() => handsFree.on(() => setResting(false)), [])
  const pause = () => setResting('nothing')

  // Hands-free: listen once Urimai is quiet. A short wait first, so the end of its voice is not recorded.
  useEffect(() => {
    if (!voice || !free || resting || busy || state !== 'idle') return
    let timer = 0
    const go = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (alive.current && !isTalking()) listen()
      }, 350)
    }
    if (!isTalking()) go()
    const off = onQuiet(go)
    return () => {
      off()
      window.clearTimeout(timer)
    }
  }, [voice, free, resting, busy, state]) // eslint-disable-line react-hooks/exhaustive-deps

  function tap() {
    if (state === 'recording') return recording.current?.stop()
    setResting(false)
    misses.current = 0
    listen() // while Urimai is speaking, this stops it and listens
  }

  async function listen() {
    if (starting.current || recording.current) return
    starting.current = true
    setState('starting')
    hush()
    setProblem(null)
    try {
      const started = await record(async (audio) => {
        recording.current = null
        if (!alive.current) return // left this step: nothing is sent
        setState('hearing')
        try {
          const heard = await transcribe(audio, lang)
          if (!alive.current) return
          if (heard.text) {
            misses.current = 0
            onSaid(heard.text, true, heard.lang)
          } else {
            setProblem('not_caught')
            if (++misses.current >= 2) pause()
          }
        } catch {
          if (alive.current) {
            setProblem('voice_down')
            pause()
          }
        } finally {
          if (alive.current) setState('idle')
        }
      }, {
        auto: handsFree.get(),
        onNothing: () => {
          recording.current = null
          if (!alive.current) return
          setState('idle')
          pause()
        },
        onLevel: (level) => bars.current?.style.setProperty('--level', level.toFixed(2)),
      })
      if (!alive.current) return started.cancel()
      recording.current = started
      setState('recording')
    } catch {
      setState('idle')
      setProblem('mic_blocked')
      pause()
    } finally {
      starting.current = false
    }
  }

  function send(event: FormEvent) {
    event.preventDefault()
    if (!typed.trim()) return
    hush()
    onSaid(typed.trim(), false)
    setTyped('')
  }

  const working = busy || state === 'hearing' || state === 'starting'
  // What the one button shows: a name for it, and the line it says.
  const [view, key] =
    state === 'recording' ? ['listening', free ? 'mic_stop_free' : 'mic_stop']
    : state === 'hearing' || busy ? ['thinking', 'thinking']
    : state === 'starting' ? ['starting', 'hands_free_ready']
    : speech === 'preparing' ? ['preparing', 'voice_preparing']
    : speech === 'speaking' ? ['speaking', 'voice_speaking']
    : problem ? ['problem', problem]
    : resting === 'tap' ? ['ready', 'mic_start']
    : free && resting ? ['nothing', 'hands_free_waiting']
    // Hands-free never asks for a tap while it is about to listen by itself.
    : free ? ['starting', 'hands_free_ready']
    : ['ready', 'mic_start']
  // A longer message is shown once, in the page's language, so that it fits.
  const long = view === 'problem' || view === 'nothing'

  return (
    <div className="flex w-full flex-col gap-2">
      {voice && (
        <button type="button" onClick={tap} disabled={working} aria-label={ui[key]} data-mic data-state={view} className="mic-button">
          {view === 'listening' ? (
            <span ref={bars} aria-hidden="true" className="mic-bars"><b /><b /><b /><b /><b /></span>
          ) : (
            <Icon name={view === 'speaking' ? 'sound' : view === 'problem' ? 'alert' : 'mic'} />
          )}
          <span className="min-w-0">
            <span className={long ? 'mic-long' : 'mic-line'}>{ui[key]}</span>
            {!long && <span lang={lang === 'en' ? 'ta' : 'en'} className="mic-other">{otherUi[key]}</span>}
          </span>
        </button>
      )}
      {voice && <p role="status" className="sr-only">{ui[key]}</p>}
      {typing && <form onSubmit={send} className="flex w-full gap-2">
        <input
          aria-label={hint}
          placeholder={hint}
          value={typed}
          maxLength={1000}
          onChange={(event) => setTyped(event.target.value)}
          className={`${field} min-w-0 flex-1`}
        />
        <button
          type="submit"
          aria-label={ui.send}
          title={ui.send}
          disabled={!typed.trim() || working || state === 'recording'}
          className="grid size-12 shrink-0 place-items-center rounded-2xl border border-edge bg-surface text-brand disabled:opacity-50"
        >
          <Icon name="send" />
        </button>
      </form>}
    </div>
  )
}
