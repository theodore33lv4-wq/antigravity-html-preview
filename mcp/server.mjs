/**
 * Zero-dependency MCP stdio server providing a custom MCP App file viewer
 * (`type: "file"`, extensions: [".html", ".htm"]) for Antigravity Desktop App.
 *
 * When a user clicks any `.html` or `.htm` file link in chat or in the Files
 * panel, Antigravity invokes `view_html_file` with an opaque
 * `antigravity-file://<uuid>/<name>` URI and mounts `ui://html-preview/file-viewer.html`
 * directly in the side panel instead of the raw source viewer.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const VIEWER_HTML_PATH = join(__dirname, 'viewer.html');
const APP_URI = 'ui://html-preview/file-viewer.html';
const APP_MIME = 'text/html;profile=mcp-app';

const RESOURCE_META = {
  ui: {
    prefersBorder: false,
    csp: {
      resourceDomains: [
        'https://www.gstatic.com',
        'https://cdn.tailwindcss.com',
        'https://cdn.jsdelivr.net',
        'https://unpkg.com',
        'https://cdnjs.cloudflare.com',
        'https://fonts.googleapis.com',
        'https://fonts.gstatic.com',
      ],
    },
  },
};

const TOOLS = [
  {
    name: 'view_html_file',
    title: 'HTML Preview',
    description:
      'Render .html and .htm files directly as live web pages in the side panel, with source view, optional save, and responsive viewport controls.',
    inputSchema: {
      type: 'object',
      properties: {
        file: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            resourceUri: { type: 'string' },
          },
        },
      },
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
        visibility: ['app'],
      },
      'ui/resourceUri': APP_URI,
      'com.google.antigravity/ui': {
        entrypoints: [
          {
            type: 'file',
            title: 'HTML Preview',
            extensions: ['.html', '.htm'],
          },
        ],
      },
    },
  },
];

const RESOURCES = [
  {
    uri: APP_URI,
    name: 'HTML File Viewer',
    description: 'Interactive HTML preview and source viewer for .html/.htm files.',
    mimeType: APP_MIME,
    _meta: RESOURCE_META,
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;

  // Notifications (no id) require no response.
  if (id === undefined || id === null) return;

  try {
    switch (method) {
      case 'initialize': {
        const clientVersion =
          typeof params?.protocolVersion === 'string' && params.protocolVersion
            ? params.protocolVersion
            : '2025-03-26';
        sendResult(id, {
          protocolVersion: clientVersion,
          capabilities: {
            tools: {},
            resources: {},
          },
          serverInfo: {
            name: 'html-preview-viewer',
            version: '1.0.0',
          },
        });
        return;
      }

      case 'ping': {
        sendResult(id, {});
        return;
      }

      case 'tools/list': {
        sendResult(id, { tools: TOOLS });
        return;
      }

      case 'tools/call': {
        const name = params?.name;
        const args = params?.arguments || {};
        if (name !== 'view_html_file') {
          sendError(id, -32602, `Unknown tool: ${name}`);
          return;
        }
        const file = args?.file && typeof args.file === 'object' ? args.file : {};
        const fileName = typeof file.name === 'string' ? file.name : 'document.html';
        sendResult(id, {
          content: [
            {
              type: 'text',
              text: `Opened ${fileName} in HTML Preview.`,
            },
          ],
          structuredContent: {
            file: {
              name: fileName,
              resourceUri:
                typeof file.resourceUri === 'string' ? file.resourceUri : '',
            },
          },
        });
        return;
      }

      case 'resources/list': {
        sendResult(id, { resources: RESOURCES });
        return;
      }

      case 'resources/read': {
        const uri = params?.uri;
        if (uri !== APP_URI) {
          sendError(id, -32002, `Resource not found: ${uri}`);
          return;
        }
        const html = readFileSync(VIEWER_HTML_PATH, 'utf-8');
        sendResult(id, {
          contents: [
            {
              uri: APP_URI,
              mimeType: APP_MIME,
              text: html,
              _meta: RESOURCE_META,
            },
          ],
        });
        return;
      }

      default: {
        sendError(id, -32601, `Method not found: ${method}`);
        return;
      }
    }
  } catch (err) {
    sendError(id, -32603, err?.message || 'Internal error');
  }
}

let buffer = '';
process.stdin.setEncoding('utf-8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    try {
      handleMessage(JSON.parse(line));
    } catch {
      // Ignore malformed line.
    }
  }
});

process.stdin.on('end', () => {
  process.exit(0);
});
