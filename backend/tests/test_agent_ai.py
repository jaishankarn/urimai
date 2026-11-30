"""AI help: it only suggests meaning and details, only after the person agrees, and a failure changes nothing."""
import json

import pytest
from fastapi.testclient import TestClient

from app.api import voice as voice_api
from app.main import create_app
from app.voice.limit import CALLS_PER_MINUTE

FAMILY = "national-family-benefit"
MIXED = "I'm 58, my husband died, can I get family benefit?"


class FakeAI:
    def __init__(self):
        self.calls, self.reply, self.broken = [], {}, False

    def chat_json(self, system, user):
        self.calls.append(user)
        if self.broken:
            raise RuntimeError("provider said something with the person's words in it")
        return json.dumps(self.reply)

    def facts(self, *triples, intent="question", schemes=()):
        self.reply = {"intent": intent, "schemes": list(schemes),
                      "facts": [dict(zip(("key", "value", "quote"), t)) for t in triples]}


@pytest.fixture
def ai(monkeypatch):
    fake = FakeAI()
    monkeypatch.delenv("AI_PROVIDER", raising=False)
    monkeypatch.setenv("SARVAM_API_KEY", "test-key-value")
    monkeypatch.setattr(voice_api, "make_client", lambda key: fake)
    return fake


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(tmp_path / "missing", embedder=None))


def turn(client, text=None, state=None, consent=True, type="message", **extra):
    given = {"type": type, **({"text": text} if text else {}), **extra}
    response = client.post("/api/agent/turn", json={"lang": "en", "state": state, "input": given, "consent": consent})
    assert response.status_code == 200, response.text
    return response.json()


def test_nothing_goes_to_ai_without_consent(ai, client):
    ai.facts(("age", 58, "I'm 58"))
    found = turn(client, MIXED, consent=False)
    asking = turn(client, "hmm let me think about it", state=found["state"], consent=False)
    assert ai.calls == [] and asking["state"]["facts"]["age"] is None


def test_without_a_key_nothing_changes_even_with_consent(client, monkeypatch):
    monkeypatch.delenv("SARVAM_API_KEY", raising=False)
    monkeypatch.delenv("AI_PROVIDER", raising=False)
    assert turn(client, MIXED)["state"]["checking"] == [FAMILY]


def test_a_mixed_request_checks_the_scheme_and_keeps_the_details_said(ai, client):
    ai.facts(("age", 58, "I'm 58"), ("widowed", "yes", "my husband died"))
    found = turn(client, MIXED)
    assert found["state"]["checking"] == [FAMILY]
    assert found["state"]["facts"]["widowed"] == "yes" and found["state"]["facts"]["age"] == 58
    # Not asked what was already said. Gender is still asked: it is never taken from the story.
    assert found["state"]["asking"] == "gender"
    assert [m for m in found["messages"] if m["badge"] == "Noted from what you said"]
    assert found["results"] is None


def test_details_nobody_said_or_may_not_come_from_a_story_are_dropped(ai, client):
    ai.facts(("bpl_card", "yes", "my husband died"),  # not a story detail
             ("husband_work", "driver", "he drove a lorry"),  # those words were never said
             ("age", 400, "I'm 58"))
    found = turn(client, MIXED)
    assert all(found["state"]["facts"][k] is None for k in ("bpl_card", "husband_work", "age"))


def test_the_ai_cannot_answer_dont_know_for_someone(ai, client):
    """The small local model did this for "my phone is not working", and the question would never have been asked."""
    ai.facts(("lives_in_tn", "unknown", "my phone is not working"))
    found = turn(client, "my phone is not working")
    assert found["state"]["facts"]["lives_in_tn"] is None and found["state"]["answered"] == []


def test_an_earlier_answer_is_never_overwritten(ai, client):
    ai.facts(("age", 58, "I am 58"))
    state = {"stage": "idle", "facts": {"age": 40}, "answered": ["age"]}
    found = turn(client, "I am 58", state=state)
    assert found["state"]["facts"]["age"] == 40
    assert any("kept your earlier answer" in m["text"] for m in found["messages"])


def test_a_story_with_no_request_is_noted_and_offers_to_check(ai, client):
    ai.facts(("age", 58, "I am 58"), ("widowed", "yes", "My husband passed away"))
    found = turn(client, "I am 58. My husband passed away.")
    assert found["state"]["facts"]["age"] == 58 and found["state"]["stage"] == "idle"
    assert found["quick"][0]["input"]["type"] == "find"
    asked = turn(client, state=found["state"], type="find")
    assert asked["state"]["asking"] not in ("age", "widowed")


def test_a_noted_detail_can_be_removed_before_any_check(ai, client):
    ai.facts(("age", 58, "I am 58"))
    found = turn(client, "I am 58.")
    removed = turn(client, state=found["state"], type="change", question_id="age")
    assert removed["state"]["facts"]["age"] is None and removed["state"]["stage"] == "idle"


def test_ai_can_say_what_was_meant_when_the_rules_cannot(ai, client):
    ai.facts(intent="check", schemes=[FAMILY, "made-up-scheme"])
    found = turn(client, "would our family get that one time money")
    assert found["state"]["checking"] == [FAMILY]


def test_ai_cannot_start_a_check_of_a_scheme_it_does_not_have(ai, client):
    ai.facts(intent="check", schemes=["passport"])
    assert turn(client, "would I get a passport")["state"]["stage"] == "idle"


def test_a_pending_question_the_rules_cannot_read(ai, client):
    first = turn(client, "check my eligibility for family benefit")
    first = turn(client, type="answer", question_id="gender", value="female", state=first["state"])
    ai.facts(("widowed", "yes", "he left this world"))
    found = turn(client, "he left this world last year", state=first["state"])
    assert found["state"]["facts"]["widowed"] == "yes"
    assert any(m["badge"] for m in found["messages"])


def test_the_rules_come_first(ai, client):
    first = turn(client, "check my eligibility for family benefit")
    first = turn(client, type="answer", question_id="gender", value="female", state=first["state"])
    assert turn(client, "yes", state=first["state"])["state"]["facts"]["widowed"] == "yes"
    assert ai.calls == []


def test_a_failed_ai_call_changes_nothing_and_leaks_nothing(ai, client, caplog):
    first = turn(client, "check my eligibility for family benefit")
    first = turn(client, type="answer", question_id="gender", value="female", state=first["state"])
    ai.broken = True
    found = turn(client, "he left this world last year zebra42", state=first["state"])
    assert found["state"]["facts"]["widowed"] is None and found["state"]["asking"] == "widowed"
    assert "zebra42" not in caplog.text and "provider said" not in caplog.text


def test_ai_calls_share_the_paid_limit(ai, client):
    for _ in range(CALLS_PER_MINUTE + 5):
        turn(client, "I am here")
    assert len(ai.calls) == CALLS_PER_MINUTE


def test_what_the_ai_writes_is_never_shown(ai, client):
    ai.reply = {"intent": "question", "schemes": [], "facts": [], "reply": "You are definitely approved"}
    assert "approved" not in json.dumps(turn(client, "I am wondering"))
