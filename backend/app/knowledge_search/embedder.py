"""Turn text into vectors with multilingual-e5-small, inside the app: no key and no network when running."""
import logging
import os
from pathlib import Path

import numpy as np

log = logging.getLogger("uvicorn.error")
MAX_TOKENS = 512


class Embedder:
    def __init__(self, session, tokenizer):
        self._session, self._tokenizer = session, tokenizer
        self._inputs = {i.name for i in session.get_inputs()}

    @classmethod
    def load(cls, model_dir: Path) -> "Embedder | None":
        """None when the model is missing or unreadable: the app then runs without search and says so."""
        model, tokenizer_file = model_dir / "model.onnx", model_dir / "tokenizer.json"
        if not model.is_file() or not tokenizer_file.is_file():
            return None
        # onnxruntime sends usage data to Microsoft unless this is set before it starts. People ask about their
        # lives here, so nothing about the app's use leaves it.
        os.environ["ORT_DISABLE_TELEMETRY"] = "1"
        try:
            import onnxruntime
            from tokenizers import Tokenizer

            tokenizer = Tokenizer.from_file(str(tokenizer_file))
            tokenizer.enable_truncation(MAX_TOKENS)
            return cls(onnxruntime.InferenceSession(str(model), providers=["CPUExecutionProvider"]), tokenizer)
        except Exception as error:
            log.warning("embedding model not usable (%s)", type(error).__name__)
            return None

    def encode(self, texts: list[str], prefix: str) -> np.ndarray:
        """One unit-length row per text. The model expects "query: " for questions and "passage: " for documents."""
        rows = []
        # ponytail: one text at a time needs no padding; batch them if there are ever thousands of passages.
        for text in texts:
            ids = np.array([self._tokenizer.encode(prefix + text).ids])
            feed = {"input_ids": ids, "attention_mask": np.ones_like(ids), "token_type_ids": np.zeros_like(ids)}
            hidden = self._session.run(None, {k: v for k, v in feed.items() if k in self._inputs})[0][0]
            mean = hidden.mean(axis=0)
            rows.append(mean / np.linalg.norm(mean))
        return np.array(rows, dtype=np.float32)
