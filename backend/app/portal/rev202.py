"""Practice portal, second form: the Destitute Widow Pension (REV-202) application laid out like the Tamil Nadu
e-Sevai service as described in public guides built on the e-District user manual (see the form map for what is
confirmed and what is modelled). It is shown to the website's own agent, so its pages carry no helper script.

Same rules as the first form: it is a stand-in for a third-party site, keeps data in memory per browser cookie and
clears it after the acknowledgement.
"""
import datetime as dt
import re
import secrets
import time

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.templating import Jinja2Templates

from app.portal.data import DISTRICTS
from app.portal.routes import DOC_TYPES, HERE, MAX_FILE, PHOTO_TYPES, TTL, Sessions

COOKIE = "demo_portal_rev202"
BASE = "/portal/rev202"
ACCOUNT_TYPES = ["Bank", "Post Office"]
# Bands, not an exact figure: an elderly applicant rarely knows a valuation, and the band is what the rule looks at.
PROPERTY_VALUES = {"below_50000": "Below ₹50,000 or none", "50000_to_100000": "₹50,000 to ₹1,00,000",
                   "above_100000": "Above ₹1,00,000"}
YES_NO = ["Yes", "No"]
GENDERS = ["Female", "Male", "Transgender"]
# A real CAN fills sections 1 to 4 from the government's own records. The practice portal has no such records, so it
# asks for them instead of showing a made-up person: the applicant gives them as on any other form.
# id, label. The practice portal keeps the list short and does not insist on any of them, so a demo can move on
# without files at hand; the real service asks for more and allows far smaller files (see the form map). A file that
# is attached must still be a PDF, JPG or PNG (a photo: JPG or PNG) of up to 5 MB.
DOCUMENTS = [
    ("Photo", "Applicant Photo (recent passport-sized)"),
    ("AadhaarCard", "Aadhaar Card"),
    ("AddressProof", "Smart Card / Ration Card / Any Address Proof"),
    ("DeathCertificate", "Husband Death Certificate"),
    ("WidowCertificate", "Widow Certificate"),
    ("BankPassbook", "Bank Passbook"),
]
FIELDS = ["ApplicantName", "HusbandName", "Gender", "Age", "Address", "Village", "Taluk", "District", "Pincode",
          "MobileNo", "AccountType", "DestituteStatus", "BplStatus", "Remarried", "MajorSonAtHome",
          "HusbandDeathDate", "IncomeSelf", "IncomeOther", "PropertyValue"]
# Only "was something given": the practice portal does not check formats, so a demo is not held up by them.
REQUIRED = {
    "ApplicantName": "Enter the applicant's name.",
    "HusbandName": "Enter the late husband's name.",
    "Gender": "Select the gender.",
    "Age": "Enter the age.",
    "Address": "Enter the door number and street.",
    "Village": "Enter the village or ward.",
    "Taluk": "Enter the taluk.",
    "District": "Select the district.",
    "Pincode": "Enter the PIN code.",
    "MobileNo": "Enter the mobile number.",
    "AccountType": "Select where the pension is paid.",
    "DestituteStatus": "Select destitute status.",
    "BplStatus": "Select BPL status.",
    "Remarried": "Select remarriage status.",
    "MajorSonAtHome": "Select whether a son or grandson above 20 years lives with you.",
    "HusbandDeathDate": "Select the date of the husband's death.",
    "IncomeSelf": "Enter the applicant's monthly income in rupees (0 if none).",
    "IncomeOther": "Enter the other family members' monthly income in rupees (0 if none).",
    "PropertyValue": "Select the value of the family's property.",
}


def check_application(v: dict[str, str]) -> dict[str, str]:
    return {name: message for name, message in REQUIRED.items() if not v.get(name)}


def router() -> APIRouter:
    api = APIRouter()
    templates = Jinja2Templates(directory=HERE / "templates")
    sessions = Sessions()

    def state(request: Request) -> dict:
        sid, data = sessions.get(request.cookies.get(COOKIE))
        data["_sid"] = sid
        data.setdefault("can", None)
        data.setdefault("app", {})
        data.setdefault("docs", False)
        return data

    def page(request: Request, name: str, data: dict, **context) -> HTMLResponse:
        embed = request.headers.get("sec-fetch-dest") in ("iframe", "frame") or request.query_params.get("embed") == "1"
        response = templates.TemplateResponse(request, name, {**context, "embed": embed, "themed": embed, "widget": False, "base": BASE})
        response.set_cookie(COOKIE, data["_sid"], httponly=True, samesite="lax", max_age=TTL)
        response.headers["Cache-Control"] = "no-store"
        return response

    def redirect(url: str, data: dict) -> RedirectResponse:
        response = RedirectResponse(url, status_code=303)
        response.set_cookie(COOKIE, data["_sid"], httponly=True, samesite="lax", max_age=TTL)
        return response

    @api.get(BASE + "/can", include_in_schema=False)
    def can_form(request: Request):
        return page(request, "rev202_can.html", state(request), error="", value="")

    @api.post(BASE + "/can", include_in_schema=False)
    async def can_post(request: Request):
        data = state(request)
        value = str((await request.form()).get("CanNumber", "")).strip()
        if not re.fullmatch(r"\d{8,12}", value):
            return page(request, "rev202_can.html", data, error="Enter a valid Citizen Access Number (8 to 12 digits).", value="")
        data["can"] = value
        return redirect(BASE + "/apply", data)

    @api.get(BASE + "/apply", include_in_schema=False)
    def apply_form(request: Request):
        data = state(request)
        if not data["can"]:
            return redirect(BASE + "/can", data)
        return page(request, "rev202_apply.html", data, v=data["app"], errors={}, can=data["can"],
                    genders=GENDERS, districts=DISTRICTS, account_types=ACCOUNT_TYPES, property_values=PROPERTY_VALUES, yes_no=YES_NO)

    @api.post(BASE + "/apply", include_in_schema=False)
    async def apply_post(request: Request):
        data = state(request)
        if not data["can"]:
            return redirect(BASE + "/can", data)
        form = await request.form()
        values = {k: str(form.get(k, "")).strip() for k in FIELDS}
        errors = check_application(values)
        if errors:
            data["app"] = values
            return page(request, "rev202_apply.html", data, v=values, errors=errors, can=data["can"],
                        genders=GENDERS, districts=DISTRICTS, account_types=ACCOUNT_TYPES, property_values=PROPERTY_VALUES, yes_no=YES_NO)
        data["app"] = values
        data["applied"] = True
        return redirect(BASE + "/documents", data)

    @api.get(BASE + "/documents", include_in_schema=False)
    def documents(request: Request):
        data = state(request)
        if not data.get("applied"):
            return redirect(BASE + "/apply", data)
        return page(request, "rev202_documents.html", data, documents=DOCUMENTS, errors={})

    @api.post(BASE + "/documents", include_in_schema=False)
    async def documents_post(request: Request):
        data = state(request)
        if not data.get("applied"):
            return redirect(BASE + "/apply", data)
        form = await request.form()
        errors = {}
        for name, label in DOCUMENTS:  # attachments are read, checked and dropped: the practice portal keeps no files
            upload = form.get(name)
            content = await upload.read() if hasattr(upload, "read") else b""
            if not content:
                continue
            kinds = "JPG or PNG" if name == "Photo" else "PDF, JPG or PNG"
            if upload.content_type not in (PHOTO_TYPES if name == "Photo" else DOC_TYPES) or len(content) > MAX_FILE:
                errors[name] = f"Wrong file for {label}. Use {kinds} up to 5 MB."
        if errors:
            return page(request, "rev202_documents.html", data, documents=DOCUMENTS, errors=errors)
        data["docs"] = True
        return redirect(BASE + "/payment", data)

    @api.get(BASE + "/payment", include_in_schema=False)
    def payment(request: Request):
        data = state(request)
        if not data["docs"]:
            return redirect(BASE + "/documents", data)
        return page(request, "rev202_payment.html", data, charge=10)

    @api.post(BASE + "/payment", include_in_schema=False)
    def payment_post(request: Request):
        data = state(request)
        if not data["docs"]:
            return redirect(BASE + "/documents", data)
        ref = f"DEMO/REV202/{dt.date.today().year}/{secrets.randbelow(900000) + 100000:06d}"
        sid = data["_sid"]
        applicant = data["app"].get("ApplicantName", "")
        data.clear()  # nothing is kept after the acknowledgement except what the acknowledgement shows
        data.update({"ref": ref, "applicant": applicant, "_sid": sid, "_seen": time.time(), "can": None, "app": {}, "docs": False})
        return redirect(BASE + "/done", data)

    @api.get(BASE + "/done", include_in_schema=False)
    def done(request: Request):
        data = state(request)
        if not data.get("ref"):
            return redirect(BASE + "/can", data)
        return page(request, "rev202_done.html", data, ref=data["ref"], applicant=data.get("applicant", ""))

    return api
