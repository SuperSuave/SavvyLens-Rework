import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGlobalBusMap,
  buildGvretSetBusParamsBytes,
  createDualBusWiCANChannels,
  evaluateBridgeRules,
  getConnectionBuses,
  makeBusIdKey,
  mapRxLocalBusToGlobal,
  parseBridgeIdFilter,
  resolveTxBusRoute,
} from './busManager';
import { BridgeRule, ConnectionConfig } from '../types';

test('getConnectionBuses preserves explicit dual-bus WiCAN channels and falls back for legacy single-bus configs', () => {
  const dualWiCAN: ConnectionConfig = {
    id: 'wican-dual',
    name: 'WiCAN Pro Dual-Bus',
    type: 'GVRET_IP',
    status: 'Connected',
    baudRate: 500000,
    canFdEnabled: true,
    dataBitrate: 2000000,
    buses: createDualBusWiCANChannels(),
    port: '192.168.4.1:23',
    ipAddress: '192.168.4.1',
    tcpPort: 23,
    isLogging: true,
  };

  const buses = getConnectionBuses(dualWiCAN);
  assert.equal(buses.length, 2);
  assert.equal(buses[0].canFdEnabled, false);
  assert.equal(buses[0].baudRate, 500000);
  assert.equal(buses[1].canFdEnabled, true);
  assert.equal(buses[1].dataBitrate, 2000000);

  const legacySingle: ConnectionConfig = {
    id: 'legacy-1',
    name: 'Legacy GVRET',
    type: 'GVRET',
    status: 'Disconnected',
    baudRate: 250000,
    port: '/dev/ttyUSB0',
    isLogging: false,
  };
  const fallback = getConnectionBuses(legacySingle);
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].localBusIndex, 0);
  assert.equal(fallback[0].baudRate, 250000);
  assert.equal(fallback[0].canFdEnabled, false);
});

test('buildGlobalBusMap, mapRxLocalBusToGlobal, and resolveTxBusRoute offset multiple adapters and dual-bus channels', () => {
  const connections: ConnectionConfig[] = [
    {
      id: 'wican-dual',
      name: 'WiCAN Pro Dual-Bus',
      type: 'GVRET_IP',
      status: 'Connected',
      baudRate: 500000,
      buses: createDualBusWiCANChannels(),
      port: '192.168.4.1:23',
      ipAddress: '192.168.4.1',
      tcpPort: 23,
      isLogging: true,
    },
    {
      id: 'socketcan-extra',
      name: 'SocketCAN Body Bus',
      type: 'SocketCAN',
      status: 'Connected',
      baudRate: 125000,
      canFdEnabled: false,
      port: 'can2',
      isLogging: true,
    },
  ];

  const busMap = buildGlobalBusMap(connections);
  assert.equal(busMap.length, 3);
  assert.deepEqual(
    busMap.map(b => ({ g: b.globalBus, conn: b.connectionId, local: b.localBusIndex, fd: b.canFdEnabled })),
    [
      { g: 0, conn: 'wican-dual', local: 0, fd: false },
      { g: 1, conn: 'wican-dual', local: 1, fd: true },
      { g: 2, conn: 'socketcan-extra', local: 0, fd: false },
    ]
  );

  assert.equal(mapRxLocalBusToGlobal(connections, 'wican-dual', 0), 0);
  assert.equal(mapRxLocalBusToGlobal(connections, 'wican-dual', 1), 1);
  assert.equal(mapRxLocalBusToGlobal(connections, 'socketcan-extra', 0), 2);

  // TX CAN FD frame to Bus 1 (FD) => valid, no warning
  const routeFdOk = resolveTxBusRoute(connections, 1, true);
  assert.ok(routeFdOk);
  assert.equal(routeFdOk.connection.id, 'wican-dual');
  assert.equal(routeFdOk.localBusIndex, 1);
  assert.equal(routeFdOk.fdMismatchWarning, undefined);

  // TX CAN FD frame to Bus 0 (Classic only) => warning populated
  const routeFdWarn = resolveTxBusRoute(connections, 0, true);
  assert.ok(routeFdWarn);
  assert.equal(routeFdWarn.localBusIndex, 0);
  assert.ok(routeFdWarn.fdMismatchWarning?.includes('Classic CAN only'));

  // TX Classic frame to Bus 2 => routes to second adapter localBus 0
  const routeThird = resolveTxBusRoute(connections, 2, false);
  assert.ok(routeThird);
  assert.equal(routeThird.connection.id, 'socketcan-extra');
  assert.equal(routeThird.localBusIndex, 0);
});

test('parseBridgeIdFilter supports wildcard, exact hex, lists, and ranges', () => {
  assert.equal(parseBridgeIdFilter('*', 0x201), true);
  assert.equal(parseBridgeIdFilter('0x201', 0x201), true);
  assert.equal(parseBridgeIdFilter('0x201', 0x202), false);
  assert.equal(parseBridgeIdFilter('201, 2A0, 0x7E8', 0x2a0), true);
  assert.equal(parseBridgeIdFilter('0x100-0x2FF', 0x156), true);
  assert.equal(parseBridgeIdFilter('0x100-0x2FF', 0x300), false);
});

test('evaluateBridgeRules handles unidirectional, bidirectional, and Drop precedence without loopback', () => {
  const rules: BridgeRule[] = [
    {
      id: 'r1',
      sourceBus: 0,
      destBus: 1,
      bidirectional: true,
      idFilter: '0x100-0x2FF',
      action: 'Forward',
      enabled: true,
      forwardedCount: 0,
    },
    {
      id: 'r2',
      sourceBus: 0,
      destBus: 1,
      bidirectional: false,
      idFilter: '0x201',
      action: 'Drop',
      enabled: true,
      forwardedCount: 0,
    },
  ];

  // 0x156 on bus 0 forwards to bus 1
  const fwd01 = evaluateBridgeRules({ bus: 0, decimalId: 0x156 }, rules);
  assert.deepEqual(fwd01, [{ ruleId: 'r1', destBus: 1 }]);

  // 0x156 on bus 1 forwards back to bus 0 (bidirectional)
  const fwd10 = evaluateBridgeRules({ bus: 1, decimalId: 0x156 }, rules);
  assert.deepEqual(fwd10, [{ ruleId: 'r1', destBus: 0 }]);

  // 0x201 on bus 0 is dropped by r2
  const dropped = evaluateBridgeRules({ bus: 0, decimalId: 0x201 }, rules);
  assert.deepEqual(dropped, []);

  // 0x201 on bus 1 still forwards to bus 0 because r2 is unidirectional (0 -> 1)
  const reverseAllowed = evaluateBridgeRules({ bus: 1, decimalId: 0x201 }, rules);
  assert.deepEqual(reverseAllowed, [{ ruleId: 'r1', destBus: 0 }]);
});

test('buildGvretSetBusParamsBytes encodes 0xF1 0x05 classic setup and 0xF1 0x0D FD bus setup', () => {
  const channels = createDualBusWiCANChannels();
  const bytes = buildGvretSetBusParamsBytes(channels);

  // First 10 bytes: 0xF1 0x05 + bus0 (4 LE) + bus1 (4 LE)
  assert.equal(bytes[0], 0xf1);
  assert.equal(bytes[1], 0x05);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const b0Word = view.getUint32(2, true);
  assert.equal(b0Word & 0x1fffffff, 500000);
  assert.equal((b0Word & 0xc0000000) >>> 0, 0xc0000000); // valid + enabled

  // Next 8 bytes: 0xF1 0x0D for bus 1 (CAN FD 2M)
  assert.equal(bytes.length, 18);
  assert.equal(bytes[10], 0xf1);
  assert.equal(bytes[11], 0x0d);
  assert.equal(bytes[12], 1); // local bus index 1
  assert.equal(bytes[13], 1); // enabled
  assert.equal(view.getUint32(14, true), 2000000);

  // makeBusIdKey separates same ID across buses
  assert.notEqual(makeBusIdKey(0, '0x156'), makeBusIdKey(1, '0x156'));
});
