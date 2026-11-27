(() => {
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(window.location.search);
  const uiToken = params.get('token') || '';
  const initialFileParam = params.get('file') || '';

  const state = {
    workspaceUris: [],
    workspaceFiles: [],
    recent: [],
    quickDirs: [],
    browseDir: '',
    browseParent: null,
    current: null, // { mountId, rootDir, filePath, fileName, relPath, fileUri, previewUrl }
    blobUrl: null,
    liveReload: true,
    viewport: 'fit', // 'fit' | '390' | '768' | '1280'
    autoScale: true,
    drawerOpen: false,
    drawerTab: 'workspace',
    sse: null,
  };

  // ---------- Host Theme Sync ----------
  function syncScheme() {
    const probe = document.createElement('span');
    probe.style.cssText =
      'position:absolute;visibility:hidden;color:var(--background, #f7f7f8)';
    document.documentElement.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    const nums = (c.match(/[\d.]+/g) || []).map(Number);
    if (nums.length < 3) return;
    const scale = c.startsWith('color(') ? 1 : 255;
    const [r, g, b] = nums.slice(0, 3).map((v) => v / scale);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const theme = lum < 0.5 ? 'dark' : 'light';
    if (document.documentElement.dataset.theme !== theme) {
      document.documentElement.dataset.theme = theme;
    }
  }
  syncScheme();
  new MutationObserver(syncScheme).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style'],
  });

  // ---------- Authenticated Fetch ----------
  async function apiPost(path, body = {}) {
    const fetcher = window.sidecar?.fetch
      ? window.sidecar.fetch.bind(window.sidecar)
      : (url, opts) => {
          const headers = { 'Content-Type': 'application/json' };
          if (uiToken) headers['X-Sidecar-Token'] = uiToken;
          return fetch(url, { ...opts, headers });
        };
    const res = await fetcher(path, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    return data;
  }

  // ---------- UI Helpers ----------
  function showError(msg) {
    $('error-text').textContent = msg;
    $('error-banner').classList.remove('hidden');
  }

  function clearError() {
    $('error-banner').classList.add('hidden');
  }

  function setStatus(text) {
    $('status-text').textContent = text;
  }

  function nowClock() {
    return new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  function setDrawerOpen(open, tab) {
    state.drawerOpen = open;
    $('drawer').classList.toggle('hidden', !open);
    $('btn-drawer').classList.toggle('active', open);
    $('btn-drawer').setAttribute('aria-expanded', String(open));
    if (tab) setDrawerTab(tab);
    updateViewportLayout();
  }

  function setDrawerTab(tab) {
    state.drawerTab = tab;
    document.querySelectorAll('.dtab').forEach((btn) => {
      const active = btn.dataset.dtab === tab;
      btn.classList.toggle('on', active);
      btn.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.dpanel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `dpanel-${tab}`);
    });
    if (tab === 'browse' && !state.browseDir) {
      loadBrowse(state.current?.rootDir || '');
    }
  }

  function renderFileItem({ title, sub, active, icon, onClick }) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `file-item${active ? ' active' : ''}`;
    btn.title = sub || title;

    const top = document.createElement('div');
    top.className = 'file-item-top';

    if (icon) {
      const ic = document.createElement('span');
      ic.textContent = icon;
      ic.style.fontSize = '12px';
      top.appendChild(ic);
    }

    const nameEl = document.createElement('span');
    nameEl.className = 'file-item-name';
    nameEl.textContent = title;
    top.appendChild(nameEl);
    btn.appendChild(top);

    if (sub) {
      const subEl = document.createElement('span');
      subEl.className = 'file-item-sub';
      subEl.textContent = sub;
      btn.appendChild(subEl);
    }

    btn.addEventListener('click', onClick);
    return btn;
  }

  function isCurrentPath(filePath) {
    if (!state.current?.filePath || !filePath) return false;
    return state.current.filePath.toLowerCase() === filePath.toLowerCase();
  }

  // ---------- Workspace / Recent / Browse Rendering ----------
  function renderWorkspaceList() {
    const container = $('ws-list');
    container.innerHTML = '';
    const q = ($('ws-filter').value || '').trim().toLowerCase();
    const list = q
      ? state.workspaceFiles.filter(
          (f) =>
            f.name.toLowerCase().includes(q) ||
            f.relPath.toLowerCase().includes(q),
        )
      : state.workspaceFiles;

    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'file-empty';
      empty.textContent = state.workspaceUris.length
        ? q
          ? '没有匹配的 HTML 文件'
          : '当前工作区未找到 .html 文件，可切换到“浏览磁盘”打开其他路径。'
        : '当前对话未绑定工作区，请使用“浏览磁盘”或在顶部粘贴本地路径。';
      container.appendChild(empty);
      return;
    }

    for (const f of list) {
      container.appendChild(
        renderFileItem({
          title: f.name,
          sub: f.relPath,
          active: isCurrentPath(f.path),
          icon: '📄',
          onClick: () => openLocalPath(f.path, f.rootDir),
        }),
      );
    }
  }

  function renderRecentList() {
    const container = $('recent-list');
    container.innerHTML = '';
    if (!state.recent.length) {
      const empty = document.createElement('div');
      empty.className = 'file-empty';
      empty.textContent = '暂无最近打开的 HTML 文件';
      container.appendChild(empty);
      return;
    }
    for (const item of state.recent) {
      container.appendChild(
        renderFileItem({
          title: item.name,
          sub: item.path,
          active: isCurrentPath(item.path),
          icon: '🕒',
          onClick: () => openLocalPath(item.path),
        }),
      );
    }
  }

  function renderEmptyQuickList() {
    const wrap = $('empty-quick-section');
    const listEl = $('empty-quick-list');
    listEl.innerHTML = '';

    const items = state.workspaceFiles.length
      ? state.workspaceFiles.slice(0, 6).map((f) => ({
          title: f.name,
          sub: f.relPath,
          path: f.path,
          rootDir: f.rootDir,
        }))
      : state.recent.slice(0, 6).map((r) => ({
          title: r.name,
          sub: r.path,
          path: r.path,
        }));

    if (!items.length) {
      wrap.classList.add('hidden');
      return;
    }

    $('empty-list-title').textContent = state.workspaceFiles.length
      ? '当前工作区 HTML'
      : '最近打开';
    wrap.classList.remove('hidden');

    for (const item of items) {
      listEl.appendChild(
        renderFileItem({
          title: item.title,
          sub: item.sub,
          icon: '📄',
          onClick: () => openLocalPath(item.path, item.rootDir),
        }),
      );
    }
  }

  async function loadBrowse(dir) {
    try {
      const res = await apiPost('/api/browse', { dir });
      state.browseDir = res.dir;
      state.browseParent = res.parent;

      const cwdEl = $('browse-cwd');
      cwdEl.textContent = res.dir;
      cwdEl.title = res.dir;
      $('btn-browse-up').disabled = !res.parent;

      const quickEl = $('browse-quick');
      quickEl.innerHTML = '';
      for (const q of res.quickDirs || []) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip';
        chip.textContent = q.label;
        chip.addEventListener('click', () => loadBrowse(q.path));
        quickEl.appendChild(chip);
      }
      for (const d of res.drives || []) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip';
        chip.textContent = d.replace(/\\$/, '');
        chip.addEventListener('click', () => loadBrowse(d));
        quickEl.appendChild(chip);
      }

      const listEl = $('browse-list');
      listEl.innerHTML = '';

      if (!res.dirs.length && !res.files.length) {
        const empty = document.createElement('div');
        empty.className = 'file-empty';
        empty.textContent = '此目录为空（仅展示子文件夹与 .html 文件）';
        listEl.appendChild(empty);
        return;
      }

      for (const f of res.files) {
        listEl.appendChild(
          renderFileItem({
            title: f.name,
            sub: 'HTML 页面',
            active: isCurrentPath(f.path),
            icon: '🌐',
            onClick: () => openLocalPath(f.path),
          }),
        );
      }

      for (const d of res.dirs) {
        listEl.appendChild(
          renderFileItem({
            title: d.name,
            icon: '📁',
            onClick: () => loadBrowse(d.path),
          }),
        );
      }
    } catch (err) {
      showError(err.message);
    }
  }

  // ---------- Mounting, Previewing & Live Reload ----------
  function disconnectSse() {
    if (state.sse) {
      try {
        state.sse.close();
      } catch {}
      state.sse = null;
    }
  }

  function connectSse(mountId) {
    disconnectSse();
    if (!state.liveReload || !mountId) return;
    const qs = new URLSearchParams({ mountId });
    if (uiToken) qs.set('token', uiToken);
    const es = new EventSource(`/api/events?${qs.toString()}`);
    es.addEventListener('reload', (ev) => {
      if (!state.liveReload) return;
      let changed = '';
      try {
        changed = JSON.parse(ev.data).file || '';
      } catch {}
      pulseLiveDot();
      reloadFrame(changed ? `已热更新 (${changed})` : '已热更新');
    });
    state.sse = es;
  }

  function pulseLiveDot() {
    const btn = $('btn-live');
    btn.classList.remove('pulse');
    void btn.offsetWidth;
    btn.classList.add('pulse');
    setTimeout(() => btn.classList.remove('pulse'), 500);
  }

  function revokeBlob() {
    if (state.blobUrl) {
      URL.revokeObjectURL(state.blobUrl);
      state.blobUrl = null;
    }
  }

  async function openLocalPath(targetPath, rootDir = '') {
    if (!targetPath || !targetPath.trim()) return;
    clearError();
    setStatus('正在加载…');
    try {
      const res = await apiPost('/api/mount', {
        path: targetPath,
        workspaceUris: state.workspaceUris,
        rootDir,
      });
      revokeBlob();
      state.current = res;
      state.recent = res.recent || state.recent;

      $('path-input').value = res.filePath;
      $('btn-source').disabled = !window.sidecar?.ui?.toggleAuxPane;
      $('empty-state').classList.add('hidden');
      $('frame-shell').classList.remove('hidden');

      const frame = $('preview-frame');
      frame.src = `${res.previewUrl}?_t=${Date.now()}`;

      connectSse(res.mountId);
      setStatus(`已加载 · ${nowClock()}`);
      renderWorkspaceList();
      renderRecentList();
      updateViewportLayout();

      // Auto-close floating drawer on narrow panes after selecting a file.
      if (window.innerWidth <= 580 && state.drawerOpen) {
        setDrawerOpen(false);
      }
    } catch (err) {
      showError(err.message);
      setStatus('打开失败');
    }
  }

  function openDroppedFile(file) {
    if (!file) return;
    clearError();
    disconnectSse();
    revokeBlob();
    state.current = null;

    const blob = new Blob([file], { type: 'text/html; charset=utf-8' });
    state.blobUrl = URL.createObjectURL(blob);

    $('path-input').value = file.name;
    $('btn-source').disabled = true;
    $('empty-state').classList.add('hidden');
    $('frame-shell').classList.remove('hidden');
    $('preview-frame').src = state.blobUrl;

    setStatus(`单文件预览 · ${file.name}`);
    updateViewportLayout();
    if (window.innerWidth <= 580 && state.drawerOpen) {
      setDrawerOpen(false);
    }
  }

  function reloadFrame(reason = '已刷新') {
    const frame = $('preview-frame');
    if (state.current) {
      const btn = $('btn-refresh');
      btn.classList.remove('spinning');
      void btn.offsetWidth;
      btn.classList.add('spinning');
      frame.src = `${state.current.previewUrl}?_t=${Date.now()}`;
      setStatus(`${reason} · ${nowClock()}`);
    } else if (state.blobUrl) {
      frame.src = state.blobUrl;
      setStatus(`${reason} · ${nowClock()}`);
    }
  }

  // ---------- Viewport & Scaling ----------
  function updateViewportLayout() {
    const shell = $('frame-shell');
    const wrap = $('frame-wrap');
    const scaleWrap = $('scale-wrap');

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

    const availW = Math.max(200, shell.clientWidth - 28);
    const availH = Math.max(240, shell.clientHeight - 28);
    const scale =
      state.autoScale && targetWidth > availW ? availW / targetWidth : 1;

    wrap.style.width = `${targetWidth}px`;
    wrap.style.height = `${Math.round(availH / scale)}px`;
    wrap.style.transform = scale < 1 ? `scale(${scale})` : '';
  }

  window.addEventListener('resize', updateViewportLayout);

  // ---------- Workspace Scanning ----------
  async function scanWorkspace({ autoOpen = false } = {}) {
    try {
      const res = await apiPost('/api/scan', {
        workspaceUris: state.workspaceUris,
      });
      state.workspaceFiles = res.files || [];
      state.recent = res.recent || [];
      state.quickDirs = res.quickDirs || [];
      renderWorkspaceList();
      renderRecentList();
      renderEmptyQuickList();

      if (autoOpen && !state.current && !state.blobUrl) {
        if (initialFileParam) {
          await openLocalPath(initialFileParam);
        } else if (state.workspaceFiles.length > 0) {
          const first = state.workspaceFiles[0];
          await openLocalPath(first.path, first.rootDir);
        }
      }
    } catch (err) {
      showError(err.message);
    }
  }

  // ---------- Event Wiring ----------
  $('btn-drawer').addEventListener('click', () =>
    setDrawerOpen(!state.drawerOpen),
  );
  $('btn-drawer-close').addEventListener('click', () => setDrawerOpen(false));
  $('btn-rescan').addEventListener('click', () => scanWorkspace());
  $('btn-refresh').addEventListener('click', () => reloadFrame('已刷新'));
  $('error-close').addEventListener('click', clearError);

  $('path-form').addEventListener('submit', (e) => {
    e.preventDefault();
    openLocalPath($('path-input').value);
  });

  $('btn-live').addEventListener('click', () => {
    state.liveReload = !state.liveReload;
    const btn = $('btn-live');
    btn.classList.toggle('on', state.liveReload);
    btn.setAttribute('aria-pressed', String(state.liveReload));
    if (state.liveReload && state.current) {
      connectSse(state.current.mountId);
      setStatus('自动刷新已开启');
    } else {
      disconnectSse();
      setStatus('自动刷新已暂停');
    }
  });

  $('btn-source').addEventListener('click', () => {
    if (!state.current?.fileUri || !window.sidecar?.ui?.toggleAuxPane) return;
    window.sidecar.ui.toggleAuxPane({
      tabType: 'fileView',
      uri: state.current.fileUri,
    });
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

  document.querySelectorAll('.dtab').forEach((btn) => {
    btn.addEventListener('click', () => setDrawerTab(btn.dataset.dtab));
  });

  $('ws-filter').addEventListener('input', renderWorkspaceList);
  $('btn-browse-up').addEventListener('click', () => {
    if (state.browseParent) loadBrowse(state.browseParent);
  });

  $('btn-empty-browse').addEventListener('click', () =>
    setDrawerOpen(true, 'browse'),
  );

  $('local-file-input').addEventListener('change', (e) => {
    openDroppedFile(e.target.files?.[0]);
    e.target.value = '';
  });
  $('empty-file-input').addEventListener('change', (e) => {
    openDroppedFile(e.target.files?.[0]);
    e.target.value = '';
  });

  // Drag & drop HTML file onto stage
  let dragDepth = 0;
  const stage = $('stage');
  stage.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    $('drop-overlay').classList.remove('hidden');
  });
  stage.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  stage.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) $('drop-overlay').classList.add('hidden');
  });
  stage.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('drop-overlay').classList.add('hidden');
    const file = e.dataTransfer?.files?.[0];
    if (file) openDroppedFile(file);
  });

  // Keyboard shortcut: Ctrl/Cmd + R refreshes preview frame instead of whole shell
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') {
      e.preventDefault();
      reloadFrame('已刷新');
    }
  });

  // ---------- Startup ----------
  async function init() {
    if (window.sidecar?.onWorkspaceChange) {
      let firstWorkspace = true;
      window.sidecar.onWorkspaceChange((uris) => {
        state.workspaceUris = Array.isArray(uris) ? uris : [];
        scanWorkspace({ autoOpen: firstWorkspace });
        firstWorkspace = false;
      });
      // Fallback in case workspace push takes a moment or is empty.
      setTimeout(() => {
        if (firstWorkspace) {
          firstWorkspace = false;
          scanWorkspace({ autoOpen: true });
        }
      }, 600);
    } else {
      await scanWorkspace({ autoOpen: true });
    }
  }

  init();
})();
