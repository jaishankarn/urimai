import { understandReply, type FillField, type FillPlan, type Lang } from '../api'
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
  /** `speak` is for fixed lines only: the voice service refuses to say anything that is not the app's own words. */
  say: (text: string, badge?: string, speak?: boolean) => void
  /** Shows a question and resolves with what the person did. */
  ask: (prompt: Prompt) => Promise<Answer>
  /** Takes the question down (used when the page moved on by itself). */
  release: () => void
  /** What Urimai is doing now, shown on the form. */
  status: (text: string) => void
}

class Stopped extends Error {}

export const fill = (template: string, vars: Record<string, string | number> = {}) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''))

export async function runFill(plan: FillPlan, lang: Lang, ui: Record<string, string>, driver: FrameDriver, hooks: Hooks, signal: AbortSignal) {
  const L = (key: string, vars?: Record<string, string | number>) => fill(ui[key] ?? key, vars)
  const label = (f: FillField) => f.label?.[lang] ?? f.key
  const left: string[] = []
  // Boxes the page itself marked as wrong after Save: asked for again, if the person was the one who gave the value.
  const flagged = new Set<string>()
  const live = () => {
    if (signal.aborted) throw new DOMException('closed', 'AbortError')
  }

  /** Asks and understands, until there is a value, a skip or a stop. */
  async function ask(f: FillField, found: Found | null): Promise<string | null> {
    const options = found ? driver.choices(found).map((c) => c.text) : []
    const asking = f.kind === 'choice' && options.length > 0 && options.length <= 12
    let text = f.ask?.[lang] ?? label(f)
    for (;;) {
      live()
      const answer = await hooks.ask({
        text,
        choices: asking ? options.map((o) => ({ label: o, value: o })) : undefined,
        skippable: true,
      })
      live()
      if (answer.kind === 'stop') throw new Stopped()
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
      if (u.intent === 'value' && u.value) return u.value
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
      } else if (known) {
        hooks.say(L('fill_known', { label: label(f), value: f.kind === 'date' ? FrameDriver.formatDate(value, f.format) : value }))
      }
      hooks.status(L('fill_working', { label: label(f) }))
      await driver.point(found)
      live()
      const before = driver.loads
      // A message the page left beside the box from an earlier save is not a reply to this fill.
      const earlier = driver.messageNear(found)
      const result = await put(f, found, value)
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
      if (f.reloads) await driver.settle(before)
      await sleep(200)
      found = (await driver.find(f)) ?? found
      driver.markDone(found)
      const shown = driver.read(found)
      const now = driver.messageNear(found)
      const problem = now !== earlier ? now : ''
      hooks.say(L('fill_filled', { label: label(f), value: shown || value }), L('fill_badge'))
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
    const shown = driver.read(found)
    hooks.say(L('fill_filled', { label: label(f), value: shown }))
    if (f.value !== null && shown !== '' && !same(shown, f.value)) {
      hooks.say(L('fill_differs', { label: label(f), form: shown, told: f.value }))
    }
    driver.clear()
  }

  /**
   * Waits while the person does something on the form: for their answer in the chat, or for the form to load a
   * page because they pressed its button first. Start it before pointing at anything, so an early press is not
   * missed. The returned wait is true when the form loaded a page.
   */
  function watchForm() {
    const loaded = driver.nextLoad(signal).then(() => 'loaded' as const)
    loaded.catch(() => {}) // closing the form ends the watch; there is not always a wait to hear about it
    return async (prompt: Prompt): Promise<boolean> => {
      const winner = await Promise.race([loaded, hooks.ask(prompt)])
      live()
      if (winner !== 'loaded') {
        if (winner.kind === 'stop') throw new Stopped()
        return false
      }
      hooks.release()
      await driver.ready()
      return true
    }
  }

  /** Several documents in a row: one prompt for all of them. The agent never attaches anything. */
  async function attach(group: FillField[], retry: boolean): Promise<boolean> {
    const wait = watchForm()
    const found: { f: FillField; at: Found }[] = []
    for (const f of group) {
      const at = await driver.find(f)
      live()
      if (!at) hooks.say(L('fill_not_found', { label: label(f) }))
      else if (!retry || driver.isEmpty(at)) found.push({ f, at })
    }
    if (found.length === 0) return false
    await driver.pointAll(found.map((x) => x.at))
    hooks.status(L('fill_waiting_you'))
    const loaded = await wait({ text: L('fill_attach_group', { labels: found.map((x) => label(x.f)).join('; ') }), speech: L('fill_attach_speech'), yours: true })
    driver.clear()
    return loaded
  }

  async function yours(f: FillField, retry: boolean): Promise<boolean> {
    const wait = watchForm()
    const found = await driver.find(f)
    live()
    if (!found) {
      hooks.say(L('fill_not_found', { label: f.say?.[lang] ?? label(f) }))
      return false
    }
    if (retry && !driver.isEmpty(found)) return false
    await driver.point(found, 'yours')
    driver.focus(found)
    hooks.status(L('fill_waiting_you'))
    const loaded = await wait({ text: f.say?.[lang] ?? label(f), yours: true })
    driver.clear()
    return loaded
  }

  /** Points at the button and waits for the person to press it, which loads a page. */
  async function advance(f: FillField): Promise<boolean> {
    const wait = watchForm()
    const found = await driver.find(f)
    live()
    if (found) await driver.point(found, 'yours')
    hooks.status(L('fill_waiting_you'))
    return wait({ text: f.say?.[lang] ?? '', hold: true })
  }

  async function page(path: string) {
    const fields = plan.fields.filter((f) => f.page === path)
    let retry = false
    for (;;) {
      for (let i = 0; i < fields.length; i++) {
        const f = fields[i]
        live()
        // The person may have moved the form on while the agent was busy.
        if (driver.path !== path) return
        let loaded = false
        if (f.mode === 'attach') {
          const group = [f]
          while (fields[i + 1]?.mode === 'attach') group.push(fields[++i])
          loaded = await attach(group, retry)
        } else if (f.mode === 'fill') await fillOne(f, retry)
        else if (f.mode === 'check') await check(f)
        else if (f.mode === 'user') loaded = await yours(f, retry)
        else if (f.mode === 'next' || f.mode === 'submit') loaded = await advance(f)
        if (loaded) {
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
          break
        }
      }
    }
  }

  try {
    await driver.ready()
    for (let guard = 0; guard < 6; guard++) {
      live()
      const path = driver.path
      if (path === plan.finish_page) {
        const ref = driver.acknowledgement()
        driver.clear()
        if (left.length) hooks.say(L('fill_blank_at_end', { labels: left.join(', ') }))
        hooks.say(`${L('fill_all_done', { ref })} ${L('fill_ack_note')}`)
        hooks.status('')
        return
      }
      if (!plan.fields.some((f) => f.page === path)) return
      if (guard > 0) hooks.say(L('fill_next_page'), undefined, true)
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
