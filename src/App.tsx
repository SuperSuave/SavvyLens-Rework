import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Header } from './components/Header';
import { NavigationRail } from './components/NavigationRail';
import { LiveSnifferView } from './components/LiveSnifferView';
import { DBCManagerView } from './components/DBCManagerView';
import { GraphingView } from './components/GraphingView';
import { SenderView } from './components/SenderView';
import { ScriptingView } from './components/ScriptingView';
import { UDSScannerView } from './components/UDSScannerView';
import { ISOTPDecoderView } from './components/ISOTPDecoderView';
import { PlaybackView } from './components/PlaybackView';
import { FuzzingView } from './components/FuzzingView';
import { BisectorView } from './components/BisectorView';
import { FileComparatorView } from './components/FileComparatorView';
import { BookmarkManagerView, AutoArmConfig } from './components/BookmarkManagerView';
import { CanBridgeView } from './components/CanBridgeView';
import { ConnectionsView } from './components/ConnectionsView';
import { ImportModal } from './components/ImportModal';
import { MobileCompanionView } from './components/MobileCompanionView';
import { PlaybackStatusBar } from './components/PlaybackStatusBar';
import { LiveHardwareStreamer } from './utils/liveCapture';
import { lengthToDlc, snapToValidCanFdLength } from './utils/canFd';
import { INITIAL_CONNECTIONS, INITIAL_DBC_MESSAGES, generateInitialCANFrames } from './data/mockData';
import {
  buildGlobalBusMap,
  evaluateBridgeRules,
  getConnectionBuses,
  makeBusIdKey,
  mapRxLocalBusToGlobal,
  resolveTxBusRoute,
} from './utils/busManager';
import { BridgeRule, CANFrame, ConnectionConfig, DBCMessage, ScriptItem, Bookmark, CANMessageTrigger } from './types';

const INITIAL_CAN_TRIGGERS: CANMessageTrigger[] = [];

const INITIAL_BRIDGE_RULES: BridgeRule[] = [
  {
    id: 'rule-default-01',
    sourceBus: 0,
    destBus: 1,
    idFilter: '0x156',
    action: 'Forward',
    bidirectional: false,
    enabled: false,
    forwardedCount: 0,
  },
];

export default function App() {
  const [activeTab, setActiveTab] = useState('sniffer');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [frames, setFrames] = useState<CANFrame[]>(() => generateInitialCANFrames());
  const [connections, setConnections] = useState<ConnectionConfig[]>(INITIAL_CONNECTIONS);
  const [dbcMessages, setDbcMessages] = useState<DBCMessage[]>(INITIAL_DBC_MESSAGES);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [canTriggers, setCanTriggers] = useState<CANMessageTrigger[]>(INITIAL_CAN_TRIGGERS);
  const [bridgeRules, setBridgeRules] = useState<BridgeRule[]>(INITIAL_BRIDGE_RULES);
  const [snifferFilterTerm, setSnifferFilterTerm] = useState('');
  const [snifferUniqueIdCount, setSnifferUniqueIdCount] = useState<number | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);

  const globalBuses = useMemo(() => buildGlobalBusMap(connections), [connections]);
  const connectionsRef = useRef(connections);
  connectionsRef.current = connections;
  const bridgeRulesRef = useRef(bridgeRules);
  bridgeRulesRef.current = bridgeRules;
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Trace Playback Engine State (Read-only replay through recorded buffer - NO re-recording)
  const [isPlaybackActive, setIsPlaybackActive] = useState(false);
  const [playbackTime, setPlaybackTime] = useState<number>(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [selectedPlaybackFrame, setSelectedPlaybackFrame] = useState<CANFrame | null>(null);

  // SavvyLens Auto-Arm Configuration
  const [autoArm, setAutoArm] = useState<AutoArmConfig>({
    enabled: false,
    autoDisableOnTrigger: true,
    deltaWindowMs: 500,
    triggerCondition: 'any_new_id'
  });

  // High-performance Buffer Limit & Message Rate tracking for Windows/Heavy captures
  const [bufferLimit, setBufferLimit] = useState<number>(50000);
  const [messageRate, setMessageRate] = useState<number>(0);
  const frameCountWindowRef = useRef<{ count: number; lastTime: number }>({ count: 0, lastTime: Date.now() });

  // O(1) Last Frame Lookup Map keyed by composite (bus, CAN ID)
  const lastFrameByIdRef = useRef<Map<string, CANFrame>>(new Map());

  // Populate O(1) map from initial frames
  useEffect(() => {
    frames.forEach(f => {
      lastFrameByIdRef.current.set(makeBusIdKey(f.bus, f.id), f);
    });
  }, []);

  // Periodic Message Rate calculation (1Hz update)
  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      const elapsedSec = (now - frameCountWindowRef.current.lastTime) / 1000;
      if (elapsedSec >= 0.8) {
        const rate = Math.round(frameCountWindowRef.current.count / elapsedSec);
        setMessageRate(rate);
        frameCountWindowRef.current = { count: 0, lastTime: now };
      }
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const framesRef = useRef(frames);
  framesRef.current = frames;

  // Live capture frame batching: hardware can deliver thousands of frames per second.
  // Queue them and flush to React state at ~10Hz so rendering stays responsive on long captures.
  const pendingLiveFramesRef = useRef<CANFrame[]>([]);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bufferLimitRef = useRef(bufferLimit);
  bufferLimitRef.current = bufferLimit;

  const flushPendingLiveFrames = useCallback(() => {
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const incoming = pendingLiveFramesRef.current;
    if (incoming.length === 0) return;
    pendingLiveFramesRef.current = [];

    const limit = bufferLimitRef.current;
    setFrames(prev => {
      const combined = prev.length === 0 ? incoming : prev.concat(incoming);
      if (limit > 0 && combined.length > limit) {
        // Trim in chunks so a full-buffer copy does not happen on every flush
        const overflow = combined.length - limit;
        const trimCount = Math.min(combined.length, Math.max(overflow, Math.floor(limit * 0.1)));
        return combined.slice(trimCount);
      }
      return combined;
    });
  }, []);

  const scheduleLiveFrameFlush = useCallback(() => {
    if (flushTimerRef.current !== null) return;
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null;
      flushPendingLiveFrames();
    }, 100);
  }, [flushPendingLiveFrames]);

  const filteredFramesRef = useRef<CANFrame[]>(frames);
  const [filteredFrameCount, setFilteredFrameCount] = useState<number>(frames.length);

  const handleFilteredFramesChange = useCallback((nextFiltered: CANFrame[]) => {
    filteredFramesRef.current = nextFiltered;
    setFilteredFrameCount(nextFiltered.length);
  }, []);

  const autoArmRef = useRef(autoArm);
  autoArmRef.current = autoArm;

  const canTriggersRef = useRef(canTriggers);
  canTriggersRef.current = canTriggers;

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 2500);
  };

  const handleClearFrames = () => {
    pendingLiveFramesRef.current = [];
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    lastFrameByIdRef.current.clear();
    setFrames([]);
    showToast('SavvyLens: Frame buffer cleared');
  };

  // SavvyLens Bookmark Creation & Temporal Delta-Window Correlation Engine
  const handleCreateBookmark = useCallback((
    title?: string, 
    description?: string, 
    triggerMode: 'Manual' | 'Shortcut' | 'Auto-Armed' | 'CAN-Triggered' = 'Manual',
    extraData?: Partial<Bookmark>
  ): Bookmark => {
    const currentFrames = framesRef.current;
    const currentTs = currentFrames.length > 0 ? currentFrames[currentFrames.length - 1].timestamp : 0;
    const currentArm = autoArmRef.current;
    const deltaSec = (currentArm.deltaWindowMs || 500) / 1000;
    const windowStart = Math.max(0, currentTs - deltaSec);
    const windowEnd = currentTs + deltaSec;

    // Isolate traffic within delta window
    const windowFrames = currentFrames.filter(f => f.timestamp >= windowStart && f.timestamp <= windowEnd);
    const windowIds = Array.from(new Set(windowFrames.map(f => f.id)));

    // Historical IDs seen before this window
    const historicalIds = new Set(currentFrames.filter(f => f.timestamp < windowStart).map(f => f.id));

    // Discover novel/new CAN IDs recorded at the same time as this bookmark
    const newIdsDetected = windowIds.filter(id => !historicalIds.has(id));
    const changedIdsDetected = Array.from(new Set(
      windowFrames.filter(f => f.changedBytes?.some(b => b)).map(f => f.id)
    ));

    const newBm: Bookmark = {
      id: 'bm-' + Date.now(),
      timestamp: Number(currentTs.toFixed(3)),
      title: title || `Bookmark @ +${currentTs.toFixed(2)}s`,
      description: description || (
        newIdsDetected.length > 0 
          ? `Recorded ${newIdsDetected.length} new CAN ID(s) during event window [${newIdsDetected.join(', ')}]` 
          : 'Timeline bookmark dropped during testing'
      ),
      newIdsDetected,
      changedIdsDetected,
      deltaWindowMs: currentArm.deltaWindowMs,
      triggerMode,
      ...extraData
    };

    setBookmarks(prev => [newBm, ...prev]);

    // Auto-disable detector if armed
    if (triggerMode === 'Auto-Armed' && currentArm.enabled && currentArm.autoDisableOnTrigger) {
      setAutoArm(prev => ({ ...prev, enabled: false }));
      showToast(`SavvyLens: Auto-Arm triggered and auto-disabled. Recorded ${newIdsDetected.length} new ID(s).`);
    } else if (triggerMode === 'CAN-Triggered') {
      showToast(`SavvyLens: CAN Trigger fired: ${extraData?.matchedTriggerName || title} (${extraData?.matchedByteLabel || ''})`);
    } else {
      showToast(`SavvyLens: Bookmark recorded (+${currentTs.toFixed(2)}s)`);
    }

    return newBm;
  }, []);

  // CAN Message Trigger Evaluator (e.g. Steering wheel button, pedal switches)
  const evaluateFrameForTriggers = useCallback((frame: CANFrame) => {
    const triggers = canTriggersRef.current;
    if (!triggers || triggers.length === 0) return;

    const now = Date.now();
    const normalizedFrameId = frame.id.toLowerCase().replace('0x', '');

    triggers.forEach(trigger => {
      if (!trigger.enabled) return;

      const normalizedTriggerId = trigger.canId.toLowerCase().replace('0x', '');
      if (normalizedFrameId !== normalizedTriggerId) return;

      // Cooldown check
      if (trigger.lastTriggeredTimestamp && (now - trigger.lastTriggeredTimestamp < (trigger.cooldownMs || 500))) {
        return;
      }

      let isMatch = false;
      let byteLabel = 'Any Byte';
      const targetB = trigger.targetByte; // 1 to 64 (D1 to D64), or 0 for Any

      if (targetB === 0 || trigger.condition === 'any_message') {
        isMatch = true;
        byteLabel = `Any frame on ${frame.id}`;
      } else if (targetB >= 1 && targetB <= 64) {
        const bIdx = targetB - 1;
        if (bIdx < frame.data.length) {
          const actualByte = frame.data[bIdx];
          const expectedByte = parseInt(trigger.expectedHex.replace(/^0x/i, ''), 16) || 0;
          const mask = trigger.maskHex ? (parseInt(trigger.maskHex.replace(/^0x/i, ''), 16) || 0xFF) : 0xFF;

          byteLabel = `Byte D${targetB}`;

          if (trigger.condition === 'equals') {
            isMatch = (actualByte & mask) === (expectedByte & mask);
            byteLabel += ` == 0x${expectedByte.toString(16).toUpperCase().padStart(2, '0')}`;
          } else if (trigger.condition === 'mask_set') {
            isMatch = (actualByte & mask) !== 0;
            byteLabel += ` & 0x${mask.toString(16).toUpperCase().padStart(2, '0')} != 0`;
          } else if (trigger.condition === 'changed') {
            isMatch = !!frame.changedBytes?.[bIdx];
            byteLabel += ` changed`;
          }
        }
      }

      if (isMatch) {
        trigger.lastTriggeredTimestamp = now;
        if (trigger.autoDisableOnTrigger) {
          setCanTriggers(prev => prev.map(t => t.id === trigger.id ? { ...t, enabled: false } : t));
        }

        const payloadStr = frame.data.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');

        handleCreateBookmark(
          trigger.name,
          `Mapped CAN trigger matched on ${frame.id} (${byteLabel}). Payload: [${payloadStr}]`,
          'CAN-Triggered',
          {
            matchedTriggerName: trigger.name,
            matchedCanId: frame.id,
            matchedByteLabel: byteLabel,
            matchedPayload: payloadStr
          }
        );
      }
    });
  }, [handleCreateBookmark]);

  const evaluateFrameForTriggersRef = useRef(evaluateFrameForTriggers);
  evaluateFrameForTriggersRef.current = evaluateFrameForTriggers;

  // Simulate receiving a mapped CAN / CAN FD trigger frame (supports D1-D64)
  const handleSimulateCanTrigger = (trigger: CANMessageTrigger) => {
    const currentFrames = framesRef.current;
    const lastTs = currentFrames.length > 0 ? currentFrames[currentFrames.length - 1].timestamp : 120.0;
    const newTs = Number((lastTs + 0.05).toFixed(3));

    const requiredLen = trigger.targetByte > 8 ? snapToValidCanFdLength(trigger.targetByte) : 8;
    const isFd = requiredLen > 8;
    const data = new Array<number>(requiredLen).fill(0);
    const expectedByte = parseInt(trigger.expectedHex.replace(/^0x/i, ''), 16) || 0x24;

    if (trigger.targetByte >= 1 && trigger.targetByte <= 64) {
      data[trigger.targetByte - 1] = expectedByte;
    } else {
      data[0] = expectedByte;
    }

    const lastMatch = lastFrameByIdRef.current.get(makeBusIdKey(0, trigger.canId));
    const changedBytes = data.map((b, i) => !lastMatch || lastMatch.data[i] !== b);
    const changedBits = data.map((b, i) => lastMatch ? (((lastMatch.data[i] ?? 0) ^ b) & 0xFF) : 0);

    const simFrame: CANFrame = {
      id: trigger.canId,
      decimalId: parseInt(trigger.canId.replace(/^0x/i, ''), 16) || 342,
      name: trigger.name,
      timestamp: newTs,
      bus: 0,
      dlc: data.length,
      rawDlc: lengthToDlc(data.length),
      isFd,
      brs: isFd,
      esi: false,
      data,
      ascii: data.map(b => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join(''),
      count: lastMatch ? lastMatch.count + 1 : 1,
      direction: 'RX',
      changedBytes,
      changedBits,
      prevData: lastMatch ? lastMatch.data : undefined,
      isNewId: !lastMatch
    };

    lastFrameByIdRef.current.set(makeBusIdKey(simFrame.bus, simFrame.id), simFrame);
    frameCountWindowRef.current.count += 1;

    setFrames(prev => {
      const next = [...prev, simFrame];
      return bufferLimit > 0 && next.length > bufferLimit ? next.slice(next.length - bufferLimit) : next;
    });

    evaluateFrameForTriggers(simFrame);
    showToast(`SavvyLens: Transmitted simulated ${isFd ? 'CAN FD ' : ''}trigger frame for ${trigger.name}`);
  };

  // Global Keyboard Shortcut [B] Listener for SavvyLens Instant Bookmarks
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't trigger if user is actively typing in a form input or textarea
      const target = e.target as HTMLElement;
      if (
        target && (
          target.tagName === 'INPUT' || 
          target.tagName === 'TEXTAREA' || 
          target.isContentEditable
        )
      ) {
        return;
      }

      // Key 'B' or 'b' drops a SavvyLens bookmark
      if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        handleCreateBookmark(undefined, undefined, 'Shortcut');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleCreateBookmark]);

  // Read-only Playback Engine Loop (Advances timeline without appending or recording frames)
  useEffect(() => {
    if (isCapturing || !isPlaybackActive || frames.length === 0) return;

    const maxTime = frames[frames.length - 1]?.timestamp || 0;
    let lastTime = performance.now();
    let animId: number;

    const tick = (now: number) => {
      const dt = (now - lastTime) / 1000;
      lastTime = now;

      setPlaybackTime(prev => {
        const next = prev + dt * playbackSpeed;
        if (next >= maxTime) {
          setIsPlaybackActive(false);
          return maxTime;
        }
        return next;
      });

      animId = requestAnimationFrame(tick);
    };

    animId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animId);
  }, [isCapturing, isPlaybackActive, playbackSpeed, frames]);

  // Sync selectedPlaybackFrame to current playbackTime cursor
  useEffect(() => {
    if (isCapturing || frames.length === 0) return;

    let low = 0;
    let high = frames.length - 1;
    let bestIdx = 0;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      if (frames[mid].timestamp <= playbackTime) {
        bestIdx = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    const target = frames[bestIdx];
    if (!selectedPlaybackFrame || selectedPlaybackFrame.timestamp !== target.timestamp || selectedPlaybackFrame.id !== target.id) {
      setSelectedPlaybackFrame(target);
    }
  }, [playbackTime, isCapturing, frames, selectedPlaybackFrame]);

  // Step Frame forward or backward in recorded history
  const handleStepPlaybackFrame = (dir: 'forward' | 'backward') => {
    if (isCapturing || frames.length === 0) return;
    setIsPlaybackActive(false);

    const currIdx = selectedPlaybackFrame 
      ? frames.findIndex(f => f.id === selectedPlaybackFrame.id && Math.abs(f.timestamp - selectedPlaybackFrame.timestamp) < 0.0001)
      : 0;

    const nextIdx = dir === 'forward'
      ? Math.min(frames.length - 1, (currIdx >= 0 ? currIdx + 1 : 0))
      : Math.max(0, (currIdx >= 0 ? currIdx - 1 : 0));

    const target = frames[nextIdx];
    if (target) {
      setPlaybackTime(target.timestamp);
      setSelectedPlaybackFrame(target);
    }
  };

  const handleJumpToPlaybackStart = () => {
    if (isCapturing || frames.length === 0) return;
    setIsPlaybackActive(false);
    if (frames.length > 0) {
      setPlaybackTime(frames[0].timestamp);
      setSelectedPlaybackFrame(frames[0]);
    }
  };

  const handleJumpToPlaybackEnd = () => {
    if (isCapturing || frames.length === 0) return;
    setIsPlaybackActive(false);
    if (frames.length > 0) {
      setPlaybackTime(frames[frames.length - 1].timestamp);
      setSelectedPlaybackFrame(frames[frames.length - 1]);
    }
  };

  const activeStreamersRef = useRef<Map<string, LiveHardwareStreamer>>(new Map());

  // Non-recursive bridge router: forwards matching RX/TX frames across global buses
  const forwardFrameThroughBridge = useCallback((sourceFrame: CANFrame) => {
    const targets = evaluateBridgeRules(sourceFrame, bridgeRulesRef.current);
    if (targets.length === 0) return;

    const currentConns = connectionsRef.current;
    const forwardedCounts = new Map<string, number>();
    const bridgedFrames: CANFrame[] = [];

    for (const target of targets) {
      const route = resolveTxBusRoute(currentConns, target.destBus, sourceFrame.isFd || sourceFrame.data.length > 8);
      if (route && !route.channel.enabled) continue;

      const destKey = makeBusIdKey(target.destBus, sourceFrame.id);
      const lastDestMatch = lastFrameByIdRef.current.get(destKey);
      const bridgedFrame: CANFrame = {
        ...sourceFrame,
        bus: target.destBus,
        direction: 'TX',
        name: sourceFrame.name
          ? `${sourceFrame.name} [Bridge]`
          : `Bridged_can${sourceFrame.bus}→can${target.destBus}`,
        timestamp: Number((sourceFrame.timestamp + 0.001).toFixed(4)),
        count: lastDestMatch ? lastDestMatch.count + 1 : 1,
        prevData: lastDestMatch ? lastDestMatch.data : undefined,
        changedBytes: sourceFrame.data.map((b, i) => !lastDestMatch || lastDestMatch.data[i] !== b),
        changedBits: sourceFrame.data.map((b, i) => lastDestMatch ? (((lastDestMatch.data[i] ?? 0) ^ b) & 0xFF) : 0),
        isNewId: !lastDestMatch,
      };

      lastFrameByIdRef.current.set(destKey, bridgedFrame);
      frameCountWindowRef.current.count += 1;
      bridgedFrames.push(bridgedFrame);
      forwardedCounts.set(target.ruleId, (forwardedCounts.get(target.ruleId) || 0) + 1);

      if (route) {
        const destStreamer = activeStreamersRef.current.get(route.connection.id);
        if (destStreamer) {
          void destStreamer.sendFrame({
            id: sourceFrame.decimalId,
            bus: route.localBusIndex,
            data: sourceFrame.data,
            isExtended: sourceFrame.decimalId > 0x7ff,
            isFd: Boolean(sourceFrame.isFd || sourceFrame.data.length > 8),
            brs: Boolean(sourceFrame.brs),
            esi: Boolean(sourceFrame.esi),
          });
        }
      }
    }

    if (bridgedFrames.length > 0) {
      for (let i = 0; i < bridgedFrames.length; i++) {
        pendingLiveFramesRef.current.push(bridgedFrames[i]);
      }
      scheduleLiveFrameFlush();
      setBridgeRules(prev =>
        prev.map(rule => {
          const inc = forwardedCounts.get(rule.id);
          return inc ? { ...rule, forwardedCount: (rule.forwardedCount || 0) + inc } : rule;
        })
      );
    }
  }, [bufferLimit, scheduleLiveFrameFlush]);

  const forwardFrameThroughBridgeRef = useRef(forwardFrameThroughBridge);
  forwardFrameThroughBridgeRef.current = forwardFrameThroughBridge;

  // Live multi-interface hardware streaming when isCapturing is active
  useEffect(() => {
    const streamers = activeStreamersRef.current;

    if (!isCapturing) {
      flushPendingLiveFrames();
      streamers.forEach(s => s.stop());
      streamers.clear();
      return;
    }

    const connectedConns = connections.filter(c => c.status === 'Connected');
    if (connectedConns.length === 0) {
      streamers.forEach(s => s.stop());
      streamers.clear();
      setIsCapturing(false);
      showToast('SavvyLens: Cannot start capture. No active hardware connection.');
      return;
    }

    const activeIds = new Set(connectedConns.map(c => c.id));
    for (const [connId, streamer] of streamers.entries()) {
      if (!activeIds.has(connId)) {
        streamer.stop();
        streamers.delete(connId);
      }
    }

    for (const conn of connectedConns) {
      if (streamers.has(conn.id)) continue;
      const streamer = new LiveHardwareStreamer(
        conn,
        (newFrame) => {
          const latestConns = connectionsRef.current;
          const latestConn = latestConns.find(c => c.id === conn.id) || conn;
          const localChannels = getConnectionBuses(latestConn);
          const channel = localChannels.find(ch => ch.localBusIndex === newFrame.bus);
          if (channel && !channel.enabled) return;

          const globalBus = mapRxLocalBusToGlobal(latestConns, conn.id, newFrame.bus);
          const lookupKey = makeBusIdKey(globalBus, newFrame.id);
          const lastMatch = lastFrameByIdRef.current.get(lookupKey);
          const changedBytes = newFrame.data.map((b, i) => !lastMatch || lastMatch.data[i] !== b);
          const changedBits = newFrame.data.map((b, i) => lastMatch ? ((lastMatch.data[i] ^ b) & 0xFF) : 0);

          const enhancedFrame: CANFrame = {
            ...newFrame,
            bus: globalBus,
            count: lastMatch ? lastMatch.count + 1 : 1,
            changedBytes,
            changedBits,
            prevData: lastMatch ? lastMatch.data : undefined,
            isNewId: !lastMatch
          };

          lastFrameByIdRef.current.set(lookupKey, enhancedFrame);
          frameCountWindowRef.current.count += 1;

          pendingLiveFramesRef.current.push(enhancedFrame);
          scheduleLiveFrameFlush();

          evaluateFrameForTriggersRef.current(enhancedFrame);
          forwardFrameThroughBridgeRef.current(enhancedFrame);
        },
        (msg) => {
          showToast(msg);
        }
      );

      streamers.set(conn.id, streamer);
      streamer.start();
    }

    return () => {
      // Stop streamers on unmount or when capture stops via dependency cleanup
    };
  }, [isCapturing, bufferLimit, connections, flushPendingLiveFrames, scheduleLiveFrameFlush]);

  // Ensure all streamers stop cleanly on component unmount
  useEffect(() => {
    const streamers = activeStreamersRef.current;
    return () => {
      if (flushTimerRef.current !== null) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      pendingLiveFramesRef.current = [];
      streamers.forEach(s => s.stop());
      streamers.clear();
    };
  }, []);

  // Handle Transmitting Classic CAN or CAN FD Frame with per-bus routing and SavvyLens Bit & Byte Change Tracking
  const handleSendCustomFrame = (
    id: string,
    data: number[],
    options?: { bus?: number; isFd?: boolean; brs?: boolean; esi?: boolean; intervalMs?: number }
  ) => {
    const cleanHex = id.trim().replace(/^0x/i, '');
    const decId = parseInt(cleanHex, 16) || 0;
    const normalizedId = '0x' + decId.toString(16).toUpperCase();
    const prevFrames = framesRef.current;

    const isFd = Boolean(options?.isFd || data.length > 8);
    const brs = Boolean(options?.brs);
    const esi = Boolean(options?.esi);
    const requestedBus = options?.bus ?? 0;

    const route = resolveTxBusRoute(connectionsRef.current, requestedBus, isFd);
    const effectiveBus = route ? route.globalBus : requestedBus;

    if (route?.fdMismatchWarning) {
      showToast(`SavvyLens Warning: ${route.fdMismatchWarning}`);
    }

    // O(1) Lookup of previous frame with identical (bus, ID)
    const busIdKey = makeBusIdKey(effectiveBus, normalizedId);
    const lastMatchingFrame = lastFrameByIdRef.current.get(busIdKey);

    const isNewId = !lastMatchingFrame;
    const changedBytes = data.map((byte, idx) => {
      if (!lastMatchingFrame || lastMatchingFrame.data[idx] === undefined) return false;
      return lastMatchingFrame.data[idx] !== byte;
    });

    // 8-bit XOR mask of toggled bits per byte (SavvyLens Bit Matrix engine)
    const changedBits = data.map((byte, idx) => {
      if (!lastMatchingFrame || lastMatchingFrame.data[idx] === undefined) return 0;
      return (lastMatchingFrame.data[idx] ^ byte) & 0xFF;
    });

    const newFrame: CANFrame = {
      id: normalizedId,
      decimalId: decId,
      name: isNewId ? (isFd ? 'TX_New_FD_Frame' : 'TX_New_Frame') : (isFd ? 'Manual_TX_FD_Frame' : 'Manual_TX_Frame'),
      timestamp: prevFrames.length > 0 ? prevFrames[prevFrames.length - 1].timestamp + 0.01 : 100.0,
      bus: effectiveBus,
      dlc: data.length,
      rawDlc: lengthToDlc(data.length),
      isFd,
      brs,
      esi,
      data,
      ascii: data.map(b => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join(''),
      count: lastMatchingFrame ? lastMatchingFrame.count + 1 : 1,
      direction: 'TX',
      changedBytes,
      changedBits,
      prevData: lastMatchingFrame ? lastMatchingFrame.data : undefined,
      isNewId
    };

    lastFrameByIdRef.current.set(busIdKey, newFrame);
    frameCountWindowRef.current.count += 1;

    setFrames(prev => {
      const next = [...prev, newFrame];
      return bufferLimit > 0 && next.length > bufferLimit ? next.slice(next.length - bufferLimit) : next;
    });

    if (route) {
      const targetStreamer = activeStreamersRef.current.get(route.connection.id);
      if (targetStreamer) {
        void targetStreamer.sendFrame({
          id: decId,
          bus: route.localBusIndex,
          data,
          isExtended: decId > 0x7ff,
          isFd,
          brs,
          esi,
        });
      }
    }

    evaluateFrameForTriggers(newFrame);
    forwardFrameThroughBridge(newFrame);

    // Check SavvyLens Auto-Arm Trigger conditions
    if (autoArmRef.current.enabled) {
      const condition = autoArmRef.current.triggerCondition;
      const hasByteChange = changedBytes.some(Boolean);
      if ((condition === 'any_new_id' && isNewId) || (condition === 'payload_change' && hasByteChange)) {
        setTimeout(() => {
          handleCreateBookmark(
            `Auto-Armed Event: ${normalizedId} Triggered`,
            `Auto-detector fired on ${isNewId ? 'novel CAN ID' : 'payload byte change'}`,
            'Auto-Armed'
          );
        }, 10);
      }
    }
  };

  // Inject a simulated RX frame on a chosen global bus to test CAN Bridge routing rules
  const handleInjectBridgeTestFrame = useCallback((bus: number, idHex: string) => {
    const cleanHex = idHex.trim().replace(/^0x/i, '');
    const decId = parseInt(cleanHex, 16);
    if (Number.isNaN(decId)) return;
    const normalizedId = '0x' + decId.toString(16).toUpperCase();
    const data = [0xCA, 0xFE, 0x01, 0x02, 0x03, 0x04, 0x05, bus & 0xFF];
    const prevFrames = framesRef.current;
    const busIdKey = makeBusIdKey(bus, normalizedId);
    const lastMatch = lastFrameByIdRef.current.get(busIdKey);

    const testFrame: CANFrame = {
      id: normalizedId,
      decimalId: decId,
      name: `Bridge_Test_can${bus}`,
      timestamp: prevFrames.length > 0 ? prevFrames[prevFrames.length - 1].timestamp + 0.01 : 100.0,
      bus,
      dlc: data.length,
      rawDlc: lengthToDlc(data.length),
      isFd: false,
      brs: false,
      esi: false,
      data,
      ascii: data.map(b => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join(''),
      count: lastMatch ? lastMatch.count + 1 : 1,
      direction: 'RX',
      changedBytes: data.map((b, i) => !lastMatch || lastMatch.data[i] !== b),
      changedBits: data.map((b, i) => lastMatch ? (((lastMatch.data[i] ?? 0) ^ b) & 0xFF) : 0),
      prevData: lastMatch ? lastMatch.data : undefined,
      isNewId: !lastMatch,
    };

    lastFrameByIdRef.current.set(busIdKey, testFrame);
    frameCountWindowRef.current.count += 1;
    setFrames(prev => {
      const next = [...prev, testFrame];
      return bufferLimit > 0 && next.length > bufferLimit ? next.slice(next.length - bufferLimit) : next;
    });
    forwardFrameThroughBridgeRef.current(testFrame);
    showToast(`Injected test frame ${normalizedId} on can${bus}`);
  }, [bufferLimit]);

  const exportFramesToCsv = async (targetFrames: CANFrame[], scope: 'all' | 'filtered') => {
    if (targetFrames.length === 0) {
      showToast(scope === 'filtered' ? 'SavvyLens: No filtered frames to export' : 'SavvyLens: No frames to export');
      return;
    }

    const hasFdFrames = targetFrames.some(f => f.isFd || f.data.length > 8);
    const maxBytes = Math.min(64, Math.max(8, ...targetFrames.map(f => f.data.length)));
    const dataHeaders = Array.from({ length: maxBytes }, (_, i) => `D${i + 1}`);
    const baseHeaders = ['Time Stamp', 'ID', 'Extended', 'Dir', 'Bus', 'LEN'];
    if (hasFdFrames) {
      baseHeaders.push('FD', 'BRS');
    }
    const header = [...baseHeaders, ...dataHeaders].join(',');

    const rows = targetFrames.map(f => {
      const decId = f.decimalId || parseInt(f.id.replace(/^0x/i, ''), 16);
      const isExtended = decId > 0x7ff;
      const cleanId = f.id.replace(/^0x/i, '').toUpperCase();
      const dir = f.direction || 'RX';
      const bus = f.bus ?? 0;
      const dlc = f.data.length;

      const dataBytes: string[] = new Array(maxBytes);
      for (let i = 0; i < maxBytes; i++) {
        dataBytes[i] = i < f.data.length ? f.data[i].toString(16).toUpperCase().padStart(2, '0') : '';
      }

      const rowPrefix = [
        f.timestamp.toFixed(6),
        cleanId,
        isExtended ? 'true' : 'false',
        dir,
        bus,
        dlc,
      ];
      if (hasFdFrames) {
        rowPrefix.push(f.isFd || f.data.length > 8 ? 'true' : 'false', f.brs ? 'true' : 'false');
      }

      return [...rowPrefix, ...dataBytes].join(',');
    });

    const csvContent = [header, ...rows].join('\n');
    const fileName = `savvylens_${scope}_${Date.now()}.csv`;

    if (Capacitor.isNativePlatform()) {
      try {
        const result = await Filesystem.writeFile({
          path: fileName,
          data: csvContent,
          directory: Directory.Documents,
          encoding: 'utf8' as any,
        });
        await Share.share({
          title: `SavvyLens CAN Trace Log (${scope === 'filtered' ? 'Filtered' : 'All'})`,
          text: `Exported ${targetFrames.length.toLocaleString()} CAN frames in SavvyCAN format`,
          url: result.uri,
          dialogTitle: 'Share or Save CAN Log',
        });
        showToast(
          `SavvyLens: Exported ${targetFrames.length.toLocaleString()} ${scope === 'filtered' ? 'filtered ' : ''}frames`
        );
      } catch (err) {
        console.error('Filesystem / Share error:', err);
        showToast('Error exporting file on mobile device');
      }
    } else {
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', fileName);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      showToast(
        `SavvyLens: Exported ${targetFrames.length.toLocaleString()} ${scope === 'filtered' ? 'filtered ' : ''}CAN frames`
      );
    }
  };

  const handleExportLogs = () => exportFramesToCsv(frames, 'all');

  const handleExportFilteredLogs = (overrideFrames?: CANFrame[]) => {
    const target = overrideFrames ?? filteredFramesRef.current;
    return exportFramesToCsv(target, 'filtered');
  };

  const handleImportLogs = () => {
    setIsImportModalOpen(true);
  };

  const handleImportFrames = (newFrames: CANFrame[], replace: boolean) => {
    // Enrich imported frames with existing DBC message names if missing
    const dbcMap = new Map(dbcMessages.map(m => [m.hexId.toLowerCase(), m.name]));
    const enriched = newFrames.map(f => {
      if (!f.name) {
        const found = dbcMap.get(f.id.toLowerCase());
        if (found) return { ...f, name: found };
      }
      return f;
    });

    if (replace) {
      lastFrameByIdRef.current.clear();
      enriched.forEach(f => lastFrameByIdRef.current.set(makeBusIdKey(f.bus, f.id), f));
      setFrames(enriched);
      showToast(`SavvyLens: Loaded ${enriched.length.toLocaleString()} CAN frames (Buffer Replaced)`);
    } else {
      enriched.forEach(f => lastFrameByIdRef.current.set(makeBusIdKey(f.bus, f.id), f));
      setFrames(prev => {
        const next = [...prev, ...enriched];
        return bufferLimit > 0 && next.length > bufferLimit ? next.slice(next.length - bufferLimit) : next;
      });
      showToast(`SavvyLens: Appended ${enriched.length.toLocaleString()} CAN frames to feed`);
    }
  };

  const handleImportDbc = (importedDbc: DBCMessage[], replace: boolean) => {
    if (replace) {
      setDbcMessages(importedDbc);
      showToast(`SavvyLens: Loaded ${importedDbc.length} DBC message definitions`);
    } else {
      setDbcMessages(prev => {
        const incomingIds = new Set(importedDbc.map(m => m.hexId.toLowerCase()));
        return [...importedDbc, ...prev.filter(m => !incomingIds.has(m.hexId.toLowerCase()))];
      });
      showToast(`SavvyLens: Merged ${importedDbc.length} DBC definitions`);
    }

    // Auto-update active frames with matching DBC names
    const dbcMap = new Map(importedDbc.map(m => [m.hexId.toLowerCase(), m.name]));
    setFrames(prev => prev.map(f => {
      const matchName = dbcMap.get(f.id.toLowerCase());
      return matchName ? { ...f, name: matchName } : f;
    }));
  };

  const handleRunScript = (script: ScriptItem) => {
    setTimeout(() => {
      handleSendCustomFrame("0x123", [0xDE, 0xAD, 0xBE, 0xEF, 0x01, 0x02, 0x03, 0x04]);
    }, 500);
  };

  const handleConnectDevice = (newConn: ConnectionConfig) => {
    setConnections(prev => {
      const exists = prev.some(c => c.id === newConn.id || (newConn.ipAddress && c.ipAddress === newConn.ipAddress));
      if (exists) {
        return prev.map(c => {
          if (c.id === newConn.id || (newConn.ipAddress && c.ipAddress === newConn.ipAddress)) {
            return { ...c, ...newConn, status: 'Connected' as const };
          }
          return c;
        });
      }
      return [{ ...newConn, status: 'Connected' as const }, ...prev];
    });

    const busCount = getConnectionBuses(newConn).length;
    showToast(
      `Connected ${newConn.name} (${busCount} bus${busCount === 1 ? '' : 'es'}) — ${newConn.ipAddress ? `${newConn.ipAddress}:${newConn.tcpPort || 23}` : newConn.port}`
    );
  };

  const handleDisconnectDevice = (connectionId: string) => {
    const streamer = activeStreamersRef.current.get(connectionId);
    if (streamer) {
      streamer.stop();
      activeStreamersRef.current.delete(connectionId);
    }

    setConnections(prev => {
      const next = prev.map(c => c.id === connectionId ? { ...c, status: 'Disconnected' as const } : c);
      if (!next.some(c => c.status === 'Connected')) {
        setIsCapturing(false);
      }
      return next;
    });
    showToast('Hardware interface disconnected');
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-background font-sans text-foreground">
      {activeTab !== 'mobile-companion' && (
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isCapturing={isCapturing}
        setIsCapturing={setIsCapturing}
        onExportLogs={handleExportLogs}
        onExportFilteredLogs={() => handleExportFilteredLogs()}
        filteredFrameCount={filteredFrameCount}
        onImportLogs={handleImportLogs}
        onClearFrames={handleClearFrames}
        frameCount={frames.length}
        bufferLimit={bufferLimit}
        onBufferLimitChange={setBufferLimit}
        messageRate={messageRate}
        isSidebarCollapsed={isSidebarCollapsed}
        onToggleSidebar={() => setIsSidebarCollapsed(prev => !prev)}
      />
      )}

      {/* Floating Notification Toast */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-12 right-6 z-50 flex items-center gap-2 rounded-lg border border-accent/40 bg-overlay px-4 py-2.5 text-xs font-medium text-overlay-foreground shadow-overlay"
        >
          <span className="size-2 shrink-0 rounded-full bg-accent" />
          {toastMessage}
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        {activeTab !== 'mobile-companion' && (
          <NavigationRail
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            isCollapsed={isSidebarCollapsed}
          />
        )}

        <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
          {activeTab === 'mobile-companion' && (
            <MobileCompanionView
              frames={frames}
              connections={connections}
              bookmarks={bookmarks}
              dbcMessages={dbcMessages}
              canTriggers={canTriggers}
              isCapturing={isCapturing}
              setIsCapturing={setIsCapturing}
              handleClearFrames={handleClearFrames}
              handleConnectDevice={handleConnectDevice}
              handleSendCustomFrame={handleSendCustomFrame}
              handleCreateBookmark={handleCreateBookmark}
              showToast={showToast}
              setActiveTab={setActiveTab}
            />
          )}
          {activeTab === 'sniffer' && (
            <LiveSnifferView
              frames={frames}
              dbcMessages={dbcMessages}
              globalBuses={globalBuses}
              onSendCustomFrame={handleSendCustomFrame}
              onQuickBookmark={() => handleCreateBookmark(undefined, undefined, 'Shortcut')}
              onBookmarkFromFrame={(frame, correlatedIds) => {
                const newBm: Bookmark = {
                  id: 'bm-' + Date.now(),
                  timestamp: Number(frame.timestamp.toFixed(3)),
                  title: `Event on ${frame.id} (+${frame.timestamp.toFixed(2)}s)`,
                  description: `Correlated ${correlatedIds.length} nearby message(s) [${correlatedIds.slice(0, 5).join(', ')}]`,
                  newIdsDetected: correlatedIds,
                  deltaWindowMs: 500,
                  triggerMode: 'Manual'
                };
                setBookmarks(prev => [newBm, ...prev]);
                showToast(`SavvyLens: Event bookmark created from frame with ${correlatedIds.length} correlated IDs`);
              }}
              onAddCanTrigger={(trig) => {
                setCanTriggers(prev => [...prev, trig]);
                showToast(`SavvyLens: Mapped CAN trigger added for ${trig.name}`);
              }}
              initialSearchTerm={snifferFilterTerm}
              isCapturing={isCapturing}
              onToggleCapture={() => {
                setIsCapturing(prev => {
                  const next = !prev;
                  if (next) setIsPlaybackActive(false);
                  return next;
                });
              }}
              playbackFrame={selectedPlaybackFrame}
              isPlaybackActive={isPlaybackActive}
              playbackTime={playbackTime}
              onFilteredFramesChange={handleFilteredFramesChange}
              onUniqueIdCountChange={setSnifferUniqueIdCount}
              onNotify={showToast}
            />
          )}
          {activeTab === 'playback' && (
            <PlaybackView frames={frames} />
          )}
          {activeTab === 'dbc' && (
            <DBCManagerView
              dbcMessages={dbcMessages}
              setDbcMessages={setDbcMessages}
            />
          )}
          {activeTab === 'uds' && <UDSScannerView />}
          {activeTab === 'isotp' && <ISOTPDecoderView frames={frames} />}
          {activeTab === 'fuzzing' && <FuzzingView />}
          {activeTab === 'bisector' && <BisectorView />}
          {activeTab === 'comparator' && <FileComparatorView />}
          {activeTab === 'bookmarks' && (
            <BookmarkManagerView
              bookmarks={bookmarks}
              onAddBookmark={handleCreateBookmark}
              onDeleteBookmark={(id) => setBookmarks(bms => bms.filter(b => b.id !== id))}
              onClearBookmarks={() => setBookmarks([])}
              autoArm={autoArm}
              setAutoArm={setAutoArm}
              frames={frames}
              onSelectFilterId={(id) => {
                setSnifferFilterTerm(id);
                setActiveTab('sniffer');
              }}
              canTriggers={canTriggers}
              setCanTriggers={setCanTriggers}
              onSimulateCanTrigger={handleSimulateCanTrigger}
            />
          )}
          {activeTab === 'bridge' && (
            <CanBridgeView
              globalBuses={globalBuses}
              bridgeRules={bridgeRules}
              setBridgeRules={setBridgeRules}
              onInjectTestFrame={handleInjectBridgeTestFrame}
            />
          )}
          {activeTab === 'graphing' && (
            <GraphingView
              frames={frames}
              dbcMessages={dbcMessages}
            />
          )}
          {activeTab === 'sender' && (
            <SenderView
              globalBuses={globalBuses}
              onSendFrame={handleSendCustomFrame}
            />
          )}
          {activeTab === 'scripting' && (
            <ScriptingView
              onRunScript={handleRunScript}
            />
          )}
          {activeTab === 'connections' && (
            <ConnectionsView
              connections={connections}
              setConnections={setConnections}
              onConnectDevice={handleConnectDevice}
              onDisconnectDevice={handleDisconnectDevice}
              onNavigateToSniffer={() => setActiveTab('sniffer')}
              onSwitchToMobile={() => setActiveTab('mobile-companion')}
            />
          )}
        </main>
      </div>

      {activeTab !== 'mobile-companion' && (
      <PlaybackStatusBar
        connections={connections}
        globalBuses={globalBuses}
        onOpenDeviceDetector={() => setActiveTab('connections')}
        isCapturing={isCapturing}
        setIsCapturing={val => {
          setIsCapturing(val);
          if (val) setIsPlaybackActive(false);
        }}
        frameCount={frames.length}
        uniqueIdCount={activeTab === 'sniffer' ? snifferUniqueIdCount ?? undefined : undefined}
        frames={frames}
        playbackTime={playbackTime}
        setPlaybackTime={setPlaybackTime}
        isPlaybackActive={isPlaybackActive}
        setIsPlaybackActive={setIsPlaybackActive}
        playbackSpeed={playbackSpeed}
        setPlaybackSpeed={setPlaybackSpeed}
        onStepFrame={handleStepPlaybackFrame}
        onJumpToStart={handleJumpToPlaybackStart}
        onJumpToEnd={handleJumpToPlaybackEnd}
      />
      )}

      <ImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImportFrames={handleImportFrames}
        onImportDbc={handleImportDbc}
        activeFrameCount={frames.length}
      />
    </div>
  );
}
