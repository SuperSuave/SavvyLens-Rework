import React, { useState } from 'react';
import {
  Wifi, Radio, RefreshCw, Zap, Activity, ShieldCheck,
  AlertCircle, Gauge, Cpu, BatteryCharging, CheckCircle2, Signal
} from 'lucide-react';
import { Button, Chip, ListBox, Select } from '@heroui/react';
import { DetectedDevice, ConnectionConfig } from '../types';
import {
  DEFAULT_DISCOVERABLE_DEVICES,
  scanLocalSubnet,
  createConnectionFromDevice,
  pingDevice
} from '../utils/deviceDetector';
import { createDualBusWiCANChannels, getBusBadgeClass } from '../utils/busManager';
import { formatBitrate } from '../utils/canFd';

interface NetworkDeviceDetectorProps {
  connections: ConnectionConfig[];
  onConnectDevice: (connection: ConnectionConfig) => void;
  onDisconnectDevice?: (connectionId: string) => void;
  onClose?: () => void;
  compact?: boolean;
}

const SUBNETS = [
  { id: '192.168.4', label: '192.168.4.x (AP Mode)' },
  { id: '192.168.1', label: '192.168.1.x (Home/Shop LAN)' },
  { id: '192.168.0', label: '192.168.0.x (LAN)' },
  { id: '10.0.0', label: '10.0.0.x (Enterprise)' },
];

const QUICK_PRESETS: { label: string; device: DetectedDevice }[] = [
  {
    label: 'WiCAN Pro Dual-Bus (1× Classic + 1× FD)',
    device: {
      id: 'quick-wican-pro-dual',
      name: 'WiCAN Pro Dual-Bus',
      family: 'WiCAN',
      model: 'WiCAN Pro (1× Classic CAN + 1× CAN FD)',
      ipAddress: '192.168.4.1',
      tcpPort: 23,
      protocol: 'GVRET_IP',
      macAddress: 'DC:54:75:FD:00:02',
      hostname: 'wican-pro.local',
      firmwareVersion: 'MeatPi Pro Dual-Bus v4.20',
      channelCount: 2,
      activeBitrate: 500000,
      canFdEnabled: true,
      dataBitrate: 2000000,
      supportsCanFd: true,
      buses: createDualBusWiCANChannels(),
      status: 'Discovered',
      lastSeenMs: Date.now(),
      isAccessPointMode: true
    }
  },
  {
    label: 'WiCAN Pro FD (192.168.4.1:23)',
    device: {
      id: 'quick-wican-pro-fd',
      name: 'WiCAN Pro FD (CAN FD 500k/2M)',
      family: 'WiCAN',
      model: 'WiCAN Pro (CAN FD Controller)',
      ipAddress: '192.168.4.1',
      tcpPort: 23,
      protocol: 'GVRET_IP',
      macAddress: 'DC:54:75:FD:00:01',
      hostname: 'wican-pro.local',
      firmwareVersion: 'MeatPi Pro FD v4.10',
      channelCount: 1,
      activeBitrate: 500000,
      canFdEnabled: true,
      dataBitrate: 2000000,
      supportsCanFd: true,
      status: 'Discovered',
      lastSeenMs: Date.now(),
      isAccessPointMode: true
    }
  },
  {
    label: 'CAN-Do AP (192.168.4.1:23)',
    device: {
      id: 'quick-cando-ap',
      name: 'CAN-Do AP (SuperSuave)',
      family: 'CAN-Do',
      model: 'WiCAN OBD-II (ESP32-C3)',
      ipAddress: '192.168.4.1',
      tcpPort: 23,
      protocol: 'GVRET_IP',
      macAddress: 'DC:54:75:A8:12:F0',
      hostname: 'cando.local',
      firmwareVersion: 'CAN-Do (SuperSuave/can-do)',
      channelCount: 1,
      activeBitrate: 500000,
      status: 'Discovered',
      lastSeenMs: Date.now(),
      isAccessPointMode: true
    }
  },
  {
    label: 'WiCAN AP (192.168.4.1:23)',
    device: {
      id: 'quick-wican-ap',
      name: 'WiCAN AP (Stock MeatPi)',
      family: 'WiCAN',
      model: 'WiCAN OBD-II (ESP32-C3)',
      ipAddress: '192.168.4.1',
      tcpPort: 23,
      protocol: 'GVRET_IP',
      macAddress: 'DC:54:75:00:00:01',
      hostname: 'wican.local',
      firmwareVersion: 'MeatPi Stock v3.15',
      channelCount: 1,
      activeBitrate: 500000,
      status: 'Discovered',
      lastSeenMs: Date.now(),
      isAccessPointMode: true
    }
  },
  {
    label: 'cando.local:23',
    device: {
      id: 'quick-cando-mdns',
      name: 'CAN-Do mDNS (cando.local:23)',
      family: 'CAN-Do',
      model: 'WiCAN OBD-II (ESP32-C3)',
      ipAddress: 'cando.local',
      tcpPort: 23,
      protocol: 'GVRET_IP',
      macAddress: 'DC:54:75:11:22:33',
      hostname: 'cando.local',
      firmwareVersion: 'CAN-Do (SuperSuave/can-do)',
      channelCount: 1,
      activeBitrate: 500000,
      status: 'Discovered',
      lastSeenMs: Date.now(),
      isAccessPointMode: false
    }
  },
  {
    label: 'wican.local:23',
    device: {
      id: 'quick-wican-mdns',
      name: 'WiCAN mDNS (wican.local:23)',
      family: 'WiCAN',
      model: 'WiCAN OBD-II (ESP32-C3)',
      ipAddress: 'wican.local',
      tcpPort: 23,
      protocol: 'GVRET_IP',
      macAddress: 'DC:54:75:AA:BB:CC',
      hostname: 'wican.local',
      firmwareVersion: 'MeatPi Stock v3.15',
      channelCount: 1,
      activeBitrate: 500000,
      status: 'Discovered',
      lastSeenMs: Date.now(),
      isAccessPointMode: false
    }
  }
];

export const NetworkDeviceDetector: React.FC<NetworkDeviceDetectorProps> = ({
  connections,
  onConnectDevice,
  onDisconnectDevice,
  compact = false
}) => {
  const [discoveredDevices, setDiscoveredDevices] = useState<DetectedDevice[]>(DEFAULT_DISCOVERABLE_DEVICES);
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanProgress, setScanProgress] = useState<number>(100);
  const [scanningIp, setScanningIp] = useState<string>('');
  const [subnet, setSubnet] = useState<string>('192.168.4');
  const [familyFilter, setFamilyFilter] = useState<'All' | 'WiCAN' | 'CAN-Do'>('All');
  const [devicePings, setDevicePings] = useState<Record<string, number>>({});
  const [isPinging, setIsPinging] = useState<Record<string, boolean>>({});

  // Devices are pre-seeded with DEFAULT_DISCOVERABLE_DEVICES; users trigger subnet scans on demand.

  const handleScan = async (targetSubnet: string) => {
    setIsScanning(true);
    setScanProgress(0);
    setScanningIp(`${targetSubnet}.1`);

    try {
      const results = await scanLocalSubnet(
        {
          subnet: targetSubnet,
          searchWiCAN: familyFilter === 'All' || familyFilter === 'WiCAN',
          searchCanDo: familyFilter === 'All' || familyFilter === 'CAN-Do',
          probePorts: [23, 10001, 80, 3333]
        },
        (progress, ip) => {
          setScanProgress(progress);
          setScanningIp(ip);
        }
      );
      setDiscoveredDevices(results);
    } catch (err) {
      console.error('Scan failed:', err);
    } finally {
      setIsScanning(false);
      setScanProgress(100);
    }
  };

  const handlePing = async (device: DetectedDevice) => {
    setIsPinging(prev => ({ ...prev, [device.id]: true }));
    try {
      const latency = await pingDevice(device);
      setDevicePings(prev => ({ ...prev, [device.id]: latency }));
    } finally {
      setIsPinging(prev => ({ ...prev, [device.id]: false }));
    }
  };

  const handle1ClickConnect = (device: DetectedDevice) => {
    const newConn = createConnectionFromDevice(device);
    onConnectDevice(newConn);
  };

  // Check if a device is already configured and connected
  const isDeviceConnected = (device: DetectedDevice) => {
    return connections.some(
      c => c.status === 'Connected' &&
      (c.ipAddress === device.ipAddress || c.name.includes(device.name) || c.macAddress === device.macAddress)
    );
  };

  const filteredDevices = discoveredDevices.filter(dev => {
    if (familyFilter === 'All') return true;
    return dev.family === familyFilter;
  });

  return (
    <div className={`flex flex-col overflow-hidden rounded-3xl border border-border bg-surface text-foreground ${compact ? '' : ''}`}>
      {/* Top Banner & Title */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-separator bg-surface-secondary p-4">
        <div className="flex items-center gap-3">
          <div className="rounded-lg border border-accent/40 bg-accent-soft p-2.5 text-accent">
            <Wifi className="size-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-foreground">Automated Network Device Detector</h2>
              <Chip size="sm" variant="soft" color="success">
                <Chip.Label>WiCAN OBD-II & CAN-Do Auto-Discovery</Chip.Label>
              </Chip>
            </div>
            <p className="mt-0.5 text-xs text-muted">
              Zero-config detection for WiCAN OBD-II (ESP32-C3) running CAN-Do (SuperSuave) or MeatPi stock firmware over WiFi & LAN
            </p>
          </div>
        </div>

        {/* Scan Actions & Subnet Selector */}
        <div className="flex items-center gap-2">
          <Select
            aria-label="Scan subnet"
            className="w-52"
            value={subnet}
            onChange={(key) => {
              if (key !== null) {
                const next = String(key);
                setSubnet(next);
                handleScan(next);
              }
            }}
          >
            <Select.Trigger className="h-8 min-h-8 font-mono text-xs">
              <Select.Value />
              <Select.Indicator className="size-3.5" />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {SUBNETS.map(opt => (
                  <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                    {opt.label}
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>

          <Button
            size="sm"
            variant="primary"
            isDisabled={isScanning}
            onPress={() => handleScan(subnet)}
          >
            <RefreshCw className={`size-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            {isScanning ? 'Scanning...' : 'Scan Subnet'}
          </Button>
        </div>
      </div>

      {/* Live Scan Radar & Progress Indicator */}
      {isScanning && (
        <div className="flex items-center justify-between gap-3 border-b border-separator bg-background px-4 py-2.5 font-mono text-xs">
          <div className="flex items-center gap-2 text-accent">
            <Radio className="size-4" />
            <span>Scanning {scanningIp}:23 (GVRET over IP & mDNS probe)...</span>
          </div>
          <div className="flex w-48 items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-default">
              <div
                className="h-full bg-accent transition-all duration-150"
                style={{ width: `${scanProgress}%` }}
              />
            </div>
            <span className="text-[10px] text-muted">{scanProgress}%</span>
          </div>
        </div>
      )}

      {/* Filter Tabs: All, CAN-Do (SuperSuave), WiCAN (MeatPi) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator bg-surface-secondary px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] text-muted">Firmware / Profile:</span>
          {([
            { id: 'All', label: 'All Devices' },
            { id: 'CAN-Do', label: 'CAN-Do (SuperSuave FW)' },
            { id: 'WiCAN', label: 'WiCAN (MeatPi Stock)' },
          ] as const).map(tab => (
            <Button
              key={tab.id}
              size="sm"
              variant={familyFilter === tab.id ? 'primary' : 'ghost'}
              onPress={() => setFamilyFilter(tab.id)}
            >
              {tab.label}
            </Button>
          ))}
        </div>

        <div className="font-mono text-[11px] text-muted">
          {filteredDevices.length} node{filteredDevices.length === 1 ? '' : 's'} detected
        </div>
      </div>

      {/* Discovered Hardware Devices Cards */}
      <div className="max-h-[420px] space-y-3 overflow-y-auto p-4">
        {filteredDevices.length === 0 ? (
          <div className="space-y-3 rounded-lg border border-border bg-background py-10 text-center">
            <AlertCircle className="mx-auto size-8 text-muted" />
            <div className="mx-auto max-w-md">
              <p className="text-sm font-semibold text-foreground">No hardware detected on {subnet}.x</p>
              <p className="mt-1 text-xs text-muted">
                Make sure your computer or tablet is connected to the device WiFi Access Point (e.g. <strong className="text-foreground">WiCAN_XXXX</strong> or <strong className="text-foreground">CAN-Do_WiFi</strong>) or change the subnet selector above.
              </p>
            </div>
            <Button size="sm" variant="secondary" onPress={() => handleScan('192.168.4')}>
              Probe 192.168.4.x (Default AP Mode)
            </Button>
          </div>
        ) : (
          filteredDevices.map(device => {
            const isConnected = isDeviceConnected(device);
            const pingMs = devicePings[device.id];
            const isDevicePinging = isPinging[device.id];

            return (
              <div
                key={device.id}
                className={`rounded-lg border p-4 transition-colors ${
                  isConnected
                    ? 'border-success/40 bg-background-secondary'
                    : 'border-border bg-background-secondary/50 hover:border-border-secondary'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  {/* Left Column: Device Identity & Details */}
                  <div className="min-w-[260px] flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`size-2.5 rounded-full ${isConnected ? 'bg-success' : 'bg-accent'}`} />

                      {/* Family Badge */}
                      <Chip size="sm" variant="soft" color={device.family === 'WiCAN' ? 'success' : 'accent'}>
                        <Chip.Label className="font-bold uppercase tracking-wider">{device.family}</Chip.Label>
                      </Chip>

                      <h3 className="text-sm font-bold text-foreground">{device.name}</h3>

                      {device.isAccessPointMode && (
                        <Chip size="sm" variant="soft" color="warning">
                          <Chip.Label className="font-mono">AP Mode</Chip.Label>
                        </Chip>
                      )}
                    </div>

                    <p className="text-xs text-muted">
                      {device.model} • FW: <span className="font-mono text-foreground">{device.firmwareVersion}</span>
                    </p>

                    {/* Network & Protocol Info */}
                    <div className="flex flex-wrap items-center gap-2 pt-1 font-mono text-xs">
                      <span className="rounded border border-border bg-surface px-2 py-0.5 font-bold text-accent">
                        {device.ipAddress}:{device.tcpPort}
                      </span>
                      <span className="rounded border border-border bg-surface px-2 py-0.5 text-foreground">
                        {device.hostname}
                      </span>
                      <span className="rounded border border-border bg-surface px-2 py-0.5 text-[11px] text-muted">
                        MAC: {device.macAddress}
                      </span>
                    </div>

                    {/* Telemetry Pills: Channel Count, Speed, Battery Voltage, RSSI */}
                    <div className="flex flex-wrap items-center gap-2 pt-1.5 text-[11px]">
                      <span className="flex items-center gap-1 rounded border border-border bg-surface px-2 py-0.5 text-foreground">
                        <Cpu className="size-3 text-accent" />
                        <span>
                          {device.buses && device.buses.length > 1
                            ? `${device.buses.length} Independent Buses (${device.buses.filter(b => b.canFdEnabled).length}× FD, ${device.buses.filter(b => !b.canFdEnabled).length}× Classic)`
                            : device.supportsCanFd
                              ? 'CAN FD Controller (Up to 64B / 8 Mbps)'
                              : '1x Classic CAN (ESP32-C3 TWAI • Classic Only)'}
                        </span>
                      </span>

                      {device.buses && device.buses.length > 1 ? (
                        device.buses.map(ch => (
                          <span
                            key={ch.localBusIndex}
                            className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${getBusBadgeClass(ch.localBusIndex, ch.canFdEnabled)}`}
                          >
                            Bus {ch.localBusIndex}: {ch.canFdEnabled ? `CAN FD ${formatBitrate(ch.baudRate)}/${formatBitrate(ch.dataBitrate || 2000000)}` : `Classic ${formatBitrate(ch.baudRate)}`}
                          </span>
                        ))
                      ) : device.supportsCanFd ? (
                        <Chip size="sm" variant="soft" color="accent">
                          <Chip.Label className="font-mono font-bold">CAN FD Ready</Chip.Label>
                        </Chip>
                      ) : (
                        <Chip size="sm" variant="secondary">
                          <Chip.Label className="font-mono">Classic CAN</Chip.Label>
                        </Chip>
                      )}

                      {device.family === 'CAN-Do' && (
                        <Chip size="sm" variant="soft" color="accent">
                          <Chip.Label className="font-mono">SuperSuave/can-do</Chip.Label>
                        </Chip>
                      )}

                      {(!device.buses || device.buses.length <= 1) && (
                        <span className="flex items-center gap-1 rounded border border-border bg-surface px-2 py-0.5 font-mono text-foreground">
                          <Gauge className="size-3 text-warning" />
                          <span>
                            {device.activeBitrate / 1000}k
                            {device.canFdEnabled && device.dataBitrate ? ` / ${device.dataBitrate / 1000000}M FD` : ' bps'}
                          </span>
                        </span>
                      )}

                      {device.batteryVoltage && (
                        <span className="flex items-center gap-1 rounded border border-success/30 bg-success-soft px-2 py-0.5 font-mono text-success-soft-foreground">
                          <BatteryCharging className="size-3 text-success" />
                          <span>{device.batteryVoltage.toFixed(1)}V (Pin 16)</span>
                        </span>
                      )}

                      {device.rssi && (
                        <span className="flex items-center gap-1 rounded border border-border bg-surface px-2 py-0.5 font-mono text-foreground">
                          <Signal className="size-3 text-accent" />
                          <span>{device.rssi} dBm</span>
                        </span>
                      )}

                      {pingMs !== undefined && (
                        <Chip size="sm" variant="soft" color="success">
                          <Chip.Label className="font-mono font-semibold">Ping: {pingMs}ms</Chip.Label>
                        </Chip>
                      )}
                    </div>
                  </div>

                  {/* Right Column: Actions */}
                  <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                    {isConnected ? (
                      <div className="flex items-center gap-2">
                        <Chip size="sm" variant="soft" color="success" className="h-8">
                          <CheckCircle2 className="size-3.5" />
                          <Chip.Label>Active Stream</Chip.Label>
                        </Chip>

                        {onDisconnectDevice && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onPress={() => {
                              const match = connections.find(c => c.ipAddress === device.ipAddress);
                              if (match) onDisconnectDevice(match.id);
                            }}
                          >
                            Disconnect
                          </Button>
                        )}
                      </div>
                    ) : (
                      <Button size="sm" variant="primary" onPress={() => handle1ClickConnect(device)}>
                        <Zap className="size-3.5" />
                        Connect Now
                      </Button>
                    )}

                    <Button
                      size="sm"
                      variant="secondary"
                      isDisabled={isDevicePinging}
                      onPress={() => handlePing(device)}
                      className="font-mono text-[11px]"
                    >
                      <Activity className={`size-3 ${isDevicePinging ? 'animate-spin text-accent' : ''}`} />
                      {isDevicePinging ? 'Pinging...' : 'Ping Test'}
                    </Button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Quick Access Hotspot Connect Shortcuts */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-separator bg-surface-secondary p-4 text-xs">
        <div className="flex items-center gap-2 text-muted">
          <ShieldCheck className="size-4 text-success" />
          <span>Quick Connect Presets:</span>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          {QUICK_PRESETS.map(preset => (
            <Button
              key={preset.device.id}
              size="sm"
              variant="secondary"
              className="font-mono text-[11px]"
              onPress={() => handle1ClickConnect(preset.device)}
            >
              {preset.label}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
};
