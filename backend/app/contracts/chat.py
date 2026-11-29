"""One searched answer: saved text, reviewed rules and official passages. Nothing in it is generated."""
from typing import Literal

from pydantic import BaseModel

from app.contracts.result import Result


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
