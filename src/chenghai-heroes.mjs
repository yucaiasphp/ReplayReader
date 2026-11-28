function reverseFourCC(value) {
  return [...String(value ?? "")].reverse().join("");
}

/**
 * Chenghai 3C uses Frozen Throne heroes.
 * Replay stores ability FourCCs reversed (fsOA -> AOsf).
 * Chenghai 5.45 tavern: AM MK BMG PAL DH KOG POM WD SW LS GA /
 * DK Lich DL CL FS TC BM SH PL ES FL BL.
 * No Goblin Tinker.
 *
 * Light Ranger (LS) is Hvwd (High Elf Ranger / living Sylvanas).
 * Dark Ranger (ES) is Nbrn or Usyl. They are distinct units.
 * Players can buy the enemy tavern, so do not assign LS/ES by team.
 */
export const CHENGHAI_HEROES = {
  am: { id: "am", abbr: "AM", name: "大法师", icon: "am.png", faction: "light" },
  mk: { id: "mk", abbr: "MK", name: "山丘之王", icon: "mk.png", faction: "light" },
  bmg: { id: "bmg", abbr: "BMG", name: "血法师", icon: "bmg.png", faction: "light" },
  pal: { id: "pal", abbr: "PAL", name: "圣骑士", icon: "pal.png", faction: "light" },
  dh: { id: "dh", abbr: "DH", name: "恶魔猎手", icon: "dh.png", faction: "light" },
  kog: { id: "kog", abbr: "KOG", name: "丛林守护者", icon: "kog.png", faction: "light" },
  pom: { id: "pom", abbr: "POM", name: "月之女祭司", icon: "pom.png", faction: "light" },
  wd: { id: "wd", abbr: "WD", name: "守望者", icon: "wd.png", faction: "light" },
  ls: { id: "ls", abbr: "LS", name: "光明游侠", icon: "ls.png", faction: "light" },
  sw: { id: "sw", abbr: "SW", name: "娜迦海妖", icon: "sw.png", faction: "light" },
  ga: { id: "ga", abbr: "GA", name: "炼金术士", icon: "ga.png", faction: "light" },
  dk: { id: "dk", abbr: "DK", name: "死亡骑士", icon: "dk.png", faction: "dark" },
  lich: { id: "lich", abbr: "51", name: "巫妖", icon: "lich.png", faction: "dark" },
  dl: { id: "dl", abbr: "DL", name: "恐惧魔王", icon: "dl.png", faction: "dark" },
  cl: { id: "cl", abbr: "CL", name: "地穴领主", icon: "cl.png", faction: "dark" },
  fs: { id: "fs", abbr: "FS", name: "先知", icon: "fs.png", faction: "dark" },
  tc: { id: "tc", abbr: "TC", name: "牛头人酋长", icon: "tc.png", faction: "dark" },
  bm: { id: "bm", abbr: "BM", name: "剑圣", icon: "bm.png", faction: "dark" },
  sh: { id: "sh", abbr: "SH", name: "暗影猎手", icon: "sh.png", faction: "dark" },
  es: { id: "es", abbr: "ES", name: "黑暗游侠", icon: "es.png", faction: "dark" },
  fl: { id: "fl", abbr: "FL", name: "火焰领主", icon: "fl.png", faction: "dark" },
  pl: { id: "pl", abbr: "PL", name: "深渊领主", icon: "pl.png", faction: "dark" },
  bl: { id: "bl", abbr: "BL", name: "兽王", icon: "bl.png", faction: "dark" },
  panda: { id: "panda", abbr: "PANDA", name: "熊猫酒仙", icon: "panda.png", faction: "neutral" },
};

const ABILITY_TO_HERO = {
  AHbz: "am",
  AHwe: "am",
  AHab: "am",
  AHmt: "am",
  AHtb: "mk",
  AHtc: "mk",
  AHbh: "mk",
  AHav: "mk",
  AHfs: "bmg",
  AHdr: "bmg",
  AHbn: "bmg",
  AHpx: "bmg",
  AHhb: "pal",
  AHds: "pal",
  AHad: "pal",
  AHre: "pal",
  AOwk: "bm",
  AOmi: "bm",
  AOcr: "bm",
  AOww: "bm",
  AOcl: "fs",
  AOfs: "fs",
  AOsf: "fs",
  AOeq: "fs",
  AOsh: "tc",
  AOae: "tc",
  AOre: "tc",
  AOw2: "tc",
  AOws: "tc",
  AOhw: "sh",
  AOhx: "sh",
  AOsw: "sh",
  AOvd: "sh",
  AUdc: "dk",
  AUdp: "dk",
  AUau: "dk",
  AUan: "dk",
  AUfn: "lich",
  AUfu: "lich",
  AUdr: "lich",
  AUdd: "lich",
  AUcs: "dl",
  AUsl: "dl",
  AUav: "dl",
  AUin: "dl",
  AUim: "cl",
  AUts: "cl",
  AUcb: "cl",
  AUls: "cl",
  AEmb: "dh",
  AEim: "dh",
  AEev: "dh",
  AEme: "dh",
  AEer: "kog",
  AEfn: "kog",
  AEah: "kog",
  AEtq: "kog",
  AEst: "pom",
  AEar: "pom",
  AEsc: "pom",
  AEsf: "pom",
  AHfa: "pom",
  AEbl: "wd",
  AEfk: "wd",
  AEsh: "wd",
  AEsv: "wd",
  ANfl: "sw",
  ANfa: "sw",
  ANms: "sw",
  ANto: "sw",
  // Chenghai LS: 沉默 / 符咒 / 生命汲取. ES: 黑箭.
  // Do not fold these into team-based ranger — players buy the enemy tavern.
  ANsi: "ls",
  ANba: "es",
  ANdr: "ls",
  ANch: "ls",
  ANhs: "ga",
  ANab: "ga",
  ANcr: "ga",
  ANtm: "ga",
  ANic: "fl",
  ANia: "fl",
  ANso: "fl",
  ANlm: "fl",
  ANvc: "fl",
  ANrf: "pl",
  ANht: "pl",
  ANca: "pl",
  ANdo: "pl",
  ANsg: "bl",
  ANsq: "bl",
  ANsw: "bl",
  ANst: "bl",
  ANbf: "panda",
  ANdh: "panda",
  ANdb: "panda",
  ANef: "panda",
};

const UNIT_TO_HERO = {
  Hamg: "am",
  Hblm: "bmg",
  Hmkg: "mk",
  Hpal: "pal",
  Edem: "dh",
  Edmm: "dh",
  Ekee: "kog",
  Emoo: "pom",
  Etyr: "pom",
  Ewar: "wd",
  Udea: "dk",
  Ulic: "lich",
  Udre: "dl",
  Ucrl: "cl",
  Obla: "bm",
  Ofar: "fs",
  Otch: "tc",
  Oshd: "sh",
  Nngs: "sw",
  Nalc: "ga",
  Nfir: "fl",
  Nplh: "pl",
  Nbst: "bl",
  Npbm: "panda",
  Hvwd: "ls",
  Nbrn: "es",
  Usyl: "es",
  // Chenghai replaces some tavern heroes with custom units that keep
  // the original spells. The replay stores these ids reversed.
  H00F: "bmg",
  H00D: "mk",
  H00B: "pal",
  U00G: "cl",
  U00C: "dl",
  O00K: "bm",
};

export function resolveAbilityHeroId(itemId, side) {
  if (!itemId) return null;
  const code = ABILITY_TO_HERO[itemId] || ABILITY_TO_HERO[reverseFourCC(itemId)];
  if (!code) return null;
  if (code === "ranger") return String(side) === "0" ? "ls" : "es";
  return code;
}

export function resolveUnitHeroId(itemId) {
  if (!itemId) return null;
  return UNIT_TO_HERO[itemId] || UNIT_TO_HERO[reverseFourCC(itemId)] || null;
}

export function getHeroInfo(heroId) {
  return CHENGHAI_HEROES[heroId] || null;
}

export function reverseHeroFourCC(itemId) {
  return reverseFourCC(itemId);
}
