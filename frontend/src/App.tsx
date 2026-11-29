import { useEffect, useRef, useState } from 'react'
import { askUrimai, ChatError, checkEligibility, getContent, getHealth, type Content, type Lang, type Reply, type Result } from './api'
import Answer from './journey/Answer'
import { answerLabel, toFacts, visibleQuestions, type Answers } from './journey/answers'
import Chat, { Bot, type Turn } from './journey/Chat'
import Conversation from './journey/Conversation'
import Documents from './journey/Documents'
import Icon from './journey/icons'
import Language from './journey/Language'
import Mic from './journey/Mic'
import Questions from './journey/Questions'
import Results from './journey/Results'
import Sheet, { Details } from './journey/Sheet'
import Talk from './journey/Talk'
import ThemeMenu from './journey/ThemeMenu'
import Top from './journey/Top'
import { chip, primary, title } from './journey/ui'
import { getSuggestions, hush, nextQuestion, say, type Suggestions } from './voice'

const UNREACHABLE = 'Cannot reach the Urimai server'

type Step =
  | { name: 'language' }
  | { name: 'chat' }
  | { name: 'conversation' }
  | { name: 'talk' }
  // `walkingBack`: reached with Back from the confirm screen after talking, so Back keeps going backwards.
  | { name: 'question'; id: string; editing: boolean; walkingBack?: boolean }
  | { name: 'confirm' }
  // `all`: the full list instead of the top suggestions.
  | { name: 'results'; all?: boolean }
  | { name: 'documents'; schemeId: string; all?: boolean }

/** Asks the backend what is configured and returns a notice to show, if any. */
function useServerNotice() {
  const [notice, setNotice] = useState('')
  const [voiceReady, setVoiceReady] = useState(false)

  useEffect(() => {
    getHealth()
      .then((health) => {
        setVoiceReady(health.voice_ready)
        setNotice(health.voice_ready ? '' : 'Sarvam key not set')
      })
      .catch(() => setNotice(UNREACHABLE))
  }, [])

  return { notice, voiceReady }
}

export default function App() {
  const [lang, setLang] = useState<Lang>('en')
  // `other` is the same text in the other language, for the second line of each chat bubble.
  const [loaded, setLoaded] = useState<{ lang: Lang; content: Content; other: Content } | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [step, setStep] = useState<Step>({ name: 'language' })
  const [answers, setAnswers] = useState<Answers>({})
  const [results, setResults] = useState<Result[]>([])
  const [busy, setBusy] = useState(false)
  const [checkFailed, setCheckFailed] = useState(false)
  const { notice, voiceReady } = useServerNotice()
  // True once the person chose to talk; results are then also summed up and spoken.
  const [spokenJourney, setSpokenJourney] = useState(false)
  const [top, setTop] = useState<Suggestions | null>(null)
  // The conversation so far, kept here so it stays on screen from one step to the next. Held in memory only.
  const [log, setLog] = useState<Turn[]>([])
  const [change, setChange] = useState<{ id: string } | null>(null)
  // After confirming, the right side shows the schemes or the details; at any step it can show a searched answer.
  const [side, setSide] = useState<'schemes' | 'details' | 'answer'>('schemes')
  // The latest searched answer that has something to show. `id` makes a new one start at the top.
  const [found, setFound] = useState<{ id: number; reply: Reply; ui: Content['ui']; lang: Lang } | null>(null)
  const answerId = useRef(0)
  // On a phone only one side fits, so these are tabs.
  const [tab, setTab] = useState<'talk' | 'side'>('talk')
  // What the last searched answer was about, so a follow-up has a subject.
  const about = useRef<string | null>(null)
  const [asking, setAsking] = useState(false)
  // In chat, nothing recorded is sent anywhere until the person has read where it goes and agreed.
  const [chatVoice, setChatVoice] = useState<'off' | 'asking' | 'on'>('off')
  // Goes up whenever the conversation starts again, so a late searched answer is dropped.
  const chatRun = useRef(0)
  // Goes up whenever answers may change, so a late reply about older answers is ignored.
  const run = useRef(0)

  useEffect(() => {
    let current = true
    setLoadFailed(false)
    Promise.all([getContent(lang), getContent(lang === 'en' ? 'ta' : 'en')])
      .then(([content, other]) => current && setLoaded({ lang, content, other }))
      .catch(() => current && setLoadFailed(true))
    return () => {
      current = false
    }
  }, [lang])

  // Lines to say once the confirm screen is up. Said here because the conversation screen stops its own voice as it closes.
  const announce = useRef<string[] | null>(null)
  useEffect(() => {
    if (step.name === 'confirm' && announce.current) {
      say(announce.current, loaded?.lang ?? 'en')
      announce.current = null
    }
  }, [step])

  // Once the person answers or moves on, the right side goes back to the journey. The search answer stays a tap away.
  useEffect(() => setSide((current) => (current === 'answer' ? 'schemes' : current)), [step, answers])

  // On a phone, show the details to be checked before anyone is asked to confirm them.
  useEffect(() => {
    if (step.name === 'confirm') setTab('side')
  }, [step])

  const content = loaded?.content ?? null
  const shownLang = loaded?.lang ?? 'en'
  const other = loaded?.other ?? null
  const otherLang = shownLang === 'en' ? 'ta' : 'en'
  const visible = content ? visibleQuestions(content.questions, answers) : []
  // A spoken conversation skips questions that cannot change a result, so only answered ones are listed.
  const answered = visible.filter((q) => answers[q.id] !== undefined)
  const addToLog = (turns: Turn[]) => setLog((earlier) => [...earlier, ...turns])

  /** Anything worked out from the old answers is thrown away. */
  function clearResults() {
    run.current++
    hush()
    setResults([])
    setTop(null)
    setBusy(false)
    setCheckFailed(false)
    setSide('schemes')
  }

  function restart() {
    clearResults()
    forgetChat()
    setAnswers({})
    setLog([])
    setChange(null)
    setTab('talk')
    setStep({ name: 'language' })
  }

  function forgetChat() {
    chatRun.current++
    about.current = null
    setAsking(false)
    setChatVoice('off')
    setFound(null)
  }

  /**
   * Searches for what the person typed or said, and adds both sides to the conversation.
   * `quiet` keeps "that is not in my documents" out of it, for a reply that may have been a muddled answer.
   * Returns false when nothing was found.
   */
  async function ask(said: string, aloud: boolean, quiet = false): Promise<boolean> {
    hush()
    const mine = chatRun.current
    const ui = content!.ui
    const me: Turn = { from: 'me', text: said, spoken: aloud }
    if (!quiet) addToLog([me])
    setAsking(true)
    try {
      const reply = await askUrimai(shownLang, said, about.current)
      if (mine !== chatRun.current) return true
      about.current = reply.about
      const covered = reply.kind !== 'outside'
      if (quiet && !covered) return false
      addToLog([...(quiet ? [me] : []), { from: 'urimai', text: reply.text }])
      // Cards and passages go on the right. With none, the last ones are cleared so they do not look like this answer.
      const shows = reply.results.length > 0 || reply.passages.length > 0
      setFound(shows ? { id: ++answerId.current, reply, ui, lang: shownLang } : null)
      if (shows) {
        setSide('answer')
        setTab('side') // on a phone only one side fits
      }
      // Spoken only to someone who spoke.
      if (aloud) say([reply.speech], shownLang)
      return covered
    } catch (error) {
      if (mine !== chatRun.current || quiet) return false
      const unavailable = error instanceof ChatError && error.status === 503
      setFound(null)
      addToLog([{ from: 'urimai', text: unavailable ? ui.chat_unavailable : ui.error_check }])
      return false
    } finally {
      if (mine === chatRun.current) setAsking(false)
    }
  }

  function edit(id: string) {
    clearResults()
    setTab('talk')
    // While talking, the conversation asks again itself, so the microphone stays.
    if (step.name === 'talk') setChange({ id })
    else setStep({ name: 'question', id, editing: true })
  }

  function answer(id: string, value: string, editing: boolean) {
    const next = { ...answers, [id]: value }
    const question = content!.questions.find((q) => q.id === id)!
    addToLog([
      { from: 'urimai', text: question.text, sub: other!.questions.find((q) => q.id === id)!.text },
      { from: 'me', text: answerLabel(question, value, content!.ui.dont_know) },
    ])
    setAnswers(next)
    const list = visibleQuestions(content!.questions, next)
    if (spokenJourney && editing) return afterSpokenEdit(list, next)
    const position = list.findIndex((q) => q.id === id)
    // While editing, only stop at questions that became visible and have no answer yet.
    const following = editing ? list.find((q) => next[q.id] === undefined) : list[position + 1]
    setStep(following ? { name: 'question', id: following.id, editing } : { name: 'confirm' })
  }

  /** A spoken conversation left some questions unasked on purpose: after a change, ask only what now matters. */
  async function afterSpokenEdit(list: Content['questions'], next: Answers) {
    const skipped = list.filter((q) => q.type === 'number' && next[q.id] === 'unknown').map((q) => q.id)
    const mine = ++run.current
    try {
      const { question_id } = await nextQuestion(toFacts(list, next), skipped)
      if (mine === run.current) setStep(question_id ? { name: 'question', id: question_id, editing: true } : { name: 'confirm' })
    } catch {
      if (mine === run.current) setStep({ name: 'confirm' })
    }
  }

  function back(id: string, editing: boolean, walkingBack?: boolean) {
    if (walkingBack) {
      // Through the answered questions to the start, so there is always a way out.
      const asked = visible.filter((q) => answers[q.id] !== undefined)
      const before = asked[asked.findIndex((q) => q.id === id) - 1]
      return setStep(before ? { name: 'question', id: before.id, editing: true, walkingBack } : { name: 'language' })
    }
    if (editing) return setStep({ name: 'confirm' })
    const previous = visible[visible.findIndex((q) => q.id === id) - 1]
    setStep(previous ? { name: 'question', id: previous.id, editing } : { name: 'language' })
  }

  async function confirm() {
    const mine = ++run.current
    setBusy(true)
    setCheckFailed(false)
    try {
      const facts = toFacts(visible, answers)
      const [found, suggested] = await Promise.all([
        checkEligibility(facts),
        // The summary is extra: if it fails, the full results still show.
        getSuggestions(facts, shownLang).catch(() => null),
      ])
      if (mine !== run.current) return
      addToLog([
        { from: 'urimai', text: content!.ui.confirm_title, sub: other!.ui.confirm_title },
        { from: 'me', text: content!.ui.see_results },
      ])
      setResults(found)
      setTop(suggested)
      setSide('schemes')
      setTab('side')
      setStep({ name: 'results' })
      // Read aloud only to someone who chose to talk.
      if (suggested && spokenJourney) say(suggested.speech, shownLang)
    } catch {
      if (mine === run.current) setCheckFailed(true)
    } finally {
      if (mine === run.current) setBusy(false)
    }
  }

  /** The eligibility questions, from the start screen or from the chat. */
  function startQuestions() {
    setSpokenJourney(false)
    clearResults()
    setTab('talk')
    setStep({ name: 'question', id: visible[0].id, editing: false })
  }

  const confirmed = step.name === 'results' || step.name === 'documents'
  const confirmButton = content && (
    <button type="button" className={primary} onClick={confirm} disabled={busy}>
      {busy ? content.ui.checking : checkFailed ? content.ui.try_again : content.ui.see_results}
    </button>
  )

  function conversation(content: Content, other: Content) {
    const ui = content.ui
    // The typing box for questions, shown wherever the microphone is not already answering something.
    const askBox = (voice = false) => (
      <Mic key={`ask-${shownLang}`} ui={ui} otherUi={other.ui} lang={shownLang} busy={asking} voice={voice} hint={ui.chat_input} onSaid={(text, aloud) => ask(text, aloud)} />
    )
    if (step.name === 'chat') {
      return (
        <Chat
          log={log}
          subLang={otherLang}
          at="chat"
          mic={askBox(voiceReady && chatVoice === 'on')}
          replies={
            <>
              <button type="button" className={chip} onClick={startQuestions}>
                {ui.check_button}
              </button>
              {voiceReady && chatVoice === 'off' && (
                <button type="button" className={chip} onClick={() => setChatVoice('asking')}>
                  {ui.chat_use_voice}
                </button>
              )}
              {chatVoice === 'asking' && (
                <button type="button" className={primary} onClick={() => setChatVoice('on')}>
                  {ui.chat_voice_agree}
                </button>
              )}
            </>
          }
        >
          {log.length === 0 && (
            <Bot sub={other.ui.chat_hello} subLang={otherLang}>
              {ui.chat_hello}
            </Bot>
          )}
          {chatVoice === 'asking' && (
            <Bot sub={other.ui.chat_voice_consent} subLang={otherLang}>
              {ui.chat_voice_consent}
            </Bot>
          )}
          {asking && (
            <p role="status" className="text-muted">
              {ui.chat_searching}
            </p>
          )}
        </Chat>
      )
    }
    if (step.name === 'talk') {
      return (
        <Talk
          content={content}
          other={other}
          lang={shownLang}
          answers={answers}
          onAnswers={setAnswers}
          log={log}
          onLog={addToLog}
          onAsk={(said, aloud) => ask(said, aloud, !said.trim().endsWith('?'))}
          change={change}
          onFinished={(speech) => {
            announce.current = speech
            setStep({ name: 'confirm' })
          }}
          onLeave={() => {
            hush()
            setStep({ name: 'language' })
          }}
        />
      )
    }
    if (step.name === 'question') {
      const position = visible.findIndex((q) => q.id === step.id)
      const question = visible[position]
      return (
        <Questions
          key={question.id}
          ui={ui}
          question={question}
          position={position + 1}
          total={spokenJourney ? 0 : visible.length}
          answer={answers[question.id]}
          onAnswer={(value) => answer(question.id, value, step.editing)}
          onBack={() => back(question.id, step.editing, step.walkingBack)}
          log={log}
          sub={other.questions.find((q) => q.id === question.id)!.text}
          subLang={otherLang}
          mic={askBox()}
        />
      )
    }
    if (step.name === 'confirm') {
      return (
        <Chat
          log={log}
          subLang={otherLang}
          at="confirm"
          mic={askBox()}
          replies={
            <>
              {confirmButton}
              <button
                type="button"
                className={chip}
                onClick={() => {
                  clearResults()
                  // After talking, go back to the last answered question and return here once it is answered.
                  const asked = spokenJourney ? answered : visible
                  setTab('talk')
                  setStep({ name: 'question', id: (asked.at(-1) ?? visible[0]).id, editing: spokenJourney, walkingBack: spokenJourney })
                }}
              >
                ← {ui.back}
              </button>
              {voiceReady && spokenJourney && (
                <button type="button" className={chip} onClick={() => say([ui.say_confirm], shownLang)}>
                  {ui.replay}
                </button>
              )}
            </>
          }
        >
          <Bot sub={`${other.ui.confirm_title}. ${other.ui.confirm_help}`} subLang={otherLang}>
            <strong>{ui.confirm_title}.</strong> {ui.confirm_help}
          </Bot>
          {checkFailed && (
            <p role="alert" className="text-danger">
              {ui.error_check}
            </p>
          )}
        </Chat>
      )
    }
    const closing = top?.suggestions.length ? 'say_intro' : top ? null : 'results_title'
    return (
      <Chat
        log={log}
        subLang={otherLang}
        at="results"
        mic={askBox()}
        replies={
          voiceReady && top ? (
            <button type="button" className={chip} onClick={() => say(top.speech, shownLang)}>
              {ui.replay}
            </button>
          ) : undefined
        }
      >
        <Bot sub={closing ? other.ui[closing] : undefined} subLang={otherLang}>
          {closing ? ui[closing] : top!.speech[0]}
        </Bot>
      </Chat>
    )
  }

  function summary(content: Content) {
    const ui = content.ui
    const chatting = step.name === 'chat'
    const showing = chatting || (side === 'answer' && found) ? 'answer' : !confirmed ? 'details' : side === 'details' ? 'details' : 'schemes'
    // What can be switched between here. Chat has only the search answer.
    const views = chatting ? [] : [...(confirmed ? (['schemes', 'details'] as const) : (['details'] as const)), ...(found ? (['answer'] as const) : [])]
    const names = { schemes: ui.step_schemes, details: ui.details_title, answer: ui.answer_tab }
    const head = (
      <>
        <h2 className={title}>{showing === 'schemes' ? ui.suggestions_title : showing === 'details' ? ui.details_title : ui.answer_title}</h2>
        {views.length > 1 ? (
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
        ) : chatting ? null : (
          <span className="rounded-full bg-tint px-3 py-1 font-semibold text-brand">
            {ui.details_count.replace('{count}', String(answered.length))}
          </span>
        )}
      </>
    )
    const district = visible.find((q) => q.id === 'district')
    const documents = (schemeId: string, all?: boolean) => setStep({ name: 'documents', schemeId, all })

    function body() {
      if (showing === 'answer') {
        if (!found) return <p className="py-10 text-center text-muted">{ui.chat_hello}</p>
        return (
          <div className="flex flex-col gap-3 pt-3">
            {/* Said in the conversation too; repeated here because a phone shows one side at a time. */}
            <p>{found.reply.text}</p>
            <Answer ui={found.ui} lang={found.lang} reply={found.reply} />
          </div>
        )
      }
      if (showing === 'details') {
        return (
          <>
            <Details ui={ui} questions={answered} answers={answers} onEdit={edit} />
            {!confirmed && answered.length > 0 && (
              <p className="mt-4 flex items-center gap-2 rounded-xl bg-page p-3 text-muted">
                <Icon name="lock" /> {ui.details_locked}
              </p>
            )}
          </>
        )
      }
      if (step.name === 'documents') {
        const result = results.find((r) => r.scheme_id === step.schemeId)!
        return <Documents key={step.schemeId} ui={ui} lang={shownLang} result={result} onBack={() => setStep({ name: 'results', all: step.all })} />
      }
      if (step.name !== 'results') return null
      if (top && !step.all) {
        return (
          <Top
            ui={ui}
            lang={shownLang}
            found={top}
            results={results}
            voiceReady={voiceReady}
            facts={toFacts(visible, answers)}
            onDocuments={(schemeId) => documents(schemeId)}
            onAll={() => setStep({ name: 'results', all: true })}
          />
        )
      }
      return (
        <Results
          ui={ui}
          lang={shownLang}
          results={results}
          district={
            district && answers.district && answers.district !== 'unknown'
              ? answerLabel(district, answers.district, ui.dont_know)
              : ''
          }
          facts={toFacts(visible, answers)}
          onDocuments={(schemeId) => documents(schemeId, true)}
          onBack={top ? () => setStep({ name: 'results' }) : undefined}
        />
      )
    }

    return (
      <Sheet
        head={head}
        view={`${showing}-${step.name}-${step.name === 'results' && step.all}-${showing === 'answer' && found?.id}`}
        notice={
          showing === 'schemes' ? (
            <p>
              <strong>{ui.no_guarantee}</strong> {ui.amounts_note}
            </p>
          ) : undefined
        }
        footer={
          // On a phone the conversation is on the other tab, so the confirm button is here too.
          // Only beside the details: nobody is asked to confirm what they are not looking at.
          step.name === 'confirm' && showing === 'details' ? <div className="border-t border-line p-3 min-[800px]:hidden">{confirmButton}</div> : undefined
        }
      >
        {body()}
      </Sheet>
    )
  }

  /** The conversation card: who is talking, how far along, and what Urimai will never do. */
  function journey(content: Content, other: Content) {
    const ui = content.ui
    const chatting = step.name === 'chat'
    const stage = confirmed ? 'step_schemes' : step.name === 'confirm' ? 'step_confirm' : 'step_talk'
    const total = stage === 'step_talk' ? visible.length : answered.length
    const done = answered.length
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
              {name === 'talk'
                ? chatting ? ui.tab_chat : ui.step_talk
                : chatting ? ui.tab_benefits : side === 'answer' && found ? ui.answer_tab : confirmed ? ui.step_schemes : ui.details_title}
            </button>
          ))}
        </nav>
        <main lang={shownLang} className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] gap-4 p-3 min-[800px]:grid-cols-[48fr_52fr]">
          <section aria-label={ui.step_talk} className={`${hidden('talk')} flex min-h-0 flex-col overflow-hidden rounded-3xl border border-line bg-surface shadow-soft`}>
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
              <button type="button" onClick={restart} aria-label={ui.start_again} title={ui.start_again} className="grid size-12 shrink-0 place-items-center rounded-full hover:bg-white/15">
                <Icon name="again" />
              </button>
            </header>
            {!chatting && <div className="border-b border-line px-4 pt-1 pb-2">
              <p className="text-muted">
                {ui[stage]} · {done} / {total}
              </p>
              <div className="h-1.5 overflow-hidden rounded-full bg-line">
                <div className="h-full rounded-full bg-fill transition-all" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
              </div>
            </div>}
            {conversation(content, other)}
            <p className="border-t border-line px-3 py-1 text-center text-muted max-[800px]:hidden">{ui.safety_note}</p>
          </section>
          <aside className={`${hidden('side')} flex min-h-0 flex-col`}>{summary(content)}</aside>
        </main>
      </>
    )
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-page text-ink">
      {step.name === 'language' || !content || !other ? (
        <main lang={shownLang} className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">
          <div className="m-auto flex w-full max-w-md flex-col items-center gap-4 rounded-3xl border border-line bg-surface p-6 shadow-soft">
            <div className="flex w-full items-center">
              <span className="size-12 shrink-0" />
              <h1 className="flex-1 text-center text-3xl font-bold text-brand">Urimai</h1>
              {content ? (
                <ThemeMenu ui={content.ui} className="grid size-12 shrink-0 place-items-center rounded-full border border-edge text-brand hover:bg-tint" />
              ) : (
                <span className="size-12 shrink-0" />
              )}
            </div>
            <Language
              lang={lang}
              content={content}
              voiceReady={voiceReady}
              onLanguage={setLang}
              onStart={() => {
                restart()
                setStep({ name: 'conversation' })
              }}
              onTalk={() => {
                setSpokenJourney(true)
                clearResults()
                forgetChat()
                setAnswers({})
                setLog([])
                setChange(null)
                setTab('talk')
                setStep({ name: 'talk' })
              }}
            />
          </div>
        </main>
      ) : step.name === 'conversation' ? (
        <Conversation ui={content.ui} content={content} other={other} lang={shownLang} voiceReady={voiceReady} onRestart={restart} />
      ) : (
        journey(content, other)
      )}
      <p role="status" className="px-3 pb-1 text-center font-medium text-warn empty:hidden">
        {loadFailed ? UNREACHABLE : notice}
      </p>
    </div>
  )
}
