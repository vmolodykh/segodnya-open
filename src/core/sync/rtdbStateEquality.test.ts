import { expect, it } from 'vitest';
import { sameRtdbValue } from './rtdbStateEquality';
import { mergeTaskCollections, type SyncTask } from './rtdbTaskMerge';

it('treats empty merge metadata as the same state RTDB returns after a write', () => {
  const task: SyncTask = { id: 'synthetic', title: 'Synthetic task', updatedAt: 100, fieldClocks: { title: { clock: 100, deviceId: 'seed', baseRevision: 0 } } };
  const merged = mergeTaskCollections([task], {}, [task], {}, 'a', 'b');
  expect(merged.tasks[0].deletedFields).toEqual({});
  expect(JSON.stringify(merged.tasks)).not.toBe(JSON.stringify([task]));
  expect(sameRtdbValue(merged.tasks, [task])).toBe(true);
  expect(task).not.toHaveProperty('deletedFields');
});

it('matches empty/null nodes and RTDB array/object representations without hiding real changes', () => {
  expect(sameRtdbValue({ a: [], b: {}, c: null, nested: { days: [], type: 'none' } }, { nested: { type: 'none' } })).toBe(true);
  expect(sameRtdbValue(['a', null, 'b'], { 0: 'a', 2: 'b' })).toBe(true);
  for (const value of ['', false, 0, 'null']) expect(sameRtdbValue({ value }, {})).toBe(false);
  expect(sameRtdbValue({ deletedFields: { title: { clock: 10, deviceId: 'a', baseRevision: 0 } } }, {})).toBe(false);
  expect(sameRtdbValue({ tasks: [{ id: '1', done: false }] }, { tasks: [{ id: '1', done: true }] })).toBe(false);
  expect(sameRtdbValue({ tombstones: { a: 10 } }, { tombstones: { a: 11 } })).toBe(false);
});
