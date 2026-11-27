---
name: preview-html
description: >-
  Open and live-preview local HTML files in Antigravity's side pane using the
  HTML Preview sidecar UI panel. Use when the user asks to preview, render, or
  view an HTML file in the side panel instead of raw source code.
---

# Preview HTML in the Side Pane

This plugin provides the **HTML Preview** sidecar panel (`html-preview/html_preview`) in the auxiliary side pane.

## How to open a preview for the user

1. Verify that the `html-preview` plugin is enabled (and its sidecar is running).
2. Surface a clickable pill using the `sidecar://` link scheme:
   - General panel (scans the active workspace automatically):
     `[HTML Preview](sidecar://html-preview/html_preview/)`
   - Direct link to a specific local HTML file (URL-encode the absolute path in `file`):
     `[Preview <filename>](sidecar://html-preview/html_preview/?file=<url-encoded-path>)`
3. Remind the user they can also open **HTML Preview** anytime from the side pane's `+` menu, paste any local `.html` path into the address bar, browse local folders, or drag & drop an HTML file into the panel.
