"""The one timer behind every hidden background job (background.Scheduler)."""

import threading

from convexity import background


def _scheduler(tick):
    return background.Scheduler("t", tick, first_s=0, every_s=0.001, env="CONVEXITY_TEST_TIMER")


def test_a_failing_tick_does_not_end_the_scheduler(monkeypatch, capsys):
    """One bad pass must not silence notifications until a restart."""
    monkeypatch.delenv("CONVEXITY_TEST_TIMER", raising=False)
    calls, recovered, hold = [], threading.Event(), threading.Event()

    def tick():
        calls.append(1)
        if len(calls) == 1:
            raise ValueError("boom")
        recovered.set()
        hold.wait()  # a daemon thread: parked here, it costs nothing

    s = _scheduler(tick)
    s.start()
    first = s.thread
    assert recovered.wait(5)
    s.start()  # a second server start must not add a second thread
    assert s.thread is first
    assert "[t] tick failed: ValueError: boom" in capsys.readouterr().out


def test_the_switch_keeps_it_off(monkeypatch):
    monkeypatch.setenv("CONVEXITY_TEST_TIMER", "0")
    s = _scheduler(lambda: None)
    s.start()
    assert s.thread is None
