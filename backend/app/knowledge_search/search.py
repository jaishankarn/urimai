"""Find the official passages nearest to a question. It returns text with its source and never writes answers."""
import numpy as np


def vector_literal(vector: np.ndarray) -> str:
    return "[" + ",".join(f"{value:.7f}" for value in vector) + "]"


def nearest(conn, vector: np.ndarray, limit: int = 3) -> list[dict]:
    """Best first, by cosine similarity. A passage found in several documents names a state or national one first,
    then the newest."""
    # ponytail: compares every passage, which is exact; add a vector index if there are ever many thousands.
    wanted = vector_literal(vector)
    rows = conn.execute(
        "select 1 - (p.embedding <=> %s::vector), p.text, d.title, d.url, d.source_type, d.jurisdiction, "
        "nullif(d.source_date, '') from passage p join lateral ("
        "  select d.* from passage_source s join document d on d.id = s.document_id where s.passage_id = p.id "
        "  order by d.jurisdiction like 'district:%%', nullif(d.source_date, '') desc nulls last, d.url limit 1"
        ") d on true where p.embedding is not null order by p.embedding <=> %s::vector, p.id limit %s",
        (wanted, wanted, limit)).fetchall()
    names = ("score", "text", "title", "url", "source_type", "jurisdiction", "source_date")
    return [dict(zip(names, row)) for row in rows]
