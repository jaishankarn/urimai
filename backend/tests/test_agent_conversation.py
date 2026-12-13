"""Whole conversations with the benefits agent, through its route. No key and no search model."""
import itertools

import pytest
from fastapi.testclient import TestClient

from app.contracts.facts import Facts
from app.eligibility.engine import evaluate
from app.main import create_app
from tests.conftest import DEMO_FACTS

FAMILY = "national-family-benefit"


class Person:
    """Talks to the agent as the screen does: keeps the state and sends one input at a time."""

    def __init__(self, client, lang="en"):
        self.client, self.lang, self.state, self.turn, self.said = client, lang, None, None, []

    def send(self, type, **extra):
        response = self.client.post("/api/agent/turn", json={"lang": self.lang, "state": self.state,
                                                             "input": {"type": type, **extra}})
        assert response.status_code == 200, response.text
        self.turn = response.json()
        self.state = self.turn["state"]
        self.said += [m["text"] for m in self.turn["messages"]]
        return self.turn

    def say(self, text):
        return self.send("message", text=text)

    def tap(self, value):
        return self.send("answer", question_id=self.state["asking"], value=value)

    def answer_all(self, facts):
        asked = []
        while self.state["stage"] == "asking":
            asked.append(self.state["asking"])
            self.tap(str(facts.get(self.state["asking"], "unknown")))
        return asked

    def quick(self, type):
        return next(q for q in self.turn["quick"] if q["input"]["type"] == type)

    @property
    def text(self):
        return "\n".join(m["text"] for m in self.turn["messages"])


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(tmp_path / "missing", embedder=None))


@pytest.fixture
def person(client):
    p = Person(client)
    p.send("start")
    return p


def outcomes(turn):
    return {r["scheme_id"]: r["outcome"] for r in turn["results"]}


def test_start_welcomes_and_asks_the_name_before_offering_shortcuts(client):
    p = Person(client)
    p.send("start")
    assert p.turn["messages"][0]["text"] == "Hello, and welcome. I am Urimai. What is your name?"
    assert p.turn["quick"] == [] and p.state["stage"] == "name"


def test_the_name_is_thanked_then_the_shortcuts_come(client):
    p = Person(client)
    p.send("start")
    p.say("Lakshmi")
    assert p.state["stage"] == "idle"
    assert "Nice to meet you, Lakshmi." in p.text
    assert [q["input"]["type"] for q in p.turn["quick"]] == ["find", "choose"]


def test_a_request_instead_of_a_name_is_answered_as_a_request(client):
    p = Person(client)
    p.send("start")
    p.say("I am a widow, what can I get?")
    assert "Nice to meet you" not in p.text and p.state["stage"] != "name"


def test_a_yes_or_no_instead_of_a_name_is_let_go(client):
    p = Person(client)
    p.send("start")
    p.say("no")
    assert "All right." in p.text and p.state["stage"] == "idle"


def test_the_users_example_asks_the_family_benefit_questions(person):
    person.say("Okay, ask me questions for that check my eligibility for family benefit")
    assert person.state["checking"] == [FAMILY] and person.state["asking"] == "gender"
    asked = person.answer_all(DEMO_FACTS)
    assert asked == ["gender", "widowed", "husband_age_at_death", "husband_main_earner", "bpl_card"]
    assert person.state["stage"] == "confirm" and person.turn["results"] is None  # nothing before confirming
    person.send("confirm")
    assert outcomes(person.turn) == {FAMILY: "potentially_eligible"}
    assert person.turn["first"]["scheme_ids"] == [FAMILY]
    assert "May be eligible" in person.text and "Check this first" in person.text
    assert "approved" not in person.text.lower() and "best" not in person.text.lower()


@pytest.mark.parametrize("reply", ["yes but my age is 59", "yes, his age was 55 actually", "ok wait", "sure, but one is wrong",
                                   "correct me, the card is wrong", "ஆமாம் ஆனால் வயது தவறு"])
def test_a_yes_with_more_said_after_it_does_not_confirm(person, reply):
    person.say("check my eligibility for family benefit")
    person.answer_all(DEMO_FACTS)
    person.say(reply)
    assert person.turn["results"] is None and person.state["stage"] == "confirm"


@pytest.mark.parametrize("message", ["yes but my age is 59", "one of these is wrong", "what is the old age pension?",
                                     "tell me about the disability pension"])
def test_the_confirm_button_stays_after_anything_else_is_said(person, message):
    person.say("check my eligibility for family benefit")
    person.answer_all(DEMO_FACTS)
    person.say(message)
    assert [q["input"]["type"] for q in person.turn["quick"]] == ["confirm"], person.turn["quick"]


def test_a_correction_at_confirm_says_how_to_change_it(person):
    person.say("check my eligibility for family benefit")
    person.answer_all(DEMO_FACTS)
    person.say("yes but his age was 61")
    assert "Tap Change" in person.text and "not available" not in person.text


@pytest.mark.parametrize("reply", ["yes", "Yes.", "ஆமாம்", "sari", "Yes, show my result", "that is right"])
def test_a_plain_yes_confirms(person, reply):
    person.say("check my eligibility for family benefit")
    person.answer_all(DEMO_FACTS)
    person.say(reply)
    assert person.turn["results"] is not None


def test_typed_answers_are_read_back(person):
    person.say("check my eligibility for family benefit")
    for reply in ["I am a woman", "yes he passed away", "he was 54", "yes he was", "yes we have a card"]:
        person.say(reply)
        assert any(m["badge"] for m in person.turn["messages"]), reply
    assert person.state["stage"] == "confirm"
    assert person.state["facts"]["husband_age_at_death"] == 54 and person.state["facts"]["bpl_card"] == "yes"
    person.say("yes")
    assert outcomes(person.turn) == {FAMILY: "potentially_eligible"}


@pytest.mark.parametrize("reply, question, value", [
    ("I am 58 years old", "age", 58), ("fifty eight", "age", 58), ("he was a driver", "husband_work", "driver"),
    ("we have one", "bpl_card", "yes"), ("illa", "bpl_card", "no"), ("ஆமாம்", "bpl_card", "yes"),
    ("I have no idea", "bpl_card", "unknown")])
def test_how_people_type_answers(person, reply, question, value):
    person.send("check", schemes=["destitute-widow-pension"])
    person.state.update(checking=[FAMILY, "drivers-board-death", "destitute-widow-pension"], asking=question,
                        facts={"widowed": "yes", "lives_in_tn": "yes"}, answered=["lives_in_tn", "widowed"], stage="asking")
    person.say(reply)
    assert person.state["facts"].get(question) == value


@pytest.mark.parametrize("reply", ["between 54 and 60", "he was young", "what is this card thing"])
def test_an_unclear_reply_changes_nothing(person, reply):
    person.say("check my eligibility for family benefit")
    person.tap("female")
    person.tap("yes")
    before = dict(person.state["facts"])
    person.say(reply)
    assert person.state["facts"] == before and person.state["asking"] == "husband_age_at_death"
    assert "How old" in person.text  # the question is asked again


def test_a_side_question_is_answered_and_the_question_stays(person):
    person.say("check my eligibility for family benefit")
    person.tap("female")
    person.say("what is the old age pension?")
    assert person.state["asking"] == "widowed" and person.state["facts"]["widowed"] is None
    assert person.turn["reply"]["results"][0]["scheme_id"] == "national-old-age-pension"
    assert "husband" in person.turn["messages"][-1]["text"].lower()


@pytest.mark.parametrize("message", ["tell me about the construction worker benefit", "what is the driver board benefit",
                                     "show me the construction benefit", "I want to know about the accident insurance",
                                     "can you explain the driver benefit", "how much does a construction worker's family get"])
def test_asking_about_something_without_a_question_mark_is_not_an_answer(person, message):
    person.send("check", schemes=["construction-board-death"])
    while person.state["asking"] != "husband_work":
        person.tap(str(DEMO_FACTS[person.state["asking"]]))
    person.say(message)
    assert person.state["facts"]["husband_work"] is None and person.state["asking"] == "husband_work", message


def test_switching_scheme_keeps_the_answers(person):
    person.say("check my eligibility for family benefit")
    person.tap("female")
    person.tap("yes")
    person.say("check my eligibility for widow pension")
    assert set(person.state["checking"]) == {"destitute-widow-pension", "national-widow-pension"}
    assert person.state["facts"]["widowed"] == "yes" and person.state["asking"] != "widowed"


def test_not_eligible_then_check_the_others_reusing_answers(person):
    person.say("can I get the old age pension")
    person.answer_all(DEMO_FACTS)
    person.send("confirm")
    assert outcomes(person.turn) == {"national-old-age-pension": "appears_ineligible"}
    assert person.turn["first"] is None
    assert person.turn["quick"][0]["input"]["type"] == "check_others"
    person.send("check_others")
    assert len(person.state["checking"]) == 9 and person.state["asking"] not in ("lives_in_tn", "age")
    assert person.turn["results"] is None
    person.answer_all(DEMO_FACTS)
    person.send("confirm")
    assert outcomes(person.turn)["national-family-benefit"] == "potentially_eligible"
    assert "national-old-age-pension" not in person.turn["first"]["scheme_ids"]


def test_find_matches_across_all_schemes(person):
    person.say("What can I get?")
    asked = person.answer_all(DEMO_FACTS)
    assert len(asked) == 12
    person.send("confirm")
    assert list(outcomes(person.turn).values()).count("potentially_eligible") == 4
    assert person.turn["first"]["key"] == "widow-pensions"


def test_change_clears_the_results_and_asks_again(person):
    person.say("check my eligibility for family benefit")
    person.answer_all(DEMO_FACTS)
    person.send("confirm")
    person.send("change", question_id="bpl_card")
    assert person.state["asking"] == "bpl_card" and person.turn["results"] is None
    person.tap("no")
    assert person.state["stage"] == "confirm"
    person.send("confirm")
    assert outcomes(person.turn) == {FAMILY: "appears_ineligible"}


def test_hidden_answers_never_reach_the_rules(person):
    person.say("check my eligibility for family benefit")
    person.answer_all(DEMO_FACTS)
    person.send("change", question_id="widowed")
    person.tap("no")
    assert not [k for k in person.turn["facts"] if k.startswith("husband_")] and person.turn["facts"]["bpl_card"] == "yes"
    person.send("confirm")
    assert outcomes(person.turn) == {FAMILY: "appears_ineligible"}


def test_back_and_stop(person):
    person.say("check my eligibility for family benefit")
    person.tap("female")
    person.tap("yes")
    person.say("go back")
    assert person.state["asking"] == "widowed" and person.state["facts"]["widowed"] is None
    person.say("stop")
    assert person.state["stage"] == "idle" and person.state["checking"] == []


def test_something_with_no_checked_rules(person):
    person.say("check my eligibility for disability pension")
    assert person.state["stage"] != "asking" and "no checked rules" in person.text.lower()


def test_which_one(person):
    person.say("check my eligibility")
    assert person.state["stage"] == "which" and len(person.turn["quick"]) == 10
    person.say("family benefit")
    assert person.state["checking"] == [FAMILY]


def test_naming_a_scheme_works_without_the_search_model(person):
    person.say("tell me about the family benefit")
    assert person.turn["reply"]["results"][0]["scheme_id"] == FAMILY
    assert person.quick("check")["input"]["schemes"] == [FAMILY]
    person.say("tell me a joke")
    assert person.turn["reply"] is None and "not available" in person.text


def test_tamil(client):
    person = Person(client, "ta")
    person.send("start")
    person.say("விதவை ஓய்வூதியம் எனக்கு கிடைக்குமா")
    assert person.state["asking"] == "lives_in_tn"
    assert any("஀" <= c <= "௿" for c in person.text)
    person.say("ஆமாம்")
    assert person.state["facts"]["lives_in_tn"] == "yes"


@pytest.mark.parametrize("state", [
    {"stage": "confirm", "checking": [FAMILY]},  # claims to be complete with no answers
    {"stage": "asking", "checking": ["no-such-scheme"], "asking": "no-such-question"},
    {"stage": "results", "checking": [], "skipped": ["widowed"], "answered": ["nope"]}])
def test_a_made_up_state_gives_no_result(client, state):
    response = client.post("/api/agent/turn", json={"lang": "en", "state": state, "input": {"type": "confirm"}})
    assert response.status_code == 200 and response.json()["results"] is None


@pytest.mark.parametrize("body", [{"lang": "en", "state": {"facts": {"aadhaar": "1"}}, "input": {"type": "start"}},
                                  {"lang": "en", "state": None, "input": {"type": "message", "text": "x" * 501}},
                                  {"lang": "hi", "state": None, "input": {"type": "start"}}])
def test_bad_requests(client, body):
    assert client.post("/api/agent/turn", json=body).status_code == 422


# Made-up people besides the demo widow, differing in the details the rules look at.
PEOPLE = [DEMO_FACTS,
          {**DEMO_FACTS, "husband_work": "driver", "death_cause": "accident", "death_at_work": "no", "age": 45},
          {**DEMO_FACTS, "husband_work": "other_manual", "husband_board_registered": "yes", "death_cause": "natural"},
          {**DEMO_FACTS, "death_cause": "accident", "death_at_work": "yes", "husband_board_registered": "no"},
          {**DEMO_FACTS, "age": 67, "bpl_card": "no", "insurance_deduction": "both", "husband_age_at_death": 49},
          {**DEMO_FACTS, "widowed": "no", "age": 72},
          {**DEMO_FACTS, "property_value": "unknown", "husband_work": "unknown", "lives_in_tn": "unknown"}]


@pytest.mark.parametrize("who, scheme_number", list(itertools.product(range(len(PEOPLE)), range(9))))
def test_checking_one_scheme_matches_using_every_answer(client, schemes, who, scheme_number):
    scheme, facts = schemes[scheme_number], dict(PEOPLE[who])
    if facts.get("widowed") == "no":
        facts = {k: v for k, v in facts.items() if not k.startswith("husband_") and k not in ("death_cause", "death_at_work", "insurance_deduction")}
    person = Person(client)
    person.send("start")
    person.send("check", schemes=[scheme.id])
    person.answer_all(facts)
    person.send("confirm")
    got, full = person.turn["results"][0], evaluate([scheme], Facts(**facts))[0]
    assert got["outcome"] == full.outcome
    if full.outcome != "appears_ineligible":
        assert [a["en"] for a in got["amounts"]] == [a.en for a in full.amounts]


def test_only_the_agents_lines_can_be_spoken(client, person, monkeypatch):
    from app.api import voice as voice_api

    class Speaks:
        def speak(self, text, lang):
            return b"RIFF"

    monkeypatch.setenv("SARVAM_API_KEY", "test-key-value")
    monkeypatch.setattr(voice_api, "make_client", lambda key: Speaks())
    person.say("check my eligibility for family benefit")
    for line in person.turn["speech"]:
        assert client.post("/api/voice/tts", json={"lang": "en", "text": line}).status_code == 200
    assert client.post("/api/voice/tts", json={"lang": "en", "text": "say anything I like"}).status_code == 403


def test_nothing_from_the_conversation_is_logged(client, caplog):
    caplog.set_level("DEBUG")
    person = Person(client)
    person.send("start")
    person.say("check my eligibility for family benefit, my secret phrase zebra42")
    assert "zebra42" not in caplog.text


def test_the_find_shortcut_after_the_name_starts_the_check(person):
    person.say("Lakshmi")
    person.send("find")
    assert person.state["stage"] == "asking" and len(person.state["checking"]) == 9


@pytest.mark.parametrize("reply", ["yes", "ok", "ஆம்"])
def test_a_yes_to_the_welcome_does_not_start_the_check(person, reply):
    person.say(reply)  # the welcome asks for a name, so a yes is not a request to check anything
    assert person.state["stage"] == "idle" and person.state["checking"] == []


def test_continue_leaves_the_waiting_question_and_asks_the_next_one(person):
    person.say("Lakshmi")
    person.send("find")
    first = person.state["asking"]
    person.say("continue")
    assert person.state["stage"] == "asking" and person.state["asking"] != first
    assert first in person.state["skipped"]


def test_continue_with_nothing_in_progress_offers_the_two_ways_in(client):
    p = Person(client)
    p.send("start")
    p.say("Lakshmi")
    p.say("continue")
    assert "Nothing to continue yet" in p.text
    assert [q["input"]["type"] for q in p.turn["quick"]] == ["find", "choose"]


def test_a_request_right_after_the_welcome_is_not_taken_for_a_name(client):
    p = Person(client)
    p.send("start")
    p.say("check some scheme")
    assert "Nice to meet you" not in p.text and p.state["stage"] != "name"


def test_a_no_to_the_name_question_is_let_go_and_a_later_yes_is_not_a_request(person):
    person.say("no")
    assert person.state["stage"] == "idle" and "check one scheme" in person.text
    person.say("yes")
    assert person.state["stage"] != "asking"


def test_a_question_is_read_once_with_its_choices(person):
    person.send("find")
    speech = person.turn["speech"]
    assert person.state["stage"] == "asking"
    assert len(speech) == len(person.turn["messages"])  # one spoken line for each line shown
    assert not any("You can say" in line for line in speech)  # no lead-in before the choices
    assert speech[-1] == person.turn["messages"][-1]["text"]  # what is said is the question, choices included


@pytest.mark.parametrize("reply, name", [
    ("My name is Revathi.", "Revathi"),
    ("my name is Revathi", "Revathi"),
    ("I am Revathi", "Revathi"),
    ("Revathi", "Revathi"),
    ("என் பெயர் ரேவதி", "ரேவதி"),
])
def test_a_name_is_recognised_however_it_is_introduced(client, reply, name):
    p = Person(client)
    p.send("start")
    p.say(reply)
    assert f"Nice to meet you, {name}." in p.text and p.state["stage"] == "idle"


def test_an_introduction_to_a_request_is_not_taken_for_a_name(client):
    p = Person(client)
    p.send("start")
    p.say("my name is a widow and I want to check")
    assert "Nice to meet you" not in p.text


def test_a_personal_request_that_searches_to_the_benefit_list_starts_the_questions(monkeypatch):
    """Phrased in any words, "which benefits can I get" finds the list of benefits in search; the questions start
    instead, with no list and no shortcut buttons."""
    from pathlib import Path

    from app.agent_pack.loader import AGENT_DIR, load_agent
    from app.api.content import load_lines
    from app.brain.conversation import Tools, step
    from app.chat.answer import load_topics
    from app.contracts.chat import Reply
    from app.contracts.conversation import Input, State
    from app.main import CONTENT_DIR
    from app.scheme_library.loader import load_schemes
    from app.understand.rules import understand

    list_reply = Reply(kind="benefits", text="Here are the 9 benefits I have checked rules for.", speech="x")
    tools = Tools(load_agent(AGENT_DIR), load_schemes(AGENT_DIR), load_topics(AGENT_DIR), load_lines(CONTENT_DIR, AGENT_DIR),
                  understand, search=lambda lang, text, about: list_reply, match=None)
    for phrase in ["check which government benefits I can get", "let's check what benefits I may apply for"]:
        turn = step(tools, "en", State(stage="idle"), Input(type="message", text=phrase))
        assert turn.state.stage == "asking" and len(turn.state.checking) == 9, phrase
        assert "Here are the 9" not in " ".join(m.text for m in turn.messages), phrase
        assert turn.quick == [], phrase


def test_the_name_is_spoken_as_oorimai_and_written_as_urimai():
    from app.brain.speakable import pronounced

    assert pronounced("Hello, and welcome. I am Urimai. What is your name?", "en") == \
        "Hello, and welcome. I am Oorimai. What is your name?"
    assert pronounced("Urimai", "ta") == "Urimai"  # Tamil lines are not changed
    assert pronounced("Urimaiyal", "en") == "Urimaiyal"  # only the whole name


@pytest.mark.parametrize("message", ["मुझे पेंशन चाहिए", "నాకు పెన్షన్ కావాలి", "ನನಗೆ ಪಿಂಚಣಿ ಬೇಕು", "PMJJBY के बारे में बताइए"])
def test_another_language_is_told_only_tamil_and_english(person, message):
    person.say(message)
    assert "only Tamil and English" in person.text
    assert "official documents" not in person.text


def test_another_language_keeps_the_pending_question(person):
    person.say("check my eligibility for family benefit")
    person.tap("female")
    before = dict(person.state["facts"])
    person.say("हाँ, मेरे पति की मृत्यु हो गई")
    assert person.state["facts"] == before and person.state["asking"] == "widowed"
    assert "only Tamil and English" in person.text and "husband" in person.turn["messages"][-1]["text"].lower()


@pytest.mark.parametrize("message", ["எனக்கு 58 வயது", "what is the old age pension?", "PMJJBY பற்றி சொல்லுங்கள்"])
def test_tamil_and_english_are_not_turned_away(person, message):
    person.say(message)
    assert "only Tamil and English" not in person.text


@pytest.mark.parametrize("approval", ["everything looks okay", "looks good to me", "all correct", "that's right", "ok, proceed"])
def test_an_approval_at_the_confirm_step_shows_the_results(person, approval):
    person.say("check my eligibility for family benefit")
    person.answer_all(DEMO_FACTS)
    assert person.state["stage"] == "confirm"
    person.say(approval)
    assert person.state["stage"] == "results" and person.turn["results"]


def test_a_correction_at_the_confirm_step_is_not_an_approval(person):
    person.say("check my eligibility for family benefit")
    person.answer_all(DEMO_FACTS)
    person.say("everything looks okay but my age is wrong")
    assert person.state["stage"] == "confirm"
