"""Routes the Urimai website uses: which forms exist for a scheme, and the handoff to the widget."""
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request
from pydantic import Field
from fastapi.responses import RedirectResponse

from app.api.widget import plan_field
from app.contracts.handoff import (FormSummary, HandoffRequest, HandoffResponse, PlanField, UnderstandRequest,
                                   Understanding)
from app.contracts.scheme import Strict, Text
from app.contracts.facts import Facts
from app.forms.loader import FormRegistry
from app.handoff.demo import SAMPLE_FACTS
from app.handoff.store import Store
from app.understand.rules import understand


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


def router(registry: FormRegistry, store: Store) -> APIRouter:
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

    @api.get("/api/demo/handoff")
    def demo_handoff(form_id: str, lang: str = "ta") -> RedirectResponse:
        """Open a demo form as if Urimai had handed over the sample (made-up) widow's confirmed answers."""
        form = registry.forms.get(form_id)
        if form is None or not form.demo:
            raise HTTPException(404, "no demo form with that id")
        lang = lang if lang in ("en", "ta") else "ta"
        return RedirectResponse(start_url(form_id, store.create_code(form_id, lang, SAMPLE_FACTS)), status_code=303)

    return api
