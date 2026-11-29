# Benefits agent: one conversation, in its own folder

Status: signed off and built 29 Nov 2026. Stage 5 (Sarvam check) is the user's. See the changes made while building, at the end.

## Intent

A person picks a language, enters, and says what they need. The agent answers, asks what it needs to know, says which of nine schemes may fit and why, and suggests what to check first. Today there are three separate buttons, and asking the chat to check eligibility asks nothing.

The agent is the first of several planned ones (education, healthcare and others). Only this one is built, but its role, limits and content live in one folder so a later agent has a clear place to start from.

## Goals

- One conversation that can answer a question, check one scheme, find matches across all nine, and offer other schemes when one does not fit.
- Typing and tapping work with no key. This is what graders see.
- Code chooses questions and decides outcomes. AI only helps to understand what was said.
- The agent's content is in `agents/civic-services/benefits/`.
- The handoff to the voice form widget keeps working.

## Not in this step

A second agent, an agent picker or a plug-in system. Moving the list of stored details (`contracts/facts.py`) or the screen's detail groups out of code. New schemes. Questions for a child asking about a parent. Local Tamil speech. AI-written or AI-reworded replies. Saved progress. Hindi and Telugu.

## Would count as failure

- `docker compose up --build` with no `.env` stops working, or needs a model container.
- AI decides an outcome, or its own words are shown or spoken.
- A reply says "eligible" or "approved", calls a scheme "best", or adds amounts together.
- An answer is changed or assumed without the person seeing it, or a result appears before they confirm.
- It asks for Aadhaar, OTP or bank account numbers.
- The Fill button or the practice portal handoff breaks.

## Constraints

- Round 2 closes 30 Nov 2026, 11:59 pm (time zone not stated).
- Development and testing use `docker-compose.dev.yml`, which makes no Sarvam calls. Default startup without a key has voice off.
- Keep the two-panel layout and the themes. Phone width 360px, text 16px or more, tap targets 48px or more.
- English and Tamil lines keep the same keys. New Tamil wording is not checked by a reader.
- No new dependencies.

## Approaches

| Option | Trade-off |
|---|---|
| **A. Code leads, AI helps it understand (chosen)** | Predictable, testable, works without a key. Less free-flowing |
| B. AI leads and uses the rules as tools | More natural. Can add unsupported claims; needs a model and credits; still needs A for no key |

## What the person sees

Entry screen: language, then **Start**. The conversation opens with a greeting and two shortcuts, **What can I get?** and **Check one scheme**. They are shortcuts for things the person can also type.

```
Left: conversation                         Right: details, results or sources
Me:      check my eligibility for family benefit
Urimai:  I'll ask a few questions. Has your husband passed away?
         [Yes] [No] [I don't know]
Me:      yes
Urimai:  Noted: Husband has passed away: Yes.  How old was he?      | Your details
...                                                                  |
Urimai:  Please check your answers.        [Yes, show my result]     | 4 details
Urimai:  National Family Benefit: you may be eligible.               | Result card:
         An office still needs to check these points.                | reasons, checks,
         [Check other schemes] [Ask a question]                      | sources, Fill button
```

## How a conversation works

### State

`POST /api/agent/turn` takes the language, the state, and one input (typed or spoken text, a tapped answer, or an action such as confirm or change). It returns the new state, what Urimai says, quick replies, and what the right side shows. The state holds the schemes being checked, the answers, the pending question, whether the answers are confirmed, and the last topic.

The browser keeps the state in memory; the server stores and logs none of it. The server validates it on every turn. It is a POST so nothing personal appears in an address. The step logic is a plain function, so whole conversations can be tested with pytest. Today this logic is spread through `App.tsx`, which has no tests.

### What the person means

| Meaning | How it is recognised without a key | What happens |
|---|---|---|
| Question | Existing topic matching | Today's chat reply. A scheme reply offers **Check if I may qualify** |
| Check schemes | A "check" phrase ("check", "eligible", "can I get", "ask me questions", with Tamil and Tamil in English letters) and a topic that has rules | Check those schemes. A topic with two schemes checks both |
| Find matches | A phrase such as "what can I get" with no named scheme | Check all nine |
| Check something without rules | A check phrase and a topic that only has official passages, such as disability pension | Say there are no checked rules for it, and show the passages |
| Stop, back, repeat, help | Existing reply rules | As named |
| Outside | No topic | Say what the agent covers |

A message about a death ("my husband died, what help is there?") gets today's reply and an offer to check those schemes. "Check eligibility" with no scheme asks which one, or all. A hyphen no longer hides a topic name ("family-benefit"). The phrases are data in the agent folder.

**While a question is pending**, a message ending in `?` or containing a check phrase is a request. Anything else is first read as the answer. If it is not an answer, it is treated as a request. After a side question, Urimai repeats the pending question. A request to check another scheme switches to it and keeps the answers.

**Without the search model or database**, shortcuts, scheme buttons, tapped answers, results and naming a scheme by its listed words still work.

### Questions and answers

- `next_question` is given only the schemes being checked. For one scheme and the made-up demo widow, it asked 2 to 5 questions and reached the same outcome as with all her answers. No scheme needs a question whose parent question it would skip (checked in the rule files on 29 Nov).
- It must also ask what decides an **amount**, for schemes not yet ruled out. The drivers' and manual workers' boards need `death_cause` only for the amount; without it, amounts that do not apply could show.
- Five questions no rule uses are not asked: district, village or city, when the husband died, her income, and adult relatives. The form widget asks on the form for anything it needs and was not given. Results and their checks come from the rule files, so they do not change.
- Typed answers reuse `understand/rules.py`, connected through the API route so blocks still do not import each other. A bare yes or no is matched to the question's option. A number question accepts a sentence with exactly one number. Option aliases ("driver") are data in the agent folder. In a test of 18 typed replies the existing rules understood 14.
- Each accepted answer is read back ("Noted: …"). An unclear one changes nothing, and the tap buttons stay.
- A different value for something already answered is never applied silently: only **Change**, or an explicit correction that Urimai reads back, changes it. A change clears results. Answers to questions that are no longer visible are not sent to the rules.

### Results

- Nothing is evaluated until the person confirms the listed answers (button, or a typed yes).
- Each checked scheme shows **may be eligible**, **needs more information** or **appears not eligible**, with the existing reasons, checks, conflicts, sources, review label and no-guarantee line.
- **Check this first** names the first possible match in the existing suggestion order, with its reasons and what an office must check. With no possible match, Urimai lists what needs more information and what is missing. It never suggests a scheme that appears not eligible.
- After any result it offers **Check other schemes**: all nine, reusing the answers, asking only what is left, then confirming again. It offers this first when what was checked does not fit.
- The Fill button stays on results where a form exists.

## Agent folder

```
agents/civic-services/benefits/
├─ agent.yaml      id, name, role and limits, languages, scheme order, suggestion order,
│                  story details the AI may suggest, check and find phrases, option aliases
├─ prompt.md       the AI's instructions (now in brain/extract.py)
├─ topics.yaml
├─ questions/      en.yaml, ta.yaml
├─ lines/          en.yaml, ta.yaml: what the agent says, and labels for its questions
├─ schemes/        the nine rule files
└─ knowledge/      sources.yaml, passages.jsonl, manifest.json
```

- Screen text (buttons, themes, tabs) stays in `backend/app/content/lines/`. `/api/content/{lang}` returns both together, so the screen reads it as before. A key in both places stops startup.
- Form maps, widget lines and the practice portal stay where they are. Startup still checks each form's scheme exists.
- The lists now in code move into `agent.yaml`: `ORDER` in the scheme loader, `GROUPS` in `suggest.py`, and the story keys in `extract.py`. New conversation code names no scheme.
- One agent is loaded from one path. A missing or invalid file stops startup, as rule files do now.
- The Dockerfile copies `agents/` into the image. The knowledge build script, tests and the widget's end-to-end server follow the new paths. Files move with `git mv`. Moving a rule file does not change its review checksum, which covers content only.

## Voice and AI

- **Voice** uses the existing routes, so the dev setup uses local models and a Sarvam key uses Sarvam. What is spoken goes through the same turn as typing. Consent comes before the microphone. Replies are spoken to someone who spoke, and only the app's own lines can be spoken. In local mode Tamil is text only.
- **AI help** runs only when AI is available and the rules cannot tell what was meant. It returns a meaning, scheme ids and suggested details, never a reply. Scheme ids must be the agent's. A detail needs a quote found in the message, a valid value, and a key allowed in `agent.yaml`. Suggested details are shown as noted from what the person said and confirmed with the rest. A failed call changes nothing. These calls share the existing per-minute limit on paid calls.
- The local model is weak. It is used to test the path, not to judge understanding.

## Stages

Each stage is one branch that works on its own and keeps the default setup starting.

| Stage | Work | Done when |
|---|---|---|
| 1. Move | The agent folder, no change in behaviour | All tests and the 6 widget scenarios pass; Docker build starts with no `.env` |
| 2. Conversation | Turn route and screen, typed and tapped. **Start** replaces *Ask Urimai* and *Check what I can get*. *Talk to Urimai* stays for now. The chat's existing microphone feeds the new turn | Answering, checking one scheme, finding matches and offering others work with no key, in English and Tamil, with the Fill button on results that have a form |
| 3. Voice | Questions and results spoken, opening story in the conversation, *Talk to Urimai* and unused old paths removed | Both setups: dev voice works in English; with no key, voice is off |
| 4. Understanding | AI help | Mixed requests work with a test AI; nothing changes when it fails |
| 5. Sarvam check | By hand, in Tamil and English, when local testing satisfies you | Problems listed and fixed or accepted |

**Time:** stop feature work at noon on 30 Nov. A stage not working and merged by then is left out. This is a cutoff, not an estimate that all stages will fit. The video and deck come after.

## How we check it

1. Conversation tests with pytest: each of the nine schemes alone; find matches; not eligible then check others; a side question and a scheme switch while a question is pending; change an answer; confirm required; Tamil; no search model; state that has been tampered with.
2. For several made-up people (not only the demo widow), a one-scheme check gives the same outcome and amounts as using all their answers.
3. About 30 messages for the check and find meanings, written before tuning, including the user's own example and questions that must not start a check. Bar: at least 25 right and no outside message starts a check. Report the score.
4. Widget scenario 5 (website to practice portal) is updated for the new screen and passes with the other five.
5. Browser at 360px and 1280px. Fresh clone with no `.env`: Docker starts and a one-scheme check works.

## Risks

- Understanding without a key is limited to phrases and short answers. Tap answers are the fallback.
- The search model is not in `backend/model/` on this Mac. Fetch it before the real-model tests; two fail today for that reason.
- Stage 2 rewrites much of `App.tsx` a day before the deadline. The old buttons are removed only in a branch where the new conversation passes its checks.
- Tamil phrases and wording have no native check.
- The separate folder does not make a second agent plug-and-play: stored details and screen groups are still in code.

## Left to the builder

Request and response shapes, file layout in the backend and frontend, which line keys move, exact phrases and wording, and when the old chat route is removed.

## Changed while building

- **Consent covers typed words.** The design sent typed messages to AI whenever a key was set, but the consent text only covered voice. Now AI is used only after the person agrees, and the text says that what they say and type is sent.
- **Typed answers are read strictly.** The widget's reply matcher alone read "my husband is no more" as not widowed and "he was not a driver" as driver. Yes or no now needs the rest of the reply to agree, a negation makes other choices unclear, and a number counts only beside words about age.
- **The AI cannot answer "I don't know" for someone.** The local model did, and the question would not have been asked.
- **Widget scenario 5** now expects the district to be asked on the form, as the website no longer collects it.
- The progress bar went: the number of questions changes with what is being checked.
- `/api/chat` and `/api/eligibility` stay. The screen no longer calls them, but their tests cover the shared search and rules. `/api/conversation/*`, including a paid route, is removed.
- Stages 3 and 4 were built together, as the opening story needs the AI path.

