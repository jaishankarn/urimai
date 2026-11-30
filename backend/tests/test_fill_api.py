"""The routes the website's own form-filling agent uses: a plan with known values, and words to values."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app

FORM = "demo-destitute-widow-pension"


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(tmp_path / "missing"))


def test_plan_resolves_known_values_and_never_for_the_persons_own_steps(client):
    body = client.post(f"/api/forms/{FORM}/plan", json={"facts": {"age": 64, "widowed": "yes", "district": "madurai"}}).json()
    fields = {f["key"]: f for f in body["fields"]}
    assert fields["marital"]["value"] == "Widow" and fields["district"]["value"] == "madurai"
    assert fields["age"]["mode"] == "check" and fields["age"]["value"] == "64"
    assert fields["name_ta"]["value"] is None  # asked, never guessed
    for key in ("aadhaar", "captcha", "declaration", "photo", "save_next", "submit"):
        assert fields[key]["value"] is None and fields[key]["mode"] in ("user", "next", "submit")
    assert body["start_url"] == "/portal/pension/apply" and body["finish_page"] == "/portal/pension/done"


def test_plan_asks_when_a_fact_is_unknown(client):
    body = client.post(f"/api/forms/{FORM}/plan", json={"facts": {"widowed": "unknown"}}).json()
    assert {f["key"]: f for f in body["fields"]}["marital"]["value"] is None


def test_plan_rejects_unknown_form_other_origins_and_identity_details(client):
    assert client.post("/api/forms/nope/plan", json={"facts": {}}).status_code == 404
    assert client.post(f"/api/forms/{FORM}/plan", json={"facts": {}}, headers={"Origin": "https://evil.example"}).status_code == 403
    assert client.post(f"/api/forms/{FORM}/plan", json={"facts": {"aadhaar": "123412341234"}}).status_code == 422


def test_understand_turns_words_into_values_without_a_session(client):
    def ask(kind, text, options=(), aliases=None):
        field = {"key": "k", "kind": kind, "label": "x", "options": list(options), "aliases": aliases}
        return client.post("/api/forms/understand", json={"field": field, "expecting": "value", "utterance": text, "lang": "en"}).json()

    assert ask("date", "14 March 1962")["value"] == "1962-03-14"
    assert ask("mobile", "9876543210")["value"] == "9876543210"
    assert ask("choice", "Madurai", ["Chennai", "Madurai"])["value"] == "Madurai"
    assert ask("choice", "mbc", ["BC – Backward Class", "MBC – Most Backward Class"], {"MBC": ["mbc"]})["value"] == "MBC – Most Backward Class"
    assert ask("choice", "purple", ["Female", "Male"])["intent"] == "unclear"  # unclear, never a wrong guess


def test_understand_refuses_other_origins(client):
    field = {"key": "k", "kind": "text", "label": "x", "options": [], "aliases": None}
    r = client.post("/api/forms/understand", json={"field": field, "expecting": "value", "utterance": "a", "lang": "en"},
                    headers={"Origin": "https://evil.example"})
    assert r.status_code == 403


def test_form_map_questions_and_instructions_are_speakable_but_other_text_is_not(tmp_path, monkeypatch):
    # The voice route only says the app's own words. The form-filling agent speaks the form map's fixed lines.
    # Local mode with an unreachable speech server: an allowed line gets as far as the call (502), a refused one
    # is stopped before it (403).
    monkeypatch.setenv("AI_PROVIDER", "local")
    monkeypatch.setenv("LOCAL_SPEECH_URL", "http://127.0.0.1:9/v1")
    client = TestClient(create_app(tmp_path / "missing"))
    form = client.post(f"/api/forms/{FORM}/plan", json={"facts": {}}).json()
    ask = next(f for f in form["fields"] if f["key"] == "name_ta")["ask"]["en"]
    say = next(f for f in form["fields"] if f["key"] == "aadhaar")["say"]["ta"]
    status = lambda lang, text: client.post("/api/voice/tts", json={"lang": lang, "text": text}).status_code
    assert status("en", ask) == 502 and status("ta", say) == 502
    assert status("en", "Say anything at all") == 403


def test_answers_from_the_conversation_reach_the_claim_forms(client):
    def plan(form, facts):
        found = client.post(f"/api/forms/{form}/plan", json={"facts": facts}, headers={"origin": "http://testserver"})
        return {f["key"]: f["value"] for f in found.json()["fields"]}
    assert plan("demo-national-old-age-pension", {"gender": "female"})["gender"] == "Female"
    assert plan("demo-national-family-benefit", {"gender": "male"})["claimant_gender"] == "Male"
    assert plan("demo-pmjjby", {"gender": "female", "widowed": "yes"})["relationship"] == "Wife"
    assert plan("demo-construction-board-death", {"gender": "male", "widowed": "yes"})["relationship"] == "Husband"
    # Relationship follows from the gender only when it was the person's husband or wife who died.
    assert plan("demo-pmjjby", {"gender": "female", "widowed": "unknown"})["relationship"] is None
    assert plan("demo-pmjjby", {"gender": "transgender", "widowed": "yes"})["relationship"] is None
