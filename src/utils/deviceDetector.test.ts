import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  pingDevice,
  resolveProbeTransport,
  scanLocalSubnet,
} from './deviceDetector';
import type { DetectedDevice } from '../types';

const require = createRequire(import.meta.url);
const { probeTcp } = require(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../electron/tcpProbe.cjs'));

test('scanLocalSubnet probes hosts and returns only interfaces that answer', async () => {
  const seen: string[] = [];
  const progress: number[] = [];

  const devices = await scanLocalSubnet(
    {
      subnet: '10.0.0',
      timeoutMs: 50,
      concurrency: 32,
      transport: 'electron-tcp',
      probe: async (ip, port) => {
        seen.push(`${ip}:${port}`);
        if (ip === '10.0.0.7' && port === 23) return { reachable: true, latencyMs: 3 };
        if (ip === '10.0.0.9' && port === 10001) return { reachable: true, latencyMs: 5 };
        return { reachable: false, error: 'ECONNREFUSED' };
      },
    },
    (pct) => progress.push(pct)
  );

  assert.equal(devices.length, 2);
  assert.equal(devices[0].ipAddress, '10.0.0.7');
  assert.equal(devices[0].tcpPort, 23);
  assert.equal(devices[0].family, 'GVRET');
  assert.equal(devices[0].protocol, 'GVRET_IP');
  assert.equal(devices[1].ipAddress, '10.0.0.9');
  assert.equal(devices[1].tcpPort, 10001);
  assert.equal(devices[1].family, 'CAN-Do');

  // No phantom telemetry for probed devices
  assert.equal(devices[0].macAddress, undefined);
  assert.equal(devices[0].firmwareVersion, undefined);
  assert.equal(devices[0].batteryVoltage, undefined);

  // Every host is probed on both ports, except .7 which stops after port 23 answers
  assert.equal(seen.length, 253 * 2 + 1);
  assert.ok(seen.includes('10.0.0.9:23') && seen.includes('10.0.0.9:10001'));
  assert.equal(progress[progress.length - 1], 100);
});

test('scanLocalSubnet returns no devices when nothing answers', async () => {
  const devices = await scanLocalSubnet({
    subnet: '192.168.4',
    timeoutMs: 20,
    concurrency: 64,
    transport: 'electron-tcp',
    probe: async () => ({ reachable: false, error: 'timeout' }),
  });

  assert.deepEqual(devices, []);
});

test('scanLocalSubnet uses WebSocket probe on port 80 and reports WebSocket devices', async () => {
  const probedPorts = new Set<number>();
  const devices = await scanLocalSubnet({
    subnet: '192.168.4',
    timeoutMs: 20,
    concurrency: 64,
    transport: 'websocket',
    probe: async (ip, port) => {
      probedPorts.add(port);
      if (ip === '192.168.4.1') return { reachable: true, latencyMs: 4 };
      return { reachable: false, error: 'No WebSocket endpoint' };
    },
  });

  assert.deepEqual(Array.from(probedPorts), [80]);
  assert.equal(devices.length, 1);
  assert.equal(devices[0].ipAddress, '192.168.4.1');
  assert.equal(devices[0].tcpPort, 80);
  assert.equal(devices[0].protocol, 'WebSocket');
  assert.equal(devices[0].isAccessPointMode, true);
});

test('scanLocalSubnet rejects an invalid subnet', async () => {
  await assert.rejects(
    () => scanLocalSubnet({ subnet: 'not-a-subnet' }),
    /Invalid subnet/
  );
  await assert.rejects(
    () => scanLocalSubnet({ subnet: '999.1.2' }),
    /Invalid subnet/
  );
});

test('resolveProbeTransport picks native probes and reports browser HTTPS limits', () => {
  assert.equal(resolveProbeTransport({ electronProbe: async () => ({ reachable: true }) }).transport, 'electron-tcp');
  assert.equal(resolveProbeTransport({ androidProbe: async () => ({ reachable: true }) }).transport, 'android-tcp');
  assert.equal(resolveProbeTransport({ pageProtocol: 'http:', webSocket: class {} as any }).transport, 'websocket');

  const https = resolveProbeTransport({ pageProtocol: 'https:' });
  assert.equal(https.transport, 'unavailable');
  assert.match(https.reason || '', /HTTPS/);
});

test('pingDevice returns real reachability result or an explicit error', async () => {
  const device: DetectedDevice = {
    id: 'probe-1',
    name: 'GVRET TCP (192.168.4.1:23)',
    family: 'GVRET',
    ipAddress: '192.168.4.1',
    tcpPort: 23,
    protocol: 'GVRET_IP',
    channelCount: 1,
    activeBitrate: 500000,
    status: 'Discovered',
    lastSeenMs: Date.now(),
    isAccessPointMode: true,
  };

  const ok = await pingDevice(device, {
    probe: async (ip, port) => ({ reachable: ip === '192.168.4.1' && port === 23, latencyMs: 7 }),
  });
  assert.deepEqual(ok, { reachable: true, latencyMs: 7 });

  const bad = await pingDevice(device, {
    probe: async () => ({ reachable: false, error: 'Connection refused' }),
  });
  assert.equal(bad.reachable, false);
  assert.equal(bad.error, 'Connection refused');

  // WebSocket transport probes /ws on port 80
  const wsPing = await pingDevice(device, {
    transport: 'websocket',
    probe: async (_ip, port) => ({ reachable: port === 80, latencyMs: 2 }),
  });
  assert.equal(wsPing.reachable, true);
});

test('electron tcp probe detects an open local port and refuses a closed one', async () => {
  const server = net.createServer((socket) => socket.end());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');

  const open = await probeTcp('127.0.0.1', address.port, 500);
  assert.equal(open.reachable, true);
  assert.equal(typeof open.latencyMs, 'number');

  await new Promise<void>((resolve) => server.close(() => resolve()));

  const closed = await probeTcp('127.0.0.1', address.port, 500);
  assert.equal(closed.reachable, false);
  assert.ok(closed.error);

  const invalid = await probeTcp('', 23, 500);
  assert.equal(invalid.reachable, false);
});
