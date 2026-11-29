import type { Question, SchemeInfo } from '../api'

/**
 * How many of a scheme's questions have an answer. It counts answers only and says nothing about eligibility:
 * the server decides that, and only after the person confirms.
 */
export function progress(scheme: SchemeInfo, questions: Question[], answers: Record<string, string>): { noted: number; total: number } {
  // A question whose parent answer rules it out is not one of the scheme's questions any more.
  const hidden = (id: string): boolean =>
    Object.entries(questions.find((q) => q.id === id)?.show_if ?? {}).some(
      ([fact, values]) => (answers[fact] !== undefined && !values.includes(answers[fact])) || hidden(fact),
    )
  const asked = scheme.facts.filter((id) => !hidden(id))
  return { noted: asked.filter((id) => answers[id] !== undefined).length, total: asked.length }
}

export const uses = (scheme: SchemeInfo, questionId: string) => scheme.facts.includes(questionId)
