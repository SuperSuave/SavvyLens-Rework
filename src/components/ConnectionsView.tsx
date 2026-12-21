import React, { useState } from 'react';
import {
  ArrowRight, Cable, Cpu, Layers, Plus, Settings2, Smartphone, Trash2
} from 'lucide-react';
import {
  Alert, Button, Card, Chip, Input, Label, ListBox, Select, TextField
} from '@heroui/react';
import { BusChannelConfig, ConnectionConfig } from '../types';
import { NetworkDeviceDetector } from './NetworkDeviceDetector';
import { CAN_FD_DATA_BITRATES, formatBitrate } from '../utils/canFd';
import {
  buildGlobalBusMap,
  createDualBusWiCANChannels,
  getBusBadgeClass,
  getConnectionBuses,
} from '../utils/busManager';

interface ConnectionsViewProps {
  connections: ConnectionConfig[];
  setConnections: React.Dispatch<React.SetStateAction<ConnectionConfig[]>>;
  onConnectDevice: (connection: ConnectionConfig) => void;
  onDisconnectDevice: (connectionId: string) => void;
  onNavigateToSniffer: () => void;
  onSwitchToMobile?: () => void;
}

const PROTOCOLS: { id: ConnectionConfig['type']; label: string }[] = [
  { id: 'GVRET_IP', label: 'GVRET over IP (WiCAN / EVTV / Wireless)' },
  { id: 'GVRET', label: 'GVRET / SavvyCAN Serial USB' },
  { id: 'SocketCAN', label: 'SocketCAN (Linux native can0/can1)' },
  { id: 'Lawicel', label: 'Lawicel / CANtact / SLCAN' },
  { id: 'MQTT', label: 'MQTT CAN Bus Telemetry Bridge' },
];

const NOMINAL_BITRATES: { id: string; label: string }[] = [
  { id: '500000', label: '500,000 bps (Standard Automotive)' },
  { id: '250000', label: '250,000 bps (Heavy Duty / J1939)' },
  { id: '1000000', label: '1,000,000 bps (1 Mbps High-Speed)' },
  { id: '125000', label: '125,000 bps (Body / Comfort CAN)' },
];

const MODE_OPTIONS = [
  { id: 'classic', label: 'Classic CAN' },
  { id: 'fd', label: 'CAN FD' },
];

export const ConnectionsView: React.FC<ConnectionsViewProps> = ({
  connections,
  setConnections,
  onConnectDevice,
  onDisconnectDevice,
  onNavigateToSniffer,
  onSwitchToMobile
}) => {
  const [showManualForm, setShowManualForm] = useState(false);
  const [newConnName, setNewConnName] = useState('');
  const [newConnType, setNewConnType] = useState<ConnectionConfig['type']>('GVRET_IP');
  const [newPort, setNewPort] = useState('/dev/ttyUSB0');
  const [newIpAddress, setNewIpAddress] = useState('192.168.4.1');
  const [newTcpPort, setNewTcpPort] = useState(23);
  const [draftBuses, setDraftBuses] = useState<BusChannelConfig[]>([
    {
      localBusIndex: 0,
      label: 'Classic CAN (HS-CAN)',
      enabled: true,
      listenOnly: false,
      baudRate: 500000,
      canFdEnabled: false,
    },
  ]);

  const globalBuses = buildGlobalBusMap(connections);
  const connectedConns = connections.filter(c => c.status === 'Connected');
  const onlineBusCount = globalBuses.filter(b => b.connectionStatus === 'Connected' && b.enabled).length;

  const syncLegacyFields = (channels: BusChannelConfig[]) => {
    const first = channels[0];
    const anyFd = channels.some(ch => ch.canFdEnabled);
    const firstFd = channels.find(ch => ch.canFdEnabled);
    return {
      baudRate: first?.baudRate ?? 500000,
      canFdEnabled: anyFd,
      dataBitrate: anyFd ? (firstFd?.dataBitrate || 2000000) : undefined,
    };
  };

  const handleLoadDualBusPreset = () => {
    setNewConnName(prev => prev.trim() || 'WiCAN Pro Dual-Bus');
    setNewConnType('GVRET_IP');
    setNewIpAddress('192.168.4.1');
    setNewTcpPort(23);
    setDraftBuses(createDualBusWiCANChannels());
  };

  const handleAddDraftBus = () => {
    setDraftBuses(prev => [
      ...prev,
      {
        localBusIndex: prev.length,
        label: `CAN Bus ${prev.length}`,
        enabled: true,
        listenOnly: false,
        baudRate: 500000,
        canFdEnabled: false,
      },
    ]);
  };

  const handleUpdateDraftBus = (idx: number, patch: Partial<BusChannelConfig>) => {
    setDraftBuses(prev =>
      prev.map((ch, i) => {
        if (i !== idx) return ch;
        const next = { ...ch, ...patch };
        if (patch.canFdEnabled === true && !next.dataBitrate) next.dataBitrate = 2000000;
        if (patch.canFdEnabled === false) next.dataBitrate = undefined;
        return next;
      })
    );
  };

  const handleRemoveDraftBus = (idx: number) => {
    setDraftBuses(prev => {
      if (prev.length <= 1) return prev;
      return prev
        .filter((_, i) => i !== idx)
        .map((ch, i) => ({ ...ch, localBusIndex: i }));
    });
  };

  const handleManualAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newConnName.trim()) return;

    const normalizedBuses = draftBuses.map((ch, i) => ({
      ...ch,
      localBusIndex: i,
      dataBitrate: ch.canFdEnabled ? (ch.dataBitrate || 2000000) : undefined,
    }));
    const legacy = syncLegacyFields(normalizedBuses);

    const newConn: ConnectionConfig = {
      id: 'conn-' + Date.now(),
      name: newConnName.trim(),
      type: newConnType,
      status: 'Connected',
      ...legacy,
      buses: normalizedBuses,
      port: newConnType === 'GVRET_IP' ? `${newIpAddress}:${newTcpPort}` : newPort,
      ipAddress: newConnType === 'GVRET_IP' ? newIpAddress : undefined,
      tcpPort: newConnType === 'GVRET_IP' ? newTcpPort : undefined,
      isLogging: true
    };

    onConnectDevice(newConn);
    setNewConnName('');
    setShowManualForm(false);
  };

  const handleUpdateBusChannel = (connId: string, localBusIndex: number, patch: Partial<BusChannelConfig>) => {
    setConnections(prev => prev.map(c => {
      if (c.id !== connId) return c;
      const updatedBuses = getConnectionBuses(c).map(ch => {
        if (ch.localBusIndex !== localBusIndex) return ch;
        const next = { ...ch, ...patch };
        if (patch.canFdEnabled === true && !next.dataBitrate) next.dataBitrate = 2000000;
        if (patch.canFdEnabled === false) next.dataBitrate = undefined;
        return next;
      });
      return { ...c, buses: updatedBuses, ...syncLegacyFields(updatedBuses) };
    }));
  };

  const handleAddBusChannel = (connId: string) => {
    setConnections(prev => prev.map(c => {
      if (c.id !== connId) return c;
      const current = getConnectionBuses(c);
      const nextIdx = current.length;
      const updatedBuses: BusChannelConfig[] = [
        ...current,
        {
          localBusIndex: nextIdx,
          label: nextIdx === 1 ? 'CAN FD Bus' : `CAN Bus ${nextIdx}`,
          enabled: true,
          listenOnly: false,
          baudRate: 500000,
          canFdEnabled: nextIdx === 1,
          dataBitrate: nextIdx === 1 ? 2000000 : undefined,
        },
      ];
      return { ...c, buses: updatedBuses, ...syncLegacyFields(updatedBuses) };
    }));
  };

  const handleRemoveBusChannel = (connId: string, localBusIndex: number) => {
    setConnections(prev => prev.map(c => {
      if (c.id !== connId) return c;
      const current = getConnectionBuses(c);
      if (current.length <= 1) return c;
      const updatedBuses = current
        .filter(ch => ch.localBusIndex !== localBusIndex)
        .map((ch, idx) => ({ ...ch, localBusIndex: idx }));
      return { ...c, buses: updatedBuses, ...syncLegacyFields(updatedBuses) };
    }));
  };

  return (
    <div className="flex flex-1 flex-col overflow-y-auto bg-background p-6 font-sans text-foreground">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        {/* View Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-separator pb-4">
          <div>
            <h1 className="flex items-center gap-2.5 text-xl font-bold text-foreground">
              <Cpu className="size-6 text-accent" />
              <span>Hardware Interfaces & Network Device Hub</span>
            </h1>
            <p className="mt-1 text-xs text-muted">
              Painless auto-discovery and zero-config pairing for WiCAN OBD-II (ESP32-C3) running CAN-Do (SuperSuave) or stock MeatPi firmware via GVRET over IP.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            {onSwitchToMobile && (
              <span title="Switch to Mobile Companion View" className="inline-flex">
                <Button
                  size="sm"
                  variant="tertiary"
                  onPress={onSwitchToMobile}
                >
                  <Smartphone className="size-4" />
                  Mobile UI Mode
                </Button>
              </span>
            )}

            {connectedConns.length > 0 && (
              <Button size="sm" variant="primary" onPress={onNavigateToSniffer}>
                Go to Live Sniffer
                <ArrowRight className="size-4" />
              </Button>
            )}

            <Button
              size="sm"
              variant="secondary"
              onPress={() => setShowManualForm(!showManualForm)}
            >
              <Plus className="size-4" />
              {showManualForm ? 'Hide Manual Form' : 'Add Custom Port'}
            </Button>
          </div>
        </div>

        {/* SECTION 0: System Global Bus Map (can0, can1, can2...) */}
        <Card className="space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
                <Layers className="size-4 text-accent" />
                <span>System Global Bus Map</span>
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                All buses across connected interfaces are assigned sequential global IDs (can0, can1, can2…) for Sniffer filtering, Frame Sender routing, and Bridge rules.
              </p>
            </div>
            <div className="flex items-center gap-2 font-mono text-xs">
              <Chip size="sm" variant="soft" color={onlineBusCount > 0 ? 'success' : 'default'}>
                <Chip.Label>{onlineBusCount} active</Chip.Label>
              </Chip>
              <Chip size="sm" variant="secondary">
                <Chip.Label>{globalBuses.length} mapped</Chip.Label>
              </Chip>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {globalBuses.map(bus => {
              const online = bus.connectionStatus === 'Connected' && bus.enabled;
              return (
                <div
                  key={bus.globalBus}
                  className={`rounded-lg border p-3 ${
                    online ? 'border-success/40 bg-background' : 'border-border bg-background/60'
                  } ${!bus.enabled ? 'opacity-60' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-bold ${getBusBadgeClass(bus.globalBus, bus.canFdEnabled)}`}>
                        can{bus.globalBus}
                      </span>
                      <span className="font-mono text-[10px] font-semibold text-foreground/90">
                        {bus.canFdEnabled ? 'CAN FD' : 'Classic CAN'}
                      </span>
                    </div>
                    <Chip size="sm" variant="soft" color={!bus.enabled ? 'default' : online ? 'success' : 'warning'}>
                      <Chip.Label>{!bus.enabled ? 'Disabled' : online ? 'Online' : 'Standby'}</Chip.Label>
                    </Chip>
                  </div>
                  <div className="mt-1.5 truncate text-xs font-semibold text-foreground">{bus.label}</div>
                  <div className="mt-0.5 flex flex-wrap items-center justify-between gap-1 font-mono text-[10px] text-muted">
                    <span className="truncate">{bus.connectionName} (ch{bus.localBusIndex})</span>
                    <span className="text-foreground/85">
                      {bus.canFdEnabled
                        ? `${formatBitrate(bus.baudRate)} / ${formatBitrate(bus.dataBitrate || 2000000)}`
                        : formatBitrate(bus.baudRate)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        {/* SECTION 1: Automated Network Device Detector for WiCAN & CAN-Do */}
        <NetworkDeviceDetector
          connections={connections}
          onConnectDevice={onConnectDevice}
          onDisconnectDevice={onDisconnectDevice}
        />

        {/* SECTION 2: Manual Custom Connection Form (collapsible) */}
        {showManualForm && (
          <Card className="p-5">
            <form onSubmit={handleManualAdd} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
                  <Cable className="size-4 text-accent" />
                  <span>Manual Interface Configuration</span>
                </h3>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onPress={handleLoadDualBusPreset}
                  >
                    <Layers className="size-3.5 text-accent" />
                    Preset: WiCAN Dual-Bus (1× Classic + 1× FD)
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onPress={() => setShowManualForm(false)}>
                    Cancel
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <TextField name="conn-name" fullWidth isRequired value={newConnName} onChange={setNewConnName}>
                  <Label>Interface Name</Label>
                  <Input placeholder="e.g. WiCAN Pro Dual-Bus" />
                </TextField>

                <Select
                  className="w-full"
                  value={newConnType}
                  onChange={(key) => {
                    if (key !== null) setNewConnType(String(key) as ConnectionConfig['type']);
                  }}
                >
                  <Label>Protocol / Hardware Driver</Label>
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {PROTOCOLS.map(opt => (
                        <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                          {opt.label}
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
              </div>

              {newConnType === 'GVRET_IP' ? (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <TextField name="ip-address" fullWidth value={newIpAddress} onChange={setNewIpAddress}>
                    <Label>IP Address / mDNS Hostname</Label>
                    <Input placeholder="192.168.4.1 or wican.local" className="font-mono" />
                  </TextField>
                  <TextField
                    name="tcp-port"
                    type="number"
                    fullWidth
                    value={String(newTcpPort)}
                    onChange={(v) => setNewTcpPort(Number(v) || 0)}
                  >
                    <Label>TCP Port</Label>
                    <Input placeholder="23 (WiCAN) or 10001 (CAN-Do)" className="font-mono" />
                  </TextField>
                </div>
              ) : (
                <TextField name="serial-port" fullWidth value={newPort} onChange={setNewPort}>
                  <Label>Serial Port / Device Node</Label>
                  <Input placeholder="/dev/ttyUSB0 or COM3" className="font-mono" />
                </TextField>
              )}

              {/* Draft Per-Bus Channel Builder */}
              <div className="space-y-2.5 rounded-lg border border-border bg-surface-secondary p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    Bus Channels ({draftBuses.length})
                  </span>
                  <Button type="button" size="sm" variant="secondary" onPress={handleAddDraftBus}>
                    <Plus className="size-3.5" />
                    Add Bus Channel
                  </Button>
                </div>

                {draftBuses.map((ch, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 items-center gap-2 rounded-lg border border-border bg-background p-2.5 sm:grid-cols-12"
                  >
                    <div className="flex items-center gap-2 sm:col-span-3">
                      <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${getBusBadgeClass(idx, ch.canFdEnabled)}`}>
                        ch{idx}
                      </span>
                      <Input
                        aria-label={`Draft bus ${idx} label`}
                        value={ch.label}
                        onChange={(e) => handleUpdateDraftBus(idx, { label: e.target.value })}
                        className="h-8 min-w-0 flex-1 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Select
                        aria-label={`Draft bus ${idx} mode`}
                        className="w-full"
                        value={ch.canFdEnabled ? 'fd' : 'classic'}
                        onChange={(key) => {
                          if (key !== null) handleUpdateDraftBus(idx, { canFdEnabled: String(key) === 'fd' });
                        }}
                      >
                        <Select.Trigger className="h-8 min-h-8 font-mono text-xs">
                          <Select.Value />
                          <Select.Indicator className="size-3.5" />
                        </Select.Trigger>
                        <Select.Popover>
                          <ListBox>
                            {MODE_OPTIONS.map(opt => (
                              <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                                {opt.label}
                                <ListBox.ItemIndicator />
                              </ListBox.Item>
                            ))}
                          </ListBox>
                        </Select.Popover>
                      </Select>
                    </div>
                    <div className="sm:col-span-3">
                      <Select
                        aria-label={`Draft bus ${idx} nominal bitrate`}
                        className="w-full"
                        value={String(ch.baudRate)}
                        onChange={(key) => {
                          if (key !== null) handleUpdateDraftBus(idx, { baudRate: Number(key) });
                        }}
                      >
                        <Select.Trigger className="h-8 min-h-8 font-mono text-xs">
                          <Select.Value />
                          <Select.Indicator className="size-3.5" />
                        </Select.Trigger>
                        <Select.Popover>
                          <ListBox>
                            {NOMINAL_BITRATES.map(opt => (
                              <ListBox.Item key={opt.id} id={opt.id} textValue={formatBitrate(Number(opt.id))}>
                                {formatBitrate(Number(opt.id))}
                                <ListBox.ItemIndicator />
                              </ListBox.Item>
                            ))}
                          </ListBox>
                        </Select.Popover>
                      </Select>
                    </div>
                    <div className="sm:col-span-3">
                      <Select
                        aria-label={`Draft bus ${idx} data bitrate`}
                        className="w-full"
                        isDisabled={!ch.canFdEnabled}
                        value={String(ch.dataBitrate || 2000000)}
                        onChange={(key) => {
                          if (key !== null) handleUpdateDraftBus(idx, { dataBitrate: Number(key) });
                        }}
                      >
                        <Select.Trigger className="h-8 min-h-8 font-mono text-xs">
                          <Select.Value />
                          <Select.Indicator className="size-3.5" />
                        </Select.Trigger>
                        <Select.Popover>
                          <ListBox>
                            {CAN_FD_DATA_BITRATES.map(opt => (
                              <ListBox.Item key={opt.value} id={String(opt.value)} textValue={formatBitrate(opt.value)}>
                                {formatBitrate(opt.value)}
                                <ListBox.ItemIndicator />
                              </ListBox.Item>
                            ))}
                          </ListBox>
                        </Select.Popover>
                      </Select>
                    </div>
                    <div className="flex justify-end sm:col-span-1">
                      <Button
                        type="button"
                        isIconOnly
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove draft bus ${idx}`}
                        isDisabled={draftBuses.length <= 1}
                        onPress={() => handleRemoveDraftBus(idx)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}

                {draftBuses.some(b => b.canFdEnabled) && (
                  <Alert status="warning">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Title>Hardware requirement</Alert.Title>
                      <Alert.Description>
                        CAN FD channels require FD-capable hardware such as <strong>WiCAN Pro</strong>, <strong>MCP2518FD GVRET</strong>, <strong>PCAN-USB FD</strong>, or <strong>SocketCAN FD</strong>.
                      </Alert.Description>
                    </Alert.Content>
                  </Alert>
                )}
              </div>

              <Button type="submit" size="sm" variant="primary">
                Add and Activate Interface
              </Button>
            </form>
          </Card>
        )}

        {/* SECTION 3: Configured Interfaces List */}
        <Card className="space-y-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
                <Settings2 className="size-4 text-accent" />
                <span>Configured Hardware Interfaces</span>
              </h3>
              <p className="mt-0.5 text-xs text-muted">
                Switch between connected hardware devices or virtual loopbacks
              </p>
            </div>
            <span className="font-mono text-xs text-muted">
              {connections.length} configured
            </span>
          </div>

          <div className="space-y-4">
            {connections.map(conn => {
              const isConn = conn.status === 'Connected';
              const channels = getConnectionBuses(conn);
              const connGlobalBuses = globalBuses.filter(gb => gb.connectionId === conn.id);

              return (
                <div
                  key={conn.id}
                  className={`space-y-3 rounded-lg border p-4 transition ${
                    isConn
                      ? 'border-success/40 bg-background-secondary'
                      : 'border-border bg-background-secondary/60 hover:border-border-secondary'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`size-2.5 rounded-full ${isConn ? 'bg-success' : 'bg-muted/50'}`} />

                        {conn.deviceFamily && (
                          <Chip size="sm" variant="soft" color={conn.deviceFamily === 'WiCAN' ? 'success' : 'accent'}>
                            <Chip.Label className="font-bold uppercase tracking-wider">{conn.deviceFamily}</Chip.Label>
                          </Chip>
                        )}

                        <span className="text-sm font-bold text-foreground">{conn.name}</span>
                        <Chip size="sm" variant="secondary">
                          <Chip.Label className="font-mono">{conn.type}</Chip.Label>
                        </Chip>
                        <Chip size="sm" variant="soft" color="accent">
                          <Chip.Label className="font-mono font-bold">
                            {channels.length} Bus{channels.length === 1 ? '' : 'es'}
                          </Chip.Label>
                        </Chip>
                        <Chip size="sm" variant="soft" color={isConn ? 'success' : 'default'}>
                          <Chip.Label>{conn.status}</Chip.Label>
                        </Chip>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 font-mono text-xs text-muted">
                        <span>Port: <strong className="font-semibold text-foreground">{conn.port}</strong></span>
                        {conn.macAddress && (
                          <>
                            <span>•</span>
                            <span>MAC: <strong className="font-semibold text-foreground">{conn.macAddress}</strong></span>
                          </>
                        )}
                        {conn.firmwareVersion && (
                          <>
                            <span>•</span>
                            <span>FW: <strong className="font-semibold text-foreground">{conn.firmwareVersion}</strong></span>
                          </>
                        )}
                        {conn.batteryVoltage && (
                          <>
                            <span>•</span>
                            <span className="font-bold text-success">{conn.batteryVoltage.toFixed(1)}V</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() => handleAddBusChannel(conn.id)}
                      >
                        <Plus className="size-3.5" />
                        Add Bus
                      </Button>

                      <Button
                        size="sm"
                        variant={isConn ? 'danger-soft' : 'primary'}
                        onPress={() => {
                          if (isConn) {
                            onDisconnectDevice(conn.id);
                          } else {
                            onConnectDevice(conn);
                          }
                        }}
                      >
                        {isConn ? 'Disconnect' : 'Connect'}
                      </Button>

                      {connections.length > 1 && (
                        <span title="Remove Interface" className="inline-flex">
                          <Button
                            isIconOnly
                            size="sm"
                            variant="ghost"
                            aria-label={`Remove ${conn.name}`}
                            onPress={() => setConnections(prev => prev.filter(c => c.id !== conn.id))}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Per-Bus Channel Editor */}
                  <div className="space-y-2 border-t border-separator pt-3">
                    {channels.map(ch => {
                      const gb = connGlobalBuses.find(g => g.localBusIndex === ch.localBusIndex);
                      const globalBusNum = gb?.globalBus ?? ch.localBusIndex;
                      return (
                        <div
                          key={ch.localBusIndex}
                          className={`grid grid-cols-1 items-center gap-2 rounded-lg border p-2.5 lg:grid-cols-12 ${
                            ch.enabled ? 'border-border bg-background' : 'border-separator bg-background/40 opacity-65'
                          }`}
                        >
                          <div className="flex items-center gap-2 lg:col-span-4">
                            <input
                              type="checkbox"
                              aria-label={`Enable can${globalBusNum}`}
                              checked={ch.enabled}
                              onChange={(e) => handleUpdateBusChannel(conn.id, ch.localBusIndex, { enabled: e.target.checked })}
                              className="size-3.5 shrink-0 accent-accent"
                            />
                            <span className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${getBusBadgeClass(globalBusNum, ch.canFdEnabled)}`}>
                              can{globalBusNum}
                            </span>
                            <Input
                              aria-label={`Label for can${globalBusNum}`}
                              value={ch.label}
                              onChange={(e) => handleUpdateBusChannel(conn.id, ch.localBusIndex, { label: e.target.value })}
                              className="h-7 min-w-0 flex-1 text-xs"
                            />
                          </div>

                          <div className="lg:col-span-2">
                            <Select
                              aria-label={`Mode for can${globalBusNum}`}
                              className="w-full"
                              value={ch.canFdEnabled ? 'fd' : 'classic'}
                              onChange={(key) => {
                                if (key !== null) {
                                  handleUpdateBusChannel(conn.id, ch.localBusIndex, { canFdEnabled: String(key) === 'fd' });
                                }
                              }}
                            >
                              <Select.Trigger className="h-7 min-h-0 px-2 font-mono text-[11px]">
                                <Select.Value />
                                <Select.Indicator className="size-3" />
                              </Select.Trigger>
                              <Select.Popover>
                                <ListBox>
                                  {MODE_OPTIONS.map(opt => (
                                    <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                                      {opt.label}
                                      <ListBox.ItemIndicator />
                                    </ListBox.Item>
                                  ))}
                                </ListBox>
                              </Select.Popover>
                            </Select>
                          </div>

                          <div className="lg:col-span-2">
                            <Select
                              aria-label={`Nominal bitrate for can${globalBusNum}`}
                              className="w-full"
                              value={String(ch.baudRate)}
                              onChange={(key) => {
                                if (key !== null) {
                                  handleUpdateBusChannel(conn.id, ch.localBusIndex, { baudRate: Number(key) });
                                }
                              }}
                            >
                              <Select.Trigger className="h-7 min-h-0 px-2 font-mono text-[11px]">
                                <Select.Value />
                                <Select.Indicator className="size-3" />
                              </Select.Trigger>
                              <Select.Popover>
                                <ListBox>
                                  {NOMINAL_BITRATES.map(opt => (
                                    <ListBox.Item key={opt.id} id={opt.id} textValue={formatBitrate(Number(opt.id))}>
                                      {formatBitrate(Number(opt.id))}
                                      <ListBox.ItemIndicator />
                                    </ListBox.Item>
                                  ))}
                                </ListBox>
                              </Select.Popover>
                            </Select>
                          </div>

                          <div className="lg:col-span-2">
                            <Select
                              aria-label={`Data bitrate for can${globalBusNum}`}
                              className="w-full"
                              isDisabled={!ch.canFdEnabled}
                              value={String(ch.dataBitrate || 2000000)}
                              onChange={(key) => {
                                if (key !== null) {
                                  handleUpdateBusChannel(conn.id, ch.localBusIndex, { dataBitrate: Number(key) });
                                }
                              }}
                            >
                              <Select.Trigger className="h-7 min-h-0 px-2 font-mono text-[11px]">
                                <Select.Value />
                                <Select.Indicator className="size-3" />
                              </Select.Trigger>
                              <Select.Popover>
                                <ListBox>
                                  {CAN_FD_DATA_BITRATES.map(opt => (
                                    <ListBox.Item key={opt.value} id={String(opt.value)} textValue={formatBitrate(opt.value)}>
                                      {formatBitrate(opt.value)}
                                      <ListBox.ItemIndicator />
                                    </ListBox.Item>
                                  ))}
                                </ListBox>
                              </Select.Popover>
                            </Select>
                          </div>

                          <div className="flex items-center justify-between gap-2 lg:col-span-2 lg:justify-end">
                            <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-[11px] text-muted">
                              <input
                                type="checkbox"
                                checked={Boolean(ch.listenOnly)}
                                onChange={(e) => handleUpdateBusChannel(conn.id, ch.localBusIndex, { listenOnly: e.target.checked })}
                                className="size-3.5 accent-accent"
                              />
                              Listen-Only
                            </label>
                            {channels.length > 1 && (
                              <span title={`Remove can${globalBusNum}`} className="inline-flex">
                                <Button
                                  isIconOnly
                                  size="sm"
                                  variant="ghost"
                                  aria-label={`Remove can${globalBusNum}`}
                                  onPress={() => handleRemoveBusChannel(conn.id, ch.localBusIndex)}
                                  className="size-7 min-h-0 min-w-0"
                                >
                                  <Trash2 className="size-3.5" />
                                </Button>
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>
    </div>
  );
};
