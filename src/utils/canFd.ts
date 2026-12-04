import { CANFrame, DBCSignal, ISOTPMessage } from '../types';

/**
 * Valid CAN FD payload byte lengths per ISO 11898-1:2015.
 */
export const CAN_FD_VALID_LENGTHS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64] as const;

export const CAN_FD_DATA_BITRATES = [
  { value: 1000000, label: '1,000,000 bps (1 Mbps)' },
  { value: 2000000, label: '2,000,000 bps (2 Mbps Standard FD)' },
  { value: 4000000, label: '4,000,000 bps (4 Mbps)' },
  { value: 5000000, label: '5,000,000 bps (5 Mbps High-Speed FD)' },
  { value: 8000000, label: '8,000,000 bps (8 Mbps Max FD)' },
] as const;

const DLC_TO_LENGTH_TABLE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64];

/**
 * Maps a raw CAN / CAN FD DLC code (0-15) to actual payload byte length (0-64).
 * If a byte length > 15 is supplied directly (e.g., 16, 24, 32, 48, 64), it snaps
 * up to the nearest valid CAN FD length capped at 64.
 */
export function dlcToLength(dlc: number, isFd: boolean = false): number {
  if (!Number.isFinite(dlc) || dlc <= 0) return 0;
  const intDlc = Math.floor(dlc);
  if (!isFd) {
    return Math.min(intDlc, 8);
  }
  if (intDlc <= 15) {
    return DLC_TO_LENGTH_TABLE[intDlc];
  }
  for (const validLen of CAN_FD_VALID_LENGTHS) {
    if (intDlc <= validLen) return validLen;
  }
  return 64;
}

/**
 * Maps an actual payload byte length (0-64) to its 4-bit CAN / CAN FD DLC code (0-15).
 */
export function lengthToDlc(byteLength: number): number {
  if (!Number.isFinite(byteLength) || byteLength <= 0) return 0;
  if (byteLength <= 8) return Math.floor(byteLength);
  if (byteLength <= 12) return 9;
  if (byteLength <= 16) return 10;
  if (byteLength <= 20) return 11;
  if (byteLength <= 24) return 12;
  if (byteLength <= 32) return 13;
  if (byteLength <= 48) return 14;
  return 15;
}

/**
 * Snaps a desired byte count to the smallest valid CAN FD payload length >= requested.
 */
export function snapToValidCanFdLength(byteLength: number): number {
  if (byteLength <= 0) return 0;
  for (const len of CAN_FD_VALID_LENGTHS) {
    if (byteLength <= len) return len;
  }
  return 64;
}

/**
 * Pads or trims a byte array to a valid CAN / CAN FD length (0-64).
 */
export function padToValidCanFdLength(data: number[], targetLength?: number): number[] {
  const desired = targetLength !== undefined ? snapToValidCanFdLength(targetLength) : snapToValidCanFdLength(data.length);
  const out = new Array<number>(desired).fill(0);
  for (let i = 0; i < Math.min(data.length, desired); i++) {
    out[i] = (Number(data[i]) || 0) & 0xff;
  }
  return out;
}

/**
 * Formats a bitrate in bps into a compact human-readable label (e.g., 500k, 2M, 5M).
 */
export function formatBitrate(bps?: number): string {
  if (!bps || bps <= 0) return '—';
  if (bps >= 1000000) {
    const m = bps / 1000000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  return `${Math.round(bps / 1000)}k`;
}

export interface DecodedSignalValue {
  raw: number;
  physical: number;
  formatted: string;
  outOfBounds: boolean;
}

/**
 * Real DBC bit-offset signal extractor supporting up to 512 bits (64-byte CAN FD payloads),
 * both Intel (little-endian, @1) and Motorola (big-endian sawtooth, @0) bit ordering,
 * and signed (two's complement) or unsigned integers.
 */
export function decodeDbcSignal(data: number[], signal: DBCSignal): DecodedSignalValue {
  const length = Math.max(1, Math.min(64, Math.floor(signal.length)));
  const startBit = Math.max(0, Math.floor(signal.startBit));
  const isBigEndian = signal.isBigEndian === true || signal.isLittleEndian === false;
  const maxBitCount = data.length * 8;

  let rawBig = 0n;
  let outOfBounds = false;

  if (!isBigEndian) {
    // Intel (Little-Endian, @1): startBit is LSB, bit index increments linearly
    for (let i = 0; i < length; i++) {
      const bitPos = startBit + i;
      const byteIdx = Math.floor(bitPos / 8);
      const bitInByte = bitPos % 8;
      if (bitPos >= maxBitCount || byteIdx >= data.length) {
        outOfBounds = true;
        continue;
      }
      const bitVal = ((data[byteIdx] ?? 0) >> bitInByte) & 1;
      if (bitVal) {
        rawBig |= 1n << BigInt(i);
      }
    }
  } else {
    // Motorola (Big-Endian, @0): Vector DBC convention — startBit is MSB.
    // Moving from MSB toward LSB decrements bitInByte; wrapping below 0 jumps to next byte's bit 7.
    let byteIdx = Math.floor(startBit / 8);
    let bitInByte = startBit % 8;

    for (let i = 0; i < length; i++) {
      if (byteIdx < 0 || byteIdx >= data.length) {
        outOfBounds = true;
      } else {
        const bitVal = ((data[byteIdx] ?? 0) >> bitInByte) & 1;
        rawBig = (rawBig << 1n) | BigInt(bitVal);
      }

      if (bitInByte === 0) {
        byteIdx += 1;
        bitInByte = 7;
      } else {
        bitInByte -= 1;
      }
    }
  }

  // Two's complement sign extension for signed signals
  if (signal.isSigned && length > 0) {
    const signBit = 1n << BigInt(length - 1);
    if ((rawBig & signBit) !== 0n) {
      rawBig -= 1n << BigInt(length);
    }
  }

  const raw = Number(rawBig);
  const factor = Number.isFinite(signal.factor) ? signal.factor : 1;
  const offset = Number.isFinite(signal.offset) ? signal.offset : 0;
  const physical = raw * factor + offset;

  const formatted = Number.isInteger(physical)
    ? physical.toString()
    : physical.toFixed(Math.abs(factor) < 0.01 ? 3 : 2);

  return {
    raw,
    physical,
    formatted,
    outOfBounds,
  };
}

/**
 * Computes the 1-indexed byte span (D1..D64) covered by a DBC signal for both Intel and Motorola.
 */
export function getSignalByteSpan(signal: DBCSignal): { startByte: number; endByte: number; label: string } {
  const length = Math.max(1, Math.floor(signal.length));
  const startBit = Math.max(0, Math.floor(signal.startBit));
  const isBigEndian = signal.isBigEndian === true || signal.isLittleEndian === false;

  if (!isBigEndian) {
    const startByte = Math.floor(startBit / 8) + 1;
    const endByte = Math.floor((startBit + length - 1) / 8) + 1;
    return {
      startByte,
      endByte,
      label: startByte === endByte ? `Byte D${startByte}` : `Bytes D${startByte}–D${endByte}`,
    };
  }

  let byteIdx = Math.floor(startBit / 8);
  let bitInByte = startBit % 8;
  let minByte = byteIdx;
  let maxByte = byteIdx;

  for (let i = 1; i < length; i++) {
    if (bitInByte === 0) {
      byteIdx += 1;
      bitInByte = 7;
    } else {
      bitInByte -= 1;
    }
    if (byteIdx < minByte) minByte = byteIdx;
    if (byteIdx > maxByte) maxByte = byteIdx;
  }

  const startByte = minByte + 1;
  const endByte = maxByte + 1;
  return {
    startByte,
    endByte,
    label: startByte === endByte ? `Byte D${startByte}` : `Bytes D${startByte}–D${endByte}`,
  };
}

/**
 * Describes a reassembled UDS / ISO-TP payload in human-readable form.
 */
function describeIsoTpPayload(payload: number[]): { serviceName: string; decodedText: string } {
  if (payload.length === 0) {
    return { serviceName: 'Empty ISO-TP', decodedText: 'Empty payload' };
  }

  const sid = payload[0];
  const asciiPart = payload
    .slice(3)
    .map(b => (b >= 32 && b <= 126 ? String.fromCharCode(b) : ''))
    .join('')
    .trim();

  switch (sid) {
    case 0x10:
      return {
        serviceName: 'Diagnostic Session Control (Req)',
        decodedText: `UDS Request [Session 0x${(payload[1] ?? 0).toString(16).toUpperCase().padStart(2, '0')}]`,
      };
    case 0x50:
      return {
        serviceName: 'Diagnostic Session Control (Resp)',
        decodedText: `UDS Positive Response [Session 0x${(payload[1] ?? 0).toString(16).toUpperCase().padStart(2, '0')}]`,
      };
    case 0x22: {
      const did = payload.length >= 3
        ? `0x${((payload[1] << 8) | payload[2]).toString(16).toUpperCase().padStart(4, '0')}`
        : '—';
      return {
        serviceName: 'Read Data By Identifier (Req)',
        decodedText: `UDS Request [Read DID ${did}]`,
      };
    }
    case 0x62: {
      const did = payload.length >= 3
        ? ((payload[1] << 8) | payload[2]).toString(16).toUpperCase().padStart(4, '0')
        : '----';
      const didLabel = did === 'F190' ? 'Read VIN (0xF190)' : `DID 0x${did}`;
      const suffix = asciiPart.length >= 3 ? `: "${asciiPart}"` : ` (${Math.max(0, payload.length - 3)} data bytes)`;
      return {
        serviceName: 'Read Data By Identifier (Resp)',
        decodedText: `UDS Response [${didLabel}]${suffix}`,
      };
    }
    case 0x2e: {
      const did = payload.length >= 3
        ? `0x${((payload[1] << 8) | payload[2]).toString(16).toUpperCase().padStart(4, '0')}`
        : '—';
      return {
        serviceName: 'Write Data By Identifier (Req)',
        decodedText: `UDS Request [Write DID ${did}, ${Math.max(0, payload.length - 3)} bytes]`,
      };
    }
    case 0x6e:
      return {
        serviceName: 'Write Data By Identifier (Resp)',
        decodedText: `UDS Positive Response [Write DID confirmed]`,
      };
    case 0x19:
      return {
        serviceName: 'Read DTC Information (Req)',
        decodedText: `UDS Request [Read DTC sub-func 0x${(payload[1] ?? 0).toString(16).toUpperCase().padStart(2, '0')}]`,
      };
    case 0x59:
      return {
        serviceName: 'Read DTC Information (Resp)',
        decodedText: `UDS Response [DTC report, ${payload.length} bytes]`,
      };
    case 0x3e:
      return { serviceName: 'Tester Present (Req)', decodedText: 'UDS Request [Tester Present]' };
    case 0x7e:
      return { serviceName: 'Tester Present (Resp)', decodedText: 'UDS Response [Tester Present OK]' };
    case 0x7f: {
      const reqSid = (payload[1] ?? 0).toString(16).toUpperCase().padStart(2, '0');
      const nrc = (payload[2] ?? 0).toString(16).toUpperCase().padStart(2, '0');
      return {
        serviceName: 'UDS Negative Response',
        decodedText: `Negative Response to SID 0x${reqSid} (NRC 0x${nrc})`,
      };
    }
    default: {
      const printable = payload.map(b => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join('');
      return {
        serviceName: `ISO-TP Stream (SID 0x${sid.toString(16).toUpperCase().padStart(2, '0')})`,
        decodedText: `${payload.length} bytes — ASCII: "${printable.slice(0, 48)}${printable.length > 48 ? '…' : ''}"`,
      };
    }
  }
}

interface ActiveIsoTpAssembly {
  sourceId: string;
  targetId: string;
  expectedLength: number;
  payload: number[];
  nextSn: number;
  startTimestamp: number;
  isFd: boolean;
  frameCount: number;
}

/**
 * Reassembles ISO 15765-2 (ISO-TP) Classic CAN and CAN FD messages from captured CAN frames.
 * Supports:
 * - Classic Single Frame (SF: PCI 0x0, length 1..7)
 * - CAN FD Extended Single Frame (SF: PCI 0x00, byte[1] length 1..62, data from byte[2])
 * - Classic First Frame (FF: PCI 0x1, 12-bit length 8..4095)
 * - CAN FD Extended First Frame (FF: PCI 0x10 0x00, 32-bit length in bytes[2..5], data from byte[6])
 * - Consecutive Frames (CF: PCI 0x2, up to 63 data bytes per FD frame)
 * - Normal and Extended Addressing (+1 address byte offset)
 */
export function decodeIsoTpFrames(frames: CANFrame[], extendedAddressing: boolean = false): ISOTPMessage[] {
  const results: ISOTPMessage[] = [];
  const assemblies = new Map<string, ActiveIsoTpAssembly>();
  const pciOffset = extendedAddressing ? 1 : 0;

  const guessTargetId = (frame: CANFrame): string => {
    if (extendedAddressing && frame.data.length > 0) {
      return `0x${frame.data[0].toString(16).toUpperCase().padStart(2, '0')}`;
    }
    const dec = frame.decimalId;
    if (dec >= 0x7e0 && dec <= 0x7e7) return `0x${(dec + 8).toString(16).toUpperCase()}`;
    if (dec >= 0x7e8 && dec <= 0x7ef) return `0x${(dec - 8).toString(16).toUpperCase()}`;
    return '0x7E8';
  };

  const emitMessage = (
    sourceId: string,
    targetId: string,
    payload: number[],
    timestamp: number,
    isFd: boolean,
    frameCount: number
  ) => {
    const { serviceName, decodedText } = describeIsoTpPayload(payload);
    results.push({
      id: `isotp-${results.length + 1}-${sourceId}-${timestamp}`,
      sourceId,
      targetId,
      payloadHex: payload.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' '),
      decodedText,
      timestamp,
      serviceName,
      isFd,
      frameCount,
      byteLength: payload.length,
    });
  };

  for (const frame of frames) {
    const data = frame.data;
    if (!data || data.length <= pciOffset) continue;

    const pci0 = data[pciOffset];
    const frameType = (pci0 >> 4) & 0x0f;
    const isFdFrame = Boolean(frame.isFd || data.length > 8);
    const streamKey = extendedAddressing ? `${frame.id}:${data[0]}` : frame.id;
    const targetId = guessTargetId(frame);

    if (frameType === 0x0) {
      // Single Frame (Classic or CAN FD Extended)
      const lowNibble = pci0 & 0x0f;
      if (lowNibble > 0 && lowNibble <= 7) {
        const available = data.length - (pciOffset + 1);
        if (lowNibble <= available) {
          const payload = data.slice(pciOffset + 1, pciOffset + 1 + lowNibble);
          emitMessage(frame.id, targetId, payload, frame.timestamp, isFdFrame, 1);
        }
      } else if (lowNibble === 0 && data.length > pciOffset + 2) {
        // ISO 15765-2 CAN FD Extended Single Frame: byte[pciOffset+1] = SF_DL (up to 62)
        const sfLen = data[pciOffset + 1];
        const available = data.length - (pciOffset + 2);
        if (sfLen > 0 && sfLen <= available) {
          const payload = data.slice(pciOffset + 2, pciOffset + 2 + sfLen);
          emitMessage(frame.id, targetId, payload, frame.timestamp, true, 1);
        }
      }
    } else if (frameType === 0x1) {
      // First Frame (Classic 12-bit length or CAN FD 32-bit length)
      if (data.length <= pciOffset + 1) continue;
      const len12 = ((pci0 & 0x0f) << 8) | data[pciOffset + 1];

      if (len12 > 0) {
        // Classic 12-bit First Frame
        const firstChunk = data.slice(pciOffset + 2);
        const clampedChunk = firstChunk.slice(0, len12);
        if (clampedChunk.length >= len12) {
          emitMessage(frame.id, targetId, clampedChunk, frame.timestamp, isFdFrame, 1);
        } else {
          assemblies.set(streamKey, {
            sourceId: frame.id,
            targetId,
            expectedLength: len12,
            payload: clampedChunk,
            nextSn: 1,
            startTimestamp: frame.timestamp,
            isFd: isFdFrame,
            frameCount: 1,
          });
        }
      } else if (data.length >= pciOffset + 6) {
        // ISO 15765-2:2016 32-bit Extended First Frame
        const len32 =
          (((data[pciOffset + 2] << 24) |
            (data[pciOffset + 3] << 16) |
            (data[pciOffset + 4] << 8) |
            data[pciOffset + 5]) >>>
            0);
        if (len32 > 0 && len32 <= 1048576) {
          const firstChunk = data.slice(pciOffset + 6).slice(0, len32);
          if (firstChunk.length >= len32) {
            emitMessage(frame.id, targetId, firstChunk, frame.timestamp, true, 1);
          } else {
            assemblies.set(streamKey, {
              sourceId: frame.id,
              targetId,
              expectedLength: len32,
              payload: firstChunk,
              nextSn: 1,
              startTimestamp: frame.timestamp,
              isFd: true,
              frameCount: 1,
            });
          }
        }
      }
    } else if (frameType === 0x2) {
      // Consecutive Frame
      const active = assemblies.get(streamKey);
      if (!active) continue;
      const sn = pci0 & 0x0f;
      if (sn !== active.nextSn) {
        // Sequence mismatch — abort stale assembly
        assemblies.delete(streamKey);
        continue;
      }

      const remaining = active.expectedLength - active.payload.length;
      const chunk = data.slice(pciOffset + 1, pciOffset + 1 + remaining);
      active.payload.push(...chunk);
      active.nextSn = (active.nextSn + 1) & 0x0f;
      active.frameCount += 1;
      if (isFdFrame) active.isFd = true;

      if (active.payload.length >= active.expectedLength) {
        emitMessage(
          active.sourceId,
          active.targetId,
          active.payload.slice(0, active.expectedLength),
          active.startTimestamp,
          active.isFd,
          active.frameCount
        );
        assemblies.delete(streamKey);
      }
    }
    // frameType === 0x3 is Flow Control (FC) — ignored for payload assembly
  }

  return results;
}

/**
 * Parses a WebSocket JSON message into a CANFrame, dynamically sizing changedBytes/changedBits
 * to payload length (up to 64 bytes) and preserving CAN FD flags (isFd, brs, esi, rawDlc).
 */
export function parseWebSocketJsonFrame(data: any): CANFrame | null {
  if (!data || !data.id) return null;

  const rawIdStr = String(data.id).trim();
  const normalizedId = rawIdStr.startsWith('0x') || rawIdStr.startsWith('0X')
    ? '0x' + rawIdStr.slice(2).toUpperCase()
    : '0x' + rawIdStr.toUpperCase();
  const decimalId = parseInt(normalizedId.replace(/^0x/i, ''), 16) || 0;

  const payload: number[] = Array.isArray(data.data)
    ? data.data.slice(0, 64).map((b: any) => (Number(b) || 0) & 0xff)
    : [];

  const isFd = Boolean(data.isFd || data.fd || data.fdf || payload.length > 8 || (typeof data.dlc === 'number' && data.dlc > 8));
  const brs = Boolean(data.brs);
  const esi = Boolean(data.esi);
  const byteLength = payload.length;
  const rawDlc = typeof data.rawDlc === 'number' ? data.rawDlc : lengthToDlc(byteLength);

  return {
    id: normalizedId,
    decimalId,
    name: data.name || `ID_${normalizedId}`,
    timestamp: typeof data.timestamp === 'number' ? data.timestamp : Date.now() / 1000,
    bus: typeof data.bus === 'number' ? data.bus : 0,
    dlc: byteLength,
    rawDlc,
    isFd,
    brs,
    esi,
    data: payload,
    ascii: payload.map(b => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join(''),
    count: 1,
    direction: data.direction === 'TX' ? 'TX' : 'RX',
    changedBytes: new Array<boolean>(byteLength).fill(false),
    changedBits: new Array<number>(byteLength).fill(0),
    isNewId: true,
  };
}

/**
 * Stateful binary stream parser supporting TCP chunk boundary reassembly for both:
 * 1. GVRET binary protocol:
 *    - 0xF1 0x00: Classic CAN frame (ts4 + id4 + lenBus1 + data[0..8] + checksum1)
 *    - 0xF1 0x0C: CAN FD frame (ts4 + id4 + bus1 + flags1[bit0=FD,bit1=BRS,bit2=ESI] + lenOrDlc1 + data[0..64] + checksum1)
 * 2. SavvyLens fixed-header binary packet:
 *    - ts4 + id4 + busAndFlags1 (bits0-3=bus, bit4=FD, bit5=BRS, bit6=ESI) + dlcOrLen1 + data[0..64]
 */
export class GvretStreamParser {
  private buffer: Uint8Array = new Uint8Array(0);

  public reset(): void {
    this.buffer = new Uint8Array(0);
  }

  public get bufferedByteCount(): number {
    return this.buffer.length;
  }

  public push(chunk: ArrayBuffer | Uint8Array): CANFrame[] {
    const incoming = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    if (incoming.length === 0) return [];

    // Append incoming bytes to persistent buffer
    const merged = new Uint8Array(this.buffer.length + incoming.length);
    merged.set(this.buffer, 0);
    merged.set(incoming, this.buffer.length);
    this.buffer = merged;

    const frames: CANFrame[] = [];
    let offset = 0;

    while (offset < this.buffer.length) {
      const remaining = this.buffer.length - offset;

      // Case 1: GVRET Protocol Sync Byte 0xF1
      if (this.buffer[offset] === 0xf1) {
        if (remaining < 2) break; // Wait for command byte
        const cmd = this.buffer[offset + 1];

        if (cmd === 0x00) {
          // GVRET Classic CAN RX: 0xF1, 0x00, ts(4), id(4), lenBus(1), data(len), [checksum(1)]
          if (remaining < 11) break;
          const lenBus = this.buffer[offset + 10];
          const dataLen = Math.min(lenBus & 0x0f, 8);
          const bus = (lenBus >> 4) & 0x0f;
          const baseLen = 11 + dataLen;
          if (remaining < baseLen + 1) break;
          const hasChecksum = this.buffer[offset + baseLen] !== 0xf1;
          const packetLen = baseLen + (hasChecksum ? 1 : 0);

          const view = new DataView(this.buffer.buffer, this.buffer.byteOffset + offset, packetLen);
          const timestampUs = view.getUint32(2, true);
          const canIdRaw = view.getUint32(6, true);
          const canId = canIdRaw & 0x1fffffff;
          const payload = Array.from(this.buffer.slice(offset + 11, offset + 11 + dataLen));

          frames.push(this.buildFrame(canId, bus, payload, timestampUs / 1000000.0, false, false, false));
          offset += packetLen;
          continue;
        }

        if (cmd === 0x0c) {
          // GVRET CAN FD RX (PROTO_BUILD_FD_FRAME = 12):
          // 0xF1, 0x0C, ts(4), id(4), bus(1), flags(1), lenOrDlc(1), data(len), [checksum(1)]
          if (remaining < 13) break;
          const bus = this.buffer[offset + 10] & 0x0f;
          const flags = this.buffer[offset + 11];
          const lenOrDlc = this.buffer[offset + 12];
          const isFd = (flags & 0x01) !== 0 || lenOrDlc > 8;
          const brs = (flags & 0x02) !== 0;
          const esi = (flags & 0x04) !== 0;
          const dataLen = isFd
            ? lenOrDlc <= 15
              ? dlcToLength(lenOrDlc, true)
              : Math.min(lenOrDlc, 64)
            : Math.min(lenOrDlc, 8);
          const baseLen = 13 + dataLen;
          if (remaining < baseLen + 1) break;
          const hasChecksum = this.buffer[offset + baseLen] !== 0xf1;
          const packetLen = baseLen + (hasChecksum ? 1 : 0);

          const view = new DataView(this.buffer.buffer, this.buffer.byteOffset + offset, packetLen);
          const timestampUs = view.getUint32(2, true);
          const canIdRaw = view.getUint32(6, true);
          const canId = canIdRaw & 0x1fffffff;
          const payload = Array.from(this.buffer.slice(offset + 13, offset + 13 + dataLen));

          frames.push(this.buildFrame(canId, bus, payload, timestampUs / 1000000.0, isFd, brs, esi));
          offset += packetLen;
          continue;
        }

        if (cmd === 0x14) {
          // Official SavvyCAN/GVRET CAN FD RX (BUILD_FD_FRAME = 20):
          // 0xF1, 0x14, ts(4), id(4), len(1), bus(1), data(len), [checksum(1)]
          if (remaining < 12) break;
          const rawLen = this.buffer[offset + 10];
          const dataLen = Math.min(rawLen & 0x7f, 64);
          const bus = this.buffer[offset + 11] & 0x0f;
          const baseLen = 12 + dataLen;
          if (remaining < baseLen + 1) break;
          const hasChecksum = this.buffer[offset + baseLen] !== 0xf1;
          const packetLen = baseLen + (hasChecksum ? 1 : 0);

          const view = new DataView(this.buffer.buffer, this.buffer.byteOffset + offset, packetLen);
          const timestampUs = view.getUint32(2, true);
          const canIdRaw = view.getUint32(6, true);
          const canId = canIdRaw & 0x1fffffff;
          const payload = Array.from(this.buffer.slice(offset + 12, offset + 12 + dataLen));

          frames.push(this.buildFrame(canId, bus, payload, timestampUs / 1000000.0, true, false, false));
          offset += packetLen;
          continue;
        }

        // Standard GVRET control command replies — consume exact reply lengths so they
        // never fall through to the SavvyLens fixed-header fallback and corrupt framing.
        if (cmd === 0x01) {
          // TIME_SYNC reply: 0xF1 0x01 + 4-byte timestamp
          if (remaining < 6) break;
          offset += 6;
          continue;
        }
        if (cmd === 0x02) {
          // GET_DIG_INPUTS reply: 0xF1 0x02 + status + checksum
          if (remaining < 4) break;
          offset += 4;
          continue;
        }
        if (cmd === 0x03) {
          // GET_ANALOG_INPUTS reply: 0xF1 0x03 + 9 bytes
          if (remaining < 11) break;
          offset += 11;
          continue;
        }
        if (cmd === 0x06) {
          // GET_CANBUS_PARAMS reply: 0xF1 0x06 + 10 bytes (bus0 + bus1 configs)
          if (remaining < 12) break;
          offset += 12;
          continue;
        }
        if (cmd === 0x07) {
          // GET_DEVICE_INFO reply: 0xF1 0x07 + 6 bytes
          if (remaining < 8) break;
          offset += 8;
          continue;
        }
        if (cmd === 0x09) {
          // KEEPALIVE / VALIDATION reply: either 0xF1 0x09 (2B) or 0xF1 0x09 0xA5 0xA5 (4B)
          if (remaining < 3) break; // Wait to inspect whether 0xA5 0xA5 follows
          if (this.buffer[offset + 2] === 0xa5) {
            if (remaining < 4) break; // Wait for trailing 0xA5 byte
            if (this.buffer[offset + 3] === 0xa5) {
              offset += 4;
              continue;
            }
          }
          offset += 2;
          continue;
        }
        if (cmd === 0x0d) {
          // GET_EXT_BUSES reply: 0xF1 0x0D + 15 bytes
          if (remaining < 17) break;
          offset += 17;
          continue;
        }

        // Unhandled GVRET control command byte — skip sync + command byte to resynchronize
        offset += 2;
        continue;
      }

      // Case 2: SavvyLens Fixed-Header Binary Packet
      // Layout: ts(4 LE) + canIdRaw(4 LE) + busAndFlags(1) + dlcOrLen(1) + data[payloadLen]
      // busAndFlags: bits 0-3 = bus, bit 4 = FDF (CAN FD), bit 5 = BRS, bit 6 = ESI
      if (remaining < 10) break;

      const busAndFlags = this.buffer[offset + 8];
      const bus = busAndFlags & 0x0f;
      const dlcOrLen = this.buffer[offset + 9];
      const isFd = (busAndFlags & 0x10) !== 0 || dlcOrLen > 8;
      const brs = (busAndFlags & 0x20) !== 0;
      const esi = (busAndFlags & 0x40) !== 0;
      const dataLen = isFd
        ? dlcOrLen <= 15
          ? dlcToLength(dlcOrLen, true)
          : Math.min(dlcOrLen, 64)
        : Math.min(dlcOrLen, 8);

      const packetLen = 10 + dataLen;
      if (remaining < packetLen) break; // Wait for next TCP chunk

      const view = new DataView(this.buffer.buffer, this.buffer.byteOffset + offset, packetLen);
      const timestampUs = view.getUint32(0, true);
      const canIdRaw = view.getUint32(4, true);
      const canId = canIdRaw & 0x1fffffff;
      const payload = Array.from(this.buffer.slice(offset + 10, offset + 10 + dataLen));

      frames.push(this.buildFrame(canId, bus, payload, timestampUs / 1000000.0, isFd, brs, esi));
      offset += packetLen;
    }

    // Keep any unparsed partial frame tail in buffer (guard against unbounded runaway > 4KB)
    if (offset > 0) {
      this.buffer = this.buffer.slice(offset);
    }
    if (this.buffer.length > 4096) {
      this.buffer = this.buffer.slice(this.buffer.length - 128);
    }

    return frames;
  }

  private buildFrame(
    canId: number,
    bus: number,
    data: number[],
    timestampSec: number,
    isFd: boolean,
    brs: boolean,
    esi: boolean
  ): CANFrame {
    const idHex = '0x' + canId.toString(16).toUpperCase();
    return {
      id: idHex,
      decimalId: canId,
      name: `CAN_${idHex}`,
      timestamp: timestampSec > 0 ? timestampSec : Date.now() / 1000,
      bus,
      dlc: data.length,
      rawDlc: lengthToDlc(data.length),
      isFd,
      brs,
      esi,
      data,
      ascii: data.map(b => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join(''),
      count: 1,
      direction: 'RX',
      changedBytes: new Array<boolean>(data.length).fill(false),
      changedBits: new Array<number>(data.length).fill(0),
      isNewId: true,
    };
  }
}
