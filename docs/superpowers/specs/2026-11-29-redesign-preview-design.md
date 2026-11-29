# Redesign preview: home page and companion workspace

Status: approved 29 Nov 2026 ("Approved as suggested", with column widths matching the reference screenshot).

## Intent

The current screens do not make a first impression on judges. Build the new look as a separate frontend-only page,
look at it, then decide whether to connect it. Submission closes 30 Nov 2026, 11:59 pm.

## Not in this step

Backend or widget changes. Real microphone, real form. New Tamil wording. New dependencies. Changing the current page.

## Approaches

| Option | Trade-off | |
|---|---|---|
| Steady page, companion on the left, workspace on the right | Voice-first, and the form fits in the same right column | Chosen |
| Floating or corner helper over a page | Covers the form while filling | Not chosen |
| New layout per stage (weave, road, call) | Looks different, but reads as a guided flow, not voice-first | Not chosen |

## The page

Header (name, Home, Product, What we cover, Trust, language, settings), home, product, what Urimai covers, trust and
limits. The home section is short so the product shows below it. "Talk to Urimai" scrolls to the product and never
turns the microphone on. When the product is scrolled away, "Back to conversation" appears.

**Product columns** (measured from the reference page): `minmax(260px, 330px) 1fr`, gap 22px, corner radius 20px,
side margin about 5% (73px at 1440px). 290px left column at 1180px and below. One column with bottom tabs
(Chat, Benefits, Form, Details) at 860px and below. The panel fits under the header; columns scroll inside.

**Left:** companion (woman by default; man or sparrow in settings), conversation, answer buttons, big microphone,
typing box. The companion gets smaller during form filling.

**Right:** one panel at a time, chosen from a rail on its right edge (icon over text):
Benefits (opens first), Form (off until a form is started), Details (count of answers; opens by itself to confirm).
All panels stay mounted, so switching never loses the form. "Expand" gives the product the whole window.

**Benefit cards.** Before and during the conversation: all nine schemes in a fixed order, with "n of m answers noted";
cards that use the current question are highlighted. No eligibility is shown before the person confirms. After:
"May be eligible", "Needs more information", then "Appears not eligible" (collapsed), with "Check this first" on the
first suggestion. A closed card shows name, outcome, amount, "Sources disagree (n)", "Officials still check (n)",
"not yet reviewed" if so, and its action. Reasons, documents and sources open under "Why and details". Only the
Destitute Widow Pension has "Fill practice form". The no-guarantee line stays above results; the widow-pension note
shows when it applies; amounts are never added and nothing is called best.

## Look

Pale tints and white; the theme colour is for buttons and selection (about 20 to 30%). Themes: Banana Leaf
(default), Marigold (today's yellow made 20% lighter), Sage, Plum (today's purple), Clear Blue, Jasmine Night (dark).
Noto Sans and Noto Sans Tamil, already bundled. Changed after the first look, 29 Nov: body 13.5px, card titles 15px,
current question 17px, section headings 20px, home headline up to 33px, controls 44px or more. "Large text" in
Settings restores 16px text and 48px controls. Benefit cards stack one per row.

Second change, 29 Nov: the home section fills the whole first screen (headline up to 56px, one sentence per line,
last line marked, 16px introduction, two buttons, three tags, an example on the right), in the manner of a reference
page the user chose; wording and drawing are Urimai's own. The rail is 68px and floats outside the panel at the
right edge; the side margin is about 2% and the workspace takes the space.

Third change, 29 Nov: the header is up to 92px, in the page's colour, with a line that stops at the margins: logo,
section links, a text-only "Wispr Flow × Scaler" hackathon credit, an honest voice status, language and Settings.
The rail has no container. The hero example moves: ask, listen, answer, light up the benefits that use the answer
(from the rules), over three questions, with Pause; it rests on one frame under reduced motion.

Fourth change, 29 Nov: light themes have a near-white page colour. The header scrolls away with the page and has no
section links and no partner names: logo, voice status, language and Settings. The product takes the full window height.

## Preview

`frontend/redesign.html`, run with `npm run dev`. The production build still builds only `index.html`.
Data is exported from the real rules. The browser copy of the eligibility rules is checked against the Python engine.
Voice and the practice form are simulated and say so. Consent text shows before the first simulated recording.
Theme, companion and language use the app's token names so the look can move into the app. Only the look is saved.

## Connecting later (not built now)

The screen needs, before confirmation, which facts each scheme uses. The app does not serve that today: either a
generated data file or a small read-only endpoint. Cut-off: if the new screens are not connected and tested by noon
on 30 Nov, submit the current interface.

## Connected, 29 Nov

The design replaced the main screen (`/`). The preview page, its copied rules, sample data and drawn form were
removed. The conversation logic, voice, free-question answers, document checklist and form filling are the app's own.
Added: `GET /api/schemes`. "Check this first" and the widow-pension note come from the server's `first`.
