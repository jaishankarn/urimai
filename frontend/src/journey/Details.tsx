import type { Content, Question } from '../api'
import { answerLabel, type Answers } from './answers'
import Icon from './icons'

const HOUSEHOLD = ['property_value', 'adult_relative_at_home', 'bpl_card']
const HUSBAND = ['widowed', 'death_cause', 'death_at_work', 'insurance_deduction']

const sectionOf = (id: string) =>
  id.startsWith('husband_') || HUSBAND.includes(id) ? 'husband' : HOUSEHOLD.includes(id) ? 'household' : 'you'

type Props = {
  ui: Content['ui']
  /** Only the questions that are visible and answered. */
  questions: Question[]
  answers: Answers
  onEdit: (id: string) => void
}

/** What Urimai has noted so far, in groups. Every detail can be changed. */
export default function Details({ ui, questions, answers, onEdit }: Props) {
  if (questions.length === 0) return <p className="py-10 text-center text-muted">{ui.details_empty}</p>
  return (
    <>
      {(['you', 'husband', 'household'] as const).map((section) => {
        const rows = questions.filter((question) => sectionOf(question.id) === section)
        if (rows.length === 0) return null
        return (
          <section key={section}>
            <h3 className="mt-4 font-bold text-brand">{ui[`section_${section}`]}</h3>
            <ul>
              {rows.map((question) => (
                <li key={question.id} data-detail={question.id} className="flex animate-arrive items-center gap-3 border-b border-line py-1">
                  <div className="grid min-w-0 flex-1 gap-x-3 lg:grid-cols-2">
                    <span className="text-muted">{ui[`label_${question.id}`]}</span>
                    <strong className="font-semibold">{answerLabel(question, answers[question.id], ui.dont_know)}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => onEdit(question.id)}
                    aria-label={`${ui.edit}: ${ui[`label_${question.id}`]}`}
                    title={ui.edit}
                    className="grid size-12 shrink-0 place-items-center rounded-xl text-muted hover:bg-tint hover:text-brand"
                  >
                    <Icon name="edit" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </>
  )
}
