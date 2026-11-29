"""The REV-202 practice form (e-Sevai layout) and its form map."""
import pytest
from fastapi.testclient import TestClient

from app.contracts.forms import is_sensitive
from app.main import CONTENT_DIR, create_app
from app.forms.loader import load_forms

B = "/portal/rev202"
GOOD = dict(AccountType="Bank", AccountNo="123456789012", IfscCode="SBIN0001234", DestituteStatus="Yes", BplStatus="Yes",
            HouseOwned="No", Remarried="No", MajorSonAtHome="No", HusbandDeathDate="05/06/2023",
            DeathCertNo="DC/2023/4521", IncomeSelf="0", IncomeOther="0", PropertyType="House", PropertyValue="40000")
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


def test_application_checks_and_never_echoes_the_account_number(client):
    client.post(B + "/can", data={"CanNumber": "1234567890"})
    bad = client.post(B + "/apply", data={**GOOD, "IfscCode": "BAD", "IncomeSelf": "abc", "Remarried": ""}).text
    for message in ("valid IFSC", "monthly income in rupees", "remarriage status"):
        assert message in bad
    assert "123456789012" not in bad
    assert client.post(B + "/apply", data=GOOD).url.path == B + "/documents"


def test_full_application_to_acknowledgement(client):
    client.post(B + "/can", data={"CanNumber": "1234567890"})
    client.post(B + "/apply", data=GOOD)
    wrong = client.post(B + "/documents", files={"Photo": ("p.png", PNG, "image/png")}).text
    assert "Attach Aadhaar Card" in wrong
    big = {"Photo": ("p.png", b"0" * 60_000, "image/png")}
    assert "up to 50 KB" in client.post(B + "/documents", files=big).text
    files = {name: ("d.png", PNG, "image/png") for name in ("Photo", "AadhaarCard", "AadhaarConsent", "AddressProof",
             "DeathCertificate", "SelfDeclaration", "WidowCertificate", "IdProof", "BankPassbook")}
    paid = client.post(B + "/documents", files=files)
    assert paid.url.path == B + "/payment" and "₹10" in paid.text and 'id="btnPay"' in paid.text
    done = client.post(B + "/payment")
    assert done.url.path == B + "/done" and "DEMO/REV202/" in done.text
    assert client.get(B + "/apply", follow_redirects=False).status_code == 303  # nothing kept afterwards


def test_form_map_matches_the_confirmed_structure(schemes):
    registry = load_forms(CONTENT_DIR, {s.id for s in schemes})
    form = registry.forms["demo-destitute-widow-pension-rev202"]
    assert form.agent and form.demo and form.service_code == "REV-202"
    assert [f.agent for f in registry.for_scheme("destitute-widow-pension")].count(True) == 1
    modes = {f.key: f.mode for f in form.fields}
    # Nine documents, all the person's own; money and identity numbers never the agent's.
    docs = [k for k in modes if k in ("photo", "aadhaar_card", "aadhaar_consent", "address_proof", "death_certificate",
            "self_declaration", "widow_certificate", "id_proof", "bank_passbook")]
    assert len(docs) == 9 and all(modes[k] in ("attach", "user") for k in docs)
    assert modes["account_no"] == modes["ifsc"] == modes["can"] == "user" and modes["pay"] == "submit"
    for f in form.fields:
        if is_sensitive(f.key, f.find.selector or "", *f.find.labels):
            assert f.mode == "user", f.key
    # Things officials decide are asked, never assumed from other answers.
    assert {f.key: f.source for f in form.fields}["destitute"] == "ask"
