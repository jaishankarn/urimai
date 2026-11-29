import { useEffect, useState } from 'react'
import { getForms, startHandoff, type Content, type FormSummary, type Lang } from '../api'
import { primary, secondary } from './ui'

type Props = {
  ui: Content['ui']
  lang: Lang
  schemeId: string
  facts: Record<string, string | number>
  /** Opens the form beside the conversation, where Urimai fills it in. */
  onFill: (form: FormSummary, facts: Record<string, string | number>) => void
}

/** "Fill the application with Urimai": the agent fills the live form beside the conversation. The older route, the voice helper on the form's own page in a new tab, stays as a second choice. */
export default function FillButton({ ui, lang, schemeId, facts, onFill }: Props) {
  const [forms, setForms] = useState<FormSummary[]>([])
  const [error, setError] = useState(false)

  useEffect(() => {
    let live = true
    getForms(schemeId)
      .then((found) => live && setForms(found))
      .catch(() => live && setForms([]))
    return () => {
      live = false
    }
  }, [schemeId])

  // The agent fills the form made for it; the voice helper runs on a form that carries the helper's script.
  const agentForm = forms.find((f) => f.agent)
  const widgetForm = forms.find((f) => !f.agent)
  if (!agentForm && !widgetForm) return null

  async function open() {
    setError(false)
    // Opened inside the click so pop-up blockers allow it; pointed at the form once the handoff is ready.
    const tab = window.open('about:blank', '_blank')
    try {
      const url = await startHandoff(widgetForm!.form_id, lang, facts)
      if (tab) tab.location.href = url
      else window.location.href = url
    } catch {
      tab?.close()
      setError(true)
    }
  }

  return (
    <div className="mt-3 flex flex-col gap-2">
      {agentForm && (
        <button type="button" className={primary} onClick={() => onFill(agentForm, facts)} data-form={agentForm.form_id}>
          {ui.fill_button}
        </button>
      )}
      <p className="text-base">{ui.fill_note}</p>
      {(agentForm ?? widgetForm)!.demo && <p className="text-base font-semibold text-danger">{ui.fill_demo_note}</p>}
      {widgetForm && (
        <button type="button" className={agentForm ? secondary : primary} onClick={open} data-tab={widgetForm.form_id}>
          {agentForm ? ui.fill_tab_button : ui.fill_button}
        </button>
      )}
      {error && <p className="text-base font-semibold text-danger" role="alert">{ui.fill_error}</p>}
    </div>
  )
}
