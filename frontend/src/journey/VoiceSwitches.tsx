/** The two voice controls in the conversation's header, shown once the person has agreed to voice. */
import { useSyncExternalStore } from 'react'
import type { Content } from '../api'
import { handsFree, hush, muted } from '../voice'
import Icon from './icons'

export function HandsFreeSwitch({ ui }: { ui: Content['ui'] }) {
  const on = useSyncExternalStore(handsFree.on, handsFree.get)
  return (
    <button type="button" role="switch" data-hands-free aria-checked={on} title={ui.hands_free_hint} onClick={() => handsFree.set(!on)} className="flex min-h-11 max-w-full items-center gap-2 text-left font-semibold">
      <span aria-hidden="true" className={`relative h-5 w-9 shrink-0 rounded-full border border-edge transition-colors ${on ? 'bg-fill' : 'bg-surface'}`}>
        <span className={`absolute top-0.5 size-3.5 rounded-full shadow transition-all ${on ? 'left-[18px] bg-on-fill' : 'left-0.5 bg-muted'}`} />
      </span>
      <span className="min-w-0 leading-tight">{ui.hands_free}</span>
    </button>
  )
}

export function MuteButton({ ui }: { ui: Content['ui'] }) {
  const off = useSyncExternalStore(muted.on, muted.get)
  const label = off ? ui.voice_unmute : ui.voice_mute
  return (
    <button
      type="button"
      data-mute
      aria-pressed={off}
      aria-label={label}
      title={label}
      onClick={() => {
        muted.set(!off)
        if (!off) hush() // stops at once, in the middle of a word
      }}
      className="grid size-11 shrink-0 place-items-center rounded-full text-brand hover:bg-surface aria-pressed:bg-surface aria-pressed:text-danger"
    >
      <Icon name={off ? 'muted' : 'sound'} />
    </button>
  )
}
