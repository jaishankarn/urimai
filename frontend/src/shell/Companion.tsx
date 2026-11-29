import type { Who } from '../look'

/** The helper's face, drawn here with no outside images. These are simple drawings. */

const SKIN = '#B9764C'
const HAIR = '#1F1512'

const face = (
  <>
    <ellipse className="eye" cx="84" cy="92" rx="5" ry="7" fill={HAIR} />
    <ellipse className="eye" cx="116" cy="92" rx="5" ry="7" fill={HAIR} />
    <path d="M75 79q9-6 18-1M107 78q9-5 18 1" stroke={HAIR} strokeWidth="3" fill="none" strokeLinecap="round" />
    <path d="M99 97q-4 12 3 12" stroke="#8F5535" strokeWidth="3" fill="none" strokeLinecap="round" />
    <ellipse className="mouth" cx="100" cy="121" rx="13" ry="8" fill="#6E2A22" />
  </>
)

const ART: Record<Who, React.ReactNode> = {
  woman: (
    <>
      <circle cx="143" cy="82" r="24" fill={HAIR} />
      <path d="M26 230q4-62 74-66 70 4 74 66z" fill="var(--color-fill)" />
      <path d="M52 182q50 14 96 48h-34q-24-28-70-34z" fill="var(--color-edge)" />
      <path d="M86 136h28v32q-14 14-28 0z" fill={SKIN} />
      <ellipse cx="100" cy="96" rx="48" ry="55" fill={SKIN} />
      <path d="M52 96q-8-62 48-62t48 62q-12-34-48-42-36 8-48 42z" fill={HAIR} />
      <circle cx="52" cy="108" r="4" fill="var(--color-fill-edge)" />
      <circle cx="148" cy="108" r="4" fill="var(--color-fill-edge)" />
      {face}
    </>
  ),
  man: (
    <>
      <path d="M22 230q6-60 78-64 72 4 78 64z" fill="var(--color-fill)" />
      <path d="M80 168l20 30 20-30-9 62h-22z" fill="#fff" />
      <path d="M86 136h28v32q-14 14-28 0z" fill={SKIN} />
      <ellipse cx="100" cy="96" rx="48" ry="55" fill={SKIN} />
      <path d="M52 90q-4-56 52-56 50 0 44 56-8-22-18-28-30 12-66 4-8 8-12 24z" fill={HAIR} />
      {face}
      <path d="M80 111q10-8 20-1 10-7 20 1-10 7-20 3-10 4-20-3z" fill={HAIR} />
    </>
  ),
  sparrow: (
    <>
      <ellipse cx="100" cy="196" rx="66" ry="52" fill="#8A5A35" />
      <ellipse cx="100" cy="208" rx="44" ry="38" fill="#F1DFC4" />
      <circle cx="100" cy="104" r="58" fill="#9C6A40" />
      <path d="M48 84q52-60 104 0-52-20-104 0z" fill="#5E3820" />
      <ellipse cx="100" cy="162" rx="24" ry="14" fill="#2B1B12" />
      <circle cx="78" cy="104" r="16" fill="#F7EBD8" />
      <circle cx="122" cy="104" r="16" fill="#F7EBD8" />
      <ellipse className="eye" cx="80" cy="104" rx="7" ry="9" fill={HAIR} />
      <ellipse className="eye" cx="120" cy="104" rx="7" ry="9" fill={HAIR} />
      <path d="M84 122l16-10 16 10-16 7z" fill="#E59A2E" />
      <path className="mouth" d="M88 130h24l-12 16z" fill="#B65A14" />
    </>
  ),
}

export default function Companion({ who, small }: { who: Who; small?: boolean }) {
  return (
    <span className={`block shrink-0 overflow-hidden rounded-full border border-edge bg-tint transition-all ${small ? 'size-12' : 'size-20 [@media(max-height:760px)]:size-14'}`}>
      <svg viewBox="18 22 164 188" className="size-full" role="img" aria-label="Urimai helper">
        {ART[who]}
      </svg>
    </span>
  )
}
