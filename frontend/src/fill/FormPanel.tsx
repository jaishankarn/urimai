import { forwardRef } from 'react'
import { createPortal } from 'react-dom'
import type { Content } from '../api'
import Icon from '../journey/icons'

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
  return createPortal(
    <section aria-label={title} data-panel="form" className="flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-3xl border border-line bg-surface shadow-soft">
      <header className="flex min-h-16 flex-wrap items-center gap-2 border-b border-line px-5 py-2 max-[800px]:px-3">
        <span className="min-w-0 flex-1 basis-full leading-snug min-[800px]:basis-0">
          <h2 className="text-lg font-bold max-[800px]:text-base">{title}</h2>
          <span className="block text-muted max-[800px]:hidden">{ui.fill_dock_live}</span>
        </span>
        <button type="button" onClick={onResults} className="min-h-12 rounded-xl border border-edge px-4 font-semibold text-brand hover:bg-tint">
          {ui.fill_show_results}
        </button>
        <button type="button" onClick={onClose} aria-label={ui.fill_dock_close} title={ui.fill_dock_close} className="grid size-12 shrink-0 place-items-center rounded-full text-brand hover:bg-tint">
          <Icon name="stop" />
        </button>
      </header>
      <div className="relative min-h-0 flex-1">
        <iframe ref={ref} src={src} title={title} className="size-full bg-white" />
        {status && (
          <p role="status" className="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-xl bg-head px-3 py-2 font-semibold text-white shadow-soft">
            <span aria-hidden="true" className="size-2.5 shrink-0 animate-pulse rounded-full bg-gold" />
            {status}
          </p>
        )}
      </div>
    </section>,
    host,
  )
})

export default FormPanel
