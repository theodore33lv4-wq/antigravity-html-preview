/**
 * HTML Preview Sidecar Backend.
 *
 * Serves the HTML Preview UI shell in Antigravity's auxiliary side pane and
 * mounts local directories under cryptographic random mount IDs so HTML pages
 * render in an iframe with full relative CSS/JS/image/font support plus
 * automatic live-reload over Server-Sent Events (SSE).
 */

import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BIND_HOST = '127.0.0.1';
const IS_WIN = process.platform === 'win32';

const PORT = parseInt(
  process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || process.env.PORT || '0',
  10,
);
const UI_TOKEN = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '';
const DATA_DIR = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR || '';

// Optional integration with Antigravity's bundled sidecar_sdk for /preload.js
// and /_sidecar/* RPC forwarding.
let sdkApp = null;
try {
  const sdkMod = await import('sidecar_sdk');
  if (sdkMod?.SidecarApp) {
    try {
      sdkApp = new sdkMod.SidecarApp();
    } catch {
      // Standalone mode without LS env vars; still fine for local tests.
    }
  }
} catch {
  // Running outside Antigravity's loader.
}

function loadPreloadJs() {
  try {
    if (typeof import.meta.resolve === 'function') {
      const sdkEntry = fileURLToPath(import.meta.resolve('sidecar_sdk'));
      const candidate = join(dirname(sdkEntry), 'preload.js');
      if (existsSync(candidate)) return readFileSync(candidate, 'utf-8');
    }
  } catch {
    // Fall through to well-known location.
  }
  const fallback = join(
    homedir(),
    '.gemini',
    'antigravity',
    'lib',
    'node_modules',
    'sidecar_sdk',
    'preload.js',
  );
  if (existsSync(fallback)) return readFileSync(fallback, 'utf-8');
  return '/* sidecar preload.js unavailable in standalone mode */\n';
}

const PRELOAD_JS = loadPreloadJs();

const SHELL_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'application/javascript; charset=utf-8']],
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xhtml': 'application/xhtml+xml; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.glsl': 'text/plain; charset=utf-8',
  '.frag': 'text/plain; charset=utf-8',
  '.vert': 'text/plain; charset=utf-8',
};

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.cache',
  '.parcel-cache',
  '.turbo',
  'target',
  '.idea',
  '.vscode',
  '.gradle',
  'vendor',
  'bower_components',
  '$RECYCLE.BIN',
  'System Volume Information',
]);

const HTML_EXT_RE = /\.html?$/i;
const MAX_SCAN_DEPTH = 6;
const MAX_SCAN_FILES = 300;
const MAX_MOUNTS = 24;
const MAX_PREVIEW_FILE_BYTES = 50 * 1024 * 1024; // 50 MiB

// ---------------------------------------------------------------------------
// Path & URI helpers
// ---------------------------------------------------------------------------

function normalizeCompare(p) {
  return IS_WIN ? p.toLowerCase() : p;
}

function isInsideDir(targetReal, rootReal) {
  const t = normalizeCompare(targetReal);
  const r = normalizeCompare(rootReal);
  if (t === r) return true;
  const prefix = r.endsWith(sep) ? r : r + sep;
  return t.startsWith(prefix);
}

function uriOrPathToLocal(input) {
  if (typeof input !== 'string') return '';
  let raw = input.trim();
  if (!raw) return '';
  if (
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith("'") && raw.endsWith("'"))
  ) {
    raw = raw.slice(1, -1).trim();
  }
  if (!raw) return '';

  if (/^file:\/\//i.test(raw)) {
    try {
      // Handle percent-encoded Windows drive colon like file:///c%3A/...
      const normalized = raw.replace(
        /^(file:\/\/\/)([a-zA-Z])%3A/i,
        '$1$2:',
      );
      return fileURLToPath(normalized);
    } catch {
      return '';
    }
  }

  if (raw === '~') return homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    return join(homedir(), raw.slice(2));
  }

  // Strip accidental leading slash before Windows drive letter: /C:/foo -> C:/foo
  if (IS_WIN && /^\/[a-zA-Z]:[\\/]/.test(raw)) {
    raw = raw.slice(1);
  }

  return resolve(raw);
}

function toPosixPath(p) {
  return p.split(sep).join('/');
}

function encodePreviewPath(relPosix) {
  return relPosix
    .split('/')
    .filter((s) => s.length > 0)
    .map((s) => encodeURIComponent(s))
    .join('/');
}

function safeRealpath(p) {
  try {
    return realpathSync(p);
  } catch {
    return '';
  }
}

function safeStat(p) {
  try {
    return statSync(p);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Persistent state (recent files)
// ---------------------------------------------------------------------------

function recentFilePath() {
  if (!DATA_DIR) return '';
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    return join(DATA_DIR, 'recent.json');
  } catch {
    return '';
  }
}

function loadRecent() {
  const fp = recentFilePath();
  if (!fp || !existsSync(fp)) return [];
  try {
    const parsed = JSON.parse(readFileSync(fp, 'utf-8'));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => typeof item?.path === 'string' && existsSync(item.path))
      .slice(0, 15);
  } catch {
    return [];
  }
}

function recordRecent(filePath) {
  const fp = recentFilePath();
  if (!fp) return loadRecent();
  const prev = loadRecent().filter(
    (item) => normalizeCompare(item.path) !== normalizeCompare(filePath),
  );
  const next = [
    {
      path: filePath,
      name: basename(filePath),
      dir: dirname(filePath),
      uri: pathToFileURL(filePath).href,
      openedAt: Date.now(),
    },
    ...prev,
  ].slice(0, 15);
  try {
    writeFileSync(fp, JSON.stringify(next, null, 2), 'utf-8');
  } catch {
    // Non-fatal.
  }
  return next;
}

// ---------------------------------------------------------------------------
// Directory mounts + Live Reload watchers (SSE)
// ---------------------------------------------------------------------------

const mountsById = new Map();   // mountId -> Mount
const mountIdByRoot = new Map(); // normalizedRealRoot -> mountId

function createOrGetMount(rootDir) {
  const realRoot = safeRealpath(rootDir);
  if (!realRoot) throw new Error('Directory does not exist');
  const st = safeStat(realRoot);
  if (!st || !st.isDirectory()) throw new Error('Target root is not a directory');

  const key = normalizeCompare(realRoot);
  const existingId = mountIdByRoot.get(key);
  if (existingId && mountsById.has(existingId)) {
    const m = mountsById.get(existingId);
    m.lastUsed = Date.now();
    return m;
  }

  // Evict oldest unused mount if over cap.
  if (mountsById.size >= MAX_MOUNTS) {
    let oldest = null;
    for (const m of mountsById.values()) {
      if (m.clients.size > 0) continue;
      if (!oldest || m.lastUsed < oldest.lastUsed) oldest = m;
    }
    if (oldest) destroyMount(oldest.id);
  }

  const id = randomBytes(16).toString('hex');
  const mount = {
    id,
    rootDir: realRoot,
    key,
    lastUsed: Date.now(),
    clients: new Set(),
    pollTimer: null,
    snapshot: null,
  };
  mountsById.set(id, mount);
  mountIdByRoot.set(key, id);
  return mount;
}

const WATCH_POLL_MS = 600;
const WATCH_MAX_DEPTH = 5;
const WATCH_MAX_FILES = 500;

function snapshotDir(rootDir) {
  const snap = new Map();
  function walk(dir, depth) {
    if (depth > WATCH_MAX_DEPTH || snap.size >= WATCH_MAX_FILES) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (snap.size >= WATCH_MAX_FILES) break;
      const name = entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(name) || name.startsWith('.')) continue;
        walk(join(dir, name), depth + 1);
      } else if (entry.isFile()) {
        const full = join(dir, name);
        const st = safeStat(full);
        if (!st) continue;
        const rel = toPosixPath(relative(rootDir, full));
        snap.set(rel, `${st.mtimeMs}:${st.size}`);
      }
    }
  }
  walk(rootDir, 0);
  return snap;
}

function findFirstDiff(prev, next) {
  for (const [k, v] of next.entries()) {
    if (prev.get(k) !== v) return k;
  }
  for (const k of prev.keys()) {
    if (!next.has(k)) return k;
  }
  return '';
}

function ensureWatcher(mount) {
  if (mount.pollTimer) return;
  mount.snapshot = snapshotDir(mount.rootDir);
  mount.pollTimer = setInterval(() => {
    if (mount.clients.size === 0) {
      stopWatcher(mount);
      return;
    }
    const next = snapshotDir(mount.rootDir);
    const changed = findFirstDiff(mount.snapshot, next);
    mount.snapshot = next;
    if (changed) {
      broadcastSse(mount, 'reload', {
        file: changed,
        ts: Date.now(),
      });
    }
  }, WATCH_POLL_MS);
  mount.pollTimer.unref?.();
}

function stopWatcher(mount) {
  if (mount.pollTimer) {
    clearInterval(mount.pollTimer);
    mount.pollTimer = null;
  }
  mount.snapshot = null;
}

function scheduleWatcherCleanup(mount) {
  if (mount.clients.size === 0) stopWatcher(mount);
}

function destroyMount(id) {
  const m = mountsById.get(id);
  if (!m) return;
  stopWatcher(m);
  for (const res of m.clients) {
    try {
      res.end();
    } catch {}
  }
  m.clients.clear();
  mountsById.delete(id);
  mountIdByRoot.delete(m.key);
}

function broadcastSse(mount, eventName, payload) {
  const msg = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of [...mount.clients]) {
    try {
      res.write(msg);
    } catch {
      mount.clients.delete(res);
    }
  }
  if (mount.clients.size === 0) scheduleWatcherCleanup(mount);
}

// Heartbeat keeps SSE connections fresh across proxies.
const heartbeatTimer = setInterval(() => {
  for (const mount of mountsById.values()) {
    for (const res of [...mount.clients]) {
      try {
        res.write(': ping\n\n');
      } catch {
        mount.clients.delete(res);
      }
    }
    if (mount.clients.size === 0 && mount.pollTimer) {
      scheduleWatcherCleanup(mount);
    }
  }
}, 25_000);
heartbeatTimer.unref?.();

// ---------------------------------------------------------------------------
// Scanning & browsing local directories
// ---------------------------------------------------------------------------

function scanHtmlFilesInRoot(rootDir) {
  const realRoot = safeRealpath(rootDir);
  if (!realRoot) return [];
  const results = [];
  const rootName = basename(realRoot) || realRoot;

  function walk(dir, depth) {
    if (depth > MAX_SCAN_DEPTH || results.length >= MAX_SCAN_FILES) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= MAX_SCAN_FILES) break;
      const name = entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(name) || name.startsWith('.')) continue;
        walk(join(dir, name), depth + 1);
      } else if (entry.isFile() && HTML_EXT_RE.test(name)) {
        const fullPath = join(dir, name);
        const st = safeStat(fullPath);
        if (!st) continue;
        const relPosix = toPosixPath(relative(realRoot, fullPath));
        results.push({
          path: fullPath,
          uri: pathToFileURL(fullPath).href,
          name,
          relPath: relPosix,
          depth: relPosix.split('/').length - 1,
          rootDir: realRoot,
          rootName,
          size: st.size,
          mtimeMs: st.mtimeMs,
        });
      }
    }
  }

  walk(realRoot, 0);

  results.sort((a, b) => {
    const aIdx = a.name.toLowerCase() === 'index.html' ? 0 : 1;
    const bIdx = b.name.toLowerCase() === 'index.html' ? 0 : 1;
    if (a.depth !== b.depth) return a.depth - b.depth;
    if (aIdx !== bIdx) return aIdx - bIdx;
    return b.mtimeMs - a.mtimeMs;
  });

  return results;
}

function getQuickDirs() {
  const home = homedir();
  const candidates = [
    { label: 'Scratch', path: join(home, '.gemini', 'antigravity', 'scratch') },
    { label: 'Desktop', path: join(home, 'Desktop') },
    { label: 'Documents', path: join(home, 'Documents') },
    { label: 'Downloads', path: join(home, 'Downloads') },
    { label: 'Home', path: home },
  ];
  return candidates.filter((c) => {
    const st = safeStat(c.path);
    return Boolean(st && st.isDirectory());
  });
}

function getWindowsDrives() {
  if (!IS_WIN) return ['/'];
  const drives = [];
  for (let code = 67; code <= 90; code++) {
    const drive = `${String.fromCharCode(code)}:\\`;
    if (existsSync(drive)) drives.push(drive);
  }
  return drives;
}

function browseDirectory(inputDir) {
  let targetDir = uriOrPathToLocal(inputDir || '');
  if (!targetDir) {
    const quick = getQuickDirs();
    targetDir = quick[0]?.path || homedir();
  }

  const st = safeStat(targetDir);
  if (!st) throw new Error(`路径不存在: ${targetDir}`);
  if (st.isFile()) targetDir = dirname(targetDir);

  const realDir = safeRealpath(targetDir) || targetDir;
  const parentDir = dirname(realDir);
  const hasParent = normalizeCompare(parentDir) !== normalizeCompare(realDir);

  let entries = [];
  try {
    entries = readdirSync(realDir, { withFileTypes: true });
  } catch (err) {
    throw new Error(`无法读取目录: ${err.message}`);
  }

  const dirs = [];
  const files = [];

  for (const entry of entries) {
    const name = entry.name;
    if (SKIP_DIRS.has(name)) continue;
    const fullPath = join(realDir, name);
    if (entry.isDirectory()) {
      dirs.push({ name, path: fullPath, type: 'dir' });
    } else if (entry.isFile() && HTML_EXT_RE.test(name)) {
      const fst = safeStat(fullPath);
      files.push({
        name,
        path: fullPath,
        uri: pathToFileURL(fullPath).href,
        type: 'file',
        size: fst?.size ?? 0,
        mtimeMs: fst?.mtimeMs ?? 0,
      });
    }
  }

  dirs.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);

  return {
    dir: realDir,
    parent: hasParent ? parentDir : null,
    dirs,
    files,
    quickDirs: getQuickDirs(),
    drives: getWindowsDrives(),
  };
}

// ---------------------------------------------------------------------------
// Mount target resolution
// ---------------------------------------------------------------------------

function resolveMountForTarget(targetInput, workspaceUris = [], explicitRoot = '') {
  const localPath = uriOrPathToLocal(targetInput);
  if (!localPath) throw new Error('请输入有效的本地 HTML 文件或文件夹路径');
  const st = safeStat(localPath);
  if (!st) throw new Error(`找不到路径: ${localPath}`);

  let filePath = '';
  let preferredRoot = explicitRoot ? uriOrPathToLocal(explicitRoot) : '';

  if (st.isDirectory()) {
    const realDir = safeRealpath(localPath);
    const indexCandidate = ['index.html', 'index.htm']
      .map((n) => join(realDir, n))
      .find((p) => existsSync(p));
    if (indexCandidate) {
      filePath = indexCandidate;
    } else {
      const scanned = scanHtmlFilesInRoot(realDir);
      if (scanned.length > 0) {
        filePath = scanned[0].path;
      } else {
        throw new Error(`目录内未找到 .html 文件: ${realDir}`);
      }
    }
    if (!preferredRoot) preferredRoot = realDir;
  } else if (st.isFile()) {
    filePath = safeRealpath(localPath) || localPath;
  } else {
    throw new Error('目标不是普通文件或目录');
  }

  // Prefer enclosing active workspace root so relative links like ../assets/ work.
  if (!preferredRoot && Array.isArray(workspaceUris)) {
    const wsRoots = workspaceUris
      .map(uriOrPathToLocal)
      .map(safeRealpath)
      .filter(Boolean);
    for (const root of wsRoots) {
      if (isInsideDir(filePath, root)) {
        preferredRoot = root;
        break;
      }
    }
  }

  if (!preferredRoot) {
    preferredRoot = dirname(filePath);
  }

  // Ensure preferredRoot actually contains filePath; otherwise fall back to file's dir.
  const realRoot = safeRealpath(preferredRoot);
  if (!realRoot || !isInsideDir(filePath, realRoot)) {
    preferredRoot = dirname(filePath);
  }

  const mount = createOrGetMount(preferredRoot);
  const relPosix = toPosixPath(relative(mount.rootDir, filePath));
  const previewUrl = `/preview/${mount.id}/${encodePreviewPath(relPosix)}`;
  const recent = recordRecent(filePath);

  return {
    mountId: mount.id,
    rootDir: mount.rootDir,
    filePath,
    fileName: basename(filePath),
    relPath: relPosix,
    fileUri: pathToFileURL(filePath).href,
    previewUrl,
    recent,
  };
}

// ---------------------------------------------------------------------------
// HTTP Helpers
// ---------------------------------------------------------------------------

function isAuthorized(req, url) {
  if (!UI_TOKEN) return true;
  const provided =
    req.headers['x-sidecar-token'] || url.searchParams.get('token') || '';
  return provided === UI_TOKEN;
}

function sendJson(res, status, obj) {
  const payload = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        rejectBody(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolveBody({});
      try {
        resolveBody(JSON.parse(raw));
      } catch {
        rejectBody(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', rejectBody);
  });
}

function serveMountedFile(res, mount, rawRelPath) {
  mount.lastUsed = Date.now();
  let decodedSegments;
  try {
    decodedSegments = rawRelPath
      .split('/')
      .filter((s) => s.length > 0)
      .map((s) => decodeURIComponent(s));
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad path encoding');
    return;
  }

  for (const seg of decodedSegments) {
    if (seg === '..' || seg === '.' || seg.includes('\0') || seg.includes('\\')) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
  }

  let candidate = resolve(mount.rootDir, ...decodedSegments);
  let st = safeStat(candidate);
  if (st && st.isDirectory()) {
    const idx = ['index.html', 'index.htm']
      .map((n) => join(candidate, n))
      .find((p) => existsSync(p));
    if (idx) {
      candidate = idx;
      st = safeStat(candidate);
    }
  }

  if (!st || !st.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const realTarget = safeRealpath(candidate);
  if (!realTarget || !isInsideDir(realTarget, mount.rootDir)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  if (st.size > MAX_PREVIEW_FILE_BYTES) {
    res.writeHead(413, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('File too large to preview');
    return;
  }

  const ext = extname(realTarget).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  try {
    const buf = readFileSync(realTarget);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': buf.length,
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buf);
  } catch {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Failed to read file');
  }
}

// ---------------------------------------------------------------------------
// HTTP Server
// ---------------------------------------------------------------------------

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${BIND_HOST}:${PORT || 80}`);
  const pathname = url.pathname;

  // 1. Preload bridge & UI shell static assets
  if (req.method === 'GET' && pathname === '/preload.js') {
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-cache',
    });
    res.end(PRELOAD_JS);
    return;
  }

  if (req.method === 'GET' && SHELL_FILES.has(pathname)) {
    const [filename, contentType] = SHELL_FILES.get(pathname);
    try {
      const content = readFileSync(join(__dirname, filename), 'utf-8');
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
      });
      res.end(content);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
    return;
  }

  // 2. Preview mounted static files: /preview/<mountId>/<rel/path...>
  if (req.method === 'GET' && pathname.startsWith('/preview/')) {
    const rest = pathname.slice('/preview/'.length);
    const slashIdx = rest.indexOf('/');
    const mountId = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
    const relPath = slashIdx === -1 ? '' : rest.slice(slashIdx + 1);
    const mount = mountsById.get(mountId);
    if (!mount) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Preview mount expired or not found. Please re-select the HTML file.');
      return;
    }
    serveMountedFile(res, mount, relPath);
    return;
  }

  // 3. Built-in /_sidecar/* endpoints expected by preload.js
  if (pathname.startsWith('/_sidecar/')) {
    if (!isAuthorized(req, url)) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }
    try {
      const data = await readJsonBody(req);
      if (!sdkApp) {
        sendJson(res, 200, {});
        return;
      }
      if (pathname === '/_sidecar/get-conversation-metadata') {
        sendJson(res, 200, sdkApp.getConversationMetadata(data.conversationId));
        return;
      }
      if (pathname === '/_sidecar/send-message') {
        sendJson(
          res,
          200,
          sdkApp.sendMessage(data.conversationId, data.message, {
            title: data.title,
            projectId: data.projectId,
          }),
        );
        return;
      }
      if (pathname === '/_sidecar/new-conversation') {
        sendJson(
          res,
          200,
          sdkApp.startConversation(data.message, {
            model: data.model,
            projectId: data.projectId,
          }),
        );
        return;
      }
      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return;
  }

  // 4. Authenticated API endpoints
  if (pathname.startsWith('/api/')) {
    if (!isAuthorized(req, url)) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/events') {
      const mountId = url.searchParams.get('mountId') || '';
      const mount = mountsById.get(mountId);
      if (!mount) {
        sendJson(res, 404, { error: 'Unknown mountId' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(`event: ready\ndata: ${JSON.stringify({ mountId })}\n\n`);
      mount.clients.add(res);
      ensureWatcher(mount);
      req.on('close', () => {
        mount.clients.delete(res);
        scheduleWatcherCleanup(mount);
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, { ok: true, mounts: mountsById.size });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/scan') {
      try {
        const data = await readJsonBody(req);
        const uris = Array.isArray(data.workspaceUris) ? data.workspaceUris : [];
        const roots = [];
        const files = [];
        const seenRoots = new Set();

        for (const u of uris) {
          const local = uriOrPathToLocal(u);
          const real = safeRealpath(local);
          if (!real) continue;
          const key = normalizeCompare(real);
          if (seenRoots.has(key)) continue;
          const st = safeStat(real);
          if (!st || !st.isDirectory()) continue;
          seenRoots.add(key);
          roots.push({ path: real, name: basename(real) || real });
          files.push(...scanHtmlFilesInRoot(real));
        }

        sendJson(res, 200, {
          roots,
          files,
          recent: loadRecent(),
          quickDirs: getQuickDirs(),
        });
      } catch (err) {
        sendJson(res, 400, { error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/mount') {
      try {
        const data = await readJsonBody(req);
        const result = resolveMountForTarget(
          data.path || '',
          data.workspaceUris || [],
          data.rootDir || '',
        );
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 400, { error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/browse') {
      try {
        const data = await readJsonBody(req);
        sendJson(res, 200, browseDirectory(data.dir || ''));
      } catch (err) {
        sendJson(res, 400, { error: err.message });
      }
      return;
    }

    sendJson(res, 404, { error: 'API route not found' });
    return;
  }

  // 5. Root-relative asset fallback (e.g. <link href="/css/app.css">)
  //    when requested from an active preview iframe via Referer.
  if (req.method === 'GET' && req.headers.referer) {
    try {
      const refUrl = new URL(req.headers.referer);
      const match = refUrl.pathname.match(/^\/preview\/([0-9a-f]{32})\//);
      if (match) {
        const mount = mountsById.get(match[1]);
        if (mount) {
          serveMountedFile(res, mount, pathname.replace(/^\/+/, ''));
          return;
        }
      }
    } catch {
      // Ignore invalid Referer.
    }
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

function shutdown() {
  clearInterval(heartbeatTimer);
  for (const id of [...mountsById.keys()]) destroyMount(id);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref?.();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, BIND_HOST, () => {
  const addr = server.address();
  console.log(`[html_preview] listening on ${BIND_HOST}:${addr.port}`);
});
