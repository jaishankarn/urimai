import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app.agent_pack.loader import AGENT_DIR, load_agent
from app.api import agent as agent_api
from app.api import chat, content, eligibility, forms, voice, widget
from app.brain.conversation import Tools
from app.brain.speakable import Speakable
from app.chat.answer import Matcher, load_topics
from app.forms.loader import load_forms
from app.handoff.store import Store
from app.knowledge_search.embedder import Embedder
from app.knowledge_search.monitor import DatabaseMonitor
from app.portal.claims import router as claims_router
from app.portal.rev202 import router as rev202_router
from app.portal.routes import router as portal_router
from app.portal.routes import static_files as portal_static
from app.scheme_library.loader import load_schemes
from app.understand.rules import understand
from app.voice.base import Voice, ai_provider, local_mode, voice_ready
from app.voice.limit import PaidCalls
from app.voice.local import LocalJourney, LocalVoice
from app.voice.sarvam import configured_key
from app.voice.widget_sarvam import SarvamVoice

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"
WIDGET_DIR = Path(__file__).resolve().parent.parent / "widget_dist"
CONTENT_DIR = Path(__file__).resolve().parent / "content"
# The Docker build puts the model here. For local development: python scripts/fetch_model.py model
MODEL_DIR = Path(os.environ.get("MODEL_DIR") or Path(__file__).resolve().parent.parent / "model")
LOAD_MODEL = object()  # "load it from MODEL_DIR"; tests pass their own embedder, or None for no search


class WidgetFiles(StaticFiles):
    """The widget script: short cache during the hackathon, so fixes reach pages quickly."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "public, max-age=300"
        return response


def create_app(static_dir: Path = STATIC_DIR, content_dir: Path = CONTENT_DIR, widget_dir: Path = WIDGET_DIR,
               widget_voice: Voice | None = None, store: Store | None = None,
               portal_test_hooks: bool = False, embedder=LOAD_MODEL, agent_dir: Path = AGENT_DIR) -> FastAPI:
    agent = load_agent(agent_dir)
    schemes = load_schemes(agent_dir)
    agent.check({s.id for s in schemes})
    if embedder is LOAD_MODEL:
        embedder = Embedder.load(MODEL_DIR)
    registry = load_forms(content_dir, {s.id for s in schemes})
    database = DatabaseMonitor(os.environ.get("DATABASE_URL"), agent_dir / "knowledge",
                               [s.model_dump(mode="json") for s in schemes],
                               (lambda texts: embedder.encode(texts, "passage: ")) if embedder else None)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        database.start()
        yield
        database.stop()

    app = FastAPI(title="Urimai", lifespan=lifespan)

    @app.middleware("http")
    async def check_page_for_updates(request, call_next):
        response = await call_next(request)
        # The page names the current script and style files; those names change with every build, so only it needs checking.
        if response.headers.get("content-type", "").startswith("text/html"):
            response.headers["cache-control"] = "no-cache"
        return response

    @app.get("/api/health")
    def health():
        # Always 200: the app works without the database or a key, and says what is ready.
        return {"status": "ok", "sarvam_configured": configured_key() is not None, "database": database.ready,
                "semantic_search": embedder is not None, "data_version": database.data_version if database.ready else None,
                "ai": ai_provider(), "voice_ready": voice_ready()}

    app.include_router(eligibility.router(schemes))
    lines = content.load_lines(content_dir, agent_dir)
    app.include_router(content.router(lines, schemes, agent.scheme_order))
    speakable = Speakable(lines)
    # The questions and instructions the form-filling agent speaks are fixed text in the form maps.
    for form in registry.forms.values():
        for field in form.fields:
            for text in (field.ask, field.say, field.help):
                if text:
                    for lang in ("en", "ta"):
                        speakable.add(lang, [getattr(text, lang)])
    # Chosen once, for the website and the widget alike. Local mode never calls Sarvam.
    local = LocalVoice() if local_mode() else None
    journey = LocalJourney(local) if local else None
    paid = PaidCalls()
    app.include_router(voice.router(speakable, paid, journey))
    topics = load_topics(agent_dir)
    matcher = Matcher(topics, embedder) if embedder else None
    respond = chat.responder(schemes, lines, speakable, database, matcher)
    app.include_router(chat.router(respond))

    def search(lang, message, about):
        try:
            return respond(lang, message, about)
        except chat.SearchUnavailable:
            return None

    match = (lambda text: matcher.match(text, matcher.embed(text))[0]) if matcher else None

    def ai():
        """The AI that may be used now, or None. Each call counts towards the shared limit on paid calls."""
        client = journey
        if client is None:
            key = configured_key()
            client = voice.make_client(key) if key else None
        if client is None:
            return None

        def chat_json(system, user):
            if not paid.allow():
                raise RuntimeError("too many AI calls")
            return client.chat_json(system, user)

        return chat_json

    app.include_router(agent_api.router(Tools(agent, schemes, topics, lines, understand, search, match, ai), speakable))

    # Voice form widget, its handoff, and the practice portal.
    store = store or Store()
    widget_voice = widget_voice or local or SarvamVoice()
    app.include_router(forms.router(registry, store, lines, speakable, widget_voice, paid))
    app.include_router(widget.router(registry, store, widget_voice))
    app.add_middleware(widget.WidgetCors, origins={o for f in registry.forms.values() for o in f.site.origins if o != "self"})
    app.include_router(portal_router(test_hooks=portal_test_hooks))
    app.include_router(rev202_router())
    app.include_router(claims_router())
    app.mount("/portal/static", portal_static(), name="portal-static")
    if widget_dir.is_dir():
        app.mount("/widget", WidgetFiles(directory=widget_dir), name="widget")

    # Mounted last so /api, /portal and /widget win. Skipped when the frontend isn't built (local dev, tests).
    if static_dir.is_dir():
        app.mount("/", StaticFiles(directory=static_dir, html=True))

    return app


app = create_app()
