"""What a message asks the agent to do, without AI: be checked, find matches, or something else.

The phrases are the agent's own (agent.yaml). Which scheme is meant comes from the topic words and, failing those,
the same topic matching the chat uses.
"""
import re
import unicodedata
from dataclasses import dataclass, field
from typing import Callable

from app.contracts.agent import Agent


@dataclass
class Meaning:
    kind: str  # check | find | no_rules | which
    schemes: list[str] = field(default_factory=list)
    topic: str | None = None


def tidy(text: str) -> str:
    """Lower case, with hyphens and punctuation as spaces, so "family-benefit" is still the family benefit."""
    text = unicodedata.normalize("NFC", text).casefold().replace("’", "").replace("'", "")
    return re.sub(r"\s+", " ", re.sub(r"[-–—_.,!?;:\"()\[\]]+", " ", text)).strip()


def has(phrases: list[str], text: str) -> bool:
    """Whether any phrase appears, from the start of a word. The start check is for English letters only."""
    return any(re.search(r"(?<![a-z])" + re.escape(tidy(p)), text) for p in phrases)


def named_schemes(topics: list, text: str) -> list:
    """Scheme topics the message names. "My husband died" counts only when nothing more exact is named."""
    named = [t for t in topics if t.kind == "schemes" and t.named_in(text)]
    return [t for t in named if t.id != "after-death"] or named


def meaning(message: str, agent: Agent, topics: list, match: Callable[[str], object] | None,
            about: str | None = None) -> Meaning | None:
    """None means: not a request to be checked, so answer it as a question. `match(text)` is the chat's topic matcher."""
    text = tidy(message)
    phrases = agent.phrases
    find = has(phrases.find, text)
    check = has(phrases.check, text) and not any(re.match(re.escape(tidy(w)) + r"(?![a-z])", text) for w in phrases.how)
    if not (find or check):
        return None
    if named := named_schemes(topics, text):
        return Meaning("check", list(dict.fromkeys(s for t in named for s in t.schemes)), named[0].id)
    if document := next((t for t in topics if t.kind == "documents" and t.named_in(text)), None):
        return Meaning("no_rules", topic=document.id)
    if find:
        return Meaning("find")
    left = text
    for phrase in sorted(phrases.check, key=len, reverse=True):
        left = left.replace(tidy(phrase), " ")
    if not [w for w in left.split() if w not in phrases.filler]:
        earlier = next((t for t in topics if t.id == about and t.kind == "schemes"), None)
        # "Am I eligible for this?" is about the last answer; a bare "check my eligibility" is not.
        if earlier and "this" in text.split():
            return Meaning("check", list(earlier.schemes), earlier.id)
        return Meaning("which")
    topic = match(message) if match else None
    if topic is not None and topic.kind == "schemes":
        return Meaning("check", list(topic.schemes), topic.id)
    if topic is not None and topic.kind == "documents":
        return Meaning("no_rules", topic=topic.id)
    return None
