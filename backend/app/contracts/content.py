"""Shape of the screen text, the agent's lines and its questions, as one language's content."""
from typing import Literal

from pydantic import BaseModel, ConfigDict


class Option(BaseModel):
    model_config = ConfigDict(extra="forbid")
    value: str
    label: str


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    type: Literal["choice", "number", "select"]
    text: str
    options: list[Option] | None = None
    show_if: dict[str, list[str]] | None = None
    min: int | None = None
    max: int | None = None
    # Other wording by an earlier answer: {fact: {value: text}}. `text` is used for any other value and before that
    # answer is known, so it must suit everyone ("your husband or wife").
    text_by: dict[str, dict[str, str]] | None = None

    def worded(self, facts: dict) -> str:
        for fact, texts in (self.text_by or {}).items():
            if (value := facts.get(fact)) in texts:
                return texts[value]
        return self.text

    def wordings(self) -> list[str]:
        return [self.text, *(t for texts in (self.text_by or {}).values() for t in texts.values())]


class Content(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ui: dict[str, str]
    questions: list[Question]
