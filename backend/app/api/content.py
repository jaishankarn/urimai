from pathlib import Path

import yaml
from fastapi import APIRouter, HTTPException

from app.agent_pack.loader import AGENT_DIR
from app.contracts.content import Content
from app.contracts.scheme import PublicSource, Scheme, Strict, Text

LANGUAGES = ("en", "ta")


def _read(path: Path) -> dict:
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def load_lines(content_dir: Path, agent_dir: Path = AGENT_DIR) -> dict[str, Content]:
    """The screen text, plus the agent's own lines and questions. The screen reads them as one."""
    # Read once at startup, so a broken file stops the app before anyone sees it.
    lines = {}
    for lang in LANGUAGES:
        screen = _read(content_dir / "lines" / f"{lang}.yaml")["ui"]
        agent = _read(agent_dir / "lines" / f"{lang}.yaml")
        if both := sorted(set(screen) & set(agent)):
            raise ValueError(f"{lang}: lines in both the screen text and the agent's: {both}")
        questions = _read(agent_dir / "questions" / f"{lang}.yaml")["questions"]
        lines[lang] = Content.model_validate({"ui": {**screen, **agent}, "questions": questions})
    return lines


class SchemeInfo(Strict):
    """What the screen may show about a scheme before anything is confirmed. No conditions: it cannot judge."""
    id: str
    name: Text
    reviewed: bool
    facts: list[str]  # the answers this scheme uses, so the screen can show which are noted
    sources: list[PublicSource]


def _info(scheme: Scheme) -> SchemeInfo:
    used = [clause.fact for c in scheme.conditions for group in c.any_of for clause in group]
    return SchemeInfo(id=scheme.id, name=scheme.name, reviewed=scheme.reviewed, facts=list(dict.fromkeys(used)),
                      sources=[PublicSource(**s.model_dump(exclude={"local_file"})) for s in scheme.sources])


def router(lines: dict[str, Content], schemes: list[Scheme], order: list[str]) -> APIRouter:
    api = APIRouter()
    by_id = {s.id: s for s in schemes}
    listed = [_info(by_id[i]) for i in order if i in by_id]

    @api.get("/api/schemes")
    def scheme_list() -> list[SchemeInfo]:
        return listed

    @api.get("/api/content/{lang}")
    def content(lang: str) -> Content:
        if lang not in lines:
            raise HTTPException(404, "language not available yet")
        return lines[lang]

    return api
