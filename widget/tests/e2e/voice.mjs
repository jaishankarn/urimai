// End-to-end test of the website's voice controls: asking before anything is heard or said, greeting after "I accept",
// the helper's mouth moving only with the sound, a microphone area that never changes size, hands-free in the header,
// and muting. No Sarvam key: speech is a stand-in clip of known shape and the microphone hears silence.
//
// Usage: npm run e2e:voice      (build the website first: cd frontend && npm run build)
import { Fail, fail, run, silentWav, spokenWav, voicePage } from './voice-lib.mjs'

const CLOSED = 0.45 // the mouth's height when shut is 0.35 of fully drawn
const OPEN = 0.7

/** What the helper and the microphone button are doing right now. */
const look = (page) => page.evaluate(() => {
  const column = document.querySelector('[data-column=chat]')
  const mouth = column.querySelector('header .mouth')
  const mic = column.querySelector('[data-mic]')
  const box = mic?.getBoundingClientRect()
  return {
    mouth: new DOMMatrix(getComputedStyle(mouth).transform).d,
    talking: column.classList.contains('talking'),
    state: mic?.dataset.state ?? '',
    label: mic?.getAttribute('aria-label') ?? '',
    height: box ? Math.round(box.height) : 0,
    spills: mic ? [mic, ...mic.querySelectorAll('*')].some((e) => e.scrollHeight > e.clientHeight + 1 && getComputedStyle(e).display !== 'inline') || [...mic.querySelectorAll('span')].some((s) => { const r = s.getBoundingClientRect(); return r.width && (r.top < box.top - 1 || r.bottom > box.bottom + 1) }) : false,
    marked: column.querySelector('[data-speaking]')?.innerText ?? '',
    // How well the button's words stand out from its colour (4.5 is the usual minimum for reading).
    contrast: mic ? (() => {
      const light = (css) => { const [r, g, b] = css.match(/[\d.]+/g).slice(0, 3).map((v) => Number(v) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
      const words = getComputedStyle(mic.querySelector('.mic-line, .mic-long')).color
      const [a, b] = [light(words), light(getComputedStyle(mic).backgroundColor)].sort((x, y) => y - x)
      return (a + 0.05) / (b + 0.05)
    })() : 0,
    sideways: document.documentElement.scrollWidth > innerWidth,
  }
})

async function until(page, test, ms, what) {
  const end = Date.now() + ms
  let seen
  while (Date.now() < end) {
    seen = await look(page)
    if (test(seen)) return seen
    await page.waitForTimeout(80)
  }
  fail(`${what}; last seen: ${JSON.stringify({ ...seen, marked: seen.marked.slice(0, 60) })}`)
}

const heroTalk = (page) => page.getByRole('button', { name: 'Talk to Urimai', exact: true }).first().click()
const dialog = (page) => page.locator('dialog[data-voice-consent]')

async function noVoice(browser, base) {
  const { page, content, spoken, microphone, close } = await voicePage(browser, base, { voice: false })
  await heroTalk(page)
  await page.waitForTimeout(700)
  const top = await page.evaluate(() => Math.round(document.getElementById('product').getBoundingClientRect().top))
  if (Math.abs(top) > 60) fail(`the button did not go to the conversation: product is at ${top}`)
  if (await dialog(page).count() && await dialog(page).isVisible()) fail('asked to use voice when there is no voice')
  if (await page.locator('[data-voice], [data-mic], [data-hands-free], [data-mute]').count()) fail('showed voice controls when there is no voice')
  await page.locator('button[data-quick]').first().click()
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(100)
    const s = await look(page)
    if (s.talking || s.mouth > CLOSED) fail(`the helper moved its mouth with voice not available: ${s.mouth}`)
  }
  // The helper in the home page picture is silent, so its mouth stays shut.
  const scene = await page.evaluate(() => getComputedStyle(document.querySelector('.scene .mouth')).animationName)
  if (scene !== 'none') fail(`the home page helper still mouths: ${scene}`)
  if (spoken.length || (await microphone())) fail('something was spoken or the microphone was opened')
  await close()
  return `silent and still; no popup (${content.ui.talk_button})`
}

async function asksFirst(browser, base) {
  const { page, content, ta, spoken, microphone, close } = await voicePage(browser, base)
  await heroTalk(page)
  await dialog(page).waitFor({ state: 'visible', timeout: 3000 }).catch(() => fail('no popup after "Talk to Urimai"'))
  const text = await dialog(page).innerText()
  for (const sentence of [...content.ui.chat_voice_consent.split(/(?<=\.)\s+/), content.ui.hands_free_hint]) if (!text.includes(sentence)) fail(`the popup is missing: ${sentence}`)
  const place = await dialog(page).boundingBox()
  if (Math.abs(place.x + place.width / 2 - 683) > 8) fail(`the popup is not centred: ${JSON.stringify(place)}`)
  await dialog(page).locator('[data-consent-lang]').click()
  if (!(await dialog(page).innerText()).includes(ta.ui.hands_free_hint)) fail('the popup did not switch to Tamil')
  if (spoken.length || (await microphone())) fail('spoke or opened the microphone before the person agreed')
  if (await page.locator('[data-hands-free], [data-mute]').count()) fail('voice controls showed before the person agreed')
  await dialog(page).locator('[data-not-now]').click()
  await dialog(page).waitFor({ state: 'hidden' })
  await page.locator('[data-column=chat] input[aria-label]').fill('What documents do I need for widow pension?')
  await page.locator('[data-column=chat] input[aria-label]').press('Enter')
  for (let i = 0; i < 25; i++) {
    await page.waitForTimeout(100)
    if ((await look(page)).talking) fail('the helper talked after "Not now"')
  }
  // The same popup from the button in the chat, and Escape closes it.
  const button = page.locator('[data-voice]')
  if (!(await button.innerText()).includes(content.ui.talk_button)) fail(`the chat button says: ${await button.innerText()}`)
  await button.click()
  await dialog(page).waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await dialog(page).waitFor({ state: 'hidden', timeout: 2000 }).catch(() => fail('Escape did not close the popup'))
  if (spoken.length || (await microphone())) fail('spoke or opened the microphone without agreement')
  await close()
  return 'nothing heard or said without "I accept"'
}

async function greets(browser, base) {
  // 1.5 s loud, then 1.5 s silent; ready only after 1.5 s, as a voice service takes a while.
  const { page, content, spoken, microphone, close } = await voicePage(browser, base, { delay: 1500, clip: spokenWav(1.5, 1.5) })
  await heroTalk(page)
  await dialog(page).locator('[data-accept]').click()
  await dialog(page).waitFor({ state: 'hidden' })
  // The button appears once the browser has opened the microphone; the voice is still 1.5 s from ready then.
  const asked = Date.now()
  await page.locator('[data-mic]').waitFor({ timeout: 15000 })
  const opened = Date.now() - asked
  const waiting = await until(page, (s) => s.state === 'preparing', 800, `the button did not say the voice is getting ready (microphone opened after ${opened} ms)`)
  if (!waiting.label.includes(content.ui.voice_preparing)) fail(`while preparing the button says: ${waiting.label}`)
  if (waiting.talking || waiting.mouth > CLOSED) fail('the mouth moved before there was any sound')
  if (!(await microphone())) fail('the microphone was not asked for when the person agreed')
  const seen = []
  const end = Date.now() + 5500
  while (Date.now() < end) {
    const s = await look(page)
    if (s.talking) seen.push({ at: Date.now(), ...s })
    else if (seen.length) break
    await page.waitForTimeout(60)
  }
  if (!seen.length) fail('the helper never spoke')
  if (spoken[0] !== content.ui.agent_greeting) fail(`the first thing said was not the greeting: ${spoken[0]}`)
  const t0 = seen[0].at
  const loud = seen.filter((s) => s.at - t0 > 150 && s.at - t0 < 1200).map((s) => s.mouth)
  const quiet = seen.filter((s) => s.at - t0 > 1900 && s.at - t0 < 2800).map((s) => s.mouth)
  if (Math.max(...loud) < OPEN) fail(`the mouth did not open while the voice was loud: ${loud.map((m) => m.toFixed(2)).join(' ')}`)
  if (!quiet.length || Math.max(...quiet) > CLOSED) fail(`the mouth did not rest while the voice was silent: ${quiet.map((m) => m.toFixed(2)).join(' ')}`)
  if (!seen.some((s) => s.marked.startsWith(content.ui.agent_greeting) && s.state === 'speaking')) fail('the greeting was not highlighted while spoken')
  // Hands-free is on by itself: after greeting, it listens.
  await until(page, (s) => s.state === 'listening' && !s.talking && s.mouth <= CLOSED, 4000, 'it did not start listening after the greeting')
  const toggle = page.locator('[data-column=chat] header [data-hands-free]')
  if ((await toggle.getAttribute('aria-checked')) !== 'true') fail('hands-free is not on by default in the header')
  const said = spoken.length
  await heroTalk(page)
  await page.waitForTimeout(800)
  if ((await dialog(page).isVisible()) || spoken.length !== said) fail('asked or greeted a second time')
  // Nothing heard: it stops, and says so inside the button.
  const rest = await until(page, (s) => s.state === 'nothing', 15000, 'hands-free did not stop after hearing nothing')
  if (!rest.label.includes(content.ui.hands_free_waiting) || rest.spills) fail(`the "nothing heard" message: ${rest.label} spills=${rest.spills}`)
  await toggle.click()
  if ((await toggle.getAttribute('aria-checked')) !== 'false') fail('hands-free could not be turned off')
  await close()
  return `greeted, mouth followed the sound (${Math.max(...loud).toFixed(2)} loud, ${Math.max(...quiet).toFixed(2)} silent), then listened; microphone opened in ${opened} ms`
}

async function steady(browser, base, { lang = 'en', phone = false, large = false } = {}) {
  const { page, content, close, hear } = await voicePage(browser, base, { lang, phone, large, delay: 600, clip: spokenWav(1.2, 0.2) })
  await page.locator('[data-voice]').click()
  await dialog(page).locator('[data-accept]').click()
  const chatHeight = () => page.evaluate(() => Math.round(document.querySelector('[data-column=chat] .overflow-y-auto').getBoundingClientRect().height))
  const seen = {}
  const faint = []
  const note = async (state, ms = 6000) => {
    const s = await until(page, (x) => x.state === state, ms, `never reached "${state}"`)
    // From the first moment of a new state, the words can be read: no fading through look-alike colours.
    if (s.contrast < 4.5) faint.push(`${state} ${s.contrast.toFixed(1)}`)
    await page.waitForTimeout(120)
    const now = await look(page)
    seen[state] = { button: now.height, chat: await chatHeight(), spills: now.spills, sideways: now.sideways }
    return s
  }
  await note('preparing')
  await note('speaking')
  await note('listening')
  hear({ delay: 900, status: 502 }) // the voice service fails: the message stays inside the button
  await page.locator('[data-mic]').click()
  await note('thinking')
  const problem = await note('problem')
  if (!problem.label.includes(content.ui.voice_down)) fail(`the problem message: ${problem.label}`)
  const states = Object.entries(seen)
  const sizes = new Set(states.map(([, s]) => `${s.button}/${s.chat}`))
  if (sizes.size !== 1) fail(`the listening area changed size: ${states.map(([k, s]) => `${k} ${s.button}/${s.chat}`).join(', ')}`)
  const spilled = states.filter(([, s]) => s.spills).map(([k]) => k)
  if (spilled.length) fail(`text does not fit the button in: ${spilled.join(', ')}`)
  if (states.some(([, s]) => s.sideways)) fail('the page scrolls sideways')
  if (faint.length) fail(`words are hard to read on the button in: ${faint.join(', ')}`)
  const [first] = sizes
  await close()
  return `5 states, button/chat always ${first}`
}

async function midway(browser, base) {
  const { page, content, spoken, close } = await voicePage(browser, base)
  await page.locator('button[data-quick]').first().click()
  await page.locator('#question').waitFor()
  await page.locator('[data-voice]').click()
  await dialog(page).locator('[data-accept]').click()
  await until(page, (s) => s.talking, 4000, 'nothing was read after accepting')
  if (spoken[0] !== content.questions[0].text || spoken.length !== 1) fail(`expected the current question, got: ${spoken.join(' | ')}`)
  await close()
  return 'read the current question, no greeting'
}

async function muting(browser, base) {
  const { page, content, spoken, close } = await voicePage(browser, base, { clip: spokenWav(3, 0) })
  await page.locator('button[data-quick]').first().click()
  await page.locator('#question').waitFor()
  await page.locator('[data-voice]').click()
  await dialog(page).locator('[data-accept]').click()
  await until(page, (s) => s.talking, 4000, 'nothing was read')
  const mute = page.locator('[data-column=chat] header [data-mute]')
  await mute.click()
  await until(page, (s) => !s.talking && !s.marked && s.mouth <= CLOSED, 700, 'muting did not stop the voice at once')
  if ((await mute.getAttribute('aria-pressed')) !== 'true') fail('the mute button does not show it is on')
  const said = spoken.length
  await page.getByRole('button', { name: content.questions[0].options[0].label, exact: true }).first().click()
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(100)
    if ((await look(page)).talking) fail('spoke while muted')
  }
  if (spoken.length !== said) fail('asked for speech while muted')
  await mute.click()
  await page.getByRole('button', { name: content.ui.replay }).click()
  await until(page, (s) => s.talking, 4000, 'did not speak after unmuting')
  await close()
  return 'silent at once, silent until unmuted'
}

/** What the person says is in the chat at once, below the question it answers; the reply comes after. */
async function seesOwnWords(browser, base) {
  const { page, content, hear, close } = await voicePage(browser, base, { said: 'yes', clip: spokenWav(0.4, 0) })
  await page.locator('button[data-quick]').first().click()
  await page.locator('#question').waitFor()
  await page.locator('[data-voice]').click()
  await dialog(page).locator('[data-accept]').click()
  await page.locator('[data-hands-free]').click()
  await until(page, (s) => s.state === 'ready', 8000, 'not ready to talk')
  // Turning speech into text takes a while, and so does the reply.
  hear({ delay: 1500 })
  let replyDelay = 2000
  let replyFails = false
  await page.route('**/api/agent/turn', async (route) => {
    await new Promise((r) => setTimeout(r, replyDelay))
    return replyFails ? route.fulfill({ status: 500, body: '' }) : route.continue()
  })
  const chat = () => page.evaluate(() => {
    const column = document.querySelector('[data-column=chat]')
    const view = column.querySelector('.overflow-y-auto')
    const inView = (e) => { if (!e) return false; const a = e.getBoundingClientRect(); const v = view.getBoundingClientRect(); return a.top >= v.top - 2 && a.bottom <= v.bottom + 2 }
    const mine = [...column.querySelectorAll('[data-mine]')]
    const pending = column.querySelector('[data-mine=pending]')
    const question = document.getElementById('question')
    return {
      mine: mine.map((e) => e.innerText.trim()), pending: pending ? pending.innerText.trim() : null, seen: inView(pending),
      belowQuestion: pending && question ? Boolean(question.compareDocumentPosition(pending) & Node.DOCUMENT_POSITION_FOLLOWING) : null,
      thinking: Boolean(column.querySelector('[data-thinking]')), question: question?.innerText ?? '',
    }
  })
  const speak = async () => {
    await page.locator('[data-mic]').click()
    await until(page, (s) => s.state === 'listening', 4000, 'not listening')
    await page.waitForTimeout(500)
    await page.locator('[data-mic]').click()
  }
  const before = await chat()
  await speak()
  await page.waitForTimeout(500) // the words are not back yet
  const first = await chat()
  if (first.pending === null) fail('nothing of mine showed when I stopped talking')
  if (first.pending !== '' || !first.seen || !first.belowQuestion || first.thinking) fail(`while my words are being written down: ${JSON.stringify(first)}`)
  await page.waitForTimeout(1500) // words back, reply still on its way
  const second = await chat()
  if (second.pending !== 'yes' || !second.seen || !second.belowQuestion || !second.thinking) fail(`before the reply, I should see my words and that Urimai is thinking: ${JSON.stringify(second)}`)
  if (second.question !== before.question) fail('the question changed before the reply arrived')
  await page.waitForFunction((q) => document.getElementById('question')?.innerText !== q, before.question, { timeout: 8000 })
  const after = await chat()
  if (after.pending !== null || after.thinking) fail(`something was left waiting after the reply: ${JSON.stringify(after)}`)
  if (after.mine.filter((t) => t === 'yes').length !== 1 || after.mine.length !== before.mine.length + 1) fail(`my words should be in the chat once: ${after.mine.join(' | ')}`)
  // Speech that could not be written down leaves no empty bubble behind.
  hear({ status: 502 })
  await speak()
  await until(page, (s) => s.state === 'problem', 6000, 'no problem was reported')
  const failed = await chat()
  if (failed.pending !== null || failed.mine.length !== after.mine.length || failed.thinking) fail(`after speech failed: ${JSON.stringify(failed)}`)
  // A typed message shows at once too, and stays if the reply fails.
  replyFails = true
  await page.locator('[data-column=chat] input:visible').first().fill('What is this?')
  await page.locator('[data-column=chat] input:visible').first().press('Enter')
  await page.waitForTimeout(400)
  const typed = await chat()
  if (typed.pending !== 'What is this?' || !typed.thinking) fail(`a typed message did not show at once: ${JSON.stringify(typed)}`)
  await page.getByText(content.ui.error_check).waitFor({ timeout: 8000 })
  const kept = await chat()
  if (kept.pending !== null || kept.thinking || !kept.mine.includes('What is this?')) fail(`after the reply failed: ${JSON.stringify(kept)}`)
  await close()
  return 'a bubble at once, then my words, then the reply'
}

async function calm(browser, base) {
  const { page, close } = await voicePage(browser, base, { still: true, clip: spokenWav(2, 0) })
  await page.locator('[data-voice]').click()
  await dialog(page).locator('[data-accept]').click()
  await until(page, (s) => s.state === 'speaking', 4000, 'nothing was said')
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(100)
    if ((await look(page)).mouth > CLOSED) fail('the mouth moved although the person asked for less motion')
  }
  await close()
  return 'no mouth movement under reduced motion'
}

run('Voice controls', [
  ['no voice available, as graders run it', noVoice],
  ['asks before anything is heard or said', asksFirst],
  ['accept, greeting, mouth in step, hands-free', greets],
  ['steady listening area · English', (b, u) => steady(b, u)],
  ['steady listening area · Tamil, phone', (b, u) => steady(b, u, { lang: 'ta', phone: true })],
  ['steady listening area · English, large text, phone', (b, u) => steady(b, u, { phone: true, large: true })],
  ['accepting partway through', midway],
  ['mute', muting],
  ['reduced motion', calm],
  ['I see my own words before the reply', seesOwnWords],
])
