import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGvretHandshakeBytes,
  buildGvretKeepAliveBytes,
  buildGvretTxFrameBytes,
  decodeBase64,
  decodeTcpEventPayload,
  encodeBase64,
} from './gvretProtocol';
import { GvretStreamParser } from './canFd';
import {
  type ElectronTcpApiInterface,
  type GvretTcpPluginInterface,
  LiveHardwareStreamer,
  resolveTcpEndpoint,
  shouldUseAndroidNativeTcp,
  shouldUseElectronNativeTcp,
} from './liveCapture';
import type { CANFrame, ConnectionConfig } from '../types';

test('Base64 round-trips all byte values 0x00..0xFF and padding lengths', () => {
  const allBytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  const encodedAll = encodeBase64(allBytes);
  assert.deepEqual(decodeBase64(encodedAll), allBytes);

  for (const len of [0, 1, 2, 3, 4, 5, 17]) {
    const sample = Uint8Array.from({ length: len }, (_, i) => (i * 37 + 0x80) & 0xff);
    assert.deepEqual(decodeBase64(encodeBase64(sample)), sample);
  }
});

test('decodeTcpEventPayload handles Base64 strings and legacy numeric arrays', () => {
  const raw = new Uint8Array([0xf1, 0x00, 0x80, 0xff, 0x01]);
  assert.deepEqual(decodeTcpEventPayload({ data: encodeBase64(raw), encoding: 'base64' }), raw);
  // Also handles signed Java-style negative bytes if passed as number[]
  assert.deepEqual(decodeTcpEventPayload({ data: [-15, 0, -128, -1, 1] }), raw);
  assert.deepEqual(decodeTcpEventPayload(null), new Uint8Array(0));
});

test('GVRET handshake, keepalive, and Classic/Extended/FD TX frame serialization', () => {
  const handshake = buildGvretHandshakeBytes();
  assert.equal(handshake[0], 0xe7);
  assert.equal(handshake[1], 0xe7);
  assert.deepEqual(Array.from(handshake.slice(2)), [0xf1, 0x06, 0xf1, 0x07, 0xf1, 0x01, 0xf1, 0x09]);

  assert.deepEqual(Array.from(buildGvretKeepAliveBytes()), [0xf1, 0x09]);

  // Standard 11-bit Classic CAN TX
  const classicTx = buildGvretTxFrameBytes({
    id: 0x321,
    bus: 0,
    data: [0x11, 0x22, 0x33, 0x44],
  });
  assert.deepEqual(Array.from(classicTx), [
    0xf1, 0x00,
    0x21, 0x03, 0x00, 0x00,
    0x00, 0x04,
    0x11, 0x22, 0x33, 0x44,
    0x00,
  ]);

  // Extended 29-bit Classic CAN TX sets bit 31
  const extTx = buildGvretTxFrameBytes({
    id: 0x18daf110,
    bus: 1,
    data: [0x02, 0x3e, 0x00],
  });
  const extView = new DataView(extTx.buffer);
  assert.equal(extView.getUint32(2, true), (0x18daf110 | 0x80000000) >>> 0);
  assert.equal(extTx[6], 1);
  assert.equal(extTx[7], 3);

  // CAN FD TX snaps 10 bytes up to valid 12-byte CAN FD payload
  const fdTx = buildGvretTxFrameBytes({
    id: 0x2a0,
    bus: 0,
    data: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    isFd: true,
    brs: true,
    esi: false,
  });
  assert.equal(fdTx[0], 0xf1);
  assert.equal(fdTx[1], 0x0c);
  assert.equal(fdTx[7], 0x03); // FD + BRS
  assert.equal(fdTx[8], 12);   // snapped valid FD length
  assert.equal(fdTx.length, 9 + 12 + 1);
});

test('GvretStreamParser ignores GVRET control replies and decodes checksumless classic + 0xF1 0x14 FD frames', () => {
  const parser = new GvretStreamParser();

  const controlReplies = new Uint8Array([
    // GET_CANBUS_PARAMS reply (12 bytes)
    0xf1, 0x06, 0x01, 0x20, 0xa1, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    // GET_DEVICE_INFO reply (8 bytes)
    0xf1, 0x07, 0x5c, 0x01, 0x01, 0x00, 0x00, 0x00,
    // TIME_SYNC reply (6 bytes)
    0xf1, 0x01, 0x00, 0x10, 0x00, 0x00,
    // WiCAN keepalive reply (4 bytes: 0xF1 0x09 0xA5 0xA5)
    0xf1, 0x09, 0xa5, 0xa5,
    // Short keepalive reply (2 bytes: 0xF1 0x09)
    0xf1, 0x09,
  ]);

  // Classic frame WITHOUT trailing checksum, immediately followed by official GVRET CAN FD (0xF1 0x14)
  const classicNoChecksum = new Uint8Array([
    0xf1, 0x00,
    0x10, 0x27, 0x00, 0x00, // ts = 10000us
    0x55, 0x01, 0x00, 0x00, // id = 0x155
    0x04,                   // bus 0, len 4
    0xde, 0xad, 0xbe, 0xef,
  ]);

  const fdPayload12 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const officialFdPkt = new Uint8Array([
    0xf1, 0x14,
    0x20, 0x4e, 0x00, 0x00, // ts = 20000us
    0x22, 0x03, 0x00, 0x00, // id = 0x322
    12,                     // len = 12
    1,                      // bus = 1
    ...fdPayload12,
    0x00,                   // trailing checksum
  ]);

  const combined = new Uint8Array(controlReplies.length + classicNoChecksum.length + officialFdPkt.length);
  combined.set(controlReplies, 0);
  combined.set(classicNoChecksum, controlReplies.length);
  combined.set(officialFdPkt, controlReplies.length + classicNoChecksum.length);

  const decoded: CANFrame[] = [];
  for (let i = 0; i < combined.length; i += 2) {
    decoded.push(...parser.push(combined.subarray(i, Math.min(i + 2, combined.length))));
  }

  assert.equal(decoded.length, 2);
  assert.equal(decoded[0].id, '0x155');
  assert.deepEqual(decoded[0].data, [0xde, 0xad, 0xbe, 0xef]);
  assert.equal(decoded[0].isFd, false);

  assert.equal(decoded[1].id, '0x322');
  assert.equal(decoded[1].bus, 1);
  assert.equal(decoded[1].isFd, true);
  assert.deepEqual(decoded[1].data, fdPayload12);
});

test('LiveHardwareStreamer Android TCP lifecycle: custom port routing, handshake, Base64 RX, TX, disconnect & cleanup', async () => {
  const conn: ConnectionConfig = {
    id: 'conn-wican-custom',
    name: 'WiCAN Pro',
    type: 'GVRET_IP',
    status: 'Connected',
    baudRate: 500000,
    port: '192.168.4.1:2323',
    ipAddress: '192.168.4.1',
    tcpPort: 2323,
    isLogging: true,
  };

  assert.equal(shouldUseAndroidNativeTcp(conn, true), true);
  assert.equal(shouldUseAndroidNativeTcp(conn, false), false);

  const sentPayloads: Uint8Array[] = [];
  let connectArgs: { ip: string; port: number; timeoutMs?: number } | null = null;
  let disconnectCalls = 0;
  let removedListeners = 0;
  const listeners: {
    onTcpData?: (event: { data?: string | number[]; encoding?: string }) => void;
    onTcpDisconnected?: (event: { reason?: string }) => void;
  } = {};

  const mockPlugin: GvretTcpPluginInterface = {
    async connect(opts) {
      connectArgs = opts;
      return { ip: opts.ip, port: opts.port, connected: true };
    },
    async send(opts) {
      if (opts.data) {
        sentPayloads.push(decodeBase64(opts.data));
      }
      return { bytesWritten: opts.data ? decodeBase64(opts.data).length : 0 };
    },
    async disconnect() {
      disconnectCalls += 1;
    },
    async addListener(eventName: any, fn: any) {
      if (eventName === 'onTcpData') listeners.onTcpData = fn;
      if (eventName === 'onTcpDisconnected') listeners.onTcpDisconnected = fn;
      return {
        remove() {
          removedListeners += 1;
        },
      };
    },
  };

  const frames: CANFrame[] = [];
  const statusMessages: string[] = [];

  const streamer = new LiveHardwareStreamer(
    conn,
    (f) => frames.push(f),
    (msg) => statusMessages.push(msg),
    {
      isNativeAndroid: true,
      tcpPlugin: mockPlugin,
      keepAliveIntervalMs: 0,
      reconnectDelayMs: 60000,
    }
  );

  streamer.start();
  // Let async connect + handshake settle
  await new Promise((r) => setTimeout(r, 20));

  assert.deepEqual(connectArgs, { ip: '192.168.4.1', port: 2323, timeoutMs: 5000 });
  assert.equal(sentPayloads.length, 1);
  assert.deepEqual(sentPayloads[0], buildGvretHandshakeBytes());

  // Push keepalive reply + 1 classic CAN frame split across two Base64 events
  const wireStream = new Uint8Array([
    0xf1, 0x09, 0xa5, 0xa5,
    0xf1, 0x00,
    0x40, 0x42, 0x0f, 0x00, // ts = 1_000_000us (1.0s)
    0x23, 0x01, 0x00, 0x00, // id = 0x123
    0x03,                   // bus 0, len 3
    0xaa, 0xbb, 0xcc,
    0x00,
  ]);
  assert.ok(listeners.onTcpData);
  listeners.onTcpData({ data: encodeBase64(wireStream.subarray(0, 9)), encoding: 'base64' });
  listeners.onTcpData({ data: encodeBase64(wireStream.subarray(9)), encoding: 'base64' });

  assert.equal(frames.length, 1);
  assert.equal(frames[0].id, '0x123');
  assert.deepEqual(frames[0].data, [0xaa, 0xbb, 0xcc]);

  // Transmit a CAN frame over the live Android TCP connection
  const txOk = await streamer.sendFrame({ id: 0x7e0, bus: 0, data: [0x02, 0x01, 0x0c] });
  assert.equal(txOk, true);
  assert.equal(sentPayloads.length, 2);
  assert.deepEqual(sentPayloads[1], buildGvretTxFrameBytes({ id: 0x7e0, bus: 0, data: [0x02, 0x01, 0x0c] }));

  // Simulate remote disconnect event
  assert.ok(listeners.onTcpDisconnected);
  listeners.onTcpDisconnected({ reason: 'Remote host closed connection' });
  assert.ok(statusMessages.some((m) => m.includes('disconnected')));

  // Stop cleans up listeners and disconnects once
  streamer.stop();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(removedListeners, 2);
  assert.equal(disconnectCalls, 1);
});

test('LiveHardwareStreamer Electron TCP lifecycle: custom port routing, handshake, RX, TX, disconnect & cleanup', async () => {
  const conn: ConnectionConfig = {
    id: 'conn-cando-electron',
    name: 'CAN-Do Desktop',
    type: 'GVRET_IP',
    status: 'Connected',
    baudRate: 500000,
    port: '192.168.4.1:10001',
    isLogging: true,
  };

  assert.deepEqual(resolveTcpEndpoint(conn), { ip: '192.168.4.1', port: 10001 });
  assert.equal(shouldUseElectronNativeTcp(conn, true), true);
  assert.equal(shouldUseElectronNativeTcp(conn, false), false);

  const sentPayloads: Uint8Array[] = [];
  let connectArgs: { ip: string; port: number; timeoutMs?: number } | null = null;
  let disconnectCalls = 0;
  let removedListeners = 0;
  const listeners: {
    onTcpData?: (chunk: Uint8Array | ArrayBuffer) => void;
    onTcpDisconnected?: (event: { reason?: string }) => void;
    onTcpError?: (msg: string) => void;
  } = {};

  const mockElectronApi: ElectronTcpApiInterface = {
    async connectTcp(ip, port, timeoutMs) {
      connectArgs = { ip, port, timeoutMs };
      return { ip, port, connected: true };
    },
    async sendTcp(bytes) {
      const payload = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
      sentPayloads.push(payload);
      return { bytesWritten: payload.length };
    },
    async disconnectTcp() {
      disconnectCalls += 1;
    },
    onTcpData(fn) {
      listeners.onTcpData = fn;
      return () => { removedListeners += 1; };
    },
    onTcpDisconnected(fn) {
      listeners.onTcpDisconnected = fn;
      return () => { removedListeners += 1; };
    },
    onTcpError(fn) {
      listeners.onTcpError = fn;
      return () => { removedListeners += 1; };
    },
  };

  const frames: CANFrame[] = [];
  const statusMessages: string[] = [];

  const streamer = new LiveHardwareStreamer(
    conn,
    (f) => frames.push(f),
    (msg) => statusMessages.push(msg),
    {
      isNativeAndroid: false,
      isElectron: true,
      electronApi: mockElectronApi,
      keepAliveIntervalMs: 0,
      reconnectDelayMs: 60000,
    }
  );

  streamer.start();
  await new Promise((r) => setTimeout(r, 20));

  assert.deepEqual(connectArgs, { ip: '192.168.4.1', port: 10001, timeoutMs: 5000 });
  assert.equal(sentPayloads.length, 1);
  assert.deepEqual(sentPayloads[0], buildGvretHandshakeBytes());

  const wireStream = new Uint8Array([
    0xf1, 0x09, 0xa5, 0xa5,
    0xf1, 0x00,
    0x40, 0x42, 0x0f, 0x00,
    0x45, 0x02, 0x00, 0x00, // id = 0x245
    0x02,
    0x12, 0x34,
    0x00,
  ]);
  assert.ok(listeners.onTcpData);
  listeners.onTcpData(wireStream.subarray(0, 7));
  listeners.onTcpData(wireStream.subarray(7));

  assert.equal(frames.length, 1);
  assert.equal(frames[0].id, '0x245');
  assert.deepEqual(frames[0].data, [0x12, 0x34]);

  const txOk = await streamer.sendFrame({ id: 0x7df, bus: 0, data: [0x02, 0x01, 0x00] });
  assert.equal(txOk, true);
  assert.equal(sentPayloads.length, 2);
  assert.deepEqual(sentPayloads[1], buildGvretTxFrameBytes({ id: 0x7df, bus: 0, data: [0x02, 0x01, 0x00] }));

  assert.ok(listeners.onTcpDisconnected);
  listeners.onTcpDisconnected({ reason: 'Remote host closed connection' });
  assert.ok(statusMessages.some((m) => m.includes('disconnected')));

  streamer.stop();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(removedListeners, 3);
  assert.equal(disconnectCalls, 1);
});
