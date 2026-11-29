/** The right side: one panel at a time, chosen from the rail. All panels stay mounted, so the form is never lost. */
import { useEffect, useRef, useState } from 'react'
import type { First } from '../agent'
import type { Content, Lang, Question, Reply, Result, SchemeInfo } from '../api'
import Answer from './Answer'
import type { Answers } from './answers'
import Details from './Details'
import Documents from './Documents'
import { openInTab, useForms, type FillStart } from './FillButton'
import Icon from './icons'
import { progress, uses } from './progress'
import { Checks, Conflicts, Sources } from './Results'
import { primary, secondary, warning } from './ui'

export type PanelName = 'benefits' | 'form' | 'details' | 'answer'

const RAIL: { name: PanelName; label: string; path: string }[] = [
  { name: 'benefits', label: 'Benefits', path: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z' },
  { name: 'form', label: 'Form', path: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7' },
  { name: 'details', label: 'Details', path: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0' },
  // Shown only once a question of the person's own has been answered.
  { name: 'answer', label: 'Answer', path: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5' },
]

type RailProps = { shown: string; onPick: (name: PanelName) => void; formStarted: boolean; count: number; answered: boolean }

export function RailButtons({ shown, onPick, formStarted, count, answered }: RailProps) {
  return RAIL.filter((item) => item.name !== 'answer' || answered).map((item) => (
    <button
      key={item.name}
      type="button"
      data-rail={item.name}
      aria-pressed={shown === item.name}
      disabled={item.name === 'form' && !formStarted}
      title={item.name === 'form' && !formStarted ? 'Opens when you choose to fill an application on a result' : undefined}
      onClick={() => onPick(item.name)}
      className="relative flex min-h-16 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 font-semibold text-muted hover:bg-tint aria-pressed:bg-tint aria-pressed:text-brand disabled:cursor-default disabled:opacity-45 disabled:hover:bg-transparent min-[861px]:flex-none"
    >
      <span className="rail-icon grid place-items-center">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 fill-none stroke-current stroke-2" strokeLinecap="round" strokeLinejoin="round">
          <path d={item.path} />
        </svg>
      </span>
      {item.label}
      {item.name === 'details' && count > 0 && (
        <span className="absolute top-0.5 right-1 grid min-w-6 place-items-center rounded-full bg-fill px-1 text-on-fill">{count}</span>
      )}
    </button>
  ))
}

type CardProps = {
  ui: Content['ui']
  lang: Lang
  result: Result
  /** Set on the schemes to check first. It is a fixed order, and never called the best. */
  first: boolean
  facts: Record<string, string | number>
  onFill: FillStart
  onDocuments: () => void
}

function ResultCard({ ui, lang, result, first, facts, onFill, onDocuments }: CardProps) {
  const [open, setOpen] = useState(false)
  const [tabFailed, setTabFailed] = useState(false)
  const ineligible = result.outcome === 'appears_ineligible'
  // Amounts, how to apply, documents and forms appear only for a reviewed rule that has not been ruled out.
  const actionable = result.reviewed && !ineligible
  const { agentForm, widgetForm } = useForms(result.scheme_id)
  const form = actionable ? (agentForm ?? widgetForm) : undefined
  const flag = 'min-h-12 rounded-lg border border-warn-line bg-warn-tint px-2 font-semibold text-warn'

  async function tab() {
    setTabFailed(false)
    setTabFailed(!(await openInTab(widgetForm!, lang, facts)))
  }

  return (
    <article data-scheme={result.scheme_id} data-outcome={result.outcome} className={`flex animate-arrive flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border-2 bg-surface px-3 py-2 ${first ? 'border-fill-edge' : 'border-line'}`}>
      <div className="min-w-0 flex-1 basis-44">
        <h4 className="text-lg leading-snug font-bold">{result.name[lang]}</h4>
        <p className="flex flex-wrap gap-x-2 leading-snug">
          {first && <span className="font-bold text-brand">{ui.agent_check_first.replace('{name}', '').replace(/[:\s]+\.?$/, '')}</span>}
          {/* One amount is shown here. Several depend on different things, so picking one would mislead. */}
          {!ineligible && result.amounts.length === 1 && <span>{result.amounts[0][lang]}</span>}
          {!ineligible && result.amounts.length > 1 && <span lang="en">{result.amounts.length} amounts listed in the details</span>}
          {!result.reviewed && <span className="font-semibold text-danger">{ui.not_reviewed}</span>}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 *:!w-auto *:!px-2.5">
        {result.conflicts.length > 0 && (
          <button type="button" lang="en" className={flag} onClick={() => setOpen(true)}>⚠ Sources differ ({result.conflicts.length})</button>
        )}
        {!ineligible && result.checks.length > 0 && (
          <button type="button" lang="en" className={flag} onClick={() => setOpen(true)}>To be checked ({result.checks.length})</button>
        )}
        <button type="button" lang="en" data-more className={`${secondary} !rounded-lg !py-1`} aria-expanded={open} onClick={() => setOpen(!open)}>
          Why and details <Icon name="down" className={`inline size-4 ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {form && (
        <div className="flex basis-full flex-wrap items-center gap-x-3 gap-y-1">
          <button
            type="button"
            className={`${primary} !w-auto !rounded-lg !py-1`}
            {...(agentForm ? { 'data-form': form.form_id } : { 'data-tab': form.form_id })}
            onClick={() => (agentForm ? onFill(agentForm, facts) : tab())}
          >
            {ui.fill_button}
          </button>
          {form.demo && <p className="min-w-0 flex-1 basis-56 font-semibold text-danger">{ui.fill_demo_note}</p>}
        </div>
      )}
      {tabFailed && <p role="alert" className="basis-full font-semibold text-danger">{ui.fill_error}</p>}
      {open && (
        <div className="basis-full border-t border-line pt-1">
          {!ineligible && result.amounts.length > 0 && (
            <>
              <h5 className="mt-3 font-bold">{ui.amounts}</h5>
              <ul className="list-disc pl-5">{result.amounts.map((amount) => <li key={amount.en}>{amount[lang]}</li>)}</ul>
            </>
          )}
          {result.conditions.length > 0 && (
            <>
              <h5 className="mt-3 font-bold">{ui.reasons}</h5>
              <ul>
                {result.conditions.map((condition) => (
                  <li key={condition.id} className="border-b border-line py-1">
                    {condition.text[lang]}: <strong>{ui[`status_${condition.status}`]}</strong>
                  </li>
                ))}
              </ul>
            </>
          )}
          {!ineligible && <Checks ui={ui} lang={lang} result={result} />}
          <Conflicts ui={ui} lang={lang} result={result} />
          {actionable && (
            <>
              <h5 className="mt-3 font-bold">{ui.apply}</h5>
              <p>{result.apply.text[lang]}</p>
              {result.apply.service_code && <p>{ui.service_code}: {result.apply.service_code}</p>}
              {result.apply.charge_rupees !== null && <p>{ui.charge}: ₹{result.apply.charge_rupees}</p>}
            </>
          )}
          <Sources ui={ui} result={result} />
          {actionable && (
            <button type="button" className={`${secondary} mt-2 !w-auto`} onClick={onDocuments}>{ui.documents_button}</button>
          )}
          {actionable && agentForm && widgetForm && (
            <div className="mt-2">
              <p>{ui.fill_note}</p>
              <button type="button" className={`${secondary} mt-2 !w-auto`} data-tab={widgetForm.form_id} onClick={tab}>{ui.fill_tab_button}</button>
            </div>
          )}
        </div>
      )}
    </article>
  )
}

type Props = {
  ui: Content['ui']
  lang: Lang
  schemes: SchemeInfo[]
  questions: Question[]
  /** Only the questions that are shown, as the server counts them. */
  visible: Question[]
  answers: Answers
  /** The question being asked, so the schemes that use it can light up. */
  asking: string | null
  /** From the server, and only after the person has confirmed. Nothing about eligibility shows before that. */
  results: Result[] | null
  first: First | null
  facts: Record<string, string | number>
  /** The answer to a question of the person's own. */
  found: { id: number; reply: Reply } | null
  /** The scheme whose document checklist is open. */
  documents: string | null
  onDocuments: (schemeId: string | null) => void
  panel: PanelName
  onEdit: (id: string) => void
  confirm: { label: string; busy: boolean; onClick: () => void } | null
  /** Answers can still change: say that nothing has been checked yet. */
  locked: boolean
  onFill: FillStart
  /** Where the live form is put once filling starts. */
  formHost: (element: HTMLDivElement | null) => void
  filling: boolean
  expanded: boolean
  onExpand: () => void
}

export default function Workspace(props: Props) {
  const { ui, lang, schemes, questions, visible, answers, asking, results, first, facts, found, documents, onDocuments, panel, onEdit, confirm, locked, onFill, formHost, filling, expanded, onExpand } = props
  const noted = visible.filter((q) => answers[q.id] !== undefined)
  const heading =
    panel === 'form' ? ui.fill_dock_title : panel === 'details' ? ui.details_title : panel === 'answer' ? ui.answer_title
    : results ? ui.results_title : 'Benefits Urimai covers'
  const about = panel === 'form' ? ui.fill_dock_live : panel === 'benefits' && !results ? 'Nothing is checked until you confirm your answers.' : ''
  const checklist = documents ? results?.find((r) => r.scheme_id === documents) : undefined

  const list = useRef<HTMLDivElement>(null)
  // A highlight no one can see does not help. Only this list scrolls, never the page.
  useEffect(() => {
    const box = list.current
    const lit = [...(box?.querySelectorAll<HTMLElement>('[data-lit=true]') ?? [])]
    const inView = (card: HTMLElement) => card.offsetTop >= box!.scrollTop && card.offsetTop + card.offsetHeight <= box!.scrollTop + box!.clientHeight
    if (box && lit.length && !lit.some(inView)) box.scrollTo({ top: lit[0].offsetTop - 12, behavior: 'smooth' })
  }, [asking, panel])

  const isFirst = (result: Result) => Boolean(first?.scheme_ids.includes(result.scheme_id))

  function group(outcome: Result['outcome']) {
    const matching = (results ?? []).filter((r) => r.outcome === outcome)
    if (outcome === 'potentially_eligible') matching.sort((a, b) => Number(isFirst(b)) - Number(isFirst(a)))
    if (matching.length === 0) return null
    const cards = (
      <div className="cards mt-2">
        {matching.map((result) => (
          <ResultCard key={result.scheme_id} ui={ui} lang={lang} result={result} first={isFirst(result)} facts={facts} onFill={onFill} onDocuments={() => onDocuments(result.scheme_id)} />
        ))}
      </div>
    )
    const title = `${ui[`outcome_${outcome}`]} (${matching.length})`
    // Benefits that appear not to apply stay closed, unless there is nothing else to show.
    return outcome === 'appears_ineligible' ? (
      <details className="mt-5" open={matching.length === results!.length}>
        <summary className="min-h-12 content-center text-lg font-bold">{title}</summary>
        {cards}
      </details>
    ) : (
      <section className="mt-5 first:mt-2">
        <h3 className="text-lg font-bold">{title}</h3>
        {cards}
      </section>
    )
  }

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-16 items-center gap-3 border-b border-divide px-5 py-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-2xl leading-tight font-bold">{heading}</h2>
            {about && <p className="text-muted max-[860px]:hidden">{about}</p>}
          </div>
          <button type="button" lang="en" className="min-h-12 rounded-xl border border-edge px-4 font-semibold text-brand hover:bg-tint max-[860px]:hidden" aria-pressed={expanded} onClick={onExpand}>
            {expanded ? 'Shrink' : 'Expand'}
          </button>
        </header>

        <div ref={list} className={panel === 'benefits' ? 'relative min-h-0 flex-1 overflow-y-auto px-5 pt-3 pb-6' : 'hidden'}>
          {checklist ? (
            <Documents key={checklist.scheme_id} ui={ui} lang={lang} result={checklist} onBack={() => onDocuments(null)} />
          ) : results ? (
            <>
              <p className="rounded-xl bg-tint p-3"><strong>{ui.no_guarantee}</strong> {ui.amounts_note}</p>
              {first?.note && <p data-first={first.key} className={`${warning} mt-2`}>{first.note}</p>}
              {group('potentially_eligible')}
              {group('needs_more_information')}
              {group('appears_ineligible')}
            </>
          ) : (
            <>
              <ul className="trail">
                <li aria-hidden="true" className="spine" />
                {schemes.map((scheme) => {
                  const lit = asking !== null && uses(scheme, asking)
                  const { noted: done, total } = progress(scheme, questions, answers)
                  return (
                    <li key={scheme.id} data-scheme={scheme.id} data-lit={lit} className="trail-card">
                      <span aria-hidden="true" className="node" />
                      <h3 className="min-w-0 flex-1 basis-52 text-lg leading-snug font-bold">{scheme.name[lang]}</h3>
                      {/* Right-aligned, with the counts in one column, so the answers can be compared down the list. */}
                      <p lang="en" className="ml-auto flex items-center justify-end gap-3 text-muted">
                        {lit && <span className="font-semibold text-brand">Uses this question</span>}
                        <span aria-hidden="true" className="flex gap-1">
                          {Array.from({ length: total }, (_, d) => <b key={d} className={`dot ${d < done ? 'dot-on' : ''}`} />)}
                        </span>
                        <span className="min-w-[6.5em] text-right tabular-nums">{done} of {total} noted</span>
                      </p>
                    </li>
                  )
                })}
              </ul>
              {schemes.length > 0 && <p lang="en" className="mt-4 text-muted">These {schemes.length} only. This is not every government benefit.</p>}
            </>
          )}
        </div>

        {/* The live form is put here. It stays loaded while other panels are looked at. */}
        <div ref={formHost} className={panel === 'form' && filling ? 'flex min-h-0 flex-1 flex-col' : 'hidden'} />

        <div className={panel === 'details' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
            <Details ui={ui} questions={noted} answers={answers} onEdit={onEdit} />
            {locked && noted.length > 0 && (
              <p className="mt-4 flex items-center gap-2 rounded-xl bg-tint p-3 text-muted">
                <Icon name="lock" /> {ui.details_locked}
              </p>
            )}
          </div>
          {confirm && (
            // The confirm button is here too, so nobody confirms what they cannot see.
            <div className="border-t border-line p-3">
              <button type="button" className={primary} data-quick="confirm" disabled={confirm.busy} onClick={confirm.onClick}>{confirm.label}</button>
            </div>
          )}
        </div>

        <div className={panel === 'answer' ? 'min-h-0 flex-1 overflow-y-auto px-5 pt-3 pb-6' : 'hidden'}>
          {found && (
            <div className="flex flex-col gap-3">
              {/* Said in the conversation too; repeated here because a phone shows one side at a time. */}
              <p>{found.reply.text}</p>
              <Answer key={found.id} ui={ui} lang={lang} reply={found.reply} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
