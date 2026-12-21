import { CANFrame } from '../types';
import {
  BehaviorAnalysisResult,
  BehaviorFilterConfig,
  FrameBehaviorAnnotation,
  IdBehaviorSummary,
  ParsedRuleSet,
  RuleActionMode,
  evaluateScopedRule,
  evaluatePayloadPatternRule,
  computeMedianAndMad,
  buildMaskedPayloadKey,
  normalizeCanIdKey,
  parseFilterRules,
  parseManualIgnoreMask,
  MIN_CHURN_FRAMES,
  CHURN_THRESHOLD,
  CADENCE_WINDOW_SIZE,
  CADENCE_MIN_SAMPLES,
} from './canBehaviorFilter';

const EMPTY_NUMBERS: number[] = [];
const EMPTY_BOOLEANS: boolean[] = [];

interface StreamTracker {
  idKey: string;
  prevFrame?: CANFrame;
  prevIndex: number;
  steadyIntervals: number[];
  awaitingRecovery: boolean;
  lastShiftBaselineMs: number;
  lastShiftDeltaMs: number;
  prevRunKey: string | null;
  prevRunSampleData: number[] | null;
  currentRunKey: string | null;
  currentRunIndices: number[];
  currentRunCommandBytes: number[];
  currentRunPrevAnnIndex: number;
  frameIndices: number[];
  awaitingContext: boolean;
}

interface StreamChurn {
  count: number;
  prevData: number[];
  changeCounts: number[];
  idKey: string;
}

function setsEqual(a: Set<number>, b: Set<number>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) {
    if (!b.has(value)) return false;
  }
  return true;
}

/**
 * Stateful behavior filter engine.
 *
 * It keeps per-(bus, ID) cadence, burst, churn and rule state so a live capture can
 * append new frames in O(new frames) instead of re-analyzing the whole buffer.
 * Calling append() once with all frames produces the same result as appending in chunks.
 */
export class IncrementalBehaviorAnalyzer {
  private readonly config: BehaviorFilterConfig;
  private readonly parsedRules: ParsedRuleSet;
  private readonly manualMasks: ReturnType<typeof parseManualIgnoreMask>;
  private readonly effectiveRuleMode: RuleActionMode;
  private readonly toleranceRatio: number;
  private readonly hasRules: boolean;
  private readonly cadenceShowOnly: boolean;
  private readonly burstShowOnly: boolean;
  private readonly anyShowOnlyDetector: boolean;
  private readonly uncheckedSet: Set<string>;
  private readonly checkedSet: Set<string>;

  private readonly streamChurn = new Map<string, StreamChurn>();
  private readonly idStreams = new Map<string, Set<string>>();
  private readonly autoMaskByStream = new Map<string, Set<number>>();
  private readonly autoMaskById = new Map<string, Set<number>>();
  private readonly combinedMaskCache = new Map<string, Set<number>>();
  private readonly counterMaskArrayCache = new Map<string, number[]>();
  private readonly trackers = new Map<string, StreamTracker>();
  private readonly idSummaries = new Map<string, IdBehaviorSummary>();
  private readonly annotations: FrameBehaviorAnnotation[] = [];
  private readonly annotationIdKeys: string[] = [];

  private visibleFrames = 0;
  private ruleMatches = 0;
  private suppressedFrames = 0;
  private cadenceShifts = 0;
  private repeatBursts = 0;
  private changedFromIndexAcc: number | null = null;

  constructor(config: BehaviorFilterConfig) {
    this.config = config;
    this.parsedRules = parseFilterRules(config.ruleText);
    this.manualMasks = parseManualIgnoreMask(config.manualIgnoreMaskText);
    this.effectiveRuleMode =
      this.parsedRules.rules.length > 0 && this.parsedRules.hasQuickExcludePrefix
        ? 'exclude'
        : config.ruleMode;
    this.toleranceRatio = config.cadence.tolerancePct / 100;
    this.hasRules = this.parsedRules.rules.length > 0;
    this.cadenceShowOnly = config.cadence.mode === 'show_only';
    this.burstShowOnly = config.burst.mode === 'show_only';
    this.anyShowOnlyDetector = this.cadenceShowOnly || this.burstShowOnly;
    this.uncheckedSet = new Set(config.uncheckedIds.map(normalizeCanIdKey));
    this.checkedSet = new Set(config.checkedIds.map(normalizeCanIdKey));
  }

  public append(newFrames: CANFrame[]): BehaviorAnalysisResult {
    const startIndex = this.annotations.length;
    this.changedFromIndexAcc = null;

    for (let i = 0; i < newFrames.length; i++) {
      this.processFrame(newFrames[i]);
    }

    // Refresh latest burst state on summaries after burst runs finalize
    this.trackers.forEach(tracker => {
      if (tracker.prevIndex >= 0) {
        const lastAnn = this.annotations[tracker.prevIndex];
        const summary = this.idSummaries.get(tracker.idKey);
        if (summary && lastAnn) {
          summary.latestIsRepeatBurst = lastAnn.isRepeatBurst;
          summary.latestBurstRunLength = lastAnn.burstRunLength;
        }
      }
    });

    const changedFromIndex = this.changedFromIndexAcc === null
      ? startIndex
      : Math.min(startIndex, this.changedFromIndexAcc);

    return {
      annotations: this.annotations,
      idSummaries: this.idSummaries,
      parsedRules: this.parsedRules,
      manualMaskErrors: this.manualMasks.errors,
      stats: {
        totalFrames: this.annotations.length,
        visibleFrames: this.visibleFrames,
        ruleMatches: this.ruleMatches,
        suppressedFrames: this.suppressedFrames,
        cadenceShifts: this.cadenceShifts,
        repeatBursts: this.repeatBursts,
        autoMaskedIdCount: this.autoMaskById.size,
      },
      changedFromIndex,
    };
  }

  /**
   * Drops old frames from the front of the buffer, then appends new frames.
   * Remaining annotations keep their content; indices and summaries are adjusted in place.
   */
  public trimAndAppend(dropCount: number, newFrames: CANFrame[]): BehaviorAnalysisResult {
    if (dropCount > 0) this.trimPrefixInternal(dropCount);
    return this.append(newFrames);
  }

  private trimPrefixInternal(dropCount: number): void {
    if (dropCount <= 0) return;

    if (dropCount >= this.annotations.length) {
      this.annotations.length = 0;
      this.annotationIdKeys.length = 0;
      this.streamChurn.clear();
      this.idStreams.clear();
      this.autoMaskByStream.clear();
      this.autoMaskById.clear();
      this.combinedMaskCache.clear();
      this.counterMaskArrayCache.clear();
      this.trackers.clear();
      this.idSummaries.clear();
      this.visibleFrames = 0;
      this.ruleMatches = 0;
      this.suppressedFrames = 0;
      this.cadenceShifts = 0;
      this.repeatBursts = 0;
      return;
    }

    this.annotations.splice(0, dropCount);
    this.annotationIdKeys.splice(0, dropCount);

    // Shift tracker indices; streams with no remaining frames start fresh
    this.trackers.forEach((tracker, key) => {
      const frameIndices = tracker.frameIndices;
      let firstKept = 0;
      while (firstKept < frameIndices.length && frameIndices[firstKept] < dropCount) firstKept++;
      if (firstKept > 0) frameIndices.splice(0, firstKept);
      for (let i = 0; i < frameIndices.length; i++) frameIndices[i] -= dropCount;
      if (frameIndices.length === 0) {
        this.trackers.delete(key);
        return;
      }
      if (tracker.prevIndex >= 0) tracker.prevIndex -= dropCount;
      const keptRun: number[] = [];
      for (const runIdx of tracker.currentRunIndices) {
        if (runIdx >= dropCount) keptRun.push(runIdx - dropCount);
      }
      tracker.currentRunIndices = keptRun;
      if (tracker.currentRunPrevAnnIndex >= dropCount) tracker.currentRunPrevAnnIndex -= dropCount;
      else tracker.currentRunPrevAnnIndex = -1;
    });

    // Recompute counters and per-ID summary counts from the surviving annotations
    this.idSummaries.forEach(summary => {
      summary.ruleMatchCount = 0;
      summary.suppressedFrameCount = 0;
      summary.cadenceShiftCount = 0;
      summary.repeatBurstCount = 0;
      summary.latestIsRepeatBurst = false;
      summary.latestBurstRunLength = undefined;
    });

    const seenIds = new Set<string>();
    let visibleFrames = 0;
    let ruleMatches = 0;
    let suppressedFrames = 0;
    let cadenceShifts = 0;
    let repeatBursts = 0;

    for (let i = 0; i < this.annotations.length; i++) {
      const ann = this.annotations[i];
      ann.frameIndex = i;
      const idKey = this.annotationIdKeys[i];
      seenIds.add(idKey);
      const summary = this.idSummaries.get(idKey);

      if (ann.passesFilter) visibleFrames++;
      if (ann.ruleMatched) {
        ruleMatches++;
        if (summary) summary.ruleMatchCount++;
      }
      if (ann.suppressedByRule) {
        suppressedFrames++;
        if (summary) summary.suppressedFrameCount++;
      }
      if (ann.isCadenceShift) {
        cadenceShifts++;
        if (summary) summary.cadenceShiftCount++;
      }
      if (ann.isRepeatBurst) {
        repeatBursts++;
        if (summary) summary.repeatBurstCount++;
      }

      if (summary) {
        summary.latestSuppressedBytes = ann.suppressedBytes;
        summary.latestEffectiveChangedBytes = ann.effectiveChangedBytes;
        summary.latestIsCadenceShift = ann.isCadenceShift;
        summary.latestCadenceBaselineMs = ann.cadenceBaselineMs;
        summary.latestCadenceDeltaMs = ann.cadenceDeltaMs;
        summary.latestIsRepeatBurst = ann.isRepeatBurst;
        summary.latestBurstRunLength = ann.burstRunLength;
      }
    }

    this.idSummaries.forEach((_, idKey) => {
      if (!seenIds.has(idKey)) this.idSummaries.delete(idKey);
    });

    this.visibleFrames = visibleFrames;
    this.ruleMatches = ruleMatches;
    this.suppressedFrames = suppressedFrames;
    this.cadenceShifts = cadenceShifts;
    this.repeatBursts = repeatBursts;
  }

  private recordDirty(index: number): void {
    if (index < 0) return;
    if (this.changedFromIndexAcc === null || index < this.changedFromIndexAcc) {
      this.changedFromIndexAcc = index;
    }
  }

  private isIdEnabled(idKey: string): boolean {
    if (this.config.idSelectionMode === 'subset') {
      return this.checkedSet.has(idKey);
    }
    return !this.uncheckedSet.has(idKey);
  }

  private applyPassFilter(ann: FrameBehaviorAnnotation, nextPass: boolean): boolean {
    if (ann.passesFilter === nextPass) return false;
    ann.passesFilter = nextPass;
    if (nextPass) this.visibleFrames++;
    else this.visibleFrames--;
    return true;
  }

  private markAsContext(annIndex: number, idEnabled: boolean): void {
    if (!idEnabled) return;
    const ann = this.annotations[annIndex];
    if (ann && !ann.passesFilter) {
      ann.passesFilter = true;
      ann.isContextFrame = true;
      this.visibleFrames++;
      this.recordDirty(annIndex);
    }
  }

  private evaluateBasePass(ann: FrameBehaviorAnnotation, idKey: string): boolean {
    if (!this.isIdEnabled(idKey)) return false;

    if (this.hasRules) {
      if (this.effectiveRuleMode === 'include' && !ann.ruleMatched) return false;
      if (this.effectiveRuleMode === 'exclude' && ann.suppressedByRule) return false;
    }

    if (this.config.cadence.mode === 'exclude' && ann.isCadenceShift) return false;
    if (this.config.burst.mode === 'exclude' && ann.isRepeatBurst) return false;

    if (this.anyShowOnlyDetector) {
      const cadenceHit = this.cadenceShowOnly && ann.isCadenceShift;
      const burstHit = this.burstShowOnly && ann.isRepeatBurst;
      return cadenceHit || burstHit;
    }

    return true;
  }

  private updateAutoMaskForId(idKey: string): void {
    const streams = this.idStreams.get(idKey);
    const combined = new Set<number>();
    streams?.forEach(streamKey => {
      const mask = this.autoMaskByStream.get(streamKey);
      mask?.forEach(b => combined.add(b));
    });

    if (combined.size > 0) this.autoMaskById.set(idKey, combined);
    else this.autoMaskById.delete(idKey);

    const summary = this.idSummaries.get(idKey);
    if (summary) {
      summary.autoMaskedBytes = combined.size > 0
        ? Array.from(combined).sort((a, b) => a - b)
        : EMPTY_NUMBERS;
    }
  }

  private updateStreamChurn(f: CANFrame, streamKey: string, idKey: string): void {
    let churn = this.streamChurn.get(streamKey);
    if (!churn) {
      churn = {
        count: 1,
        prevData: f.data,
        changeCounts: new Array(f.data.length).fill(0),
        idKey,
      };
      this.streamChurn.set(streamKey, churn);

      let streams = this.idStreams.get(idKey);
      if (!streams) {
        streams = new Set<string>();
        this.idStreams.set(idKey, streams);
      }
      streams.add(streamKey);
    } else {
      churn.count++;
      const len = Math.max(churn.changeCounts.length, f.data.length);
      while (churn.changeCounts.length < len) churn.changeCounts.push(0);
      for (let b = 0; b < f.data.length; b++) {
        if (churn.prevData[b] !== undefined && churn.prevData[b] !== f.data[b]) {
          churn.changeCounts[b]++;
        }
      }
      churn.prevData = f.data;
    }

    if (!this.config.autoIgnoreCounters || churn.count < MIN_CHURN_FRAMES) return;

    const transitions = churn.count - 1;
    const masked = new Set<number>();
    for (let b = 0; b < churn.changeCounts.length; b++) {
      if (churn.changeCounts[b] / transitions > CHURN_THRESHOLD) {
        masked.add(b);
      }
    }

    const previous = this.autoMaskByStream.get(streamKey);
    if (masked.size === 0) {
      if (previous) {
        this.autoMaskByStream.delete(streamKey);
        this.combinedMaskCache.delete(streamKey);
        this.counterMaskArrayCache.delete(streamKey);
        this.updateAutoMaskForId(idKey);
      }
      return;
    }

    if (!previous || !setsEqual(previous, masked)) {
      this.autoMaskByStream.set(streamKey, masked);
      this.combinedMaskCache.delete(streamKey);
      this.counterMaskArrayCache.delete(streamKey);
      this.updateAutoMaskForId(idKey);
    }
  }

  private getIgnoredMask(streamKey: string, decimalId: number): Set<number> {
    const cached = this.combinedMaskCache.get(streamKey);
    if (cached) return cached;

    const combined = new Set<number>(this.manualMasks.globalBytes);
    const manualForId = this.manualMasks.byId.get(decimalId);
    if (manualForId) manualForId.forEach(b => combined.add(b));
    const autoForStream = this.autoMaskByStream.get(streamKey);
    if (autoForStream) autoForStream.forEach(b => combined.add(b));

    this.combinedMaskCache.set(streamKey, combined);
    this.counterMaskArrayCache.delete(streamKey);
    return combined;
  }

  private getCounterMaskedBytes(streamKey: string, ignoredMask: Set<number>): number[] {
    let sorted = this.counterMaskArrayCache.get(streamKey);
    if (!sorted) {
      sorted = ignoredMask.size > 0
        ? Array.from(ignoredMask).sort((a, b) => a - b)
        : EMPTY_NUMBERS;
      this.counterMaskArrayCache.set(streamKey, sorted);
    }
    return sorted;
  }

  private getOrCreateSummary(f: CANFrame, idKey: string): IdBehaviorSummary {
    let summary = this.idSummaries.get(idKey);
    if (!summary) {
      const autoBytes = this.autoMaskById.get(idKey);
      const manualForId = new Set<number>(this.manualMasks.globalBytes);
      this.manualMasks.byId.get(f.decimalId)?.forEach(b => manualForId.add(b));
      summary = {
        idKey,
        decimalId: f.decimalId,
        cadenceShiftCount: 0,
        repeatBurstCount: 0,
        autoMaskedBytes: autoBytes ? Array.from(autoBytes).sort((a, b) => a - b) : EMPTY_NUMBERS,
        manualMaskedBytes: manualForId.size > 0
          ? Array.from(manualForId).sort((a, b) => a - b)
          : EMPTY_NUMBERS,
        ruleMatchCount: 0,
        suppressedFrameCount: 0,
        latestSuppressedBytes: EMPTY_NUMBERS,
        latestEffectiveChangedBytes: EMPTY_BOOLEANS,
        latestIsCadenceShift: false,
        latestIsRepeatBurst: false,
      };
      this.idSummaries.set(idKey, summary);
    }
    return summary;
  }

  private processFrame(f: CANFrame): void {
    const i = this.annotations.length;
    const idKey = normalizeCanIdKey(f.id);
    const streamKey = `${f.bus}:${f.decimalId}`;

    this.updateStreamChurn(f, streamKey, idKey);
    const ignoredMask = this.getIgnoredMask(streamKey, f.decimalId);
    const counterMaskedBytes = this.getCounterMaskedBytes(streamKey, ignoredMask);

    let tracker = this.trackers.get(streamKey);
    if (!tracker) {
      tracker = {
        idKey,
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
        currentRunPrevAnnIndex: -1,
        frameIndices: [],
        awaitingContext: false,
      };
      this.trackers.set(streamKey, tracker);
    }

    const prevFrame = tracker.prevFrame;
    const summary = this.getOrCreateSummary(f, idKey);

    // 1. Raw & unmasked changed bytes relative to previous frame on same (bus, ID)
    const rawChanged: boolean[] = new Array(f.data.length);
    for (let b = 0; b < f.data.length; b++) {
      rawChanged[b] = prevFrame
        ? prevFrame.data[b] !== undefined && prevFrame.data[b] !== f.data[b]
        : Boolean(f.changedBytes?.[b]);
    }
    const unmaskedChangedIndices: number[] = [];
    for (let b = 0; b < rawChanged.length; b++) {
      if (rawChanged[b] && !ignoredMask.has(b)) unmaskedChangedIndices.push(b);
    }

    // 2. Evaluate Unified Rules
    let ruleMatched = false;
    let ruleMatchedBytes: number[] = EMPTY_NUMBERS;
    let matchedStatelessExclude = false;
    let matchedAnyTransitionRule = false;
    let matchedKnownTransitionBytes: Set<number> | null = null;

    if (this.hasRules) {
      const ruleMatchedBytesSet = new Set<number>();
      const knownTransitionSet = new Set<number>();

      for (const rule of this.parsedRules.rules) {
        if (rule.type === 'payload') {
          const res = evaluatePayloadPatternRule(rule, f);
          if (res.matched) {
            ruleMatched = true;
            res.matchedBytes.forEach(b => ruleMatchedBytesSet.add(b));
            if (this.effectiveRuleMode === 'exclude' || rule.negated) {
              matchedStatelessExclude = true;
            }
          }
        } else {
          const res = evaluateScopedRule(rule, f, prevFrame, ignoredMask);
          if (res.matched) {
            ruleMatched = true;
            res.matchedBytes.forEach(b => ruleMatchedBytesSet.add(b));
            if (this.effectiveRuleMode === 'exclude' || rule.negated) {
              if (rule.hasTransition) {
                matchedAnyTransitionRule = true;
                res.matchedTransitionBytes.forEach(b => knownTransitionSet.add(b));
              } else {
                matchedStatelessExclude = true;
              }
            }
          }
        }
      }

      if (ruleMatchedBytesSet.size > 0) {
        ruleMatchedBytes = Array.from(ruleMatchedBytesSet).sort((a, b) => a - b);
      }
      if (knownTransitionSet.size > 0) {
        matchedKnownTransitionBytes = knownTransitionSet;
      }
    }

    // Known-change ("notch") suppression for Exclude mode
    let suppressedByRule = false;
    let suppressedBytes: number[] = EMPTY_NUMBERS;

    if (matchedStatelessExclude) {
      suppressedByRule = true;
    } else if (matchedAnyTransitionRule && matchedKnownTransitionBytes) {
      const knownSet = matchedKnownTransitionBytes;
      const otherUnexpectedChange = unmaskedChangedIndices.some(b => !knownSet.has(b));
      if (!otherUnexpectedChange) {
        suppressedByRule = true;
      } else {
        suppressedBytes = [];
        knownSet.forEach(b => suppressedBytes.push(b));
        suppressedBytes.sort((a, b) => a - b);
      }
    }

    let effectiveChangedBytes: boolean[];
    if (suppressedBytes.length === 0) {
      effectiveChangedBytes = rawChanged;
    } else {
      const suppressedSet = new Set<number>(suppressedBytes);
      effectiveChangedBytes = rawChanged.map((changed, idx) => changed && !suppressedSet.has(idx));
    }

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
          const isSteadyBaseline = median >= 5 && jitterRatio <= Math.max(0.15, this.toleranceRatio * 0.6);

          if (isSteadyBaseline) {
            const relDiff = Math.abs(deltaMs - median) / median;
            if (relDiff > this.toleranceRatio) {
              isCadenceShift = true;
              cadenceBaselineMs = Number(median.toFixed(1));
              cadenceDeltaMs = Number(deltaMs.toFixed(1));
              tracker.awaitingRecovery = true;
              tracker.lastShiftBaselineMs = median;
              tracker.lastShiftDeltaMs = deltaMs;
            } else if (tracker.awaitingRecovery) {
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
      tracker.currentRunPrevAnnIndex = tracker.frameIndices.length > 0
        ? tracker.frameIndices[tracker.frameIndices.length - 1]
        : -1;
    } else if (maskedKey === tracker.currentRunKey) {
      tracker.currentRunIndices.push(i);
    } else {
      const endedLen = tracker.currentRunIndices.length;
      if (
        tracker.prevRunKey !== null &&
        endedLen >= this.config.burst.minRepeats &&
        endedLen <= this.config.burst.maxRepeats
      ) {
        const cmdBytes = tracker.currentRunCommandBytes;
        for (const runIdx of tracker.currentRunIndices) {
          const ann = this.annotations[runIdx];
          if (!ann) continue;
          ann.isRepeatBurst = true;
          ann.burstRunLength = endedLen;
          ann.burstCommandBytes = cmdBytes;
          this.repeatBursts++;
          this.recordDirty(runIdx);

          if (this.config.burst.mode === 'exclude' || this.config.burst.mode === 'show_only') {
            const nextPass = this.evaluateBasePass(ann, tracker.idKey);
            if (this.applyPassFilter(ann, nextPass) && nextPass) {
              ann.isContextFrame = false;
            }
          }
        }
        summary.repeatBurstCount++;

        if (this.burstShowOnly && this.config.burst.includeContext) {
          if (tracker.currentRunPrevAnnIndex >= 0) {
            this.markAsContext(tracker.currentRunPrevAnnIndex, this.isIdEnabled(tracker.idKey));
          }
          // The current frame is the next occurrence of this stream after the burst
          tracker.awaitingContext = true;
        }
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
      tracker.currentRunPrevAnnIndex = tracker.frameIndices.length > 0
        ? tracker.frameIndices[tracker.frameIndices.length - 1]
        : -1;
    }

    const annotation: FrameBehaviorAnnotation = {
      frameIndex: i,
      ruleMatched,
      ruleMatchedBytes,
      suppressedByRule,
      suppressedBytes,
      counterMaskedBytes,
      isCadenceShift,
      isCadenceRecovery,
      cadenceBaselineMs,
      cadenceDeltaMs,
      isRepeatBurst: false,
      burstCommandBytes: EMPTY_NUMBERS,
      isContextFrame: false,
      effectiveChangedBytes,
      passesFilter: false,
    };

    // 5. Final visibility + ±1 context expansion for Show Only detectors
    const contextFromPrev = tracker.awaitingContext;
    tracker.awaitingContext = false;

    let pass = this.evaluateBasePass(annotation, idKey);
    if (!pass && contextFromPrev && this.isIdEnabled(idKey)) {
      pass = true;
      annotation.isContextFrame = true;
    }
    annotation.passesFilter = pass;

    if (this.anyShowOnlyDetector) {
      const cadenceHit = this.cadenceShowOnly && annotation.isCadenceShift;
      const wantPrevContext = cadenceHit && this.config.cadence.includeContext;
      if (wantPrevContext) {
        const prevAnnIndex = tracker.frameIndices.length > 0
          ? tracker.frameIndices[tracker.frameIndices.length - 1]
          : -1;
        if (prevAnnIndex >= 0) {
          this.markAsContext(prevAnnIndex, this.isIdEnabled(idKey));
        }
        tracker.awaitingContext = true;
      }
    }

    this.annotations.push(annotation);
    this.annotationIdKeys.push(idKey);
    if (annotation.passesFilter) this.visibleFrames++;
    if (ruleMatched) this.ruleMatches++;
    if (suppressedByRule) this.suppressedFrames++;
    if (isCadenceShift) this.cadenceShifts++;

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
}
