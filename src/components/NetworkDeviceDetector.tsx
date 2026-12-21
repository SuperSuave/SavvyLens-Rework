import React, { useMemo, useRef, useState } from 'react';
import {
  Wifi, Radio, RefreshCw, Zap, Activity, ShieldCheck,
  AlertCircle, Gauge, Cpu, BatteryCharging, CheckCircle2, Signal
} from 'lucide-react';
import { Button, Chip, ListBox, Select } from '@heroui/react';
import { DetectedDevice, ConnectionConfig, DeviceFamily } from '../types';
import {
  scanLocalSubnet,
  createConnectionFromDevice,
  pingDevice,
  resolveProbeTransport,
  type ProbeCapability,
  type ProbeResult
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

const FAMILY_TABS: { id: 'All' | DeviceFamily; label: string }[] = [
  { id: 'All', label: 'All Devices' },
  { id: 'WiCAN', label: 'WiCAN' },
  { id: 'CAN-Do', label: 'CAN-Do' },
  { id: 'GVRET', label: 'GVRET' },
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

function connectionMatchesDevice(connection: ConnectionConfig, device: DetectedDevice): boolean {
  if (device.ipAddress && connection.ipAddress && connection.ipAddress === device.ipAddress) return true;
  if (device.macAddress && connection.macAddress && connection.macAddress === device.macAddress) return true;
  return Boolean(device.name && connection.name && connection.name.includes(device.name));
}

export const NetworkDeviceDetector: React.FC<NetworkDeviceDetectorProps> = ({
  connections,
  onConnectDevice,
  onDisconnectDevice,
  compact = false
}) => {
  const [discoveredDevices, setDiscoveredDevices] = useState<DetectedDevice[]>([]);
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanProgress, setScanProgress] = useState<number>(0);
  const [scanningIp, setScanningIp] = useState<string>('');
  const [subnet, setSubnet] = useState<string>('192.168.4');
  const [familyFilter, setFamilyFilter] = useState<'All' | DeviceFamily>('All');
  const [devicePings, setDevicePings] = useState<Record<string, ProbeResult>>({});
  const [isPinging, setIsPinging] = useState<Record<string, boolean>>({});
  const [scanError, setScanError] = useState<string | null>(null);
  const [hasScanned, setHasScanned] = useState<boolean>(false);
  const scanTokenRef = useRef(0);

  const probeCapability = useMemo<ProbeCapability>(() => resolveProbeTransport(), []);
  const canProbe = probeCapability.transport !== 'unavailable';

  const handleScan = async (targetSubnet: string) => {
    if (isScanning) return;
    const token = scanTokenRef.current + 1;
    scanTokenRef.current = token;

    setIsScanning(true);
    setScanError(null);
    setScanProgress(0);
    setScanningIp(`${targetSubnet}.1`);
    setDevicePings({});

    try {
      const results = await scanLocalSubnet(
        { subnet: targetSubnet, timeoutMs: 450 },
        (progress, ip) => {
          if (scanTokenRef.current !== token) return;
          setScanProgress(progress);
          setScanningIp(ip);
        }
      );
      if (scanTokenRef.current !== token) return;
      setDiscoveredDevices(results);
    } catch (err: any) {
      if (scanTokenRef.current !== token) return;
      setDiscoveredDevices([]);
      setScanError(err?.message || 'Network scan failed');
    } finally {
      if (scanTokenRef.current === token) {
        setIsScanning(false);
        setHasScanned(true);
      }
    }
  };

  const handlePing = async (device: DetectedDevice) => {
    setIsPinging(prev => ({ ...prev, [device.id]: true }));
    try {
      const result = await pingDevice(device);
      setDevicePings(prev => ({ ...prev, [device.id]: result }));
      setDiscoveredDevices(prev => prev.map(d =>
        d.id === device.id
          ? { ...d, status: result.reachable ? 'Discovered' : 'Unreachable' }
          : d
      ));
    } finally {
      setIsPinging(prev => ({ ...prev, [device.id]: false }));
    }
  };

  const handle1ClickConnect = (device: DetectedDevice) => {
    const newConn = createConnectionFromDevice(device);
    onConnectDevice(newConn);
  };

  const findConnectedConnection = (device: DetectedDevice) =>
    connections.find(c => c.status === 'Connected' && connectionMatchesDevice(c, device));

  const filteredDevices = discoveredDevices.filter(dev => {
    if (familyFilter === 'All') return true;
    return dev.family === familyFilter;
  });

  const scanModeLabel = probeCapability.transport === 'websocket'
    ? 'WebSocket /ws probe'
    : 'TCP probe on ports 23, 10001';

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
            isDisabled={isScanning || !canProbe}
            onChange={(key) => {
              if (key !== null) {
                const next = String(key);
                setSubnet(next);
                if (canProbe) void handleScan(next);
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
            isDisabled={isScanning || !canProbe}
            onPress={() => handleScan(subnet)}
          >
            <RefreshCw className={`size-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            {isScanning ? 'Scanning...' : 'Scan Subnet'}
          </Button>
        </div>
      </div>

      {/* Probe availability notice */}
      {!canProbe && (
        <div className="flex items-start gap-2 border-b border-separator bg-background px-4 py-3 text-xs">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-warning" />
          <div>
            <p className="font-semibold text-foreground">Live network probing is not available here</p>
            <p className="mt-0.5 text-muted">{probeCapability.reason}</p>
          </div>
        </div>
      )}

      {/* Live Scan Radar & Progress Indicator */}
      {isScanning && (
        <div className="flex items-center justify-between gap-3 border-b border-separator bg-background px-4 py-2.5 font-mono text-xs">
          <div className="flex items-center gap-2 text-accent">
            <Radio className="size-4" />
            <span>Scanning {scanningIp} ({scanModeLabel})...</span>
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

      {/* Filter Tabs: All, WiCAN, CAN-Do, GVRET */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator bg-surface-secondary px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] text-muted">Profile:</span>
          {FAMILY_TABS.map(tab => (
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
              {!hasScanned ? (
                <>
                  <p className="text-sm font-semibold text-foreground">No scan has run yet</p>
                  <p className="mt-1 text-xs text-muted">
                    Select a subnet and press <strong className="text-foreground">Scan Subnet</strong> to probe hosts for GVRET TCP or WebSocket interfaces.
                  </p>
                </>
              ) : scanError ? (
                <>
                  <p className="text-sm font-semibold text-foreground">Scan could not run</p>
                  <p className="mt-1 text-xs text-muted">{scanError}</p>
                </>
              ) : discoveredDevices.length > 0 ? (
                <>
                  <p className="text-sm font-semibold text-foreground">No {familyFilter} devices found</p>
                  <p className="mt-1 text-xs text-muted">
                    {discoveredDevices.length} device{discoveredDevices.length === 1 ? '' : 's'} detected. Switch to All Devices to see them.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold text-foreground">No hardware detected on {subnet}.x</p>
                  <p className="mt-1 text-xs text-muted">
                    Make sure your computer or tablet is connected to the device WiFi Access Point (e.g. <strong className="text-foreground">WiCAN_XXXX</strong> or <strong className="text-foreground">CAN-Do_WiFi</strong>) or change the subnet selector above.
                  </p>
                </>
              )}
            </div>
            {canProbe && (
              <Button
                size="sm"
                variant="secondary"
                isDisabled={isScanning}
                onPress={() => {
                  setSubnet('192.168.4');
                  void handleScan('192.168.4');
                }}
              >
                Probe 192.168.4.x (Default AP Mode)
              </Button>
            )}
          </div>
        ) : (
          filteredDevices.map(device => {
            const activeConnection = findConnectedConnection(device);
            const isConnected = Boolean(activeConnection);
            const ping = devicePings[device.id];
            const isDevicePinging = Boolean(isPinging[device.id]);
            const knownProfile = Boolean(device.firmwareVersion);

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

                    {device.model && (
                      <p className="text-xs text-muted">
                        {device.model}
                        {device.firmwareVersion && (
                          <> • FW: <span className="font-mono text-foreground">{device.firmwareVersion}</span></>
                        )}
                      </p>
                    )}

                    {/* Network & Protocol Info */}
                    <div className="flex flex-wrap items-center gap-2 pt-1 font-mono text-xs">
                      <span className="rounded border border-border bg-surface px-2 py-0.5 font-bold text-accent">
                        {device.ipAddress}:{device.tcpPort}
                      </span>
                      {device.hostname && device.hostname !== device.ipAddress && (
                        <span className="rounded border border-border bg-surface px-2 py-0.5 text-foreground">
                          {device.hostname}
                        </span>
                      )}
                      <span className="rounded border border-border bg-surface px-2 py-0.5 text-[11px] text-muted">
                        {device.protocol}
                      </span>
                      {device.macAddress && (
                        <span className="rounded border border-border bg-surface px-2 py-0.5 text-[11px] text-muted">
                          MAC: {device.macAddress}
                        </span>
                      )}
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
                              : device.supportsCanFd === false
                                ? '1x Classic CAN (ESP32-C3 TWAI • Classic Only)'
                                : '1× CAN channel detected'}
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
                      ) : device.supportsCanFd === false ? (
                        <Chip size="sm" variant="secondary">
                          <Chip.Label className="font-mono">Classic CAN</Chip.Label>
                        </Chip>
                      ) : null}

                      {knownProfile && device.family === 'CAN-Do' && (
                        <Chip size="sm" variant="soft" color="accent">
                          <Chip.Label className="font-mono">SuperSuave/can-do</Chip.Label>
                        </Chip>
                      )}

                      {(!device.buses || device.buses.length <= 1) && (
                        <span
                          className="flex items-center gap-1 rounded border border-border bg-surface px-2 py-0.5 font-mono text-foreground"
                          title="Bitrate is configured on the interface and is not read from the device"
                        >
                          <Gauge className="size-3 text-warning" />
                          <span>
                            {knownProfile
                              ? `${device.activeBitrate / 1000}k${device.canFdEnabled && device.dataBitrate ? ` / ${device.dataBitrate / 1000000}M FD` : ' bps'}`
                              : `${device.activeBitrate / 1000}k default`}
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

                      {ping && ping.reachable && ping.latencyMs !== undefined && (
                        <Chip size="sm" variant="soft" color="success">
                          <Chip.Label className="font-mono font-semibold">Ping: {ping.latencyMs}ms</Chip.Label>
                        </Chip>
                      )}

                      {ping && !ping.reachable && (
                        <span title={ping.error || 'No response'}>
                          <Chip size="sm" variant="soft" color="danger">
                            <Chip.Label className="font-mono font-semibold">Unreachable</Chip.Label>
                          </Chip>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Right Column: Actions */}
                  <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                    {isConnected && activeConnection ? (
                      <div className="flex items-center gap-2">
                        <Chip size="sm" variant="soft" color="success" className="h-8">
                          <CheckCircle2 className="size-3.5" />
                          <Chip.Label>Active Stream</Chip.Label>
                        </Chip>

                        {onDisconnectDevice && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onPress={() => onDisconnectDevice(activeConnection.id)}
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
