import { copyFile } from 'node:fs/promises';

// Sites static hosting requires dist/index.html. Keep it byte-for-byte aligned
// with canvas.html so both the root route and /canvas route open the same app.
await copyFile('web-dist/canvas.html', 'web-dist/index.html');
