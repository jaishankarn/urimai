"""What passes between the screen and the agent. The screen keeps the state; the server stores none of it."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.contracts.chat import Reply
from app.contracts.facts import Facts
from app.contracts.result import Result


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


Ids = list[str]


class State(Strict):
    stage: Literal["name", "idle", "which", "asking", "confirm", "results"] = "idle"
    checking: Ids = Field([], max_length=30)  # the schemes being checked
    facts: Facts = Facts()
    # The name the person gave at the welcome. Kept only in the browser, sent back each turn, and used to fill a name box.
    name: str | None = Field(None, max_length=40)
    skipped: Ids = Field([], max_length=30)  # questions left for now: "I don't know", or "continue" past them
    answered: Ids = Field([], max_length=40)  # in the order answered, so Back can step through them
    asking: str | None = Field(None, max_length=50)
    about: str | None = Field(None, max_length=50)  # the topic of the last answer
    offered: bool = False  # "check other schemes" was just offered, so a plain yes accepts it


class Input(Strict):
    type: Literal["start", "message", "answer", "check", "choose", "find", "confirm", "change", "back", "stop",
                  "check_others"]
    text: str | None = Field(None, max_length=500)
    spoken: bool = False
    question_id: str | None = Field(None, max_length=50)
    value: str | None = Field(None, max_length=50)
    schemes: Ids = Field([], max_length=30)


class TurnRequest(Strict):
    lang: Literal["en", "ta"]
    state: State | None = None
    input: Input
    consent: bool = False  # the person agreed that what they say and type may go to the speech and AI service


class Line(BaseModel):
    text: str
    sub: str | None = None  # the same line in the other language
    badge: str | None = None  # marks an answer Urimai noted down
    spoken: str | None = None  # what is read aloud, when more than the line: a question with its choices


class Quick(BaseModel):
    label: str
    input: Input


class First(BaseModel):
    """What to look at first: the first possible match in a fixed order. It is not called the best."""
    key: str
    scheme_ids: Ids
    title: str
    reasons: list[str]
    check: str
    note: str | None = None


class Turn(BaseModel):
    state: State
    messages: list[Line] = []
    quick: list[Quick] = []
    reply: Reply | None = None  # a searched answer, for the right side
    results: list[Result] | None = None  # only after the person confirms
    first: First | None = None
    facts: dict[str, str | int] = {}  # the answers that count: those to questions still shown
    speech: list[str] = []  # what to read aloud to someone who spoke: the lines above
    # The person asked to fill an application: the schemes it could be for, best first. The website opens the first
    # one that has a form, and still asks before anything is typed.
    fill: list[str] = []
