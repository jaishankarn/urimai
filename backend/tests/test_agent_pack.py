"""The agent's folder: it loads, it is checked at startup, and its lines join the screen text."""
import shutil

import pytest

from app.agent_pack.loader import AGENT_DIR, load_agent
from app.api.content import load_lines
from app.main import CONTENT_DIR, create_app


@pytest.fixture
def copy(tmp_path):
    return shutil.copytree(AGENT_DIR, tmp_path / "agent")


def edit(path, old, new):
    text = path.read_text(encoding="utf-8")
    assert old in text
    path.write_text(text.replace(old, new, 1), encoding="utf-8")


def test_the_agent_lives_outside_the_program():
    assert AGENT_DIR.parts[-3:] == ("agents", "civic-services", "benefits")
    assert not AGENT_DIR.is_relative_to(CONTENT_DIR.parent)
    assert load_agent().prompt.startswith("You are the listening part of Urimai")


def test_a_scheme_name_that_does_not_exist_stops_the_app(copy, tmp_path):
    edit(copy / "agent.yaml", "  - pmsby\n", "  - pm-typo\n")
    with pytest.raises(ValueError, match="pm-typo"):
        create_app(tmp_path / "missing", agent_dir=copy, embedder=None)


def test_a_line_written_in_both_places_stops_the_app(copy):
    path = copy / "lines" / "en.yaml"
    path.write_text(path.read_text(encoding="utf-8") + "  tagline: again\n", encoding="utf-8")
    with pytest.raises(ValueError, match="tagline"):
        load_lines(CONTENT_DIR, copy)
