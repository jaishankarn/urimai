"""The form Urimai fills is our practice form. What it says before filling must not call it the real one."""
from app.api.content import load_lines
from app.main import CONTENT_DIR

LINES = ("fill_consent", "fill_note")


def test_says_practice_form_and_never_the_real_form():
    lines = load_lines(CONTENT_DIR)
    for key in LINES:
        en, ta = lines["en"].ui[key], lines["ta"].ui[key]
        assert "practice application form" in en and "real application" not in en, (key, en)
        assert "பயிற்சி விண்ணப்பப் படிவ" in ta and "உண்மையான விண்ணப்ப" not in ta, (key, ta)
