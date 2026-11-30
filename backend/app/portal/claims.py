"""Practice portal, the other schemes' forms: one set of pages, driven by claims.yaml (which says what each copy
follows). Each form is apply -> documents -> declaration or payment -> acknowledgement, with a Citizen Access Number
page first where the real route is e-Sevai.

Same rules as the other practice forms: a stand-in for a third-party site, data in memory per browser cookie, private
numbers never sent back, everything cleared after the acknowledgement.
"""
import datetime as dt
import re
import secrets
import time

import yaml
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.templating import Jinja2Templates

from app.portal.data import DISTRICTS
from app.portal.routes import DOC_TYPES, HERE, TTL, Sessions, parse_dob

BASE = "/portal/claim"
SPECS: dict[str, dict] = yaml.safe_load((HERE / "claims.yaml").read_text(encoding="utf-8"))["forms"]
PRIVATE = ("account", "ifsc")
LIMIT = 1_000_000  # the practice portal's own limit per file
PATTERNS = {
    "digits": (r"\d{1,9}", "Enter {} in digits."),
    "mobile": (r"\d{10}", "Enter a 10-digit mobile number."),
    "pincode": (r"\d{6}", "Enter a 6-digit PIN code."),
    "email": (r"[^@\s]+@[^@\s]+\.[^@\s]+", "Enter a valid email address."),
    "account": (r"\d{9,18}", "Enter a valid account number (9 to 18 digits)."),
    "ifsc": (r"[A-Za-z]{4}0[A-Za-z0-9]{6}", "Enter a valid IFSC code (for example SBIN0001234)."),
}


def final_page(spec: dict) -> str:
    return "payment" if spec["charge"] else "declaration"


def boxes(spec: dict) -> list[dict]:
    return [f for section in spec["sections"] for f in section["fields"] if "fixed" not in f]


def options(field: dict) -> list[tuple[str, str]]:
    """(value, words shown). A district's value is its short name, which is how confirmed details name it."""
    if field["type"] == "district":
        return list(DISTRICTS.items())
    return [(o, o) for o in field.get("options", [])]


def check(spec: dict, values: dict[str, str], today: dt.date) -> dict[str, str]:
    errors = {}
    for f in boxes(spec):
        key, label, value = f["id"], f["label"], values.get(f["id"], "")
        picked = f["type"] in ("choice", "district")
        if not value:
            if f.get("required"):
                errors[key] = f"{'Select' if picked else 'Enter'}: {label}."
        elif picked:
            if value not in dict(options(f)):
                errors[key] = f"Select: {label}."
        elif f["type"] == "date":
            date = parse_dob(value)
            if date is None or (date > today and not f.get("future")):
                errors[key] = f"Enter a valid date (dd/mm/yyyy): {label}."
        elif f["type"] in PATTERNS:
            pattern, message = PATTERNS[f["type"]]
            if not re.fullmatch(pattern, value):
                errors[key] = message.format(label)
        elif len(value) > 200:
            errors[key] = f"Keep to 200 letters: {label}."
    return errors


def router() -> APIRouter:
    api = APIRouter()
    templates = Jinja2Templates(directory=HERE / "templates")
    sessions = Sessions()

    def open_form(slug: str, request: Request) -> tuple[dict, dict]:
        """The form's definition and this browser's answers for it."""
        if slug not in SPECS:
            raise HTTPException(404, "no such practice form")
        sid, data = sessions.get(request.cookies.get(f"demo_claim_{slug}"))
        data["_sid"] = sid
        data.setdefault("slug", slug)
        return SPECS[slug], data

    def keep(response, data: dict):
        response.set_cookie(f"demo_claim_{data['slug']}", data["_sid"], httponly=True, samesite="lax", max_age=TTL)
        return response

    def page(request: Request, name: str, spec: dict, data: dict, **context) -> HTMLResponse:
        embed = request.headers.get("sec-fetch-dest") in ("iframe", "frame") or request.query_params.get("embed") == "1"
        response = templates.TemplateResponse(request, name, {
            "errors": {}, **context, "spec": spec, "base": f"{BASE}/{data['slug']}",
            "embed": embed, "themed": embed, "widget": False,
            "portal_name": "Practice Application Portal", "portal_sub": "Benefit applications and claims (demo)"})
        response.headers["Cache-Control"] = "no-store"
        return keep(response, data)

    def go(where: str, data: dict) -> RedirectResponse:
        return keep(RedirectResponse(f"{BASE}/{data['slug']}/{where}", status_code=303), data)

    def behind(spec: dict, data: dict, step: str) -> str | None:
        """The earlier page still to be done before `step`, if any."""
        if spec["can"] and not data.get("can"):
            return "can"
        if step != "apply" and "values" not in data:
            return "apply"
        if step not in ("apply", "documents") and not data.get("docs"):
            return "documents"
        return None

    def apply_page(request: Request, spec: dict, data: dict, values: dict, errors: dict):
        return page(request, "claim_apply.html", spec, data, v=values, errors=errors, options=options, can=data.get("can"))

    @api.get(BASE + "/{slug}/can", include_in_schema=False)
    def can_form(slug: str, request: Request):
        spec, data = open_form(slug, request)
        if not spec["can"]:
            raise HTTPException(404, "this form has no such page")
        return page(request, "claim_can.html", spec, data, error="")

    @api.post(BASE + "/{slug}/can", include_in_schema=False)
    async def can_post(slug: str, request: Request):
        spec, data = open_form(slug, request)
        if not spec["can"]:
            raise HTTPException(404, "this form has no such page")
        value = str((await request.form()).get("CanNumber", "")).strip()
        if not re.fullmatch(r"\d{8,12}", value):
            return page(request, "claim_can.html", spec, data,
                        error="Enter a valid Citizen Access Number (8 to 12 digits).")
        data["can"] = value
        return go("apply", data)

    @api.get(BASE + "/{slug}/apply", include_in_schema=False)
    def apply_form(slug: str, request: Request):
        spec, data = open_form(slug, request)
        if back := behind(spec, data, "apply"):
            return go(back, data)
        return apply_page(request, spec, data, data.get("values", {}), {})

    @api.post(BASE + "/{slug}/apply", include_in_schema=False)
    async def apply_post(slug: str, request: Request):
        spec, data = open_form(slug, request)
        if back := behind(spec, data, "apply"):
            return go(back, data)
        form = await request.form()
        values = {f["id"]: str(form.get(f["id"], "")).strip() for f in boxes(spec)}
        errors = check(spec, values, dt.date.today())
        shown = {**values, **{f["id"]: "" for f in boxes(spec) if f["type"] in PRIVATE}}
        if errors:
            return apply_page(request, spec, data, shown, errors)
        data["values"] = shown  # private numbers are checked and dropped, never kept
        return go("documents", data)

    @api.get(BASE + "/{slug}/documents", include_in_schema=False)
    def documents(slug: str, request: Request):
        spec, data = open_form(slug, request)
        if back := behind(spec, data, "documents"):
            return go(back, data)
        return page(request, "claim_documents.html", spec, data)

    @api.post(BASE + "/{slug}/documents", include_in_schema=False)
    async def documents_post(slug: str, request: Request):
        spec, data = open_form(slug, request)
        if back := behind(spec, data, "documents"):
            return go(back, data)
        form = await request.form()
        errors = {}
        for doc in spec["documents"]:
            upload = form.get(doc["id"])
            # one byte past the limit is enough to know it is too big
            content = await upload.read(LIMIT + 1) if hasattr(upload, "read") else b""
            if not content:
                if doc.get("required"):
                    errors[doc["id"]] = f"Attach: {doc['label']}."
            elif upload.content_type not in DOC_TYPES or len(content) > LIMIT:
                errors[doc["id"]] = f"Wrong file for {doc['label']}. Use PDF, JPG or PNG up to 1 MB."
        if errors:
            return page(request, "claim_documents.html", spec, data, errors=errors)
        data["docs"] = True  # the files themselves are not kept
        return go(final_page(spec), data)

    def last_step(slug: str, last: str, request: Request) -> tuple[dict, dict]:
        spec, data = open_form(slug, request)
        if final_page(spec) != last:
            raise HTTPException(404, "this form has no such page")
        return spec, data

    def acknowledge(spec: dict, data: dict) -> RedirectResponse:
        ref = f"DEMO/{spec['code']}/{dt.date.today().year}/{secrets.randbelow(900000) + 100000:06d}"
        kept = {"_sid": data["_sid"], "slug": data["slug"], "ref": ref, "_seen": time.time()}
        data.clear()  # nothing is kept after the acknowledgement except the number to show
        data.update(kept)
        return go("done", data)

    for last in ("declaration", "payment"):
        def show(slug: str, request: Request, last: str = last):
            spec, data = last_step(slug, last, request)
            if back := behind(spec, data, last):
                return go(back, data)
            return page(request, "claim_final.html", spec, data, last=last)

        async def submit(slug: str, request: Request, last: str = last):
            spec, data = last_step(slug, last, request)
            if back := behind(spec, data, last):
                return go(back, data)
            if last == "declaration" and (await request.form()).get("Declare") != "yes":
                return page(request, "claim_final.html", spec, data, last=last,
                            errors={"Declare": "Tick the declaration to finish."})
            return acknowledge(spec, data)

        api.add_api_route(f"{BASE}/{{slug}}/{last}", show, methods=["GET"], include_in_schema=False)
        api.add_api_route(f"{BASE}/{{slug}}/{last}", submit, methods=["POST"], include_in_schema=False)

    @api.get(BASE + "/{slug}/done", include_in_schema=False)
    def done(slug: str, request: Request):
        spec, data = open_form(slug, request)
        if not data.get("ref"):
            return go("can" if spec["can"] else "apply", data)
        return page(request, "claim_done.html", spec, data, ref=data["ref"])

    return api
