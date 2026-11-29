import type { Lang } from './api'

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
/** True while Urimai is fetching or playing speech. */
export const isTalking = () => talking
/** Called each time Urimai finishes saying something (not when it was cut short). */
export function onQuiet(listener: () => void) {
  quietListeners.add(listener)
  return () => void quietListeners.delete(listener)
}

/** Stop talking, for example before recording so the microphone does not hear Urimai. */
export function hush() {
  turn++
  talking = false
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

/** Speak saved lines one after another. Silently gives up if voice fails: the same text is on screen. */
export async function say(parts: string[], lang: Lang): Promise<void> {
  hush()
  const mine = turn
  talking = true
  try {
    // Ask for every part at once, so there is no long silence between them.
    const prepared = parts.map((text) => speech(text, lang))
    for (const next of prepared) {
      const audio = await next
      if (!audio || mine !== turn) return
      const url = URL.createObjectURL(audio)
      await new Promise<void>((done) => {
        player.onended = player.onerror = player.onpause = () => done()
        player.src = url
        player.play().catch(() => done())
      })
      URL.revokeObjectURL(url)
      if (mine !== turn) return
    }
  } finally {
    // Only the latest call speaks for "finished": an earlier one was cut short by it.
    if (mine === turn) {
      talking = false
      quietListeners.forEach((l) => l())
    }
  }
}

// ---- recording ----
const LONGEST_MS = 28_000 // speech to text accepts at most 30 seconds
/** Hands-free: how long a pause ends what the person is saying, and how long to wait for them to start. */
const PAUSE_MS = 1400
const WAIT_MS = 9000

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
  const timer = window.setTimeout(stop, LONGEST_MS)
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
 * start, calls `nothing`. The level that counts as speech is set from the room's own noise in the first moment.
 * Returns a function that stops watching.
 */
function listenForPause(stream: MediaStream, done: () => void, nothing: () => void): () => void {
  const context = new AudioContext()
  const analyser = context.createAnalyser()
  analyser.fftSize = 1024
  context.createMediaStreamSource(stream).connect(analyser)
  const samples = new Float32Array(analyser.fftSize)
  const began = performance.now()
  let floor = 0
  let measured = 0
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
    if (now - began < 300) {
      floor = (floor * measured + level) / ++measured
      return
    }
    const speaking = level > Math.max(0.02, floor * 3)
    if (speaking) {
      loudFrames++
      lastLoud = now
    }
    const spoke = loudFrames >= 4 // a few frames, so a click or a cough alone does not count
    if (spoke && now - lastLoud > PAUSE_MS) finish(done)
    else if (!spoke && now - began > WAIT_MS) finish(nothing)
  }, 60)
  return () => finish(() => {})
}
