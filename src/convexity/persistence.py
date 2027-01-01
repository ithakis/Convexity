"""JSON file CRUD for views, watchlists, weight presets, MPT runs, column views, and analytics cache."""

import contextlib
import json
import math
import os
import re
import tempfile
import threading
from datetime import UTC, datetime
from pathlib import Path

from convexity import paths
from convexity.helpers import _dedupe_rows_by_symbol, _json_default


def _atomic_write(path: Path, body: str) -> None:
    """Write via a temp file in the same directory + os.replace.

    Every state file here was a bare ``write_text``, and the readers catch
    ``JSONDecodeError`` and return ``{}`` — so a write interrupted midway makes
    EVERY SAVED PORTFOLIO SILENTLY DISAPPEAR rather than erroring. That was
    survivable while writes only ever happened right after an interactive
    build; a background refresh job writing views unattended, in a process
    whose quit path is ``os._exit(0)`` (server.shutdown_server), widens the
    window a lot. os.replace is atomic on the same filesystem, which is why
    the temp file must be created beside the target, not in /tmp.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(body)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise


# ----------------------------- File paths -----------------------------------

# All under <data>/state/ (src/convexity/paths.py) — never next to the code. The
_WATCHLISTS_FILE = paths.state_file("watchlists")
_VIEWS_FILE = paths.state_file("views")
_MPT_FILE = paths.state_file("mpt")
_COLUMN_VIEWS_FILE = paths.state_file("column_views")

# ----------------------------- Locks ----------------------------------------

_VIEWS_LOCK = threading.Lock()
_WATCHLISTS_LOCK = threading.Lock()
_MPT_LOCK = threading.Lock()
_COLUMN_VIEWS_LOCK = threading.Lock()

_CURRENT_KEY = "__current__"


# ----------------------------- Views ----------------------------------------


def _watchlists_path() -> Path:
    return Path(_WATCHLISTS_FILE)


def _views_path() -> Path:
    return Path(_VIEWS_FILE)


def _read_views_raw() -> dict:
    path = _views_path()
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}
        if not isinstance(data, dict):
            return {}
        return data
    return {}


def _write_views_raw(raw: dict) -> None:
    body = json.dumps(raw, default=_json_default, ensure_ascii=True, indent=2)
    _atomic_write(_views_path(), body + "\n")


def list_views() -> dict:
    with _VIEWS_LOCK:
        raw = _read_views_raw()
    views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
    out: dict[str, dict] = {}
    for name, entry in views_map.items():
        if not isinstance(entry, dict):
            continue
        rows = entry.get("rows") or []
        out[name] = {
            "entries": entry.get("entries") or "",
            "saved_at": entry.get("saved_at"),
            "prices_at": entry.get("prices_at"),
            # Counted the way load_view returns them, so a view saved with
            # repeated symbols before the dedupe doesn't report phantom rows.
            "row_count": len(_dedupe_rows_by_symbol(rows)) if isinstance(rows, list) else 0,
            "stale": bool(entry.get("stale")),
        }
        if isinstance(entry.get("whatif"), dict):
            # The tab bar shows a what-if only while its book is the one
            # showing (books.showing()); the origin draws its green markers.
            out[name]["whatif"] = {k: v for k, v in entry["whatif"].items() if k != "entry_ids"}
    return {"views": out, "last_view": raw.get("last_view")}


def load_view(name: str) -> dict:
    with _VIEWS_LOCK:
        raw = _read_views_raw()
    if not name:
        return {}
    views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
    entry = views_map.get(name)
    if not isinstance(entry, dict):
        return {}
    if isinstance(entry.get("rows"), list):
        # Heals views written before save_view deduped (e.g. a 20-row, 16-name
        # "Data Center Builders"): the table, analytics and the Excel export all
        # read rows through here. The file itself is fixed on the next save.
        entry = {
            **entry,
            "rows": [_drop_yahoo_beta(r) for r in _dedupe_rows_by_symbol(entry["rows"])],
        }
    return entry


def _drop_yahoo_beta(row):
    """A row saved before 1.29 carries Yahoo's ``info["beta"]`` as ``beta``;
    the app's own (capm.py) always comes with its ``beta_meta``. The old one
    is dropped on read so no surface can show it; the next save rewrites it."""
    if isinstance(row, dict) and "beta" in row and not row.get("beta_meta"):
        row = {k: v for k, v in row.items() if k != "beta"}
    return row


def _stale_book_rows(name: str, entries: str) -> bool:
    """A save for the book's mirror still on its way when another portfolio came
    up: its constituents aren't those of the portfolio showing."""
    if name != "__book__":
        return False
    from convexity import books, investments

    if not books.several():
        return False
    with books.pin(books.showing()):
        held = set(investments.book_symbols())
    return {e.strip() for e in re.split(r"[,\n]", entries or "") if e.strip()} != held


_VIEW_CARRY = ("weight_presets", "active_weight_preset", "analytics_cache", "whatif")


def save_view(name: str, entries: str, rows: list, *, set_last: bool = True) -> dict:
    clean_name = (name or "").strip() or _CURRENT_KEY
    if _stale_book_rows(clean_name, entries):
        print("[views] dropped the book's rows from before a switch")
        return {}
    payload = {
        "entries": str(entries or "").strip(),
        # One row per symbol. The client can hand us repeats (build()'s
        # streaming append racing a refresh job's row patches), and this is the
        # single write path for rows, so it is where they stop — a persisted
        # repeat re-breaks analytics on every later load.
        "rows": _dedupe_rows_by_symbol(rows),
        "saved_at": datetime.now(UTC).isoformat(),
        "stale": False,
    }
    with _VIEWS_LOCK:
        raw = _read_views_raw()
        views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
        prior = views_map.get(clean_name) if isinstance(views_map.get(clean_name), dict) else None
        if prior:
            payload["rows"] = _keep_good_rows(prior.get("rows"), payload["rows"])
            # Everything that isn't the rows: a refresh rewrites the rows only.
            # "whatif" (Phase 4) was once missing here, which would have turned a
            # what-if into a plain portfolio on its first refresh.
            for k in _VIEW_CARRY:
                if k in prior:
                    payload[k] = prior[k]
        views_map[clean_name] = payload
        raw["views"] = views_map
        if set_last:
            raw["last_view"] = clean_name
        _write_views_raw(raw)
    return payload


def is_whole(row) -> bool:
    """A row that was fetched: not a failed one, and not only its price."""
    return isinstance(row, dict) and not row.get("error") and not row.get("partial")


def _keep_good_rows(old, new: list) -> list:
    """A fetch Yahoo refused never erases what an earlier one got: the saved
    row stays. The fetch itself already hands back kept rows
    (fetcher._keep_last_good); this is the last gate before the file."""
    good = {r.get("symbol"): r for r in (old if isinstance(old, list) else []) if is_whole(r)}
    return [
        good.get(r.get("symbol"), r) if isinstance(r, dict) and not is_whole(r) else r for r in new
    ]


def update_view_prices(name: str, saved_at: str, rows: list) -> str | None:
    """New prices for a saved view's rows, and when they are from
    (``prices_at``). ``saved_at`` still says when the rows were fetched whole.
    None, and nothing written, when the view was saved again meanwhile: those
    rows are newer."""
    with _VIEWS_LOCK:
        raw = _read_views_raw()
        entry = (raw.get("views") or {}).get(name)
        if not isinstance(entry, dict) or entry.get("saved_at") != saved_at:
            return None
        entry["rows"] = _keep_good_rows(entry.get("rows"), rows)
        entry["prices_at"] = datetime.now(UTC).isoformat()
        _write_views_raw(raw)
        return entry["prices_at"]


def last_saved_rows(symbols) -> dict[str, tuple[dict, str]]:
    """{SYMBOL: its most recently saved good row in any portfolio, with that
    view's ``saved_at``}. Read only when Yahoo withholds something
    (fetcher._carry_fundamentals, _keep_last_good): the file is MBs."""
    want = {str(s).upper() for s in symbols if s}
    if not want:
        return {}
    with _VIEWS_LOCK:
        raw = _read_views_raw()
    views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
    best: dict[str, tuple[dict, str]] = {}
    for view in views_map.values():
        if not isinstance(view, dict):
            continue
        at = str(view.get("saved_at") or "")
        for row in view.get("rows") or []:
            sym = str(row.get("symbol") or "").upper() if is_whole(row) else ""
            if sym in want and (sym not in best or at > best[sym][1]):
                best[sym] = (row, at)
    return best


def last_saved_row(symbol: str) -> tuple[dict, str] | None:
    return last_saved_rows([symbol]).get((symbol or "").upper())


def mark_view_stale(name: str, entries: str) -> bool:
    clean_name = (name or "").strip()
    if not clean_name:
        return False
    with _VIEWS_LOCK:
        raw = _read_views_raw()
        views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
        entry = views_map.get(clean_name)
        if not isinstance(entry, dict):
            return False
        entry["entries"] = str(entries or "").strip()
        entry["stale"] = True
        views_map[clean_name] = entry
        raw["views"] = views_map
        _write_views_raw(raw)
    return True


def set_last_view(name: str) -> None:
    clean_name = (name or "").strip()
    # A tab exists as soon as its constituents are saved (a watchlist), before
    # its first refresh writes a view — remember that one too, or a reload
    # reopens an empty "Untitled N" instead of the user's tab. Read before
    # taking _VIEWS_LOCK so the two locks are never held together.
    watchlists = load_watchlists() if clean_name else {}
    with _VIEWS_LOCK:
        raw = _read_views_raw()
        if clean_name:
            views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
            if clean_name not in views_map and clean_name not in watchlists:
                return
        raw["last_view"] = clean_name or None
        _write_views_raw(raw)


def rename_view(old: str, new: str) -> bool:
    old_clean = (old or "").strip()
    new_clean = (new or "").strip()
    if not old_clean or not new_clean or old_clean == new_clean:
        return False
    with _VIEWS_LOCK:
        raw = _read_views_raw()
        views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
        if old_clean not in views_map:
            return False
        if new_clean in views_map:
            raise ValueError(f"view '{new_clean}' already exists")
        views_map[new_clean] = views_map.pop(old_clean)
        raw["views"] = views_map
        if raw.get("last_view") == old_clean:
            raw["last_view"] = new_clean
        _write_views_raw(raw)
    with _MPT_LOCK:
        raw_m = _read_mpt_raw()
        runs_map = raw_m.get("runs") if isinstance(raw_m.get("runs"), dict) else {}
        if old_clean in runs_map:
            runs_map[new_clean] = runs_map.pop(old_clean)
            raw_m["runs"] = runs_map
            _write_mpt_raw(raw_m)
    return True


def delete_view(name: str) -> None:
    clean_name = (name or "").strip()
    with _VIEWS_LOCK:
        raw = _read_views_raw()
        views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
        views_map.pop(clean_name, None)
        raw["views"] = views_map
        if raw.get("last_view") == clean_name:
            raw["last_view"] = None
        _write_views_raw(raw)
    with _MPT_LOCK:
        raw_m = _read_mpt_raw()
        runs_map = raw_m.get("runs") if isinstance(raw_m.get("runs"), dict) else {}
        if clean_name in runs_map:
            runs_map.pop(clean_name, None)
            raw_m["runs"] = runs_map
            _write_mpt_raw(raw_m)


# ----------------------------- Weight presets (per-portfolio) ----------------


def _normalize_preset_weights(weights_in) -> dict[str, float]:
    out: dict[str, float] = {}
    if not isinstance(weights_in, dict):
        return out
    for sym, w in weights_in.items():
        try:
            out[str(sym).strip().upper()] = float(w)
        except (TypeError, ValueError):
            continue
    return out


def list_weight_presets(view_name: str) -> dict:
    entry = load_view(view_name) or {}
    presets = entry.get("weight_presets")
    if not isinstance(presets, list):
        presets = []
    return {"presets": presets, "active": entry.get("active_weight_preset")}


# A preset's provenance (Phase 4): the optimizer plug in the Weight Center saves
# a set with where it came from. Allow-listed key by key, because the block is
# shown back to the owner and kept for good: only these keys, these types, these
# sizes. Anything else is dropped, never stored.
_SOURCE_RULES = ("same_risk", "min_cvar", "selected")
_SOURCE_PARAMS = ("lookback", "alpha", "rf", "fully_invested", "cov_model", "haircut", "budget",
                  "rebalance", "tc_bps", "display_ccy")  # fmt: skip
_SOURCE_POINT = ("ret", "ret_net", "cvar30", "vol", "mdd")


def _finite(v) -> float | None:
    if isinstance(v, bool) or not isinstance(v, int | float):
        return None
    return float(v) if math.isfinite(v) else None


def _short_text(v, most: int) -> str | None:
    return v[:most] if isinstance(v, str) and v.isprintable() else None


def clean_preset_source(src) -> dict | None:
    """The allow-listed provenance block of a weight preset, or None."""
    if not isinstance(src, dict) or src.get("kind") != "optimizer":
        return None
    out: dict = {"kind": "optimizer"}
    if src.get("rule") in _SOURCE_RULES:
        out["rule"] = src["rule"]
    for k in ("index", "n_points"):
        v = src.get(k)
        if isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= 100_000:
            out[k] = v
    if (rid := _short_text(src.get("run_id"), 64)) and re.fullmatch(r"[\w.:-]+", rid):
        out["run_id"] = rid
    if isinstance(src.get("params"), dict):
        prm = {}
        for k in _SOURCE_PARAMS:
            v = src["params"].get(k)
            if isinstance(v, bool):
                prm[k] = v
            elif (f := _finite(v)) is not None:
                prm[k] = f
            elif (t := _short_text(v, 16)) is not None:
                prm[k] = t
        out["params"] = prm
    for blk, keys in (("point", _SOURCE_POINT), ("current", _SOURCE_POINT)):
        if isinstance(src.get(blk), dict):
            out[blk] = {k: f for k in keys if (f := _finite(src[blk].get(k))) is not None}
    if isinstance(src.get("held_out"), list):
        held = []
        for x in src["held_out"][:200]:
            sym = _short_text(x.get("symbol"), 32) if isinstance(x, dict) else None
            w = _finite(x.get("weight")) if isinstance(x, dict) else None
            if sym and w is not None and 0.0 <= w <= 1.0:
                held.append({"symbol": sym.strip().upper(), "weight": w})
        out["held_out"] = held
    if isinstance(src.get("warnings"), list):
        out["warnings"] = [t for x in src["warnings"][:5] if (t := _short_text(x, 200))]
    if at := _short_text(src.get("computed_at"), 40):
        out["computed_at"] = at
    return out


def _same_weights(a: dict, b) -> bool:
    if not isinstance(b, dict):
        return False
    b = _normalize_preset_weights(b)
    keys = {k for k, v in a.items() if v} | {k for k, v in b.items() if v}
    return all(abs(a.get(k, 0.0) - b.get(k, 0.0)) < 1e-9 for k in keys)


def upsert_weight_preset(
    view_name: str,
    preset_name: str,
    weights: dict,
    *,
    rename_from: str | None = None,
    set_active: bool = True,
    source: dict | None = None,
) -> dict:
    """Save a preset. ``source`` (the optimizer's provenance) is allow-listed;
    a save without one keeps the old preset's only when the weights are the
    same (a rename): weights edited by hand are the owner's, not the run's."""
    clean_view = (view_name or "").strip()
    clean_name = (preset_name or "").strip()
    if not clean_view:
        raise ValueError("view name required")
    if not clean_name:
        raise ValueError("preset name required")
    payload = {
        "name": clean_name,
        "weights": _normalize_preset_weights(weights),
        "saved_at": datetime.now(UTC).isoformat(),
    }
    if (src := clean_preset_source(source)) is not None:
        payload["source"] = src
    with _VIEWS_LOCK:
        raw = _read_views_raw()
        views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
        entry = views_map.get(clean_view)
        if not isinstance(entry, dict):
            raise ValueError(f"view '{clean_view}' not found")
        presets = entry.get("weight_presets")
        if not isinstance(presets, list):
            presets = []
        replaced = False
        for i, p in enumerate(presets):
            if not isinstance(p, dict):
                continue
            pname = (p.get("name") or "").strip()
            if pname == (rename_from.strip() if rename_from else clean_name):
                if ("source" not in payload and isinstance(p.get("source"), dict)
                        and _same_weights(payload["weights"], p.get("weights"))):  # fmt: skip
                    payload["source"] = p["source"]
                presets[i] = payload
                replaced = True
                break
        if not replaced:
            presets.append(payload)
        entry["weight_presets"] = presets
        if set_active:
            entry["active_weight_preset"] = clean_name
        views_map[clean_view] = entry
        raw["views"] = views_map
        _write_views_raw(raw)
    return {"presets": presets, "active": entry.get("active_weight_preset")}


def delete_weight_preset(view_name: str, preset_name: str) -> dict:
    clean_view = (view_name or "").strip()
    clean_name = (preset_name or "").strip()
    if not clean_view or not clean_name:
        return list_weight_presets(clean_view)
    with _VIEWS_LOCK:
        raw = _read_views_raw()
        views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
        entry = views_map.get(clean_view)
        if not isinstance(entry, dict):
            return {"presets": [], "active": None}
        presets = [
            p
            for p in (entry.get("weight_presets") or [])
            if isinstance(p, dict) and (p.get("name") or "").strip() != clean_name
        ]
        entry["weight_presets"] = presets
        if (entry.get("active_weight_preset") or "").strip() == clean_name:
            entry["active_weight_preset"] = None
        views_map[clean_view] = entry
        raw["views"] = views_map
        _write_views_raw(raw)
    return {"presets": presets, "active": entry.get("active_weight_preset")}


def set_active_weight_preset(view_name: str, preset_name: str | None) -> dict:
    clean_view = (view_name or "").strip()
    if not clean_view:
        return {"presets": [], "active": None}
    clean_name = (preset_name or "").strip() or None
    with _VIEWS_LOCK:
        raw = _read_views_raw()
        views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
        entry = views_map.get(clean_view)
        if not isinstance(entry, dict):
            return {"presets": [], "active": None}
        entry["active_weight_preset"] = clean_name
        views_map[clean_view] = entry
        raw["views"] = views_map
        _write_views_raw(raw)
    return list_weight_presets(clean_view)


# ----------------------------- What-if portfolios (Phase 4) -----------------
#
# A what-if is a normal portfolio (watchlist + view + presets) whose view
# carries a ``whatif`` block: {book_id, copied_at, rev, ccy, origin {sym: w},
# entry_ids}. ``origin`` is frozen at the copy (the green markers); the line,
# the stats, the weight differences and the rebalance read the LIVE book.
# ``entry_ids`` (the ledger's ids at the copy) lets the page say what changed
# since, without keeping a copy of the book. whatif.py writes and reads it.


def clean_whatif(block) -> dict | None:
    """The what-if block as stored, or None when it isn't one."""
    if not isinstance(block, dict) or not isinstance(block.get("book_id"), str):
        return None
    origin = {}
    for sym, w in (
        (block.get("origin") or {}).items() if isinstance(block.get("origin"), dict) else ()
    ):
        if isinstance(sym, str) and (f := _finite(w)) is not None and f >= 0:
            origin[sym.strip().upper()] = f
    ids = block.get("entry_ids")
    return {
        "book_id": block["book_id"][:32],
        "copied_at": _short_text(block.get("copied_at"), 40),
        "rev": block.get("rev") if isinstance(block.get("rev"), int) else None,
        "ccy": _short_text(block.get("ccy"), 8),
        "origin": origin,
        "entry_ids": [x[:64] for x in ids if isinstance(x, str)][:20_000]
        if isinstance(ids, list)
        else [],
    }


def create_whatif_view(
    name: str, entries: str, rows: list, block: dict, preset_name: str, *, stale: bool = False
) -> dict:
    """The what-if's view, its active preset (the book's weights at the copy)
    and its block in ONE write of views.json; the watchlist goes first and is
    taken back if this write fails. Refuses a name already in use."""
    clean_name = (name or "").strip()
    clean = clean_whatif(block)
    if not clean_name or clean is None:
        raise ValueError("a what-if needs a name and a book")
    if clean_name in load_watchlists() or clean_name in (list_views().get("views") or {}):
        raise ValueError(f"portfolio '{clean_name}' already exists")
    watchlists, _ = upsert_watchlist(clean_name, entries)
    now = datetime.now(UTC).isoformat()
    payload = {
        "entries": str(entries or "").strip(),
        "rows": _dedupe_rows_by_symbol(rows or []),
        "saved_at": now,
        "stale": bool(stale),
        "weight_presets": [
            {"name": preset_name, "weights": dict(clean["origin"]), "saved_at": now}
        ],
        "active_weight_preset": preset_name,
        "whatif": clean,
    }
    try:
        with _VIEWS_LOCK:
            raw = _read_views_raw()
            views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
            if clean_name in views_map:
                raise ValueError(f"portfolio '{clean_name}' already exists")
            views_map[clean_name] = payload
            raw["views"] = views_map
            raw["last_view"] = clean_name
            _write_views_raw(raw)
    except BaseException:
        watchlists.pop(clean_name, None)
        save_watchlists(watchlists)
        raise
    return payload


def detach_whatifs(book_id: str) -> list[str]:
    """A deleted My Investments portfolio's what-ifs become plain portfolios:
    the block goes, the portfolio, its presets and runs stay (owner's call,
    Phase 4: detach, never delete). Returns their names."""
    names = []
    with _VIEWS_LOCK:
        raw = _read_views_raw()
        views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
        for name, entry in views_map.items():
            blk = entry.get("whatif") if isinstance(entry, dict) else None
            if isinstance(blk, dict) and blk.get("book_id") == book_id:
                entry.pop("whatif", None)
                names.append(name)
        if names:
            raw["views"] = views_map
            _write_views_raw(raw)
    return names


# ----------------------------- Analytics cache (per-portfolio) --------------

_ANALYTICS_CACHE_MAX_PER_VIEW = 8


def get_analytics_cache(view_name: str) -> dict:
    entry = load_view(view_name) or {}
    cache = entry.get("analytics_cache")
    return cache if isinstance(cache, dict) else {}


def upsert_analytics_cache(view_name: str, key: str, payload: dict) -> dict:
    clean_view = (view_name or "").strip()
    clean_key = (key or "").strip()
    if not clean_view or not clean_key:
        return {}
    record = {
        "saved_at": datetime.now(UTC).isoformat(),
        "payload": payload if isinstance(payload, dict) else {},
    }
    with _VIEWS_LOCK:
        raw = _read_views_raw()
        views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
        entry = views_map.get(clean_view)
        if not isinstance(entry, dict):
            return {}
        cache = entry.get("analytics_cache")
        if not isinstance(cache, dict):
            cache = {}
        cache[clean_key] = record
        if len(cache) > _ANALYTICS_CACHE_MAX_PER_VIEW:
            items = sorted(
                cache.items(),
                key=lambda kv: kv[1].get("saved_at", "") if isinstance(kv[1], dict) else "",
            )
            for old_key, _ in items[: len(cache) - _ANALYTICS_CACHE_MAX_PER_VIEW]:
                cache.pop(old_key, None)
        entry["analytics_cache"] = cache
        views_map[clean_view] = entry
        raw["views"] = views_map
        _write_views_raw(raw)
    return cache


def clear_analytics_cache(view_name: str) -> None:
    clean_view = (view_name or "").strip()
    if not clean_view:
        return
    with _VIEWS_LOCK:
        raw = _read_views_raw()
        views_map = raw.get("views") if isinstance(raw.get("views"), dict) else {}
        entry = views_map.get(clean_view)
        if not isinstance(entry, dict):
            return
        if "analytics_cache" in entry:
            entry["analytics_cache"] = {}
            views_map[clean_view] = entry
            raw["views"] = views_map
            _write_views_raw(raw)


# ----------------------------- Watchlists -----------------------------------


def load_watchlists() -> dict[str, str]:
    watchlists_path = _watchlists_path()
    with _WATCHLISTS_LOCK:
        if not watchlists_path.exists():
            return {}
        try:
            raw = json.loads(watchlists_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}
    if not isinstance(raw, dict):
        return {}
    watchlists: dict[str, str] = {}
    for name, entries in raw.items():
        clean_name = str(name).strip()
        clean_entries = str(entries).strip()
        if clean_name and clean_entries:
            watchlists[clean_name] = clean_entries
    return watchlists


def save_watchlists(watchlists: dict[str, str]) -> dict[str, str]:
    watchlists_path = _watchlists_path()
    cleaned: dict[str, str] = {}
    for name, entries in watchlists.items():
        clean_name = str(name).strip()
        clean_entries = str(entries).strip()
        if clean_name and clean_entries:
            cleaned[clean_name] = clean_entries
    payload = json.dumps(cleaned, ensure_ascii=True, indent=2, sort_keys=True)
    with _WATCHLISTS_LOCK:
        _atomic_write(watchlists_path, payload + "\n")
    return cleaned


def upsert_watchlist(name: str, entries: str) -> tuple[dict[str, str], bool]:
    clean_name = name.strip()
    clean_entries = entries.strip()
    if not clean_name:
        raise ValueError("watchlist name required")
    if not clean_entries:
        raise ValueError("watchlist entries required")
    watchlists = load_watchlists()
    prior = watchlists.get(clean_name)
    entries_changed = (prior is None) or (prior != clean_entries)
    watchlists[clean_name] = clean_entries
    saved = save_watchlists(watchlists)
    if entries_changed:
        mark_view_stale(clean_name, clean_entries)
    return saved, entries_changed


def rename_watchlist(old: str, new: str) -> dict[str, str]:
    old_clean = (old or "").strip()
    new_clean = (new or "").strip()
    if not old_clean or not new_clean:
        raise ValueError("watchlist name required")
    if old_clean == new_clean:
        return load_watchlists()
    watchlists = load_watchlists()
    if old_clean not in watchlists:
        raise ValueError(f"watchlist '{old_clean}' not found")
    if new_clean in watchlists:
        raise ValueError(f"watchlist '{new_clean}' already exists")
    watchlists[new_clean] = watchlists.pop(old_clean)
    return save_watchlists(watchlists)


def delete_watchlist(name: str) -> dict[str, str]:
    clean_name = name.strip()
    watchlists = load_watchlists()
    watchlists.pop(clean_name, None)
    saved = save_watchlists(watchlists)
    if clean_name:
        delete_view(clean_name)
    return saved


# ----------------------------- MPT runs -------------------------------------


def _read_mpt_raw() -> dict:
    path = Path(_MPT_FILE)
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def _write_mpt_raw(raw: dict) -> None:
    body = json.dumps(raw, default=_json_default, ensure_ascii=True, indent=2)
    _atomic_write(Path(_MPT_FILE), body + "\n")


_MPT_MAX_RUNS = 3  # per-portfolio run history depth (user request)


def _as_run_list(val) -> list[dict]:
    """Normalize the on-disk per-view value to a newest-first list of run dicts.

    Tolerates stray non-dict entries.
    """
    if isinstance(val, list):
        return [r for r in val if isinstance(r, dict)]
    return []


def get_mpt_runs(view_name: str) -> list[dict]:
    """The portfolio's saved Optimize runs, newest-first (≤ ``_MPT_MAX_RUNS``)."""
    with _MPT_LOCK:
        raw = _read_mpt_raw()
    return _as_run_list((raw.get("runs") or {}).get((view_name or "").strip()))


def save_mpt_run(view_name: str, run: dict) -> dict:
    """Push ``run`` onto the portfolio's history (newest-first, capped at 3).

    If the incoming run's ``params`` match the current newest entry's, the newest
    is *replaced* rather than duplicated (so re-running an identical config doesn't
    fill the list with near-copies). Overflow beyond ``_MPT_MAX_RUNS`` is dropped.
    """
    clean_view = (view_name or "").strip()
    if not clean_view:
        raise ValueError("view name required")
    rid = run.get("id") or ("run_" + datetime.now(UTC).strftime("%Y%m%dT%H%M%S%f"))
    payload = {**run, "id": rid, "saved_at": datetime.now(UTC).isoformat()}
    with _MPT_LOCK:
        raw = _read_mpt_raw()
        runs_map = raw.get("runs") if isinstance(raw.get("runs"), dict) else {}
        history = _as_run_list(runs_map.get(clean_view))
        new_params = run.get("params")
        if history and new_params and history[0].get("params") == new_params:
            history[0] = payload  # dedupe identical params → replace newest
        else:
            history.insert(0, payload)
        runs_map[clean_view] = history[:_MPT_MAX_RUNS]
        raw["runs"] = runs_map
        _write_mpt_raw(raw)
    return payload


# ----------------------------- Column views (Pass D) ------------------------

_BUILTIN_COLUMN_VIEW_NAMES = {"Default", "Fundamentals", "Momentum", "Manager"}
# Valid per-column color-coding ("heat") modes. Persisted per view (both
# built-in overrides and custom views carry their own map) so, e.g.,
# EV/EBITDA can be quantile-colored in Fundamentals but min-max elsewhere.
# "percentile" (removed in 1.7.0) is rewritten to "quantile" by _sanitize_heat.
_HEAT_MODES = {"off", "on", "quantile", "2c", "minmax"}


def _normalize_builtin_column_view_name(name: str) -> str:
    return (name or "Default").strip() or "Default"


def _sanitize_heat(heat) -> dict:
    """Keep only {column_key: valid_mode} pairs — defends the render path
    against a malformed payload writing a nonsense color mode."""
    if not isinstance(heat, dict):
        return {}
    out: dict[str, str] = {}
    for key, mode in heat.items():
        if mode == "percentile":
            mode = "quantile"
        if isinstance(key, str) and isinstance(mode, str) and mode in _HEAT_MODES:
            out[key] = mode
    return out


def _column_views_path() -> Path:
    return Path(_COLUMN_VIEWS_FILE)


# A built-in preset's earlier factory column lists. An override whose columns
# equal one of them changed nothing but heat (or was saved without a real
# edit), yet froze the list: a column added to the preset later never showed.
# Read as "factory" so the current list applies; heat overrides are kept.
_RETIRED_FACTORY_COLUMNS: dict[str, list[list[str]]] = {
    "Fundamentals": [[
        "symbol", "price", "market_cap", "sector", "industry", "ps_ratio", "pe_ratio",
        "forward_pe", "peg", "ev_revenue", "ev_ebitda", "operating_margin", "debt_equity",
        "current_ratio", "dividend_yield", "earnings_surprise", "rec_trend_fh", "insider_mspr",
    ]],  # before 1.29 (Beta, Model 12M, Model μ)
}  # fmt: skip


def _read_column_views_raw() -> dict:
    path = _column_views_path()
    empty = {"custom_views": {}, "builtin_overrides": {}, "active_view": "Default"}
    if not path.exists():
        return empty
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return empty
    if not isinstance(data, dict):
        return empty
    cv = data.get("custom_views") if isinstance(data.get("custom_views"), dict) else {}
    active = _normalize_builtin_column_view_name(str(data.get("active_view") or "Default"))
    cleaned: dict[str, dict] = {}
    for name, entry in cv.items():
        if not isinstance(entry, dict):
            continue
        cols = entry.get("columns")
        if not isinstance(cols, list):
            continue
        clean_cols = [str(c) for c in cols if isinstance(c, (str, int))]
        cleaned[str(name).strip()] = {
            "columns": clean_cols,
            "heat": _sanitize_heat(entry.get("heat")),
            "created_at": entry.get("created_at"),
        }
    # Built-in overrides: per-view deltas from the factory definition. columns
    # is present only when the user reordered/added/removed columns; heat holds
    # only the explicit color-mode overrides (never the factory defaults — so a
    # future factory change still propagates to any view the user hasn't frozen).
    bo_raw = (
        data.get("builtin_overrides") if isinstance(data.get("builtin_overrides"), dict) else {}
    )
    builtin_overrides: dict[str, dict] = {}
    for name, entry in bo_raw.items():
        clean_name = _normalize_builtin_column_view_name(str(name))
        if clean_name not in _BUILTIN_COLUMN_VIEW_NAMES or not isinstance(entry, dict):
            continue
        ov: dict = {}
        cols = entry.get("columns")
        if isinstance(cols, list) and cols:
            clean_cols = [str(c) for c in cols if isinstance(c, (str, int))]
            if clean_cols not in _RETIRED_FACTORY_COLUMNS.get(clean_name, []):
                ov["columns"] = clean_cols
        heat = _sanitize_heat(entry.get("heat"))
        if heat:
            ov["heat"] = heat
        # `acked` = the user pressed Save on the "Modified" pill: keep the edit,
        # stop flagging it. Only meaningful alongside a real delta, so it is read
        # last and never on its own — an entry carrying nothing but `acked` still
        # collapses to "no override", preserving the empty-entry-disappears rule.
        if ov and entry.get("acked"):
            ov["acked"] = True
        if ov:
            builtin_overrides[clean_name] = ov
    return {"custom_views": cleaned, "builtin_overrides": builtin_overrides, "active_view": active}


def _write_column_views_raw(raw: dict) -> None:
    body = json.dumps(raw, ensure_ascii=True, indent=2, sort_keys=True)
    _atomic_write(_column_views_path(), body + "\n")


def load_column_views() -> dict:
    with _COLUMN_VIEWS_LOCK:
        return _read_column_views_raw()


def upsert_column_view(name: str, columns: list, heat=None) -> dict:
    """Upsert a view definition. A built-in name (Default/Fundamentals/
    Momentum) is routed to the builtin_overrides store — the built-in views
    are now editable in place, not replaced — while any other name creates or
    updates a normal custom view. Both carry an optional per-view `heat` map."""
    clean_name = _normalize_builtin_column_view_name(name)
    if not (name or "").strip():
        raise ValueError("view name required")
    if not isinstance(columns, list) or not columns:
        raise ValueError("columns must be a non-empty list")
    clean_cols = [str(c) for c in columns if isinstance(c, (str, int))]
    clean_heat = _sanitize_heat(heat)
    with _COLUMN_VIEWS_LOCK:
        raw = _read_column_views_raw()
        if clean_name in _BUILTIN_COLUMN_VIEW_NAMES:
            # A fresh entry, so any prior `acked` is dropped: editing the columns
            # again after acknowledging must re-arm the "Modified" pill.
            ov: dict = {"columns": clean_cols}
            if clean_heat:
                ov["heat"] = clean_heat
            raw["builtin_overrides"][clean_name] = ov
        else:
            existing = raw["custom_views"].get(clean_name) or {}
            raw["custom_views"][clean_name] = {
                "columns": clean_cols,
                "heat": clean_heat,
                "created_at": existing.get("created_at") or datetime.now(UTC).isoformat(),
            }
        _write_column_views_raw(raw)
        return raw


def set_builtin_view_heat(name: str, key: str, mode: str) -> dict:
    """Set one color-mode override on a built-in view without disturbing its
    columns (used by the modal's live color controls, which apply immediately
    even when the user hasn't reordered any columns)."""
    clean_name = _normalize_builtin_column_view_name(name)
    if clean_name not in _BUILTIN_COLUMN_VIEW_NAMES:
        raise ValueError(f"'{clean_name}' is not a built-in view")
    if not isinstance(key, str) or not key or mode not in _HEAT_MODES:
        raise ValueError("invalid heat key/mode")
    with _COLUMN_VIEWS_LOCK:
        raw = _read_column_views_raw()
        ov = raw["builtin_overrides"].get(clean_name) or {}
        heat = dict(ov.get("heat") or {})
        heat[key] = mode
        ov["heat"] = heat
        # Unlike upsert_column_view this mutates an existing entry, so `acked`
        # has to be cleared by hand — otherwise a colour change made after the
        # user pressed Save would silently skip the "Modified" pill.
        ov.pop("acked", None)
        raw["builtin_overrides"][clean_name] = ov
        _write_column_views_raw(raw)
        return raw


def set_builtin_view_acked(name: str, acked: bool = True) -> dict:
    """Mark a built-in's override as acknowledged (or un-acknowledge it).

    The built-in views are editable in place and every edit is already saved, so
    the "Modified" pill is purely informational: it says "this no longer matches
    the factory layout". Acking is the user answering "yes, that's deliberate" —
    the edit stays exactly as it is and only the flag goes away. Reverting to
    factory is still delete_column_view(), and Settings offers that per preset
    for as long as an override exists, acked or not.

    A no-op when the view has no override: there is nothing to acknowledge, and
    writing a lone `acked` would be dropped on the next read anyway.
    """
    clean_name = _normalize_builtin_column_view_name(name)
    if clean_name not in _BUILTIN_COLUMN_VIEW_NAMES:
        raise ValueError(f"'{clean_name}' is not a built-in view")
    with _COLUMN_VIEWS_LOCK:
        raw = _read_column_views_raw()
        ov = raw["builtin_overrides"].get(clean_name)
        if not ov:
            return raw
        if acked:
            ov["acked"] = True
        else:
            ov.pop("acked", None)
        raw["builtin_overrides"][clean_name] = ov
        _write_column_views_raw(raw)
        return raw


def delete_column_view(name: str) -> dict:
    """Delete a custom view, OR — for a built-in name — reset it to factory by
    dropping its override entry. Both are 'forget the stored thing for this
    name'; a built-in can never be truly removed, only reset."""
    clean_name = _normalize_builtin_column_view_name(name)
    with _COLUMN_VIEWS_LOCK:
        raw = _read_column_views_raw()
        if clean_name in _BUILTIN_COLUMN_VIEW_NAMES:
            raw["builtin_overrides"].pop(clean_name, None)
        else:
            raw["custom_views"].pop(clean_name, None)
            if raw.get("active_view") == clean_name:
                raw["active_view"] = "Default"
        _write_column_views_raw(raw)
        return raw


def set_active_column_view(name: str) -> dict:
    clean_name = _normalize_builtin_column_view_name(name)
    with _COLUMN_VIEWS_LOCK:
        raw = _read_column_views_raw()
        if clean_name not in _BUILTIN_COLUMN_VIEW_NAMES and clean_name not in raw["custom_views"]:
            raise ValueError(f"unknown view '{clean_name}'")
        raw["active_view"] = clean_name
        _write_column_views_raw(raw)
        return raw


# ----------------------------- App preferences ------------------------------
#
# Settings that must outlive the page (2026-10-11): the browser's storage is
# per origin (port) and the desktop window's was wiped on every launch, so
# the default display currency and My Investments' benchmark live here.
# Allow-listed keys only; anything else in the file or a request is dropped.

_PREFS_LOCK = threading.Lock()


def _prefs_allowed() -> dict:
    from convexity.helpers import SUPPORTED_FX
    from convexity.investments import INV_BENCHMARKS

    return {"default_ccy": set(SUPPORTED_FX), "inv_benchmark": set(INV_BENCHMARKS)}


# Phase 9 (notifications): a switch and quiet hours, typed rather than
# picked from a set. A time is "HH:MM", 24-hour.
_PREF_BOOLS = ("notify_on", "quiet_on", "pf_chips_collapsed", "dist_mu")
_PREF_TIMES = ("quiet_from", "quiet_to")
# The stock window's σ/μ (options_density.py): numbers with bounds, so a typo
# can't make the curve nonsense. Missing = the module's default.
_PREF_NUMS = {
    "dist_erp": (0.0, 0.15),
    "dist_kappa_stock": (0.5, 1.2),
    "dist_kappa_index": (0.5, 1.2),
    "tc_bps": (0.0, 200.0),
    # The app's expected-return model (capm.py, 1.29): beta shrink weight
    # toward 1, the analysts' IC (unset = the app's measured one, else the
    # 0.02 prior) and the cap on their z-score.
    "model_beta_shrink": (0.0, 1.0),
    "model_ic": (0.0, 0.1),
    "model_z_cap": (0.5, 5.0),
}
# The beta's estimation window, in years.
_PREF_INTS = {"model_beta_years": (1, 2, 3)}
# The portfolio chart and the optimizer share one trading assumption: how often
# the weights are reset (D daily, W weekly, M monthly, Q quarterly, S half-yearly,
# Y yearly, N never = buy and hold) and the cost per unit traded, in bps.
REBALANCE = ("D", "W", "M", "Q", "S", "Y", "N")
TRADING_DEFAULTS = {"rebalance": "M", "tc_bps": 10.0}
_PREF_CHOICES = {
    "dist_measure": {"P", "Q"},
    "pf_contrib_view": {"table", "chart"},
    "rebalance": set(REBALANCE),
    # capm.ERP_MODES: one assumed premium (dist_erp) or each market's history.
    "model_erp_mode": {"assumed", "historical"},
}


def _is_hhmm(v) -> bool:
    # ASCII digits only: str.isdigit() takes "²" (int() then raises, a 500
    # on save and every later read) and "２" (adversarial review, 2026-10-15).
    return (isinstance(v, str) and len(v) == 5 and v.isascii() and v[2] == ":" and v[:2].isdigit()
            and v[3:].isdigit() and int(v[:2]) < 24 and int(v[3:]) < 60)  # fmt: skip


def _clean_prefs(raw) -> dict:
    allowed = _prefs_allowed()
    if not isinstance(raw, dict):
        return {}
    out = {k: v for k, v in raw.items() if k in allowed and isinstance(v, str) and v in allowed[k]}
    out.update({k: raw[k] for k in _PREF_BOOLS if isinstance(raw.get(k), bool)})
    for k, (lo, hi) in _PREF_NUMS.items():
        v = raw.get(k)
        if isinstance(v, int | float) and not isinstance(v, bool) and lo <= v <= hi:
            out[k] = float(v)
    out.update({k: raw[k] for k, ok in _PREF_CHOICES.items() if raw.get(k) in ok})
    out.update({k: raw[k] for k in _PREF_TIMES if _is_hhmm(raw.get(k))})
    for k, ok in _PREF_INTS.items():
        v = raw.get(k)
        if isinstance(v, int | float) and not isinstance(v, bool) and v in ok:
            out[k] = int(v)
    # `dist_trust` (1.28.8's Trust in targets) and `dist_haircut` (before it)
    # are dropped here: 1.29 has one model price and no trust control, so a
    # saved value is simply not read back and leaves the file on the next save.
    return out


def load_prefs() -> dict:
    """The saved preferences, allow-listed; a missing or malformed file is {}."""
    try:
        raw = json.loads(paths.state_file("prefs").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return _clean_prefs(raw)


def trading_prefs() -> dict:
    """The saved rebalancing calendar and cost, the defaults where unset."""
    saved = load_prefs()
    return {k: saved.get(k, v) for k, v in TRADING_DEFAULTS.items()}


def clean_trading(rebalance, tc_bps) -> tuple[str, float]:
    """(calendar, cost as a fraction) from request values: an unknown calendar
    or a cost that is not a finite number (JSON lets "NaN" through float(),
    and NaN survives min/max) falls back to the defaults; the cost is capped
    at the Constraints range, 0-200 bps."""
    rebalance = rebalance if rebalance in REBALANCE else TRADING_DEFAULTS["rebalance"]
    try:
        bps = float(tc_bps)
    except (TypeError, ValueError):
        bps = TRADING_DEFAULTS["tc_bps"]
    if not math.isfinite(bps):
        bps = TRADING_DEFAULTS["tc_bps"]
    return rebalance, min(max(bps, 0.0), 200.0) / 1e4


def save_prefs(changes: dict) -> dict:
    """Merge the allow-listed ``changes`` into the file; returns what is saved.
    A key sent as null is removed (back to the app's default)."""
    with _PREFS_LOCK:
        cur = load_prefs()
        if isinstance(changes, dict):
            for k in [k for k, v in changes.items() if v is None and k in cur]:
                cur.pop(k)
            cur.update(_clean_prefs(changes))
        _atomic_write(paths.state_file("prefs"), json.dumps(cur, indent=2))
        return cur
