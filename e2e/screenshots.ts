import { join } from 'node:path';
import { ROOT, launch, openApp, sleep } from './helpers.ts';

/**
 * Screenshots for the documentation (docs/img), taken from the built application with the demo
 * model. Run `npm run build` first, then `npm run docs:screenshots`.
 */
const out = join(ROOT, 'docs/img');
const browser = await launch();
const app = await openApp(browser);
await app.page.setViewport({ width: 1440, height: 860 });
const shot = async (name: string) => {
  await sleep(400);
  await app.page.screenshot({ path: join(out, `${name}.png`) });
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
