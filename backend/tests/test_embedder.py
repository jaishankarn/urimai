import os
from pathlib import Path

import numpy as np
import pytest

from app.knowledge_search.embedder import Embedder

MODEL_DIR = os.environ.get("MODEL_DIR")


def test_a_folder_without_a_model_loads_nothing(tmp_path):
    assert Embedder.load(tmp_path) is None


def test_broken_files_load_nothing(tmp_path):
    (tmp_path / "model.onnx").write_bytes(b"not a model")
    (tmp_path / "tokenizer.json").write_text("{}")
    assert Embedder.load(tmp_path) is None


@pytest.mark.skipif(not MODEL_DIR, reason="MODEL_DIR is not set")
def test_vectors_are_unit_length_and_cross_language():
    embedder = Embedder.load(Path(MODEL_DIR))
    widow, tamil, bus = embedder.encode(["widow pension", "விதவை ஓய்வூதியம்", "bus ticket fare"], "query: ")
    assert widow.shape == (384,) and np.isclose(np.linalg.norm(widow), 1, atol=1e-5)
    assert widow @ tamil > widow @ bus


def test_the_model_library_sends_no_telemetry(tmp_path, monkeypatch):
    """onnxruntime reports usage to Microsoft unless this is set before it is imported."""
    monkeypatch.delenv("ORT_DISABLE_TELEMETRY", raising=False)
    for name in ("model.onnx", "tokenizer.json"):
        (tmp_path / name).write_bytes(b"{}")
    Embedder.load(tmp_path)
    assert os.environ["ORT_DISABLE_TELEMETRY"] == "1"
