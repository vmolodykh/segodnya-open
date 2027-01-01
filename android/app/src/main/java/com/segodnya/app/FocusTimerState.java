package com.segodnya.app;

final class FocusTimerState {
    final long runningSince;
    final long elapsed;
    final long endedAt;
    final boolean natural;
    final boolean discard;

    private FocusTimerState(long runningSince, long elapsed, long endedAt, boolean natural, boolean discard) {
        this.runningSince = runningSince;
        this.elapsed = elapsed;
        this.endedAt = endedAt;
        this.natural = natural;
        this.discard = discard;
    }

    static FocusTimerState apply(String action, long since, long elapsed, long limit, long now) {
        long total = elapsed + (since < 0 ? 0 : Math.max(0, now - since));
        if (since >= 0 && limit >= 0 && total >= limit) {
            return new FocusTimerState(since, elapsed, since + limit - elapsed, true, false);
        }
        if ("stop".equals(action) || "discard".equals(action)) {
            return new FocusTimerState(since, elapsed, now, false, "discard".equals(action));
        }
        if ("toggle".equals(action)) {
            return new FocusTimerState(since < 0 ? now : -1, total, -1, false, false);
        }
        return null;
    }
}
