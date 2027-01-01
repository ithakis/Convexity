"""The hidden background passes' shared plumbing: one scheduler thread each.

``notify``, ``long_run``, ``news_watch`` and ``event_study`` each decide what is
due (their ``tick``) and do the work in a hidden refresh job (jobs.py); the
thread that calls ``tick`` and the job request are the same for all four.
"""

import os
import threading
import time


class Scheduler:
    """Calls ``tick`` every ``every_s`` seconds, first after ``first_s``."""

    def __init__(self, name: str, tick, *, first_s: float, every_s: float, env: str):
        self.name, self.tick, self.env = name, tick, env
        self.first_s, self.every_s = first_s, every_s
        self.thread: threading.Thread | None = None

    def start(self) -> None:
        """Start the thread once (server.start_server, both modes). The test
        suite's servers switch it off with ``env`` = 0."""
        if os.environ.get(self.env) == "0" or (self.thread and self.thread.is_alive()):
            return
        self.thread = threading.Thread(target=self._loop, name=f"cx-{self.name}", daemon=True)
        self.thread.start()

    def _loop(self) -> None:
        time.sleep(self.first_s)
        while True:
            try:
                self.tick()
            except Exception as exc:  # the scheduler outlives any one bad tick
                print(f"[{self.name}] tick failed: {type(exc).__name__}: {exc}")
            time.sleep(self.every_s)


def submit(phase: str, on_conflict: str = "reject"):
    """A hidden one-phase job over My Investments; any refresh the owner asks
    for supersedes it (``background``, jobs.Job)."""
    from convexity import jobs

    return jobs.submit(scope="current", phases=[phase], days=7, on_conflict=on_conflict,
                       entries_by_view={jobs.BOOK_VIEW: ""}, context={"background": True})  # fmt: skip


def busy() -> bool:
    """A job is running: a background pass waits for the next tick."""
    from convexity import jobs

    running = jobs.current()
    return running is not None and not running.is_terminal()
