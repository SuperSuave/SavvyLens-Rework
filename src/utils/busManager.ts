import { BridgeRule, BusChannelConfig, CANFrame, ConnectionConfig } from '../types';
import { formatBitrate } from './canFd';

export interface GlobalBusDescriptor {
  globalBus: number;
  connectionId: string;
  connectionName: string;
  connectionType: ConnectionConfig['type'];
  connectionStatus: ConnectionConfig['status'];
  localBusIndex: number;
  label: string;
  enabled: boolean;
  listenOnly: boolean;
  baudRate: number;
  canFdEnabled: boolean;
  dataBitrate?: number;
}

export interface TxBusRoute {
  connection: ConnectionConfig;
  localBusIndex: number;
  channel: BusChannelConfig;
  globalBus: number;
  fdMismatchWarning?: string;
}

export interface BridgeForwardTarget {
  ruleId: string;
  destBus: number;
}

/**
 * Returns the explicit per-bus channel list for a hardware connection,
 * synthesizing a single Bus 0 fallback from legacy top-level fields if `buses` is omitted.
 */
export function getConnectionBuses(conn: ConnectionConfig): BusChannelConfig[] {
  if (conn.buses && conn.buses.length > 0) {
    return conn.buses.map((b, idx) => ({
      ...b,
      localBusIndex: typeof b.localBusIndex === 'number' ? b.localBusIndex : idx,
      dataBitrate: b.canFdEnabled ? (b.dataBitrate || 2000000) : undefined,
    }));
  }
  return [
    {
      localBusIndex: 0,
      label: conn.canFdEnabled ? 'CAN FD Bus' : 'Classic CAN Bus',
      enabled: true,
      listenOnly: false,
      baudRate: conn.baudRate || 500000,
      canFdEnabled: Boolean(conn.canFdEnabled),
      dataBitrate: conn.canFdEnabled ? (conn.dataBitrate || 2000000) : undefined,
    },
  ];
}

/**
 * Computes sequential system-wide global bus numbers (can0, can1, can2, ...)
 * across all configured connections, matching SavvyCAN's CANConManager bus-base offsetting.
 */
export function buildGlobalBusMap(connections: ConnectionConfig[]): GlobalBusDescriptor[] {
  const descriptors: GlobalBusDescriptor[] = [];
  let nextGlobalBus = 0;

  for (const conn of connections) {
    const channels = getConnectionBuses(conn);
    for (const ch of channels) {
      descriptors.push({
        globalBus: nextGlobalBus++,
        connectionId: conn.id,
        connectionName: conn.name,
        connectionType: conn.type,
        connectionStatus: conn.status,
        localBusIndex: ch.localBusIndex,
        label: ch.label,
        enabled: ch.enabled,
        listenOnly: Boolean(ch.listenOnly),
        baudRate: ch.baudRate,
        canFdEnabled: ch.canFdEnabled,
        dataBitrate: ch.canFdEnabled ? (ch.dataBitrate || 2000000) : undefined,
      });
    }
  }

  return descriptors;
}

/**
 * Returns the starting global bus offset for a specific connection ID.
 */
export function getConnectionBusBase(connections: ConnectionConfig[], connectionId: string): number {
  let busBase = 0;
  for (const conn of connections) {
    if (conn.id === connectionId) return busBase;
    busBase += getConnectionBuses(conn).length;
  }
  return 0;
}

/**
 * Translates a local bus index reported by a hardware connection into its global bus index.
 */
export function mapRxLocalBusToGlobal(
  connections: ConnectionConfig[],
  connectionId: string,
  localBus: number
): number {
  const base = getConnectionBusBase(connections, connectionId);
  return base + Math.max(0, localBus);
}

/**
 * Resolves which hardware connection and local channel index should transmit a frame
 * targeted at a global bus number, and flags if a CAN FD frame is targeted at a Classic-only bus.
 */
export function resolveTxBusRoute(
  connections: ConnectionConfig[],
  globalBus: number,
  isFdFrame = false
): TxBusRoute | null {
  const busMap = buildGlobalBusMap(connections);
  const descriptor = busMap.find(d => d.globalBus === globalBus);
  if (!descriptor) return null;

  const connection = connections.find(c => c.id === descriptor.connectionId);
  if (!connection) return null;

  const channels = getConnectionBuses(connection);
  const channel = channels.find(ch => ch.localBusIndex === descriptor.localBusIndex) ?? channels[0];

  const fdMismatchWarning =
    isFdFrame && !channel.canFdEnabled
      ? `can${globalBus} (${channel.label}) is configured for Classic CAN only; CAN FD frames require a CAN FD bus.`
      : undefined;

  return {
    connection,
    localBusIndex: channel.localBusIndex,
    channel,
    globalBus,
    fdMismatchWarning,
  };
}

/**
 * Formats a concise human-readable description of a bus channel (e.g., "can1 · CAN FD 500k/2M").
 */
export function formatBusSummary(bus: Pick<GlobalBusDescriptor, 'globalBus' | 'label' | 'baudRate' | 'canFdEnabled' | 'dataBitrate'>): string {
  const speed = bus.canFdEnabled
    ? `CAN FD ${formatBitrate(bus.baudRate)} / ${formatBitrate(bus.dataBitrate || 2000000)}`
    : `Classic CAN ${formatBitrate(bus.baudRate)}`;
  return `can${bus.globalBus} · ${bus.label} (${speed})`;
}

/**
 * Builds the default dual-bus configuration for WiCAN Pro / Dual-Bus WiCAN hardware:
 * - Bus 0: Classic CAN (500 kbps)
 * - Bus 1: CAN FD (500 kbps nominal / 2 Mbps data)
 */
export function createDualBusWiCANChannels(): BusChannelConfig[] {
  return [
    {
      localBusIndex: 0,
      label: 'Classic CAN (HS-CAN)',
      enabled: true,
      listenOnly: false,
      baudRate: 500000,
      canFdEnabled: false,
    },
    {
      localBusIndex: 1,
      label: 'CAN FD (ADAS / Chassis)',
      enabled: true,
      listenOnly: false,
      baudRate: 500000,
      canFdEnabled: true,
      dataBitrate: 2000000,
    },
  ];
}

/**
 * Generates a unique composite key for per-(bus, ID) state tracking and Sniffer grouping.
 */
export function makeBusIdKey(bus: number, id: string): string {
  return `${bus}:${id.trim().toLowerCase()}`;
}

/**
 * Parses a bridge ID filter string against a numeric CAN ID.
 * Supports:
 *  - "*" or empty => matches all IDs
 *  - Exact hex IDs: "0x201", "201"
 *  - Comma/whitespace-separated lists: "0x201, 0x2A0, 7E8"
 *  - Inclusive hex ranges: "0x100-0x2FF"
 */
export function parseBridgeIdFilter(filterText: string, decimalId: number): boolean {
  const trimmed = (filterText || '').trim();
  if (!trimmed || trimmed === '*') return true;

  const tokens = trimmed
    .split(/[,\s]+/)
    .map(t => t.trim())
    .filter(Boolean);

  for (const token of tokens) {
    if (token === '*') return true;

    const rangeMatch = token.match(/^(?:0x)?([0-9a-f]+)-(?:0x)?([0-9a-f]+)$/i);
    if (rangeMatch) {
      const low = parseInt(rangeMatch[1], 16);
      const high = parseInt(rangeMatch[2], 16);
      if (!Number.isNaN(low) && !Number.isNaN(high)) {
        const min = Math.min(low, high);
        const max = Math.max(low, high);
        if (decimalId >= min && decimalId <= max) return true;
      }
      continue;
    }

    const cleanHex = token.replace(/^0x/i, '');
    if (/^[0-9a-f]+$/i.test(cleanHex)) {
      const parsed = parseInt(cleanHex, 16);
      if (parsed === decimalId) return true;
    }
  }

  return false;
}

/**
 * Evaluates an incoming CAN frame against active bridge routing rules.
 * - Drop rules matching (sourceBus -> destBus, id) suppress forwarding to that destination.
 * - Bidirectional rules match frames arriving on either sourceBus or destBus.
 * - Deduplicates destination buses and never forwards a frame back onto its own source bus.
 */
export function evaluateBridgeRules(
  frame: Pick<CANFrame, 'bus' | 'decimalId'>,
  rules: BridgeRule[]
): BridgeForwardTarget[] {
  const droppedDests = new Set<number>();
  const candidates: BridgeForwardTarget[] = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.sourceBus === rule.destBus) continue;

    let targetDest: number | null = null;
    if (frame.bus === rule.sourceBus) {
      targetDest = rule.destBus;
    } else if (rule.bidirectional && frame.bus === rule.destBus) {
      targetDest = rule.sourceBus;
    }

    if (targetDest === null || targetDest === frame.bus) continue;
    if (!parseBridgeIdFilter(rule.idFilter, frame.decimalId)) continue;

    if (rule.action === 'Drop') {
      droppedDests.add(targetDest);
    } else {
      candidates.push({ ruleId: rule.id, destBus: targetDest });
    }
  }

  const seenDest = new Set<number>();
  const results: BridgeForwardTarget[] = [];
  for (const c of candidates) {
    if (droppedDests.has(c.destBus) || seenDest.has(c.destBus)) continue;
    seenDest.add(c.destBus);
    results.push(c);
  }

  return results;
}

/**
 * Builds GVRET binary bus setup commands for multi-bus adapters:
 * - 0xF1 0x05 (SETUP_CANBUS): configures Classic CAN bus 0 & bus 1 bitrates and enable/listen flags.
 * - 0xF1 0x0D (SET_FD_MODE): configures per-bus CAN FD mode and data-phase bitrate for FD-enabled channels.
 */
export function buildGvretSetBusParamsBytes(buses: BusChannelConfig[]): Uint8Array {
  const packets: number[] = [];

  // 1. Classic GVRET 0xF1 0x05 configures Bus 0 and Bus 1 nominal speeds + flags
  const b0 = buses[0];
  const b1 = buses[1];
  const encodeSpeedWord = (ch?: BusChannelConfig): number => {
    if (!ch) return 0;
    let speed = (ch.baudRate >>> 0) & 0x1fffffff;
    // Bit 31 = config valid, Bit 30 = enabled, Bit 29 = listen-only (GVRET spec)
    speed = (speed | 0x80000000) >>> 0;
    if (ch.enabled) speed = (speed | 0x40000000) >>> 0;
    if (ch.listenOnly) speed = (speed | 0x20000000) >>> 0;
    return speed >>> 0;
  };

  if (b0 || b1) {
    const setupBuf = new Uint8Array(10);
    const view = new DataView(setupBuf.buffer);
    setupBuf[0] = 0xf1;
    setupBuf[1] = 0x05;
    view.setUint32(2, encodeSpeedWord(b0), true);
    view.setUint32(6, encodeSpeedWord(b1), true);
    packets.push(...setupBuf);
  }

  // 2. Per-bus CAN FD data-phase setup (0xF1 0x0D: busIdx, fdEnabled, dataBitrate u32 LE)
  for (const ch of buses) {
    if (!ch.canFdEnabled) continue;
    const fdBuf = new Uint8Array(8);
    const view = new DataView(fdBuf.buffer);
    fdBuf[0] = 0xf1;
    fdBuf[1] = 0x0d;
    fdBuf[2] = ch.localBusIndex & 0x0f;
    fdBuf[3] = ch.enabled ? 0x01 : 0x00;
    view.setUint32(4, (ch.dataBitrate || 2000000) >>> 0, true);
    packets.push(...fdBuf);
  }

  return new Uint8Array(packets);
}

/**
 * Distinct, accessible Tailwind badge styles per bus index so users can visually
 * tell can0, can1, can2, can3+ apart at a glance.
 */
export function getBusBadgeClass(bus: number, isFdBus?: boolean): string {
  if (isFdBus) {
    return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40';
  }
  const palette = [
    'bg-blue-500/15 text-blue-300 border-blue-500/40',
    'bg-cyan-500/15 text-cyan-300 border-cyan-500/40',
    'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
    'bg-amber-500/15 text-amber-300 border-amber-500/40',
    'bg-violet-500/15 text-violet-300 border-violet-500/40',
  ];
  return palette[Math.abs(bus) % palette.length];
}
