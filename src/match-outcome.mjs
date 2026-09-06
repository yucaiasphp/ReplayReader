const END_SLACK_MS = 2500;
const MIN_LEAVE_GAME_MS = 15000;
const MIN_BASE_GAME_MS = 180000;
const EARLY_FROM_MS = 20000;
const EARLY_TO_MS = 180000;
const LATE_WINDOW_MS = 90000;
const SIDE_MARGIN = 0.22;
const MIN_HOME_SPAN = 400;
const IDLE_BEFORE_END_MS = 20000;

export function teamOfPlayer(player) {
  const side = String(player?.side ?? "");
  if (side === "0") return "light";
  if (side === "1") return "dark";
  const slot = Number(player?.slotIndex);
  if (Number.isFinite(slot)) return slot <= 5 ? "light" : "dark";
  return "unknown";
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function result(winner, loser, reason) {
  return { winner, loser, reason };
}

function unknown(reason = "unknown") {
  return result(null, null, reason);
}

function playerQuitTime(player, leaves, durationMs, lastActionMsByPlayer) {
  const pid = String(player.playerId);
  const leave = (leaves ?? []).find((row) => String(row.playerId) === pid);
  if (leave) {
    if (Number(leave.reason) === 1) return leave.timeMs;
    if (leave.timeMs < durationMs - END_SLACK_MS) return leave.timeMs;
    return null;
  }
  const lastAct = lastActionMsByPlayer?.[pid];
  if (Number.isFinite(lastAct) && lastAct < durationMs - IDLE_BEFORE_END_MS) return lastAct;
  return null;
}

function inferByLeaves({ light, dark, leaves, durationMs, lastActionMsByPlayer }) {
  const lightQuits = light.map((player) => playerQuitTime(player, leaves, durationMs, lastActionMsByPlayer));
  const darkQuits = dark.map((player) => playerQuitTime(player, leaves, durationMs, lastActionMsByPlayer));
  const lightAllOut = light.length > 0 && lightQuits.every((time) => time != null);
  const darkAllOut = dark.length > 0 && darkQuits.every((time) => time != null);

  if (lightAllOut && !darkAllOut) return result("dark", "light", "leave");
  if (darkAllOut && !lightAllOut) return result("light", "dark", "leave");
  if (lightAllOut && darkAllOut) {
    const lightDone = Math.max(...lightQuits);
    const darkDone = Math.max(...darkQuits);
    if (lightDone < darkDone - END_SLACK_MS) return result("dark", "light", "leave");
    if (darkDone < lightDone - END_SLACK_MS) return result("light", "dark", "leave");
  }
  return null;
}

function inferByBase({ players, durationMs, clickSamples }) {
  if (durationMs < MIN_BASE_GAME_MS) return null;
  const pidTeam = Object.fromEntries(players.map((player) => [String(player.playerId), teamOfPlayer(player)]));
  const earlyTo = Math.min(EARLY_TO_MS, durationMs * 0.4);
  const early = (clickSamples ?? []).filter((sample) => sample.timeMs >= EARLY_FROM_MS && sample.timeMs <= earlyTo);
  const lateFrom = Math.max(0, durationMs - LATE_WINDOW_MS);
  const late = (clickSamples ?? []).filter((sample) => sample.timeMs >= lateFrom);

  const xsFor = (team, samples) =>
    samples
      .filter((sample) => pidTeam[String(sample.playerId)] === team)
      .map((sample) => sample.x)
      .filter((value) => Number.isFinite(value));

  const lightX = median(xsFor("light", early));
  const darkX = median(xsFor("dark", early));
  const lateX = median(late.map((sample) => sample.x).filter((value) => Number.isFinite(value)));
  if (lightX == null || darkX == null || lateX == null) return null;

  const span = darkX - lightX;
  if (Math.abs(span) < MIN_HOME_SPAN) return null;
  const offset = lateX - (lightX + darkX) / 2;
  if (Math.abs(offset) < Math.abs(span) * SIDE_MARGIN) return null;

  const lightIsWest = span > 0;
  const lateOnLightSide = lightIsWest ? offset < 0 : offset > 0;
  return lateOnLightSide ? result("dark", "light", "base") : result("light", "dark", "base");
}

/**
 * Chenghai 3C: a team loses if all of its players leave first,
 * or if the late-game fight is on its half of the map (base being razed).
 */
export function inferMatchOutcome({
  players = [],
  leaves = [],
  durationMs = 0,
  lastActionMsByPlayer = {},
  clickSamples = [],
} = {}) {
  const light = players.filter((player) => teamOfPlayer(player) === "light");
  const dark = players.filter((player) => teamOfPlayer(player) === "dark");
  if (!light.length || !dark.length) return unknown();
  if (!Number.isFinite(durationMs) || durationMs < MIN_LEAVE_GAME_MS) return unknown("too-short");

  const byLeave = inferByLeaves({ light, dark, leaves, durationMs, lastActionMsByPlayer });
  if (byLeave) return byLeave;

  const byBase = inferByBase({ players, durationMs, clickSamples });
  if (byBase) return byBase;

  return unknown();
}
