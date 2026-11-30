import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { onSpeaking, speakingNow, type Speaking } from '../speaking'
import { writingDown } from '../voice'
import Icon from './icons'

/** `sub` is the same line in the other language. `badge` marks what Urimai noted down. */
export type Turn = { from: 'urimai' | 'me'; text: string; sub?: string; badge?: string; spoken?: boolean }

/** What is being read aloud right now, if anything. */
export const useSpeaking = () => useSyncExternalStore(onSpeaking, speakingNow)

/** A message's words. While it is read aloud, each word is marked as said, being said, or still to come. */
export function Said({ text, said }: { text: string; said?: Speaking | null }) {
  const at = said?.word
  if (at === undefined || at === null) return <>{text}</>
  let index = -1
  return (
    <>
      {text.split(/(\s+)/).map((piece, key) => {
        if (!piece.trim()) return piece
        index++
        return (
          <span key={key} className="said-word" data-said={index < at ? 'done' : index === at ? 'now' : 'next'}>
            {piece}
          </span>
        )
      })}
    </>
  )
}

type BotProps = { children: ReactNode; sub?: string; subLang?: string; badge?: string; speaking?: boolean }

/** Something Urimai says, with the other language under it. */
export function Bot({ children, sub, subLang, badge, speaking }: BotProps) {
  return (
    <div data-speaking={speaking || undefined} className="said-bubble max-w-[88%] shrink-0 self-start rounded-2xl rounded-bl-md border border-divide bg-bubble px-4 py-3 break-words shadow-[0_1px_2px_#0000000f]">
      <div>
        {children}
        {badge && <span className="ml-2 inline-block rounded-full bg-warn-tint px-2 font-semibold text-warn">{badge}</span>}
      </div>
      {sub && (
        <p lang={subLang} className="mt-1 border-t border-divide pt-1 text-muted">
          {sub}
        </p>
      )}
    </div>
  )
}

type Props = {
  log: Turn[]
  /** The language of the second line. */
  subLang: string
  /** Changes when there is a new prompt, so it is scrolled into view. */
  at: string
  /** Quick replies, in a row above the microphone. */
  replies?: ReactNode
  /** The microphone and typing box. */
  mic?: ReactNode
  /** The text of the message shown in `children`, so reading it aloud marks that one and not an earlier copy. */
  current?: string
  /** What the person has just said or tapped, while Urimai works on the reply. It joins `log` with the reply. */
  sending?: Turn
  children: ReactNode
}

/** A message from the person. */
function Mine({ turn, pending }: { turn: Turn; pending?: boolean }) {
  return (
    <p data-mine={pending ? 'pending' : ''} className="flex max-w-[85%] shrink-0 items-center gap-2 self-end rounded-2xl rounded-br-md bg-fill px-4 py-3 break-words text-on-fill shadow-[0_1px_2px_#0000001a]">
      {turn.spoken && <Icon name="mic" className="size-4" />}
      <span className="min-w-0">{turn.text || <Dots />}</span>
    </p>
  )
}

/** Three dots that rise in turn: something is on its way. */
const Dots = () => (
  <span aria-hidden="true" className="dots">
    <b />
    <b />
    <b />
  </span>
)

/** The conversation: what has been said, what is being asked now, and the ways to answer. */
export default function Chat({ log, subLang, at, replies, mic, current, sending, children }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const now = useRef<HTMLDivElement>(null)

  // The person's own message is shown the moment they stop talking: first an empty bubble while their speech is
  // turned into words, then the words, while Urimai works on its reply. Below the question it answers.
  const writing = useSyncExternalStore(writingDown.on, writingDown.get)
  const mine: Turn | undefined = sending ?? (writing ? { from: 'me', text: '', spoken: true } : undefined)
  const waiting = mine ? (sending ? 'reply' : 'words') : ''
  useEffect(() => {
    if (waiting && box.current) box.current.scrollTo({ top: box.current.scrollHeight })
  }, [waiting])

  const speaking = useSpeaking()
  // The latest message with those words: the same line may have been said before.
  const lit =
    speaking && speaking.shows !== current
      ? log.reduce((found, turn, index) => (turn.from === 'urimai' && turn.text === speaking.shows ? index : found), -1)
      : -1

  // A highlight no one can see does not help: the chat follows the voice. Only the chat scrolls, never the page.
  useEffect(() => {
    const chat = box.current
    const target = chat?.querySelector('[data-said=now]') ?? chat?.querySelector('[data-speaking]')
    if (!chat || !target) return
    const view = chat.getBoundingClientRect()
    const place = target.getBoundingClientRect()
    if (place.top >= view.top && place.bottom <= view.bottom) return
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    chat.scrollTo({ top: chat.scrollTop + place.top - view.top - 12, behavior: calm ? 'auto' : 'smooth' })
  }, [speaking])

  // The braces matter: React would call anything an effect returns as its clean-up.
  // On a phone this can be on the hidden tab, where nothing can scroll, so it scrolls again once it has a size.
  useEffect(() => {
    if (!box.current) return
    const watch = new ResizeObserver(() => {
      if (box.current && now.current) box.current.scrollTop = now.current.offsetTop - 12
    })
    watch.observe(box.current) // also reports the size it has now
    return () => watch.disconnect()
  }, [at, log.length])

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col">
      <div ref={box} className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-page px-3 py-3">
        <div className="mt-auto" />
        {log.map((turn, index) =>
          turn.from === 'me' ? (
            <Mine key={index} turn={turn} />
          ) : (
            <Bot key={index} sub={turn.sub} subLang={subLang} badge={turn.badge} speaking={index === lit}>
              <Said text={turn.text} said={index === lit ? speaking : null} />
            </Bot>
          ),
        )}
        <div ref={now} className="flex shrink-0 flex-col gap-3">
          {children}
          {mine && <Mine turn={mine} pending />}
          {sending && (
            <div data-thinking aria-hidden="true" className="shrink-0 self-start rounded-2xl rounded-bl-md border border-divide bg-bubble px-4 py-3 text-muted">
              <Dots />
            </div>
          )}
        </div>
      </div>
      {(replies || mic) && (
        <div className="flex flex-col gap-2 border-t border-divide bg-surface p-3">
          {/* Buttons share a row evenly and wrap whole: a main button's full width would push the rest below it. */}
          {replies && <div className="flex flex-wrap items-stretch gap-2 *:!w-auto *:grow *:basis-[9rem]">{replies}</div>}
          {mic}
        </div>
      )}
    </div>
  )
}
