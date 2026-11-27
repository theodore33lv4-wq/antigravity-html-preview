const {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  applyHostFonts,
} = __MCP_SDK__;

const $ = (id) => document.getElementById(id);

const state = {
  fileName: '',
  resourceUri: '',
  htmlText: '',
  savedText: '',
  mode: 'preview', // 'preview' | 'source' | 'split'
  viewport: 'fit', // 'fit' | '390' | '768' | '1280'
  autoScale: true,
  canWrite: false,
  dirty: false,
  inFlightUri: '',
  lastLoadedUri: '',
  renderSeq: 0,
};

const ANY_RESULT_SCHEMA = {
  '~standard': {
    version: 1,
    vendor: 'html-preview',
    validate: (value) => ({ value }),
  },
};

function setStatus(text) {
  $('status-text').textContent = text;
}

function showError(msg) {
  $('error-text').textContent = msg;
  $('error-banner').classList.remove('hidden');
}

function clearError() {
  $('error-banner').classList.add('hidden');
}

function nowClock() {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function decodeBase64Utf8(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function detectRelativeAssets(html) {
  const found = new Set();
  const re = /<(?:link|script|img|source|audio|video)\b[^>]*?\b(?:href|src)\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const ref = (m[1] || '').trim();
    if (!ref) continue;
    if (/^(?:https?:|data:|blob:|mailto:|tel:|javascript:|#|\/\/)/i.test(ref)) {
      continue;
    }
    found.add(ref);
    if (found.size >= 4) break;
  }
  return [...found];
}

function renderAssetWarning(html) {
  const refs = detectRelativeAssets(html);
  const banner = $('asset-banner');
  if (!refs.length) {
    banner.classList.add('hidden');
    return;
  }
  const preview = refs.slice(0, 3).map((r) => `"${r}"`).join('、');
  const suffix = refs.length > 3 ? ' 等' : '';
  $('asset-text').textContent =
    `检测到相对路径本地资源（${preview}${suffix}）。单文件查看器在安全沙箱中无法读取同目录文件；如需完整加载外部 CSS/JS 及保存自动热更新，可在侧边栏「+」打开 HTML Preview（Sidecar）面板。`;
  banner.classList.remove('hidden');
}

let pendingResizeObserver = null;

function mountIframeWithHtml(html) {
  const seq = ++state.renderSeq;
  const wrap = $('frame-wrap');
  if (pendingResizeObserver) {
    pendingResizeObserver.disconnect();
    pendingResizeObserver = null;
  }
  updateViewportLayout();

  // Wait until the preview container has a committed non-zero layout box before
  // creating and populating the srcdoc iframe (prevents Chromium's blank paint
  // bug on first mount inside a newly shown or background panel).
  const attachFrame = () => {
    if (seq !== state.renderSeq) return;
    if (state.mode === 'source') return;

    const frame = document.createElement('iframe');
    frame.id = 'render-frame';
    frame.className = 'render-frame';
    frame.setAttribute(
      'sandbox',
      'allow-scripts allow-forms allow-modals allow-popups',
    );
    frame.title = state.fileName || 'HTML Preview Frame';
    frame.srcdoc = html;
    wrap.replaceChildren(frame);
  };

  requestAnimationFrame(() => {
    if (seq !== state.renderSeq || state.mode === 'source') return;
    const rect = wrap.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      attachFrame();
      return;
    }
    pendingResizeObserver = new ResizeObserver(() => {
      if (seq !== state.renderSeq) {
        pendingResizeObserver?.disconnect();
        pendingResizeObserver = null;
        return;
      }
      const r = wrap.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        pendingResizeObserver?.disconnect();
        pendingResizeObserver = null;
        requestAnimationFrame(attachFrame);
      }
    });
    pendingResizeObserver.observe(wrap);
  });
}

function updateSaveState() {
  const saveBtn = $('btn-save');
  state.dirty = state.htmlText !== state.savedText;
  saveBtn.classList.toggle('hidden', !state.canWrite);
  saveBtn.disabled = !state.canWrite || !state.dirty || !state.resourceUri;
  saveBtn.classList.toggle('primary', state.dirty);
  saveBtn.textContent = state.dirty ? '保存 *' : '已保存';
}

function setMode(mode) {
  const prevMode = state.mode;
  state.mode = mode;
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    const active = btn.dataset.mode === mode;
    btn.classList.toggle('on', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  const body = $('workspace');
  body.dataset.mode = mode;
  $('vp-group').classList.toggle('hidden', mode === 'source');
  if (mode === 'source') {
    $('scale-wrap').classList.add('hidden');
  } else {
    updateViewportLayout();
    if (prevMode === 'source' && state.htmlText) {
      mountIframeWithHtml(state.htmlText);
    }
  }
}

function updateViewportLayout() {
  const shell = $('frame-shell');
  const wrap = $('frame-wrap');
  const scaleWrap = $('scale-wrap');

  if (state.mode === 'source') return;

  if (state.viewport === 'fit') {
    shell.classList.remove('viewport-mode');
    scaleWrap.classList.add('hidden');
    wrap.style.width = '100%';
    wrap.style.height = '100%';
    wrap.style.transform = '';
    return;
  }

  const targetWidth = Number(state.viewport);
  shell.classList.add('viewport-mode');
  scaleWrap.classList.remove('hidden');

  const availW = Math.max(200, shell.clientWidth - 24);
  const availH = Math.max(220, shell.clientHeight - 24);
  const scale =
    state.autoScale && targetWidth > availW ? availW / targetWidth : 1;

  wrap.style.width = `${targetWidth}px`;
  wrap.style.height = `${Math.round(availH / scale)}px`;
  wrap.style.transform = scale < 1 ? `scale(${scale})` : '';
}

window.addEventListener('resize', updateViewportLayout);

function applyThemeContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.theme = ctx.theme;
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
  if (ctx.styles?.css?.fonts) {
    applyHostFonts(ctx.styles.css.fonts);
  }
  const resCaps = ctx['com.google.antigravity/resources'];
  state.canWrite = Boolean(resCaps && resCaps.write);
  $('source-editor').readOnly = !state.canWrite;
  updateSaveState();
}

const app = new App(
  { name: 'HTML Preview Viewer', version: '1.0.0' },
  {},
  { autoResize: false },
);

async function loadFile(file, { force = false } = {}) {
  if (!file || !file.resourceUri) return;
  if (!force) {
    if (state.inFlightUri === file.resourceUri) return;
    if (state.lastLoadedUri === file.resourceUri && state.htmlText !== '') return;
  }

  state.inFlightUri = file.resourceUri;
  state.fileName = file.name || 'document.html';
  state.resourceUri = file.resourceUri;
  $('file-name').textContent = state.fileName;
  $('file-name').title = state.fileName;
  clearError();
  setStatus('正在读取文件…');

  try {
    const res = await app.readServerResource({ uri: state.resourceUri });
    const item = Array.isArray(res?.contents) ? res.contents[0] : null;
    if (!item) {
      throw new Error('未能读取文件内容');
    }
    const text =
      typeof item.text === 'string'
        ? item.text
        : typeof item.blob === 'string'
          ? decodeBase64Utf8(item.blob)
          : '';

    state.lastLoadedUri = state.resourceUri;
    state.htmlText = text;
    state.savedText = text;
    $('source-editor').value = text;

    $('loading-state').classList.add('hidden');

    renderAssetWarning(text);
    updateSaveState();
    mountIframeWithHtml(text);
    setStatus(`已渲染 · ${nowClock()}`);
  } catch (err) {
    showError(`读取失败：${err?.message || String(err)}`);
    setStatus('加载失败');
  } finally {
    if (state.inFlightUri === file.resourceUri) {
      state.inFlightUri = '';
    }
  }
}

async function saveFile() {
  if (!state.canWrite || !state.resourceUri) return;
  clearError();
  setStatus('正在保存…');
  try {
    await app.request(
      {
        method: 'com.google.antigravity/resources/write',
        params: {
          uri: state.resourceUri,
          text: state.htmlText,
        },
      },
      ANY_RESULT_SCHEMA,
    );
    state.savedText = state.htmlText;
    updateSaveState();
    setStatus(`已保存 · ${nowClock()}`);
  } catch (err) {
    showError(`保存失败：${err?.message || String(err)}`);
    setStatus('保存失败');
  }
}

// Register handlers BEFORE connecting so no notification is missed.
app.ontoolinput = (params) => {
  const file = params?.arguments?.file;
  if (file?.resourceUri) loadFile(file);
};

app.ontoolresult = (result) => {
  const file = result?.structuredContent?.file;
  if (file?.resourceUri) loadFile(file);
};

app.onhostcontextchanged = (ctx) => {
  applyThemeContext(ctx);
};

// Wire toolbar controls
document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => setMode(btn.dataset.mode));
});

document.querySelectorAll('.vp-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.viewport = btn.dataset.vp;
    document.querySelectorAll('.vp-btn').forEach((b) => {
      const active = b === btn;
      b.classList.toggle('on', active);
      b.setAttribute('aria-pressed', String(active));
    });
    updateViewportLayout();
  });
});

$('chk-scale').addEventListener('change', (e) => {
  state.autoScale = e.target.checked;
  updateViewportLayout();
});

$('btn-reload').addEventListener('click', () => {
  if (state.resourceUri) {
    loadFile(
      { name: state.fileName, resourceUri: state.resourceUri },
      { force: true },
    );
  }
});

$('btn-save').addEventListener('click', saveFile);
$('error-close').addEventListener('click', clearError);
$('asset-close').addEventListener('click', () =>
  $('asset-banner').classList.add('hidden'),
);

let editTimer = null;
$('source-editor').addEventListener('input', (e) => {
  state.htmlText = e.target.value;
  updateSaveState();
  if (editTimer) clearTimeout(editTimer);
  editTimer = setTimeout(() => {
    if (state.mode !== 'source') {
      mountIframeWithHtml(state.htmlText);
    }
    renderAssetWarning(state.htmlText);
    setStatus(`实时预览 · ${nowClock()}`);
  }, 250);
});

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    if (state.canWrite && state.dirty) {
      e.preventDefault();
      saveFile();
    }
  }
});

// Connect to host
try {
  await app.connect();
  applyThemeContext(app.getHostContext());
} catch (err) {
  showError(`初始化 MCP App 失败：${err?.message || String(err)}`);
  setStatus('连接失败');
}
