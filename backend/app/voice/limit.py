"""One cap on paid calls, shared by every route that makes them, to protect the credits on a public link."""
import time
from collections import deque

# ponytail: one limit shared by everyone; limit per visitor if real users arrive.
CALLS_PER_MINUTE = 90


class PaidCalls:
    def __init__(self, per_minute: int = CALLS_PER_MINUTE):
        self.per_minute = per_minute
        self._calls: deque[float] = deque()

    def allow(self) -> bool:
        """Counts a call, or refuses it."""
        now = time.monotonic()
        while self._calls and now - self._calls[0] > 60:
            self._calls.popleft()
        if len(self._calls) >= self.per_minute:
            return False
        self._calls.append(now)
        return True
