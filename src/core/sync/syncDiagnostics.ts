/** Session-only diagnostics: callers must pass counters/flags, never user values. */
export type DiagnosticValue = number | boolean | null;
export function createSyncDiagnostics(limit = 2000) {
  const events: { sequence: number; elapsedMs: number; event: string; values: Record<string, DiagnosticValue> }[] = [];
  const startedAt = new Date().toISOString();
  const start = performance.now();
  let sequence = 0;
  return {
    record(event: string, values: Record<string, DiagnosticValue> = {}) {
      const safeValues = Object.fromEntries(Object.entries(values).filter(([, value]) => value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))));
      events.push({ sequence: ++sequence, elapsedMs: Math.round(performance.now() - start), event, values: safeValues });
      if (events.length > limit) events.shift();
    },
    report() { return { startedAt, totalEvents: sequence, droppedEvents: sequence - events.length, events: structuredClone(events) }; },
  };
}
