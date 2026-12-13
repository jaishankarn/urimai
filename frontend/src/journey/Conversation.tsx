import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { agentTurn, type AgentInput, type AgentTurn } from '../agent'
import { getForms, type Content, type FormSummary, type Lang, type Reply, type SchemeInfo } from '../api'
import FillSession from '../fill/FillSession'
import type { Who } from '../look'
import Companion from '../shell/Companion'
import { askMicrophone, hush, isTalking, muted, onQuiet, onVoiceLevel, say, unlockAudio } from '../voice'
import { answerLabel, visibleQuestions, worded, type Answers } from './answers'
import Chat, { Bot, type Turn } from './Chat'
import Icon from './icons'
import Mic from './Mic'
import Questions from './Questions'
import { chip, pill, primary } from './ui'
import VoiceConsent from './VoiceConsent'
import { HandsFreeSwitch, MuteButton } from './VoiceSwitches'
import Workspace, { RailButtons, type PanelName } from './Workspace'

type Props = {
  ui: Content['ui']
  /** The same text in the other language, for the second line of each bubble. */
  other: Content
  content: Content
  lang: Lang
  voiceReady: boolean
  schemes: SchemeInfo[]
  who: Who
  /** Called once the person has done something, so a change of language no longer starts the talk again. */
  onUsed: () => void
  onRestart: () => void
  /** Changes the page's language: used when the person speaks the other one, so the reply comes in theirs. */
  onLang: (lang: Lang) => void
  /** Filled with what "Talk to Urimai" does, for the button on the home section. */
  talk: MutableRefObject<(() => void) | null>
}

/** Replies that fit beside the microphone. A longer list stays in the conversation, so none of it is hidden. */
const FEW = 3

/** The product: the one conversation with the agent on the left; benefits, form, details or an answer on the right. */
export default function Conversation({ ui, other, content, lang, voiceReady, schemes, who, onUsed, onRestart, onLang, talk }: Props) {
  const otherLang = lang === 'en' ? 'ta' : 'en'
  const [log, setLog] = useState<Turn[]>([])
  const [turn, setTurn] = useState<AgentTurn | null>(null)
  const [busy, setBusy] = useState(false)
  // The person's latest message, shown while the reply is on its way. The reply puts it into the log, in order.
  const [sending, setSending] = useState<Turn | undefined>()
  const [outcome, setOutcome] = useState<Pick<AgentTurn, 'results' | 'first' | 'facts'> | null>(null)
  const [found, setFound] = useState<{ id: number; reply: Reply } | null>(null)
  const [panel, setPanel] = useState<PanelName>('benefits')
  // On a phone the conversation and the panels take turns.
  const [onChat, setOnChat] = useState(true)
  const [expanded, setExpanded] = useState(false)
  const [documents, setDocuments] = useState<string | null>(null)
  // The application the agent is filling beside the conversation, once the person has asked for it.
  const backFromForm = useRef(false)
  const [filling, setFilling] = useState<{ form: FormSummary; facts: Record<string, string | number>; name: string | null } | null>(null)
  const [formHost, setFormHost] = useState<HTMLDivElement | null>(null)
  // Nothing recorded is sent anywhere until the person has read where it goes and agreed. `joining`: they agreed,
  // and the browser is asking about the microphone.
  const [voice, setVoice] = useState<'off' | 'asking' | 'joining' | 'on'>('off')
  const chatColumn = useRef<HTMLDivElement>(null)
  // Set when the person has used the product and has since scrolled away from it.
  const [away, setAway] = useState(false)
  const used = useRef(false)
  const section = useRef<HTMLElement>(null)
  // Replies are read aloud only to someone who has spoken.
  const spoke = useRef(false)
  // Goes up when the screen closes, so a late reply is dropped.
  const run = useRef(0)
  const waiting = useRef(false)
  // The question on screen. It joins the conversation above once something else is said.
  const pending = useRef<Turn | null>(null)

  /** Opens the application beside the conversation. The form still asks first before anything is typed. */
  function openForm(form: FormSummary, facts: Record<string, string | number>) {
    markUsed()
    setFilling({ form, facts, name: turn?.state?.name ?? null })
    setPanel('form')
    setOnChat(true)
  }

  /**
   * The person asked, in words, to fill the application: opens the form for the first scheme that has one, once
   * Urimai has finished saying so (the form then asks for consent, and would cut that short).
   */
  async function fillAsked(schemeIds: string[], facts: Record<string, string | number>, current: number) {
    let form: FormSummary | undefined
    for (const id of schemeIds) {
      form = (await getForms(id).catch(() => [] as FormSummary[])).find((f) => f.agent)
      if (form) break
    }
    if (current !== run.current) return
    if (!form) {
      setLog((earlier) => [...earlier, { from: 'urimai', text: ui.fill_no_form }])
      return
    }
    if (isTalking()) {
      await new Promise<void>((done) => {
        const off = onQuiet(() => {
          off()
          done()
        })
        window.setTimeout(() => {
          off()
          done()
        }, 8000)
      })
    }
    if (current === run.current) openForm(form, facts)
  }

  function markUsed() {
    used.current = true
    onUsed()
  }

  function show(what: PanelName, bringForward: boolean) {
    setPanel(what)
    setOnChat(!bringForward)
  }

  /** `speak` is the language to answer in: the page's, or the one the person just spoke while the page catches up. */
  async function send(input: AgentInput, mine?: { text: string; spoken?: boolean }, speak: Lang = lang) {
    backFromForm.current = false
    if (waiting.current) return
    waiting.current = true
    hush()
    if (input.type !== 'start') markUsed()
    const current = run.current
    setBusy(true)
    const before = pending.current
    const me: Turn[] = mine ? [{ from: 'me', ...mine }] : []
    setSending(me[0])
    try {
      // Agreeing to voice is also what lets typed words go to the speech and AI service.
      const next = await agentTurn(speak, turn?.state ?? null, input, voice === 'on')
      if (current !== run.current) return
      const lines: Turn[] = next.messages.map((m) => ({ from: 'urimai', text: m.text, sub: m.sub ?? undefined, badge: m.badge ?? undefined }))
      const questions = speak === lang ? content.questions : other.questions
      const found = next.state.stage === 'asking' ? questions.find((q) => q.id === next.state.asking) : undefined
      const asking = found && worded(found, next.facts)
      pending.current = asking && lines.at(-1)?.text === asking.text ? lines.pop()! : asking ? before : null
      const keptWaiting = pending.current === before
      setLog((earlier) => [...earlier, ...(before && !keptWaiting ? [before] : []), ...me, ...lines])
      setSending(undefined)
      setTurn(next)
      setDocuments(null)
      if (next.results) setOutcome({ results: next.results, first: next.first, facts: next.facts })
      else if (next.state.stage !== 'results') setOutcome(null)
      if (next.reply) setFound((last) => ({ id: (last?.id ?? 0) + 1, reply: next.reply! }))
      if (next.results) show('benefits', true)
      else if (next.reply) show('answer', true)
      else if (next.state.stage === 'confirm') show('details', true)
      else if (input.type !== 'start') {
        // Someone watching their details keeps watching; a changed answer goes back to the benefits it lights.
        setPanel((now) => (now === 'details' && input.type !== 'change' ? now : 'benefits'))
        setOnChat(true)
      }
      if (mine?.spoken) spoke.current = true
      if (spoke.current) say(next.speech, speak)
      if (next.fill?.length) void fillAsked(next.fill, next.facts, current)
    } catch {
      if (current === run.current) {
        setLog((earlier) => [...earlier, ...me, { from: 'urimai', text: ui.error_check }])
        setSending(undefined)
      }
    } finally {
      if (current === run.current) {
        waiting.current = false
        setBusy(false)
      }
    }
  }

  useEffect(() => {
    send({ type: 'start' })
    return () => {
      run.current++
      waiting.current = false
      hush()
    }
  }, [])

  useEffect(() => {
    if (!section.current) return
    const watch = new IntersectionObserver(([entry]) => setAway(entry.intersectionRatio < 0.2), { threshold: [0, 0.2, 0.4] })
    watch.observe(section.current)
    return () => watch.disconnect()
  }, [])

  // The helper's mouth and bars follow the sound itself: still unless a voice is playing. Set straight on the
  // element, many times a second, without drawing the conversation again.
  useEffect(
    () =>
      onVoiceLevel((level) => {
        chatColumn.current?.classList.toggle('talking', level !== null)
        chatColumn.current?.style.setProperty('--mouth', (level ?? 0).toFixed(2))
      }),
    [],
  )

  const state = turn?.state
  const stage = state?.stage ?? 'idle'
  const asked = stage === 'asking' ? content.questions.find((q) => q.id === state?.asking) : undefined
  const question = asked && worded(asked, turn?.facts)

  // Only answers to questions that are shown, as the server counts them.
  const answers: Answers = Object.fromEntries(Object.entries(turn?.facts ?? {}).map(([id, value]) => [id, String(value)]))
  for (const id of state?.skipped ?? []) answers[id] = 'unknown'
  const visible = visibleQuestions(content.questions, answers)
  const noted = visible.filter((q) => answers[q.id] !== undefined).length

  /** "Talk to Urimai", from the home section or the chat. Without a voice service it does nothing more. */
  function talkToUrimai() {
    setOnChat(true) // on a phone, the conversation may be behind another tab
    if (voiceReady && voice === 'off') setVoice('asking')
  }

  useEffect(() => {
    talk.current = talkToUrimai
    return () => {
      talk.current = null
    }
  })

  /** What Urimai says on being asked to talk: its welcome, or, partway through, where the conversation is. */
  function welcome(): string[] {
    if (filling) return []
    if (question) return [question.text]
    const lines = log.filter((line) => line.from === 'urimai').map((line) => line.text)
    if (log.some((line) => line.from === 'me')) return lines.slice(-1)
    return lines.length ? lines : [ui.agent_greeting]
  }

  async function accept() {
    const current = run.current
    unlockAudio() // inside the tap, so a voice that takes some seconds to be ready may still play
    setVoice('joining')
    markUsed()
    await askMicrophone() // if it is refused, Urimai still speaks and the microphone button says why it cannot listen
    if (current !== run.current) return
    spoke.current = true
    muted.set(false) // someone who has just agreed to talk expects to hear, even after muting before a restart
    say(welcome(), lang) // before the microphone appears, so hands-free waits until this has been said
    setVoice('on')
  }

  /** The "Talk to Urimai" button until voice is on, then the microphone, with its typing box. Used by the questions and the form filling. */
  function renderMic(key: string, hint: string, onSaid: (text: string, spoken: boolean, heard?: Lang) => void, typing = true) {
    return (
      <>
        {voiceReady && voice !== 'on' && (
          // The same size as the microphone button that takes its place.
          <button type="button" data-voice onClick={talkToUrimai} disabled={voice === 'joining'} className="mic-button">
            <Icon name="mic" className="size-6" />
            <span className="mic-line">{ui.chat_use_voice}</span>
          </button>
        )}
        <Mic
          // A new key for each step throws away a recording from the step before.
          key={key}
          rest={!filling && backFromForm.current}
          ui={ui}
          otherUi={other.ui}
          lang={lang}
          busy={busy}
          voice={voiceReady && voice === 'on'}
          hint={hint}
          typing={typing}
          onSaid={(text, spoken, heard) => {
            markUsed()
            // Spoken in the other language: the page follows the person. Not while a form is being filled, which
            // goes on in the language it was started in.
            const switched = Boolean(spoken && heard && heard !== lang && !filling)
            if (switched && heard) onLang(heard)
            onSaid(text, spoken, switched ? heard : lang)
          }}
        />
      </>
    )
  }

  const message = (text: string, spoken: boolean, heard?: Lang) => send({ type: 'message', text, spoken }, { text, spoken }, heard ?? lang)
  const mic = renderMic(question?.id ?? stage, question ? ui.type_instead : ui.chat_input, message, question?.type !== 'number')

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

  function closeFilling() {
    // Nothing is being asked now, so hands-free does not listen by itself: the microphone waits for a tap.
    backFromForm.current = true
    setFilling(null)
    setPanel((now) => (now === 'form' ? 'benefits' : now))
  }

  function conversation() {
    if (filling) {
      return (
        <FillSession
          key={filling.form.form_id}
          ui={ui}
          lang={lang}
          form={filling.form}
          facts={filling.facts}
          name={filling.name}
          history={log}
          renderMic={renderMic}
          say={(parts) => { if (spoke.current) say(parts, lang) }}
          heard={() => { spoke.current = true }}
          host={formHost}
          onResults={() => show('benefits', true)}
          onShowForm={() => show('form', true)}
          onClose={closeFilling}
        />
      )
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
          onText={(text) => {
            markUsed()
            message(text, false)
          }}
          onReplay={voiceReady && voice === 'on' ? () => say([question.text], lang) : undefined}
          log={log}
          sub={worded(other.questions.find((q) => q.id === question.id)!, turn?.facts).text}
          subLang={otherLang}
          mic={mic}
          sending={sending}
        />
      )
    }
    return (
      <Chat log={log} subLang={otherLang} at={`${stage}-${log.length}`} replies={quick.length > 0 && quick.length <= FEW ? replies(chip) : undefined} mic={mic} sending={sending}>
        {quick.length > FEW && <div className="flex flex-wrap gap-2">{replies(pill)}</div>}
        {/* The dots under the person's message show the wait; this says so to someone who cannot see them. */}
        {busy && (
          <p role="status" className="sr-only">
            {ui.chat_searching}
          </p>
        )}
        {log.length === 0 && !busy && <Bot>{ui.chat_hello}</Bot>}
      </Chat>
    )
  }

  // Panels that have nothing to show yet are never the open one.
  const shown: PanelName = (panel === 'form' && !filling) || (panel === 'answer' && !found) ? 'benefits' : panel
  const confirm = quick.find((item) => item.input.type === 'confirm')
  const rail = { formStarted: filling !== null, count: noted, answered: found !== null }

  return (
    <>
      <section id="product" ref={section} aria-label="Talk to Urimai" lang={lang} className={`product ${expanded ? 'expanded' : ''}`}>
        <nav aria-label="Product views" className="flex gap-1 rounded-2xl border border-line bg-surface p-1 min-[861px]:hidden">
          <button type="button" data-tab-chat aria-pressed={onChat} onClick={() => setOnChat(true)} className="flex min-h-16 flex-1 flex-col items-center justify-center gap-1 rounded-xl font-semibold text-muted aria-pressed:bg-tint aria-pressed:text-brand">
            <Icon name="mic" className="size-6" />
            {ui.tab_chat}
          </button>
          <RailButtons shown={onChat ? '' : shown} onPick={(name) => show(name, true)} {...rail} />
        </nav>
        <nav aria-label="Workspace" className="rail">
          <RailButtons shown={shown} onPick={(name) => show(name, false)} {...rail} />
        </nav>
        <div className="product-grid">
          {/* The class list never changes, so the "talking" the voice adds to it stays. */}
          <div ref={chatColumn} className="panel flex flex-col" data-phone-hidden={!onChat} data-column="chat">
            <header className="flex items-center gap-3 border-b border-divide bg-tint px-4 py-2">
              <Companion who={who} small={filling !== null} />
              <div className="min-w-0 flex-1 leading-snug">
                <h2 className="text-lg font-bold">{ui.assistant_title}</h2>
                {voice === 'on' ? <HandsFreeSwitch ui={ui} /> : <p className="text-muted [@media(max-height:700px)]:hidden">{ui.assistant_sub}</p>}
                {voice === 'on' && <span className="wave" aria-hidden="true"><b /><b /><b /><b /></span>}
              </div>
              <div className="flex shrink-0 flex-col items-center">
                {voice === 'on' && <MuteButton ui={ui} />}
                <button type="button" onClick={onRestart} aria-label={ui.start_again} title={ui.start_again} className="grid size-11 shrink-0 place-items-center rounded-full text-brand hover:bg-surface">
                  <Icon name="again" />
                </button>
              </div>
            </header>
            {conversation()}
            <p className="border-t border-divide px-3 py-1 text-center text-muted [@media(max-height:860px)]:hidden">{ui.safety_note}</p>
          </div>
          <div className="panel" data-phone-hidden={onChat} data-column="workspace">
            <Workspace
              ui={ui}
              lang={lang}
              schemes={schemes}
              questions={content.questions}
              visible={visible}
              answers={answers}
              asking={question && !filling ? question.id : null}
              results={outcome?.results ?? null}
              first={outcome?.first ?? null}
              facts={outcome?.facts ?? {}}
              found={found}
              documents={documents}
              onDocuments={setDocuments}
              panel={shown}
              onEdit={(id) => {
                // A changed answer must be confirmed again before a form may use it.
                setFilling(null)
                send({ type: 'change', question_id: id }, { text: `${ui.edit}: ${ui[`label_${id}`]}` })
              }}
              confirm={confirm ? { label: confirm.label, busy, onClick: () => send(confirm.input, { text: confirm.label }) } : null}
              locked={stage !== 'results'}
              onFill={openForm}
              formHost={setFormHost}
              filling={filling !== null}
              expanded={expanded}
              onExpand={() => setExpanded(!expanded)}
            />
          </div>
        </div>
      </section>
      {voice === 'asking' && <VoiceConsent lang={lang} ui={ui} otherUi={other.ui} onAccept={accept} onClose={() => setVoice('off')} />}
      {away && used.current && (
        <button type="button" lang="en" onClick={() => section.current?.scrollIntoView()} className="fixed right-4 bottom-4 z-20 flex min-h-14 items-center gap-2 rounded-full bg-fill px-5 font-bold text-on-fill shadow-soft">
          <Icon name="mic" /> Back to conversation
        </button>
      )}
    </>
  )
}
