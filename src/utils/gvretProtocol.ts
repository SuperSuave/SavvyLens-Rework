import { snapToValidCanFdLength } from './canFd';

export interface GvretTxFrameInput {
  id: number;
  bus?: number;
  data: number[];
  isExtended?: boolean;
  isFd?: boolean;
  brs?: boolean;
  esi?: boolean;
}

export interface GvretTcpDataEvent {
  data?: string | number[];
  encoding?: string;
  length?: number;
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE64_ALPHABET.length; i++) {
  BASE64_LOOKUP[BASE64_ALPHABET.charCodeAt(i)] = i;
}

/**
 * Pure RFC 4648 Base64 encoder that works identically in Android WebView, browsers, and Node.
 */
export function encodeBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1] : 0;
    const b2 = hasB2 ? bytes[i + 2] : 0;

    const triple = (b0 << 16) | (b1 << 8) | b2;
    parts.push(
      BASE64_ALPHABET[(triple >> 18) & 0x3f] +
      BASE64_ALPHABET[(triple >> 12) & 0x3f] +
      (hasB1 ? BASE64_ALPHABET[(triple >> 6) & 0x3f] : '=') +
      (hasB2 ? BASE64_ALPHABET[triple & 0x3f] : '=')
    );
  }
  return parts.join('');
}

/**
 * Pure RFC 4648 Base64 decoder that ignores whitespace and works in WebView, browsers, and Node.
 */
export function decodeBase64(base64: string): Uint8Array {
  if (!base64) return new Uint8Array(0);
  const clean = base64.replace(/\s+/g, '');
  if (clean.length === 0) return new Uint8Array(0);

  let padding = 0;
  if (clean.endsWith('==')) padding = 2;
  else if (clean.endsWith('=')) padding = 1;

  const outLen = Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
  const out = new Uint8Array(outLen);

  let outIdx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = clean.charCodeAt(i);
    const c1 = i + 1 < clean.length ? clean.charCodeAt(i + 1) : 61;
    const c2 = i + 2 < clean.length ? clean.charCodeAt(i + 2) : 61;
    const c3 = i + 3 < clean.length ? clean.charCodeAt(i + 3) : 61;

    const v0 = c0 < 128 ? BASE64_LOOKUP[c0] : -1;
    const v1 = c1 < 128 ? BASE64_LOOKUP[c1] : -1;
    const v2 = c2 === 61 ? 0 : (c2 < 128 ? BASE64_LOOKUP[c2] : -1);
    const v3 = c3 === 61 ? 0 : (c3 < 128 ? BASE64_LOOKUP[c3] : -1);

    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      throw new Error('Invalid Base64 character in TCP payload');
    }

    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outIdx < outLen) out[outIdx++] = (triple >> 16) & 0xff;
    if (outIdx < outLen) out[outIdx++] = (triple >> 8) & 0xff;
    if (outIdx < outLen) out[outIdx++] = triple & 0xff;
  }

  return out;
}

/**
 * Decodes incoming data events from GvretTcpPlugin (Base64 string) or legacy numeric arrays.
 */
export function decodeTcpEventPayload(event: GvretTcpDataEvent | null | undefined): Uint8Array {
  if (!event || event.data === undefined || event.data === null) {
    return new Uint8Array(0);
  }
  if (typeof event.data === 'string') {
    return decodeBase64(event.data);
  }
  if (Array.isArray(event.data)) {
    const out = new Uint8Array(event.data.length);
    for (let i = 0; i < event.data.length; i++) {
      out[i] = event.data[i] & 0xff;
    }
    return out;
  }
  return new Uint8Array(0);
}

/**
 * Builds the GVRET binary-mode initialization sequence sent immediately after TCP connect:
 * - 0xE7 0xE7: Switch GVRET adapter (WiCAN / ESP32RET / M2RET / SavvyCAN) into binary mode
 * - 0xF1 0x06: Request CAN bus parameters
 * - 0xF1 0x07: Request device info
 * - 0xF1 0x01: Time sync request
 * - 0xF1 0x09: Keepalive / comm validation
 */
export function buildGvretHandshakeBytes(): Uint8Array {
  return new Uint8Array([
    0xe7, 0xe7,
    0xf1, 0x06,
    0xf1, 0x07,
    0xf1, 0x01,
    0xf1, 0x09,
  ]);
}

/**
 * Builds the GVRET keepalive / validation command (0xF1 0x09).
 */
export function buildGvretKeepAliveBytes(): Uint8Array {
  return new Uint8Array([0xf1, 0x09]);
}

/**
 * Serializes a Classic CAN or CAN FD frame into a GVRET binary TX packet.
 * - Classic CAN (0xF1 0x00): 0xF1, 0x00, id(4 LE, bit31=EXT), bus(1), len(1), data[0..8], 0x00
 * - CAN FD (0xF1 0x0C):      0xF1, 0x0C, id(4 LE, bit31=EXT), bus(1), flags(1), len(1), data[0..64], 0x00
 */
export function buildGvretTxFrameBytes(frame: GvretTxFrameInput): Uint8Array {
  const bus = (frame.bus ?? 0) & 0x0f;
  const isFd = Boolean(frame.isFd || frame.data.length > 8);
  const isExtended = Boolean(frame.isExtended || frame.id > 0x7ff);

  let rawId = (frame.id >>> 0) & 0x1fffffff;
  if (isExtended) {
    rawId = (rawId | 0x80000000) >>> 0;
  }

  if (isFd) {
    const targetLen = snapToValidCanFdLength(Math.min(frame.data.length, 64));
    const flags =
      0x01 |
      (frame.brs ? 0x02 : 0) |
      (frame.esi ? 0x04 : 0);

    const packet = new Uint8Array(9 + targetLen + 1);
    const view = new DataView(packet.buffer);
    packet[0] = 0xf1;
    packet[1] = 0x0c;
    view.setUint32(2, rawId, true);
    packet[6] = bus;
    packet[7] = flags;
    packet[8] = targetLen;
    for (let i = 0; i < Math.min(frame.data.length, targetLen); i++) {
      packet[9 + i] = frame.data[i] & 0xff;
    }
    packet[9 + targetLen] = 0x00;
    return packet;
  }

  const len = Math.min(frame.data.length, 8);
  const packet = new Uint8Array(8 + len + 1);
  const view = new DataView(packet.buffer);
  packet[0] = 0xf1;
  packet[1] = 0x00;
  view.setUint32(2, rawId, true);
  packet[6] = bus & 0x03;
  packet[7] = len;
  for (let i = 0; i < len; i++) {
    packet[8 + i] = frame.data[i] & 0xff;
  }
  packet[8 + len] = 0x00;
  return packet;
}
