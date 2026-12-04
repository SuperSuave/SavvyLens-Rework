import React, { useState } from 'react';
import { Send, Shuffle, RotateCcw, Zap } from 'lucide-react';
import { CAN_FD_VALID_LENGTHS, lengthToDlc } from '../utils/canFd';

interface SenderViewProps {
  onSendFrame: (
    id: string,
    data: number[],
    options?: { isFd?: boolean; brs?: boolean; esi?: boolean; intervalMs?: number }
  ) => void;
}

const formatBytesCsv = (bytes: number[]) =>
  bytes.map(b => (b & 0xff).toString(16).toUpperCase().padStart(2, '0')).join(', ');

export const SenderView: React.FC<SenderViewProps> = ({ onSendFrame }) => {
  const [canId, setCanId] = useState('0x123');
  const [isFd, setIsFd] = useState(false);
  const [brs, setBrs] = useState(false);
  const [esi, setEsi] = useState(false);
  const [dlc, setDlc] = useState(8);
  const [dataBytes, setDataBytes] = useState('01, 02, 03, 04, 05, 06, 07, 08');
  const [intervalMs, setIntervalMs] = useState(0);
  const [sentHistory, setSentHistory] = useState<string[]>([]);

  const parseCurrentBytes = (targetLen: number): number[] => {
    const parsed = dataBytes
      .split(/[,\s]+/)
      .map(s => s.trim())
      .filter(Boolean)
      .map(b => {
        const v = parseInt(b.replace(/^0x/i, ''), 16);
        return Number.isNaN(v) ? 0 : v & 0xff;
      });
    const out = new Array(targetLen).fill(0);
    for (let i = 0; i < Math.min(parsed.length, targetLen); i++) {
      out[i] = parsed[i];
    }
    return out;
  };

  const handleDlcChange = (nextLen: number) => {
    setDlc(nextLen);
    if (nextLen > 8 && !isFd) {
      setIsFd(true);
    }
    const resized = parseCurrentBytes(nextLen);
    setDataBytes(formatBytesCsv(resized));
  };

  const handleToggleFd = (enabled: boolean) => {
    setIsFd(enabled);
    if (!enabled) {
      setBrs(false);
      setEsi(false);
      if (dlc > 8) {
        setDlc(8);
        setDataBytes(formatBytesCsv(parseCurrentBytes(8)));
      }
    }
  };

  const handleToggleBrs = (enabled: boolean) => {
    setBrs(enabled);
    if (enabled && !isFd) setIsFd(true);
  };

  const handleToggleEsi = (enabled: boolean) => {
    setEsi(enabled);
    if (enabled && !isFd) setIsFd(true);
  };

  const handleFillPattern = () => {
    const arr = Array.from({ length: dlc }, (_, i) => (i + 1) & 0xff);
    setDataBytes(formatBytesCsv(arr));
  };

  const handleRandomize = () => {
    const arr = Array.from({ length: dlc }, () => Math.floor(Math.random() * 256));
    setDataBytes(formatBytesCsv(arr));
  };

  const handleZeroFill = () => {
    setDataBytes(formatBytesCsv(new Array(dlc).fill(0)));
  };

  const handleSend = () => {
    const bytes = parseCurrentBytes(dlc);
    const effectiveFd = isFd || bytes.length > 8;
    const effectiveBrs = effectiveFd && brs;
    const effectiveEsi = effectiveFd && esi;

    onSendFrame(canId, bytes, {
      isFd: effectiveFd,
      brs: effectiveBrs,
      esi: effectiveEsi,
      intervalMs: intervalMs > 0 ? intervalMs : undefined,
    });

    const flagTags = [
      effectiveFd ? 'FD' : 'CAN',
      effectiveBrs ? 'BRS' : null,
      effectiveEsi ? 'ESI' : null,
    ].filter(Boolean).join('/');
    const hexPreview = bytes.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
    setSentHistory(prev => [
      `[${new Date().toLocaleTimeString()}] ${flagTags} ${canId} (${bytes.length}B) [${hexPreview}]`,
      ...prev.slice(0, 19),
    ]);
  };

  const previewBytes = parseCurrentBytes(dlc);
  const rawDlcCode = lengthToDlc(dlc);

  return (
    <div className="flex-1 flex flex-col bg-slate-950 text-slate-100 p-6 overflow-y-auto">
      <div className="max-w-5xl mx-auto w-full space-y-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center space-x-2">
              <Send className="w-5 h-5 text-blue-400" />
              <span>Custom Frame Sender & CAN FD Injector</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Craft and transmit Classic CAN (0–8 bytes) or CAN FD (up to 64 bytes with BRS/ESI) frames
            </p>
          </div>
          {isFd && (
            <div className="flex items-center space-x-1.5 font-mono text-[11px]">
              <span className="px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-bold">
                CAN FD
              </span>
              {brs && (
                <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold">
                  BRS
                </span>
              )}
              {esi && (
                <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 font-bold">
                  ESI
                </span>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="md:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-slate-300">Frame Transmission Parameters</div>
              <span className="text-[11px] font-mono text-slate-400">
                Raw DLC Code: <strong className="text-cyan-300">{rawDlcCode}</strong> ({dlc}B)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1">CAN ID (Hex)</label>
                <input
                  type="text"
                  value={canId}
                  onChange={e => setCanId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Payload Length (DLC)</label>
                <select
                  aria-label="Payload Length (DLC)"
                  value={dlc}
                  onChange={e => handleDlcChange(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                >
                  {CAN_FD_VALID_LENGTHS.map(n => {
                    const code = lengthToDlc(n);
                    const suffix = n > 8 ? ` (FD DLC ${code})` : '';
                    return (
                      <option key={n} value={n}>
                        {n} {n === 1 ? 'Byte' : 'Bytes'}{suffix}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            {/* CAN FD Flags Row */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center space-x-4 text-xs">
                <label className="flex items-center space-x-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={isFd}
                    onChange={e => handleToggleFd(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-0"
                  />
                  <span className={`font-semibold ${isFd ? 'text-cyan-300' : 'text-slate-300'}`}>
                    CAN FD (FDF)
                  </span>
                </label>

                <label className="flex items-center space-x-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={brs}
                    onChange={e => handleToggleBrs(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-amber-500 focus:ring-0"
                  />
                  <span className={`font-semibold ${brs ? 'text-amber-300' : 'text-slate-400'}`}>
                    Bit Rate Switch (BRS)
                  </span>
                </label>

                <label className="flex items-center space-x-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={esi}
                    onChange={e => handleToggleEsi(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-rose-500 focus:ring-0"
                  />
                  <span className={`font-semibold ${esi ? 'text-rose-300' : 'text-slate-400'}`}>
                    ESI
                  </span>
                </label>
              </div>

              <div className="flex items-center space-x-1.5">
                <button
                  type="button"
                  onClick={handleFillPattern}
                  className="px-2 py-1 bg-slate-900 hover:bg-slate-800 text-slate-300 rounded-lg border border-slate-800 text-[11px] flex items-center space-x-1 transition cursor-pointer"
                  title="Fill sequential 01..NN bytes"
                >
                  <Zap className="w-3 h-3 text-blue-400" />
                  <span>01..NN</span>
                </button>
                <button
                  type="button"
                  onClick={handleRandomize}
                  className="px-2 py-1 bg-slate-900 hover:bg-slate-800 text-slate-300 rounded-lg border border-slate-800 text-[11px] flex items-center space-x-1 transition cursor-pointer"
                  title="Fill random hex payload"
                >
                  <Shuffle className="w-3 h-3 text-emerald-400" />
                  <span>Random</span>
                </button>
                <button
                  type="button"
                  onClick={handleZeroFill}
                  className="px-2 py-1 bg-slate-900 hover:bg-slate-800 text-slate-300 rounded-lg border border-slate-800 text-[11px] flex items-center space-x-1 transition cursor-pointer"
                  title="Zero-fill payload"
                >
                  <RotateCcw className="w-3 h-3 text-slate-400" />
                  <span>Zero</span>
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs text-slate-400">
                  Data Bytes (D1–D{dlc}, Hex separated by comma or space)
                </label>
                <span className="text-[10px] text-slate-500 font-mono">
                  {dlc > 0 ? `D1 through D${dlc}` : 'Zero-length payload'}
                </span>
              </div>
              <textarea
                rows={dlc > 16 ? 3 : 2}
                value={dataBytes}
                onChange={e => setDataBytes(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono resize-y focus:outline-none focus:border-blue-500"
                placeholder="01, 02, 03, 04, 05, 06, 07, 08"
              />

              {/* D1-D64 Wrapped Byte Visualizer */}
              {dlc > 0 && (
                <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 mt-2 max-h-60 overflow-y-auto pr-1">
                  {previewBytes.map((val, idx) => (
                    <div
                      key={idx}
                      className={`p-1.5 rounded-lg border text-center font-mono ${
                        idx >= 8
                          ? 'bg-cyan-950/20 border-cyan-500/30'
                          : 'bg-slate-950 border-slate-800'
                      }`}
                    >
                      <span className="text-[9px] text-slate-500 block">D{idx + 1}</span>
                      <span className={`text-xs font-bold ${idx >= 8 ? 'text-cyan-300' : 'text-blue-400'}`}>
                        0x{val.toString(16).toUpperCase().padStart(2, '0')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Cyclic Interval (0 for single shot)</label>
              <div className="flex items-center space-x-3">
                <input
                  type="number"
                  value={intervalMs}
                  onChange={e => setIntervalMs(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                  placeholder="Interval in ms"
                />
                <span className="text-xs text-slate-400 whitespace-nowrap">ms</span>
              </div>
            </div>

            <div className="pt-2 flex space-x-3">
              <button
                onClick={handleSend}
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-medium text-xs transition flex items-center justify-center space-x-2 shadow-sm cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span>
                  Transmit {isFd ? 'CAN FD ' : ''}Frame Now ({dlc}B{brs ? ' • BRS' : ''})
                </span>
              </button>
            </div>
          </div>

          {/* Transmission History */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col">
            <div className="text-xs font-semibold text-slate-300 mb-3 flex items-center justify-between">
              <span>Transmission Log</span>
              <span className="text-[10px] text-slate-400 font-mono">{sentHistory.length} sent</span>
            </div>
            <div className="flex-1 bg-slate-950 rounded-xl p-3 border border-slate-800 font-mono text-[11px] text-slate-300 overflow-y-auto space-y-1.5 max-h-[420px]">
              {sentHistory.length === 0 ? (
                <span className="text-slate-600">No frames transmitted yet.</span>
              ) : (
                sentHistory.map((item, i) => (
                  <div key={i} className="text-blue-400 break-all border-b border-slate-900 pb-1 last:border-0">
                    {item}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
