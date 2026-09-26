"""In-memory sliding-window rate limiting.

`login_throttle` counts failed sign-ins per (client IP, email) and blocks further
attempts once the limit is reached, which stops online password guessing against
a single account. A successful sign-in clears the counter.

`ai_limiter` caps paid Claude calls per client IP on the public calculator.

State lives in process memory, so each worker keeps its own counts. That is fine
for the single-process deployment here; a multi-worker deployment should back
this with Redis so the limit is shared.
"""

import os
import threading
import time
from collections import defaultdict, deque


class SlidingWindowLimiter:
    def __init__(self, max_events: int, window_seconds: int):
        self.max_events = max_events
        self.window = window_seconds
        self._events = defaultdict(deque)
        self._lock = threading.Lock()

    def _prune(self, key, now):
        q = self._events[key]
        while q and now - q[0] > self.window:
            q.popleft()
        if not q:
            del self._events[key]
        return q

    def retry_after(self, key) -> int:
        """Seconds until another event is allowed; 0 when not blocked."""
        now = time.monotonic()
        with self._lock:
            q = self._prune(key, now)
            if len(q) < self.max_events:
                return 0
            return max(1, int(self.window - (now - q[0])) + 1)

    def record(self, key) -> None:
        with self._lock:
            self._events[key].append(time.monotonic())

    def reset(self, key=None) -> None:
        with self._lock:
            if key is None:
                self._events.clear()
            else:
                self._events.pop(key, None)


login_throttle = SlidingWindowLimiter(
    max_events=int(os.getenv("LOGIN_MAX_FAILURES", "5")),
    window_seconds=int(os.getenv("LOGIN_WINDOW_SECONDS", "900")),
)

ai_limiter = SlidingWindowLimiter(
    max_events=int(os.getenv("AI_MAX_CALLS_PER_HOUR", "10")),
    window_seconds=3600,
)
