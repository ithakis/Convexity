"""What companies say they do: 92,000 descriptions, searchable on this
computer. It is how the search agent (agent.py) finds a company by its
business when nobody knows its name.

The text is FinanceDatabase's (MIT, github.com/JerBouma/FinanceDatabase),
downloaded once at a commit and SHA-256 pinned here, and kept as a SQLite
full-text index beside the symbol pack. Descriptions age slowly and the agent
checks every company against live figures, so a new pin is only worth it once
in a while: change `_COMMIT` and `_SHA256` together.
"""

import bz2
import csv
import hashlib
import io
import os
import re
import sqlite3
import sys
import threading
import urllib.request
from contextlib import closing
from pathlib import Path

from convexity import paths
from convexity import symbol_db as sdb

_COMMIT = "fc680c471a845f143a2db3a2d1bc1e6dd2027f0c"
_URL = (
    f"https://raw.githubusercontent.com/JerBouma/FinanceDatabase/{_COMMIT}/compression/equities.bz2"
)
_SHA256 = "dcdfc02239ade644f4632ee48f037c2d38d7a4a1d1c39913edc204ae1f4db900"
_MAX_BYTES = 40 * 1024 * 1024
_LOCK = threading.Lock()


def _path() -> Path:
    return paths.reference_dir() / f"descriptions-{_SHA256[:8]}.sqlite"


def installed() -> bool:
    return _path().exists()


def ensure() -> bool:
    """Download and index the descriptions if they are missing (about ten
    seconds, once). False when that failed; the next search tries again."""
    with _LOCK:
        if installed():
            return True
        try:
            req = urllib.request.Request(_URL, headers={"User-Agent": "convexity"})
            with urllib.request.urlopen(req, timeout=30) as r:
                blob = r.read(_MAX_BYTES + 1)
            if hashlib.sha256(blob).hexdigest() != _SHA256:
                raise ValueError("checksum mismatch, file discarded")
            n = build(csv.DictReader(io.StringIO(bz2.decompress(blob).decode("utf-8"))))
        except Exception as e:
            print(f"[company_text] not installed: {type(e).__name__}: {e}", flush=True)
            return False
        print(f"[company_text] installed {n} company descriptions", flush=True)
        return True


def build(rows) -> int:
    """Index `rows` (symbol, name, summary, delisted) and swap the file in."""
    csv.field_size_limit(min(sys.maxsize, 2**31 - 1))
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    tmp.unlink(missing_ok=True)
    try:
        with closing(sqlite3.connect(tmp)) as con:
            con.execute(
                "CREATE VIRTUAL TABLE d USING fts5(symbol UNINDEXED, name, summary, tokenize='porter unicode61')"
            )
            con.executemany(
                "INSERT INTO d VALUES (?,?,?)",
                (
                    (r["symbol"], r["name"], r["summary"])
                    for r in rows
                    if r.get("summary") and str(r.get("delisted")).lower() != "true"
                ),
            )
            con.commit()
            n = con.execute("SELECT count(*) FROM d").fetchone()[0]
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
    return n


def find(phrases: list[str], limit: int = 25) -> list[tuple[sdb.Hit, str]]:
    """Companies whose description matches, best first, each with the passage
    that matched. A phrase needs all its words; one that matches more phrases
    ranks higher. One row per company, and only companies in the symbol pack."""
    if not installed():
        return []
    score: dict[int, float] = {}
    best: dict[int, tuple[sdb.Hit, str]] = {}
    with closing(sqlite3.connect(_path().as_uri() + "?mode=ro", uri=True)) as con:
        for phrase in phrases[:6]:
            words = re.findall(r"\w+", phrase.lower())[:8]
            if not words:
                continue
            seen: set[int] = set()
            for symbol, passage in con.execute(
                "SELECT symbol, snippet(d, 2, '', '', ' … ', 28) FROM d WHERE d MATCH ? ORDER BY rank LIMIT 150",
                (" AND ".join(f'"{w}"' for w in words),),
            ):
                h = sdb.get(symbol)
                if h is None or h.type != "stock" or h.group in seen:
                    continue
                seen.add(h.group)
                score[h.group] = score.get(h.group, 0.0) + 1 / (20 + len(seen))
                best.setdefault(h.group, (sdb.home(h.group) or h, passage))
    return [best[g] for g in sorted(score, key=lambda g: -score[g])[:limit]]
