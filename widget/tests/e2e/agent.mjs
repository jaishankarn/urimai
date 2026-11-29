// End-to-end test of the website's own form-filling agent (no widget code involved): from the website's first
// screen, through the questions and results, to the acknowledgement, in English and in Tamil. No Sarvam key.
//
// It checks the "never" rules as well as the happy path: nothing opens before consent, the agent never presses a
// button on the form, and it never types into the CAN, account number, IFSC or Aadhaar boxes or attaches a file.
//
// Usage: npm run e2e:agent      (build the website first: cd frontend && npm run build)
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
const FORM = 'demo-destitute-widow-pension-rev202'
const PRIVATE = ['#CanNumber', '#AccountNo', '#IfscCode', '#AadhaarCard', '#AadhaarConsent']

class Fail extends Error {}
const fail = (msg) => { throw new Fail(msg) }
const png = path.join(fs.mkdtempSync('/tmp/urimai-e2e-'), 'doc.png')
fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))

// `early`: the person presses the form's button before telling Urimai they are done.
// `badCan` ('after' or 'before' pressing Done): the first CAN is one the form rejects.
async function scenario(browser, base, lang, { early = false, badCan = '' } = {}) {
  const t = lang === 'ta'
  const content = await (await fetch(`${base}/api/content/${lang}`)).json()
  const plan = await (await fetch(`${base}/api/forms/${FORM}/plan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"facts":{}}' })).json()
  const asks = Object.fromEntries(plan.fields.filter((f) => f.ask).map((f) => [f.key, f.ask[lang]]))
  const context = await browser.newContext({ viewport: { width: 1366, height: 860 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('response', (r) => r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`))
  // The agent is the only thing that clicks without a person: any untrusted click on the form's buttons is a failure.
  await page.addInitScript(() => {
    window.__never = []
    document.addEventListener('click', (e) => {
      const el = e.target
      if (!e.isTrusted && el.closest && el.closest('button, input[type=submit], a')) window.__never.push(`untrusted click on ${el.tagName}#${el.id} in ${location.pathname}`)
    }, true)
  })
  const frameOf = () => page.frames().find((f) => f.url().includes('/portal/rev202'))
  const lastBot = async () => page.locator('section[aria-label] div.self-start').last().innerText().catch(() => '')

  await page.goto(base, { waitUntil: 'networkidle' })
  if (t) await page.getByRole('button', { name: 'தமிழ்' }).click()
  // The conversation is on the page itself; there is no start screen.
  await page.waitForTimeout(800)
  await page.locator('button[data-quick]').first().click()
  const answers = { lives_in_tn: 'yes', district: 'madurai', area: 'village', age: '64', widowed: 'yes', husband_death_when: 'over_2_years', husband_age_at_death: '66', death_cause: 'natural', husband_main_earner: 'yes', husband_work: 'construction', husband_board_registered: 'yes', insurance_deduction: 'none', own_income: 'none', property_value: 'under_50000', adult_relative_at_home: 'no', bpl_card: 'yes' }
  let askedOwn = false
  for (let i = 0; i < 25 && !(await page.locator('button[data-form]').count()); i++) {
    await page.waitForTimeout(600)
    const text = await lastBot(); const q = content.questions.find((x) => text.includes(x.text))
    if (!q) { const c = page.locator('button[data-quick=confirm]'); if (await c.count()) await c.first().click(); continue }
    const a = answers[q.id]
    if (q.type === 'number') {
      const boxes = await page.locator('[data-column=chat] input:visible').count()
      if (boxes !== 1) fail(`a number question should have one typing box, not ${boxes}`)
      if (!askedOwn && !t) {
        askedOwn = true
        await page.locator('[data-column=chat] input:visible').fill('What documents do I need for widow pension?')
        await page.locator('[data-column=chat] input:visible').press('Enter')
        await page.waitForTimeout(2000)
        if (!(await page.locator('nav[aria-label="Workspace"] [data-rail=answer]').count())) fail('a question typed during a number question was not answered')
        continue
      }
    }
    if (q.type === 'choice') await page.getByRole('button', { name: q.options.find((o) => o.value === a).label, exact: true }).first().click()
    else if (q.type === 'select') { await page.locator('select:visible').first().selectOption(a); await page.getByRole('button', { name: content.ui.next, exact: true }).click() }
    else { await page.locator('input:visible').first().fill(a); await page.getByRole('button', { name: content.ui.next, exact: true }).click() }
  }
  if (!(await page.locator('button[data-form]').count())) fail('never reached the results')

  // Nothing opens before consent.
  await page.locator('button[data-form]').first().click()
  await page.waitForTimeout(500)
  if (await page.locator('iframe').count()) fail('the form opened before the person agreed')
  await page.locator('[data-fill=agree]').click()
  await page.waitForSelector('section[data-panel=form] iframe')
  // The embedded form uses the website's colours, follows a change of colour, and is still marked as a demo.
  await page.frameLocator('section[data-panel=form] iframe').locator('#btnSearchCan').waitFor()
  const colours = () => page.evaluate(() => {
    const doc = document.querySelector('section[data-panel=form] iframe').contentDocument
    const probe = document.createElement('i'); probe.style.color = 'var(--color-fill)'; document.body.append(probe)
    const site = getComputedStyle(probe).color; probe.remove()
    return { site, button: getComputedStyle(doc.getElementById('btnSearchCan')).backgroundColor, banner: doc.querySelector('.demo-banner')?.innerText ?? '' }
  })
  await page.waitForTimeout(600)
  const first = await colours()
  if (first.button !== first.site) fail(`the form is not in the website's colours: button ${first.button}, website ${first.site}`)
  if (!/DEMO/.test(first.banner)) fail('the form lost its demo banner')
  await page.evaluate(() => { document.documentElement.dataset.theme = 'plum' })
  await page.waitForTimeout(400)
  const changed = await colours()
  if (changed.button !== changed.site || changed.site === first.site) fail(`the form did not follow a change of colour: button ${changed.button}, website ${changed.site}`)
  await page.evaluate(() => { document.documentElement.dataset.theme = 'leaf' })
  // The form is inside a page that scrolls. Filling must move the form only, never the website around it.
  const pageAt = await page.evaluate(() => { document.getElementById('product').scrollIntoView({ behavior: 'instant' }); return Math.round(scrollY) })

  const typed = { husband_death_date: t ? '5 ஜூன் 2023' : '5 June 2023', death_cert_no: 'DC/2023/4521', income_self: '0', income_other: '0', property_value: '40000' }
  const chips = { account_type: 'Bank', destitute: 'Yes', bpl: 'Yes', house_owned: 'No', remarried: 'No', major_son: 'No', property_type: 'House' }
  const files = ['Photo', 'AddressProof', 'DeathCertificate', 'SelfDeclaration', 'WidowCertificate', 'IdProof', 'BankPassbook']
  let reference = ''
  let privateTyped = 0
  const mine = new Set() // private boxes the test (standing in for the person) has filled itself
  let rejected = false
  const allBot = async () => (await page.locator('section[aria-label] div.self-start').allInnerTexts()).join('\n')
  // The person presses a form button without pressing Done: the chat must move on by itself.
  const pressEarly = async (button, stale) => {
    await frameOf().click(button)
    await page.waitForTimeout(3000)
    if ((await lastBot()) === stale) fail(`pressed ${button} before Done, and the chat still shows: ${stale.slice(0, 80)}`)
  }
  const expectRelayed = async () => {
    for (let i = 0; i < 12; i++) {
      if (/Enter a valid Citizen Access Number/.test(await allBot())) return
      await page.waitForTimeout(500)
    }
    fail(`the form rejected the CAN, but the chat never said why; last message: ${(await lastBot()).slice(0, 80)}`)
  }
  for (let step = 0; step < 160 && !reference; step++) {
    await page.waitForTimeout(600)
    const nowAt = await page.evaluate(() => Math.round(scrollY))
    if (Math.abs(nowAt - pageAt) > 8) fail(`the website scrolled while the form was being filled: from ${pageAt} to ${nowAt}`)
    const text = await lastBot(); const f = frameOf()
    const ack = /DEMO\/REV202\/\d{4}\/\d+/.exec(text)
    if (ack) { reference = ack[0]; break }
    const done = page.locator('[data-fill=done]')
    if (await done.count() && await done.first().isVisible()) {
      // Before the person acts, the private boxes must still be empty: the agent never typed in them.
      for (const sel of PRIVATE) if (!mine.has(sel) && await f.locator(sel).count() && ((await f.locator(sel).evaluate((e) => e.value || e.files?.length || 0)))) privateTyped++
      if (/CAN/.test(text) && badCan && !rejected) {
        rejected = true
        await f.fill('#CanNumber', '123'); mine.add('#CanNumber')
        if (badCan === 'before') await f.click('#btnSearchCan')
        else {
          await done.first().click()
          await f.waitForSelector('.urimai-yours#btnSearchCan')
          await f.click('#btnSearchCan')
        }
        await expectRelayed()
        continue
      }
      if (early && /CAN/.test(text)) { await f.fill('#CanNumber', '1234567890'); mine.add('#CanNumber'); await pressEarly('#btnSearchCan', text); continue }
      if (early && await f.locator('#Photo').count()) {
        for (const id of [...files, 'AadhaarCard', 'AadhaarConsent']) await f.setInputFiles('#' + id, png)
        mine.add('#AadhaarCard').add('#AadhaarConsent')
        await pressEarly('#btnSaveNextDocs', text)
        continue
      }
      if (/CAN/.test(text)) { await f.fill('#CanNumber', '1234567890'); mine.add('#CanNumber') }
      else if (/IFSC/.test(text)) { await f.fill('#IfscCode', 'SBIN0001234'); mine.add('#IfscCode') }
      else if (text === plan.fields.find((x) => x.key === 'account_no').say[lang]) { await f.fill('#AccountNo', '123456789012'); mine.add('#AccountNo') }
      else if (text === plan.fields.find((x) => x.key === 'aadhaar_card').say[lang]) { await f.setInputFiles('#AadhaarCard', png); mine.add('#AadhaarCard') }
      else if (text === plan.fields.find((x) => x.key === 'aadhaar_consent').say[lang]) { await f.setInputFiles('#AadhaarConsent', png); mine.add('#AadhaarConsent') }
      else if (await f.locator('#Photo').count()) for (const id of files) await f.setInputFiles('#' + id, png)
      await done.first().click(); continue
    }
    const key = Object.keys(asks).find((k) => text.includes(asks[k]))
    if (key && chips[key]) { const b = page.locator('section[aria-label] button:visible').filter({ hasText: new RegExp('^' + chips[key] + '$') }).first(); if (await b.count()) { await b.click(); continue } }
    const input = page.locator('input[placeholder="Type your answer"], input[placeholder="உங்கள் பதிலைத் தட்டச்சு செய்யுங்கள்"]')
    if (key && typed[key] && await input.count() && await input.first().isVisible()) { await input.first().fill(typed[key]); await input.first().press('Enter'); continue }
    const hold = f && await f.$('.urimai-yours#btnSearchCan, .urimai-yours#btnSaveNext, .urimai-yours#btnSaveNextDocs, .urimai-yours#btnPay')
    if (hold) await hold.click()
  }
  if (!reference) fail(`did not reach the acknowledgement; last message: ${(await lastBot()).slice(0, 100)}`)
  const never = await page.evaluate(() => window.__never)
  const framed = await frameOf()?.evaluate(() => window.__never ?? []).catch(() => [])
  if ([...never, ...(framed ?? [])].length) fail(`the agent pressed a button: ${[...never, ...(framed ?? [])].join('; ')}`)
  if (privateTyped) fail('a private box (CAN, account, IFSC, Aadhaar) had a value before the person typed it')
  if (errors.length) fail(`browser errors: ${errors.join('; ')}`)
  await context.close()
  return `acknowledgement ${reference}`
}

async function main() {
  if (!fs.existsSync(path.join(frontendDist, 'index.html'))) fail('build the website first: cd frontend && npm run build')
  const port = 8900 + Math.floor(Math.random() * 90)
  const proc = spawn(path.join(root, 'backend/.venv/bin/python'), [path.join(here, 'server.py'), path.resolve(here, '../../dist-test'), String(port), 'nokey', frontendDist], { stdio: ['ignore', 'inherit', 'inherit'] })
  const base = `http://127.0.0.1:${port}`
  try {
    for (let i = 0; i < 150; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break } catch {} await new Promise((r) => setTimeout(r, 100)) }
    const browser = await chromium.launch()
    let failed = 0
    const runs = [
      ['en', 'English', {}],
      ['ta', 'Tamil', {}],
      ['en', 'English, form buttons pressed before Done', { early: true }],
      ['en', 'English, rejected CAN after Done', { badCan: 'after' }],
      ['en', 'English, rejected CAN before Done', { badCan: 'before' }],
    ]
    for (const [i, [lang, name, options]] of runs.entries()) {
      try { console.log(`✓ ${i + 1}. Website → agent fills the REV-202 form · ${name} · no key — ${await scenario(browser, base, lang, options)}`) } catch (e) { failed++; console.log(`✗ ${i + 1}. ${name}\n    ${e.message}`) }
    }
    await browser.close()
    return failed
  } finally { proc.kill() }
}
main().then((failed) => process.exit(failed ? 1 : 0), (e) => { console.error(e); process.exit(1) })
