import { forwardRef, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { Content } from '../api'
import { dress } from './dress'

type Props = {
  ui: Content['ui']
  title: string
  src: string
  /** What Urimai is doing now; empty when idle. */
  status: string
  /** The place on the page where the form belongs: the right side, beside the conversation. */
  host: HTMLElement
  onResults: () => void
  onClose: () => void
}

/** The live form, as a section of the page. It is the real page, so anything in it can also be edited by hand. */
const FormPanel = forwardRef<HTMLIFrameElement, Props>(function FormPanel({ ui, title, src, status, host, onResults, onClose }, ref) {
  const box = useRef<HTMLElement>(null)
  // A change of colour or text size in Settings reaches the form that is already open.
  useEffect(() => {
    const watch = new MutationObserver(() => dress(box.current?.querySelector('iframe')))
    watch.observe(document.documentElement, { attributeFilter: ['data-theme', 'data-text'] })
    return () => watch.disconnect()
  }, [])

  return createPortal(
    <section ref={box} aria-label={title} data-panel="form" className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
      <header className="flex flex-wrap items-center gap-2 border-b border-divide px-4 py-1.5">
        <h3 className="min-w-0 flex-1 basis-40 leading-snug font-bold">{title}</h3>
        <button type="button" onClick={onResults} className="min-h-12 rounded-xl border border-edge px-3 font-semibold text-brand hover:bg-tint">
          {ui.fill_show_results}
        </button>
        <button type="button" onClick={onClose} className="min-h-12 rounded-xl border border-edge px-3 font-semibold text-brand hover:bg-tint">
          {ui.fill_dock_close}
        </button>
      </header>
      <div className="relative min-h-0 flex-1">
        <iframe ref={ref} src={src} title={title} onLoad={(event) => dress(event.currentTarget)} className="size-full bg-surface" />
        {status && (
          <p role="status" className="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-xl bg-fill px-3 py-2 font-semibold text-on-fill shadow-soft">
            <span aria-hidden="true" className="size-2.5 shrink-0 animate-pulse rounded-full bg-on-fill" />
            {status}
          </p>
        )}
      </div>
    </section>,
    host,
  )
})

export default FormPanel
