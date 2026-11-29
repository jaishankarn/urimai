"""Read a typed or spoken reply as the answer to the pending question. Unclear is better than wrong.

The reply rules are the form widget's (understand/rules.py). They are passed in by the API route, so the two
blocks do not import each other. Every accepted answer is read back, and all are confirmed before any result.
"""
import re
from typing import Callable

from app.brain.intent import has, tidy
from app.contracts.agent import Agent
from app.contracts.content import Question
from app.contracts.handoff import FieldInfo, Understanding

COMMANDS = ("repeat", "stop", "back", "help")
Understand = Callable[[FieldInfo, str, str], Understanding]

# Language rules, not the agent's knowledge. The reply matcher below them looks for an option anywhere in a
# sentence, which suits filling a form but not deciding eligibility: it read "he was not a driver" as "driver".
YES = {"yes", "yeah", "yep", "yup", "haan", "ஆமாம்", "ஆமா", "ஆம்", "aama", "aamaa", "aamam"}
NO = {"no", "nope", "nah", "இல்லை", "இல்ல", "illa", "illai", "ille"}
NEGATIONS = NO | {"not", "never", "nothing", "none", "nobody", "isnt", "wasnt", "arent", "werent", "dont", "didnt",
                  "doesnt", "havent", "hasnt", "cannot", "cant", "but"}
# What may follow "no" and still plainly mean no: "no he was not", "no we dont have one".
AFTER_NO = {"he", "she", "it", "i", "we", "they", "was", "is", "am", "are", "did", "do", "does", "not", "dont",
            "didnt", "doesnt", "wasnt", "isnt", "havent", "have", "has", "had", "a", "an", "one", "the", "card"}
# The only words allowed beside a number: anything else may be about someone or something else ("my son is 30").
BESIDE_A_NUMBER = {"i", "im", "am", "he", "she", "was", "is", "my", "his", "her", "age", "aged", "years", "year", "old",
                   "about", "around", "of", "at", "then", "the", "time", "when", "died", "yes", "now",
                   "வயது", "வயசு", "எனக்கு", "அவருக்கு", "என்", "vayasu", "vayathu", "enakku", "avarukku"}


def command(reply: str, understand: Understand) -> str | None:
    """repeat, stop, back or help, when the whole reply is one."""
    found = understand(FieldInfo(key="command"), "value", reply)
    return found.intent if found.intent in COMMANDS else None


def parse(reply: str, question: Question, other: Question, agent: Agent, understand: Understand) -> str | None:
    """The option value or number meant, "unknown" for "I don't know", or None when it is not clear."""
    if has(agent.phrases.dont_know, tidy(reply)):
        return "unknown"
    words = tidy(reply).split()
    if question.type == "number":
        numbers = re.findall(r"\d+", reply)
        if numbers and [w for w in words if not w.isdigit() and w not in BESIDE_A_NUMBER]:
            return None
        if not numbers:
            found = understand(FieldInfo(key=question.id, kind="digits"), "value", reply)
            numbers = [found.value] if found.intent == "value" and found.value else []
        # Two numbers ("between 54 and 60") could mean anything.
        if len(numbers) != 1:
            return None
        low, high = question.min or 0, question.max if question.max is not None else 120
        return str(int(numbers[0])) if low <= int(numbers[0]) <= high else None
    options = {o.value: o.label for o in question.options or []}
    elsewhere = {o.value: o.label for o in other.options or []}  # the same option in the other language
    known = agent.answer_words.get(question.id, {})
    # Exactly an option, or exactly one of the agent's other words for it.
    for value, label in options.items():
        if tidy(reply) in [tidy(w) for w in (label, elsewhere.get(value, label), *known.get(value, []))]:
            return value
    if {"yes", "no"} <= set(options):
        return _yes_or_no(words, known, reply, understand)
    if NEGATIONS & set(words):
        return None
    aliases = {label: [elsewhere.get(value, label), *known.get(value, [])] for value, label in options.items()}
    found = understand(FieldInfo(key=question.id, kind="choice", label=question.text, options=list(options.values()),
                                 aliases=aliases), "value", reply)
    if found.intent != "value":
        return None
    return next((value for value, label in options.items() if label == found.value), None)


def _yes_or_no(words: list[str], known: dict[str, list[str]], reply: str, understand: Understand) -> str | None:
    """Yes or no only when nothing in the rest of the reply points the other way."""
    if not words:
        return None
    first, rest = words[0], set(words[1:])
    if first in YES:
        return None if NEGATIONS & rest else "yes"
    if first in NO:
        return "no" if rest <= AFTER_NO | NO else None
    found = understand(FieldInfo(key="agree"), "done", reply)  # a whole reply such as "correct" or "சரி"
    return "yes" if found.intent == "done" else "no" if found.intent == "no" else None
