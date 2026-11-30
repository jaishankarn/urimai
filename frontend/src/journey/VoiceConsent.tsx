/** The question asked before anything is heard or said aloud: where it goes, what not to say, and how it listens. */
import { useEffect, useRef, useState } from 'react'
import type { Content, Lang } from '../api'
import Icon from './icons'
import { chip, primary } from './ui'

type Props = {
  /** The page's language, and the text in it and in the other one. */
  lang: Lang
  ui: Content['ui']
  otherUi: Content['ui']
  onAccept: () => void
  onClose: () => void
}

export default function VoiceConsent({ lang, ui, otherUi, onAccept, onClose }: Props) {
  const box = useRef<HTMLDialogElement>(null)
  // One language at a time, so it stays short; the other is one tap away.
  const [shown, setShown] = useState<Lang>(lang)
  const text = shown === lang ? ui : otherUi
  const other: Lang = shown === 'en' ? 'ta' : 'en'

  useEffect(() => {
    if (!box.current?.open) box.current?.showModal()
  }, [])

  const points = [...text.chat_voice_consent.split(/(?<=\.)\s+/), text.hands_free_hint]

  return (
    <dialog
      ref={box}
      data-voice-consent
      lang={shown}
      aria-labelledby="voice-consent-title"
      className="voice-consent"
      // Escape closes it, the same as "Not now".
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div className="flex items-center gap-3">
        <h2 id="voice-consent-title" className="min-w-0 flex-1 text-xl leading-snug font-bold">{text.talk_button}</h2>
        <button type="button" data-consent-lang lang={other} className={`${chip} !min-h-11 !rounded-full !py-1`} onClick={() => setShown(other)}>
          {other === 'ta' ? 'தமிழ்' : 'English'}
        </button>
      </div>
      <ul className="mt-4 flex flex-col gap-3">
        {points.map((point, index) => (
          <li key={point} className="flex items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-tint text-brand">
              <Icon name={index === points.length - 1 ? 'mic' : index === 0 ? 'sound' : 'lock'} />
            </span>
            <span className="min-w-0 pt-1">{point}</span>
          </li>
        ))}
      </ul>
      <div className="mt-5 flex flex-col gap-2">
        <button type="button" data-accept className={primary} onClick={onAccept}>
          {text.chat_voice_agree}
        </button>
        <button type="button" data-not-now className={`${chip} w-full`} onClick={onClose}>
          {text.fill_consent_no}
        </button>
      </div>
    </dialog>
  )
}
