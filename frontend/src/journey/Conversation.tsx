import { useEffect, useRef, useState } from 'react'
import { agentTurn, type AgentInput, type AgentTurn } from '../agent'
import type { Content, FormSummary, Lang, Reply } from '../api'
import FillSession from '../fill/FillSession'
import { hush, say } from '../voice'
import Answer from './Answer'
import { answerLabel, visibleQuestions, type Answers } from './answers'
import Chat, { Bot, type Turn } from './Chat'
import Documents from './Documents'
import Icon from './icons'
import Mic from './Mic'
import Questions from './Questions'
import Results from './Results'
import Sheet, { Details } from './Sheet'
import ThemeMenu from './ThemeMenu'
import { chip, pill, primary, secondary, title, warning } from './ui'

type Props = {
  ui: Content['ui']
  /** The same text in the other language, for the second line of each bubble. */
  other: Content
  content: Content
  lang: Lang
  voiceReady: boolean
  onRestart: () => void
}

type Side = 'details' | 'results' | 'answer'
/** Replies that fit beside the microphone. A longer list stays in the conversation, so none of it is hidden. */
const FEW = 3

/** The one conversation with the agent: talk on the left; details, results or sources on the right. */
export default function Conversation({ ui, other, content, lang, voiceReady, onRestart }: Props) {
  const otherLang = lang === 'en' ? 'ta' : 'en'
  const [log, setLog] = useState<Turn[]>([])
  const [turn, setTurn] = useState<AgentTurn | null>(null)
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Pick<AgentTurn, 'results' | 'first' | 'facts'> | null>(null)
  const [found, setFound] = useState<{ id: number; reply: Reply } | null>(null)
  const [side, setSide] = useState<Side>('details')
  // On a phone only one side fits, so these are tabs.
  const [tab, setTab] = useState<'talk' | 'side'>('talk')
  const [documents, setDocuments] = useState<string | null>(null)
  // The application the agent is filling beside the conversation, once the person has asked for it.
  const [filling, setFilling] = useState<{ form: FormSummary; facts: Record<string, string | number> } | null>(null)
  // The right side shows the form while it is being filled, or the results when the person asks to look back.
  const [formHost, setFormHost] = useState<HTMLDivElement | null>(null)
  const [formShown, setFormShown] = useState(true)
  // Nothing recorded is sent anywhere until the person has read where it goes and agreed.
  const [voice, setVoice] = useState<'off' | 'asking' | 'on'>('off')
  // Replies are read aloud only to someone who has spoken.
  const spoke = useRef(false)
  // Goes up when the screen closes, so a late reply is dropped.
  const run = useRef(0)
  const waiting = useRef(false)
  // The question on screen. It joins the conversation above once something else is said.
  const pending = useRef<Turn | null>(null)

  async function send(input: AgentInput, mine?: { text: string; spoken?: boolean }) {
    if (waiting.current) return
    waiting.current = true
    hush()
    const current = run.current
    setBusy(true)
    const before = pending.current
    const me: Turn[] = mine ? [{ from: 'me', ...mine }] : []
    try {
      // Agreeing to voice is also what lets typed words go to the speech and AI service.
      const next = await agentTurn(lang, turn?.state ?? null, input, voice === 'on')
      if (current !== run.current) return
      const lines: Turn[] = next.messages.map((m) => ({ from: 'urimai', text: m.text, sub: m.sub ?? undefined, badge: m.badge ?? undefined }))
      const asking = next.state.stage === 'asking' ? content.questions.find((q) => q.id === next.state.asking) : undefined
      pending.current = asking && lines.at(-1)?.text === asking.text ? lines.pop()! : asking ? before : null
      const keptWaiting = pending.current === before
      setLog((earlier) => [...earlier, ...(before && !keptWaiting ? [before] : []), ...me, ...lines])
      setTurn(next)
      setDocuments(null)
      if (next.results) setOutcome({ results: next.results, first: next.first, facts: next.facts })
      else if (next.state.stage !== 'results') setOutcome(null)
      if (next.reply) setFound((last) => ({ id: (last?.id ?? 0) + 1, reply: next.reply! }))
      if (next.results) show('results', true)
      else if (next.reply) show('answer', true)
      else if (next.state.stage === 'confirm') show('details', true)
      else if (input.type !== 'start') show('details', false)
      if (mine?.spoken) spoke.current = true
      if (spoke.current) say(next.speech, lang)
    } catch {
      if (current === run.current) setLog((earlier) => [...earlier, ...me, { from: 'urimai', text: ui.error_check }])
    } finally {
      if (current === run.current) {
        waiting.current = false
        setBusy(false)
      }
    }
  }

  function show(what: Side, bringForward: boolean) {
    setSide(what)
    setTab(bringForward ? 'side' : 'talk')
  }

  useEffect(() => {
    send({ type: 'start' })
    return () => {
      run.current++
      waiting.current = false
      hush()
    }
  }, [])

  const state = turn?.state
  const stage = state?.stage ?? 'idle'
  const question = stage === 'asking' ? content.questions.find((q) => q.id === state?.asking) : undefined

  // Only answers to questions that are shown, as the server counts them.
  const answers: Answers = Object.fromEntries(Object.entries(turn?.facts ?? {}).map(([id, value]) => [id, String(value)]))
  for (const id of state?.skipped ?? []) answers[id] = 'unknown'
  const noted = visibleQuestions(content.questions, answers).filter((q) => answers[q.id] !== undefined)

  /** The voice choice, the consent for it, and the microphone with its typing box. Used by the questions and the form filling. */
  function renderMic(key: string, hint: string, onSaid: (text: string, spoken: boolean) => void) {
    return (
      <>
        {voiceReady && voice === 'off' && (
          <button type="button" className={chip} onClick={() => setVoice('asking')}>
            {ui.chat_use_voice}
          </button>
        )}
        {voice === 'asking' && (
          <div className="flex flex-col gap-2">
            <p className={warning}>
              {ui.chat_voice_consent} <span lang={otherLang} className="block text-muted">{other.ui.chat_voice_consent}</span>
            </p>
            <button type="button" className={primary} onClick={() => setVoice('on')}>
              {ui.chat_voice_agree}
            </button>
          </div>
        )}
        <Mic
          // A new key for each step throws away a recording from the step before.
          key={key}
          ui={ui}
          otherUi={other.ui}
          lang={lang}
          busy={busy}
          voice={voiceReady && voice === 'on'}
          hint={hint}
          onSaid={onSaid}
        />
      </>
    )
  }

  const mic = renderMic(question?.id ?? stage, question ? ui.type_instead : ui.chat_input, (text, spoken) => send({ type: 'message', text, spoken }, { text, spoken }))

  const quick = turn?.quick ?? []
  const replies = (style: string) =>
    quick.map((item) => (
      <button
        key={item.label}
        type="button"
        disabled={busy}
        data-quick={item.input.type}
        className={item.input.type === 'confirm' ? primary : style}
        onClick={() => send(item.input, { text: item.label })}
      >
        {item.label}
      </button>
    ))

  function conversation() {
    if (filling) {
      return <FillSession key={filling.form.form_id} ui={ui} lang={lang} form={filling.form} facts={filling.facts} history={log} renderMic={renderMic} say={(parts) => { if (spoke.current) say(parts, lang) }} heard={() => { spoke.current = true }} host={formHost} onResults={() => setFormShown(false)} onClose={() => setFilling(null)} />
    }
    if (question) {
      return (
        <Questions
          key={question.id}
          ui={ui}
          question={question}
          position={0}
          total={0}
          answer={undefined}
          onAnswer={(value) => send({ type: 'answer', question_id: question.id, value }, { text: answerLabel(question, value, ui.dont_know) })}
          onBack={() => send({ type: 'back' }, { text: ui.back })}
          onReplay={voiceReady && voice === 'on' ? () => say([question.text], lang) : undefined}
          log={log}
          sub={other.questions.find((q) => q.id === question.id)!.text}
          subLang={otherLang}
          mic={mic}
        />
      )
    }
    return (
      <Chat log={log} subLang={otherLang} at={`${stage}-${log.length}`} replies={quick.length > 0 && quick.length <= FEW ? replies(chip) : undefined} mic={mic}>
        {quick.length > FEW && <div className="flex flex-wrap gap-2">{replies(pill)}</div>}
        {busy && (
          <p role="status" className="text-muted">
            {ui.chat_searching}
          </p>
        )}
        {log.length === 0 && !busy && <Bot>{ui.chat_hello}</Bot>}
      </Chat>
    )
  }

  const views: Side[] = ['details', ...(outcome ? (['results'] as const) : []), ...(found ? (['answer'] as const) : [])]
  const showing: Side = views.includes(side) ? side : 'details'
  const names = { details: ui.details_title, results: ui.step_schemes, answer: ui.answer_tab }

  function panel() {
    if (showing === 'answer' && found) {
      return (
        <div className="flex flex-col gap-3 pt-3">
          {/* Said in the conversation too; repeated here because a phone shows one side at a time. */}
          <p>{found.reply.text}</p>
          <Answer ui={ui} lang={lang} reply={found.reply} />
        </div>
      )
    }
    if (showing === 'results' && outcome?.results) {
      const result = documents ? outcome.results.find((r) => r.scheme_id === documents) : undefined
      if (result) return <Documents key={result.scheme_id} ui={ui} lang={lang} result={result} onBack={() => setDocuments(null)} />
      const first = outcome.first
      return (
        <>
          {first && (
            <section data-first={first.key} className="mt-3 rounded-2xl border border-edge bg-tint p-4">
              <h3 className="font-bold text-brand">{ui.agent_check_first.replace('{name}', first.title)}</h3>
              {first.note && <p>{first.note}</p>}
              {first.reasons.length > 0 && <p className="mt-2">{ui.say_why.replace('{reasons}', first.reasons.join('; '))}</p>}
              {first.check && <p className="mt-2">{ui.say_check.replace('{check}', first.check)}</p>}
            </section>
          )}
          <Results ui={ui} lang={lang} results={outcome.results} district="" facts={outcome.facts} onDocuments={setDocuments} onFill={(form, facts) => { setFilling({ form, facts }); setFormShown(true); setTab('talk') }} />
        </>
      )
    }
    return (
      <>
        <Details
          ui={ui}
          questions={noted}
          answers={answers}
          onEdit={(id) => send({ type: 'change', question_id: id }, { text: `${ui.edit}: ${ui[`label_${id}`]}` })}
        />
        {stage !== 'results' && noted.length > 0 && (
          <p className="mt-4 flex items-center gap-2 rounded-xl bg-page p-3 text-muted">
            <Icon name="lock" /> {ui.details_locked}
          </p>
        )}
      </>
    )
  }

  const confirm = quick.find((item) => item.input.type === 'confirm')
  const hidden = (name: 'talk' | 'side') => (tab === name ? '' : 'max-[800px]:hidden')

  return (
    <>
      <nav className="mx-3 mt-2 flex gap-1 rounded-2xl border border-line bg-surface p-1 min-[800px]:hidden">
        {(['talk', 'side'] as const).map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={tab === name}
            onClick={() => setTab(name)}
            className="min-h-12 flex-1 rounded-xl font-semibold text-muted aria-pressed:bg-fill aria-pressed:text-on-fill"
          >
            {name === 'talk' ? ui.tab_chat : filling && formShown ? ui.fill_dock_title : names[showing]}
          </button>
        ))}
      </nav>
      <main lang={lang} className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] gap-4 p-3 min-[800px]:grid-cols-[48fr_52fr]">
        <section aria-label={ui.tab_chat} className={`${hidden('talk')} flex min-h-0 flex-col overflow-hidden rounded-3xl border border-line bg-surface shadow-soft`}>
          <header className="flex items-center gap-3 bg-head px-4 py-2 text-white">
            <span aria-hidden="true" lang="ta" className="grid size-11 shrink-0 place-items-center rounded-full bg-gold text-lg font-bold text-on-gold">
              உ
            </span>
            <div className="min-w-0 flex-1 leading-snug">
              <h1 className="text-lg font-bold">{ui.assistant_title}</h1>
              <p className="text-white/80 max-[800px]:hidden">
                {ui.assistant_sub} · <span lang={otherLang}>{other.ui.assistant_sub}</span>
              </p>
            </div>
            <ThemeMenu ui={ui} className="grid size-12 shrink-0 place-items-center rounded-full hover:bg-white/15" />
            <button type="button" onClick={onRestart} aria-label={ui.start_again} title={ui.start_again} className="grid size-12 shrink-0 place-items-center rounded-full hover:bg-white/15">
              <Icon name="again" />
            </button>
          </header>
          {conversation()}
          <p className="border-t border-line px-3 py-1 text-center text-muted max-[800px]:hidden">{ui.safety_note}</p>
        </section>
        <aside className={`${hidden('side')} flex min-h-0 flex-col gap-2`}>
          {/* The form lands here, taking the whole right side. It stays loaded while the results are looked at. */}
          <div ref={setFormHost} className={filling && formShown ? 'flex min-h-0 flex-1 flex-col' : 'hidden'} />
          {filling && !formShown && (
            <button type="button" className={secondary} onClick={() => setFormShown(true)}>
              {ui.fill_dock_show}
            </button>
          )}
          <div className={filling && formShown ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>
          <Sheet
            view={`${showing}-${found?.id}-${documents}`}
            head={
              <>
                <h2 className={title}>{showing === 'results' ? ui.results_title : showing === 'details' ? ui.details_title : ui.answer_title}</h2>
                {views.length > 1 && (
                  <div className="flex flex-wrap gap-1 rounded-2xl bg-page p-1">
                    {views.map((name) => (
                      <button
                        key={name}
                        type="button"
                        aria-pressed={showing === name}
                        onClick={() => setSide(name)}
                        className="min-h-12 rounded-xl px-4 font-semibold text-muted aria-pressed:bg-surface aria-pressed:text-brand aria-pressed:shadow-soft"
                      >
                        {names[name]}
                      </button>
                    ))}
                  </div>
                )}
              </>
            }
            notice={
              showing === 'results' ? (
                <p>
                  <strong>{ui.no_guarantee}</strong> {ui.amounts_note}
                </p>
              ) : undefined
            }
            footer={
              // On a phone the conversation is on the other tab, so the confirm button is beside the details too.
              confirm && showing === 'details' ? (
                <div className="border-t border-line p-3 min-[800px]:hidden">
                  <button type="button" className={primary} disabled={busy} onClick={() => send(confirm.input, { text: confirm.label })}>
                    {confirm.label}
                  </button>
                </div>
              ) : undefined
            }
          >
            {panel()}
          </Sheet>
          </div>
        </aside>
      </main>
    </>
  )
}
