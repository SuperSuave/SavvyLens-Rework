import React, { useState, useEffect, useCallback, useRef } from 'react';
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
import { ConnectionModal } from './components/ConnectionModal';
import { ImportModal } from './components/ImportModal';
import { MobileCompanionView } from './components/MobileCompanionView';
import { PlaybackStatusBar } from './components/PlaybackStatusBar';
import { LiveHardwareStreamer } from './utils/liveCapture';
import { lengthToDlc, snapToValidCanFdLength } from './utils/canFd';
import { INITIAL_CONNECTIONS, INITIAL_DBC_MESSAGES, generateInitialCANFrames } from './data/mockData';
import { CANFrame, ConnectionConfig, DBCMessage, ScriptItem, Bookmark, CANMessageTrigger } from './types';

const INITIAL_CAN_TRIGGERS: CANMessageTrigger[] = [];

export default function App() {
  const [activeTab, setActiveTab] = useState('sniffer');
  const [frames, setFrames] = useState<CANFrame[]>(() => generateInitialCANFrames());
  const [connections, setConnections] = useState<ConnectionConfig[]>(INITIAL_CONNECTIONS);
  const [dbcMessages, setDbcMessages] = useState<DBCMessage[]>(INITIAL_DBC_MESSAGES);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [canTriggers, setCanTriggers] = useState<CANMessageTrigger[]>(INITIAL_CAN_TRIGGERS);
  const [snifferFilterTerm, setSnifferFilterTerm] = useState('');
  const [snifferUniqueIdCount, setSnifferUniqueIdCount] = useState<number | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [isConnModalOpen, setIsConnModalOpen] = useState(false);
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

  // O(1) Last Frame Lookup Map by CAN ID (eliminates O(N) array clone and reverse search)
  const lastFrameByIdRef = useRef<Map<string, CANFrame>>(new Map());

  // Populate O(1) map from initial frames
  useEffect(() => {
    frames.forEach(f => {
      lastFrameByIdRef.current.set(f.id.toLowerCase(), f);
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

    const lastMatch = lastFrameByIdRef.current.get(trigger.canId.toLowerCase());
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

    lastFrameByIdRef.current.set(simFrame.id.toLowerCase(), simFrame);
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

  const activeStreamerRef = useRef<LiveHardwareStreamer | null>(null);

  // Live hardware streaming when isCapturing is active and device is connected
  useEffect(() => {
    if (!isCapturing) return;

    const connectedConn = connections.find(c => c.status === 'Connected');
    if (!connectedConn) {
      setIsCapturing(false);
      showToast('SavvyLens: Cannot start capture. No active hardware connection.');
      return;
    }

    const streamer = new LiveHardwareStreamer(
      connectedConn,
      (newFrame) => {
        const lastMatch = lastFrameByIdRef.current.get(newFrame.id.toLowerCase());
        const changedBytes = newFrame.data.map((b, i) => !lastMatch || lastMatch.data[i] !== b);
        const changedBits = newFrame.data.map((b, i) => lastMatch ? ((lastMatch.data[i] ^ b) & 0xFF) : 0);
        
        const enhancedFrame: CANFrame = {
          ...newFrame,
          count: lastMatch ? lastMatch.count + 1 : 1,
          changedBytes,
          changedBits,
          prevData: lastMatch ? lastMatch.data : undefined,
          isNewId: !lastMatch
        };

        lastFrameByIdRef.current.set(enhancedFrame.id.toLowerCase(), enhancedFrame);
        frameCountWindowRef.current.count += 1;

        setFrames(prev => {
          const next = [...prev, enhancedFrame];
          return bufferLimit > 0 && next.length > bufferLimit ? next.slice(next.length - bufferLimit) : next;
        });

        evaluateFrameForTriggersRef.current(enhancedFrame);
      },
      (msg) => {
        showToast(msg);
      }
    );

    activeStreamerRef.current = streamer;
    streamer.start();

    return () => {
      streamer.stop();
      if (activeStreamerRef.current === streamer) {
        activeStreamerRef.current = null;
      }
    };
  }, [isCapturing, bufferLimit, connections]);

  // Handle Transmitting Classic CAN or CAN FD Frame with SavvyLens Bit & Byte Change Tracking
  const handleSendCustomFrame = (
    id: string,
    data: number[],
    options?: { isFd?: boolean; brs?: boolean; esi?: boolean; intervalMs?: number }
  ) => {
    const cleanHex = id.trim().replace(/^0x/i, '');
    const decId = parseInt(cleanHex, 16) || 0;
    const normalizedId = '0x' + decId.toString(16).toUpperCase();
    const prevFrames = framesRef.current;

    const isFd = Boolean(options?.isFd || data.length > 8);
    const brs = Boolean(options?.brs);
    const esi = Boolean(options?.esi);

    // O(1) Lookup of previous frame with identical ID
    const lastMatchingFrame = lastFrameByIdRef.current.get(normalizedId.toLowerCase());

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
      bus: 0,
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

    lastFrameByIdRef.current.set(newFrame.id.toLowerCase(), newFrame);
    frameCountWindowRef.current.count += 1;

    setFrames(prev => {
      const next = [...prev, newFrame];
      return bufferLimit > 0 && next.length > bufferLimit ? next.slice(next.length - bufferLimit) : next;
    });
    if (activeStreamerRef.current) {
      void activeStreamerRef.current.sendFrame({
        id: decId,
        bus: 0,
        data,
        isExtended: decId > 0x7ff,
        isFd,
        brs,
        esi,
      });
    }
    evaluateFrameForTriggers(newFrame);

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
      enriched.forEach(f => lastFrameByIdRef.current.set(f.id.toLowerCase(), f));
      setFrames(enriched);
      showToast(`SavvyLens: Loaded ${enriched.length.toLocaleString()} CAN frames (Buffer Replaced)`);
    } else {
      enriched.forEach(f => lastFrameByIdRef.current.set(f.id.toLowerCase(), f));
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
          return { ...c, status: 'Disconnected' as const };
        });
      }
      return [newConn, ...prev.map(c => ({ ...c, status: 'Disconnected' as const }))];
    });

    setIsCapturing(true);
    showToast(`Connecting to ${newConn.name} (${newConn.ipAddress ? `${newConn.ipAddress}:${newConn.tcpPort || 23}` : newConn.port})...`);
  };

  const handleDisconnectDevice = (connectionId: string) => {
    setConnections(prev => prev.map(c => c.id === connectionId ? { ...c, status: 'Disconnected' as const } : c));
    setIsCapturing(false);
    showToast('Hardware interface disconnected');
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-background font-sans text-foreground">
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        connections={connections}
        isCapturing={isCapturing}
        setIsCapturing={setIsCapturing}
        onOpenConnections={() => setIsConnModalOpen(true)}
        onExportLogs={handleExportLogs}
        onExportFilteredLogs={() => handleExportFilteredLogs()}
        filteredFrameCount={filteredFrameCount}
        onImportLogs={handleImportLogs}
        onClearFrames={handleClearFrames}
        frameCount={frames.length}
        bufferLimit={bufferLimit}
        onBufferLimitChange={setBufferLimit}
        messageRate={messageRate}
      />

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
          <NavigationRail activeTab={activeTab} setActiveTab={setActiveTab} />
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
          {activeTab === 'bridge' && <CanBridgeView />}
          {activeTab === 'graphing' && (
            <GraphingView
              frames={frames}
              dbcMessages={dbcMessages}
            />
          )}
          {activeTab === 'sender' && (
            <SenderView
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

      <PlaybackStatusBar
        connections={connections}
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

      <ConnectionModal
        isOpen={isConnModalOpen}
        onClose={() => setIsConnModalOpen(false)}
        connections={connections}
        setConnections={setConnections}
        onConnectDevice={handleConnectDevice}
        onDisconnectDevice={handleDisconnectDevice}
      />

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
