import React, { useState } from 'react';
import { Cpu, Trash2, X, Wifi, Cable, Layers } from 'lucide-react';
import { Alert, Button, Chip, Input, Label, ListBox, Select, Switch, TextField } from '@heroui/react';
import { ConnectionConfig } from '../types';
import { NetworkDeviceDetector } from './NetworkDeviceDetector';
import { CAN_FD_DATA_BITRATES, formatBitrate } from '../utils/canFd';
import {
  buildGlobalBusMap,
  createDualBusWiCANChannels,
  getBusBadgeClass,
  getConnectionBuses,
} from '../utils/busManager';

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

  const globalBuses = buildGlobalBusMap(connections);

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
      buses: [
        {
          localBusIndex: 0,
          label: newCanFdEnabled ? 'CAN FD Bus' : 'Classic CAN Bus',
          enabled: true,
          listenOnly: false,
          baudRate: newBaud,
          canFdEnabled: newCanFdEnabled,
          dataBitrate: newCanFdEnabled ? newDataBitrate : undefined,
        },
      ],
      port: newConnType === 'GVRET_IP' ? `${newIpAddress}:${newTcpPort}` : newPort,
      ipAddress: newConnType === 'GVRET_IP' ? newIpAddress : undefined,
      tcpPort: newConnType === 'GVRET_IP' ? newTcpPort : undefined,
      isLogging: true
    };

    if (onConnectDevice) {
      onConnectDevice(newConn);
    } else {
      setConnections(prev => [...prev, newConn]);
    }
    setNewConnName('');
  };

  const handleAddDualBusWiCAN = () => {
    const channels = createDualBusWiCANChannels();
    const newConn: ConnectionConfig = {
      id: 'conn-wican-dual-' + Date.now(),
      name: 'WiCAN Pro Dual-Bus',
      type: 'GVRET_IP',
      status: 'Connected',
      baudRate: 500000,
      canFdEnabled: true,
      dataBitrate: 2000000,
      buses: channels,
      port: `${newIpAddress || '192.168.4.1'}:${newTcpPort || 23}`,
      ipAddress: newIpAddress || '192.168.4.1',
      tcpPort: newTcpPort || 23,
      isLogging: true,
      deviceFamily: 'WiCAN',
      deviceModel: 'WiCAN Pro (1× Classic CAN + 1× CAN FD)',
    };
    if (onConnectDevice) {
      onConnectDevice(newConn);
    } else {
      setConnections(prev => [...prev, newConn]);
    }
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
      setConnections(prev => prev.map(c => c.id === id ? { ...c, status: 'Connected' } : c));
    }
  };

  const handleDeviceConnect = (newConn: ConnectionConfig) => {
    if (onConnectDevice) {
      onConnectDevice(newConn);
    } else {
      setConnections(prev => {
        const filtered = prev.filter(c => c.ipAddress !== newConn.ipAddress && c.id !== newConn.id);
        return [{ ...newConn, status: 'Connected' as const }, ...filtered];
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
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Configured Interfaces</h3>
                  <span className="font-mono text-[11px] text-muted">
                    {globalBuses.length} global bus{globalBuses.length === 1 ? '' : 'es'} mapped
                  </span>
                </div>
                <div className="space-y-2">
                  {connections.map(conn => {
                    const connChannels = getConnectionBuses(conn);
                    const connGlobalBuses = globalBuses.filter(g => g.connectionId === conn.id);
                    return (
                    <div key={conn.id} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background p-4">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`size-2.5 rounded-full ${conn.status === 'Connected' ? 'bg-success' : 'bg-muted/40'}`} />
                          <span className="text-sm font-bold text-foreground">{conn.name}</span>
                          <Chip size="sm" variant="secondary">
                            <Chip.Label className="font-mono">{conn.type}</Chip.Label>
                          </Chip>
                          {connChannels.length > 1 && (
                            <Chip size="sm" variant="soft" color="accent">
                              <Chip.Label className="font-mono font-bold">{connChannels.length} Buses</Chip.Label>
                            </Chip>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                          {connGlobalBuses.map(gb => (
                            <span
                              key={gb.globalBus}
                              className={`rounded border px-1.5 py-0.5 font-semibold ${getBusBadgeClass(gb.globalBus, gb.canFdEnabled)} ${!gb.enabled ? 'opacity-45' : ''}`}
                            >
                              can{gb.globalBus}: {gb.canFdEnabled ? `FD ${formatBitrate(gb.baudRate)}/${formatBitrate(gb.dataBitrate || 2000000)}` : `Classic ${formatBitrate(gb.baudRate)}`}
                            </span>
                          ))}
                        </div>
                        <p className="font-mono text-xs text-muted">
                          {conn.type === 'GVRET_IP'
                            ? `Endpoint: ${conn.ipAddress || conn.port} (GVRET TCP)`
                            : `Port: ${conn.port}`}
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
                  );
                  })}
                </div>
              </div>

              {/* Add Connection Form */}
              <form onSubmit={handleAdd} className="space-y-3 rounded-lg border border-border bg-background p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-foreground">Add Custom Interface</h3>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onPress={handleAddDualBusWiCAN}
                    className="h-7 min-h-0 gap-1.5 text-[11px]"
                  >
                    <Layers className="size-3.5 text-accent" />
                    Preset: WiCAN Dual-Bus (1× Classic + 1× FD)
                  </Button>
                </div>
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
