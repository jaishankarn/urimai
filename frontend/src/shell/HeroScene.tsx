/**
 * The hero's moving example, told in one loop: Urimai asks, listens, hears an answer, and the benefits that use that
 * answer light up. Which cards light and how many answers each has noted come from the real rules. Nothing is judged.
 */
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { Content, Lang, Question, SchemeInfo } from '../api'
import Icon from '../journey/icons'
import { progress, uses } from '../journey/progress'
import type { Who } from '../look'
import Companion from './Companion'

type Phase = 'ask' | 'listen' | 'answer' | 'light'
const PHASES: { name: Phase; ms: number }[] = [
  { name: 'ask', ms: 1700 },
  { name: 'listen', ms: 1500 },
  { name: 'answer', ms: 800 },
  { name: 'light', ms: 2600 },
]
const STORY = [
  { id: 'widowed', value: 'yes' },
  { id: 'age', value: '58' },
  { id: 'bpl_card', value: 'yes' },
]
const CARDS = ['destitute-widow-pension', 'national-widow-pension', 'national-old-age-pension']

type Props = { who: Who; lang: Lang; schemes: SchemeInfo[]; content: Record<Lang, Content> }

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export default function HeroScene({ who, lang, schemes, content }: Props) {
  // With reduced motion the story rests on its first finished frame.
  const [tick, setTick] = useState(() => (still() ? PHASES.length - 1 : 0))
  const [paused, setPaused] = useState(still)
  const [seen, setSeen] = useState(true)
  const figure = useRef<HTMLElement>(null)

  const phase = PHASES[tick % PHASES.length].name
  const beat = Math.floor(tick / PHASES.length) % STORY.length
  const { id, value } = STORY[beat]
  const question = (l: Lang): Question => content[l].questions.find((q) => q.id === id)!
  const said = (l: Lang) => question(l).options?.find((o) => o.value === value)?.label ?? value
  const heard = phase === 'answer' || phase === 'light'
  // Answers noted so far in this round of the story, including the one just heard.
  const answers = Object.fromEntries(STORY.slice(0, heard ? beat + 1 : beat).map((s) => [s.id, s.value]))

  // Nothing runs while the hero is off screen.
  useEffect(() => {
    if (!figure.current) return
    const watch = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting))
    watch.observe(figure.current)
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    if (paused || !seen) return
    const timer = setTimeout(() => setTick((t) => (t + 1) % (PHASES.length * STORY.length)), PHASES[tick % PHASES.length].ms)
    return () => clearTimeout(timer)
  }, [tick, paused, seen])

  /** The layers lean a few degrees toward a mouse pointer, which gives them depth. */
  function lean(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== 'mouse' || still()) return
    const box = event.currentTarget.getBoundingClientRect()
    const x = (event.clientX - box.left) / box.width - 0.5
    const y = (event.clientY - box.top) / box.height - 0.5
    figure.current?.style.setProperty('--ry', `${x * 9}deg`)
    figure.current?.style.setProperty('--rx', `${-y * 7}deg`)
  }
  function rest() {
    figure.current?.style.setProperty('--ry', '0deg')
    figure.current?.style.setProperty('--rx', '0deg')
  }

  return (
    <figure
      ref={figure}
      aria-label="Example: Urimai asks a question, hears the answer, and the benefits that use it light up. Nothing is judged."
      onPointerMove={lean}
      onPointerLeave={rest}
      data-phase={phase}
      data-beat={id}
      className={`scene relative w-full max-w-[32rem] justify-self-end max-[860px]:hidden ${paused ? 'paused' : ''} ${phase === 'ask' ? 'talking' : ''}`}
    >
      <div className="scene-tilt flex flex-col gap-3">
        <div className="layer-1 flex items-center gap-4">
          <span className="relative grid shrink-0 place-items-center">
            <span aria-hidden="true" className="orbit" />
            <span aria-hidden="true" className="orbit orbit-2" />
            <Companion who={who} />
          </span>
          <div key={id} className="scene-pop min-w-0 flex-1 rounded-3xl rounded-bl-md border border-line bg-surface px-5 py-3 shadow-soft">
            <p lang="ta" className="text-[1.0625rem] leading-snug font-bold">{question('ta').text}</p>
            <p className="text-muted">{question('en').text}</p>
          </div>
        </div>

        {/* One fixed row for listening and the answer, so nothing below it jumps. */}
        <div className="layer-3 flex h-14 items-center justify-end">
          {phase === 'listen' && (
            <p className="scene-pop flex items-center gap-3 rounded-full border-2 border-fill-edge bg-surface py-2 pr-5 pl-2 font-bold text-brand shadow-soft">
              <span className="mic-ring grid size-9 place-items-center rounded-full bg-fill text-on-fill">
                <Icon name="mic" />
              </span>
              <span aria-hidden="true" className="voice">
                {Array.from({ length: 14 }, (_, n) => <b key={n} style={{ animationDelay: `${(n % 7) * 0.09}s` }} />)}
              </span>
              {content[lang].ui.listening}
            </p>
          )}
          {heard && (
            <p key={`${id}-said`} className="scene-fly rounded-3xl rounded-br-md bg-fill px-6 py-2.5 text-[0.9375rem] font-bold text-on-fill shadow-soft">
              <span lang="ta">{said('ta')}</span>
              {said('ta') !== said('en') && ` · ${said('en')}`}
            </p>
          )}
        </div>

        <ul className="layer-2 relative flex flex-col gap-2 pl-8">
          <span aria-hidden="true" className="spine">
            {phase === 'light' && <i key={id} />}
          </span>
          {CARDS.flatMap((cardId) => schemes.find((s) => s.id === cardId) ?? []).map((scheme, n) => {
            const lit = phase === 'light' && uses(scheme, id)
            const { noted, total } = progress(scheme, content.en.questions, answers)
            return (
              <li
                key={scheme.id}
                data-lit={lit}
                style={{ transitionDelay: lit ? `${0.25 + n * 0.22}s` : '0s', animationDelay: `${n * -2.1}s` }}
                className="scene-card relative flex min-h-[4.25rem] items-center gap-3 rounded-2xl border-2 border-line bg-surface px-4 py-2 shadow-soft"
              >
                <span aria-hidden="true" className="node" />
                <span className="min-w-0 flex-1">
                  <span lang={lang} className="block text-[0.9375rem] leading-snug font-bold">{scheme.name[lang]}</span>
                  <span className="mt-1 flex items-center gap-2 text-muted">
                    <span aria-hidden="true" className="flex gap-1">
                      {Array.from({ length: total }, (_, d) => <b key={d} className={`dot ${d < noted ? 'dot-on' : ''}`} />)}
                    </span>
                    {noted} of {total} noted
                  </span>
                </span>
                <span className="uses shrink-0 font-semibold text-brand">Uses this answer</span>
              </li>
            )
          })}
        </ul>
      </div>

      <figcaption className="mt-3 flex items-center justify-end gap-3 text-muted">
        Example. Nothing is checked until you confirm.
        {/* Anything that moves for more than a few seconds can be stopped. */}
        <button type="button" onClick={() => setPaused(!paused)} aria-pressed={paused} className="min-h-12 rounded-full border border-edge px-4 font-semibold text-brand hover:bg-tint">
          {paused ? 'Play' : 'Pause'}
        </button>
      </figcaption>
    </figure>
  )
}
