# HTML Preview for Antigravity

A zero-dependency Antigravity desktop plugin that renders `.html` / `.htm` files directly as live web pages inside the side panel instead of showing raw source code.

一个零外部依赖的 Google Antigravity 桌面端插件，让你在侧边栏直接渲染并预览本地 `.html` / `.htm` 网页，而不是只看源码。

## Features / 功能特性

This plugin combines **two complementary viewing modes** in one bundle:

### 1. Click-to-Preview `.html` / `.htm` File Viewer (MCP App `file` Entrypoint)
- **Automatic File Association**: Replaces the default source code viewer when clicking any `.html` or `.htm` file link in chat or in the Files panel.
- **Preview / Source / Split Modes**: Switch between live rendered preview, editable source code (with `Ctrl+S` save when writable), or split view.
- **Self-Contained Media Support**: Inline CSS/JS, SVG, Canvas, Web Audio, `data:` (Base64) and `blob:` images/audio/video render out of the box (up to 10 MiB per file), plus common static frontend CDNs (`gstatic`, `tailwindcss`, `jsdelivr`, `unpkg`, `cdnjs`, `fonts.googleapis.com`).
- **Responsive Viewport Presets**: Fit, 390px, 768px, and 1280px with auto-scaling for narrow side panels.

### 2. Full Multi-File Project Live Preview (Sidecar UI Panel)
- **Full Relative Asset Support**: Serves the selected directory over a local loopback HTTP server (`127.0.0.1`) so relative `.css`, `.js`, ES modules, images, fonts, and root-relative paths load normally.
- **Auto Live Reload**: Watches the mounted directory using lightweight mtime polling (no locked directory handles on Windows) and reloads the iframe over SSE on save.
- **Workspace Auto-Scan & Disk Browser**: Auto-discovers `.html` files in the active workspace, remembers recent files, supports pasting any local path, browsing folders, or drag-and-drop single-file preview.
- **One-Click View Source**: Jump back to Antigravity's native code view anytime.

---

## Installation / 安装方式

Zero build step and zero `npm install` required — all runtime assets are self-contained.

### Option 1: Install via Antigravity CLI (`agy`)
```bash
agy plugin install https://github.com/theodore33lv4-wq/antigravity-html-preview
```

### Option 2: Clone Directly into Global Plugins Directory
- **Windows (PowerShell)**:
  ```powershell
  git clone https://github.com/theodore33lv4-wq/antigravity-html-preview "$env:USERPROFILE\.gemini\config\plugins\html-preview"
  ```
- **macOS / Linux**:
  ```bash
  git clone https://github.com/theodore33lv4-wq/antigravity-html-preview ~/.gemini/config/plugins/html-preview
  ```

Antigravity discovers global plugins automatically. You can verify or toggle it under **Customizations → Installed → HTML Preview**.

### Requirements
- **Antigravity Desktop App** (`v2.34.0+` for MCP App custom file viewer support)
- **Node.js v20+** (for the Sidecar panel; the MCP server also falls back to Antigravity's bundled Node runtime)

---

## Directory Structure / 目录结构

```text
.
├── plugin.json                    # Plugin manifest
├── mcp_config.json                # MCP App custom file viewer server config
├── assets/logo.svg                # Plugin & tab icon
├── skills/preview-html/SKILL.md   # Agent skill for opening HTML Preview
├── mcp/
│   ├── server.mjs                 # Zero-dependency stdio MCP server
│   └── viewer.html                # Pre-bundled single-file MCP App UI
├── sidecars/html_preview/
│   ├── sidecar.json               # Sidecar UI panel manifest
│   ├── package.json
│   ├── main.mjs                   # Loopback static server + SSE live reload
│   ├── index.html
│   ├── styles.css
│   └── app.js
└── src/mcp-viewer/                # Unbundled source & build script for mcp/viewer.html
    ├── package.json
    ├── viewer-app.js
    └── build.mjs
```

---

## Rebuilding `mcp/viewer.html` (For Developers)

If you modify `src/mcp-viewer/viewer-app.js` or `src/mcp-viewer/build.mjs`:

```bash
cd src/mcp-viewer
npm install
npm run build
```

This regenerates `mcp/viewer.html` in place.

## License

MIT
