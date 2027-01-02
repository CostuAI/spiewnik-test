// Test statycznej wersji GitHub Pages pod podścieżką /spiewnik/:
// ścieżki względne, katalog wygenerowany z books/*.md, edytor przez GitHub Contents API (mock),
// podgląd w przeglądarce, walidacja, pamięć tokenu tylko w sessionStorage i optymistyczna aktualizacja czytnika.
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const tmp = await mkdtemp(path.join(os.tmpdir(), 'spiewnik-pages-'));
const siteDir = path.join(tmp, 'spiewnik');
execFileSync(process.execPath, [path.join(root, 'scripts/build_pages.mjs'), siteDir], { cwd: root, stdio: 'pipe' });

const catalog = JSON.parse(await readFile(path.join(siteDir, 'catalog.json'), 'utf8'));
assert.equal(catalog.books.length, 3);
assert.equal(catalog.songs.length, 1359);
assert.deepEqual(catalog.warnings, []);
assert.equal(JSON.parse((await readFile(path.join(siteDir, 'config.js'), 'utf8')).replace(/^window\.SPIEWNIK_CONFIG = /, '').replace(/;\s*$/, '')).mode, 'static');
const builtManifest = JSON.parse(await readFile(path.join(siteDir, 'manifest.webmanifest'), 'utf8'));
assert.equal(builtManifest.display, 'standalone');
assert.equal(builtManifest.start_url, './');
assert.equal(builtManifest.scope, './');
assert.ok(builtManifest.icons.every(i => i.src.startsWith('./icon-') && i.type === 'image/png'));
assert.ok((await readFile(path.join(siteDir, 'sw.js'), 'utf8')).includes("fetch"));
assert.equal(await readFile(path.join(siteDir, '.nojekyll'), 'utf8'), '');
// wersja w adresach: nowy index.html nigdy nie trafi na stary app.js z pamięci przeglądarki
const builtHtml = await readFile(path.join(siteDir, 'index.html'), 'utf8');
const refs = [...builtHtml.matchAll(/(?:href|src)="\.\/([\w.-]+\.(?:js|css))(\?v=\w+)?"/g)];
assert.ok(refs.length >= 5 && refs.every(m => m[2]), `wszystkie skrypty i style z wersją: ${refs.map(m => m[0]).join(' ')}`);
const version = refs[0][2];
assert.ok(refs.every(m => m[2] === version), 'jedna wersja w całym buildzie');
for (const file of ['app.js', 'editor.js']) {
  const imports = [...(await readFile(path.join(siteDir, file), 'utf8')).matchAll(/from\s+'(\.\/[^']+)'/g)].map(m => m[1]);
  assert.ok(imports.length && imports.every(i => i.endsWith(version)), `importy w ${file} z wersją: ${imports}`);
}
const builtSw = await readFile(path.join(siteDir, 'sw.js'), 'utf8');
assert.ok(builtSw.includes(`'./app.js${version}'`) && builtSw.includes(`-${version.slice(3)}'`), 'service worker: pliki i pamięć w tej samej wersji');

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
let apiRequests = 0;
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) { apiRequests++; res.writeHead(404); res.end(); return; }
    if (!url.pathname.startsWith('/spiewnik/')) { res.writeHead(404); res.end(); return; }
    const rel = decodeURIComponent(url.pathname.slice('/spiewnik/'.length)) || 'index.html';
    const file = path.resolve(siteDir, rel);
    if (!file.startsWith(path.resolve(siteDir) + path.sep)) { res.writeHead(403); res.end(); return; }
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

// Mock GitHub Contents API: GET pobiera plik, PUT tworzy commit z nową treścią i nowym sha.
let fakeSource = await readFile(path.join(root, 'books/spiewnik-plocki.md'), 'utf8');
let fakeSha = 'sha-open-1';
let writes = 0, writesPayload = null;
function installGithubMock(context) {
  return context.route('https://api.github.com/**', async route => {
    const request = route.request();
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'Authorization, Content-Type, Accept, X-GitHub-Api-Version',
      'access-control-allow-methods': 'GET, PUT, OPTIONS',
      'access-control-max-age': '600'
    };
    if (request.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors }); return; }
    const url = new URL(request.url());
    const expectedPath = '/repos/CostuAI/spiewnik/contents/books/spiewnik-plocki.md';
    const json = (status, data) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(data) });
    if (url.pathname !== expectedPath) return json(404, { message: 'Not Found' });
    if (request.headers().authorization !== 'Bearer test-token') return json(401, { message: 'Bad credentials' });
    if (request.method() === 'GET') {
      if (url.searchParams.get('ref') !== 'main') return json(404, { message: 'ref?' });
      return json(200, { type: 'file', name: 'spiewnik-plocki.md', path: 'books/spiewnik-plocki.md', sha: fakeSha, encoding: 'base64', content: Buffer.from(fakeSource, 'utf8').toString('base64') });
    }
    if (request.method() === 'PUT') {
      const body = JSON.parse(request.postData() || '{}');
      if (body.sha !== fakeSha) return json(409, { message: 'sha mismatch' });
      const next = Buffer.from(String(body.content || ''), 'base64').toString('utf8');
      writes++; writesPayload = { body, next };
      fakeSource = next; fakeSha = `sha-save-${writes + 1}`;
      return json(200, { content: { sha: fakeSha, path: 'books/spiewnik-plocki.md' }, commit: { sha: 'commit-' + writes } });
    }
    return json(405, { message: 'Method Not Allowed' });
  });
}

const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await installGithubMock(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !/401 \(Unauthorized\)/.test(message.text())) errors.push(message.text()); });
  await page.goto(base + '/spiewnik/');
  await page.waitForSelector('.song-card');
  assert.equal(await page.evaluate(() => window.SPIEWNIK_CONFIG?.mode), 'static');
  assert.equal(await page.evaluate(() => document.styleSheets.length), 3, 'style z podścieżki załadowane');
  assert.equal(await page.locator('.book-section').count(), 3);
  assert.equal(await page.locator('.song-card').count(), 1359);
  assert.match(await page.locator('#summary').innerText(), /1359/);

  // PWA pod podścieżką: manifest, ikony, service worker i przycisk instalacji na dole Ustawień.
  const pwa = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]');
    const response = await fetch(link.href);
    const manifest = await response.json();
    const icons = await Promise.all(manifest.icons.map(async icon => {
      const res = await fetch(new URL(icon.src, link.href));
      return { sizes: icon.sizes, status: res.status, type: res.headers.get('content-type') };
    }));
    const registration = await Promise.race([navigator.serviceWorker.ready, new Promise(resolve => setTimeout(() => resolve(null), 8000))]);
    let precached = false;
    if (registration) {
      const keys = await caches.keys();
      for (const key of keys) { const cache = await caches.open(key); if (await cache.match(location.origin + '/spiewnik/index.html')) precached = true; }
    }
    return { href: link.href, manifest, icons, scope: registration?.scope, active: Boolean(registration?.active), precached };
  });
  assert.equal(pwa.href, base + '/spiewnik/manifest.webmanifest');
  assert.equal(pwa.manifest.display, 'standalone');
  assert.equal(pwa.scope, base + '/spiewnik/');
  assert.equal(pwa.active, true, 'service worker aktywny w podścieżce');
  assert.equal(pwa.precached, true, 'powłoka aplikacji w pamięci podręcznej');
  assert.deepEqual(pwa.icons.map(i => [i.sizes, i.status, i.type]), [['192x192', 200, 'image/png'], ['512x512', 200, 'image/png'], ['512x512', 200, 'image/png']]);
  await page.locator('#settingsOpen').click();
  assert.equal(await page.locator('#settingsDone').count(), 0);
  assert.equal(await page.locator('#settings > *').last().getAttribute('id'), 'installApp');
  assert.match(await page.locator('#installApp').innerText(), /Zainstaluj jako aplikację/);
  await page.locator('#settingsClose').click();

  await page.locator('.song-link[href="#moj%3A1"]').click();
  await page.waitForSelector('#reader[open]');
  await page.waitForSelector('.song-section');
  assert.equal(await page.locator('#readerLabel').innerText(), '1. Albowiem tak Bóg umiłował świat');
  assert.ok(await page.locator('.chords').count() > 0);

  // okno tokenu w trybie statycznym
  await page.locator('#editSong').click();
  await page.waitForSelector('#passwordDialog[open]');
  assert.equal(await page.locator('#passwordTitle').innerText(), 'Podaj token GitHub');
  assert.equal(await page.locator('#passwordIntro, #tokenHelp').count(), 0, 'logowanie bez opisów — tylko pole z podpowiedzią');
  assert.equal(await page.locator('.editor-help').count(), 1, 'pomoc do Markdown w edytorze zostaje');
  assert.equal(await page.locator('#editorPassword').getAttribute('placeholder'), 'github_pat_…');
  assert.equal(await page.locator('#passwordLabel').innerText(), 'Token GitHub (fine-grained)');
  await page.locator('#editorPassword').fill('zly-token');
  await page.locator('#passwordSubmit').click();
  await page.waitForSelector('#passwordError:not([hidden])');
  assert.match(await page.locator('#passwordError').innerText(), /Nieprawidłowy lub wygasły token/);
  assert.equal(await page.locator('#editorDialog[open]').count(), 0);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('spiewnik.editor-token')), null, 'błędny token nie jest zapisywany');

  await page.locator('#editorPassword').fill('test-token');
  await page.locator('#editorPassword').press('Enter');
  await page.waitForSelector('#editorDialog[open]');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('spiewnik.editor-token')), 'test-token', 'token w sessionStorage');
  assert.equal(await page.evaluate(() => localStorage.getItem('spiewnik.editor-token')), null, 'tokenu nie zapisujemy na stałe');
  assert.match(await page.locator('#editorMeta').innerText(), /books\/spiewnik-plocki\.md .*tworzy commit w repozytorium CostuAI\/spiewnik/);
  const raw = await page.locator('#editorText').inputValue();
  assert.match(raw, /^## 1\. Albowiem tak Bóg umiłował świat/);
  assert.match(raw, /\[V1\]/); assert.match(raw, /\[V2\]/);
  assert.ok(!raw.includes('<div'), 'surowy Markdown');
  await page.waitForFunction(() => document.querySelector('#editorPreview .preview-song-title')?.textContent.includes('Albowiem'));
  assert.ok(await page.locator('#editorPreview .chords').count() > 0, 'podgląd z akordami w przeglądarce');
  assert.equal(await page.locator('#editorPreview').evaluate(el => el.textContent.includes('||')), false);

  const edited = raw.replace('## 1. Albowiem tak Bóg umiłował świat', '## 1. Albowiem — po edycji')
    .replace('Albowiem tak Bóg umiłował świat,', 'Albowiem tak Bóg umiłował świat (nowa linia),');
  await page.locator('#editorText').fill(edited);
  await page.waitForFunction(() => document.querySelector('#editorPreview .preview-song-title')?.textContent.includes('Albowiem — po edycji'), null, { timeout: 5000 });
  await page.waitForFunction(() => document.querySelector('#editorPreview')?.textContent.includes('nowa linia'), null, { timeout: 5000 });
  await page.locator('#editorSave').click();
  await page.waitForSelector('#editorDialog', { state: 'hidden' });
  await page.waitForFunction(() => document.getElementById('readerLabel').textContent === '1. Albowiem — po edycji');
  assert.match(await page.locator('#readerLabel').innerText(), /Albowiem — po edycji/);
  assert.equal(await page.locator('.toast').innerText().then(t => t.includes('GitHub Pages')), true, 'komunikat o publikacji Pages');
  assert.equal(writes, 1);
  assert.equal(writesPayload.body.branch, 'main');
  assert.equal(writesPayload.body.sha, 'sha-open-1');
  assert.match(writesPayload.body.message, /^Edycja pieśni 1\./);
  assert.match(writesPayload.next, /^## 1\. Albowiem — po edycji$/m);
  assert.match(writesPayload.next, /nowa linia/);
  assert.match(writesPayload.next, /^## 2\./m, 'reszta pliku śpiewnika nietknięta');
  assert.match(writesPayload.next, /^name: Śpiewnik Płock$/m);
  assert.equal(apiRequests, 0, 'statyczna strona nie woła /api/');

  // ten sam token w tej samej karcie: bez ponownego pytania (także po odświeżeniu)
  await page.locator('#editSong').click();
  await page.waitForSelector('#editorDialog[open]');
  assert.equal(await page.locator('#passwordDialog[open]').count(), 0, 'kolejne wejście bez pytania o token');
  assert.equal(await page.locator('#editorText').inputValue(), edited, 'edytor pobiera już zapisany plik z nowym sha');
  await page.locator('#editorCancel').click();
  assert.equal(await page.locator('#editorDialog[open]').count(), 0);

  await page.goto(base + '/spiewnik/#moj%3A1');
  await page.waitForSelector('#reader[open]');
  await page.waitForSelector('.song-section');
  await page.locator('#editSong').click();
  await page.waitForSelector('#editorDialog[open]');
  assert.equal(await page.locator('#passwordDialog[open]').count(), 0, 'po odświeżeniu karty token nadal pamiętany');

  // błędny nagłówek jest odrzucany lokalnie w przeglądarce, bez PUT do GitHuba
  await page.locator('#editorText').fill(edited.replace('## 1. Albowiem — po edycji', '## 99. Zła zmiana'));
  await page.locator('#editorSave').click();
  await page.waitForSelector('#editorStatus.error:not([hidden])');
  assert.match(await page.locator('#editorStatus').innerText(), /numeru pieśni/);
  assert.equal(writes, 1, 'błędny blok nie trafił do GitHuba');
  assert.equal(await page.locator('#editorDialog[open]').count(), 1);
  await page.locator('#editorText').fill('bez nagłówka pieśni');
  await page.waitForFunction(() => document.querySelector('#editorPreview .preview-warning')?.textContent.length > 0, null, { timeout: 5000 });
  await page.locator('#editorCancel').click();
  assert.equal(await page.locator('#editorDialog[open]').count(), 1, 'niezapisane zmiany wymagają potwierdzenia');
  await page.locator('#editorCancel').click();
  await page.waitForSelector('#editorDialog', { state: 'hidden' });
  assert.deepEqual(errors, [], 'brak błędów JS/konsoli na Pages');
  await context.close();

  // nowa karta (nowa sesja) znowu pyta o token
  const freshContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await installGithubMock(freshContext);
  const fresh = await freshContext.newPage();
  const freshErrors = []; fresh.on('pageerror', error => freshErrors.push(error.message));
  await fresh.goto(base + '/spiewnik/#moj%3A1');
  await fresh.waitForSelector('#reader[open]');
  await fresh.waitForSelector('.song-section');
  assert.equal(await fresh.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await fresh.locator('#editSong').tap();
  await fresh.waitForSelector('#passwordDialog[open]');
  assert.equal(await fresh.locator('#editorDialog[open]').count(), 0, 'nowa karta nie ma tokenu z poprzedniej');
  await fresh.locator('#passwordCancel').tap();
  assert.deepEqual(freshErrors, []);
  await freshContext.close();

  assert.equal(apiRequests, 0, 'żadne żądanie /api/ nie zostało wysłane');
  console.log('OK: GitHub Pages — podścieżka, katalog 1359 pieśni, mock GitHub API, podgląd i walidacja w przeglądarce, pamięć tokenu sesji, optymistyczna aktualizacja.');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await rm(tmp, { recursive: true, force: true });
}
