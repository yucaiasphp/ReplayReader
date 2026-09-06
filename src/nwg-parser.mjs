import zlib from "node:zlib";
import { countApmActions, parseActionBlock } from "./w3g-actions.mjs";

const W3G_MAGIC = Buffer.from("Warcraft III recorded game\x1a\x00", "latin1");

function readVarint(buf, pos, end) {
  let value = 0n;
  let shift = 0n;
  let p = pos;
  while (p < end && shift < 70n) {
    const byte = buf[p++];
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return [value, p];
    shift += 7n;
  }
  return null;
}

function parseMessage(buf, start, end, depth = 0, maxDepth = 2) {
  const fields = [];
  let pos = start;
  let guard = 0;

  while (pos < end && guard < 10000) {
    const tag = readVarint(buf, pos, end);
    if (!tag) break;
    pos = tag[1];
    const t = Number(tag[0]);
    const field = t >>> 3;
    const wire = t & 7;
    if (field <= 0) break;
    guard++;

    if (wire === 0) {
      const v = readVarint(buf, pos, end);
      if (!v) break;
      fields.push({ field, wire, value: v[0].toString() });
      pos = v[1];
      continue;
    }

    if (wire === 1) {
      if (pos + 8 > end) break;
      fields.push({ field, wire, value: buf.subarray(pos, pos + 8).toString("hex") });
      pos += 8;
      continue;
    }

    if (wire === 5) {
      if (pos + 4 > end) break;
      fields.push({ field, wire, value: buf.subarray(pos, pos + 4).toString("hex") });
      pos += 4;
      continue;
    }

    if (wire === 2) {
      const lenInfo = readVarint(buf, pos, end);
      if (!lenInfo) break;
      const len = Number(lenInfo[0]);
      pos = lenInfo[1];
      if (pos + len > end) break;

      const sub = buf.subarray(pos, pos + len);
      const text = sub.toString("utf8").replace(/\0+$/g, "");
      const item = { field, wire, len };
      if (/[A-Za-z0-9#_\\.\-\u4e00-\u9fff]{2,}/u.test(text)) item.text = text;
      if (depth < maxDepth) item.sub = parseMessage(sub, 0, sub.length, depth + 1, maxDepth);
      fields.push(item);
      pos += len;
      continue;
    }

    break;
  }

  return fields;
}

function findZlibOffset(buf) {
  const candidates = [
    buf.indexOf(Buffer.from([0x78, 0x9c]), 64),
    buf.indexOf(Buffer.from([0x78, 0xda]), 64),
    buf.indexOf(Buffer.from([0x78, 0x01]), 64),
  ].filter((v) => v >= 0);
  return candidates.length ? Math.min(...candidates) : -1;
}

function findW3gOffset(buf) {
  const exact = buf.indexOf(W3G_MAGIC);
  if (exact >= 0) return exact;
  return buf.indexOf(Buffer.from("Warcraft III recorded game", "ascii"));
}

function reverseAscii(text) {
  return [...text].reverse().join("");
}

function readCString(buf, pos, end = buf.length) {
  let p = pos;
  while (p < end && buf[p] !== 0) p++;
  return {
    text: buf.subarray(pos, p).toString("utf8"),
    next: p < end ? p + 1 : p,
  };
}

function parseW3gHeader(buf, w3gOffset = findW3gOffset(buf)) {
  if (w3gOffset < 0) throw new Error("No embedded W3G replay found");
  if (w3gOffset + 68 > buf.length) throw new Error("Embedded W3G header is truncated");

  const gameIdRaw = buf.subarray(w3gOffset + 48, w3gOffset + 52).toString("ascii");
  return {
    offset: w3gOffset,
    magic: buf.subarray(w3gOffset, w3gOffset + 28).toString("latin1"),
    headerSize: buf.readUInt32LE(w3gOffset + 28),
    compressedSize: buf.readUInt32LE(w3gOffset + 32),
    headerVersion: buf.readUInt32LE(w3gOffset + 36),
    decompressedSize: buf.readUInt32LE(w3gOffset + 40),
    blockCount: buf.readUInt32LE(w3gOffset + 44),
    gameIdRaw,
    gameId: reverseAscii(gameIdRaw),
    version: buf.readUInt32LE(w3gOffset + 52),
    build: buf.readUInt16LE(w3gOffset + 56),
    flags: buf.readUInt16LE(w3gOffset + 58),
    durationMs: buf.readUInt32LE(w3gOffset + 60),
    checksum: buf.readUInt32LE(w3gOffset + 64),
  };
}

function inflateW3gBlocks(buf, w3gOffset = findW3gOffset(buf)) {
  const header = parseW3gHeader(buf, w3gOffset);
  if (header.headerSize < 68) throw new Error(`Unsupported W3G header size: ${header.headerSize}`);

  let pos = w3gOffset + header.headerSize;
  const chunks = [];
  const blocks = [];

  for (let index = 0; index < header.blockCount; index++) {
    if (pos + 8 > buf.length) throw new Error(`W3G block ${index} header is truncated`);

    const compressedSize = buf.readUInt16LE(pos);
    const decompressedSize = buf.readUInt16LE(pos + 2);
    const checksum = buf.readUInt32LE(pos + 4);
    const dataStart = pos + 8;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) throw new Error(`W3G block ${index} data is truncated`);

    const inflated = zlib.inflateSync(buf.subarray(dataStart, dataEnd), {
      finishFlush: zlib.constants.Z_SYNC_FLUSH,
    });

    chunks.push(inflated);
    blocks.push({
      index,
      offset: pos,
      compressedSize,
      decompressedSize,
      inflatedSize: inflated.length,
      checksum,
    });

    pos = dataEnd;
  }

  const inflated = Buffer.concat(chunks);
  return {
    header,
    blocks,
    compressedEnd: pos,
    inflatedSize: inflated.length,
    stream: inflated.subarray(0, header.decompressedSize),
  };
}

function collectTexts(nodes, out = []) {
  for (const node of nodes ?? []) {
    if (typeof node.text === "string" && node.text) out.push(node.text);
    if (node.sub) collectTexts(node.sub, out);
  }
  return out;
}

function extractRoster(gameInfo) {
  const slots = gameInfo?.sub?.filter((f) => f.field === 4 && f.wire === 2) ?? [];

  return slots.map((slot) => {
    const detail = slot.sub?.find((f) => f.field === 3 && f.wire === 2);
    const slotIndex = slot.sub?.find((f) => f.field === 1 && f.wire === 0)?.value ?? "";
    const group = slot.sub?.find((f) => f.field === 2 && f.wire === 0)?.value ?? "";
    const side = slot.sub?.find((f) => f.field === 7 && f.wire === 0)?.value ?? "";
    const colorCode = slot.sub?.find((f) => f.field === 8 && f.wire === 0)?.value ?? "";
    const accountId = detail?.sub?.find((f) => f.field === 1 && f.wire === 0)?.value ?? "";
    const playerName =
      detail?.sub?.find((f) => f.field === 2 && f.wire === 2)?.text ??
      detail?.sub?.find((f) => f.field === 25 && f.wire === 2)?.text ??
      "";
    const rating = detail?.sub?.find((f) => f.field === 43 && f.wire === 0)?.value ?? "";
    const active = detail?.sub?.find((f) => f.field === 44 && f.wire === 0)?.value ?? "";
    const tier = detail?.sub?.find((f) => f.field === 48 && f.wire === 0)?.value ?? "";

    return {
      slotIndex,
      group,
      side,
      colorCode,
      accountId,
      playerName,
      rating,
      active,
      tier,
    };
  });
}

function addCount(counts, key, value = 1) {
  counts[key] = (counts[key] ?? 0) + value;
}

function hexId(value) {
  return `0x${value.toString(16).padStart(2, "0")}`;
}

function parseGameStartRecord(data, pos) {
  if (pos + 5 > data.length) return null;

  const unknown = data.readUInt32LE(pos);
  pos += 4;
  const hostId = data[pos++];
  const name = readCString(data, pos);
  pos = name.next;
  if (pos >= data.length) {
    return { host: { playerId: hostId, name: name.text }, gameName: "", playerCount: 0, gameType: 0, languageId: 0, next: pos };
  }

  const extraSize = data[pos++];
  pos = Math.min(data.length, pos + extraSize);
  const gameName = readCString(data, pos);
  pos = gameName.next;
  // Spec: null byte, then encoded map/settings, then playerCount/gameType/languageId.
  // Encoded bytes and LanguageID may contain 0x16, so never scan for player records here.
  if (pos < data.length && data[pos] === 0) pos++;
  const encoded = readCString(data, pos);
  pos = encoded.next;
  if (pos + 12 > data.length) {
    return { host: { playerId: hostId, name: name.text }, gameName: gameName.text, playerCount: 0, gameType: 0, languageId: 0, next: pos };
  }

  const playerCount = data.readUInt32LE(pos);
  const gameType = data.readUInt32LE(pos + 4);
  const languageId = data.readUInt32LE(pos + 8);
  pos += 12;
  return {
    unknown,
    host: { playerId: hostId, name: name.text },
    gameName: gameName.text,
    playerCount,
    gameType,
    languageId,
    next: pos,
  };
}

function parseW3gRecordStream(data, options = {}) {
  const records = [];
  const includeRecords = options.includeRecords === true;
  const collectTimeslots = options.collectTimeslots === true;
  const collectActionBlocks = options.collectActionBlocks === true;
  const collectClickSamples = options.collectClickSamples === true;
  const chatLimit = options.chatLimit ?? 50;
  const idCounts = {};
  const actionOpCounts = {};
  const actionBytesByPlayer = {};
  const actionBlocksByPlayer = {};
  const commandCountByPlayer = {};
  const lastActionMsByPlayer = {};
  const clickSamples = [];
  const players = [];
  const chats = [];
  const leaves = [];
  const timeslots = [];
  const slots = [];
  let totalChatCount = 0;
  let host = null;
  let elapsedMs = 0;
  let totalActions = 0;
  let totalActionBytes = 0;
  let pos = 0;

  function pushRecord(type, start, end, extra = {}) {
    const typeId = hexId(type);
    addCount(idCounts, typeId);
    if (includeRecords) records.push({ type: typeId, start, end, len: end - start, ...extra });
    pos = end;
  }

  while (pos < data.length) {
    const start = pos;
    const type = data[pos++];
    if (type === undefined) break;
    if (type === 0x00 && data.subarray(pos, Math.min(pos + 64, data.length)).every((byte) => byte === 0)) break;

    if (type === 0x10) {
      const gameStart = parseGameStartRecord(data, pos);
      if (!gameStart) break;
      host = gameStart.host;
      pushRecord(type, start, gameStart.next, {
        kind: "gameInfo",
        host,
        gameName: gameStart.gameName,
        playerCount: gameStart.playerCount,
        gameType: gameStart.gameType,
        languageId: gameStart.languageId,
      });
      continue;
    }

    if (type === 0x16) {
      const playerId = data[pos++];
      const name = readCString(data, pos);
      pos = name.next;
      const tail = data.subarray(pos, Math.min(pos + 6, data.length));
      pos += 6;
      const player = { playerId, name: name.text };
      players.push(player);
      pushRecord(type, start, pos, {
        kind: "playerInfo",
        playerId,
        playerName: name.text,
        tail: tail.toString("hex"),
      });
      continue;
    }

    if (type === 0x19) {
      const payloadLength = data.readUInt16LE(pos);
      pos += 2;
      const payloadStart = pos;
      const payloadEnd = pos + payloadLength;
      const slotCount = data[payloadStart] ?? 0;
      const parsedSlots = [];
      let cursor = payloadStart + 1;
      for (let i = 0; i < slotCount && cursor + 9 <= payloadEnd; i++) {
        parsedSlots.push({
          slotIndex: i,
          playerId: data[cursor],
          mapDownload: data[cursor + 1],
          slotStatus: data[cursor + 2],
          computer: data[cursor + 3],
          team: data[cursor + 4],
          color: data[cursor + 5],
          race: data[cursor + 6],
          aiStrength: data[cursor + 7],
          handicap: data[cursor + 8],
        });
        cursor += 9;
      }
      slots.length = 0;
      slots.push(...parsedSlots);
      pos = payloadEnd;
      pushRecord(type, start, pos, {
        kind: "slotInfo",
        payloadLength,
        slotCount,
        slots: parsedSlots,
      });
      continue;
    }

    if (type === 0x1a || type === 0x1b || type === 0x1c) {
      const value = data.readUInt32LE(pos);
      pos += 4;
      pushRecord(type, start, pos, { value });
      continue;
    }

    if (type === 0x1f) {
      const payloadLength = data.readUInt16LE(pos);
      pos += 2;
      const payloadEnd = pos + payloadLength;
      const timeIncrement = payloadLength >= 2 ? data.readUInt16LE(pos) : 0;
      pos += Math.min(2, payloadLength);
      elapsedMs += timeIncrement;

      let actions = 0;
      let actionBytes = 0;
      const actionsByPlayer = {};
      const actionBlocks = collectActionBlocks ? [] : null;
      while (pos + 3 <= payloadEnd) {
        const playerId = data[pos++];
        const length = data.readUInt16LE(pos);
        pos += 2;
        if (pos + length > payloadEnd) {
          pos = payloadEnd;
          break;
        }

        const actionData = data.subarray(pos, pos + length);
        const parsedActions = parseActionBlock(actionData);
        const commandCount = countApmActions(parsedActions);
        actions += commandCount;
        actionBytes += length;
        if (collectActionBlocks) {
          actionBlocks.push({
            playerId,
            hex: actionData.toString("hex"),
            commands: parsedActions,
          });
        }
        addCount(actionBlocksByPlayer, String(playerId));
        addCount(actionBytesByPlayer, String(playerId), length);
        addCount(commandCountByPlayer, String(playerId), commandCount);
        addCount(actionsByPlayer, String(playerId), commandCount);
        if (commandCount > 0) lastActionMsByPlayer[String(playerId)] = elapsedMs;
        for (const command of parsedActions) {
          addCount(actionOpCounts, hexId(command.id));
          if (collectClickSamples && (command.id === 0x11 || command.id === 0x12) && Number.isFinite(command.x) && Number.isFinite(command.y)) {
            clickSamples.push({ timeMs: elapsedMs, playerId, x: command.x, y: command.y });
          }
        }
        pos += length;
      }

      totalActions += actions;
      totalActionBytes += actionBytes;
      if (collectTimeslots) {
        timeslots.push({
          timeMs: elapsedMs,
          timeIncrement,
          actions,
          actionBytes,
          actionsByPlayer,
          ...(collectActionBlocks ? { actionBlocks } : {}),
        });
      }
      pushRecord(type, start, payloadEnd, {
        kind: "timeSlot",
        payloadLength,
        timeIncrement,
        actions,
        actionBytes,
      });
      continue;
    }

    if (type === 0x20) {
      const playerId = data[pos++];
      const payloadLength = data.readUInt16LE(pos);
      pos += 2;
      const payload = data.subarray(pos, pos + payloadLength);
      pos += payloadLength;

      const targetMask = payload[0] ?? null;
      const mode = payload.length >= 5 ? payload.readUInt32LE(1) : null;
      const text = payload.subarray(Math.min(5, payload.length)).toString("utf8").replace(/\0+$/g, "");
      const chat = { timeMs: elapsedMs, playerId, targetMask, mode, text };
      totalChatCount++;
      if (chats.length < chatLimit) chats.push(chat);
      pushRecord(type, start, pos, { kind: "chat", playerId, payloadLength, text });
      continue;
    }

    if (type === 0x22) {
      const payloadLength = data[pos++];
      pos += payloadLength;
      pushRecord(type, start, pos, { kind: "checksum", payloadLength });
      continue;
    }

    if (type === 0x17) {
      const reason = data.readUInt32LE(pos);
      const playerId = data[pos + 4];
      const result = data.readUInt32LE(pos + 5);
      const unknown = data.readUInt32LE(pos + 9);
      pos += 13;
      const leave = { timeMs: elapsedMs, playerId, reason, result, unknown };
      leaves.push(leave);
      pushRecord(type, start, pos, { kind: "leave", ...leave });
      continue;
    }

    if (type === 0x23) {
      const payloadLength = data[pos++];
      pos += payloadLength;
      pushRecord(type, start, pos, { payloadLength });
      continue;
    }

    const unknown = {
      type: hexId(type),
      offset: start,
      nextBytes: data.subarray(start, Math.min(start + 32, data.length)).toString("hex"),
    };
    return {
      recordCount: includeRecords ? records.length : Object.values(idCounts).reduce((sum, count) => sum + count, 0),
      idCounts,
      host,
      players,
      slots,
      elapsedMs,
      totalActions,
      totalActionBytes,
      actionBlocksByPlayer,
      commandCountByPlayer,
      actionBytesByPlayer,
      lastActionMsByPlayer,
      clickSamples,
      actionOpCounts,
      chatCount: totalChatCount,
      chats,
      leaves,
      timeslots,
      unknown,
      ...(includeRecords ? { records } : {}),
    };
  }

  return {
    recordCount: includeRecords ? records.length : Object.values(idCounts).reduce((sum, count) => sum + count, 0),
    idCounts,
    host,
    players,
    slots,
    elapsedMs,
    totalActions,
    totalActionBytes,
    actionBlocksByPlayer,
    commandCountByPlayer,
    actionBytesByPlayer,
    lastActionMsByPlayer,
    clickSamples,
    actionOpCounts,
    chatCount: totalChatCount,
    chats,
    leaves,
    timeslots,
    unknown: null,
    ...(includeRecords ? { records } : {}),
  };
}

function buildApmSeries(timeslots, playerIds = [], options = {}) {
  const windowMs = options.windowMs ?? 60000;
  const sampleEveryMs = options.sampleEveryMs ?? 10000;
  const durationMs = options.durationMs ?? (timeslots.at(-1)?.timeMs ?? 0);
  const ids = playerIds.length
    ? playerIds.map(String)
    : [...new Set(timeslots.flatMap((slot) => Object.keys(slot.actionsByPlayer ?? {})))];

  const eventsByPlayer = new Map();
  for (const id of ids) eventsByPlayer.set(String(id), []);

  for (const slot of timeslots) {
    for (const [playerId, actions] of Object.entries(slot.actionsByPlayer ?? {})) {
      if (!eventsByPlayer.has(playerId)) eventsByPlayer.set(playerId, []);
      eventsByPlayer.get(playerId).push({ timeMs: slot.timeMs, actions });
    }
  }

  const seriesByPlayer = {};
  for (const [playerId, events] of eventsByPlayer.entries()) {
    const series = [];
    let left = 0;
    let right = 0;
    let rolling = 0;
    for (let sampleMs = sampleEveryMs; sampleMs <= durationMs + sampleEveryMs; sampleMs += sampleEveryMs) {
      const floor = sampleMs - windowMs;
      while (left < events.length && events[left].timeMs <= floor) {
        rolling -= events[left].actions;
        left++;
      }
      while (right < events.length && events[right].timeMs <= sampleMs) {
        rolling += events[right].actions;
        right++;
      }
      series.push({
        timeMs: sampleMs,
        apm: rolling,
      });
    }
    seriesByPlayer[playerId] = series;
  }

  return seriesByPlayer;
}

function summarizeEmbeddedW3g(buf, options = {}) {
  const w3gOffset = findW3gOffset(buf);
  if (w3gOffset < 0) return null;

  const replay = inflateW3gBlocks(buf, w3gOffset);
  const collectTimeslots = options.collectTimeslots ?? options.includeApmSeries === true;
  const records = parseW3gRecordStream(replay.stream, {
    ...options,
    collectTimeslots,
    collectClickSamples: options.collectClickSamples ?? options.includeApmSeries === true,
  });
  const blockSamples = {
    first: replay.blocks.slice(0, 3),
    last: replay.blocks.slice(-3),
  };
  const apmSeriesByPlayer = options.includeApmSeries
    ? buildApmSeries(records.timeslots ?? [], [], {
        durationMs: records.elapsedMs,
        sampleEveryMs: options.sampleEveryMs ?? 10000,
        windowMs: options.windowMs ?? 60000,
      })
    : undefined;

  return {
    offset: w3gOffset,
    header: replay.header,
    compressedEnd: replay.compressedEnd,
    inflatedSize: replay.inflatedSize,
    parsedSize: replay.stream.length,
    blockSamples,
    records,
    ...(apmSeriesByPlayer ? { apmSeriesByPlayer } : {}),
  };
}

function extractPlayerNames(buf) {
  const zoff = findZlibOffset(buf);
  if (zoff < 0) return [];
  let decoded;
  try {
    decoded = zlib.inflateSync(buf.subarray(zoff));
  } catch {
    return [];
  }
  const top = parseMessage(decoded, 0, decoded.length, 0, 3);
  const gameInfo = top.find((f) => f.field === 3 && f.wire === 2);
  const roster = extractRoster(gameInfo);
  const names = new Set(roster.map((row) => row.playerName).filter(Boolean));
  const playerNamePattern = /^[\p{Script=Han}A-Za-z0-9_·\-]{1,20}#\d{3,5}$/u;
  for (const text of collectTexts(top)) {
    const cleaned = text.replace(/["'\s]+$/g, "").trim();
    if (playerNamePattern.test(cleaned)) names.add(cleaned);
  }
  return [...names];
}

function extractReplayInfo(buf) {
  const zoff = findZlibOffset(buf);
  if (zoff < 0) throw new Error("No zlib payload found");

  const header = {
    magic: buf.subarray(0, 4).toString("ascii"),
    version4: buf.readUInt32LE(4),
    version8: buf.readUInt32LE(8),
    version12: buf.readUInt32LE(12),
    version16: buf.readUInt32LE(16),
    version20: buf.readUInt32LE(20),
    version24: buf.readUInt32LE(24),
    version28: buf.readUInt32LE(28),
    version32: buf.readUInt32LE(32),
    zlibOffset: zoff,
    w3gOffset: findW3gOffset(buf),
  };

  const decoded = zlib.inflateSync(buf.subarray(zoff));
  const top = parseMessage(decoded, 0, decoded.length, 0, 3);
  const gameInfo = top.find((f) => f.field === 3 && f.wire === 2);
  const mapInfo = gameInfo?.sub?.find((f) => f.field === 24 && f.wire === 2);
  const meta = mapInfo?.sub ?? [];

  const getText = (field) => meta.find((f) => f.field === field && f.wire === 2)?.text ?? "";
  const getVarint = (field) => meta.find((f) => f.field === field && f.wire === 0)?.value ?? "";
  const roster = extractRoster(gameInfo);

  const texts = collectTexts(top);
  const playerNamePattern = /^[\p{Script=Han}A-Za-z0-9_·\-]{1,20}#\d{3,5}$/u;
  const players = [...new Set(
    [
      ...roster.map((row) => row.playerName).filter(Boolean),
      ...texts
        .map((text) => text.replace(/["'\s]+$/g, "").trim())
        .filter((text) => playerNamePattern.test(text)),
    ]
  )];

  return {
    header,
    mapHash: getText(1),
    mapTitle: getText(2),
    mapPath: getText(4),
    gameVersionPrimary: getText(17),
    gameVersionSecondary: getText(18),
    build: getText(23),
    script: getText(26),
    mapSize: getVarint(5),
    roster,
    players,
    rawTopLevelFields: top,
  };
}

export {
  findW3gOffset,
  extractReplayInfo,
  extractPlayerNames,
  extractRoster,
  findZlibOffset,
  inflateW3gBlocks,
  parseMessage,
  parseW3gHeader,
  parseW3gRecordStream,
  buildApmSeries,
  readVarint,
  summarizeEmbeddedW3g,
};
