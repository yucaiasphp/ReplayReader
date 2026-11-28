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

// Orders issued while this unit was the active subgroup.
// Clicking someone else's hero rarely stays selected long enough to
// reach this. A hero that is actually played does.
const COMMAND_OWNED = 80;
// Known hero spells cast from a custom Chenghai unit.
const SPELL_OWNED = 4;

function objectKeyOf(command) {
  return command.objectKey || command.objects?.[0] || "";
}

/**
 * Replay orders do not name the caster. 0x19 does: it pairs a unit
 * FourCC with an object id, and later 0x16 selections use that object
 * id. Spells cast while a unit is the active subgroup belong to it.
 * Chenghai's blood mage is H00F, not Hblm. A custom spell is named by
 * the hero skill bar it sits on, not by the engine spell it was cloned from.
 */
function trackCommandedUnits(timeslots, sideByPlayer) {
  const objectType = new Map();
  const active = new Map();
  const byPlayer = new Map();

  function ensure(pid, unit, timeMs) {
    let units = byPlayer.get(pid);
    if (!units) {
      units = new Map();
      byPlayer.set(pid, units);
    }
    let rec = units.get(unit);
    if (!rec) {
      rec = { commands: 0, appearTimeMs: timeMs, lastTimeMs: timeMs, spells: new Map() };
      units.set(unit, rec);
    }
    rec.appearTimeMs = Math.min(rec.appearTimeMs, timeMs);
    rec.lastTimeMs = Math.max(rec.lastTimeMs, timeMs);
    return rec;
  }

  for (const slot of timeslots ?? []) {
    for (const block of slot.actionBlocks ?? []) {
      const pid = String(block.playerId);
      const commands = block.commands ?? parseActionBlock(Buffer.from(block.hex, "hex"));
      for (const command of commands) {
        if (command.id === 0x19 && command.itemId && objectKeyOf(command)) {
          objectType.set(objectKeyOf(command), command.itemId);
          active.set(pid, command.itemId);
          continue;
        }
        if (command.id === 0x16 && command.mode === 1) {
          const known = (command.objects ?? []).map((key) => objectType.get(key)).find(Boolean);
          active.set(pid, known || "");
          continue;
        }
        if (command.id < 0x10 || command.id > 0x14) continue;
        const unit = active.get(pid);
        if (!unit) continue;
        const rec = ensure(pid, unit, slot.timeMs);
        rec.commands += 1;
        if (!command.itemId) continue;
        const heroId = resolveAbilityHeroId(command.itemId, sideByPlayer[pid] ?? "");
        if (!heroId) continue;
        rec.spells.set(heroId, (rec.spells.get(heroId) || 0) + 1);
      }
    }
  }

  return byPlayer;
}

function spellMajority(spells) {
  let topId = "";
  let top = 0;
  let second = 0;
  for (const [heroId, count] of spells) {
    if (count > top) {
      second = top;
      top = count;
      topId = heroId;
    } else if (count > second) {
      second = count;
    }
  }
  if (!topId || top < SPELL_OWNED || top < second * 3) return null;
  return { heroId: topId, count: top };
}

function playedLongEnough(rec) {
  return rec.commands >= COMMAND_OWNED && rec.lastTimeMs - rec.appearTimeMs >= 60_000;
}

function heroesFromCommands(unitRecs) {
  const heroes = new Map();
  const add = (heroId, appearTimeMs, commands) => {
    const existing = heroes.get(heroId);
    if (!existing) {
      const rec = heroRecord(heroId, appearTimeMs, commands);
      if (rec) heroes.set(heroId, rec);
      return;
    }
    existing.count += commands;
    existing.appearTimeMs = Math.min(existing.appearTimeMs, appearTimeMs);
  };

  let bestKnown = null;
  for (const [unit, rec] of unitRecs ?? []) {
    const known = resolveUnitHeroId(unit);
    if (known) {
      const ownSpells = rec.spells.get(known) || 0;
      if (ownSpells >= SPELL_OWNED || playedLongEnough(rec)) {
        add(known, rec.appearTimeMs, rec.commands);
      }
      if (!bestKnown || rec.commands > bestKnown.commands) {
        bestKnown = { heroId: known, ...rec };
      }
      continue;
    }
    if (!playedLongEnough(rec)) continue;
    const bound = spellMajority(rec.spells);
    if (bound) add(bound.heroId, rec.appearTimeMs, rec.commands);
  }

  if (!heroes.size && bestKnown && bestKnown.commands >= 8) {
    add(bestKnown.heroId, bestKnown.appearTimeMs, bestKnown.commands);
  }

  return [...heroes.values()].sort((a, b) => a.appearTimeMs - b.appearTimeMs);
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
 * Identify Chenghai 3C heroes by which unit the player actually commands.
 * Spell FourCCs name a custom unit. Subgroup clicks on someone else do not.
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
  const commanded = trackCommandedUnits(records.timeslots, sideByPlayer);
  const players = {};
  const unitMaps = {};

  for (const pid of new Set([...Object.keys(events), ...commanded.keys(), ...Object.keys(sideByPlayer)])) {
    const data = events[pid] ?? { abilities: [], units: [] };
    const side = sideByPlayer[pid] ?? "";
    unitMaps[pid] = accumulateHeroes(data.units, resolveUnitHeroId, side);
    players[pid] = {
      playerId: Number(pid),
      heroes: heroesFromCommands(commanded.get(pid)),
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
        source: hero.inferred ? "ally-unit" : "commanded-unit",
      })),
    };
  }
  return heroInfo;
}
