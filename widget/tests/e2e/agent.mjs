// End-to-end test of the website's own form-filling agent (no widget code involved): from the website's first
// screen, through the questions and results, to the acknowledgement, in English and in Tamil. No Sarvam key.
//
// It checks the "never" rules as well as the happy path: nothing opens before consent, the agent never presses a
// button on the form, and it never types into the CAN or Aadhaar boxes or attaches a file.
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
const PRIVATE = ['#CanNumber', '#AadhaarCard']
const OWN = `button[data-form="${FORM}"]`
// The other eight schemes' practice forms (one set of portal pages), filled one after another.
const CLAIMS = ['national-old-age-pension', 'national-widow-pension', 'national-family-benefit', 'pmjjby', 'pmsby', 'construction-board-death', 'drivers-board-death', 'manual-board-death']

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
  // With no key, a Tamil name cannot be written in English letters (503), and the person is asked to spell it: expected.
  page.on('response', (r) => r.status() >= 500 && !(r.status() === 503 && r.url().endsWith('/english')) && errors.push(`${r.status()} ${r.url()}`))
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
  // The welcome asks for a name; the shortcuts come after it. In Tamil the name is in Tamil letters.
  await page.locator('[data-column=chat] input:visible').first().fill(t ? 'செல்வி முருகன்' : 'Selvi Murugan')
  await page.locator('[data-column=chat] input:visible').first().press('Enter')
  await page.locator('button[data-quick]').first().click()
  const answers = { lives_in_tn: 'yes', district: 'madurai', area: 'village', age: '64', gender: 'female', widowed: 'yes', husband_death_when: 'over_2_years', husband_age_at_death: '66', death_cause: 'natural', husband_main_earner: 'yes', husband_work: 'construction', husband_board_registered: 'yes', insurance_deduction: 'none', own_income: 'none', property_value: 'under_50000', adult_relative_at_home: 'no', bpl_card: 'yes' }
  let askedOwn = false
  for (let i = 0; i < 25 && !(await page.locator('button[data-form]').count()); i++) {
    await page.waitForTimeout(600)
    // A question may be worded by gender (text_by), so every wording counts.
    const text = await lastBot(); const q = content.questions.find((x) => [x.text, ...Object.values(x.text_by ?? {}).flatMap(Object.values)].some((w) => text.includes(w)))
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
  if (!(await page.locator('button[data-form]').count())) fail(`never reached the results; last message: ${(await lastBot()).slice(0, 160)}`)

  // Choosing the application is the yes: the form opens and filling starts at once.
  await page.locator(OWN).click()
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

  const typed = {
    applicant_name: 'Selvi Murugan', husband_name: 'Murugan', address: '12 Gandhi Street', village: 'Melur Ward 2',
    taluk: 'Melur', district: 'Madurai', pincode: '625106', mobile: '9876543210',
    husband_death_date: t ? '5 ஜூன் 2023' : '5 June 2023', income_self: '0', income_other: '0' }
  const chips = { account_type: 'Bank', destitute: 'Yes', bpl: 'Yes', remarried: 'No', major_son: 'No' }
  const files = ['Photo', 'AddressProof', 'DeathCertificate', 'WidowCertificate', 'BankPassbook']
  let reference = ''
  let privateTyped = 0
  const mine = new Set() // private boxes the test (standing in for the person) has filled itself
  let rejected = false
  let corrected = false
  let tamilTried = false
  let husbandTyped = ''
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
        for (const id of [...files, 'AadhaarCard']) await f.setInputFiles('#' + id, png)
        mine.add('#AadhaarCard')
        await pressEarly('#btnSaveNextDocs', text)
        continue
      }
      if (/CAN/.test(text)) { await f.fill('#CanNumber', '1234567890'); mine.add('#CanNumber') }
      else if (text === plan.fields.find((x) => x.key === 'aadhaar_card').say[lang]) { await f.setInputFiles('#AadhaarCard', png); mine.add('#AadhaarCard') }
      else if (await f.locator('#Photo').count()) for (const id of files) await f.setInputFiles('#' + id, png)
      await done.first().click(); continue
    }
    // A name or mobile number is read back before it is filled. The husband's name is corrected once, spelt out.
    if (text.startsWith(content.ui.fill_readback.split('{value}')[0])) {
      const reply = page.locator('input[placeholder="Type your answer"], input[placeholder="உங்கள் பதிலைத் தட்டச்சு செய்யுங்கள்"]')
      if (!corrected && text.includes('M, U, R, U, G, A, N.') && !text.includes('S, E, L, V, I')) {
        corrected = true
        await reply.first().fill('no, K A N N A N'); await reply.first().press('Enter'); continue
      }
      const yes = page.locator('section[aria-label] button:visible').filter({ hasText: new RegExp('^' + content.ui.fill_readback_yes + '$') }).first()
      if (await yes.count()) { await yes.click(); continue }
    }
    // The latest value: the agent types a name character by character.
    if (f && await f.locator('#HusbandName').count()) husbandTyped = (await f.locator('#HusbandName').inputValue().catch(() => '')) || husbandTyped
    const key = Object.keys(asks).find((k) => text.includes(asks[k]))
    if (key && chips[key]) { const b = page.locator('section[aria-label] button:visible').filter({ hasText: new RegExp('^' + chips[key] + '$') }).first(); if (await b.count()) { await b.click(); continue } }
    const input = page.locator('input[placeholder="Type your answer"], input[placeholder="உங்கள் பதிலைத் தட்டச்சு செய்யுங்கள்"]')
    // In Tamil, a name typed in Tamil letters first: with no key it cannot be converted, so English letters are asked for.
    if (key === 'applicant_name' && t && !tamilTried && await input.count() && await input.first().isVisible()) {
      tamilTried = true
      await input.first().fill('செல்வி முருகன்'); await input.first().press('Enter'); continue
    }
    if (key && typed[key] && await input.count() && await input.first().isVisible()) { await input.first().fill(typed[key]); await input.first().press('Enter'); continue }
    const hold = f && await f.$('.urimai-yours#btnSearchCan, .urimai-yours#btnSaveNext, .urimai-yours#btnSaveNextDocs, .urimai-yours#btnPay')
    if (hold) await hold.click()
  }
  if (!reference) fail(`did not reach the acknowledgement; last message: ${(await lastBot()).slice(0, 100)}`)
  const said = await allBot()
  // In English the name given at the welcome is filled as it is; in Tamil it could not be converted with no key, so
  // it was asked for, typed in English letters, and read back spelt out.
  const named = content.ui.fill_known.replace('{label}', plan.fields.find((x) => x.key === 'applicant_name').label[lang]).replace('{value}', 'Selvi Murugan')
  if (!t && !said.includes(named)) fail(`the name from the welcome was not filled: ${named}`)
  for (const spelt of [...(t ? ['S, E, L, V, I; M, U, R, U, G, A, N'] : []), 'K, A, N, N, A, N', '9 8 7 6 5, 4 3 2 1 0'])
    if (!said.includes(spelt)) fail(`not read back: ${spelt}`)
  if (t && !said.includes(content.ui.fill_name_english)) fail('a Tamil name with no key did not ask for English letters')
  if (!corrected) fail("the husband's name was never read back")
  if (husbandTyped !== 'Kannan') fail(`the corrected name was not the one filled: ${husbandTyped || '(empty)'}`)
  const never = await page.evaluate(() => window.__never)
  const framed = await frameOf()?.evaluate(() => window.__never ?? []).catch(() => [])
  if ([...never, ...(framed ?? [])].length) fail(`the agent pressed a button: ${[...never, ...(framed ?? [])].join('; ')}`)
  if (privateTyped) fail('a private box (CAN, Aadhaar) had a value before the person typed it')
  if (errors.length) fail(`browser errors: ${errors.join('; ')}`)
  await context.close()
  return `acknowledgement ${reference}`
}

// Every other scheme: age 64, a widow, and "I don't know" to the rest, so no benefit is ruled out and each result
// offers its form. For each, the agent fills what it may; the test, standing in for the person, does the rest.
async function claimForms(browser, base, lang, slugs) {
  const content = await (await fetch(`${base}/api/content/${lang}`)).json()
  const context = await browser.newContext({ viewport: { width: 1366, height: 860 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('response', (r) => r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`))
  await page.addInitScript(() => {
    window.__never = []
    document.addEventListener('click', (e) => {
      const el = e.target
      // Kept on the top page, so a click inside the form is still counted after the form moves to its next page.
      if (!e.isTrusted && el.closest && el.closest('button, input[type=submit], a')) window.top.__never.push(`untrusted click on ${el.tagName}#${el.id} in ${location.pathname}`)
    }, true)
  })
  const lastBot = async () => page.locator('section[aria-label] div.self-start').last().innerText().catch(() => '')
  const allBot = async () => (await page.locator('section[aria-label] div.self-start').allInnerTexts()).join('\n')
  await page.goto(base, { waitUntil: 'networkidle' })
  if (lang === 'ta') await page.getByRole('button', { name: 'தமிழ்' }).click()
  await page.waitForTimeout(800)
  // The welcome asks for a name; the shortcuts come after it.
  await page.locator('[data-column=chat] input:visible').first().fill('Selvi')
  await page.locator('[data-column=chat] input:visible').first().press('Enter')
  await page.locator('button[data-quick]').first().click()
  const known = { lives_in_tn: 'yes', age: '64', widowed: 'yes' }
  for (let i = 0; i < 30 && !(await page.locator('button[data-form]').count()); i++) {
    await page.waitForTimeout(600)
    const text = await lastBot(); const q = content.questions.find((x) => text.includes(x.text))
    if (!q) { const c = page.locator('button[data-quick=confirm]'); if (await c.count()) await c.first().click(); continue }
    const a = known[q.id]
    if (a === undefined) {
      const label = q.options?.find((o) => o.value === 'unknown')?.label ?? content.ui.dont_know
      await page.locator('[data-column=chat]').getByRole('button', { name: label, exact: true }).first().click()
    } else if (q.type === 'choice') await page.getByRole('button', { name: q.options.find((o) => o.value === a).label, exact: true }).first().click()
    else if (q.type === 'select') { await page.locator('select:visible').first().selectOption(a); await page.getByRole('button', { name: content.ui.next, exact: true }).click() }
    else { await page.locator('input:visible').first().fill(a); await page.getByRole('button', { name: content.ui.next, exact: true }).click() }
  }
  for (const slug of slugs) if (!(await page.locator(`button[data-form="demo-${slug}"]`).count())) fail(`no fill button for ${slug}`)

  const sample = { date: lang === 'ta' ? '5 ஜூன் 2023' : '5 June 2023', digits: '52', mobile: '9876543210', pincode: '625106', email: 'a@example.com', text: 'Sample', name_latin: 'Sample Name', address: '12 Gandhi Street' }
  const finished = []
  for (const slug of slugs) {
    const plan = await (await fetch(`${base}/api/forms/demo-${slug}/plan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"facts":{"age":64}}' })).json()
    await page.locator(`button[data-form="demo-${slug}"]`).click()
    await page.waitForSelector('section[data-panel=form] iframe')
    const frameOf = () => page.frames().find((f) => f.url().includes(`/portal/claim/${slug}/`))
    const pageAt = await page.evaluate(() => { document.getElementById('product').scrollIntoView({ behavior: 'instant' }); return Math.round(scrollY) })
    let reference = ''
    let basisSeen = false
    // The agent is paced for a person to follow, so a long form takes a few minutes.
    for (let step = 0; step < 800 && !reference; step++) {
      await page.waitForTimeout(450)
      if (Math.abs((await page.evaluate(() => Math.round(scrollY))) - pageAt) > 8) fail(`${slug}: the website scrolled while the form was being filled`)
      const text = await lastBot(); const f = frameOf()
      const ack = /DEMO\/[A-Z]+\/\d{4}\/\d+/.exec(text)
      if (ack) { reference = ack[0]; break }
      if (!f) continue
      if (!basisSeen && await f.locator('.basis').count().catch(() => 0)) basisSeen = true
      const mine = page.locator('[data-fill=done]')
      if (await mine.count() && await mine.first().isVisible()) {
        const marked = await f.$$('input.urimai-yours')
        if (!marked.length) continue
        for (const box of marked) {
          const { type, id, value } = await box.evaluate((e) => ({ type: e.type, id: e.id, value: e.type === 'file' ? e.files.length : e.type === 'checkbox' ? Number(e.checked) : e.value }))
          if (value) fail(`${slug}: ${id} had something in it before the person did it`)
          if (type === 'file') await box.setInputFiles(png)
          else if (type === 'checkbox') await box.check()
          else await box.fill(id === 'CanNumber' ? '1234567890' : /Ifsc/.test(id) ? 'SBIN0001234' : '123456789012')
        }
        await mine.first().click()
        continue
      }
      // A name is read back in English letters before it is filled.
      if (text.startsWith(content.ui.fill_readback.split('{value}')[0])) {
        const yes = page.locator('[data-column=chat]').getByRole('button', { name: content.ui.fill_readback_yes, exact: true })
        if (await yes.count()) { await yes.first().click(); continue }
      }
      const asking = plan.fields.filter((x) => x.ask && text.includes(x.ask[lang])).sort((a, b) => b.ask[lang].length - a.ask[lang].length)[0]
      const skip = page.getByRole('button', { name: content.ui.fill_skip, exact: true })
      if (asking && await skip.count()) {
        if (asking.optional) { await skip.first().click(); continue }
        const choices = asking.kind === 'choice' ? (await f.locator(`${asking.find.selector} option`).allInnerTexts()).slice(1).map((o) => o.trim()) : []
        if (choices.length && choices.length <= 12) { await page.locator('[data-column=chat]').getByRole('button', { name: choices[0], exact: true }).first().click(); continue }
        const input = page.locator(`input[placeholder="${content.ui.fill_typed_answer}"]`)
        if (await input.count()) { await input.first().fill(choices.length ? 'Madurai' : sample[asking.kind]); await input.first().press('Enter'); continue }
      }
      const hold = await f.$('.urimai-yours#btnSearchCan, .urimai-yours#btnSaveNext, .urimai-yours#btnSaveNextDocs, .urimai-yours#btnPay, .urimai-yours#btnFinish')
      if (hold) await hold.click()
    }
    if (!reference) fail(`${slug}: did not reach the acknowledgement; last message: ${(await lastBot()).slice(0, 160)}`)
    if (!basisSeen) fail(`${slug}: the form did not say what it is based on`)
    // What the conversation already knows is typed in and said aloud in the chat, never changed without telling.
    const said = await allBot()
    for (const x of plan.fields.filter((x) => x.value !== null && x.mode === 'fill')) {
      const line = content.ui.fill_known.replace('{label}', x.label[lang]).replace('{value}', x.value)
      if (!said.includes(line)) fail(`${slug}: the known value was not announced: ${line}`)
    }
    const never = await page.evaluate(() => window.__never)
    if (never.length) fail(`${slug}: the agent pressed a button: ${never.join('; ')}`)
    finished.push(reference.split('/')[1])
    await page.getByRole('button', { name: content.ui.back_to_results, exact: true }).first().click()
    await page.waitForTimeout(500)
  }
  if (errors.length) fail(`browser errors: ${errors.join('; ')}`)
  await context.close()
  return `acknowledgements ${finished.join(', ')}`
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
    const all = [
      ...runs.map(([lang, name, options]) => [`the REV-202 form · ${name}`, () => scenario(browser, base, lang, options)]),
      ['the other eight forms · English', () => claimForms(browser, base, 'en', CLAIMS)],
      ['the old age pension and manual board forms · Tamil', () => claimForms(browser, base, 'ta', ['national-old-age-pension', 'manual-board-death'])],
    ]
    // `npm run e2e:agent -- 6 7` runs some of them.
    const wanted = process.argv.slice(2).map(Number)
    for (const [i, [name, run]] of all.entries()) {
      if (wanted.length && !wanted.includes(i + 1)) continue
      try { console.log(`✓ ${i + 1}. Website → agent fills ${name} · no key — ${await run()}`) } catch (e) { failed++; console.log(`✗ ${i + 1}. ${name}\n    ${e.message}`) }
    }
    await browser.close()
    return failed
  } finally { proc.kill() }
}
main().then((failed) => process.exit(failed ? 1 : 0), (e) => { console.error(e); process.exit(1) })
