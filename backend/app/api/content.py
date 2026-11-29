from pathlib import Path

import yaml
from fastapi import APIRouter, HTTPException

from app.agent_pack.loader import AGENT_DIR
from app.contracts.content import Content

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


def router(lines: dict[str, Content]) -> APIRouter:
    api = APIRouter()

    @api.get("/api/content/{lang}")
    def content(lang: str) -> Content:
        if lang not in lines:
            raise HTTPException(404, "language not available yet")
        return lines[lang]

    return api
