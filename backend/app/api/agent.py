"""The agent's route. It wires the conversation to topic matching, reply rules and search. Nothing is stored or logged."""
from typing import Callable

from fastapi import APIRouter

from app.brain.conversation import Tools, step
from app.brain.speakable import Speakable
from app.contracts.conversation import Turn, TurnRequest

SPOKEN_AT_MOST = 1200  # the most the speech route accepts at once


def router(tools: Tools, speakable: Speakable) -> APIRouter:
    api = APIRouter()

    @api.post("/api/agent/turn")  # POST so answers, which are personal, never appear in an address or an access log
    def turn(body: TurnRequest) -> Turn:
        found = step(tools, body.lang, body.state, body.input, body.consent)
        # The paid speech route says only the app's own lines, so these are made known to it.
        # The lines (a question is read with its choices, once), then anything only to be heard.
        found.speech = [(m.spoken or m.text)[:SPOKEN_AT_MOST] for m in found.messages] + [
            s[:SPOKEN_AT_MOST] for s in found.speech]
        speakable.remember(body.lang, found.speech)
        return found

    return api
