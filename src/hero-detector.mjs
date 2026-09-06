import { findW3gOffset, inflateW3gBlocks, parseW3gRecordStream } from "./nwg-parser.mjs";
import { parseActionBlock } from "./w3g-actions.mjs";
import { getHeroInfo, resolveAbilityHeroId, resolveUnitHeroId } from "./chenghai-heroes.mjs";

function collectHeroEvents(timeslots) {
  const byPlayer = {};
  for (const slot of timeslots ?? []) {
    for (const block of slot.actionBlocks ?? []) {
      const pid = String(block.playerId);
      if (!byPlayer[pid]) byPlayer[pid] = { abilities: [], units: [] };
      const commands = block.commands ?? parseActionBlock(Buffer.from(block.hex, "hex"));
      for (const command of commands) {
        if (!command.itemId) continue;
        const event = { itemId: command.itemId, timeMs: slot.timeMs };
        if (command.id === 0x19) byPlayer[pid].units.push(event);
        else byPlayer[pid].abilities.push(event);
      }
    }
  }
  return byPlayer;
}

function accumulateHeroes(events, resolve, side) {
  const heroes = new Map();
  for (const event of events) {
    const heroId = resolve(event.itemId, side);
    if (!heroId) continue;
    const info = getHeroInfo(heroId);
    if (!info) continue;
    const current = heroes.get(heroId);
    if (!current) {
      heroes.set(heroId, {
        id: heroId,
        rawcode: heroId,
        name: info.name,
        abbr: info.abbr,
        shortName: info.abbr,
        icon: info.icon,
        appearTimeMs: event.timeMs,
        count: 1,
        mapped: true,
      });
    } else {
      current.count += 1;
    }
  }
  return heroes;
}

function heroRecord(heroId, appearTimeMs, count, extra = {}) {
  const info = getHeroInfo(heroId);
  if (!info) return null;
  return {
    id: heroId,
    rawcode: heroId,
    name: info.name,
    abbr: info.abbr,
    shortName: info.abbr,
    icon: info.icon,
    appearTimeMs,
    count,
    mapped: true,
    ...extra,
  };
}

function pickHeroes(unitHeroes, abilityHeroes) {
  const unitList = [...unitHeroes.values()].sort((a, b) => b.count - a.count);
  const primary = unitList[0];
  // Hotkey players in short games often emit only a handful of 0x19
  // subgroup selects. Two own-hero selects is enough to beat random
  // clicks on shops/creeps; do not throw that evidence away and fall
  // through to abilities.
  if (primary && primary.count >= 2) {
    const heroes = [];
    for (const hero of unitList) {
      if (hero.id === primary.id) {
        heroes.push(hero);
        continue;
      }
      // Later heroes (2nd/3rd) are selected far less than the first.
      // Require skill usage plus some own-unit selects so clicking
      // someone else's hero does not count as ownership.
      const ability = abilityHeroes.get(hero.id);
      if (ability && ability.count >= 8 && hero.count >= 5) {
        heroes.push(hero);
      }
    }
    return heroes.sort((a, b) => a.appearTimeMs - b.appearTimeMs);
  }
  return [...abilityHeroes.values()]
    .filter((hero) => hero.count >= 2)
    .sort((a, b) => a.appearTimeMs - b.appearTimeMs);
}

function clickTotal(rec) {
  let total = 0;
  for (const count of rec.clicksByPid.values()) total += count;
  return total;
}

/**
 * AFK / no-action pickers never emit their own 0x19. Teammates still
 * click the unique tavern hero. Assign an unowned hero to the single
 * empty slot on the side that actually selected it.
 */
function assignUnownedHeroes(players, unitMaps, sideByPlayer) {
  const owned = new Set();
  for (const data of Object.values(players)) {
    for (const hero of data.heroes ?? []) owned.add(hero.id);
  }

  const emptyBySide = { 0: [], 1: [] };
  for (const [pid, data] of Object.entries(players)) {
    if ((data.heroes ?? []).length) continue;
    const side = String(sideByPlayer[pid] ?? "");
    if (side === "0" || side === "1") emptyBySide[side].push(pid);
  }
  if (!emptyBySide[0].length && !emptyBySide[1].length) return;

  const sightings = new Map();
  for (const [pid, units] of Object.entries(unitMaps)) {
    for (const hero of units.values()) {
      if (owned.has(hero.id)) continue;
      let rec = sightings.get(hero.id);
      if (!rec) {
        rec = { id: hero.id, appearTimeMs: hero.appearTimeMs, clicksByPid: new Map() };
        sightings.set(hero.id, rec);
      }
      rec.clicksByPid.set(pid, (rec.clicksByPid.get(pid) || 0) + hero.count);
      rec.appearTimeMs = Math.min(rec.appearTimeMs, hero.appearTimeMs);
    }
  }

  const ordered = [...sightings.values()].sort((a, b) => clickTotal(b) - clickTotal(a));
  for (const rec of ordered) {
    const clicksBySide = { 0: 0, 1: 0 };
    for (const [pid, count] of rec.clicksByPid) {
      const side = String(sideByPlayer[pid] ?? "");
      if (side === "0" || side === "1") clicksBySide[side] += count;
    }
    const primarySide = clicksBySide[0] >= clicksBySide[1] ? "0" : "1";
    if (clicksBySide[primarySide] < 1) continue;
    const candidates = emptyBySide[primarySide];
    if (candidates.length !== 1) continue;

    const pid = candidates[0];
    const hero = heroRecord(rec.id, rec.appearTimeMs, rec.clicksByPid.get(pid) || clicksBySide[primarySide], {
      inferred: true,
    });
    if (!hero) continue;
    players[pid].heroes = [hero];
    owned.add(rec.id);
    emptyBySide[primarySide] = [];
  }
}

/**
 * Identify Chenghai 3C heroes from selected hero units, then ability FourCCs.
 */
export function detectHeroes(nwgBuffer, sideByPlayer = {}) {
  const w3gOffset = findW3gOffset(nwgBuffer);
  if (w3gOffset < 0) return { players: {}, debug: "No W3G found" };

  const replay = inflateW3gBlocks(nwgBuffer, w3gOffset);
  const records = parseW3gRecordStream(replay.stream, {
    collectTimeslots: true,
    collectActionBlocks: true,
  });

  const events = collectHeroEvents(records.timeslots);
  const players = {};
  const unitMaps = {};

  for (const pid of new Set([...Object.keys(events), ...Object.keys(sideByPlayer)])) {
    const data = events[pid] ?? { abilities: [], units: [] };
    const side = sideByPlayer[pid] ?? "";
    const unitHeroes = accumulateHeroes(data.units, resolveUnitHeroId, side);
    const abilityHeroes = accumulateHeroes(data.abilities, resolveAbilityHeroId, side);
    unitMaps[pid] = unitHeroes;
    players[pid] = {
      playerId: Number(pid),
      heroes: pickHeroes(unitHeroes, abilityHeroes),
    };
  }

  assignUnownedHeroes(players, unitMaps, sideByPlayer);

  return {
    players,
    timeslotCount: records.timeslots.length,
    totalElapsedMs: records.elapsedMs,
  };
}

export function buildHeroInfo(detectionResults) {
  const heroInfo = {};
  for (const [pid, data] of Object.entries(detectionResults.players ?? {})) {
    const heroes = data.heroes ?? [];
    if (!heroes.length) {
      heroInfo[pid] = {
        heroName: "",
        appearTimeMs: null,
        finalLevel: null,
        confidence: 0,
        status: "no-hero-detected",
        heroes: [],
        candidates: [],
      };
      continue;
    }
    heroInfo[pid] = {
      heroName: heroes.map((hero) => hero.name).join(" / "),
      appearTimeMs: heroes[0].appearTimeMs,
      finalLevel: null,
      confidence: heroes[0].inferred ? 0.7 : 0.9,
      status: "detected",
      heroes,
      candidates: heroes.map((hero) => ({
        rawcode: hero.id,
        name: hero.name,
        timeMs: hero.appearTimeMs,
        confidence: hero.inferred ? 0.7 : 0.9,
        selectCount: hero.count,
        source: hero.inferred ? "ally-unit" : "ability-map",
      })),
    };
  }
  return heroInfo;
}
