"""One Yahoo session for the whole app.

``yf.download`` opens a new HTTP session on every call and installs it in
yfinance's process-wide ``YfData``. Yahoo's crumb (the token every ``.info``
call carries) belongs to the cookie of the session that was there before, so
each download made the ``.info`` calls running beside it fail with a 401 and
ask again: slower rows, and more requests towards Yahoo's rate limit. Passing
the session that is already in use keeps the cookie and the crumb together.
"""

import yfinance as yf


def _session():
    """The session yfinance is using now; None (yfinance then opens its own, as
    before) if a new version keeps it somewhere else."""
    try:
        from yfinance.data import YfData

        return YfData()._session
    except Exception:
        return None


def download(*args, **kw):
    """``yf.download`` on the shared session. Same arguments and result."""
    session = _session()
    if session is not None:
        kw.setdefault("session", session)
    return yf.download(*args, **kw)
