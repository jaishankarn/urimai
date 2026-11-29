"""Build the search passages from hand-picked documents in the local collection.

    python -m scripts.build_knowledge --tokenizer <tokenizer.json> [--preview <folder outside app/>]

Only documents listed in knowledge/sources.yaml in the agent's folder are used. A normal build refuses any entry nobody has
checked for personal data. --preview writes the same passages somewhere else so that a person can check them.
"""
import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Callable

import yaml

from app.knowledge_search.text import normalise

BACKEND = Path(__file__).resolve().parents[1]
SEARCH_DIR = BACKEND.parent / "agents" / "civic-services" / "benefits" / "knowledge"
KNOWLEDGE = BACKEND.parent / "data" / "knowledge"
PREFIX = "passage: "
LIMIT, OVERLAP, SHORTEST = 450, 50, 80
# Ten digits starting 6-9, not part of a longer number or amount. Punctuation after a number must not hide it.
MOBILE = re.compile(r"(?<!\d)(?<!\d[,./-])(?:\+?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)(?![,./-]\d)")
EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")


def chunk(text: str, count_tokens: Callable[[str], int], limit: int = LIMIT, overlap: int = OVERLAP) -> list[str]:
    """Split by the model's own token count (character counts are not safe for Tamil). Original spacing is kept."""
    def fits(start: int, end: int) -> bool:
        return count_tokens(PREFIX + text[start:end]) <= limit

    def pieces(start: int, end: int):
        if end - start <= 1 or fits(start, end):
            yield start, end
        else:  # one enormous "word": cut it in half until it fits
            middle = (start + end) // 2
            yield from pieces(start, middle)
            yield from pieces(middle, end)

    spans = [p for m in re.finditer(r"\S+", text) for p in pieces(m.start(), m.end())]
    chunks, first = [], 0
    while first < len(spans):
        low, high = first + 1, len(spans)  # binary search for the last span that still fits
        while low < high:
            middle = (low + high + 1) // 2
            if fits(spans[first][0], spans[middle - 1][1]):
                low = middle
            else:
                high = middle - 1
        chunks.append(text[spans[first][0]:spans[low - 1][1]])
        if low == len(spans):
            break
        again = low
        while again - 1 > first and count_tokens(text[spans[again - 1][0]:spans[low - 1][1]]) <= overlap:
            again -= 1
        first = again
    return chunks


def dedupe(items: list[dict]) -> list[dict]:
    """Merge passages with identical normalised text, keeping every source. Near-duplicates are left alone."""
    found: dict[str, dict] = {}
    for item in items:
        key = normalise(item["text"])
        if key not in found:
            found[key] = {"text": item["text"], "documents": list(item["documents"])}
        else:
            found[key]["documents"] += [d for d in item["documents"] if d not in found[key]["documents"]]
    return list(found.values())


def _front_matter(raw: str) -> tuple[dict, str]:
    front, body = raw[4:].split("\n---\n", 1)
    meta = {}
    for line in front.split("\n"):
        key, _, value = line.partition(": ")
        try:
            meta[key] = json.loads(value)
        except json.JSONDecodeError:
            meta[key] = value
    return meta, body


def load_selection(sources: Path, knowledge: Path, require_check: bool = True) -> list[dict]:
    selected = []
    for entry in yaml.safe_load(sources.read_text(encoding="utf-8")):
        path = (knowledge / entry["path"]).resolve()
        if not path.is_relative_to(knowledge.resolve()):
            raise ValueError(f"{entry['path']}: outside the collection")
        meta, body = _front_matter(path.read_text(encoding="utf-8"))
        if meta["source_type"] == "unofficial":
            raise ValueError(f"{entry['path']}: unofficial sources are never searched")
        if meta["extraction_quality"] != "ok":
            raise ValueError(f"{entry['path']}: not readable ({meta['extraction_quality']})")
        if require_check and not str(entry.get("checked_for_personal_data_by") or "").strip():
            raise ValueError(f"{entry['path']}: nobody has checked it for personal data")
        if "pages" in entry:
            parts = re.split(r"<!-- page (\d+) -->", body)
            first, last = entry["pages"]
            body = "\n\n".join(parts[i + 1] for i in range(1, len(parts) - 1, 2) if first <= int(parts[i]) <= last)
        body = re.sub(r"<!--.*?-->", "", body)
        # Parts a reviewer removed, such as published stories naming private people. `until` itself is kept.
        for part in entry.get("cut", []):
            start = body.find(part["from"])
            end = body.find(part["until"], start + len(part["from"])) if start >= 0 else -1
            if end < 0:
                raise ValueError(f"{entry['path']}: cut starting {part['from']!r} no longer matches")
            body = body[:start] + body[end:]
        if "drop_lines" in entry:
            body = "\n".join(line for line in body.split("\n") if not re.search(entry["drop_lines"], line))
        if "only_lines" in entry:
            body = "\n".join(line for line in body.split("\n") if re.search(entry["only_lines"], line))
        document = {"url": meta["source_url"], "title": entry.get("title") or meta["title"], "source_type": meta["source_type"],
                    "jurisdiction": meta["jurisdiction"], "source_date": entry.get("source_date") or meta.get("page_updated") or "",
                    "language": meta["language"]}
        selected.append({"text": body.strip(), "document": document, "entry": entry})
    return selected


def build(selected: list[dict], count_tokens: Callable[[str], int]) -> list[dict]:
    items = [{"text": piece, "documents": [item["document"]]}
             for item in selected for piece in chunk(item["text"], count_tokens) if len(piece) >= SHORTEST]
    return [{"id": number, **passage} for number, passage in enumerate(dedupe(items), 1)]


def personal_details(passages: list[dict]) -> list[tuple[str, str]]:
    """Mobile numbers and e-mail addresses for a person to look at. It cannot find names."""
    return sorted({(p["documents"][0]["url"], value) for p in passages
                   for pattern in (MOBILE, EMAIL) for value in pattern.findall(p["text"])})


def main() -> None:
    from tokenizers import Tokenizer

    parser = argparse.ArgumentParser()
    parser.add_argument("--tokenizer", type=Path, required=True)
    parser.add_argument("--knowledge", type=Path, default=KNOWLEDGE)
    parser.add_argument("--sources", type=Path, default=SEARCH_DIR / "sources.yaml")
    parser.add_argument("--preview", type=Path, help="write here for a person to check, without needing a checker")
    args = parser.parse_args()
    out = args.preview or SEARCH_DIR
    if args.preview and any(args.preview.resolve().is_relative_to(p) for p in (BACKEND / "app", SEARCH_DIR)):
        sys.exit("a preview must not be written inside the app")

    tokenizer = Tokenizer.from_file(str(args.tokenizer))
    tokenizer.no_truncation()
    count = lambda text: len(tokenizer.encode(text).ids)
    selected = load_selection(args.sources, args.knowledge, require_check=not args.preview)
    passages = build(selected, count)

    out.mkdir(parents=True, exist_ok=True)
    data = "".join(json.dumps(p, ensure_ascii=False) + "\n" for p in passages)
    (out / "passages.jsonl").write_text(data, encoding="utf-8")
    manifest = {"passages": len(passages), "documents": len(selected), "token_limit": LIMIT, "overlap": OVERLAP,
                "passages_sha256": hashlib.sha256(data.encode()).hexdigest(),
                "tokenizer_sha256": hashlib.sha256(args.tokenizer.read_bytes()).hexdigest()}
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8")
    if args.preview:
        review = ["# Check these for personal data before they are committed\n"]
        for item in selected:
            url = item["document"]["url"]
            mine = [p for p in passages if any(d["url"] == url for d in p["documents"])]
            review.append(f"\n## {item['document']['title']}\n\n- File: `{item['entry']['path']}`\n- Link: {url}\n- Why: {item['entry']['reason']}\n- Passages: {len(mine)}\n")
            review += [f"\n### Passage {p['id']}\n\n```text\n{p['text']}\n```\n" for p in mine]
        (out / "review.md").write_text("".join(review), encoding="utf-8")

    longest = max((count(PREFIX + p["text"]) for p in passages), default=0)
    print(f"{len(passages)} passages from {len(selected)} documents; longest {longest} tokens; {len(data.encode()) / 1000:.0f} kB; written to {out}")
    found = personal_details(passages)
    print(f"mobile numbers or e-mail addresses to look at: {len(found)}")
    for url, value in found:
        print(f"  {value}  in {url}")


if __name__ == "__main__":
    main()
