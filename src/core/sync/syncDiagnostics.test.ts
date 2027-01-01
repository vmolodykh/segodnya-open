import { expect, it } from 'vitest';
import { createSyncDiagnostics } from './syncDiagnostics';

it('bounds exported diagnostics, preserves counters and rejects runtime string values', () => {
  const log = createSyncDiagnostics(2);
  log.record('queue:local-save', { pending: true });
  log.record('transaction', { revision: 12 });
  log.record('received', { identical: true, unsafe: 'private sentinel', invalid: NaN } as unknown as Record<string, number>);
  const report = log.report();
  expect(report.totalEvents).toBe(3);
  expect(report.droppedEvents).toBe(1);
  expect(report.events.map(event => event.sequence)).toEqual([2, 3]);
  expect(report.events[1].values).toEqual({ identical: true });
  expect(JSON.stringify(report)).not.toContain('private sentinel');
  report.events[0].values.revision = 99;
  expect(log.report().events[0].values.revision).toBe(12);
});
