import React, { useState } from 'react';
import {
  Bookmark as BookmarkIcon, Plus, Trash2, Clock, Tag,
  Zap, Radio, Filter, Sparkles, Download,
  Sliders, Play, Crosshair
} from 'lucide-react';
import {
  Button, Card, Checkbox, Chip, Input, Label, ListBox, Select, TextArea, TextField
} from '@heroui/react';
import { Bookmark, CANFrame, CANMessageTrigger } from '../types';

export interface AutoArmConfig {
  enabled: boolean;
  autoDisableOnTrigger: boolean;
  deltaWindowMs: number;
  triggerCondition: 'any_new_id' | 'payload_change' | 'manual';
}

interface BookmarkManagerViewProps {
  bookmarks: Bookmark[];
  onAddBookmark: (
    title?: string,
    description?: string,
    triggerMode?: 'Manual' | 'Shortcut' | 'Auto-Armed' | 'CAN-Triggered',
    extraData?: Partial<Bookmark>
  ) => Bookmark;
  onDeleteBookmark: (id: string) => void;
  onClearBookmarks: () => void;
  autoArm: AutoArmConfig;
  setAutoArm: React.Dispatch<React.SetStateAction<AutoArmConfig>>;
  frames: CANFrame[];
  onSelectFilterId?: (id: string) => void;
  canTriggers: CANMessageTrigger[];
  setCanTriggers: React.Dispatch<React.SetStateAction<CANMessageTrigger[]>>;
  onSimulateCanTrigger: (trigger: CANMessageTrigger) => void;
}

const MATCH_CONDITIONS: { id: 'equals' | 'mask_set' | 'changed' | 'any_message'; label: string }[] = [
  { id: 'equals', label: 'Byte Equals Expected Value' },
  { id: 'mask_set', label: 'Bitmask Match (AND != 0)' },
  { id: 'changed', label: 'Byte Mutated / Changed' },
  { id: 'any_message', label: 'Any Frame on this ID' },
];

const TRIGGER_PRESETS: { label: string; name: string; canId: string; byteNum: number; condition: 'equals' | 'mask_set' | 'changed' | 'any_message'; hex: string }[] = [
  { label: 'Steering Wheel Button (0x156 • Byte D1=0x24)', name: 'Steering Wheel Button', canId: '0x156', byteNum: 1, condition: 'equals', hex: '0x24' },
  { label: 'Brake Pedal Switch (0x201 • Byte D4=0x02)', name: 'Brake Switch Closed', canId: '0x201', byteNum: 4, condition: 'equals', hex: '0x02' },
  { label: 'Turn Signal Stalk (0x180 • Byte D2=0x10)', name: 'Turn Signal Stalk Left', canId: '0x180', byteNum: 2, condition: 'equals', hex: '0x10' },
  { label: 'ABS Pulse Event (0x320 • Byte D5=0x01)', name: 'ABS Pulse Flag', canId: '0x320', byteNum: 5, condition: 'equals', hex: '0x01' },
  { label: 'ADAS Radar FD (0x2A0 • Byte D16=0x07)', name: 'ADAS Radar FD Target Alert', canId: '0x2A0', byteNum: 16, condition: 'equals', hex: '0x07' },
];

export const BookmarkManagerView: React.FC<BookmarkManagerViewProps> = ({
  bookmarks,
  onAddBookmark,
  onDeleteBookmark,
  onClearBookmarks,
  autoArm,
  setAutoArm,
  frames,
  onSelectFilterId,
  canTriggers,
  setCanTriggers,
  onSimulateCanTrigger
}) => {
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [selectedBookmark, setSelectedBookmark] = useState<Bookmark | null>(null);

  // New Trigger Form State
  const [isAddingTrigger, setIsAddingTrigger] = useState(false);
  const [triggerName, setTriggerName] = useState('Steering Wheel Button');
  const [triggerCanId, setTriggerCanId] = useState('0x156');
  const [targetByte, setTargetByte] = useState<number>(1); // 1 to 64 (D1 to D64) or 0 for Any
  const [triggerCondition, setTriggerCondition] = useState<'equals' | 'mask_set' | 'changed' | 'any_message'>('equals');
  const [expectedHex, setExpectedHex] = useState('0x24');
  const [maskHex, setMaskHex] = useState('0xFF');
  const [triggerAutoDisable, setTriggerAutoDisable] = useState(false);
  const [triggerCooldownMs, setTriggerCooldownMs] = useState(800);

  const currentTimestamp = frames.length > 0 ? frames[frames.length - 1].timestamp : 0;

  const handleManualAdd = (e: React.FormEvent) => {
    e.preventDefault();
    onAddBookmark(newTitle || undefined, newDesc || undefined, 'Manual');
    setNewTitle('');
    setNewDesc('');
  };

  const handleToggleAutoArm = () => {
    setAutoArm(prev => ({
      ...prev,
      enabled: !prev.enabled
    }));
  };

  const handleExportBookmarks = () => {
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(bookmarks, null, 2));
    const dlAnchorElem = document.createElement('a');
    dlAnchorElem.setAttribute("href", dataStr);
    dlAnchorElem.setAttribute("download", `savvylens_bookmarks_${Date.now()}.json`);
    dlAnchorElem.click();
  };

  const handleToggleTrigger = (id: string) => {
    setCanTriggers(prev => prev.map(t => t.id === id ? { ...t, enabled: !t.enabled } : t));
  };

  const handleDeleteTrigger = (id: string) => {
    setCanTriggers(prev => prev.filter(t => t.id !== id));
  };

  const handleCreateTrigger = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = triggerCanId.startsWith('0x') || triggerCanId.startsWith('0X')
      ? triggerCanId
      : `0x${triggerCanId}`;

    const newTrig: CANMessageTrigger = {
      id: 'trig-' + Date.now(),
      name: triggerName.trim() || 'Mapped CAN Trigger',
      enabled: true,
      canId: cleanId,
      targetByte, // 1 to 64 (D1 to D64) or 0 for Any
      condition: triggerCondition,
      expectedHex: expectedHex.startsWith('0x') ? expectedHex : `0x${expectedHex}`,
      maskHex: maskHex.startsWith('0x') ? maskHex : `0x${maskHex}`,
      autoDisableOnTrigger: triggerAutoDisable,
      cooldownMs: triggerCooldownMs,
      notes: `Targeting CAN ID ${cleanId} on Byte ${targetByte === 0 ? 'Any' : `D${targetByte}`}`
    };

    setCanTriggers(prev => [...prev, newTrig]);
    setIsAddingTrigger(false);
  };

  const applyTriggerPreset = (name: string, canId: string, byteNum: number, condition: 'equals' | 'mask_set' | 'changed' | 'any_message', hex: string) => {
    setTriggerName(name);
    setTriggerCanId(canId);
    setTargetByte(byteNum);
    setTriggerCondition(condition);
    setExpectedHex(hex);
    setIsAddingTrigger(true);
  };

  return (
    <div className="flex flex-1 flex-col overflow-y-auto bg-background p-6 text-foreground">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        {/* Header with SavvyLens Originator Attribution */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-separator pb-4">
          <div className="flex items-center gap-2.5">
            <div className="rounded-lg border border-accent/30 bg-accent-soft p-2 text-accent">
              <BookmarkIcon className="size-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-foreground">SavvyLens Event Bookmarks & CAN Trigger Sync</h2>
                <Chip size="sm" variant="soft" color="accent">
                  <Chip.Label>Timeline Engine</Chip.Label>
                </Chip>
              </div>
              <p className="mt-0.5 text-xs text-muted">
                Map known CAN messages (e.g. steering wheel buttons, pedals) to trigger bookmarks, plus key shortcuts [B] and Auto-Arm temporal delta correlation.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <Button
              size="sm"
              variant="primary"
              onPress={() => onAddBookmark(undefined, undefined, 'Manual')}
            >
              <Plus className="size-3.5" />
              Drop Bookmark Now (+{currentTimestamp.toFixed(2)}s)
            </Button>
            {bookmarks.length > 0 && (
              <Button size="sm" variant="secondary" onPress={handleExportBookmarks}>
                <Download className="size-3.5" />
                Export
              </Button>
            )}
          </div>
        </div>

        {/* Control Deck: 3 System Modules */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {/* Quick Shortcut Card */}
          <Card className="flex flex-col justify-between p-4">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Sparkles className="size-4 text-warning" />
                  <span>Global Shortcut</span>
                </span>
                <Chip size="sm" variant="secondary">
                  <Chip.Label className="font-mono font-bold text-accent">Key: [B]</Chip.Label>
                </Chip>
              </div>
              <p className="pt-1 text-xs text-muted">
                Press <strong className="text-foreground">B</strong> anywhere in SavvyLens to instantaneously drop a timeline bookmark without taking your hands off vehicle testing.
              </p>
            </div>
            <div className="mt-3 flex items-center gap-1 text-[11px] text-muted">
              <Clock className="size-3" />
              <span>Current Bus Time: +{currentTimestamp.toFixed(3)}s</span>
            </div>
          </Card>

          {/* Auto-Arm / Auto-Disable Subsystem */}
          <Card
            className={`flex flex-col justify-between p-4 transition ${
              autoArm.enabled
                ? 'border-success/40 bg-background-secondary'
                : ''
            }`}
          >
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Radio className={`size-4 ${autoArm.enabled ? 'animate-pulse text-success' : 'text-muted'}`} />
                  <span>SavvyLens Auto-Arm Engine</span>
                </span>
                <Chip size="sm" variant="soft" color={autoArm.enabled ? 'success' : 'default'}>
                  <Chip.Label className="font-semibold">{autoArm.enabled ? 'ARMED' : 'DISARMED'}</Chip.Label>
                </Chip>
              </div>
              <p className="pt-1 text-xs text-muted">
                Arms SavvyLens to automatically capture a bookmark the moment physical vehicle actuation introduces new CAN IDs.
              </p>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-separator pt-2">
              <Checkbox
                isSelected={autoArm.autoDisableOnTrigger}
                onChange={(checked: boolean) => setAutoArm(prev => ({ ...prev, autoDisableOnTrigger: checked }))}
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  <Label className="text-xs">Auto-Disable on Fire</Label>
                </Checkbox.Content>
              </Checkbox>
              <Button
                size="sm"
                variant={autoArm.enabled ? 'danger' : 'primary'}
                onPress={handleToggleAutoArm}
              >
                {autoArm.enabled ? 'Disarm' : 'Arm Detector'}
              </Button>
            </div>
          </Card>

          {/* Temporal Delta Correlation Window */}
          <Card className="flex flex-col justify-between p-4">
            <div className="space-y-1">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Zap className="size-4 text-accent" />
                <span>Correlation Delta Window (±Δt)</span>
              </span>
              <p className="pt-1 text-xs text-muted">
                Time window around each bookmark to scan for newly introduced CAN IDs and concurrent payload mutations.
              </p>
            </div>

            <div className="mt-3 flex items-center gap-1.5 border-t border-separator pt-2">
              {[100, 250, 500, 1000].map(ms => (
                <Button
                  key={ms}
                  size="sm"
                  variant={autoArm.deltaWindowMs === ms ? 'primary' : 'secondary'}
                  onPress={() => setAutoArm(prev => ({ ...prev, deltaWindowMs: ms }))}
                  className="h-7 flex-1 px-0 font-mono text-[11px] font-medium"
                >
                  ±{ms}ms
                </Button>
              ))}
            </div>
          </Card>
        </div>

        {/* SECTION: Mapped CAN Message Triggers (Steering Wheel / Button Sync) */}
        <Card className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-separator pb-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="rounded-md border border-accent/30 bg-accent-soft p-1.5 text-accent">
                  <Crosshair className="size-4" />
                </div>
                <h3 className="flex flex-wrap items-center gap-2 text-sm font-bold text-foreground">
                  <span>Mapped CAN Message Triggers (Steering Wheel & Sensor Sync)</span>
                  <Chip size="sm" variant="soft" color="accent">
                    <Chip.Label className="font-mono">{canTriggers.filter(t => t.enabled).length} Active</Chip.Label>
                  </Chip>
                </h3>
              </div>
              <p className="mt-0.5 text-xs text-muted">
                Map specific CAN messages (e.g. steering wheel button push, pedal switch) to automatically drop and sync bookmarks when incoming frames match.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant={isAddingTrigger ? 'secondary' : 'primary'}
                onPress={() => setIsAddingTrigger(!isAddingTrigger)}
              >
                <Plus className="size-3.5" />
                {isAddingTrigger ? 'Close Builder' : 'Map New CAN Trigger'}
              </Button>
            </div>
          </div>

          {/* Quick Presets Bar */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs">
            <span className="whitespace-nowrap text-[11px] font-medium text-muted">Quick Presets:</span>
            {TRIGGER_PRESETS.map(preset => (
              <Button
                key={preset.label}
                size="sm"
                variant="secondary"
                className="h-7 whitespace-nowrap px-2.5 text-[11px] font-normal"
                onPress={() => applyTriggerPreset(preset.name, preset.canId, preset.byteNum, preset.condition, preset.hex)}
              >
                {preset.label}
              </Button>
            ))}
          </div>

          {/* Add / Edit CAN Trigger Form */}
          {isAddingTrigger && (
            <form onSubmit={handleCreateTrigger} className="space-y-4 rounded-lg border border-accent/30 bg-background p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator pb-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Sliders className="size-3.5 text-accent" />
                  <span>Configure CAN Message Trigger Mapping</span>
                </span>
                <span className="text-[11px] text-muted">Bytes evaluated as D1 through D64 (Classic & CAN FD)</span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <TextField fullWidth isRequired value={triggerName} onChange={setTriggerName}>
                  <Label>Trigger / Button Name</Label>
                  <Input placeholder="e.g. Steering Wheel Cruise Button" />
                </TextField>

                <TextField fullWidth isRequired value={triggerCanId} onChange={setTriggerCanId}>
                  <Label>CAN ID (Hex)</Label>
                  <Input placeholder="e.g. 0x156 or 0x2A0" className="font-mono" />
                </TextField>

                <Select
                  className="w-full"
                  value={String(targetByte)}
                  onChange={(key) => {
                    if (key !== null) setTargetByte(Number(key));
                  }}
                >
                  <Label>Target Byte (D1–D64)</Label>
                  <Select.Trigger className="font-mono">
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {Array.from({ length: 64 }, (_, i) => i + 1).map(n => {
                        const label = `Byte D${n}${n === 1 ? ' (First Byte)' : n > 8 ? ' (CAN FD)' : ''}`;
                        return (
                          <ListBox.Item key={n} id={String(n)} textValue={label}>
                            {label}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        );
                      })}
                      <ListBox.Item id="0" textValue="Any Byte (Any Message on ID)">
                        Any Byte (Any Message on ID)
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    </ListBox>
                  </Select.Popover>
                </Select>

                <Select
                  className="w-full"
                  value={triggerCondition}
                  onChange={(key) => {
                    if (key !== null) setTriggerCondition(String(key) as typeof triggerCondition);
                  }}
                >
                  <Label>Match Condition</Label>
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {MATCH_CONDITIONS.map(opt => (
                        <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                          {opt.label}
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
              </div>

              {triggerCondition !== 'any_message' && triggerCondition !== 'changed' && (
                <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-3">
                  <TextField fullWidth value={expectedHex} onChange={setExpectedHex}>
                    <Label>Expected Hex Value</Label>
                    <Input placeholder="e.g. 0x24 or 01" className="font-mono" />
                  </TextField>

                  <TextField fullWidth value={maskHex} onChange={setMaskHex}>
                    <Label>Bitmask (Optional, Hex)</Label>
                    <Input placeholder="e.g. 0xFF or 0x01" className="font-mono" />
                  </TextField>

                  <TextField
                    fullWidth
                    type="number"
                    value={String(triggerCooldownMs)}
                    onChange={(v) => setTriggerCooldownMs(Number(v))}
                  >
                    <Label>Debounce / Cooldown (ms)</Label>
                    <Input placeholder="800" className="font-mono" />
                  </TextField>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator pt-2">
                <Checkbox
                  isSelected={triggerAutoDisable}
                  onChange={(checked: boolean) => setTriggerAutoDisable(checked)}
                >
                  <Checkbox.Content>
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <Label className="text-xs">Disarm after 1 trigger (One-shot)</Label>
                  </Checkbox.Content>
                </Checkbox>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onPress={() => setIsAddingTrigger(false)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" variant="primary">
                    Save CAN Trigger
                  </Button>
                </div>
              </div>
            </form>
          )}

          {/* Active Mapped Triggers Grid */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {canTriggers.map(trig => {
              const byteDisplay = trig.targetByte === 0 ? 'Any Byte' : `Byte D${trig.targetByte}`;
              return (
                <div
                  key={trig.id}
                  className={`flex flex-col justify-between rounded-lg border p-3.5 transition ${
                    trig.enabled
                      ? 'border-accent/40 bg-background'
                      : 'border-border bg-background opacity-60'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`size-2 rounded-full ${trig.enabled ? 'animate-pulse bg-accent' : 'bg-muted/50'}`} />
                        <span className="text-xs font-bold text-foreground">{trig.name}</span>
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-pressed={trig.enabled}
                        onPress={() => handleToggleTrigger(trig.id)}
                        className={`h-5 min-h-0 px-2 text-[10px] font-semibold ${
                          trig.enabled
                            ? 'bg-accent-soft text-accent hover:bg-accent-soft-hover'
                            : 'bg-default text-muted'
                        }`}
                      >
                        {trig.enabled ? 'ACTIVE' : 'PAUSED'}
                      </Button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                      <Chip size="sm" variant="secondary">
                        <Chip.Label className="font-bold text-accent">{trig.canId}</Chip.Label>
                      </Chip>
                      <Chip size="sm" variant="soft" color="warning">
                        <Chip.Label className="font-semibold">{byteDisplay}</Chip.Label>
                      </Chip>
                      {trig.condition === 'equals' && (
                        <span className="text-foreground">
                          == {trig.expectedHex}
                        </span>
                      )}
                      {trig.condition === 'mask_set' && (
                        <span className="text-foreground">
                          &amp; {trig.maskHex || '0xFF'} != 0
                        </span>
                      )}
                      {trig.condition === 'changed' && (
                        <span className="text-foreground">
                          on change
                        </span>
                      )}
                      {trig.condition === 'any_message' && (
                        <span className="text-foreground">
                          any frame
                        </span>
                      )}
                    </div>

                    {trig.notes && (
                      <p className="text-[11px] italic text-muted">
                        {trig.notes}
                      </p>
                    )}
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-separator pt-2.5">
                    <span title="Simulate transmitting this CAN message to test trigger" className="inline-flex">
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() => onSimulateCanTrigger(trig)}
                        className="h-6 px-2 text-[11px]"
                      >
                        <Play className="size-3 text-accent" />
                        Simulate Message
                      </Button>
                    </span>

                    <span title="Delete trigger rule" className="inline-flex">
                      <Button
                        isIconOnly
                        size="sm"
                        variant="ghost"
                        aria-label="Delete trigger rule"
                        onPress={() => handleDeleteTrigger(trig.id)}
                        className="size-6 min-h-0 min-w-0 text-muted hover:text-danger"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Main Split Layout: Add Bookmark + Recorded List */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Custom Annotation Form */}
          <form onSubmit={handleManualAdd} className="h-fit">
            <Card className="space-y-4 p-5">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Tag className="size-3.5 text-accent" />
                <span>Annotate Physical Event</span>
              </h3>

              <TextField fullWidth value={newTitle} onChange={setNewTitle}>
                <Label>Event Title</Label>
                <Input placeholder="e.g. Turn Signal Left Activated" />
              </TextField>

              <TextField fullWidth value={newDesc} onChange={setNewDesc}>
                <Label>Observation Notes</Label>
                <TextArea
                  placeholder="Physical pedal depressed, steering wheel button pushed, or actuator triggered..."
                  className="h-24 resize-none"
                />
              </TextField>

              <Button type="submit" variant="primary" className="w-full">
                Record Bookmark at +{currentTimestamp.toFixed(2)}s
              </Button>
            </Card>
          </form>

          {/* Bookmarks Timeline & Recorded CAN IDs */}
          <Card className="flex flex-col p-5 lg:col-span-2">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <span>Recorded Event Timeline</span>
                  <Chip size="sm" variant="soft" color="accent">
                    <Chip.Label className="font-mono">{bookmarks.length}</Chip.Label>
                  </Chip>
                </h3>
                <p className="mt-0.5 text-[11px] text-muted">
                  Select a bookmark to inspect novel CAN IDs that transmitted at the exact moment of physical vehicle action.
                </p>
              </div>

              {bookmarks.length > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={onClearBookmarks}
                  className="text-xs text-muted hover:text-danger"
                >
                  Clear All
                </Button>
              )}
            </div>

            {bookmarks.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-background/40 px-4 py-16 text-center">
                <BookmarkIcon className="mx-auto mb-2 size-8 text-muted" />
                <h4 className="text-sm font-semibold text-foreground">No event bookmarks recorded yet</h4>
                <p className="mx-auto mt-1 max-w-md text-xs text-muted">
                  Use the <strong className="text-foreground">[B]</strong> keyboard shortcut, push a mapped steering wheel button, or arm the Auto-Arm detector to record vehicle actions.
                </p>
              </div>
            ) : (
              <div className="max-h-[600px] space-y-3 overflow-auto pr-1">
                {bookmarks.map((bm) => {
                  const isSelected = selectedBookmark?.id === bm.id;
                  const hasNewIds = bm.newIdsDetected && bm.newIdsDetected.length > 0;
                  const triggerModeColor =
                    bm.triggerMode === 'CAN-Triggered' ? 'accent'
                      : bm.triggerMode === 'Shortcut' ? 'warning'
                        : bm.triggerMode === 'Auto-Armed' ? 'success'
                          : 'default';

                  return (
                    <div
                      key={bm.id}
                      onClick={() => setSelectedBookmark(bm)}
                      className={`cursor-pointer rounded-lg border p-4 transition ${
                        isSelected
                          ? 'border-accent/60 bg-background-secondary ring-1 ring-accent/30'
                          : 'border-border hover:border-border-secondary'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 space-y-1.5 pr-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Chip size="sm" variant="soft" color="accent">
                              <Chip.Label className="font-mono font-bold">+{bm.timestamp.toFixed(3)}s</Chip.Label>
                            </Chip>
                            <span className="text-sm font-bold text-foreground">{bm.title}</span>
                            <Chip size="sm" variant="soft" color={triggerModeColor}>
                              {bm.triggerMode === 'CAN-Triggered' && <Crosshair className="size-2.5" />}
                              <Chip.Label>{bm.triggerMode}</Chip.Label>
                            </Chip>
                            <span className="font-mono text-[10px] text-muted">±{bm.deltaWindowMs || 500}ms window</span>
                          </div>

                          <p className="text-xs text-muted">{bm.description}</p>

                          {/* CAN Trigger Detail Badge if available */}
                          {bm.triggerMode === 'CAN-Triggered' && bm.matchedByteLabel && (
                            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft px-2.5 py-1 font-mono text-[11px] text-accent-soft-foreground">
                              <span className="font-bold text-accent">Matched Sync:</span>
                              <span>{bm.matchedCanId}</span>
                              <span className="font-semibold text-warning">{bm.matchedByteLabel}</span>
                              {bm.matchedPayload && (
                                <span className="text-muted">[{bm.matchedPayload}]</span>
                              )}
                            </div>
                          )}

                          {/* SavvyLens Correlated CAN IDs */}
                          <div className="pt-2">
                            <div className="mb-1 flex items-center justify-between gap-2 text-[11px] font-medium text-muted">
                              <span className="flex items-center gap-1">
                                <Zap className="size-3 text-warning" />
                                <span>New CAN IDs Recorded At Event:</span>
                              </span>
                              {hasNewIds && (
                                <span className="font-mono text-[10px] text-success">
                                  {bm.newIdsDetected.length} novel ID(s)
                                </span>
                              )}
                            </div>

                            {hasNewIds ? (
                              <div className="flex flex-wrap gap-1.5">
                                {bm.newIdsDetected.map(id => (
                                  <button
                                    type="button"
                                    key={id}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (onSelectFilterId) onSelectFilterId(id);
                                    }}
                                    className="flex cursor-pointer items-center gap-1 rounded border border-warning/30 bg-warning-soft px-2 py-0.5 font-mono text-xs font-bold text-warning-soft-foreground transition hover:bg-warning/20"
                                    title="Click to filter Sniffer to this CAN ID"
                                  >
                                    <span>{id}</span>
                                    <Filter className="size-3 text-warning" />
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <div className="rounded border border-separator bg-surface px-2.5 py-1.5 text-[11px] italic text-muted">
                                No newly introduced IDs in ±{bm.deltaWindowMs || 500}ms window. (Existing periodic broadcast IDs were active).
                              </div>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteBookmark(bm.id);
                          }}
                          className="shrink-0 cursor-pointer rounded-md p-1.5 text-muted transition hover:bg-surface hover:text-danger"
                          title="Delete bookmark"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
};
