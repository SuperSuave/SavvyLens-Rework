import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCanFile, parseDbcContent } from './logParser';

test('parseCanFile decodes candump CAN FD ##<flags> with BRS/ESI and classic #', () => {
  const log = `
(100.100000) can0 201#0F08B01E00021055
(100.200000) can0 2A0##101053C001201900201057800F401001A
(100.300000) can1 380##3AABBCCDDEEFF001122334455
`;
  const res = parseCanFile('candump_fd.log', log);
  const frames = res.frames ?? [];
  assert.equal(frames.length, 3);

  assert.equal(frames[0].id, '0x201');
  assert.equal(frames[0].isFd, false);
  assert.equal(frames[0].data.length, 8);

  assert.equal(frames[1].id, '0x2A0');
  assert.equal(frames[1].isFd, true);
  assert.equal(frames[1].brs, true);
  assert.equal(frames[1].esi, false);
  assert.equal(frames[1].data.length, 16);
  assert.equal(frames[1].rawDlc, 10);

  assert.equal(frames[2].id, '0x380');
  assert.equal(frames[2].bus, 1);
  assert.equal(frames[2].isFd, true);
  assert.equal(frames[2].brs, true);
  assert.equal(frames[2].esi, true);
  assert.equal(frames[2].data.length, 12);
  assert.equal(frames[2].rawDlc, 9);
});

test('parseCanFile decodes Vector .asc CANFD and PCAN .trc v2 FD/FB/FE lines', () => {
  const ascLog = `
date Tue Oct 10 12:00:00.000 pm 2024
base hex timestamps absolute
   0.125000 CANFD 1 Rx 2A0 ADAS_Radar 1 0 a 16 01 05 3C 00 12 01 90 02 01 05 78 00 F4 01 00 1A 0 0 0 0 0 0 0 0
   0.250000 CANFD 2 Tx 7E8 1 1 9 12 AA BB CC DD EE FF 11 22 33 44 55 66
`;
  const ascFrames = parseCanFile('vector_fd.asc', ascLog).frames ?? [];
  assert.equal(ascFrames.length, 2);

  assert.equal(ascFrames[0].id, '0x2A0');
  assert.equal(ascFrames[0].isFd, true);
  assert.equal(ascFrames[0].brs, true);
  assert.equal(ascFrames[0].esi, false);
  assert.equal(ascFrames[0].data.length, 16);
  assert.equal(ascFrames[0].data[15], 0x1a);

  assert.equal(ascFrames[1].id, '0x7E8');
  assert.equal(ascFrames[1].direction, 'TX');
  assert.equal(ascFrames[1].isFd, true);
  assert.equal(ascFrames[1].brs, true);
  assert.equal(ascFrames[1].esi, true);
  assert.equal(ascFrames[1].data.length, 12);
  assert.equal(ascFrames[1].data[11], 0x66);

  const trcLog = `
;$FILEVERSION=2.1
;$STARTTIME=45000.5
     1      10.500 DT   0201 Rx 8 11 22 33 44 55 66 77 88
     2      20.750 FB   02A0 Rx 12 01 02 03 04 05 06 07 08 09 0A 0B 0C
     3      30.250 FE   0380 Tx 16 A0 A1 A2 A3 A4 A5 A6 A7 A8 A9 AA AB AC AD AE AF
     4      40.000 BI   0381 Rx 12 B0 B1 B2 B3 B4 B5 B6 B7 B8 B9 BA BB
`;
  const trcFrames = parseCanFile('pcan_fd.trc', trcLog).frames ?? [];
  assert.equal(trcFrames.length, 4);

  assert.equal(trcFrames[0].id, '0x201');
  assert.equal(trcFrames[0].isFd, false);
  assert.equal(trcFrames[0].data.length, 8);

  assert.equal(trcFrames[1].id, '0x2A0');
  assert.equal(trcFrames[1].isFd, true);
  assert.equal(trcFrames[1].brs, true);
  assert.equal(trcFrames[1].esi, false);
  assert.equal(trcFrames[1].data.length, 12);

  assert.equal(trcFrames[2].id, '0x380');
  assert.equal(trcFrames[2].direction, 'TX');
  assert.equal(trcFrames[2].isFd, true);
  assert.equal(trcFrames[2].brs, false);
  assert.equal(trcFrames[2].esi, true);
  assert.equal(trcFrames[2].data.length, 16);

  assert.equal(trcFrames[3].id, '0x381');
  assert.equal(trcFrames[3].isFd, true);
  assert.equal(trcFrames[3].brs, true);
  assert.equal(trcFrames[3].esi, true);
  assert.equal(trcFrames[3].data.length, 12);
});

test('parseCanFile CSV preserves mixed Classic + CAN FD lengths without zero-padding empty trailing D9-D64 columns', () => {
  const csv = [
    'Time Stamp,ID,Extended,Dir,Bus,LEN,FD,BRS,D1,D2,D3,D4,D5,D6,D7,D8,D9,D10,D11,D12',
    '1.000000,201,false,RX,0,8,false,false,11,22,33,44,55,66,77,88,,,,',
    '1.050000,2A0,false,RX,0,12,true,true,01,02,03,04,05,06,07,08,09,0A,0B,0C',
    '1.100000,123,false,TX,0,,false,false,AA,BB,CC,,,,,,,,,,,',
  ].join('\n');

  const frames = parseCanFile('mixed_fd.csv', csv).frames ?? [];
  assert.equal(frames.length, 3);

  // Classic 8-byte row must stay 8 bytes (no 0x00 padding for D9-D12!)
  assert.equal(frames[0].id, '0x201');
  assert.equal(frames[0].data.length, 8);
  assert.equal(frames[0].isFd, false);

  // CAN FD 12-byte row keeps all 12 bytes + FD/BRS flags
  assert.equal(frames[1].id, '0x2A0');
  assert.equal(frames[1].data.length, 12);
  assert.equal(frames[1].isFd, true);
  assert.equal(frames[1].brs, true);
  assert.equal(frames[1].data[11], 0x0c);

  // Row with empty LEN trims trailing empty columns to 3 bytes
  assert.equal(frames[2].id, '0x123');
  assert.equal(frames[2].data.length, 3);
  assert.deepEqual(frames[2].data, [0xaa, 0xbb, 0xcc]);
});

test('parseDbcContent parses BA_ VFrameFormat (14/15 = CAN FD) and masks 0x80000000 extended ID bit', () => {
  const dbc = `
VERSION ""
BO_ 672 ADAS_Radar_FD: 16 ADAS
 SG_ Target1_Dist : 16|16@1+ (0.05,0) [0|250] "m" Vector__XXX
 SG_ Lane_Curv : 103|16@0- (0.0001,0) [-3.2|3.2] "1/m" Vector__XXX

BO_ 2566844926 J1939_Ext_FD: 32 ECM
 SG_ Ext_Signal : 0|16@1+ (1,0) [0|65535] "rpm" Vector__XXX

BO_ 513 Classic_Engine: 8 ECM
 SG_ RPM : 8|16@1+ (0.25,0) [0|8000] "rpm" Vector__XXX

BA_ "VFrameFormat" BO_ 672 14;
BA_ "VFrameFormat" BO_ 2566844926 15;
BA_ "VFrameFormat" BO_ 513 0;
`;

  const messages = parseDbcContent(dbc);
  assert.equal(messages.length, 3);

  const radar = messages.find(m => m.name === 'ADAS_Radar_FD')!;
  assert.equal(radar.id, 672);
  assert.equal(radar.hexId, '0x2A0');
  assert.equal(radar.dlc, 16);
  assert.equal(radar.isFd, true);
  assert.equal(radar.isExtended, false);
  assert.equal(radar.vFrameFormat, 14);

  const extMsg = messages.find(m => m.name === 'J1939_Ext_FD')!;
  // 2566844926 = 0x98FEF1FE -> masking 0x80000000 gives 0x18FEF1FE
  assert.equal(extMsg.id, 0x18fef1fe);
  assert.equal(extMsg.hexId, '0x18FEF1FE');
  assert.equal(extMsg.isExtended, true);
  assert.equal(extMsg.isFd, true);
  assert.equal(extMsg.vFrameFormat, 15);
  assert.equal(extMsg.dlc, 32);

  const classic = messages.find(m => m.name === 'Classic_Engine')!;
  assert.equal(classic.isFd, false);
  assert.equal(classic.isExtended, false);

  const fileRes = parseCanFile('test.dbc', dbc);
  assert.equal(fileRes.type, 'dbc');
  assert.equal(fileRes.dbcMessages?.length, 3);
});
