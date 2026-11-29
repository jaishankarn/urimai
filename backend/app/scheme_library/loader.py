from pathlib import Path

import yaml

from app.agent_pack.loader import AGENT_DIR, load_agent
from app.contracts.scheme import Scheme


def load_schemes(agent_dir: Path = AGENT_DIR) -> list[Scheme]:
    """Read every rule file. An invalid file raises, so a broken rule never reaches a person."""
    order = load_agent(agent_dir).scheme_order
    schemes = [Scheme.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))
               for path in sorted(agent_dir.glob("schemes/*/scheme.yaml"))]
    return sorted(schemes, key=lambda s: (order.index(s.id) if s.id in order else len(order), s.id))
