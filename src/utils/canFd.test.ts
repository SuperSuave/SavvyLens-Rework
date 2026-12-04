import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAN_FD_VALID_LENGTHS,
  dlcToLength,
  lengthToDlc,
  snapToValidCanFdLength,
  padToValidCanFdLength,
  formatBitrate,
  decodeDbcSignal,
  getSignalByteSpan,
  decodeIsoTpFrames,
  parseWebSocketJsonFrame,
  GvretStreamParser,
} from './canFd';
import { CANFrame, DBCSignal } from '../types';

test('CAN FD DLC <-> byte length mapping', () => {
  assert.deepEqual([...CAN_FD_VALID_LENGTHS], [0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64]);

  assert.equal(dlcToLength(0, true), 0);
  assert.equal(dlcToLength(8, true), 8);
  assert.equal(dlcToLength(9, false), 8); // Classic CAN caps at 8
  assert.equal(dlcToLength(9, true), 12);
  assert.equal(dlcToLength(10, true), 16);
  assert.equal(dlcToLength(11, true), 20);
  assert.equal(dlcToLength(12, true), 24);
  assert.equal(dlcToLength(13, true), 32);
  assert.equal(dlcToLength(14, true), 48);
  assert.equal(dlcToLength(15, true), 64);

  assert.equal(lengthToDlc(0), 0);
  assert.equal(lengthToDlc(8), 8);
  assert.equal(lengthToDlc(12), 9);
  assert.equal(lengthToDlc(16), 10);
  assert.equal(lengthToDlc(20), 11);
  assert.equal(lengthToDlc(24), 12);
  assert.equal(lengthToDlc(32), 13);
  assert.equal(lengthToDlc(48), 14);
  assert.equal(lengthToDlc(64), 15);

  assert.equal(snapToValidCanFdLength(9), 12);
  assert.equal(snapToValidCanFdLength(13), 16);
  assert.equal(snapToValidCanFdLength(33), 48);
  assert.equal(snapToValidCanFdLength(64), 64);

  const padded = padToValidCanFdLength([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(padded.length, 12);
  assert.deepEqual(padded.slice(8), [9, 0, 0, 0]);

  assert.equal(formatBitrate(500000), '500k');
  assert.equal(formatBitrate(2000000), '2M');
  assert.equal(formatBitrate(5000000), '5M');
});

test('decodeDbcSignal handles Intel and Motorola signals across up to 64 bytes (512 bits)', () => {
  const payload = new Array(64).fill(0);
  // Intel 16-bit unsigned at startBit 72 (D10=0x78, D11=0x00 => 0x0078 = 120, factor 0.05 => 6.0m)
  payload[9] = 0x78;
  payload[10] = 0x00;

  const intelSig: DBCSignal = {
    name: 'Target2_Distance',
    startBit: 72,
    length: 16,
    isBigEndian: false,
    isSigned: false,
    factor: 0.05,
    offset: 0,
    min: 0,
    max: 250,
    unit: 'm',
    receiver: ['ADAS'],
  };
  const intelResult = decodeDbcSignal(payload, intelSig);
  assert.equal(intelResult.raw, 120);
  assert.ok(Math.abs(intelResult.physical - 6.0) < 1e-9);
  const intelSpan = getSignalByteSpan(intelSig);
  assert.equal(intelSpan.startByte, 10);
  assert.equal(intelSpan.endByte, 11);

  // Motorola 16-bit signed at MSB startBit 103 (byte 12 bit 7 -> bytes 12..13 = D13..D14)
  // Put -500 (0xFE0C) big-endian into payload[12]=0xFE, payload[13]=0x0C
  payload[12] = 0xfe;
  payload[13] = 0x0c;
  const motorolaSig: DBCSignal = {
    name: 'Lane_Curvature',
    startBit: 103,
    length: 16,
    isBigEndian: true,
    isSigned: true,
    factor: 0.0001,
    offset: 0,
    min: -3.2,
    max: 3.2,
    unit: '1/m',
    receiver: ['ADAS'],
  };
  const motResult = decodeDbcSignal(payload, motorolaSig);
  assert.equal(motResult.raw, -500);
  assert.ok(Math.abs(motResult.physical - -0.05) < 1e-9);
  const motSpan = getSignalByteSpan(motorolaSig);
  assert.equal(motSpan.startByte, 13);
  assert.equal(motSpan.endByte, 14);

  // High byte D63..D64 (bits 496..511) Intel 16-bit unsigned
  payload[62] = 0x34;
  payload[63] = 0x12;
  const highByteSig: DBCSignal = {
    name: 'EndOfFrame_CRC16',
    startBit: 496,
    length: 16,
    isBigEndian: false,
    isSigned: false,
    factor: 1,
    offset: 0,
    min: 0,
    max: 65535,
    unit: '',
    receiver: ['ECU'],
  };
  const highRes = decodeDbcSignal(payload, highByteSig);
  assert.equal(highRes.raw, 0x1234);
  const highSpan = getSignalByteSpan(highByteSig);
  assert.equal(highSpan.startByte, 63);
  assert.equal(highSpan.endByte, 64);
});

test('GvretStreamParser decodes Classic, GVRET CAN FD (0xF1 0x0C), and SavvyLens FD across split TCP chunks', () => {
  const parser = new GvretStreamParser();

  // 1) Classic GVRET 0xF1 0x00 frame (8 bytes)
  const classicPkt = new Uint8Array([
    0xf1, 0x00,
    0x10, 0x27, 0x00, 0x00, // ts = 10000us
    0x01, 0x02, 0x00, 0x00, // id = 0x201
    0x08,                   // bus 0, len 8
    0xaa, 0xbb, 0xcc, 0xdd, 0x11, 0x22, 0x33, 0x44,
    0x00,                   // trailing checksum
  ]);

  // 2) GVRET CAN FD 0xF1 0x0C frame (16 bytes, bus 0, flags=0x03 [FD+BRS], raw DLC 10)
  const fdPayload = Array.from({ length: 16 }, (_, i) => (i + 0x10) & 0xff);
  const fdPkt = new Uint8Array([
    0xf1, 0x0c,
    0x20, 0x4e, 0x00, 0x00, // ts = 20000us
    0xa0, 0x02, 0x00, 0x00, // id = 0x2A0
    0x00,                   // bus 0
    0x03,                   // flags: bit0=FD, bit1=BRS, bit2=ESI(0)
    0x0a,                   // raw DLC 10 -> 16 bytes
    ...fdPayload,
    0x00,                   // trailing checksum
  ]);

  // 3) SavvyLens binary FD packet (24 bytes, FDF=0x10 | BRS=0x20 | bus=1 -> 0x31)
  const slPayload = Array.from({ length: 24 }, (_, i) => (0xa0 + i) & 0xff);
  const slPkt = new Uint8Array(10 + slPayload.length);
  const slView = new DataView(slPkt.buffer);
  slView.setUint32(0, 30000, true);
  slView.setUint32(4, 0x7e8, true);
  slPkt[8] = 0x31; // bus 1, FD + BRS
  slPkt[9] = 24;   // 24 bytes
  slPkt.set(slPayload, 10);

  // Concatenate all 3 packets and feed 3 bytes at a time to simulate TCP fragmentation
  const combined = new Uint8Array(classicPkt.length + fdPkt.length + slPkt.length);
  combined.set(classicPkt, 0);
  combined.set(fdPkt, classicPkt.length);
  combined.set(slPkt, classicPkt.length + fdPkt.length);

  const decoded: CANFrame[] = [];
  for (let offset = 0; offset < combined.length; offset += 3) {
    const slice = combined.subarray(offset, Math.min(offset + 3, combined.length));
    decoded.push(...parser.push(slice));
  }

  assert.equal(decoded.length, 3);

  assert.equal(decoded[0].id, '0x201');
  assert.equal(decoded[0].isFd, false);
  assert.equal(decoded[0].data.length, 8);

  assert.equal(decoded[1].id, '0x2A0');
  assert.equal(decoded[1].isFd, true);
  assert.equal(decoded[1].brs, true);
  assert.equal(decoded[1].esi, false);
  assert.equal(decoded[1].rawDlc, 10);
  assert.equal(decoded[1].data.length, 16);
  assert.deepEqual(decoded[1].data, fdPayload);

  assert.equal(decoded[2].id, '0x7E8');
  assert.equal(decoded[2].bus, 1);
  assert.equal(decoded[2].isFd, true);
  assert.equal(decoded[2].brs, true);
  assert.equal(decoded[2].rawDlc, 12);
  assert.equal(decoded[2].data.length, 24);
  assert.deepEqual(decoded[2].data, slPayload);
});

test('parseWebSocketJsonFrame dynamically sizes changedBytes/changedBits and preserves FD flags', () => {
  const data16 = Array.from({ length: 16 }, (_, i) => i);
  const frame = parseWebSocketJsonFrame({
    id: '0x2A0',
    data: data16,
    isFd: true,
    brs: true,
    esi: false,
    bus: 0,
    timestamp: 12.345,
  });
  assert.ok(frame);
  assert.equal(frame.data.length, 16);
  assert.equal(frame.changedBytes?.length, 16);
  assert.equal(frame.changedBits?.length, 16);
  assert.equal(frame.isFd, true);
  assert.equal(frame.brs, true);
  assert.equal(frame.rawDlc, 10);
});

test('decodeIsoTpFrames handles Classic SF, CAN FD Extended SF (>7B), and CAN FD 32-bit FF + CF', () => {
  const vinAscii = 'KM8K53AG8PU001234';
  const vinBytes = Array.from(vinAscii).map(c => c.charCodeAt(0));
  // 1) CAN FD Extended Single Frame: PCI 0x00, SF_DL = 20 (3 header + 17 VIN), payload = 62 F1 90 + VIN, padded to 24 bytes
  const fdSfData = [0x00, 3 + vinBytes.length, 0x62, 0xf1, 0x90, ...vinBytes, 0xaa, 0xaa];
  assert.equal(fdSfData.length, 24);

  // 2) CAN FD 32-bit First Frame + Consecutive Frame (total 30 bytes payload: 62 F1 87 + 27 bytes)
  const longPayload = [0x62, 0xf1, 0x87, ...Array.from({ length: 27 }, (_, i) => 0x41 + (i % 26))];
  const ffData = [0x10, 0x00, 0x00, 0x00, 0x00, longPayload.length, ...longPayload.slice(0, 18)]; // 6 + 18 = 24 bytes
  const cfData = [0x21, ...longPayload.slice(18), 0xcc, 0xcc, 0xcc]; // 1 + 12 + 3 pad = 16 bytes

  const makeFrame = (id: string, ts: number, data: number[], isFd: boolean): CANFrame => ({
    id,
    decimalId: parseInt(id, 16),
    timestamp: ts,
    bus: 0,
    dlc: data.length,
    isFd,
    data,
    ascii: '',
    count: 1,
    direction: 'RX',
  });

  const frames: CANFrame[] = [
    makeFrame('0x7E0', 1.0, [0x03, 0x22, 0xf1, 0x90, 0x00, 0x00, 0x00, 0x00], false),
    makeFrame('0x7E8', 1.02, fdSfData, true),
    makeFrame('0x7E8', 2.0, ffData, true),
    makeFrame('0x7E8', 2.01, cfData, true),
  ];

  const decoded = decodeIsoTpFrames(frames, false);
  assert.equal(decoded.length, 3);

  // Classic SF request
  assert.equal(decoded[0].sourceId, '0x7E0');
  assert.equal(decoded[0].isFd, false);
  assert.equal(decoded[0].byteLength, 3);

  // CAN FD Extended SF VIN response
  assert.equal(decoded[1].sourceId, '0x7E8');
  assert.equal(decoded[1].isFd, true);
  assert.equal(decoded[1].byteLength, 20);
  assert.ok(decoded[1].decodedText.includes(vinAscii));

  // CAN FD 32-bit FF + CF reassembly
  assert.equal(decoded[2].sourceId, '0x7E8');
  assert.equal(decoded[2].isFd, true);
  assert.equal(decoded[2].frameCount, 2);
  assert.equal(decoded[2].byteLength, 30);
});
