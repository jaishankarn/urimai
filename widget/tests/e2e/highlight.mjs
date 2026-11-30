// End-to-end test of following the voice on screen: while a line is read aloud, its message is marked and an
// underline moves through it word by word. No Sarvam key: the speech is a stand-in clip of known length, so this
// checks that the highlight works, not that it is in step with a real voice (only a person can hear that).
//
// Usage: npm run e2e:highlight      (build the website first: cd frontend && npm run build)
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../../..')
const frontendDist = path.join(root, 'frontend/dist')
const SECONDS = 4

class Fail extends Error {}
const fail = (msg) => { throw new Fail(msg) }

/** A silent WAV of the given length: 8 kHz, one channel, 16 bits. */
function wav(seconds) {
  const data = Math.round(8000 * seconds) * 2
  const out = Buffer.alloc(44 + data)
  out.write('RIFF', 0); out.writeUInt32LE(36 + data, 4); out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22)
  out.writeUInt32LE(8000, 24); out.writeUInt32LE(16000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34)
  out.write('data', 36); out.writeUInt32LE(data, 40)
  return out
}

async function scenario(browser, base, lang, { phone = false, still = false } = {}) {
  const content = await (await fetch(`${base}/api/content/${lang}`)).json()
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 780 } : { width: 1366, height: 860 }, reducedMotion: still ? 'reduce' : 'no-preference' })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  // Voice is on, as with a key, and every line is spoken as a clip of known length.
  await page.route('**/api/health', async (route) => route.fulfill({ json: { ...(await (await route.fetch()).json()), voice_ready: true } }))
  let spoken = 0
  await page.route('**/api/voice/tts', (route) => { spoken++; return route.fulfill({ contentType: 'audio/wav', body: wav(SECONDS) }) })

  await page.goto(base, { waitUntil: 'networkidle' })
  if (lang === 'ta') await page.getByRole('button', { name: 'தமிழ்' }).click()
  await page.waitForTimeout(800)
  await page.locator('button[data-quick]').first().click()
  const question = content.questions[0].text
  await page.locator('#question').waitFor()
  await page.locator('button[data-voice]').click()
  await page.getByRole('button', { name: content.ui.chat_voice_agree, exact: true }).click()
  if (await page.locator('[data-speaking]').count()) fail('something was marked before anything was spoken')

  const look = () => page.evaluate(() => {
    const bubbles = [...document.querySelectorAll('[data-speaking]')]
    const words = [...(bubbles[0]?.querySelectorAll('[data-said]') ?? [])]
    const now = words.findIndex((w) => w.dataset.said === 'now')
    const style = now >= 0 ? getComputedStyle(words[now]) : null
    const q = document.getElementById('question').getBoundingClientRect()
    return {
      bubbles: bubbles.length, words: words.length, now, text: bubbles[0]?.innerText.trim() ?? '', spans: document.querySelectorAll('[data-said]').length,
      underline: style ? `${style.backgroundImage} | ${style.backgroundSize}` : '', moves: style?.transitionDuration ?? '',
      box: `${Math.round(q.width)}x${Math.round(q.height)}`, scrolled: Math.round(scrollY), sideways: document.documentElement.scrollWidth > innerWidth,
    }
  })
  const before = await look()
  await page.getByRole('button', { name: content.ui.replay }).click()
  const samples = []
  for (let i = 0; i < 80; i++) {
    await page.waitForTimeout(100)
    const s = await look()
    samples.push(s)
    if (samples.some((x) => x.bubbles) && !s.bubbles) break
  }
  const on = samples.filter((s) => s.bubbles)
  if (!spoken) fail('nothing was asked to be spoken')
  if (!on.length) fail('the message being read was never marked')
  if (on.some((s) => s.bubbles !== 1)) fail('more than one message was marked at once')
  if (on.some((s) => !s.text.startsWith(question))) fail(`the wrong message was marked: ${on[0].text.slice(0, 80)}`)
  const expected = question.split(/\s+/).length
  const steps = on.filter((s) => s.now >= 0).map((s) => s.now)
  if (!on.some((s) => s.words === expected)) fail(`expected ${expected} words in the marked message, saw ${Math.max(...on.map((s) => s.words))}`)
  if (steps.some((n, i) => i && n < steps[i - 1])) fail(`the underline stepped back: ${steps.join(' ')}`)
  if (steps[0] > 1) fail(`the underline did not start at the beginning: ${steps.join(' ')}`)
  if (steps.at(-1) < expected - 2) fail(`the underline did not reach the end: ${steps.join(' ')}`)
  if (new Set(steps).size < Math.min(expected, 4)) fail(`the underline hardly moved: ${steps.join(' ')}`)
  const underlined = on.filter((s) => s.now >= 0).at(-1)
  if (!/linear-gradient/.test(underlined.underline)) fail(`the current word has no underline: ${underlined.underline}`)
  if (!on.some((s) => /\| 100% 100%/.test(s.underline))) fail(`the underline never reached the full word: ${underlined.underline}`)
  const duration = parseFloat(underlined.moves)
  if (still ? duration > 0.01 : !(duration > 0.01)) fail(still ? `motion was not turned off: ${underlined.moves}` : 'the underline has no transition')
  // Following the voice must not move anything: same size of question, same page position.
  if (on.some((s) => s.box !== before.box)) fail(`the question changed size while being read: ${before.box} → ${[...new Set(on.map((s) => s.box))].join(', ')}`)
  if (on.some((s) => s.sideways)) fail('the page scrolls sideways while reading')
  const end = samples.at(-1)
  if (end.bubbles || end.spans) fail('the highlight stayed after the voice finished')

  // Cut short by the person: the highlight goes at once.
  await page.getByRole('button', { name: content.ui.replay }).click()
  await page.locator('[data-speaking]').waitFor({ timeout: 5000 })
  const answer = content.questions[0].options[0].label
  await page.locator('[data-column=chat]').getByRole('button', { name: answer, exact: true }).first().click()
  await page.waitForTimeout(600)
  const after = await page.evaluate(() => [...document.querySelectorAll('[data-speaking]')].map((b) => b.innerText))
  if (after.some((t) => t.startsWith(question))) fail('the highlight stayed on a line that was cut short')
  if (errors.length) fail(`browser errors: ${errors.join('; ')}`)
  await context.close()
  return `underline went through ${new Set(steps).size} of ${expected} words`
}

/** A spoken reply of several messages: the mark moves from one to the next, in order, and stays where it can be seen. */
async function spokenReply(browser, base) {
  const content = await (await fetch(`${base}/api/content/en`)).json()
  const context = await browser.newContext({ viewport: { width: 1366, height: 680 }, permissions: ['microphone'] })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.route('**/api/health', async (route) => route.fulfill({ json: { ...(await (await route.fetch()).json()), voice_ready: true } }))
  await page.route('**/api/voice/tts', (route) => route.fulfill({ contentType: 'audio/wav', body: wav(2.5) }))
  // What the person "said" into the stand-in microphone.
  await page.route('**/api/voice/stt**', (route) => route.fulfill({ json: { text: content.ui.agent_find, lang: 'en' } }))
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.getElementById('product').scrollIntoView({ behavior: 'instant' }))
  await page.waitForTimeout(600)
  await page.locator('button[data-voice]').click()
  await page.getByRole('button', { name: content.ui.chat_voice_agree, exact: true }).click()
  const pageAt = await page.evaluate(() => Math.round(scrollY))
  await page.getByRole('button', { name: content.ui.mic_start, exact: true }).click()
  await page.waitForTimeout(900)
  await page.getByRole('button', { name: content.ui.mic_stop, exact: true }).click()
  const heard = [] // one entry per message that was marked, in the order it happened
  for (let i = 0; i < 150; i++) {
    await page.waitForTimeout(100)
    const s = await page.evaluate(() => {
      const all = [...document.querySelectorAll('.said-bubble')]
      const at = all.findIndex((b) => b.hasAttribute('data-speaking'))
      if (at < 0) return null
      const word = all[at].querySelector('[data-said=now]') ?? all[at]
      const chat = all[at].closest('[data-column=chat]').querySelector('.overflow-y-auto').getBoundingClientRect()
      const place = word.getBoundingClientRect()
      return { at, text: all[at].innerText.split('\n')[0], seen: place.top >= chat.top - 2 && place.bottom <= chat.bottom + 2, scrolled: Math.round(scrollY), count: document.querySelectorAll('[data-speaking]').length }
    })
    if (!s) { if (heard.length) break; continue }
    if (s.count !== 1) fail('more than one message was marked at once')
    if (Math.abs(s.scrolled - pageAt) > 8) fail(`the website scrolled while a reply was read: ${pageAt} → ${s.scrolled}`)
    if (heard.at(-1)?.text !== s.text) heard.push({ at: s.at, text: s.text, seen: [] })
    heard.at(-1).seen.push(s.seen)
  }
  if (heard.length < 2) fail(`expected a reply of several messages, but ${heard.length} was marked`)
  if (heard.some((m, i) => i && m.at <= heard[i - 1].at)) fail(`the mark did not move down the chat in order: ${heard.map((m) => m.at).join(' ')}`)
  // A moment of scrolling is expected as the mark moves; by the end of each message its word must be in view.
  for (const m of heard) if (!m.seen.slice(-3).every(Boolean)) fail(`the word being read was out of view in: ${m.text.slice(0, 70)}`)
  if (errors.length) fail(`browser errors: ${errors.join('; ')}`)
  await context.close()
  return `${heard.length} messages followed in order`
}

async function main() {
  if (!fs.existsSync(path.join(frontendDist, 'index.html'))) fail('build the website first: cd frontend && npm run build')
  const port = 8800 + Math.floor(Math.random() * 90)
  const proc = spawn(path.join(root, 'backend/.venv/bin/python'), [path.join(here, 'server.py'), path.resolve(here, '../../dist-test'), String(port), 'nokey', frontendDist], { stdio: ['ignore', 'inherit', 'inherit'] })
  const base = `http://127.0.0.1:${port}`
  try {
    for (let i = 0; i < 150; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break } catch {} await new Promise((r) => setTimeout(r, 100)) }
    const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
    let failed = 0
    const runs = [['en', 'English', {}], ['ta', 'Tamil', {}], ['en', 'English, phone', { phone: true }], ['en', 'English, reduced motion', { still: true }]]
    for (const [i, [lang, name, options]] of runs.entries()) {
      try { console.log(`✓ ${i + 1}. Follow the voice · ${name} — ${await scenario(browser, base, lang, options)}`) } catch (e) { failed++; console.log(`✗ ${i + 1}. ${name}\n    ${e.message}`) }
    }
    try { console.log(`✓ ${runs.length + 1}. Follow the voice · a spoken reply — ${await spokenReply(browser, base)}`) } catch (e) { failed++; console.log(`✗ ${runs.length + 1}. a spoken reply\n    ${e.message}`) }
    await browser.close()
    return failed
  } finally { proc.kill() }
}
main().then((failed) => process.exit(failed ? 1 : 0), (e) => { console.error(e); process.exit(1) })
