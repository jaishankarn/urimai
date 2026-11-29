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
from app.portal.routes import HERE, TTL, Sessions, age_on, parse_dob

COOKIE = "demo_portal_rev202"
BASE = "/portal/rev202"
ACCOUNT_TYPES = ["Bank", "Post Office"]
PROPERTY_TYPES = ["None", "House", "Agricultural land", "Other"]
YES_NO = ["Yes", "No"]
# What the CAN would hold. Made up for the demo: a real CAN fills sections 1 to 4 from the government's own records.
DEMO_PROFILE = {
    "ApplicantName": "SELVI MURUGAN", "ApplicantNameTamil": "செல்வி முருகன்", "HusbandName": "MURUGAN", "Gender": "Female",
    "DateOfBirth": "14/03/1962", "MaritalStatus": "Widow", "MobileNo": "9876543210", "District": "madurai",
    "Taluk": "Melur", "Village": "Melur Ward 2", "DoorNo": "12", "Street": "Gandhi Street", "Pincode": "625106",
}
PHOTO_TYPES = {"image/jpeg", "image/png"}
DOC_TYPES = {"image/jpeg", "image/png", "application/pdf"}
# id, label, limit in bytes. Limits as stated in the guides: photos 50 KB, documents 200 KB.
DOCUMENTS = [
    ("Photo", "Applicant Photo (recent passport-sized)", 50_000),
    ("AadhaarCard", "Aadhaar Card", 200_000),
    ("AadhaarConsent", "Aadhaar Consent Form (downloadable from portal)", 200_000),
    ("AddressProof", "Smart Card / Ration Card / Any Address Proof", 200_000),
    ("DeathCertificate", "Husband Death Certificate (with registration number and date)", 200_000),
    ("SelfDeclaration", "Self-Declaration of Applicant (downloadable from portal)", 200_000),
    ("WidowCertificate", "Widow Certificate", 200_000),
    ("IdProof", "Any Identity Proof (Voter ID, Passport, PAN, Driving License)", 200_000),
    ("BankPassbook", "Bank Passbook", 200_000),
]
FIELDS = ["AccountType", "AccountNo", "IfscCode", "DestituteStatus", "BplStatus", "HouseOwned", "Remarried",
          "MajorSonAtHome", "HusbandDeathDate", "DeathCertNo", "IncomeSelf", "IncomeOther", "PropertyType",
          "PropertyValue"]


def profile() -> dict[str, str]:
    p = dict(DEMO_PROFILE)
    p["Age"] = str(age_on(parse_dob(p["DateOfBirth"]), dt.date.today()))
    p["DistrictName"] = DISTRICTS[p["District"]]
    return p


def check_application(v: dict[str, str], today: dt.date) -> dict[str, str]:
    errors = {}
    if v.get("AccountType") not in ACCOUNT_TYPES:
        errors["AccountType"] = "Select the account type."
    if not re.fullmatch(r"\d{9,18}", v.get("AccountNo", "")):
        errors["AccountNo"] = "Enter a valid account number (9 to 18 digits)."
    if not re.fullmatch(r"[A-Z]{4}0[A-Z0-9]{6}", v.get("IfscCode", "").upper()):
        errors["IfscCode"] = "Enter a valid IFSC code (for example SBIN0001234)."
    for name, text in (("DestituteStatus", "destitute status"), ("BplStatus", "BPL status"),
                       ("HouseOwned", "house ownership"), ("Remarried", "remarriage status"),
                       ("MajorSonAtHome", "whether a son or grandson above 20 years lives with you")):
        if v.get(name) not in YES_NO:
            errors[name] = f"Select {text}."
    dod = parse_dob(v.get("HusbandDeathDate", ""))
    if dod is None or dod > today:
        errors["HusbandDeathDate"] = "Select a valid date of the husband's death."
    if not re.fullmatch(r"[A-Za-z0-9/\-]{3,30}", v.get("DeathCertNo", "")):
        errors["DeathCertNo"] = "Enter the death certificate registration number."
    if not re.fullmatch(r"\d{1,7}", v.get("IncomeSelf", "")):
        errors["IncomeSelf"] = "Enter the applicant's monthly income in rupees (0 if none)."
    if not re.fullmatch(r"\d{1,7}", v.get("IncomeOther", "")):
        errors["IncomeOther"] = "Enter the other family members' monthly income in rupees (0 if none)."
    if v.get("PropertyType") not in PROPERTY_TYPES:
        errors["PropertyType"] = "Select the property type."
    if not re.fullmatch(r"\d{1,9}", v.get("PropertyValue", "")):
        errors["PropertyValue"] = "Enter the estimated property value in rupees (0 if none)."
    return errors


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
        return page(request, "rev202_apply.html", data, p=profile(), v=data["app"], errors={}, can=data["can"],
                    account_types=ACCOUNT_TYPES, property_types=PROPERTY_TYPES, yes_no=YES_NO)

    @api.post(BASE + "/apply", include_in_schema=False)
    async def apply_post(request: Request):
        data = state(request)
        if not data["can"]:
            return redirect(BASE + "/can", data)
        form = await request.form()
        values = {k: str(form.get(k, "")).strip() for k in FIELDS}
        errors = check_application(values, dt.date.today())
        if errors:
            values["AccountNo"] = ""  # never sent back to the browser
            data["app"] = values
            return page(request, "rev202_apply.html", data, p=profile(), v=values, errors=errors, can=data["can"],
                        account_types=ACCOUNT_TYPES, property_types=PROPERTY_TYPES, yes_no=YES_NO)
        data["app"] = {**values, "AccountNo": "", "IfscCode": ""}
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
        for name, label, limit in DOCUMENTS:
            upload = form.get(name)
            content = await upload.read() if hasattr(upload, "read") else b""
            types = PHOTO_TYPES if name == "Photo" else DOC_TYPES
            kb = limit // 1000
            if not content:
                errors[name] = f"Attach {label}."
            elif upload.content_type not in types or len(content) > limit:
                errors[name] = f"Wrong file for {label}. Use {'JPG or PNG' if name == 'Photo' else 'PDF, JPG or PNG'} up to {kb} KB."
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
        data.clear()  # nothing is kept after the acknowledgement except the number to show
        data.update({"ref": ref, "_sid": sid, "_seen": time.time(), "can": None, "app": {}, "docs": False})
        return redirect(BASE + "/done", data)

    @api.get(BASE + "/done", include_in_schema=False)
    def done(request: Request):
        data = state(request)
        if not data.get("ref"):
            return redirect(BASE + "/can", data)
        return page(request, "rev202_done.html", data, ref=data["ref"], applicant=DEMO_PROFILE["ApplicantName"])

    return api
