# Urimai: end-to-end test cases

For the benefits agent on branch `feat/benefits-agent` (29 Nov 2026). Run the commands from the repository root. Open http://localhost:3000.

**How far each case has been checked** is in the "Run" column of each part:
- **Replayed**: the typed steps were run word for word against the final build.
- **Scripted**: an automated browser or voice test covers it. Voice used computer-generated speech, not a real person.
- **Not run**: nobody has tried it yet.

---

## Part A: no key, as a grader runs it

Setup (your dev stack must be stopped first; this keeps its downloaded models):

```bash
docker compose -p urimai-dev down
docker compose --env-file /dev/null up --build
```

`--env-file /dev/null` makes Compose ignore your `.env`, so no key is used. Wait about 10 seconds after it starts, then check http://localhost:3000/api/health shows `"database":true`, `"semantic_search":true`, `"voice_ready":false`.

Use **Start again** (the round arrow, top of the chat) between cases.

| # | Steps | Expected | Run |
|---|---|---|---|
| TC1 | Open the page. | Tamil and English buttons and one **Start** button. No "Talk to Urimai", "Ask Urimai" or "Check what I can get". Footer: "Sarvam key not set". | Scripted |
| TC2 | Choose English, press **Start**. | Greeting "Hello, and welcome. I am Urimai. What is your name?" with no buttons. Only a typing box: no microphone, no "Use my voice". Typing a name replies "Nice to meet you, <name>." and then shows **What can I get?** and **Check one scheme**. | Replayed |
| TC3 | **Your example.** Type `Check my eligibility for family benefit`. Then type, one at a time: `yes he passed away`, `he was 54`, `yes he was`, `yes we have a card`. Press **Yes, show my result**. | Exactly 4 questions. Each answer is read back with "Noted". The right panel lists the 4 answers. No result before you confirm. Result: **National Family Benefit Scheme: May be eligible**, "Check this first", ₹20,000 once, what is still to be checked, sources, and the no-guarantee line. No Fill button (this scheme has no form). | Replayed |
| TC4 | **Doubtful answers.** Type `check my eligibility for family benefit`, `yes`. At "How old was he…" type `my son is 30`, then `between 50 and 60`. | Neither is recorded. "Sorry, I did not understand…" and the same question again. | Replayed |
| TC5 | **Side question.** Still there, type `what is the old age pension?` | The old age pension card shows on the right, then the same question is asked again. | Replayed |
| TC6 | Type `go back`, then `stop`. | `go back` asks "Has your husband passed away?" again. `stop` ends the check. | Replayed |
| TC7 | **Confirm safety.** Start again. Type `check my eligibility for family benefit`, `yes`, `54`, `yes`, `yes`. Now type `yes but his age was 61`. Then in **Your details**, press Change (pencil) beside "His age then", type `61`, and confirm. | The "yes but" message shows no result: it says to tap Change, and the confirm button stays. After the change: **Appears not eligible** (he must be 59 or younger). | Replayed |
| TC8 | **Not eligible, then others.** Start again. Type `can I get the old age pension`. Answer using the table below, confirm. Press **Check other schemes**, answer the rest from the table, confirm. | First result: old age pension **appears not eligible**, and **Check other schemes** is offered first. It does not ask your age or Tamil Nadu again. Final: **may be eligible**: destitute widow, national widow, family benefit, construction board. **Needs more information**: PMJJBY. **Appears not eligible**: old age, drivers' board, manual workers' board, PMSBY. "Check this first" is **Widow pension**. | Replayed |
| TC9 | **Handoff to the form widget.** From TC8's results, open **Destitute Widow Pension** and press **Fill the application with Urimai** (allow the pop-up). | A new tab opens the practice portal marked as not a government site. The widget carries your answers, such as marital status. It **asks the district** on the form, which is expected now. | Scripted |
| TC10 | Start again. Type `check my eligibility`. Then type `family benefit`. | It asks which one, listing nine schemes and "All of them". Naming one starts its questions. | Replayed |
| TC11 | Start again. Type `check my eligibility for disability pension`. | "I have no checked rules for that…", with official passages on the right. No questions. | Replayed |
| TC12 | Start again. Type `Who is eligible for widow pension?` | Information on both widow pensions, **no questions**, and a **Check if I may qualify** button. | Replayed |
| TC13 | Start again. Type `can I get a passport`. | Says it is not covered. No questions. | Replayed |
| TC14 | **Tamil.** Start again, choose தமிழ், Start. Type `விதவை ஓய்வூதியம் எனக்கு கிடைக்குமா`, then `ஆமாம்`, `58`, `ஆமாம்`. Tap the rest, then type `ஆமாம்` at the confirm step. | Questions and replies in Tamil. Result for both widow pensions. **Read the Tamil yourself: no native reader has checked the new lines.** | Replayed (wording not checked) |
| TC15 | **Phone.** In the browser's device toolbar, set width 360. Press **Check one scheme** > **All of them**, answer by tapping, confirm. | Two tabs. No sideways scrolling. All buttons easy to tap. At the confirm step the details tab opens with a confirm button. | Scripted |
| TC16 | Mid-check, reload the page. | Back at the language screen with nothing remembered. | Not run |

Answers for TC8 (type them, or tap the matching button):

| Question | Answer |
|---|---|
| Do you live in Tamil Nadu? | Yes |
| How old are you? | 58 |
| Has your husband passed away? | Yes |
| How old was he when he passed away? | 54 |
| Was it a natural death or an accident? | Natural death or illness |
| Was he the main earner in your family? | Yes |
| What work did he do? | Construction work |
| Was he registered with a workers' welfare board? | Yes |
| …yearly insurance deduction? | I don't know |
| About how much is your house or land worth? | Under ₹50,000, or none |
| …below-poverty-line card or number? | Yes |

---

## Part B: voice with local models (no Sarvam credits)

```bash
docker compose down
docker compose -p urimai-dev -f docker-compose.yml -f docker-compose.dev.yml up --build
```

`/api/health` should show `"ai":"local"` and `"voice_ready":true`. These cases need **your own voice**: only computer-generated speech has been tested. Local speech and AI are much weaker than Sarvam, so judge the flow, not the understanding.

| # | Steps | Expected | Run |
|---|---|---|---|
| V1 | English, Start. Type `hello`. Press **Use my voice**. | No microphone before agreeing. The consent text says that what you **say and type** is sent. (It names Sarvam even in local mode; nothing goes there.) | Scripted |
| V2 | Agree. Tap to speak: "Check my eligibility for family benefit." Tap to finish. | Your words appear with a microphone mark. The first question is shown and read aloud. | Scripted |
| V3 | Answer by voice: "Yes, he passed away." / "He was fifty four." / "Yes, he was." / "Yes, we have a card." | Each is noted and read back. Then it asks you to check the answers. | Scripted |
| V4 | Say "Yes." | Result shown and read aloud: may be eligible. | Scripted |
| V5 | Start again, agree again. Say: "I am fifty eight years old. My husband passed away. What help is there?" | Details it caught show as "Noted from what you said", and nothing is decided. **The local model usually catches only the age.** | Scripted |
| V6 | On a question, press **Hear it again**. | The question is read again. | Not run |
| V7 | Choose தமிழ், agree to voice, type a Tamil request. | Tamil is not read aloud locally. The microphone stays. | Scripted |
| V8 | Try noise, silence and an unclear word. | Nothing is recorded as an answer; it asks again. | Not run |
| V9 | After results, press **Fill the application with Urimai** and use the widget's microphone. | The widget listens; English is spoken. | Not run since this change |

---

## Part C: Sarvam check (stage 5; spends credits; never run)

Only after Parts A and B satisfy you. This uses the key in your `.env`.

```bash
docker compose -p urimai-dev down
docker compose up --build
```

Keep it short to save credits. Write down what was heard whenever something is wrong.

| # | Steps | What to look for |
|---|---|---|
| S1 | English voice: repeat V2 to V4. | Same result as V4. |
| S2 | Say or type, after agreeing: "I'm 58, my husband died, can I get family benefit?" | Starts the family benefit check. Ideally notes age and widowed and does not ask them again. |
| S3 | Tamil voice: "விதவை ஓய்வூதியம் எனக்கு கிடைக்குமா", then answer by voice, including a number and a mixed Tamil-English reply. | Answers noted correctly; Tamil read aloud. |
| S4 | A Tamil story: "எனக்கு 58 வயசு. என் கணவர் இறந்துட்டார்." | Only details you actually said are noted. |
| S5 | Say something unrelated, such as asking about a passport. | No check starts. |
| S6 | One pass through the widget on the practice portal in Tamil. | Fills and confirms; never asks for Aadhaar by voice. |

**Do not record the demo with the local setup.**

---

## Known behaviour (not failures)

- Typed or spoken answers are read **strictly**. If a reply is doubtful, the question is asked again; tap the answer.
- Requests are recognised by set phrases. Unusual wording may be answered as a question; use the buttons.
- "I am a widow aged 45, what can I get?" checks the two **widow pensions** because it names "widow". Use **Check other schemes** afterwards.
- The family questions assume a husband. A child asking about a parent is not covered.
- The first moments after startup, official passages may say search is not available while they load.

## Automated checks

```bash
(cd backend && .venv/bin/pytest)                      # 529 passed, 10 skipped
(cd backend && .venv/bin/python scripts/fetch_model.py model)   # once
(cd backend && MODEL_DIR=model .venv/bin/pytest tests/test_agent_intents.py tests/test_chat.py tests/test_embedder.py)   # 23 passed
(cd frontend && npm run build)
(cd widget && npm test && npm run e2e)                # 21 unit tests, 6 scenarios
```

## Before submitting

After merging, clone the repository into an empty folder, with no `.env`, run `docker compose up --build`, and repeat TC1, TC3 and TC8.
