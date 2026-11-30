import pytest

from app.agent_pack.loader import load_agent
from app.scheme_library.loader import load_schemes

# The made-up widow from the design's demo story.
DEMO_FACTS = dict(
    lives_in_tn="yes", age=58, gender="female", widowed="yes", husband_death_when="within_1_year", husband_age_at_death=54,
    death_cause="natural", husband_main_earner="yes", husband_work="construction", husband_board_registered="yes",
    insurance_deduction="unknown", own_income="none", property_value="under_50000",
    adult_relative_at_home="no", bpl_card="yes",
)


@pytest.fixture(autouse=True)
def no_model(monkeypatch, tmp_path):
    """Apps built in tests have no search model unless a test passes one, whether or not it has been downloaded.
    Tests of the real model load it from the MODEL_DIR environment variable themselves."""
    monkeypatch.setattr("app.main.MODEL_DIR", tmp_path / "no-model")


@pytest.fixture
def schemes():
    return load_schemes()


@pytest.fixture
def agent():
    return load_agent()


@pytest.fixture
def demo():
    return dict(DEMO_FACTS)
