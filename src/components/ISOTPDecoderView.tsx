import React, { useState, useEffect, useCallback } from 'react';
import { Layers, RefreshCw } from 'lucide-react';
import { ISOTPMessage, CANFrame } from '../types';
import { decodeIsoTpFrames } from '../utils/canFd';

interface ISOTPDecoderViewProps {
  frames: CANFrame[];
}

export const ISOTPDecoderView: React.FC<ISOTPDecoderViewProps> = ({ frames }) => {
  const [extendedAddressing, setExtendedAddressing] = useState(false);
  const [messages, setMessages] = useState<ISOTPMessage[]>(() => decodeIsoTpFrames(frames, false));
  const [selectedMsg, setSelectedMsg] = useState<ISOTPMessage | null>(() => {
    const initial = decodeIsoTpFrames(frames, false);
    return initial.length > 0 ? initial[0] : null;
  });

  const handleInterpret = useCallback(() => {
    const decoded = decodeIsoTpFrames(frames, extendedAddressing);
    setMessages(decoded);
    setSelectedMsg(prev => {
      if (prev && decoded.some(m => m.id === prev.id)) return prev;
      return decoded.length > 0 ? decoded[0] : null;
    });
  }, [frames, extendedAddressing]);

  useEffect(() => {
    handleInterpret();
  }, [handleInterpret]);

  return (
    <div className="flex-1 flex flex-col bg-slate-950 text-slate-100 p-6 overflow-y-auto">
      <div className="max-w-6xl mx-auto w-full space-y-6">
        <div className="flex flex-wrap items-center justify-between pb-4 border-b border-slate-800 gap-3">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center space-x-2">
              <Layers className="w-5 h-5 text-blue-400" />
              <span>ISO-TP Multi-Frame Protocol Decoder (Classic & CAN FD)</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Reassembles ISO 15765-2 Single Frames (including CAN FD extended SF &gt;7B), 12-bit/32-bit First Frames, and Consecutive Frames
            </p>
          </div>

          <div className="flex items-center space-x-3">
            <label className="flex items-center space-x-2 text-xs text-slate-300 bg-slate-900 px-3 py-2 rounded-xl border border-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={extendedAddressing}
                onChange={e => setExtendedAddressing(e.target.checked)}
                className="rounded bg-slate-950 border-slate-700 text-blue-600 focus:ring-0"
              />
              <span>Extended Addressing</span>
            </label>

            <button
              onClick={handleInterpret}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-semibold flex items-center space-x-2 transition shadow-sm cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Interpret Captured Frames</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-semibold text-slate-300">Decoded ISO-TP Messages ({messages.length})</h3>
              <span className="text-[11px] font-mono text-slate-400">
                {messages.filter(m => m.isFd).length} CAN FD • {messages.filter(m => !m.isFd).length} Classic
              </span>
            </div>

            <div className="flex-1 overflow-auto space-y-2 max-h-[420px]">
              {messages.map(msg => (
                <div
                  key={msg.id}
                  onClick={() => setSelectedMsg(msg)}
                  className={`p-3 rounded-xl border cursor-pointer transition ${
                    selectedMsg?.id === msg.id
                      ? 'bg-blue-600/10 border-blue-500/50 text-white'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-mono mb-1">
                    <div className="flex items-center space-x-2">
                      <span className="text-blue-400 font-bold">{msg.sourceId} → {msg.targetId}</span>
                      {msg.isFd && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 font-bold">
                          CAN FD
                        </span>
                      )}
                      {msg.byteLength !== undefined && (
                        <span className="text-[10px] text-slate-400">
                          {msg.byteLength}B{msg.frameCount && msg.frameCount > 1 ? ` (${msg.frameCount} frames)` : ' (SF)'}
                        </span>
                      )}
                    </div>
                    <span className="text-slate-400">+{msg.timestamp.toFixed(3)}s</span>
                  </div>
                  <div className="text-xs font-sans font-medium text-slate-200">{msg.decodedText}</div>
                  <div className="text-[11px] font-mono text-slate-400 truncate mt-1">{msg.payloadHex}</div>
                </div>
              ))}
              {messages.length === 0 && (
                <div className="text-center py-12 text-xs text-slate-500">
                  No ISO-TP diagnostic frames found in the active capture buffer.
                </div>
              )}
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col space-y-4">
            <h3 className="text-xs font-semibold text-slate-300">Message Inspector</h3>

            {selectedMsg ? (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between bg-slate-950 p-2.5 rounded-lg border border-slate-800">
                  <span className="text-slate-400">Transport Framing</span>
                  <div className="flex items-center space-x-1.5 font-mono">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                      selectedMsg.isFd
                        ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                        : 'bg-slate-800 text-slate-300 border-slate-700'
                    }`}>
                      {selectedMsg.isFd ? 'ISO 15765-2 CAN FD' : 'ISO 15765-2 Classic'}
                    </span>
                    {selectedMsg.frameCount && (
                      <span className="text-[10px] text-slate-400">
                        ({selectedMsg.frameCount} {selectedMsg.frameCount === 1 ? 'frame' : 'frames'})
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  <span className="text-slate-400 block mb-1">Service / Protocol</span>
                  <div className="bg-slate-950 p-2.5 rounded-lg border border-slate-800 font-medium text-white">
                    {selectedMsg.serviceName || 'ISO-TP Stream'}
                  </div>
                </div>

                <div>
                  <span className="text-slate-400 block mb-1">Decoded Payload</span>
                  <div className="bg-slate-950 p-2.5 rounded-lg border border-slate-800 text-emerald-400 font-mono break-words">
                    {selectedMsg.decodedText}
                  </div>
                </div>

                <div>
                  <span className="text-slate-400 block mb-1">
                    Reassembled Hex Payload ({selectedMsg.byteLength ?? selectedMsg.payloadHex.split(' ').filter(Boolean).length} bytes)
                  </span>
                  <div className="bg-slate-950 p-2.5 rounded-lg border border-slate-800 font-mono text-slate-300 break-all max-h-48 overflow-y-auto">
                    {selectedMsg.payloadHex}
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-center py-12 text-slate-500 text-xs">Select a message to inspect payload bytes</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
