// What the two voice tests share: the server, stand-in speech, a silent microphone, and a page ready to use.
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

export class Fail extends Error {}
export const fail = (msg) => { throw new Fail(msg) }

/** A WAV, 8 kHz, one channel, 16 bits: a 440 Hz tone for `loud` seconds, then silence for `quiet` seconds. */
export function spokenWav(loud, quiet) {
  const samples = Math.round(8000 * (loud + quiet))
  const out = Buffer.alloc(44 + samples * 2)
  out.write('RIFF', 0); out.writeUInt32LE(36 + samples * 2, 4); out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22)
  out.writeUInt32LE(8000, 24); out.writeUInt32LE(16000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34)
  out.write('data', 36); out.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < Math.round(8000 * loud); i++) out.writeInt16LE(Math.round(12000 * Math.sin((2 * Math.PI * 440 * i) / 8000)), 44 + i * 2)
  return out
}
export const silentWav = (seconds) => spokenWav(0, seconds)

// What the stand-in microphone hears. Without this, Chrome's stand-in beeps, which hands-free takes for speech.
const silence = path.join(fs.mkdtempSync('/tmp/urimai-e2e-'), 'silence.wav')
fs.writeFileSync(silence, silentWav(30))

/**
 * A page of the website. With `voice` it is as if a speech service were set up: every line is spoken as `clip`,
 * ready after `delay` ms, and what the person "says" is `said` (see `hear` for failures).
 */
export async function voicePage(browser, base, { voice = true, lang = 'en', phone = false, large = false, still = false, delay = 0, clip = spokenWav(1.5, 0.3), said = '' } = {}) {
  const content = await (await fetch(`${base}/api/content/${lang}`)).json()
  const ta = await (await fetch(`${base}/api/content/ta`)).json()
  const context = await browser.newContext({ viewport: phone ? { width: 360, height: 740 } : { width: 1366, height: 760 }, reducedMotion: still ? 'reduce' : 'no-preference', permissions: ['microphone'] })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript((large) => {
    window.__microphone = 0
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = (what) => { window.__microphone++; return open(what) }
    if (large) addEventListener('DOMContentLoaded', () => { document.documentElement.dataset.text = 'large' })
  }, large)
  const spoken = []
  let heard = { delay: 0, status: 200 }
  if (voice) {
    await page.route('**/api/health', async (route) => route.fulfill({ json: { ...(await (await route.fetch()).json()), voice_ready: true } }))
  }
  await page.route('**/api/voice/tts', async (route) => {
    spoken.push(route.request().postDataJSON().text)
    if (delay) await new Promise((r) => setTimeout(r, delay))
    await route.fulfill({ contentType: 'audio/wav', body: clip })
  })
  await page.route('**/api/voice/stt**', async (route) => {
    if (heard.delay) await new Promise((r) => setTimeout(r, heard.delay))
    await route.fulfill({ status: heard.status, json: { text: said || content.ui.agent_find, lang } })
  })
  await page.goto(base, { waitUntil: 'networkidle' })
  if (lang === 'ta') await page.getByRole('button', { name: 'தமிழ்' }).click()
  await page.waitForTimeout(900)
  if (large) await page.evaluate(() => { document.documentElement.dataset.text = 'large' })
  return {
    page, content, ta, spoken,
    hear: (next) => { heard = { ...heard, ...next } },
    microphone: () => page.evaluate(() => window.__microphone),
    close: async () => { if (errors.length) fail(`browser errors: ${errors.join('; ')}`); await context.close() },
  }
}

/** Starts the server, runs each named check in a browser, and exits with the number that failed. */
export async function run(title, checks) {
  const main = async () => {
    if (!fs.existsSync(path.join(frontendDist, 'index.html'))) fail('build the website first: cd frontend && npm run build')
    const port = 8700 + Math.floor(Math.random() * 90)
    const proc = spawn(path.join(root, 'backend/.venv/bin/python'), [path.join(here, 'server.py'), path.resolve(here, '../../dist-test'), String(port), 'nokey', frontendDist], { stdio: ['ignore', 'inherit', 'inherit'] })
    const base = `http://127.0.0.1:${port}`
    try {
      for (let i = 0; i < 150; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break } catch {} await new Promise((r) => setTimeout(r, 100)) }
      const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${silence}`] })
      let failed = 0
      // `npm run e2e:voice -- 3 4` runs some of them.
      const wanted = process.argv.slice(2).map(Number)
      for (const [i, [name, check]] of checks.entries()) {
        if (wanted.length && !wanted.includes(i + 1)) continue
        try { console.log(`✓ ${i + 1}. ${title} · ${name} — ${await check(browser, base)}`) } catch (e) { failed++; console.log(`✗ ${i + 1}. ${name}\n    ${e.message.split('\n')[0]}`) }
      }
      await browser.close()
      return failed
    } finally { proc.kill() }
  }
  main().then((failed) => process.exit(failed ? 1 : 0), (e) => { console.error(e); process.exit(1) })
}
