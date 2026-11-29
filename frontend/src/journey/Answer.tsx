import type { Content, Lang, Reply, Result } from '../api'
import { Checks, Conflicts, Sources } from './Results'
import { card, warning } from './ui'

const PREVIEW_LENGTH = 280

/** One checked rule. With nothing known about the person, it says what the scheme is, never whether they get it. */
function SchemeCard({ ui, lang, result, open }: { ui: Content['ui']; lang: Lang; result: Result; open: boolean }) {
  const list = (items: { key: string; text: string }[]) => (
    <ul className="list-disc pl-5">
      {items.map((item) => (
        <li key={item.key}>{item.text}</li>
      ))}
    </ul>
  )
  const heading = 'mt-3 font-bold'
  return (
    <li className={card} data-scheme={result.scheme_id}>
      <h3 className="font-bold">{result.name[lang]}</h3>
      {!result.reviewed && <p className="mt-1 font-semibold text-danger">{ui.not_reviewed}</p>}
      {result.amounts.map((amount) => (
        <p key={amount.en} className="text-lg font-bold">
          {amount[lang]}
        </p>
      ))}
      <details open={open}>
        <summary className="min-h-12 content-center font-semibold text-brand">{ui.show_details}</summary>
        {result.conditions.length > 0 && (
          <>
            <h4 className={heading}>{ui.who_can}</h4>
            {list(result.conditions.map((c) => ({ key: c.id, text: c.text[lang] })))}
          </>
        )}
        <Checks ui={ui} lang={lang} result={result} />
        <h4 className={heading}>{ui.documents_title}</h4>
        {result.documents.note && <p>{result.documents.note[lang]}</p>}
        {list(result.documents.items.map((d) => ({ key: d.id, text: d.text[lang] })))}
        <h4 className={heading}>{ui.apply}</h4>
        <p>{result.apply.text[lang]}</p>
        {result.apply.service_code && (
          <p>
            {ui.service_code}: {result.apply.service_code}
          </p>
        )}
        {result.apply.charge_rupees !== null && (
          <p>
            {ui.charge}: ₹{result.apply.charge_rupees}
          </p>
        )}
        <Conflicts ui={ui} lang={lang} result={result} />
        <Sources ui={ui} result={result} />
      </details>
    </li>
  )
}

/** What came back for one message: checked rules, official passages, or both. */
export default function Answer({ ui, lang, reply }: { ui: Content['ui']; lang: Lang; reply: Reply }) {
  return (
    <div className="flex w-full shrink-0 flex-col gap-2" data-reply={reply.kind}>
      {reply.results.length > 0 && (
        <>
          <ul className="flex flex-col gap-2">
            {reply.results.map((result) => (
              <SchemeCard key={result.scheme_id} ui={ui} lang={lang} result={result} open={reply.results.length === 1} />
            ))}
          </ul>
          <p className={warning}>
            <strong>{ui.no_guarantee}</strong>
          </p>
        </>
      )}
      {reply.passages.map((passage) => {
        const long = passage.text.length > PREVIEW_LENGTH
        return (
          <blockquote key={passage.url + passage.text.slice(0, 80)} className={card} data-passage>
            {long ? (
              <details>
                <summary className="min-h-12 content-center break-words">
                  {passage.text.slice(0, PREVIEW_LENGTH)}… <span className="font-semibold text-brand">{ui.read_more}</span>
                </summary>
                <p className="mt-2 whitespace-pre-line break-words">{passage.text}</p>
              </details>
            ) : (
              <p className="whitespace-pre-line break-words">{passage.text}</p>
            )}
            <footer className="mt-2 break-words">
              <a className="font-semibold text-brand underline" href={passage.url} target="_blank" rel="noreferrer">
                {passage.title}
              </a>
              <br />
              {ui.source_date}: {passage.source_date ?? ui.date_unknown}
            </footer>
          </blockquote>
        )
      })}
    </div>
  )
}
