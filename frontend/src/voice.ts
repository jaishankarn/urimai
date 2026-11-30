import type { Lang } from './api'
import { follow, LEVEL_STEP_S, levelsOf } from './speaking'

/** What was said, and the language it was said in (which can differ from the page's). */
export async function transcribe(audio: Blob, lang: Lang): Promise<{ text: string; lang: Lang }> {
  writingDown.set(true)
  try {
    const response = await fetch(`/api/voice/stt?lang=${lang}`, { method: 'POST', headers: { 'Content-Type': audio.type }, body: audio })
    if (!response.ok) throw new Error(`speech to text returned ${response.status}`)
    const heard = await response.json()
    return { text: heard.text, lang: heard.lang === 'ta' || heard.lang === 'en' ? heard.lang : lang }
  } finally {
    writingDown.set(false)
  }
}

// ---- hands-free and mute ----
// Hands-free: after Urimai finishes speaking, the microphone opens by itself, and a pause in speech ends the
// recording. Muted: Urimai says nothing aloud. Both kept for the visit (not stored), shared by the whole page.
function setting(start: boolean) {
  let value = start
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set(on: boolean) {
      value = on
      listeners.forEach((l) => l())
    },
    on(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
export const handsFree = setting(true)
export const muted = setting(false)
/** On while what the person said is being turned into words, so the chat can hold their place at once. */
export const writingDown = setting(false)

// ---- speaking ----
const player = new Audio()
let turn = 0
/** `preparing`: the words are being turned into sound, which can take some seconds. `speaking`: sound is playing. */
export type Phase = 'quiet' | 'preparing' | 'speaking'
const phase = { value: 'quiet' as Phase, listeners: new Set<() => void>() }
export const voicePhase = () => phase.value
export function onVoicePhase(listener: () => void) {
  phase.listeners.add(listener)
  return () => void phase.listeners.delete(listener)
}
function setPhase(next: Phase) {
  if (phase.value === next) return
  phase.value = next
  phase.listeners.forEach((l) => l())
}
/** True while Urimai is fetching or playing speech. */
export const isTalking = () => phase.value !== 'quiet'

/**
 * How loud the voice is at this moment, from 0 to 1, or null while no sound is playing. The helper's mouth follows
 * this and nothing else, so it can never move without sound.
 */
const mouthListeners = new Set<(level: number | null) => void>()
export function onVoiceLevel(listener: (level: number | null) => void) {
  mouthListeners.add(listener)
  return () => void mouthListeners.delete(listener)
}
const setLevel = (level: number | null) => mouthListeners.forEach((l) => l(level))

function followMouth(levels: number[] | null): () => void {
  const timer = window.setInterval(() => {
    if (player.paused || player.ended || player.currentTime === 0) return setLevel(null)
    const at = Math.floor(player.currentTime / LEVEL_STEP_S)
    // A clip whose loudness could not be read still moves the mouth, evenly, while it plays.
    setLevel(levels ? (levels[Math.min(at, levels.length - 1)] ?? 0) : at % 4 < 2 ? 0.7 : 0.25)
  }, LEVEL_STEP_S * 1000)
  return () => {
    window.clearInterval(timer)
    setLevel(null)
  }
}

/** The clip's loudness, read from a copy: the sound itself is played as it always was. */
async function loudness(clip: Blob): Promise<number[] | null> {
  try {
    const sound = await new OfflineAudioContext(1, 1, 22050).decodeAudioData(await clip.arrayBuffer())
    return levelsOf(sound.getChannelData(0), sound.sampleRate)
  } catch {
    return null
  }
}

const quietListeners = new Set<() => void>()
/** Called each time Urimai finishes saying something (not when it was cut short). */
export function onQuiet(listener: () => void) {
  quietListeners.add(listener)
  return () => void quietListeners.delete(listener)
}

/** Stop talking, for example before recording so the microphone does not hear Urimai. */
export function hush() {
  turn++
  setPhase('quiet')
  player.pause()
  setLevel(null)
}

const SILENCE = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA=='

/**
 * Call inside a tap. Some browsers only let a page play sound that a tap started; a voice that is ready some seconds
 * later would be refused. Playing a moment of silence on the same player now allows it.
 */
export function unlockAudio() {
  player.onended = player.onerror = player.onpause = player.onplaying = null
  player.src = SILENCE
  player.play().catch(() => {})
}

/** Brings up the browser's own question about the microphone, then lets go of it. False if it was refused. */
export async function askMicrophone(): Promise<boolean> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    stream.getTracks().forEach((track) => track.stop())
    return true
  } catch {
    return false
  }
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
  // Muted: nothing is fetched or played, and whatever waits for Urimai to finish carries on.
  if (muted.get()) return quietListeners.forEach((l) => l())
  setPhase('preparing')
  try {
    const lines = parts.map((part) => (typeof part === 'string' ? { text: part, shows: part } : part))
    // Ask for every part at once, so there is no long silence between them.
    const prepared = lines.map(async (line) => {
      const clip = await speech(line.text, lang)
      return clip && { clip, levels: await loudness(clip) }
    })
    for (const [index, next] of prepared.entries()) {
      const ready = await next
      if (!ready || mine !== turn) return
      const url = URL.createObjectURL(ready.clip)
      let unfollow = () => {}
      let stopMouth = () => {}
      await new Promise<void>((done) => {
        player.onended = player.onerror = player.onpause = () => done()
        player.onplaying = () => mine === turn && setPhase('speaking')
        player.src = url
        // After the new sound is set, so the last clip's position is never read as this one's.
        unfollow = follow(player, lines[index].shows, lines[index].shows === lines[index].text)
        stopMouth = followMouth(ready.levels)
        player.play().catch(() => done())
      })
      player.onplaying = null
      unfollow()
      stopMouth()
      URL.revokeObjectURL(url)
      if (mine !== turn) return
    }
  } finally {
    // Only the latest call speaks for "finished": an earlier one was cut short by it.
    if (mine === turn) {
      setPhase('quiet')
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
  /** How loud the microphone is, from 0 to 1, a few times a second. */
  onLevel?: (level: number) => void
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
  if (options.auto || options.onLevel) {
    const nothing = () => {
      cancel()
      options.onNothing?.()
    }
    watch = listenForPause(stream, stop, nothing, Boolean(options.auto), options.onLevel)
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
function listenForPause(stream: MediaStream, done: () => void, nothing: () => void, ends: boolean, onLevel?: (level: number) => void): () => void {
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
    onLevel?.(Math.min(1, level * 9)) // for the bars on the button, so the person sees they are heard
    if (!ends) return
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
