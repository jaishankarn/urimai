"""Routes the Urimai website uses: which forms exist for a scheme, and the handoff to the widget."""
import unicodedata
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request
from pydantic import Field
from fastapi.responses import RedirectResponse
from pydantic import Field

from app.api.widget import plan_field
from app.brain.speakable import Speakable
from app.contracts.handoff import (FormSummary, HandoffRequest, HandoffResponse, Lang, PlanField, UnderstandRequest,
                                   Understanding)
from app.contracts.content import Content
from app.contracts.scheme import Strict, Text
from app.contracts.facts import Facts
from app.forms.loader import FormRegistry
from app.handoff.demo import SAMPLE_FACTS
from app.handoff.store import Store
from app.understand.rules import understand
from app.voice.base import Voice, VoiceError
from app.voice.limit import PaidCalls


PRACTICE_FORM = "demo-destitute-widow-pension-rev202"  # stands in for a scheme that has no form of its own


def same_origin(request: Request) -> bool:
    """True when the request comes from a page on this server (or sends no Origin, as same-origin GETs do)."""
    origin = request.headers.get("origin")
    return origin is None or urlsplit(origin).netloc == request.headers.get("host")


class FillPlanRequest(Strict):
    facts: Facts  # the confirmed answers; Facts hold no identity details
    name: str | None = Field(None, max_length=40)  # the name the person gave; kept in the browser, never stored


class FillPlan(Strict):
    """What the in-page agent needs to fill a form it shows itself: the fields, in order, with known values."""
    form_id: str
    title: Text
    demo: bool
    start_url: str
    pages: list[str]
    finish_page: str
    fields: list[PlanField]


class ReadBackRequest(Strict):
    key: str = Field(max_length=60)
    value: str = Field(max_length=200)
    lang: Lang


class ToEnglish(Strict):
    key: str = Field(max_length=60)
    text: str = Field(min_length=1, max_length=120)
    lang: Lang


class ReadBack(Strict):
    text: str   # shown and spoken
    value: str  # what is filled: exactly what was read back


NUMBER_KINDS = ("digits", "mobile", "pincode")
LONGEST = {"name": 60, "number": 15}


def cleaned(kind: str | None, value: str) -> str:
    """Only what a name or a number can hold, so a read-back can never be used to make the voice say other things."""
    if kind in NUMBER_KINDS:
        return "".join(c for c in value if c.isdigit())[:LONGEST["number"]]
    # Letters and marks of any script (Tamil vowel signs are marks), spaces, and . ' - inside names.
    kept = "".join(c for c in value if unicodedata.category(c)[0] in "LM" or c in " .'-")
    name = " ".join(kept.split())[:LONGEST["name"]].strip(" .'-")
    # A name in English letters is written as names are ("Rani Murugan"); the rules hand it over in small letters.
    return name.title() if kind == "name_latin" and name.isascii() else name


def spoken_digits(digits: str) -> str:
    """One by one, in groups: "9 8 4 0 0, 1 2 3 4 5"."""
    size = 5 if len(digits) == 10 else 3
    return ", ".join(" ".join(digits[i:i + size]) for i in range(0, len(digits), size))


def spelt(name: str) -> str | None:
    """English letters one by one, word by word; None for other scripts, where spelling out letters does not help."""
    if not all(c.isascii() for c in name):
        return None
    return "; ".join(", ".join(c.upper() for c in word if c.isalpha()) for word in name.split())


def read_back(kind: str | None, value: str, ui: dict[str, str]) -> str:
    if kind in NUMBER_KINDS:
        return ui["fill_readback"].format(value=spoken_digits(value))
    letters = spelt(value)
    return ui["fill_readback_spelt"].format(value=value, spelled=letters) if letters else ui["fill_readback"].format(value=value)


def router(registry: FormRegistry, store: Store, lines: dict[str, Content], speakable: Speakable, voice: Voice,
           paid: PaidCalls) -> APIRouter:
    api = APIRouter()

    def start_url(form_id: str, code: str) -> str:
        return f"{registry.forms[form_id].site.start_url}#urimai={code}"

    @api.get("/api/forms")
    def forms(scheme_id: str) -> list[FormSummary]:
        # A scheme with no form of its own is offered the practice form the agent fills, so filling can be tried
        # from any result. It is a demo form and is marked as one; real applications differ per scheme.
        found = registry.for_scheme(scheme_id) or [f for f in registry.forms.values() if f.id == PRACTICE_FORM]
        return [FormSummary(form_id=f.id, title=f.title, start_url=f.site.start_url, demo=f.demo, agent=f.agent)
                for f in found]

    # POST so the confirmed details never appear in an address or log. Same origin only.
    @api.post("/api/handoff")
    def handoff(body: HandoffRequest, request: Request) -> HandoffResponse:
        if not same_origin(request):
            raise HTTPException(403, "cross-origin handoff refused")
        if body.form_id not in registry.forms:
            raise HTTPException(404, "unknown form")
        return HandoffResponse(url=start_url(body.form_id, store.create_code(body.form_id, body.lang, body.facts)))

    # The website's own agent fills the form in a frame beside the conversation. Same origin only, and POST so the
    # confirmed details stay out of addresses and logs.
    @api.post("/api/forms/{form_id}/plan")
    def fill_plan(form_id: str, body: FillPlanRequest, request: Request) -> FillPlan:
        if not same_origin(request):
            raise HTTPException(403, "cross-origin plan refused")
        form = registry.forms.get(form_id)
        if form is None:
            raise HTTPException(404, "unknown form")
        return FillPlan(form_id=form.id, title=form.title, demo=form.demo, start_url=form.site.start_url,
                        pages=form.site.pages, finish_page=form.finish_page,
                        fields=[plan_field(f, body.facts, body.name) for f in form.fields])

    # Rules only: words to values (digits, dates, options). It never judges whether a value is acceptable.
    @api.post("/api/forms/understand")
    def fill_understand(body: UnderstandRequest, request: Request) -> Understanding:
        if not same_origin(request):
            raise HTTPException(403, "cross-origin request refused")
        return understand(body.field, body.expecting, body.utterance)

    # The person's own answer, read back before it is filled: a name spelt out, a number digit by digit. Only for
    # fields a form map marks `confirm`, in the map's fixed wording, holding only what a name or number can hold.
    # It is then allowed to be spoken. ponytail: someone could make the voice say a short name-like word; the voice
    # route's per-minute limit caps that.
    @api.post("/api/forms/{form_id}/readback")
    def fill_read_back(form_id: str, body: ReadBackRequest, request: Request) -> ReadBack:
        if not same_origin(request):
            raise HTTPException(403, "cross-origin request refused")
        form = registry.forms.get(form_id)
        field = next((f for f in form.fields if f.key == body.key), None) if form else None
        if field is None or not field.confirm:
            raise HTTPException(404, "no field to read back")
        value = cleaned(field.kind, body.value)
        if not value:
            raise HTTPException(422, "nothing to read back")
        text = read_back(field.kind, value, lines[body.lang].ui)
        speakable.remember(body.lang, [text])
        return ReadBack(text=text, value=value)

    # A name said or typed in Tamil letters, for a box that takes English letters: the voice service writes it in
    # English letters. Only for a form's English-letter name fields; it is then read back and confirmed.
    @api.post("/api/forms/{form_id}/english")
    def fill_english(form_id: str, body: ToEnglish, request: Request) -> dict[str, str]:
        if not same_origin(request):
            raise HTTPException(403, "cross-origin request refused")
        form = registry.forms.get(form_id)
        field = next((f for f in form.fields if f.key == body.key), None) if form else None
        if field is None or field.kind != "name_latin":
            raise HTTPException(404, "no name field to convert")
        if not paid.allow():
            raise HTTPException(429, "too many voice requests; wait a minute")
        source = "ta" if any("\u0b80" <= c <= "\u0bff" for c in body.text) else body.lang
        try:
            text = voice.transliterate(body.text, source)
        except VoiceError as error:
            raise HTTPException(503 if error.kind in ("key_not_set", "quota") else 502, error.kind) from None
        name = cleaned("name_latin", text)
        if not name or not name.isascii():
            raise HTTPException(502, "no English letters came back")
        return {"text": name}

    @api.get("/api/demo/handoff")
    def demo_handoff(form_id: str, lang: str = "ta") -> RedirectResponse:
        """Open a demo form as if Urimai had handed over the sample (made-up) widow's confirmed answers."""
        form = registry.forms.get(form_id)
        if form is None or not form.demo:
            raise HTTPException(404, "no demo form with that id")
        lang = lang if lang in ("en", "ta") else "ta"
        return RedirectResponse(start_url(form_id, store.create_code(form_id, lang, SAMPLE_FACTS)), status_code=303)

    return api
