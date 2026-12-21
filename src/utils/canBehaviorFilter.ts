import { CANFrame } from '../types';

export type RuleActionMode = 'include' | 'exclude' | 'highlight';
export type DetectorMode = 'off' | 'highlight' | 'show_only' | 'exclude';

export interface ByteCondition {
  /** 0-based byte index (D1 => 0 .. D64 => 63), or null for "any unmasked byte" */
  byteIndex: number | null;
  kind: 'equals' | 'transition';
  /** For 'equals': expected byte value (0..255). */
  value?: number;
  /** For 'transition': previous byte value (0..255) or null for wildcard '*'. */
  from?: number | null;
  /** For 'transition': current byte value (0..255) or null for wildcard '*'. */
  to?: number | null;
}

export interface ScopedByteRule {
  type: 'scoped';
  raw: string;
  /** Optional decimal CAN ID scope (undefined = matches all IDs). */
  canId?: number;
  /** True if prefixed with '!' or '-' to invert/exclude. */
  negated: boolean;
  /** All conditions in a rule are AND-ed together. */
  conditions: ByteCondition[];
  hasTransition: boolean;
}

export interface PayloadPatternRule {
  type: 'payload';
  raw: string;
  negated: boolean;
  /** Byte sequence where null represents a single-byte wildcard (*, **, ?, ??). */
  bytes: Array<number | null>;
}

export type ParsedFilterRule = ScopedByteRule | PayloadPatternRule;

export interface ParsedRuleSet {
  rules: ParsedFilterRule[];
  errors: string[];
  hasQuickExcludePrefix: boolean;
}

export interface CadenceDetectorConfig {
  mode: DetectorMode;
  /** Percentage deviation from steady-state rolling median Δt (default 25). */
  tolerancePct: number;
  /** Keep ±1 adjacent frame of the same (bus, ID) in Show Only mode. */
  includeContext: boolean;
}

export interface BurstDetectorConfig {
  mode: DetectorMode;
  /** Minimum identical consecutive frames in a bounded burst (default 3). */
  minRepeats: number;
  /** Maximum identical consecutive frames in a bounded burst (default 3). */
  maxRepeats: number;
  /** Keep ±1 adjacent frame of the same (bus, ID) in Show Only mode. */
  includeContext: boolean;
}

export interface BehaviorFilterConfig {
  ruleText: string;
  ruleMode: RuleActionMode;
  cadence: CadenceDetectorConfig;
  burst: BurstDetectorConfig;
  autoIgnoreCounters: boolean;
  manualIgnoreMaskText: string;
  /** ID selection mode: 'all' uses uncheckedIds exclusion list; 'subset' uses checkedIds allow list. */
  idSelectionMode: 'all' | 'subset';
  uncheckedIds: string[]; // lowercase normalized IDs (e.g. "0x448")
  checkedIds: string[]; // lowercase normalized IDs when idSelectionMode === 'subset'
}

export interface FilterPresetFile {
  format: 'savvylens-filter-preset';
  version: 1;
  name: string;
  savedAt: string;
  config: BehaviorFilterConfig;
}

export interface FrameBehaviorAnnotation {
  frameIndex: number;
  ruleMatched: boolean;
  ruleMatchedBytes: number[];
  /** True when frame is hidden by Exclude mode (stateless match or known-only transition). */
  suppressedByRule: boolean;
  /** Byte indices explained by an excluded transition rule while another byte also changed. */
  suppressedBytes: number[];
  /** High-churn counter/CRC or manually ignored byte indices for this (bus, ID). */
  counterMaskedBytes: number[];
  isCadenceShift: boolean;
  isCadenceRecovery: boolean;
  cadenceBaselineMs?: number;
  cadenceDeltaMs?: number;
  isRepeatBurst: boolean;
  burstRunLength?: number;
  burstCommandBytes: number[];
  /** True if included solely as ±1 context frame around a Show Only behavior event. */
  isContextFrame: boolean;
  /** Effective changed byte indices after removing suppressed known-noise bytes. */
  effectiveChangedBytes: boolean[];
  /** Final pass/fail against the BehaviorFilterConfig (excluding quick search bar / RX / TX pills). */
  passesFilter: boolean;
}

export interface IdBehaviorSummary {
  idKey: string; // lowercase e.g. "0x448"
  decimalId: number;
  cadenceShiftCount: number;
  repeatBurstCount: number;
  autoMaskedBytes: number[];
  manualMaskedBytes: number[];
  ruleMatchCount: number;
  suppressedFrameCount: number;
  latestSuppressedBytes: number[];
  latestEffectiveChangedBytes: boolean[];
  latestIsCadenceShift: boolean;
  latestIsRepeatBurst: boolean;
  latestBurstRunLength?: number;
  latestCadenceBaselineMs?: number;
  latestCadenceDeltaMs?: number;
}

export interface BehaviorAnalysisResult {
  annotations: FrameBehaviorAnnotation[];
  idSummaries: Map<string, IdBehaviorSummary>;
  parsedRules: ParsedRuleSet;
  manualMaskErrors: string[];
  stats: {
    totalFrames: number;
    visibleFrames: number;
    ruleMatches: number;
    suppressedFrames: number;
    cadenceShifts: number;
    repeatBursts: number;
    autoMaskedIdCount: number;
  };
  /** Earliest frame index whose annotation changed on an incremental update. */
  changedFromIndex?: number;
}

export const DEFAULT_BEHAVIOR_FILTER_CONFIG: BehaviorFilterConfig = {
  ruleText: '',
  ruleMode: 'exclude',
  cadence: {
    mode: 'off',
    tolerancePct: 25,
    includeContext: true,
  },
  burst: {
    mode: 'off',
    minRepeats: 3,
    maxRepeats: 3,
    includeContext: true,
  },
  autoIgnoreCounters: true,
  manualIgnoreMaskText: '',
  idSelectionMode: 'all',
  uncheckedIds: [],
  checkedIds: [],
};

const STORAGE_KEY = 'savvylens.behaviorFilterConfig.v1';

export function normalizeCanIdKey(id: string | number): string {
  if (typeof id === 'number') {
    return `0x${id.toString(16).toLowerCase()}`;
  }
  const clean = id.trim().toLowerCase().replace(/^0x/, '');
  const parsed = parseInt(clean, 16);
  if (!Number.isNaN(parsed)) {
    return `0x${parsed.toString(16).toLowerCase()}`;
  }
  return id.trim().toLowerCase();
}

export function formatCanIdHex(decimalId: number): string {
  return `0x${decimalId.toString(16).toUpperCase().padStart(3, '0')}`;
}

export function formatByteHex(byteVal: number): string {
  return (byteVal & 0xff).toString(16).toUpperCase().padStart(2, '0');
}

export function loadSavedFilterConfig(): BehaviorFilterConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_BEHAVIOR_FILTER_CONFIG };
    const parsed = JSON.parse(raw);
    return sanitizeFilterConfig(parsed);
  } catch {
    return { ...DEFAULT_BEHAVIOR_FILTER_CONFIG };
  }
}

export function saveFilterConfigToStorage(config: BehaviorFilterConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore quota or storage restriction errors
  }
}

export function sanitizeFilterConfig(raw: unknown): BehaviorFilterConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_BEHAVIOR_FILTER_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  const validRuleMode = (v: unknown): RuleActionMode =>
    v === 'include' || v === 'exclude' || v === 'highlight' ? v : 'exclude';
  const validDetectorMode = (v: unknown): DetectorMode =>
    v === 'off' || v === 'highlight' || v === 'show_only' || v === 'exclude' ? v : 'off';

  const rawCadence = (obj.cadence && typeof obj.cadence === 'object' ? obj.cadence : {}) as Record<string, unknown>;
  const rawBurst = (obj.burst && typeof obj.burst === 'object' ? obj.burst : {}) as Record<string, unknown>;

  const minRep = clampInt(Number(rawBurst.minRepeats ?? 3), 2, 16);
  const maxRep = clampInt(Number(rawBurst.maxRepeats ?? minRep), minRep, 16);

  return {
    ruleText: typeof obj.ruleText === 'string' ? obj.ruleText : '',
    ruleMode: validRuleMode(obj.ruleMode),
    cadence: {
      mode: validDetectorMode(rawCadence.mode),
      tolerancePct: clampInt(Number(rawCadence.tolerancePct ?? 25), 5, 90),
      includeContext: rawCadence.includeContext !== false,
    },
    burst: {
      mode: validDetectorMode(rawBurst.mode),
      minRepeats: minRep,
      maxRepeats: maxRep,
      includeContext: rawBurst.includeContext !== false,
    },
    autoIgnoreCounters: obj.autoIgnoreCounters !== false,
    manualIgnoreMaskText: typeof obj.manualIgnoreMaskText === 'string' ? obj.manualIgnoreMaskText : '',
    idSelectionMode: obj.idSelectionMode === 'subset' ? 'subset' : 'all',
    uncheckedIds: Array.isArray(obj.uncheckedIds)
      ? obj.uncheckedIds.filter((x): x is string => typeof x === 'string').map(normalizeCanIdKey)
      : [],
    checkedIds: Array.isArray(obj.checkedIds)
      ? obj.checkedIds.filter((x): x is string => typeof x === 'string').map(normalizeCanIdKey)
      : [],
  };
}

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function parseHexByteOrWildcard(token: string): number | null | undefined {
  const t = token.trim();
  if (t === '*' || t === '**' || t === '?' || t === '??') return null;
  const m = t.match(/^(?:0x)?([0-9a-f]{1,2})$/i);
  if (!m) return undefined;
  return parseInt(m[1], 16);
}

function parseByteIndexToken(label: string): number | null {
  const dMatch = label.match(/^d([1-9]|[1-5][0-9]|6[0-4])$/i);
  if (dMatch) return parseInt(dMatch[1], 10) - 1; // 1-indexed D1..D64 -> 0..63
  const bMatch = label.match(/^b([0-9]|[1-5][0-9]|6[0-3])$/i);
  if (bMatch) return parseInt(bMatch[1], 10); // 0-indexed B0..B63 alias
  return null;
}

function parseCanIdToken(token: string): number | null {
  const explicit = token.match(/^id:(?:0x)?([0-9a-f]{1,8})$/i);
  if (explicit) return parseInt(explicit[1], 16);
  const hexPrefix = token.match(/^0x([0-9a-f]{1,8})$/i);
  if (hexPrefix) return parseInt(hexPrefix[1], 16);
  const bareId = token.match(/^([0-9a-f]{3,8})$/i);
  if (bareId) return parseInt(bareId[1], 16);
  return null;
}

/**
 * Parses unified Qt-compatible SavvyLens filter expressions:
 *  - Wildcard hex payload patterns: "00 00 ** 12", "01 ?? 03", "!FF 00", "0x00 0x11"
 *  - Optional-scope byte & transition rules:
 *      "0x448 D4:00"
 *      "0x448 D4:40->00"
 *      "0x448 D4:*->00"
 *      "D4:*->00"
 *      "0x448 *->00"
 *      "*->00, *->FF"
 *      "0x448 D4:40->00 D5:01"
 */
export function parseFilterRules(rawInput: string): ParsedRuleSet {
  const trimmedAll = rawInput.trim();
  if (!trimmedAll) {
    return { rules: [], errors: [], hasQuickExcludePrefix: false };
  }

  const hasQuickExcludePrefix = /^[!-]/.test(trimmedAll);

  // Split into OR-ed rules by comma, semicolon, or newline
  const rawSegments = trimmedAll
    .split(/[,;\n]+/)
    .map(s => s.trim())
    .filter(Boolean);

  const rules: ParsedFilterRule[] = [];
  const errors: string[] = [];

  for (const originalSeg of rawSegments) {
    let seg = originalSeg;
    let negated = false;
    if (seg.startsWith('!') || seg.startsWith('-')) {
      negated = true;
      seg = seg.slice(1).trim();
    }
    if (!seg) continue;

    // Normalize whitespace around '->' and ':' / '=' for byte and id prefixes
    const normalized = seg
      .replace(/\s*->\s*/g, '->')
      .replace(/\b(id|d(?:[1-9]|[1-5][0-9]|6[0-4])|b(?:[0-9]|[1-5][0-9]|6[0-3]))\s*[:=]\s*/gi, '$1:');

    const tokens = normalized.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;

    const looksScoped = tokens.some(
      tok =>
        tok.includes('->') ||
        /^id:/i.test(tok) ||
        /^d(?:[1-9]|[1-5][0-9]|6[0-4]):/i.test(tok) ||
        /^b(?:[0-9]|[1-5][0-9]|6[0-3]):/i.test(tok)
    );

    if (looksScoped) {
      let canId: number | undefined;
      const conditions: ByteCondition[] = [];
      let ruleValid = true;

      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];

        // 1. Explicit id:0x448
        if (/^id:/i.test(tok)) {
          const parsedId = parseCanIdToken(tok);
          if (parsedId === null) {
            errors.push(`Invalid CAN ID in "${originalSeg}": "${tok}"`);
            ruleValid = false;
            break;
          }
          canId = parsedId;
          continue;
        }

        // 2. Indexed byte condition: D4:40->00, D4:*->00, D4:00, B3:FF
        const indexedMatch = tok.match(/^([db][0-9]{1,2}):(.+)$/i);
        if (indexedMatch) {
          const byteIdx = parseByteIndexToken(indexedMatch[1]);
          if (byteIdx === null) {
            errors.push(`Byte index out of range in "${originalSeg}": "${indexedMatch[1]}" (use D1–D64)`);
            ruleValid = false;
            break;
          }
          const rhs = indexedMatch[2];
          if (rhs.includes('->')) {
            const parts = rhs.split('->');
            if (parts.length !== 2) {
              errors.push(`Invalid transition "${tok}" in "${originalSeg}"`);
              ruleValid = false;
              break;
            }
            const fromVal = parseHexByteOrWildcard(parts[0]);
            const toVal = parseHexByteOrWildcard(parts[1]);
            if (fromVal === undefined || toVal === undefined) {
              errors.push(`Invalid hex byte in transition "${tok}"`);
              ruleValid = false;
              break;
            }
            conditions.push({ byteIndex: byteIdx, kind: 'transition', from: fromVal, to: toVal });
          } else {
            const val = parseHexByteOrWildcard(rhs);
            if (val === undefined || val === null) {
              errors.push(`Expected hex byte value in "${tok}" (e.g. D4:00)`);
              ruleValid = false;
              break;
            }
            conditions.push({ byteIndex: byteIdx, kind: 'equals', value: val });
          }
          continue;
        }

        // 3. Any-byte transition: 40->00, *->00, 40->*, *->*
        if (tok.includes('->')) {
          const parts = tok.split('->');
          if (parts.length !== 2) {
            errors.push(`Invalid transition "${tok}" in "${originalSeg}"`);
            ruleValid = false;
            break;
          }
          const fromVal = parseHexByteOrWildcard(parts[0]);
          const toVal = parseHexByteOrWildcard(parts[1]);
          if (fromVal === undefined || toVal === undefined) {
            errors.push(`Invalid hex byte in transition "${tok}"`);
            ruleValid = false;
            break;
          }
          conditions.push({ byteIndex: null, kind: 'transition', from: fromVal, to: toVal });
          continue;
        }

        // 4. Bare leading CAN ID (e.g. "0x448 D4:40->00" or "448 D4:40->00")
        if (i === 0 && canId === undefined) {
          const parsedId = parseCanIdToken(tok);
          if (parsedId !== null) {
            canId = parsedId;
            continue;
          }
        }

        errors.push(`Unrecognized token "${tok}" in rule "${originalSeg}"`);
        ruleValid = false;
        break;
      }

      if (ruleValid) {
        if (conditions.length === 0 && canId === undefined) {
          errors.push(`Rule "${originalSeg}" has no match conditions`);
        } else {
          rules.push({
            type: 'scoped',
            raw: originalSeg,
            canId,
            negated,
            conditions,
            hasTransition: conditions.some(c => c.kind === 'transition'),
          });
        }
      }
    } else {
      // Stateless Payload Pattern Rule (substring match anywhere with byte wildcards)
      const bytes: Array<number | null> = [];
      let valid = true;

      for (const tok of tokens) {
        const single = parseHexByteOrWildcard(tok);
        if (single !== undefined) {
          bytes.push(single);
          continue;
        }
        // Support compact even-length hex string e.g. "DEADBEEF" or "0xDEADBEEF"
        const compact = tok.replace(/^0x/i, '');
        if (/^[0-9a-f]{4,}$/i.test(compact) && compact.length % 2 === 0) {
          for (let j = 0; j < compact.length; j += 2) {
            bytes.push(parseInt(compact.slice(j, j + 2), 16));
          }
          continue;
        }
        errors.push(`Invalid hex/wildcard token "${tok}" in "${originalSeg}"`);
        valid = false;
        break;
      }

      if (valid && bytes.length > 0) {
        rules.push({
          type: 'payload',
          raw: originalSeg,
          negated,
          bytes,
        });
      }
    }
  }

  return { rules, errors, hasQuickExcludePrefix };
}

/**
 * Parses manual counter/CRC byte ignore overrides:
 *  - Global: "D1, D2" or "D7 D8"
 *  - ID-scoped: "0x448:D1,D2; 0x321:D8" or "0x448 D1 D2"
 */
export function parseManualIgnoreMask(rawText: string): {
  globalBytes: Set<number>;
  byId: Map<number, Set<number>>;
  errors: string[];
} {
  const globalBytes = new Set<number>();
  const byId = new Map<number, Set<number>>();
  const errors: string[] = [];

  const trimmed = rawText.trim();
  if (!trimmed) return { globalBytes, byId, errors };

  const entries = trimmed
    .split(/[;\n]+/)
    .map(s => s.trim())
    .filter(Boolean);

  for (const entry of entries) {
    // Check if entry is ID-scoped: "0x448:D1,D2" or "0x448 D1, D2"
    const scopedColon = entry.match(/^((?:id:)?(?:0x)?[0-9a-f]{1,8})\s*:\s*(.+)$/i);
    if (scopedColon && !/^[db][0-9]{1,2}$/i.test(scopedColon[1])) {
      const canId = parseCanIdToken(scopedColon[1]);
      if (canId === null) {
        errors.push(`Invalid CAN ID in mask "${entry}"`);
        continue;
      }
      const byteTokens = scopedColon[2].split(/[,\s]+/).filter(Boolean);
      const target = byId.get(canId) ?? new Set<number>();
      for (const bt of byteTokens) {
        const idx = parseByteIndexToken(bt);
        if (idx === null) {
          errors.push(`Invalid byte "${bt}" in mask "${entry}" (use D1–D64)`);
        } else {
          target.add(idx);
        }
      }
      byId.set(canId, target);
      continue;
    }

    const parts = entry.split(/[,\s]+/).filter(Boolean);
    if (parts.length === 0) continue;

    // Check if first token is a CAN ID followed by D-tokens
    const firstIsByte = parseByteIndexToken(parts[0]) !== null;
    if (!firstIsByte && parts.length > 1) {
      const canId = parseCanIdToken(parts[0]);
      if (canId !== null) {
        const target = byId.get(canId) ?? new Set<number>();
        for (let i = 1; i < parts.length; i++) {
          const idx = parseByteIndexToken(parts[i]);
          if (idx === null) {
            errors.push(`Invalid byte "${parts[i]}" in mask "${entry}"`);
          } else {
            target.add(idx);
          }
        }
        byId.set(canId, target);
        continue;
      }
    }

    // Otherwise global byte mask tokens
    for (const part of parts) {
      const idx = parseByteIndexToken(part);
      if (idx === null) {
        errors.push(`Invalid mask token "${part}" (use D1–D64 or 0xID:D1,D2)`);
      } else {
        globalBytes.add(idx);
      }
    }
  }

  return { globalBytes, byId, errors };
}

function matchTransitionByte(prevVal: number, currVal: number, from: number | null, to: number | null): boolean {
  if (from === null && to === null) {
    return prevVal !== currVal;
  }
  if (from === null && to !== null) {
    // *->00 means an actual change into 00 (prev != 00 && curr == 00)
    return prevVal !== to && currVal === to;
  }
  if (from !== null && to === null) {
    // 40->* means an actual change out of 40 (prev == 40 && curr != 40)
    return prevVal === from && currVal !== from;
  }
  return prevVal === from && currVal === to;
}

export function evaluateScopedRule(
  rule: ScopedByteRule,
  frame: CANFrame,
  prevFrame: CANFrame | undefined,
  ignoredMask: Set<number>
): { matched: boolean; matchedBytes: number[]; matchedTransitionBytes: number[] } {
  if (rule.canId !== undefined && frame.decimalId !== rule.canId) {
    return { matched: false, matchedBytes: [], matchedTransitionBytes: [] };
  }

  if (rule.conditions.length === 0) {
    return { matched: true, matchedBytes: [], matchedTransitionBytes: [] };
  }

  const matchedBytes: number[] = [];
  const matchedTransitionBytes: number[] = [];

  for (const cond of rule.conditions) {
    if (cond.kind === 'equals') {
      if (cond.byteIndex === null) continue;
      const curr = frame.data[cond.byteIndex];
      if (curr === undefined || curr !== cond.value) {
        return { matched: false, matchedBytes: [], matchedTransitionBytes: [] };
      }
      matchedBytes.push(cond.byteIndex);
    } else {
      // Transition condition requires a previous frame on the same (bus, ID)
      if (!prevFrame) {
        return { matched: false, matchedBytes: [], matchedTransitionBytes: [] };
      }
      if (cond.byteIndex !== null) {
        const prevVal = prevFrame.data[cond.byteIndex];
        const currVal = frame.data[cond.byteIndex];
        if (prevVal === undefined || currVal === undefined) {
          return { matched: false, matchedBytes: [], matchedTransitionBytes: [] };
        }
        if (!matchTransitionByte(prevVal, currVal, cond.from ?? null, cond.to ?? null)) {
          return { matched: false, matchedBytes: [], matchedTransitionBytes: [] };
        }
        matchedBytes.push(cond.byteIndex);
        matchedTransitionBytes.push(cond.byteIndex);
      } else {
        // Any unmasked byte transitions (e.g. "*->00", "0x448 *->00")
        const len = Math.min(frame.data.length, prevFrame.data.length);
        let foundAny = false;
        for (let b = 0; b < len; b++) {
          if (ignoredMask.has(b)) continue;
          if (matchTransitionByte(prevFrame.data[b], frame.data[b], cond.from ?? null, cond.to ?? null)) {
            foundAny = true;
            matchedBytes.push(b);
            matchedTransitionBytes.push(b);
          }
        }
        if (!foundAny) {
          return { matched: false, matchedBytes: [], matchedTransitionBytes: [] };
        }
      }
    }
  }

  return { matched: true, matchedBytes, matchedTransitionBytes };
}

export function evaluatePayloadPatternRule(
  rule: PayloadPatternRule,
  frame: CANFrame
): { matched: boolean; matchedBytes: number[] } {
  const patLen = rule.bytes.length;
  const dataLen = frame.data.length;
  if (patLen === 0 || patLen > dataLen) {
    return { matched: false, matchedBytes: [] };
  }

  const matchedBytesSet = new Set<number>();
  let found = false;

  for (let start = 0; start <= dataLen - patLen; start++) {
    let ok = true;
    for (let j = 0; j < patLen; j++) {
      const expected = rule.bytes[j];
      if (expected !== null && frame.data[start + j] !== expected) {
        ok = false;
        break;
      }
    }
    if (ok) {
      found = true;
      for (let j = 0; j < patLen; j++) {
        matchedBytesSet.add(start + j);
      }
    }
  }

  return { matched: found, matchedBytes: Array.from(matchedBytesSet) };
}

function computeMedian(sortedValues: number[]): number {
  const n = sortedValues.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sortedValues[mid] : (sortedValues[mid - 1] + sortedValues[mid]) / 2;
}

export function computeMedianAndMad(values: number[]): { median: number; mad: number } {
  if (values.length === 0) return { median: 0, mad: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const median = computeMedian(sorted);
  const absDevs = sorted.map(v => Math.abs(v - median)).sort((a, b) => a - b);
  const mad = computeMedian(absDevs);
  return { median, mad };
}

export function buildMaskedPayloadKey(data: number[], ignoredMask: Set<number>): string {
  const parts: string[] = new Array(data.length);
  for (let i = 0; i < data.length; i++) {
    parts[i] = ignoredMask.has(i) ? '*' : data[i].toString(16);
  }
  return parts.join(',');
}

export const MIN_CHURN_FRAMES = 6;
export const CHURN_THRESHOLD = 0.8;
export const CADENCE_WINDOW_SIZE = 12;
export const CADENCE_MIN_SAMPLES = 4;

/**
 * Single-pass O(N) per-(bus, ID) sequential behavior analyzer.
 * Computes high-churn counter/CRC byte masks, known-transition notch suppression,
 * rolling-median Δt cadence shifts, counter-masked N× repeat bursts, and ±1 ctx expansion.
 */
export function analyzeFrameBehaviors(
  frames: CANFrame[],
  config: BehaviorFilterConfig
): BehaviorAnalysisResult {
  const parsedRules = parseFilterRules(config.ruleText);
  const manualMasks = parseManualIgnoreMask(config.manualIgnoreMaskText);

  // Effective rule action mode: leading '!' / '-' forces Exclude mode when rules exist
  const effectiveRuleMode: RuleActionMode =
    parsedRules.rules.length > 0 && parsedRules.hasQuickExcludePrefix ? 'exclude' : config.ruleMode;

  // --- Pass A: Compute per-(bus, ID) high-churn counter/CRC byte masks ---
  const autoMaskByStream = new Map<string, Set<number>>();
  const autoMaskById = new Map<string, Set<number>>();

  if (config.autoIgnoreCounters && frames.length > 0) {
    const streamChurn = new Map<
      string,
      { count: number; prevData: number[]; changeCounts: number[]; idKey: string }
    >();

    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const streamKey = `${f.bus}:${f.decimalId}`;
      const existing = streamChurn.get(streamKey);
      if (!existing) {
        streamChurn.set(streamKey, {
          count: 1,
          prevData: f.data,
          changeCounts: new Array(f.data.length).fill(0),
          idKey: normalizeCanIdKey(f.id),
        });
      } else {
        existing.count++;
        const len = Math.max(existing.changeCounts.length, f.data.length);
        while (existing.changeCounts.length < len) existing.changeCounts.push(0);
        for (let b = 0; b < f.data.length; b++) {
          if (existing.prevData[b] !== undefined && existing.prevData[b] !== f.data[b]) {
            existing.changeCounts[b]++;
          }
        }
        existing.prevData = f.data;
      }
    }

    streamChurn.forEach((entry, streamKey) => {
      if (entry.count < MIN_CHURN_FRAMES) return;
      const transitions = entry.count - 1;
      const masked = new Set<number>();
      for (let b = 0; b < entry.changeCounts.length; b++) {
        if (entry.changeCounts[b] / transitions > CHURN_THRESHOLD) {
          masked.add(b);
        }
      }
      if (masked.size > 0) {
        autoMaskByStream.set(streamKey, masked);
        const existingIdSet = autoMaskById.get(entry.idKey) ?? new Set<number>();
        masked.forEach(b => existingIdSet.add(b));
        autoMaskById.set(entry.idKey, existingIdSet);
      }
    });
  }

  // Helper to fetch combined ignored byte mask for a (bus, decimalId)
  const combinedMaskCache = new Map<string, Set<number>>();
  const getIgnoredMask = (bus: number, decimalId: number): Set<number> => {
    const streamKey = `${bus}:${decimalId}`;
    const cached = combinedMaskCache.get(streamKey);
    if (cached) return cached;

    const combined = new Set<number>(manualMasks.globalBytes);
    const manualForId = manualMasks.byId.get(decimalId);
    if (manualForId) manualForId.forEach(b => combined.add(b));
    const autoForStream = autoMaskByStream.get(streamKey);
    if (autoForStream) autoForStream.forEach(b => combined.add(b));

    combinedMaskCache.set(streamKey, combined);
    return combined;
  };

  // --- Pass B: Sequential per-(bus, ID) evaluation ---
  interface StreamTracker {
    prevFrame?: CANFrame;
    prevIndex: number;
    steadyIntervals: number[];
    awaitingRecovery: boolean;
    lastShiftBaselineMs: number;
    lastShiftDeltaMs: number;
    // Repeat burst run tracking
    prevRunKey: string | null;
    prevRunSampleData: number[] | null;
    currentRunKey: string | null;
    currentRunIndices: number[];
    currentRunCommandBytes: number[];
    // Frame index sequence for ±1 ctx lookup
    frameIndices: number[];
  }

  const trackers = new Map<string, StreamTracker>();
  const annotations: FrameBehaviorAnnotation[] = new Array(frames.length);
  const idSummaries = new Map<string, IdBehaviorSummary>();

  const uncheckedSet = new Set(config.uncheckedIds.map(normalizeCanIdKey));
  const checkedSet = new Set(config.checkedIds.map(normalizeCanIdKey));

  const isIdEnabled = (idKey: string): boolean => {
    if (config.idSelectionMode === 'subset') {
      return checkedSet.has(idKey);
    }
    return !uncheckedSet.has(idKey);
  };

  const getOrCreateSummary = (f: CANFrame, idKey: string): IdBehaviorSummary => {
    let summary = idSummaries.get(idKey);
    if (!summary) {
      const autoBytes = Array.from(autoMaskById.get(idKey) ?? []).sort((a, b) => a - b);
      const manualForId = new Set<number>(manualMasks.globalBytes);
      manualMasks.byId.get(f.decimalId)?.forEach(b => manualForId.add(b));
      summary = {
        idKey,
        decimalId: f.decimalId,
        cadenceShiftCount: 0,
        repeatBurstCount: 0,
        autoMaskedBytes: autoBytes,
        manualMaskedBytes: Array.from(manualForId).sort((a, b) => a - b),
        ruleMatchCount: 0,
        suppressedFrameCount: 0,
        latestSuppressedBytes: [],
        latestEffectiveChangedBytes: f.data.map(() => false),
        latestIsCadenceShift: false,
        latestIsRepeatBurst: false,
      };
      idSummaries.set(idKey, summary);
    }
    return summary;
  };

  const toleranceRatio = config.cadence.tolerancePct / 100;

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const idKey = normalizeCanIdKey(f.id);
    const streamKey = `${f.bus}:${f.decimalId}`;
    const ignoredMask = getIgnoredMask(f.bus, f.decimalId);
    const counterMaskedBytes = Array.from(ignoredMask).sort((a, b) => a - b);

    let tracker = trackers.get(streamKey);
    if (!tracker) {
      tracker = {
        prevFrame: undefined,
        prevIndex: -1,
        steadyIntervals: [],
        awaitingRecovery: false,
        lastShiftBaselineMs: 0,
        lastShiftDeltaMs: 0,
        prevRunKey: null,
        prevRunSampleData: null,
        currentRunKey: null,
        currentRunIndices: [],
        currentRunCommandBytes: [],
        frameIndices: [],
      };
      trackers.set(streamKey, tracker);
    }

    const prevFrame = tracker.prevFrame;
    const summary = getOrCreateSummary(f, idKey);

    // 1. Determine raw & unmasked changed bytes relative to previous frame on same (bus, ID)
    const rawChanged: boolean[] = f.data.map((b, idx) =>
      prevFrame ? prevFrame.data[idx] !== undefined && prevFrame.data[idx] !== b : Boolean(f.changedBytes?.[idx])
    );
    const unmaskedChangedIndices: number[] = [];
    for (let b = 0; b < rawChanged.length; b++) {
      if (rawChanged[b] && !ignoredMask.has(b)) {
        unmaskedChangedIndices.push(b);
      }
    }

    // 2. Evaluate Unified Rules
    let ruleMatched = false;
    const ruleMatchedBytesSet = new Set<number>();
    let matchedStatelessExclude = false;
    const matchedKnownTransitionBytes = new Set<number>();
    let matchedAnyTransitionRule = false;

    for (const rule of parsedRules.rules) {
      if (rule.type === 'payload') {
        const res = evaluatePayloadPatternRule(rule, f);
        if (res.matched) {
          ruleMatched = true;
          res.matchedBytes.forEach(b => ruleMatchedBytesSet.add(b));
          if (effectiveRuleMode === 'exclude' || rule.negated) {
            matchedStatelessExclude = true;
          }
        }
      } else {
        const res = evaluateScopedRule(rule, f, prevFrame, ignoredMask);
        if (res.matched) {
          ruleMatched = true;
          res.matchedBytes.forEach(b => ruleMatchedBytesSet.add(b));
          if (effectiveRuleMode === 'exclude' || rule.negated) {
            if (rule.hasTransition) {
              matchedAnyTransitionRule = true;
              res.matchedTransitionBytes.forEach(b => matchedKnownTransitionBytes.add(b));
            } else {
              matchedStatelessExclude = true;
            }
          }
        }
      }
    }

    // Known-change ("notch") suppression for Exclude mode:
    // If a transition rule matched and NO other unmasked byte changed -> hide frame.
    // If another unmasked byte ALSO changed -> keep frame visible and suppress highlighting on known bytes.
    let suppressedByRule = false;
    const suppressedBytes: number[] = [];

    if (matchedStatelessExclude) {
      suppressedByRule = true;
    } else if (matchedAnyTransitionRule) {
      const otherUnexpectedChange = unmaskedChangedIndices.some(b => !matchedKnownTransitionBytes.has(b));
      if (!otherUnexpectedChange) {
        suppressedByRule = true;
      } else {
        matchedKnownTransitionBytes.forEach(b => suppressedBytes.push(b));
        suppressedBytes.sort((a, b) => a - b);
      }
    }

    const suppressedSet = new Set<number>(suppressedBytes);
    const effectiveChangedBytes = rawChanged.map((changed, idx) => changed && !suppressedSet.has(idx));

    // 3. Cadence Shift Detection (Rolling-Median Δt)
    let isCadenceShift = false;
    let isCadenceRecovery = false;
    let cadenceBaselineMs: number | undefined;
    let cadenceDeltaMs: number | undefined;

    if (prevFrame) {
      const deltaMs = (f.timestamp - prevFrame.timestamp) * 1000;
      if (deltaMs >= 0 && Number.isFinite(deltaMs)) {
        if (tracker.steadyIntervals.length >= CADENCE_MIN_SAMPLES) {
          const { median, mad } = computeMedianAndMad(tracker.steadyIntervals);
          const jitterRatio = median > 0 ? mad / median : 1;
          const isSteadyBaseline = median >= 5 && jitterRatio <= Math.max(0.15, toleranceRatio * 0.6);

          if (isSteadyBaseline) {
            const relDiff = Math.abs(deltaMs - median) / median;
            if (relDiff > toleranceRatio) {
              isCadenceShift = true;
              cadenceBaselineMs = Number(median.toFixed(1));
              cadenceDeltaMs = Number(deltaMs.toFixed(1));
              tracker.awaitingRecovery = true;
              tracker.lastShiftBaselineMs = median;
              tracker.lastShiftDeltaMs = deltaMs;
            } else if (tracker.awaitingRecovery) {
              // Timing recovered back to steady baseline
              isCadenceShift = true;
              isCadenceRecovery = true;
              cadenceBaselineMs = Number(median.toFixed(1));
              cadenceDeltaMs = Number(deltaMs.toFixed(1));
              tracker.awaitingRecovery = false;
              tracker.steadyIntervals.push(deltaMs);
              if (tracker.steadyIntervals.length > CADENCE_WINDOW_SIZE) {
                tracker.steadyIntervals.shift();
              }
            } else {
              tracker.steadyIntervals.push(deltaMs);
              if (tracker.steadyIntervals.length > CADENCE_WINDOW_SIZE) {
                tracker.steadyIntervals.shift();
              }
            }
          } else {
            tracker.awaitingRecovery = false;
            tracker.steadyIntervals.push(deltaMs);
            if (tracker.steadyIntervals.length > CADENCE_WINDOW_SIZE) {
              tracker.steadyIntervals.shift();
            }
          }
        } else {
          tracker.steadyIntervals.push(deltaMs);
        }
      }
    }

    // 4. Repeat Burst Detection (Counter-masked State A -> Cmd xN -> State B)
    const maskedKey = buildMaskedPayloadKey(f.data, ignoredMask);
    if (tracker.currentRunKey === null) {
      tracker.currentRunKey = maskedKey;
      tracker.currentRunIndices = [i];
      tracker.currentRunCommandBytes = [];
    } else if (maskedKey === tracker.currentRunKey) {
      tracker.currentRunIndices.push(i);
    } else {
      // Previous run just ended because payload changed to a new state (State B != Cmd)
      const endedLen = tracker.currentRunIndices.length;
      if (
        tracker.prevRunKey !== null &&
        endedLen >= config.burst.minRepeats &&
        endedLen <= config.burst.maxRepeats
      ) {
        const cmdBytes = tracker.currentRunCommandBytes;
        for (const runIdx of tracker.currentRunIndices) {
          const ann = annotations[runIdx];
          if (ann) {
            ann.isRepeatBurst = true;
            ann.burstRunLength = endedLen;
            ann.burstCommandBytes = cmdBytes;
          }
        }
        summary.repeatBurstCount++;
      }

      // Advance to the new run
      const prevSample = prevFrame?.data ?? null;
      const changedFromPrev: number[] = [];
      if (prevSample) {
        const len = Math.min(f.data.length, prevSample.length);
        for (let b = 0; b < len; b++) {
          if (!ignoredMask.has(b) && f.data[b] !== prevSample[b]) {
            changedFromPrev.push(b);
          }
        }
      }
      tracker.prevRunKey = tracker.currentRunKey;
      tracker.prevRunSampleData = prevSample;
      tracker.currentRunKey = maskedKey;
      tracker.currentRunIndices = [i];
      tracker.currentRunCommandBytes = changedFromPrev;
    }

    const annotation: FrameBehaviorAnnotation = {
      frameIndex: i,
      ruleMatched,
      ruleMatchedBytes: Array.from(ruleMatchedBytesSet).sort((a, b) => a - b),
      suppressedByRule,
      suppressedBytes,
      counterMaskedBytes,
      isCadenceShift,
      isCadenceRecovery,
      cadenceBaselineMs,
      cadenceDeltaMs,
      isRepeatBurst: false,
      burstCommandBytes: [],
      isContextFrame: false,
      effectiveChangedBytes,
      passesFilter: true,
    };

    annotations[i] = annotation;

    if (ruleMatched) summary.ruleMatchCount++;
    if (suppressedByRule) summary.suppressedFrameCount++;
    if (isCadenceShift) summary.cadenceShiftCount++;

    summary.latestSuppressedBytes = suppressedBytes;
    summary.latestEffectiveChangedBytes = effectiveChangedBytes;
    summary.latestIsCadenceShift = isCadenceShift;
    summary.latestCadenceBaselineMs = cadenceBaselineMs;
    summary.latestCadenceDeltaMs = cadenceDeltaMs;

    tracker.prevFrame = f;
    tracker.prevIndex = i;
    tracker.frameIndices.push(i);
  }

  // Update latest burst state on summaries after Pass B finalizes burst tags
  trackers.forEach(tracker => {
    if (tracker.prevIndex >= 0) {
      const lastAnn = annotations[tracker.prevIndex];
      const f = frames[tracker.prevIndex];
      const summary = idSummaries.get(normalizeCanIdKey(f.id));
      if (summary && lastAnn) {
        summary.latestIsRepeatBurst = lastAnn.isRepeatBurst;
        summary.latestBurstRunLength = lastAnn.burstRunLength;
      }
    }
  });

  // --- Pass C: Compute Final Visibility & ±1 Context Expansion ---
  const hasRules = parsedRules.rules.length > 0;
  const cadenceShowOnly = config.cadence.mode === 'show_only';
  const burstShowOnly = config.burst.mode === 'show_only';
  const anyShowOnlyDetector = cadenceShowOnly || burstShowOnly;

  // First determine base pass without ±1 context expansion
  const matchedDetectorForContext = new Uint8Array(frames.length);

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const ann = annotations[i];
    const idKey = normalizeCanIdKey(f.id);

    if (!isIdEnabled(idKey)) {
      ann.passesFilter = false;
      continue;
    }

    if (hasRules) {
      if (effectiveRuleMode === 'include' && !ann.ruleMatched) {
        ann.passesFilter = false;
        continue;
      }
      if (effectiveRuleMode === 'exclude' && ann.suppressedByRule) {
        ann.passesFilter = false;
        continue;
      }
    }

    if (config.cadence.mode === 'exclude' && ann.isCadenceShift) {
      ann.passesFilter = false;
      continue;
    }
    if (config.burst.mode === 'exclude' && ann.isRepeatBurst) {
      ann.passesFilter = false;
      continue;
    }

    if (anyShowOnlyDetector) {
      const cadenceHit = cadenceShowOnly && ann.isCadenceShift;
      const burstHit = burstShowOnly && ann.isRepeatBurst;
      if (cadenceHit || burstHit) {
        ann.passesFilter = true;
        if ((cadenceHit && config.cadence.includeContext) || (burstHit && config.burst.includeContext)) {
          matchedDetectorForContext[i] = 1;
        }
      } else {
        ann.passesFilter = false;
      }
    } else {
      ann.passesFilter = true;
    }
  }

  // Expand ±1 context frames per (bus, ID) stream when Show Only + includeContext is active
  if (anyShowOnlyDetector) {
    trackers.forEach(tracker => {
      const indices = tracker.frameIndices;
      for (let pos = 0; pos < indices.length; pos++) {
        const frameIdx = indices[pos];
        if (!matchedDetectorForContext[frameIdx]) continue;

        if (pos > 0) {
          const prevIdx = indices[pos - 1];
          const prevAnn = annotations[prevIdx];
          if (prevAnn && !prevAnn.passesFilter && isIdEnabled(normalizeCanIdKey(frames[prevIdx].id))) {
            prevAnn.passesFilter = true;
            prevAnn.isContextFrame = true;
          }
        }
        if (pos + 1 < indices.length) {
          const nextIdx = indices[pos + 1];
          const nextAnn = annotations[nextIdx];
          if (nextAnn && !nextAnn.passesFilter && isIdEnabled(normalizeCanIdKey(frames[nextIdx].id))) {
            nextAnn.passesFilter = true;
            nextAnn.isContextFrame = true;
          }
        }
      }
    });
  }

  let visibleFrames = 0;
  let ruleMatches = 0;
  let suppressedFrames = 0;
  let cadenceShifts = 0;
  let repeatBursts = 0;

  for (let i = 0; i < annotations.length; i++) {
    const ann = annotations[i];
    if (ann.passesFilter) visibleFrames++;
    if (ann.ruleMatched) ruleMatches++;
    if (ann.suppressedByRule) suppressedFrames++;
    if (ann.isCadenceShift) cadenceShifts++;
    if (ann.isRepeatBurst) repeatBursts++;
  }

  return {
    annotations,
    idSummaries,
    parsedRules,
    manualMaskErrors: manualMasks.errors,
    stats: {
      totalFrames: frames.length,
      visibleFrames,
      ruleMatches,
      suppressedFrames,
      cadenceShifts,
      repeatBursts,
      autoMaskedIdCount: autoMaskById.size,
    },
  };
}

/**
 * Helper to append a rule cleanly to an existing ruleText string without duplicating it.
 */
export function appendFilterRule(existingRuleText: string, newRule: string): string {
  const trimmedNew = newRule.trim();
  if (!trimmedNew) return existingRuleText;
  const existingParts = existingRuleText
    .split(/[,;\n]+/)
    .map(s => s.trim())
    .filter(Boolean);

  if (existingParts.some(p => p.toLowerCase() === trimmedNew.toLowerCase())) {
    return existingRuleText;
  }

  return existingParts.length === 0 ? trimmedNew : `${existingRuleText.trim()}, ${trimmedNew}`;
}

/**
 * Helper to append a manual counter/CRC ignore token (e.g. "0x448:D4") without duplicates.
 */
export function appendManualIgnoreByte(existingMaskText: string, canIdHex: string, byteOneBased: number): string {
  const token = `${canIdHex}:D${byteOneBased}`;
  const existingParts = existingMaskText
    .split(/[;\n]+/)
    .map(s => s.trim())
    .filter(Boolean);

  if (existingParts.some(p => p.toLowerCase() === token.toLowerCase())) {
    return existingMaskText;
  }

  return existingParts.length === 0 ? token : `${existingMaskText.trim()}; ${token}`;
}

export function serializeFilterPreset(config: BehaviorFilterConfig, name = 'SavvyLens Filter Preset'): string {
  const payload: FilterPresetFile = {
    format: 'savvylens-filter-preset',
    version: 1,
    name,
    savedAt: new Date().toISOString(),
    config,
  };
  return JSON.stringify(payload, null, 2);
}

export function deserializeFilterPreset(rawContent: string): {
  config: BehaviorFilterConfig;
  name: string;
} {
  const parsed = JSON.parse(rawContent);
  if (parsed && typeof parsed === 'object' && parsed.format === 'savvylens-filter-preset' && parsed.config) {
    return {
      config: sanitizeFilterConfig(parsed.config),
      name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : 'Imported Preset',
    };
  }
  // Also tolerate raw BehaviorFilterConfig JSON objects
  if (parsed && typeof parsed === 'object' && ('ruleText' in parsed || 'cadence' in parsed || 'burst' in parsed)) {
    return {
      config: sanitizeFilterConfig(parsed),
      name: 'Imported Preset',
    };
  }
  throw new Error('Unrecognized SavvyLens filter preset format.');
}
