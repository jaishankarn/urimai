import type { Lang } from './api'
import { follow } from './speaking'

/** What was said, and the language it was said in (which can differ from the page's). */
export async function transcribe(audio: Blob, lang: Lang): Promise<{ text: string; lang: Lang }> {
  const response = await fetch(`/api/voice/stt?lang=${lang}`, { method: 'POST', headers: { 'Content-Type': audio.type }, body: audio })
  if (!response.ok) throw new Error(`speech to text returned ${response.status}`)
  const heard = await response.json()
  return { text: heard.text, lang: heard.lang === 'ta' || heard.lang === 'en' ? heard.lang : lang }
}

// ---- hands-free ----
// On: after Urimai finishes speaking, the microphone opens by itself, and a pause in speech ends the recording.
// Kept for the visit (not stored), shared by every microphone on the page.
let handsFree = false
const handsFreeListeners = new Set<(on: boolean) => void>()
export const isHandsFree = () => handsFree
export function setHandsFree(on: boolean) {
  handsFree = on
  handsFreeListeners.forEach((l) => l(on))
}
export function onHandsFree(listener: (on: boolean) => void) {
  handsFreeListeners.add(listener)
  return () => void handsFreeListeners.delete(listener)
}

// ---- speaking ----
const player = new Audio()
let turn = 0
let talking = false
const quietListeners = new Set<() => void>()
const talkListeners = new Set<(on: boolean) => void>()
/** True while Urimai is fetching or playing speech. */
export const isTalking = () => talking
function setTalking(on: boolean) {
  if (talking === on) return
  talking = on
  talkListeners.forEach((l) => l(on))
}
/** Called whenever Urimai starts or stops speaking, for showing it on screen. */
export function onTalking(listener: (on: boolean) => void) {
  talkListeners.add(listener)
  return () => void talkListeners.delete(listener)
}
/** Called each time Urimai finishes saying something (not when it was cut short). */
export function onQuiet(listener: () => void) {
  quietListeners.add(listener)
  return () => void quietListeners.delete(listener)
}

/** Stop talking, for example before recording so the microphone does not hear Urimai. */
export function hush() {
  turn++
  setTalking(false)
  player.pause()
}

async function speech(text: string, lang: Lang): Promise<Blob | null> {
  try {
    const response = await fetch('/api/voice/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang, text }),
    })
    return response.ok ? await response.blob() : null
  } catch {
    return null
  }
}

/** A line to say. Give `shows` when the message on screen is worded differently from what is spoken. */
export type Part = string | { text: string; shows: string }

/** Speak saved lines one after another. Silently gives up if voice fails: the same text is on screen. */
export async function say(parts: Part[], lang: Lang): Promise<void> {
  hush()
  const mine = turn
  setTalking(true)
  try {
    const lines = parts.map((part) => (typeof part === 'string' ? { text: part, shows: part } : part))
    // Ask for every part at once, so there is no long silence between them.
    const prepared = lines.map((line) => speech(line.text, lang))
    for (const [index, next] of prepared.entries()) {
      const audio = await next
      if (!audio || mine !== turn) return
      const url = URL.createObjectURL(audio)
      let unfollow = () => {}
      await new Promise<void>((done) => {
        player.onended = player.onerror = player.onpause = () => done()
        player.src = url
        // After the new sound is set, so the last clip's position is never read as this one's.
        unfollow = follow(player, lines[index].shows, lines[index].shows === lines[index].text)
        player.play().catch(() => done())
      })
      unfollow()
      URL.revokeObjectURL(url)
      if (mine !== turn) return
    }
  } finally {
    // Only the latest call speaks for "finished": an earlier one was cut short by it.
    if (mine === turn) {
      setTalking(false)
      quietListeners.forEach((l) => l())
    }
  }
}

// ---- recording ----
const LONGEST_MS = 28_000 // speech to text accepts at most 30 seconds
/** Hands-free: how long a pause ends what the person is saying, and how long to wait for them to start. */
const PAUSE_MS = 900
const WAIT_MS = 12_000
/** Hands-free: one answer is short; a long recording is sent rather than left running. */
const LONGEST_FREE_MS = 15_000

export type Recording = { stop: () => void; cancel: () => void }
type Options = {
  /** Ends the recording by itself after the person stops talking. */
  auto?: boolean
  /** Hands-free only: nothing was said in time. The recording is thrown away and nothing is sent. */
  onNothing?: () => void
}

/** Starts recording. Call stop() to finish; onDone then receives the audio. cancel() throws it away. */
export async function record(onDone: (audio: Blob) => void, options: Options = {}): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  const recorder = new MediaRecorder(stream)
  const chunks: Blob[] = []
  let keep = true
  let watch: (() => void) | null = null
  const stop = () => recorder.state !== 'inactive' && recorder.stop()
  const cancel = () => {
    keep = false
    stop()
  }
  const timer = window.setTimeout(stop, options.auto ? LONGEST_FREE_MS : LONGEST_MS)
  recorder.ondataavailable = (event) => chunks.push(event.data)
  recorder.onstop = () => {
    window.clearTimeout(timer)
    watch?.()
    stream.getTracks().forEach((track) => track.stop())
    if (keep) onDone(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }))
  }
  recorder.start()
  if (options.auto) {
    watch = listenForPause(stream, stop, () => {
      cancel()
      options.onNothing?.()
    })
  }
  return { stop, cancel }
}

/**
 * Watches the loudness of the microphone: once the person has spoken and then paused, calls `done`; if they never
 * start, calls `nothing`. Returns a function that stops watching.
 *
 * The room's noise is followed all the time as the quietest recent level (it falls at once and rises slowly), not
 * measured once at the start: someone who answers the moment the microphone opens would otherwise be taken for
 * the noise, and then neither their speech nor its end would be noticed. Speech is a level well above that noise;
 * the end of speech is the level falling back near it, which is a lower bar than the start (hysteresis), so the
 * quiet trailing sounds of a word do not hold the recording open.
 */
function listenForPause(stream: MediaStream, done: () => void, nothing: () => void): () => void {
  const context = new AudioContext()
  // Opened without a tap (hands-free), a browser may start it paused; it would then hear only silence.
  context.resume().catch(() => {})
  const analyser = context.createAnalyser()
  analyser.fftSize = 1024
  context.createMediaStreamSource(stream).connect(analyser)
  const samples = new Float32Array(analyser.fftSize)
  const began = performance.now()
  let floor = Number.POSITIVE_INFINITY
  let loudFrames = 0
  let lastLoud = 0
  let over = false
  const finish = (then: () => void) => {
    if (over) return
    over = true
    window.clearInterval(timer)
    context.close().catch(() => {})
    then()
  }
  // An interval, not animation frames: those stop when the tab is in the background.
  const timer = window.setInterval(() => {
    analyser.getFloatTimeDomainData(samples)
    let sum = 0
    for (const s of samples) sum += s * s
    const level = Math.sqrt(sum / samples.length)
    const now = performance.now()
    floor = level < floor ? level : floor + (level - floor) * 0.01
    const loud = level > Math.max(0.015, floor * 2.5)
    const quiet = level < Math.max(0.01, floor * 1.8)
    if (loud) {
      loudFrames++
      lastLoud = now
    } else if (!quiet && loudFrames > 0) {
      lastLoud = now // between the two bars: still in a word, not yet a pause
    }
    const spoke = loudFrames >= 3 // a few frames (about 0.2 s), so a click or a cough alone does not count
    if (spoke && now - lastLoud > PAUSE_MS) finish(done)
    else if (!spoke && now - began > WAIT_MS) finish(nothing)
  }, 50)
  return () => finish(() => {})
}
