"""A practice form for every scheme: the portal pages, the form maps the agent reads, and the rules for both."""
import re

import pytest
from fastapi.testclient import TestClient

from app.contracts.forms import is_sensitive
from app.forms.loader import load_forms
from app.main import CONTENT_DIR, create_app
from app.portal.claims import SPECS, final_page

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 600
GOOD = {"digits": "52", "mobile": "9876543210", "pincode": "625106", "email": "a@example.com",
        "date": "05/06/2023", "account": "123456789012", "ifsc": "SBIN0001234", "text": "Sample text",
        "address": "12 Gandhi Street, Melur"}


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(tmp_path / "missing"))


def fields(spec):
    return [f for s in spec["sections"] for f in s["fields"] if "fixed" not in f]


def good(spec):
    return {f["id"]: f["options"][0] if f.get("options") else "nilgiris" if f["type"] == "district"
            else GOOD[f["type"]] for f in fields(spec)}


def uploads(spec):
    return {d["id"]: ("d.png", PNG, "image/png") for d in spec["documents"]}


def walk(client, slug):
    """Goes through the whole form with good answers, returning each page's HTML by its address."""
    spec, base, pages = SPECS[slug], f"/portal/claim/{slug}", {}
    if spec["can"]:
        pages[base + "/can"] = client.get(base + "/can").text
        client.post(base + "/can", data={"CanNumber": "1234567890"})
    pages[base + "/apply"] = client.get(base + "/apply").text
    docs = client.post(base + "/apply", data=good(spec))
    assert docs.url.path == base + "/documents", re.findall(r'class="err">([^<]+)', docs.text)
    pages[base + "/documents"] = docs.text
    last = client.post(base + "/documents", files=uploads(spec))
    assert last.url.path == f"{base}/{final_page(spec)}", re.findall(r'class="err">([^<]+)', last.text)
    pages[last.url.path] = last.text
    done = client.post(last.url.path, data={"Declare": "yes"})
    assert done.url.path == base + "/done"
    pages[base + "/done"] = done.text
    return pages


def test_every_scheme_has_exactly_one_form_the_agent_fills(schemes):
    registry = load_forms(CONTENT_DIR, {s.id for s in schemes})
    for scheme in schemes:
        assert [f.agent for f in registry.for_scheme(scheme.id)].count(True) == 1, scheme.id
    assert set(SPECS) == {s.id for s in schemes} - {"destitute-widow-pension"}  # REV-202 has its own pages


@pytest.mark.parametrize("slug", sorted(SPECS))
def test_whole_form_to_acknowledgement(client, slug):
    pages = walk(client, slug)
    for path, html in pages.items():
        assert "DEMO – not a government site" in html and "widget.js" not in html, path
    base = f"/portal/claim/{slug}"
    assert re.search(r'id="AckNo">DEMO/', pages[base + "/done"])
    assert "Nothing was sent to any government department" in pages[base + "/done"]
    # Every form says what it is based on, and that it is not the government's form.
    assert "not the government’s form" in pages[base + "/apply"] and SPECS[slug]["basis"].split(".")[0] in pages[base + "/apply"].replace("&#39;", "'")
    assert client.get(base + "/documents", follow_redirects=False).status_code == 303  # nothing kept afterwards


@pytest.mark.parametrize("slug", sorted(SPECS))
def test_form_map_and_practice_pages_agree(client, schemes, slug):
    form = load_forms(CONTENT_DIR, {s.id for s in schemes}).forms[f"demo-{slug}"]
    assert form.agent and form.demo and form.scheme_id == slug
    pages = walk(client, slug)
    assert set(form.site.pages) == set(pages)
    mapped = set()
    for f in form.fields:
        assert f.find.selector.startswith("#"), f.key
        assert f'id="{f.find.selector[1:]}"' in pages[f.page], (f.key, f.page)
        mapped.add((f.page, f.find.selector[1:]))
    # Nothing on a page is left for nobody: every box and button has a step in the form map.
    for path, html in pages.items():
        if path == form.finish_page:
            continue
        for control in re.findall(r"<(?:input|select|button)\b[^>]*>", html):
            if "readonly" in control:
                continue
            assert (path, re.search(r'\bid="([^"]+)"', control)[1]) in mapped, (path, control)


@pytest.mark.parametrize("slug", sorted(SPECS))
def test_private_steps_are_the_persons_and_identity_numbers_are_never_collected(schemes, slug):
    form = load_forms(CONTENT_DIR, {s.id for s in schemes}).forms[f"demo-{slug}"]
    spec = SPECS[slug]
    modes = {f.find.selector[1:]: f.mode for f in form.fields}
    for f in fields(spec):
        assert not re.search(r"aadhaa?r|\bPAN\b|ration card|voter|family id|member id", f["label"], re.I), f["label"]
        assert modes[f["id"]] == ("user" if f["type"] in ("account", "ifsc") else "fill"), f["id"]
    for d in spec["documents"]:  # an identity document may be an Aadhaar card, so the person attaches it
        mine = bool(re.search(r"aadhaa?r|KYC|identity proof", d["label"], re.I))
        assert modes[d["id"]] == ("user" if mine else "attach"), d["id"]
    assert modes.get("Declare", "user") == "user" and modes.get("CanNumber", "user") == "user"
    assert [f.mode for f in form.fields][-1] == "submit"
    for f in form.fields:
        if is_sensitive(f.key, f.find.selector, *f.find.labels):
            assert f.mode == "user", f.key


@pytest.mark.parametrize("slug", sorted(SPECS))
def test_the_portal_reports_problems_and_never_sends_private_numbers_back(client, slug):
    spec, base = SPECS[slug], f"/portal/claim/{slug}"
    assert client.get(base + "/apply", follow_redirects=False).status_code == (303 if spec["can"] else 200)
    assert client.get(base + "/documents", follow_redirects=False).status_code == 303
    if spec["can"]:
        assert "Enter a valid Citizen Access Number" in client.post(base + "/can", data={"CanNumber": "12"}).text
        client.post(base + "/can", data={"CanNumber": "1234567890"})
    blank = client.post(base + "/apply", data={})
    assert blank.url.path == base + "/apply" and 'role="alert"' in blank.text
    required = [f for f in fields(spec) if f.get("required")]
    assert blank.text.count('class="err"') == len(required)
    bad = client.post(base + "/apply", data={**good(spec), required[0]["id"]: ""}).text
    assert "123456789012" not in bad and "SBIN0001234" not in bad
    # Like the other practice forms: only "was it given", no format checks, so a demo is not held up by them.
    loose = {**good(spec), **{f["id"]: "abc" for f in fields(spec) if f["type"] not in ("choice", "district")}}
    assert client.post(base + "/apply", data=loose).url.path == base + "/documents"
    # No document is insisted on, but a file that is attached is still limited in kind and size.
    first = spec["documents"][0]["id"]
    for wrong in (("big.png", b"0" * (5 * 1024 * 1024 + 1), "image/png"), ("a.txt", b"hello", "text/plain")):
        assert "up to 5 MB" in client.post(base + "/documents", files={first: wrong}).text
    assert client.post(base + "/documents", data={}).url.path == f"{base}/{final_page(spec)}"
    if not spec["charge"]:
        unticked = client.post(base + "/declaration", data={})
        assert unticked.url.path == base + "/declaration" and "Tick the declaration" in unticked.text


def test_forms_without_a_readable_official_source_say_so(client):
    assert "No drivers’ board claim form could be read" in client.get("/portal/claim/drivers-board-death/apply").text
    assert "summary of an unofficial copy" in client.get("/portal/claim/construction-board-death/apply").text
    assert client.get("/portal/claim/nope/apply").status_code == 404
    assert client.get("/portal/claim/pmsby/payment").status_code == 404
    assert client.get("/portal/static/portal.css").status_code == 200  # the new routes do not shadow other pages
