"""Asking, in words, for the results and for the application form, once the questions are done."""
import pytest

from tests.conftest import DEMO_FACTS
from tests.test_agent_conversation import FAMILY, Person, client  # noqa: F401  (client is a fixture)


@pytest.fixture
def at_confirm(client):  # noqa: F811
    p = Person(client)
    p.send("start")
    p.say("check my eligibility for family benefit")
    p.answer_all(DEMO_FACTS)
    assert p.state["stage"] == "confirm"
    return p


@pytest.mark.parametrize("words", ["show my results", "let's see the results", "show me my benefits", "முடிவுகளைக் காட்டு"])
def test_asking_for_results_at_confirm_confirms(at_confirm, words):
    at_confirm.say(words)
    assert at_confirm.state["stage"] == "results" and at_confirm.turn["results"]
    assert at_confirm.turn["fill"] == []


@pytest.mark.parametrize("words", ["let's fill the form", "fill my application", "I want to apply", "go to the form",
                                   "விண்ணப்பத்தை நிரப்பலாம்"])
def test_asking_to_fill_at_confirm_shows_results_and_asks_for_the_form(at_confirm, words):
    at_confirm.say(words)
    assert at_confirm.state["stage"] == "results" and at_confirm.turn["results"]
    assert at_confirm.turn["fill"][0] == FAMILY
    assert "fill the application together" in at_confirm.text


def test_after_the_results_the_form_and_the_results_can_be_asked_for(at_confirm):
    at_confirm.send("confirm")
    at_confirm.say("ok now fill the form")
    assert at_confirm.turn["fill"] == [FAMILY]
    at_confirm.say("show my results again")
    assert at_confirm.turn["results"] and "Here are your results again" in at_confirm.text and at_confirm.turn["fill"] == []


@pytest.mark.parametrize("words", ["how do I fill the form?", "where do I apply", "what documents do I need?"])
def test_a_question_about_applying_is_not_a_request_to_fill(at_confirm, words):
    at_confirm.send("confirm")
    at_confirm.say(words)
    assert at_confirm.turn["fill"] == []


def test_nothing_likely_means_no_form(client):  # noqa: F811
    p = Person(client)
    p.send("start")
    p.say("check my eligibility for family benefit")
    p.answer_all({**DEMO_FACTS, "widowed": "no"})
    p.send("confirm")
    p.say("fill the form")
    assert p.turn["fill"] == [] and "no application to fill" in p.text


def test_during_the_questions_these_words_do_not_skip_ahead(client):  # noqa: F811
    p = Person(client)
    p.send("start")
    p.say("check my eligibility for family benefit")
    p.say("show my results")
    assert p.state["stage"] == "asking" and p.turn["results"] is None and p.turn["fill"] == []


# ---- while a question waits ----
def asking(client, until=None, answers=None):  # noqa: F811
    p = Person(client)
    p.send("start")
    p.say("what can I get")
    for _ in range(40):  # bounded: a question that never comes fails the test instead of looping
        if not until or p.state["asking"] == until or p.state["stage"] != "asking":
            break
        p.tap((answers or {}).get(p.state["asking"], "unknown"))
    assert not until or p.state["asking"] == until, f"never asked {until}; stage {p.state['stage']}"
    return p


def test_the_choices_are_read_out_once_with_the_question_and_not_shown(client):  # noqa: F811
    p = asking(client)
    assert p.turn["speech"][-1] == "Do you live in Tamil Nadu? Yes, no, or I don't know?"
    assert "You can say" not in p.text


def test_a_question_without_a_few_choices_reads_none(client):  # noqa: F811
    # A number is typed or said; there is nothing to list. (Long lists, such as districts, are skipped the same way.)
    p = asking(client, "age", {"lives_in_tn": "yes"})
    assert not any(s.startswith("You can say") for s in p.turn["speech"])  # the choices are not announced


@pytest.mark.parametrize("words", ["repeat the question", "can you repeat", "again please", "I didn't hear you",
                                   "what was the question", "மீண்டும் சொல்லுங்கள்"])
def test_asking_to_hear_the_question_again(client, words):  # noqa: F811
    p = asking(client)
    p.say(words)
    assert p.state["asking"] == "lives_in_tn" and p.text == "Do you live in Tamil Nadu? Yes, no, or I don't know?"


@pytest.mark.parametrize("words", ["what are the options", "tell me the choices", "options?", "என்ன தேர்வுகள்"])
def test_asking_for_the_options_shows_and_reads_them(client, words):  # noqa: F811
    p = asking(client)
    p.say(words)
    assert p.state["asking"] == "lives_in_tn" and "You can say: Yes, No, I don't know." in p.text


@pytest.mark.parametrize("words, value", [("the first one", "yes"), ("option 2", "no"), ("second", "no"),
                                          ("the last one", "unknown"), ("one", "yes"), ("இரண்டாவது", "no")])
def test_choosing_by_place_on_screen(client, words, value):  # noqa: F811
    p = asking(client)
    p.say(words)
    assert p.turn["facts"].get("lives_in_tn") == value or (value == "unknown" and "lives_in_tn" not in p.turn["facts"])
    assert p.state["asking"] != "lives_in_tn"


@pytest.mark.parametrize("words", ["the first one was wrong", "option 7", "first and second", "two of them"])
def test_a_place_that_is_not_plain_is_not_an_answer(client, words):  # noqa: F811
    p = asking(client)
    p.say(words)
    assert p.state["asking"] == "lives_in_tn" and "lives_in_tn" not in p.turn["facts"]


@pytest.mark.parametrize("words, value", [("under 50000", "under_50000"), ("less than fifty thousand", "under_50000"),
                                          ("nothing", "under_50000"), ("more than one lakh", "over_100000"),
                                          ("between 50000 and 1 lakh", "50000_to_100000")])
def test_everyday_words_for_the_property_bands(client, words, value):  # noqa: F811
    p = asking(client, "property_value", {"lives_in_tn": "yes", "district": "madurai", "area": "village", "age": "64",
                                          "widowed": "yes"})
    p.say(words)
    assert p.turn["facts"]["property_value"] == value
