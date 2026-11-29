"""What the screen may know about the schemes before the person confirms: their names, the answers each one uses
and where its rule comes from. Nothing about the person, and no rules the screen could judge them by."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture
def listed(tmp_path):
    response = TestClient(create_app(tmp_path / "missing")).get("/api/schemes")
    assert response.status_code == 200
    return response.json()


def test_lists_every_scheme_in_the_agents_order(listed, schemes, agent):
    assert [s["id"] for s in listed] == agent.scheme_order
    assert {s["id"] for s in listed} == {s.id for s in schemes}


def test_gives_the_answers_each_scheme_uses(listed, schemes):
    by_id = {s["id"]: s for s in listed}
    for scheme in schemes:
        used = {clause.fact for c in scheme.conditions for group in c.any_of for clause in group}
        assert sorted(by_id[scheme.id]["facts"]) == sorted(used)


def test_gives_sources_but_no_rules_to_judge_by(listed):
    for scheme in listed:
        assert set(scheme) == {"id", "name", "reviewed", "facts", "sources"}
        assert scheme["name"]["en"] and scheme["name"]["ta"]
        for source in scheme["sources"]:
            assert source["url"] and source["checked_on"]
            assert "local_file" not in source
