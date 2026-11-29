"""Reading a typed reply as an answer. A wrong answer decides eligibility, so unclear is always better than wrong."""
import pytest

from app.agent_pack.loader import load_agent
from app.api.content import load_lines
from app.brain.answers import parse
from app.main import CONTENT_DIR
from app.understand.rules import understand

AGENT = load_agent()
LINES = load_lines(CONTENT_DIR)
EN, TA = ({q.id: q for q in LINES[lang].questions} for lang in ("en", "ta"))


def read(question, reply):
    return parse(reply, EN[question], TA[question], AGENT, understand)


# Each of these was read as the opposite, or as something nobody said, before the reader was made strict.
@pytest.mark.parametrize("question, reply", [
    ("widowed", "my husband is no more"), ("widowed", "no he passed away"), ("widowed", "no he is alive"),
    ("widowed", "yes and no"), ("widowed", "he is not alive"), ("widowed", "maybe"),
    ("bpl_card", "I have no income"), ("bpl_card", "there is no one at home"), ("bpl_card", "no problem we have one"),
    ("bpl_card", "no, we applied for it"), ("bpl_card", "yes but it expired"),
    ("husband_work", "he was not a driver"), ("husband_work", "he never did construction"),
    ("husband_work", "he was not in a government job"),
    ("death_cause", "not an accident"), ("death_cause", "it was not natural"),
    ("husband_main_earner", "he was not the main earner"),
    ("age", "my son is 30"), ("age", "58 or 59"), ("age", "I have 2 children"), ("age", "200"),
    ("husband_age_at_death", "he died in 2019"), ("husband_age_at_death", "5 years ago")])
def test_a_doubtful_reply_is_not_an_answer(question, reply):
    assert read(question, reply) is None


@pytest.mark.parametrize("question, reply, value", [
    ("widowed", "yes", "yes"), ("widowed", "yes he passed away", "yes"), ("widowed", "no", "no"),
    ("widowed", "ஆமாம்", "yes"), ("widowed", "illa", "no"),
    ("husband_main_earner", "yes he was", "yes"), ("husband_main_earner", "no he was not", "no"),
    ("bpl_card", "yes we have a card", "yes"), ("bpl_card", "we have one", "yes"), ("bpl_card", "we dont have", "no"),
    ("bpl_card", "no we don't", "no"), ("bpl_card", "I have no idea", "unknown"), ("bpl_card", "தெரியாது", "unknown"),
    ("husband_work", "construction", "construction"), ("husband_work", "he was a driver", "driver"),
    ("husband_work", "he drove an auto", "driver"), ("husband_work", "Driver or vehicle work", "driver"),
    ("death_cause", "heart attack", "natural"), ("death_cause", "accident", "accident"),
    ("age", "58", "58"), ("age", "I am 58 years old", "58"), ("age", "fifty eight", "58"), ("age", "எனக்கு 58 வயது", "58"),
    ("husband_age_at_death", "he was 54", "54"), ("husband_age_at_death", "he was 54 when he died", "54"),
    ("property_value", "Under ₹50,000, or none", "under_50000"),
    ("insurance_deduction", "I checked and did not see these amounts", "none")])
def test_a_clear_reply_is_understood(question, reply, value):
    assert read(question, reply) == value
