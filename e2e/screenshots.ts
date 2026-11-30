import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, launch, openApp, sleep } from './helpers.ts';

/**
 * Screenshots for the documentation (docs/img), taken from the built application with the demo
 * model. Run `npm run build` first, then `npm run docs:screenshots`.
 */
// `npm run docs:screenshots -- en` takes the same screenshots in another language into docs/img/<language>.
// The script drives the Czech application and switches the language only for the moment of the screenshot.
const language = process.argv[2] ?? 'cs';
const out = language === 'cs' ? join(ROOT, 'docs/img') : join(ROOT, 'docs/img', language);
mkdirSync(out, { recursive: true });
const browser = await launch();
const app = await openApp(browser);
await app.page.setViewport({ width: 1440, height: 860 });
const shot = async (name: string) => {
  if (language !== 'cs') await app.select('.language-select', language);
  await sleep(400);
  await app.page.screenshot({ path: join(out, `${name}.png`) });
  if (language !== 'cs') await app.select('.language-select', 'cs');
  console.log(name);
};
const openItem = (code: string) => app.page.evaluate((c) => ([...document.querySelectorAll('.table-item')].find((x) => x.textContent!.includes(c)) as HTMLElement).click(), code);

await shot('uvod');
await app.click('Vyzkoušet demo');
await shot('diagram');
await app.setValue('.find-table', 'CUST');
await shot('diagram-vyber');
await app.select('.diagram-toolbar select', '_lineage');
await shot('datova-linie');

await app.click('Tabulky');
await openItem('CUST');
await shot('tabulka');
await app.click('Tok dat');
await shot('tok-dat');
await app.click('Dopad změny');
await shot('dopad-zmeny');
await app.click('Sloupce');
await app.setValue('.view-bar input', 'CUST_NUM');
await app.page.$eval('.usage-grid tr.usage-row', (r) => (r as HTMLElement).click()).catch(() => undefined);
await shot('sloupce');

await app.click('Mappingy');
await openItem('CORE_CUST_MERGE');
await shot('mapping');

await app.click('Výstupy');
await app.click('Generované SQL');
await shot('sql');
await app.click('Dokumentace');
await shot('dokumentace');
await app.useLocalEngine();
await app.runTest();
await shot('test');

await app.click('Kontrola');
await shot('kontrola');
await browser.close();
