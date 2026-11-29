"""Decide what a chat message is about, by embedding. It never writes an answer: replies are made of saved lines,
reviewed rules and official passages.

A message is compared with example questions per topic. Comparing it with document text alone cannot tell a covered
question from an unrelated one: their scores overlap with this model.
"""
import re
from pathlib import Path
from typing import Literal

import numpy as np
import yaml
from pydantic import BaseModel, ConfigDict

from app.knowledge_search.text import normalise

# Calibrated with tests/search_eval/chat_questions.yaml. Run that test again after changing examples or the model.
TOPIC_AT = 0.895  # closest example question
NAMED_AT = 0.830  # the same, when the message names the topic
PASSAGE_AT = 0.865  # closest official passage, for a message that matches no topic


class Topic(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    kind: Literal["list", "greeting", "followup", "schemes", "documents"]
    schemes: list[str] = []
    words: list[str] = []
    examples: list[str]

    def named_in(self, message: str) -> bool:
        """Whether the message uses one of this topic's words. A word matches from its start, so "disab" also
        finds "disability". The start check is for English only: Tamil joins words together."""
        text = normalise(message).casefold()
        return any(re.search(r"(?<![a-z])" + re.escape(normalise(w).casefold()), text) for w in self.words)


def load_topics(content_dir: Path) -> list[Topic]:
    path = content_dir / "chat" / "topics.yaml"
    return [Topic.model_validate(t) for t in yaml.safe_load(path.read_text(encoding="utf-8"))]


class Matcher:
    def __init__(self, topics: list[Topic], embedder):
        self.topics = {t.id: t for t in topics}
        self.embedder = embedder
        self._owners = [t for t in topics for _ in t.examples]
        # Both sides are questions, so both get the "query: " prefix.
        self._vectors = embedder.encode([e for t in topics for e in t.examples], "query: ")

    def embed(self, message: str) -> np.ndarray:
        return self.embedder.encode([message], "query: ")[0]

    def match(self, message: str, vector: np.ndarray) -> tuple[Topic | None, float]:
        """The topic this message is about, or None when it is not about any."""
        best: dict[str, float] = {}
        for topic, score in zip(self._owners, self._vectors @ vector):
            best[topic.id] = max(float(score), best.get(topic.id, -1.0))
        followup = {t.id for t in self.topics.values() if t.kind == "followup"}
        named = [i for i, t in self.topics.items() if i not in followup and t.named_in(message)]
        allowed = named or [i for i, t in self.topics.items() if i not in followup or t.named_in(message)]
        chosen = max(allowed, key=lambda i: best[i])
        return (self.topics[chosen] if best[chosen] >= (NAMED_AT if named else TOPIC_AT) else None), best[chosen]
