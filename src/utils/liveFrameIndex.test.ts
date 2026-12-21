import test from 'node:test';
import assert from 'node:assert/strict';
import { CANFrame } from '../types';
import {
  createFrameIndex,
  findTimestampRange,
  getPrefixTrimUpdate,
  isAppendOnlyFrameUpdate,
  updateFrameIndex,
} from './liveFrameIndex';

function frame(id: string, decimalId: number, ts: number, bus = 0): CANFrame {
  return {
    id,
    decimalId,
    timestamp: ts,
    bus,
    dlc: 1,
    data: [0],
    ascii: '.',
    count: 1,
    direction: 'RX',
  };
}

test('isAppendOnlyFrameUpdate detects appends and front trims', () => {
  const a = frame('0x100', 0x100, 1);
  const b = frame('0x100', 0x100, 2);
  const c = frame('0x100', 0x100, 3);
  const prev = [a, b];

  assert.equal(isAppendOnlyFrameUpdate(prev, 2, prev), true);
  assert.equal(isAppendOnlyFrameUpdate(prev, 2, [a, b, c]), true);
  assert.equal(isAppendOnlyFrameUpdate(prev, 2, [b, c]), false); // trimmed
  assert.equal(isAppendOnlyFrameUpdate(prev, 2, [a, c]), false); // replaced
  assert.equal(isAppendOnlyFrameUpdate([], 0, [a]), true);
});

test('updateFrameIndex appends incrementally and rebuilds after trim', () => {
  const f1 = frame('0x100', 0x100, 1.0);
  const f2 = frame('0x200', 0x200, 1.1, 1);
  const f3 = frame('0x100', 0x100, 1.2);

  const first = createFrameIndex([f1, f2]);
  assert.equal(first.length, 2);
  assert.equal(first.byId.get('0x100')?.length, 1);
  assert.equal(first.busCounts.get(1), 1);
  assert.equal(first.timestampsAscending, true);

  const extended = updateFrameIndex(first, [f1, f2, f3]);
  assert.equal(extended.length, 3);
  assert.equal(extended.byId.get('0x100')?.length, 2);
  assert.equal(extended.byId.get('0x100')?.[1], f3);
  // Same map instances are reused for append-only updates
  assert.equal(extended.byId, first.byId);

  // Trimming the front updates the existing index in place
  const trimmed = updateFrameIndex(extended, [f2, f3]);
  assert.equal(trimmed.length, 2);
  assert.equal(trimmed.byId.get('0x100')?.length, 1);
  assert.equal(trimmed.byId.get('0x100')?.[0], f3);
  assert.equal(trimmed.byId, extended.byId);

  // A replaced buffer forces a rebuild
  const replaced = updateFrameIndex(trimmed, [frame('0x300', 0x300, 9.0)]);
  assert.equal(replaced.byId.get('0x100'), undefined);
  assert.equal(replaced.byId.get('0x300')?.length, 1);
  assert.notEqual(replaced.byId, trimmed.byId);
});

test('getPrefixTrimUpdate detects front trims with and without appended frames', () => {
  const a = frame('0x100', 0x100, 1);
  const b = frame('0x100', 0x100, 2);
  const c = frame('0x100', 0x100, 3);
  const d = frame('0x100', 0x100, 4);

  assert.deepEqual(getPrefixTrimUpdate([a, b, c], 3, [b, c, d]), { dropCount: 1, appended: [d] });
  assert.deepEqual(getPrefixTrimUpdate([a, b, c], 3, [c]), { dropCount: 2, appended: [] });
  assert.equal(getPrefixTrimUpdate([a, b, c], 3, [a, b, c, d]), null);
  assert.equal(getPrefixTrimUpdate([a, b, c], 3, [d]), null);
});

test('updateFrameIndex handles front trims without a full rebuild', () => {
  const a = frame('0x100', 0x100, 1.0);
  const b = frame('0x200', 0x200, 1.1, 1);
  const c = frame('0x100', 0x100, 1.2);
  const d = frame('0x100', 0x100, 1.3);
  const first = createFrameIndex([a, b, c]);
  const trimmed = updateFrameIndex(first, [b, c, d]);

  assert.equal(trimmed.length, 3);
  assert.equal(trimmed.byId, first.byId);
  assert.equal(trimmed.byId.get('0x100')?.length, 2);
  assert.equal(trimmed.byId.get('0x100')?.[0], c);
  assert.equal(trimmed.byId.get('0x100')?.[1], d);
  assert.equal(trimmed.byId.get('0x200')?.length, 1);
  assert.equal(trimmed.byId.get('0x200')?.[0], b);
  assert.equal(trimmed.busCounts.get(0), 2);
  assert.equal(trimmed.busCounts.get(1), 1);
});

test('findTimestampRange returns the frames inside a time window', () => {
  const frames = [1, 2, 3, 4, 5].map((s) => frame('0x100', 0x100, s));
  assert.deepEqual(findTimestampRange(frames, 2, 4), { start: 1, end: 4 });
  assert.deepEqual(findTimestampRange(frames, 1, 5), { start: 0, end: 5 });
  assert.deepEqual(findTimestampRange(frames, 6, 8), { start: 5, end: 5 });
});
