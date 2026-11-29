import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.mark.parametrize(
    "value, configured",
    [(None, False), ("", False), ("   ", False), ("your_sarvam_key_here", False), ("test-secret-123", True)],
)
def test_health_reports_key_without_leaking_it(monkeypatch, tmp_path, value, configured):
    if value is None:
        monkeypatch.delenv("SARVAM_API_KEY", raising=False)
    else:
        monkeypatch.setenv("SARVAM_API_KEY", value)
    response = TestClient(create_app(tmp_path / "missing")).get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "sarvam_configured": configured, "database": False,
                               "semantic_search": False, "data_version": None,
                               "ai": "sarvam", "voice_ready": configured}
    assert "test-secret-123" not in response.text


def test_serves_built_frontend_beside_api(tmp_path):
    (tmp_path / "index.html").write_text("<title>Urimai</title>")
    client = TestClient(create_app(tmp_path))
    assert "<title>Urimai</title>" in client.get("/").text
    assert client.get("/api/health").json()["status"] == "ok"
    assert client.get("/api/unknown").status_code == 404


def test_the_page_is_always_checked_for_a_new_version(tmp_path):
    (tmp_path / "index.html").write_text("<title>Urimai</title>")
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "index-abc123.js").write_text("x")
    client = TestClient(create_app(tmp_path))
    # Without this a browser may keep showing the previous build after an update.
    assert client.get("/").headers["cache-control"] == "no-cache"
    assert "cache-control" not in client.get("/assets/index-abc123.js").headers
