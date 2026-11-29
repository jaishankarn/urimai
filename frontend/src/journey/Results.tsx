/** The parts of a checked result that more than one screen shows. */
import type { Content, Lang, Result } from '../api'
import Icon from './icons'
import { warning } from './ui'

type PartProps = { ui: Content['ui']; lang: Lang; result: Result }
const heading = 'mt-3 font-bold'

export function Checks({ ui, lang, result }: PartProps) {
  if (result.checks.length === 0) return null
  return (
    <>
      <h5 className={heading}>{ui.checks}</h5>
      <ul className="list-disc pl-5">
        {result.checks.map((check) => (
          <li key={check.id}>{check.text[lang]}</li>
        ))}
      </ul>
    </>
  )
}

export function Conflicts({ ui, lang, result }: PartProps) {
  if (result.conflicts.length === 0) return null
  return (
    <div className={`${warning} mt-3`}>
      <h5 className="flex items-start gap-2 font-bold text-warn">
        <Icon name="alert" className="mt-0.5 size-5" /> {ui.conflicts}
      </h5>
      <ul className="list-disc pl-5">
        {result.conflicts.map((conflict) => (
          <li key={conflict.id}>{conflict.text[lang]}</li>
        ))}
      </ul>
    </div>
  )
}

export function Sources({ ui, result }: { ui: Content['ui']; result: Result }) {
  return (
    <details className="mt-3">
      <summary className="min-h-12 content-center font-semibold text-brand">
        {ui.sources} ({result.sources.length})
      </summary>
      <ul className="flex flex-col gap-2">
        {result.sources.map((source) => (
          <li key={source.id} className="break-words">
            <a className="text-brand underline" href={source.url} target="_blank" rel="noreferrer">
              {source.title}
            </a>
            <br />
            {ui.source_date}: {source.source_date ?? ui.date_unknown} · {ui.checked_on}: {source.checked_on}
          </li>
        ))}
      </ul>
    </details>
  )
}
