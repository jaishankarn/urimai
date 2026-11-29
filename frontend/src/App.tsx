import { useEffect, useState } from 'react'
import { getContent, getHealth, type Content, type Lang } from './api'
import Conversation from './journey/Conversation'
import Language from './journey/Language'
import ThemeMenu from './journey/ThemeMenu'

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

/** Choose a language, press Start, and talk to the agent. */
export default function App() {
  const [lang, setLang] = useState<Lang>('en')
  // `other` is the same text in the other language, for the second line of each chat bubble.
  const [loaded, setLoaded] = useState<{ lang: Lang; content: Content; other: Content } | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [started, setStarted] = useState(false)
  const { notice, voiceReady } = useServerNotice()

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

  const content = loaded?.content ?? null
  const shownLang = loaded?.lang ?? 'en'

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-page text-ink">
      {started && loaded ? (
        <Conversation ui={loaded.content.ui} content={loaded.content} other={loaded.other} lang={shownLang} voiceReady={voiceReady} onRestart={() => setStarted(false)} />
      ) : (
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
            <Language lang={lang} content={content} voiceReady={voiceReady} onLanguage={setLang} onStart={() => setStarted(true)} />
          </div>
        </main>
      )}
      <p role="status" className="px-3 pb-1 text-center font-medium text-warn empty:hidden">
        {loadFailed ? UNREACHABLE : notice}
      </p>
    </div>
  )
}
