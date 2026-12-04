# Canvas Web

Run `npm run build:web` then `npm run serve:web` from this project.
Open http://127.0.0.1:5174/canvas.html . The server listens on loopback only.
Development: `npm run dev:web`.

The web build shares the Canvas UI and local workflow engine with the extension. It supports projects, autosave, JSON import/export, clipboard nodes, inspector and local processing. Data is stored in IndexedDB for this exact web origin and is separate from installed-extension data. Transfer projects using JSON export/import; choose local reference images as needed.

It has no privileged extension bridge. Flow scanning and browser-driven Flow generation require the installed extension. Do not treat a successful local workflow as a successful provider generation.

Prompt readback fix: normalize whitespace introduced by ProseMirror paragraph layout, compare the complete remaining text in order, reject empty/truncated/altered prompts. Live observed DOM (6920 chars) matches original (6586 chars) after whitespace normalization. Actual installed submission after this fix remains unverified.

Browser verification: local Text -> Extract -> Condition -> Wait -> Output completed, false branch skipped. Duplicate project and copy/paste via toolbar succeeded. Reload preserved the copied project and its 7 nodes.
