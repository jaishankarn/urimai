import { forwardRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Content } from '../api'
import Icon from '../journey/icons'

type Props = {
  ui: Content['ui']
  title: string
  src: string
  /** What Urimai is doing now; empty when idle. */
  status: string
  open: boolean
  onToggle: () => void
  onClose: () => void
  children?: ReactNode
}

/** The live form, in the bottom right corner. It is the real page, so anything in it can also be edited by hand. */
const Dock = forwardRef<HTMLIFrameElement, Props>(function Dock({ ui, title, src, status, open, onToggle, onClose }, ref) {
  return createPortal(
    <section
      aria-label={title}
      data-dock={open ? 'open' : 'hidden'}
      className="fixed right-3 bottom-3 z-30 flex flex-col overflow-hidden rounded-2xl border-2 border-edge bg-surface shadow-2xl max-[800px]:inset-x-2 max-[800px]:bottom-2 min-[800px]:w-[min(46vw,580px)]"
      style={{ height: open ? 'min(80dvh, 700px)' : undefined }}
    >
      <header className="flex items-center gap-2 bg-head px-3 py-2 text-white">
        <span className="min-w-0 flex-1 leading-snug">
          <span className="block font-bold">{title}</span>
          <span className="block text-sm text-white/80">{ui.fill_dock_live}</span>
        </span>
        <button type="button" onClick={onToggle} aria-label={open ? ui.fill_dock_hide : ui.fill_dock_show} title={open ? ui.fill_dock_hide : ui.fill_dock_show} className="grid size-11 shrink-0 place-items-center rounded-full text-xl font-bold hover:bg-white/15">
          {open ? '–' : '▢'}
        </button>
        <button type="button" onClick={onClose} aria-label={ui.fill_dock_close} title={ui.fill_dock_close} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-white/15">
          <Icon name="stop" />
        </button>
      </header>
      {/* Kept in the page when hidden, so the form is not reloaded and nothing typed is lost. */}
      <div className={open ? 'relative min-h-0 flex-1' : 'hidden'}>
        <iframe ref={ref} src={src} title={title} className="size-full bg-white" />
        {status && (
          <p role="status" className="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-xl bg-head px-3 py-2 text-sm font-semibold text-white shadow-soft">
            <span aria-hidden="true" className="size-2.5 shrink-0 animate-pulse rounded-full bg-gold" />
            {status}
          </p>
        )}
      </div>
    </section>,
    document.body,
  )
})

export default Dock
