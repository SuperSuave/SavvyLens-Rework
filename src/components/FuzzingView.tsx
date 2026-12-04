import React, { useState, useEffect } from 'react';
import { Zap, Play, Square, ShieldAlert } from 'lucide-react';
import { lengthToDlc } from '../utils/canFd';

const FUZZ_PAYLOAD_SIZES = [8, 12, 16, 20, 24, 32, 48, 64] as const;

export const FuzzingView: React.FC = () => {
  const [startId, setStartId] = useState('0x300');
  const [endId, setEndId] = useState('0x3FF');
  const [delayMs, setDelayMs] = useState(5);
  const [burstRate, setBurstRate] = useState(1);
  const [payloadBytes, setPayloadBytes] = useState<number>(8);
  const [canFdMode, setCanFdMode] = useState<boolean>(false);
  const [brsEnabled, setBrsEnabled] = useState<boolean>(false);
  const [isFuzzing, setIsFuzzing] = useState(false);
  const [fuzzCount, setFuzzCount] = useState(0);
  const [bitGrid, setBitGrid] = useState<boolean[]>(() => Array(64).fill(false));

  const totalBits = payloadBytes * 8;

  useEffect(() => {
    if (!isFuzzing) return;
    const interval = setInterval(() => {
      setFuzzCount(prev => prev + Math.max(1, burstRate));
    }, Math.max(50, delayMs * 10));
    return () => clearInterval(interval);
  }, [isFuzzing, delayMs, burstRate]);

  const handlePayloadSizeChange = (nextBytes: number) => {
    setPayloadBytes(nextBytes);
    if (nextBytes > 8) {
      setCanFdMode(true);
    }
    setBitGrid(prev => {
      const next = Array(nextBytes * 8).fill(false);
      for (let i = 0; i < Math.min(prev.length, next.length); i++) {
        next[i] = prev[i];
      }
      return next;
    });
  };

  const handleToggleCanFd = (enabled: boolean) => {
    setCanFdMode(enabled);
    if (!enabled) {
      setBrsEnabled(false);
      if (payloadBytes > 8) {
        handlePayloadSizeChange(8);
      }
    }
  };

  const toggleBit = (index: number) => {
    setBitGrid(prev => {
      const next = [...prev];
      next[index] = !next[index];
      return next;
    });
  };

  const toggleByteRow = (byteIdx: number) => {
    setBitGrid(prev => {
      const next = [...prev];
      const start = byteIdx * 8;
      const allActive = next.slice(start, start + 8).every(Boolean);
      for (let i = start; i < start + 8; i++) {
        next[i] = !allActive;
      }
      return next;
    });
  };

  const activeBitCount = bitGrid.filter(Boolean).length;

  return (
    <div className="flex-1 flex flex-col bg-slate-950 text-slate-100 p-6 overflow-y-auto">
      <div className="max-w-6xl mx-auto w-full space-y-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center space-x-2">
              <Zap className="w-5 h-5 text-amber-400" />
              <span>CAN & CAN FD Bus Fuzzing & Bit Sweeper</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Shotgun fuzzing and bit-sweep analysis across Classic CAN (64-bit) or CAN FD (up to 512-bit / 64-byte) payloads
            </p>
          </div>

          <button
            onClick={() => setIsFuzzing(!isFuzzing)}
            className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center space-x-2 transition shadow-sm cursor-pointer ${
              isFuzzing ? 'bg-rose-600 hover:bg-rose-500 text-white animate-pulse' : 'bg-amber-600 hover:bg-amber-500 text-white'
            }`}
          >
            {isFuzzing ? <Square className="w-4 h-4 fill-white" /> : <Play className="w-4 h-4 fill-white" />}
            <span>{isFuzzing ? 'STOP FUZZING (SAFETY)' : 'Start Fuzzing'}</span>
          </button>
        </div>

        <div className="bg-rose-950/30 border border-rose-900/50 p-4 rounded-2xl flex items-center space-x-3 text-xs text-rose-300">
          <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0" />
          <div>
            <span className="font-bold">Safety Warning:</span> Fuzzing can transmit unintended commands to vehicle ECUs. Ensure the vehicle is on a lift or in a safe stationary state before starting transmission.
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <h3 className="text-xs font-semibold text-slate-300">Fuzzing Parameters</h3>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Start ID</label>
                <input
                  type="text"
                  value={startId}
                  onChange={e => setStartId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">End ID</label>
                <input
                  type="text"
                  value={endId}
                  onChange={e => setEndId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Delay (ms)</label>
                <input
                  type="number"
                  value={delayMs}
                  onChange={e => setDelayMs(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Burst Rate</label>
                <input
                  type="number"
                  value={burstRate}
                  onChange={e => setBurstRate(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white font-mono"
                />
              </div>
            </div>

            {/* CAN FD Payload Configuration */}
            <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <label className="flex items-center space-x-2 text-xs cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={canFdMode}
                    onChange={e => handleToggleCanFd(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-0"
                  />
                  <span className={`font-semibold ${canFdMode ? 'text-cyan-300' : 'text-slate-300'}`}>
                    CAN FD Frames
                  </span>
                </label>

                <label className="flex items-center space-x-1.5 text-xs cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={brsEnabled}
                    onChange={e => {
                      setBrsEnabled(e.target.checked);
                      if (e.target.checked) setCanFdMode(true);
                    }}
                    className="rounded border-slate-700 bg-slate-900 text-amber-500 focus:ring-0"
                  />
                  <span className={brsEnabled ? 'text-amber-300 font-semibold' : 'text-slate-400'}>BRS</span>
                </label>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Payload Size (Bytes / Bits)</label>
                <select
                  aria-label="Payload Size (Bytes / Bits)"
                  value={payloadBytes}
                  onChange={e => handlePayloadSizeChange(Number(e.target.value))}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
                >
                  {FUZZ_PAYLOAD_SIZES.map(sz => (
                    <option key={sz} value={sz}>
                      {sz} Bytes ({sz * 8} bits){sz > 8 ? ` — FD DLC ${lengthToDlc(sz)}` : ' — Classic'}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 text-xs space-y-1">
              <span className="text-slate-400 block">Transmission Counter</span>
              <span className="text-lg font-mono font-bold text-amber-400">{fuzzCount.toLocaleString()} frames</span>
              <span className="text-[11px] font-mono text-slate-500 block">
                Mode: {canFdMode ? `CAN FD${brsEnabled ? ' + BRS' : ''}` : 'Classic CAN'} • {payloadBytes}B ({totalBits}b)
              </span>
            </div>
          </div>

          <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-300">
                {payloadBytes}×8 Bit Fuzzing Matrix (Bytes D1–D{payloadBytes} • {totalBits} Bits)
              </h3>
              <span className="text-[11px] text-slate-400">
                Click bit cells or byte labels to toggle sweep mask (Green = Fuzzed)
              </span>
            </div>

            <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 max-h-[440px] overflow-y-auto space-y-1.5">
              {Array.from({ length: payloadBytes }, (_, byteIdx) => {
                const startBit = byteIdx * 8;
                return (
                  <div key={byteIdx} className="flex items-center space-x-2">
                    <button
                      type="button"
                      onClick={() => toggleByteRow(byteIdx)}
                      title={`Toggle all 8 bits in Byte D${byteIdx + 1}`}
                      className={`w-12 py-1.5 rounded-lg font-mono text-[11px] font-bold border transition shrink-0 cursor-pointer ${
                        byteIdx >= 8
                          ? 'bg-cyan-950/30 text-cyan-300 border-cyan-500/30 hover:bg-cyan-900/40'
                          : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-600'
                      }`}
                    >
                      D{byteIdx + 1}
                    </button>
                    <div className="grid grid-cols-8 gap-1.5 flex-1">
                      {Array.from({ length: 8 }, (_, bitOffset) => {
                        const bitIndex = startBit + bitOffset;
                        const active = bitGrid[bitIndex];
                        return (
                          <button
                            key={bitIndex}
                            type="button"
                            onClick={() => toggleBit(bitIndex)}
                            title={`Byte D${byteIdx + 1}, Bit ${bitIndex}`}
                            className={`h-8 rounded-lg font-mono text-[11px] font-bold transition flex items-center justify-center cursor-pointer ${
                              active
                                ? 'bg-emerald-600 text-white shadow-sm border border-emerald-400'
                                : 'bg-slate-900 text-slate-500 border border-slate-800 hover:border-slate-700 hover:text-slate-300'
                            }`}
                          >
                            {bitIndex}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
              <span className="font-mono">Active Bits: <strong className="text-emerald-400">{activeBitCount}</strong> / {totalBits}</span>
              <div className="flex items-center space-x-3">
                <button
                  type="button"
                  onClick={() => setBitGrid(Array(totalBits).fill(true))}
                  className="text-blue-400 hover:text-blue-300 underline text-xs cursor-pointer"
                >
                  Select All Bits
                </button>
                <button
                  type="button"
                  onClick={() => setBitGrid(Array(totalBits).fill(false))}
                  className="text-slate-400 hover:text-white underline text-xs cursor-pointer"
                >
                  Clear All Bits
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
