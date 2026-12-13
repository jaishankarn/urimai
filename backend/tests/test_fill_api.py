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


REV202 = "demo-destitute-widow-pension-rev202"


def read_back(client, key, value, lang="en", **kw):
    return client.post(f"/api/forms/{REV202}/readback", json={"key": key, "value": value, "lang": lang}, **kw)


def test_the_plan_says_which_fields_are_read_back(client):
    fields = {f["key"]: f["confirm"] for f in client.post(f"/api/forms/{REV202}/plan", json={"facts": {}}).json()["fields"]}
    assert [k for k, v in fields.items() if v] == ["applicant_name", "husband_name", "mobile"]


def test_a_name_is_spelt_and_a_mobile_read_digit_by_digit(client):
    name = read_back(client, "applicant_name", "Rani Murugan").json()
    assert name == {"value": "Rani Murugan", "text": "I wrote Rani Murugan, spelt R, A, N, I; M, U, R, U, G, A, N. Is this right?"}
    mobile = read_back(client, "mobile", "9840012345").json()
    assert mobile["text"] == "I wrote 9 8 4 0 0, 1 2 3 4 5. Is this right?"
    # Tamil letters are read back as written, not spelt; vowel signs are kept.
    tamil = read_back(client, "husband_name", "முருகன்", lang="ta").json()
    assert tamil["value"] == "முருகன்" and "முருகன்" in tamil["text"] and "எழுத்துகள்" not in tamil["text"]


def test_a_read_back_holds_only_what_a_name_or_number_can(client):
    # Whatever is sent, only letters reach the voice, and what is filled is what was read back.
    found = read_back(client, "applicant_name", "Rani! Visit http://x.example 123").json()
    assert found["value"] == "Rani Visit Httpx.Example"  # an English-letter name is written in title case
    assert read_back(client, "mobile", "call 98400 abc 12345").json()["value"] == "9840012345"
    assert len(read_back(client, "applicant_name", "a" * 200).json()["value"]) == 60
    assert read_back(client, "applicant_name", "!!! 123").status_code == 422


def test_only_marked_fields_of_a_real_form_are_read_back(client):
    assert read_back(client, "village", "Melur").status_code == 404  # asked, but not marked
    assert read_back(client, "can", "1234").status_code == 404  # the person's own step
    assert client.post("/api/forms/nope/readback", json={"key": "mobile", "value": "1", "lang": "en"}).status_code == 404
    assert read_back(client, "mobile", "9840012345", headers={"Origin": "https://evil.example"}).status_code == 403


def test_a_read_back_may_be_spoken_and_nothing_else_becomes_speakable(tmp_path, monkeypatch):
    # Local mode with an unreachable speech server: allowed text reaches the call (502), refused text gets 403.
    # No Sarvam call is made.
    monkeypatch.setenv("AI_PROVIDER", "local")
    monkeypatch.setenv("LOCAL_SPEECH_URL", "http://127.0.0.1:9/v1")
    client = TestClient(create_app(tmp_path / "missing"))
    text = read_back(client, "applicant_name", "Rani").json()["text"]
    status = lambda text: client.post("/api/voice/tts", json={"lang": "en", "text": text}).status_code
    assert status(text) == 502
    assert status("I wrote Lakshmi, spelt L, A, K, S, H, M, I. Is this right?") == 403  # never read back


def test_a_value_must_be_asked_to_be_read_back():
    from app.contracts.forms import FormField
    base = {"key": "age", "find": {"selector": "#Age"}, "mode": "fill", "kind": "digits", "page": "/p",
            "label": {"en": "Age", "ta": "வயது"}, "ask": {"en": "Age?", "ta": "வயது?"}, "confirm": True}
    assert FormField(**base, source="ask").confirm
    with pytest.raises(ValueError):
        FormField(**base, source="facts.age")


class StandInVoice:
    """Writes any name as "Murugan Sambandam" and remembers what it was asked. Never calls Sarvam."""

    def __init__(self, reply="murugan sambandam"):
        self.reply, self.asked = reply, []

    def transliterate(self, text, lang):
        self.asked.append((text, lang))
        return self.reply


def english(client, form, key, text, **kw):
    return client.post(f"/api/forms/{form}/english", json={"key": key, "text": text, "lang": "en"}, **kw)


def test_every_persons_name_on_the_agents_forms_is_in_english_letters_and_read_back(client):
    for form in ("demo-destitute-widow-pension-rev202", "demo-pmjjby", "demo-national-old-age-pension", "demo-manual-board-death"):
        fields = client.post(f"/api/forms/{form}/plan", json={"facts": {}}).json()["fields"]
        names = [f for f in fields if f["key"].endswith("_name") and f["key"] != "bank_name"]
        assert names and all(f["kind"] == "name_latin" and f["confirm"] for f in names), form


def test_a_tamil_name_is_written_in_english_letters(tmp_path):
    voice = StandInVoice()
    client = TestClient(create_app(tmp_path / "missing", widget_voice=voice))
    found = english(client, REV202, "husband_name", "முருகன் சம்பந்தம்")
    assert found.json() == {"text": "Murugan Sambandam"}
    assert voice.asked == [("முருகன் சம்பந்தம்", "ta")]  # Tamil letters are converted from Tamil, whatever the page
    # Read back in English letters, spelt out.
    assert "M, U, R, U, G, A, N; S, A, M, B" in read_back(client, "husband_name", "Murugan Sambandam").json()["text"]


def test_only_a_forms_english_name_fields_are_converted(tmp_path):
    voice = StandInVoice()
    client = TestClient(create_app(tmp_path / "missing", widget_voice=voice))
    assert english(client, REV202, "mobile", "முருகன்").status_code == 404
    assert english(client, REV202, "village", "மேலூர்").status_code == 404
    assert english(client, "nope", "husband_name", "முருகன்").status_code == 404
    assert english(client, REV202, "husband_name", "முருகன்", headers={"Origin": "https://evil.example"}).status_code == 403
    assert voice.asked == []


def test_nothing_but_a_name_comes_back(tmp_path):
    client = TestClient(create_app(tmp_path / "missing", widget_voice=StandInVoice("முருகன்")))
    assert english(client, REV202, "husband_name", "முருகன்").status_code == 502  # still not English letters
    client = TestClient(create_app(tmp_path / "missing", widget_voice=StandInVoice("Murugan! http://x 42")))
    assert english(client, REV202, "husband_name", "முருகன்").json() == {"text": "Murugan Httpx"}


def test_without_a_key_a_name_is_not_converted(client, monkeypatch):
    monkeypatch.setenv("SARVAM_API_KEY", "")  # the real adapter, no key: it stops before any call
    assert english(client, REV202, "husband_name", "முருகன்").status_code == 503
