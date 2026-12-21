import React, { useState, useEffect } from 'react';
import { Zap, Play, Square, ShieldAlert } from 'lucide-react';
import { Alert, Button, Card, Input, Label, ListBox, Select, Switch, TextField } from '@heroui/react';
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
    <div className="flex flex-1 flex-col overflow-y-auto bg-background p-6 text-foreground">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-separator pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
              <Zap className="size-5 text-accent" />
              <span>CAN & CAN FD Bus Fuzzing & Bit Sweeper</span>
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Shotgun fuzzing and bit-sweep analysis across Classic CAN (64-bit) or CAN FD (up to 512-bit / 64-byte) payloads
            </p>
          </div>

          <Button
            variant={isFuzzing ? 'danger' : 'primary'}
            size="sm"
            onPress={() => setIsFuzzing(!isFuzzing)}
          >
            {isFuzzing ? <Square className="size-4" /> : <Play className="size-4" />}
            {isFuzzing ? 'STOP FUZZING (SAFETY)' : 'Start Fuzzing'}
          </Button>
        </div>

        <Alert status="danger">
          <Alert.Indicator>
            <ShieldAlert className="size-4" />
          </Alert.Indicator>
          <Alert.Content>
            <Alert.Title>Safety Warning</Alert.Title>
            <Alert.Description>
              Fuzzing can transmit unintended commands to vehicle ECUs. Ensure the vehicle is on a lift or in a safe stationary state before starting transmission.
            </Alert.Description>
          </Alert.Content>
        </Alert>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Card className="space-y-4 p-5">
            <h3 className="text-sm font-bold text-foreground">Fuzzing Parameters</h3>

            <div className="grid grid-cols-2 gap-3">
              <TextField fullWidth value={startId} onChange={setStartId}>
                <Label>Start ID</Label>
                <Input className="font-mono" />
              </TextField>
              <TextField fullWidth value={endId} onChange={setEndId}>
                <Label>End ID</Label>
                <Input className="font-mono" />
              </TextField>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <TextField
                fullWidth
                type="number"
                value={String(delayMs)}
                onChange={(v) => setDelayMs(Number(v))}
              >
                <Label>Delay (ms)</Label>
                <Input className="font-mono" />
              </TextField>
              <TextField
                fullWidth
                type="number"
                value={String(burstRate)}
                onChange={(v) => setBurstRate(Number(v))}
              >
                <Label>Burst Rate</Label>
                <Input className="font-mono" />
              </TextField>
            </div>

            {/* CAN FD Payload Configuration */}
            <div className="space-y-3 rounded-lg border border-border bg-background p-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Switch size="sm" isSelected={canFdMode} onChange={handleToggleCanFd}>
                  <Switch.Content>
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                    <Label>CAN FD Frames</Label>
                  </Switch.Content>
                </Switch>

                <Switch
                  size="sm"
                  isSelected={brsEnabled}
                  onChange={(checked) => {
                    setBrsEnabled(checked);
                    if (checked) setCanFdMode(true);
                  }}
                >
                  <Switch.Content>
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                    <Label>BRS</Label>
                  </Switch.Content>
                </Switch>
              </div>

              <Select
                className="w-full"
                value={String(payloadBytes)}
                onChange={(key) => {
                  if (key !== null) handlePayloadSizeChange(Number(key));
                }}
              >
                <Label>Payload Size (Bytes / Bits)</Label>
                <Select.Trigger className="font-mono">
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {FUZZ_PAYLOAD_SIZES.map(sz => {
                      const label = `${sz} Bytes (${sz * 8} bits)${sz > 8 ? ` — FD DLC ${lengthToDlc(sz)}` : ' — Classic'}`;
                      return (
                        <ListBox.Item key={sz} id={String(sz)} textValue={label}>
                          {label}
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      );
                    })}
                  </ListBox>
                </Select.Popover>
              </Select>
            </div>

            <div className="space-y-1 rounded-lg border border-border bg-background p-3 text-xs">
              <span className="block text-muted">Transmission Counter</span>
              <span className="block font-mono text-lg font-bold text-accent">{fuzzCount.toLocaleString()} frames</span>
              <span className="block font-mono text-[11px] text-muted">
                Mode: {canFdMode ? `CAN FD${brsEnabled ? ' + BRS' : ''}` : 'Classic CAN'} • {payloadBytes}B ({totalBits}b)
              </span>
            </div>
          </Card>

          <Card className="flex flex-col space-y-4 p-5 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-foreground">
                {payloadBytes}×8 Bit Fuzzing Matrix (Bytes D1–D{payloadBytes} • {totalBits} Bits)
              </h3>
              <span className="text-[11px] text-muted">
                Click bit cells or byte labels to toggle sweep mask (Green = Fuzzed)
              </span>
            </div>

            <div className="max-h-[440px] space-y-1.5 overflow-y-auto rounded-lg border border-border bg-background p-3">
              {Array.from({ length: payloadBytes }, (_, byteIdx) => {
                const startBit = byteIdx * 8;
                return (
                  <div key={byteIdx} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleByteRow(byteIdx)}
                      title={`Toggle all 8 bits in Byte D${byteIdx + 1}`}
                      className={`w-12 shrink-0 cursor-pointer rounded-md border py-1.5 font-mono text-[11px] font-bold transition ${
                        byteIdx >= 8
                          ? 'border-accent/30 bg-accent-soft text-accent hover:bg-accent-soft-hover'
                          : 'border-border bg-surface text-foreground hover:border-border-secondary'
                      }`}
                    >
                      D{byteIdx + 1}
                    </button>
                    <div className="grid flex-1 grid-cols-8 gap-1.5">
                      {Array.from({ length: 8 }, (_, bitOffset) => {
                        const bitIndex = startBit + bitOffset;
                        const active = bitGrid[bitIndex];
                        return (
                          <button
                            key={bitIndex}
                            type="button"
                            onClick={() => toggleBit(bitIndex)}
                            title={`Byte D${byteIdx + 1}, Bit ${bitIndex}`}
                            className={`flex h-8 cursor-pointer items-center justify-center rounded-md border font-mono text-[11px] font-bold transition ${
                              active
                                ? 'border-success bg-success text-success-foreground'
                                : 'border-border bg-surface text-muted hover:border-border-secondary hover:text-foreground'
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

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted">
              <span className="font-mono">Active Bits: <strong className="text-success">{activeBitCount}</strong> / {totalBits}</span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-auto min-h-0 px-1.5 py-0 text-xs text-accent"
                  onPress={() => setBitGrid(Array(totalBits).fill(true))}
                >
                  Select All Bits
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-auto min-h-0 px-1.5 py-0 text-xs text-muted"
                  onPress={() => setBitGrid(Array(totalBits).fill(false))}
                >
                  Clear All Bits
                </Button>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
};
