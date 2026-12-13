"""Gender: asked before anything about a late husband or wife, used for wording, and part of the widow pension rules."""
import pytest
from fastapi.testclient import TestClient

from app.contracts.facts import Facts
from app.eligibility.engine import evaluate
from app.main import create_app
from app.api.content import load_lines
from app.main import CONTENT_DIR
from tests.test_agent_conversation import Person
from tests.test_engine import reviewed
from conftest import DEMO_FACTS

WIDOW_PENSIONS = {"destitute-widow-pension", "national-widow-pension"}


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(tmp_path / "missing", embedder=None))


def start(client, lang="en"):
    p = Person(client, lang)
    p.send("start")
    p.send("find")
    return p


def walk_to(p, question_id, facts):
    while p.state["stage"] == "asking" and p.state["asking"] != question_id:
        p.tap(str(facts.get(p.state["asking"], "unknown")))


def test_gender_is_asked_before_the_late_spouse(client):
    p = start(client)
    asked = []
    while p.state["stage"] == "asking" and p.state["asking"] != "widowed":
        asked.append(p.state["asking"])
        p.tap(str(DEMO_FACTS.get(p.state["asking"], "unknown")))
    assert "gender" in asked


@pytest.mark.parametrize("gender, spouse, pronoun", [("female", "husband", "he"), ("male", "wife", "she")])
def test_questions_follow_the_gender(client, gender, spouse, pronoun):
    p = start(client)
    facts = {**DEMO_FACTS, "gender": gender, "husband_work": "construction"}
    walk_to(p, "widowed", facts)
    assert p.turn["messages"][-1]["text"] == f"Has your {spouse} passed away? Yes, no, or I don't know?"
    p.tap("yes")
    walk_to(p, "husband_work", facts)
    assert p.turn["messages"][-1]["text"].startswith(f"What work did {pronoun} do? Construction work")


@pytest.mark.parametrize("gender", ["transgender", "unknown"])
def test_other_answers_get_words_that_suit_everyone(client, gender):
    p = start(client)
    walk_to(p, "widowed", {**DEMO_FACTS, "gender": gender})
    assert p.turn["messages"][-1]["text"] == "Has your husband or wife passed away? Yes, no, or I don't know?"


def test_tamil_wording_follows_the_gender(client):
    p = start(client, "ta")
    walk_to(p, "widowed", {**DEMO_FACTS, "gender": "male"})
    assert p.turn["messages"][-1]["text"] == "உங்கள் மனைவி காலமானாரா? ஆம், இல்லை, அல்லது எனக்குத் தெரியாது?"


def test_an_old_age_check_does_not_ask_gender(client):
    p = Person(client)
    p.send("start")
    p.say("am i eligible for old age pension")
    assert "gender" not in p.answer_all(DEMO_FACTS)


def outcomes(schemes, **changes):
    return {r.scheme_id: r.outcome for r in evaluate(reviewed(schemes), Facts(**{**DEMO_FACTS, **changes}))}


def test_widow_pensions_are_for_women(schemes):
    assert {outcomes(schemes, gender="male")[s] for s in WIDOW_PENSIONS} == {"appears_ineligible"}
    assert {outcomes(schemes, gender="female")[s] for s in WIDOW_PENSIONS} == {"potentially_eligible"}


@pytest.mark.parametrize("gender", ["transgender", "unknown", None])
def test_we_do_not_rule_out_where_officials_decide(schemes, gender):
    assert {outcomes(schemes, gender=gender)[s] for s in WIDOW_PENSIONS} == {"needs_more_information"}


def test_a_man_whose_wife_died_still_gets_the_death_benefits(schemes):
    found = outcomes(schemes, gender="male")
    assert found["construction-board-death"] == found["national-family-benefit"] == "potentially_eligible"


def test_wording_is_keyed_by_real_answers():
    for content in load_lines(CONTENT_DIR).values():
        questions = {q.id: q for q in content.questions}
        for q in content.questions:
            for fact, texts in (q.text_by or {}).items():
                assert set(texts) <= {o.value for o in questions[fact].options}, q.id
                # The question it depends on comes first, so it is answered before this one is asked.
                assert list(questions).index(fact) < list(questions).index(q.id), q.id
