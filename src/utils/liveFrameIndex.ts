import { CANFrame } from '../types';
import { normalizeCanIdKey } from './canBehaviorFilter';

export interface FrameIndex {
  framesRef: CANFrame[];
  length: number;
  byId: Map<string, CANFrame[]>;
  busCounts: Map<number, number>;
  timestampsAscending: boolean;
  lastTimestamp: number;
}

/**
 * Returns true when `nextFrames` only appends frames to the previously indexed buffer.
 * A new array with the same or fewer frames means the buffer was replaced or trimmed.
 */
export function isAppendOnlyFrameUpdate(
  prevFrames: CANFrame[],
  prevLength: number,
  nextFrames: CANFrame[]
): boolean {
  if (nextFrames === prevFrames) return true;
  if (prevLength === 0) return true;
  if (nextFrames.length <= prevLength) return false;
  // If the front was trimmed, the frame at the old last index is a newer frame object.
  return nextFrames[prevLength - 1] === prevFrames[prevLength - 1];
}

export interface PrefixTrimUpdate {
  /** Number of frames removed from the front of the previous buffer. */
  dropCount: number;
  /** Frames that are new after the trimmed suffix of the previous buffer. */
  appended: CANFrame[];
}

/**
 * Detects a front-trim plus optional append: next = prev.slice(dropCount).concat(appended).
 * Returns null when the new buffer is not related to the previous one by a prefix trim.
 */
export function getPrefixTrimUpdate(
  prevFrames: CANFrame[],
  prevLength: number,
  nextFrames: CANFrame[]
): PrefixTrimUpdate | null {
  if (prevLength <= 0 || nextFrames.length === 0 || nextFrames === prevFrames) return null;
  if (prevLength > prevFrames.length) return null;

  const dropCount = prevFrames.indexOf(nextFrames[0]);
  if (dropCount <= 0 || dropCount >= prevLength) return null;

  const surviving = prevLength - dropCount;
  const overlap = Math.min(nextFrames.length, surviving);
  if (nextFrames[overlap - 1] !== prevFrames[prevLength - 1]) return null;
  if (nextFrames[overlap >> 1] !== prevFrames[dropCount + (overlap >> 1)]) return null;

  const appended = nextFrames.length > overlap ? nextFrames.slice(overlap) : [];
  return { dropCount, appended };
}

export function createFrameIndex(frames: CANFrame[]): FrameIndex {
  const byId = new Map<string, CANFrame[]>();
  const busCounts = new Map<number, number>();
  let timestampsAscending = true;
  let last: number | null = null;

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const key = normalizeCanIdKey(f.id);
    let list = byId.get(key);
    if (!list) {
      list = [];
      byId.set(key, list);
    }
    list.push(f);
    busCounts.set(f.bus, (busCounts.get(f.bus) || 0) + 1);
    if (last !== null && f.timestamp < last) timestampsAscending = false;
    last = f.timestamp;
  }

  return {
    framesRef: frames,
    length: frames.length,
    byId,
    busCounts,
    timestampsAscending,
    lastTimestamp: last ?? 0,
  };
}

/**
 * Extends an existing frame index with appended frames, or rebuilds it when the
 * buffer was replaced, trimmed, or reordered.
 */
export function updateFrameIndex(prev: FrameIndex | null, frames: CANFrame[]): FrameIndex {
  if (!prev) return createFrameIndex(frames);
  if (frames === prev.framesRef) return prev;

  let startIndex = prev.length;
  let timestampsAscending = prev.timestampsAscending;
  let last: number | null = prev.length > 0 ? prev.lastTimestamp : null;

  if (!isAppendOnlyFrameUpdate(prev.framesRef, prev.length, frames)) {
    const trimUpdate = getPrefixTrimUpdate(prev.framesRef, prev.length, frames);
    if (!trimUpdate) return createFrameIndex(frames);

    const { byId, busCounts } = prev;
    const idDropCounts = new Map<string, number>();
    for (let i = 0; i < trimUpdate.dropCount; i++) {
      const dropped = prev.framesRef[i];
      const key = normalizeCanIdKey(dropped.id);
      idDropCounts.set(key, (idDropCounts.get(key) || 0) + 1);
      const remaining = (busCounts.get(dropped.bus) || 0) - 1;
      if (remaining > 0) busCounts.set(dropped.bus, remaining);
      else busCounts.delete(dropped.bus);
    }
    idDropCounts.forEach((count, key) => {
      const list = byId.get(key);
      if (!list) return;
      if (count >= list.length) byId.delete(key);
      else list.splice(0, count);
    });

    startIndex = prev.length - trimUpdate.dropCount;
    if (startIndex === 0) {
      timestampsAscending = true;
      last = null;
    }
  }

  const { byId, busCounts } = prev;
  for (let i = startIndex; i < frames.length; i++) {
    const f = frames[i];
    const key = normalizeCanIdKey(f.id);
    let list = byId.get(key);
    if (!list) {
      list = [];
      byId.set(key, list);
    }
    list.push(f);
    busCounts.set(f.bus, (busCounts.get(f.bus) || 0) + 1);
    if (last !== null && f.timestamp < last) timestampsAscending = false;
    last = f.timestamp;
  }

  return {
    framesRef: frames,
    length: frames.length,
    byId,
    busCounts,
    timestampsAscending,
    lastTimestamp: last ?? 0,
  };
}

/**
 * Binary-searches an ascending-timestamp frame array for the [start, end) range
 * falling inside the given timestamp window.
 */
export function findTimestampRange(
  frames: CANFrame[],
  startTs: number,
  endTs: number
): { start: number; end: number } {
  let lo = 0;
  let hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (frames[mid].timestamp < startTs) lo = mid + 1;
    else hi = mid;
  }
  const start = lo;

  lo = 0;
  hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (frames[mid].timestamp <= endTs) lo = mid + 1;
    else hi = mid;
  }

  return { start, end: lo };
}
