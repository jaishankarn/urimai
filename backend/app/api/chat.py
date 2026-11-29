"""The chat. Every message is searched by embedding; no key is needed and nothing is generated, stored or logged."""
import logging
from typing import Literal

import psycopg
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.brain.speakable import Speakable
from app.chat.answer import PASSAGE_AT, Matcher, Topic
from app.contracts.content import Content
from app.contracts.facts import Facts
from app.contracts.result import Result
from app.contracts.scheme import Scheme
from app.eligibility.engine import evaluate
from app.knowledge_search.monitor import DatabaseMonitor
from app.knowledge_search.search import nearest

log = logging.getLogger("uvicorn.error")
PASSAGES_SHOWN = 3


class Message(BaseModel):
    model_config = ConfigDict(extra="forbid")
    lang: Literal["en", "ta"]
    message: str = Field(max_length=500)
    about: str | None = Field(None, max_length=50)  # the topic of the last answer, for "what documents do I need?"

    @field_validator("message")
    @classmethod
    def not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("write a question")
        return value.strip()


class Passage(BaseModel):
    text: str
    title: str
    url: str
    source_date: str | None


class Reply(BaseModel):
    kind: Literal["benefits", "schemes", "passages", "followup_unknown", "greeting", "outside"]
    text: str
    speech: str
    # What the rules give with nothing known about the person, so an unreviewed rule stays hidden here too.
    results: list[Result] = []
    passages: list[Passage] = []
    about: str | None = None


def router(schemes: list[Scheme], lines: dict[str, Content], speakable: Speakable, database: DatabaseMonitor,
           matcher: Matcher | None) -> APIRouter:
    api = APIRouter()
    everything = evaluate(schemes, Facts())

    def passages(vector, at_least: float) -> list[Passage]:
        """Empty when the database is not ready: answers from the rules still work."""
        if not database.ready:
            return []
        try:
            with psycopg.connect(database.url, autocommit=True, connect_timeout=2) as conn:
                found = nearest(conn, vector, PASSAGES_SHOWN)
        except psycopg.Error as error:
            # The type only: a database message can repeat the question.
            log.warning("search failed (%s)", type(error).__name__)
            return []
        return [Passage(**{k: p[k] for k in Passage.model_fields}) for p in found if p["score"] >= at_least]

    def reply(lang: str, kind: str, about: str | None, results=(), found=()) -> Reply:
        text = lines[lang].ui[f"chat_{kind}"].replace("{count}", str(len(results)))
        spoken = [text] + [f"{getattr(r.name, lang)}. {'; '.join(getattr(a, lang) for a in r.amounts)}" for r in results]
        speech = " ".join(spoken)[:1200]
        speakable.remember(lang, [speech])
        return Reply(kind=kind, text=text, speech=speech, results=list(results), passages=list(found), about=about)

    @api.post("/api/chat")  # POST so a message, which may hold personal details, never appears in an access log
    def chat(body: Message) -> Reply:
        if matcher is None:
            raise HTTPException(503, "search is not available")
        vector = matcher.embed(body.message)
        topic: Topic | None = matcher.match(body.message, vector)[0]
        about = body.about
        if topic and topic.kind == "followup":
            earlier = matcher.topics.get(about or "")
            if earlier is None or earlier.kind not in ("schemes", "documents"):
                return reply(body.lang, "followup_unknown", None)
            topic = earlier
        if topic is None:
            found = passages(vector, PASSAGE_AT)
            return reply(body.lang, "passages" if found else "outside", about, found=found)
        if topic.kind == "greeting":
            return reply(body.lang, "greeting", about)
        if topic.kind == "list":
            return reply(body.lang, "benefits", None, everything)
        if topic.kind == "schemes":
            wanted = [r for r in everything if r.scheme_id in topic.schemes]
            return reply(body.lang, "schemes", topic.id, wanted, passages(vector, PASSAGE_AT))
        # No checked rule exists for this topic, so show the nearest official text.
        if not database.ready:
            raise HTTPException(503, "search is not available")
        found = passages(vector, 0)
        return reply(body.lang, "passages" if found else "outside", topic.id if found else about, found=found)

    return api
