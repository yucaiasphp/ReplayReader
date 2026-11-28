import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { extractReplayInfo, extractPlayerNames, summarizeEmbeddedW3g } from "./nwg-parser.mjs";
import { detectHeroes, buildHeroInfo } from "./hero-detector.mjs";
import { alignPlayers } from "./player-align.mjs";
import { inferMatchOutcome } from "./match-outcome.mjs";

function isWithinRoot(target, root) {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function sortNodes(nodes) {
  nodes.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name, "zh-Hans-CN-u-co-pinyin", {
      numeric: true,
      sensitivity: "base",
    });
  });
  for (const node of nodes) {
    if (node.children) sortNodes(node.children);
  }
}

const CACHE_VERSION = "v16-hero-either-signal";
const NAME_INDEX_VERSION = "v1-player-names";

function cacheFileName(key) {
  return crypto.createHash("sha1").update(key).digest("hex") + ".json";
}

function nameByPlayerId(players) {
  const map = new Map();
  for (const player of players) {
    map.set(String(player.playerId), player.displayName);
  }
  return map;
}

export function createReplayService({ rootDir, dataDir, defaultReplayRoot }) {
  const settingsPath = path.join(dataDir, "settings.json");
  const cacheDir = path.join(dataDir, "cache");
  const nameIndexPath = path.join(dataDir, "name-index.json");
  const memoryCache = new Map();
  let nameIndex = { version: NAME_INDEX_VERSION, root: "", files: {} };
  let nameIndexPromise = null;

  const state = {
    replayRoot: defaultReplayRoot,
    theme: "dark",
  };

  async function ensureDirs() {
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(cacheDir, { recursive: true });
  }

  async function loadSettings() {
    try {
      const text = await fs.readFile(settingsPath, "utf8");
      const parsed = JSON.parse(text);
      if (parsed?.replayRoot) {
        const resolved = path.resolve(parsed.replayRoot);
        const stat = await fs.stat(resolved).catch(() => null);
        if (stat?.isDirectory()) state.replayRoot = resolved;
      }
      if (parsed?.theme === "light" || parsed?.theme === "dark") {
        state.theme = parsed.theme;
      }
    } catch {
      state.replayRoot = defaultReplayRoot;
    }
    await loadNameIndex();
    return getConfig();
  }

  async function saveSettings() {
    await ensureDirs();
    await fs.writeFile(
      settingsPath,
      JSON.stringify({ replayRoot: state.replayRoot, theme: state.theme }, null, 2),
      "utf8"
    );
  }

  function getConfig() {
    return {
      replayRoot: state.replayRoot,
      defaultReplayRoot,
      theme: state.theme,
    };
  }

  async function setTheme(theme) {
    state.theme = theme === "light" ? "light" : "dark";
    await saveSettings();
    return getConfig();
  }

  async function setReplayRoot(replayRoot) {
    const resolved = path.resolve(String(replayRoot ?? ""));
    const stat = await fs.stat(resolved).catch(() => null);
    if (!stat?.isDirectory()) {
      const error = new Error("录像目录不存在，或不是文件夹。");
      error.statusCode = 400;
      throw error;
    }
    state.replayRoot = resolved;
    nameIndex = { version: NAME_INDEX_VERSION, root: resolved, files: {} };
    nameIndexPromise = null;
    await saveSettings();
    return getConfig();
  }

  async function buildTree(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const children = [];

    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const nested = await buildTree(full);
        if (!nested.length) continue;
        children.push({
          kind: "dir",
          name: entry.name,
          path: full,
          children: nested,
        });
        continue;
      }
      if (entry.isFile() && entry.name.toLowerCase().endsWith(".nwg")) {
        children.push({
          kind: "file",
          name: entry.name,
          path: full,
        });
      }
    }

    sortNodes(children);
    return children;
  }

  async function getTree() {
    const root = state.replayRoot;
    const stat = await fs.stat(root).catch(() => null);
    if (!stat?.isDirectory()) {
      const error = new Error("录像目录不存在，或不是文件夹。");
      error.statusCode = 400;
      throw error;
    }
    return {
      root,
      tree: await buildTree(root),
    };
  }

  async function readCache(key) {
    if (memoryCache.has(key)) return memoryCache.get(key);
    try {
      const text = await fs.readFile(path.join(cacheDir, cacheFileName(key)), "utf8");
      const parsed = JSON.parse(text);
      memoryCache.set(key, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  function collectTreeFiles(nodes, out = []) {
    for (const node of nodes || []) {
      if (node.kind === "file") out.push(node);
      if (node.children?.length) collectTreeFiles(node.children, out);
    }
    return out;
  }

  async function loadNameIndex() {
    try {
      const parsed = JSON.parse(await fs.readFile(nameIndexPath, "utf8"));
      if (
        parsed?.version === NAME_INDEX_VERSION &&
        parsed?.files &&
        parsed.root === state.replayRoot
      ) {
        nameIndex = parsed;
        return;
      }
    } catch {
      // Rebuild below.
    }
    nameIndex = { version: NAME_INDEX_VERSION, root: state.replayRoot, files: {} };
  }

  async function saveNameIndex() {
    try {
      await ensureDirs();
      nameIndex.root = state.replayRoot;
      nameIndex.version = NAME_INDEX_VERSION;
      await fs.writeFile(nameIndexPath, JSON.stringify(nameIndex));
    } catch {
      // Index write is optional.
    }
  }

  async function namesFromReplayHead(filePath) {
    const stat = await fs.stat(filePath);
    const chunks = [Math.min(stat.size, 512 * 1024), Math.min(stat.size, 2 * 1024 * 1024), stat.size];
    let last = [];
    for (const size of [...new Set(chunks)]) {
      const fh = await fs.open(filePath, "r");
      try {
        const buf = Buffer.alloc(size);
        await fh.read(buf, 0, size, 0);
        last = extractPlayerNames(buf);
        if (last.length) return last;
      } catch {
        last = [];
      } finally {
        await fh.close();
      }
    }
    return last;
  }

  async function indexOneFile(node) {
    const filePath = node.path;
    const stat = await fs.stat(filePath).catch(() => null);
    if (!stat) {
      delete nameIndex.files[filePath];
      return;
    }
    const current = nameIndex.files[filePath];
    if (current && current.size === stat.size && current.mtimeMs === stat.mtimeMs && Array.isArray(current.names)) {
      return;
    }
    const names = await namesFromReplayHead(filePath).catch(() => []);
    nameIndex.files[filePath] = {
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      names,
    };
  }

  async function mapPool(items, limit, fn) {
    let index = 0;
    async function worker() {
      while (index < items.length) {
        const current = items[index++];
        await fn(current);
      }
    }
    const n = Math.max(1, Math.min(limit, items.length || 1));
    await Promise.all(Array.from({ length: items.length ? n : 0 }, () => worker()));
  }

  async function ensureNameIndex(tree = null) {
    if (!nameIndex.files) nameIndex.files = {};
    if (nameIndex.root && nameIndex.root !== state.replayRoot) {
      nameIndex = { version: NAME_INDEX_VERSION, root: state.replayRoot, files: {} };
    }
    const snapshot = tree || (await getTree());
    const files = collectTreeFiles(snapshot.tree);
    const known = new Set(files.map((file) => file.path));
    for (const filePath of Object.keys(nameIndex.files)) {
      if (!known.has(filePath)) delete nameIndex.files[filePath];
    }
    await mapPool(files, 6, indexOneFile);
    await saveNameIndex();
    return nameIndex;
  }

  function startNameIndex(tree) {
    if (nameIndexPromise) return nameIndexPromise;
    nameIndexPromise = Promise.resolve()
      .then(() => {
        if (nameIndex.root === state.replayRoot && nameIndex.files) return;
        return loadNameIndex();
      })
      .then(() => ensureNameIndex(tree))
      .catch(() => null)
      .finally(() => {
        nameIndexPromise = null;
      });
    return nameIndexPromise;
  }

  async function writeCache(key, value) {
    memoryCache.set(key, value);
    try {
      await ensureDirs();
      await fs.writeFile(path.join(cacheDir, cacheFileName(key)), JSON.stringify(value), "utf8");
    } catch {
      // Cache write is optional.
    }
  }

  async function buildReplayDetail(filePath, options = {}) {
    const resolved = path.resolve(filePath);
    if (!options.force && !isWithinRoot(resolved, state.replayRoot)) {
      const error = new Error("录像不在当前根目录下。");
      error.statusCode = 400;
      throw error;
    }

    const stat = await fs.stat(resolved);
    const cacheKey = `${CACHE_VERSION}|${resolved}|${stat.size}|${stat.mtimeMs}`;
    const cached = await readCache(cacheKey);
    if (cached) return cached;

    const buf = await fs.readFile(resolved);
    const info = extractReplayInfo(buf);
    const embedded = summarizeEmbeddedW3g(buf, {
      includeApmSeries: true,
      chatLimit: 200,
      sampleEveryMs: 10000,
      windowMs: 60000,
    });

    if (!embedded) {
      const error = new Error("文件中没有嵌入的 Warcraft III 录像。");
      error.statusCode = 400;
      throw error;
    }

    let heroInfoMap = {};
    try {
      const sideByPlayer = {};
      for (const slot of embedded.records?.slots ?? []) {
        if (Number(slot.playerId) > 0) sideByPlayer[String(slot.playerId)] = String(slot.team);
      }
      heroInfoMap = buildHeroInfo(detectHeroes(buf, sideByPlayer));
    } catch {
      // Hero detection is optional.
    }

    const headerMs = embedded.header?.durationMs ?? 0;
    const elapsedMs = embedded.records?.elapsedMs ?? headerMs;
    const durationMs = elapsedMs || headerMs;
    const records = {
      ...embedded.records,
      apmSeriesByPlayer: embedded.apmSeriesByPlayer ?? {},
    };

    const players = alignPlayers({
      roster: info.roster,
      records,
      heroInfoMap,
      durationMs,
      leaves: embedded.records?.leaves ?? [],
    });
    const names = nameByPlayerId(players);
    const totalActions = embedded.records?.totalActions ?? 0;
    const durationMismatchMs = Math.abs(headerMs - elapsedMs);
    const earlyExit = durationMs < 60000 || totalActions === 0;
    const outcome = inferMatchOutcome({
      players,
      leaves: embedded.records?.leaves ?? [],
      durationMs,
      lastActionMsByPlayer: embedded.records?.lastActionMsByPlayer ?? {},
      clickSamples: embedded.records?.clickSamples ?? [],
    });

    const detail = {
      filePath: resolved,
      fileName: path.basename(resolved),
      fileSize: buf.length,
      mapHash: info.mapHash,
      mapTitle: info.mapTitle,
      mapPath: info.mapPath,
      gameVersionPrimary: info.gameVersionPrimary,
      gameVersionSecondary: info.gameVersionSecondary,
      durationMs,
      headerDurationMs: headerMs,
      elapsedMs,
      durationMismatchMs,
      earlyExit,
      totalActions,
      outcome,
      players,
      chats: (embedded.records?.chats ?? []).map((chat) => ({
        ...chat,
        displayName: names.get(String(chat.playerId)) || `玩家 ${chat.playerId}`,
      })),
      leaves: (embedded.records?.leaves ?? []).map((leave) => ({
        ...leave,
        displayName: names.get(String(leave.playerId)) || `玩家 ${leave.playerId}`,
      })),
      apmMeta: {
        windowMs: 60000,
        sampleEveryMs: 10000,
      },
      embeddedW3g: embedded.header ?? null,
    };

    await writeCache(cacheKey, detail);
    return detail;
  }

  async function searchLibrary(query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return { query: "", hits: [] };

    const tree = await getTree();
    await startNameIndex(tree);

    const hits = new Map();

    function add(filePath, fileName, extra = {}) {
      const current = hits.get(filePath) || {
        path: filePath,
        name: fileName,
        matchFile: false,
        players: [],
      };
      if (extra.matchFile) current.matchFile = true;
      if (extra.player && !current.players.includes(extra.player)) {
        current.players.push(extra.player);
      }
      hits.set(filePath, current);
    }

    for (const node of collectTreeFiles(tree.tree)) {
      const indexed = nameIndex.files[node.path]?.names || [];
      const haystack = `${node.name || ""} ${node.path || ""} ${indexed.join(" ")}`.toLowerCase();
      if (haystack.includes(q)) {
        add(node.path, node.name, { matchFile: String(node.name || "").toLowerCase().includes(q) });
        for (const name of indexed) {
          if (String(name).toLowerCase().includes(q)) add(node.path, node.name, { player: name });
        }
      }
    }

    const cacheFiles = await fs.readdir(cacheDir).catch(() => []);
    for (const file of cacheFiles) {
      if (!file.endsWith(".json")) continue;
      try {
        const parsed = JSON.parse(await fs.readFile(path.join(cacheDir, file), "utf8"));
        if (!parsed?.filePath || !isWithinRoot(parsed.filePath, state.replayRoot)) continue;
        for (const player of parsed.players || []) {
          const name = player.displayName || player.replayName || player.rosterName || "";
          if (String(name).toLowerCase().includes(q)) {
            add(parsed.filePath, parsed.fileName || path.basename(parsed.filePath), { player: name });
          }
        }
      } catch {
        // Ignore unreadable cache entries.
      }
    }

    return { query: q, hits: [...hits.values()] };
  }

  return {
    loadSettings,
    getConfig,
    setReplayRoot,
    setTheme,
    getTree,
    getReplay: buildReplayDetail,
    searchLibrary,
    startNameIndex,
    isWithinRoot: (target) => isWithinRoot(target, state.replayRoot),
  };
}
