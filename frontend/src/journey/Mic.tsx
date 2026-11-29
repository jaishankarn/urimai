import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Content, Lang } from '../api'
import { hush, isHandsFree, isTalking, onHandsFree, onQuiet, onTalking, record, setHandsFree, transcribe, type Recording } from '../voice'
import Icon from './icons'
import { field } from './ui'

type Props = {
  ui: Content['ui']
  /** The screen text in the other language, shown beside the main button's words. */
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
}

/**
 * Tap to speak, tap to stop. Typing always works too. Give it a new key for each step.
 * Hands-free: the microphone opens by itself once Urimai has finished speaking, and a pause sends what was said.
 */
export default function Mic({ ui, otherUi, lang, busy, voice = true, hint = ui.type_instead, typing = true, onSaid }: Props) {
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'hearing'>('idle')
  const [problem, setProblem] = useState('')
  const [typed, setTyped] = useState('')
  const recording = useRef<Recording | null>(null)
  const [free, setFree] = useState(isHandsFree())
  // Hands-free waits after hearing nothing (or after a problem), so it does not open the microphone again and
  // again. A tap, or switching hands-free on again, starts it.
  const [resting, setResting] = useState(false)
  const [urimaiTalking, setUrimaiTalking] = useState(isTalking())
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

  useEffect(() => onTalking(setUrimaiTalking), [])

  useEffect(() => onHandsFree((on) => {
    setFree(on)
    setResting(false)
  }), [])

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
    listen()
  }

  async function listen() {
    if (starting.current || recording.current) return
    starting.current = true
    setState('starting')
    hush()
    setProblem('')
    try {
      const started = await record(async (audio) => {
        recording.current = null
        if (!alive.current) return // left this step: nothing is sent
        setState('hearing')
        try {
          const heard = await transcribe(audio, lang)
          if (!alive.current) return
          if (heard.text) onSaid(heard.text, true, heard.lang)
          else setProblem(ui.not_caught)
        } catch {
          if (alive.current) {
            setProblem(ui.voice_down)
            setResting(true)
          }
        } finally {
          if (alive.current) setState('idle')
        }
      }, {
        auto: isHandsFree(),
        onNothing: () => {
          recording.current = null
          if (!alive.current) return
          setState('idle')
          setResting(true)
        },
      })
      if (!alive.current) return started.cancel()
      recording.current = started
      setState('recording')
    } catch {
      setState('idle')
      setProblem(ui.mic_blocked)
      setResting(true)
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
  // Hands-free never asks for a tap while it is about to listen by itself: it says what it is doing instead.
  const waitingToListen = free && !resting && !working && state === 'idle'
  const key = state === 'recording'
    ? (free ? 'mic_stop_free' : 'mic_stop')
    : working ? 'thinking' : waitingToListen ? (urimaiTalking ? 'hands_free_speaking' : 'hands_free_ready') : 'mic_start'

  return (
    <div className="flex w-full flex-col gap-2">
      <p role="status" className="text-center font-semibold text-danger empty:hidden">
        {state === 'recording' ? (free ? ui.listening_free : ui.listening) : ''}
      </p>
      {voice && free && resting && state === 'idle' && !problem && (
        <p className="text-center text-muted">{ui.hands_free_waiting}</p>
      )}
      {problem && (
        <p role="alert" className="text-center text-danger">
          {problem}
        </p>
      )}
      {voice && <button
        type="button"
        onClick={tap}
        disabled={working || (waitingToListen && urimaiTalking)}
        aria-label={ui[key]}
        aria-pressed={state === 'recording'}
        className="flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl border border-fill-edge bg-fill px-4 py-2 font-semibold text-on-fill shadow-soft hover:brightness-110 disabled:border-line disabled:bg-line disabled:text-muted aria-pressed:animate-pulse aria-pressed:border-red-700 aria-pressed:bg-red-700 aria-pressed:text-white"
      >
        <Icon name={state === 'recording' ? 'stop' : 'mic'} />
        <span>
          {ui[key]} · {otherUi[key]}
        </span>
      </button>}
      {voice && (
        <button
          type="button"
          role="switch"
          aria-checked={free}
          onClick={() => setHandsFree(!free)}
          className="flex min-h-12 w-full items-center gap-3 rounded-2xl border border-divide bg-surface px-3 text-left font-semibold"
        >
          <span aria-hidden="true" className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${free ? 'bg-fill' : 'bg-line'}`}>
            <span className={`absolute top-0.5 size-5 rounded-full bg-surface shadow transition-all ${free ? 'left-[22px]' : 'left-0.5'}`} />
          </span>
          <span className="min-w-0">
            {ui.hands_free} · <span lang={lang === 'en' ? 'ta' : 'en'}>{otherUi.hands_free}</span>
            <span className="block text-[0.875rem] font-normal text-muted">{ui.hands_free_hint}</span>
          </span>
        </button>
      )}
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
