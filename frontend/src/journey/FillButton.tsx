import { useEffect, useState } from 'react'
import { getForms, startHandoff, type FormSummary, type Lang } from '../api'

export type FillStart = (form: FormSummary, facts: Record<string, string | number>) => void

/**
 * The forms Urimai can help with for a scheme. The agent fills the one made for it, beside the conversation; the
 * voice helper runs on a form that carries the helper's script, in a new tab.
 */
export function useForms(schemeId: string) {
  const [forms, setForms] = useState<FormSummary[]>([])
  useEffect(() => {
    let live = true
    getForms(schemeId)
      .then((found) => live && setForms(found))
      .catch(() => live && setForms([]))
    return () => {
      live = false
    }
  }, [schemeId])
  return { agentForm: forms.find((f) => f.agent), widgetForm: forms.find((f) => !f.agent) }
}

/** Hands the confirmed answers to the voice form helper in a new tab. Returns false if that failed. */
export async function openInTab(form: FormSummary, lang: Lang, facts: Record<string, string | number>): Promise<boolean> {
  // Opened inside the click so pop-up blockers allow it; pointed at the form once the handoff is ready.
  const tab = window.open('about:blank', '_blank')
  try {
    const url = await startHandoff(form.form_id, lang, facts)
    if (tab) tab.location.href = url
    else window.location.href = url
    return true
  } catch {
    tab?.close()
    return false
  }
}
