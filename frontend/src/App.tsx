import { useEffect, useRef, useState } from 'react'
import { getContent, getHealth, getSchemes, type Content, type Lang, type SchemeInfo } from './api'
import Conversation from './journey/Conversation'
import { useLook } from './look'
import { Covers, Header, Home, Settings, Trust } from './shell/Sections'

const UNREACHABLE = 'Cannot reach the Urimai server'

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

/** One page: what Urimai is, then the product itself, then what it covers and where its limits are. */
export default function App() {
  const [lang, setLang] = useState<Lang>('en')
  // `other` is the same text in the other language, for the second line of each chat bubble.
  const [loaded, setLoaded] = useState<{ lang: Lang; content: Content; other: Content } | null>(null)
  const [schemes, setSchemes] = useState<SchemeInfo[]>([])
  const [loadFailed, setLoadFailed] = useState(false)
  // A conversation that has been used is kept; an untouched one starts again in the language just chosen.
  const [session, setSession] = useState(0)
  const [kept, setKept] = useState<string | null>(null)
  const { notice, voiceReady } = useServerNotice()
  const look = useLook()
  const settings = useRef<HTMLDialogElement>(null)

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

  useEffect(() => {
    getSchemes().then(setSchemes).catch(() => setLoadFailed(true))
  }, [])

  const shownLang = loaded?.lang ?? 'en'
  useEffect(() => {
    document.documentElement.lang = shownLang
  }, [shownLang])

  const conversationKey = kept ?? `${session}-${shownLang}`
  const byLanguage = loaded && (loaded.lang === 'en' ? { en: loaded.content, ta: loaded.other } : { ta: loaded.content, en: loaded.other })
  // What "Talk to Urimai" does, filled in by the conversation. The button goes there, then asks to use voice.
  const talk = useRef<(() => void) | null>(null)
  const talkToUrimai = () => {
    document.getElementById('product')?.scrollIntoView()
    talk.current?.()
  }

  return (
    <div className="min-h-dvh bg-page text-ink">
      <Header
        ui={loaded?.content.ui ?? null}
        lang={lang}
        voiceReady={voiceReady}
        notice={loadFailed ? UNREACHABLE : notice}
        onLang={setLang}
        onSettings={() => settings.current?.showModal()}
      />
      {loaded && byLanguage && (
        <main>
          <Home ui={loaded.content.ui} lang={shownLang} who={look.who} schemes={schemes} content={byLanguage} onTalk={talkToUrimai} />
          <Conversation
            key={conversationKey}
            ui={loaded.content.ui}
            content={loaded.content}
            other={loaded.other}
            lang={shownLang}
            voiceReady={voiceReady}
            schemes={schemes}
            who={look.who}
            onUsed={() => setKept(conversationKey)}
            onLang={setLang}
            talk={talk}
            onRestart={() => {
              setKept(null)
              setSession((n) => n + 1)
            }}
          />
          <Covers ui={loaded.content.ui} lang={shownLang} schemes={schemes} />
          <Trust ui={loaded.content.ui} lang={shownLang} />
        </main>
      )}
      <Settings ref={settings} theme={look.theme} onTheme={look.setTheme} who={look.who} onWho={look.setWho} textSize={look.textSize} onTextSize={look.setTextSize} />
    </div>
  )
}
