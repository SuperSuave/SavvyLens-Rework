import { Capacitor } from '@capacitor/core';
import { DetectedDevice, ConnectionConfig, BusChannelConfig, DeviceFamily } from '../types';
import { GvretTcp } from './liveCapture';

export interface ProbeResult {
  reachable: boolean;
  latencyMs?: number;
  error?: string;
}

export type ProbeTransport = 'electron-tcp' | 'android-tcp' | 'websocket' | 'unavailable';

export type DeviceProbe = (ip: string, port: number, timeoutMs: number) => Promise<ProbeResult>;

export interface ProbeCapability {
  transport: ProbeTransport;
  reason?: string;
}

interface ElectronProbeApi {
  probeTcp?: (ip: string, port: number, timeoutMs?: number) => Promise<ProbeResult>;
}

export interface ProbeEnvironment {
  electronProbe?: (ip: string, port: number, timeoutMs?: number) => Promise<ProbeResult>;
  androidProbe?: (options: { ip: string; port: number; timeoutMs?: number }) => Promise<ProbeResult>;
  webSocket?: typeof WebSocket;
  pageProtocol?: string;
}

function defaultEnvironment(): ProbeEnvironment {
  const electronApi = typeof window !== 'undefined'
    ? ((window as any).electronAPI as ElectronProbeApi | undefined)
    : undefined;
  const isNative = Capacitor.isNativePlatform();
  return {
    electronProbe: electronApi && typeof electronApi.probeTcp === 'function'
      ? (ip, port, timeoutMs) => electronApi.probeTcp!(ip, port, timeoutMs)
      : undefined,
    androidProbe: isNative && typeof GvretTcp.probe === 'function'
      ? (options) => GvretTcp.probe!(options)
      : undefined,
    webSocket: typeof WebSocket !== 'undefined' ? WebSocket : undefined,
    pageProtocol: typeof window !== 'undefined' ? window.location?.protocol : undefined,
  };
}

/**
 * Picks the strongest network probe the current platform allows:
 * - Electron: native TCP socket probe through the main process
 * - Android: native TCP socket probe through GvretTcpPlugin
 * - Browser over http: WebSocket probe against the device `/ws` endpoint
 * - Browser over https: blocked by browser security (mixed content), reported as unavailable
 */
export function resolveProbeTransport(env: ProbeEnvironment = defaultEnvironment()): ProbeCapability {
  if (env.electronProbe) return { transport: 'electron-tcp' };
  if (env.androidProbe) return { transport: 'android-tcp' };
  if (env.pageProtocol === 'https:') {
    return {
      transport: 'unavailable',
      reason: 'The browser blocks local network probes from HTTPS pages. Use the desktop or Android app, or serve the web UI over http://.',
    };
  }
  if (env.webSocket) return { transport: 'websocket' };
  return { transport: 'unavailable', reason: 'This environment has no network probe available.' };
}

/**
 * Probes a device WebSocket endpoint (`/ws`, port 23 mapped to 80) and measures the
 * time until the socket opens. Resolves reachable=false on error or timeout.
 */
export function probeWebSocket(
  ip: string,
  port: number,
  timeoutMs: number,
  WebSocketImpl: typeof WebSocket | undefined = typeof WebSocket !== 'undefined' ? WebSocket : undefined
): Promise<ProbeResult> {
  return new Promise((resolve) => {
    if (!WebSocketImpl) {
      resolve({ reachable: false, error: 'WebSocket is not available in this environment' });
      return;
    }

    const targetPort = port === 23 ? 80 : port;
    const host = ip.includes(':') && !ip.startsWith('[') ? `[${ip}]` : ip;
    const url = targetPort === 80 || !targetPort
      ? `ws://${host}/ws`
      : `ws://${host}:${targetPort}/ws`;

    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const startedAt = now();
    let socket: WebSocket | null = null;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: ProbeResult) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      if (socket) {
        try {
          socket.onopen = null;
          socket.onerror = null;
          socket.onclose = null;
          socket.close();
        } catch {
          // Ignore close errors on probe cleanup
        }
      }
      resolve(result);
    };

    timer = setTimeout(
      () => finish({ reachable: false, error: `Timed out after ${timeoutMs}ms at ${url}` }),
      timeoutMs
    );

    try {
      socket = new WebSocketImpl(url);
    } catch (err: any) {
      finish({ reachable: false, error: err?.message || `Cannot open ${url}` });
      return;
    }

    socket.onopen = () => finish({
      reachable: true,
      latencyMs: Math.max(0, Math.round(now() - startedAt)),
    });
    socket.onerror = () => finish({ reachable: false, error: `No WebSocket endpoint at ${url}` });
    socket.onclose = () => finish({ reachable: false, error: `Connection closed at ${url}` });
  });
}

function wrapProbe(run: () => Promise<ProbeResult>): Promise<ProbeResult> {
  return run().catch((err: any) => ({
    reachable: false,
    error: err?.message ? String(err.message) : String(err),
  }));
}

export function createDeviceProbe(
  env: ProbeEnvironment = defaultEnvironment(),
  transportOverride?: ProbeTransport
): { transport: ProbeTransport; probe: DeviceProbe; reason?: string } {
  const capability: ProbeCapability = transportOverride
    ? { transport: transportOverride }
    : resolveProbeTransport(env);

  if (capability.transport === 'electron-tcp' && env.electronProbe) {
    const electronProbe = env.electronProbe;
    return {
      transport: 'electron-tcp',
      probe: (ip, port, timeoutMs) => wrapProbe(() => electronProbe(ip, port, timeoutMs)),
    };
  }

  if (capability.transport === 'android-tcp' && env.androidProbe) {
    const androidProbe = env.androidProbe;
    return {
      transport: 'android-tcp',
      probe: (ip, port, timeoutMs) => wrapProbe(() => androidProbe({ ip, port, timeoutMs })),
    };
  }

  if (capability.transport === 'websocket') {
    return {
      transport: 'websocket',
      probe: (ip, port, timeoutMs) => probeWebSocket(ip, port, timeoutMs, env.webSocket),
    };
  }

  const reason = capability.reason || 'Network probing is not available in this environment.';
  return {
    transport: 'unavailable',
    reason,
    probe: async () => ({ reachable: false, error: reason }),
  };
}

export function parseSubnetPrefix(subnet: string): string | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec((subnet || '').trim());
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  if (octets.some(o => !Number.isInteger(o) || o < 0 || o > 255)) return null;
  return octets.join('.');
}

export interface ScanOptions {
  subnet: string; // e.g. "192.168.4" or "192.168.1"
  probePorts?: number[];
  timeoutMs?: number;
  concurrency?: number;
  /** Optional overrides used by tests or callers that supply their own probe. */
  probe?: DeviceProbe;
  transport?: ProbeTransport;
}

export const DEFAULT_SCAN_PORTS = [23, 10001];

function compareIpAddresses(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 4; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function createDetectedDevice(ip: string, port: number, transport: ProbeTransport): DetectedDevice {
  const isWebSocket = transport === 'websocket';
  const isCanDoPort = !isWebSocket && port === 10001;
  const family: DeviceFamily = isCanDoPort ? 'CAN-Do' : 'GVRET';
  const protocol: DetectedDevice['protocol'] = isWebSocket ? 'WebSocket' : 'GVRET_IP';
  const name = isWebSocket
    ? `GVRET WebSocket (${ip})`
    : isCanDoPort
      ? `CAN-Do / GVRET TCP (${ip}:${port})`
      : `GVRET TCP (${ip}:${port})`;

  return {
    id: `probe-${transport}-${ip.replace(/\./g, '-')}-${port}`,
    name,
    family,
    model: isWebSocket
      ? 'GVRET over WebSocket (/ws)'
      : isCanDoPort
        ? 'GVRET over TCP (port 10001)'
        : 'GVRET over TCP (port 23)',
    ipAddress: ip,
    tcpPort: port,
    protocol,
    hostname: ip,
    channelCount: 1,
    activeBitrate: 500000,
    status: 'Discovered',
    lastSeenMs: Date.now(),
    isAccessPointMode: ip === '192.168.4.1',
  };
}

/**
 * Probes every host address (.1-.254) in the selected /24 subnet with the best probe
 * the current platform allows and returns only interfaces that actually answered.
 * Throws when the platform cannot probe the local network.
 */
export async function scanLocalSubnet(
  options: ScanOptions,
  onProgress?: (progressPercent: number, currentIp: string) => void
): Promise<DetectedDevice[]> {
  const prefix = parseSubnetPrefix(options.subnet);
  if (!prefix) {
    throw new Error(`Invalid subnet "${options.subnet}". Use three octets such as 192.168.4.`);
  }

  let transport: ProbeTransport;
  let probe: DeviceProbe;

  if (options.probe) {
    transport = options.transport ?? 'electron-tcp';
    probe = options.probe;
  } else {
    const created = createDeviceProbe(defaultEnvironment(), options.transport);
    if (created.transport === 'unavailable') {
      throw new Error(created.reason || 'Network probing is not available in this environment.');
    }
    transport = created.transport;
    probe = created.probe;
  }

  const timeoutMs = Math.max(50, options.timeoutMs ?? 450);
  const concurrency = Math.max(1, Math.min(64, options.concurrency ?? 32));
  const ports = transport === 'websocket'
    ? [80]
    : (options.probePorts && options.probePorts.length > 0 ? options.probePorts : DEFAULT_SCAN_PORTS);

  const hosts = Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`);
  const devices: DetectedDevice[] = [];
  let nextIndex = 0;
  let completed = 0;

  const worker = async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= hosts.length) return;
      const host = hosts[index];

      for (const port of ports) {
        const result = await probe(host, port, timeoutMs);
        if (result.reachable) {
          devices.push(createDetectedDevice(host, port, transport));
          break;
        }
      }

      completed += 1;
      onProgress?.(Math.round((completed / hosts.length) * 100), host);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, hosts.length) }, () => worker()));

  devices.sort((a, b) => compareIpAddresses(a.ipAddress, b.ipAddress) || a.tcpPort - b.tcpPort);
  onProgress?.(100, hosts[hosts.length - 1]);
  return devices;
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
    batteryVoltage: device.batteryVoltage,
  };
}

/**
 * Measures real round-trip reachability to a detected device with the platform probe.
 */
export async function pingDevice(
  device: DetectedDevice,
  options?: { timeoutMs?: number; transport?: ProbeTransport; probe?: DeviceProbe }
): Promise<ProbeResult> {
  const timeoutMs = options?.timeoutMs ?? 1200;
  const transport = options?.transport;

  if (options?.probe) {
    const effectiveTransport = options.transport ?? 'electron-tcp';
    const port = effectiveTransport === 'websocket' ? 80 : device.tcpPort;
    return options.probe(device.ipAddress, port, timeoutMs);
  }

  const created = createDeviceProbe(defaultEnvironment(), transport);
  if (created.transport === 'unavailable') {
    return { reachable: false, error: created.reason };
  }

  const port = created.transport === 'websocket' ? 80 : device.tcpPort;
  return created.probe(device.ipAddress, port, timeoutMs);
}
