"""AI help for the agent. The model only suggests what was meant and which details were said.

It never writes anything the person sees. A detail needs the person's own words as proof, a value the rules accept,
and a key the agent allows; a scheme must be one of the agent's. Any failure means no help, and nothing changes.
"""
import json
import logging
from dataclasses import dataclass, field
from typing import Callable

from app.brain.extract import checked, extract
from app.contracts.agent import Agent
from app.contracts.content import Question

log = logging.getLogger("uvicorn.error")
Chat = Callable[[str, str], str]
# How to answer. What the model is and may report is the agent's own prompt.md.
ALSO_SAY = """
Also say what the Reply asks for, in the same JSON object:
"intent": "check" (they want to know whether THEY can get a named benefit), "find" (they want to know which benefits
they can get), "question" (anything they ask or tell), or "other".
"schemes": for "check" only, the ids they mean, chosen ONLY from this list; otherwise [].
Ids: """


@dataclass
class Help:
    intent: str | None = None  # check | find, or None
    schemes: list[str] = field(default_factory=list)
    facts: dict[str, str | int] = field(default_factory=dict)


def interpret(chat: Chat, said: str, agent: Agent, scheme_ids: list[str]) -> Help:
    """For a message outside a pending question."""
    try:
        reply = chat(agent.prompt + ALSO_SAY + ", ".join(scheme_ids), f"Reply: {said}")
        facts = checked(reply, said, None, agent.story_keys).facts
        data = json.loads(reply)
        intent = data.get("intent") if isinstance(data, dict) else None
        named = data.get("schemes") if isinstance(data, dict) else None
        schemes = [i for i in named if i in scheme_ids] if isinstance(named, list) else []
    except Exception as error:
        # The type only: a message could repeat the key or what the person said.
        log.warning("AI help failed (%s)", type(error).__name__)
        return Help()
    if intent == "check" and schemes:
        return Help("check", schemes, facts)
    return Help("find" if intent == "find" else None, [], facts)


def answer(chat: Chat, said: str, question: Question, agent: Agent) -> str | None:
    """For a reply to the pending question that the rules could not read."""
    try:
        found = extract(chat, said, question, agent)
    except Exception as error:
        log.warning("AI help failed (%s)", type(error).__name__)
        return None
    if question.id in found.facts:
        return str(found.facts[question.id])
    return "unknown" if found.dont_know else None
