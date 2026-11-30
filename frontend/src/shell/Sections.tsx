/** The header, the home section, what Urimai covers, trust and limits, and the settings. */
import { forwardRef } from 'react'
import type { Content, Lang, SchemeInfo } from '../api'
import { primary } from '../journey/ui'
import { THEMES, type TextSize, type Who } from '../look'
import HeroScene from './HeroScene'

type HeaderProps = {
  ui: Content['ui'] | null
  lang: Lang
  voiceReady: boolean
  /** What is wrong, such as a missing key or an unreachable server. Empty when all is well. */
  notice: string
  onLang: (lang: Lang) => void
  onSettings: () => void
}

/** A tall header in the page's own colour, closed by a thin line that stops at the margins. */
export function Header({ lang, voiceReady, notice, onLang, onSettings }: HeaderProps) {
  return (
    <header className="bg-page px-(--edge-side) max-[860px]:px-3">
      <div className="flex h-(--header) items-center gap-4 border-b border-line max-[860px]:gap-2">
        <a href="#home" className="flex min-h-12 items-center gap-3 text-[1.625rem] font-extrabold tracking-[-0.03em] max-[860px]:text-xl">
          <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-edge max-[860px]:size-10">
            <span lang="ta" className="grid size-8 place-items-center rounded-full bg-fill text-base font-bold tracking-normal text-on-fill">உ</span>
          </span>
          Urimai
        </a>

        <div className="ml-auto flex items-center gap-4 max-[860px]:gap-2">
          <p role="status" className="flex min-h-11 items-center gap-2.5 rounded-full bg-tint px-4 font-bold text-brand empty:hidden max-[860px]:hidden">
            {(voiceReady || notice) && (
              <>
                <span aria-hidden="true" className={`size-2.5 rounded-full ring-4 ${notice ? 'bg-warn ring-warn-line/30' : 'bg-fill ring-edge/50'}`} />
                {notice || 'Voice ready'}
              </>
            )}
          </p>
          <div role="group" aria-label="Language" className="flex rounded-full border border-line bg-surface p-0.5">
            {([['ta', 'தமிழ்'], ['en', 'English']] as const).map(([code, label]) => (
              <button key={code} type="button" lang={code} aria-pressed={lang === code} onClick={() => onLang(code)} className="min-h-12 rounded-full px-3 font-semibold text-muted aria-pressed:bg-fill aria-pressed:text-on-fill">
                {label}
              </button>
            ))}
          </div>
          <button type="button" onClick={onSettings} aria-label="Settings" className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-edge bg-tint px-4 font-bold text-brand hover:brightness-95 max-[860px]:w-12 max-[860px]:px-0">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 fill-none stroke-current stroke-2" strokeLinecap="round"><path d="M4 7h10M18 7h2M4 17h2M10 17h10M16 4.5v5M8 14.500v5" /></svg>
            <span className="max-[860px]:hidden">Settings</span>
          </button>
        </div>
      </div>
      {/* On a phone there is no room in the row, and a missing key must still be said. */}
      {notice && <p className="py-1 text-center font-semibold text-warn min-[861px]:hidden">{notice}</p>}
    </header>
  )
}

type HomeProps = { ui: Content['ui']; lang: Lang; who: Who; schemes: SchemeInfo[]; content: Record<Lang, Content>; onTalk: () => void }

const INTRO =
  'Urimai helps widows, older people and low-income families in Tamil Nadu find government benefits that may apply to them. Speak or type, check every answer, see the official sources, and practise filling an application together.'
const TAGS = ['Tamil and English', '9 schemes with sources', 'No Aadhaar or OTP asked']

/** One full screen: what Urimai is. The product comes with the next scroll. */
export function Home({ ui, lang, who, schemes, content, onTalk }: HomeProps) {
  const lines = ui.tagline.split(/(?<=\.)\s+/)
  return (
    <section id="home" className="hero">
      <div className="flex flex-col items-start">
        <p className="text-[0.75rem] font-semibold tracking-[0.14em] text-muted uppercase">Government benefits, by voice</p>
        <h1 lang={lang} className={`mt-4 text-[clamp(2.125rem,4vw,3.5rem)] font-bold ${lang === 'en' ? 'leading-[1.06] tracking-[-0.035em]' : 'leading-[1.3]'}`}>
          {lines.map((line, n) => (
            <span key={line} className="block">
              <span className={n === lines.length - 1 ? 'marked' : ''}>{line}</span>
            </span>
          ))}
        </h1>
        <p lang={lang} className="mt-5 max-w-[34rem] text-[1rem] leading-relaxed text-muted">{lang === 'en' ? INTRO : ui.intro}</p>
        <div className="mt-7 flex flex-wrap gap-3">
          <button type="button" onClick={onTalk} className="min-h-12 rounded-full border border-fill-edge bg-fill px-7 text-[0.9375rem] font-semibold text-on-fill shadow-soft hover:brightness-110">
            Talk to Urimai
          </button>
          <a href="#covers" className="flex min-h-12 items-center rounded-full border border-edge px-7 text-[0.9375rem] font-semibold hover:bg-tint">
            See what we cover
          </a>
        </div>
        <ul className="mt-5 flex flex-wrap gap-2">
          {TAGS.map((tag) => (
            <li key={tag} className="rounded-full bg-tint px-3 py-1 text-[0.78125rem] font-semibold text-brand">{tag}</li>
          ))}
        </ul>
      </div>

      <HeroScene who={who} lang={lang} schemes={schemes} content={content} />
    </section>
  )
}

const COVER_GROUPS = [
  { title: 'Pensions', ids: ['destitute-widow-pension', 'national-widow-pension', 'national-old-age-pension'] },
  { title: 'After a death in the family', ids: ['national-family-benefit', 'construction-board-death', 'drivers-board-death', 'manual-board-death'] },
  { title: 'Insurance through a bank account', ids: ['pmjjby', 'pmsby'] },
]

export function Covers({ ui, lang, schemes }: { ui: Content['ui']; lang: Lang; schemes: SchemeInfo[] }) {
  return (
    <section id="covers" className="px-(--side) py-12">
      <h2 className="text-2xl font-bold">What Urimai covers</h2>
      <p className="mt-1 max-w-[65ch] text-muted">Nine schemes with rules checked against the sources listed here. This is not every government benefit.</p>
      <div className="mt-6 grid gap-6 min-[1000px]:grid-cols-3">
        {COVER_GROUPS.map((group) => (
          <div key={group.title}>
            <h3 className="text-lg font-bold text-brand">{group.title}</h3>
            <ul className="mt-2 flex flex-col gap-3">
              {group.ids.flatMap((id) => schemes.find((s) => s.id === id) ?? []).map((scheme) => {
                const [source] = scheme.sources
                return (
                  <li key={scheme.id} className="rounded-2xl border border-line bg-surface p-4">
                    <h4 className="text-lg leading-snug font-bold" lang={lang}>{scheme.name[lang]}</h4>
                    <a className="mt-1 inline-block break-words text-brand underline" href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
                    <p className="text-muted">
                      {ui.checked_on}: {source.checked_on}
                      {scheme.sources.length > 1 && ` · ${scheme.sources.length} sources in all`}
                    </p>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}

export function Trust({ ui, lang }: { ui: Content['ui']; lang: Lang }) {
  const items = [
    { title: 'No promises', text: ui.no_guarantee, lang },
    { title: 'Your private numbers', text: ui.safety_note, lang },
    { title: 'Your voice', text: 'Before anything is recorded and sent, you see where it goes and choose whether to agree. You can always tap or type instead.', lang: 'en' },
    { title: 'Your answers', text: ui.memory_note, lang },
    { title: 'The application forms', text: 'The forms you can fill are practice copies on our practice portal, not government forms. Some follow published forms, one is only a concept, and each page says which. Urimai does not submit or track real applications.', lang: 'en' },
  ]
  return (
    <section id="trust" className="border-t border-line bg-surface px-(--side) py-12">
      <h2 className="text-2xl font-bold">Trust and limits</h2>
      <ul className="mt-5 grid gap-5 min-[861px]:grid-cols-3">
        {items.map((item) => (
          <li key={item.title} className="rounded-2xl bg-tint p-4">
            <h3 className="text-lg font-bold">{item.title}</h3>
            <p className="mt-1" lang={item.lang}>{item.text}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

type SettingsProps = {
  theme: string
  onTheme: (key: string) => void
  who: Who
  onWho: (who: Who) => void
  textSize: TextSize
  onTextSize: (size: TextSize) => void
}

export const Settings = forwardRef<HTMLDialogElement, SettingsProps>(function Settings(props, ref) {
  const choice = 'flex min-h-12 items-center gap-2 rounded-xl border-2 border-line px-3 font-semibold aria-pressed:border-fill-edge aria-pressed:bg-tint'
  return (
    <dialog ref={ref} aria-label="Settings" className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-[20px] border border-line bg-surface p-5 text-ink backdrop:bg-black/50">
      <h2 className="text-2xl font-bold">Settings</h2>
      <h3 className="mt-4 text-lg font-bold">Colour</h3>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {THEMES.map((t) => (
          <button key={t.key} type="button" aria-pressed={props.theme === t.key} onClick={() => props.onTheme(t.key)} className={choice}>
            <span aria-hidden="true" className="size-6 shrink-0 rounded-full border border-edge" style={{ background: t.dot }} />
            {t.name}
          </button>
        ))}
      </div>
      <h3 className="mt-4 text-lg font-bold">Companion</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        {([['woman', 'Woman'], ['man', 'Man'], ['sparrow', 'Sparrow']] as const).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={props.who === key} onClick={() => props.onWho(key)} className={choice}>{label}</button>
        ))}
      </div>
      <h3 className="mt-4 text-lg font-bold">Text size</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        {([['standard', 'Standard'], ['large', 'Large']] as const).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={props.textSize === key} onClick={() => props.onTextSize(key)} className={choice}>{label}</button>
        ))}
      </div>
      <button type="button" className={`${primary} mt-5`} onClick={(e) => e.currentTarget.closest('dialog')!.close()}>Done</button>
    </dialog>
  )
})
