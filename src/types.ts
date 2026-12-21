export interface CANFrame {
  id: string; // Hex string e.g. "0x123"
  decimalId: number;
  name?: string;
  timestamp: number; // in seconds
  bus: number;
  dlc: number; // Actual payload length in bytes (0-8 for Classic CAN, 0-64 for CAN FD)
  rawDlc?: number; // Raw 4-bit DLC code (0-15; 9..15 map to 12, 16, 20, 24, 32, 48, 64 bytes)
  isFd?: boolean; // CAN FD frame indicator (FDF)
  brs?: boolean; // Bit Rate Switch flag (data phase uses dataBitrate)
  esi?: boolean; // Error State Indicator flag
  data: number[]; // array of bytes 0-255 (up to 64 bytes for CAN FD)
  ascii: string;
  count: number;
  periodMs?: number;
  direction?: 'RX' | 'TX';
  changedBytes?: boolean[]; // SavvyLens changed byte highlight tracking
  changedBits?: number[]; // SavvyLens 8-bit XOR mask of toggled bits per byte
  prevData?: number[]; // Previous payload for delta bit-level inspection
  isNewId?: boolean; // True if this frame introduced a previously unseen CAN ID
}

export interface DBCSignal {
  name: string;
  startBit: number;
  length: number;
  isBigEndian?: boolean;
  isLittleEndian?: boolean;
  isSigned: boolean;
  factor: number;
  offset: number;
  min: number;
  max: number;
  unit: string;
  receiver?: string[];
}

export interface DBCMessage {
  id: number; // decimal (29-bit masked, without 0x80000000 extended flag bit)
  hexId: string;
  name: string;
  dlc: number;
  sender: string;
  signals: DBCSignal[];
  isFd?: boolean; // True if CAN FD (BA_ "VFrameFormat" BO_ = 14 or 15, or DLC > 8)
  isExtended?: boolean; // True if 29-bit extended identifier
  vFrameFormat?: number; // Raw DBC VFrameFormat attribute value
}

export type DeviceFamily = 'WiCAN' | 'CAN-Do' | 'GVRET' | 'Generic';

export interface BusChannelConfig {
  localBusIndex: number; // 0-based channel index on this hardware interface
  label: string;         // e.g. "CAN 0 (Classic)" or "CAN 1 (CAN FD)"
  enabled: boolean;
  listenOnly?: boolean;
  baudRate: number;      // Nominal arbitration bitrate (bps)
  canFdEnabled: boolean; // Per-bus Classic CAN vs CAN FD mode
  dataBitrate?: number;  // CAN FD data-phase bitrate (bps) when canFdEnabled=true
}

export interface BridgeRule {
  id: string;
  name?: string;
  sourceBus: number;      // Global bus index
  destBus: number;        // Global bus index
  bidirectional: boolean;
  idFilter: string;       // "*", "0x201", "0x100-0x2FF", or comma-separated hex IDs/ranges
  action: 'Forward' | 'Drop';
  enabled: boolean;
  forwardedCount: number;
}

export interface DetectedDevice {
  id: string;
  name: string;
  family: DeviceFamily;
  model?: string;
  ipAddress: string;
  tcpPort: number;
  protocol: 'GVRET_IP' | 'CAN-Do_TCP' | 'WebSocket' | 'MQTT';
  macAddress?: string;
  hostname?: string;
  firmwareVersion?: string;
  rssi?: number; // dBm e.g. -55
  channelCount: number; // 1, 2, or more CAN channels
  activeBitrate: number; // nominal arbitration bitrate e.g. 500000
  canFdEnabled?: boolean; // CAN FD dual-bitrate enabled
  dataBitrate?: number; // CAN FD data-phase bitrate e.g. 2000000, 5000000, 8000000
  supportsCanFd?: boolean; // Hardware capability flag (e.g., WiCAN Pro / MCP2518FD vs ESP32-C3 TWAI)
  secondaryBitrate?: number; // for dual-channel devices
  buses?: BusChannelConfig[]; // Explicit per-bus capabilities (e.g., Bus 0 Classic + Bus 1 CAN FD)
  status: 'Discovered' | 'Connected' | 'Unreachable';
  batteryVoltage?: number; // e.g. 12.6V (OBD-II pin 16)
  lastSeenMs: number;
  isAccessPointMode: boolean;
}

export interface ConnectionConfig {
  id: string;
  name: string;
  type: 'GVRET' | 'GVRET_IP' | 'SocketCAN' | 'Lawicel' | 'MQTT';
  status: 'Connected' | 'Disconnected' | 'Connecting';
  baudRate: number; // Nominal arbitration bitrate (bps) for Bus 0 / fallback
  canFdEnabled?: boolean; // Enable CAN FD dual-bitrate operation (Bus 0 / fallback)
  dataBitrate?: number; // CAN FD data-phase bitrate (e.g. 2000000, 5000000, 8000000)
  buses?: BusChannelConfig[]; // Per-bus channel configurations (1 or more buses per interface)
  port: string;
  ipAddress?: string;
  tcpPort?: number;
  isLogging: boolean;
  deviceFamily?: DeviceFamily;
  deviceModel?: string;
  macAddress?: string;
  firmwareVersion?: string;
  rssi?: number;
  batteryVoltage?: number;
}

export interface ScriptItem {
  id: string;
  name: string;
  code: string;
  active?: boolean;
  enabled?: boolean;
  description: string;
}

export interface CANMessageTrigger {
  id: string;
  name: string; // e.g. "Steering Wheel Button", "Cruise Set Switch"
  enabled: boolean;
  canId: string; // Hex string e.g. "0x156" or "156"
  targetByte: number; // 1 to 64 for D1 to D64, or 0 for "Any Byte"
  condition: 'equals' | 'mask_set' | 'changed' | 'any_message';
  expectedHex: string; // e.g. "01" or "0x24"
  maskHex?: string; // e.g. "FF" or "01"
  autoDisableOnTrigger?: boolean;
  cooldownMs?: number; // debounce window (ms)
  lastTriggeredTimestamp?: number;
  notes?: string;
}

export interface Bookmark {
  id: string;
  timestamp: number;
  title: string;
  description: string;
  frameId?: string;
  newIdsDetected: string[]; // SavvyLens: CAN IDs recorded at the same time as bookmark
  changedIdsDetected?: string[]; // IDs whose payload changed within the delta window
  deltaWindowMs: number; // e.g. 250ms, 500ms
  triggerMode: 'Manual' | 'Shortcut' | 'Auto-Armed' | 'CAN-Triggered';
  matchedTriggerName?: string;
  matchedCanId?: string;
  matchedByteLabel?: string; // e.g. "Byte D1 == 0x24"
  matchedPayload?: string;
}

export interface UDSScanResult {
  id: string;
  requestHex: string;
  responseHex: string;
  serviceName: string;
  status: 'Supported' | 'No Reply' | 'Denied' | 'Error';
  latencyMs: number;
}

export interface ISOTPMessage {
  id: string;
  sourceId: string;
  targetId: string;
  payloadHex: string;
  decodedText: string;
  timestamp: number;
  serviceName?: string;
  isFd?: boolean;
  frameCount?: number;
  byteLength?: number;
}

export interface FileComparisonResult {
  frameId: string;
  name: string;
  countA: number;
  countB: number;
  diffSummary: string;
}

export interface BisectorStep {
  step: number;
  hypothesis: string;
  remainingCandidates: number;
  status: 'Pending' | 'Confirmed' | 'Eliminated';
}

export interface BaselineState {
  canId: string;
  baselineData: number[];
  varianceMask: number[];
  capturedAt: number;
}

export interface ValueCorrelationMatch {
  canId: string;
  byteIndex: number;
  byteValue: number;
  timestamp: number;
  timeDeltaMs: number;
  isExactValueMatch: boolean;
  isTransitionMatch: boolean;
  score: number;
  frameName?: string;
  candidateRole: 'state' | 'echo';
}

export interface OfflineBaselineAnalysisResult {
  baselineRange: {
    startTime: number;
    endTime: number;
    startFrameIndex: number;
    endFrameIndex: number;
    frameCount: number;
  };
  eventRange: {
    startTime: number;
    endTime: number;
    startFrameIndex: number;
    endFrameIndex: number;
    frameCount: number;
  };
  pulses: Array<{
    frameIndex: number;
    timestamp: number;
    canId: string;
    byteIndex: number;
    baselineValue: number;
    spikedValue: number;
    returnedValue: number;
    bitMask: number;
    durationMs: number;
    name?: string;
  }>;
  stateShifts: Array<{
    canId: string;
    byteIndex: number;
    fromValue: number;
    toValue: number;
    firstTransitionTime: number;
    frameIndex: number;
    name?: string;
  }>;
  newEventIds: Array<{
    canId: string;
    count: number;
    firstSeenTime: number;
    name?: string;
  }>;
  maskedCounterBytes: Array<{
    canId: string;
    byteIndex: number;
    pattern: string;
  }>;
}
