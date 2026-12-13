import { readBack, toEnglish, understandReply, type FillField, type FillPlan, type Lang } from '../api'
import { FrameDriver, isSelect, sleep, type Found } from './frame'

/**
 * The agent that fills an application form shown in the dock. Per field it follows the form map:
 * a value already known from the confirmed details is typed straight in; anything else is asked in the
 * conversation, turned into a value by rules, and typed in. It never presses Save, Submit or any button, never
 * touches Aadhaar, a captcha, an upload or a declaration, and never decides whether a value is acceptable:
 * it relays what the page says and leaves the fix to the person.
 */

export type Choice = { label: string; value: string }
export type Prompt = {
  text: string
  /** Options shown as buttons, for a box that offers a list. */
  choices?: Choice[]
  /** Shows the Skip button. */
  skippable?: boolean
  /** What is said aloud when the text on screen is built from names and so is not a fixed line. */
  speech?: string
  /** A step only the person can do: no typing, only Done and Stop. */
  yours?: boolean
  /** Waiting for the person to press a button on the form itself: only Stop. */
  hold?: boolean
}
export type Answer = { kind: 'text'; text: string } | { kind: 'choice'; value: string } | { kind: 'skip' } | { kind: 'stop' } | { kind: 'done' }

export type Hooks = {
  /** `speak` is for fixed lines only: the voice service refuses to say anything that is not the app's own words.
   * A string is a fixed line spoken in place of the shown text, which holds something the page gave (a number). */
  say: (text: string, badge?: string, speak?: boolean | string) => void
  /** Shows a question and resolves with what the person did. */
  ask: (prompt: Prompt) => Promise<Answer>
  /** Takes the question down (used when the page moved on by itself). */
  release: () => void
  /** What Urimai is doing now, shown on the form. */
  status: (text: string) => void
}

class Stopped extends Error {}
/** The form loaded a page while the agent was working on the one before: start again from what is on screen. */
class Moved extends Error {}

/** How long the agent lingers, so a person (and anyone watching a demo) can follow each step. Slow on purpose. */
const PACE = { field: 650, known: 1300, page: 1600 }

export const fill = (template: string, vars: Record<string, string | number> = {}) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''))

export async function runFill(plan: FillPlan, lang: Lang, ui: Record<string, string>, driver: FrameDriver, hooks: Hooks, signal: AbortSignal) {
  const L = (key: string, vars?: Record<string, string | number>) => fill(ui[key] ?? key, vars)
  const label = (f: FillField) => f.label?.[lang] ?? f.key
  const left: string[] = []
  // Boxes the page itself marked as wrong after Save: asked for again, if the person was the one who gave the value.
  const flagged = new Set<string>()
  // The page being worked on and how many loads the frame had when that work began. A load since then means the
  // person pressed a button on the form (or the page reloaded itself): whatever the agent was doing is for a page
  // that is gone, so it stops at once and looks again, instead of waiting for an answer about a box no longer there.
  let current = ''
  let base = 0
  const live = () => {
    if (signal.aborted) throw new DOMException('closed', 'AbortError')
    if (current && (driver.path !== current || driver.loads !== base)) throw new Moved()
  }

  /** Shows a question and waits for the answer, or for the form to load a page, whichever comes first. */
  async function question(prompt: Prompt): Promise<Answer> {
    live()
    const loaded = driver.loadedSince(base, signal).then(() => 'loaded' as const)
    loaded.catch(() => {}) // closing the form ends the watch; the question's own wait reports that
    const winner = await Promise.race([loaded, hooks.ask(prompt)])
    if (winner === 'loaded') {
      hooks.release()
      await driver.ready()
      throw new Moved()
    }
    live()
    if (winner.kind === 'stop') throw new Stopped()
    return winner
  }

  const info = (f: FillField) => ({ key: f.key, kind: f.kind, label: label(f), options: [], aliases: f.aliases })

  /** A name in Tamil (or any non-English) letters, for a box that takes English letters: converted by the voice
   * service. Null when that is not possible (no key, no answer), so the person is asked to spell or type it. */
  async function english(f: FillField, value: string): Promise<string | null> {
    if (f.kind !== 'name_latin' || /^[\x00-\x7f]*$/.test(value)) return value
    try {
      return (await toEnglish(plan.form_id, f.key, value, lang)).text
    } catch {
      return null
    } finally {
      live()
    }
  }

  /** Reads a risky value back (a name spelt out, a number digit by digit) and waits for a yes. A value said instead
   * of yes or no is read back in turn. Returns what to fill, or null to ask the question again. */
  async function confirmed(f: FillField, value: string): Promise<string | null> {
    for (;;) {
      let back = { text: fill(ui.fill_readback ?? '{value}', { value }), value }
      try {
        back = await readBack(plan.form_id, f.key, value, lang) // worded by the server, so it may be spoken
      } catch {
        /* shown as built here; the voice service will not say it */
      }
      live()
      const answer = await question({
        text: back.text,
        choices: [
          { label: L('fill_readback_yes'), value: 'yes' },
          { label: L('fill_readback_no'), value: 'no' },
        ],
      })
      if (answer.kind === 'choice') return answer.value === 'yes' ? back.value : null
      if (answer.kind !== 'text') continue
      let u
      try {
        u = await understandReply(info(f), 'confirm', answer.text, lang)
      } catch {
        hooks.say(L('error_check'))
        continue
      }
      live()
      if (u.intent === 'yes') return back.value
      if (u.intent === 'stop') throw new Stopped()
      if (u.intent === 'no' && u.value) {
        const latin = await english(f, u.value)
        if (latin === null) return null
        value = latin
      } else if (u.intent === 'no') return null
      else hooks.say(L('fill_not_understood'), undefined, true)
    }
  }

  /** Asks and understands, until there is a value, a skip or a stop. */
  async function ask(f: FillField, found: Found | null): Promise<string | null> {
    const options = found ? driver.choices(found).map((c) => c.text) : []
    const asking = f.kind === 'choice' && options.length > 0 && options.length <= 12
    let text = f.ask?.[lang] ?? label(f)
    for (;;) {
      const answer = await question({
        text,
        choices: asking ? options.map((o) => ({ label: o, value: o })) : undefined,
        skippable: true,
      })
      if (answer.kind === 'skip') return null
      if (answer.kind === 'choice') return answer.value
      if (answer.kind !== 'text') continue
      let u
      try {
        u = await understandReply({ key: f.key, kind: f.kind, label: label(f), options, aliases: f.aliases }, 'value', answer.text, lang)
      } catch {
        hooks.say(L('error_check'))
        continue
      }
      live()
      if (u.intent === 'value' && u.value) {
        const value = await english(f, u.value)
        if (value === null) {
          hooks.say(L('fill_name_english'), undefined, true)
          continue
        }
        if (!f.confirm) return value
        const right = await confirmed(f, value)
        if (right !== null) return right
        hooks.say(L('fill_say_again'), undefined, true)
        continue
      }
      if (u.intent === 'skip') return null
      if (u.intent === 'stop') throw new Stopped()
      if (u.intent === 'help' && f.help) {
        hooks.say(f.help[lang])
        continue
      }
      if (u.intent === 'repeat' || u.intent === 'help') continue
      hooks.say(L('fill_not_understood'), undefined, true)
      text = f.ask?.[lang] ?? label(f)
    }
  }

  async function put(f: FillField, found: Found, value: string): Promise<'ok' | 'no_option'> {
    if (f.kind === 'date') {
      if (driver.isReadOnly(found)) return (await driver.pickDate(found, value)) ? 'ok' : 'no_option'
      await driver.type(found, FrameDriver.formatDate(value, f.format))
      return 'ok'
    }
    if (isSelect(found.el) || found.group.length) return (await driver.choose(found, value)) ? 'ok' : 'no_option'
    const text = f.format === 'upper' ? value.toUpperCase() : f.format === 'lower' ? value.toLowerCase() : value
    await driver.type(found, text)
    return 'ok'
  }

  async function fillOne(f: FillField, retry: boolean) {
    let found = await driver.find(f)
    live()
    if (!found) {
      hooks.say(L('fill_not_found', { label: label(f) }))
      left.push(label(f))
      return
    }
    const again = retry && flagged.has(f.key)
    if (retry && !driver.isEmpty(found) && !again) return
    // A value from the confirmed details is not changed behind the person's back; they fix it on the form.
    if (again && f.value !== null) return
    let value = again ? null : f.value
    let known = value !== null
    if (known && value !== null && f.kind === 'name_latin' && !/^[\x00-\x7f]*$/.test(value)) {
      // A name given in the conversation in Tamil letters: written in English letters and read back, or else asked.
      await driver.point(found)
      const latin = await english(f, value)
      value = latin === null ? null : await confirmed(f, latin)
      known = false
    }
    let tries = 0
    for (;;) {
      if (value === null) {
        await driver.point(found)
        value = await ask(f, found)
        if (value === null) {
          driver.clear()
          hooks.say(L('fill_skipped', { label: label(f) }))
          left.push(label(f))
          return
        }
      }
      await driver.point(found)
      live()
      if (known) {
        // Answered earlier in the conversation: the agent stops at the box, says so, and fills it where it can be
        // seen, instead of filling it quietly and only showing what is left.
        hooks.status(L('fill_known_status', { label: label(f) }))
        // Spoken as a fixed line (no value in it, so it cannot be misheard); the box shows the value.
        hooks.say(L('fill_known', { label: label(f), value: f.kind === 'date' ? FrameDriver.formatDate(value, f.format) : value }), L('fill_badge_known'), L('fill_known_spoken'))
        await sleep(PACE.known)
        live()
      } else hooks.status(L('fill_working', { label: label(f) }))
      const before = driver.loads
      // A message the page left beside the box from an earlier save is not a reply to this fill.
      const earlier = driver.messageNear(found)
      const result = await put(f, found, value)
      // A box that reloads the page when chosen: that load is the agent's own, not the person moving on.
      if (f.reloads) {
        await driver.settle(before)
        base = driver.loads
      }
      live()
      if (result === 'no_option') {
        hooks.say(L('fill_no_option', { label: label(f), value }))
        if (!known) {
          value = null
          continue
        }
        left.push(label(f))
        return
      }
      await sleep(300)
      found = (await driver.find(f)) ?? found
      driver.markDone(found)
      const shown = driver.read(found)
      const now = driver.messageNear(found)
      const problem = now !== earlier ? now : ''
      // A known value was announced at the box already; one more line would only repeat it.
      if (!known) hooks.say(L('fill_filled', { label: label(f), value: shown || value }), L('fill_badge'))
      if (problem) {
        hooks.say(L('fill_site_says', { message: problem }))
        // A value the person gave can be given again (a few times); one from their confirmed details is theirs to fix on the form.
        if (!known && ++tries < 3) {
          value = null
          continue
        }
        left.push(label(f))
      }
      return
    }
  }

  const same = (a: string, b: string) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

  /** A box the form filled from its own records: shows it, and says so if it differs from the confirmed details. */
  async function check(f: FillField) {
    const found = await driver.find(f)
    live()
    if (!found) return
    await driver.point(found)
    hooks.status(L('fill_checking', { label: label(f) }))
    const shown = driver.read(found)
    hooks.say(L('fill_filled', { label: label(f), value: shown }), L('fill_badge_form'))
    await sleep(700)
    live()
    if (f.value !== null && shown !== '' && !same(shown, f.value)) {
      hooks.say(L('fill_differs', { label: label(f), form: shown, told: f.value }))
    }
    driver.clear()
  }

  /** Several documents in a row: one prompt for all of them. The agent never attaches anything. */
  async function attach(group: FillField[], retry: boolean) {
    const found: { f: FillField; at: Found }[] = []
    for (const f of group) {
      const at = await driver.find(f)
      live()
      if (!at) hooks.say(L('fill_not_found', { label: label(f) }))
      else if (!retry || driver.isEmpty(at)) found.push({ f, at })
    }
    if (found.length === 0) return
    await driver.pointAll(found.map((x) => x.at))
    hooks.status(L('fill_waiting_you'))
    await question({ text: L('fill_attach_group', { labels: found.map((x) => label(x.f)).join('; ') }), speech: L('fill_attach_speech'), yours: true })
    driver.clear()
  }

  async function yours(f: FillField, retry: boolean) {
    const found = await driver.find(f)
    live()
    if (!found) {
      hooks.say(L('fill_not_found', { label: f.say?.[lang] ?? label(f) }))
      return
    }
    if (retry && !driver.isEmpty(found)) return
    await driver.point(found, 'yours')
    driver.focus(found)
    hooks.status(L('fill_waiting_you'))
    await question({ text: f.say?.[lang] ?? label(f), yours: true })
    driver.clear()
  }

  /** Points at the button and waits for the person to press it, which loads a page (and ends this page's work). */
  async function advance(f: FillField) {
    const found = await driver.find(f)
    live()
    if (found) await driver.point(found, 'yours')
    hooks.status(L('fill_waiting_you'))
    for (;;) await question({ text: f.say?.[lang] ?? '', hold: true })
  }

  async function page(path: string) {
    const fields = plan.fields.filter((f) => f.page === path)
    let retry = false
    current = path
    try {
      for (;;) {
        base = driver.loads
        try {
          for (let i = 0; i < fields.length; i++) {
            const f = fields[i]
            live()
            if (f.mode === 'attach') {
              const group = [f]
              while (fields[i + 1]?.mode === 'attach') group.push(fields[++i])
              await attach(group, retry)
            } else if (f.mode === 'fill') await fillOne(f, retry)
            else if (f.mode === 'check') await check(f)
            else if (f.mode === 'user') await yours(f, retry)
            else if (f.mode === 'next' || f.mode === 'submit') await advance(f)
            await sleep(PACE.field)
          }
          // A page whose map ends without a button: wait for the person to move the form on.
          hooks.status(L('fill_waiting_you'))
          for (;;) await question({ text: '', hold: true })
        } catch (error) {
          if (!(error instanceof Moved)) throw error
        }
        driver.clear()
        hooks.status('')
        await driver.ready()
        if (driver.path !== path) return
        // The same page again: it did not accept something.
        const problems = driver.pageProblems()
        for (const message of problems) hooks.say(L('fill_site_says', { message }))
        // Which boxes the page marked, so the ones the person gave can be asked again.
        for (const x of fields) {
          if (x.mode !== 'fill') continue
          const at = await driver.find(x)
          if (at && driver.messageNear(at)) flagged.add(x.key)
        }
        if (problems.length && flagged.size === 0) hooks.say(L('fill_fix_then_done'), undefined, true)
        // Back through the page: boxes the person must fill again (the page blanks private ones) are asked for
        // again, and the page's button is waited for once more.
        retry = true
      }
    } finally {
      current = ''
    }
  }

  try {
    await driver.ready()
    // Enough for going back and forth between pages a few times; a page's own retries do not count here.
    for (let guard = 0; guard < 20; guard++) {
      live()
      const path = driver.path
      if (path === plan.finish_page) {
        const ref = driver.acknowledgement()
        driver.clear()
        if (left.length) hooks.say(L('fill_blank_at_end', { labels: left.join(', ') }))
        // The number comes from the page, so it is shown, and a fixed line saying where to find it is spoken.
        hooks.say(`${L('fill_all_done', { ref })} ${L('fill_ack_note')}`, undefined, L('fill_all_done_spoken'))
        hooks.status('')
        return
      }
      if (!plan.fields.some((f) => f.page === path)) return
      if (guard > 0) {
        hooks.say(L('fill_next_page'), undefined, true)
        // Let the new page settle on screen before the agent starts on it.
        await sleep(PACE.page)
        live()
      }
      await page(path)
      await driver.ready()
    }
  } catch (error) {
    if (error instanceof Stopped) {
      driver.clear()
      hooks.release()
      hooks.say(L('fill_stopped'), undefined, true)
      hooks.status('')
      return
    }
    if (error instanceof DOMException && error.name === 'AbortError') return
    throw error
  }
}
