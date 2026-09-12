const state = {
  config: null,
  tree: null,
  detail: null,
  selectedPath: localStorage.getItem("replay-reader:selectedPath") || "",
  currentDir: localStorage.getItem("replay-reader:currentDir") || "",
  loadingTree: false,
  loadingDetail: false,
  error: "",
  selectedPlayers: new Set(),
  apmMode: "faction",
  hoveredPlayerId: "",
  theme: "dark",
  searchQuery: "",
  searchHits: new Map(),
  searchHitPaths: new Set(),
};

const colors = [
  "#73a7ff",
  "#70d5ad",
  "#efb16a",
  "#f38a90",
  "#63cbdb",
  "#b09bee",
  "#e5be75",
  "#7d899c",
  "#3d7dff",
  "#ca8a04",
];

const els = {
  refreshTree: document.getElementById("refreshTree"),
  manageRoot: document.getElementById("manageRoot"),
  rootForm: document.getElementById("rootForm"),
  rootInput: document.getElementById("rootInput"),
  browseRoot: document.getElementById("browseRoot"),
  settingsModal: document.getElementById("settingsModal"),
  closeSettings: document.getElementById("closeSettings"),
  cancelSettings: document.getElementById("cancelSettings"),
  treeMeta: document.getElementById("treeMeta"),
  librarySearch: document.getElementById("librarySearch"),
  rootLabel: document.getElementById("rootLabel"),
  tree: document.getElementById("tree"),
  replayTitle: document.getElementById("replayTitle"),
  replayPath: document.getElementById("replayPath"),
  statusPill: document.getElementById("statusPill"),
  noticeBar: document.getElementById("noticeBar"),
  summaryMatchup: document.getElementById("summaryMatchup"),
  summaryResult: document.getElementById("summaryResult"),
  summaryDuration: document.getElementById("summaryDuration"),
  summaryMap: document.getElementById("summaryMap"),
  summaryVersion: document.getElementById("summaryVersion"),
  summarySize: document.getElementById("summarySize"),
  dirUp: document.getElementById("dirUp"),
  themeLight: document.getElementById("themeLight"),
  themeDark: document.getElementById("themeDark"),
  apmStats: document.getElementById("apmStats"),
  apmChart: document.getElementById("apmChart"),
  apmChartWrap: document.getElementById("apmChartWrap"),
  apmTooltip: document.getElementById("apmTooltip"),
  apmEmpty: document.getElementById("apmEmpty"),
  apmNote: document.getElementById("apmNote"),
  playerCount: document.getElementById("playerCount"),
  playerRowsLight: document.getElementById("playerRowsLight"),
  playerRowsDark: document.getElementById("playerRowsDark"),
  teamLightMeta: document.getElementById("teamLightMeta"),
  teamDarkMeta: document.getElementById("teamDarkMeta"),
  chatList: document.getElementById("chatList"),
  leaveList: document.getElementById("leaveList"),
  footerLeft: document.getElementById("footerLeft"),
  footerRight: document.getElementById("footerRight"),
};

const api = window.replayApi;

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "-";
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  if (hours > 0) return `${hours}:${String(remMinutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatTime(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "-";
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatNumber(value) {
  if (!Number.isFinite(value)) return "-";
  return new Intl.NumberFormat("zh-CN").format(Math.round(value));
}

function fileNameOf(filePath) {
  return String(filePath || "").split(/[/\\]/).pop() || "";
}

function pathParts(filePath) {
  return String(filePath || "").split(/[/\\]/).filter(Boolean);
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function applyTheme(theme, persist = false) {
  const next = theme === "light" ? "light" : "dark";
  state.theme = next;
  document.documentElement.setAttribute("data-theme", next);
  els.themeLight?.classList.toggle("active", next === "light");
  els.themeDark?.classList.toggle("active", next === "dark");
  if (persist && api?.setTheme) {
    api.setTheme(next).then((config) => {
      if (config) state.config = { ...state.config, ...config };
    }).catch(() => {});
  }
  drawApmChart(state.detail);
}

function setStatus(text) {
  if (!els.statusPill) return;
  els.statusPill.textContent = text;
  const error = /错误|失败/.test(text);
  const idle = /空闲|初始化|就绪/.test(text);
  els.statusPill.classList.toggle("error", error);
  els.statusPill.classList.toggle("idle", idle && !error);
  if (/已解析|已加载|就绪/.test(text)) els.statusPill.classList.remove("idle", "error");
}

function flattenFiles(nodes, out = []) {
  for (const node of nodes || []) {
    if (node.kind === "file") {
      out.push(node);
      continue;
    }
    if (node.children?.length) flattenFiles(node.children, out);
  }
  return out;
}

function findNodeByPath(nodes, targetPath) {
  for (const node of nodes || []) {
    if (node.path === targetPath || samePath(node.path, targetPath)) return node;
    if (node.children?.length) {
      const match = findNodeByPath(node.children, targetPath);
      if (match) return match;
    }
  }
  return null;
}

function persistState() {
  localStorage.setItem("replay-reader:selectedPath", state.selectedPath || "");
  localStorage.setItem("replay-reader:currentDir", state.currentDir || "");
}

function pathSep(sample) {
  return String(sample || "").includes("\\") ? "\\" : "/";
}

function joinPath(base, name) {
  const value = String(base || "");
  if (!value) return String(name || "");
  if (value.endsWith("\\") || value.endsWith("/")) return value + name;
  return value + pathSep(value) + name;
}

function parentPathOf(filePath) {
  const value = String(filePath || "");
  const idx = Math.max(value.lastIndexOf("\\"), value.lastIndexOf("/"));
  if (idx <= 0) return "";
  if (idx === 2 && value[1] === ":") return value.slice(0, 3);
  return value.slice(0, idx);
}

function samePath(a, b) {
  const normalize = (value) => String(value || "").replace(/[/\\]+$/, "").toLowerCase();
  return normalize(a) === normalize(b);
}

function treeRootPath() {
  return state.tree?.root || state.config?.replayRoot || "";
}

function isAtReplayRoot(dirPath = state.currentDir) {
  const root = treeRootPath();
  if (!root) return true;
  if (!dirPath) return true;
  return samePath(dirPath, root);
}

function isUnderRoot(target, root) {
  const t = String(target || "");
  const r = String(root || "");
  if (!t || !r) return false;
  if (samePath(t, r)) return true;
  const prefix = r.endsWith("\\") || r.endsWith("/") ? r : r + pathSep(r);
  const lower = t.toLowerCase();
  const lowerPrefix = prefix.toLowerCase();
  return lower.startsWith(lowerPrefix) || lower.startsWith(r.toLowerCase() + "/") || lower.startsWith(r.toLowerCase() + "\\");
}

function dirExists(dirPath) {
  const root = treeRootPath();
  if (!dirPath || !root) return false;
  if (samePath(dirPath, root)) return true;
  const node = findNodeByPath(state.tree?.tree, dirPath);
  return node?.kind === "dir";
}

function ensureCurrentDir() {
  const root = treeRootPath();
  if (dirExists(state.currentDir)) return;
  if (state.selectedPath) {
    const parent = parentPathOf(state.selectedPath);
    if (dirExists(parent)) {
      state.currentDir = parent;
      return;
    }
  }
  state.currentDir = root;
}

function childrenOfCurrent() {
  if (!state.tree?.tree) return [];
  if (isAtReplayRoot()) return state.tree.tree;
  const node = findNodeByPath(state.tree.tree, state.currentDir);
  return node?.children || [];
}

function currentParentName() {
  return fileNameOf(state.currentDir || treeRootPath());
}

function restoreStatus() {
  if (state.loadingDetail || state.loadingTree) setStatus("加载中");
  else if (state.detail) setStatus("已解析");
  else setStatus("就绪");
}

function refreshSearchAfterNav() {
  if (!searchQuery()) return;
  rebuildSearchHits();
  renderTree();
  runLibrarySearch().catch(() => {});
}

function goUpDir() {
  if (isAtReplayRoot()) return;
  const root = treeRootPath();
  const parent = parentPathOf(state.currentDir);
  if (!parent || !isUnderRoot(parent, root) || !dirExists(parent)) {
    state.currentDir = root;
  } else {
    state.currentDir = parent;
  }
  persistState();
  renderTree();
  refreshSearchAfterNav();
}

function enterDir(dirPath) {
  const root = treeRootPath();
  if (!dirPath) return;
  if (samePath(dirPath, root) || dirExists(dirPath)) {
    state.currentDir = samePath(dirPath, root) ? root : dirPath;
    persistState();
    renderTree();
    refreshSearchAfterNav();
  }
}

function formatDirName(name, parentName = "") {
  const n = String(name);
  const p = String(parentName);
  if (/^\d{4}$/.test(n)) return n;
  if (/^\d{1,2}$/.test(n)) {
    const num = Number(n);
    if (/^\d{4}$/.test(p) && num >= 1 && num <= 12) return `${String(num).padStart(2, "0")}月`;
    if (/^\d{1,2}$/.test(p) && num >= 1 && num <= 31) {
      return `${String(Number(p)).padStart(2, "0")}月${String(num).padStart(2, "0")}日`;
    }
  }
  return n;
}

function searchQuery() {
  return String(state.searchQuery || "").trim().toLowerCase();
}

function pathSearchText(filePath, fileName = "") {
  const parts = pathParts(filePath);
  const labels = [fileName, filePath];
  for (let i = 0; i < parts.length; i++) {
    labels.push(parts[i]);
    labels.push(formatDirName(parts[i], parts[i - 1] || ""));
  }
  return labels.filter(Boolean).join(" ").toLowerCase();
}

function collectFiles(nodes, out = []) {
  for (const node of nodes || []) {
    if (node.kind === "file") out.push(node);
    if (node.children?.length) collectFiles(node.children, out);
  }
  return out;
}

function sortReplayFiles(files) {
  return files.slice().sort((a, b) =>
    String(b.path).localeCompare(String(a.path), undefined, { numeric: true, sensitivity: "base" })
  );
}

function libraryPathLabel(filePath) {
  const root = treeRootPath();
  const parent = parentPathOf(filePath);
  if (!parent) return "";
  const rel = samePath(parent, root) ? "" : parent.slice(String(root).length).replace(/^[/\\]+/, "");
  const parts = rel.split(/[/\\]/).filter(Boolean);
  let start = parts.findIndex((part) => /^\d{4}$/.test(part));
  if (start < 0) start = 0;
  const sliced = parts.slice(start);
  if (!sliced.length) return "";
  const labels = [];
  for (let i = 0; i < sliced.length; i++) {
    const prev = i === 0 ? (start > 0 ? parts[start - 1] : fileNameOf(root)) : sliced[i - 1];
    const next = sliced[i + 1];
    if (/^\d{1,2}$/.test(sliced[i]) && next && /^\d{1,2}$/.test(next)) continue;
    labels.push(formatDirName(sliced[i], prev));
  }
  return labels.join(" / ");
}

function rebuildSearchHits(apiHits = []) {
  const q = searchQuery();
  const hits = new Map();
  if (!q) {
    state.searchHits = hits;
    state.searchHitPaths = new Set();
    return;
  }

  function add(filePath, fileName, extra = {}) {
    if (!filePath) return;
    const current = hits.get(filePath) || {
      path: filePath,
      name: fileName || fileNameOf(filePath),
      matchFile: false,
      players: [],
    };
    if (extra.matchFile) current.matchFile = true;
    if (extra.player && !current.players.includes(extra.player)) current.players.push(extra.player);
    hits.set(filePath, current);
  }

  function walk(nodes) {
    for (const node of nodes || []) {
      if (node.kind === "dir") {
        walk(node.children);
        continue;
      }
      if (pathSearchText(node.path, node.name).includes(q)) {
        add(node.path, node.name, { matchFile: true });
      }
    }
  }
  walk(state.tree?.tree);

  for (const hit of apiHits) {
    add(hit.path, hit.name, { matchFile: Boolean(hit.matchFile) });
    for (const player of hit.players || []) add(hit.path, hit.name, { player });
  }

  if (state.detail?.filePath) {
    for (const player of state.detail.players || []) {
      const name = player.displayName || "";
      if (name.toLowerCase().includes(q)) {
        add(state.detail.filePath, state.detail.fileName, { player: name });
      }
    }
  }

  state.searchHits = hits;
  state.searchHitPaths = new Set(hits.keys());
}

function breadcrumbFor(filePath) {
  const parts = pathParts(filePath);
  if (parts.length < 2) return "录像库";
  const parent = parts[parts.length - 2];
  const grand = parts[parts.length - 3] || "";
  return `录像库  /  ${formatDirName(parent, grand)}`;
}

function renderCrumbs() {
  if (!els.rootLabel) return;

  const root = treeRootPath();
  const current = state.currentDir || root;
  const crumbs = [{ path: root, label: formatDirName(fileNameOf(root) || "录像库") }];
  if (root && current && !samePath(current, root)) {
    const rel = current.slice(root.length).replace(/^[/\\]+/, "");
    const parts = rel.split(/[/\\]/).filter(Boolean);
    let acc = root;
    let parentName = fileNameOf(root);
    for (const part of parts) {
      acc = joinPath(acc, part);
      crumbs.push({ path: acc, label: formatDirName(part, parentName) });
      parentName = part;
    }
  }

  if (searchQuery()) {
    els.rootLabel.innerHTML = `<span class="crumb-current">全库搜索</span>`;
    return;
  }

  els.rootLabel.innerHTML = crumbs
    .map((crumb, index) => {
      const isLast = index === crumbs.length - 1;
      const sep = index === 0 ? "" : `<span class="crumb-sep">/</span>`;
      const cls = isLast ? "crumb current" : "crumb";
      const action = isLast ? "" : ` data-action="enter-dir" data-path="${escapeHtml(crumb.path)}"`;
      return `${sep}<button type="button" class="${cls}"${action}>${escapeHtml(crumb.label)}</button>`;
    })
    .join("");
}

function renderFolderRow(node, parentName = "") {
  const label = formatDirName(node.name, parentName);
  return `
    <button class="tree-row dir" type="button" data-action="enter-dir" data-path="${escapeHtml(node.path)}">
      <span class="folder-mark" aria-hidden="true"></span>
      <span class="tree-name">${escapeHtml(label)}</span>
    </button>
  `;
}

function renderFileRow(node) {
  const selected = state.selectedPath === node.path;
  const hit = state.searchHits.get(node.path);
  const folderLabel = libraryPathLabel(node.path);
  const playerLabel = hit?.players?.length ? hit.players.slice(0, 2).join("、") : "";
  const sub = [folderLabel, playerLabel].filter(Boolean).join("  ·  ");
  return `
    <button class="replay-item ${selected ? "selected" : ""}" type="button" data-action="select-file" data-path="${escapeHtml(node.path)}">
      <span class="replay-name">${escapeHtml(node.name)}</span>
      ${sub ? `<span class="replay-sub">${escapeHtml(sub)}</span>` : ""}
    </button>
  `;
}

function renderTree() {
  const children = childrenOfCurrent();
  const scopedFiles = sortReplayFiles(
    searchQuery()
      ? collectFiles(state.tree?.tree)
      : (children || []).filter((node) => node.kind === "file")
  );
  if (els.treeMeta) {
    if (state.loadingTree) els.treeMeta.textContent = "…";
    else if (searchQuery()) els.treeMeta.textContent = formatNumber(state.searchHitPaths.size);
    else els.treeMeta.textContent = formatNumber(scopedFiles.length);
  }
  renderCrumbs();
  if (els.dirUp) els.dirUp.disabled = isAtReplayRoot();

  if (!state.tree?.tree?.length) {
    els.tree.innerHTML = `<div class="empty-state">${state.loadingTree ? "正在扫描..." : "没有找到 .nwg 录像。"}</div>`;
    return;
  }

  if (searchQuery() && !state.searchHitPaths.size) {
    els.tree.innerHTML = `<div class="empty-state">没有匹配的录像或玩家。</div>`;
    return;
  }

  const parentName = currentParentName();
  const folders = searchQuery() ? [] : children.filter((node) => node.kind === "dir");
  const files = searchQuery()
    ? scopedFiles.filter((node) => state.searchHitPaths.has(node.path))
    : scopedFiles;
  const parentRow = isAtReplayRoot()
    ? ""
    : `
      <button class="tree-row parent" type="button" data-action="dir-up">
        <span class="tree-chevron">↑</span>
        <span class="tree-name">..</span>
      </button>
    `;

  if (!folders.length && !files.length) {
    const empty = searchQuery()
      ? "没有匹配的录像或玩家。"
      : state.loadingTree
        ? "正在扫描..."
        : "这个文件夹里没有录像。";
    els.tree.innerHTML = `${parentRow}<div class="empty-state">${empty}</div>`;
    return;
  }

  els.tree.innerHTML = `
    <div class="tree-root">
      ${parentRow}
      ${folders.map((node) => renderFolderRow(node, parentName)).join("")}
      ${files.map((node) => renderFileRow(node)).join("")}
    </div>
  `;
}

function renderNotices(detail) {
  if (!detail) {
    els.noticeBar.hidden = true;
    els.noticeBar.textContent = "";
    return;
  }

  const notes = [];
  if (detail.earlyExit) notes.push("本局时长过短或几乎无操作，可能未正式开打。");
  if ((detail.durationMismatchMs ?? 0) > 2000) {
    notes.push(
      `头部时长 ${formatDuration(detail.headerDurationMs)}，操作时间轴 ${formatDuration(detail.elapsedMs)}，相差约 ${Math.round(detail.durationMismatchMs / 1000)} 秒。`
    );
  }
  if (notes.length) {
    els.noticeBar.hidden = false;
    els.noticeBar.textContent = notes.join(" ");
  } else {
    els.noticeBar.hidden = true;
    els.noticeBar.textContent = "";
  }
}

function getPlayerTeam(player) {
  const side = String(player.side ?? "");
  if (side === "0") return "light";
  if (side === "1") return "dark";
  const slot = Number(player.slotIndex);
  if (Number.isFinite(slot)) return slot <= 5 ? "light" : "dark";
  const pid = Number(player.playerId);
  if (pid >= 1 && pid <= 6) return "light";
  return "dark";
}

function playerColor(detail, player) {
  const index = Math.max(0, (detail?.players || []).indexOf(player));
  return colors[index % colors.length];
}

function teamAverageApm(players) {
  const values = players.map((player) => Number(player.averageApm)).filter((n) => Number.isFinite(n));
  if (!values.length) return null;
  return Math.round(values.reduce((sum, n) => sum + n, 0) / values.length);
}

function averageSeries(players) {
  const buckets = new Map();
  for (const player of players) {
    for (const point of player.apmSeries || []) {
      const arr = buckets.get(point.timeMs) || [];
      arr.push(Number(point.apm) || 0);
      buckets.set(point.timeMs, arr);
    }
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([timeMs, values]) => ({
      timeMs,
      apm: values.reduce((sum, n) => sum + n, 0) / values.length,
    }));
}

function focusedPlayer(detail) {
  const players = detail?.players || [];
  if (!players.length) return null;
  const selected = [...state.selectedPlayers];
  if (selected.length) {
    return players.find((player) => player.playerId === selected[0]) || players[0];
  }
  return players[0];
}

function renderSummary(detail) {
  els.replayTitle.textContent = detail ? detail.fileName : "等待选择录像";
  if (els.replayPath) {
    els.replayPath.textContent = detail ? breadcrumbFor(detail.filePath) : "录像库";
  }
  const item = els.summaryResult?.closest(".summary-item");
  item?.classList.remove("win", "loss");
  if (!detail) {
    if (els.summaryMatchup) els.summaryMatchup.textContent = "比赛结果";
    if (els.summaryResult) els.summaryResult.textContent = "-";
    els.summaryDuration.textContent = "-";
    els.summaryMap.textContent = "-";
    els.summaryVersion.textContent = "-";
    els.summarySize.textContent = "-";
    return;
  }

  const players = detail.players || [];
  const lightCount = players.filter((player) => getPlayerTeam(player) === "light").length;
  const darkCount = players.filter((player) => getPlayerTeam(player) === "dark").length;
  if (els.summaryMatchup) els.summaryMatchup.textContent = `比赛结果  ·  ${lightCount} vs ${darkCount}`;
  if (els.summaryResult) {
    if (detail.outcome?.winner === "dark") {
      els.summaryResult.textContent = "黑暗阵营获胜";
      item?.classList.add("win");
    } else if (detail.outcome?.winner === "light") {
      els.summaryResult.textContent = "光明阵营获胜";
      item?.classList.add("win");
    } else {
      els.summaryResult.textContent = "结果未知";
    }
  }
  els.summaryDuration.textContent = formatDuration(detail.durationMs);
  els.summaryMap.textContent = detail.mapTitle || detail.mapHash || "-";
  const version = detail.gameVersionPrimary || "-";
  const build = detail.embeddedW3g?.build ? ` / ${detail.embeddedW3g.build}` : "";
  els.summaryVersion.textContent = `${version}${build}`;
  els.summarySize.textContent = formatBytes(detail.fileSize);

  if (els.footerLeft) {
    els.footerLeft.textContent = detail.earlyExit ? "本地录像  ·  数据不完整" : "本地录像  ·  数据解析完成";
  }
  if (els.footerRight) {
    els.footerRight.textContent = `${detail.mapTitle || "澄海3C"}  /  录像分析工作台`;
  }
}

function syncApmTabs() {
  document.querySelectorAll("[data-action='apm-mode']").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === state.apmMode);
  });
}

function renderApmStats(detail) {
  if (!els.apmStats) return;
  const players = detail?.players || [];
  if (!players.length) {
    els.apmStats.innerHTML = "";
    return;
  }
  if (state.apmMode === "player") {
    const player = focusedPlayer(detail);
    const leaveMap = buildLeaveTimeMap(detail);
    const durationMs = getPlayerDuration(player, leaveMap, detail.durationMs || 0);
    els.apmStats.innerHTML = `
      <div class="stat-card">
        <div class="label">${escapeHtml(player.displayName)} · 平均 APM</div>
        <strong>${formatNumber(player.averageApm)}</strong>
      </div>
      <div class="stat-card">
        <div class="label">展示范围</div>
        <strong>全场 · ${formatDuration(durationMs || detail.durationMs)}</strong>
      </div>
    `;
    return;
  }
  const light = teamAverageApm(players.filter((player) => getPlayerTeam(player) === "light"));
  const dark = teamAverageApm(players.filter((player) => getPlayerTeam(player) === "dark"));
  els.apmStats.innerHTML = `
    <div class="stat-card gold">
      <div class="label"><span class="swatch"></span>光明阵营 · 平均 APM</div>
      <strong>${light == null ? "-" : formatNumber(light)}</strong>
    </div>
    <div class="stat-card purple">
      <div class="label"><span class="swatch"></span>黑暗阵营 · 平均 APM</div>
      <strong>${dark == null ? "-" : formatNumber(dark)}</strong>
    </div>
  `;
}

function renderApmNote(detail) {
  if (!els.apmNote) return;
  if (state.apmMode === "player") {
    const player = focusedPlayer(detail);
    els.apmNote.textContent = player ? `已聚焦${player.displayName}，其他玩家曲线弱化显示。` : "";
    return;
  }
  const leaveMap = buildLeaveTimeMap(detail);
  const total = detail?.durationMs || 0;
  const early = (detail?.players || []).find((player) => getPlayerDuration(player, leaveMap, total) < total * 0.9);
  if (!early) {
    els.apmNote.textContent = "";
    return;
  }
  els.apmNote.textContent = `${formatTime(leaveMap[early.playerId])}  ${early.displayName}提前离开`;
}

const chartModel = {
  series: [],
  width: 0,
  height: 0,
};

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function findHoveredSeries(mx, my) {
  let best = null;
  let bestDist = Math.max(16, Math.round((chartModel.width || 640) / 40));
  for (const entry of chartModel.series) {
    const points = entry.points;
    for (let i = 1; i < points.length; i++) {
      const dist = distToSegment(mx, my, points[i - 1].x, points[i - 1].y, points[i].x, points[i].y);
      if (dist < bestDist) {
        bestDist = dist;
        best = entry;
      }
    }
  }
  return best;
}

function nearestPoint(entry, mx) {
  let best = entry.points[0];
  let bestDist = Infinity;
  for (const point of entry.points) {
    const dist = Math.abs(point.x - mx);
    if (dist < bestDist) {
      bestDist = dist;
      best = point;
    }
  }
  return best;
}

function setHoveredPlayer(playerId, options = {}) {
  const next = playerId || "";
  const changed = next !== state.hoveredPlayerId;
  if (!changed && !options.cursor && !options.forceDraw) return;
  state.hoveredPlayerId = next;
  if (changed) {
    document.querySelectorAll(".player-row").forEach((row) => {
      const pid = row.dataset.playerId;
      row.classList.toggle("hovered", Boolean(next) && pid === next);
      row.classList.toggle("selected", state.selectedPlayers.has(pid));
    });
  }
  drawApmChart(state.detail, options.cursor);
}

function drawApmChart(detail, cursor = null) {
  const canvas = els.apmChart;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const width = Math.max(320, canvas.clientWidth || canvas.parentElement?.clientWidth || 320);
  const height = Math.max(160, canvas.parentElement?.clientHeight || 200);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const noActions = !detail || detail.earlyExit || !detail.totalActions;
  if (els.apmEmpty) els.apmEmpty.hidden = !noActions;
  if (els.apmChartWrap) els.apmChartWrap.hidden = Boolean(noActions);
  if (els.apmTooltip) els.apmTooltip.hidden = true;
  chartModel.series = [];
  if (noActions) return;

  const players = detail?.players || [];
  const gold = cssVar("--gold") || "#e5be75";
  const purple = cssVar("--purple") || "#b09bee";
  const grid = cssVar("--line") || "#303846";
  const muted = cssVar("--soft") || "#7d899c";
  const text = cssVar("--text") || "#f0f3f8";
  const fontFamily = '"Noto Sans SC", "Microsoft YaHei UI", sans-serif';

  let seriesList = [];
  if (state.apmMode === "faction") {
    const light = players.filter((player) => getPlayerTeam(player) === "light");
    const dark = players.filter((player) => getPlayerTeam(player) === "dark");
    seriesList = [
      { label: "光明阵营", playerId: "team-light", color: gold, fill: true, series: averageSeries(light) },
      { label: "黑暗阵营", playerId: "team-dark", color: purple, fill: true, series: averageSeries(dark) },
    ];
  } else {
    seriesList = players.map((player, index) => ({
      label: player.displayName,
      playerId: player.playerId,
      color: colors[index % colors.length],
      fill: false,
      series: player.apmSeries || [],
    }));
  }

  const allPoints = seriesList.flatMap((entry) => entry.series.map((point) => point.apm));
  const maxY = Math.max(10, ...allPoints, 0);
  const durationMs = Math.max(
    detail?.durationMs || 0,
    ...seriesList.flatMap((entry) => entry.series.map((point) => point.timeMs)),
    1
  );

  const scale = Math.max(1, Math.min(width / 720, height / 240));
  const fontPx = Math.round(12 * scale);
  const padding = {
    left: Math.round(42 * scale),
    right: Math.round(16 * scale),
    top: Math.round(16 * scale),
    bottom: Math.round(28 * scale),
  };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  const originX = padding.left;
  const originY = height - padding.bottom;
  const gridLines = 4;

  ctx.strokeStyle = grid;
  ctx.lineWidth = Math.max(1, scale);
  ctx.font = `${fontPx}px ${fontFamily}`;
  ctx.fillStyle = muted;

  for (let i = 0; i <= gridLines; i++) {
    const y = padding.top + (chartHeight * i) / gridLines;
    ctx.beginPath();
    ctx.moveTo(originX, y);
    ctx.lineTo(width - padding.right, y);
    ctx.stroke();
    ctx.fillText(String(Math.round(maxY - (maxY * i) / gridLines)), Math.round(8 * scale), y + Math.round(4 * scale));
  }

  for (let i = 0; i <= 4; i++) {
    const x = originX + (chartWidth * i) / 4;
    ctx.fillText(formatTime(Math.round((durationMs * i) / 4)), x - Math.round(10 * scale), height - Math.round(8 * scale));
  }

  const visible = [];
  for (const entry of seriesList) {
    if (!entry.series.length) continue;
    const points = entry.series.map((point) => ({
      x: originX + (point.timeMs / durationMs) * chartWidth,
      y: originY - (point.apm / maxY) * chartHeight,
      timeMs: point.timeMs,
      apm: point.apm,
    }));
    visible.push({ ...entry, points });
  }
  chartModel.series = visible;
  chartModel.width = width;
  chartModel.height = height;

  const focusedId = state.apmMode === "player" ? focusedPlayer(detail)?.playerId : "";
  const hoveredId = state.hoveredPlayerId;
  const dimOthers = state.apmMode === "player";

  function strokeSeries(entry, highlight) {
    if (entry.fill && entry.points.length) {
      ctx.beginPath();
      entry.points.forEach((point, index) => {
        if (index === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      });
      ctx.lineTo(entry.points[entry.points.length - 1].x, originY);
      ctx.lineTo(entry.points[0].x, originY);
      ctx.closePath();
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = entry.color;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.beginPath();
    entry.points.forEach((point, index) => {
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    });
    ctx.strokeStyle = entry.color;
    ctx.globalAlpha = highlight || !dimOthers ? 1 : 0.18;
    ctx.lineWidth = (highlight ? 2.8 : 2) * scale;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  const focused = [];
  for (const entry of visible) {
    const highlight = dimOthers && (entry.playerId === focusedId || entry.playerId === hoveredId);
    if (highlight) {
      focused.push(entry);
      continue;
    }
    strokeSeries(entry, false);
  }
  for (const entry of focused) strokeSeries(entry, true);

  const leaveMap = buildLeaveTimeMap(detail);
  const early = (detail?.players || []).find((player) => getPlayerDuration(player, leaveMap, durationMs) < durationMs * 0.9);
  if (early && leaveMap[early.playerId]) {
    const x = originX + (leaveMap[early.playerId] / durationMs) * chartWidth;
    ctx.setLineDash([4 * scale, 4 * scale]);
    ctx.strokeStyle = muted;
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.moveTo(x, padding.top);
    ctx.lineTo(x, originY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  const hovered = visible.find((entry) => entry.playerId === hoveredId) || (dimOthers ? visible.find((entry) => entry.playerId === focusedId) : null);
  if (hovered && cursor) {
    const point = nearestPoint(hovered, cursor.x);
    ctx.strokeStyle = hovered.color;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = Math.max(1, scale);
    ctx.setLineDash([4 * scale, 4 * scale]);
    ctx.beginPath();
    ctx.moveTo(point.x, padding.top);
    ctx.lineTo(point.x, originY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(point.x, point.y, 4.5 * scale, 0, Math.PI * 2);
    ctx.fillStyle = text;
    ctx.fill();
    ctx.strokeStyle = hovered.color;
    ctx.lineWidth = 2 * scale;
    ctx.stroke();

    if (els.apmTooltip) {
      els.apmTooltip.hidden = false;
      els.apmTooltip.innerHTML = `<strong>${escapeHtml(hovered.label)}</strong><span>${formatTime(point.timeMs)} · ${formatNumber(point.apm)} APM</span>`;
      const tipWidth = els.apmTooltip.offsetWidth || 120;
      const left = Math.min(Math.max(8 * scale, point.x - tipWidth / 2), width - tipWidth - 8 * scale);
      const top = Math.max(8 * scale, point.y - 42 * scale);
      els.apmTooltip.style.left = `${left}px`;
      els.apmTooltip.style.top = `${top}px`;
    }
  }
}

function buildLeaveTimeMap(detail) {
  const map = {};
  for (const leave of detail?.leaves ?? []) {
    map[String(leave.playerId)] = leave.timeMs;
  }
  return map;
}

function getPlayerDuration(player, leaveTimeMap, totalDurationMs) {
  const leaveTime = leaveTimeMap[player.playerId];
  if (leaveTime != null && leaveTime > 0 && leaveTime < totalDurationMs) return leaveTime;
  return totalDurationMs;
}

function renderHeroAvatars(player) {
  const heroes = player.hero?.heroes || [];
  if (!heroes.length) {
    const idle = !player.totalActions;
    const title = idle ? "未出英雄（本局无操作）" : "未识别到英雄";
    return `<span class="hero-avatar empty" title="${title}"></span>`;
  }
  return heroes
    .map((hero) => {
      const title = escapeHtml(
        `${hero.name || hero.abbr || ""}${hero.appearTimeMs != null ? ` · ${formatTime(hero.appearTimeMs)}` : ""}`
      );
      if (hero.icon) {
        return `<img class="hero-avatar" src="./heroes/${escapeHtml(hero.icon)}" alt="${escapeHtml(hero.name || "")}" title="${title}" />`;
      }
      const label = escapeHtml(hero.abbr || hero.shortName || "?");
      return `<span class="hero-avatar empty" title="${title}">${label}</span>`;
    })
    .join("");
}

function renderPlayerRow(player, detail, leaveTimeMap, totalDurationMs) {
  const durationMs = getPlayerDuration(player, leaveTimeMap, totalDurationMs);
  const leftEarly = durationMs < totalDurationMs * 0.9;
  const alignBad = player.matchMethod === "unmatched" || player.matchMethod === "w3g-only";
  const pinned = state.selectedPlayers.has(player.playerId);
  const q = searchQuery();
  const nameHit = Boolean(q) && String(player.displayName || "").toLowerCase().includes(q);
  const color = playerColor(detail, player);
  const apmText = formatNumber(player.averageApm);
  return `
    <div class="player-row ${pinned ? "selected" : ""} ${nameHit ? "search-hit" : ""}" data-player-id="${escapeHtml(player.playerId)}">
      <span class="player-bar" style="background:${color}"></span>
      <div class="player-name" title="${escapeHtml(player.displayName)}">
        ${escapeHtml(player.displayName)}${leftEarly ? '<span class="leave-tag"> · 离场</span>' : ""}${alignBad ? '<span class="align-tag">未对齐</span>' : ""}
      </div>
      <div class="hero-avatars">${renderHeroAvatars(player)}</div>
      <div class="player-apm">${apmText}</div>
    </div>
  `;
}

function renderTeamMeta(el, players, team, outcome) {
  if (!el) return;
  if (!players.length) {
    el.textContent = "";
    return;
  }
  const avg = teamAverageApm(players);
  const won = outcome?.winner === team;
  const lost = outcome?.loser === team;
  const result = won ? "胜" : lost ? "负" : "";
  const title =
    outcome?.reason === "leave"
      ? lost
        ? "本方全员先离开"
        : "对方全员先离开"
      : outcome?.reason === "base"
        ? lost
          ? "基地被拆除"
          : "拆除对方基地"
        : "";
  el.innerHTML = `平均 ${avg == null ? "-" : formatNumber(avg)}${
    result ? `   ·   <span class="team-result ${won ? "win" : "loss"}"${title ? ` title="${title}"` : ""}>${result}</span>` : ""
  }`;
}

function renderPlayerRows(detail) {
  const players = detail?.players || [];
  const leaveTimeMap = buildLeaveTimeMap(detail);
  const totalDurationMs = detail?.durationMs || 0;
  const outcome = detail?.outcome || null;
  const lightPlayers = players.filter((player) => getPlayerTeam(player) === "light");
  const darkPlayers = players.filter((player) => getPlayerTeam(player) === "dark");
  if (els.playerCount) els.playerCount.textContent = `${players.length} 人`;
  renderTeamMeta(els.teamLightMeta, lightPlayers, "light", outcome);
  renderTeamMeta(els.teamDarkMeta, darkPlayers, "dark", outcome);
  const noData = '<div class="empty-state">暂无玩家数据。</div>';
  if (els.playerRowsLight) {
    els.playerRowsLight.innerHTML = lightPlayers.length
      ? lightPlayers.map((player) => renderPlayerRow(player, detail, leaveTimeMap, totalDurationMs)).join("")
      : noData;
  }
  if (els.playerRowsDark) {
    els.playerRowsDark.innerHTML = darkPlayers.length
      ? darkPlayers.map((player) => renderPlayerRow(player, detail, leaveTimeMap, totalDurationMs)).join("")
      : noData;
  }
}

function leaveLabel(leave, detail) {
  const total = detail?.durationMs || 0;
  if (total && leave.timeMs < total * 0.9) return "提前离开";
  return "离开比赛";
}

function renderEvents(detail) {
  if (!els.chatList || !els.leaveList) return;
  const chats = detail?.chats || [];
  const leaves = detail?.leaves || [];

  els.chatList.innerHTML = chats.length
    ? chats
        .map(
          (chat) => `
        <div class="event-item" title="${escapeHtml(chat.text || "")}">
          <div class="event-time">${formatTime(chat.timeMs)}</div>
          <div class="event-player">${escapeHtml(chat.displayName || `玩家 ${chat.playerId}`)}</div>
          <div class="event-text">${escapeHtml(chat.text || "")}</div>
        </div>
      `
        )
        .join("")
    : `<div class="empty-state">没有聊天记录。</div>`;

  els.leaveList.innerHTML = leaves.length
    ? leaves
        .map(
          (leave) => `
        <div class="event-item">
          <div class="event-time">${formatTime(leave.timeMs)}</div>
          <div class="event-player">${escapeHtml(leave.displayName || `玩家 ${leave.playerId}`)}</div>
          <div class="event-text">${leaveLabel(leave, detail)}</div>
        </div>
      `
        )
        .join("")
    : `<div class="empty-state">没有离开记录。</div>`;
}

function renderDetail() {
  renderSummary(state.detail);
  renderNotices(state.detail);
  renderApmStats(state.detail);
  renderApmNote(state.detail);
  renderPlayerRows(state.detail);
  renderEvents(state.detail);
  syncApmTabs();
  drawApmChart(state.detail);
}

function renderAll() {
  renderTree();
  renderDetail();
}

function renderFatal(message) {
  if (els.treeMeta) els.treeMeta.textContent = "0";
  els.tree.innerHTML = `<div class="empty-state">${escapeHtml(message)}</div>`;
  els.replayTitle.textContent = "无法启动";
  if (els.replayPath) els.replayPath.textContent = message;
}

function openSettings() {
  if (!els.settingsModal) return;
  els.settingsModal.hidden = false;
  if (els.rootInput) {
    els.rootInput.value = state.config?.replayRoot || "";
    els.rootInput.focus();
  }
}

function closeSettings() {
  if (els.settingsModal) els.settingsModal.hidden = true;
}

function setApmMode(mode) {
  state.apmMode = mode === "player" ? "player" : "faction";
  if (state.apmMode === "faction") {
    state.selectedPlayers.clear();
  } else if (!state.selectedPlayers.size && state.detail?.players?.[0]) {
    state.selectedPlayers = new Set([state.detail.players[0].playerId]);
  }
  renderApmStats(state.detail);
  renderApmNote(state.detail);
  renderPlayerRows(state.detail);
  syncApmTabs();
  drawApmChart(state.detail);
}

function focusPlayer(pid) {
  if (!pid) return;
  state.apmMode = "player";
  state.selectedPlayers = new Set([pid]);
  renderApmStats(state.detail);
  renderApmNote(state.detail);
  renderPlayerRows(state.detail);
  syncApmTabs();
  drawApmChart(state.detail);
}

async function loadTree() {
  state.loadingTree = true;
  renderTree();
  try {
    state.tree = await api.getTree();
    if (!state.selectedPath || !findNodeByPath(state.tree.tree, state.selectedPath)) {
      const firstFile = flattenFiles(state.tree.tree)[0];
      if (firstFile) state.selectedPath = firstFile.path;
    }
    ensureCurrentDir();
    persistState();
    renderTree();
    await loadSelectedReplay(false);
    if (searchQuery()) await runLibrarySearch();
  } catch (error) {
    state.error = error.message;
    if (els.treeMeta) els.treeMeta.textContent = "0";
    els.tree.innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`;
  } finally {
    state.loadingTree = false;
    renderTree();
  }
}

async function loadSelectedReplay(keepStatus = true) {
  const filePath = state.selectedPath;
  if (!filePath) return;
  state.loadingDetail = true;
  if (!keepStatus) setStatus("加载中");
  try {
    state.detail = await api.getReplay(filePath);
    setStatus("已解析");
    persistState();
    if (searchQuery()) rebuildSearchHits([...state.searchHits.values()]);
    renderAll();
  } catch (error) {
    state.detail = null;
    setStatus("错误");
    els.replayTitle.textContent = "加载失败";
    if (els.replayPath) els.replayPath.textContent = error.message;
    renderSummary(null);
    renderNotices(null);
    if (els.apmStats) els.apmStats.innerHTML = "";
    if (els.playerRowsLight) els.playerRowsLight.innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`;
    if (els.playerRowsDark) els.playerRowsDark.innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`;
    if (els.chatList) els.chatList.innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`;
    if (els.leaveList) els.leaveList.innerHTML = "";
  } finally {
    state.loadingDetail = false;
  }
}

els.rootForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const replayRoot = els.rootInput.value.trim();
  if (!replayRoot) return;
  setStatus("保存中");
  try {
    state.config = await api.setReplayRoot(replayRoot);
    els.rootInput.value = state.config.replayRoot || replayRoot;
    closeSettings();
    setStatus("已保存");
    await loadTree();
  } catch (error) {
    setStatus("错误");
    alert(error.message);
  }
});

els.browseRoot?.addEventListener("click", async () => {
  setStatus("选择目录");
  try {
    const result = await api.pickReplayRoot();
    if (result?.canceled) {
      restoreStatus();
      return;
    }
    state.config = result;
    els.rootInput.value = result.replayRoot || "";
    closeSettings();
    setStatus("已保存");
    await loadTree();
  } catch (error) {
    setStatus("错误");
    alert(error.message);
  }
});

els.manageRoot?.addEventListener("click", openSettings);
els.closeSettings?.addEventListener("click", closeSettings);
els.cancelSettings?.addEventListener("click", closeSettings);
els.settingsModal?.addEventListener("click", (event) => {
  if (event.target === els.settingsModal) closeSettings();
});

els.themeLight?.addEventListener("click", () => applyTheme("light", true));
els.themeDark?.addEventListener("click", () => applyTheme("dark", true));

let searchTimer = 0;
async function runLibrarySearch() {
  const q = searchQuery();
  rebuildSearchHits();
  renderTree();
  renderPlayerRows(state.detail);
  if (!q || !api?.searchLibrary) return;
  setStatus("检索中");
  const result = await api.searchLibrary(q);
  if (searchQuery() !== q) return;
  rebuildSearchHits(result.hits || []);
  renderTree();
  renderPlayerRows(state.detail);
  restoreStatus();
}

els.librarySearch?.addEventListener("input", () => {
  state.searchQuery = els.librarySearch.value || "";
  rebuildSearchHits();
  renderTree();
  renderPlayerRows(state.detail);
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    runLibrarySearch().catch(() => {});
  }, 160);
});

els.librarySearch?.addEventListener("keydown", async (event) => {
  if (event.key === "Escape") {
    els.librarySearch.value = "";
    state.searchQuery = "";
    rebuildSearchHits();
    renderTree();
    renderPlayerRows(state.detail);
    return;
  }
  if (event.key !== "Enter") return;
  const q = searchQuery();
  if (!q) return;
  const matchedPlayers = (state.detail?.players || []).filter((player) =>
    String(player.displayName || "").toLowerCase().includes(q)
  );
  if (matchedPlayers.length) {
    focusPlayer(matchedPlayers[0].playerId);
    return;
  }
  const firstHit = state.searchHits.values().next().value;
  if (!firstHit?.path) return;
  state.selectedPath = firstHit.path;
  const parent = parentPathOf(firstHit.path);
  if (dirExists(parent)) state.currentDir = parent;
  persistState();
  renderTree();
  setStatus("加载中");
  await loadSelectedReplay();
});

els.refreshTree.addEventListener("click", async () => {
  setStatus("刷新中");
  await loadTree();
});

async function handleLibraryClick(event) {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;
  const path = target.dataset.path || "";

  if (action === "dir-up") {
    goUpDir();
    return;
  }

  if (action === "enter-dir") {
    if (!path) return;
    enterDir(path);
    return;
  }

  if (action === "select-file") {
    if (!path) return;
    state.selectedPath = path;
    const parent = parentPathOf(path);
    if (dirExists(parent)) state.currentDir = parent;
    persistState();
    renderTree();
    setStatus("加载中");
    await loadSelectedReplay();
  }
}

els.tree.addEventListener("click", (event) => {
  handleLibraryClick(event).catch(() => {});
});
els.rootLabel?.addEventListener("click", (event) => {
  handleLibraryClick(event).catch(() => {});
});
els.dirUp?.addEventListener("click", () => goUpDir());
document.addEventListener("keydown", (event) => {
  if (event.key !== "Backspace" && !(event.key === "ArrowUp" && event.altKey)) return;
  const tag = event.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA") return;
  event.preventDefault();
  goUpDir();
});

let hoverFrame = 0;
els.apmChart?.addEventListener("mousemove", (event) => {
  const rect = els.apmChart.getBoundingClientRect();
  const mx = ((event.clientX - rect.left) / rect.width) * (chartModel.width || rect.width);
  const my = ((event.clientY - rect.top) / rect.height) * (chartModel.height || rect.height);
  const hit = findHoveredSeries(mx, my);
  if (hoverFrame) cancelAnimationFrame(hoverFrame);
  hoverFrame = requestAnimationFrame(() => {
    setHoveredPlayer(hit?.playerId || "", { cursor: { x: mx, y: my }, forceDraw: true });
  });
});

els.apmChart?.addEventListener("mouseleave", () => {
  setHoveredPlayer("", { forceDraw: true });
});

function bindPlayerList(el) {
  el?.addEventListener("mousemove", (event) => {
    const target = event.target.closest("[data-player-id]");
    if (!target) return;
    setHoveredPlayer(target.dataset.playerId, { forceDraw: true });
  });
  el?.addEventListener("mouseleave", () => setHoveredPlayer("", { forceDraw: true }));
  el?.addEventListener("click", (event) => {
    const target = event.target.closest("[data-player-id]");
    if (!target) return;
    focusPlayer(target.dataset.playerId);
  });
}

bindPlayerList(els.playerRowsLight);
bindPlayerList(els.playerRowsDark);

document.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action='apm-mode']");
  if (!target) return;
  setApmMode(target.dataset.mode);
});

window.addEventListener("resize", () => drawApmChart(state.detail));
if (els.apmChartWrap && typeof ResizeObserver !== "undefined") {
  let chartFrame = 0;
  new ResizeObserver(() => {
    if (chartFrame) cancelAnimationFrame(chartFrame);
    chartFrame = requestAnimationFrame(() => drawApmChart(state.detail));
  }).observe(els.apmChartWrap);
}

async function init() {
  if (!api) {
    renderFatal("请通过桌面程序启动：在项目目录运行 npm start");
    setStatus("错误");
    return;
  }

  setStatus("初始化");
  state.config = await api.getConfig();
  applyTheme(state.config.theme || "dark", false);
  if (els.rootInput) els.rootInput.value = state.config.replayRoot || "";
  await loadTree();
  if (state.detail) renderAll();
  setStatus(state.detail ? "已解析" : "就绪");
}

await init();
