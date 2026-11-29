import json

import pytest
import yaml

from scripts.build_knowledge import build, chunk, dedupe, load_selection, personal_details


def words(text):  # fake token counter: one token per word
    return len(text.split())


def test_chunks_stay_within_the_limit_and_overlap():
    text = " ".join(f"w{i}" for i in range(100))
    chunks = chunk(text, words, limit=21, overlap=5)
    assert all(words("passage: " + c) <= 21 for c in chunks)
    assert chunks[0].split()[-5:] == chunks[1].split()[:5]
    assert {w for c in chunks for w in c.split()} == set(text.split())


def test_one_very_long_word_is_split():
    chunks = chunk("x" * 100, lambda s: len(s), limit=30, overlap=0)
    assert all(len("passage: " + c) <= 30 for c in chunks) and "".join(chunks) == "x" * 100


def test_exact_duplicates_keep_every_source():
    a, b = {"url": "https://a"}, {"url": "https://b"}
    found = dedupe([{"text": "same  text", "documents": [a]}, {"text": "same text", "documents": [b]},
                    {"text": "other", "documents": [a]}])
    assert [p["text"] for p in found] == ["same  text", "other"] and found[0]["documents"] == [a, b]


def document(tmp_path, name="a.md", quality="ok", source_type="official-government", body="Widow pension rules. " * 20):
    folder = tmp_path / "knowledge"
    folder.mkdir(exist_ok=True)
    (folder / name).write_text(f'---\ntitle: "T"\nsource_url: "https://x.gov.in/{name}"\nsource_type: "{source_type}"\n'
                               f'jurisdiction: "tamil-nadu"\nlanguage: "en"\nextraction_quality: "{quality}"\npage_updated: ""\n---\n\n{body}')
    return folder


def selection(tmp_path, **entry):
    path = tmp_path / "sources.yaml"
    path.write_text(yaml.safe_dump([{"path": "a.md", "reason": "r", "checked_for_personal_data_by": "JS", **entry}]))
    return path


@pytest.mark.parametrize("doc, entry, message", [
    (dict(source_type="unofficial"), {}, "unofficial"),
    (dict(quality="garbled-needs-check"), {}, "not readable"),
    ({}, dict(checked_for_personal_data_by=""), "personal data"),
    ({}, dict(path="../outside.md"), "outside"),
])
def test_selection_refuses_what_must_not_ship(tmp_path, doc, entry, message):
    folder = document(tmp_path, **doc)
    with pytest.raises(ValueError, match=message):
        load_selection(selection(tmp_path, **entry), folder)


def test_preview_does_not_need_a_checker(tmp_path):
    folder = document(tmp_path)
    assert load_selection(selection(tmp_path, checked_for_personal_data_by=""), folder, require_check=False)


def test_only_the_chosen_pages_are_used(tmp_path):
    body = "".join(f"<!-- page {n} -->\npage{n} " * 1 + "word " * 30 + "\n" for n in (1, 2, 3))
    folder = document(tmp_path, body=body)
    passages = build(load_selection(selection(tmp_path, pages=[2, 2]), folder), words)
    joined = " ".join(p["text"] for p in passages)
    assert "page2" in joined and "page1" not in joined and "page3" not in joined and "<!--" not in joined


def test_only_matching_lines_are_used(tmp_path):
    folder = document(tmp_path, body="| Widow Certificate | 60 |\n| Bus permit | 10 |\n" + "| widow pension row | 10 |\n" * 6)
    text = " ".join(p["text"] for p in build(load_selection(selection(tmp_path, only_lines="(?i)widow"), folder), words))
    assert "Widow Certificate" in text and "Bus permit" not in text


def test_passages_carry_their_source_and_are_json(tmp_path):
    folder = document(tmp_path)
    passages = build(load_selection(selection(tmp_path, source_date="2024-25"), folder), words)
    assert passages[0]["id"] == 1 and passages[0]["documents"][0]["source_date"] == "2024-25"
    json.dumps(passages)


def test_mobile_numbers_and_emails_are_reported():
    found = personal_details([{"id": 1, "text": "Call 98765 or 9876543210, mail a.b@x.in. Budget 2022 2023 2024", "documents": [{"url": "u"}]}])
    assert sorted(value for _, value in found) == ["9876543210", "a.b@x.in"]


@pytest.mark.parametrize("written", ["9876543210,", "9876543210.", "Ph: 9876543210/", "+91 98765 43210", "(9876543210)"])
def test_a_number_is_found_whatever_follows_it(written):
    assert personal_details([{"id": 1, "text": written, "documents": [{"url": "u"}]}])


@pytest.mark.parametrize("not_a_phone", ["Rs.98,76,54,32,100", "123456789012345", "6.9876543210", "9876543210.55"])
def test_amounts_and_long_numbers_are_not_reported(not_a_phone):
    assert not personal_details([{"id": 1, "text": not_a_phone, "documents": [{"url": "u"}]}])


def test_named_stories_and_credit_lines_are_cut(tmp_path):
    body = ("Facts before. " * 10 + "\nStory begins. A named person\nlost someone. Facts resume here.\n"
            + "Facts after. " * 10 + "\nAsha Example/ Ravi Sample\n")
    folder = document(tmp_path, body=body)
    chosen = selection(tmp_path, cut=[{"from": "Story begins.", "until": "Facts resume here."}],
                       drop_lines=r"^\s*[A-Z]\w+ [A-Z]\w+(\s*/\s*[A-Z]\w+ [A-Z]\w+)+\s*$")
    text = load_selection(chosen, folder)[0]["text"]
    assert "named person" not in text and "Asha" not in text
    assert "Facts before." in text and "Facts resume here." in text and "Facts after." in text


@pytest.mark.parametrize("cut", [{"from": "not there", "until": "rules."}, {"from": "Widow", "until": "not there"}])
def test_a_cut_that_no_longer_matches_stops_the_build(tmp_path, cut):
    """A changed source must not quietly bring a story back."""
    with pytest.raises(ValueError, match="cut"):
        load_selection(selection(tmp_path, cut=[cut]), document(tmp_path))
