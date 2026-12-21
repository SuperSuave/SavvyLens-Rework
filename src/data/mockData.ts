import { DBCMessage, CANFrame, ScriptItem, ConnectionConfig } from '../types';
import { lengthToDlc } from '../utils/canFd';
import { createDualBusWiCANChannels, makeBusIdKey } from '../utils/busManager';

export const INITIAL_CONNECTIONS: ConnectionConfig[] = [
  {
    id: 'conn-wican-dual-01',
    name: 'WiCAN Pro Dual-Bus',
    type: 'GVRET_IP',
    status: 'Disconnected',
    baudRate: 500000,
    canFdEnabled: true,
    dataBitrate: 2000000,
    buses: createDualBusWiCANChannels(),
    port: '192.168.4.1:23 (GVRET_IP)',
    ipAddress: '192.168.4.1',
    tcpPort: 23,
    isLogging: false,
    deviceFamily: 'WiCAN',
    deviceModel: 'WiCAN Pro (1× Classic CAN + 1× CAN FD)',
    firmwareVersion: 'MeatPi Pro Dual-Bus v4.20',
  },
  {
    id: 'conn-socketcan-02',
    name: 'SocketCAN Body Bus',
    type: 'SocketCAN',
    status: 'Disconnected',
    baudRate: 125000,
    canFdEnabled: false,
    buses: [
      {
        localBusIndex: 0,
        label: 'Body / Comfort CAN',
        enabled: true,
        listenOnly: false,
        baudRate: 125000,
        canFdEnabled: false,
      },
    ],
    port: 'can2',
    isLogging: false,
  },
];

export const INITIAL_DBC_MESSAGES: DBCMessage[] = [
  {
    id: 513,
    hexId: '0x201',
    name: 'ECM_Engine_Status',
    dlc: 8,
    sender: 'ECM',
    isFd: false,
    signals: [
      { name: 'Alive_Counter', startBit: 0, length: 4, isSigned: false, factor: 1, offset: 0, min: 0, max: 15, unit: 'cnt' },
      { name: 'Engine_RPM', startBit: 8, length: 16, isSigned: false, factor: 1, offset: 0, min: 0, max: 8000, unit: 'rpm' },
      { name: 'Throttle_Position', startBit: 24, length: 8, isSigned: false, factor: 0.392, offset: 0, min: 0, max: 100, unit: '%' },
      { name: 'Checksum', startBit: 56, length: 8, isSigned: false, factor: 1, offset: 0, min: 0, max: 255, unit: 'crc' }
    ]
  },
  {
    id: 672,
    hexId: '0x2A0',
    name: 'ADAS_Radar_Targets_FD',
    dlc: 16,
    sender: 'ADAS',
    isFd: true,
    vFrameFormat: 14,
    signals: [
      { name: 'Radar_Alive_Counter', startBit: 0, length: 4, isBigEndian: false, isSigned: false, factor: 1, offset: 0, min: 0, max: 15, unit: 'cnt' },
      { name: 'Target1_Distance', startBit: 8, length: 16, isBigEndian: false, isSigned: false, factor: 0.05, offset: 0, min: 0, max: 250, unit: 'm' },
      { name: 'Target1_RelSpeed', startBit: 24, length: 12, isBigEndian: false, isSigned: true, factor: 0.1, offset: 0, min: -100, max: 100, unit: 'm/s' },
      { name: 'Target2_Distance', startBit: 72, length: 16, isBigEndian: false, isSigned: false, factor: 0.05, offset: 0, min: 0, max: 250, unit: 'm' },
      { name: 'Lane_Curvature', startBit: 95, length: 16, isBigEndian: true, isSigned: true, factor: 0.0001, offset: 0, min: -0.5, max: 0.5, unit: '1/m' },
      { name: 'Radar_CRC16', startBit: 112, length: 16, isBigEndian: false, isSigned: false, factor: 1, offset: 0, min: 0, max: 65535, unit: 'crc' }
    ]
  },
  {
    id: 342,
    hexId: '0x156',
    name: 'SAS_Steering_Angle',
    dlc: 8,
    sender: 'SAS',
    isFd: false,
    signals: [
      { name: 'Steering_Angle', startBit: 0, length: 16, isSigned: true, factor: 0.1, offset: 0, min: -720, max: 720, unit: 'deg' },
      { name: 'Steering_Speed', startBit: 16, length: 8, isSigned: false, factor: 1, offset: 0, min: 0, max: 255, unit: 'deg/s' }
    ]
  },
  {
    id: 501,
    hexId: '0x1F5',
    name: 'TCM_Transmission_State',
    dlc: 8,
    sender: 'TCM',
    isFd: false,
    signals: [
      { name: 'Gear_Position', startBit: 0, length: 4, isSigned: false, factor: 1, offset: 0, min: 0, max: 8, unit: 'gear' },
      { name: 'Torque_Intervention', startBit: 8, length: 8, isSigned: false, factor: 1, offset: 0, min: 0, max: 100, unit: '%' }
    ]
  },
  {
    id: 800,
    hexId: '0x320',
    name: 'ABS_Wheel_Speeds',
    dlc: 8,
    sender: 'ABS',
    isFd: false,
    signals: [
      { name: 'Wheel_Speed_FL', startBit: 0, length: 8, isSigned: false, factor: 1, offset: 0, min: 0, max: 250, unit: 'km/h' },
      { name: 'Wheel_Speed_FR', startBit: 8, length: 8, isSigned: false, factor: 1, offset: 0, min: 0, max: 250, unit: 'km/h' },
      { name: 'Wheel_Speed_RL', startBit: 16, length: 8, isSigned: false, factor: 1, offset: 0, min: 0, max: 250, unit: 'km/h' },
      { name: 'Wheel_Speed_RR', startBit: 24, length: 8, isSigned: false, factor: 1, offset: 0, min: 0, max: 250, unit: 'km/h' }
    ]
  },
  {
    id: 160,
    hexId: '0x0A0',
    name: 'BCM_Brake_Actuator',
    dlc: 8,
    sender: 'BCM',
    isFd: false,
    signals: [
      { name: 'Brake_Pedal_Pressed', startBit: 0, length: 1, isSigned: false, factor: 1, offset: 0, min: 0, max: 1, unit: 'bool' },
      { name: 'Brake_Pressure_Bar', startBit: 8, length: 8, isSigned: false, factor: 0.5, offset: 0, min: 0, max: 120, unit: 'bar' }
    ]
  },
  {
    id: 1152,
    hexId: '0x480',
    name: 'BCM_Lighting_Doors',
    dlc: 8,
    sender: 'BCM',
    isFd: false,
    signals: [
      { name: 'Headlights_On', startBit: 0, length: 1, isSigned: false, factor: 1, offset: 0, min: 0, max: 1, unit: 'bool' },
      { name: 'Door_Ajar_FL', startBit: 4, length: 1, isSigned: false, factor: 1, offset: 0, min: 0, max: 1, unit: 'bool' }
    ]
  }
];

export const INITIAL_SCRIPTS: ScriptItem[] = [
  {
    id: 's1',
    name: 'Alive Counter Replay',
    description: 'Generates cycling alive counter 0-15 on Byte 0 with CRC update',
    enabled: true,
    code: '// SavvyLens Automotive alive counter loop\nfor(let i=0; i<16; i++) {\n  sendFrame("0x201", [i, 0x12, 0x34, 0x00, 0x00, 0x00, 0x00, (i ^ 0xAA) & 0xFF]);\n}'
  }
];

/**
 * Generate a realistic initial sequence of automotive Classic CAN & CAN FD bus traffic
 * featuring periodic rolling counters, continuous analog sensors, 16-byte CAN FD ADAS telemetry,
 * and an ISO-TP CAN FD diagnostic Extended Single Frame.
 */
export function generateInitialCANFrames(): CANFrame[] {
  const frames: CANFrame[] = [];
  const baseTime = 120.450;

  const lastPayloads: Record<string, number[]> = {};

  let currentTime = baseTime;
  let rpm = 1850;
  let steeringAngle = 120;
  const gear = 4;

  for (let cycle = 0; cycle < 18; cycle++) {
    // 1. ECM Classic Frame (Every cycle, 20ms period)
    const ecmAlive = cycle % 16;
    rpm += ((cycle % 3) - 1) * 18;
    const rpmLow = rpm & 0xFF;
    const rpmHigh = (rpm >> 8) & 0xFF;
    const throttle = Math.min(100, Math.max(15, Math.floor(rpm / 50)));
    const ecmCrc = (ecmAlive ^ rpmLow ^ rpmHigh ^ throttle ^ 0x55) & 0xFF;
    const ecmData = [ecmAlive, rpmLow, rpmHigh, throttle, 0x00, 0x02, 0x10, ecmCrc];
    currentTime += 0.018;

    addFrame('0x201', 513, 'ECM_Engine_Status', ecmData, currentTime);

    // 2. ADAS Radar Targets CAN FD Frame (16 bytes, BRS enabled, Bus 1 CAN FD)
    if (cycle % 3 === 0) {
      const dist1Raw = 640 + cycle * 4; // 32.0m+
      const dist2Raw = 1420 - cycle * 6; // 71.0m-
      const relSpdRaw = 0x012; // +1.8 m/s
      const curvRaw = 0x0014; // +0.0020 1/m (Motorola big-endian in D12-D13)
      const crc16 = ((cycle * 0x1357) ^ 0xA55A) & 0xFFFF;
      const fdData = [
        cycle % 16,               // D1: Radar_Alive_Counter
        dist1Raw & 0xFF,          // D2: Target1_Distance LSB
        (dist1Raw >> 8) & 0xFF,   // D3: Target1_Distance MSB
        relSpdRaw & 0xFF,         // D4: Target1_RelSpeed LSB
        (relSpdRaw >> 8) & 0x0F,  // D5: Target1_RelSpeed MSB
        0x01,                     // D6: Track1_Valid
        0x00,                     // D7: Reserved
        0x02,                     // D8: Active_Targets
        0x01,                     // D9: Track2_Valid
        dist2Raw & 0xFF,          // D10: Target2_Distance LSB
        (dist2Raw >> 8) & 0xFF,   // D11: Target2_Distance MSB
        (curvRaw >> 8) & 0xFF,    // D12: Lane_Curvature MSB (Motorola)
        curvRaw & 0xFF,           // D13: Lane_Curvature LSB (Motorola)
        0x00,                     // D14: Status
        crc16 & 0xFF,             // D15: Radar_CRC16 LSB
        (crc16 >> 8) & 0xFF       // D16: Radar_CRC16 MSB
      ];
      addFrame('0x2A0', 672, 'ADAS_Radar_Targets_FD', fdData, currentTime + 0.003, {
        bus: 1,
        isFd: true,
        brs: true,
        esi: false
      });
    }

    // 3. SAS Steering Angle (40ms period on Bus 0 Classic, plus gatewayed copy on Bus 1)
    if (cycle % 2 === 0) {
      steeringAngle += (cycle % 4 === 0 ? 3 : -2);
      const sasData = [steeringAngle & 0xFF, (steeringAngle >> 8) & 0xFF, 0x24, 0x00, 0x00, 0x00, 0x00, 0x88];
      addFrame('0x156', 342, 'SAS_Steering_Angle', sasData, currentTime + 0.004, { bus: 0 });
      if (cycle % 4 === 0) {
        addFrame('0x156', 342, 'SAS_Steering_Angle', sasData, currentTime + 0.005, { bus: 1 });
      }
    }

    // 4. Wheel speeds (40ms period on Bus 0 Classic)
    if (cycle % 2 === 1) {
      const spd = Math.floor(rpm / 55);
      const absData = [spd, spd, spd, spd, 0x01, 0x00, 0x00, (spd ^ 0xFE) & 0xFF];
      addFrame('0x320', 800, 'ABS_Wheel_Speeds', absData, currentTime + 0.007, { bus: 0 });
    }

    // 5. Correlated Brake Event (Bus 0) + ISO-TP CAN FD VIN Response (Bus 1) at cycle 9
    if (cycle === 9) {
      const brakeData = [0x01, 0xFF, 0x80, 0x00, 0x00, 0x00, 0x00, 0xAA];
      addFrame('0x0A0', 160, 'BCM_Brake_Actuator', brakeData, currentTime + 0.002, { bus: 0 });

      const tcmData = [gear, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1F];
      addFrame('0x1F5', 501, 'TCM_Transmission_State', tcmData, currentTime + 0.008, { bus: 0 });

      // ISO 15765-2 CAN FD Extended Single Frame (PCI 0x00, SF_DL = 0x14 (20 bytes), 62 F1 90 + 17-char VIN)
      const vinAscii = Array.from('KM8K53AG8PU001234').map(c => c.charCodeAt(0));
      const isoTpFdData = [
        0x00, 0x14,             // Extended SF PCI (len = 20)
        0x62, 0xF1, 0x90,       // UDS ReadDataByIdentifier Positive Resp (VIN)
        ...vinAscii,            // 17 bytes VIN
        0xAA, 0xAA              // Padding to 24-byte CAN FD DLC 12
      ];
      addFrame('0x7E8', 0x7E8, 'UDS_ECU_Resp_FD', isoTpFdData, currentTime + 0.011, {
        bus: 1,
        isFd: true,
        brs: true,
        esi: false
      });
    }

    // 6. Body Lighting frame (periodic 100ms on Bus 0 Classic)
    if (cycle % 5 === 0) {
      const bcmData = [0x04, 0x10, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];
      addFrame('0x480', 1152, 'BCM_Lighting_Doors', bcmData, currentTime + 0.012, { bus: 0 });
    }
  }

  function addFrame(
    id: string,
    decimalId: number,
    name: string,
    data: number[],
    ts: number,
    opts?: { bus?: number; isFd?: boolean; brs?: boolean; esi?: boolean }
  ) {
    const bus = opts?.bus ?? 0;
    const key = makeBusIdKey(bus, id);
    const prev = lastPayloads[key];
    const isNewId = !prev;
    const changedBytes = data.map((b, i) => !prev || prev[i] !== b);
    const changedBits = data.map((b, i) => prev ? (((prev[i] ?? 0) ^ b) & 0xFF) : 0);
    lastPayloads[key] = [...data];

    const isFd = Boolean(opts?.isFd || data.length > 8);

    frames.push({
      id,
      decimalId,
      name,
      timestamp: Number(ts.toFixed(3)),
      bus,
      dlc: data.length,
      rawDlc: lengthToDlc(data.length),
      isFd,
      brs: Boolean(opts?.brs),
      esi: Boolean(opts?.esi),
      data,
      ascii: data.map(b => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join(''),
      count: frames.filter(f => f.id === id && f.bus === bus).length + 1,
      direction: 'RX',
      changedBytes,
      changedBits,
      prevData: prev,
      isNewId
    });
  }

  return frames;
}
