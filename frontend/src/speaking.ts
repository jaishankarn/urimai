/**
 * What Urimai is saying right now, so the chat can show it: which message, and about which word.
 *
 * The speech service sends no word timings, only the sound. So the message is exact (one clip per line), and the word
 * is an estimate from how far the clip has played, giving long words, amounts and pauses more of its time. Each line
 * starts the estimate again, so a drift never carries into the next one.
 */

/** The switch between the two kinds of highlight. false: only the message being read is marked, with no word. */
export const FOLLOW_WORDS = true
/** Quiet the voice leaves before and after a line, in seconds. Tune by ear if the underline runs early or late. */
const LEAD_S = 0.1
const TAIL_S = 0.3
const TICK_MS = 60

/** `shows` is the text of the message on screen; `word` counts its words from 0, or is null when not followed. */
export type Speaking = { shows: string; word: number | null }

export const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean)

const letters = new Intl.Segmenter()

/** How long a word takes to say, roughly, in letters. */
export function weight(word: string): number {
  // Letters as read: a Tamil letter with its vowel sign is one.
  const read = [...letters.segment(word.replace(/[^\p{L}\p{M}]/gu, ''))].length
  const digits = word.match(/\p{N}/gu)?.length ?? 0
  // A digit is said as a word or more ("₹1,200": one thousand two hundred rupees).
  const amount = digits * 4 + (word.includes('₹') ? 5 : 0)
  const pause = /[.?!।]["')”’]*$/.test(word) ? 6 : /[,;:]["')”’]*$/.test(word) ? 3 : 0
  return Math.max(1, read + amount) + pause
}

/** The word being said when this much of the line (0 to 1) has been spoken. */
export function wordAt(words: string[], fraction: number): number {
  const weights = words.map(weight)
  const target = fraction * weights.reduce((sum, w) => sum + w, 0)
  let passed = 0
  const found = weights.findIndex((w) => (passed += w) > target)
  return found === -1 ? words.length - 1 : found
}

/** How much of the words in a clip has been spoken, or null when the clip's length cannot be used. */
export function fractionOf(time: number, duration: number): number | null {
  if (!Number.isFinite(duration) || duration <= LEAD_S + TAIL_S) return null
  return Math.min(1, Math.max(0, (time - LEAD_S) / (duration - LEAD_S - TAIL_S)))
}

/** How often the helper's mouth is moved, in seconds. */
export const LEVEL_STEP_S = 0.05
/** Below this share of the loudest moment is a pause: the mouth shuts rather than trembles. */
const PAUSE_BELOW = 0.12

/** How loud a clip is at each step, from 0 (a pause) to 1, for the helper's mouth. */
export function levelsOf(samples: Float32Array, rate: number): number[] {
  const step = Math.max(1, Math.round(rate * LEVEL_STEP_S))
  const levels: number[] = []
  for (let at = 0; at < samples.length; at += step) {
    const end = Math.min(samples.length, at + step)
    let sum = 0
    for (let i = at; i < end; i++) sum += samples[i] * samples[i]
    levels.push(Math.sqrt(sum / (end - at)))
  }
  // Measured against a loud moment that is not the single loudest, so one click does not keep the mouth small.
  const loud = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.95)] ?? 0
  return levels.map((level) => (loud < 0.001 || level < loud * PAUSE_BELOW ? 0 : Math.min(1, level / loud)))
}

let current: Speaking | null = null
let owner = 0
const listeners = new Set<() => void>()

function publish(next: Speaking | null) {
  if (current?.shows === next?.shows && current?.word === next?.word) return
  current = next
  listeners.forEach((l) => l())
}

export const speakingNow = () => current
export function onSpeaking(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/**
 * Marks the message `shows` as being read while `player` plays, until the returned function is called. `exact` says
 * the words on screen are the words spoken; if not, only the message is marked.
 */
export function follow(player: HTMLAudioElement, shows: string, exact: boolean): () => void {
  const mine = ++owner
  const words = wordsOf(shows)
  const tick = () => {
    const fraction = FOLLOW_WORDS && exact ? fractionOf(player.currentTime, player.duration) : null
    publish({ shows, word: fraction === null ? null : wordAt(words, fraction) })
  }
  tick()
  const timer = window.setInterval(tick, TICK_MS)
  return () => {
    window.clearInterval(timer)
    // A line that was cut short must not clear the one that replaced it.
    if (mine === owner) publish(null)
  }
}
