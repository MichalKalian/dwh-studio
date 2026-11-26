// Copies the single-file build to dwh-studio.html in the repository root. That file is committed,
// so anyone who clones the repository can open the app with a double-click – no npm needed.
import { copyFileSync } from 'node:fs';

copyFileSync(new URL('../dist/index.html', import.meta.url), new URL('../dwh-studio.html', import.meta.url));
console.log('dwh-studio.html aktualizován.');
