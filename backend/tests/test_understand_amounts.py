"""Spoken amounts of money for income boxes: digits or words, with a currency or "a month" around them."""
import pytest

from app.contracts.handoff import FieldInfo
from app.understand.rules import understand

FIELD = FieldInfo(key="income_other", kind="amount", label="Other family members' monthly income (rupees)")


@pytest.mark.parametrize("said, value", [
    ("0", "0"), ("zero", "0"), ("nothing", "0"), ("no income", "0"), ("1000", "1000"), ("1,000", "1000"),
    ("₹1,000", "1000"), ("1000 rupees", "1000"), ("1,000 rupees", "1000"), ("Rs. 1000", "1000"), ("Rs 2,000", "2000"),
    ("2000 rs", "2000"), ("one thousand", "1000"), ("thousand rupees", "1000"), ("two thousand", "2000"),
    ("2 thousand", "2000"), ("5k", "5000"), ("fifteen hundred", "1500"), ("one thousand five hundred", "1500"),
    ("twenty five thousand", "25000"), ("1.5 thousand", "1500"), ("1,00,000", "100000"), ("two thousand 500", "2500"),
    ("about 2000", "2000"), ("around 3000 rupees", "3000"), ("2,000 a month", "2000"), ("1000 rupees per month", "1000"),
    ("ஆயிரம்", "1000"), ("ஆயிரம் ரூபாய்", "1000"), ("இரண்டாயிரம்", "2000"), ("ஆயிரத்து ஐநூறு", "1500"),
    ("2000 ரூபாய்", "2000"), ("ரூ. 1,000", "1000"), ("மாதம் 3000", "3000"),
])
def test_amounts_people_say(said, value):
    found = understand(FIELD, "value", said)
    assert (found.intent, found.value) == ("value", value)


@pytest.mark.parametrize("said", ["one two", "500 600", "1000 for my son", "my son earns 5000", "between 1000 and 2000"])
def test_more_than_one_amount_or_someone_else_is_unclear(said):
    assert understand(FIELD, "value", said).intent != "value"


def test_digit_boxes_are_unchanged():
    # A phone number is still said digit by digit, and "thousand" is not part of one.
    mobile = FieldInfo(key="mobile", kind="mobile")
    assert understand(mobile, "value", "nine eight seven six five four three two one zero").value == "9876543210"
    assert understand(FieldInfo(key="d", kind="digits"), "value", "two thousand").intent == "unclear"
