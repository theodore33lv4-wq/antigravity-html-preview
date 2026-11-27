import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const sdkBundlePath = join(
  __dirname,
  'node_modules/@modelcontextprotocol/ext-apps/dist/src/app-with-deps.js',
);
const appScriptPath = join(__dirname, 'viewer-app.js');
const outPath = join(__dirname, '../../mcp/viewer.html');

let sdkCode = readFileSync(sdkBundlePath, 'utf-8').trim();
const exportRe = /export\{([^}]+)\};?$/;
const match = sdkCode.match(exportRe);
if (!match) {
  throw new Error('Could not find trailing export{...} in app-with-deps.js');
}

const mappings = match[1]
  .split(',')
  .map((part) => part.trim())
  .filter(Boolean)
  .map((part) => {
    const m = part.match(/^(\S+)\s+as\s+(\S+)$/);
    return m ? `${m[2]}:${m[1]}` : `${part}:${part}`;
  });

sdkCode =
  sdkCode.replace(exportRe, `const __MCP_SDK__={${mappings.join(',')}};`) +
  '\n';
sdkCode = sdkCode.replace(/<\/script/gi, '<\\/script');

const appScript = readFileSync(appScriptPath, 'utf-8').replace(
  /<\/script/gi,
  '<\\/script',
);

const htmlDoc = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>HTML Preview</title>
  <style>
    :root {
      color-scheme: light;
      --bg: var(--color-background-primary, #f7f7f8);
      --surface: var(--color-background-secondary, #ffffff);
      --subtle: var(--color-background-tertiary, #f0f1f3);
      --fg: var(--color-text-primary, #1f1f1f);
      --fg-muted: var(--color-text-secondary, #5d676f);
      --border: var(--color-border-primary, rgba(0, 0, 0, 0.1));
      --accent: var(--color-ring-primary, #2563eb);
      --danger: var(--color-text-danger, #cb3d3d);
      --warning-bg: var(--color-background-warning, #fef9c3);
      --warning-fg: var(--color-text-warning, #854d0e);
      --font: var(--font-sans, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    :root[data-theme="dark"] {
      color-scheme: dark;
      --bg: var(--color-background-primary, #18181b);
      --surface: var(--color-background-secondary, #202024);
      --subtle: var(--color-background-tertiary, #2a2a30);
      --fg: var(--color-text-primary, #f4f4f5);
      --fg-muted: var(--color-text-secondary, #a1a1aa);
      --border: var(--color-border-primary, rgba(255, 255, 255, 0.12));
      --warning-bg: rgba(234, 179, 8, 0.14);
      --warning-fg: #fde047;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: var(--bg);
      color: var(--fg);
      font-family: var(--font);
      font-size: 13px;
      line-height: 1.4;
    }
    button, input, textarea { font: inherit; color: inherit; }
    button { cursor: pointer; }
    .hidden { display: none !important; }
    .spacer { flex: 1 1 auto; }
    .app {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
    }
    .toolbar {
      flex: 0 0 auto;
      background: var(--surface);
      border-bottom: 1px solid var(--border);
      padding: 6px 8px;
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .file-pill {
      font-family: var(--mono);
      font-size: 12px;
      font-weight: 500;
      max-width: 180px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      padding: 3px 8px;
      border-radius: 6px;
      background: var(--subtle);
      border: 1px solid var(--border);
    }
    .segmented {
      display: inline-flex;
      align-items: center;
      background: var(--subtle);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 2px;
      gap: 2px;
    }
    .seg-btn {
      border: none;
      background: transparent;
      color: var(--fg-muted);
      font-size: 11.5px;
      padding: 2px 8px;
      border-radius: 4px;
      white-space: nowrap;
    }
    .seg-btn:hover { color: var(--fg); }
    .seg-btn.on {
      background: var(--surface);
      color: var(--fg);
      font-weight: 500;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
    }
    .btn {
      border: 1px solid var(--border);
      background: transparent;
      color: var(--fg);
      font-size: 12px;
      padding: 3px 9px;
      border-radius: 6px;
      white-space: nowrap;
    }
    .btn:hover:not(:disabled) { background: var(--subtle); }
    .btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .btn.primary {
      background: var(--accent);
      border-color: transparent;
      color: #ffffff;
    }
    .check-label {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 11.5px;
      color: var(--fg-muted);
      user-select: none;
      cursor: pointer;
    }
    .status-text {
      font-size: 11.5px;
      color: var(--fg-muted);
      white-space: nowrap;
    }
    .banner {
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 10px;
      font-size: 12px;
      border-bottom: 1px solid var(--border);
    }
    .banner.error {
      background: rgba(203, 61, 61, 0.12);
      color: var(--danger);
    }
    .banner.warn {
      background: var(--warning-bg);
      color: var(--warning-fg);
    }
    .banner-close {
      border: none;
      background: transparent;
      color: inherit;
      font-size: 15px;
      line-height: 1;
      padding: 0 4px;
    }
    .main-area {
      flex: 1 1 auto;
      min-height: 0;
      position: relative;
      display: flex;
      width: 100%;
    }
    .loading-state {
      position: absolute;
      inset: 0;
      z-index: 10;
      display: grid;
      place-items: center;
      background: var(--bg);
      color: var(--fg-muted);
      font-size: 13px;
    }
    .workspace {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      width: 100%;
      height: 100%;
    }
    .workspace[data-mode="preview"] .source-pane { display: none; }
    .workspace[data-mode="source"] .preview-pane { display: none; }
    .workspace[data-mode="split"] .source-pane {
      width: 45%;
      border-right: 1px solid var(--border);
    }
    .source-pane {
      flex: 1 1 auto;
      min-width: 0;
      min-height: 0;
      display: flex;
      flex-direction: column;
      background: var(--surface);
    }
    .source-editor {
      flex: 1 1 auto;
      width: 100%;
      height: 100%;
      border: none;
      resize: none;
      outline: none;
      padding: 12px;
      background: transparent;
      color: var(--fg);
      font-family: var(--mono);
      font-size: 12.5px;
      line-height: 1.55;
      tab-size: 2;
    }
    .preview-pane {
      flex: 1 1 auto;
      min-width: 0;
      min-height: 0;
      display: flex;
      background: var(--bg);
    }
    .frame-shell {
      flex: 1 1 auto;
      min-height: 0;
      width: 100%;
      height: 100%;
      overflow: auto;
      display: flex;
      justify-content: center;
      align-items: stretch;
    }
    .frame-shell.viewport-mode {
      padding: 12px;
      align-items: flex-start;
    }
    .frame-wrap {
      width: 100%;
      height: 100%;
      transform-origin: top center;
    }
    .frame-shell.viewport-mode .frame-wrap {
      border-radius: 8px;
      overflow: hidden;
      border: 1px solid var(--border);
      box-shadow: 0 4px 18px rgba(0, 0, 0, 0.14);
      background: #ffffff;
    }
    .render-frame {
      width: 100%;
      height: 100%;
      border: none;
      display: block;
      background: #ffffff;
    }
  </style>
</head>
<body>
  <div class="app">
    <header class="toolbar">
      <span id="file-name" class="file-pill">HTML Preview</span>

      <div class="segmented" role="group" aria-label="视图模式">
        <button type="button" class="seg-btn mode-btn on" data-mode="preview" aria-pressed="true">预览</button>
        <button type="button" class="seg-btn mode-btn" data-mode="source" aria-pressed="false">源码</button>
        <button type="button" class="seg-btn mode-btn" data-mode="split" aria-pressed="false">分屏</button>
      </div>

      <div id="vp-group" class="segmented" role="group" aria-label="视口宽度">
        <button type="button" class="seg-btn vp-btn on" data-vp="fit" aria-pressed="true">适应</button>
        <button type="button" class="seg-btn vp-btn" data-vp="390" aria-pressed="false">390</button>
        <button type="button" class="seg-btn vp-btn" data-vp="768" aria-pressed="false">768</button>
        <button type="button" class="seg-btn vp-btn" data-vp="1280" aria-pressed="false">1280</button>
      </div>

      <label id="scale-wrap" class="check-label hidden">
        <input id="chk-scale" type="checkbox" checked>
        <span>缩放</span>
      </label>

      <button id="btn-reload" type="button" class="btn" title="重新从磁盘读取文件并刷新">刷新</button>
      <button id="btn-save" type="button" class="btn hidden" disabled>已保存</button>

      <span class="spacer"></span>
      <span id="status-text" class="status-text">等待文件…</span>
    </header>

    <div id="error-banner" class="banner error hidden" role="alert">
      <span id="error-text"></span>
      <button id="error-close" type="button" class="banner-close" aria-label="关闭">×</button>
    </div>

    <div id="asset-banner" class="banner warn hidden" role="status">
      <span id="asset-text"></span>
      <button id="asset-close" type="button" class="banner-close" aria-label="关闭">×</button>
    </div>

    <div class="main-area">
      <div id="loading-state" class="loading-state">正在加载 HTML 页面…</div>

      <div id="workspace" class="workspace" data-mode="preview">
        <section class="source-pane" aria-label="HTML 源码">
          <textarea id="source-editor" class="source-editor" spellcheck="false" readonly></textarea>
        </section>
        <section class="preview-pane" aria-label="HTML 渲染预览">
          <div id="frame-shell" class="frame-shell">
            <div id="frame-wrap" class="frame-wrap"></div>
          </div>
        </section>
      </div>
    </div>
  </div>

  <script type="module">
${sdkCode}
${appScript}
  </script>
</body>
</html>
`;

writeFileSync(outPath, htmlDoc, 'utf-8');
console.log('Built viewer.html:', Buffer.byteLength(htmlDoc, 'utf-8'), 'bytes');
