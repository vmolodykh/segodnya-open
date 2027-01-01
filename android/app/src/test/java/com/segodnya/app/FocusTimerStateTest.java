package com.segodnya.app;

import static org.junit.Assert.*;
import org.junit.Test;

public class FocusTimerStateTest {
    @Test public void pausedTimeIsExcludedAfterRestart() {
        FocusTimerState paused = FocusTimerState.apply("toggle", 1_000, 0, 10_000, 4_000);
        assertEquals(-1, paused.runningSince);
        assertEquals(3_000, paused.elapsed);
        assertNull(FocusTimerState.apply("expire", paused.runningSince, paused.elapsed, 10_000, 99_000));
        FocusTimerState resumed = FocusTimerState.apply("toggle", paused.runningSince, paused.elapsed, 10_000, 20_000);
        FocusTimerState ended = FocusTimerState.apply("expire", resumed.runningSince, resumed.elapsed, 10_000, 30_000);
        assertTrue(ended.natural);
        assertEquals(27_000, ended.endedAt);
    }

    @Test public void stopAndDiscardRemainDistinctBeforeDeadline() {
        FocusTimerState saved = FocusTimerState.apply("stop", 1_000, 0, -1, 5_000);
        assertEquals(5_000, saved.endedAt);
        assertFalse(saved.natural);
        assertFalse(saved.discard);
        assertTrue(FocusTimerState.apply("discard", 1_000, 0, -1, 5_000).discard);
    }

    @Test public void lateActionDoesNotTurnNaturalCompletionIntoDiscard() {
        FocusTimerState result = FocusTimerState.apply("discard", 1_000, 0, 2_000, 8_000);
        assertTrue(result.natural);
        assertFalse(result.discard);
        assertEquals(3_000, result.endedAt);
    }
}
