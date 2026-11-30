"""The REV-202 practice form (e-Sevai layout) and its form map."""
import pytest
from fastapi.testclient import TestClient

from app.contracts.forms import is_sensitive
from app.main import CONTENT_DIR, create_app
from app.forms.loader import load_forms

B = "/portal/rev202"
GOOD = dict(ApplicantName="Selvi Murugan", HusbandName="Murugan", Gender="Female", Age="64", Address="12 Gandhi Street",
            Village="Melur Ward 2", Taluk="Melur", District="madurai", Pincode="625106", MobileNo="9876543210",
            AccountType="Bank", DestituteStatus="Yes", BplStatus="Yes", Remarried="No",
            MajorSonAtHome="No", HusbandDeathDate="05/06/2023", IncomeSelf="0", IncomeOther="0",
            PropertyValue="below_50000")
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 600


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(tmp_path / "missing"))


def test_pages_have_no_helper_script_and_pages_are_in_order(client):
    assert client.get(B + "/apply", follow_redirects=False).status_code == 303  # needs a CAN first
    page = client.get(B + "/can").text
    assert "widget.js" not in page and "DEMO – not a government site" in page
    assert client.post(B + "/can", data={"CanNumber": "12"}).text.count("Enter a valid Citizen Access Number") == 1
    applied = client.post(B + "/can", data={"CanNumber": "1234567890"})
    assert applied.url.path == B + "/apply"
    for heading in ("Section 1: Applicant Details", "Section 5: Bank / Post Office Details", "Section 6: Other Details",
                    "Section 7: Family Income Details", "Section 8: Property Details"):
        assert heading in applied.text
    assert client.get(B + "/documents", follow_redirects=False).status_code == 303  # not before the application


def test_application_checks_only_that_boxes_are_given(client):
    client.post(B + "/can", data={"CanNumber": "1234567890"})
    page = client.get(B + "/apply").text
    for gone in ("AccountNo", "IfscCode", "DateOfBirth", "DeathCertNo", "HouseOwned", "PropertyType"):
        assert gone not in page
    bad = client.post(B + "/apply", data={**GOOD, "IncomeSelf": "", "Remarried": ""}).text
    for message in ("monthly income in rupees", "remarriage status"):
        assert message in bad
    # No format checks: an odd-looking income is the person's to fix, not the practice portal's.
    odd = client.post(B + "/apply", data={**GOOD, "IncomeSelf": "about 500"})
    assert odd.url.path == B + "/documents"


def test_the_applicant_is_asked_for_not_made_up(client):
    client.post(B + "/can", data={"CanNumber": "1234567890"})
    page = client.get(B + "/apply").text
    assert "SELVI" not in page.upper()
    assert page.split("Section 5")[0].count("readonly") == 1  # only "same as current address"
    missing = client.post(B + "/apply", data={**GOOD, "ApplicantName": "", "Gender": ""}).text
    assert "name." in missing and "Enter the applicant" in missing and "Select the gender." in missing
    plan = client.post("/api/forms/demo-destitute-widow-pension-rev202/plan", json={"facts": {"gender": "female"}},
                       headers={"origin": "http://testserver"}).json()
    fields = {f["key"]: f for f in plan["fields"]}
    assert fields["gender"]["value"] == "Female" and fields["applicant_name"]["value"] is None


def test_full_application_to_acknowledgement(client):
    client.post(B + "/can", data={"CanNumber": "1234567890"})
    client.post(B + "/apply", data=GOOD)
    # Documents are not insisted on in the practice portal, so a demo can go on without files at hand, and a phone
    # photo of a few MB is fine. Over 5 MB, or not a PDF/JPG/PNG, is refused.
    big = {"Photo": ("p.png", PNG + b"0" * (5 * 1024 * 1024), "image/png")}
    assert "up to 5 MB" in client.post(B + "/documents", files=big).text
    assert "up to 5 MB" in client.post(B + "/documents", files={"WidowCertificate": ("w.txt", b"hello", "text/plain")}).text
    paid = client.post(B + "/documents", files={"Photo": ("p.png", PNG + b"0" * 3_000_000, "image/png")})
    assert paid.url.path == B + "/payment" and "₹10" in paid.text and 'id="btnPay"' in paid.text
    done = client.post(B + "/payment")
    assert done.url.path == B + "/done" and "DEMO/REV202/" in done.text and "Applicant: Selvi Murugan" in done.text
    assert client.get(B + "/apply", follow_redirects=False).status_code == 303  # nothing kept afterwards


def test_form_map_matches_the_confirmed_structure(schemes):
    registry = load_forms(CONTENT_DIR, {s.id for s in schemes})
    form = registry.forms["demo-destitute-widow-pension-rev202"]
    assert form.agent and form.demo and form.service_code == "REV-202"
    assert [f.agent for f in registry.for_scheme("destitute-widow-pension")].count(True) == 1
    modes = {f.key: f.mode for f in form.fields}
    # Documents are all the person's own; money and identity numbers never the agent's.
    docs = [k for k in modes if k in ("photo", "aadhaar_card", "address_proof", "death_certificate",
            "widow_certificate", "bank_passbook")]
    assert len(docs) == 6 and all(modes[k] in ("attach", "user") for k in docs)
    assert modes["can"] == "user" and modes["pay"] == "submit"
    # The CAN is the only box the person types; nothing asks for an account number.
    assert [k for k, m in modes.items() if m == "user"] == ["can", "aadhaar_card"]
    for f in form.fields:
        if is_sensitive(f.key, f.find.selector or "", *f.find.labels):
            assert f.mode == "user", f.key
    # Things officials decide are asked, never assumed from other answers.
    assert {f.key: f.source for f in form.fields}["destitute"] == "ask"


def test_plan_fills_from_the_conversation_only_where_the_answer_settles_it(client):
    facts = {"age": 64, "district": "madurai", "bpl_card": "yes", "own_income": "none", "property_value": "under_50000",
             "adult_relative_at_home": "no"}
    plan = client.post("/api/forms/demo-destitute-widow-pension-rev202/plan", json={"facts": facts},
                       headers={"origin": "http://testserver"}).json()
    values = {f["key"]: f["value"] for f in plan["fields"]}
    assert values["bpl"] == "Yes" and values["income_self"] == "0" and values["major_son"] == "No"
    assert values["property_value"] == "Below ₹50,000 or none"
    # A relative at home does not say it is a son or grandson, and some income is not an amount: both are asked.
    plan = client.post("/api/forms/demo-destitute-widow-pension-rev202/plan",
                       json={"facts": {**facts, "adult_relative_at_home": "yes", "own_income": "some"}},
                       headers={"origin": "http://testserver"}).json()
    values = {f["key"]: f["value"] for f in plan["fields"]}
    assert values["major_son"] is None and values["income_self"] is None
    assert values["destitute"] is None and values["remarried"] is None


def test_a_scheme_without_its_own_form_is_offered_the_practice_form(client):
    # Every scheme has its own form today, so a made-up one stands for a scheme that has none.
    offered = client.get("/api/forms", params={"scheme_id": "a-scheme-with-no-form"}).json()
    assert [f["form_id"] for f in offered] == ["demo-destitute-widow-pension-rev202"] and offered[0]["demo"]
    # A scheme that has forms keeps its own.
    own = {f["form_id"] for f in client.get("/api/forms", params={"scheme_id": "destitute-widow-pension"}).json()}
    assert own == {"demo-destitute-widow-pension", "demo-destitute-widow-pension-rev202"}
