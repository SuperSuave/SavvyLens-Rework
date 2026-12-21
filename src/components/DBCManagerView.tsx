import React, { useState, useRef } from 'react';
import { Database, CheckCircle, Upload } from 'lucide-react';
import { Alert, Button, Card, Chip, Input, Label, ListBox, Select, Switch } from '@heroui/react';
import { DBCMessage } from '../types';
import { parseDbcContent } from '../utils/logParser';
import { CAN_FD_VALID_LENGTHS, getSignalByteSpan } from '../utils/canFd';

interface DBCManagerViewProps {
  dbcMessages: DBCMessage[];
  setDbcMessages: React.Dispatch<React.SetStateAction<DBCMessage[]>>;
}

export const DBCManagerView: React.FC<DBCManagerViewProps> = ({ dbcMessages, setDbcMessages }) => {
  const [selectedMsgIndex, setSelectedMsgIndex] = useState<number>(0);
  const [newMsgName, setNewMsgName] = useState('');
  const [newMsgId, setNewMsgId] = useState('');
  const [newMsgSender, setNewMsgSender] = useState('');
  const [newMsgDlc, setNewMsgDlc] = useState<number>(8);
  const [newMsgIsFd, setNewMsgIsFd] = useState<boolean>(false);
  const [importError, setImportError] = useState<string | null>(null);
  const dbcFileInputRef = useRef<HTMLInputElement>(null);

  const handleDbcFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const text = ev.target?.result as string;
        const parsed = parseDbcContent(text);
        if (parsed.length === 0) {
          setImportError('No valid BO_ or SG_ message definitions found in DBC file.');
          return;
        }
        setDbcMessages(prev => {
          const newIds = new Set(parsed.map(m => m.hexId.toLowerCase()));
          return [...parsed, ...prev.filter(m => !newIds.has(m.hexId.toLowerCase()))];
        });
        setSelectedMsgIndex(0);
      } catch (err: any) {
        setImportError(err.message || 'Failed to parse DBC file.');
      }
    };
    reader.readAsText(file);
  };

  const currentMsg = dbcMessages[selectedMsgIndex];

  const handleAddMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMsgName || !newMsgId) return;
    const decId = parseInt(newMsgId.startsWith('0x') ? newMsgId : '0x' + newMsgId, 16) || parseInt(newMsgId, 10);
    const hexId = '0x' + decId.toString(16).toUpperCase();
    const effectiveFd = newMsgIsFd || newMsgDlc > 8;

    const newMsg: DBCMessage = {
      id: decId,
      hexId,
      name: newMsgName,
      dlc: newMsgDlc,
      isFd: effectiveFd,
      isExtended: decId > 0x7ff,
      sender: newMsgSender || 'ECU',
      signals: [
        { name: 'DefaultSignal', startBit: 0, length: 8, isBigEndian: false, isSigned: false, factor: 1, offset: 0, min: 0, max: 255, unit: 'count', receiver: ['All'] }
      ]
    };

    setDbcMessages([...dbcMessages, newMsg]);
    setNewMsgName('');
    setNewMsgId('');
    setNewMsgSender('');
    setNewMsgDlc(8);
    setNewMsgIsFd(false);
  };

  return (
    <div className="flex flex-1 overflow-hidden bg-background text-foreground">
      {/* Left Message List */}
      <div className="flex w-80 flex-col border-r border-border bg-surface">
        <div className="flex items-center justify-between border-b border-separator p-3">
          <div className="flex items-center gap-2">
            <Database className="size-4 text-accent" />
            <h2 className="text-sm font-bold text-foreground">DBC Messages</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              ref={dbcFileInputRef}
              type="file"
              accept=".dbc,.json"
              className="hidden"
              onChange={handleDbcFileUpload}
            />
            <span title="Import .dbc database" className="inline-flex">
              <Button
                size="sm"
                variant="secondary"
                onPress={() => dbcFileInputRef.current?.click()}
              >
                <Upload className="size-3.5" />
                Import
              </Button>
            </span>
            <Chip size="sm" variant="soft" color="accent">
              <Chip.Label>{dbcMessages.length}</Chip.Label>
            </Chip>
          </div>
        </div>

        {importError && (
          <div className="mx-2 mt-2">
            <Alert status="danger">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Description>{importError}</Alert.Description>
              </Alert.Content>
            </Alert>
          </div>
        )}

        <div className="flex-1 space-y-1 overflow-auto p-2">
          {dbcMessages.map((msg, idx) => {
            const isFdMsg = Boolean(msg.isFd || msg.dlc > 8);
            const isSelected = selectedMsgIndex === idx;
            return (
              <button
                type="button"
                key={`${msg.id}-${idx}`}
                onClick={() => setSelectedMsgIndex(idx)}
                className={`w-full cursor-pointer rounded-lg border p-2.5 text-left transition ${
                  isSelected
                    ? 'border-accent/40 bg-accent-soft text-foreground'
                    : 'border-border bg-background-secondary/60 text-foreground/85 hover:border-border-secondary hover:bg-surface-secondary'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className={`font-mono text-xs font-bold ${isSelected ? 'text-accent' : 'text-foreground'}`}>{msg.hexId}</span>
                    {isFdMsg && (
                      <Chip size="sm" variant="soft" color="accent">
                        <Chip.Label className="font-mono font-bold leading-none">FD</Chip.Label>
                      </Chip>
                    )}
                    {msg.isExtended && (
                      <Chip size="sm" variant="secondary">
                        <Chip.Label className="font-mono font-bold leading-none">EXT</Chip.Label>
                      </Chip>
                    )}
                  </div>
                  <Chip size="sm" variant="secondary">
                    <Chip.Label>{msg.sender}</Chip.Label>
                  </Chip>
                </div>
                <div className="mt-1 text-xs font-medium text-foreground">{msg.name}</div>
                <div className="mt-1 flex justify-between text-[11px] text-muted">
                  <span>DLC: {msg.dlc} bytes</span>
                  <span>{msg.signals.length} signals</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Add Message Form */}
        <form onSubmit={handleAddMessage} className="space-y-2 border-t border-separator bg-background p-3">
          <div className="text-xs font-semibold text-foreground">Add New DBC Message</div>
          <div className="grid grid-cols-2 gap-2">
            <Input
              aria-label="Message name"
              type="text"
              placeholder="Name (e.g. Radar_FD)"
              value={newMsgName}
              onChange={e => setNewMsgName(e.target.value)}
              className="h-8 px-2 text-xs"
            />
            <Input
              aria-label="Message ID"
              type="text"
              placeholder="ID (e.g. 0x2A0)"
              value={newMsgId}
              onChange={e => setNewMsgId(e.target.value)}
              className="h-8 px-2 font-mono text-xs"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <Select
              aria-label="DLC length"
              className="min-w-0 flex-1"
              value={String(newMsgDlc)}
              onChange={(key) => {
                if (key === null) return;
                const len = Number(key);
                setNewMsgDlc(len);
                if (len > 8) setNewMsgIsFd(true);
              }}
            >
              <Select.Trigger className="h-8 min-h-8 px-2 font-mono text-xs">
                <Select.Value />
                <Select.Indicator className="size-3.5" />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {CAN_FD_VALID_LENGTHS.filter(n => n > 0).map(n => (
                    <ListBox.Item key={n} id={String(n)} textValue={`${n} Bytes${n > 8 ? ' (FD)' : ''}`}>
                      {n} Bytes{n > 8 ? ' (FD)' : ''}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
            <Switch
              size="sm"
              isSelected={newMsgIsFd}
              onChange={(checked) => {
                setNewMsgIsFd(checked);
                if (!checked && newMsgDlc > 8) setNewMsgDlc(8);
              }}
            >
              <Switch.Content>
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                <Label className="font-mono text-xs">CAN FD</Label>
              </Switch.Content>
            </Switch>
          </div>
          <Button type="submit" size="sm" variant="primary" fullWidth>
            Add Message Definition
          </Button>
        </form>
      </div>

      {/* Right Signal Inspector */}
      <div className="flex flex-1 flex-col overflow-y-auto p-6">
        {currentMsg ? (
          <div className="max-w-3xl space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-separator pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono text-lg font-bold text-accent">{currentMsg.hexId}</span>
                  <h2 className="text-lg font-bold text-foreground">{currentMsg.name}</h2>
                  {(currentMsg.isFd || currentMsg.dlc > 8) && (
                    <Chip size="sm" variant="soft" color="accent">
                      <Chip.Label className="font-mono font-bold">CAN FD</Chip.Label>
                    </Chip>
                  )}
                  {currentMsg.isExtended && (
                    <Chip size="sm" variant="soft">
                      <Chip.Label className="font-mono font-bold">29-bit EXT</Chip.Label>
                    </Chip>
                  )}
                </div>
                <p className="mt-1 text-xs text-muted">
                  Sender: {currentMsg.sender} | DLC: {currentMsg.dlc} Bytes ({currentMsg.dlc * 8} bits)
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Chip size="sm" variant="soft" color="success">
                  <CheckCircle className="size-3.5" />
                  <Chip.Label>DBC Validated</Chip.Label>
                </Chip>
              </div>
            </div>

            <div>
              <h3 className="mb-3 flex items-center justify-between text-sm font-semibold text-foreground">
                <span>Signals in Message ({currentMsg.signals.length})</span>
                <span className="text-xs font-normal text-muted">Up to 512 bits • Motorola & Intel</span>
              </h3>

              <div className="space-y-3">
                {currentMsg.signals.map((sig, idx) => {
                  const span = getSignalByteSpan(sig);
                  const byteSpan = span.startByte === span.endByte ? `Byte D${span.startByte}` : `Bytes D${span.startByte}–D${span.endByte}`;

                  return (
                    <Card key={idx} className="space-y-3 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-sm font-bold text-foreground">{sig.name}</div>
                        <div className="flex items-center gap-2">
                          <Chip size="sm" variant="soft" color="accent">
                            <Chip.Label className="font-mono font-semibold">{byteSpan}</Chip.Label>
                          </Chip>
                          <Chip size="sm" variant="secondary">
                            <Chip.Label className="font-mono">Start Bit {sig.startBit} ({sig.length} bits)</Chip.Label>
                          </Chip>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-xs md:grid-cols-4">
                        <div className="rounded-md border border-border/70 bg-background p-2">
                          <span className="block text-[10px] text-muted">Factor / Scale</span>
                          <span className="font-mono font-medium text-foreground">{sig.factor}</span>
                        </div>
                        <div className="rounded-md border border-border/70 bg-background p-2">
                          <span className="block text-[10px] text-muted">Offset</span>
                          <span className="font-mono font-medium text-foreground">{sig.offset}</span>
                        </div>
                        <div className="rounded-md border border-border/70 bg-background p-2">
                          <span className="block text-[10px] text-muted">Range</span>
                          <span className="font-mono font-medium text-foreground">{sig.min} ~ {sig.max} {sig.unit}</span>
                        </div>
                        <div className="rounded-md border border-border/70 bg-background p-2">
                          <span className="block text-[10px] text-muted">Endianness</span>
                          <span className="font-mono font-medium text-foreground">{sig.isBigEndian ? 'Big (Motorola)' : 'Little (Intel)'}</span>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center text-muted">
            Select a message to inspect signals
          </div>
        )}
      </div>
    </div>
  );
};
