"""What is typed into a form box from a spoken or typed answer: the value only, with no lead-in words."""
import pytest
from fastapi.testclient import TestClient

from app.contracts.handoff import FieldInfo
from app.main import create_app
from app.understand.rules import understand


@pytest.mark.parametrize("said, value", [
    ("my address is 12 Gandhi Street", "12 Gandhi Street"),
    ("my address is, 12 Gandhi Street", "12 Gandhi Street"),
    ("my address is: 12 Gandhi Street", "12 Gandhi Street"),
    ("address - 12 Gandhi street", "12 Gandhi street"),
    ("the address I have is 12 Gandhi Street", "12 Gandhi Street"),
    ("the address that I gave is 12 Gandhi Street", "12 Gandhi Street"),
    ("I want to say my address is 12 Gandhi Street", "12 Gandhi Street"),
    ("ah my address is 12 Gandhi Street", "12 Gandhi Street"),
    ("12 Gandhi Street, Anna Nagar", "12 Gandhi Street, Anna Nagar"),
])
def test_an_address_is_typed_without_the_talk_around_it(said, value):
    field = FieldInfo(key="address", kind="address", label="Address", options=[], aliases=None)
    assert understand(field, "value", said).value == value


def test_the_applicant_name_box_is_filled_from_the_name_given():
    from app.api.widget import plan_field
    from app.contracts.facts import Facts
    from app.forms.loader import load_forms
    from app.main import CONTENT_DIR
    from app.scheme_library.loader import load_schemes
    from app.agent_pack.loader import AGENT_DIR

    schemes = load_schemes(AGENT_DIR)
    form = load_forms(CONTENT_DIR, {s.id for s in schemes}).forms["demo-destitute-widow-pension-rev202"]
    field = next(f for f in form.fields if f.key == "applicant_name")
    assert plan_field(field, Facts(), "Revathi").value == "Revathi"
    assert plan_field(field, Facts(), None).value is None  # no name given: it is asked


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(tmp_path / "missing", embedder=None))


def test_the_name_given_is_kept_in_the_state(client):
    from tests.test_agent_conversation import Person
    p = Person(client)
    p.send("start")
    p.say("My name is Revathi")
    assert p.state["name"] == "Revathi"
