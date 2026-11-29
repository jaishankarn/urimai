"""Download the pinned embedding model and check it. Used by the Docker build and for local development.

    python scripts/fetch_model.py <folder>

A failed download leaves the folder without a model and still exits 0: the app must build and start without search.
"""
import hashlib
import sys
import time
import urllib.request
from pathlib import Path

BASE = "https://huggingface.co/intfloat/multilingual-e5-small/resolve/614241f622f53c4eeff9890bdc4f31cfecc418b3/"
FILES = {  # saved name: (path in the model repository, sha256)
    "tokenizer.json": ("tokenizer.json", "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39"),
    "model.onnx": ("onnx/model_qint8_avx512_vnni.onnx", "dd476dd0c2514e9b9be83aeb3853fac0763e0bdf4a71645407587d77c48a2d88"),
}
ATTEMPTS = 3


def fetch(folder: Path) -> bool:
    folder.mkdir(parents=True, exist_ok=True)
    for name, (remote, wanted) in FILES.items():
        for attempt in range(1, ATTEMPTS + 1):
            try:
                with urllib.request.urlopen(BASE + remote, timeout=120) as response:
                    data = response.read()
                if hashlib.sha256(data).hexdigest() != wanted:
                    raise ValueError("checksum does not match")
                (folder / name).write_bytes(data)
                break
            except Exception as error:
                print(f"{name}: attempt {attempt} failed ({error})", file=sys.stderr)
                time.sleep(2 * attempt)
        else:
            print("WARNING: no embedding model. The app will run without search.", file=sys.stderr)
            return False
    return True


if __name__ == "__main__":
    fetch(Path(sys.argv[1]))
