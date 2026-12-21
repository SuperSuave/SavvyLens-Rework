import React, { useMemo, useState } from 'react';
import {
  Wifi, Radio, Bookmark as BookmarkIcon, Sliders, Play, Pause,
  Trash2, Send, Plus, Search, Eye, ArrowLeft
} from 'lucide-react';
import { Button, Card, Chip, Input, Label, TextField } from '@heroui/react';
import { CANFrame, ConnectionConfig, DBCMessage, Bookmark, CANMessageTrigger } from '../types';
import { getBusBadgeClass, makeBusIdKey } from '../utils/busManager';
import { analyzeFrameSignals, analyzeSurroundingCorrelations } from '../utils/signalAnalysis';
import { decodeDbcSignal, getSignalByteSpan } from '../utils/canFd';

const signalTypeBadgeClass = (type: string) => {
  switch (type) {
    case 'Rolling Counter':
      return 'bg-success/20 text-success border-success/40';
    case 'Checksum / CRC':
    case 'Analog / Continuous':
    case 'Bitfield / Discrete Flags':
      return 'bg-accent/20 text-accent border-accent/40';
    case 'State Machine / Enum':
      return 'bg-warning/20 text-warning border-warning/40';
    default:
      return 'bg-surface-secondary text-foreground/85 border-border';
  }
};

interface MobileCompanionViewProps {
  frames: CANFrame[];
  connections: ConnectionConfig[];
  bookmarks: Bookmark[];
  dbcMessages: DBCMessage[];
  canTriggers: CANMessageTrigger[];
  isCapturing: boolean;
  setIsCapturing: (val: boolean) => void;
  handleClearFrames: () => void;
  handleConnectDevice: (conn: ConnectionConfig) => void;
  handleSendCustomFrame: (id: string, data: number[]) => void;
  handleCreateBookmark: (title?: string, description?: string, mode?: any) => void;
  showToast: (msg: string) => void;
  setActiveTab: (tab: string) => void;
}

export function MobileCompanionView({
  frames,
  connections,
  bookmarks,
  dbcMessages,
  canTriggers,
  isCapturing,
  setIsCapturing,
  handleClearFrames,
  handleConnectDevice,
  handleSendCustomFrame,
  handleCreateBookmark,
  showToast,
  setActiveTab
}: MobileCompanionViewProps) {
  const [mobileTab, setMobileTab] = useState<'sniffer' | 'inspector' | 'bookmarks' | 'sender' | 'settings'>('sniffer');
  const [selectedFrame, setSelectedFrame] = useState<CANFrame | null>(null);
  const [snifferViewMode, setSnifferViewMode] = useState<'grouped' | 'stream'>('grouped');
  const [filterQuery, setFilterQuery] = useState('');
  const [inspectorTab, setInspectorTab] = useState<'payload' | 'matrix' | 'signals' | 'correlated'>('payload');
  const [correlationWindowMs, setCorrelationWindowMs] = useState(500);

  // Quick Sender State
  const [txId, setTxId] = useState('0x123');
  const [txBytes, setTxBytes] = useState('00 01 02 03 04 05 06 07');

  // Active Connection IP or Type
  const [ipInput, setIpInput] = useState('192.168.4.1');
  const [tcpPortInput, setTcpPortInput] = useState(23);

  // Grouped Frames calculation (per bus + CAN ID so dual-bus IDs stay separate)
  const groupedFramesMap = new Map<string, { frame: CANFrame; count: number; firstSeen: number }>();
  frames.forEach(f => {
    const key = makeBusIdKey(f.bus, f.id);
    if (!groupedFramesMap.has(key)) {
      groupedFramesMap.set(key, { frame: f, count: 1, firstSeen: f.timestamp });
    } else {
      const item = groupedFramesMap.get(key)!;
      item.count++;
      item.frame = f; // latest
    }
  });
  const groupedFrames = Array.from(groupedFramesMap.values());

  const filteredStream = frames.filter(f =>
    f.id.toLowerCase().includes(filterQuery.toLowerCase()) ||
    (f.name && f.name.toLowerCase().includes(filterQuery.toLowerCase())) ||
    f.data.some(b => b.toString(16).includes(filterQuery.toLowerCase()))
  ).slice(-100).reverse(); // Most recent 100

  const filteredGrouped = groupedFrames.filter(g =>
    g.frame.id.toLowerCase().includes(filterQuery.toLowerCase()) ||
    (g.frame.name && g.frame.name.toLowerCase().includes(filterQuery.toLowerCase()))
  );

  const matchedDbcMsg = selectedFrame
    ? dbcMessages.find(m => m.hexId.toLowerCase() === selectedFrame.id.toLowerCase() || m.id === selectedFrame.decimalId)
    : null;

  const signalAnalysis = useMemo(() => {
    if (!selectedFrame) return null;
    const matching = frames.filter(f => f.id.toLowerCase() === selectedFrame.id.toLowerCase());
    return analyzeFrameSignals(matching.length > 250 ? matching.slice(-250) : matching, selectedFrame);
  }, [selectedFrame, frames]);

  const correlatedEvents = useMemo(() => {
    if (!selectedFrame) return [];
    return analyzeSurroundingCorrelations(frames, selectedFrame, correlationWindowMs);
  }, [selectedFrame, frames, correlationWindowMs]);

  const handleSendQuick = () => {
    try {
      const bytes = txBytes.trim().split(/\s+/).map(b => parseInt(b.startsWith('0x') ? b : '0x' + b, 16));
      if (bytes.some(isNaN)) {
        showToast('Invalid hex bytes format (e.g., 00 01 0A FF)');
        return;
      }
      handleSendCustomFrame(txId.startsWith('0x') ? txId : '0x' + txId, bytes);
      showToast(`Sent frame ${txId}`);
    } catch {
      showToast('Error parsing payload bytes');
    }
  };

  const mobileTabs: { id: typeof mobileTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'sniffer', label: 'Sniffer', icon: Radio },
    { id: 'inspector', label: 'Inspector', icon: Eye },
    { id: 'bookmarks', label: 'Bookmarks', icon: BookmarkIcon },
    { id: 'sender', label: 'Sender', icon: Send },
    { id: 'settings', label: 'Settings', icon: Sliders },
  ];

  const showBookmarkFab = mobileTab === 'sniffer' || mobileTab === 'inspector';

  return (
    <div className="flex h-full flex-col bg-background pb-20 text-foreground select-none">
      {/* Mobile Header Bar */}
      <div className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-surface px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex size-8 items-center justify-center rounded-lg bg-accent text-sm font-bold text-accent-foreground shadow-surface">
            SL
          </div>
          <div>
            <h1 className="flex items-center gap-1.5 text-sm font-bold tracking-tight text-foreground">
              SavvyLens Mobile
              <span className="hidden sm:inline-flex">
                <Chip size="sm" variant="soft" color="accent">
                  <Chip.Label className="text-[10px]">Companion</Chip.Label>
                </Chip>
              </span>
            </h1>
            <p className="text-[10px] text-muted">
              {connections.find(c => c.status === 'Connected')?.name || 'Disconnected'} • {frames.length} frames
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span title="Exit Mobile Companion and Return to Desktop View" className="inline-flex">
            <Button
              size="sm"
              variant="secondary"
              onPress={() => setActiveTab('sniffer')}
              aria-label="Exit Mobile Companion and Return to Desktop View"
              className="h-8 gap-1 px-2 text-xs font-medium"
            >
              <ArrowLeft className="size-3.5" />
              <span>Exit</span>
            </Button>
          </span>
          <span
            title={isCapturing ? 'Pause capture' : 'Resume capture'}
            className="inline-flex"
          >
            <Button
              isIconOnly
              size="sm"
              variant={isCapturing ? 'secondary' : 'primary'}
              aria-label={isCapturing ? 'Pause capture' : 'Resume capture'}
              onPress={() => setIsCapturing(!isCapturing)}
            >
              {isCapturing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
            </Button>
          </span>
          <span title="Clear Buffer" className="inline-flex">
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="Clear Buffer"
              onPress={handleClearFrames}
            >
              <Trash2 className="size-3.5 text-danger" />
            </Button>
          </span>
        </div>
      </div>

      {/* Main Content Area */}
      <div className={`flex-1 space-y-4 overflow-y-auto p-4 ${showBookmarkFab ? 'pb-20' : ''}`}>

        {/* TAB 1: SNIFFER / TRACE STREAM */}
        {mobileTab === 'sniffer' && (
          <div className="space-y-3">
            {/* Search & Mode Bar */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted" />
                <Input
                  aria-label="Filter ID, name or byte"
                  type="text"
                  placeholder="Filter ID, name or byte..."
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  fullWidth
                  className="pl-9 text-xs"
                />
              </div>
              <div className="flex gap-0.5 rounded-lg border border-border bg-surface p-0.5">
                <Button
                  size="sm"
                  variant={snifferViewMode === 'grouped' ? 'primary' : 'ghost'}
                  onPress={() => setSnifferViewMode('grouped')}
                  className="h-7 px-3 text-[11px] font-medium"
                >
                  Grouped
                </Button>
                <Button
                  size="sm"
                  variant={snifferViewMode === 'stream' ? 'primary' : 'ghost'}
                  onPress={() => setSnifferViewMode('stream')}
                  className="h-7 px-3 text-[11px] font-medium"
                >
                  Stream
                </Button>
              </div>
            </div>

            {/* Content List */}
            {snifferViewMode === 'grouped' ? (
              <div className="space-y-2">
                {filteredGrouped.map((item) => {
                  const f = item.frame;
                  return (
                    <div
                      key={makeBusIdKey(f.bus, f.id)}
                      onClick={() => { setSelectedFrame(f); setMobileTab('inspector'); }}
                      className="cursor-pointer rounded-lg border border-border bg-surface p-3 shadow-surface transition hover:border-border-secondary active:scale-[0.99]"
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span className="shrink-0 rounded border border-accent/30 bg-accent-soft px-2 py-0.5 font-mono text-sm font-bold text-accent">
                            {f.id}
                          </span>
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${getBusBadgeClass(f.bus, f.isFd || f.data.length > 8)}`}
                            title={`Bus channel can${f.bus}`}
                          >
                            can{f.bus}
                          </span>
                          <span className="min-w-0 truncate text-xs font-medium text-foreground">
                            {f.name || 'Unknown Signal'}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="font-mono text-[10px] text-muted">+{f.timestamp.toFixed(2)}s</span>
                          <Chip size="sm" variant="secondary">
                            <Chip.Label className="font-mono text-[10px]">{item.count} msgs</Chip.Label>
                          </Chip>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5 rounded-md border border-separator bg-background p-2 font-mono text-xs">
                        {f.data.map((b, idx) => (
                          <span
                            key={idx}
                            className={`rounded px-1 py-0.5 text-[11px] ${
                              f.changedBytes?.[idx]
                                ? 'border border-warning/30 bg-warning-soft font-bold text-warning-soft-foreground'
                                : 'text-foreground'
                            }`}
                          >
                            {b.toString(16).toUpperCase().padStart(2, '0')}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-1.5 font-mono">
                {filteredStream.map((f, i) => (
                  <div
                    key={i}
                    onClick={() => { setSelectedFrame(f); setMobileTab('inspector'); }}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-separator bg-surface p-2.5 text-xs active:bg-surface-secondary"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="shrink-0 text-[10px] text-muted">{f.timestamp.toFixed(2)}s</span>
                      <span className="shrink-0 font-bold text-accent">{f.id}</span>
                      <span
                        className={`shrink-0 rounded border px-1 py-0.5 font-mono text-[10px] font-bold ${getBusBadgeClass(f.bus, f.isFd || f.data.length > 8)}`}
                        title={`Bus channel can${f.bus}`}
                      >
                        can{f.bus}
                      </span>
                      <span className="min-w-0 break-words text-[11px] text-foreground">{f.data.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}</span>
                    </div>
                    <span className="shrink-0 whitespace-nowrap text-[10px] text-muted">DLC {f.dlc}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: INSPECTOR */}
        {mobileTab === 'inspector' && (
          <div className="space-y-4">
            {selectedFrame ? (
              <Card className="space-y-4 p-4">
                <div className="flex items-center justify-between gap-2 border-b border-separator pb-3">
                  <div>
                    <span className="rounded border border-accent/30 bg-accent-soft px-2 py-0.5 font-mono text-xs font-bold text-accent">
                      {selectedFrame.id} ({selectedFrame.decimalId})
                    </span>
                    <h2 className="mt-1 text-sm font-bold text-foreground">{selectedFrame.name || 'CAN Frame Inspector'}</h2>
                  </div>
                  <Button
                    size="sm"
                    variant="primary"
                    onPress={() => {
                      setTxId(selectedFrame.id);
                      setTxBytes(selectedFrame.data.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' '));
                      setMobileTab('sender');
                    }}
                  >
                    <Send className="size-3.5" /> Replay
                  </Button>
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-background p-3 text-xs">
                  <div><span className="text-muted">Timestamp:</span> <span className="font-mono text-foreground">+{selectedFrame.timestamp.toFixed(3)}s</span></div>
                  <div><span className="text-muted">DLC (Bytes):</span> <span className="font-mono text-foreground">{selectedFrame.dlc}</span></div>
                  <div><span className="text-muted">Bus:</span> <span className="font-mono text-foreground">CAN {selectedFrame.bus}</span></div>
                  <div><span className="text-muted">Direction:</span> <span className="font-mono text-foreground">{selectedFrame.direction || 'RX'}</span></div>
                </div>

                {/* Inspector Tabs */}
                <div className="grid grid-cols-4 gap-1 rounded-lg border border-border bg-background p-1 text-[11px]">
                  {([
                    { id: 'payload', label: 'Bytes' },
                    { id: 'matrix', label: 'Bits' },
                    { id: 'signals', label: 'Signals' },
                    { id: 'correlated', label: 'Correlated' },
                  ] as const).map(tab => (
                    <Button
                      key={tab.id}
                      size="sm"
                      variant="ghost"
                      aria-pressed={inspectorTab === tab.id}
                      onPress={() => setInspectorTab(tab.id)}
                      className={`h-7 min-h-0 min-w-0 px-1 text-[11px] font-medium ${
                        inspectorTab === tab.id
                          ? 'bg-accent text-accent-foreground hover:bg-accent-hover'
                          : 'text-muted hover:text-foreground'
                      }`}
                    >
                      {tab.label}
                    </Button>
                  ))}
                </div>

                {/* TAB: Payload Bytes + ASCII */}
                {inspectorTab === 'payload' && (
                  <>
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold text-muted">
                        {selectedFrame.data.length > 0 ? `Payload Bytes (D1 - D${selectedFrame.data.length})` : 'Payload Bytes'}
                      </h3>
                      <div className="grid grid-cols-4 gap-2">
                        {selectedFrame.data.map((b, idx) => (
                          <div key={idx} className="rounded-lg border border-border bg-background p-2.5 text-center">
                            <div className="mb-1 font-mono text-[10px] text-muted">D{idx + 1}</div>
                            <div className="font-mono text-sm font-bold text-accent">
                              {b.toString(16).toUpperCase().padStart(2, '0')}
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-muted">{b}</div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-lg border border-border bg-background p-3">
                      <div className="mb-1 font-mono text-[10px] text-muted">ASCII / String Payload</div>
                      <div className="rounded border border-separator bg-surface p-2 font-mono text-xs tracking-wider text-success">
                        {selectedFrame.ascii || '................'}
                      </div>
                    </div>
                  </>
                )}

                {/* TAB: Bit Matrix */}
                {inspectorTab === 'matrix' && (
                  <div className="space-y-2 font-mono text-xs">
                    {selectedFrame.data.map((byte, bIdx) => {
                      const xorMask = selectedFrame.changedBits?.[bIdx] || 0;
                      const isByteChanged = selectedFrame.changedBytes?.[bIdx];
                      const bitStr = byte.toString(2).padStart(8, '0');
                      return (
                        <div
                          key={bIdx}
                          className={`rounded-lg border p-2 ${
                            isByteChanged ? 'border-warning/40 bg-warning-soft' : 'border-border bg-background'
                          }`}
                        >
                          <div className="mb-1 flex items-center justify-between text-[10px] text-muted">
                            <span>D{bIdx + 1} · 0x{byte.toString(16).toUpperCase().padStart(2, '0')}</span>
                            {isByteChanged && <span className="font-semibold text-warning-soft-foreground">Changed</span>}
                          </div>
                          <div className="grid grid-cols-8 gap-1 text-center text-[11px] font-bold">
                            {bitStr.split('').map((bitChar, bitPos) => {
                              const bitIndex = 7 - bitPos;
                              const bitChanged = (xorMask & (1 << bitIndex)) !== 0;
                              return (
                                <div
                                  key={bitPos}
                                  title={`Bit ${bitIndex}: ${bitChar}${bitChanged ? ' (Changed)' : ''}`}
                                  className={`rounded py-1 ${
                                    bitChanged
                                      ? 'bg-warning text-warning-foreground font-extrabold ring-1 ring-warning'
                                      : bitChar === '1'
                                        ? 'border border-accent/40 bg-accent/30 text-accent'
                                        : 'border border-border bg-surface text-muted/70'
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
                )}

                {/* TAB: Signals */}
                {inspectorTab === 'signals' && signalAnalysis && (
                  <div className="space-y-3">
                    {matchedDbcMsg ? (
                      <div className="space-y-2">
                        <h3 className="text-xs font-semibold text-muted">DBC Decoded Signals</h3>
                        {matchedDbcMsg.signals.map((sig, sIdx) => {
                          const decoded = decodeDbcSignal(selectedFrame.data, sig);
                          const span = getSignalByteSpan(sig);
                          const byteLabel = span.startByte === span.endByte
                            ? `D${span.startByte}`
                            : `D${span.startByte}–D${span.endByte}`;
                          const decimals = Number.isInteger(sig.factor) && Number.isInteger(sig.offset) ? 0 : 2;
                          return (
                            <div key={sIdx} className="rounded-lg border border-border bg-background p-2.5 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate font-medium text-foreground">{sig.name}</span>
                                <span className="shrink-0 font-mono font-bold text-accent">
                                  {decoded.physical.toFixed(decimals)} {sig.unit}
                                </span>
                              </div>
                              <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[10px] text-muted">
                                <span>{byteLabel} · Bit {sig.startBit}|{sig.length}</span>
                                <span>Raw {decoded.raw}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="rounded-lg border border-border bg-background p-2.5 text-[11px] text-muted">
                        No DBC signal definition found for CAN ID {selectedFrame.id}.
                      </p>
                    )}

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-muted">Inferred Signal Types</h3>
                        <span className="font-mono text-[10px] text-muted">
                          {signalAnalysis.sampleCount} frames analyzed
                        </span>
                      </div>
                      {signalAnalysis.byteAnalyses.map(a => {
                        const currentByteVal = selectedFrame.data[a.byteIndex] ?? 0;
                        return (
                          <div key={a.byteIndex} className="space-y-1.5 rounded-lg border border-border bg-background p-2.5 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-bold text-foreground">
                                D{a.byteIndex + 1} · 0x{currentByteVal.toString(16).toUpperCase().padStart(2, '0')}
                              </span>
                              <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${signalTypeBadgeClass(a.inferredType)}`}>
                                {a.inferredType}
                              </span>
                            </div>
                            <p className="text-[11px] leading-relaxed text-muted">{a.explanation}</p>
                            <div className="flex items-center justify-between font-mono text-[10px] text-muted">
                              <span>Confidence {a.confidence}%</span>
                              <span>Range 0x{a.min.toString(16).toUpperCase()}–0x{a.max.toString(16).toUpperCase()}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* TAB: Surrounding Correlated Messages */}
                {inspectorTab === 'correlated' && (
                  <div className="space-y-3">
                    <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-1">
                      <span className="px-1.5 text-[10px] text-muted">Window</span>
                      {[100, 250, 500, 1000, 2500, 5000].map(ms => (
                        <Button
                          key={ms}
                          size="sm"
                          variant="ghost"
                          onPress={() => setCorrelationWindowMs(ms)}
                          className={`h-6 min-h-0 flex-1 px-1 font-mono text-[10px] font-medium ${
                            correlationWindowMs === ms
                              ? 'bg-accent text-accent-foreground hover:bg-accent-hover'
                              : 'text-muted hover:text-foreground'
                          }`}
                        >
                          ±{ms >= 1000 ? `${ms / 1000}s` : `${ms}ms`}
                        </Button>
                      ))}
                    </div>

                    {correlatedEvents.length === 0 ? (
                      <p className="rounded-lg border border-border bg-background p-3 text-center text-[11px] text-muted">
                        No correlated messages in ±{correlationWindowMs}ms window.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {correlatedEvents.map(event => (
                          <div key={event.id} className="space-y-1.5 rounded-lg border border-border bg-background p-2.5 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span className="shrink-0 font-mono font-bold text-accent">{event.id}</span>
                                <span className="truncate text-[11px] text-foreground">{event.name || 'Unknown'}</span>
                              </div>
                              <span
                                className={`shrink-0 rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                  event.correlationStrength === 'High'
                                    ? 'border-success/40 bg-success/20 text-success'
                                    : event.correlationStrength === 'Medium'
                                      ? 'border-accent/40 bg-accent/20 text-accent'
                                      : 'border-border bg-surface text-muted'
                                }`}
                              >
                                {event.timeOffsetMs >= 0 ? `+${event.timeOffsetMs}` : event.timeOffsetMs}ms
                              </span>
                            </div>
                            <p className="text-[11px] text-muted">{event.reason}</p>
                            <div className="font-mono text-[10px] text-muted">
                              Payload: {event.sampleData.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </Card>
            ) : (
              <div className="space-y-3 py-16 text-center text-muted">
                <Eye className="mx-auto size-10 text-muted" />
                <p className="text-xs">Select any CAN frame from the Sniffer tab to inspect bytes, signals, and payloads.</p>
                <Button size="sm" variant="primary" onPress={() => setMobileTab('sniffer')}>
                  Go to Sniffer Feed
                </Button>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: BOOKMARKS */}
        {mobileTab === 'bookmarks' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold tracking-wider text-muted uppercase">Timeline Bookmarks</h2>
              <Button
                size="sm"
                variant="primary"
                onPress={() => handleCreateBookmark('Mobile Bookmark', 'Marked during mobile test session', 'Manual')}
              >
                <Plus className="size-3.5" /> Drop Bookmark
              </Button>
            </div>

            {bookmarks.length === 0 ? (
              <div className="py-12 text-center text-xs text-muted">
                No bookmarks recorded yet. Tap "Drop Bookmark" to capture event windows.
              </div>
            ) : (
              <div className="space-y-2">
                {bookmarks.map((bm) => (
                  <div key={bm.id} className="space-y-2 rounded-lg border border-border bg-surface p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-foreground">{bm.title}</span>
                      <Chip size="sm" variant="soft" color="accent">
                        <Chip.Label className="font-mono">+{bm.timestamp}s</Chip.Label>
                      </Chip>
                    </div>
                    <p className="text-[11px] text-muted">{bm.description}</p>
                    {bm.newIdsDetected && bm.newIdsDetected.length > 0 && (
                      <div className="rounded border border-warning/20 bg-warning-soft p-1.5 font-mono text-[10px] text-warning-soft-foreground">
                        New IDs: {bm.newIdsDetected.join(', ')}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: SENDER / INJECTOR */}
        {mobileTab === 'sender' && (
          <Card className="space-y-4 p-4">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
                <Send className="size-4 text-accent" /> CAN Frame Injector
              </h2>
              <p className="mt-0.5 text-xs text-muted">Transmit custom or spoofed frames directly onto the bus.</p>
            </div>

            <div className="space-y-3 text-xs">
              <TextField fullWidth value={txId} onChange={setTxId}>
                <Label>CAN ID (Hex)</Label>
                <Input className="font-mono" />
              </TextField>

              <TextField fullWidth value={txBytes} onChange={setTxBytes}>
                <Label>Payload Bytes (Hex space-separated)</Label>
                <Input className="font-mono" />
              </TextField>

              <div className="grid grid-cols-4 gap-2 pt-2">
                {['0x123', '0x201', '0x350', '0x7DF'].map(id => (
                  <Button
                    key={id}
                    size="sm"
                    variant="secondary"
                    onPress={() => setTxId(id)}
                    className="h-7 px-1 font-mono text-[11px]"
                  >
                    {id}
                  </Button>
                ))}
              </div>

              <Button
                variant="primary"
                onPress={handleSendQuick}
                className="mt-4 w-full py-3 font-bold"
              >
                <Send className="size-4" /> Transmit Frame
              </Button>
            </div>
          </Card>
        )}

        {/* TAB 5: SETTINGS & CONNECTIONS */}
        {mobileTab === 'settings' && (
          <div className="space-y-4">
            <Card className="space-y-4 p-4">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
                  <Wifi className="size-4 text-accent" /> WiCAN / Hardware Connection
                </h2>
                <p className="mt-0.5 text-xs text-muted">Connect to hardware adapter via WiFi IP, WebSocket, or USB OTG.</p>
              </div>

              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <TextField fullWidth value={ipInput} onChange={setIpInput}>
                      <Label>Adapter IP Address</Label>
                      <Input placeholder="192.168.4.1" className="font-mono" />
                    </TextField>
                  </div>
                  <div>
                    <TextField
                      fullWidth
                      type="number"
                      value={String(tcpPortInput)}
                      onChange={(v) => setTcpPortInput(Number(v) || 23)}
                    >
                      <Label>TCP Port</Label>
                      <Input placeholder="23" className="font-mono" />
                    </TextField>
                  </div>
                </div>

                <div className="flex gap-2">
                  <Button
                    variant="primary"
                    onPress={() => {
                      const trimmedIp = ipInput.trim() || '192.168.4.1';
                      const parsedPort = tcpPortInput > 0 && tcpPortInput <= 65535 ? tcpPortInput : 23;
                      handleConnectDevice({
                        id: 'conn-wican-mobile',
                        name: 'WiCAN Pro (Mobile)',
                        type: 'GVRET_IP',
                        ipAddress: trimmedIp,
                        tcpPort: parsedPort,
                        port: `${trimmedIp}:${parsedPort}`,
                        status: 'Connected',
                        baudRate: 500000,
                        isLogging: true
                      });
                    }}
                    className="w-full py-2.5 font-bold"
                  >
                    Connect WiCAN
                  </Button>
                </div>
              </div>
            </Card>

            <Card className="space-y-3 p-4">
              <h3 className="text-xs font-bold text-foreground">Active Connections</h3>
              {connections.map(c => (
                <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-3 text-xs">
                  <div>
                    <div className="font-bold text-foreground">{c.name}</div>
                    <div className="font-mono text-[10px] text-muted">{c.type} {c.ipAddress ? `(${c.ipAddress})` : ''}</div>
                  </div>
                  <Chip size="sm" variant="soft" color={c.status === 'Connected' ? 'success' : 'default'}>
                    <Chip.Label className="font-medium">{c.status}</Chip.Label>
                  </Chip>
                </div>
              ))}
            </Card>
          </div>
        )}

      </div>

      {/* Floating Action Button (FAB) for instant bookmarking on mobile */}
      {showBookmarkFab && (
      <div className="fixed right-5 bottom-[72px] z-50">
        <span title="Drop Bookmark Instantly" className="inline-flex">
          <Button
            isIconOnly
            variant="primary"
            aria-label="Drop Bookmark Instantly"
            onPress={() => {
              handleCreateBookmark('Quick Mobile Bookmark', 'Dropped via mobile touch shortcut', 'Manual');
              showToast('Bookmark dropped!');
            }}
            className="size-14 rounded-full shadow-overlay"
          >
            <Plus className="size-7" />
          </Button>
        </span>
      </div>
      )}

      {/* Thumb-friendly Bottom Navigation Bar */}
      <div className="fixed right-0 bottom-0 left-0 z-40 flex items-center justify-around border-t border-border bg-surface px-3 py-2 shadow-overlay">
        {mobileTabs.map(tab => {
          const Icon = tab.icon;
          const isActive = mobileTab === tab.id;
          return (
            <Button
              key={tab.id}
              variant="ghost"
              aria-current={isActive ? 'page' : undefined}
              onPress={() => setMobileTab(tab.id)}
              className={`h-auto flex-col gap-1 rounded-lg px-3 py-1 ${
                isActive
                  ? 'bg-accent-soft font-bold text-accent hover:bg-accent-soft-hover'
                  : 'text-muted hover:text-foreground'
              }`}
            >
              <Icon className="size-5" />
              <span className="text-[10px]">{tab.label}</span>
            </Button>
          );
        })}
      </div>
    </div>
  );
}
