import json
import os
from pathlib import Path

import numpy as np
import pytest
import yaml
from fastapi.testclient import TestClient

from app.chat.answer import PASSAGE_AT, Matcher, load_topics
from app.agent_pack.loader import AGENT_DIR
from app.main import create_app

QUESTIONS = yaml.safe_load((Path(__file__).parent / "search_eval" / "chat_questions.yaml").read_text(encoding="utf-8"))
TOPICS = load_topics(AGENT_DIR)
MODEL_DIR = os.environ.get("MODEL_DIR")


class FakeEmbedder:
    """A message equal to a topic's first example matches that topic exactly; "close to nothing" matches none."""

    def encode(self, texts, prefix):
        known = {topic.examples[0]: number for number, topic in enumerate(TOPICS)}
        rows = np.zeros((len(texts), 384), dtype=np.float32)
        for row, text in zip(rows, texts):
            row[known.get(text, 301 if text == "close to nothing" else 300)] = 1
        return rows


def first(topic_id):
    return next(t for t in TOPICS if t.id == topic_id).examples[0]


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    return TestClient(create_app(tmp_path / "missing", embedder=FakeEmbedder()))


def ask(client, message, about=None, lang="en"):
    response = client.post("/api/chat", json={"lang": lang, "message": message, "about": about})
    assert response.status_code == 200, response.text
    return response.json()


def test_asking_for_the_benefits_returns_every_checked_rule(client, schemes):
    reply = ask(client, first("list"))
    assert reply["kind"] == "benefits"
    assert [r["scheme_id"] for r in reply["results"]] == [s.id for s in schemes]
    assert str(len(schemes)) in reply["text"]


def test_a_topic_returns_only_its_rules_and_is_remembered(client):
    reply = ask(client, first("widow-pension"))
    assert reply["kind"] == "schemes" and reply["about"] == "widow-pension"
    assert {r["scheme_id"] for r in reply["results"]} == {"destitute-widow-pension", "national-widow-pension"}
    assert reply["results"][0]["amounts"] and reply["results"][0]["documents"]["items"]


def test_a_follow_up_is_about_the_last_topic(client):
    reply = ask(client, first("followup"), about="old-age")
    assert reply["kind"] == "schemes" and reply["about"] == "old-age"
    assert [r["scheme_id"] for r in reply["results"]] == ["national-old-age-pension"]


@pytest.mark.parametrize("about", [None, "no-such-topic", "greeting"])
def test_a_follow_up_with_no_topic_asks_which_one(client, about):
    reply = ask(client, first("followup"), about=about)
    assert reply["kind"] == "followup_unknown" and reply["results"] == []


def test_anything_else_says_it_is_not_covered(client):
    reply = ask(client, "close to nothing", about="old-age")
    assert reply["kind"] == "outside" and reply["results"] == [] and reply["passages"] == []
    assert reply["about"] == "old-age"  # an unrelated message does not lose the topic


def test_greeting_and_tamil(client):
    assert ask(client, first("greeting"))["kind"] == "greeting"
    english, tamil = ask(client, "close to nothing"), ask(client, "close to nothing", lang="ta")
    assert english["text"] != tamil["text"]


def test_a_document_topic_with_the_database_down_says_search_is_unavailable(client):
    """Saying "not in my documents" would be false: the documents just cannot be read."""
    response = client.post("/api/chat", json={"lang": "en", "message": first("disability-pension")})
    assert response.status_code == 503


def test_without_a_model_chat_says_so_and_the_app_still_works(tmp_path, demo):
    client = TestClient(create_app(tmp_path / "missing", embedder=None))
    assert client.post("/api/chat", json={"lang": "en", "message": "hi"}).status_code == 503
    assert client.post("/api/eligibility", json=demo).status_code == 200
    assert client.get("/api/health").json()["semantic_search"] is False


@pytest.mark.parametrize("body", [{"lang": "en", "message": "  "}, {"lang": "en", "message": "x" * 501},
                                  {"lang": "hi", "message": "hi"}])
def test_bad_requests(client, body):
    assert client.post("/api/chat", json=body).status_code == 422


def test_held_out_questions_are_not_examples():
    examples = {e.casefold().strip(" ?") for t in TOPICS for e in t.examples}
    assert [x["q"] for x in QUESTIONS if x["q"].casefold().strip(" ?") in examples] == []


def test_naming_a_topic_matches_whole_word_starts_only():
    topics = {t.id: t for t in TOPICS}
    assert topics["disability-pension"].named_in("Disability pension?")
    assert topics["widow-pension"].named_in("விதவைகளுக்கு உதவி")
    assert not topics["followup"].named_in("somewhere nice")  # "where" starts mid-word


def test_a_question_without_a_follow_up_word_is_never_a_follow_up():
    matcher = Matcher(TOPICS, FakeEmbedder())
    exactly_followup = matcher.embed(first("followup"))
    assert matcher.match(first("followup"), exactly_followup)[0].id == "followup"
    assert matcher.match("tell me a joke", exactly_followup)[0] is None


def test_every_checked_rule_has_a_topic(schemes):
    covered = {s for t in TOPICS if t.id != "after-death" for s in t.schemes}
    assert covered == {s.id for s in schemes}


@pytest.mark.skipif(not MODEL_DIR, reason="MODEL_DIR is not set")
def test_real_model_on_held_out_questions(capsys):
    from app.knowledge_search.embedder import Embedder

    embedder = Embedder.load(Path(MODEL_DIR))
    matcher = Matcher(TOPICS, embedder)
    path = AGENT_DIR / "knowledge" / "passages.jsonl"
    texts = [json.loads(line)["text"] for line in path.read_text(encoding="utf-8").splitlines()] if path.is_file() else []
    passages = embedder.encode(texts, "passage: ") if texts else np.zeros((1, 384))
    wrong = []
    for item in QUESTIONS:
        vector = embedder.encode([item["q"]], "query: ")[0]
        topic, score = matcher.match(item["q"], vector)
        got = topic.id if topic else "passages" if (passages @ vector).max() >= PASSAGE_AT else "outside"
        if got not in item["expect"]:
            wrong.append(f"{item['q']!r}: got {got} (best score {score:.3f}), wanted {item['expect']}")
    with capsys.disabled():
        print(f"\n{len(QUESTIONS) - len(wrong)}/{len(QUESTIONS)} right", *wrong, sep="\n")
    # Showing an unrelated benefit is the failure that misleads, so none is allowed.
    assert [w for w in wrong if "wanted ['outside']" in w] == []
    assert len(wrong) <= 3
