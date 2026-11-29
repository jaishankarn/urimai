"""Turn what a person said into *suggested* facts, which they confirm before anything is checked.

The chat model's role is narrow: it never talks to the person, and nothing it writes is shown or spoken.
Whatever it returns is filtered here, because in testing it invented facts nobody had said.
"""
import json
import unicodedata
from typing import Callable

from pydantic import BaseModel, ValidationError

from app.contracts.agent import Agent
from app.contracts.content import Question
from app.contracts.facts import Facts

NUMBERS = {"age", "husband_age_at_death"}


class Understood(BaseModel):
    facts: dict[str, str | int] = {}
    dont_know: bool = False  # for a number question: the person said they do not know


def _words(text: str) -> list[str]:
    # Split on punctuation and spaces by Unicode category: Tamil vowel signs are marks and must stay in the word.
    text = unicodedata.normalize("NFC", text).casefold()
    return "".join(c if unicodedata.category(c)[0] in "LMN" else " " for c in text).split()


def _was_said(quote: str, said: str) -> bool:
    """The quote must appear as whole words: "no" inside "know" is not a "no"."""
    wanted, heard = _words(quote), _words(said)
    return bool(wanted) and any(heard[i:i + len(wanted)] == wanted for i in range(len(heard) - len(wanted) + 1))


def _prompt(said: str, question: Question | None) -> str:
    if question is None:
        return f"Reply: {said}"
    allowed = ", ".join(f"{o.value} ({o.label})" for o in question.options or []) or 'a whole number, or "unknown"'
    return f"Question: {question.id}: {question.text}\nAllowed: {allowed}\nReply: {said}"


def extract(chat: Callable[[str, str], str], said: str, question: Question | None, agent: Agent) -> Understood:
    """`agent.prompt` is the AI's instructions; `agent.story_keys` limits what an opening story may fill."""
    reply = chat(agent.prompt, _prompt(said, question))
    return checked(reply, said, question, agent.story_keys)


def checked(reply: str, said: str, question: Question | None, story_keys: list[str]) -> Understood:
    """Keep only what the person really said, from keys that are allowed, with values the rules accept."""
    try:
        items = json.loads(reply)["facts"]
        assert isinstance(items, list)
    except (ValueError, KeyError, TypeError, AssertionError):
        return Understood()  # an unreadable reply changes nothing
    found = Understood()
    for item in items:
        if not isinstance(item, dict):
            continue
        key, value, quote = item.get("key"), item.get("value"), item.get("quote")
        if not isinstance(key, str) or not isinstance(quote, str) or not _was_said(quote, said):
            continue
        if (key != question.id) if question else (key not in story_keys):
            continue
        if key in NUMBERS:
            if value == "unknown":
                found.dont_know = question is not None
                continue
            if isinstance(value, str) and value.isdigit():
                value = int(value)
            if type(value) is not int:
                continue
        elif not isinstance(value, str) or (question and question.options and value not in [o.value for o in question.options]):
            continue
        try:
            Facts(**{key: value})
        except (ValidationError, TypeError):
            continue
        found.facts[key] = value
    return found
