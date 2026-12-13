"""Shape of an agent's settings (agents/<category>/<id>/agent.yaml)."""
from typing import Literal

from pydantic import BaseModel, ConfigDict

from app.contracts.facts import Facts
from app.contracts.scheme import Text


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SuggestionGroup(Strict):
    key: str
    schemes: list[str]


class Phrases(Strict):
    check: list[str]
    find: list[str]
    how: list[str]
    filler: list[str]
    all: list[str]
    dont_know: list[str]
    about_me: list[str]
    asking: list[str]
    # After the questions: "show my results" (confirms, or shows them again) and "let's fill the form".
    results: list[str] = []
    apply: list[str] = []
    # While a question is waiting: "say that again" asks it again; "what are the options" reads them out.
    repeat: list[str] = []
    options: list[str] = []
    # While a question is waiting: "continue" leaves it for now and asks the next one.
    next: list[str] = []
    # How someone introduces their name: "my name is", "I am". The name is what follows.
    name_lead: list[str] = []
    # At the confirm step: an approval moves on, unless the same reply corrects something.
    approve: list[str] = []
    correction: list[str] = []


class Agent(Strict):
    id: str
    name: Text
    role: str
    languages: list[Literal["en", "ta"]]
    scheme_order: list[str]
    suggestion_groups: list[SuggestionGroup]
    after_death_groups: list[str]
    story_keys: list[str]
    phrases: Phrases
    answer_words: dict[str, dict[str, list[str]]] = {}
    prompt: str = ""  # read from prompt.md

    def check(self, scheme_ids: set[str]) -> None:
        """Every name in the settings must exist, so a typing mistake stops the app before anyone sees it."""
        named = [*self.scheme_order, *(s for g in self.suggestion_groups for s in g.schemes)]
        if unknown := sorted(set(named) - scheme_ids):
            raise ValueError(f"agent {self.id}: unknown schemes {unknown}")
        if unknown := sorted(set(self.after_death_groups) - {g.key for g in self.suggestion_groups}):
            raise ValueError(f"agent {self.id}: unknown suggestion groups {unknown}")
        if unknown := sorted(set(self.story_keys) - set(Facts.model_fields)):
            raise ValueError(f"agent {self.id}: unknown details {unknown}")
        if unknown := sorted(set(self.answer_words) - set(Facts.model_fields)):
            raise ValueError(f"agent {self.id}: answer words for unknown details {unknown}")
