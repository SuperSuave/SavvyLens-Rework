import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { 
  Search, Filter, ArrowUpRight, ArrowDownLeft, 
  Shield, Eye, Zap, Bookmark as BookmarkIcon, Sparkles, SlidersHorizontal, 
  BrainCircuit, GitMerge, Clock, Activity, Info, ListFilter, Check, X,
  Radio, Gauge, Hash, RefreshCw, History, ChevronLeft, ChevronRight,
  Pause, Table as TableIcon, Layers, ArrowRight, Maximize2, Minimize2, ChevronsUp, ChevronsDown,
  Repeat
} from 'lucide-react';
import { Button, Card, Chip, Input, Label, ListBox, Modal, Select, TextField } from '@heroui/react';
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
  DetectorMode,
  BehaviorAnalysisResult,
  FrameBehaviorAnnotation,
  IdBehaviorSummary,
  loadSavedFilterConfig,
  saveFilterConfigToStorage,
  normalizeCanIdKey,
  appendFilterRule,
  appendManualIgnoreByte,
} from '../utils/canBehaviorFilter';
import { IncrementalBehaviorAnalyzer } from '../utils/behaviorAnalyzer';
import { FilterSidebarPanel, DiscoveredCanIdItem } from './FilterSidebarPanel';
import { ByteContextMenu, ByteContextMenuState } from './ByteContextMenu';
import { decodeDbcSignal, getSignalByteSpan, lengthToDlc } from '../utils/canFd';
import { getBusBadgeClass, GlobalBusDescriptor, makeBusIdKey } from '../utils/busManager';
import {
  FrameIndex,
  findTimestampRange,
  getPrefixTrimUpdate,
  isAppendOnlyFrameUpdate,
  updateFrameIndex,
} from '../utils/liveFrameIndex';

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
  dbcMessages: DBCMessage[];
  globalBuses?: GlobalBusDescriptor[];
  onSendCustomFrame: (
    id: string,
    data: number[],
    options?: { bus?: number; isFd?: boolean; brs?: boolean; esi?: boolean; intervalMs?: number }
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
  onUniqueIdCountChange?: (count: number | null) => void;
  onNotify?: (message: string) => void;
}

type FilterMode = 'all' | 'changed' | 'diverged' | 'new_ids' | 'fd' | 'rx' | 'tx';

interface TraceEntry {
  frame: CANFrame;
  annotation: FrameBehaviorAnnotation;
  originalIndex: number;
}

interface TraceView {
  entries: TraceEntry[];
  flatFrames: CANFrame[];
  /** Leading entries whose frame and order did not change since the previous update. */
  stablePrefixCount: number;
}

interface TraceCache {
  framesRef: CANFrame[];
  length: number;
  entries: TraceEntry[];
  flatFrames: CANFrame[];
  filterMode: FilterMode;
  selectedBusFilter: 'all' | number;
  searchTokens: string[];
  traceSortBy: 'time' | 'id' | 'bus' | 'dlc' | 'name' | 'period' | 'count';
  traceSortAsc: boolean;
  pulseToken: unknown;
  baselineToken: unknown;
}

interface SnifferCache {
  framesRef: CANFrame[];
  length: number;
  map: Map<string, SnifferIdRow>;
  filterMode: FilterMode;
  selectedBusFilter: 'all' | number;
  searchTokens: string[];
  snifferSortBy: 'id' | 'period' | 'count' | 'activity';
  snifferSortAsc: boolean;
}

interface RowOffsetsCache {
  entries: TraceEntry[];
  offsets: Float64Array;
  count: number;
  height: number;
  estimateFn: (frame: CANFrame) => number;
}

const EMPTY_SNIFFER_ROWS: SnifferIdRow[] = [];

const QUICK_FILTER_LABELS: Record<FilterMode, string> = {
  all: 'All',
  changed: 'Changed Bits',
  diverged: 'Pulses / Diverged',
  new_ids: 'New IDs',
  fd: 'FD',
  rx: 'RX',
  tx: 'TX',
};
type InspectorTab = 'states' | 'matrix' | 'signal_types' | 'correlations';

type TraceColumnId = 'time' | 'bus' | 'dir' | 'id' | 'name' | 'dlc' | 'data' | 'ascii' | 'count';
type SnifferColumnId = 'id' | 'name' | 'bus' | 'dlc' | 'data' | 'ascii' | 'period' | 'freq' | 'count' | 'age';

interface ColumnDef<T extends string> {
  id: T;
  label: string;
}

// Order matters: the index of each column maps to the cN tokens hidden by CSS (see .col-table rules in index.css)
const TRACE_COLUMNS: ColumnDef<TraceColumnId>[] = [
  { id: 'time', label: 'Timestamp' },
  { id: 'bus', label: 'Bus' },
  { id: 'dir', label: 'Dir' },
  { id: 'id', label: 'CAN ID' },
  { id: 'name', label: 'Message Name' },
  { id: 'dlc', label: 'DLC' },
  { id: 'data', label: 'Data Bytes' },
  { id: 'ascii', label: 'ASCII' },
  { id: 'count', label: 'Count' },
];

const SNIFFER_COLUMNS: ColumnDef<SnifferColumnId>[] = [
  { id: 'id', label: 'CAN ID' },
  { id: 'name', label: 'Message Name' },
  { id: 'bus', label: 'Bus' },
  { id: 'dlc', label: 'DLC' },
  { id: 'data', label: 'Data Bytes' },
  { id: 'ascii', label: 'ASCII' },
  { id: 'period', label: 'Period' },
  { id: 'freq', label: 'Freq' },
  { id: 'count', label: 'Count' },
  { id: 'age', label: 'Age' },
];

const DEFAULT_TRACE_COLUMNS: Record<TraceColumnId, boolean> = {
  time: true,
  bus: true,
  dir: true,
  id: true,
  name: true,
  dlc: false,
  data: true,
  ascii: false,
  count: true,
};

const DEFAULT_SNIFFER_COLUMNS: Record<SnifferColumnId, boolean> = {
  id: true,
  name: true,
  bus: true,
  dlc: false,
  data: true,
  ascii: false,
  period: true,
  freq: true,
  count: true,
  age: true,
};

const TRACE_COLUMN_STORAGE_KEY = 'savvylens.traceColumns';
const SNIFFER_COLUMN_STORAGE_KEY = 'savvylens.snifferColumns';

const loadColumnPrefs = <T extends string>(key: string, defaults: Record<T, boolean>): Record<T, boolean> => {
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<T, boolean>>;
    const next = { ...defaults };
    (Object.keys(defaults) as T[]).forEach(col => {
      if (typeof parsed[col] === 'boolean') next[col] = parsed[col] as boolean;
    });
    return next;
  } catch {
    return defaults;
  }
};

export const LiveSnifferView: React.FC<LiveSnifferViewProps> = ({
  frames,
  dbcMessages,
  globalBuses = [],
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
  onUniqueIdCountChange,
  onNotify,
}) => {
  const [searchTerm, setSearchTerm] = useState(initialSearchTerm);
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [selectedBusFilter, setSelectedBusFilter] = useState<'all' | number>('all');
  const [highlightChanges, setHighlightChanges] = useState(true);
  const [isFiltersModalOpen, setIsFiltersModalOpen] = useState(false);
  const [filtersModalTab, setFiltersModalTab] = useState<'quick' | 'rules'>('quick');
  const [traceColumns, setTraceColumns] = useState<Record<TraceColumnId, boolean>>(() =>
    loadColumnPrefs(TRACE_COLUMN_STORAGE_KEY, DEFAULT_TRACE_COLUMNS)
  );
  const [snifferColumns, setSnifferColumns] = useState<Record<SnifferColumnId, boolean>>(() =>
    loadColumnPrefs(SNIFFER_COLUMN_STORAGE_KEY, DEFAULT_SNIFFER_COLUMNS)
  );
  useEffect(() => {
    try {
      window.localStorage.setItem(TRACE_COLUMN_STORAGE_KEY, JSON.stringify(traceColumns));
    } catch {
      // Column preferences are optional; ignore storage errors
    }
  }, [traceColumns]);
  useEffect(() => {
    try {
      window.localStorage.setItem(SNIFFER_COLUMN_STORAGE_KEY, JSON.stringify(snifferColumns));
    } catch {
      // Column preferences are optional; ignore storage errors
    }
  }, [snifferColumns]);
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

  // Incremental per-ID index; only new frames are added on live appends
  const frameIndexRef = React.useRef<FrameIndex | null>(null);
  const frameIndex = useMemo<FrameIndex>(() => {
    const next = updateFrameIndex(frameIndexRef.current, frames);
    frameIndexRef.current = next;
    return next;
  }, [frames]);

  // Incremental behavior analysis: only new frames are processed on live appends
  const behaviorAnalyzerCacheRef = React.useRef<{
    config: BehaviorFilterConfig;
    analyzer: IncrementalBehaviorAnalyzer;
    result: BehaviorAnalysisResult | null;
    framesRef: CANFrame[];
  } | null>(null);
  const behaviorAnalysis = useMemo<BehaviorAnalysisResult>(() => {
    const cache = behaviorAnalyzerCacheRef.current;
    if (
      cache &&
      cache.config === behaviorConfig &&
      cache.result &&
      isAppendOnlyFrameUpdate(cache.framesRef, cache.result.annotations.length, frames)
    ) {
      if (frames === cache.framesRef) return cache.result;
      const start = cache.result.annotations.length;
      if (frames.length > start) {
        cache.result = cache.analyzer.append(frames.slice(start));
        cache.framesRef = frames;
      }
      return cache.result;
    }
    if (cache && cache.config === behaviorConfig && cache.result) {
      const trimUpdate = getPrefixTrimUpdate(cache.framesRef, cache.result.annotations.length, frames);
      if (trimUpdate) {
        cache.result = cache.analyzer.trimAndAppend(trimUpdate.dropCount, trimUpdate.appended);
        cache.framesRef = frames;
        return cache.result;
      }
    }

    const analyzer = new IncrementalBehaviorAnalyzer(behaviorConfig);
    const result = analyzer.append(frames);
    behaviorAnalyzerCacheRef.current = { config: behaviorConfig, analyzer, result, framesRef: frames };
    return result;
  }, [frames, behaviorConfig]);

  // Discovered CAN IDs for the sidebar checklist (updated incrementally)
  const discoveredCacheRef = React.useRef<{
    framesRef: CANFrame[];
    length: number;
    map: Map<string, DiscoveredCanIdItem>;
  } | null>(null);
  const discoveredIds = useMemo<DiscoveredCanIdItem[]>(() => {
    let cache = discoveredCacheRef.current;
    if (!cache || !isAppendOnlyFrameUpdate(cache.framesRef, cache.length, frames)) {
      cache = { framesRef: frames, length: 0, map: new Map<string, DiscoveredCanIdItem>() };
      discoveredCacheRef.current = cache;
    }
    for (let i = cache.length; i < frames.length; i++) {
      const f = frames[i];
      const idKey = normalizeCanIdKey(f.id);
      const existing = cache.map.get(idKey);
      if (!existing) {
        cache.map.set(idKey, {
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
    cache.length = frames.length;
    cache.framesRef = frames;
    return Array.from(cache.map.values()).sort((a, b) => a.decimalId - b.decimalId);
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
      setFiltersModalTab('rules');
      setIsFiltersModalOpen(true);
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

  const busFilterOptions = useMemo(() => {
    const busSet = new Set<number>();
    globalBuses.forEach(gb => busSet.add(gb.globalBus));
    frameIndex.busCounts.forEach((_, b) => busSet.add(b));
    return Array.from(busSet)
      .sort((a, b) => a - b)
      .map(busNum => {
        const meta = globalBuses.find(gb => gb.globalBus === busNum);
        const count = frameIndex.busCounts.get(busNum) || 0;
        const typeTag = meta ? (meta.canFdEnabled ? 'FD' : 'Classic') : '';
        return {
          bus: busNum,
          canFdEnabled: meta?.canFdEnabled,
          label: `can${busNum}${typeTag ? ` (${typeTag})` : ''} · ${count}`,
        };
      });
  }, [globalBuses, frameIndex]);

  // SavvyLens Enhanced Search & Filtering Engine with Smart Secondary Trace Sort
  // Incremental: append-only updates only filter/sort the new frames.
  const traceCacheRef = React.useRef<TraceCache | null>(null);
  const traceView = useMemo<TraceView>(() => {
    const pulseToken = filterMode === 'diverged' ? latchedPulses : null;
    const baselineToken = filterMode === 'diverged' ? baselineMap : null;
    const pulseIdSet = filterMode === 'diverged'
      ? new Set(Array.from(latchedPulses.values()).map(p => p.canId.toLowerCase()))
      : null;

    const matchExtra = (frame: CANFrame, annotation: FrameBehaviorAnnotation): boolean => {
      if (filterMode === 'changed') {
        if (!annotation.effectiveChangedBytes.some(Boolean)) return false;
      } else if (filterMode === 'diverged') {
        const hasPulse = pulseIdSet ? pulseIdSet.has(frame.id.toLowerCase()) : false;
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
        if (!hasPulse && !isDiverged) return false;
      } else if (filterMode === 'new_ids') {
        if (!frame.isNewId) return false;
      } else if (filterMode === 'fd') {
        if (!frame.isFd && frame.data.length <= 8) return false;
      } else if (filterMode === 'rx') {
        if (frame.direction !== 'RX') return false;
      } else if (filterMode === 'tx') {
        if (frame.direction !== 'TX') return false;
      }

      // Enhanced Multi-Search (comma/space separated, D1-D64 bytes, data hex, IDs)
      return matchSearchQuery(searchTokens, frame);
    };

    const buildEntry = (
      frame: CANFrame,
      annotation: FrameBehaviorAnnotation,
      index: number
    ): TraceEntry | null => {
      if (selectedBusFilter !== 'all' && frame.bus !== selectedBusFilter) return null;
      if (!annotation || !annotation.passesFilter) return null;
      if (!matchExtra(frame, annotation)) return null;
      return { frame, annotation, originalIndex: index };
    };

    // Primary chosen metric + secondary arrival order (never random)
    const compareEntries = (a: TraceEntry, b: TraceEntry): number => {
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
      if (primaryDiff !== 0) return traceSortAsc ? primaryDiff : -primaryDiff;
      return a.originalIndex - b.originalIndex;
    };

    const defaultTimeAsc = traceSortBy === 'time' && traceSortAsc;
    const prev = traceCacheRef.current;
    const depsMatch = prev !== null &&
      prev.filterMode === filterMode &&
      prev.selectedBusFilter === selectedBusFilter &&
      prev.searchTokens === searchTokens &&
      prev.traceSortBy === traceSortBy &&
      prev.traceSortAsc === traceSortAsc &&
      prev.pulseToken === pulseToken &&
      prev.baselineToken === baselineToken;

    if (depsMatch && prev && isAppendOnlyFrameUpdate(prev.framesRef, prev.length, frames)) {
      const changedFrom = behaviorAnalysis.changedFromIndex ?? 0;

      if (defaultTimeAsc) {
        let monotonic = true;
        let lastTs = prev.length > 0 ? prev.framesRef[prev.length - 1].timestamp : -Infinity;
        for (let i = prev.length; i < frames.length; i++) {
          if (frames[i].timestamp < lastTs) {
            monotonic = false;
            break;
          }
          lastTs = frames[i].timestamp;
        }
        if (monotonic) {
          const entries = prev.entries;
          const flatFrames = prev.flatFrames;
          let stablePrefixCount = entries.length;
          if (changedFrom < prev.length) {
            // Behavior changes reached back into existing entries: drop the affected suffix
            let keep = entries.length;
            while (keep > 0 && entries[keep - 1].originalIndex >= changedFrom) keep--;
            if (keep < entries.length) {
              entries.length = keep;
              flatFrames.length = keep;
            }
            stablePrefixCount = keep;
          }
          for (let i = changedFrom; i < frames.length; i++) {
            const entry = buildEntry(frames[i], behaviorAnalysis.annotations[i], i);
            if (entry) {
              entries.push(entry);
              flatFrames.push(entry.frame);
            }
          }
          prev.framesRef = frames;
          prev.length = frames.length;
          return { entries, flatFrames, stablePrefixCount };
        }
      } else if (changedFrom >= prev.length) {
        // Append-only and no retroactive changes: merge the new entries into the sorted list
        const newEntries: TraceEntry[] = [];
        for (let i = prev.length; i < frames.length; i++) {
          const entry = buildEntry(frames[i], behaviorAnalysis.annotations[i], i);
          if (entry) newEntries.push(entry);
        }
        newEntries.sort(compareEntries);
        const oldEntries = prev.entries;
        const merged = new Array<TraceEntry>(oldEntries.length + newEntries.length);
        let ai = 0;
        let bi = 0;
        let mi = 0;
        while (ai < oldEntries.length && bi < newEntries.length) {
          if (compareEntries(oldEntries[ai], newEntries[bi]) <= 0) merged[mi++] = oldEntries[ai++];
          else merged[mi++] = newEntries[bi++];
        }
        while (ai < oldEntries.length) merged[mi++] = oldEntries[ai++];
        while (bi < newEntries.length) merged[mi++] = newEntries[bi++];
        const flatFrames = new Array<CANFrame>(merged.length);
        for (let i = 0; i < merged.length; i++) flatFrames[i] = merged[i].frame;
        prev.entries = merged;
        prev.flatFrames = flatFrames;
        prev.framesRef = frames;
        prev.length = frames.length;
        return { entries: merged, flatFrames, stablePrefixCount: 0 };
      }
    }

    if (depsMatch && prev && defaultTimeAsc) {
      const trimUpdate = getPrefixTrimUpdate(prev.framesRef, prev.length, frames);
      if (trimUpdate) {
        const entries = prev.entries;
        const flatFrames = prev.flatFrames;
        let cut = 0;
        while (cut < entries.length && entries[cut].originalIndex < trimUpdate.dropCount) cut++;
        if (cut > 0) {
          entries.splice(0, cut);
          flatFrames.splice(0, cut);
        }
        for (let i = 0; i < entries.length; i++) {
          entries[i].originalIndex -= trimUpdate.dropCount;
        }

        const changedFrom = behaviorAnalysis.changedFromIndex ?? 0;
        let keep = entries.length;
        while (keep > 0 && entries[keep - 1].originalIndex >= changedFrom) keep--;
        if (keep < entries.length) {
          entries.length = keep;
          flatFrames.length = keep;
        }
        for (let i = changedFrom; i < frames.length; i++) {
          const entry = buildEntry(frames[i], behaviorAnalysis.annotations[i], i);
          if (entry) {
            entries.push(entry);
            flatFrames.push(entry.frame);
          }
        }
        prev.framesRef = frames;
        prev.length = frames.length;
        return { entries, flatFrames, stablePrefixCount: 0 };
      }
    }

    // Full rebuild (initial load, non-time sort trim, sort/search/filter change, or baseline invalidation)
    const entries: TraceEntry[] = [];
    for (let i = 0; i < frames.length; i++) {
      const entry = buildEntry(frames[i], behaviorAnalysis.annotations[i], i);
      if (entry) entries.push(entry);
    }
    if (!defaultTimeAsc) entries.sort(compareEntries);
    const flatFrames = new Array<CANFrame>(entries.length);
    for (let i = 0; i < entries.length; i++) flatFrames[i] = entries[i].frame;

    traceCacheRef.current = {
      framesRef: frames,
      length: frames.length,
      entries,
      flatFrames,
      filterMode,
      selectedBusFilter,
      searchTokens,
      traceSortBy,
      traceSortAsc,
      pulseToken,
      baselineToken,
    };
    return { entries, flatFrames, stablePrefixCount: 0 };
  }, [frames, behaviorAnalysis, filterMode, selectedBusFilter, searchTokens, traceSortBy, traceSortAsc, latchedPulses, baselineMap]);

  const filteredTraceEntries = traceView.entries;
  const filteredFrames = traceView.flatFrames;

  // Sync filtered frames upward so Export Filtered CSV always matches the live view
  useEffect(() => {
    onFilteredFramesChange?.(traceView.flatFrames);
  }, [traceView, onFilteredFramesChange]);

  // SavvyLens Aggregated Sniffer Engine (Grouped by Unique CAN ID with Behavior Summaries & Known-Noise Suppression)
  // Only updated while the Sniffer view is visible; append-only updates scan only new frames.
  const aggregatedSnifferCacheRef = React.useRef<SnifferCache | null>(null);
  const aggregatedSnifferRows = useMemo<SnifferIdRow[]>(() => {
    if (viewMode !== 'sniffer') {
      aggregatedSnifferCacheRef.current = null;
      return EMPTY_SNIFFER_ROWS;
    }

    const prev = aggregatedSnifferCacheRef.current;
    const changedFrom = behaviorAnalysis.changedFromIndex ?? 0;
    const depsMatch = prev !== null &&
      prev.filterMode === filterMode &&
      prev.selectedBusFilter === selectedBusFilter &&
      prev.searchTokens === searchTokens &&
      prev.snifferSortBy === snifferSortBy &&
      prev.snifferSortAsc === snifferSortAsc;

    const map = new Map<string, SnifferIdRow>();
    let startIndex = 0;
    let canReuse = false;

    if (depsMatch && prev) {
      if (isAppendOnlyFrameUpdate(prev.framesRef, prev.length, frames) && changedFrom >= prev.length) {
        canReuse = true;
        startIndex = prev.length;
      } else {
        const trimUpdate = getPrefixTrimUpdate(prev.framesRef, prev.length, frames);
        if (trimUpdate && changedFrom >= prev.length - trimUpdate.dropCount) {
          // Drop the contribution of trimmed frames; rows whose frames all left the buffer disappear
          const droppedCounts = new Map<string, number>();
          for (let i = 0; i < trimUpdate.dropCount; i++) {
            const dropped = prev.framesRef[i];
            const busIdKey = makeBusIdKey(dropped.bus, dropped.id);
            droppedCounts.set(busIdKey, (droppedCounts.get(busIdKey) || 0) + 1);
          }
          droppedCounts.forEach((dec, busIdKey) => {
            const row = prev.map.get(busIdKey);
            if (!row) return;
            const nextCount = (row.count || 0) - dec;
            if (nextCount <= 0) prev.map.delete(busIdKey);
            else row.count = nextCount;
          });
          canReuse = true;
          startIndex = prev.length - trimUpdate.dropCount;
        }
      }
    }

    if (canReuse && prev) {
      prev.map.forEach((row, key) => map.set(key, row));
    }

    for (let i = startIndex; i < frames.length; i++) {
      const f = frames[i];
      if (selectedBusFilter !== 'all' && f.bus !== selectedBusFilter) continue;
      const ann = behaviorAnalysis.annotations[i];
      if (!ann || !ann.passesFilter) continue;

      const idKey = normalizeCanIdKey(f.id);
      const summary = behaviorAnalysis.idSummaries.get(idKey);
      const busIdKey = makeBusIdKey(f.bus, f.id);
      const existing = map.get(busIdKey);

      if (!existing) {
        const suppressedSet = new Set(ann.suppressedBytes);
        const effChanged = ann.effectiveChangedBytes;
        const initialDeltas = f.data.map((b, idx) => {
          if (suppressedSet.has(idx)) return 0;
          const oldB = f.prevData?.[idx];
          if (oldB === undefined || oldB === b) return 0;
          return b > oldB ? 1 : -1;
        });

        map.set(busIdKey, {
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

    aggregatedSnifferCacheRef.current = {
      framesRef: frames,
      length: frames.length,
      map,
      filterMode,
      selectedBusFilter,
      searchTokens,
      snifferSortBy,
      snifferSortAsc,
    };
    const currentTime = frames.length > 0 ? frames[frames.length - 1].timestamp : 0;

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
      return a.decimalId !== b.decimalId ? a.decimalId - b.decimalId : a.bus - b.bus;
    });

    return list;
  }, [viewMode, frames, behaviorAnalysis, searchTokens, filterMode, selectedBusFilter, snifferSortBy, snifferSortAsc]);

  // Share the unique ID count with the status bar while grouped Sniffer rows are shown
  useEffect(() => {
    onUniqueIdCountChange?.(viewMode === 'sniffer' ? aggregatedSnifferRows.length : null);
  }, [viewMode, aggregatedSnifferRows.length, onUniqueIdCountChange]);

  // SavvyLens Variable-Height Trace Virtualization (Handles 8-byte Classic and 12–64-byte wrapped CAN FD rows)
  const estimateTraceRowHeight = useCallback((frame: CANFrame) => {
    // Without the byte grid, every trace row is a single line
    if (!traceColumns.data) return 34;
    const byteRows = Math.max(1, Math.ceil(Math.max(1, frame.data.length) / 8));
    return byteRows === 1 ? 38 : 16 + byteRows * 28;
  }, [traceColumns.data]);

  const rowOffsetsCacheRef = React.useRef<RowOffsetsCache | null>(null);
  const rowOffsets = useMemo(() => {
    const entries = traceView.entries;
    const count = entries.length;
    const prev = rowOffsetsCacheRef.current;
    let offsets: Float64Array;
    let acc = 0;

    if (prev && prev.entries === entries && prev.estimateFn === estimateTraceRowHeight) {
      offsets = prev.offsets;
      if (count + 1 > offsets.length) {
        const grown = new Float64Array(Math.max(count + 1, offsets.length * 2));
        grown.set(offsets);
        offsets = grown;
      }
      const stable = Math.min(prev.count, count, Math.max(0, traceView.stablePrefixCount));
      acc = offsets[stable] || 0;
      for (let i = stable; i < count; i++) {
        offsets[i] = acc;
        acc += estimateTraceRowHeight(entries[i].frame);
      }
    } else {
      offsets = new Float64Array(count + 1);
      for (let i = 0; i < count; i++) {
        offsets[i] = acc;
        acc += estimateTraceRowHeight(entries[i].frame);
      }
    }
    offsets[count] = acc;
    rowOffsetsCacheRef.current = {
      entries,
      offsets,
      count,
      height: acc,
      estimateFn: estimateTraceRowHeight,
    };
    return offsets;
  }, [traceView, estimateTraceRowHeight]);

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
    return traceView.entries.slice(startIndex, endIndex);
  }, [traceView, startIndex, endIndex]);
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
    traceView,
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
        const key = makeBusIdKey(row.bus, row.id);
        const existing = next.get(key) || new Array(row.data.length).fill(0);
        const updated = row.data.map((_, idx) => (existing[idx] || 0) | (row.changedBits[idx] || 0));
        next.set(key, updated);
      });
      return next;
    });
  };

  const handleClearNotches = () => {
    setNotchedBitsMap(new Map());
  };

  // SavvyLens Signal Type Heuristic Analysis (bounded to last 250 frames for instant speed)
  const signalAnalysisCacheRef = React.useRef<{
    selectedFrame: CANFrame;
    idFrames: CANFrame[];
    count: number;
    result: FrameSignalAnalysis;
  } | null>(null);
  const signalAnalysis = useMemo<FrameSignalAnalysis | null>(() => {
    if (!selectedFrame) return null;
    const idFrames = frameIndex.byId.get(normalizeCanIdKey(selectedFrame.id)) ?? [];
    const cached = signalAnalysisCacheRef.current;
    if (
      cached &&
      cached.selectedFrame === selectedFrame &&
      cached.idFrames === idFrames &&
      cached.count === idFrames.length
    ) {
      return cached.result;
    }
    const framesForId = idFrames.length > 250 ? idFrames.slice(idFrames.length - 250) : idFrames;
    const result = analyzeFrameSignals(framesForId, selectedFrame);
    signalAnalysisCacheRef.current = { selectedFrame, idFrames, count: idFrames.length, result };
    return result;
  }, [selectedFrame, frameIndex]);

  // SavvyLens Surrounding Event Correlation Analysis (binary-search window when timestamps ascend)
  const correlatedCacheRef = React.useRef<{
    selectedFrame: CANFrame;
    windowMs: number;
    start: number;
    end: number;
    firstFrame: CANFrame | undefined;
    lastFrame: CANFrame | undefined;
    result: CorrelatedEvent[];
  } | null>(null);
  const correlatedEvents = useMemo<CorrelatedEvent[]>(() => {
    if (!selectedFrame || frames.length === 0) return [];
    if (!frameIndex.timestampsAscending) {
      return analyzeSurroundingCorrelations(frames, selectedFrame, correlationWindowMs);
    }

    const sampleTs = Math.abs(selectedFrame.timestamp);
    let windowDelta = correlationWindowMs / 1000;
    if (sampleTs > 1000000) {
      windowDelta = correlationWindowMs * 1000;
    } else if (sampleTs > 10000) {
      windowDelta = correlationWindowMs;
    }

    const targetTs = selectedFrame.timestamp;
    const range = findTimestampRange(frames, targetTs - windowDelta, targetTs + windowDelta);
    const firstFrame = frames[range.start];
    const lastFrame = frames[range.end - 1];
    const cached = correlatedCacheRef.current;
    if (
      cached &&
      cached.selectedFrame === selectedFrame &&
      cached.windowMs === correlationWindowMs &&
      cached.start === range.start &&
      cached.end === range.end &&
      cached.firstFrame === firstFrame &&
      cached.lastFrame === lastFrame
    ) {
      return cached.result;
    }

    // analyzeSurroundingCorrelations excludes the target ID before its window scan. If the
    // window only has the target ID, pass the full buffer so its nearest-ID fallback still works.
    const targetIdNorm = selectedFrame.id.trim().toLowerCase();
    let hasOtherId = false;
    for (let i = range.start; i < range.end; i++) {
      if (frames[i].id.trim().toLowerCase() !== targetIdNorm) {
        hasOtherId = true;
        break;
      }
    }
    const result = hasOtherId
      ? analyzeSurroundingCorrelations(frames.slice(range.start, range.end), selectedFrame, correlationWindowMs)
      : analyzeSurroundingCorrelations(frames, selectedFrame, correlationWindowMs);
    correlatedCacheRef.current = {
      selectedFrame,
      windowMs: correlationWindowMs,
      start: range.start,
      end: range.end,
      firstFrame,
      lastFrame,
      result,
    };
    return result;
  }, [selectedFrame, frames, frameIndex, correlationWindowMs]);

  // SavvyLens Previous 5 and Next 5 States Computation
  const messageStates = useMemo<MessageStateHistory | null>(() => {
    if (!selectedFrame) return null;

    const allIdFrames = frameIndex.byId.get(normalizeCanIdKey(selectedFrame.id)) ?? [];
    if (allIdFrames.length === 0) return null;

    let currIdx = allIdFrames.indexOf(selectedFrame);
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
  }, [selectedFrame, frameIndex]);

  const matchedDbcMsg = selectedFrame 
    ? dbcMessages.find(m => m.hexId.toLowerCase() === selectedFrame.id.toLowerCase() || m.id === selectedFrame.decimalId)
    : null;

  // Signal type visual tag styling helper
  const getSignalTypeBadge = (type: InferredSignalType) => {
    switch (type) {
      case 'Rolling Counter':
        return 'bg-success/20 text-success border-success/40';
      case 'Checksum / CRC':
        return 'bg-accent/20 text-accent border-accent/40';
      case 'Static Constant':
        return 'bg-surface-secondary text-foreground/85 border-border';
      case 'Analog / Continuous':
        return 'bg-accent/20 text-accent border-accent/40';
      case 'Bitfield / Discrete Flags':
        return 'bg-accent/20 text-accent border-accent/40';
      case 'State Machine / Enum':
        return 'bg-warning/20 text-warning border-warning/40';
      default:
        return 'bg-accent/20 text-accent border-accent/40';
    }
  };

  const hiddenTraceColsAttr = TRACE_COLUMNS
    .map((col, idx) => (traceColumns[col.id] ? null : `c${idx + 1}`))
    .filter(Boolean)
    .join(' ');
  const hiddenSnifferColsAttr = SNIFFER_COLUMNS
    .map((col, idx) => (snifferColumns[col.id] ? null : `c${idx + 1}`))
    .filter(Boolean)
    .join(' ');
  const visibleTraceColumnCount = Math.max(1, TRACE_COLUMNS.filter(col => traceColumns[col.id]).length);
  const visibleSnifferColumnCount = Math.max(1, SNIFFER_COLUMNS.filter(col => snifferColumns[col.id]).length);
  const hasColumnChanges = viewMode === 'trace'
    ? TRACE_COLUMNS.some(col => traceColumns[col.id] !== DEFAULT_TRACE_COLUMNS[col.id])
    : SNIFFER_COLUMNS.some(col => snifferColumns[col.id] !== DEFAULT_SNIFFER_COLUMNS[col.id]);

  const totalActiveFilterCount =
    activeSidebarFilterCount +
    (filterMode !== 'all' ? 1 : 0) +
    (hasColumnChanges ? 1 : 0) +
    (notchedBitsMap.size > 0 ? 1 : 0);

  const quickFilterButtonClass = (isActive: boolean) =>
    `h-7 min-h-0 gap-1 whitespace-nowrap px-2.5 text-xs font-medium ${
      isActive
        ? 'bg-accent text-accent-foreground hover:bg-accent-hover'
        : 'bg-surface-secondary text-muted hover:bg-surface-tertiary hover:text-foreground'
    }`;

  const quickDetectorButtonClass = (mode: DetectorMode) =>
    `h-7 min-h-0 gap-1 whitespace-nowrap px-2.5 text-xs font-medium ${
      mode === 'show_only'
        ? 'bg-accent text-accent-foreground hover:bg-accent-hover'
        : mode === 'highlight'
        ? 'bg-accent-soft text-accent hover:bg-accent-soft-hover'
        : mode === 'exclude'
        ? 'bg-danger/15 text-danger hover:bg-danger/25'
        : 'bg-surface-secondary text-muted hover:bg-surface-tertiary hover:text-foreground'
    }`;

  return (
    <div className="flex-1 flex overflow-hidden bg-background text-foreground font-sans relative">
      <div className="flex-1 flex flex-col min-w-0">
        {/* SavvyLens Enhanced Toolbar */}
        <div className="bg-surface border-b border-border select-none">
          <div className="p-3 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-1 min-w-[180px]">
            <span
              title="Open filters: quick filters, rules, detectors, and CAN ID filters"
              className="inline-flex shrink-0"
            >
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onPress={() => setIsFiltersModalOpen(true)}
                className={`h-8 gap-1.5 whitespace-nowrap border text-xs font-semibold ${
                  totalActiveFilterCount > 0
                    ? 'border-accent/50 bg-accent-soft text-accent hover:bg-accent-soft-hover'
                    : 'border-border bg-surface-secondary text-foreground/85 hover:text-foreground'
                }`}
              >
                <SlidersHorizontal className="size-3.5" />
                <span>Filters</span>
                {totalActiveFilterCount > 0 && (
                  <span className="font-mono tabular-nums text-xs">
                    ({totalActiveFilterCount})
                  </span>
                )}
              </Button>
            </span>

            <div className="relative w-full">
              <Search className="pointer-events-none absolute left-3 top-1/2 z-10 size-4 -translate-y-1/2 text-muted" />
              <Input
                id="savvylens-search-input"
                type="text"
                placeholder="Quick search: 0x2A0, D10:3C, data:DE AD, ASCII..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-8 w-full py-1 pl-9 pr-8 font-mono text-xs"
              />
              {searchTerm && (
                <span title="Clear search" className="absolute right-1 top-1/2 z-10 inline-flex -translate-y-1/2">
                  <Button
                    isIconOnly
                    size="sm"
                    variant="ghost"
                    aria-label="Clear search"
                    onPress={() => setSearchTerm('')}
                    className="size-6 min-h-0 min-w-0"
                  >
                    <X className="size-3.5" />
                  </Button>
                </span>
              )}
            </div>
          </div>

            <div className="flex flex-wrap items-center gap-2">
            {baselineActive && (
              <Chip color="success" variant="soft" size="sm">
                <span className="size-2 rounded-full bg-success" />
                <Chip.Label className="font-mono font-bold">Locked ({baselineMap.size} IDs)</Chip.Label>
              </Chip>
            )}
            {latchedPulses.size > 0 && (
              <Chip color="accent" variant="soft" size="sm">
                <Chip.Label className="font-mono">
                  {latchedPulses.size} Latched Pulse{latchedPulses.size > 1 ? 's' : ''} (Click byte to correlate)
                </Chip.Label>
              </Chip>
            )}
            {/* View Mode Switcher: Trace Stream on left (default), Sniffer (Grouped) on right */}
            <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-1">
              <span
                title="Trace Stream: Chronological streaming log with virtualized smooth 60 FPS scrolling and smart sorting"
                className="inline-flex"
              >
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={() => setViewMode('trace')}
                  className={`h-7 min-h-0 gap-1.5 px-2.5 text-xs font-semibold ${
                    viewMode === 'trace'
                      ? 'bg-accent text-accent-foreground hover:bg-accent-hover'
                      : 'text-muted hover:text-foreground'
                  }`}
                >
                  <History className="size-3.5" />
                  <span>Trace Stream</span>
                </Button>
              </span>
              <span
                title="Sniffer Mode: Groups messages by unique CAN ID with period, frequency, and live delta highlights"
                className="inline-flex"
              >
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={() => setViewMode('sniffer')}
                  className={`h-7 min-h-0 gap-1.5 px-2.5 text-xs font-semibold ${
                    viewMode === 'sniffer'
                      ? 'bg-accent text-accent-foreground hover:bg-accent-hover'
                      : 'text-muted hover:text-foreground'
                  }`}
                >
                  <Radio className="size-3.5" />
                  <span>Sniffer (Grouped)</span>
                </Button>
              </span>
            </div>

            {onQuickBookmark && (
              <span
                title="SavvyLens: Quick Timeline Bookmark (Shortcut: [B])"
                className="inline-flex"
              >
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={onQuickBookmark}
                  className="h-8 gap-1.5 border border-accent/40 bg-accent-soft text-xs font-semibold text-accent hover:bg-accent-soft-hover"
                >
                  <BookmarkIcon className="size-3.5" />
                  <span className="hidden sm:inline">Bookmark</span>
                  <span className="rounded bg-accent/20 px-1 font-mono text-xs text-accent">[B]</span>
                </Button>
              </span>
            )}

            </div>
          </div>

      <Modal.Backdrop isOpen={isFiltersModalOpen} onOpenChange={setIsFiltersModalOpen} variant="blur">
        <Modal.Container size="lg">
          <Modal.Dialog
            className={`flex w-[min(920px,94vw)] max-w-[920px] flex-col gap-0 overflow-hidden p-0 sm:max-w-[920px] ${
              filtersModalTab === 'rules' ? 'h-[min(82vh,720px)]' : 'h-auto max-h-[min(82vh,720px)]'
            }`}
          >
            <Modal.CloseTrigger />
            <Modal.Header className="gap-1 border-b border-separator px-4 py-3">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="size-4 text-accent" />
                <Modal.Heading>Filters</Modal.Heading>
                {totalActiveFilterCount > 0 && (
                  <Chip size="sm" variant="soft" color="accent">
                    <Chip.Label className="font-mono">{totalActiveFilterCount} active</Chip.Label>
                  </Chip>
                )}
              </div>
              <p className="text-xs text-muted">
                Quick filters for the frame list, plus message rules, behavior detectors, and CAN ID filters.
              </p>
            </Modal.Header>
            <div className="flex shrink-0 items-center gap-1 border-b border-separator bg-surface px-4 py-2.5">
              <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-1">
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={() => setFiltersModalTab('quick')}
                  className={`h-7 min-h-0 gap-1.5 px-2.5 text-xs font-semibold ${
                    filtersModalTab === 'quick'
                      ? 'bg-accent text-accent-foreground hover:bg-accent-hover'
                      : 'text-muted hover:text-foreground'
                  }`}
                >
                  <SlidersHorizontal className="size-3.5" />
                  <span>Quick Filters</span>
                  {filterMode !== 'all' && (
                    <span className="font-mono text-[10px] font-semibold opacity-80">
                      {QUICK_FILTER_LABELS[filterMode]}
                    </span>
                  )}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={() => setFiltersModalTab('rules')}
                  className={`h-7 min-h-0 gap-1.5 px-2.5 text-xs font-semibold ${
                    filtersModalTab === 'rules'
                      ? 'bg-accent text-accent-foreground hover:bg-accent-hover'
                      : 'text-muted hover:text-foreground'
                  }`}
                >
                  <ListFilter className="size-3.5" />
                  <span>Rules &amp; Detectors</span>
                  {activeSidebarFilterCount > 0 && (
                    <span className="font-mono text-[10px] font-semibold opacity-80">
                      ({activeSidebarFilterCount})
                    </span>
                  )}
                </Button>
              </div>
            </div>
            <Modal.Body className="m-0 flex min-h-0 flex-1 flex-col overflow-hidden p-0">
              {filtersModalTab === 'quick' ? (
                <div className="flex-1 overflow-y-auto p-4">
              <div className="rounded-lg border border-border bg-background/70 p-3">
                <div className="flex flex-wrap gap-x-6 gap-y-3">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted">Frames</span>
                    <div className="flex flex-wrap items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onPress={() => setFilterMode('all')}
                        className={quickFilterButtonClass(filterMode === 'all')}
                      >
                        All
                      </Button>
                      <span title="Show only CAN FD frames (up to 64-byte payloads)" className="inline-flex">
                        <Button
                          size="sm"
                          variant="ghost"
                          onPress={() => setFilterMode('fd')}
                          className={`${quickFilterButtonClass(filterMode === 'fd')} font-mono font-semibold`}
                        >
                          FD
                        </Button>
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted">Activity</span>
                    <div className="flex flex-wrap items-center gap-1">
                      <span title="SavvyLens: Show only frames with changed data bytes/bits" className="inline-flex">
                        <Button
                          size="sm"
                          variant="ghost"
                          onPress={() => setFilterMode('changed')}
                          className={quickFilterButtonClass(filterMode === 'changed')}
                        >
                          <Zap className="size-3" />
                          <span>Changed Bits</span>
                        </Button>
                      </span>
                      <span title="SavvyLens: Show only newly introduced CAN IDs" className="inline-flex">
                        <Button
                          size="sm"
                          variant="ghost"
                          onPress={() => setFilterMode('new_ids')}
                          className={quickFilterButtonClass(filterMode === 'new_ids')}
                        >
                          <Sparkles className="size-3" />
                          <span>New IDs</span>
                        </Button>
                      </span>
                      <span title="SavvyLens: Show only CAN IDs with active pulses or baseline divergence" className="inline-flex">
                        <Button
                          size="sm"
                          variant="ghost"
                          onPress={() => setFilterMode('diverged')}
                          className={quickFilterButtonClass(filterMode === 'diverged')}
                        >
                          <Zap className="size-3" />
                          <span>Pulses / Diverged</span>
                        </Button>
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted">Direction</span>
                    <div className="flex flex-wrap items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onPress={() => setFilterMode('rx')}
                        className={quickFilterButtonClass(filterMode === 'rx')}
                      >
                        RX
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onPress={() => setFilterMode('tx')}
                        className={quickFilterButtonClass(filterMode === 'tx')}
                      >
                        TX
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted">Detectors & Display</span>
                    <div className="flex flex-wrap items-center gap-1">
                      <span
                        title="Cycle Cadence Shift detector: Off → Highlight → Show Only (±1 ctx)"
                        className="inline-flex"
                      >
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onPress={() =>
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
                          className={quickDetectorButtonClass(behaviorConfig.cadence.mode)}
                        >
                          <Activity className="size-3" />
                          <span>
                            Cadence
                            {behaviorConfig.cadence.mode === 'show_only'
                              ? ' (Only)'
                              : behaviorConfig.cadence.mode === 'highlight'
                              ? ' (On)'
                              : ''}
                          </span>
                        </Button>
                      </span>
                      <span
                        title="Cycle E-GMP Repeat Burst detector: Off → Highlight → Show Only (±1 ctx)"
                        className="inline-flex"
                      >
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onPress={() =>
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
                          className={quickDetectorButtonClass(behaviorConfig.burst.mode)}
                        >
                          <Repeat className="size-3" />
                          <span>
                            {behaviorConfig.burst.minRepeats}× Burst
                            {behaviorConfig.burst.mode === 'show_only'
                              ? ' (Only)'
                              : behaviorConfig.burst.mode === 'highlight'
                              ? ' (On)'
                              : ''}
                          </span>
                        </Button>
                      </span>
                      <span
                        title="SavvyLens: Toggle highlighting of changed data bits and bytes"
                        className="inline-flex"
                      >
                        <Button
                          size="sm"
                          variant="ghost"
                          onPress={() => setHighlightChanges(!highlightChanges)}
                          className={`h-7 min-h-0 gap-1.5 whitespace-nowrap border px-2.5 text-xs font-medium ${
                            highlightChanges
                              ? 'border-warning/40 bg-warning-soft text-warning hover:bg-warning/15'
                              : 'border-border bg-surface-secondary text-muted hover:text-foreground'
                          }`}
                        >
                          <Zap className="size-3.5" />
                          <span>Highlight Changes</span>
                        </Button>
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted">Columns</span>
                    <div className="flex flex-wrap items-center gap-1">
                      {(viewMode === 'trace' ? TRACE_COLUMNS : SNIFFER_COLUMNS).map((col) => {
                        const isVisible = viewMode === 'trace'
                          ? traceColumns[col.id as TraceColumnId]
                          : snifferColumns[col.id as SnifferColumnId];
                        return (
                          <Button
                            key={col.id}
                            size="sm"
                            variant="ghost"
                            onPress={() =>
                              viewMode === 'trace'
                                ? setTraceColumns(prev => ({ ...prev, [col.id as TraceColumnId]: !prev[col.id as TraceColumnId] }))
                                : setSnifferColumns(prev => ({ ...prev, [col.id as SnifferColumnId]: !prev[col.id as SnifferColumnId] }))
                            }
                            className={quickFilterButtonClass(isVisible)}
                          >
                            {col.label}
                          </Button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted">Baseline</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!baselineActive ? (
                        <span
                          title="Lock current frame payloads as steady-state baseline and latch momentary pulses"
                          className="inline-flex"
                        >
                          <Button
                            size="sm"
                            variant="primary"
                            onPress={handleCaptureBaseline}
                            className="h-7 min-h-0 gap-1.5 text-xs font-bold"
                          >
                            <Zap className="size-3" />
                            <span>Capture Baseline</span>
                          </Button>
                        </span>
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          onPress={handleClearBaseline}
                          className="h-7 min-h-0 px-2.5 text-xs font-medium"
                        >
                          Clear Baseline
                        </Button>
                      )}
                      <div className="flex items-center gap-1.5">
                        <span className="font-sans text-xs text-muted">Hold:</span>
                        <Select
                          aria-label="Latch hold duration"
                          className="w-24"
                          value={String(latchDurationSec)}
                          onChange={(key) => {
                            if (key !== null) setLatchDurationSec(Number(key));
                          }}
                        >
                          <Select.Trigger className="h-7 min-h-0 px-2 font-mono text-xs">
                            <Select.Value />
                            <Select.Indicator className="size-3" />
                          </Select.Trigger>
                          <Select.Popover>
                            <ListBox>
                              <ListBox.Item id="5" textValue="5s">5s<ListBox.ItemIndicator /></ListBox.Item>
                              <ListBox.Item id="10" textValue="10s">10s<ListBox.ItemIndicator /></ListBox.Item>
                              <ListBox.Item id="30" textValue="30s">30s<ListBox.ItemIndicator /></ListBox.Item>
                              <ListBox.Item id="0" textValue="Infinite">Infinite<ListBox.ItemIndicator /></ListBox.Item>
                            </ListBox>
                          </Select.Popover>
                        </Select>
                      </div>
                    </div>
                  </div>

                  {viewMode === 'sniffer' && (
                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs font-semibold uppercase tracking-wider text-muted">Notcher</span>
                      <div className="flex flex-wrap items-center gap-1">
                        <span
                          title="Snapshot all currently toggling bits to eliminate background bus noise (cansniffer notch)"
                          className="inline-flex"
                        >
                          <Button
                            size="sm"
                            variant="ghost"
                            onPress={handleNotchAllActiveBits}
                            className="h-7 min-h-0 gap-1.5 border border-warning/40 bg-warning-soft px-2.5 text-xs font-medium text-warning hover:bg-warning/15"
                          >
                            <Filter className="size-3" />
                            <span>Notch Active Bits</span>
                          </Button>
                        </span>
                        {notchedBitsMap.size > 0 && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onPress={handleClearNotches}
                            className="h-7 min-h-0 px-2.5 text-xs font-medium"
                          >
                            Reset Notches ({notchedBitsMap.size} IDs)
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
                </div>
              ) : (
                <FilterSidebarPanel
                  embedded
                  config={behaviorConfig}
                  onChangeConfig={setBehaviorConfig}
                  analysis={behaviorAnalysis}
                  discoveredIds={discoveredIds}
                  onClose={() => setIsFiltersModalOpen(false)}
                  onNotify={onNotify}
                />
              )}
            </Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
          </div>
        </div>

        {/* Mode-Specific Action Bar (Sorting, Auto-scroll) */}
        <div className="px-3 py-1.5 bg-surface border-b border-border flex flex-wrap items-center justify-between gap-2 text-xs">
          {viewMode === 'sniffer' ? (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5">
                  <span className="shrink-0 whitespace-nowrap text-muted">Sort by:</span>
                  <Select
                    key="sniffer-sort"
                    aria-label="Sort grouped sniffer rows"
                    className="w-56"
                    value={snifferSortBy}
                    onChange={(key) => {
                      if (key !== null) setSnifferSortBy(key as any);
                    }}
                  >
                    <Select.Trigger className="h-7 min-h-0 px-2 font-mono text-xs whitespace-nowrap">
                      <Select.Value />
                      <Select.Indicator className="size-3" />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        <ListBox.Item id="id" textValue="CAN ID (Hex)">CAN ID (Hex)<ListBox.ItemIndicator /></ListBox.Item>
                        <ListBox.Item id="period" textValue="Period (Cycle Time)">Period (Cycle Time)<ListBox.ItemIndicator /></ListBox.Item>
                        <ListBox.Item id="count" textValue="Message Count">Message Count<ListBox.ItemIndicator /></ListBox.Item>
                        <ListBox.Item id="activity" textValue="Last Active (Recency)">Last Active (Recency)<ListBox.ItemIndicator /></ListBox.Item>
                      </ListBox>
                    </Select.Popover>
                  </Select>
                  <span
                    title={snifferSortAsc ? 'Ascending (Click for Descending)' : 'Descending (Click for Ascending)'}
                    className="inline-flex"
                  >
                    <Button
                      isIconOnly
                      size="sm"
                      variant="secondary"
                      aria-label={snifferSortAsc ? 'Sort ascending' : 'Sort descending'}
                      onPress={() => setSnifferSortAsc(!snifferSortAsc)}
                      className="size-7 min-h-0 min-w-0 font-mono text-xs"
                    >
                      {snifferSortAsc ? '▲' : '▼'}
                    </Button>
                  </span>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3 gap-y-1.5">
                <div className="flex items-center gap-2">
                  <span
                    title={autoScroll ? 'Streaming live (Click to pause follow)' : 'Auto-scroll paused (Click to follow live)'}
                    className="inline-flex"
                  >
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => setAutoScroll(!autoScroll)}
                      className={`h-7 min-h-0 gap-1.5 border px-2 text-xs font-medium ${
                        autoScroll
                          ? 'border-accent/50 bg-accent-soft text-accent hover:bg-accent-soft-hover'
                          : 'border-border bg-surface-secondary text-muted hover:text-foreground'
                      }`}
                    >
                      <span className={`size-2 rounded-full ${autoScroll ? 'bg-accent' : 'bg-muted'}`} />
                      <span>{autoScroll ? 'Auto-Scroll ON' : 'Auto-Scroll PAUSED'}</span>
                    </Button>
                  </span>

                  <span title="Jump to top of trace" className="inline-flex">
                    <Button
                      isIconOnly
                      size="sm"
                      variant="secondary"
                      aria-label="Jump to top of trace"
                      onPress={() => {
                        if (tableContainerRef.current) {
                          tableContainerRef.current.scrollTop = 0;
                          setAutoScroll(false);
                        }
                      }}
                      className="size-7 min-h-0 min-w-0"
                    >
                      <ChevronsUp className="size-3.5" />
                    </Button>
                  </span>
                  <span title="Jump to latest frame" className="inline-flex">
                    <Button
                      isIconOnly
                      size="sm"
                      variant="secondary"
                      aria-label="Jump to latest frame"
                      onPress={() => {
                        if (tableContainerRef.current) {
                          tableContainerRef.current.scrollTop = tableContainerRef.current.scrollHeight;
                          setAutoScroll(true);
                        }
                      }}
                      className="size-7 min-h-0 min-w-0"
                    >
                      <ChevronsDown className="size-3.5" />
                    </Button>
                  </span>
                </div>

                <span
                  title={`Windowed view (60 FPS): rendering ${visibleEntries.length} of ${filteredTraceEntries.length.toLocaleString()} frames`}
                  className="inline-flex items-center text-muted/60"
                >
                  <Info className="size-3.5" />
                </span>
              </div>
            </>
          )}

          {/* Bus Channel Filter (shared across Trace & Sniffer views) */}
          <div className="flex items-center gap-1.5">
            <span className="shrink-0 whitespace-nowrap text-muted">Bus:</span>
            <Select
              aria-label="Filter by Bus Channel"
              className="w-44"
              value={String(selectedBusFilter)}
              onChange={(key) => {
                if (key === null) return;
                const val = String(key);
                setSelectedBusFilter(val === 'all' ? 'all' : Number(val));
              }}
            >
              <Select.Trigger className="h-7 min-h-0 px-2 font-mono text-xs whitespace-nowrap">
                <Select.Value />
                <Select.Indicator className="size-3" />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  <ListBox.Item id="all" textValue={`All Buses (${frames.length})`}>
                    All Buses ({frames.length})
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                  {busFilterOptions.map(opt => (
                    <ListBox.Item key={opt.bus} id={String(opt.bus)} textValue={opt.label}>
                      {opt.label}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          </div>
        </div>

        {/* Dynamic Display: Sniffer Mode (Grouped by ID) or Trace Mode (Virtualized Chronological Stream) */}
        {viewMode === 'sniffer' ? (
          <div ref={snifferContainerRef} className="flex-1 overflow-auto">
            <table className="col-table min-w-full w-max text-left border-collapse font-mono text-xs" data-hide-cols={hiddenSnifferColsAttr}>
              <thead className="bg-surface text-muted sticky top-0 border-b border-border select-none z-10">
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
              <tbody className="divide-y divide-separator">
                {aggregatedSnifferRows.length === 0 ? (
                  <tr>
                    <td colSpan={visibleSnifferColumnCount} className="text-center py-16 text-muted/70 font-sans">
                      <div className="max-w-md mx-auto space-y-2">
                        <p className="font-medium text-muted">No CAN IDs match current filter.</p>
                        <p className="text-xs text-muted/70">
                          Connect hardware, transmit a test frame, or adjust search criteria.
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  aggregatedSnifferRows.map((row) => {
                    const rowKey = makeBusIdKey(row.bus, row.id);
                    const isSelected = isInspectorOpen && selectedFrame?.id === row.id && selectedFrame?.bus === row.bus;
                    const notchedMask = notchedBitsMap.get(rowKey);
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
                        key={rowKey}
                        onClick={() => handleSelectFrame(row.frame)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-accent/20'
                            : showBurstCue
                            ? 'bg-accent/10 hover:bg-accent/15'
                            : showRuleRowHighlight
                            ? 'bg-warning/10 hover:bg-warning/15'
                            : 'hover:bg-surface/60'
                        }`}
                      >
                        <td className="py-2 px-3 align-top font-bold text-accent font-mono tabular-nums">
                          <div className="flex items-center flex-wrap gap-1">
                            <span>{row.id}</span>
                            {row.isFd && (
                              <span
                                className="text-xs px-1 py-0.5 rounded bg-accent/15 text-accent border border-accent/40 font-mono font-bold leading-none"
                                title={`CAN FD frame (${row.data.length} bytes, DLC ${row.rawDlc ?? lengthToDlc(row.data.length)})`}
                              >
                                FD
                              </span>
                            )}
                            {row.brs && (
                              <span
                                className="text-xs px-1 py-0.5 rounded bg-warning/15 text-warning border border-warning/40 font-mono font-bold leading-none"
                                title="Bit Rate Switch (BRS) enabled — faster data-phase bitrate"
                              >
                                BRS
                              </span>
                            )}
                            {row.esi && (
                              <span
                                className="text-xs px-1 py-0.5 rounded bg-danger/15 text-danger border border-danger/40 font-mono font-bold leading-none"
                                title="Error State Indicator (ESI) — transmitter in error-passive state"
                              >
                                ESI
                              </span>
                            )}
                            {row.isNewId && (
                              <span className="text-xs font-sans text-accent font-semibold">
                                NEW
                              </span>
                            )}
                            {showCadenceCue && (
                              <span
                                className="text-xs font-mono text-accent font-semibold"
                                title={`${summary?.cadenceShiftCount} cadence shift event(s) detected on ${row.id}`}
                              >
                                Δt
                              </span>
                            )}
                            {showBurstCue && (
                              <span
                                className="text-xs font-mono text-accent font-semibold"
                                title={`${summary?.repeatBurstCount} repeat burst(s) detected on ${row.id}`}
                              >
                                {summary?.latestBurstRunLength ?? behaviorConfig.burst.minRepeats}×
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-3 align-top text-foreground font-sans font-medium">{row.name || 'Unknown'}</td>
                        <td className="py-2 px-3 align-top">
                          <span className={`inline-flex rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${getBusBadgeClass(row.bus, globalBuses.find(g => g.globalBus === row.bus)?.canFdEnabled ?? row.isFd)}`}>
                            can{row.bus}
                          </span>
                        </td>
                        <td
                          className="py-2 px-3 align-top text-muted tabular-nums whitespace-nowrap"
                          title={row.isFd ? `${row.data.length} bytes (CAN FD DLC ${row.rawDlc ?? lengthToDlc(row.data.length)})` : `${row.dlc} bytes`}
                        >
                          <span className={row.isFd ? 'text-accent font-semibold' : ''}>{row.dlc}</span>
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

                              let colorClass = 'text-foreground/85 bg-background/40 border-border/40 hover:border-accent/50 hover:text-foreground';
                              if (pulse) {
                                colorClass = 'bg-warning/30 text-warning font-bold border-warning/80 shadow-xs ring-1 ring-warning/40';
                              } else if (isDeviating) {
                                colorClass = 'bg-danger/25 text-danger font-bold border-danger/50';
                              } else if (highlightChanges && delta > 0) {
                                colorClass = 'bg-success/25 text-success font-bold border-success/50 shadow-xs';
                              } else if (highlightChanges && delta < 0) {
                                colorClass = 'bg-danger/25 text-danger font-bold border-danger/50 shadow-xs';
                              } else if (isByteNotched || isSuppressed || isCounterMasked) {
                                colorClass = 'text-muted/70 bg-background/20 border-separator/40 opacity-65';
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
                                    <span className="text-[10px] text-muted/70 font-sans leading-none pb-0.5 select-none">D{bIdx + 1}</span>
                                    {pulse && (
                                      <span className="w-1.5 h-1.5 rounded-full bg-warning inline-block" />
                                    )}
                                  </div>
                                  <span className="leading-none text-xs">{hexStr}</span>
                                  {delta !== 0 && (
                                    <span className={`text-[10px] font-bold leading-none mt-0.5 ${delta > 0 ? 'text-success' : 'text-danger'}`}>
                                      {delta > 0 ? '+' : '-'}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </td>

                        <td className="py-2 px-3 align-top text-muted font-sans max-w-[140px] truncate" title={row.ascii}>{row.ascii}</td>
                        <td className={`py-2 px-3 align-top text-right font-mono tabular-nums ${showCadenceCue ? 'text-accent font-semibold' : 'text-foreground/85'}`}>
                          {row.periodMs > 0 ? `${row.periodMs.toFixed(1)}ms` : '—'}
                        </td>
                        <td className="py-2 px-3 align-top text-right text-foreground/85 font-mono tabular-nums">{row.freqHz > 0 ? `${row.freqHz}Hz` : '—'}</td>
                        <td className="py-2 px-3 align-top text-right text-muted tabular-nums">{row.count.toLocaleString()}</td>
                        <td className="py-2 px-3 align-top text-right text-muted/70 font-mono tabular-nums text-xs">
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
            <table className="col-table min-w-full w-max text-left border-collapse font-mono text-xs" data-hide-cols={hiddenTraceColsAttr}>
              <thead className="bg-surface text-muted sticky top-0 border-b border-border select-none z-10">
                <tr>
                  <th 
                    onClick={() => {
                      if (traceSortBy === 'time') setTraceSortAsc(!traceSortAsc);
                      else { setTraceSortBy('time'); setTraceSortAsc(true); }
                    }}
                    className="py-2.5 px-3 font-medium cursor-pointer hover:text-foreground transition select-none"
                    title="Sort by Timestamp (Arrival Order)"
                  >
                    Timestamp {traceSortBy === 'time' && (traceSortAsc ? '▲' : '▼')}
                  </th>
                  <th 
                    onClick={() => {
                      if (traceSortBy === 'bus') setTraceSortAsc(!traceSortAsc);
                      else { setTraceSortBy('bus'); setTraceSortAsc(true); setAutoScroll(false); }
                    }}
                    className="py-2.5 px-3 font-medium cursor-pointer hover:text-foreground transition select-none"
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
                    className="py-2.5 px-3 font-medium cursor-pointer hover:text-foreground transition select-none"
                    title="Sort by CAN ID"
                  >
                    CAN ID {traceSortBy === 'id' && (traceSortAsc ? '▲' : '▼')}
                  </th>
                  <th 
                    onClick={() => {
                      if (traceSortBy === 'name') setTraceSortAsc(!traceSortAsc);
                      else { setTraceSortBy('name'); setTraceSortAsc(true); setAutoScroll(false); }
                    }}
                    className="py-2.5 px-3 font-medium cursor-pointer hover:text-foreground transition select-none"
                    title="Sort by Message Name"
                  >
                    Message Name {traceSortBy === 'name' && (traceSortAsc ? '▲' : '▼')}
                  </th>
                  <th 
                    onClick={() => {
                      if (traceSortBy === 'dlc') setTraceSortAsc(!traceSortAsc);
                      else { setTraceSortBy('dlc'); setTraceSortAsc(true); setAutoScroll(false); }
                    }}
                    className="py-2.5 px-3 font-medium cursor-pointer hover:text-foreground transition select-none"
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
                    className="py-2.5 px-3 font-medium text-right cursor-pointer hover:text-foreground transition select-none"
                    title="Sort by Message Count"
                  >
                    Count {traceSortBy === 'count' && (traceSortAsc ? '▲' : '▼')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-separator">
                {filteredTraceEntries.length === 0 ? (
                  <tr>
                    <td colSpan={visibleTraceColumnCount} className="text-center py-16 text-muted/70 font-sans">
                      <div className="max-w-md mx-auto space-y-2">
                        <p className="font-medium text-muted">No CAN frames match current filter.</p>
                        <p className="text-xs text-muted/70">
                          Adjust message rules, behavior detectors, or ID selections in the Filters sidebar.
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  <>
                    {topPadding > 0 && (
                      <tr style={{ height: `${topPadding}px` }}>
                        <td colSpan={visibleTraceColumnCount} className="p-0 border-0" />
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
                              ? 'bg-accent/20'
                              : annotation.isContextFrame
                              ? 'bg-surface/40 opacity-75 hover:opacity-100'
                              : showBurstTint
                              ? 'bg-accent/15 hover:bg-accent/20'
                              : showRuleTint
                              ? 'bg-warning/10 hover:bg-warning/15'
                              : showCadenceTint
                              ? 'bg-accent/10 hover:bg-accent/15'
                              : 'hover:bg-surface/60'
                          }`}
                        >
                          <td
                            className={`py-2 px-3 align-top font-mono tabular-nums whitespace-nowrap ${
                              showCadenceTint
                                ? 'text-accent bg-accent/15 font-semibold'
                                : 'text-muted'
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
                              <span className="ml-1.5 text-xs text-accent font-semibold">
                                {annotation.isCadenceRecovery ? 'Δt↺' : 'Δt'}
                              </span>
                            )}
                            {annotation.isContextFrame && (
                              <span className="ml-1.5 text-xs text-muted/70 font-sans">ctx</span>
                            )}
                          </td>
                          <td className="py-2 px-3 align-top">
                            <span className={`inline-flex rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${getBusBadgeClass(frame.bus, globalBuses.find(g => g.globalBus === frame.bus)?.canFdEnabled ?? (frame.isFd || frame.data.length > 8))}`}>
                              can{frame.bus}
                            </span>
                          </td>
                          <td className="py-2 px-3 align-top">
                            {frame.direction === 'TX' ? (
                              <span className="flex items-center text-warning font-bold"><ArrowUpRight className="w-3 h-3 mr-0.5" /> TX</span>
                            ) : (
                              <span className="flex items-center text-success font-medium"><ArrowDownLeft className="w-3 h-3 mr-0.5" /> RX</span>
                            )}
                          </td>
                          <td className="py-2 px-3 align-top font-bold text-accent font-mono tabular-nums">
                            <div className="flex items-center flex-wrap gap-1">
                              <span>{frame.id}</span>
                              {(frame.isFd || frame.data.length > 8) && (
                                <span
                                  className="text-xs px-1 py-0.5 rounded bg-accent/15 text-accent border border-accent/40 font-mono font-bold leading-none"
                                  title={`CAN FD frame (${frame.data.length} bytes, DLC ${frame.rawDlc ?? lengthToDlc(frame.data.length)})`}
                                >
                                  FD
                                </span>
                              )}
                              {frame.brs && (
                                <span
                                  className="text-xs px-1 py-0.5 rounded bg-warning/15 text-warning border border-warning/40 font-mono font-bold leading-none"
                                  title="Bit Rate Switch (BRS)"
                                >
                                  BRS
                                </span>
                              )}
                              {frame.esi && (
                                <span
                                  className="text-xs px-1 py-0.5 rounded bg-danger/15 text-danger border border-danger/40 font-mono font-bold leading-none"
                                  title="Error State Indicator (ESI)"
                                >
                                  ESI
                                </span>
                              )}
                              {frame.isNewId && (
                                <span className="text-xs font-sans text-accent font-semibold">
                                  NEW
                                </span>
                              )}
                              {showBurstTint && (
                                <span
                                  className="text-xs font-mono text-accent font-semibold"
                                  title={`E-GMP repeat burst (${annotation.burstRunLength}× identical non-counter command frames)`}
                                >
                                  {annotation.burstRunLength}×
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-3 align-top text-foreground font-sans font-medium">{frame.name || 'Unknown'}</td>
                          <td
                            className="py-2 px-3 align-top text-muted tabular-nums whitespace-nowrap"
                            title={frame.isFd || frame.data.length > 8 ? `${frame.data.length} bytes (CAN FD DLC ${frame.rawDlc ?? lengthToDlc(frame.data.length)})` : `${frame.dlc} bytes`}
                          >
                            <span className={frame.isFd || frame.data.length > 8 ? 'text-accent font-semibold' : ''}>{frame.dlc}</span>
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
                                        ? 'bg-warning/30 text-warning font-bold border border-warning/80 shadow-xs ring-1 ring-warning/40'
                                        : isBurstCmdByte
                                        ? 'bg-accent/30 text-accent font-bold border border-accent/70'
                                        : isRuleMatchedByte
                                        ? 'bg-warning/30 text-warning font-bold border border-warning/70'
                                        : isDeviating
                                        ? 'bg-danger/25 text-danger font-bold border border-danger/50'
                                        : isChanged
                                        ? 'bg-warning/25 text-warning font-bold border border-warning/40 shadow-xs'
                                        : isSuppressed || isCounterMasked
                                        ? 'text-muted/70 bg-background/20 border border-separator/40 opacity-65'
                                        : 'text-foreground/85 bg-background/40 border border-border/40 hover:border-accent/50 hover:text-foreground'
                                    }`}
                                  >
                                    <div className="flex items-center space-x-1">
                                      <span className="text-[10px] text-muted/70 font-sans leading-none pb-0.5 select-none">D{bIdx + 1}</span>
                                      {pulse && (
                                        <span className="w-1.5 h-1.5 rounded-full bg-warning inline-block" />
                                      )}
                                    </div>
                                    <span className="leading-none text-xs">{hexStr}</span>
                                    {pulse && (
                                      <span className="text-[10px] text-warning font-bold leading-none mt-0.5">
                                        Δ{pulse.peakVal.toString(16).toUpperCase().padStart(2, '0')}
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </td>

                          <td className="py-2 px-3 align-top text-muted font-sans max-w-[140px] truncate" title={frame.ascii}>{frame.ascii}</td>
                          <td className="py-2 px-3 align-top text-right text-muted tabular-nums">{frame.count}</td>
                        </tr>
                      );
                    })}
                    {bottomPadding > 0 && (
                      <tr style={{ height: `${bottomPadding}px` }}>
                        <td colSpan={visibleTraceColumnCount} className="p-0 border-0" />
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
        <div className={`${isInspectorExpanded ? 'absolute inset-0 z-40 w-full h-full' : 'w-[420px] 2xl:w-[540px] shrink-0 border-l border-border'} bg-surface flex flex-col overflow-hidden select-none transition-all duration-150`}>
          {/* Top Panel Header */}
          <div className="p-4 border-b border-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Eye className="size-4 text-accent" />
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-sm text-foreground">SavvyLens Inspector</h3>
                  {isInspectorExpanded && (
                    <Chip size="sm" variant="soft" color="accent">
                      <Chip.Label className="font-bold uppercase tracking-wider">Full Window</Chip.Label>
                    </Chip>
                  )}
                </div>
                <span className="text-xs font-mono text-accent">{selectedFrame.id} @ +{selectedFrame.timestamp.toFixed(3)}s</span>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <span
                title={isInspectorExpanded ? 'Restore to sidebar width (Exit full screen)' : 'Expand sidebar to full screen'}
                className="inline-flex"
              >
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  aria-label={isInspectorExpanded ? 'Restore to sidebar width' : 'Expand to full screen'}
                  onPress={() => setIsInspectorExpanded(!isInspectorExpanded)}
                  className={`size-7 min-h-0 min-w-0 border ${
                    isInspectorExpanded
                      ? 'border-accent/50 bg-accent-soft text-accent hover:bg-accent/20'
                      : 'border-border bg-surface-secondary text-foreground/85 hover:text-foreground'
                  }`}
                >
                  {isInspectorExpanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
                </Button>
              </span>
              <span title="Close inspector sidebar (Esc)" className="inline-flex">
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label="Close inspector"
                  onPress={() => handleCloseInspector()}
                  className="h-7 min-h-0 gap-1 px-2.5 text-xs font-medium"
                >
                  <X className="size-3.5" />
                  <span>Close</span>
                </Button>
              </span>
            </div>
          </div>

          {/* Occurrence Stepper & Quick Nav for this CAN ID */}
          {messageStates && (
            <div className="px-3.5 py-2 bg-surface border-b border-border flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span title="Jump to previous occurrence (-1)" className="inline-flex">
                  <Button
                    isIconOnly
                    size="sm"
                    variant="secondary"
                    aria-label="Jump to previous occurrence"
                    isDisabled={messageStates.currentIndex <= 0}
                    onPress={() => {
                      if (messageStates.currentIndex > 0) {
                        handleSelectFrame(messageStates.allIdFrames[messageStates.currentIndex - 1]);
                      }
                    }}
                    className="size-7 min-h-0 min-w-0"
                  >
                    <ChevronLeft className="size-3.5" />
                  </Button>
                </span>

                <div className="text-xs font-mono whitespace-nowrap">
                  <span className="text-muted">State: </span>
                  <span className="text-accent font-bold">{messageStates.currentIndex + 1}</span>
                  <span className="text-muted/70"> / {messageStates.totalOccurrences}</span>
                </div>

                <span title="Jump to next occurrence (+1)" className="inline-flex">
                  <Button
                    isIconOnly
                    size="sm"
                    variant="secondary"
                    aria-label="Jump to next occurrence"
                    isDisabled={messageStates.currentIndex >= messageStates.totalOccurrences - 1}
                    onPress={() => {
                      if (messageStates.currentIndex < messageStates.totalOccurrences - 1) {
                        handleSelectFrame(messageStates.allIdFrames[messageStates.currentIndex + 1]);
                      }
                    }}
                    className="size-7 min-h-0 min-w-0"
                  >
                    <ChevronRight className="size-3.5" />
                  </Button>
                </span>
              </div>

              {/* Mini State Quick Jump Chips */}
              <div className="flex items-center gap-1 font-mono text-xs overflow-x-auto py-0.5">
                {messageStates.prevStates.map(s => (
                  <span key={s.relativeOffset} title={`Jump to state ${s.relativeOffset} (${s.deltaMs}ms)`} className="inline-flex">
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => handleSelectFrame(s.frame)}
                      className="h-5 min-h-0 rounded border border-border bg-surface px-1.5 font-mono text-xs text-muted hover:text-foreground"
                    >
                      {s.relativeOffset}
                    </Button>
                  </span>
                ))}
                <Chip size="sm" variant="primary" color="accent">
                  <Chip.Label className="font-mono font-bold">0</Chip.Label>
                </Chip>
                {messageStates.nextStates.map(s => (
                  <span key={s.relativeOffset} title={`Jump to state +${s.relativeOffset} (+${s.deltaMs}ms)`} className="inline-flex">
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => handleSelectFrame(s.frame)}
                      className="h-5 min-h-0 rounded border border-border bg-surface px-1.5 font-mono text-xs text-muted hover:text-foreground"
                    >
                      +{s.relativeOffset}
                    </Button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Navigation Tabs */}
          <div className="flex border-b border-border bg-surface p-1 text-xs gap-1">
            <Button
              size="sm"
              variant="ghost"
              onPress={() => setInspectorTab('states')}
              className={`h-8 flex-1 gap-1 px-2 text-xs font-medium ${
                inspectorTab === 'states'
                  ? 'bg-accent text-accent-foreground hover:bg-accent-hover'
                  : 'text-muted hover:text-foreground'
              }`}
            >
              <History className="size-3.5" />
              <span>±5 States</span>
              {messageStates && (
                <span className={`rounded px-1 font-mono text-xs ${
                  inspectorTab === 'states' ? 'bg-background/20 text-accent-foreground' : 'bg-accent-soft text-accent'
                }`}>
                  {messageStates.prevStates.length}+{messageStates.nextStates.length}
                </span>
              )}
            </Button>

            <Button
              size="sm"
              variant="ghost"
              onPress={() => setInspectorTab('matrix')}
              className={`h-8 flex-1 gap-1 px-2 text-xs font-medium ${
                inspectorTab === 'matrix'
                  ? 'bg-accent text-accent-foreground hover:bg-accent-hover'
                  : 'text-muted hover:text-foreground'
              }`}
            >
              <SlidersHorizontal className="size-3.5" />
              <span>Bit Matrix</span>
            </Button>

            <Button
              size="sm"
              variant="ghost"
              onPress={() => setInspectorTab('signal_types')}
              className={`h-8 flex-1 gap-1 px-2 text-xs font-medium ${
                inspectorTab === 'signal_types'
                  ? 'bg-accent text-accent-foreground hover:bg-accent-hover'
                  : 'text-muted hover:text-foreground'
              }`}
            >
              <BrainCircuit className="size-3.5" />
              <span>Signals</span>
            </Button>

            <Button
              size="sm"
              variant="ghost"
              onPress={() => setInspectorTab('correlations')}
              className={`h-8 flex-1 gap-1 px-2 text-xs font-medium ${
                inspectorTab === 'correlations'
                  ? 'bg-accent text-accent-foreground hover:bg-accent-hover'
                  : 'text-muted hover:text-foreground'
              }`}
            >
              <GitMerge className="size-3.5" />
              <span>Correlated</span>
              {correlatedEvents.length > 0 && (
                <span className={`rounded-full px-1.5 font-mono text-xs ${
                  inspectorTab === 'correlations' ? 'bg-background/20 text-accent-foreground' : 'bg-accent-soft text-accent'
                }`}>
                  {correlatedEvents.length}
                </span>
              )}
            </Button>
          </div>

          {/* Tab Body Container */}
          <div className="flex-1 p-4 overflow-y-auto space-y-4 text-xs">
            {/* Meta Card (Always visible at top of inspector) */}
            <div className="bg-background p-3 rounded-lg border border-border space-y-1.5">
              <div className="flex justify-between items-center">
                <span className="text-muted">Message Name:</span>
                <span className="font-medium text-foreground">{selectedFrame.name || 'Unknown'}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted">Bus / Direction:</span>
                <span className="inline-flex items-center gap-1.5 font-mono text-foreground/85">
                  <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${getBusBadgeClass(selectedFrame.bus, globalBuses.find(g => g.globalBus === selectedFrame.bus)?.canFdEnabled ?? (selectedFrame.isFd || selectedFrame.data.length > 8))}`}>
                    can{selectedFrame.bus}
                  </span>
                  <span>({selectedFrame.direction || 'RX'})</span>
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted">Frame Format:</span>
                <div className="flex items-center space-x-1.5 font-mono">
                  {selectedFrame.isFd || selectedFrame.data.length > 8 ? (
                    <>
                      <Chip size="sm" variant="soft" color="accent">
                        <Chip.Label className="font-mono font-bold">CAN FD</Chip.Label>
                      </Chip>
                      {selectedFrame.brs && (
                        <Chip size="sm" variant="soft" color="warning">
                          <Chip.Label className="font-mono font-bold">BRS</Chip.Label>
                        </Chip>
                      )}
                      {selectedFrame.esi && (
                        <Chip size="sm" variant="soft" color="danger">
                          <Chip.Label className="font-mono font-bold">ESI</Chip.Label>
                        </Chip>
                      )}
                    </>
                  ) : (
                    <span className="text-foreground/85">Classic CAN</span>
                  )}
                </div>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted">Payload Length:</span>
                <span className="font-mono text-foreground/85">
                  {selectedFrame.data.length} bytes
                  {(selectedFrame.isFd || selectedFrame.data.length > 8) && (
                    <span className="text-accent ml-1">
                      (DLC {selectedFrame.rawDlc ?? lengthToDlc(selectedFrame.data.length)})
                    </span>
                  )}
                </span>
              </div>
            </div>

            {/* Quick Action Bar for Selected Frame */}
            {onAddCanTrigger && (
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={() => {
                    setIsMappingTrigger(!isMappingTrigger);
                    if (!mapTriggerName) {
                      setMapTriggerName(`${selectedFrame.name || selectedFrame.id} Sync Trigger`);
                    }
                  }}
                  className="h-8 flex-1 gap-1.5 border border-accent/40 bg-accent-soft text-xs font-semibold text-accent hover:bg-accent-soft-hover"
                >
                  <Zap className="size-3.5" />
                  <span>{isMappingTrigger ? 'Close Map' : 'Map to Trigger'}</span>
                </Button>
              </div>
            )}

            {/* Inline CAN Message Trigger Mapper */}
            {isMappingTrigger && onAddCanTrigger && (
              <Card className="space-y-2.5 border border-accent/40 bg-background p-3">
                <div className="flex items-center justify-between border-b border-border pb-1 text-xs font-bold text-accent">
                  <span>Map {selectedFrame.id} as Bookmark Trigger</span>
                  <span className="text-xs font-normal text-muted">
                    D1–D{Math.min(64, Math.max(8, selectedFrame.data.length))}
                  </span>
                </div>

                <TextField name="trigger-name" fullWidth value={mapTriggerName} onChange={setMapTriggerName}>
                  <Label className="text-xs text-muted">Trigger Name</Label>
                  <Input placeholder="e.g. Steering Wheel Button" className="h-8 py-1 text-xs" />
                </TextField>

                <div className="grid grid-cols-2 gap-2">
                  <Select
                    aria-label="Target byte"
                    className="w-full"
                    value={String(mapByteChoice)}
                    onChange={(key) => {
                      if (key !== null) setMapByteChoice(Number(key));
                    }}
                  >
                    <Label className="text-xs text-muted">
                      Target Byte (D1–D{Math.min(64, Math.max(8, selectedFrame.data.length))})
                    </Label>
                    <Select.Trigger className="h-8 min-h-0 px-2 font-mono text-xs">
                      <Select.Value />
                      <Select.Indicator className="size-3.5" />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        {Array.from({ length: Math.min(64, Math.max(8, selectedFrame.data.length)) }, (_, i) => i + 1).map(n => {
                          const bVal = selectedFrame.data[n - 1];
                          const hexVal = bVal !== undefined ? ` (0x${bVal.toString(16).toUpperCase().padStart(2, '0')})` : '';
                          return (
                            <ListBox.Item key={n} id={String(n)} textValue={`Byte D${n}${hexVal}`}>
                              Byte D{n}{hexVal}
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          );
                        })}
                        <ListBox.Item id="0" textValue={`Any Byte (Any on ${selectedFrame.id})`}>
                          Any Byte (Any on {selectedFrame.id})
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      </ListBox>
                    </Select.Popover>
                  </Select>

                  <div>
                    <span className="mb-1 block text-xs text-muted">Current Byte Hex</span>
                    <div className="rounded-md border border-border bg-surface px-2.5 py-1.5 font-mono text-xs font-bold text-warning">
                      0x{(selectedFrame.data[mapByteChoice === 0 ? 0 : mapByteChoice - 1] ?? 0).toString(16).toUpperCase().padStart(2, '0')}
                    </div>
                  </div>
                </div>

                <Button
                  fullWidth
                  size="sm"
                  variant="primary"
                  className="font-semibold"
                  onPress={() => {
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
                >
                  Save Trigger (Byte D{mapByteChoice === 0 ? 'Any' : mapByteChoice})
                </Button>
              </Card>
            )}

            {/* TAB 0: Previous 5 States & Next 5 States */}
            {inspectorTab === 'states' && messageStates && (
              <div className="space-y-4">
                {/* Recording Status */}
                {isCapturing && (
                  <div
                    title="Showing previous 5 states from live buffer. Next 5 states require paused playback or frames that arrive subsequent to this message."
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning"
                  >
                    <span className="flex items-center gap-1.5 font-semibold">
                      <Pause className="size-3.5" />
                      <span>Live recording in progress — showing previous 5 states</span>
                    </span>
                    {onToggleCapture && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={onToggleCapture}
                        className="h-7 min-h-0 gap-1 text-xs font-semibold"
                      >
                        <Pause className="size-3" />
                        <span>Pause to Freeze</span>
                      </Button>
                    )}
                  </div>
                )}

                {/* View Mode Toggle Header */}
                <div className="flex items-center justify-between pt-1">
                  <div>
                    <h4 className="text-xs font-bold text-foreground flex items-center space-x-1.5">
                      <History className="w-3.5 h-3.5 text-accent" />
                      <span>State Transitions (±5 States)</span>
                    </h4>
                    <span className="text-xs text-muted font-mono">
                      CAN ID {selectedFrame.id} • {messageStates.totalOccurrences} total instances
                    </span>
                  </div>

                  <div className="flex items-center gap-1 bg-background p-0.5 rounded-lg border border-border text-xs">
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => setStateViewMode('timeline')}
                      className={`h-6 min-h-0 gap-1 px-2 text-xs font-medium ${
                        stateViewMode === 'timeline'
                          ? 'bg-accent text-accent-foreground hover:bg-accent-hover'
                          : 'text-muted hover:text-foreground'
                      }`}
                    >
                      <Layers className="size-3" />
                      <span>Cards</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => setStateViewMode('table')}
                      className={`h-6 min-h-0 gap-1 px-2 text-xs font-medium ${
                        stateViewMode === 'table'
                          ? 'bg-accent text-accent-foreground hover:bg-accent-hover'
                          : 'text-muted hover:text-foreground'
                      }`}
                    >
                      <TableIcon className="size-3" />
                      <span>Diff Table</span>
                    </Button>
                  </div>
                </div>

                {/* MODE 1: Vertical Timeline View */}
                {stateViewMode === 'timeline' && (
                  <div className="space-y-3">
                    {/* Current Selected State (Anchor) */}
                    <div className="bg-accent-soft border-2 border-accent rounded-lg p-3 space-y-2 shadow-sm">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2">
                          <Chip size="sm" variant="primary" color="accent">
                            <Chip.Label className="font-bold">Selected State [0] (Active Anchor)</Chip.Label>
                          </Chip>
                          <span className="font-mono font-bold text-foreground text-xs">
                            +{selectedFrame.timestamp.toFixed(4)}s
                          </span>
                        </div>
                        <span className="text-xs font-mono text-accent">
                          Ref Delta: 0.0 ms
                        </span>
                      </div>

                      <div className={selectedFrame.data.length > 8 ? 'grid grid-cols-8 gap-1 font-mono' : 'flex items-center space-x-1 font-mono'}>
                        {selectedFrame.data.map((byte, bIdx) => {
                          const hexStr = byte.toString(16).toUpperCase().padStart(2, '0');
                          return (
                            <div
                              key={bIdx}
                              className="flex-1 py-1 rounded text-center text-xs font-bold bg-accent/25 text-accent border border-accent/50"
                            >
                              <span className="block text-[10px] text-accent/80 leading-none pb-0.5">D{bIdx + 1}</span>
                              <span className="leading-none">{hexStr}</span>
                            </div>
                          );
                        })}
                      </div>
                      <div className="flex items-center justify-between text-xs text-muted font-mono pt-1 border-t border-accent/40">
                        <span>ASCII: &quot;{selectedFrame.ascii}&quot;</span>
                        <span>Occurrence: #{messageStates.currentIndex + 1} of {messageStates.totalOccurrences}</span>
                      </div>
                    </div>

                    {/* Previous 5 States (hidden when none exist) */}
                    {messageStates.prevStates.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-muted">
                        <span className="font-semibold text-foreground/85 flex items-center space-x-1.5">
                          <span>Previous States</span>
                          <span className="text-xs text-muted/70 font-mono">
                            ({messageStates.prevStates.length} of 5 available)
                          </span>
                        </span>
                        <span className="text-xs text-muted">Prior in Time</span>
                      </div>

                      {messageStates.prevStates.map((stateItem) => (
                          <div
                            key={stateItem.relativeOffset}
                            className="bg-background p-2.5 rounded-lg border border-border hover:border-border-secondary transition space-y-1.5"
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-2">
                                <span className="font-mono text-xs font-bold px-1.5 py-0.5 rounded bg-surface text-foreground/85 border border-border">
                                  State {stateItem.relativeOffset}
                                </span>
                                <span className="font-mono text-muted text-xs">
                                  +{stateItem.frame.timestamp.toFixed(4)}s
                                </span>
                              </div>
                              <div className="flex items-center space-x-2">
                                <span className="font-mono text-muted font-semibold text-xs">
                                  {stateItem.deltaMs} ms
                                </span>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onPress={() => handleSelectFrame(stateItem.frame)}
                                  className="h-5 min-h-0 gap-0.5 px-1 text-xs font-semibold text-accent hover:text-accent"
                                >
                                  <span>Inspect</span>
                                  <ArrowRight className="size-2.5" />
                                </Button>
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
                                    className={`flex-1 py-1 rounded text-center text-xs font-medium border ${
                                      differs
                                        ? 'bg-warning/20 text-warning border-warning/40 font-bold'
                                        : 'bg-surface text-muted border-border'
                                    }`}
                                  >
                                    <span className="block text-[10px] text-muted/70 leading-none pb-0.5">D{bIdx + 1}</span>
                                    <span className="leading-none">{hexStr}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                    </div>
                    )}

                    {/* Next 5 States */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-muted">
                        <span className="font-semibold text-foreground/85 flex items-center space-x-1.5">
                          <span>Next States</span>
                          <span className="text-xs text-muted/70 font-mono">
                            ({messageStates.nextStates.length} of 5 available)
                          </span>
                        </span>
                        <span className="text-xs text-muted">Subsequent in Time</span>
                      </div>

                      {messageStates.nextStates.length > 0 && (
                        messageStates.nextStates.map((stateItem) => (
                          <div
                            key={stateItem.relativeOffset}
                            className="bg-background p-2.5 rounded-lg border border-border hover:border-border-secondary transition space-y-1.5"
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-2">
                                <span className="font-mono text-xs font-bold px-1.5 py-0.5 rounded bg-surface text-foreground/85 border border-border">
                                  State +{stateItem.relativeOffset}
                                </span>
                                <span className="font-mono text-muted text-xs">
                                  +{stateItem.frame.timestamp.toFixed(4)}s
                                </span>
                              </div>
                              <div className="flex items-center space-x-2">
                                <span className="font-mono text-muted font-semibold text-xs">
                                  +{stateItem.deltaMs} ms
                                </span>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onPress={() => handleSelectFrame(stateItem.frame)}
                                  className="h-5 min-h-0 gap-0.5 px-1 text-xs font-semibold text-accent hover:text-accent"
                                >
                                  <span>Inspect</span>
                                  <ArrowRight className="size-2.5" />
                                </Button>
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
                                    className={`flex-1 py-1 rounded text-center text-xs font-medium border ${
                                      differs
                                        ? 'bg-warning/20 text-warning border-warning/40 font-bold'
                                        : 'bg-surface text-muted border-border'
                                    }`}
                                  >
                                    <span className="block text-[10px] text-muted/70 leading-none pb-0.5">D{bIdx + 1}</span>
                                    <span className="leading-none">{hexStr}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))
                      )}

                      {messageStates.nextStates.length < 5 && (
                        <div className="p-3 bg-background rounded-lg border border-border/80 text-muted text-xs space-y-1">
                          {isCapturing ? (
                            <div className="flex items-start space-x-2">
                              <Radio className="w-4 h-4 text-warning shrink-0 mt-0.5 animate-pulse" />
                              <div>
                                <span className="font-semibold text-foreground">Recording at live head:</span>{' '}
                                Subsequent states (+{messageStates.nextStates.length + 1} to +5) will append as new {selectedFrame.id} frames arrive. Pause recording to freeze and inspect historical logs.
                              </div>
                            </div>
                          ) : (
                            <div className="text-muted/70 text-center">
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
                    <div className="bg-background rounded-lg border border-border overflow-x-auto">
                      <table className="w-full text-left font-mono text-xs">
                        <thead>
                          <tr className="border-b border-border text-muted bg-surface/60">
                            <th className="py-2 px-2">State</th>
                            <th className="py-2 px-2">Delta</th>
                            {colIndices.map(bIdx => (
                              <th key={bIdx} className="py-2 px-1 text-center">D{bIdx + 1}</th>
                            ))}
                            <th className="py-2 px-2">ASCII</th>
                            <th className="py-2 px-1 text-right">Jump</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-separator/60">
                          {allStates.map((item) => {
                            const isCurrent = item.relativeOffset === 0;
                            return (
                              <tr
                                key={item.relativeOffset}
                                className={`transition ${
                                  isCurrent
                                    ? 'bg-accent-soft text-foreground font-bold'
                                    : 'hover:bg-surface/80 text-foreground/85'
                                }`}
                              >
                                <td className="py-1.5 px-2 font-bold whitespace-nowrap">
                                  {isCurrent ? (
                                    <span className="text-accent font-extrabold">[0] Current</span>
                                  ) : item.relativeOffset > 0 ? (
                                    <span className="text-foreground/85">+{item.relativeOffset}</span>
                                  ) : (
                                    <span className="text-muted">{item.relativeOffset}</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 whitespace-nowrap text-muted">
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
                                          ? 'text-muted/45'
                                          : differs
                                          ? 'bg-warning/20 text-warning font-bold'
                                          : isCurrent
                                          ? 'text-accent'
                                          : 'text-foreground/85'
                                      }`}
                                    >
                                      {b !== undefined ? b.toString(16).toUpperCase().padStart(2, '0') : '—'}
                                    </td>
                                  );
                                })}
                                <td className="py-1.5 px-2 text-muted whitespace-nowrap max-w-[140px] truncate" title={item.frame.ascii}>
                                  {item.frame.ascii}
                                </td>
                                <td className="py-1.5 px-1 text-right">
                                  {isCurrent ? (
                                    <span className="text-xs text-accent font-semibold">Active</span>
                                  ) : (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onPress={() => handleSelectFrame(item.frame)}
                                      className="h-5 min-h-0 border border-border bg-surface px-1.5 text-xs text-accent hover:text-accent"
                                    >
                                      Jump
                                    </Button>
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
                  <div className="text-foreground/85 font-semibold mb-2 flex items-center justify-between">
                    <span className="flex items-center space-x-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-accent" />
                      <span>SavvyLens {selectedFrame.data.length}×8 Bit Matrix ({selectedFrame.data.length * 8} bits)</span>
                    </span>
                    <span className="text-xs text-warning font-medium">Highlighting Toggled Bits</span>
                  </div>

                  <div className="space-y-2 font-mono text-xs">
                    {selectedFrame.data.map((byte, bIdx) => {
                      const xorMask = selectedFrame.changedBits?.[bIdx] || 0;
                      const isByteChanged = selectedFrame.changedBytes?.[bIdx];
                      const bitStr = byte.toString(2).padStart(8, '0');
                      
                      return (
                        <div 
                          key={bIdx} 
                          className={`p-2 rounded-lg border transition ${
                            isByteChanged 
                              ? 'bg-warning-soft border-warning/40' 
                              : 'bg-background border-border'
                          }`}
                        >
                          <div className="flex items-center justify-between text-muted mb-1.5 text-xs">
                            <span>Byte D{bIdx + 1} (0x{byte.toString(16).toUpperCase().padStart(2, '0')})</span>
                            {isByteChanged && <span className="text-warning font-semibold">Toggled Bits Detected</span>}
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
                                      ? 'bg-warning text-warning-foreground font-extrabold ring-1 ring-warning'
                                      : bitChar === '1'
                                      ? 'bg-accent/30 text-accent border border-accent/40'
                                      : 'bg-surface text-muted/70 border border-border'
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
                    <div className="text-foreground/85 font-semibold mb-2 flex items-center justify-between">
                      <span className="flex items-center space-x-1.5">
                        <span>DBC Decoded Signals</span>
                        {matchedDbcMsg.isFd && (
                          <Chip size="sm" variant="soft" color="accent">
                            <Chip.Label className="font-mono">CAN FD</Chip.Label>
                          </Chip>
                        )}
                      </span>
                      <Chip size="sm" variant="soft" color="success">
                        <Chip.Label>Matched</Chip.Label>
                      </Chip>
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
                          <div key={sIdx} className="bg-background p-2.5 rounded-lg border border-border">
                            <div className="flex justify-between items-center font-medium text-foreground">
                              <span className="flex items-center space-x-1.5">
                                <span>{sig.name}</span>
                                <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-surface text-muted border border-border">
                                  {byteLabel}
                                </span>
                              </span>
                              <span className="text-accent font-mono font-bold">
                                {decoded.physical.toFixed(decimals)} {sig.unit}
                              </span>
                            </div>
                            <div className="text-xs text-muted mt-1 flex justify-between font-mono">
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
                  <div className="p-3 bg-background rounded-lg border border-border text-muted text-center">
                    No DBC signal definition found for CAN ID {selectedFrame.id}.
                  </div>
                )}
              </>
            )}

            {/* TAB 2: SavvyLens Signal Type Heuristic Analysis */}
            {inspectorTab === 'signal_types' && signalAnalysis && (
              <div className="space-y-4">
                <div className="bg-background p-3 rounded-lg border border-border space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground flex items-center space-x-1.5">
                      <BrainCircuit className="w-4 h-4 text-accent" />
                      <span>Inferred Signal Archetypes</span>
                    </span>
                    <span className="text-xs text-muted font-mono">
                      {signalAnalysis.sampleCount} frames analyzed
                    </span>
                  </div>
                  <p className="text-xs text-muted">
                    SavvyLens evaluates transition monotonicity, bit distributions, and entropy to infer ECU signal types without DBC files.
                  </p>
                  <div className="flex items-center space-x-2 pt-1">
                    {signalAnalysis.hasAliveCounter && (
                      <Chip size="sm" variant="soft" color="success">
                        <Chip.Label className="font-semibold">✓ Alive Counter Found</Chip.Label>
                      </Chip>
                    )}
                    {signalAnalysis.hasChecksum && (
                      <Chip size="sm" variant="soft" color="accent">
                        <Chip.Label className="font-semibold">✓ CRC/Checksum Found</Chip.Label>
                      </Chip>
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
                        className="bg-background p-3 rounded-lg border border-border space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center space-x-2">
                            <span className="font-mono font-bold text-foreground text-xs bg-surface px-2 py-0.5 rounded border border-border">
                              Byte D{byteAnalysis.byteIndex + 1}
                            </span>
                            <span className="font-mono text-muted text-xs">
                              0x{currentByteVal.toString(16).toUpperCase().padStart(2, '0')}
                            </span>
                          </div>
                          <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${getSignalTypeBadge(byteAnalysis.inferredType)}`}>
                            {byteAnalysis.inferredType}
                          </span>
                        </div>

                        <p className="text-xs text-foreground/85 leading-relaxed">
                          {byteAnalysis.explanation}
                        </p>

                        <div className="flex items-center justify-between text-xs text-muted pt-1 border-t border-separator font-mono">
                          <span>Confidence: <strong className="text-success">{byteAnalysis.confidence}%</strong></span>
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
                <div className="bg-background p-3 rounded-lg border border-border space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground flex items-center space-x-1.5">
                      <GitMerge className="w-4 h-4 text-accent" />
                      <span>Surrounding Correlated Messages</span>
                    </span>
                    <span className="text-xs text-muted font-mono">
                      @ +{selectedFrame.timestamp.toFixed(3)}s
                    </span>
                  </div>
                  <p className="text-xs text-muted">
                    Much like SavvyLens Bookmarks, this scans traffic in a temporal window around this frame to uncover synchronous causes and effects.
                  </p>

                  {/* Window Size Selector */}
                  <div className="flex items-center space-x-1 pt-1 overflow-x-auto pb-0.5">
                    <span className="text-xs text-muted mr-1 whitespace-nowrap">Window:</span>
                    {[100, 250, 500, 1000, 2500, 5000].map(ms => (
                      <Button
                        key={ms}
                        size="sm"
                        variant="ghost"
                        onPress={() => setCorrelationWindowMs(ms)}
                        className={`h-6 min-h-0 min-w-[50px] flex-1 basis-0 rounded border px-1.5 font-mono text-xs font-medium ${
                          correlationWindowMs === ms
                            ? 'border-accent bg-accent text-accent-foreground hover:bg-accent-hover'
                            : 'border-border bg-surface text-muted hover:text-foreground'
                        }`}
                      >
                        ±{ms >= 1000 ? `${ms / 1000}s` : `${ms}ms`}
                      </Button>
                    ))}
                  </div>
                </div>

                {/* List of Correlated Messages */}
                {correlatedEvents.length === 0 ? (
                  <div className="text-center py-8 px-4 text-muted bg-background/80 rounded-lg border border-border space-y-3">
                    <div className="w-8 h-8 rounded-full bg-surface border border-border flex items-center justify-center mx-auto text-muted/70">
                      <GitMerge className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-medium text-foreground/85">No correlated messages found in ±{correlationWindowMs}ms window</p>
                      <p className="text-xs text-muted/70 mt-1">Try widening the temporal correlation window to scan broader traffic.</p>
                    </div>
                    <div className="flex items-center justify-center gap-2 pt-1">
                      <Button size="sm" variant="secondary" onPress={() => setCorrelationWindowMs(1000)} className="h-7 min-h-0 text-xs">
                        ±1000ms
                      </Button>
                      <Button size="sm" variant="secondary" onPress={() => setCorrelationWindowMs(2500)} className="h-7 min-h-0 text-xs">
                        ±2.5s
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onPress={() => setCorrelationWindowMs(5000)}
                        className="h-7 min-h-0 border border-accent/40 bg-accent-soft text-xs text-accent hover:bg-accent-soft-hover"
                      >
                        ±5.0s
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-[500px] overflow-y-auto pr-0.5">
                    {correlatedEvents.map(event => (
                      <div 
                        key={event.id}
                        className="bg-background p-3 rounded-lg border border-border hover:border-border-secondary transition space-y-2 shadow-xs"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center space-x-2">
                            <span className="font-mono font-bold text-accent text-xs">
                              {event.id}
                            </span>
                            <span className="text-foreground/85 text-xs font-medium">
                              {event.name || 'Unknown'}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Chip size="sm" variant="soft" color="accent">
                              <Chip.Label className="font-mono font-semibold">
                                {event.timeOffsetMs >= 0 ? `+${event.timeOffsetMs}ms` : `${event.timeOffsetMs}ms`}
                              </Chip.Label>
                            </Chip>

                            <Chip
                              size="sm"
                              variant="soft"
                              color={event.correlationStrength === 'High' ? 'success' : event.correlationStrength === 'Medium' ? 'accent' : 'default'}
                            >
                              <Chip.Label className="font-semibold">{event.correlationStrength}</Chip.Label>
                            </Chip>
                          </div>
                        </div>

                        <p className="text-xs text-foreground/85">
                          {event.reason}
                        </p>

                        <div className="flex items-center justify-between pt-1 border-t border-separator">
                          <span className="text-xs text-muted font-mono">
                            Payload: {event.sampleData.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}
                          </span>

                          <div className="flex items-center gap-1.5">
                            <span title="Inspect this correlated frame" className="inline-flex">
                              <Button
                                size="sm"
                                variant="secondary"
                                onPress={() => {
                                  const match = frames.find(f => f.id.toLowerCase() === event.id.toLowerCase());
                                  if (match) handleSelectFrame(match);
                                }}
                                className="h-6 min-h-0 px-2 text-xs font-medium"
                              >
                                Inspect Frame
                              </Button>
                            </span>
                            <span title="Filter Live Sniffer to this correlated CAN ID" className="inline-flex">
                              <Button
                                size="sm"
                                variant="ghost"
                                onPress={() => setSearchTerm(event.id)}
                                className="h-6 min-h-0 gap-1 px-2 text-xs font-medium"
                              >
                                <Filter className="size-3" />
                                <span>Filter ID</span>
                              </Button>
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Bookmark Action */}
                {onBookmarkFromFrame && (
                  <Button
                    fullWidth
                    size="sm"
                    variant="primary"
                    onPress={() => onBookmarkFromFrame(selectedFrame, correlatedEvents.map(e => e.id))}
                    className="gap-2 font-medium"
                  >
                    <BookmarkIcon className="size-3.5" />
                    <span>Bookmark Event @ +{selectedFrame.timestamp.toFixed(2)}s ({correlatedEvents.length} Correlated IDs)</span>
                  </Button>
                )}
              </div>
            )}

            {/* Bottom Send Action */}
            <Button
              fullWidth
              size="sm"
              variant="secondary"
              onPress={() => onSendCustomFrame(selectedFrame.id, selectedFrame.data, {
                bus: selectedFrame.bus,
                isFd: selectedFrame.isFd || selectedFrame.data.length > 8,
                brs: selectedFrame.brs,
                esi: selectedFrame.esi,
              })}
              className="font-medium"
            >
              Resend {selectedFrame.isFd || selectedFrame.data.length > 8 ? 'CAN FD ' : ''}Frame ({selectedFrame.id}) on can{selectedFrame.bus}
            </Button>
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
