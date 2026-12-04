import { CANFrame, DBCMessage, DBCSignal } from '../types';
import { dlcToLength, lengthToDlc } from './canFd';

export interface ParseResult {
  type: 'frames' | 'dbc' | 'both';
  frames?: CANFrame[];
  dbcMessages?: DBCMessage[];
  summary: string;
}

/**
 * Parses file contents (.csv, .trc, .log, .asc, .txt, .dbc, .json)
 * and returns parsed CAN / CAN FD frames and/or DBC database definitions.
 */
export function parseCanFile(filename: string, content: string): ParseResult {
  const lowerName = filename.toLowerCase();

  // 1. JSON File
  if (lowerName.endsWith('.json')) {
    try {
      const data = JSON.parse(content);
      if (Array.isArray(data)) {
        if (data.length > 0 && ('signals' in data[0] || 'hexId' in data[0])) {
          return {
            type: 'dbc',
            dbcMessages: data as DBCMessage[],
            summary: `Imported ${data.length} DBC message definitions`
          };
        }
        if (data.length > 0 && ('data' in data[0] || 'id' in data[0])) {
          return {
            type: 'frames',
            frames: normalizeFrames(data as CANFrame[]),
            summary: `Imported ${data.length} CAN frames`
          };
        }
      } else if (data && typeof data === 'object') {
        const frames = Array.isArray(data.frames) ? normalizeFrames(data.frames) : [];
        const dbcMessages = Array.isArray(data.dbcMessages) ? data.dbcMessages : [];
        return {
          type: frames.length && dbcMessages.length ? 'both' : dbcMessages.length ? 'dbc' : 'frames',
          frames,
          dbcMessages,
          summary: `Imported ${frames.length} frames & ${dbcMessages.length} DBC definitions`
        };
      }
    } catch {
      // Fall through to text-based parser
    }
  }

  // 2. DBC File
  if (lowerName.endsWith('.dbc') || content.includes('BO_ ') || content.includes('SG_ ')) {
    const dbcMessages = parseDbcContent(content);
    if (dbcMessages.length > 0) {
      const fdCount = dbcMessages.filter(m => m.isFd).length;
      const sigCount = dbcMessages.reduce((acc, m) => acc + m.signals.length, 0);
      return {
        type: 'dbc',
        dbcMessages,
        summary: `Imported ${dbcMessages.length} DBC messages (${fdCount} CAN FD) with ${sigCount} signals`
      };
    }
  }

  // 3. CSV File (SavvyCAN, SavvyLens, or Generic CSV)
  if (lowerName.endsWith('.csv') || content.includes(',')) {
    const csvFrames = parseCsvContent(content);
    if (csvFrames.length > 0) {
      const normalized = normalizeFrames(csvFrames);
      const fdCount = normalized.filter(f => f.isFd).length;
      return {
        type: 'frames',
        frames: normalized,
        summary: `Imported ${normalized.length} CAN frames from CSV${fdCount > 0 ? ` (${fdCount} CAN FD)` : ''}`
      };
    }
  }

  // 4. Trace & Log files (candump Classic & FD, PCAN TRC v1 & v2 FD, Vector ASC Classic & CANFD, etc.)
  const logFrames = parseLogLines(content);
  if (logFrames.length > 0) {
    const normalized = normalizeFrames(logFrames);
    const fdCount = normalized.filter(f => f.isFd).length;
    return {
      type: 'frames',
      frames: normalized,
      summary: `Imported ${normalized.length} CAN frames from log file${fdCount > 0 ? ` (${fdCount} CAN FD)` : ''}`
    };
  }

  throw new Error(`Unable to recognize CAN data in "${filename}". Supported formats: .csv, .trc, .log, .asc, .txt, .dbc, .json.`);
}

/**
 * Normalizes an array of CAN / CAN FD frames, generating missing fields like ascii,
 * changedBytes, decimalId, isFd, and rawDlc.
 */
function normalizeFrames(rawFrames: Partial<CANFrame>[]): CANFrame[] {
  const lastPayloads: Record<string, number[]> = {};
  const frameCounts: Record<string, number> = {};

  return rawFrames.map((rf, idx) => {
    const rawHex = String(rf.id || '0x000').trim().replace(/^0x/i, '');
    const parsedHex = parseInt(rawHex, 16);
    const decId = rf.decimalId ?? (Number.isNaN(parsedHex) ? 0 : parsedHex);
    const idStr = '0x' + decId.toString(16).toUpperCase().padStart(3, '0');
    const data = Array.isArray(rf.data)
      ? rf.data.slice(0, 64).map(b => Math.max(0, Math.min(255, Number(b) || 0)))
      : [];
    const isFd = Boolean(rf.isFd || data.length > 8);
    const brs = Boolean(rf.brs);
    const esi = Boolean(rf.esi);
    const dlc = data.length > 0 ? data.length : (rf.dlc ?? 0);
    const rawDlc = rf.rawDlc ?? lengthToDlc(dlc);
    const ts = typeof rf.timestamp === 'number' && !isNaN(rf.timestamp) ? rf.timestamp : (idx * 0.01);
    const bus = rf.bus ?? 0;
    const direction = rf.direction || 'RX';

    const prev = lastPayloads[idStr];
    const isNewId = !prev;
    const changedBytes = data.map((b, i) => !prev || prev[i] !== b);
    const changedBits = data.map((b, i) => prev ? (((prev[i] ?? 0) ^ b) & 0xFF) : 0);
    lastPayloads[idStr] = [...data];

    frameCounts[idStr] = (frameCounts[idStr] || 0) + 1;

    const ascii = rf.ascii || data.map(b => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join('');

    return {
      id: idStr,
      decimalId: decId,
      name: rf.name,
      timestamp: Number(ts.toFixed(4)),
      bus,
      dlc,
      rawDlc,
      isFd,
      brs,
      esi,
      data,
      ascii,
      count: frameCounts[idStr],
      direction,
      changedBytes,
      changedBits,
      prevData: prev,
      isNewId
    };
  });
}

/**
 * Parses Vector DBC format syntax into structured DBCMessage records.
 * Supports:
 * - Masking off 0x80000000 extended-ID flag bit in BO_ headers
 * - BA_ "VFrameFormat" BO_ <msgId> <val>; attributes (14 = StandardCAN_FD, 15 = ExtendedCAN_FD)
 * - Classic & CAN FD message lengths (up to 64 bytes) and signals up to 512 bits
 */
export function parseDbcContent(content: string): DBCMessage[] {
  const messages: DBCMessage[] = [];
  const messageByRawId = new Map<number, DBCMessage>();
  const messageByMaskedId = new Map<number, DBCMessage>();
  const lines = content.split(/\r?\n/);
  let currentMsg: DBCMessage | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('//') || line.startsWith('#')) continue;

    // Match BO_ <ID> <Name>: <DLC> <Sender>
    // Extended IDs in DBC set bit 31 (0x80000000 = 2147483648). Mask to 29-bit CAN ID.
    const boMatch = line.match(/^BO_\s+(\d+)\s+([A-Za-z0-9_]+)\s*:\s*(\d+)\s+([A-Za-z0-9_]+)/);
    if (boMatch) {
      const rawIdNum = Number(boMatch[1]);
      const isExtended = (rawIdNum & 0x80000000) !== 0 || rawIdNum >= 0x80000000;
      const decId = (rawIdNum & 0x1FFFFFFF) >>> 0;
      const hexId = '0x' + decId.toString(16).toUpperCase();
      const dlc = parseInt(boMatch[3], 10);
      const validDlc = Number.isFinite(dlc) ? Math.min(64, Math.max(0, dlc)) : 8;

      currentMsg = {
        id: decId,
        hexId,
        name: boMatch[2],
        dlc: validDlc,
        sender: boMatch[4] || 'Vector_Node',
        signals: [],
        isExtended,
        isFd: validDlc > 8
      };
      messages.push(currentMsg);
      messageByRawId.set(rawIdNum, currentMsg);
      messageByMaskedId.set(decId, currentMsg);
      continue;
    }

    // Match SG_ <Name> [M|mN] : <StartBit>|<Length>@<Endianness><Sign> (<Factor>,<Offset>) [<Min>|<Max>] "<Unit>" <Receiver>
    if (currentMsg && line.startsWith('SG_')) {
      const sgMatch = line.match(/^SG_\s+([A-Za-z0-9_]+)\s*(?:M|m\d+)?\s*:\s*(\d+)\|(\d+)@([01])([+-])\s*\(([^,]+),([^)]+)\)\s*\[([^|]+)\|([^\]]+)\]\s*"([^"]*)"\s+(.+)$/);
      if (sgMatch) {
        const signal: DBCSignal = {
          name: sgMatch[1],
          startBit: parseInt(sgMatch[2], 10),
          length: parseInt(sgMatch[3], 10),
          isBigEndian: sgMatch[4] === '0', // 0 = Motorola (big-endian), 1 = Intel (little-endian)
          isSigned: sgMatch[5] === '-',
          factor: parseFloat(sgMatch[6]) || 1,
          offset: parseFloat(sgMatch[7]) || 0,
          min: parseFloat(sgMatch[8]) || 0,
          max: parseFloat(sgMatch[9]) || 0,
          unit: sgMatch[10] || '',
          receiver: sgMatch[11].split(',').map(r => r.trim()).filter(Boolean)
        };
        currentMsg.signals.push(signal);
      } else {
        const looseMatch = line.match(/^SG_\s+([A-Za-z0-9_]+)\s*(?:M|m\d+)?\s*:\s*(\d+)\|(\d+)@([01])([+-])/);
        if (looseMatch) {
          currentMsg.signals.push({
            name: looseMatch[1],
            startBit: parseInt(looseMatch[2], 10),
            length: parseInt(looseMatch[3], 10),
            isBigEndian: looseMatch[4] === '0',
            isSigned: looseMatch[5] === '-',
            factor: 1,
            offset: 0,
            min: 0,
            max: Math.pow(2, parseInt(looseMatch[3], 10)) - 1,
            unit: '',
            receiver: ['All']
          });
        }
      }
      continue;
    }

    // Match BA_ "VFrameFormat" BO_ <msgId> <value>;
    // Vector DBC standard: 14 = StandardCAN_FD, 15 = ExtendedCAN_FD
    const vFrameMatch = line.match(/^BA_\s+"VFrameFormat"\s+BO_\s+(\d+)\s+(\d+)\s*;/i);
    if (vFrameMatch) {
      const rawMsgId = Number(vFrameMatch[1]);
      const formatVal = parseInt(vFrameMatch[2], 10);
      const maskedId = (rawMsgId & 0x1FFFFFFF) >>> 0;
      const targetMsg = messageByRawId.get(rawMsgId) || messageByMaskedId.get(maskedId);
      if (targetMsg) {
        targetMsg.vFrameFormat = formatVal;
        if (formatVal === 14 || formatVal === 15) {
          targetMsg.isFd = true;
        }
        if (formatVal === 15) {
          targetMsg.isExtended = true;
        }
      }
    }
  }

  return messages;
}

function parseBoolFlag(raw?: string): boolean {
  if (!raw) return false;
  const v = raw.trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'fd' || v === 'brs' || v === 'esi';
}

/**
 * Parses CSV CAN / CAN FD logs (supports SavvyCAN, SavvyLens export, and generic CSV).
 * Correctly avoids padding empty trailing D9-D64 columns with 0x00 when mixed Classic & CAN FD frames share a file.
 */
export function parseCsvContent(content: string): Partial<CANFrame>[] {
  const lines = content.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];

  const headerLine = lines[0].toLowerCase();
  const headers = splitCsvLine(headerLine).map(h => h.trim().replace(/^["']|["']$/g, '').toLowerCase());
  const frames: Partial<CANFrame>[] = [];

  // Identify column indexes
  const tsIdx = headers.findIndex(h => h.includes('time') || h === 'ts');
  const idIdx = headers.findIndex(h => h === 'id' || h.includes('can_id') || h.includes('canid') || h.includes('identifier'));
  const busIdx = headers.findIndex(h => h === 'bus' || h === 'channel');
  const dirIdx = headers.findIndex(h => h.includes('dir') || h === 'direction');
  const nameIdx = headers.findIndex(h => h.includes('name') || h === 'message');
  const dlcIdx = headers.findIndex(h => h === 'dlc' || h === 'len' || h === 'length');
  const dataIdx = headers.findIndex(h => h === 'data' || h === 'payload' || h === 'bytes');
  const fdIdx = headers.findIndex(h => h === 'fd' || h === 'canfd' || h === 'isfd' || h === 'fdf');
  const brsIdx = headers.findIndex(h => h === 'brs');
  const esiIdx = headers.findIndex(h => h === 'esi');

  // SavvyCAN / SavvyLens CSV has columns D1..D64 (or D0..D63)
  const dColIndexes: number[] = [];
  for (let i = 0; i < headers.length; i++) {
    if (/^d\d+$/i.test(headers[i])) {
      dColIndexes.push(i);
    }
  }

  for (let i = 1; i < lines.length; i++) {
    const rawCols = splitCsvLine(lines[i]);
    if (rawCols.length < 2) continue;

    let timestamp = 0;
    if (tsIdx !== -1 && rawCols[tsIdx]) {
      timestamp = parseFloat(rawCols[tsIdx]) || 0;
      // If timestamp is in microseconds (e.g. SavvyCAN GVRET logs where timestamp is 166064000)
      if (timestamp > 100000 && timestamp < 1000000000) {
        timestamp = timestamp / 1000000;
      } else if (timestamp >= 1000000000) {
        if (timestamp > 1000000000000) timestamp = timestamp / 1000;
      }
    } else {
      timestamp = i * 0.01;
    }

    let id = '';
    if (idIdx !== -1 && rawCols[idIdx]) {
      id = rawCols[idIdx].trim().replace(/^["']|["']$/g, '');
    } else {
      continue;
    }

    let bus = 0;
    if (busIdx !== -1 && rawCols[busIdx]) {
      bus = parseInt(rawCols[busIdx], 10) || 0;
    }

    let direction: 'RX' | 'TX' = 'RX';
    if (dirIdx !== -1 && rawCols[dirIdx]) {
      const d = rawCols[dirIdx].trim().toUpperCase();
      if (d.includes('TX') || d === 'T' || d === '1') direction = 'TX';
    }

    let name: string | undefined = undefined;
    if (nameIdx !== -1 && rawCols[nameIdx]) {
      name = rawCols[nameIdx].trim().replace(/^["']|["']$/g, '');
    }

    let declaredLen: number | undefined;
    if (dlcIdx !== -1 && rawCols[dlcIdx]) {
      const parsedDlc = parseInt(rawCols[dlcIdx], 10);
      if (!isNaN(parsedDlc) && parsedDlc >= 0) {
        declaredLen = Math.min(64, parsedDlc);
      }
    }

    const explicitFd = fdIdx !== -1 ? parseBoolFlag(rawCols[fdIdx]) : false;
    const explicitBrs = brsIdx !== -1 ? parseBoolFlag(rawCols[brsIdx]) : false;
    const explicitEsi = esiIdx !== -1 ? parseBoolFlag(rawCols[esiIdx]) : false;

    let dataBytes: number[] = [];
    if (dColIndexes.length > 0) {
      // Find the last non-empty D column so shorter classic frames in mixed Classic+FD CSVs
      // are NOT zero-padded out to D64.
      let lastNonEmptyIdx = -1;
      for (let k = 0; k < dColIndexes.length; k++) {
        const val = rawCols[dColIndexes[k]]?.trim();
        if (val !== undefined && val !== '') {
          lastNonEmptyIdx = k;
        }
      }

      const targetCount = declaredLen !== undefined
        ? Math.min(dColIndexes.length, declaredLen)
        : lastNonEmptyIdx + 1;

      for (let k = 0; k < targetCount; k++) {
        const val = rawCols[dColIndexes[k]]?.trim();
        if (!val) {
          dataBytes.push(0);
        } else {
          const parsedHex = parseInt(val.replace(/^0x/i, ''), 16);
          dataBytes.push(isNaN(parsedHex) ? (parseInt(val, 10) || 0) : parsedHex & 0xFF);
        }
      }
    } else if (dataIdx !== -1 && rawCols[dataIdx]) {
      dataBytes = parseHexBytes(rawCols[dataIdx]);
    } else {
      const remainingCols = rawCols.slice(Math.max(idIdx, tsIdx) + 1);
      if (remainingCols.length > 0) {
        dataBytes = remainingCols.map(c => parseInt(c.trim(), 16)).filter(b => !isNaN(b));
      }
    }

    const dlc = declaredLen !== undefined ? declaredLen : dataBytes.length;
    const isFd = explicitFd || dataBytes.length > 8 || dlc > 8;

    frames.push({
      id,
      timestamp,
      bus,
      direction,
      name,
      dlc: dataBytes.length,
      rawDlc: lengthToDlc(dataBytes.length),
      isFd,
      brs: explicitBrs,
      esi: explicitEsi,
      data: dataBytes
    });
  }

  return frames;
}

/**
 * Splits a CSV line taking quotes into account.
 */
function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let inQuotes = false;
  let cur = '';

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

/**
 * Parses generic hex byte strings like "01 02 03", "0102030405", "0x01 0x02"
 */
function parseHexBytes(str: string): number[] {
  const cleaned = str.trim().replace(/^["']|["']$/g, '');
  if (!cleaned) return [];

  // Space separated hex bytes (ignore trailing non-hex metadata tokens if any)
  if (cleaned.includes(' ')) {
    const bytes: number[] = [];
    for (const part of cleaned.split(/\s+/)) {
      const stripped = part.replace(/^0x/i, '');
      if (/^[0-9a-fA-F]{1,2}$/.test(stripped)) {
        bytes.push(parseInt(stripped, 16));
      } else {
        // Stop once trailing metadata (e.g. Vector ASC timing fields) starts
        break;
      }
    }
    return bytes;
  }

  // Comma separated
  if (cleaned.includes(',')) {
    return cleaned
      .split(',')
      .map(p => parseInt(p.trim().replace(/^0x/i, ''), 16))
      .filter(n => !isNaN(n));
  }

  // Contiguous hex string like "DEADBEEF0102"
  if (/^[0-9a-fA-F]+$/.test(cleaned) && cleaned.length % 2 === 0) {
    const bytes: number[] = [];
    for (let i = 0; i < cleaned.length; i += 2) {
      bytes.push(parseInt(cleaned.slice(i, i + 2), 16));
    }
    return bytes;
  }

  return [];
}

/**
 * Parses candump (Classic `#` & CAN FD `##<flags>`), PCAN TRC (v1.x & v2.x FD/FB/FE/BI),
 * Vector ASC (Classic & CANFD), CRTD, and CarBus Analyzer logs line by line.
 */
export function parseLogLines(content: string): Partial<CANFrame>[] {
  const lines = content.split(/\r?\n/);
  const frames: Partial<CANFrame>[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (
      !line ||
      line.startsWith(';') ||
      line.startsWith('#') ||
      line.startsWith('//') ||
      line.startsWith('date') ||
      line.startsWith('base') ||
      line.startsWith('Begin Triggerblock') ||
      line.startsWith('End TriggerBlock')
    ) {
      continue;
    }

    // Pattern 1A: candump CAN FD format with ##<flags> delimiter
    // e.g. "(1614774321.123456) can0 123##10102030405060708090A0B0C"
    // SocketCAN candump flags nibble: bit 0 (0x1) = BRS, bit 1 (0x2) = ESI
    const candumpFdMatch = line.match(/\(?([0-9.]+)\)?\s+([a-zA-Z0-9_]+)\s+([0-9a-fA-F]+)##([0-9a-fA-F])([0-9a-fA-F]*)/);
    if (candumpFdMatch) {
      const ts = parseFloat(candumpFdMatch[1]);
      const iface = candumpFdMatch[2];
      const id = '0x' + candumpFdMatch[3].toUpperCase();
      const fdFlags = parseInt(candumpFdMatch[4], 16) || 0;
      const rawHex = candumpFdMatch[5];
      const data: number[] = [];
      for (let i = 0; i + 1 < rawHex.length; i += 2) {
        data.push(parseInt(rawHex.slice(i, i + 2), 16));
      }
      const busMatch = iface.match(/\d+/);
      const bus = busMatch ? parseInt(busMatch[0], 10) : 0;

      frames.push({
        id,
        timestamp: ts,
        bus,
        dlc: data.length,
        rawDlc: lengthToDlc(data.length),
        isFd: true,
        brs: (fdFlags & 0x01) !== 0,
        esi: (fdFlags & 0x02) !== 0,
        data,
        direction: 'RX'
      });
      continue;
    }

    // Pattern 1B: candump classic standard format
    // e.g. "(1614774321.123456) can0 123#0102030405060708"
    const candumpMatch1 = line.match(/\(?([0-9.]+)\)?\s+([a-zA-Z0-9_]+)\s+([0-9a-fA-F]+)#([0-9a-fA-F]*)/);
    if (candumpMatch1) {
      const ts = parseFloat(candumpMatch1[1]);
      const iface = candumpMatch1[2];
      const id = '0x' + candumpMatch1[3].toUpperCase();
      const rawHex = candumpMatch1[4];
      const data: number[] = [];
      for (let i = 0; i + 1 < rawHex.length; i += 2) {
        data.push(parseInt(rawHex.slice(i, i + 2), 16));
      }
      const busMatch = iface.match(/\d+/);
      const bus = busMatch ? parseInt(busMatch[0], 10) : 0;

      frames.push({
        id,
        timestamp: ts,
        bus,
        dlc: data.length,
        rawDlc: lengthToDlc(data.length),
        isFd: data.length > 8,
        data,
        direction: 'RX'
      });
      continue;
    }

    // Pattern 2: candump log with bracket length (classic `[8]` or FD `[[16]]` / `[16]`)
    // e.g. "can0  123   [16]  01 02 03 ..." or "120.450  can0  0x123   [[16]]  01 02 ..."
    const candumpMatch2 = line.match(/(?:([0-9.]+)\s+)?([a-zA-Z0-9_]+)\s+([0-9a-fA-FxX]+)\s+(\[\[?)(\d+)\]\]?\s+(.*)/);
    if (candumpMatch2) {
      const ts = candumpMatch2[1] ? parseFloat(candumpMatch2[1]) : frames.length * 0.01;
      const iface = candumpMatch2[2];
      let id = candumpMatch2[3];
      if (!id.startsWith('0x') && !id.startsWith('0X')) id = '0x' + id;
      const isDoubleBracketFd = candumpMatch2[4] === '[[';
      const dlc = parseInt(candumpMatch2[5], 10);
      const data = parseHexBytes(candumpMatch2[6]);
      const busMatch = iface.match(/\d+/);
      const bus = busMatch ? parseInt(busMatch[0], 10) : 0;
      const isFd = isDoubleBracketFd || dlc > 8 || data.length > 8;

      frames.push({
        id,
        timestamp: ts,
        bus,
        dlc: data.length || dlc,
        rawDlc: lengthToDlc(data.length || dlc),
        isFd,
        data,
        direction: 'RX'
      });
      continue;
    }

    // Pattern 3A: Vector ASC CANFD format
    // Formats:
    //   "<ts> CANFD <ch> <dir> <id> [name] <brs> <esi> <dlcHex> <dataLen> <bytes...>"
    //   "<ts> CANFD <ch> <dir> <id> <brs> <esi> <dlcHex> <dataLen> <bytes...>"
    const ascFdMatch = line.match(
      /^([0-9.]+)\s+CANFD\s+(\d+)\s+(Rx|Tx|RX|TX)\s+([0-9a-fA-FxX]+)(?:\s+([A-Za-z_][A-Za-z0-9_]*))?\s+([01])\s+([01])\s+([0-9a-fA-F]+)\s+(\d+)\s+(.*)/i
    );
    if (ascFdMatch) {
      const ts = parseFloat(ascFdMatch[1]);
      const bus = Math.max(0, parseInt(ascFdMatch[2], 10) - 1);
      const dir = ascFdMatch[3].toUpperCase().includes('TX') ? 'TX' : 'RX';
      const cleanId = ascFdMatch[4].replace(/[xX]$/i, ''); // strip trailing 'x' extended marker in Vector ASC
      const id = cleanId.startsWith('0x') || cleanId.startsWith('0X') ? cleanId : '0x' + cleanId.toUpperCase();
      const name = ascFdMatch[5] || undefined;
      const brs = ascFdMatch[6] === '1';
      const esi = ascFdMatch[7] === '1';
      const rawDlc = parseInt(ascFdMatch[8], 16);
      const expectedLen = parseInt(ascFdMatch[9], 10) || dlcToLength(rawDlc, true);
      const parsedBytes = parseHexBytes(ascFdMatch[10]).slice(0, expectedLen);

      frames.push({
        id,
        name,
        timestamp: ts,
        bus,
        dlc: parsedBytes.length,
        rawDlc: Number.isFinite(rawDlc) ? rawDlc : lengthToDlc(parsedBytes.length),
        isFd: true,
        brs,
        esi,
        data: parsedBytes,
        direction: dir
      });
      continue;
    }

    // Pattern 3B: PCAN Trace (.trc v2.x) with FD / FB / FE / BI / DT types
    // v2.0/v2.1 formats:
    //   "   1  120.450  FB  1  0201  Rx  -  16  01 02 ..."
    //   "   1) 120.450  FB  0201  Rx  16  01 02 ..."
    //   "   1  120.450  FD  1  0201  Rx  16  01 02 ..."
    // Types: DT (classic), FD (CAN FD), FB (CAN FD + BRS), FE (CAN FD + ESI), BI (CAN FD + BRS + ESI)
    const pcanV2Match = line.match(
      /^\d+\)?\s+([0-9.]+)\s+(DT|FD|FB|FE|BI)\s+(?:(\d+)\s+)?([0-9a-fA-F]+)\s+(Rx|Tx|RX|TX)\s+(?:-\s+)?(\d+)\s+(.*)/i
    );
    if (pcanV2Match) {
      const ts = parseFloat(pcanV2Match[1]) / 1000; // ms to seconds
      const frameType = pcanV2Match[2].toUpperCase();
      const bus = pcanV2Match[3] ? Math.max(0, parseInt(pcanV2Match[3], 10) - 1) : 0;
      const id = '0x' + pcanV2Match[4].toUpperCase();
      const dir = pcanV2Match[5].toUpperCase().includes('TX') ? 'TX' : 'RX';
      const lenOrDlc = parseInt(pcanV2Match[6], 10);
      const isFd = frameType !== 'DT' || lenOrDlc > 8;
      const brs = frameType === 'FB' || frameType === 'BI';
      const esi = frameType === 'FE' || frameType === 'BI';
      const data = parseHexBytes(pcanV2Match[7]);

      frames.push({
        id,
        timestamp: ts,
        bus,
        dlc: data.length,
        rawDlc: lengthToDlc(data.length),
        isFd,
        brs,
        esi,
        data,
        direction: dir
      });
      continue;
    }

    // Pattern 3C: PCAN Trace (.trc v1.x classic)
    // e.g. "   1)       120.450  Rx  0201  8  01 02 03 04 05 06 07 08"
    const pcanMatch = line.match(/^\d+\)\s+([0-9.]+)\s+(Rx|Tx|RX|TX)\s+([0-9a-fA-F]+)\s+(\d+)\s+(.*)/i);
    if (pcanMatch) {
      const ts = parseFloat(pcanMatch[1]) / 1000; // ms to seconds
      const dir = pcanMatch[2].toUpperCase().includes('TX') ? 'TX' : 'RX';
      const id = '0x' + pcanMatch[3].toUpperCase();
      const dlc = parseInt(pcanMatch[4], 10);
      const data = parseHexBytes(pcanMatch[5]);

      frames.push({
        id,
        timestamp: ts,
        bus: 0,
        dlc: data.length || dlc,
        rawDlc: lengthToDlc(data.length || dlc),
        isFd: data.length > 8,
        data,
        direction: dir
      });
      continue;
    }

    // Pattern 4: Vector ASC Classic format
    // e.g. "   0.123456 1  201             Rx   d 8 01 02 03 04 05 06 07 08"
    const ascMatch = line.match(/^([0-9.]+)\s+(\d+)\s+([0-9a-fA-FxX]+)\s+(Rx|Tx|RX|TX)\s+d\s+(\d+)\s+(.*)/i);
    if (ascMatch) {
      const ts = parseFloat(ascMatch[1]);
      const bus = parseInt(ascMatch[2], 10) - 1;
      const cleanId = ascMatch[3].replace(/[xX]$/i, '');
      const id = cleanId.startsWith('0x') || cleanId.startsWith('0X') ? cleanId : '0x' + cleanId.toUpperCase();
      const dir = ascMatch[4].toUpperCase().includes('TX') ? 'TX' : 'RX';
      const dlc = parseInt(ascMatch[5], 10);
      const data = parseHexBytes(ascMatch[6]);

      frames.push({
        id,
        timestamp: ts,
        bus: Math.max(0, bus),
        dlc: data.length || dlc,
        rawDlc: lengthToDlc(data.length || dlc),
        isFd: data.length > 8,
        data,
        direction: dir
      });
      continue;
    }

    // Pattern 5: CRTD Log format (e.g. "166.064000 R11 0000021A FE 36 12 FE 69 05 07 AD")
    const crtdMatch = line.match(/^([0-9.]+)\s+(?:R11|R29|T11|T29|[A-Za-z0-9_]+)\s+([0-9a-fA-F]+)\s+(.*)/i);
    if (crtdMatch) {
      const ts = parseFloat(crtdMatch[1]);
      let id = crtdMatch[2];
      if (!id.startsWith('0x') && !id.startsWith('0X')) id = '0x' + id.replace(/^0+/, '') || '0x0';
      const data = parseHexBytes(crtdMatch[3]);
      frames.push({
        id,
        timestamp: ts,
        bus: 0,
        dlc: data.length,
        rawDlc: lengthToDlc(data.length),
        isFd: data.length > 8,
        data,
        direction: line.includes('T11') || line.includes('T29') ? 'TX' : 'RX'
      });
      continue;
    }

    // Pattern 6: CARBUS Analyzer tab-separated format (e.g. "46,016\t1\t0004\t45A\t8\t5A 04 00...")
    const carbusMatch = line.match(/^([0-9]+)[,.]([0-9]+)\s+(\d+)\s+([0-9a-fA-F]+)\s+([0-9a-fA-F]+)\s+(\d+)\s+(.*)/);
    if (carbusMatch) {
      const ts = parseFloat(`${carbusMatch[1]}.${carbusMatch[2]}`);
      const id = '0x' + carbusMatch[5].toUpperCase();
      const data = parseHexBytes(carbusMatch[7]);
      frames.push({
        id,
        timestamp: ts,
        bus: 0,
        dlc: data.length,
        rawDlc: lengthToDlc(data.length),
        isFd: data.length > 8,
        data,
        direction: 'RX'
      });
      continue;
    }
  }

  return frames;
}
