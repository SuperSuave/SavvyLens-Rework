import React, { useState, useEffect, useCallback } from 'react';
import { Layers, RefreshCw } from 'lucide-react';
import { Button, Card, Chip, Label, Switch } from '@heroui/react';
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
    <div className="flex flex-1 flex-col overflow-y-auto bg-background p-6 text-foreground">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-separator pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
              <Layers className="size-5 text-accent" />
              <span>ISO-TP Multi-Frame Protocol Decoder (Classic & CAN FD)</span>
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Reassembles ISO 15765-2 Single Frames (including CAN FD extended SF &gt;7B), 12-bit/32-bit First Frames, and Consecutive Frames
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center rounded-lg border border-border bg-surface px-3 py-1.5">
              <Switch size="sm" isSelected={extendedAddressing} onChange={setExtendedAddressing}>
                <Switch.Content>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                  <Label className="text-xs">Extended Addressing</Label>
                </Switch.Content>
              </Switch>
            </div>

            <Button size="sm" variant="primary" onPress={handleInterpret}>
              <RefreshCw className="size-4" />
              Interpret Captured Frames
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Card className="flex flex-col p-5 lg:col-span-2">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-foreground">Decoded ISO-TP Messages ({messages.length})</h3>
              <span className="font-mono text-[11px] text-muted">
                {messages.filter(m => m.isFd).length} CAN FD • {messages.filter(m => !m.isFd).length} Classic
              </span>
            </div>

            <div className="max-h-[420px] flex-1 space-y-2 overflow-auto">
              {messages.map(msg => {
                const isSelected = selectedMsg?.id === msg.id;
                return (
                  <button
                    type="button"
                    key={msg.id}
                    onClick={() => setSelectedMsg(msg)}
                    className={`w-full cursor-pointer rounded-lg border p-3 text-left transition ${
                      isSelected
                        ? 'border-accent/50 bg-accent-soft text-foreground'
                        : 'border-border bg-background-secondary/60 text-foreground/85 hover:border-border-secondary'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 font-mono text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`font-bold ${isSelected ? 'text-accent' : 'text-foreground'}`}>{msg.sourceId} → {msg.targetId}</span>
                        {msg.isFd && (
                          <Chip size="sm" variant="soft" color="accent">
                            <Chip.Label className="font-bold">CAN FD</Chip.Label>
                          </Chip>
                        )}
                        {msg.byteLength !== undefined && (
                          <span className="text-[10px] text-muted">
                            {msg.byteLength}B{msg.frameCount && msg.frameCount > 1 ? ` (${msg.frameCount} frames)` : ' (SF)'}
                          </span>
                        )}
                      </div>
                      <span className="text-muted">+{msg.timestamp.toFixed(3)}s</span>
                    </div>
                    <div className="font-sans text-xs font-medium text-foreground">{msg.decodedText}</div>
                    <div className="mt-1 truncate font-mono text-[11px] text-muted">{msg.payloadHex}</div>
                  </button>
                );
              })}
              {messages.length === 0 && (
                <div className="py-12 text-center text-xs text-muted">
                  No ISO-TP diagnostic frames found in the active capture buffer.
                </div>
              )}
            </div>
          </Card>

          <Card className="flex flex-col space-y-4 p-5">
            <h3 className="text-xs font-semibold text-foreground">Message Inspector</h3>

            {selectedMsg ? (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-2.5">
                  <span className="text-muted">Transport Framing</span>
                  <div className="flex items-center gap-1.5 font-mono">
                    <Chip size="sm" variant="soft" color={selectedMsg.isFd ? 'accent' : 'default'}>
                      <Chip.Label className="font-bold">
                        {selectedMsg.isFd ? 'ISO 15765-2 CAN FD' : 'ISO 15765-2 Classic'}
                      </Chip.Label>
                    </Chip>
                    {selectedMsg.frameCount && (
                      <span className="text-[10px] text-muted">
                        ({selectedMsg.frameCount} {selectedMsg.frameCount === 1 ? 'frame' : 'frames'})
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  <span className="mb-1 block text-muted">Service / Protocol</span>
                  <div className="rounded-lg border border-border bg-background p-2.5 font-medium text-foreground">
                    {selectedMsg.serviceName || 'ISO-TP Stream'}
                  </div>
                </div>

                <div>
                  <span className="mb-1 block text-muted">Decoded Payload</span>
                  <div className="break-words rounded-lg border border-border bg-background p-2.5 font-mono text-success">
                    {selectedMsg.decodedText}
                  </div>
                </div>

                <div>
                  <span className="mb-1 block text-muted">
                    Reassembled Hex Payload ({selectedMsg.byteLength ?? selectedMsg.payloadHex.split(' ').filter(Boolean).length} bytes)
                  </span>
                  <div className="max-h-48 overflow-y-auto break-all rounded-lg border border-border bg-background p-2.5 font-mono text-foreground/80">
                    {selectedMsg.payloadHex}
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-muted">Select a message to inspect payload bytes</div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
};
