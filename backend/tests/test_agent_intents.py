"""The held-out messages in search_eval/agent_intents.yaml, with the real search model."""
import os
from pathlib import Path

import pytest
import yaml
from fastapi.testclient import TestClient

from app.main import create_app

MESSAGES = yaml.safe_load((Path(__file__).parent / "search_eval" / "agent_intents.yaml").read_text(encoding="utf-8"))
MODEL_DIR = os.environ.get("MODEL_DIR")
STARTS = ("check", "find", "which")


def meant(turn) -> tuple[str, list[str]]:
    stage, checking = turn["state"]["stage"], turn["state"]["checking"]
    if stage == "which":
        return "which", []
    if stage in ("asking", "confirm"):
        return ("find", []) if len(checking) == 9 else ("check", checking)
    if "no checked rules" in " ".join(m["text"] for m in turn["messages"]):
        return "no_rules", []
    reply = turn["reply"]
    return ("info", []) if reply else ("outside", [])


@pytest.mark.skipif(not MODEL_DIR, reason="MODEL_DIR is not set")
def test_what_messages_mean(tmp_path, capsys):
    from app.knowledge_search.embedder import Embedder

    client = TestClient(create_app(tmp_path / "missing", embedder=Embedder.load(Path(MODEL_DIR))))
    wrong, started_wrongly = [], []
    for item in MESSAGES:
        turn = client.post("/api/agent/turn", json={"lang": "en", "state": None,
                                                    "input": {"type": "message", "text": item["q"]}}).json()
        kind, schemes = meant(turn)
        right = kind == item["means"] and (kind != "check" or set(schemes) == set(item.get("schemes", [])))
        if not right:
            wrong.append(f"{item['q']!r}: got {kind} {schemes}, wanted {item['means']} {item.get('schemes', '')}")
        if item["means"] == "outside" and kind in STARTS:
            started_wrongly.append(item["q"])
    with capsys.disabled():
        print(f"\n{len(MESSAGES) - len(wrong)}/{len(MESSAGES)} right", *wrong, sep="\n")
    assert started_wrongly == []
    assert len(wrong) <= 6  # the design's bar: at least 25 of about 30
