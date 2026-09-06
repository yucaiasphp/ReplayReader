function stripHash(name) {
  return String(name ?? "").replace(/#\d+$/u, "").trim();
}

function normalizeName(name) {
  return String(name ?? "")
    .replace(/\s+/g, "")
    .replace(/[·•._]/g, "")
    .toLowerCase();
}

function collectW3gPlayers(records) {
  const map = new Map();
  for (const player of [records?.host, ...(records?.players ?? [])]) {
    if (!player || player.playerId == null) continue;
    map.set(String(player.playerId), {
      playerId: String(player.playerId),
      name: player.name ?? "",
    });
  }
  return map;
}

function matchByName(rosterName, candidates) {
  if (!rosterName || !candidates.length) return null;

  const full = normalizeName(rosterName);
  const stripped = normalizeName(stripHash(rosterName));

  for (const player of candidates) {
    if (normalizeName(player.name) === full) {
      return { player, method: "exact" };
    }
  }

  for (const player of candidates) {
    const w3gName = normalizeName(player.name);
    if (w3gName && (w3gName === stripped || full.startsWith(w3gName) || stripped.startsWith(w3gName))) {
      return { player, method: "prefix" };
    }
  }

  const ranked = [];
  for (const player of candidates) {
    const w3gName = normalizeName(player.name);
    if (!w3gName || w3gName.length < 2) continue;
    if (full.startsWith(w3gName) || stripped.startsWith(w3gName) || w3gName.startsWith(stripped)) {
      ranked.push({ player, method: "prefix", score: w3gName.length });
    }
  }
  ranked.sort((a, b) => b.score - a.score);
  if (ranked[0] && (ranked.length === 1 || ranked[0].score > (ranked[1]?.score ?? 0))) {
    return ranked[0];
  }
  return null;
}

const END_SLACK_MS = 2500;

function playerPresenceMs(playerId, durationMs, leaves = []) {
  const pid = String(playerId);
  const leave = (leaves ?? []).find((row) => String(row.playerId) === pid);
  const leaveTime = Number(leave?.timeMs);
  if (Number.isFinite(leaveTime) && leaveTime > 0) {
    const leftEarly = Number(leave.reason) === 1 || leaveTime < durationMs - END_SLACK_MS;
    if (leftEarly) return Math.min(leaveTime, durationMs);
  }
  return Math.max(1, durationMs);
}

function buildPlayerView({
  playerId,
  roster,
  replayPlayer,
  matchMethod,
  records,
  durationMs,
  heroInfoMap,
  leaves,
}) {
  const pid = String(playerId);
  const totalActions = records?.commandCountByPlayer?.[pid] ?? records?.actionBlocksByPlayer?.[pid] ?? 0;
  const totalBytes = records?.actionBytesByPlayer?.[pid] ?? 0;
  const apmDurationMs = playerPresenceMs(pid, durationMs, leaves);
  const averageApm = Math.round((totalActions * 60000) / Math.max(1, apmDurationMs));
  const accountId = roster?.accountId ? String(roster.accountId) : "";
  const hero = heroInfoMap?.[pid] ?? {
    heroName: "",
    appearTimeMs: null,
    finalLevel: null,
    confidence: 0,
    status: "pending",
    heroes: [],
    candidates: [],
  };

  return {
    playerId: pid,
    displayName: roster?.playerName || replayPlayer?.name || `Player ${pid}`,
    replayName: replayPlayer?.name ?? "",
    rosterName: roster?.playerName ?? "",
    slotIndex: roster?.slotIndex ?? "",
    side: roster?.side ?? "",
    colorCode: roster?.colorCode ?? "",
    accountId,
    matchMethod,
    totalActions,
    totalBytes,
    averageApm,
    apmDurationMs,
    apmSeries: records?.apmSeriesByPlayer?.[pid] ?? [],
    hero,
  };
}

/**
 * Align NWG roster seats with W3G playerIds.
 * Prefer slot records, then name matching. Never zip by array index.
 */
export function alignPlayers({
  roster = [],
  records,
  heroInfoMap = {},
  durationMs = 1,
  leaves = [],
}) {
  const activeRoster = (roster ?? []).filter((row) => String(row.active) === "1");
  const w3gById = collectW3gPlayers(records);
  const usedIds = new Set();
  const slotByIndex = new Map((records?.slots ?? []).map((slot) => [Number(slot.slotIndex), slot]));
  const details = [];

  for (const row of activeRoster) {
    let replayPlayer = null;
    let matchMethod = "unmatched";

    const slot = slotByIndex.get(Number(row.slotIndex));
    if (slot && Number(slot.playerId) > 0) {
      const fromSlot = w3gById.get(String(slot.playerId));
      if (fromSlot) {
        replayPlayer = fromSlot;
        matchMethod = "slot";
      }
    }

    if (!replayPlayer) {
      const unused = [...w3gById.values()].filter((player) => !usedIds.has(player.playerId));
      const nameMatch = matchByName(row.playerName, unused);
      if (nameMatch) {
        replayPlayer = nameMatch.player;
        matchMethod = nameMatch.method;
      }
    }

    if (replayPlayer) usedIds.add(String(replayPlayer.playerId));

    details.push(
      buildPlayerView({
        playerId: replayPlayer?.playerId ?? `slot-${row.slotIndex}`,
        roster: row,
        replayPlayer,
        matchMethod,
        records: { ...records, apmSeriesByPlayer: records?.apmSeriesByPlayer },
        durationMs,
        heroInfoMap,
        leaves,
      })
    );
  }

  for (const player of w3gById.values()) {
    if (usedIds.has(player.playerId)) continue;
    details.push(
      buildPlayerView({
        playerId: player.playerId,
        roster: null,
        replayPlayer: player,
        matchMethod: "w3g-only",
        records: { ...records, apmSeriesByPlayer: records?.apmSeriesByPlayer },
        durationMs,
        heroInfoMap,
        leaves,
      })
    );
  }

  details.sort((a, b) => Number(a.slotIndex || 99) - Number(b.slotIndex || 99));
  return details;
}
