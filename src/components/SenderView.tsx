import React, { useState } from 'react';
import { Send, Shuffle, RotateCcw, Zap } from 'lucide-react';
import { Alert, Button, Card, Chip, Input, Label, ListBox, Select, Switch, TextArea, TextField } from '@heroui/react';
import { CAN_FD_VALID_LENGTHS, formatBitrate, lengthToDlc } from '../utils/canFd';
import { getBusBadgeClass, GlobalBusDescriptor } from '../utils/busManager';

interface SenderViewProps {
  globalBuses?: GlobalBusDescriptor[];
  onSendFrame: (
    id: string,
    data: number[],
    options?: { bus?: number; isFd?: boolean; brs?: boolean; esi?: boolean; intervalMs?: number }
  ) => void;
}

const formatBytesCsv = (bytes: number[]) =>
  bytes.map(b => (b & 0xff).toString(16).toUpperCase().padStart(2, '0')).join(', ');

export const SenderView: React.FC<SenderViewProps> = ({ globalBuses = [], onSendFrame }) => {
  const [canId, setCanId] = useState('0x123');
  const [targetBus, setTargetBus] = useState<number>(globalBuses[0]?.globalBus ?? 0);
  const [isFd, setIsFd] = useState(false);
  const [brs, setBrs] = useState(false);
  const [esi, setEsi] = useState(false);
  const [dlc, setDlc] = useState(8);
  const [dataBytes, setDataBytes] = useState('01, 02, 03, 04, 05, 06, 07, 08');
  const [intervalMs, setIntervalMs] = useState(0);
  const [sentHistory, setSentHistory] = useState<string[]>([]);

  const selectedBusDesc = globalBuses.find(b => b.globalBus === targetBus) ?? globalBuses[0];
  const effectiveBus = selectedBusDesc ? selectedBusDesc.globalBus : targetBus;
  const firstFdBus = globalBuses.find(b => b.canFdEnabled);
  const hasFdBusMismatch = Boolean(selectedBusDesc && !selectedBusDesc.canFdEnabled && (isFd || dlc > 8));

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
      bus: effectiveBus,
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
      `[${new Date().toLocaleTimeString()}] can${effectiveBus} ${flagTags} ${canId} (${bytes.length}B) [${hexPreview}]`,
      ...prev.slice(0, 19),
    ]);
  };

  const previewBytes = parseCurrentBytes(dlc);
  const rawDlcCode = lengthToDlc(dlc);

  return (
    <div className="flex flex-1 flex-col overflow-y-auto bg-background p-6 text-foreground">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-separator pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
              <Send className="size-5 text-accent" />
              <span>Custom Frame Sender & CAN FD Injector</span>
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Craft and transmit Classic CAN (0–8 bytes) or CAN FD (up to 64 bytes with BRS/ESI) frames
            </p>
          </div>
          {isFd && (
            <div className="flex items-center gap-1.5 font-mono text-[11px]">
              <Chip size="sm" variant="soft" color="accent">
                <Chip.Label className="font-bold">CAN FD</Chip.Label>
              </Chip>
              {brs && (
                <Chip size="sm" variant="soft" color="warning">
                  <Chip.Label className="font-bold">BRS</Chip.Label>
                </Chip>
              )}
              {esi && (
                <Chip size="sm" variant="soft" color="danger">
                  <Chip.Label className="font-bold">ESI</Chip.Label>
                </Chip>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          <Card className="space-y-4 p-5 md:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-bold text-foreground">Frame Transmission Parameters</div>
              <span className="font-mono text-[11px] text-muted">
                Raw DLC Code: <strong className="text-accent">{rawDlcCode}</strong> ({dlc}B)
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <TextField fullWidth value={canId} onChange={setCanId}>
                <Label>CAN ID (Hex)</Label>
                <Input className="font-mono" />
              </TextField>

              <Select
                aria-label="Target Bus Channel"
                className="w-full"
                value={String(effectiveBus)}
                onChange={(key) => {
                  if (key !== null) setTargetBus(Number(key));
                }}
              >
                <Label>Target Bus Channel</Label>
                <Select.Trigger className="font-mono whitespace-nowrap">
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {globalBuses.length > 0 ? (
                      globalBuses.map(b => {
                        const mode = b.canFdEnabled
                          ? `FD ${formatBitrate(b.baudRate)}/${formatBitrate(b.dataBitrate || 2000000)}`
                          : `Classic ${formatBitrate(b.baudRate)}`;
                        const label = `can${b.globalBus} · ${mode}`;
                        return (
                          <ListBox.Item key={b.globalBus} id={String(b.globalBus)} textValue={label}>
                            {label}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        );
                      })
                    ) : (
                      <ListBox.Item id="0" textValue="can0 — Classic CAN">
                        can0 — Classic CAN
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    )}
                  </ListBox>
                </Select.Popover>
              </Select>

              <Select
                className="w-full"
                value={String(dlc)}
                onChange={(key) => {
                  if (key !== null) handleDlcChange(Number(key));
                }}
              >
                <Label>Payload Length (DLC)</Label>
                <Select.Trigger className="font-mono">
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {CAN_FD_VALID_LENGTHS.map(n => {
                      const code = lengthToDlc(n);
                      const label = `${n} ${n === 1 ? 'Byte' : 'Bytes'}${n > 8 ? ` (FD DLC ${code})` : ''}`;
                      return (
                        <ListBox.Item key={n} id={String(n)} textValue={label}>
                          {label}
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      );
                    })}
                  </ListBox>
                </Select.Popover>
              </Select>
            </div>

            {selectedBusDesc && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${getBusBadgeClass(selectedBusDesc.globalBus, selectedBusDesc.canFdEnabled)}`}>
                  can{selectedBusDesc.globalBus}
                </span>
                <span className="text-muted">
                  {selectedBusDesc.connectionName} · {selectedBusDesc.label} ·{' '}
                  <strong className="text-foreground">
                    {selectedBusDesc.canFdEnabled
                      ? `CAN FD ${formatBitrate(selectedBusDesc.baudRate)} / ${formatBitrate(selectedBusDesc.dataBitrate || 2000000)}`
                      : `Classic CAN ${formatBitrate(selectedBusDesc.baudRate)}`}
                  </strong>
                </span>
              </div>
            )}

            {hasFdBusMismatch && (
              <Alert status="warning" role="alert">
                <Alert.Indicator />
                <Alert.Content className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <Alert.Title>CAN FD selected on Classic-only bus</Alert.Title>
                    <Alert.Description>
                      can{effectiveBus} ({selectedBusDesc?.label}) is configured for Classic CAN only. CAN FD frames require an FD-enabled channel.
                    </Alert.Description>
                  </div>
                  {firstFdBus && (
                    <Button
                      size="sm"
                      variant="primary"
                      onPress={() => setTargetBus(firstFdBus.globalBus)}
                    >
                      Switch to can{firstFdBus.globalBus} (CAN FD)
                    </Button>
                  )}
                </Alert.Content>
              </Alert>
            )}

            {/* CAN FD Flags Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background p-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                <Switch size="sm" isSelected={isFd} onChange={handleToggleFd}>
                  <Switch.Content>
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                    <Label>CAN FD (FDF)</Label>
                  </Switch.Content>
                </Switch>

                <Switch size="sm" isSelected={brs} onChange={handleToggleBrs}>
                  <Switch.Content>
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                    <Label>Bit Rate Switch (BRS)</Label>
                  </Switch.Content>
                </Switch>

                <Switch size="sm" isSelected={esi} onChange={handleToggleEsi}>
                  <Switch.Content>
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                    <Label>ESI</Label>
                  </Switch.Content>
                </Switch>
              </div>

              <div className="flex items-center gap-1.5">
                <span title="Fill sequential 01..NN bytes" className="inline-flex">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-7 min-h-0 px-2 font-mono text-[11px]"
                    onPress={handleFillPattern}
                  >
                    <Zap className="size-3 text-accent" />
                    01..NN
                  </Button>
                </span>
                <span title="Fill random hex payload" className="inline-flex">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-7 min-h-0 px-2 font-mono text-[11px]"
                    onPress={handleRandomize}
                  >
                    <Shuffle className="size-3 text-success" />
                    Random
                  </Button>
                </span>
                <span title="Zero-fill payload" className="inline-flex">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-7 min-h-0 px-2 font-mono text-[11px]"
                    onPress={handleZeroFill}
                  >
                    <RotateCcw className="size-3 text-muted" />
                    Zero
                  </Button>
                </span>
              </div>
            </div>

            <TextField fullWidth value={dataBytes} onChange={setDataBytes}>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <Label>Data Bytes (D1–D{dlc}, Hex separated by comma or space)</Label>
                <span className="font-mono text-[10px] text-muted">
                  {dlc > 0 ? `D1 through D${dlc}` : 'Zero-length payload'}
                </span>
              </div>
              <TextArea
                rows={dlc > 16 ? 3 : 2}
                placeholder="01, 02, 03, 04, 05, 06, 07, 08"
                className="font-mono"
              />
            </TextField>

            {/* D1-D64 Wrapped Byte Visualizer */}
            {dlc > 0 && (
              <div className="grid max-h-60 grid-cols-4 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-8">
                {previewBytes.map((val, idx) => (
                  <div
                    key={idx}
                    className={`rounded-md border p-1.5 text-center font-mono ${
                      idx >= 8
                        ? 'border-accent/30 bg-accent-soft'
                        : 'border-border bg-background'
                    }`}
                  >
                    <span className="block text-[9px] text-muted">D{idx + 1}</span>
                    <span className={`text-xs font-bold ${idx >= 8 ? 'text-accent' : 'text-foreground'}`}>
                      0x{val.toString(16).toUpperCase().padStart(2, '0')}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <TextField
              fullWidth
              type="number"
              value={String(intervalMs)}
              onChange={(v) => setIntervalMs(Number(v))}
            >
              <Label>Cyclic Interval (0 for single shot)</Label>
              <div className="flex items-center gap-3">
                <Input className="font-mono" placeholder="Interval in ms" />
                <span className="whitespace-nowrap text-xs text-muted">ms</span>
              </div>
            </TextField>

            <div className="flex space-x-3 pt-2">
              <Button fullWidth variant="primary" onPress={handleSend}>
                <Send className="size-4" />
                Transmit {isFd ? 'CAN FD ' : ''}Frame on can{effectiveBus} ({dlc}B{brs ? ' • BRS' : ''})
              </Button>
            </div>
          </Card>

          {/* Transmission History */}
          <Card className="flex flex-col p-5">
            <div className="mb-3 flex items-center justify-between text-sm font-bold text-foreground">
              <span>Transmission Log</span>
              <span className="font-mono text-[10px] font-normal text-muted">{sentHistory.length} sent</span>
            </div>
            <div className="max-h-[420px] flex-1 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-background p-3 font-mono text-[11px] text-muted">
              {sentHistory.length === 0 ? (
                <span className="text-muted/70">No frames transmitted yet.</span>
              ) : (
                sentHistory.map((item, i) => (
                  <div key={i} className="break-all border-b border-separator pb-1 text-accent last:border-0">
                    {item}
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
};
