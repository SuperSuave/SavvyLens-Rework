import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { 
  Search, Trash2, Filter, ArrowUpRight, ArrowDownLeft, 
  Shield, Eye, Zap, Bookmark as BookmarkIcon, Sparkles, SlidersHorizontal, 
  BrainCircuit, GitMerge, Clock, Activity, Info, ListFilter, Check, X,
  Radio, Gauge, Hash, RefreshCw, History, ChevronLeft, ChevronRight,
  Pause, Play, Table as TableIcon, Layers, ArrowRight, Maximize2, Minimize2,
  PanelLeftOpen, PanelLeftClose, Repeat, Download
} from 'lucide-react';
import { CANFrame, DBCMessage, CANMessageTrigger } from '../types';
import { 
  analyzeFrameSignals, 
  analyzeSurroundingCorrelations, 
  FrameSignalAnalysis, 
  CorrelatedEvent,
  InferredSignalType 
} from '../utils/signalAnalysis';
import { ValueCorrelationModal } from './ValueCorrelationModal';
import { describeBitDifference } from '../utils/baselineAnalysis';
import {
  BehaviorFilterConfig,
  FrameBehaviorAnnotation,
  IdBehaviorSummary,
  analyzeFrameBehaviors,
  loadSavedFilterConfig,
  saveFilterConfigToStorage,
  normalizeCanIdKey,
  appendFilterRule,
  appendManualIgnoreByte,
} from '../utils/canBehaviorFilter';
import { FilterSidebarPanel, DiscoveredCanIdItem } from './FilterSidebarPanel';
import { ByteContextMenu, ByteContextMenuState } from './ByteContextMenu';
import { decodeDbcSignal, getSignalByteSpan, lengthToDlc } from '../utils/canFd';

export interface SnifferIdRow {
  id: string;
  decimalId: number;
  name?: string;
  bus: number;
  dlc: number;
  rawDlc?: number;
  isFd?: boolean;
  brs?: boolean;
  esi?: boolean;
  data: number[];
  prevData?: number[];
  changedBytes: boolean[];
  changedBits: number[];
  byteDeltas: number[]; // 1 = increased (green), -1 = decreased (red), 0 = unchanged
  timestamp: number;
  lastDeltaSec: number;
  periodMs: number;
  freqHz: number;
  count: number;
  ascii: string;
  isNewId?: boolean;
  frame: CANFrame;
  latestAnnotation?: FrameBehaviorAnnotation;
  behaviorSummary?: IdBehaviorSummary;
}

export interface MessageStateItem {
  frame: CANFrame;
  relativeOffset: number; // -5 to +5
  deltaMs: number; // relative to selectedFrame
  changedBytesFromSelected: boolean[];
  changedBitsFromSelected: number[];
  changedBytesFromPrior: boolean[];
}

export interface MessageStateHistory {
  prevStates: MessageStateItem[];
  currentState: MessageStateItem | null;
  nextStates: MessageStateItem[];
  totalOccurrences: number;
  currentIndex: number;
  allIdFrames: CANFrame[];
}

// Splits queries separated by commas or spaces, honoring quotes and handling byte syntax like D1:24 or D1=24
export function parseSearchTokens(query: string): string[] {
  if (!query || !query.trim()) return [];
  // Normalize colons and equals with whitespace e.g. "D1: 24" -> "D1:24", "d1 = 0x24" -> "d1:0x24"
  const normalized = query.trim().replace(/([a-zA-Z0-9]+)\s*[:=]\s*/g, '$1:');

  // Split on comma or whitespace, while supporting quotes
  const matches = normalized.match(/"([^"]+)"|'([^']+)'|([^,\s]+)/g);
  if (!matches) return [];

  return matches
    .map(m => m.replace(/^["']|["']$/g, '').trim())
    .filter(Boolean);
}

// Matches target (CANFrame or SnifferIdRow) against parsed search tokens
export function matchSearchQuery(
  rawTokens: string[],
  target: {
    id: string;
    decimalId: number;
    name?: string;
    data: number[];
    ascii: string;
  }
): boolean {
  if (rawTokens.length === 0) return true;

  // Frame matches if ANY token matches (OR behavior for multiple searches)
  return rawTokens.some(token => {
    const t = token.toLowerCase();

    // Support compound search using '+' (e.g. 0x180+D1:40)
    if (t.includes('+')) {
      const subTokens = t.split('+').filter(Boolean);
      return subTokens.every(sub => matchSingleSearchToken(sub, target));
    }

    return matchSingleSearchToken(t, target);
  });
}

function matchSingleSearchToken(
  t: string,
  target: {
    id: string;
    decimalId: number;
    name?: string;
    data: number[];
    ascii: string;
  }
): boolean {
  if (!t) return true;

  // 1. D1 - D64 Byte Matcher (1-indexed: D1 is byte 0, D64 is byte 63)
  // Syntax: D1:24, d10:0x24, D16=ff, D64:0, etc.
  const dMatch = t.match(/^d([1-9]|[1-5][0-9]|6[0-4])[:=](?:0x)?([0-9a-f]{1,2})$/i);
  if (dMatch) {
    const byteIdx = parseInt(dMatch[1], 10) - 1;
    const expectedByte = parseInt(dMatch[2], 16);
    return target.data[byteIdx] === expectedByte;
  }

  // Also support legacy b0 - b63 (0-indexed: b0 is byte 0, b63 is byte 63)
  const bMatch = t.match(/^b([0-9]|[1-5][0-9]|6[0-3])[:=](?:0x)?([0-9a-f]{1,2})$/i);
  if (bMatch) {
    const byteIdx = parseInt(bMatch[1], 10);
    const expectedByte = parseInt(bMatch[2], 16);
    return target.data[byteIdx] === expectedByte;
  }

  // 2. data: Hex Payload Pattern Search (e.g. data:dead, data:01 02)
  if (t.startsWith('data:')) {
    const hexPattern = t.slice(5).replace(/[\s:]+/g, '');
    const frameHex = target.data.map(b => b.toString(16).padStart(2, '0')).join('');
    return frameHex.includes(hexPattern);
  }

  // 3. id: Explicit ID Search (e.g. id:123 or id:0x123)
  if (t.startsWith('id:')) {
    const queryId = t.slice(3).replace(/^0x/, '');
    const normFrameId = target.id.toLowerCase().replace(/^0x/, '');
    return normFrameId.includes(queryId) || target.decimalId.toString().includes(queryId);
  }

  // 4. Standard Multi-field Search
  const normToken = t.replace(/^0x/, '');
  const normFrameId = target.id.toLowerCase().replace(/^0x/, '');
  const hexDataNoSpaces = target.data.map(b => b.toString(16).padStart(2, '0')).join('');
  const hexDataSpaced = target.data.map(b => b.toString(16).padStart(2, '0')).join(' ');

  return (
    normFrameId.includes(normToken) ||
    target.decimalId.toString().includes(t) ||
    (target.name && target.name.toLowerCase().includes(t)) ||
    hexDataNoSpaces.includes(t.replace(/\s+/g, '')) ||
    hexDataSpaced.includes(t) ||
    target.ascii.toLowerCase().includes(t)
  );
}

interface LiveSnifferViewProps {
  frames: CANFrame[];
  onClearFrames: () => void;
  dbcMessages: DBCMessage[];
  onSendCustomFrame: (
    id: string,
    data: number[],
    options?: { isFd?: boolean; brs?: boolean; esi?: boolean; intervalMs?: number }
  ) => void;
  onQuickBookmark?: () => void;
  onBookmarkFromFrame?: (frame: CANFrame, correlatedIds: string[]) => void;
  onAddCanTrigger?: (trigger: CANMessageTrigger) => void;
  initialSearchTerm?: string;
  isCapturing?: boolean;
  onToggleCapture?: () => void;
  playbackFrame?: CANFrame | null;
  isPlaybackActive?: boolean;
  playbackTime?: number;
  onFilteredFramesChange?: (filteredFrames: CANFrame[]) => void;
  onExportFilteredLogs?: (filteredFrames: CANFrame[]) => void;
  onNotify?: (message: string) => void;
}

type FilterMode = 'all' | 'changed' | 'diverged' | 'new_ids' | 'fd' | 'rx' | 'tx';
type InspectorTab = 'states' | 'matrix' | 'signal_types' | 'correlations';

export const LiveSnifferView: React.FC<LiveSnifferViewProps> = ({
  frames,
  onClearFrames,
  dbcMessages,
  onSendCustomFrame,
  onQuickBookmark,
  onBookmarkFromFrame,
  onAddCanTrigger,
  initialSearchTerm = '',
  isCapturing = true,
  onToggleCapture,
  playbackFrame,
  isPlaybackActive = false,
  playbackTime,
  onFilteredFramesChange,
  onExportFilteredLogs,
  onNotify,
}) => {
  const [searchTerm, setSearchTerm] = useState(initialSearchTerm);
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [highlightChanges, setHighlightChanges] = useState(true);
  const [isFilterSidebarOpen, setIsFilterSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1100 : true
  );
  const [behaviorConfig, setBehaviorConfig] = useState<BehaviorFilterConfig>(() => loadSavedFilterConfig());
  const [byteContextMenu, setByteContextMenu] = useState<ByteContextMenuState | null>(null);
  const [selectedFrame, setSelectedFrame] = useState<CANFrame | null>(null);
  const [isInspectorOpen, setIsInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('states');
  const [stateViewMode, setStateViewMode] = useState<'timeline' | 'table'>('timeline');
  const [isInspectorExpanded, setIsInspectorExpanded] = useState(false);
  const [correlationWindowMs, setCorrelationWindowMs] = useState<number>(500);
  const [isMappingTrigger, setIsMappingTrigger] = useState(false);
  const [mapByteChoice, setMapByteChoice] = useState<number>(1); // D1 - D8
  const [mapTriggerName, setMapTriggerName] = useState('');

  // Persist behavior filter configuration automatically across sessions
  useEffect(() => {
    saveFilterConfigToStorage(behaviorConfig);
  }, [behaviorConfig]);

  const handleSelectFrame = useCallback((frame: CANFrame) => {
    setSelectedFrame(frame);
    setIsInspectorOpen(true);
  }, []);

  const handleCloseInspector = useCallback((e?: React.MouseEvent) => {
    if (e) {
      e.stopPropagation();
      e.preventDefault();
    }
    setSelectedFrame(null);
    setIsInspectorOpen(false);
    setIsInspectorExpanded(false);
  }, []);

  // Keyboard shortcut: Esc key exits full window or closes inspector
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isInspectorExpanded) {
          setIsInspectorExpanded(false);
        } else if (isInspectorOpen) {
          handleCloseInspector();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isInspectorExpanded, isInspectorOpen, handleCloseInspector]);

  // Performance Modes: 'trace' (Chronological virtualized stream - default) or 'sniffer' (Grouped by ID)
  const [viewMode, setViewMode] = useState<'trace' | 'sniffer'>('trace');
  const [snifferSortBy, setSnifferSortBy] = useState<'id' | 'period' | 'count' | 'activity'>('id');
  const [snifferSortAsc, setSnifferSortAsc] = useState<boolean>(true);

  // Trace Mode Sorting: Smart primary sort with secondary tie-breaker as original arrival order
  const [traceSortBy, setTraceSortBy] = useState<'time' | 'id' | 'bus' | 'dlc' | 'name' | 'period' | 'count'>('time');
  const [traceSortAsc, setTraceSortAsc] = useState<boolean>(true);
  const [notchedBitsMap, setNotchedBitsMap] = useState<Map<string, number[]>>(new Map());

  // Virtualization & container refs for both views
  const tableContainerRef = React.useRef<HTMLDivElement>(null);
  const snifferContainerRef = React.useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [containerHeight, setContainerHeight] = useState(600);
  const [autoScroll, setAutoScroll] = useState(true);

  // Sync selected frame from playback scrubber only when playbackFrame actually changes
  const lastPlaybackKeyRef = React.useRef<string>('');
  React.useEffect(() => {
    if (playbackFrame) {
      const key = `${playbackFrame.id}-${playbackFrame.timestamp}`;
      if (lastPlaybackKeyRef.current !== key) {
        lastPlaybackKeyRef.current = key;
        setSelectedFrame(playbackFrame);
        setIsInspectorOpen(true);
      }
    }
  }, [playbackFrame]);

  React.useEffect(() => {
    if (!tableContainerRef.current) return;
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        if (entry.contentRect.height > 0) {
          setContainerHeight(entry.contentRect.height);
        }
      }
    });
    observer.observe(tableContainerRef.current);
    return () => observer.disconnect();
  }, []);

  // SavvyLens Baseline & Latched Pulse Detection State
  const [baselineActive, setBaselineActive] = useState<boolean>(false);
  const [baselineMap, setBaselineMap] = useState<Map<string, { baselineData: number[]; varianceMask: number[] }>>(new Map());
  const [latchedPulses, setLatchedPulses] = useState<Map<string, {
    canId: string;
    byteIndex: number;
    baselineVal: number;
    peakVal: number;
    currentVal: number;
    timestamp: number;
    bitMask: number;
  }>>(new Map());
  const [latchDurationSec, setLatchDurationSec] = useState<number>(10); // 10s default

  // Value Correlation Modal State
  const [correlatorOpen, setCorrelatorOpen] = useState<boolean>(false);
  const [correlatorFrame, setCorrelatorFrame] = useState<CANFrame | null>(null);
  const [correlatorByteIdx, setCorrelatorByteIdx] = useState<number>(0);

  // Capture current frames as baseline
  const handleCaptureBaseline = () => {
    const map = new Map<string, { baselineData: number[]; varianceMask: number[] }>();
    frames.forEach(f => {
      const existing = map.get(f.id);
      if (!existing) {
        map.set(f.id, {
          baselineData: [...f.data],
          varianceMask: new Array(f.data.length).fill(0)
        });
      } else {
        f.data.forEach((b, idx) => {
          existing.varianceMask[idx] = existing.varianceMask[idx] | (existing.baselineData[idx] ^ b);
        });
      }
    });
    setBaselineMap(map);
    setBaselineActive(true);
    setLatchedPulses(new Map());
  };

  const handleClearBaseline = () => {
    setBaselineActive(false);
    setBaselineMap(new Map());
    setLatchedPulses(new Map());
  };



  // Live Pulse Tracking when Baseline is Active
  React.useEffect(() => {
    if (!baselineActive || frames.length === 0) return;
    const latestFrame = frames[frames.length - 1];
    if (!latestFrame) return;

    const base = baselineMap.get(latestFrame.id);
    if (!base) return;

    const now = Date.now();

    latestFrame.data.forEach((b, idx) => {
      const baseVal = base.baselineData[idx] ?? 0;
      const mask = base.varianceMask[idx] ?? 0;
      // Skip cycling alive counter bits
      const isPureCounter = (mask & 0x0F) === 0x0F && (mask & 0xF0) === 0;
      const isDiff = isPureCounter ? (b & 0xF0) !== (baseVal & 0xF0) : b !== baseVal;

      const pulseKey = `${latestFrame.id}_D${idx}`;

      if (isDiff) {
        setLatchedPulses(prev => {
          const next = new Map(prev);
          const existing = next.get(pulseKey);
          const peakVal = existing ? (Math.abs(b - baseVal) > Math.abs(existing.peakVal - baseVal) ? b : existing.peakVal) : b;
          next.set(pulseKey, {
            canId: latestFrame.id,
            byteIndex: idx,
            baselineVal: baseVal,
            peakVal,
            currentVal: b,
            timestamp: now,
            bitMask: peakVal ^ baseVal
          });
          return next;
        });
      } else {
        // Returned to baseline value
        setLatchedPulses(prev => {
          const existing = prev.get(pulseKey);
          if (existing && existing.currentVal !== baseVal) {
            const next = new Map(prev);
            next.set(pulseKey, {
              ...existing,
              currentVal: baseVal,
              timestamp: now
            });
            return next;
          }
          return prev;
        });
      }
    });

    // Cleanup expired pulses if latch duration is set
    if (latchDurationSec > 0) {
      setLatchedPulses(prev => {
        let changed = false;
        const next = new Map(prev);
        next.forEach((p, key) => {
          if (now - p.timestamp > latchDurationSec * 1000) {
            next.delete(key);
            changed = true;
          }
        });
        return changed ? next : prev;
      });
    }
  }, [frames, baselineActive, baselineMap, latchDurationSec]);

  // Synchronize if initialSearchTerm updates
  React.useEffect(() => {
    if (initialSearchTerm) {
      setSearchTerm(initialSearchTerm);
    }
  }, [initialSearchTerm]);

  // SavvyLens Multi-Search Tokenizer (Supports comma/space separated queries & D1-D8 bytes)
  const searchTokens = useMemo(() => parseSearchTokens(searchTerm), [searchTerm]);

  // Single-pass O(N) Behavior Analysis Engine (Rules, Known-Change Notch, Cadence Shift, Repeat Burst)
  const behaviorAnalysis = useMemo(
    () => analyzeFrameBehaviors(frames, behaviorConfig),
    [frames, behaviorConfig]
  );

  // Discovered CAN IDs for the sidebar checklist
  const discoveredIds = useMemo<DiscoveredCanIdItem[]>(() => {
    const map = new Map<string, DiscoveredCanIdItem>();
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const idKey = normalizeCanIdKey(f.id);
      const existing = map.get(idKey);
      if (!existing) {
        map.set(idKey, {
          idKey,
          displayId: f.id,
          decimalId: f.decimalId,
          name: f.name,
          count: 1,
        });
      } else {
        existing.count++;
        if (f.name && !existing.name) existing.name = f.name;
      }
    }
    return Array.from(map.values()).sort((a, b) => a.decimalId - b.decimalId);
  }, [frames]);

  // Right-click Byte Context Menu Handlers
  const handleOpenByteContextMenu = useCallback(
    (e: React.MouseEvent, frame: CANFrame, byteIndex: number, prevValue?: number) => {
      e.preventDefault();
      e.stopPropagation();
      setByteContextMenu({
        x: e.clientX,
        y: e.clientY,
        canId: frame.id,
        byteIndex,
        currValue: frame.data[byteIndex] ?? 0,
        prevValue: prevValue ?? frame.prevData?.[byteIndex],
      });
    },
    []
  );

  const handleMuteTransition = useCallback(
    (canId: string, byteOneBased: number, fromHex: string, toHex: string) => {
      const rule = `${canId} D${byteOneBased}:${fromHex}->${toHex}`;
      setBehaviorConfig(prev => ({
        ...prev,
        ruleText: appendFilterRule(prev.ruleText, rule),
        ruleMode: 'exclude',
      }));
      onNotify?.(`Muted known transition: ${rule}`);
    },
    [onNotify]
  );

  const handleMuteExactValue = useCallback(
    (canId: string, byteOneBased: number, valueHex: string) => {
      const rule = `${canId} D${byteOneBased}:${valueHex}`;
      setBehaviorConfig(prev => ({
        ...prev,
        ruleText: appendFilterRule(prev.ruleText, rule),
        ruleMode: 'exclude',
      }));
      onNotify?.(`Muted value rule: ${rule}`);
    },
    [onNotify]
  );

  const handleIgnoreCounterByte = useCallback(
    (canId: string, byteOneBased: number) => {
      setBehaviorConfig(prev => ({
        ...prev,
        manualIgnoreMaskText: appendManualIgnoreByte(prev.manualIgnoreMaskText, canId, byteOneBased),
      }));
      onNotify?.(`Ignored ${canId} D${byteOneBased} as counter/CRC byte`);
    },
    [onNotify]
  );

  const handleShowTransitionsToValue = useCallback(
    (valueHex: string) => {
      const rule = `*->${valueHex}`;
      setBehaviorConfig(prev => ({
        ...prev,
        ruleText: prev.ruleMode === 'include' ? appendFilterRule(prev.ruleText, rule) : rule,
        ruleMode: 'include',
      }));
      setIsFilterSidebarOpen(true);
      onNotify?.(`Showing all unmasked bytes transitioning ${rule}`);
    },
    [onNotify]
  );

  const handleIsolateCanId = useCallback(
    (canId: string) => {
      const key = normalizeCanIdKey(canId);
      setBehaviorConfig(prev => ({
        ...prev,
        idSelectionMode: 'subset',
        checkedIds: [key],
        uncheckedIds: [],
      }));
      onNotify?.(`Isolated CAN ID ${canId}`);
    },
    [onNotify]
  );

  // Count of active advanced filters/detectors for the toolbar badge indicator
  const activeSidebarFilterCount = useMemo(() => {
    let count = 0;
    if (behaviorConfig.ruleText.trim()) count++;
    if (behaviorConfig.cadence.mode !== 'off') count++;
    if (behaviorConfig.burst.mode !== 'off') count++;
    if (behaviorConfig.manualIgnoreMaskText.trim()) count++;
    if (behaviorConfig.idSelectionMode === 'subset' || behaviorConfig.uncheckedIds.length > 0) count++;
    return count;
  }, [behaviorConfig]);

  // SavvyLens Enhanced Search & Filtering Engine with Smart Secondary Trace Sort
  const filteredTraceEntries = useMemo(() => {
    const entries: Array<{
      frame: CANFrame;
      annotation: FrameBehaviorAnnotation;
      originalIndex: number;
    }> = [];

    for (let i = 0; i < frames.length; i++) {
      const frame = frames[i];
      const annotation = behaviorAnalysis.annotations[i];
      if (!annotation || !annotation.passesFilter) continue;

      // Filter mode condition
      if (filterMode === 'changed') {
        const hasChanges = annotation.effectiveChangedBytes.some(Boolean);
        if (!hasChanges) continue;
      } else if (filterMode === 'diverged') {
        const hasPulse = Array.from(latchedPulses.values()).some(
          p => p.canId.toLowerCase() === frame.id.toLowerCase()
        );
        const base = baselineMap.get(frame.id);
        const isDiverged =
          base &&
          frame.data.some((b, idx) => {
            const m = base.varianceMask[idx] ?? 0;
            if ((m & 0x0f) === 0x0f && (m & 0xf0) === 0) {
              return (b & 0xf0) !== (base.baselineData[idx] & 0xf0);
            }
            return b !== base.baselineData[idx];
          });
        if (!hasPulse && !isDiverged) continue;
      } else if (filterMode === 'new_ids') {
        if (!frame.isNewId) continue;
      } else if (filterMode === 'fd') {
        if (!frame.isFd && frame.data.length <= 8) continue;
      } else if (filterMode === 'rx') {
        if (frame.direction !== 'RX') continue;
      } else if (filterMode === 'tx') {
        if (frame.direction !== 'TX') continue;
      }

      // Enhanced Multi-Search (comma/space separated, D1-D64 bytes, data hex, IDs)
      if (!matchSearchQuery(searchTokens, frame)) continue;

      entries.push({ frame, annotation, originalIndex: i });
    }

    // Smart Sorting for Trace Stream: Primary chosen metric + Secondary arrival order (never random)
    entries.sort((a, b) => {
      let primaryDiff = 0;
      if (traceSortBy === 'time') {
        primaryDiff = a.frame.timestamp - b.frame.timestamp;
      } else if (traceSortBy === 'id') {
        primaryDiff = a.frame.decimalId - b.frame.decimalId;
      } else if (traceSortBy === 'bus') {
        primaryDiff = a.frame.bus - b.frame.bus;
      } else if (traceSortBy === 'dlc') {
        primaryDiff = a.frame.dlc - b.frame.dlc;
      } else if (traceSortBy === 'name') {
        primaryDiff = (a.frame.name || '').localeCompare(b.frame.name || '');
      } else if (traceSortBy === 'period') {
        primaryDiff = (a.frame.periodMs || 0) - (b.frame.periodMs || 0);
      } else if (traceSortBy === 'count') {
        primaryDiff = (a.frame.count || 0) - (b.frame.count || 0);
      }

      if (primaryDiff !== 0) {
        return traceSortAsc ? primaryDiff : -primaryDiff;
      }

      // Secondary sort is ALWAYS the exact arrival order (originalIndex)
      return a.originalIndex - b.originalIndex;
    });

    return entries;
  }, [frames, behaviorAnalysis, filterMode, searchTokens, traceSortBy, traceSortAsc, latchedPulses, baselineMap]);

  const filteredFrames = useMemo(
    () => filteredTraceEntries.map(entry => entry.frame),
    [filteredTraceEntries]
  );

  // Sync filtered frames upward so Export Filtered CSV always matches the live view
  useEffect(() => {
    onFilteredFramesChange?.(filteredFrames);
  }, [filteredFrames, onFilteredFramesChange]);

  // SavvyLens Aggregated Sniffer Engine (Grouped by Unique CAN ID with Behavior Summaries & Known-Noise Suppression)
  const aggregatedSnifferRows = useMemo<SnifferIdRow[]>(() => {
    const map = new Map<string, SnifferIdRow>();
    const currentTime = frames.length > 0 ? frames[frames.length - 1].timestamp : 0;

    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const ann = behaviorAnalysis.annotations[i];
      if (!ann || !ann.passesFilter) continue;

      const idKey = normalizeCanIdKey(f.id);
      const summary = behaviorAnalysis.idSummaries.get(idKey);
      const existing = map.get(f.id);

      if (!existing) {
        const suppressedSet = new Set(ann.suppressedBytes);
        const effChanged = ann.effectiveChangedBytes;
        const initialDeltas = f.data.map((b, idx) => {
          if (suppressedSet.has(idx)) return 0;
          const oldB = f.prevData?.[idx];
          if (oldB === undefined || oldB === b) return 0;
          return b > oldB ? 1 : -1;
        });

        map.set(f.id, {
          id: f.id,
          decimalId: f.decimalId,
          name: f.name,
          bus: f.bus,
          dlc: f.dlc,
          rawDlc: f.rawDlc ?? lengthToDlc(f.data.length),
          isFd: f.isFd || f.data.length > 8,
          brs: f.brs,
          esi: f.esi,
          data: f.data,
          prevData: f.prevData,
          changedBytes: effChanged,
          changedBits: f.changedBits || f.data.map(() => 0),
          byteDeltas: initialDeltas,
          timestamp: f.timestamp,
          lastDeltaSec: 0,
          periodMs: f.periodMs || 0,
          freqHz: f.periodMs && f.periodMs > 0 ? Math.round(1000 / f.periodMs) : 0,
          count: 1,
          ascii: f.ascii,
          isNewId: f.isNewId,
          frame: f,
          latestAnnotation: ann,
          behaviorSummary: summary,
        });
      } else {
        const deltaSec = f.timestamp - existing.timestamp;
        const periodMs = deltaSec > 0 ? Number((deltaSec * 1000).toFixed(1)) : existing.periodMs;
        const freqHz = periodMs > 0 ? Math.round(1000 / periodMs) : existing.freqHz;
        const suppressedSet = new Set(ann.suppressedBytes);

        const byteDeltas = f.data.map((b, idx) => {
          if (suppressedSet.has(idx)) return 0;
          const oldB = existing.data[idx];
          if (oldB === undefined || oldB === b) return 0;
          return b > oldB ? 1 : -1;
        });

        const changedBytes = f.data.map((b, idx) => !suppressedSet.has(idx) && existing.data[idx] !== b);
        const changedBits = f.data.map((b, idx) =>
          suppressedSet.has(idx) ? 0 : ((existing.data[idx] ?? 0) ^ b) & 0xff
        );

        existing.prevData = existing.data;
        existing.data = f.data;
        existing.dlc = f.dlc;
        existing.rawDlc = f.rawDlc ?? lengthToDlc(f.data.length);
        existing.isFd = Boolean(f.isFd || f.data.length > 8);
        existing.brs = f.brs;
        existing.esi = f.esi;
        existing.changedBytes = changedBytes;
        existing.changedBits = changedBits;
        existing.byteDeltas = byteDeltas;
        existing.timestamp = f.timestamp;
        existing.periodMs = periodMs;
        existing.freqHz = freqHz;
        existing.count = (existing.count || 0) + 1;
        existing.ascii = f.ascii;
        existing.frame = f;
        existing.latestAnnotation = ann;
        existing.behaviorSummary = summary;
        if (f.name && !existing.name) existing.name = f.name;
      }
    }

    let list = Array.from(map.values()).map(r => ({
      ...r,
      lastDeltaSec: Number((currentTime - r.timestamp).toFixed(2)),
    }));

    // Apply search filter using the unified multi-search and D1-D64 matcher
    if (searchTokens.length > 0) {
      list = list.filter(r => matchSearchQuery(searchTokens, r));
    }

    // Filter mode
    if (filterMode === 'changed') {
      list = list.filter(r => r.changedBytes.some(Boolean));
    } else if (filterMode === 'new_ids') {
      list = list.filter(r => r.isNewId);
    } else if (filterMode === 'fd') {
      list = list.filter(r => r.isFd || r.data.length > 8);
    }

    // Sort with smart secondary tie-breaker (CAN ID numerical order)
    list.sort((a, b) => {
      let diff = 0;
      if (snifferSortBy === 'id') diff = a.decimalId - b.decimalId;
      else if (snifferSortBy === 'period') diff = a.periodMs - b.periodMs;
      else if (snifferSortBy === 'count') diff = a.count - b.count;
      else if (snifferSortBy === 'activity') diff = a.lastDeltaSec - b.lastDeltaSec;

      if (diff !== 0) {
        return snifferSortAsc ? diff : -diff;
      }
      return a.decimalId - b.decimalId;
    });

    return list;
  }, [frames, behaviorAnalysis, searchTokens, filterMode, snifferSortBy, snifferSortAsc]);

  // SavvyLens Variable-Height Trace Virtualization (Handles 8-byte Classic and 12–64-byte wrapped CAN FD rows)
  const estimateTraceRowHeight = useCallback((frame: CANFrame) => {
    const byteRows = Math.max(1, Math.ceil(Math.max(1, frame.data.length) / 8));
    return byteRows === 1 ? 38 : 16 + byteRows * 28;
  }, []);

  const rowOffsets = useMemo(() => {
    const offsets = new Float64Array(filteredTraceEntries.length + 1);
    let acc = 0;
    for (let i = 0; i < filteredTraceEntries.length; i++) {
      offsets[i] = acc;
      acc += estimateTraceRowHeight(filteredTraceEntries[i].frame);
    }
    offsets[filteredTraceEntries.length] = acc;
    return offsets;
  }, [filteredTraceEntries, estimateTraceRowHeight]);

  const totalRows = filteredTraceEntries.length;
  const totalHeight = rowOffsets[totalRows] || 0;
  const bufferCount = 6;

  const findRowAtScroll = useCallback((y: number): number => {
    let lo = 0;
    let hi = totalRows;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (rowOffsets[mid + 1] <= y) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }, [rowOffsets, totalRows]);

  const startIndex = Math.max(0, findRowAtScroll(scrollTop) - bufferCount);
  const endIndex = Math.min(totalRows, findRowAtScroll(scrollTop + containerHeight) + bufferCount + 1);
  const visibleEntries = useMemo(() => {
    return filteredTraceEntries.slice(startIndex, endIndex);
  }, [filteredTraceEntries, startIndex, endIndex]);
  const topPadding = rowOffsets[startIndex] || 0;
  const bottomPadding = Math.max(0, totalHeight - (rowOffsets[endIndex] || 0));

  // Keep selected frame centered when search, filters, sorting, or view mode changes
  const lastCenterKeyRef = React.useRef<string>('');

  React.useEffect(() => {
    if (!selectedFrame) return;

    const currentKey = `${searchTerm}|${filterMode}|${traceSortBy}|${traceSortAsc}|${snifferSortBy}|${snifferSortAsc}|${viewMode}`;
    if (lastCenterKeyRef.current === currentKey) return;
    lastCenterKeyRef.current = currentKey;

    const frameIdToFind = selectedFrame.id.toLowerCase();
    const frameTs = selectedFrame.timestamp;

    const rafId = requestAnimationFrame(() => {
      if (viewMode === 'trace' && tableContainerRef.current) {
        const idx = filteredFrames.findIndex(f => 
          f.id.toLowerCase() === frameIdToFind && 
          Math.abs(f.timestamp - frameTs) < 0.0001
        );

        if (idx >= 0) {
          const rowTop = rowOffsets[idx] || 0;
          const rowH = (rowOffsets[idx + 1] || rowTop + 38) - rowTop;
          const targetScroll = Math.max(0, rowTop - containerHeight / 2 + rowH / 2);
          tableContainerRef.current.scrollTop = targetScroll;
          setAutoScroll(false); // Pause auto-scroll so the viewport stays centered on the selected message
        }
      } else if (viewMode === 'sniffer' && snifferContainerRef.current) {
        const rowIdx = aggregatedSnifferRows.findIndex(r => 
          r.id.toLowerCase() === frameIdToFind
        );

        if (rowIdx >= 0) {
          const rowHeight = 46;
          const targetScroll = Math.max(0, rowIdx * rowHeight - containerHeight / 2 + rowHeight / 2);
          snifferContainerRef.current.scrollTop = targetScroll;
        }
      }
    });

    return () => cancelAnimationFrame(rafId);
  }, [
    searchTerm,
    filterMode,
    traceSortBy,
    traceSortAsc,
    snifferSortBy,
    snifferSortAsc,
    viewMode,
    selectedFrame,
    filteredFrames,
    aggregatedSnifferRows,
    containerHeight,
    rowOffsets
  ]);

  // Auto-scroll handler for Trace mode
  React.useEffect(() => {
    if (viewMode === 'trace' && autoScroll && tableContainerRef.current) {
      tableContainerRef.current.scrollTop = tableContainerRef.current.scrollHeight;
    }
  }, [frames.length, viewMode, autoScroll]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    setScrollTop(target.scrollTop);
    const isNearBottom = target.scrollHeight - target.scrollTop - target.clientHeight < 80;
    if (!isNearBottom && autoScroll) {
      setAutoScroll(false);
    } else if (isNearBottom && !autoScroll) {
      setAutoScroll(true);
    }
  };

  const handleNotchAllActiveBits = () => {
    setNotchedBitsMap(prev => {
      const next = new Map(prev);
      aggregatedSnifferRows.forEach(row => {
        const existing = next.get(row.id) || new Array(row.data.length).fill(0);
        const updated = row.data.map((_, idx) => (existing[idx] || 0) | (row.changedBits[idx] || 0));
        next.set(row.id, updated);
      });
      return next;
    });
  };

  const handleClearNotches = () => {
    setNotchedBitsMap(new Map());
  };

  // SavvyLens Signal Type Heuristic Analysis (bounded to last 250 frames for instant speed)
  const signalAnalysis = useMemo<FrameSignalAnalysis | null>(() => {
    if (!selectedFrame) return null;
    const allMatching = frames.filter(f => f.id.toLowerCase() === selectedFrame.id.toLowerCase());
    const framesForId = allMatching.length > 250 ? allMatching.slice(allMatching.length - 250) : allMatching;
    return analyzeFrameSignals(framesForId, selectedFrame);
  }, [selectedFrame, frames]);

  // SavvyLens Surrounding Event Correlation Analysis
  const correlatedEvents = useMemo<CorrelatedEvent[]>(() => {
    if (!selectedFrame || frames.length === 0) return [];
    return analyzeSurroundingCorrelations(frames, selectedFrame, correlationWindowMs);
  }, [selectedFrame, frames, correlationWindowMs]);

  // SavvyLens Previous 5 and Next 5 States Computation
  const messageStates = useMemo<MessageStateHistory | null>(() => {
    if (!selectedFrame) return null;

    const allIdFrames = frames.filter(f => f.id.toLowerCase() === selectedFrame.id.toLowerCase());
    if (allIdFrames.length === 0) return null;

    let currIdx = allIdFrames.findIndex(f => f === selectedFrame);
    if (currIdx === -1) {
      currIdx = allIdFrames.findIndex(f => 
        Math.abs(f.timestamp - selectedFrame.timestamp) < 0.0001 && f.count === selectedFrame.count
      );
    }
    if (currIdx === -1) {
      let minDiff = Infinity;
      let closestIdx = 0;
      allIdFrames.forEach((f, idx) => {
        const diff = Math.abs(f.timestamp - selectedFrame.timestamp);
        if (diff < minDiff) {
          minDiff = diff;
          closestIdx = idx;
        }
      });
      currIdx = closestIdx;
    }

    const currentFrameObj = allIdFrames[currIdx];

    const buildItem = (frame: CANFrame, relOffset: number, priorFrame?: CANFrame): MessageStateItem => {
      const deltaMs = Number(((frame.timestamp - currentFrameObj.timestamp) * 1000).toFixed(1));
      const changedBytesFromSelected = frame.data.map((b, i) => b !== (currentFrameObj.data[i] ?? 0));
      const changedBitsFromSelected = frame.data.map((b, i) => (b ^ (currentFrameObj.data[i] ?? 0)) & 0xFF);
      const changedBytesFromPrior = priorFrame
        ? frame.data.map((b, i) => b !== (priorFrame.data[i] ?? 0))
        : frame.data.map(() => false);

      return {
        frame,
        relativeOffset: relOffset,
        deltaMs,
        changedBytesFromSelected,
        changedBitsFromSelected,
        changedBytesFromPrior
      };
    };

    // Up to 5 previous frames
    const startPrev = Math.max(0, currIdx - 5);
    const rawPrev = allIdFrames.slice(startPrev, currIdx);
    const prevStates: MessageStateItem[] = rawPrev.map((f, i) => {
      const offset = -(rawPrev.length - i);
      const prior = i > 0 ? rawPrev[i - 1] : (startPrev > 0 ? allIdFrames[startPrev - 1] : undefined);
      return buildItem(f, offset, prior);
    });

    // Current state (offset 0)
    const priorToCurrent = currIdx > 0 ? allIdFrames[currIdx - 1] : undefined;
    const currentState = buildItem(currentFrameObj, 0, priorToCurrent);

    // Up to 5 next frames
    const rawNext = allIdFrames.slice(currIdx + 1, currIdx + 6);
    const nextStates: MessageStateItem[] = rawNext.map((f, i) => {
      const offset = i + 1;
      const prior = i === 0 ? currentFrameObj : rawNext[i - 1];
      return buildItem(f, offset, prior);
    });

    return {
      prevStates,
      currentState,
      nextStates,
      totalOccurrences: allIdFrames.length,
      currentIndex: currIdx,
      allIdFrames
    };
  }, [selectedFrame, frames]);

  const matchedDbcMsg = selectedFrame 
    ? dbcMessages.find(m => m.hexId.toLowerCase() === selectedFrame.id.toLowerCase() || m.id === selectedFrame.decimalId)
    : null;

  // Signal type visual tag styling helper
  const getSignalTypeBadge = (type: InferredSignalType) => {
    switch (type) {
      case 'Rolling Counter':
        return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
      case 'Checksum / CRC':
        return 'bg-purple-500/20 text-purple-300 border-purple-500/40';
      case 'Static Constant':
        return 'bg-slate-800 text-slate-300 border-slate-700';
      case 'Analog / Continuous':
        return 'bg-blue-500/20 text-blue-300 border-blue-500/40';
      case 'Bitfield / Discrete Flags':
        return 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40';
      case 'State Machine / Enum':
        return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
      default:
        return 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40';
    }
  };

  return (
    <div className="flex-1 flex overflow-hidden bg-slate-950 text-slate-100 font-sans relative">
      {/* Collapsible Filter & Behavior Detector Sidebar */}
      {isFilterSidebarOpen && (
        <FilterSidebarPanel
          config={behaviorConfig}
          onChangeConfig={setBehaviorConfig}
          analysis={behaviorAnalysis}
          discoveredIds={discoveredIds}
          onClose={() => setIsFilterSidebarOpen(false)}
          onNotify={onNotify}
        />
      )}

      <div className="flex-1 flex flex-col min-w-0">
        {/* SavvyLens Enhanced Toolbar */}
        <div className="p-3 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 select-none">
          <div className="flex items-center space-x-2 flex-1 min-w-[280px] max-w-xl">
            <button
              type="button"
              onClick={() => setIsFilterSidebarOpen(prev => !prev)}
              title={isFilterSidebarOpen ? 'Collapse Filters & Detectors sidebar' : 'Open Filters & Detectors sidebar'}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center space-x-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                isFilterSidebarOpen || activeSidebarFilterCount > 0
                  ? 'bg-blue-600/20 border-blue-500/50 text-blue-300 hover:bg-blue-600/30'
                  : 'bg-slate-950 border-slate-700 text-slate-300 hover:text-white hover:border-slate-600'
              }`}
            >
              {isFilterSidebarOpen ? (
                <PanelLeftClose className="w-3.5 h-3.5" />
              ) : (
                <PanelLeftOpen className="w-3.5 h-3.5" />
              )}
              <span>Filters</span>
              {activeSidebarFilterCount > 0 && (
                <span className="font-mono tabular-nums text-[10px] text-blue-200">
                  ({activeSidebarFilterCount})
                </span>
              )}
            </button>

            <div className="relative w-full">
              <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
              <input
                id="savvylens-search-input"
                type="text"
                placeholder="Quick search: 0x2A0, D10:3C, data:DE AD, ASCII..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-9 pr-8 py-1.5 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-blue-500 font-mono"
              />
              {searchTerm && (
                <button 
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white"
                  title="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Performance View Mode Toggle & Quick Filter Pills */}
          <div className="flex items-center space-x-2 flex-wrap gap-y-2">
            {/* Quick Behavior Detector Toggles (Cycle Off -> Highlight -> Show Only) */}
            <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs">
              <button
                type="button"
                onClick={() =>
                  setBehaviorConfig(prev => ({
                    ...prev,
                    cadence: {
                      ...prev.cadence,
                      mode:
                        prev.cadence.mode === 'off'
                          ? 'highlight'
                          : prev.cadence.mode === 'highlight'
                          ? 'show_only'
                          : 'off',
                    },
                  }))
                }
                title="Cycle Cadence Shift detector: Off → Highlight → Show Only (±1 ctx)"
                className={`px-2.5 py-1 rounded-lg font-medium flex items-center space-x-1 transition cursor-pointer whitespace-nowrap ${
                  behaviorConfig.cadence.mode === 'show_only'
                    ? 'bg-cyan-600 text-white'
                    : behaviorConfig.cadence.mode === 'highlight'
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                    : 'text-slate-400 hover:text-cyan-300'
                }`}
              >
                <Activity className="w-3 h-3" />
                <span>
                  Cadence
                  {behaviorConfig.cadence.mode === 'show_only'
                    ? ' (Only)'
                    : behaviorConfig.cadence.mode === 'highlight'
                    ? ' (On)'
                    : ''}
                </span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setBehaviorConfig(prev => ({
                    ...prev,
                    burst: {
                      ...prev.burst,
                      mode:
                        prev.burst.mode === 'off'
                          ? 'highlight'
                          : prev.burst.mode === 'highlight'
                          ? 'show_only'
                          : 'off',
                    },
                  }))
                }
                title="Cycle E-GMP Repeat Burst detector: Off → Highlight → Show Only (±1 ctx)"
                className={`px-2.5 py-1 rounded-lg font-medium flex items-center space-x-1 transition cursor-pointer whitespace-nowrap ${
                  behaviorConfig.burst.mode === 'show_only'
                    ? 'bg-indigo-600 text-white'
                    : behaviorConfig.burst.mode === 'highlight'
                    ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                    : 'text-slate-400 hover:text-indigo-300'
                }`}
              >
                <Repeat className="w-3 h-3" />
                <span>
                  {behaviorConfig.burst.minRepeats}× Burst
                  {behaviorConfig.burst.mode === 'show_only'
                    ? ' (Only)'
                    : behaviorConfig.burst.mode === 'highlight'
                    ? ' (On)'
                    : ''}
                </span>
              </button>
            </div>
            {/* View Mode Switcher: Trace Stream on left (default), Sniffer (Grouped) on right */}
            <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
              <button
                onClick={() => setViewMode('trace')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center space-x-1.5 transition cursor-pointer ${
                  viewMode === 'trace'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Trace Stream: Chronological streaming log with virtualized smooth 60 FPS scrolling and smart sorting"
              >
                <History className="w-3.5 h-3.5" />
                <span>Trace Stream</span>
              </button>
              <button
                onClick={() => setViewMode('sniffer')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center space-x-1.5 transition cursor-pointer ${
                  viewMode === 'sniffer'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Sniffer Mode: Groups messages by unique CAN ID with period, frequency, and live delta highlights"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>Sniffer (Grouped)</span>
              </button>
            </div>

            {/* SavvyLens Quick Filter Pills */}
            <div className="flex flex-wrap items-center gap-1 bg-slate-950/80 p-1 rounded-xl border border-slate-800 text-xs">
              <button
                onClick={() => setFilterMode('all')}
                className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                  filterMode === 'all' 
                    ? 'bg-blue-600 text-white shadow-xs' 
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                All
              </button>
              <button
                onClick={() => setFilterMode('changed')}
                title="SavvyLens: Show only frames with changed data bytes/bits"
                className={`px-2.5 py-1 rounded-lg font-medium flex items-center space-x-1 transition cursor-pointer ${
                  filterMode === 'changed' 
                    ? 'bg-amber-600 text-white shadow-xs' 
                    : 'text-slate-400 hover:text-amber-300'
                }`}
              >
                <Zap className="w-3 h-3" />
                <span>Changed Bits</span>
              </button>
              <button
                onClick={() => setFilterMode('new_ids')}
                title="SavvyLens: Show only newly introduced CAN IDs"
                className={`px-2.5 py-1 rounded-lg font-medium flex items-center space-x-1 transition cursor-pointer ${
                  filterMode === 'new_ids' 
                    ? 'bg-indigo-600 text-white shadow-xs' 
                    : 'text-slate-400 hover:text-indigo-300'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                <span>New IDs</span>
              </button>
              <button
                onClick={() => setFilterMode('fd')}
                title="Show only CAN FD frames (up to 64-byte payloads)"
                className={`px-2 py-1 rounded-lg font-mono font-semibold transition cursor-pointer ${
                  filterMode === 'fd' 
                    ? 'bg-cyan-600 text-white shadow-xs' 
                    : 'text-slate-400 hover:text-cyan-300'
                }`}
              >
                FD
              </button>
              <button
                onClick={() => setFilterMode('rx')}
                className={`px-2 py-1 rounded-lg font-medium transition cursor-pointer ${
                  filterMode === 'rx' 
                    ? 'bg-emerald-600 text-white shadow-xs' 
                    : 'text-slate-400 hover:text-emerald-300'
                }`}
              >
                RX
              </button>
              <button
                onClick={() => setFilterMode('diverged')}
                title="SavvyLens: Show only CAN IDs with active pulses or baseline divergence"
                className={`px-2.5 py-1 rounded-lg font-medium flex items-center space-x-1 transition cursor-pointer ${
                  filterMode === 'diverged' 
                    ? 'bg-rose-600 text-white shadow-xs' 
                    : 'text-slate-400 hover:text-rose-300'
                }`}
              >
                <Zap className="w-3 h-3" />
                <span>Pulses / Diverged</span>
              </button>
              <button
                onClick={() => setFilterMode('tx')}
                className={`px-2 py-1 rounded-lg font-medium transition cursor-pointer ${
                  filterMode === 'tx' 
                    ? 'bg-amber-600 text-white shadow-xs' 
                    : 'text-slate-400 hover:text-amber-300'
                }`}
              >
                TX
              </button>
            </div>
          </div>

          {/* Actions & Toggles */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setHighlightChanges(!highlightChanges)}
              title="SavvyLens: Toggle highlighting of changed data bits and bytes"
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center space-x-1.5 transition ${
                highlightChanges
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                  : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Highlight Changes</span>
            </button>

            {onQuickBookmark && (
              <button
                onClick={onQuickBookmark}
                title="SavvyLens: Quick Timeline Bookmark (Shortcut: [B])"
                className="px-3 py-1.5 bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/40 rounded-lg text-xs font-semibold flex items-center space-x-1.5 transition"
              >
                <BookmarkIcon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Bookmark</span>
                <span className="font-mono text-[10px] bg-blue-600/40 px-1 rounded text-white">[B]</span>
              </button>
            )}

            {onExportFilteredLogs && (
              <button
                type="button"
                onClick={() => onExportFilteredLogs(filteredFrames)}
                disabled={filteredFrames.length === 0}
                title={`Export ${filteredFrames.length.toLocaleString()} currently filtered CAN frames to SavvyCAN CSV`}
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 rounded-lg text-xs font-medium flex items-center space-x-1.5 transition border border-slate-700 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-blue-400" />
                <span className="hidden lg:inline">Export Filtered</span>
              </button>
            )}

            <button
              onClick={onClearFrames}
              className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-medium flex items-center space-x-1.5 transition border border-slate-700"
              title="Clear sniffer frame buffer"
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-400" />
              <span className="hidden sm:inline">Clear</span>
            </button>
          </div>
        </div>

        {/* Baseline Latch & E-GMP Simulation Bar */}
        <div className="px-3 py-2 bg-slate-950/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center space-x-2">
            <span className="text-slate-400 font-semibold flex items-center space-x-1">
              <Shield className="w-3.5 h-3.5 text-blue-400" />
              <span>Baseline Latch:</span>
            </span>

            {!baselineActive ? (
              <button
                onClick={handleCaptureBaseline}
                className="px-3 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-lg font-bold flex items-center space-x-1.5 shadow-xs transition"
                title="Lock current frame payloads as steady-state baseline and latch momentary pulses"
              >
                <Zap className="w-3 h-3 text-amber-300" />
                <span>Capture Baseline</span>
              </button>
            ) : (
              <div className="flex items-center space-x-2">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-mono font-bold flex items-center space-x-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span>Locked ({baselineMap.size} IDs)</span>
                </span>
                <button
                  onClick={handleClearBaseline}
                  className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-medium transition"
                >
                  Clear
                </button>
              </div>
            )}

            {/* Latch Duration Selector */}
            <div className="flex items-center space-x-1 bg-slate-900 border border-slate-800 px-2 py-0.5 rounded-lg text-slate-300 font-mono text-[11px]">
              <span className="text-slate-500 font-sans">Hold:</span>
              <select
                value={latchDurationSec}
                onChange={e => setLatchDurationSec(Number(e.target.value))}
                className="bg-transparent text-white focus:outline-hidden cursor-pointer"
              >
                <option value={5} className="bg-slate-900">5s</option>
                <option value={10} className="bg-slate-900">10s</option>
                <option value={30} className="bg-slate-900">30s</option>
                <option value={0} className="bg-slate-900">Infinite</option>
              </select>
            </div>

            {latchedPulses.size > 0 && (
              <span className="text-amber-400 font-bold bg-amber-950/60 border border-amber-800/40 px-2 py-0.5 rounded text-[11px] font-mono">
                {latchedPulses.size} Latched Pulse{latchedPulses.size > 1 ? 's' : ''} (Click byte to correlate)
              </span>
            )}
          </div>


        </div>

        {/* Mode-Specific Action Bar (Notching, Sorting, Auto-scroll, Row Telemetry) */}
        <div className="px-3 py-1.5 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          {viewMode === 'sniffer' ? (
            <>
              <div className="flex items-center space-x-2">
                <span className="text-slate-400 font-medium">SavvyCAN Notcher:</span>
                <button
                  onClick={handleNotchAllActiveBits}
                  className="px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 rounded-lg font-medium flex items-center space-x-1.5 transition cursor-pointer"
                  title="Snapshot all currently toggling bits to eliminate background bus noise (cansniffer notch)"
                >
                  <Filter className="w-3 h-3 text-amber-400" />
                  <span>Notch Active Bits</span>
                </button>
                {notchedBitsMap.size > 0 && (
                  <button
                    onClick={handleClearNotches}
                    className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-lg text-[11px] transition cursor-pointer"
                  >
                    Reset Notches ({notchedBitsMap.size} IDs)
                  </button>
                )}
              </div>

              <div className="flex items-center space-x-3">
                <div className="flex items-center space-x-1.5">
                  <span className="text-slate-400">Sort by:</span>
                  <select
                    value={snifferSortBy}
                    onChange={(e) => setSnifferSortBy(e.target.value as any)}
                    className="bg-slate-950 border border-slate-800 text-white rounded-lg px-2 py-0.5 text-xs font-mono focus:outline-hidden cursor-pointer"
                  >
                    <option value="id">CAN ID (Hex)</option>
                    <option value="period">Period (Cycle Time)</option>
                    <option value="count">Message Count</option>
                    <option value="activity">Last Active (Recency)</option>
                  </select>
                  <button
                    onClick={() => setSnifferSortAsc(!snifferSortAsc)}
                    className="p-1 bg-slate-950 border border-slate-800 text-slate-300 hover:text-white rounded-lg cursor-pointer"
                    title={snifferSortAsc ? 'Ascending (Click for Descending)' : 'Descending (Click for Ascending)'}
                  >
                    {snifferSortAsc ? '▲' : '▼'}
                  </button>
                </div>
                <span className="px-2 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/30 font-mono text-[11px]">
                  {aggregatedSnifferRows.length} Unique CAN IDs
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center space-x-3 flex-wrap gap-y-1.5">
                {/* Trace Stream Smart Sort Controls */}
                <div className="flex items-center space-x-1.5">
                  <span className="text-slate-400 font-medium">Sort by:</span>
                  <select
                    value={traceSortBy}
                    onChange={(e) => {
                      setTraceSortBy(e.target.value as any);
                      if (e.target.value !== 'time') setAutoScroll(false);
                    }}
                    className="bg-slate-950 border border-slate-800 text-white rounded-lg px-2 py-0.5 text-xs font-mono focus:outline-hidden cursor-pointer"
                  >
                    <option value="time">Timestamp (Arrival Order)</option>
                    <option value="id">CAN ID (Hex)</option>
                    <option value="bus">Bus Channel</option>
                    <option value="dlc">DLC Length</option>
                    <option value="name">Message Name</option>
                    <option value="period">Period (Delta)</option>
                    <option value="count">Message Count</option>
                  </select>
                  <button
                    onClick={() => {
                      setTraceSortAsc(!traceSortAsc);
                      setAutoScroll(false);
                    }}
                    className="p-1 bg-slate-950 border border-slate-800 text-slate-300 hover:text-white rounded-lg cursor-pointer"
                    title={traceSortAsc ? 'Ascending (Click for Descending)' : 'Descending (Click for Ascending)'}
                  >
                    {traceSortAsc ? '▲' : '▼'}
                  </button>
                </div>

                <div className="h-4 w-px bg-slate-800 hidden sm:block" />

                <div className="flex items-center space-x-2">
                  <button
                    onClick={() => setAutoScroll(!autoScroll)}
                    className={`px-2.5 py-1 rounded-lg font-medium flex items-center space-x-1.5 border transition cursor-pointer ${
                      autoScroll
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
                    }`}
                    title={autoScroll ? 'Streaming live (Click to pause follow)' : 'Auto-scroll paused (Click to follow live)'}
                  >
                    <span className={`w-2 h-2 rounded-full ${autoScroll ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
                    <span>{autoScroll ? 'Auto-Scroll ON' : 'Auto-Scroll PAUSED'}</span>
                  </button>

                  <button
                    onClick={() => {
                      if (tableContainerRef.current) {
                        tableContainerRef.current.scrollTop = 0;
                        setAutoScroll(false);
                      }
                    }}
                    className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-[11px] transition cursor-pointer"
                  >
                    Jump to Top
                  </button>
                  <button
                    onClick={() => {
                      if (tableContainerRef.current) {
                        tableContainerRef.current.scrollTop = tableContainerRef.current.scrollHeight;
                        setAutoScroll(true);
                      }
                    }}
                    className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-[11px] transition cursor-pointer"
                  >
                    Jump to Latest
                  </button>
                </div>
              </div>

              <div className="flex items-center space-x-2">
                <span className="text-slate-500 text-[11px] font-sans">
                  Windowed View (60 FPS):
                </span>
                <span className="text-blue-300 font-mono tabular-nums text-[11px]">
                  Rendering {visibleEntries.length} of {filteredTraceEntries.length.toLocaleString()} frames
                </span>
              </div>
            </>
          )}
        </div>

        {/* Dynamic Display: Sniffer Mode (Grouped by ID) or Trace Mode (Virtualized Chronological Stream) */}
        {viewMode === 'sniffer' ? (
          <div ref={snifferContainerRef} className="flex-1 overflow-auto">
            <table className="min-w-full w-max text-left border-collapse font-mono text-xs">
              <thead className="bg-slate-900/95 text-slate-400 sticky top-0 border-b border-slate-800 select-none z-10">
                <tr>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">CAN ID</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">Message Name</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">Bus</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">DLC</th>
                  <th className="py-2.5 px-3 font-medium min-w-[280px] whitespace-nowrap">Data Bytes (D1–D64) with Live Deltas</th>
                  <th className="py-2.5 px-3 font-medium">ASCII</th>
                  <th className="py-2.5 px-3 font-medium text-right">Period</th>
                  <th className="py-2.5 px-3 font-medium text-right">Freq</th>
                  <th className="py-2.5 px-3 font-medium text-right">Count</th>
                  <th className="py-2.5 px-3 font-medium text-right">Age</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-900">
                {aggregatedSnifferRows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="text-center py-16 text-slate-500 font-sans">
                      <div className="max-w-md mx-auto space-y-2">
                        <p className="font-medium text-slate-400">No CAN IDs match current filter.</p>
                        <p className="text-xs text-slate-500">
                          Connect hardware, transmit a test frame, or adjust search criteria.
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  aggregatedSnifferRows.map((row) => {
                    const isSelected = isInspectorOpen && selectedFrame?.id === row.id;
                    const notchedMask = notchedBitsMap.get(row.id);
                    const summary = row.behaviorSummary;
                    const latestAnn = row.latestAnnotation;
                    const suppressedSet = new Set(latestAnn?.suppressedBytes ?? []);
                    const counterMaskedSet = new Set(latestAnn?.counterMaskedBytes ?? []);
                    const showCadenceCue =
                      behaviorConfig.cadence.mode !== 'off' && (summary?.cadenceShiftCount ?? 0) > 0;
                    const showBurstCue =
                      behaviorConfig.burst.mode !== 'off' && (summary?.repeatBurstCount ?? 0) > 0;
                    const showRuleRowHighlight =
                      behaviorConfig.ruleMode === 'highlight' &&
                      behaviorConfig.ruleText.trim().length > 0 &&
                      (summary?.ruleMatchCount ?? 0) > 0;

                    return (
                      <tr
                        key={row.id}
                        onClick={() => handleSelectFrame(row.frame)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-blue-600/20'
                            : showBurstCue
                            ? 'bg-indigo-500/10 hover:bg-indigo-500/15'
                            : showRuleRowHighlight
                            ? 'bg-amber-500/10 hover:bg-amber-500/15'
                            : 'hover:bg-slate-900/60'
                        }`}
                      >
                        <td className="py-2 px-3 align-top font-bold text-blue-400 font-mono tabular-nums">
                          <div className="flex items-center flex-wrap gap-1">
                            <span>{row.id}</span>
                            {row.isFd && (
                              <span
                                className="text-[9px] px-1 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 font-mono font-bold leading-none"
                                title={`CAN FD frame (${row.data.length} bytes, DLC ${row.rawDlc ?? lengthToDlc(row.data.length)})`}
                              >
                                FD
                              </span>
                            )}
                            {row.brs && (
                              <span
                                className="text-[9px] px-1 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/40 font-mono font-bold leading-none"
                                title="Bit Rate Switch (BRS) enabled — faster data-phase bitrate"
                              >
                                BRS
                              </span>
                            )}
                            {row.esi && (
                              <span
                                className="text-[9px] px-1 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/40 font-mono font-bold leading-none"
                                title="Error State Indicator (ESI) — transmitter in error-passive state"
                              >
                                ESI
                              </span>
                            )}
                            {row.isNewId && (
                              <span className="text-[10px] font-sans text-indigo-300 font-semibold">
                                NEW
                              </span>
                            )}
                            {showCadenceCue && (
                              <span
                                className="text-[10px] font-mono text-cyan-300 font-semibold"
                                title={`${summary?.cadenceShiftCount} cadence shift event(s) detected on ${row.id}`}
                              >
                                Δt
                              </span>
                            )}
                            {showBurstCue && (
                              <span
                                className="text-[10px] font-mono text-indigo-300 font-semibold"
                                title={`${summary?.repeatBurstCount} repeat burst(s) detected on ${row.id}`}
                              >
                                {summary?.latestBurstRunLength ?? behaviorConfig.burst.minRepeats}×
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-3 align-top text-slate-200 font-sans font-medium">{row.name || 'Unknown'}</td>
                        <td className="py-2 px-3 align-top text-slate-300">can{row.bus}</td>
                        <td
                          className="py-2 px-3 align-top text-slate-400 tabular-nums whitespace-nowrap"
                          title={row.isFd ? `${row.data.length} bytes (CAN FD DLC ${row.rawDlc ?? lengthToDlc(row.data.length)})` : `${row.dlc} bytes`}
                        >
                          <span className={row.isFd ? 'text-cyan-300 font-semibold' : ''}>{row.dlc}</span>
                        </td>

                        {/* Sniffer Payload with Live Byte Deltas, Known-Noise Suppression & Right-Click Mute */}
                        <td className="py-2 px-3 align-top tracking-wider min-w-[280px]">
                          <div className={row.data.length > 8 ? 'grid grid-cols-[repeat(8,minmax(30px,auto))] gap-1 font-mono w-max' : 'flex items-center gap-1.5 font-mono w-max'}>
                            {row.data.map((byte, bIdx) => {
                              const isSuppressed = suppressedSet.has(bIdx);
                              const isCounterMasked = counterMaskedSet.has(bIdx);
                              const delta = isSuppressed ? 0 : (row.byteDeltas[bIdx] ?? 0);
                              const hexStr = byte.toString(16).toUpperCase().padStart(2, '0');
                              const pulse = latchedPulses.get(`${row.id}_D${bIdx}`);
                              const base = baselineMap.get(row.id);
                              const baseVal = base?.baselineData[bIdx];
                              const isDeviating = baselineActive && baseVal !== undefined && baseVal !== byte;
                              const isByteNotched = notchedMask && ((notchedMask[bIdx] || 0) & 0xFF) !== 0;

                              let colorClass = 'text-slate-300 bg-slate-950/40 border-slate-800/40 hover:border-blue-500/50 hover:text-white';
                              if (pulse) {
                                colorClass = 'bg-amber-500/30 text-amber-200 font-bold border-amber-500/80 shadow-xs ring-1 ring-amber-500/40';
                              } else if (isDeviating) {
                                colorClass = 'bg-rose-500/25 text-rose-200 font-bold border-rose-500/50';
                              } else if (highlightChanges && delta > 0) {
                                colorClass = 'bg-emerald-500/25 text-emerald-300 font-bold border-emerald-500/50 shadow-xs';
                              } else if (highlightChanges && delta < 0) {
                                colorClass = 'bg-rose-500/25 text-rose-300 font-bold border-rose-500/50 shadow-xs';
                              } else if (isByteNotched || isSuppressed || isCounterMasked) {
                                colorClass = 'text-slate-500 bg-slate-950/20 border-slate-900/40 opacity-65';
                              }

                              return (
                                <div
                                  key={bIdx}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setCorrelatorFrame(row.frame);
                                    setCorrelatorByteIdx(bIdx);
                                    setCorrelatorOpen(true);
                                  }}
                                  onContextMenu={(e) => handleOpenByteContextMenu(e, row.frame, bIdx, row.prevData?.[bIdx])}
                                  title={
                                    isSuppressed
                                      ? `Byte D${bIdx + 1}: 0x${hexStr} (Known muted transition — highlight suppressed)\nRight-click for filter actions`
                                      : isCounterMasked
                                      ? `Byte D${bIdx + 1}: 0x${hexStr} (Masked rolling counter / CRC byte)\nClick to correlate · Right-click for filter actions`
                                      : pulse
                                      ? `Latched Pulse: Base 0x${pulse.baselineVal.toString(16).padStart(2, '0')} ➔ Peak 0x${pulse.peakVal.toString(16).padStart(2, '0')}\nClick to correlate · Right-click to mute`
                                      : delta !== 0
                                      ? `Byte D${bIdx + 1}: 0x${hexStr} (${delta > 0 ? '+Increased' : '-Decreased'})\nPrev: 0x${(row.prevData?.[bIdx] ?? byte).toString(16).toUpperCase().padStart(2, '0')}\nClick to correlate · Right-click to mute transition`
                                      : `Byte D${bIdx + 1}: 0x${hexStr}\nClick to correlate · Right-click for filter actions`
                                  }
                                  className={`px-1.5 py-0.5 rounded border transition inline-flex flex-col items-center cursor-pointer relative group ${colorClass}`}
                                >
                                  <div className="flex items-center space-x-1">
                                    <span className="text-[8px] text-slate-500 font-sans leading-none pb-0.5 select-none">D{bIdx + 1}</span>
                                    {pulse && (
                                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-ping inline-block" />
                                    )}
                                  </div>
                                  <span className="leading-none text-[11px]">{hexStr}</span>
                                  {delta !== 0 && (
                                    <span className={`text-[8px] font-bold leading-none mt-0.5 ${delta > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                      {delta > 0 ? '+' : '-'}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </td>

                        <td className="py-2 px-3 align-top text-slate-400 font-sans max-w-[140px] truncate" title={row.ascii}>{row.ascii}</td>
                        <td className={`py-2 px-3 align-top text-right font-mono tabular-nums ${showCadenceCue ? 'text-cyan-300 font-semibold' : 'text-slate-300'}`}>
                          {row.periodMs > 0 ? `${row.periodMs.toFixed(1)}ms` : '—'}
                        </td>
                        <td className="py-2 px-3 align-top text-right text-slate-300 font-mono tabular-nums">{row.freqHz > 0 ? `${row.freqHz}Hz` : '—'}</td>
                        <td className="py-2 px-3 align-top text-right text-slate-400 tabular-nums">{row.count.toLocaleString()}</td>
                        <td className="py-2 px-3 align-top text-right text-slate-500 font-mono tabular-nums text-[11px]">
                          {row.lastDeltaSec < 1 ? '<1s' : `${row.lastDeltaSec.toFixed(1)}s`}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
          /* TRACE VIEW: Virtualized Chronological 60 FPS Stream */
          <div ref={tableContainerRef} onScroll={handleScroll} className="flex-1 overflow-auto">
            <table className="min-w-full w-max text-left border-collapse font-mono text-xs">
              <thead className="bg-slate-900/95 text-slate-400 sticky top-0 border-b border-slate-800 select-none z-10">
                <tr>
                  <th 
                    onClick={() => {
                      if (traceSortBy === 'time') setTraceSortAsc(!traceSortAsc);
                      else { setTraceSortBy('time'); setTraceSortAsc(true); }
                    }}
                    className="py-2.5 px-3 font-medium cursor-pointer hover:text-white transition select-none"
                    title="Sort by Timestamp (Arrival Order)"
                  >
                    Timestamp {traceSortBy === 'time' && (traceSortAsc ? '▲' : '▼')}
                  </th>
                  <th 
                    onClick={() => {
                      if (traceSortBy === 'bus') setTraceSortAsc(!traceSortAsc);
                      else { setTraceSortBy('bus'); setTraceSortAsc(true); setAutoScroll(false); }
                    }}
                    className="py-2.5 px-3 font-medium cursor-pointer hover:text-white transition select-none"
                    title="Sort by Bus Channel"
                  >
                    Bus {traceSortBy === 'bus' && (traceSortAsc ? '▲' : '▼')}
                  </th>
                  <th className="py-2.5 px-3 font-medium">Dir</th>
                  <th 
                    onClick={() => {
                      if (traceSortBy === 'id') setTraceSortAsc(!traceSortAsc);
                      else { setTraceSortBy('id'); setTraceSortAsc(true); setAutoScroll(false); }
                    }}
                    className="py-2.5 px-3 font-medium cursor-pointer hover:text-white transition select-none"
                    title="Sort by CAN ID"
                  >
                    CAN ID {traceSortBy === 'id' && (traceSortAsc ? '▲' : '▼')}
                  </th>
                  <th 
                    onClick={() => {
                      if (traceSortBy === 'name') setTraceSortAsc(!traceSortAsc);
                      else { setTraceSortBy('name'); setTraceSortAsc(true); setAutoScroll(false); }
                    }}
                    className="py-2.5 px-3 font-medium cursor-pointer hover:text-white transition select-none"
                    title="Sort by Message Name"
                  >
                    Message Name {traceSortBy === 'name' && (traceSortAsc ? '▲' : '▼')}
                  </th>
                  <th 
                    onClick={() => {
                      if (traceSortBy === 'dlc') setTraceSortAsc(!traceSortAsc);
                      else { setTraceSortBy('dlc'); setTraceSortAsc(true); setAutoScroll(false); }
                    }}
                    className="py-2.5 px-3 font-medium cursor-pointer hover:text-white transition select-none"
                    title="Sort by DLC Length"
                  >
                    DLC {traceSortBy === 'dlc' && (traceSortAsc ? '▲' : '▼')}
                  </th>
                  <th className="py-2.5 px-3 font-medium min-w-[280px] whitespace-nowrap">Data Bytes (D1–D64)</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">ASCII</th>
                  <th 
                    onClick={() => {
                      if (traceSortBy === 'count') setTraceSortAsc(!traceSortAsc);
                      else { setTraceSortBy('count'); setTraceSortAsc(true); setAutoScroll(false); }
                    }}
                    className="py-2.5 px-3 font-medium text-right cursor-pointer hover:text-white transition select-none"
                    title="Sort by Message Count"
                  >
                    Count {traceSortBy === 'count' && (traceSortAsc ? '▲' : '▼')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-900">
                {filteredTraceEntries.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="text-center py-16 text-slate-500 font-sans">
                      <div className="max-w-md mx-auto space-y-2">
                        <p className="font-medium text-slate-400">No CAN frames match current filter.</p>
                        <p className="text-xs text-slate-500">
                          Adjust message rules, behavior detectors, or ID selections in the Filters sidebar.
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  <>
                    {topPadding > 0 && (
                      <tr style={{ height: `${topPadding}px` }}>
                        <td colSpan={9} className="p-0 border-0" />
                      </tr>
                    )}
                    {visibleEntries.map(({ frame, annotation }, idx) => {
                      const isSelected =
                        isInspectorOpen &&
                        selectedFrame?.id === frame.id &&
                        selectedFrame?.timestamp === frame.timestamp;
                      const showCadenceTint = behaviorConfig.cadence.mode !== 'off' && annotation.isCadenceShift;
                      const showBurstTint = behaviorConfig.burst.mode !== 'off' && annotation.isRepeatBurst;
                      const showRuleTint =
                        behaviorConfig.ruleMode === 'highlight' &&
                        behaviorConfig.ruleText.trim().length > 0 &&
                        annotation.ruleMatched;

                      const ruleBytesSet = new Set(annotation.ruleMatchedBytes);
                      const burstCmdSet = new Set(annotation.burstCommandBytes);
                      const suppressedSet = new Set(annotation.suppressedBytes);
                      const counterMaskedSet = new Set(annotation.counterMaskedBytes);

                      return (
                        <tr
                          key={`${frame.id}-${frame.timestamp}-${startIndex + idx}`}
                          onClick={() => handleSelectFrame(frame)}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-blue-600/20'
                              : annotation.isContextFrame
                              ? 'bg-slate-900/40 opacity-75 hover:opacity-100'
                              : showBurstTint
                              ? 'bg-indigo-500/15 hover:bg-indigo-500/20'
                              : showRuleTint
                              ? 'bg-amber-500/10 hover:bg-amber-500/15'
                              : showCadenceTint
                              ? 'bg-cyan-500/10 hover:bg-cyan-500/15'
                              : 'hover:bg-slate-900/60'
                          }`}
                        >
                          <td
                            className={`py-2 px-3 font-mono tabular-nums whitespace-nowrap ${
                              showCadenceTint
                                ? 'text-cyan-300 bg-cyan-500/15 font-semibold'
                                : 'text-slate-400'
                            }`}
                            title={
                              showCadenceTint && annotation.cadenceBaselineMs !== undefined
                                ? `${annotation.isCadenceRecovery ? 'Cadence recovery' : 'Cadence shift'}: baseline ${annotation.cadenceBaselineMs}ms → ${annotation.cadenceDeltaMs}ms`
                                : annotation.isContextFrame
                                ? '±1 adjacent context frame for behavior detector'
                                : undefined
                            }
                          >
                            <span>+{frame.timestamp.toFixed(3)}s</span>
                            {showCadenceTint && (
                              <span className="ml-1.5 text-[10px] text-cyan-300 font-semibold">
                                {annotation.isCadenceRecovery ? 'Δt↺' : 'Δt'}
                              </span>
                            )}
                            {annotation.isContextFrame && (
                              <span className="ml-1.5 text-[10px] text-slate-500 font-sans">ctx</span>
                            )}
                          </td>
                          <td className="py-2 px-3 align-top text-slate-300">can{frame.bus}</td>
                          <td className="py-2 px-3 align-top">
                            {frame.direction === 'TX' ? (
                              <span className="flex items-center text-amber-400 font-bold"><ArrowUpRight className="w-3 h-3 mr-0.5" /> TX</span>
                            ) : (
                              <span className="flex items-center text-emerald-400 font-medium"><ArrowDownLeft className="w-3 h-3 mr-0.5" /> RX</span>
                            )}
                          </td>
                          <td className="py-2 px-3 align-top font-bold text-blue-400 font-mono tabular-nums">
                            <div className="flex items-center flex-wrap gap-1">
                              <span>{frame.id}</span>
                              {(frame.isFd || frame.data.length > 8) && (
                                <span
                                  className="text-[9px] px-1 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 font-mono font-bold leading-none"
                                  title={`CAN FD frame (${frame.data.length} bytes, DLC ${frame.rawDlc ?? lengthToDlc(frame.data.length)})`}
                                >
                                  FD
                                </span>
                              )}
                              {frame.brs && (
                                <span
                                  className="text-[9px] px-1 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/40 font-mono font-bold leading-none"
                                  title="Bit Rate Switch (BRS)"
                                >
                                  BRS
                                </span>
                              )}
                              {frame.esi && (
                                <span
                                  className="text-[9px] px-1 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/40 font-mono font-bold leading-none"
                                  title="Error State Indicator (ESI)"
                                >
                                  ESI
                                </span>
                              )}
                              {frame.isNewId && (
                                <span className="text-[10px] font-sans text-indigo-300 font-semibold">
                                  NEW
                                </span>
                              )}
                              {showBurstTint && (
                                <span
                                  className="text-[10px] font-mono text-indigo-300 font-semibold"
                                  title={`E-GMP repeat burst (${annotation.burstRunLength}× identical non-counter command frames)`}
                                >
                                  {annotation.burstRunLength}×
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-3 align-top text-slate-200 font-sans font-medium">{frame.name || 'Unknown'}</td>
                          <td
                            className="py-2 px-3 align-top text-slate-400 tabular-nums whitespace-nowrap"
                            title={frame.isFd || frame.data.length > 8 ? `${frame.data.length} bytes (CAN FD DLC ${frame.rawDlc ?? lengthToDlc(frame.data.length)})` : `${frame.dlc} bytes`}
                          >
                            <span className={frame.isFd || frame.data.length > 8 ? 'text-cyan-300 font-semibold' : ''}>{frame.dlc}</span>
                          </td>

                          {/* SavvyLens Byte D1-D64 Highlighting, Known-Noise Suppression & Right-Click Mute */}
                          <td className="py-2 px-3 align-top tracking-wider min-w-[280px]">
                            <div className={frame.data.length > 8 ? 'grid grid-cols-[repeat(8,minmax(30px,auto))] gap-1 font-mono w-max' : 'flex items-center gap-1.5 font-mono w-max'}>
                              {frame.data.map((byte, bIdx) => {
                                const isSuppressed = suppressedSet.has(bIdx);
                                const isCounterMasked = counterMaskedSet.has(bIdx);
                                const isChanged = highlightChanges && annotation.effectiveChangedBytes[bIdx];
                                const isRuleMatchedByte =
                                  (showRuleTint || behaviorConfig.ruleMode === 'include') &&
                                  behaviorConfig.ruleText.trim().length > 0 &&
                                  ruleBytesSet.has(bIdx);
                                const isBurstCmdByte = showBurstTint && burstCmdSet.has(bIdx);
                                const hexStr = byte.toString(16).toUpperCase().padStart(2, '0');
                                const pulse = latchedPulses.get(`${frame.id}_D${bIdx}`);
                                const base = baselineMap.get(frame.id);
                                const baseVal = base?.baselineData[bIdx];
                                const isDeviating = baselineActive && baseVal !== undefined && baseVal !== byte;

                                return (
                                  <div
                                    key={bIdx}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setCorrelatorFrame(frame);
                                      setCorrelatorByteIdx(bIdx);
                                      setCorrelatorOpen(true);
                                    }}
                                    onContextMenu={(e) => handleOpenByteContextMenu(e, frame, bIdx, frame.prevData?.[bIdx])}
                                    title={
                                      isSuppressed
                                        ? `Byte D${bIdx + 1}: 0x${hexStr} (Known muted transition — highlight suppressed)\nRight-click for filter actions`
                                        : isBurstCmdByte
                                        ? `Byte D${bIdx + 1}: 0x${hexStr} (Repeat burst command byte)\nClick to correlate · Right-click to mute`
                                        : isCounterMasked
                                        ? `Byte D${bIdx + 1}: 0x${hexStr} (Auto/manual masked counter or CRC byte)\nClick to correlate · Right-click for filter actions`
                                        : pulse
                                        ? `Latched Pulse: Base 0x${pulse.baselineVal.toString(16).padStart(2, '0')} ➔ Peak 0x${pulse.peakVal.toString(16).padStart(2, '0')} ➔ Cur 0x${pulse.currentVal.toString(16).padStart(2, '0')} (${describeBitDifference(pulse.baselineVal, pulse.peakVal)})\nClick to correlate · Right-click to mute`
                                        : isChanged
                                        ? `Byte D${bIdx + 1} changed! Prev: 0x${(frame.prevData?.[bIdx] ?? byte).toString(16).toUpperCase().padStart(2, '0')}\nClick to correlate · Right-click to mute transition`
                                        : `Byte D${bIdx + 1}: 0x${hexStr}\nClick to correlate · Right-click for filter actions`
                                    }
                                    className={`px-1.5 py-0.5 rounded transition inline-flex flex-col items-center cursor-pointer relative group ${
                                      pulse
                                        ? 'bg-amber-500/30 text-amber-200 font-bold border border-amber-500/80 shadow-xs ring-1 ring-amber-500/40'
                                        : isBurstCmdByte
                                        ? 'bg-indigo-500/30 text-indigo-200 font-bold border border-indigo-400/70'
                                        : isRuleMatchedByte
                                        ? 'bg-amber-500/30 text-amber-200 font-bold border border-amber-400/70'
                                        : isDeviating
                                        ? 'bg-rose-500/25 text-rose-200 font-bold border border-rose-500/50'
                                        : isChanged
                                        ? 'bg-amber-500/25 text-amber-300 font-bold border border-amber-500/40 shadow-xs'
                                        : isSuppressed || isCounterMasked
                                        ? 'text-slate-500 bg-slate-950/20 border border-slate-900/40 opacity-65'
                                        : 'text-slate-300 bg-slate-950/40 border border-slate-800/40 hover:border-blue-500/50 hover:text-white'
                                    }`}
                                  >
                                    <div className="flex items-center space-x-1">
                                      <span className="text-[8px] text-slate-500 font-sans leading-none pb-0.5 select-none">D{bIdx + 1}</span>
                                      {pulse && (
                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-ping inline-block" />
                                      )}
                                    </div>
                                    <span className="leading-none text-[11px]">{hexStr}</span>
                                    {pulse && (
                                      <span className="text-[8px] text-amber-300 font-bold leading-none mt-0.5">
                                        Δ{pulse.peakVal.toString(16).toUpperCase().padStart(2, '0')}
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </td>

                          <td className="py-2 px-3 align-top text-slate-400 font-sans max-w-[140px] truncate" title={frame.ascii}>{frame.ascii}</td>
                          <td className="py-2 px-3 align-top text-right text-slate-400 tabular-nums">{frame.count}</td>
                        </tr>
                      );
                    })}
                    {bottomPadding > 0 && (
                      <tr style={{ height: `${bottomPadding}px` }}>
                        <td colSpan={9} className="p-0 border-0" />
                      </tr>
                    )}
                  </>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* SavvyLens Frame Inspector: Multi-Tab reverse engineering panel */}
      {isInspectorOpen && selectedFrame && (
        <div className={`${isInspectorExpanded ? 'absolute inset-0 z-40 w-full h-full' : 'w-[480px] xl:w-[540px] shrink-0 border-l border-slate-800'} bg-slate-900 flex flex-col overflow-hidden select-none transition-all duration-150`}>
          {/* Top Panel Header */}
          <div className="p-4 border-b border-slate-800 flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <Eye className="w-4 h-4 text-blue-400" />
              <div>
                <div className="flex items-center space-x-2">
                  <h3 className="font-bold text-sm text-white">SavvyLens Inspector</h3>
                  {isInspectorExpanded && (
                    <span className="px-2 py-0.5 rounded-md bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[10px] font-bold uppercase tracking-wider">
                      Full Window
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-mono text-blue-400">{selectedFrame.id} @ +{selectedFrame.timestamp.toFixed(3)}s</span>
              </div>
            </div>
            <div className="flex items-center space-x-1.5">
              <button
                onClick={() => setIsInspectorExpanded(!isInspectorExpanded)}
                title={isInspectorExpanded ? 'Restore to sidebar width (Exit full screen)' : 'Expand sidebar to full screen'}
                className={`p-1.5 rounded-lg border transition cursor-pointer flex items-center justify-center ${
                  isInspectorExpanded 
                    ? 'bg-blue-600/30 text-blue-300 border-blue-500/50 hover:bg-blue-600/40 hover:text-white shadow-xs' 
                    : 'bg-slate-800 text-slate-300 border-slate-700 hover:text-white hover:bg-slate-700 hover:border-slate-600'
                }`}
                aria-label={isInspectorExpanded ? 'Restore to sidebar width' : 'Expand to full screen'}
              >
                {isInspectorExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
              <button 
                onClick={handleCloseInspector}
                title="Close inspector sidebar (Esc)"
                className="text-slate-300 hover:text-white text-xs px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 active:bg-slate-600 border border-slate-700 hover:border-slate-600 transition cursor-pointer flex items-center space-x-1 font-medium shadow-xs"
                aria-label="Close inspector"
              >
                <X className="w-3.5 h-3.5" />
                <span>Close</span>
              </button>
            </div>
          </div>

          {/* Occurrence Stepper & Quick Nav for this CAN ID */}
          {messageStates && (
            <div className="px-3.5 py-2 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center space-x-1.5">
                <button
                  onClick={() => {
                    if (messageStates.currentIndex > 0) {
                      handleSelectFrame(messageStates.allIdFrames[messageStates.currentIndex - 1]);
                    }
                  }}
                  disabled={messageStates.currentIndex <= 0}
                  title="Jump to previous occurrence (-1)"
                  className="p-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>

                <div className="text-[11px] font-mono whitespace-nowrap">
                  <span className="text-slate-400">State: </span>
                  <span className="text-blue-400 font-bold">{messageStates.currentIndex + 1}</span>
                  <span className="text-slate-500"> / {messageStates.totalOccurrences}</span>
                </div>

                <button
                  onClick={() => {
                    if (messageStates.currentIndex < messageStates.totalOccurrences - 1) {
                      handleSelectFrame(messageStates.allIdFrames[messageStates.currentIndex + 1]);
                    }
                  }}
                  disabled={messageStates.currentIndex >= messageStates.totalOccurrences - 1}
                  title="Jump to next occurrence (+1)"
                  className="p-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Mini State Quick Jump Chips */}
              <div className="flex items-center space-x-1 font-mono text-[9px] overflow-x-auto py-0.5">
                {messageStates.prevStates.map(s => (
                  <button
                    key={s.relativeOffset}
                    onClick={() => handleSelectFrame(s.frame)}
                    title={`Jump to state ${s.relativeOffset} (${s.deltaMs}ms)`}
                    className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-400 hover:text-white hover:bg-slate-800 border border-slate-800 cursor-pointer transition"
                  >
                    {s.relativeOffset}
                  </button>
                ))}
                <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white font-bold shadow-xs">
                  0
                </span>
                {messageStates.nextStates.map(s => (
                  <button
                    key={s.relativeOffset}
                    onClick={() => handleSelectFrame(s.frame)}
                    title={`Jump to state +${s.relativeOffset} (+${s.deltaMs}ms)`}
                    className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-400 hover:text-white hover:bg-slate-800 border border-slate-800 cursor-pointer transition"
                  >
                    +{s.relativeOffset}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Navigation Tabs */}
          <div className="flex border-b border-slate-800 bg-slate-950/60 p-1 text-xs gap-1">
            <button
              onClick={() => setInspectorTab('states')}
              className={`flex-1 py-1.5 px-2 rounded-lg font-medium flex items-center justify-center space-x-1 transition cursor-pointer ${
                inspectorTab === 'states' 
                  ? 'bg-blue-600 text-white shadow-xs' 
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>±5 States</span>
              {messageStates && (
                <span className="text-[10px] bg-blue-500/20 text-blue-200 px-1 py-0.2 rounded font-mono">
                  {messageStates.prevStates.length}+{messageStates.nextStates.length}
                </span>
              )}
            </button>

            <button
              onClick={() => setInspectorTab('matrix')}
              className={`flex-1 py-1.5 px-2 rounded-lg font-medium flex items-center justify-center space-x-1 transition cursor-pointer ${
                inspectorTab === 'matrix' 
                  ? 'bg-blue-600 text-white shadow-xs' 
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Bit Matrix</span>
            </button>

            <button
              onClick={() => setInspectorTab('signal_types')}
              className={`flex-1 py-1.5 px-2 rounded-lg font-medium flex items-center justify-center space-x-1 transition cursor-pointer ${
                inspectorTab === 'signal_types' 
                  ? 'bg-blue-600 text-white shadow-xs' 
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BrainCircuit className="w-3.5 h-3.5" />
              <span>Signals</span>
            </button>

            <button
              onClick={() => setInspectorTab('correlations')}
              className={`flex-1 py-1.5 px-2 rounded-lg font-medium flex items-center justify-center space-x-1 transition cursor-pointer ${
                inspectorTab === 'correlations' 
                  ? 'bg-blue-600 text-white shadow-xs' 
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <GitMerge className="w-3.5 h-3.5" />
              <span>Correlated</span>
              {correlatedEvents.length > 0 && (
                <span className="text-[10px] bg-blue-500/20 text-blue-300 px-1.5 py-0.2 rounded-full font-mono">
                  {correlatedEvents.length}
                </span>
              )}
            </button>
          </div>

          {/* Tab Body Container */}
          <div className="flex-1 p-4 overflow-y-auto space-y-4 text-xs">
            {/* Meta Card (Always visible at top of inspector) */}
            <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-1.5">
              <div className="flex justify-between items-center">
                <span className="text-slate-400">CAN ID:</span>
                <span className="font-mono font-bold text-blue-400 text-sm">{selectedFrame.id} (Dec: {selectedFrame.decimalId})</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-400">Message Name:</span>
                <span className="font-medium text-slate-200">{selectedFrame.name || 'Unknown'}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-400">Timestamp:</span>
                <span className="font-mono text-slate-300">+{selectedFrame.timestamp.toFixed(4)}s</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-400">Bus / Direction:</span>
                <span className="font-mono text-slate-300">can{selectedFrame.bus} ({selectedFrame.direction || 'RX'})</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-400">Frame Format:</span>
                <div className="flex items-center space-x-1.5 font-mono">
                  {selectedFrame.isFd || selectedFrame.data.length > 8 ? (
                    <>
                      <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 text-[10px] font-bold">
                        CAN FD
                      </span>
                      {selectedFrame.brs && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold">
                          BRS
                        </span>
                      )}
                      {selectedFrame.esi && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[10px] font-bold">
                          ESI
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-slate-300">Classic CAN</span>
                  )}
                </div>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-400">Payload Length:</span>
                <span className="font-mono text-slate-300">
                  {selectedFrame.data.length} bytes
                  {(selectedFrame.isFd || selectedFrame.data.length > 8) && (
                    <span className="text-cyan-400 ml-1">
                      (DLC {selectedFrame.rawDlc ?? lengthToDlc(selectedFrame.data.length)})
                    </span>
                  )}
                </span>
              </div>
            </div>

            {/* Quick Action Bar for Selected Frame */}
            <div className="flex items-center space-x-2">
              {onQuickBookmark && (
                <button
                  onClick={onQuickBookmark}
                  className="flex-1 py-1.5 px-2.5 bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 rounded-lg text-xs font-semibold flex items-center justify-center space-x-1.5 transition cursor-pointer"
                >
                  <BookmarkIcon className="w-3.5 h-3.5" />
                  <span>Bookmark [B]</span>
                </button>
              )}
              {onAddCanTrigger && (
                <button
                  onClick={() => {
                    setIsMappingTrigger(!isMappingTrigger);
                    if (!mapTriggerName) {
                      setMapTriggerName(`${selectedFrame.name || selectedFrame.id} Sync Trigger`);
                    }
                  }}
                  className="flex-1 py-1.5 px-2.5 bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 rounded-lg text-xs font-semibold flex items-center justify-center space-x-1.5 transition cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{isMappingTrigger ? 'Close Map' : 'Map to Trigger'}</span>
                </button>
              )}
            </div>

            {/* Inline CAN Message Trigger Mapper */}
            {isMappingTrigger && onAddCanTrigger && (
              <div className="bg-slate-950 p-3 rounded-xl border border-indigo-500/40 space-y-2.5 shadow-sm">
                <div className="flex items-center justify-between text-indigo-300 font-bold text-xs pb-1 border-b border-slate-800">
                  <span>Map {selectedFrame.id} as Bookmark Trigger</span>
                  <span className="text-[10px] text-slate-400">
                    D1–D{Math.min(64, Math.max(8, selectedFrame.data.length))}
                  </span>
                </div>

                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Trigger Name</label>
                  <input
                    type="text"
                    value={mapTriggerName}
                    onChange={e => setMapTriggerName(e.target.value)}
                    placeholder="e.g. Steering Wheel Button"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">
                      Target Byte (D1–D{Math.min(64, Math.max(8, selectedFrame.data.length))})
                    </label>
                    <select
                      value={mapByteChoice}
                      onChange={e => setMapByteChoice(Number(e.target.value))}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white font-mono focus:outline-none focus:border-indigo-500"
                    >
                      {Array.from({ length: Math.min(64, Math.max(8, selectedFrame.data.length)) }, (_, i) => i + 1).map(n => {
                        const bVal = selectedFrame.data[n - 1];
                        const hexVal = bVal !== undefined ? ` (0x${bVal.toString(16).toUpperCase().padStart(2, '0')})` : '';
                        return (
                          <option key={n} value={n}>Byte D{n}{hexVal}</option>
                        );
                      })}
                      <option value={0}>Any Byte (Any on {selectedFrame.id})</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Current Byte Hex</label>
                    <div className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1 text-xs font-mono text-amber-300 font-bold">
                      0x{(selectedFrame.data[mapByteChoice === 0 ? 0 : mapByteChoice - 1] ?? 0).toString(16).toUpperCase().padStart(2, '0')}
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => {
                    const chosenByteVal = mapByteChoice === 0 
                      ? 0 
                      : (selectedFrame.data[mapByteChoice - 1] ?? 0);
                    const hexStr = `0x${chosenByteVal.toString(16).toUpperCase().padStart(2, '0')}`;
                    
                    onAddCanTrigger({
                      id: 'trig-' + Date.now(),
                      name: mapTriggerName.trim() || `${selectedFrame.id} Byte D${mapByteChoice} Trigger`,
                      enabled: true,
                      canId: selectedFrame.id,
                      targetByte: mapByteChoice,
                      condition: mapByteChoice === 0 ? 'any_message' : 'equals',
                      expectedHex: hexStr,
                      maskHex: '0xFF',
                      autoDisableOnTrigger: false,
                      cooldownMs: 800,
                      notes: `Auto-mapped from Live Sniffer: ${selectedFrame.id} on Byte ${mapByteChoice === 0 ? 'Any' : `D${mapByteChoice}`} == ${hexStr}`
                    });
                    setIsMappingTrigger(false);
                  }}
                  className="w-full py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold transition cursor-pointer shadow-sm"
                >
                  Save Trigger (Byte D{mapByteChoice === 0 ? 'Any' : mapByteChoice})
                </button>
              </div>
            )}

            {/* TAB 0: Previous 5 States & Next 5 States */}
            {inspectorTab === 'states' && messageStates && (
              <div className="space-y-4">
                {/* Recording Status & Freeze Buffer Action */}
                {isCapturing ? (
                  <div className="bg-amber-950/30 border border-amber-500/30 rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-2 text-amber-300 font-semibold text-xs">
                        <Radio className="w-3.5 h-3.5 animate-pulse text-amber-400" />
                        <span>Live Recording In Progress</span>
                      </div>
                      {onToggleCapture && (
                        <button
                          onClick={onToggleCapture}
                          className="px-2.5 py-1 bg-amber-600 hover:bg-amber-500 text-white rounded-lg text-xs font-semibold flex items-center space-x-1 cursor-pointer transition shadow-xs"
                        >
                          <Pause className="w-3 h-3" />
                          <span>Pause to Freeze</span>
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      Showing previous 5 states from live buffer. Next 5 states require paused playback or frames that arrive subsequent to this message.
                    </p>
                  </div>
                ) : (
                  <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex items-center justify-between">
                    <div className="flex items-center space-x-2 text-slate-300 font-semibold text-xs">
                      <Pause className="w-3.5 h-3.5 text-slate-400" />
                      <span>Recording Paused (Frozen Buffer)</span>
                    </div>
                    {onToggleCapture && (
                      <button
                        onClick={onToggleCapture}
                        className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold flex items-center space-x-1 cursor-pointer transition shadow-xs"
                      >
                        <Play className="w-3 h-3" />
                        <span>Resume Live</span>
                      </button>
                    )}
                  </div>
                )}

                {/* View Mode Toggle Header */}
                <div className="flex items-center justify-between pt-1">
                  <div>
                    <h4 className="text-xs font-bold text-slate-200 flex items-center space-x-1.5">
                      <History className="w-3.5 h-3.5 text-blue-400" />
                      <span>State Transitions (±5 States)</span>
                    </h4>
                    <span className="text-[10px] text-slate-400 font-mono">
                      CAN ID {selectedFrame.id} • {messageStates.totalOccurrences} total instances
                    </span>
                  </div>

                  <div className="flex items-center space-x-1 bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-[10px]">
                    <button
                      onClick={() => setStateViewMode('timeline')}
                      className={`px-2 py-0.5 rounded font-medium flex items-center space-x-1 transition cursor-pointer ${
                        stateViewMode === 'timeline'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Layers className="w-3 h-3" />
                      <span>Cards</span>
                    </button>
                    <button
                      onClick={() => setStateViewMode('table')}
                      className={`px-2 py-0.5 rounded font-medium flex items-center space-x-1 transition cursor-pointer ${
                        stateViewMode === 'table'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <TableIcon className="w-3 h-3" />
                      <span>Diff Table</span>
                    </button>
                  </div>
                </div>

                {/* MODE 1: Vertical Timeline View */}
                {stateViewMode === 'timeline' && (
                  <div className="space-y-3">
                    {/* SECTION 1: Previous 5 States */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-slate-400">
                        <span className="font-semibold text-slate-300 flex items-center space-x-1.5">
                          <span>Previous States</span>
                          <span className="text-[10px] text-slate-500 font-mono">
                            ({messageStates.prevStates.length} of 5 available)
                          </span>
                        </span>
                        <span className="text-[10px] text-slate-400">Prior in Time</span>
                      </div>

                      {messageStates.prevStates.length === 0 ? (
                        <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 text-slate-500 text-center text-[11px]">
                          Initial state: No previous occurrences of {selectedFrame.id} in this session.
                        </div>
                      ) : (
                        messageStates.prevStates.map((stateItem) => (
                          <div
                            key={stateItem.relativeOffset}
                            className="bg-slate-950 p-2.5 rounded-xl border border-slate-800 hover:border-slate-700 transition space-y-1.5"
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-2">
                                <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-800">
                                  State {stateItem.relativeOffset}
                                </span>
                                <span className="font-mono text-slate-400 text-[11px]">
                                  +{stateItem.frame.timestamp.toFixed(4)}s
                                </span>
                              </div>
                              <div className="flex items-center space-x-2">
                                <span className="font-mono text-amber-400 font-semibold text-[10px]">
                                  {stateItem.deltaMs} ms
                                </span>
                                <button
                                  onClick={() => handleSelectFrame(stateItem.frame)}
                                  className="text-[10px] text-blue-400 hover:text-blue-300 font-semibold hover:underline flex items-center space-x-0.5 cursor-pointer"
                                >
                                  <span>Inspect</span>
                                  <ArrowRight className="w-2.5 h-2.5" />
                                </button>
                              </div>
                            </div>

                            {/* D1-D64 Byte Visualizer with Difference Highlighting */}
                            <div className={stateItem.frame.data.length > 8 ? 'grid grid-cols-8 gap-1 font-mono' : 'flex items-center space-x-1 font-mono'}>
                              {stateItem.frame.data.map((byte, bIdx) => {
                                const differs = stateItem.changedBytesFromSelected[bIdx];
                                const hexStr = byte.toString(16).toUpperCase().padStart(2, '0');
                                return (
                                  <div
                                    key={bIdx}
                                    title={`Byte D${bIdx + 1}: 0x${hexStr}${differs ? ` (Differs from selected: 0x${(selectedFrame.data[bIdx] ?? 0).toString(16).toUpperCase().padStart(2, '0')})` : ''}`}
                                    className={`flex-1 py-1 rounded text-center text-[11px] font-medium border ${
                                      differs
                                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 font-bold'
                                        : 'bg-slate-900 text-slate-400 border-slate-800'
                                    }`}
                                  >
                                    <span className="block text-[7px] text-slate-500 leading-none pb-0.5">D{bIdx + 1}</span>
                                    <span className="leading-none">{hexStr}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    {/* SECTION 2: Current Selected State (Anchor) */}
                    <div className="bg-blue-950/30 border-2 border-blue-500 rounded-xl p-3 space-y-2 shadow-sm">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2">
                          <span className="px-2 py-0.5 rounded-full bg-blue-600 text-white font-bold text-[10px] shadow-xs">
                            Selected State [0] (Active Anchor)
                          </span>
                          <span className="font-mono font-bold text-white text-xs">
                            +{selectedFrame.timestamp.toFixed(4)}s
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-blue-300">
                          Ref Delta: 0.0 ms
                        </span>
                      </div>

                      <div className={selectedFrame.data.length > 8 ? 'grid grid-cols-8 gap-1 font-mono' : 'flex items-center space-x-1 font-mono'}>
                        {selectedFrame.data.map((byte, bIdx) => {
                          const hexStr = byte.toString(16).toUpperCase().padStart(2, '0');
                          return (
                            <div
                              key={bIdx}
                              className="flex-1 py-1 rounded text-center text-[11px] font-bold bg-blue-900/50 text-blue-200 border border-blue-400/50"
                            >
                              <span className="block text-[7px] text-blue-300/80 leading-none pb-0.5">D{bIdx + 1}</span>
                              <span className="leading-none">{hexStr}</span>
                            </div>
                          );
                        })}
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono pt-1 border-t border-blue-900/40">
                        <span>ASCII: &quot;{selectedFrame.ascii}&quot;</span>
                        <span>Occurrence: #{messageStates.currentIndex + 1} of {messageStates.totalOccurrences}</span>
                      </div>
                    </div>

                    {/* SECTION 3: Next 5 States */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-slate-400">
                        <span className="font-semibold text-slate-300 flex items-center space-x-1.5">
                          <span>Next States</span>
                          <span className="text-[10px] text-slate-500 font-mono">
                            ({messageStates.nextStates.length} of 5 available)
                          </span>
                        </span>
                        <span className="text-[10px] text-slate-400">Subsequent in Time</span>
                      </div>

                      {messageStates.nextStates.length > 0 && (
                        messageStates.nextStates.map((stateItem) => (
                          <div
                            key={stateItem.relativeOffset}
                            className="bg-slate-950 p-2.5 rounded-xl border border-slate-800 hover:border-slate-700 transition space-y-1.5"
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-2">
                                <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-950/40 text-emerald-300 border border-emerald-500/30">
                                  State +{stateItem.relativeOffset}
                                </span>
                                <span className="font-mono text-slate-400 text-[11px]">
                                  +{stateItem.frame.timestamp.toFixed(4)}s
                                </span>
                              </div>
                              <div className="flex items-center space-x-2">
                                <span className="font-mono text-emerald-400 font-semibold text-[10px]">
                                  +{stateItem.deltaMs} ms
                                </span>
                                <button
                                  onClick={() => handleSelectFrame(stateItem.frame)}
                                  className="text-[10px] text-blue-400 hover:text-blue-300 font-semibold hover:underline flex items-center space-x-0.5 cursor-pointer"
                                >
                                  <span>Inspect</span>
                                  <ArrowRight className="w-2.5 h-2.5" />
                                </button>
                              </div>
                            </div>

                            {/* D1-D64 Byte Visualizer */}
                            <div className={stateItem.frame.data.length > 8 ? 'grid grid-cols-8 gap-1 font-mono' : 'flex items-center space-x-1 font-mono'}>
                              {stateItem.frame.data.map((byte, bIdx) => {
                                const differs = stateItem.changedBytesFromSelected[bIdx];
                                const hexStr = byte.toString(16).toUpperCase().padStart(2, '0');
                                return (
                                  <div
                                    key={bIdx}
                                    title={`Byte D${bIdx + 1}: 0x${hexStr}${differs ? ` (Differs from selected: 0x${(selectedFrame.data[bIdx] ?? 0).toString(16).toUpperCase().padStart(2, '0')})` : ''}`}
                                    className={`flex-1 py-1 rounded text-center text-[11px] font-medium border ${
                                      differs
                                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 font-bold'
                                        : 'bg-slate-900 text-slate-400 border-slate-800'
                                    }`}
                                  >
                                    <span className="block text-[7px] text-slate-500 leading-none pb-0.5">D{bIdx + 1}</span>
                                    <span className="leading-none">{hexStr}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))
                      )}

                      {messageStates.nextStates.length < 5 && (
                        <div className="p-3 bg-slate-950 rounded-xl border border-slate-800/80 text-slate-400 text-[11px] space-y-1">
                          {isCapturing ? (
                            <div className="flex items-start space-x-2">
                              <Radio className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 animate-pulse" />
                              <div>
                                <span className="font-semibold text-slate-200">Recording at live head:</span>{' '}
                                Subsequent states (+{messageStates.nextStates.length + 1} to +5) will append as new {selectedFrame.id} frames arrive. Pause recording to freeze and inspect historical logs.
                              </div>
                            </div>
                          ) : (
                            <div className="text-slate-500 text-center">
                              End of session reached: No further occurrences of {selectedFrame.id} recorded in this session.
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* MODE 2: High-Density Matrix Diff Table View (Dynamic D1–D64 columns) */}
                {stateViewMode === 'table' && (() => {
                  const allStates = [...messageStates.prevStates, messageStates.currentState!, ...messageStates.nextStates];
                  const maxStateBytes = Math.min(64, Math.max(8, ...allStates.map(s => s.frame.data.length)));
                  const colIndices = Array.from({ length: maxStateBytes }, (_, idx) => idx);
                  return (
                    <div className="bg-slate-950 rounded-xl border border-slate-800 overflow-x-auto">
                      <table className="w-full text-left font-mono text-[10px]">
                        <thead>
                          <tr className="border-b border-slate-800 text-slate-400 bg-slate-900/60">
                            <th className="py-2 px-2">State</th>
                            <th className="py-2 px-2">Delta</th>
                            {colIndices.map(bIdx => (
                              <th key={bIdx} className="py-2 px-1 text-center">D{bIdx + 1}</th>
                            ))}
                            <th className="py-2 px-2">ASCII</th>
                            <th className="py-2 px-1 text-right">Jump</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/60">
                          {allStates.map((item) => {
                            const isCurrent = item.relativeOffset === 0;
                            return (
                              <tr
                                key={item.relativeOffset}
                                className={`transition ${
                                  isCurrent
                                    ? 'bg-blue-950/40 text-white font-bold'
                                    : 'hover:bg-slate-900/80 text-slate-300'
                                }`}
                              >
                                <td className="py-1.5 px-2 font-bold whitespace-nowrap">
                                  {isCurrent ? (
                                    <span className="text-blue-400 font-extrabold">[0] Current</span>
                                  ) : item.relativeOffset > 0 ? (
                                    <span className="text-emerald-400">+{item.relativeOffset}</span>
                                  ) : (
                                    <span className="text-slate-400">{item.relativeOffset}</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 whitespace-nowrap text-slate-400">
                                  {item.relativeOffset === 0 ? '0.0 ms' : `${item.deltaMs > 0 ? '+' : ''}${item.deltaMs} ms`}
                                </td>
                                {colIndices.map((bIdx) => {
                                  const b = item.frame.data[bIdx];
                                  const differs = !isCurrent && item.changedBytesFromSelected[bIdx];
                                  return (
                                    <td
                                      key={bIdx}
                                      className={`py-1.5 px-1 text-center font-mono ${
                                        b === undefined
                                          ? 'text-slate-600'
                                          : differs
                                          ? 'bg-amber-500/20 text-amber-300 font-bold'
                                          : isCurrent
                                          ? 'text-blue-200'
                                          : 'text-slate-300'
                                      }`}
                                    >
                                      {b !== undefined ? b.toString(16).toUpperCase().padStart(2, '0') : '—'}
                                    </td>
                                  );
                                })}
                                <td className="py-1.5 px-2 text-slate-400 whitespace-nowrap max-w-[140px] truncate" title={item.frame.ascii}>
                                  {item.frame.ascii}
                                </td>
                                <td className="py-1.5 px-1 text-right">
                                  {isCurrent ? (
                                    <span className="text-[9px] text-blue-400 font-semibold">Active</span>
                                  ) : (
                                    <button
                                      onClick={() => handleSelectFrame(item.frame)}
                                      className="px-1.5 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-blue-400 hover:text-blue-300 border border-slate-800 text-[9px] cursor-pointer"
                                    >
                                      Jump
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* TAB 1: Bit Matrix & Decoded DBC */}
            {inspectorTab === 'matrix' && (
              <>
                <div>
                  <div className="text-slate-300 font-semibold mb-2 flex items-center justify-between">
                    <span className="flex items-center space-x-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-blue-400" />
                      <span>SavvyLens {selectedFrame.data.length}×8 Bit Matrix ({selectedFrame.data.length * 8} bits)</span>
                    </span>
                    <span className="text-[10px] text-amber-400 font-medium">Highlighting Toggled Bits</span>
                  </div>

                  <div className="space-y-2 font-mono text-[11px]">
                    {selectedFrame.data.map((byte, bIdx) => {
                      const xorMask = selectedFrame.changedBits?.[bIdx] || 0;
                      const isByteChanged = selectedFrame.changedBytes?.[bIdx];
                      const bitStr = byte.toString(2).padStart(8, '0');
                      
                      return (
                        <div 
                          key={bIdx} 
                          className={`p-2 rounded-lg border transition ${
                            isByteChanged 
                              ? 'bg-amber-950/20 border-amber-500/40' 
                              : 'bg-slate-950 border-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between text-slate-400 mb-1.5 text-[10px]">
                            <span>Byte D{bIdx + 1} (0x{byte.toString(16).toUpperCase().padStart(2, '0')})</span>
                            {isByteChanged && <span className="text-amber-400 font-semibold">Toggled Bits Detected</span>}
                          </div>

                          <div className="grid grid-cols-8 gap-1 text-center font-bold">
                            {bitStr.split('').map((bitChar, bitPos) => {
                              const bitIndex = 7 - bitPos; // MSB to LSB
                              const bitChanged = (xorMask & (1 << bitIndex)) !== 0;
                              return (
                                <div 
                                  key={bitPos}
                                  title={`Bit ${bitIndex}: ${bitChar}${bitChanged ? ' (Changed)' : ''}`}
                                  className={`py-1 rounded text-center transition ${
                                    bitChanged
                                      ? 'bg-amber-500 text-slate-950 font-extrabold ring-1 ring-amber-400'
                                      : bitChar === '1'
                                      ? 'bg-blue-600/30 text-blue-300 border border-blue-500/40'
                                      : 'bg-slate-900 text-slate-500 border border-slate-800'
                                  }`}
                                >
                                  {bitChar}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* DBC Decoded Signals (Real 512-bit Intel & Motorola Extractor) */}
                {matchedDbcMsg ? (
                  <div>
                    <div className="text-slate-300 font-semibold mb-2 flex items-center justify-between">
                      <span className="flex items-center space-x-1.5">
                        <span>DBC Decoded Signals</span>
                        {matchedDbcMsg.isFd && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-mono">
                            CAN FD
                          </span>
                        )}
                      </span>
                      <span className="text-[10px] bg-emerald-500/10 text-emerald-400 px-2 py-0.5 rounded border border-emerald-500/20">Matched</span>
                    </div>
                    <div className="space-y-2">
                      {matchedDbcMsg.signals.map((sig, sIdx) => {
                        const decoded = decodeDbcSignal(selectedFrame.data, sig);
                        const span = getSignalByteSpan(sig);
                        const byteLabel = span.startByte === span.endByte
                          ? `D${span.startByte}`
                          : `D${span.startByte}–D${span.endByte}`;
                        const decimals = Number.isInteger(sig.factor) && Number.isInteger(sig.offset) ? 0 : 2;
                        return (
                          <div key={sIdx} className="bg-slate-950 p-2.5 rounded-lg border border-slate-800">
                            <div className="flex justify-between items-center font-medium text-slate-200">
                              <span className="flex items-center space-x-1.5">
                                <span>{sig.name}</span>
                                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-800">
                                  {byteLabel}
                                </span>
                              </span>
                              <span className="text-blue-400 font-mono font-bold">
                                {decoded.physical.toFixed(decimals)} {sig.unit}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400 mt-1 flex justify-between font-mono">
                              <span>
                                Bit {sig.startBit}|{sig.length} ({sig.isBigEndian ? 'Motorola' : 'Intel'}{sig.isSigned ? ', Signed' : ''})
                              </span>
                              <span>Raw: {decoded.raw} | Range: {sig.min}..{sig.max}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="p-3 bg-slate-950 rounded-lg border border-slate-800 text-slate-400 text-center">
                    No DBC signal definition found for CAN ID {selectedFrame.id}.
                  </div>
                )}
              </>
            )}

            {/* TAB 2: SavvyLens Signal Type Heuristic Analysis */}
            {inspectorTab === 'signal_types' && signalAnalysis && (
              <div className="space-y-4">
                <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-200 flex items-center space-x-1.5">
                      <BrainCircuit className="w-4 h-4 text-blue-400" />
                      <span>Inferred Signal Archetypes</span>
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono">
                      {signalAnalysis.sampleCount} frames analyzed
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    SavvyLens evaluates transition monotonicity, bit distributions, and entropy to infer ECU signal types without DBC files.
                  </p>
                  <div className="flex items-center space-x-2 pt-1">
                    {signalAnalysis.hasAliveCounter && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold">
                        ✓ Alive Counter Found
                      </span>
                    )}
                    {signalAnalysis.hasChecksum && (
                      <span className="px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-300 border border-purple-500/30 text-[10px] font-semibold">
                        ✓ CRC/Checksum Found
                      </span>
                    )}
                  </div>
                </div>

                {/* Byte by Byte Inferred Type Cards */}
                <div className="space-y-2.5">
                  {signalAnalysis.byteAnalyses.map((byteAnalysis) => {
                    const currentByteVal = selectedFrame.data[byteAnalysis.byteIndex] ?? 0;
                    return (
                      <div 
                        key={byteAnalysis.byteIndex}
                        className="bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center space-x-2">
                            <span className="font-mono font-bold text-white text-xs bg-slate-900 px-2 py-0.5 rounded border border-slate-800">
                              Byte D{byteAnalysis.byteIndex + 1}
                            </span>
                            <span className="font-mono text-slate-400 text-xs">
                              0x{currentByteVal.toString(16).toUpperCase().padStart(2, '0')}
                            </span>
                          </div>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${getSignalTypeBadge(byteAnalysis.inferredType)}`}>
                            {byteAnalysis.inferredType}
                          </span>
                        </div>

                        <p className="text-[11px] text-slate-300 leading-relaxed">
                          {byteAnalysis.explanation}
                        </p>

                        <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1 border-t border-slate-900 font-mono">
                          <span>Confidence: <strong className="text-emerald-400">{byteAnalysis.confidence}%</strong></span>
                          <span>Range: 0x{byteAnalysis.min.toString(16).toUpperCase()}–0x{byteAnalysis.max.toString(16).toUpperCase()}</span>
                          <span>Unique: {byteAnalysis.uniqueValuesCount}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 3: Surrounding Correlated Messages Analysis */}
            {inspectorTab === 'correlations' && (
              <div className="space-y-4">
                <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-200 flex items-center space-x-1.5">
                      <GitMerge className="w-4 h-4 text-blue-400" />
                      <span>Surrounding Correlated Messages</span>
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono">
                      @ +{selectedFrame.timestamp.toFixed(3)}s
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Much like SavvyLens Bookmarks, this scans traffic in a temporal window around this frame to uncover synchronous causes and effects.
                  </p>

                  {/* Window Size Selector */}
                  <div className="flex items-center space-x-1 pt-1 overflow-x-auto pb-0.5">
                    <span className="text-[10px] text-slate-400 mr-1 whitespace-nowrap">Window:</span>
                    {[100, 250, 500, 1000, 2500, 5000].map(ms => (
                      <button
                        key={ms}
                        onClick={() => setCorrelationWindowMs(ms)}
                        className={`flex-1 min-w-[50px] py-1 rounded text-[10px] font-mono font-medium border transition cursor-pointer ${
                          correlationWindowMs === ms
                            ? 'bg-blue-600 text-white border-blue-500 shadow-xs'
                            : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
                        }`}
                      >
                        ±{ms >= 1000 ? `${ms / 1000}s` : `${ms}ms`}
                      </button>
                    ))}
                  </div>
                </div>

                {/* List of Correlated Messages */}
                {correlatedEvents.length === 0 ? (
                  <div className="text-center py-8 px-4 text-slate-400 bg-slate-950/80 rounded-xl border border-slate-800 space-y-3">
                    <div className="w-8 h-8 rounded-full bg-slate-900 border border-slate-800 flex items-center justify-center mx-auto text-slate-500">
                      <GitMerge className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-medium text-slate-300">No correlated messages found in ±{correlationWindowMs}ms window</p>
                      <p className="text-[11px] text-slate-500 mt-1">Try widening the temporal correlation window to scan broader traffic.</p>
                    </div>
                    <div className="flex items-center justify-center space-x-2 pt-1">
                      <button
                        onClick={() => setCorrelationWindowMs(1000)}
                        className="px-2.5 py-1 text-[11px] rounded bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 transition cursor-pointer"
                      >
                        ±1000ms
                      </button>
                      <button
                        onClick={() => setCorrelationWindowMs(2500)}
                        className="px-2.5 py-1 text-[11px] rounded bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 transition cursor-pointer"
                      >
                        ±2.5s
                      </button>
                      <button
                        onClick={() => setCorrelationWindowMs(5000)}
                        className="px-2.5 py-1 text-[11px] rounded bg-blue-600/30 hover:bg-blue-600/40 text-blue-200 border border-blue-500/40 transition cursor-pointer"
                      >
                        ±5.0s
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-[500px] overflow-y-auto pr-0.5">
                    {correlatedEvents.map(event => (
                      <div 
                        key={event.id}
                        className="bg-slate-950 p-3 rounded-xl border border-slate-800 hover:border-slate-700 transition space-y-2 shadow-xs"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center space-x-2">
                            <span className="font-mono font-bold text-blue-400 text-xs">
                              {event.id}
                            </span>
                            <span className="text-slate-300 text-xs font-medium">
                              {event.name || 'Unknown'}
                            </span>
                          </div>

                          <div className="flex items-center space-x-1.5">
                            <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-semibold ${
                              event.timeOffsetMs >= 0 
                                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30' 
                                : 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                            }`}>
                              {event.timeOffsetMs >= 0 ? `+${event.timeOffsetMs}ms` : `${event.timeOffsetMs}ms`}
                            </span>

                            <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${
                              event.correlationStrength === 'High'
                                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                : event.correlationStrength === 'Medium'
                                ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                                : 'bg-slate-800 text-slate-400 border-slate-700'
                            }`}>
                              {event.correlationStrength}
                            </span>
                          </div>
                        </div>

                        <p className="text-[11px] text-slate-300">
                          {event.reason}
                        </p>

                        <div className="flex items-center justify-between pt-1 border-t border-slate-900">
                          <span className="text-[10px] text-slate-400 font-mono">
                            Payload: {event.sampleData.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}
                          </span>

                          <div className="flex items-center space-x-1.5">
                            <button
                              onClick={() => {
                                const match = frames.find(f => f.id.toLowerCase() === event.id.toLowerCase());
                                if (match) handleSelectFrame(match);
                              }}
                              className="px-2 py-1 bg-slate-900 hover:bg-slate-800 text-blue-300 hover:text-white rounded text-[10px] font-medium transition cursor-pointer border border-slate-800"
                              title="Inspect this correlated frame"
                            >
                              Inspect Frame
                            </button>
                            <button
                              onClick={() => setSearchTerm(event.id)}
                              className="px-2 py-1 bg-slate-800 hover:bg-blue-600 text-slate-200 hover:text-white rounded text-[10px] font-medium transition flex items-center space-x-1 cursor-pointer"
                              title="Filter Live Sniffer to this correlated CAN ID"
                            >
                              <Filter className="w-3 h-3" />
                              <span>Filter ID</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Bookmark Action */}
                {onBookmarkFromFrame && (
                  <button
                    onClick={() => onBookmarkFromFrame(selectedFrame, correlatedEvents.map(e => e.id))}
                    className="w-full py-2 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-xl transition shadow-sm flex items-center justify-center space-x-2 text-xs"
                  >
                    <BookmarkIcon className="w-3.5 h-3.5" />
                    <span>Bookmark Event @ +{selectedFrame.timestamp.toFixed(2)}s ({correlatedEvents.length} Correlated IDs)</span>
                  </button>
                )}
              </div>
            )}

            {/* Bottom Send Action */}
            <button
              onClick={() => onSendCustomFrame(selectedFrame.id, selectedFrame.data, {
                isFd: selectedFrame.isFd || selectedFrame.data.length > 8,
                brs: selectedFrame.brs,
                esi: selectedFrame.esi,
              })}
              className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white font-medium rounded-xl transition border border-slate-700 text-xs cursor-pointer"
            >
              Resend {selectedFrame.isFd || selectedFrame.data.length > 8 ? 'CAN FD ' : ''}Frame ({selectedFrame.id})
            </button>
          </div>
        </div>
      )}

      {/* Value Echo & Command ↔ State Correlation Modal */}
      {correlatorFrame && (
        <ValueCorrelationModal
          isOpen={correlatorOpen}
          onClose={() => setCorrelatorOpen(false)}
          commandFrame={correlatorFrame}
          commandByteIdx={correlatorByteIdx}
          allFrames={frames}
        />
      )}

      {/* Right-Click Byte Context Menu (Quick-Mute / Mask / Isolate) */}
      <ByteContextMenu
        menu={byteContextMenu}
        onClose={() => setByteContextMenu(null)}
        onMuteTransition={handleMuteTransition}
        onMuteExactValue={handleMuteExactValue}
        onIgnoreCounterByte={handleIgnoreCounterByte}
        onShowTransitionsToValue={handleShowTransitionsToValue}
        onIsolateCanId={handleIsolateCanId}
      />
    </div>
  );
};
