import React, { useState } from 'react';
import { Cpu, Trash2, X, Wifi, Cable } from 'lucide-react';
import { Alert, Button, Chip, Input, Label, ListBox, Select, Switch, TextField } from '@heroui/react';
import { ConnectionConfig } from '../types';
import { NetworkDeviceDetector } from './NetworkDeviceDetector';
import { CAN_FD_DATA_BITRATES, formatBitrate } from '../utils/canFd';

interface ConnectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  connections: ConnectionConfig[];
  setConnections: React.Dispatch<React.SetStateAction<ConnectionConfig[]>>;
  onConnectDevice?: (connection: ConnectionConfig) => void;
  onDisconnectDevice?: (connectionId: string) => void;
}

type ConnectionType = 'GVRET' | 'GVRET_IP' | 'SocketCAN' | 'Lawicel' | 'MQTT';

const PROTOCOL_OPTIONS: { id: ConnectionType; label: string }[] = [
  { id: 'GVRET_IP', label: 'GVRET over IP (WiCAN / EVTV)' },
  { id: 'GVRET', label: 'GVRET / SavvyCAN Serial' },
  { id: 'SocketCAN', label: 'SocketCAN (Linux)' },
  { id: 'Lawicel', label: 'Lawicel / CANtact' },
  { id: 'MQTT', label: 'MQTT CAN Bridge' },
];

const NOMINAL_BITRATES: { id: string; label: string }[] = [
  { id: '500000', label: '500k bps' },
  { id: '250000', label: '250k bps' },
  { id: '1000000', label: '1M bps' },
  { id: '125000', label: '125k bps' },
];

export const ConnectionModal: React.FC<ConnectionModalProps> = ({
  isOpen,
  onClose,
  connections,
  setConnections,
  onConnectDevice,
  onDisconnectDevice
}) => {
  const [modalTab, setModalTab] = useState<'auto_detect' | 'manual'>('auto_detect');
  const [newConnName, setNewConnName] = useState('');
  const [newConnType, setNewConnType] = useState<ConnectionType>('GVRET_IP');
  const [newPort, setNewPort] = useState('/dev/ttyUSB0');
  const [newIpAddress, setNewIpAddress] = useState('192.168.4.1');
  const [newTcpPort, setNewTcpPort] = useState(23);
  const [newBaud, setNewBaud] = useState(500000);
  const [newCanFdEnabled, setNewCanFdEnabled] = useState(false);
  const [newDataBitrate, setNewDataBitrate] = useState(2000000);

  if (!isOpen) return null;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newConnName) return;
    const newConn: ConnectionConfig = {
      id: 'conn-' + Date.now(),
      name: newConnName,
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

    if (onConnectDevice) {
      onConnectDevice(newConn);
    } else {
      setConnections(prev => [...prev.map(c => ({ ...c, status: 'Disconnected' as const })), newConn]);
    }
    setNewConnName('');
  };

  const handleConnectToggle = (id: string) => {
    const target = connections.find(c => c.id === id);
    if (!target) return;

    if (target.status === 'Connected') {
      if (onDisconnectDevice) {
        onDisconnectDevice(id);
      } else {
        setConnections(prev => prev.map(c => c.id === id ? { ...c, status: 'Disconnected' } : c));
      }
    } else if (onConnectDevice) {
      onConnectDevice({ ...target, status: 'Connected' });
    } else {
      setConnections(prev => prev.map(c => ({
        ...c,
        status: c.id === id ? 'Connected' : 'Disconnected'
      })));
    }
  };

  const handleDeviceConnect = (newConn: ConnectionConfig) => {
    if (onConnectDevice) {
      onConnectDevice(newConn);
    } else {
      setConnections(prev => {
        const filtered = prev.filter(c => c.ipAddress !== newConn.ipAddress && c.id !== newConn.id);
        return [newConn, ...filtered.map(c => ({ ...c, status: 'Disconnected' as const }))];
      });
    }
  };

  const handleDeviceDisconnect = (connId: string) => {
    if (onDisconnectDevice) {
      onDisconnectDevice(connId);
    } else {
      setConnections(prev => prev.map(c => c.id === connId ? { ...c, status: 'Disconnected' } : c));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-backdrop p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-border bg-surface text-foreground shadow-overlay">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-separator bg-background p-4">
          <div className="flex items-center gap-2.5">
            <Cpu className="size-5 text-accent" />
            <div>
              <h2 className="text-base font-bold text-foreground">Hardware & Network Interface Manager</h2>
              <p className="text-xs text-muted">Painless pairing for WiCAN and CAN-Do automotive devices</p>
            </div>
          </div>
          <span title="Close" className="inline-flex">
            <Button isIconOnly size="sm" variant="ghost" aria-label="Close" onPress={onClose}>
              <X className="size-5" />
            </Button>
          </span>
        </div>

        {/* Tab Switching Rail */}
        <div className="flex border-b border-separator bg-background/60 px-4 py-2 text-xs">
          <div className="flex items-center gap-1 rounded-lg border border-border bg-surface p-1">
            <Button
              size="sm"
              variant={modalTab === 'auto_detect' ? 'primary' : 'ghost'}
              onPress={() => setModalTab('auto_detect')}
              className="gap-1.5 text-xs font-medium"
            >
              <Wifi className="size-3.5" />
              <span>Network Detector (WiCAN / CAN-Do)</span>
            </Button>

            <Button
              size="sm"
              variant={modalTab === 'manual' ? 'primary' : 'ghost'}
              onPress={() => setModalTab('manual')}
              className="gap-1.5 text-xs font-medium"
            >
              <Cable className="size-3.5" />
              <span>Configured Interfaces & Manual Setup</span>
            </Button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="space-y-6 overflow-y-auto p-6">
          {modalTab === 'auto_detect' ? (
            <NetworkDeviceDetector
              connections={connections}
              onConnectDevice={handleDeviceConnect}
              onDisconnectDevice={handleDeviceDisconnect}
              onClose={onClose}
            />
          ) : (
            <div className="space-y-6">
              {/* Active Connections List */}
              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Configured Interfaces</h3>
                <div className="space-y-2">
                  {connections.map(conn => (
                    <div key={conn.id} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background p-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`size-2.5 rounded-full ${conn.status === 'Connected' ? 'animate-pulse bg-success' : 'bg-muted/40'}`} />
                          <span className="text-sm font-bold text-foreground">{conn.name}</span>
                          <Chip size="sm" variant="secondary">
                            <Chip.Label className="font-mono">{conn.type}</Chip.Label>
                          </Chip>
                          {conn.canFdEnabled && (
                            <Chip size="sm" variant="soft" color="accent">
                              <Chip.Label className="font-mono font-bold">
                                FD {formatBitrate(conn.dataBitrate || 2000000)}
                              </Chip.Label>
                            </Chip>
                          )}
                        </div>
                        <p className="mt-1 font-mono text-xs text-muted">
                          {conn.type === 'GVRET_IP'
                            ? `Endpoint: ${conn.ipAddress || conn.port} (GVRET TCP) | ${formatBitrate(conn.baudRate)}${conn.canFdEnabled ? ` / ${formatBitrate(conn.dataBitrate || 2000000)} FD` : ''}`
                            : `Port: ${conn.port} | Baud: ${formatBitrate(conn.baudRate)}${conn.canFdEnabled ? ` / ${formatBitrate(conn.dataBitrate || 2000000)} FD` : ''}`}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Button
                          size="sm"
                          variant={conn.status === 'Connected' ? 'danger-soft' : 'primary'}
                          onPress={() => handleConnectToggle(conn.id)}
                        >
                          {conn.status === 'Connected' ? 'Disconnect' : 'Connect'}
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
                  ))}
                </div>
              </div>

              {/* Add Connection Form */}
              <form onSubmit={handleAdd} className="space-y-3 rounded-lg border border-border bg-background p-4">
                <h3 className="text-xs font-semibold text-foreground">Add Custom Interface</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <TextField name="conn-name" fullWidth value={newConnName} onChange={setNewConnName}>
                    <Label>Interface Name</Label>
                    <Input placeholder="e.g. WiCAN ESP32 or CAN-Do Dongle" />
                  </TextField>

                  <Select
                    className="w-full"
                    value={newConnType}
                    onChange={(key) => {
                      if (key !== null) setNewConnType(String(key) as ConnectionType);
                    }}
                  >
                    <Label>Protocol Type</Label>
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        {PROTOCOL_OPTIONS.map(opt => (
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
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <TextField
                      name="ip-address"
                      fullWidth
                      value={newIpAddress}
                      onChange={setNewIpAddress}
                      className="sm:col-span-2"
                    >
                      <Label>IP Address / Hostname</Label>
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
                      <Input placeholder="23" className="font-mono" />
                    </TextField>
                  </div>
                ) : (
                  <TextField name="port" fullWidth value={newPort} onChange={setNewPort}>
                    <Label>Port / Device Path</Label>
                    <Input className="font-mono" />
                  </TextField>
                )}

                <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3">
                  <Select
                    className="w-full"
                    value={String(newBaud)}
                    onChange={(key) => {
                      if (key !== null) setNewBaud(Number(key));
                    }}
                  >
                    <Label>Nominal Bitrate</Label>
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

                  <div className="pb-2">
                    <Switch size="sm" isSelected={newCanFdEnabled} onChange={setNewCanFdEnabled}>
                      <Switch.Content>
                        <Switch.Control>
                          <Switch.Thumb />
                        </Switch.Control>
                        <Label className={newCanFdEnabled ? 'font-semibold text-accent' : 'font-semibold'}>
                          Enable CAN FD
                        </Label>
                      </Switch.Content>
                    </Switch>
                  </div>

                  <Select
                    className="w-full"
                    value={String(newDataBitrate)}
                    isDisabled={!newCanFdEnabled}
                    onChange={(key) => {
                      if (key !== null) setNewDataBitrate(Number(key));
                    }}
                  >
                    <Label>Data Bitrate (FD)</Label>
                    <Select.Trigger className="font-mono">
                      <Select.Value />
                      <Select.Indicator />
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
                </div>

                {newCanFdEnabled && (
                  <Alert status="warning">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Description>
                        Requires CAN FD hardware (WiCAN Pro, MCP2518FD GVRET, PCAN-USB FD, or SocketCAN FD). Stock ESP32-C3 WiCAN TWAI is Classic CAN only.
                      </Alert.Description>
                    </Alert.Content>
                  </Alert>
                )}

                <Button type="submit" fullWidth variant="primary" className="text-xs font-semibold">
                  Add Interface
                </Button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
