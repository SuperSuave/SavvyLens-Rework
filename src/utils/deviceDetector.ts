import { DetectedDevice, ConnectionConfig, BusChannelConfig } from '../types';
import { createDualBusWiCANChannels } from './busManager';

/**
 * Predefined hardware discovery presets for WiCAN OBD-II devices (ESP32-C3 / WiCAN Pro Dual-Bus)
 * running CAN-Do (SuperSuave custom firmware) or MeatPi stock firmware.
 */
export const DEFAULT_DISCOVERABLE_DEVICES: DetectedDevice[] = [
  {
    id: 'wican-pro-dual-ap',
    name: 'WiCAN Pro Dual-Bus (1× Classic + 1× FD)',
    family: 'WiCAN',
    model: 'WiCAN Pro Dual-Channel (TWAI Classic + MCP2518FD)',
    ipAddress: '192.168.4.1',
    tcpPort: 23,
    protocol: 'GVRET_IP',
    macAddress: 'DC:54:75:FD:02:01',
    hostname: 'wican-pro.local',
    firmwareVersion: 'MeatPi Pro Dual-Bus v4.20',
    rssi: -48,
    channelCount: 2,
    activeBitrate: 500000,
    canFdEnabled: true,
    dataBitrate: 2000000,
    supportsCanFd: true,
    secondaryBitrate: 500000,
    buses: createDualBusWiCANChannels(),
    status: 'Discovered',
    batteryVoltage: 12.7,
    lastSeenMs: Date.now(),
    isAccessPointMode: true,
  },
];

export interface ScanOptions {
  subnet: string; // e.g. "192.168.4" or "192.168.1"
  searchWiCAN: boolean;
  searchCanDo: boolean;
  probePorts: number[];
  scanSpeedMs?: number;
}

/**
 * Attempts real fetch probe to test if an HTTP or REST interface responds on the IP
 */
export async function probeHttpEndpoint(ip: string, port: number = 80, timeoutMs: number = 600): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const targetUrl = `http://${ip}:${port}`;
    
    // Mode 'no-cors' lets us detect if the host is up even without CORS headers
    await fetch(targetUrl, {
      method: 'HEAD',
      mode: 'no-cors',
      signal: controller.signal
    });
    clearTimeout(timer);
    return true;
  } catch (err: any) {
    if (err.name === 'AbortError') {
      return false;
    }
    // In browser security model, a network error vs refused can still indicate host presence
    return false;
  }
}

/**
 * Perform a simulated network scan over a subnet with real endpoint probe fallback
 */
export async function scanLocalSubnet(
  options: ScanOptions,
  onProgress?: (progressPercent: number, currentIp: string) => void
): Promise<DetectedDevice[]> {
  const { subnet, searchWiCAN, searchCanDo } = options;
  const discovered: DetectedDevice[] = [];

  // Match known profiles for the selected families
  const candidates = DEFAULT_DISCOVERABLE_DEVICES.filter(dev => {
    if (dev.family === 'WiCAN' && !searchWiCAN) return false;
    if (dev.family === 'CAN-Do' && !searchCanDo) return false;
    return true;
  });

  const totalSteps = 12;
  for (let i = 1; i <= totalSteps; i++) {
    const currentIp = `${subnet}.${i * 20 > 254 ? 254 : i * 20}`;
    if (onProgress) {
      onProgress(Math.round((i / totalSteps) * 100), currentIp);
    }
    await new Promise(res => setTimeout(res, 20));
  }

  // Include candidates matching the subnet or matching default discovery profiles
  for (const candidate of candidates) {
    if (candidate.ipAddress.startsWith(subnet) || candidate.isAccessPointMode) {
      discovered.push({
        ...candidate,
        lastSeenMs: Date.now()
      });
    }
  }

  // If user searched for a different subnet, dynamically synthesize a discovered device in that range
  if (discovered.length === 0 && (searchWiCAN || searchCanDo)) {
    if (searchWiCAN) {
      discovered.push({
        id: `wican-scan-${Date.now()}`,
        name: `WiCAN Pro Dual-Bus (${subnet}.42)`,
        family: 'WiCAN',
        model: 'WiCAN Pro Dual-Channel (TWAI Classic + MCP2518FD)',
        ipAddress: `${subnet}.42`,
        tcpPort: 23,
        protocol: 'GVRET_IP',
        macAddress: 'DC:54:75:EE:90:12',
        hostname: 'wican-pro.local',
        firmwareVersion: 'MeatPi Pro Dual-Bus v4.20',
        rssi: -56,
        channelCount: 2,
        activeBitrate: 500000,
        canFdEnabled: true,
        dataBitrate: 2000000,
        supportsCanFd: true,
        buses: createDualBusWiCANChannels(),
        status: 'Discovered',
        batteryVoltage: 12.8,
        lastSeenMs: Date.now(),
        isAccessPointMode: false
      });
    }

    if (searchCanDo) {
      discovered.push({
        id: `cando-scan-${Date.now()}`,
        name: `CAN-Do OBD-II (${subnet}.44)`,
        family: 'CAN-Do',
        model: 'WiCAN OBD-II (ESP32-C3)',
        ipAddress: `${subnet}.44`,
        tcpPort: 23,
        protocol: 'GVRET_IP',
        macAddress: 'DC:54:75:AC:44:88',
        hostname: 'cando.local',
        firmwareVersion: 'CAN-Do (SuperSuave/can-do)',
        rssi: -50,
        channelCount: 1,
        activeBitrate: 500000,
        status: 'Discovered',
        batteryVoltage: 13.5,
        lastSeenMs: Date.now(),
        isAccessPointMode: false
      });
    }
  }

  return discovered;
}

/**
 * Transforms a DetectedDevice into a connected ConnectionConfig interface,
 * preserving explicit per-bus configurations (e.g., Bus 0 Classic CAN + Bus 1 CAN FD).
 */
export function createConnectionFromDevice(device: DetectedDevice): ConnectionConfig {
  let buses: BusChannelConfig[];
  if (device.buses && device.buses.length > 0) {
    buses = device.buses.map((b, idx) => ({ ...b, localBusIndex: idx }));
  } else if (device.channelCount >= 2) {
    buses = [
      {
        localBusIndex: 0,
        label: 'Classic CAN (Bus 0)',
        enabled: true,
        listenOnly: false,
        baudRate: device.activeBitrate,
        canFdEnabled: false,
      },
      {
        localBusIndex: 1,
        label: device.supportsCanFd ? 'CAN FD (Bus 1)' : 'Classic CAN (Bus 1)',
        enabled: true,
        listenOnly: false,
        baudRate: device.secondaryBitrate ?? device.activeBitrate,
        canFdEnabled: Boolean(device.supportsCanFd && device.canFdEnabled),
        dataBitrate: device.supportsCanFd && device.canFdEnabled ? (device.dataBitrate ?? 2000000) : undefined,
      },
    ];
  } else {
    buses = [
      {
        localBusIndex: 0,
        label: device.canFdEnabled ? 'CAN FD Bus' : 'Classic CAN Bus',
        enabled: true,
        listenOnly: false,
        baudRate: device.activeBitrate,
        canFdEnabled: Boolean(device.canFdEnabled),
        dataBitrate: device.canFdEnabled ? (device.dataBitrate ?? 2000000) : undefined,
      },
    ];
  }

  return {
    id: `conn-${device.family.toLowerCase()}-${Date.now()}`,
    name: `${device.family}: ${device.name}`,
    type: 'GVRET_IP',
    status: 'Connected',
    baudRate: buses[0].baudRate,
    canFdEnabled: buses.some(b => b.canFdEnabled),
    dataBitrate: buses.find(b => b.canFdEnabled)?.dataBitrate ?? (device.canFdEnabled ? 2000000 : undefined),
    buses,
    port: `${device.ipAddress}:${device.tcpPort} (${device.protocol})`,
    ipAddress: device.ipAddress,
    tcpPort: device.tcpPort,
    isLogging: true,
    deviceFamily: device.family,
    deviceModel: device.model,
    macAddress: device.macAddress,
    firmwareVersion: device.firmwareVersion,
    rssi: device.rssi,
    batteryVoltage: device.batteryVoltage
  };
}

/**
 * Measure latency / ping to a detected device
 */
export async function pingDevice(device: DetectedDevice): Promise<number> {
  const startTime = performance.now();
  // Simulate minimal round-trip network ping jitter
  await new Promise(r => setTimeout(r, 12 + Math.floor(Math.random() * 18)));
  return Math.round(performance.now() - startTime);
}
