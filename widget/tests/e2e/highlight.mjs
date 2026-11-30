// End-to-end test of following the voice on screen: while a line is read aloud, its message is marked and an
// underline moves through it word by word. No Sarvam key: the speech is a stand-in clip of known length, so this
// checks that the highlight works, not that it is in step with a real voice (only a person can hear that).
//
// Usage: npm run e2e:highlight      (build the website first: cd frontend && npm run build)
import { fail, run, silentWav, voicePage } from './voice-lib.mjs'

const SECONDS = 4

/** Agrees to voice, lets the line that follows finish, and turns hands-free off so that nothing listens by itself. */
async function voiceOn(page) {
  await page.locator('[data-voice]').click()
  await page.locator('dialog [data-accept]').click()
  await page.locator('[data-speaking]').first().waitFor({ timeout: 8000 })
  await page.locator('[data-hands-free]').click()
  await page.locator('[data-speaking]').first().waitFor({ state: 'detached', timeout: 12000 }).catch(() => {})
  await page.waitForFunction(() => !document.querySelector('[data-speaking]'), null, { timeout: 12000 })
}

async function scenario(browser, base, lang, { phone = false, still = false } = {}) {
  const { page, content, spoken, close } = await voicePage(browser, base, { lang, phone, still, clip: silentWav(SECONDS) })
  await page.locator('button[data-quick]').first().click()
  const question = content.questions[0].text
  await page.locator('#question').waitFor()
  if (await page.locator('[data-speaking]').count()) fail('something was marked before anything was spoken')
  await voiceOn(page)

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
  await close()
  return `underline went through ${new Set(steps).size} of ${expected} words`
}

/** A spoken reply of several messages: the mark moves from one to the next, in order, and stays where it can be seen. */
async function spokenReply(browser, base) {
  const { page, content, close } = await voicePage(browser, base, { clip: silentWav(2.5) })
  await page.evaluate(() => document.getElementById('product').scrollIntoView({ behavior: 'instant' }))
  await page.waitForTimeout(600)
  await voiceOn(page)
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
  await close()
  return `${heard.length} messages followed in order`
}

run('Follow the voice', [
  ['English', (b, u) => scenario(b, u, 'en')],
  ['Tamil', (b, u) => scenario(b, u, 'ta')],
  ['English, phone', (b, u) => scenario(b, u, 'en', { phone: true })],
  ['English, reduced motion', (b, u) => scenario(b, u, 'en', { still: true })],
  ['a spoken reply', spokenReply],
])
