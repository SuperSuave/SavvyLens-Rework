import test from 'node:test';
import assert from 'node:assert/strict';
import { CANFrame } from '../types';
import {
  analyzeFrameBehaviors,
  BehaviorFilterConfig,
  DEFAULT_BEHAVIOR_FILTER_CONFIG,
} from './canBehaviorFilter';
import { IncrementalBehaviorAnalyzer } from './behaviorAnalyzer';

function makeFrame(
  id: string,
  decimalId: number,
  timestamp: number,
  data: number[],
  count: number,
  changedBytes: boolean[]
): CANFrame {
  return {
    id,
    decimalId,
    timestamp,
    bus: 0,
    dlc: data.length,
    data,
    ascii: data.map(b => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join(''),
    count,
    direction: 'RX',
    changedBytes,
    changedBits: data.map(() => 0),
    isNewId: count === 1,
  };
}

function buildSampleFrames(): CANFrame[] {
  const frames: CANFrame[] = [];
  let t = 0;
  let countA = 0;
  let countB = 0;
  let prevA: number[] | null = null;
  let prevB: number[] | null = null;

  const push = (id: string, dec: number, data: number[]) => {
    if (id === '0x100') {
      countA++;
      const prev = prevA;
      prevA = data;
      frames.push(makeFrame(id, dec, t, data, countA, data.map((b, i) => !prev || prev[i] !== b)));
    } else {
      countB++;
      const prev = prevB;
      prevB = data;
      frames.push(makeFrame(id, dec, t, data, countB, data.map((b, i) => !prev || prev[i] !== b)));
    }
  };

  // 40 frames of 0x100 every 10ms with rolling counter in D1 and payload changes
  for (let i = 0; i < 40; i++) {
    const jitter = i === 30 ? 60 : (i % 3) * 1; // cadence shift at frame 30
    t += (10 + jitter) / 1000;
    push('0x100', 0x100, [i & 0x0f, 0x11, i % 2 === 0 ? 0x20 : 0x21, 0x00, 0x00, 0x00, 0x00, 0x00]);
  }

  // 0x200: state A, then command burst of 3 identical frames, then state B, repeated
  const layout = [
    0xa0, 0xc1, 0xc1, 0xc1, 0xb0,
    0xa0, 0xc2, 0xc2, 0xc2, 0xb0,
    0xa0, 0xc3, 0xc3, 0xb0,
  ];
  layout.forEach((b0, idx) => {
    t += 0.01;
    push('0x200', 0x200, [b0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, idx & 0x0f]);
  });

  return frames;
}

function cloneConfig(overrides: Partial<BehaviorFilterConfig>): BehaviorFilterConfig {
  return {
    ...DEFAULT_BEHAVIOR_FILTER_CONFIG,
    autoIgnoreCounters: false,
    cadence: { ...DEFAULT_BEHAVIOR_FILTER_CONFIG.cadence },
    burst: { ...DEFAULT_BEHAVIOR_FILTER_CONFIG.burst },
    ...overrides,
  };
}

function compareWithBatch(frames: CANFrame[], config: BehaviorFilterConfig, label: string) {
  const batch = analyzeFrameBehaviors(frames, config);
  const chunked = new IncrementalBehaviorAnalyzer(config);
  let result = chunked.append(frames.slice(0, 12));
  const sizes = [9, 17, 1, 25, 1000];
  let offset = 12;
  for (const size of sizes) {
    if (offset >= frames.length) break;
    const next = frames.slice(offset, offset + size);
    offset += next.length;
    result = chunked.append(next);
  }

  assert.equal(result.annotations.length, batch.annotations.length, `${label}: annotation count`);
  assert.equal(result.stats.totalFrames, batch.stats.totalFrames, `${label}: totalFrames`);
  assert.equal(result.stats.visibleFrames, batch.stats.visibleFrames, `${label}: visibleFrames`);
  assert.equal(result.stats.ruleMatches, batch.stats.ruleMatches, `${label}: ruleMatches`);
  assert.equal(result.stats.suppressedFrames, batch.stats.suppressedFrames, `${label}: suppressedFrames`);
  assert.equal(result.stats.cadenceShifts, batch.stats.cadenceShifts, `${label}: cadenceShifts`);
  assert.equal(result.stats.repeatBursts, batch.stats.repeatBursts, `${label}: repeatBursts`);

  for (let i = 0; i < batch.annotations.length; i++) {
    const a = result.annotations[i];
    const b = batch.annotations[i];
    assert.equal(a.passesFilter, b.passesFilter, `${label}: passesFilter @${i}`);
    assert.equal(a.ruleMatched, b.ruleMatched, `${label}: ruleMatched @${i}`);
    assert.equal(a.suppressedByRule, b.suppressedByRule, `${label}: suppressedByRule @${i}`);
    assert.deepEqual(a.suppressedBytes, b.suppressedBytes, `${label}: suppressedBytes @${i}`);
    assert.deepEqual(a.ruleMatchedBytes, b.ruleMatchedBytes, `${label}: ruleMatchedBytes @${i}`);
    assert.equal(a.isCadenceShift, b.isCadenceShift, `${label}: isCadenceShift @${i}`);
    assert.equal(a.isCadenceRecovery, b.isCadenceRecovery, `${label}: isCadenceRecovery @${i}`);
    assert.equal(a.isRepeatBurst, b.isRepeatBurst, `${label}: isRepeatBurst @${i}`);
    assert.equal(a.burstRunLength, b.burstRunLength, `${label}: burstRunLength @${i}`);
    assert.equal(a.isContextFrame, b.isContextFrame, `${label}: isContextFrame @${i}`);
    assert.deepEqual(a.effectiveChangedBytes, b.effectiveChangedBytes, `${label}: effectiveChangedBytes @${i}`);
  }

  return result;
}

test('incremental analyzer matches batch analyzer for default filters', () => {
  const frames = buildSampleFrames();
  compareWithBatch(frames, cloneConfig({}), 'default');
});

test('incremental analyzer matches batch analyzer for rules, cadence and burst modes', () => {
  const frames = buildSampleFrames();

  compareWithBatch(frames, cloneConfig({ ruleText: '0x100 D3:20', ruleMode: 'highlight' }), 'rule highlight');
  compareWithBatch(frames, cloneConfig({ ruleText: '0x100 D3:20', ruleMode: 'include' }), 'rule include');
  compareWithBatch(frames, cloneConfig({ ruleText: '0x100 D3:20->21', ruleMode: 'exclude' }), 'rule exclude transition');
  compareWithBatch(frames, cloneConfig({ ruleText: '0x200 D1:a0', ruleMode: 'exclude' }), 'rule stateless exclude');

  compareWithBatch(frames, cloneConfig({ cadence: { mode: 'highlight', tolerancePct: 25, includeContext: true } }), 'cadence highlight');
  compareWithBatch(frames, cloneConfig({ cadence: { mode: 'exclude', tolerancePct: 25, includeContext: true } }), 'cadence exclude');
  compareWithBatch(frames, cloneConfig({ cadence: { mode: 'show_only', tolerancePct: 25, includeContext: true } }), 'cadence show only');
  compareWithBatch(frames, cloneConfig({ cadence: { mode: 'show_only', tolerancePct: 25, includeContext: false } }), 'cadence show only no ctx');

  compareWithBatch(frames, cloneConfig({ burst: { mode: 'highlight', minRepeats: 3, maxRepeats: 3, includeContext: true } }), 'burst highlight');
  compareWithBatch(frames, cloneConfig({ burst: { mode: 'exclude', minRepeats: 3, maxRepeats: 3, includeContext: true } }), 'burst exclude');
  compareWithBatch(frames, cloneConfig({ burst: { mode: 'show_only', minRepeats: 3, maxRepeats: 3, includeContext: true } }), 'burst show only');
  compareWithBatch(frames, cloneConfig({ burst: { mode: 'show_only', minRepeats: 3, maxRepeats: 3, includeContext: false } }), 'burst show only no ctx');
  compareWithBatch(frames, cloneConfig({
    cadence: { mode: 'show_only', tolerancePct: 25, includeContext: true },
    burst: { mode: 'exclude', minRepeats: 3, maxRepeats: 3, includeContext: true },
  }), 'mixed cadence show + burst exclude');
});

test('trimAndAppend drops old frames and matches a fresh analysis of the surviving buffer', () => {
  const frames = buildSampleFrames();
  const analyzer = new IncrementalBehaviorAnalyzer(cloneConfig({}));
  analyzer.append(frames.slice(0, 30));
  const dropCount = 10;
  const newFrames = frames.slice(30, 42);
  const result = analyzer.trimAndAppend(dropCount, newFrames);

  const expected = new IncrementalBehaviorAnalyzer(cloneConfig({})).append(frames.slice(dropCount, 42));
  assert.equal(result.annotations.length, expected.annotations.length);
  assert.equal(result.stats.totalFrames, expected.stats.totalFrames);
  assert.equal(result.stats.visibleFrames, expected.stats.visibleFrames);
  for (let i = 0; i < expected.annotations.length; i++) {
    assert.equal(result.annotations[i].passesFilter, expected.annotations[i].passesFilter, `passesFilter @${i}`);
    assert.equal(result.annotations[i].frameIndex, i, `frameIndex @${i}`);
    assert.deepEqual(
      result.annotations[i].effectiveChangedBytes,
      expected.annotations[i].effectiveChangedBytes,
      `effectiveChangedBytes @${i}`
    );
  }
  for (const summary of result.idSummaries.values()) {
    assert.ok(summary.latestEffectiveChangedBytes.length > 0 || summary.decimalId > 0);
  }
});

test('incremental analyzer masks high-churn counter bytes as frames arrive', () => {
  const frames: CANFrame[] = [];
  let prev: number[] | null = null;
  for (let i = 0; i < 30; i++) {
    const data = [i & 0x0f, 0x42, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];
    frames.push(makeFrame('0x300', 0x300, i * 0.01, data, i + 1, data.map((b, idx) => !prev || prev[idx] !== b)));
    prev = data;
  }

  const analyzer = new IncrementalBehaviorAnalyzer(cloneConfig({ autoIgnoreCounters: true }));
  const result = analyzer.append(frames);
  // D1 changes every frame, so it should be detected as a counter/CRC byte
  assert.ok(result.annotations[10].counterMaskedBytes.includes(0));
  assert.deepEqual(result.annotations[10].counterMaskedBytes, [0]);
  // D2 is static, so it must not be masked
  assert.ok(!result.annotations[10].counterMaskedBytes.includes(1));
  assert.equal(result.stats.autoMaskedIdCount, 1);
});
