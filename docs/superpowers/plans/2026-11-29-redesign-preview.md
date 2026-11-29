# Redesign Preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A frontend-only preview of the new home page and companion workspace, without changing the current page.

**Architecture:** A second Vite page (`redesign.html`) with its own React tree and stylesheet, fed by a data file
exported from the real rules. Pure logic sits in one file so it can be checked against the Python engine.

**Tech Stack:** React 19, Vite, Tailwind 4, the bundled Noto fonts. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-29-redesign-preview-design.md`

## Global Constraints

- No change to `index.html`, `App.tsx`, `journey/`, `fill/`, the backend or the widget.
- Nothing is evaluated on screen before the person confirms. Changing an answer returns to confirmation.
- Text 16px or more, tap targets 48px or more, no sideways scroll at 360px.
- Columns `minmax(260px, 330px) 1fr`, gap 22px, radius 20px; 290px at 1180px and below; one column at 860px and below.
- No new Tamil wording: Tamil shows where the app already has it.
- Voice and form are labelled as simulated. Consent text before the first simulated recording.

## Review Focus

- Typed text that is unclear: the question stays and says so.
- Changing an answer that hides other questions: hidden answers are not counted or evaluated.
- Switching rail panels while filling: the form keeps its values.
- Short laptop screens (1366x680): the microphone and typing box stay reachable.
- Phone width: every panel reachable from the bottom tabs, no sideways scroll.

### Task 1: Data and logic

**Files:** Create `frontend/src/redesign/{export_data.py,data.json,logic.ts,logic.check.ts}`

**Interfaces (produces):** `visible(questions, answers)`, `evaluate(schemes, answers): Result[]`,
`progress(scheme, questions, answers): {noted, total}`, `uses(scheme, questionId): boolean`,
`checkFirst(results, groups)`, `readTyped(question, text): string | null`.

- [ ] Write `export_data.py` (real schemes, questions, lines, suggestion groups) and export `data.json`.
- [ ] Write `logic.check.ts`: random answer sets compared with Python `evaluate`; unclear text reads as null.
- [ ] Run it, see it fail because `logic.ts` is missing.
- [ ] Write `logic.ts` as a port of `eligibility/engine.py`. Run the check until it passes.

### Task 2: The page

**Files:** Create `frontend/redesign.html`, `frontend/src/redesign/{main.tsx,App.tsx,redesign.css,Companion.tsx,Chat.tsx,Workspace.tsx,MockForm.tsx,Sections.tsx}`

- [ ] Shell: header, home, product grid, covers, trust, settings, six themes.
- [ ] Companion and chat: questions, answers, typing, consent, simulated voice, confirm.
- [ ] Workspace: rail, benefit cards (progress, then results), details.
- [ ] Mock practice form filled step by step, private boxes left to the person.
- [ ] `npm run build` passes and `dist/` has no `redesign.html`.

### Task 3: Look at it

- [ ] Click through at 1440x800, 1366x680 and 390x800: no errors, widths as above, no sideways scroll.
- [ ] Check text contrast in all six themes and the smallest text size on screen.
- [ ] Screenshot home, conversation, results and form; fix what is broken.
