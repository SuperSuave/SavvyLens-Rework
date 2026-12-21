import React, { useState } from 'react';
import {
  ArrowRight, Cable, Cpu, Plus, Settings2, Smartphone, Trash2
} from 'lucide-react';
import {
  Alert, Button, Card, Chip, Input, Label, ListBox, Select, Switch, TextField
} from '@heroui/react';
import { ConnectionConfig } from '../types';
import { NetworkDeviceDetector } from './NetworkDeviceDetector';
import { CAN_FD_DATA_BITRATES, formatBitrate } from '../utils/canFd';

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
  const [newBaud, setNewBaud] = useState(500000);
  const [newCanFdEnabled, setNewCanFdEnabled] = useState(false);
  const [newDataBitrate, setNewDataBitrate] = useState(2000000);

  const handleManualAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newConnName.trim()) return;

    const newConn: ConnectionConfig = {
      id: 'conn-' + Date.now(),
      name: newConnName.trim(),
      type: newConnType,
      status: 'Connected',
      baudRate: newBaud,
      canFdEnabled: newCanFdEnabled,
      dataBitrate: newCanFdEnabled ? newDataBitrate : undefined,
      port: newConnType === 'GVRET_IP' ? `${newIpAddress}:${newTcpPort}` : newPort,
      ipAddress: newConnType === 'GVRET_IP' ? newIpAddress : undefined,
      tcpPort: newConnType === 'GVRET_IP' ? newTcpPort : undefined,
      isLogging: true
    };

    onConnectDevice(newConn);
    setNewConnName('');
    setShowManualForm(false);
  };

  const handleUpdateConnFd = (connId: string, canFdEnabled: boolean, dataBitrate?: number) => {
    setConnections(prev => prev.map(c =>
      c.id === connId
        ? { ...c, canFdEnabled, dataBitrate: canFdEnabled ? (dataBitrate ?? c.dataBitrate ?? 2000000) : c.dataBitrate }
        : c
    ));
  };

  const activeConnection = connections.find(c => c.status === 'Connected');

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

            {activeConnection && (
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
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
                  <Cable className="size-4 text-accent" />
                  <span>Manual Interface Configuration</span>
                </h3>
                <Button type="button" size="sm" variant="ghost" onPress={() => setShowManualForm(false)}>
                  Cancel
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <TextField name="conn-name" fullWidth isRequired value={newConnName} onChange={setNewConnName}>
                  <Label>Interface Name</Label>
                  <Input placeholder="e.g. WiCAN Shop WiFi or CAN-Do USB" />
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

                <Select
                  className="w-full"
                  value={String(newBaud)}
                  onChange={(key) => {
                    if (key !== null) setNewBaud(Number(key));
                  }}
                >
                  <Label>Bus Bitrate</Label>
                  <Select.Trigger className="font-mono">
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {NOMINAL_BITRATES.map(opt => (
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

              {/* CAN FD Dual-Bitrate Configuration */}
              <div className="space-y-3 rounded-lg border border-border bg-surface-secondary p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Switch size="sm" isSelected={newCanFdEnabled} onChange={setNewCanFdEnabled}>
                    <Switch.Content>
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                      <Label className="text-xs font-semibold">
                        Enable CAN FD (Flexible Data-Rate, up to 64 bytes)
                      </Label>
                    </Switch.Content>
                  </Switch>

                  {newCanFdEnabled && (
                    <Select
                      aria-label="Data Phase Bitrate"
                      className="w-60"
                      value={String(newDataBitrate)}
                      onChange={(key) => {
                        if (key !== null) setNewDataBitrate(Number(key));
                      }}
                    >
                      <Select.Trigger className="h-8 min-h-8 font-mono text-xs">
                        <Select.Value />
                        <Select.Indicator className="size-3.5" />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          {CAN_FD_DATA_BITRATES.map(opt => (
                            <ListBox.Item key={opt.value} id={String(opt.value)} textValue={opt.label}>
                              {opt.label}
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          ))}
                        </ListBox>
                      </Select.Popover>
                    </Select>
                  )}
                </div>

                {newCanFdEnabled && (
                  <Alert status="warning">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Title>Hardware requirement</Alert.Title>
                      <Alert.Description>
                        Stock ESP32-C3 WiCAN adapters use a Classic CAN TWAI controller and cannot receive CAN FD frames. Use a CAN FD-capable interface such as <strong>WiCAN Pro</strong>, <strong>MCP2518FD GVRET</strong>, <strong>PCAN-USB FD</strong>, or <strong>SocketCAN FD</strong>.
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

          <div className="space-y-3">
            {connections.map(conn => {
              const isConn = conn.status === 'Connected';
              return (
                <div
                  key={conn.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 transition ${
                    isConn
                      ? 'border-success/40 bg-background-secondary'
                      : 'border-border bg-background-secondary/60 hover:border-border-secondary'
                  }`}
                >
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

                      {conn.canFdEnabled && (
                        <Chip size="sm" variant="soft" color="accent">
                          <Chip.Label className="font-mono font-bold">
                            CAN FD ({formatBitrate(conn.dataBitrate || 2000000)})
                          </Chip.Label>
                        </Chip>
                      )}

                      <Chip size="sm" variant="soft" color={isConn ? 'success' : 'default'}>
                        <Chip.Label>{conn.status}</Chip.Label>
                      </Chip>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 font-mono text-xs text-muted">
                      <span>Port: <strong className="font-semibold text-foreground">{conn.port}</strong></span>
                      <span>•</span>
                      <span>
                        Nominal: <strong className="font-semibold text-foreground">{formatBitrate(conn.baudRate)}</strong>
                        {conn.canFdEnabled && (
                          <> / Data: <strong className="font-semibold text-accent">{formatBitrate(conn.dataBitrate || 2000000)}</strong></>
                        )}
                      </span>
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
                    <Switch
                      size="sm"
                      isSelected={Boolean(conn.canFdEnabled)}
                      onChange={(checked) => handleUpdateConnFd(conn.id, checked, conn.dataBitrate || 2000000)}
                    >
                      <Switch.Content>
                        <Switch.Control>
                          <Switch.Thumb />
                        </Switch.Control>
                        <Label className="font-mono text-[11px]">CAN FD</Label>
                      </Switch.Content>
                    </Switch>

                    {conn.canFdEnabled && (
                      <Select
                        aria-label={`Data Bitrate for ${conn.name}`}
                        className="w-28"
                        value={String(conn.dataBitrate || 2000000)}
                        onChange={(key) => {
                          if (key !== null) handleUpdateConnFd(conn.id, true, Number(key));
                        }}
                      >
                        <Select.Trigger className="h-8 min-h-8 px-2 font-mono text-[11px]">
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
                    )}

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
              );
            })}
          </div>
        </Card>
      </div>
    </div>
  );
};
