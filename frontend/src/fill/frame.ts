import type { FillField as PlanField } from '../api'

/**
 * Hands for the live form shown in the dock. The form is a page of its own, served from this same origin, so
 * the agent reaches into the frame the way a person's fingers would: it finds a box, scrolls to it, types into it
 * or picks from it. It knows nothing about any one site; a form map says what to find.
 */

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

// Elements inside the frame belong to the frame's own window, so `instanceof` against this page's classes is
// always false. These check the tag instead.
const tag = (el: Element | null | undefined) => el?.tagName.toLowerCase() ?? ''
export const isSelect = (el: Element | null | undefined): el is HTMLSelectElement => tag(el) === 'select'
const isInput = (el: Element | null | undefined): el is HTMLInputElement => tag(el) === 'input'
type JQ = ((el: Element) => { datepicker: (...args: unknown[]) => unknown }) & { fn?: { datepicker?: unknown } }
type FrameWindow = Window & { jQuery?: JQ }

const GLOW = `
.urimai-now{outline:3px solid #f5a623 !important;outline-offset:3px;box-shadow:0 0 0 6px rgba(245,166,35,.28) !important;transition:box-shadow .2s}
.urimai-done{outline:3px solid #1f9d6b !important;outline-offset:3px;transition:outline-color .6s}
.urimai-yours{outline:3px dashed #c0392b !important;outline-offset:3px;box-shadow:0 0 0 6px rgba(192,57,43,.2) !important}
.urimai-caret{caret-color:#c0392b}
`

const norm = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** The words a person would read next to a control: its label, or the first cell of its table row. */
function labelOf(el: Control): string {
  const doc = el.ownerDocument
  const parts: string[] = []
  if (el.id) doc.querySelectorAll(`label[for="${CSS.escape(el.id)}"]`).forEach((l) => parts.push(l.textContent ?? ''))
  const wrapping = el.closest('label')
  if (wrapping) parts.push(wrapping.textContent ?? '')
  const row = el.closest('tr')
  const first = row?.querySelector('td,th')
  if (first && !first.contains(el)) parts.push(first.textContent ?? '')
  parts.push(el.getAttribute('aria-label') ?? '', el.getAttribute('placeholder') ?? '', el.name ?? '', el.id ?? '')
  return norm(parts.join(' '))
}

/**
 * Brings an element to the middle of its own page. Not `scrollIntoView`: that also scrolls every page around the
 * frame, which moved the website under the person while the form was being filled.
 */
function centre(element: Element) {
  const view = element.ownerDocument.defaultView
  if (!view) return
  const box = element.getBoundingClientRect()
  view.scrollTo({ top: view.scrollY + box.top - (view.innerHeight - box.height) / 2, behavior: 'smooth' })
}

export type Found = { el: Control; group: HTMLInputElement[] }

/** The text of one choice: a select's option, or the words beside a radio button. */
export type Choice = { text: string; value: string }

export class FrameDriver {
  loads = 0
  private listeners = new Set<() => void>()

  constructor(private frame: HTMLIFrameElement) {
    frame.addEventListener('load', this.onLoad)
    // The page may have finished loading before this was attached.
    if (frame.contentDocument?.readyState === 'complete' && frame.contentWindow?.location.href !== 'about:blank') this.onLoad()
  }

  dispose() {
    this.frame.removeEventListener('load', this.onLoad)
  }

  private onLoad = () => {
    this.loads++
    const doc = this.frame.contentDocument
    if (doc && !doc.getElementById('urimai-glow')) {
      const style = doc.createElement('style')
      style.id = 'urimai-glow'
      style.textContent = GLOW
      doc.head.appendChild(style)
    }
    this.listeners.forEach((l) => l())
  }

  get path(): string {
    try {
      return this.frame.contentWindow?.location.pathname ?? ''
    } catch {
      return ''
    }
  }

  private get win(): FrameWindow | null {
    return this.frame.contentWindow as FrameWindow | null
  }

  /** Resolves when the page in the frame has finished loading (or after the timeout). */
  async ready(timeout = 10000): Promise<void> {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      const doc = this.frame.contentDocument
      if (this.loads > 0 && doc && doc.readyState === 'complete' && doc.getElementById('urimai-glow')) return
      await sleep(60)
    }
  }

  /** After an action that may reload the page: waits briefly for a load to start, then for it to finish. */
  async settle(before: number, window = 1200): Promise<void> {
    const end = Date.now() + window
    while (this.loads === before && Date.now() < end) await sleep(50)
    await this.ready()
  }

  /**
   * Resolves once the frame has loaded more pages than `count`: at once if it already has. Counting, rather than
   * waiting for the next load event, means a press that landed a moment before the wait began is not missed.
   */
  loadedSince(count: number, signal: AbortSignal): Promise<void> {
    if (this.loads > count) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const done = () => {
        if (this.loads <= count) return
        this.listeners.delete(done)
        signal.removeEventListener('abort', stop)
        resolve()
      }
      const stop = () => {
        this.listeners.delete(done)
        reject(new DOMException('stopped', 'AbortError'))
      }
      this.listeners.add(done)
      signal.addEventListener('abort', stop, { once: true })
    })
  }

  private scope(field: PlanField): Document | null {
    const root = this.frame.contentDocument
    if (!root) return null
    if (!field.frame) return root
    const inner = root.querySelector<HTMLIFrameElement>(field.frame)
    return inner?.contentDocument ?? null
  }

  /** Looks for the box: by the selector in the form map, else by the words around the controls. */
  async find(field: PlanField): Promise<Found | null> {
    // A frame inside the page (such as an address block) may still be loading.
    for (let attempt = 0; attempt < 25; attempt++) {
      const doc = this.scope(field)
      if (doc && doc.readyState === 'complete') {
        const found = this.locate(doc, field)
        if (found) return found
        if (!field.frame) return null
      }
      await sleep(120)
    }
    return null
  }

  private locate(doc: Document, field: PlanField): Found | null {
    let el: Control | null = null
    if (field.find.selector) el = doc.querySelector<Control>(field.find.selector)
    if (!el) {
      const hints = field.find.labels.map(norm)
      const all = Array.from(doc.querySelectorAll<Control>('input,select,textarea,button')).filter(
        (c) => !(isInput(c) && ['hidden', 'submit'].includes(c.type)),
      )
      el = all.find((c) => hints.some((h) => labelOf(c).includes(h))) ?? null
    }
    if (!el) return null
    const group = isInput(el) && el.type === 'radio'
      ? Array.from(doc.querySelectorAll<HTMLInputElement>(`input[type=radio][name="${CSS.escape(el.name)}"]`))
      : []
    return { el, group }
  }

  /** What can be chosen, in the words the page shows. */
  choices(found: Found): Choice[] {
    const { el, group } = found
    if (isSelect(el)) {
      return Array.from(el.options).filter((o) => o.value !== '').map((o) => ({ text: (o.textContent ?? '').trim(), value: o.value }))
    }
    return group.map((r) => ({ text: (r.closest('label')?.textContent ?? r.value).trim(), value: r.value }))
  }

  /** True when the box has nothing in it. It never reads what is in a box; only whether there is something. */
  isEmpty(found: Found): boolean {
    const { el, group } = found
    if (group.length) return !group.some((r) => r.checked)
    if (isInput(el) && el.type === 'checkbox') return !el.checked
    return el.value === ''
  }

  /** What the page shows in a box that is not private. */
  read(found: Found): string {
    const { el, group } = found
    if (group.length) return group.find((r) => r.checked)?.value ?? ''
    if (isSelect(el)) return (el.selectedOptions[0]?.textContent ?? '').trim()
    return el.value
  }

  /** The text the page itself shows beside a box when it has something to say about it (its own message). */
  messageNear(found: Found): string {
    const cell = found.el.closest('td') ?? found.el.parentElement
    const message = Array.from(cell?.querySelectorAll('.err') ?? []).map((e) => (e.textContent ?? '').trim()).find(Boolean)
    return message ?? ''
  }

  /** What the page says is wrong after a rejected form: its list of problems, or one message on its own. */
  pageProblems(): string[] {
    const doc = this.frame.contentDocument
    if (!doc) return []
    const text = (selector: string) =>
      Array.from(doc.querySelectorAll(selector)).map((e) => (e.textContent ?? '').trim()).filter(Boolean)
    const listed = text('.summary li, [role=alert] li')
    return listed.length ? listed : text('.summary, [role=alert]')
  }

  /** What the finished page says, when it shows an acknowledgement number. */
  acknowledgement(): string {
    return this.frame.contentDocument?.getElementById('AckNo')?.textContent?.trim() ?? ''
  }

  private target(found: Found): HTMLElement {
    // A searchable list hides its select and draws its own box beside it.
    const next = found.el.nextElementSibling
    if (found.el.classList.contains('select2-hidden-accessible') && next?.classList.contains('select2')) return next as HTMLElement
    return found.group[0] ? (found.group[0].closest('td') ?? found.group[0]) : found.el
  }

  /** Brings the box into view and marks it. */
  async point(found: Found, kind: 'now' | 'yours' = 'now') {
    this.clear()
    const target = this.target(found)
    target.classList.add(kind === 'now' ? 'urimai-now' : 'urimai-yours')
    centre(target)
    // A box in a frame inside the form (such as an address block): the form scrolls to that frame too.
    const outer = found.el.ownerDocument.defaultView?.frameElement
    if (outer && outer !== this.frame) centre(outer)
    await sleep(700) // the smooth scroll ends and the highlight is seen before anything is typed
  }

  /** Marks several boxes at once as the person's own, and brings the first into view. */
  async pointAll(founds: Found[]) {
    this.clear()
    founds.forEach((f) => this.target(f).classList.add('urimai-yours'))
    centre(this.target(founds[0]))
    await sleep(700)
  }

  clear() {
    const docs = [this.frame.contentDocument, this.frame.contentDocument?.querySelector<HTMLIFrameElement>('iframe')?.contentDocument]
    for (const doc of docs) doc?.querySelectorAll('.urimai-now,.urimai-yours').forEach((e) => e.classList.remove('urimai-now', 'urimai-yours'))
  }

  /** Marks a box as filled, briefly in green. */
  markDone(found: Found) {
    this.clear()
    const target = this.target(found)
    target.classList.add('urimai-done')
    setTimeout(() => target.classList.remove('urimai-done'), 2600)
  }

  focus(found: Found) {
    found.el.focus({ preventScroll: true })
  }

  /** Types into a box one letter at a time, as a person would, so the page's own handlers all run. */
  async type(found: Found, text: string): Promise<void> {
    const el = found.el as HTMLInputElement | HTMLTextAreaElement
    el.focus({ preventScroll: true })
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set
    const put = (value: string) => (setter ? setter.call(el, value) : (el.value = value))
    put('')
    el.dispatchEvent(new Event('input', { bubbles: true }))
    // Unhurried, as a person types: a short value takes about a second, a long one no more than about three.
    const step = Math.max(35, Math.min(110, 3000 / Math.max(text.length, 1)))
    const letters = Array.from(text)
    for (let i = 1; i <= letters.length; i++) {
      put(letters.slice(0, i).join(''))
      el.dispatchEvent(new Event('input', { bubbles: true }))
      await sleep(step)
    }
    el.dispatchEvent(new Event('change', { bubbles: true }))
    el.blur()
  }

  /** Picks an option from a list or a set of radio buttons. Returns false if the page has no such option. */
  async choose(found: Found, wanted: string): Promise<boolean> {
    const want = norm(wanted)
    const choices = this.choices(found)
    const hit = choices.find((c) => norm(c.text) === want || norm(c.value) === want) ?? choices.find((c) => norm(c.text).startsWith(want + ' '))
    if (!hit) return false
    if (found.group.length) {
      const radio = found.group.find((r) => r.value === hit.value)
      await sleep(450)
      radio?.click()
      return Boolean(radio)
    }
    const select = found.el as HTMLSelectElement
    select.focus({ preventScroll: true })
    await sleep(550)
    select.value = hit.value
    select.dispatchEvent(new Event('input', { bubbles: true }))
    select.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  }

  /** Picks a date on a calendar box the way a person would: open it, choose the year and month, tap the day. */
  async pickDate(found: Found, iso: string): Promise<boolean> {
    const el = found.el as HTMLInputElement
    const [y, m, d] = iso.split('-').map(Number)
    const win = this.win
    const jq = win?.jQuery
    if (el.classList.contains('hasDatepicker') && jq?.fn?.datepicker) {
      jq(el).datepicker('show')
      await sleep(500)
      const panel = el.ownerDocument.getElementById('ui-datepicker-div')
      const year = panel?.querySelector<HTMLSelectElement>('.ui-datepicker-year')
      const month = panel?.querySelector<HTMLSelectElement>('.ui-datepicker-month')
      if (panel && year && month && Array.from(year.options).some((o) => o.value === String(y))) {
        year.value = String(y)
        year.dispatchEvent(new Event('change', { bubbles: true }))
        await sleep(500)
        const monthNow = panel.querySelector<HTMLSelectElement>('.ui-datepicker-month')!
        monthNow.value = String(m - 1)
        monthNow.dispatchEvent(new Event('change', { bubbles: true }))
        await sleep(500)
        const day = Array.from(panel.querySelectorAll<HTMLAnchorElement>('td[data-handler=selectDay] a')).find((a) => a.textContent?.trim() === String(d))
        if (day) {
          day.click()
          await sleep(250)
          return true
        }
      }
      jq(el).datepicker('hide')
      return false
    }
    return false
  }

  /** The text for a typed date box, in the form's own format. */
  static formatDate(iso: string, format: string | null): string {
    const [y, m, d] = iso.split('-')
    return (format ?? 'dd/mm/yyyy').toLowerCase().replace('dd', d).replace('mm', m).replace('yyyy', y)
  }

  /** True for a box that cannot be typed into (a calendar box). */
  isReadOnly(found: Found) {
    return isInput(found.el) && found.el.readOnly
  }
}
