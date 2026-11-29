"""Finds and reads the agent's folder. There is one agent, loaded from one place."""
from pathlib import Path

import yaml

from app.contracts.agent import Agent

_BACKEND = Path(__file__).resolve().parents[2]
_AGENT = Path("agents") / "civic-services" / "benefits"
# In the repository agents/ is beside backend/; in the Docker image it is beside app/.
AGENT_DIR = next((base / _AGENT for base in (_BACKEND, _BACKEND.parent) if (base / _AGENT).is_dir()), _BACKEND / _AGENT)


def load_agent(agent_dir: Path = AGENT_DIR) -> Agent:
    """A missing or invalid file raises, as a broken rule file does."""
    data = yaml.safe_load((agent_dir / "agent.yaml").read_text(encoding="utf-8"))
    return Agent.model_validate({**data, "prompt": (agent_dir / "prompt.md").read_text(encoding="utf-8")})
