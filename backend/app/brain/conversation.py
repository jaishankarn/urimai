"""The agent: one step of a conversation. Code decides what happens next and what is said.

`step(state, input)` returns the new state and what to show. Every line is a saved one, filled only with text from
the reviewed rules and the person's own answers. Outcomes come from the rules engine, and only after the person
confirms. Nothing here names a scheme: what the agent knows comes from its folder.
"""
import re
import unicodedata
from dataclasses import dataclass
from typing import Callable

from app.brain import answers, interpret
from app.brain.intent import Meaning, has, meaning, named_schemes, tidy
from app.brain.questions import next_question
from app.brain.suggest import suggest
from app.contracts.agent import Agent
from app.contracts.chat import Reply
from app.contracts.content import Content, Question
from app.contracts.conversation import First, Input, Line, Quick, State, Turn
from app.contracts.facts import Facts
from app.contracts.handoff import FieldInfo
from app.contracts.scheme import Scheme
from app.eligibility.engine import evaluate

OPTIONS_READ = 6  # at most this many choices are read out after a question
SHORT_REPLY = 7  # "say that again" and "what are the options" count only in a reply this short

SUMMARY_ABOVE = 3  # more schemes than this are summed up, not listed one by one
FIRST_PERSON = {"i", "me", "my", "we", "our", "us", "myself", "im"}  # words that talk about the person
NAME_WORDS = 3  # a reply to "What is your name?" is at most this many words


def looks_like_name(text: str, avoid: set[str]) -> bool:
    """A short reply of letters, spaces, dots, apostrophes and hyphens (Tamil vowel signs count as letters), with no
    word the agent knows from its own requests ("check", "scheme"...), so a request is never taken for a name."""
    said = text.strip()
    if not said or len(said) > 40 or len(said.split()) > NAME_WORDS:
        return False
    if any(word in avoid for word in tidy(said).split()):
        return False
    return any(ch.isalpha() for ch in said) and all(
        ch.isalpha() or unicodedata.category(ch).startswith("M") or ch in " .'-" for ch in said)


@dataclass
class Tools:
    """What the agent uses. The API route supplies them."""
    agent: Agent
    schemes: list[Scheme]
    topics: list
    lines: dict[str, Content]
    understand: answers.Understand
    # A searched answer to a question, or None when search is not available.
    search: Callable[[str, str, str | None], Reply | None]
    match: Callable[[str], object] | None = None  # the chat's topic for a message; None without the search model
    # The AI, when one can be used now: `ai()` gives a chat function or None. Used only with the person's consent.
    ai: Callable[[], interpret.Chat | None] = lambda: None


# Other Indian scripts (Devanagari to Odia, Telugu to Sinhala) and Arabic (Urdu). Tamil is U+0B80-U+0BFF, between them.
OTHER_SCRIPTS = re.compile(r"[\u0900-\u0B7F\u0C00-\u0DFF\u0600-\u06FF]")
TAMIL_OR_LATIN = re.compile(r"[A-Za-z\u0B80-\u0BFF]")


def other_language(text: str) -> bool:
    """Written mostly in a language Urimai does not speak. Romanised Hindi ("mujhe pension chahiye") is not caught."""
    return len(OTHER_SCRIPTS.findall(text)) > len(TAMIL_OR_LATIN.findall(text))


def visible(questions: list[Question], facts: dict) -> list[Question]:
    """Questions whose conditions are met by answers to questions that are themselves shown."""
    shown: set[str] = set()
    found = []
    for question in questions:
        if all(fact in shown and facts.get(fact) in values for fact, values in (question.show_if or {}).items()):
            shown.add(question.id)
            found.append(question)
    return found


class Conversation:
    def __init__(self, tools: Tools, lang: str, state: State, consent: bool = False):
        self.t, self.lang, self.state = tools, lang, state
        # Nothing the person says goes to an AI service unless they have read where it goes and agreed.
        self.ai = tools.ai() if consent else None
        self.content = tools.lines[lang]
        self.other = tools.lines["ta" if lang == "en" else "en"]
        self.ui = self.content.ui
        self.questions = {q.id: q for q in self.content.questions}
        self.turn = Turn(state=state)
        self._tidy_state()

    def _tidy_state(self) -> None:
        """The screen sends the state back, so it is checked: unknown names are dropped, impossible stages reset."""
        s = self.state
        known = [x.id for x in self.t.schemes]
        s.checking = [i for i in known if i in s.checking]
        s.skipped = [i for i in dict.fromkeys(s.skipped) if i in self.questions]
        s.answered = list(dict.fromkeys(i for i in s.answered if i in self.questions))
        if s.asking not in self.questions:
            s.asking = None
        if (s.stage == "asking" and not (s.asking and s.checking)) or (s.stage in ("confirm", "results") and not s.checking):
            s.stage, s.asking = "idle", None

    # ---- what is known ----
    def facts(self) -> Facts:
        """Only answers to questions that are shown, so a hidden old answer can never affect a result."""
        given = self.state.facts.model_dump(exclude_none=True)
        return Facts(**{q.id: given[q.id] for q in visible(self.content.questions, given) if q.id in given})

    def chosen(self) -> list[Scheme]:
        return [x for x in self.t.schemes if x.id in self.state.checking]

    def next_id(self) -> str | None:
        return next_question(self.chosen(), self.content.questions, self.facts(), self.state.skipped)

    # ---- saying things ----
    def line(self, key: str, **values: str) -> None:
        """A saved line. With nothing to fill in, the other language is shown under it."""
        sub = None if values else self.other.ui[key]
        self.turn.messages.append(Line(text=self.ui[key].format(**values) if values else self.ui[key], sub=sub))

    def say(self, text: str, **extra) -> None:
        self.turn.messages.append(Line(text=text, **extra))

    def offer(self, label_key: str, type: str, **extra) -> None:
        self.turn.quick.append(Quick(label=self.ui[label_key], input=Input(type=type, **extra)))

    def shortcuts(self) -> None:
        self.offer("agent_find", "find")
        self.offer("agent_choose", "choose")

    def ask(self, question_id: str) -> None:
        self.state.stage, self.state.asking = "asking", question_id
        other = next(q for q in self.other.questions if q.id == question_id)
        facts = self.facts().model_dump(exclude_none=True)
        # The choices are part of the question's own wording, so nothing is added to what is said.
        self.say(self.questions[question_id].worded(facts), sub=other.worded(facts))

    def choices_text(self, question_id: str) -> str | None:
        """"You can say: yes, no." A long list (the districts) is not read: it is a list to pick from."""
        options = self.questions[question_id].options or []
        if self.questions[question_id].type != "choice" or not 1 < len(options) <= OPTIONS_READ:
            return None
        return self.ui["say_options"].format(options=", ".join(o.label for o in options))

    def read_options(self, question_id: str) -> None:
        """Asked for ("what are the options"): the choices are shown and read out."""
        text = self.choices_text(question_id)
        if text:
            self.say(text)

    # ---- moving on ----
    def advance(self) -> None:
        self.turn.quick = []
        if following := self.next_id():
            return self.ask(following)
        self.state.stage, self.state.asking = "confirm", None
        self.line("agent_confirm")
        self.offer("agent_confirm_button", "confirm")

    def check(self, scheme_ids: list[str]) -> None:
        wanted = [x.id for x in self.t.schemes if x.id in scheme_ids]
        if not wanted:
            return self.choose()
        fresh = self.state.stage != "asking"
        self.state.checking, self.state.offered = wanted, False
        if fresh:
            self.line("agent_start")
        self.advance()

    def find(self) -> None:
        self.check([x.id for x in self.t.schemes])

    def choose(self) -> None:
        self.state.stage, self.state.asking, self.state.offered = "which", None, False
        self.line("agent_which")
        for scheme in self.t.schemes:
            self.turn.quick.append(Quick(label=getattr(scheme.name, self.lang), input=Input(type="check", schemes=[scheme.id])))
        self.offer("agent_all", "find")

    def stop(self) -> None:
        self.state.stage, self.state.asking, self.state.checking, self.state.offered = "idle", None, [], False
        self.line("agent_stopped")
        self.shortcuts()

    def forget(self, question_id: str) -> None:
        setattr(self.state.facts, question_id, None)
        self.state.skipped = [i for i in self.state.skipped if i != question_id]
        self.state.answered = [i for i in self.state.answered if i != question_id]

    def answer(self, question_id: str, value: str) -> bool:
        """Record an answer to the pending question. False, changing nothing, when it is not one of the answers."""
        question = self.questions.get(question_id)
        if question is None or self.state.stage != "asking" or question_id != self.state.asking:
            return False
        if question.type == "number" and value != "unknown":
            low, high = question.min or 0, question.max if question.max is not None else 120
            if not (value.isdecimal() and low <= int(value) <= high):
                return False
        elif question.type != "number" and value not in [o.value for o in question.options or []]:
            return False
        self.forget(question_id)
        if question.type == "number" and value == "unknown":
            self.state.skipped.append(question_id)
        else:
            setattr(self.state.facts, question_id, int(value) if question.type == "number" else value)
        self.state.answered.append(question_id)
        label = (self.ui["dont_know"] if value == "unknown" else
                 next((o.label for o in question.options or [] if o.value == value), value))
        self.say(f"{self.ui[f'label_{question_id}']}: {label}", badge=self.ui["last_answer"])
        self.advance()
        return True

    def change(self, question_id: str) -> None:
        if question_id not in self.state.answered:
            return
        self.forget(question_id)
        if self.state.checking:
            return self.ask(question_id)
        # A detail noted from a story, before any check: remove it. It is asked when a check needs it.
        self.line("agent_removed", label=self.ui[f"label_{question_id}"])
        self.shortcuts()

    def back(self) -> None:
        if not self.state.answered:
            return self.stop()
        previous = self.state.answered[-1]
        self.forget(previous)
        self.ask(previous)

    # ---- results ----
    def confirm(self) -> None:
        # Only a complete set of answers the person has been shown.
        if self.state.stage != "confirm" or self.next_id() is not None:
            return self.advance() if self.state.checking and self.state.stage == "confirm" else None
        results = evaluate(self.chosen(), self.facts())
        self.state.stage = "results"
        self.turn.results = results
        by = {name: [r for r in results if r.outcome == name]
              for name in ("potentially_eligible", "needs_more_information", "appears_ineligible")}
        if len(results) > SUMMARY_ABOVE:
            self.line("agent_summary", may=str(len(by["potentially_eligible"])),
                      more=str(len(by["needs_more_information"])), no=str(len(by["appears_ineligible"])))
        else:
            for r in results:
                self.line("agent_result", name=getattr(r.name, self.lang), outcome=self.ui[f"outcome_{r.outcome}"])
        suggested = suggest(results, self.ui, self.lang, self.t.agent).suggestions
        if suggested:
            top = suggested[0]
            self.turn.first = First(**top.model_dump(include={"key", "scheme_ids", "title", "reasons", "check", "note"}))
            self.line("agent_check_first", name=top.title)
            if top.note:
                self.say(top.note)
            if top.reasons:
                self.line("say_why", reasons="; ".join(top.reasons))
            if top.check:
                self.line("say_check", check=top.check)
        elif by["needs_more_information"]:
            for r in by["needs_more_information"][:SUMMARY_ABOVE]:
                missing = [getattr(c.text, self.lang) for c in r.conditions if c.status in ("unknown", "needs_check")]
                missing = missing or [getattr(c.text, self.lang) for c in r.checks]
                self.line("agent_needs_more", name=getattr(r.name, self.lang), missing="; ".join(missing))
        else:
            self.line("say_nothing")
        self.line("no_guarantee")
        everything = len(self.state.checking) == len(self.t.schemes)
        if not everything:
            self.state.offered = True
            self.offer("agent_check_others", "check_others")
        self.offer("agent_choose", "choose")

    # ---- messages ----
    def meaning(self, text: str) -> Meaning | None:
        return meaning(text, self.t.agent, self.t.topics, self.t.match, self.state.about)

    def name(self, text: str) -> None:
        """The reply to the welcome's "What is your name?". A name is thanked and not kept; a yes or no is let go;
        anything else (a request, a question, a story) is answered as it would be at any other time."""
        self.state.stage = "idle"
        if self.meaning(text) is not None or self.is_asking(text) or self.is_next(text):
            return self.message(text)
        name = self.name_of(text)
        if self.agreed(text) is not None:
            self.line("agent_name_skip")
        elif name:
            self.state.name = name
            self.say(self.ui["agent_name_reply"].format(name=name))
        else:
            return self.message(text)
        self.shortcuts()

    def name_of(self, text: str) -> str | None:
        """The name in a reply: the whole reply, or what follows an introduction such as "my name is" (any language
        the agent's phrase list gives). None when it does not read as a name."""
        said = text.strip()
        leads = sorted(self.t.agent.phrases.name_lead, key=len, reverse=True)
        if leads:
            pattern = r"^(?:" + "|".join(re.escape(lead) for lead in leads) + r")(?=\s|$)[\s:,.\-]*"
            said = re.sub(pattern, "", said, count=1, flags=re.IGNORECASE).strip()
        return said if said and looks_like_name(said, self.request_words()) else None

    def request_words(self) -> set[str]:
        """Every word the agent's own phrases use, so a request is not read as a name."""
        p = self.t.agent.phrases
        lists = (p.check, p.find, p.how, p.filler, p.all, p.dont_know, p.about_me, p.asking, p.results, p.apply,
                 p.repeat, p.options, p.next, p.approve, p.correction)
        return {word for phrases in lists for phrase in phrases for word in tidy(phrase).split()}

    def is_next(self, text: str) -> bool:
        """"Continue" or "next": a short reply that asks to move on."""
        return len(tidy(text).split()) <= SHORT_REPLY and has(self.t.agent.phrases.next, tidy(text))

    def message(self, text: str) -> None:
        state = self.state
        if other_language(text):  # nothing is read from it; a waiting question is asked again
            self.line("agent_other_language")
            return self.ask(state.asking) if state.stage == "asking" else None
        if state.stage == "name":
            return self.name(text)
        if state.stage == "asking":
            return self.reply_to_question(text)
        if self.is_next(text) and state.stage in ("idle", "which"):
            # Nothing is waiting to be continued: say so and offer the two ways in.
            self.line("agent_nothing_next")
            return self.shortcuts()
        agreed = self.agreed(text)
        if state.stage == "confirm" and agreed is not None:
            return self.confirm() if agreed else self.line("agent_change_hint")
        fill, results = self.wants(self.t.agent.phrases.apply, text), self.wants(self.t.agent.phrases.results, text)
        if state.stage == "confirm" and (fill or results):
            # "Show my results" or "let's fill the form" at the confirm step is a yes to the answers shown.
            self.confirm()
            return self.fill() if fill else None
        if state.stage == "results" and fill:
            return self.fill()
        if state.stage == "results" and results:
            self.turn.results = evaluate(self.chosen(), self.facts())  # the website shows them again
            return self.line("agent_summary_again")
        if state.offered and agreed:
            return self.find()
        if state.offered and agreed is False and state.stage == "idle" and not state.checking:
            state.offered = False
            return self.line("agent_greeting_no")
        if state.stage == "which":
            if named := named_schemes(self.t.topics, tidy(text)):
                return self.check(list(dict.fromkeys(s for t in named for s in t.schemes)))
            if has(self.t.agent.phrases.all, tidy(text)):
                return self.find()
        if answers.command(text, self.t.understand) == "stop":
            return self.stop()
        found = self.meaning(text)
        if state.stage == "confirm":
            return self.said_at_confirm(text, found)
        noted = False
        if self.ai and self.worth_asking_ai(text, found):
            helped = interpret.interpret(self.ai, text, self.t.agent, [x.id for x in self.t.schemes])
            noted = self.note(helped.facts)
            if found is None and helped.intent:
                found = Meaning(helped.intent, helped.schemes)
        self.request(text, found)
        if noted and not found:  # a story with no request: offer to look
            self.turn.quick = [q for q in self.turn.quick if q.input.type != "find"]
            self.turn.quick.insert(0, Quick(label=self.ui["agent_find"], input=Input(type="find")))

    def is_personal(self, text: str) -> bool:
        """The person talks about themselves ("I", "my", "me", or a phrase such as "I am"), so a request is theirs."""
        said = tidy(text)
        return bool(FIRST_PERSON & set(said.split())) or has(self.t.agent.phrases.about_me, said)

    def wants(self, phrases: list[str], text: str) -> bool:
        """A request in the person's words. Not one that opens as a question about how ("how do I apply?")."""
        said = tidy(text)
        if any(said == tidy(w) or said.startswith(tidy(w) + " ") for w in self.t.agent.phrases.how):
            return False
        return has(phrases, said)

    def fill(self) -> None:
        """The person asked to fill an application. The schemes that look likely, the one to check first leading; the
        website opens a form for the first one that has one, and asks before anything is typed."""
        results = self.turn.results or evaluate(self.chosen(), self.facts())
        likely = [r.scheme_id for r in results if r.outcome == "potentially_eligible"]
        if not likely:
            return self.line("agent_fill_none")
        first = suggest(results, self.ui, self.lang, self.t.agent).suggestions
        best = [s for top in first[:1] for s in top.scheme_ids if s in likely]
        self.turn.fill = list(dict.fromkeys(best + likely))
        self.line("agent_fill_start")

    def said_at_confirm(self, text: str, found: Meaning | None) -> None:
        """Waiting for the person to confirm. A question is answered; anything else is most likely a correction,
        which is made with Change. The confirm button stays either way."""
        if self.approves(text):  # "everything looks okay": the answers are right, so the results come
            return self.confirm()
        if found or self.is_asking(text):
            self.request(text, found, pending=True)
        else:
            self.line("agent_change_hint")
        if self.state.stage == "confirm" and not any(q.input.type == "confirm" for q in self.turn.quick):
            self.turn.quick = []
            self.offer("agent_confirm_button", "confirm")

    def approves(self, text: str) -> bool:
        """An approval in the person's own words, with no correction in the same reply."""
        said = tidy(text)
        phrases = self.t.agent.phrases
        return has(phrases.approve, said) and not has(phrases.correction, said)

    def worth_asking_ai(self, text: str, found: Meaning | None) -> bool:
        """Only when the rules cannot tell what was meant, or the message tells something about the person."""
        said = tidy(text)
        if any(c.isdigit() for c in said) or has(self.t.agent.phrases.about_me, said):
            return True
        if found is not None:
            return False
        topic = self.t.match(text) if self.t.match else None
        return topic is None and not named_schemes(self.t.topics, said)

    def note(self, facts: dict) -> bool:
        """Keep details the person told, where nothing was answered. They are listed and confirmed with the rest."""
        noted = False
        for question_id, value in facts.items():
            if value == "unknown":
                continue  # only the person can say they do not know; recording it would stop the question being asked
            question = self.questions[question_id]
            earlier = getattr(self.state.facts, question_id)
            if earlier is not None or question_id in self.state.skipped:
                if earlier != value:
                    self.line("agent_kept", label=self.ui[f"label_{question_id}"])
                continue
            setattr(self.state.facts, question_id, value)
            self.state.answered.append(question_id)
            shown = next((o.label for o in question.options or [] if o.value == value), str(value))
            self.say(f"{self.ui[f'label_{question_id}']}: {shown}", badge=self.ui["agent_heard"])
            noted = True
        return noted

    def agreed(self, text: str) -> bool | None:
        """A bare yes or no, as the whole reply. "Yes, but my age is wrong" is not a yes."""
        if tidy(text) == tidy(self.ui["agent_confirm_button"]):
            return True
        found = self.t.understand(FieldInfo(key="agree"), "done", text)  # reads only a whole-reply command
        return True if found.intent == "done" else False if found.intent == "no" else None

    def is_asking(self, text: str) -> bool:
        """The person is asking something, with or without a question mark."""
        said = tidy(text)
        return text.rstrip().endswith(("?", "？")) or any(
            said == tidy(w) or said.startswith(tidy(w) + " ") for w in self.t.agent.phrases.asking)

    def reply_to_question(self, text: str) -> None:
        pending = self.state.asking
        said = tidy(text)
        if len(said.split()) <= SHORT_REPLY:
            if has(self.t.agent.phrases.options, said):
                self.ask(pending)
                return self.read_options(pending)
            if has(self.t.agent.phrases.repeat, said):
                return self.ask(pending)
        if self.is_next(text):
            # "Continue": the question waiting is left for now, and the next one is asked.
            if pending not in self.state.skipped:
                self.state.skipped.append(pending)
            self.line("agent_passed")
            return self.advance()
        word = answers.command(text, self.t.understand)
        if word in ("repeat", "help"):
            return self.ask(pending)
        if word == "stop":
            return self.stop()
        if word == "back":
            return self.back()
        asks = self.is_asking(text)
        found = self.meaning(text)
        if not asks and found is None:
            other = next(q for q in self.other.questions if q.id == pending)
            value = answers.parse(text, self.questions[pending], other, self.t.agent, self.t.understand)
            if value is None and self.ai:
                value = interpret.answer(self.ai, text, self.questions[pending], self.t.agent)
            if value is not None and self.answer(pending, value):
                return
        self.request(text, found, pending=True)
        if self.state.stage == "asking" and self.state.asking == pending and self.turn.messages[-1].text != self.questions[pending].worded(self.facts().model_dump(exclude_none=True)):
            self.ask(pending)

    def request(self, text: str, found: Meaning | None, pending: bool = False) -> None:
        """Something other than an answer: a request to be checked, or a question to search."""
        if found:
            if found.kind == "check":
                return self.check(found.schemes)
            if found.kind == "find":
                return self.find()
            if found.kind == "which":
                return self.choose()
            self.line("agent_no_rules")
        reply = self.t.search(self.lang, text, self.state.about) or self.without_search(text)
        if reply is None:
            if not found:
                self.line("chat_unavailable")
            if not pending:
                self.shortcuts()
            return
        if not pending and reply.kind == "benefits" and self.is_personal(text):
            # "Which benefits can I get?" in any words, said about themselves: the questions start, not the list.
            return self.find()
        if pending and reply.kind in ("outside", "followup_unknown") and not text.rstrip().endswith(("?", "？")):
            return self.say(self.ui["not_caught"])  # most likely a muddled answer
        self.state.about = reply.about
        if not pending:
            self.state.offered = False
        self.say(reply.text)
        if reply.results or reply.passages:
            self.turn.reply = reply
        if pending:
            return
        if reply.kind == "schemes":
            self.offer("agent_check_if", "check", schemes=[r.scheme_id for r in reply.results])
        else:
            self.shortcuts()

    def without_search(self, text: str) -> Reply | None:
        """With no search model, a scheme named by its own words still gets its rules."""
        named = named_schemes(self.t.topics, tidy(text))
        if not named:
            return None
        ids = {s for t in named for s in t.schemes}
        results = evaluate([x for x in self.t.schemes if x.id in ids], Facts())
        said = self.ui["chat_schemes"]
        return Reply(kind="schemes", text=said, speech=said, results=results, about=named[0].id)

    # ---- one step ----
    def run(self, given: Input) -> Turn:
        if given.type == "start":
            self.state = self.turn.state = State(stage="name")
            self.line("agent_greeting")  # no shortcuts yet: the reply to the name brings them
        elif given.type == "message" and (given.text or "").strip():
            self.message(given.text.strip())
        elif given.type == "answer" and given.question_id and given.value is not None:
            if not self.answer(given.question_id, given.value) and self.state.stage == "asking":
                self.ask(self.state.asking)
        elif given.type == "check":
            self.check(given.schemes)
        elif given.type in ("find", "check_others"):  # the answers already given are kept
            self.find()
        elif given.type == "choose":
            self.choose()
        elif given.type == "confirm":
            self.confirm()
        elif given.type == "change" and given.question_id:
            self.change(given.question_id)
        elif given.type == "back":
            self.back()
        elif given.type == "stop":
            self.stop()
        self.turn.state = self.state
        self.turn.facts = self.facts().model_dump(exclude_none=True)
        return self.turn


def step(tools: Tools, lang: str, state: State | None, given: Input, consent: bool = False) -> Turn:
    return Conversation(tools, lang, state or State(), consent).run(given)
