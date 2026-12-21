import React, { useState, useMemo } from 'react';
import {
  Film, Zap, Sliders, Sparkles, Shield, GitMerge, Compass
} from 'lucide-react';
import { Button, Card, Chip, Input } from '@heroui/react';
import { CANFrame, OfflineBaselineAnalysisResult } from '../types';
import { analyzeEventWindowAgainstBaseline, describeBitDifference } from '../utils/baselineAnalysis';
import { ValueCorrelationModal } from './ValueCorrelationModal';

interface PlaybackViewProps {
  frames: CANFrame[];
}

export const PlaybackView: React.FC<PlaybackViewProps> = ({ frames }) => {
  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [currentFrameIdx, setCurrentFrameIdx] = useState(0);

  // Baseline Selection Mode: 'relative' (e.g. N seconds before selected message) vs 'range' (explicit time bracket)
  const [baselineMode, setBaselineMode] = useState<'relative' | 'range'>('relative');
  const [relativePriorSec, setRelativePriorSec] = useState<number>(3.0);
  const [relativeEventSec, setRelativeEventSec] = useState<number>(2.0);

  // Range mode bracket (in seconds)
  const [rangeBaseStart, setRangeBaseStart] = useState<number>(0);
  const [rangeBaseEnd, setRangeBaseEnd] = useState<number>(5.0);
  const [rangeEventStart, setRangeEventStart] = useState<number>(5.0);
  const [rangeEventEnd, setRangeEventEnd] = useState<number>(10.0);

  // Selected message in log table
  const [selectedLogIndex, setSelectedLogIndex] = useState<number>(
    Math.min(frames.length > 20 ? 15 : 0, frames.length - 1)
  );

  // Active analysis tab: 'pulses' | 'shifts' | 'new_ids' | 'masked_counters'
  const [activeAnalysisTab, setActiveAnalysisTab] = useState<'pulses' | 'shifts' | 'new_ids' | 'masked_counters'>('pulses');

  // Value Correlation Modal State
  const [correlatingFrame, setCorrelatingFrame] = useState<CANFrame | null>(null);
  const [correlatingByteIdx, setCorrelatingByteIdx] = useState<number>(0);
  const [isCorrelatorOpen, setIsCorrelatorOpen] = useState<boolean>(false);

  // Total log time
  const totalLogTime = useMemo(() => {
    if (frames.length === 0) return 0;
    return frames[frames.length - 1]?.timestamp || 0;
  }, [frames]);

  const currentFrame = frames[currentFrameIdx] || frames[0];
  const selectedLogFrame = frames[selectedLogIndex] || frames[0];

  // Calculate baseline & event frame indices based on selection mode
  const { baseStartIdx, baseEndIdx, evtStartIdx, evtEndIdx } = useMemo(() => {
    if (frames.length === 0) return { baseStartIdx: 0, baseEndIdx: 0, evtStartIdx: 0, evtEndIdx: 0 };

    if (baselineMode === 'relative') {
      const refTime = selectedLogFrame?.timestamp || 0;
      const baseStartTime = Math.max(0, refTime - relativePriorSec);
      const baseEndTime = refTime;
      const evtStartTime = refTime;
      const evtEndTime = Math.min(totalLogTime, refTime + relativeEventSec);

      const bStart = frames.findIndex(f => f.timestamp >= baseStartTime);
      const bEnd = frames.findIndex(f => f.timestamp >= baseEndTime);
      const eStart = frames.findIndex(f => f.timestamp >= evtStartTime);
      const eEnd = frames.findIndex(f => f.timestamp >= evtEndTime);

      return {
        baseStartIdx: Math.max(0, bStart >= 0 ? bStart : 0),
        baseEndIdx: Math.max(0, bEnd >= 0 ? bEnd : Math.floor(frames.length / 2)),
        evtStartIdx: Math.max(0, eStart >= 0 ? eStart : Math.floor(frames.length / 2)),
        evtEndIdx: Math.min(frames.length - 1, eEnd >= 0 ? eEnd : frames.length - 1)
      };
    } else {
      const bStart = frames.findIndex(f => f.timestamp >= rangeBaseStart);
      const bEnd = frames.findIndex(f => f.timestamp >= rangeBaseEnd);
      const eStart = frames.findIndex(f => f.timestamp >= rangeEventStart);
      const eEnd = frames.findIndex(f => f.timestamp >= rangeEventEnd);

      return {
        baseStartIdx: Math.max(0, bStart >= 0 ? bStart : 0),
        baseEndIdx: Math.max(0, bEnd >= 0 ? bEnd : Math.floor(frames.length / 2)),
        evtStartIdx: Math.max(0, eStart >= 0 ? eStart : Math.floor(frames.length / 2)),
        evtEndIdx: Math.min(frames.length - 1, eEnd >= 0 ? eEnd : frames.length - 1)
      };
    }
  }, [frames, baselineMode, selectedLogFrame, relativePriorSec, relativeEventSec, totalLogTime, rangeBaseStart, rangeBaseEnd, rangeEventStart, rangeEventEnd]);

  // Run offline differential baseline analysis
  const analysis: OfflineBaselineAnalysisResult = useMemo(() => {
    if (frames.length === 0) {
      return {
        baselineRange: { startTime: 0, endTime: 0, startFrameIndex: 0, endFrameIndex: 0, frameCount: 0 },
        eventRange: { startTime: 0, endTime: 0, startFrameIndex: 0, endFrameIndex: 0, frameCount: 0 },
        pulses: [],
        stateShifts: [],
        newEventIds: [],
        maskedCounterBytes: []
      };
    }

    return analyzeEventWindowAgainstBaseline(
      frames,
      baseStartIdx,
      baseEndIdx,
      evtStartIdx,
      evtEndIdx
    );
  }, [frames, baseStartIdx, baseEndIdx, evtStartIdx, evtEndIdx]);

  // Launch Value Correlator for a specific pulse/command
  const openCorrelatorForPulse = (pulse: OfflineBaselineAnalysisResult['pulses'][0]) => {
    const frame: CANFrame = frames[pulse.frameIndex] || {
      id: pulse.canId,
      decimalId: parseInt(pulse.canId, 16) || 0,
      timestamp: pulse.timestamp,
      bus: 1,
      dlc: 8,
      data: [0, 0, 0, 0, 0, 0, 0, 0],
      ascii: '........',
      count: 1
    };

    setCorrelatingFrame(frame);
    setCorrelatingByteIdx(pulse.byteIndex);
    setIsCorrelatorOpen(true);
  };

  return (
    <div className="flex flex-1 select-none flex-col overflow-y-auto bg-background font-sans text-foreground">
      <div className="mx-auto w-full max-w-7xl space-y-6 p-6">

        {/* Header Banner */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-separator pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
              <Film className="size-5 text-accent" />
              <span>CAN Log Playback & Offline Baseline Analyzer</span>
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Isolate unknown button pulses (00 ➔ 40 ➔ 00), persistent state shifts, and command-to-state echoes using relative or time-range baselines
            </p>
          </div>

          <div className="flex items-center gap-1.5 rounded-lg border border-border bg-surface p-1.5">
            <span className="px-2 text-xs font-medium text-muted">Baseline Setup:</span>
            <Button
              size="sm"
              variant={baselineMode === 'relative' ? 'primary' : 'ghost'}
              aria-pressed={baselineMode === 'relative'}
              onPress={() => setBaselineMode('relative')}
            >
              Relative to Selected Message
            </Button>
            <Button
              size="sm"
              variant={baselineMode === 'range' ? 'primary' : 'ghost'}
              aria-pressed={baselineMode === 'range'}
              onPress={() => setBaselineMode('range')}
            >
              Explicit Time Range
            </Button>
          </div>
        </div>

        {/* Baseline & Event Window Configuration Panel */}
        <Card className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-separator pb-3">
            <div className="flex items-center gap-2">
              <Compass className="size-4 text-warning" />
              <span className="text-xs font-bold uppercase tracking-wider text-foreground">
                {baselineMode === 'relative' ? 'Relative Message-Centric Baseline' : 'Explicit Time-Bracket Baseline'}
              </span>
            </div>

            {/* Quick Presets for Relative Mode */}
            {baselineMode === 'relative' ? (
              <div className="flex flex-wrap items-center gap-4 font-mono text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="text-muted">Baseline Prior Window:</span>
                  {[1.0, 2.0, 3.0, 5.0, 10.0].map((sec) => (
                    <Button
                      key={sec}
                      size="sm"
                      variant={relativePriorSec === sec ? 'primary' : 'secondary'}
                      aria-pressed={relativePriorSec === sec}
                      onPress={() => setRelativePriorSec(sec)}
                      className="h-7 min-h-0 px-2 font-mono text-xs font-bold"
                    >
                      {sec}s
                    </Button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-muted">Event Window:</span>
                  {[1.0, 2.0, 5.0].map((sec) => (
                    <Button
                      key={sec}
                      size="sm"
                      variant={relativeEventSec === sec ? 'primary' : 'secondary'}
                      aria-pressed={relativeEventSec === sec}
                      onPress={() => setRelativeEventSec(sec)}
                      className="h-7 min-h-0 px-2 font-mono text-xs font-bold"
                    >
                      +{sec}s
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-4 font-mono text-xs">
                <div className="flex items-center gap-2">
                  <span className="text-muted">Baseline Range:</span>
                  <Input
                    aria-label="Baseline range start"
                    type="number"
                    step="0.5"
                    value={String(rangeBaseStart)}
                    onChange={e => setRangeBaseStart(Number(e.target.value))}
                    className="h-8 min-h-8 w-20 px-2 text-center font-mono text-xs"
                  />
                  <span className="text-muted">to</span>
                  <Input
                    aria-label="Baseline range end"
                    type="number"
                    step="0.5"
                    value={String(rangeBaseEnd)}
                    onChange={e => setRangeBaseEnd(Number(e.target.value))}
                    className="h-8 min-h-8 w-20 px-2 text-center font-mono text-xs"
                  />
                  <span className="text-muted">s</span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-muted">Event Range:</span>
                  <Input
                    aria-label="Event range start"
                    type="number"
                    step="0.5"
                    value={String(rangeEventStart)}
                    onChange={e => setRangeEventStart(Number(e.target.value))}
                    className="h-8 min-h-8 w-20 px-2 text-center font-mono text-xs"
                  />
                  <span className="text-muted">to</span>
                  <Input
                    aria-label="Event range end"
                    type="number"
                    step="0.5"
                    value={String(rangeEventEnd)}
                    onChange={e => setRangeEventEnd(Number(e.target.value))}
                    className="h-8 min-h-8 w-20 px-2 text-center font-mono text-xs"
                  />
                  <span className="text-muted">s</span>
                </div>
              </div>
            )}
          </div>

          {/* Active Ranges Visual Status */}
          <div className="grid grid-cols-1 gap-4 font-mono text-xs md:grid-cols-4">
            <div className="rounded-lg border border-accent/40 bg-background p-3">
              <span className="block text-[10px] font-semibold uppercase text-accent">Baseline Window</span>
              <span className="text-sm font-bold text-foreground">
                +{analysis.baselineRange.startTime.toFixed(3)}s ➔ +{analysis.baselineRange.endTime.toFixed(3)}s
              </span>
              <span className="mt-0.5 block text-[11px] text-muted">
                {analysis.baselineRange.frameCount} frames sampled
              </span>
            </div>

            <div className="rounded-lg border border-warning/30 bg-background p-3">
              <span className="block text-[10px] font-semibold uppercase text-warning">Event Target Window</span>
              <span className="text-sm font-bold text-foreground">
                +{analysis.eventRange.startTime.toFixed(3)}s ➔ +{analysis.eventRange.endTime.toFixed(3)}s
              </span>
              <span className="mt-0.5 block text-[11px] text-muted">
                {analysis.eventRange.frameCount} event frames inspected
              </span>
            </div>

            <div className="rounded-lg border border-success/30 bg-background p-3">
              <span className="block text-[10px] font-semibold uppercase text-success">Pulses & Transitions</span>
              <span className="text-base font-bold text-success">
                {analysis.pulses.length} Pulses | {analysis.stateShifts.length} Shifts
              </span>
              <span className="mt-0.5 block text-[11px] text-muted">
                Transient 00 ➔ 40 ➔ 00 isolated
              </span>
            </div>

            <div className="rounded-lg border border-border bg-background p-3">
              <span className="block text-[10px] font-semibold uppercase text-muted">Masked Alive Counters</span>
              <span className="text-base font-bold text-foreground">
                {analysis.maskedCounterBytes.length} bytes masked
              </span>
              <span className="mt-0.5 block text-[11px] text-muted">
                0-15 cycling nibbles ignored
              </span>
            </div>
          </div>
        </Card>

        {/* Differential Results & Pulses Inspector */}
        <Card className="overflow-hidden">
          {/* Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator px-5 pt-4">
            <div className="flex flex-wrap items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                aria-pressed={activeAnalysisTab === 'pulses'}
                onPress={() => setActiveAnalysisTab('pulses')}
                className={`gap-2 rounded-b-none border-b-2 ${
                  activeAnalysisTab === 'pulses'
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-transparent text-muted'
                }`}
              >
                <Zap className="size-3.5" />
                <span>Momentary Button Pulses ({analysis.pulses.length})</span>
              </Button>

              <Button
                size="sm"
                variant="ghost"
                aria-pressed={activeAnalysisTab === 'shifts'}
                onPress={() => setActiveAnalysisTab('shifts')}
                className={`gap-2 rounded-b-none border-b-2 ${
                  activeAnalysisTab === 'shifts'
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-transparent text-muted'
                }`}
              >
                <Sliders className="size-3.5" />
                <span>Persistent State Shifts ({analysis.stateShifts.length})</span>
              </Button>

              <Button
                size="sm"
                variant="ghost"
                aria-pressed={activeAnalysisTab === 'new_ids'}
                onPress={() => setActiveAnalysisTab('new_ids')}
                className={`gap-2 rounded-b-none border-b-2 ${
                  activeAnalysisTab === 'new_ids'
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-transparent text-muted'
                }`}
              >
                <Sparkles className="size-3.5" />
                <span>New Event IDs ({analysis.newEventIds.length})</span>
              </Button>

              <Button
                size="sm"
                variant="ghost"
                aria-pressed={activeAnalysisTab === 'masked_counters'}
                onPress={() => setActiveAnalysisTab('masked_counters')}
                className={`gap-2 rounded-b-none border-b-2 ${
                  activeAnalysisTab === 'masked_counters'
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-transparent text-muted'
                }`}
              >
                <Shield className="size-3.5" />
                <span>Masked Noise / Counters ({analysis.maskedCounterBytes.length})</span>
              </Button>
            </div>

            <span className="pb-3 font-mono text-[11px] text-muted">
              E-GMP Bit-Level Edge & Pulse Extraction
            </span>
          </div>

          {/* Tab Content */}
          <div className="p-5">
            {activeAnalysisTab === 'pulses' && (
              <div className="space-y-3">
                {analysis.pulses.length === 0 ? (
                  <div className="rounded-lg border border-border bg-surface-secondary/40 py-12 text-center text-muted">
                    <p className="text-sm font-semibold text-foreground">No momentary pulses detected in this event window.</p>
                    <p className="mt-1 text-xs text-muted">
                      Try widening the event window or clicking on another log message where the button was pressed.
                    </p>
                  </div>
                ) : (
                  analysis.pulses.map((pulse, idx) => {
                    const hexBase = pulse.baselineValue.toString(16).toUpperCase().padStart(2, '0');
                    const hexPeak = pulse.spikedValue.toString(16).toUpperCase().padStart(2, '0');
                    const hexRet = pulse.returnedValue.toString(16).toUpperCase().padStart(2, '0');
                    const bitDetail = describeBitDifference(pulse.baselineValue, pulse.spikedValue);

                    return (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface-secondary/70 p-4 font-mono text-xs transition hover:border-accent/50"
                      >
                        <div className="flex items-center gap-4">
                          <div className="min-w-[70px] rounded-lg border border-accent/30 bg-accent-soft p-2.5 text-center text-accent">
                            <span className="block font-sans text-[10px] font-semibold text-muted">CAN ID</span>
                            <span className="text-sm font-bold">{pulse.canId}</span>
                          </div>

                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-foreground">
                                Byte D{pulse.byteIndex + 1} Spiked & Returned
                              </span>
                              <Chip size="sm" variant="soft" color="warning">
                                <Chip.Label className="font-mono font-bold">{bitDetail}</Chip.Label>
                              </Chip>
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-3 text-muted">
                              <span>
                                Pulse: <strong className="text-muted">0x{hexBase}</strong> ➔ <strong className="text-sm font-bold text-warning">0x{hexPeak}</strong> ➔ <strong className="text-muted">0x{hexRet}</strong>
                              </span>
                              <span>•</span>
                              <span>Duration: <strong className="text-foreground">{pulse.durationMs} ms</strong></span>
                              <span>•</span>
                              <span>Time: <strong className="text-foreground">+{pulse.timestamp.toFixed(3)}s</strong> (Frame #{pulse.frameIndex})</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            onPress={() => setSelectedLogIndex(pulse.frameIndex)}
                          >
                            Jump to Frame
                          </Button>

                          <Button
                            size="sm"
                            variant="primary"
                            onPress={() => openCorrelatorForPulse(pulse)}
                          >
                            <GitMerge className="size-3.5" />
                            <span>Find Value Echoes</span>
                          </Button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {activeAnalysisTab === 'shifts' && (
              <div className="space-y-3">
                {analysis.stateShifts.length === 0 ? (
                  <div className="rounded-lg border border-border bg-surface-secondary/40 py-12 text-center text-muted">
                    <p className="text-sm font-semibold text-foreground">No persistent state shifts detected in this window.</p>
                  </div>
                ) : (
                  analysis.stateShifts.map((shift, idx) => (
                    <div
                      key={idx}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-secondary/70 p-4 font-mono text-xs"
                    >
                      <div className="flex items-center gap-4">
                        <div className="rounded-lg border border-accent/30 bg-accent-soft p-2 font-bold text-accent">
                          {shift.canId}
                        </div>
                        <div>
                          <div className="text-sm font-bold text-foreground">
                            Byte D{shift.byteIndex + 1} Shifted to New Steady State
                          </div>
                          <div className="mt-1 text-muted">
                            Transition: 0x{shift.fromValue.toString(16).toUpperCase().padStart(2, '0')} ➔ 0x{shift.toValue.toString(16).toUpperCase().padStart(2, '0')} at +{shift.firstTransitionTime.toFixed(3)}s
                          </div>
                        </div>
                      </div>

                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() => setSelectedLogIndex(shift.frameIndex)}
                      >
                        Inspect Transition
                      </Button>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeAnalysisTab === 'new_ids' && (
              <div className="space-y-3">
                {analysis.newEventIds.length === 0 ? (
                  <div className="rounded-lg border border-border bg-surface-secondary/40 py-12 text-center text-muted">
                    <p className="text-sm font-semibold text-foreground">No new CAN IDs appeared during the event window.</p>
                    <p className="mt-1 text-xs text-muted">All messages were already broadcasting in steady-state baseline.</p>
                  </div>
                ) : (
                  analysis.newEventIds.map((item, idx) => (
                    <div key={idx} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-secondary/70 p-4 font-mono text-xs">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="text-sm font-bold text-accent">{item.canId}</span>
                        <span className="font-sans text-foreground">{item.name || 'Event Message'}</span>
                        <span className="text-muted">First seen at +{item.firstSeenTime.toFixed(3)}s</span>
                      </div>
                      <span className="font-semibold text-muted">{item.count} frames</span>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeAnalysisTab === 'masked_counters' && (
              <div className="space-y-3">
                {analysis.maskedCounterBytes.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted">
                    No rolling counters or high-jitter bytes flagged in baseline.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3 font-mono text-xs">
                    {analysis.maskedCounterBytes.map((m, idx) => (
                      <div key={idx} className="flex items-center justify-between rounded-lg border border-border bg-surface-secondary/50 p-3">
                        <span className="font-bold text-accent">{m.canId} D{m.byteIndex + 1}</span>
                        <span className="text-[11px] text-muted">{m.pattern}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>

        {/* Replay Scrubber & Log Table */}
        <Card className="space-y-6 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted">Playback Timeline</span>
              <div className="font-mono text-xl font-bold text-foreground">
                +{currentFrame?.timestamp?.toFixed(3) || '0.000'}s / +{totalLogTime.toFixed(3)}s
                <span className="ml-3 text-xs font-normal text-muted">
                  (Frame #{currentFrameIdx + 1} of {frames.length})
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {[0.2, 0.5, 1, 2, 5].map(spd => (
                <Button
                  key={spd}
                  size="sm"
                  variant={playbackSpeed === spd ? 'primary' : 'secondary'}
                  aria-pressed={playbackSpeed === spd}
                  onPress={() => setPlaybackSpeed(spd)}
                  className="h-7 min-h-0 px-2.5 font-mono text-xs font-bold"
                >
                  {spd}x
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <input
              type="range"
              min={0}
              max={Math.max(0, frames.length - 1)}
              value={currentFrameIdx}
              onChange={e => {
                const idx = Number(e.target.value);
                setCurrentFrameIdx(idx);
                setSelectedLogIndex(idx);
              }}
              className="h-2 w-full cursor-pointer accent-accent"
            />
            <div className="flex justify-between font-mono text-[11px] text-muted">
              <span>0.000s</span>
              <span>+{(totalLogTime / 2).toFixed(3)}s</span>
              <span>+{totalLogTime.toFixed(3)}s</span>
            </div>
          </div>

          {/* Interactive Frame Browser Table */}
          <div className="overflow-hidden rounded-lg border border-border">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-secondary px-4 py-2.5 text-xs text-muted">
              <span className="font-semibold text-foreground">Recorded Frame Stream (Click any frame to set as Baseline Event Center)</span>
              <span>Showing {frames.length} frames</span>
            </div>

            <div className="max-h-64 overflow-y-auto font-mono text-xs">
              <table className="w-full border-collapse text-left">
                <thead className="sticky top-0 border-b border-border bg-surface-secondary text-muted">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Time</th>
                    <th className="px-3 py-2">CAN ID</th>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">DLC</th>
                    <th className="px-3 py-2">Data Bytes</th>
                    <th className="px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator">
                  {frames.slice(0, 100).map((f, idx) => {
                    const isSelected = selectedLogIndex === idx;
                    return (
                      <tr
                        key={idx}
                        onClick={() => setSelectedLogIndex(idx)}
                        className={`cursor-pointer transition ${
                          isSelected ? 'bg-accent-soft font-bold text-foreground' : 'text-muted hover:bg-surface-secondary/60'
                        }`}
                      >
                        <td className="px-3 py-1.5 text-muted">#{idx + 1}</td>
                        <td className="px-3 py-1.5 text-muted">+{f.timestamp.toFixed(4)}s</td>
                        <td className="px-3 py-1.5 font-bold text-accent">{f.id}</td>
                        <td className="px-3 py-1.5 font-sans text-foreground">{f.name || 'CAN_FRAME'}</td>
                        <td className="px-3 py-1.5 text-muted">{f.dlc}</td>
                        <td className="px-3 py-1.5">
                          <div className="flex space-x-1 font-mono">
                            {f.data.map((b, bIdx) => (
                              <span key={bIdx} className="rounded border border-border bg-surface px-1 text-[11px] text-foreground">
                                {b.toString(16).toUpperCase().padStart(2, '0')}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedLogIndex(idx);
                            }}
                            className="rounded bg-accent-soft px-2 py-0.5 font-sans text-[10px] font-semibold text-accent transition hover:bg-accent hover:text-accent-foreground"
                          >
                            Set as Event Center
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </Card>

      </div>

      {/* Value Correlation Modal */}
      {correlatingFrame && (
        <ValueCorrelationModal
          isOpen={isCorrelatorOpen}
          onClose={() => setIsCorrelatorOpen(false)}
          commandFrame={correlatingFrame}
          commandByteIdx={correlatingByteIdx}
          allFrames={frames}
        />
      )}
    </div>
  );
};
