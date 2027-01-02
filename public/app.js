import { normalize, transpose, songSearchText, searchSongs } from './music.js';
import { parseBook, REP_INLINE, REP_PHRASE_OPEN } from './parser.js';
import { extractSongBlock, replaceSongBlock } from './editor.js';

const config = window.SPIEWNIK_CONFIG || { mode: 'local' };
const staticMode = config.mode === 'static';
const repo = { owner: config.repo?.owner || 'CostuAI', name: config.repo?.name || 'spiewnik', branch: config.repo?.branch || 'main' };
const repoSlug = `${repo.owner}/${repo.name}`;
const catalogUrl = config.catalogUrl || './catalog.json';
const editorSessionKey = staticMode ? 'editor-token' : 'editor-password';

const paths = {
  search: '<circle cx="10.8" cy="10.8" r="7.2"/><path d="m16 16 4.5 4.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  system: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor"/>',
  settings: '<path d="M9 4.5 10 2h4l1 2.5 2 .9 2.5-.4 2 3.5L20 10.5v3l1.5 2-2 3.5-2.5-.4-2 .9-1 2.5h-4l-1-2.5-2-.9-2.5.4-2-3.5 1.5-2v-3L2.5 8.5l2-3.5 2.5.4z"/><circle cx="12" cy="12" r="3"/>',
  star: '<path d="m12 3 2.8 5.7 6.3.9-4.5 4.4 1 6.3-5.6-3-5.6 3 1-6.3L3 9.6l6.2-.9z"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  book: '<path d="M3 4c4-1.5 6-1 9 1 3-2 5-2.5 9-1v16c-4-1.5-6-1-9 1-3-2-5-2.5-9-1zM12 5v16"/>',
  arrowLeft: '<path d="m10 5-7 7 7 7M3 12h18"/>',
  arrowRight: '<path d="m14 5 7 7-7 7M21 12H3"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  link: '<path d="m10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0M16 8l1-1a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0" transform="translate(0 1) scale(.94)"/>',
  print: '<path d="M6 8V3h12v5M6 17H3V8h18v9h-3M6 13h12v8H6z"/><path d="M17 10h1"/>',
  music: '<path d="M9 18V5l11-2v13M9 9l11-2"/><ellipse cx="6" cy="18" rx="3" ry="2.5"/><ellipse cx="17" cy="16" rx="3" ry="2.5"/>',
  install: '<path d="M12 3v12m0 0 4-4m-4 4-4-4M4 17v3h16v-3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7v1"/>'
};
function icon(name, filled = false) { return `<svg viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.book}</svg>`; }
document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });
const $ = id => document.getElementById(id);
function stored(key, fallback) { try { return JSON.parse(localStorage.getItem('spiewnik.' + key)) ?? fallback; } catch { return fallback; } }
function save(key, value) { try { localStorage.setItem('spiewnik.' + key, JSON.stringify(value)); } catch { /* tryb prywatny */ } }
function sessionGet(key) { try { return sessionStorage.getItem('spiewnik.' + key); } catch { return null; } }
function sessionSet(key, value) { try { if (value == null) sessionStorage.removeItem('spiewnik.' + key); else sessionStorage.setItem('spiewnik.' + key, value); } catch { /* brak dostępu do sessionStorage */ } }
const preferences = stored('preferences', {});
// Zapamiętujemy ukryte śpiewniki, więc nowy plik .md od razu pojawia się na liście.
let hidden = Array.isArray(preferences.hidden) ? preferences.hidden : null; // null = ustalimy po wczytaniu katalogu
let enabled = [];
let favorites = stored('favorites', []);
if (!Array.isArray(favorites)) favorites = [];
// Motyw: jasny / ciemny / systemowy (stare ustawienie „dark” przenosimy; domyślnie systemowy).
let theme = ['light', 'dark', 'system'].includes(preferences.theme) ? preferences.theme : preferences.dark ? 'dark' : 'system', chords = preferences.chords !== false;
let font = Math.max(14, Math.min(36, Number(preferences.font) || 20));
let sort = ['number', 'title'].includes(preferences.sort) ? preferences.sort : 'number';
let catalog, view = [], current, readerView = [], shift = 0, onlyFavorites = false, timer;
const darkScheme = matchMedia('(prefers-color-scheme: dark)');
const THEMES = { light: ['sun', 'jasny'], dark: ['moon', 'ciemny'], system: ['system', 'systemowy'] }, NEXT_THEME = { light: 'dark', dark: 'system', system: 'light' };
function applyTheme() {
  const dark = theme === 'dark' || (theme === 'system' && darkScheme.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1c2721' : '#344c40');
  const button = document.getElementById('themeToggle'); if (!button) return;
  const [name, label] = THEMES[theme], next = THEMES[NEXT_THEME[theme]][1];
  button.innerHTML = icon(name); button.dataset.theme = theme;
  button.setAttribute('aria-label', `Motyw: ${label}. Przełącz na ${next}`); button.title = `Motyw: ${label} (kliknij: ${next})`;
}
darkScheme.addEventListener('change', () => { if (theme === 'system') applyTheme(); });
applyTheme();
function persist() { save('preferences', { hidden: hidden ?? [], theme, chords, font, sort }); }
function toast(message) { $('toast').textContent = message; $('toast').classList.add('visible'); clearTimeout(timer); timer = setTimeout(() => $('toast').classList.remove('visible'), 2500); }
function element(tag, className, text) { const el = document.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = text; return el; }
function highlighted(text, query) {
  const fragment = document.createDocumentFragment();
  const words = normalize(query).trim().split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length);
  const normalized = normalize(text);
  let offset = 0;
  while (offset < text.length) {
    let start = -1, word;
    for (const w of words) { const n = normalized.indexOf(w, offset); if (n !== -1 && (start === -1 || n < start)) { start = n; word = w; } }
    if (start === -1) { fragment.append(document.createTextNode(text.slice(offset))); break; }
    fragment.append(document.createTextNode(text.slice(offset, start)), element('mark', '', text.slice(start, start + word.length)));
    offset = start + word.length;
  }
  return fragment;
}
function excerpt(song, query) {
  const lines = song.sections.flatMap(section => section.lines).map(line => line.t).filter(Boolean);
  const words = normalize(query).trim().split(/\s+/).filter(Boolean);
  const match = lines.find(text => words.some(w => normalize(text).includes(w)));
  return match || lines[0] || 'Otwórz tekst pieśni';
}
function favButton(song) {
  const b = element('button', 'icon-button' + (favorites.includes(song.id) ? ' selected' : ''));
  b.innerHTML = icon('star', favorites.includes(song.id));
  b.setAttribute('aria-label', (favorites.includes(song.id) ? 'Usuń z ulubionych: ' : 'Dodaj do ulubionych: ') + song.title);
  b.setAttribute('aria-pressed', favorites.includes(song.id));
  b.addEventListener('click', () => toggleFavorite(song)); return b;
}
function toggleFavorite(song) {
  favorites = favorites.includes(song.id) ? favorites.filter(id => id !== song.id) : [...favorites, song.id];
  save('favorites', favorites); render(); if (current) syncReaderFavorite();
}


// Each actual header has one permanent slot in the list. Its visible position
// is clamped between the accumulated top and bottom stacks, in source order.
let headerRows = [], headerFrame;
function layoutHeaders() {
  headerFrame = null;
  if (!headerRows.length) return;
  const bounds = $('results').getBoundingClientRect();
  for (const { heading } of headerRows) heading.style.width = bounds.width + 'px';
  const heights = headerRows.map(({ heading }) => heading.getBoundingClientRect().height);
  headerRows.forEach(({ slot }, i) => { slot.style.height = heights[i] + 'px'; });
  const total = heights.reduce((a, b) => a + b, 0);
  const top = Math.max(0, Math.min(document.querySelector('.search-panel').getBoundingClientRect().bottom, innerHeight - total));
  const natural = headerRows.map(({ slot }) => slot.getBoundingClientRect().top);
  let before = 0;
  headerRows.forEach(({ heading }, i) => {
    const upper = top + before;
    const lower = innerHeight - total + before;
    const y = Math.max(upper, Math.min(natural[i], lower));
    heading.style.left = bounds.left + 'px';
    heading.style.top = y + 'px';
    heading.dataset.pinned = natural[i] < upper ? 'top' : natural[i] > lower ? 'bottom' : 'flow';
    before += heights[i];
  });
}
function queueHeaders() { if (headerFrame == null) headerFrame = requestAnimationFrame(layoutHeaders); }
window.addEventListener('scroll', queueHeaders, { passive: true });
window.addEventListener('resize', queueHeaders);
new ResizeObserver(queueHeaders).observe(document.querySelector('.search-panel'));
function jumpToHeader(slot) {
  const index = headerRows.findIndex(row => row.slot === slot);
  const before = headerRows.slice(0, index).reduce((sum, row) => sum + row.heading.getBoundingClientRect().height, 0);
  const searchHeight = document.querySelector('.search-panel').getBoundingClientRect().height;
  window.scrollTo({ top: scrollY + slot.getBoundingClientRect().top - searchHeight - before, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}

function render() {
  if (!catalog) return;
  enabled = catalog.books.map(b => b.id).filter(id => !hidden.includes(id));
  const query = $('q').value.trim();
  view = searchSongs(catalog.songs, query, enabled, favorites, onlyFavorites, sort);
  const root = $('results'); root.replaceChildren();
  headerRows = [];
  $('clear').hidden = !query;
  $('summary').textContent = query ? `Wyniki dla „${query}” · ${view.length}` : `${onlyFavorites ? 'Ulubione' : 'W bibliotece'} · ${view.length} pieśni`;
  $('activeBooks').textContent = `${enabled.length} z ${catalog.books.length} ${catalog.books.length === 1 ? 'śpiewnika' : 'śpiewników'}`;
  $('favCount').textContent = favorites.length;
  for (const [id, active] of [['allTab', !onlyFavorites], ['favoritesTab', onlyFavorites]]) { $(id).classList.toggle('active', active); $(id).setAttribute('aria-pressed', active); }
  if (!view.length) {
    const empty = element('div', 'empty');
    empty.append(element('h2', '', !enabled.length ? 'Wybierz swój śpiewnik' : onlyFavorites && !query ? 'Zachowaj ulubione pieśni' : 'Spróbuj innych słów'), element('p', '', !enabled.length ? 'Włącz przynajmniej jedno źródło w ustawieniach.' : onlyFavorites && !query ? 'Dotknij gwiazdki obok pieśni, aby mieć ją zawsze pod ręką.' : 'Nie znaleziono pieśni. Możesz szukać bez polskich znaków lub włączyć inne śpiewniki.'));
    const b = element('button', 'button', 'Wybierz śpiewniki'); b.addEventListener('click', showSettings); empty.append(b); root.append(empty); return;
  }
  for (const book of catalog.books) {
    if (!enabled.includes(book.id)) continue;
    const songs = view.filter(s => s.source === book.id);
    if (!songs.length) continue;
    const section = element('section', 'book-section');
    section.id = 'section-' + book.id;
    const heading = element('div', 'section-heading');
    const slot = element('div', 'section-heading-slot');
    heading.tabIndex = 0;
    heading.setAttribute('role', 'button');
    heading.setAttribute('aria-label', `Przejdź do: ${book.name}`);
    heading.addEventListener('click', () => jumpToHeader(slot));
    heading.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); jumpToHeader(slot); } });
    const bookIcon = element('div', 'book-icon'); bookIcon.innerHTML = icon('book');
    const title = element('div'); title.append(element('h2', '', book.name), element('p', '', book.subtitle));
    heading.append(bookIcon, title);
    heading.append(element('span', 'section-count', `${songs.length} / ${book.count}`));
    slot.append(heading); section.append(slot);
    headerRows.push({ slot, heading });
    const list = element('ul', 'song-list');
    for (const song of songs) {
      const card = element('li', 'song-card');
      const link = element('a', 'song-link'); link.href = '#' + encodeURIComponent(song.id);
      link.addEventListener('click', event => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0) { event.preventDefault(); openSong(song.id); } });
      const meta = element('div', 'song-meta'); const name = element('strong'); name.append(highlighted(song.title, query));
      const snippet = element('small'); snippet.append(highlighted(excerpt(song, query), query));
      meta.append(name, snippet); link.append(element('span', 'song-number', song.number.padStart(3, '0')), meta);
      card.append(link, favButton(song)); list.append(card);
    }
    section.append(list);
    root.append(section);
  }
  layoutHeaders();
}
function showSettings() {
  if (!catalog) return;
  const root = $('bookSettings'); root.replaceChildren();
  for (const book of catalog.books) {
    const row = element('div', 'setting-row'); const info = element('div');
    info.append(element('strong', '', book.name), element('small', '', [`${book.count} pieśni`, book.subtitle, book.file].filter(Boolean).join(' · ')));
    if (/^https?:\/\//.test(book.url)) { const link = element('a', 'book-settings-link', 'Oryginalne źródło ↗'); link.href = book.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; info.append(link); }
    const input = element('input'); input.type = 'checkbox'; input.checked = !hidden.includes(book.id); input.setAttribute('role', 'switch'); input.setAttribute('aria-label', `Pokaż ${book.name}`);
    input.addEventListener('change', () => { hidden = input.checked ? hidden.filter(id => id !== book.id) : [...hidden, book.id]; persist(); render(); });
    row.append(info, input); root.append(row);
  }
  $('showChords').checked = chords;
  $('installHelp').hidden = true; updateInstallUi();
  $('importDate').textContent = 'Biblioteka zaktualizowana: ' + new Date(catalog.updatedAt).toLocaleString('pl-PL') + '.';
  const warnings = $('libraryWarnings'); warnings.replaceChildren();
  warnings.hidden = !catalog.warnings?.length;
  if (catalog.warnings?.length) {
    warnings.append(element('strong', '', 'Uwagi do plików śpiewników:'));
    for (const text of catalog.warnings.slice(0, 8)) warnings.append(element('div', '', text));
    if (catalog.warnings.length > 8) warnings.append(element('div', '', `…i ${catalog.warnings.length - 8} kolejnych (zob. dziennik serwera)`));
  }
  $('settings').showModal();
}
function syncReaderFavorite() {
  const selected = favorites.includes(current.id);
  $('readerFav').innerHTML = icon('star', selected); $('readerFav').classList.toggle('selected', selected);
  $('readerFav').setAttribute('aria-label', selected ? 'Usuń z ulubionych' : 'Dodaj do ulubionych');
  $('readerFav').setAttribute('aria-pressed', selected);
}
// --- fragmenty pieśni: pasek na dole, skoki, przełącznik „ref” ---
let sectionEls = [], activeSection = 0, jumpedIndex = -1, refSaved = null, refOrigin = null, lockUntil = 0, lockTimer, scrollFrame;
let pendingRestore = false, restoreTimer = null;
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const chordName = (chord, amount = shift) => transpose(chord, amount);
const chordLabel = (value, amount = shift) => String(value ?? '').split(/\s+/).filter(Boolean).map(chord => chordName(chord, amount)).join(' ');
// Powtórzenie frazy w środku wiersza: „/ fraza /x2” lub „fraza /x2” → [ fraza ] ×2.
// Początek frazy: ukośnik otwierający, koniec poprzedniej frazy albo początek wiersza.
function phrasePlan(text) {
  const closers = [...text.matchAll(REP_INLINE)].map(m => ({ at: m.index, end: m.index + m[0].length, n: m[1] || m[2] || m[3] || m[4] }));
  if (!closers.length) return null;
  const openers = [...text.matchAll(REP_PHRASE_OPEN)].map(m => ({ at: m.index, end: m.index + m[0].length }))
    .filter(o => !closers.some(c => o.at >= c.at && o.at < c.end));
  const plan = { remove: [], starts: [], ends: [] };
  let prev = 0;
  for (const c of closers) {
    const opener = openers.filter(o => o.at >= prev && o.end <= c.at).pop();
    let from = opener ? opener.end : prev;
    if (opener) plan.remove.push([opener.at, opener.end]);
    while (from < c.at && /\s/.test(text[from])) from++;
    plan.starts.push(from); plan.ends.push({ at: c.at, n: c.n }); plan.remove.push([c.at, c.end]);
    prev = c.end;
  }
  return plan;
}
function repBar(end = false) { const bar = element('span', end ? 'rep-bar end' : 'rep-bar start'); bar.setAttribute('aria-hidden', 'true'); return bar; }
// Wiersz (lub jego segmenty z akordami) z nawiasami frazy; offset = położenie fragmentu w całym wierszu.
function lyricPieces(texts, cls) {
  const full = texts.join(''), plan = phrasePlan(full);
  let offset = 0;
  return texts.map((text, index) => {
    const span = element('span', cls), from = offset, to = offset + text.length, last = index === texts.length - 1;
    offset = to;
    if (!plan) { span.textContent = text; return span; }
    const cuts = new Set([from, to]);
    for (const [a, b] of plan.remove) { cuts.add(Math.max(from, Math.min(to, a))); cuts.add(Math.max(from, Math.min(to, b))); }
    for (const p of plan.starts) if (p >= from && (p < to || (last && p === to))) cuts.add(p);
    for (const e of plan.ends) if (e.at > from && e.at <= to || (index === 0 && e.at === 0)) cuts.add(e.at);
    const points = [...cuts].sort((a, b) => a - b);
    points.forEach((p, i) => {
      for (const e of plan.ends) if (e.at === p && (p > from || index === 0) && p <= to) {
        span.append(repBar(true));
        const count = element('span', 'rep-count', '×' + e.n); count.setAttribute('aria-label', `powtórz ${e.n} razy`); span.append(count);
      }
      if (plan.starts.includes(p) && p >= from && (p < to || (last && p === to))) span.append(repBar());
      const next = points[i + 1]; if (next === undefined) return;
      if (!plan.remove.some(([a, b]) => p >= a && next <= b)) span.append(full.slice(p, next));
    });
    return span;
  });
}
function repLine(row, line) {
  if (!line.rep) return row;
  const badge = element('span', 'rep-line', '×' + line.rep); badge.setAttribute('aria-label', `powtórz ${line.rep} razy`);
  row.classList.add('has-rep'); row.prepend(badge); return row;
}
// Fragment pieśni z klamrami powtórzeń wielu wierszy (wspólne dla czytnika i podglądu edytora).
function sectionElement(section, amount, className = 'song-section') {
  const el = element('div', className); el.dataset.kind = section.k;
  el.append(element('div', 'stanza-heading', section.label));
  const blocks = section.repeats ?? [];
  let target = el, block = null;
  section.lines.forEach((line, index) => {
    const start = blocks.find(b => b.from === index);
    if (start && !block) {
      block = start; target = element('div', 'repeat-block');
      const bracket = element('span', 'rep-bracket'); bracket.append(element('span', '', '×' + start.n));
      bracket.setAttribute('aria-label', `powtórz ${start.n} razy`);
      target.append(bracket); el.append(target);
    }
    target.append(lineElement(line, amount));
    if (block && index >= block.to) { block = null; target = el; }
  });
  return el;
}
const hasRepeats = sections => sections.some(s => s.repeats?.length || s.lines.some(l => l.rep));
function lineElement(line, amount = shift) {
  if (line.i) {
    const row = element('div', 'lyric-line instrumental'), ch = element('span', 'chords', line.i.map(chord => chordName(chord, amount)).join(' '));
    ch.setAttribute('aria-label', 'Akordy: ' + ch.textContent); row.append(ch); return row;
  }
  if (line.a) {
    const row = element('div', 'lyric-line above'), texts = lyricPieces(line.a.map(part => part.t), 'seg-text');
    line.a.forEach((part, i) => {
      const seg = element('span', 'seg');
      seg.append(element('span', 'seg-chord', part.c ? chordLabel(part.c, amount) : ''), texts[i]);
      row.append(seg);
    });
    return repLine(row, line);
  }
  const row = element('div', 'lyric-line'); row.append(lyricPieces([line.t], 'lyrics')[0]);
  if (line.r) { const ch = element('span', 'chords', line.r.map(chord => chordName(chord, amount)).join(' ')); ch.setAttribute('aria-label', 'Akordy: ' + ch.textContent); row.append(ch); }
  return repLine(row, line);
}
function renderBody() {
  const body = $('songBody'); body.replaceChildren(); body.classList.toggle('hide-chords', !chords); body.style.setProperty('--song-size', font + 'px');
  let hasChords = false;
  const meta = [current.note, current.capo ? 'capo ' + current.capo : ''].filter(Boolean).join(' | ');
  if (meta) body.append(element('div', 'song-note', meta));
  body.classList.toggle('has-repeats', hasRepeats(current.sections));
  sectionEls = current.sections.map((section, index) => {
    const el = sectionElement(section, shift, 'song-section' + (index === jumpedIndex ? ' jumped' : ''));
    if (section.lines.some(line => line.r || line.i || line.a?.some(p => p.c))) hasChords = true;
    body.append(el); return el;
  });
  $('chordToggle').hidden = !hasChords; $('transposeControl').hidden = !hasChords || !chords;
  $('chordToggle').classList.toggle('active', chords); $('chordToggle').setAttribute('aria-pressed', chords);
  $('transposeValue').textContent = !shift ? 'Tonacja oryginalna' : `${shift > 0 ? '+' : '−'}${Math.abs(shift)} półtonów`;
  $('transposeDown').disabled = shift <= -12; $('transposeUp').disabled = shift >= 12;
  $('fontDown').disabled = font <= 14; $('fontUp').disabled = font >= 36;
}
// Widoczny obszar czytnika kończy się na górnej krawędzi dolnego paska — od niego liczymy środek ekranu.
function viewMetrics() {
  const scroller = $('readerScroll'), box = scroller.getBoundingClientRect(), bar = $('fragmentBar').getBoundingClientRect();
  const bottom = bar.top > box.top ? Math.min(box.bottom, bar.top) : box.bottom;
  return { scroller, top: box.top, height: bottom - box.top };
}
function centeredScrollTop(el) {
  const { scroller, top, height } = viewMetrics(), box = el.getBoundingClientRect();
  const elTop = box.top - top + scroller.scrollTop;
  // Fragment wyższy niż okno: wyrównujemy do góry, żeby nie ucinać początku.
  const target = box.height > height - 32 ? elTop - 16 : elTop + box.height / 2 - height / 2;
  return Math.max(0, target);
}
function detectSection() {
  const { top, height } = viewMetrics(), middle = top + height / 2;
  const index = sectionEls.findIndex(el => el.getBoundingClientRect().bottom >= middle);
  return index < 0 ? Math.max(0, sectionEls.length - 1) : index;
}
function setJumped(index) {
  sectionEls[jumpedIndex]?.classList.remove('jumped');
  jumpedIndex = index; sectionEls[index]?.classList.add('jumped');
}
function menuOpen() { return !$('fragMenu').hidden; }
function closeMenu() { $('fragMenu').hidden = true; $('fragCurrent').setAttribute('aria-expanded', 'false'); }
function barIndex() { return refSaved !== null && refOrigin !== null ? refOrigin : activeSection; }
function markMenu() {
  const selected = barIndex();
  for (const button of $('fragMenu').children) button.setAttribute('aria-selected', String(Number(button.dataset.index) === selected));
}
function updateBar() {
  if (!current) return;
  const count = current.sections.length;
  // Włączony „ref” jest niezależny: pasek dalej pokazuje fragment, do którego wrócimy po odkliknięciu.
  const navIndex = barIndex();
  $('fragLabel').textContent = current.sections[navIndex]?.label ?? '';
  $('fragCount').textContent = count > 1 ? `${navIndex + 1}/${count}` : '';
  $('fragPrev').disabled = navIndex <= 0; $('fragNext').disabled = navIndex >= count - 1;
  const hasRef = current.sections.some(s => s.k === 'C');
  $('refToggle').disabled = !hasRef; $('refToggle').setAttribute('aria-pressed', String(refSaved !== null));
  if (menuOpen()) markMenu();
}
function lockScroll() {
  lockUntil = performance.now() + 1500; clearTimeout(lockTimer);
  lockTimer = setTimeout(() => { lockUntil = 0; }, 1500);
}
function releaseScroll() { lockUntil = 0; clearTimeout(lockTimer); }
function cancelRestore() { pendingRestore = false; clearTimeout(restoreTimer); restoreTimer = null; }
function finishRestore() {
  if (!pendingRestore) return;
  cancelRestore();
  const index = detectSection();
  activeSection = index; setJumped(index); releaseScroll(); updateBar();
}
function scrollReader(top) { $('readerScroll').scrollTo({ top, behavior: reduceMotion() ? 'auto' : 'smooth' }); }
function jumpTo(index, { keepRef = false } = {}) {
  const el = sectionEls[index]; if (!el) return;
  cancelRestore();
  if (!keepRef) { refSaved = null; refOrigin = null; }
  activeSection = index; setJumped(index); lockScroll();
  scrollReader(centeredScrollTop(el));
  updateBar();
}
function stepSection(delta) {
  if (!current) return;
  jumpTo(barIndex() + delta);
}
function toggleRef() {
  if (refSaved === null) {
    const index = current.sections.findIndex(s => s.k === 'C'); if (index < 0) return;
    const saved = $('readerScroll').scrollTop;
    refOrigin = activeSection;
    jumpTo(index, { keepRef: true }); refSaved = saved; updateBar();
  } else {
    const saved = refSaved; refSaved = null; refOrigin = null;
    cancelRestore(); setJumped(-1); pendingRestore = true; lockScroll();
    scrollReader(saved);
    restoreTimer = setTimeout(finishRestore, reduceMotion() ? 60 : 220);
    updateBar();
  }
}
function openMenu() {
  const menu = $('fragMenu'); menu.replaceChildren();
  current.sections.forEach((section, index) => {
    const item = element('button'); item.type = 'button'; item.dataset.index = index; item.setAttribute('role', 'option');
    item.append(element('span', 'frag-item-label', section.label), element('span', 'frag-item-preview', section.lines.find(l => l.t)?.t ?? ''));
    item.addEventListener('click', () => { closeMenu(); jumpTo(index); });
    menu.append(item);
  });
  menu.hidden = false; $('fragCurrent').setAttribute('aria-expanded', 'true'); markMenu();
  const selected = menu.children[barIndex()]; selected?.scrollIntoView({ block: 'center' }); selected?.focus({ preventScroll: true });
}
// Ręczne przewijanie przejmuje kontrolę: zdejmujemy podświetlenie i blokadę, a pasek znów śledzi pozycję.
function userScrolled() { cancelRestore(); if (jumpedIndex >= 0) setJumped(-1); releaseScroll(); }
function fillSong(song) {
  const book = catalog.books.find(b => b.id === song.source);
  $('songSource').textContent = `${book?.name ?? ''} · Pieśń ${song.number}`;
  $('readerLabel').textContent = `${song.number}. ${song.title}`;
  $('readerClose').title = `${song.number}. ${song.title} — wróć do biblioteki`;
  $('songTitle').textContent = song.title; document.title = `${song.number}. ${song.title} — ${book?.name ?? ''}`;
  const author = $('songAuthor'); author.textContent = song.author || ''; author.hidden = !song.author;
  $('original').href = song.url;
  $('bible').replaceChildren(); $('bible').hidden = !song.bible?.text;
  if (song.bible?.text) $('bible').append(document.createTextNode('„' + song.bible.text + '”'), element('cite', '', song.bible.ref || ''));
  syncReaderFavorite();
}
function openSong(id, fromHash = false, navigation = false) {
  const song = catalog?.songs.find(s => s.id === id);
  if (!song) { if (catalog) toast('Nie znaleziono pieśni z tego linku.'); return; }
  if (!navigation) readerView = view.some(s => s.id === id) ? catalog.books.flatMap(b => view.filter(s => s.source === b.id)) : catalog.songs.filter(s => s.source === song.source);
  current = song; shift = 0;
  cancelRestore(); jumpedIndex = -1; refSaved = null; refOrigin = null; activeSection = 0; releaseScroll(); closeMenu();
  fillSong(song);
  renderBody();
  if (!$('reader').open) { $('reader').showModal(); document.body.style.overflow = 'hidden'; }
  $('readerScroll').scrollTop = 0; updateBar();
  if (!fromHash) {
    const hash = '#' + encodeURIComponent(id);
    if (location.hash) history.replaceState({ reader: true }, '', hash);
    else history.pushState({ reader: true }, '', hash);
  }
}
function closeReader(updateHistory = true) {
  closeMenu(); cancelRestore(); releaseScroll(); refSaved = null; refOrigin = null; jumpedIndex = -1;
  $('reader').close(); document.body.style.overflow = ''; current = null;
  document.title = 'Śpiewnik — pieśni w jednym miejscu';
  if (updateHistory && location.hash) { if (history.state?.reader) history.back(); else history.replaceState(null, '', location.pathname + location.search); }
}
function navigate(delta) { const pos = readerView.findIndex(s => s.id === current?.id); const song = readerView[pos + delta]; if (song) openSong(song.id, false, true); }
function hashRoute() { if (location.hash) { try { openSong(decodeURIComponent(location.hash.slice(1)), true); } catch { toast('Nieprawidłowy link do pieśni.'); } } else if ($('reader').open) closeReader(false); }

$('settingsOpen').addEventListener('click', showSettings); $('sourcesOpen').addEventListener('click', showSettings);
$('settingsClose').addEventListener('click', () => $('settings').close());
$('themeToggle').addEventListener('click', () => { theme = NEXT_THEME[theme]; applyTheme(); persist(); });

// --- instalacja jako aplikacja (PWA): manifest + service worker + przycisk na dole ustawień ---
let installPrompt = null, appInstalled = false;
function isStandalone() { return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }
function installHelpText() {
  const ua = navigator.userAgent || '';
  const iOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (iOS) return 'Na iPhonie/iPadzie: dotknij Udostępnij, a potem „Dodaj do ekranu początkowego”.';
  if (!window.isSecureContext) return 'Instalacja z przeglądarki jest dostępna na stronie HTTPS (GitHub Pages) lub pod adresem localhost.';
  return 'Otwórz menu przeglądarki i wybierz „Zainstaluj aplikację” lub „Dodaj do ekranu głównego”.';
}
function updateInstallUi() {
  const installed = appInstalled || isStandalone();
  $('installLabel').textContent = installed ? 'Aplikacja jest już zainstalowana' : 'Zainstaluj jako aplikację';
  $('installApp').disabled = installed;
  if (installed) $('installHelp').hidden = true;
}
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); installPrompt = event; updateInstallUi(); });
window.addEventListener('appinstalled', () => { appInstalled = true; installPrompt = null; updateInstallUi(); toast('Zainstalowano aplikację Śpiewnik'); });
$('installApp').addEventListener('click', async () => {
  if (isStandalone()) return;
  const help = $('installHelp');
  if (!installPrompt) { help.textContent = installHelpText(); help.hidden = false; return; }
  const promptEvent = installPrompt; installPrompt = null; help.hidden = true;
  promptEvent.prompt();
  try {
    const choice = await promptEvent.userChoice;
    if (choice?.outcome === 'accepted') toast('Instalowanie aplikacji…');
    else toast('Instalację można uruchomić ponownie w Ustawieniach.');
  } catch { /* przeglądarka mogła zamknąć okno instalacji */ }
  updateInstallUi();
});
updateInstallUi();
if ('serviceWorker' in navigator) window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => { /* PWA tylko na HTTPS/localhost */ }); });
$('showChords').addEventListener('change', e => { chords = e.target.checked; persist(); if (current) renderBody(); });
// Pole wyszukiwania na samej górze ekranu — widać więcej wyników.
function scrollSearchToTop() {
  const top = document.querySelector('.intro').getBoundingClientRect().bottom + scrollY;
  if (Math.abs(scrollY - top) > 1) window.scrollTo({ top, behavior: 'auto' });
}
function syncSearching() { document.body.classList.toggle('searching', document.activeElement === $('q') || Boolean($('q').value.trim())); }
function startSearch() {
  const q = $('q');
  if (q.value) { q.value = ''; render(); }
  q.focus({ preventScroll: true }); syncSearching(); scrollSearchToTop();
}
$('readerSearch').addEventListener('click', () => {
  const goesBack = Boolean(location.hash && history.state?.reader);
  closeReader();
  startSearch();
  // history.back() kończy się asynchronicznie i przeglądarka może przywrócić dawną pozycję — ustawiamy ją ponownie.
  if (goesBack) window.addEventListener('popstate', () => requestAnimationFrame(scrollSearchToTop), { once: true });
});
$('q').addEventListener('focus', () => { syncSearching(); requestAnimationFrame(scrollSearchToTop); });
$('q').addEventListener('blur', syncSearching);
$('q').addEventListener('input', () => { render(); syncSearching(); });
$('clear').addEventListener('click', () => { $('q').value = ''; render(); $('q').focus(); });
$('sort').value = sort; $('sort').addEventListener('change', e => { sort = e.target.value; persist(); render(); });
$('allTab').addEventListener('click', () => { onlyFavorites = false; render(); });
$('favoritesTab').addEventListener('click', () => { onlyFavorites = true; render(); });
$('readerClose').addEventListener('click', () => closeReader());
$('reader').addEventListener('cancel', e => { e.preventDefault(); if (menuOpen()) { closeMenu(); $('fragCurrent').focus(); } else closeReader(); });
$('fragPrev').addEventListener('click', () => stepSection(-1));
$('fragNext').addEventListener('click', () => stepSection(1));
$('fragCurrent').addEventListener('click', () => { if (menuOpen()) closeMenu(); else openMenu(); });
$('refToggle').addEventListener('click', toggleRef);
$('reader').addEventListener('click', e => { if (menuOpen() && !e.target.closest('#fragMenu, #fragCurrent')) closeMenu(); });
$('readerScroll').addEventListener('scroll', () => {
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = null;
    if (!current) return;
    if (pendingRestore) {
      clearTimeout(restoreTimer);
      restoreTimer = setTimeout(finishRestore, reduceMotion() ? 60 : 220);
      return;
    }
    if (performance.now() < lockUntil) return;
    const index = detectSection(); if (index !== activeSection) { activeSection = index; updateBar(); }
  });
}, { passive: true });
$('readerScroll').addEventListener('scrollend', () => { if (pendingRestore) finishRestore(); else releaseScroll(); });
for (const type of ['wheel', 'touchmove']) $('readerScroll').addEventListener(type, userScrolled, { passive: true });
$('readerFav').addEventListener('click', () => { if (current) toggleFavorite(current); });
$('chordToggle').addEventListener('click', () => { chords = !chords; persist(); renderBody(); });
$('transposeDown').addEventListener('click', () => { shift = Math.max(-12, shift - 1); renderBody(); });
$('transposeUp').addEventListener('click', () => { shift = Math.min(12, shift + 1); renderBody(); });
$('fontDown').addEventListener('click', () => { font = Math.max(14, font - 2); persist(); renderBody(); });
$('fontUp').addEventListener('click', () => { font = Math.min(36, font + 2); persist(); renderBody(); });
$('print').addEventListener('click', () => window.print());
$('share').addEventListener('click', async () => {
  const url = location.href;
  if (navigator.share) { try { await navigator.share({ title: current.title, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  if (navigator.clipboard && window.isSecureContext) { try { await navigator.clipboard.writeText(url); toast('Skopiowano link do pieśni'); return; } catch { /* HTTP VPN: ręczne kopiowanie */ } }
  $('shareUrl').value = url; $('shareDialog').showModal(); $('shareUrl').select();
});
$('shareClose').addEventListener('click', () => $('shareDialog').close());
$('copyLink').addEventListener('click', () => { $('shareUrl').select(); try { if (document.execCommand('copy')) { $('shareDialog').close(); toast('Skopiowano link do pieśni'); } else toast('Przytrzymaj adres, aby go skopiować.'); } catch { toast('Przytrzymaj adres, aby go skopiować.'); } });
window.addEventListener('hashchange', hashRoute);
document.addEventListener('keydown', e => {
  if ($('shareDialog').open || $('settings').open || $('passwordDialog').open || $('editorDialog').open || ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  if ($('reader').open) {
    if (document.activeElement.closest?.('#fragmentBar')) return;
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) userScrolled();
    if (e.key === 'ArrowLeft') navigate(-1); if (e.key === 'ArrowRight') navigate(1);
  }
  else if (e.key === '/') { e.preventDefault(); $('q').focus(); }
});
for (const id of ['settings', 'shareDialog']) $(id).addEventListener('click', e => { if (e.target === $(id)) { const r = $(id).getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) $(id).close(); } });

// --- edytor pieśni: hasło (serwer lokalny) lub token GitHub (GitHub Pages), surowy Markdown, podgląd i zapis ---
let editor = null; // { credential, static, book, number, original, saving, confirm, file, sha, source }
let previewTimer = null, previewSeq = 0;
function configureEditorMode() {
  if (!staticMode) return;
  $('passwordTitle').textContent = 'Podaj token GitHub';
  $('passwordLabel').textContent = 'Token GitHub (fine-grained)';
  $('editorPassword').setAttribute('aria-label', 'Token GitHub');
  $('editorPassword').placeholder = 'github_pat_…';
}
configureEditorMode();
function setEditorStatus(text, kind = '') {
  const el = $('editorStatus'); el.textContent = text || ''; el.hidden = !text;
  el.className = 'editor-status' + (kind ? ' ' + kind : '');
}
function showPasswordError(text) {
  const el = $('passwordError'); el.textContent = text || ''; el.hidden = !text;
  if (text) { $('editorPassword').focus(); $('editorPassword').select(); }
}
function githubError(status, data, action = 'open') {
  if (status === 401) return 'Nieprawidłowy lub wygasły token GitHub.';
  if (status === 403) {
    if (/rate limit/i.test(data?.message || '')) return 'GitHub chwilowo ograniczył liczbę żądań (limit API). Spróbuj ponownie za chwilę.';
    return action === 'save'
      ? `Token GitHub nie ma uprawnień do zapisu w repozytorium ${repoSlug} (wymagane Contents: Read and write).`
      : `Token GitHub nie ma dostępu do repozytorium ${repoSlug}.`;
  }
  if (status === 404) return action === 'save'
    ? `Nie znaleziono pliku w repozytorium ${repoSlug} (sprawdź token i uprawnienie Contents: Read and write).`
    : `Nie znaleziono pliku lub repozytorium ${repoSlug} (sprawdź token i dostęp do repozytorium).`;
  if (status === 409 || status === 422) return 'Plik zmienił się w repozytorium w międzyczasie. Otwórz edytor ponownie, aby pobrać najnowszą wersję.';
  return data?.message ? `GitHub: ${data.message}` : `GitHub zwrócił błąd ${status}.`;
}
async function githubRequest(apiPath, token, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' };
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch('https://api.github.com' + apiPath, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  return { response, data };
}
function base64ToText(value) {
  const binary = atob(String(value).replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
function textToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
const contentsPath = file => `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/${file.split('/').map(encodeURIComponent).join('/')}`;
const bookRepoPath = file => file.startsWith('books/') ? file : 'books/' + file;
function previewLocally(markdown) {
  const text = String(markdown ?? '').replace(/\r\n?/g, '\n').trim();
  const probe = parseBook(`---\nname: Podgląd\n---\n${text}\n`, 'podglad.md');
  if (!text) probe.warnings.unshift('Pusty tekst pieśni.');
  else if (probe.songs.length > 1) probe.warnings.unshift('Blok zawiera więcej niż jedną pieśń — zapis odrzuci taki tekst.');
  return { song: probe.songs[0] ?? null, warnings: probe.warnings };
}
function applyStaticSongUpdate(parsedBook, number) {
  const parsedSong = parsedBook.songs.find(s => s.number === String(number));
  const old = current && catalog.songs.find(s => s.id === current.id);
  if (!parsedSong || !old) return;
  const fresh = { ...parsedSong, id: old.id, source: old.source, url: parsedSong.url || old.url };
  fresh.search = songSearchText(fresh);
  catalog.songs = catalog.songs.map(s => s.id === old.id ? fresh : s);
  catalog.updatedAt = new Date().toISOString();
  const top = $('readerScroll').scrollTop;
  render();
  current = fresh;
  readerView = readerView.map(s => s.id === fresh.id ? fresh : s);
  fillSong(fresh);
  activeSection = Math.min(activeSection, Math.max(0, fresh.sections.length - 1));
  if (jumpedIndex >= fresh.sections.length) jumpedIndex = -1;
  renderBody(); $('readerScroll').scrollTop = top; updateBar();
}
function resetPasswordDialog() {
  showPasswordError(''); $('editorPassword').value = ''; $('passwordSubmit').disabled = false;
}
function askPassword() {
  if (!current) return;
  resetPasswordDialog();
  $('passwordDialog').showModal(); $('editorPassword').focus();
}
function closePassword() { $('passwordDialog').close(); $('editorPassword').value = ''; showPasswordError(''); }
function closeEditor() {
  editor = null; previewSeq++; clearTimeout(previewTimer); previewTimer = null;
  $('editorDialog').close();
}
function setEditorView(view) {
  $('editorDialog').dataset.view = view;
  for (const [id, name] of [['viewCode', 'code'], ['viewPreview', 'preview']]) {
    $(id).classList.toggle('active', view === name); $(id).setAttribute('aria-pressed', String(view === name));
  }
}
function showPreviewMessage(text, kind = 'warn') {
  const root = $('editorPreview'); root.replaceChildren();
  root.append(element('div', 'preview-warning' + (kind === 'error' ? ' error' : ''), text));
}
function renderEditorPreview(data) {
  const root = $('editorPreview'); root.replaceChildren();
  const warnings = data.warnings ?? [];
  if (warnings.length) root.append(element('div', 'preview-warning', warnings.join(' · ')));
  if (!data.song) { if (!warnings.length) root.append(element('div', 'preview-warning', 'Podgląd niedostępny.')); return; }
  const song = data.song;
  root.append(element('div', 'preview-song-title', `${song.number}. ${song.title}`));
  if (song.author) root.append(element('div', 'song-author preview-author', song.author));
  const meta = [song.note, song.capo ? 'capo ' + song.capo : ''].filter(Boolean).join(' | ');
  if (meta) root.append(element('div', 'song-note', meta));
  root.classList.toggle('has-repeats', hasRepeats(song.sections));
  for (const section of song.sections) root.append(sectionElement(section, 0));
}
async function refreshPreview() {
  if (!editor) return;
  const seq = ++previewSeq, markdown = $('editorText').value;
  clearTimeout(previewTimer); previewTimer = null;
  if (staticMode) {
    try { renderEditorPreview(previewLocally(markdown)); }
    catch { if (editor && seq === previewSeq) showPreviewMessage('Nie udało się zrobić podglądu.', 'error'); }
    return;
  }
  try {
    const response = await fetch('/api/editor/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: editor.credential, markdown }) });
    const data = await response.json().catch(() => ({}));
    if (!editor || seq !== previewSeq) return;
    if (!response.ok) { showPreviewMessage(data.error || 'Nie udało się zrobić podglądu.', 'error'); return; }
    renderEditorPreview(data);
  } catch {
    if (editor && seq === previewSeq) showPreviewMessage('Brak połączenia z serwerem.', 'error');
  }
}
function schedulePreview() { clearTimeout(previewTimer); previewTimer = setTimeout(refreshPreview, 220); }
function requestCloseEditor() {
  if (!editor) return;
  if ($('editorText').value !== editor.original && !editor.confirm) {
    editor.confirm = true;
    setEditorStatus('Masz niezapisane zmiany. Kliknij ponownie „Anuluj” lub ×, aby zamknąć bez zapisywania.', 'warn');
    return;
  }
  closeEditor();
}
function openEditor(credential, data) {
  editor = { credential, static: staticMode, book: current.source, number: current.number, original: data.markdown, saving: false, confirm: false, file: data.file, sha: data.sha, source: data.source };
  $('editorTitle').textContent = `Edytuj: ${current.number}. ${current.title}`;
  $('editorMeta').textContent = staticMode
    ? `Plik: ${data.file} · ${data.book} · zapis tworzy commit w repozytorium ${repoSlug}`
    : `Plik: books/${data.file} · ${data.book} · zapis od razu zmienia plik na serwerze`;
  $('editorText').value = data.markdown;
  setEditorStatus(''); setEditorView('code'); $('editorSave').disabled = false;
  $('editorDialog').showModal(); $('editorText').focus();
  $('editorText').setSelectionRange(0, 0); $('editorText').scrollTop = 0; $('editorText').scrollLeft = 0;
  refreshPreview();
}
async function requestGithubEditorOpen(token) {
  const book = catalog.books.find(b => b.id === current.source);
  if (!book) return { ok: false, status: 0, error: 'Nie znaleziono śpiewnika w bibliotece — odśwież stronę.' };
  const file = bookRepoPath(book.file);
  try {
    const { response, data } = await githubRequest(`${contentsPath(file)}?ref=${encodeURIComponent(repo.branch)}`, token);
    if (!response.ok) return { ok: false, status: response.status, error: githubError(response.status, data, 'open'), auth: [401, 403, 404].includes(response.status) };
    if (!data || data.type !== 'file' || typeof data.content !== 'string') return { ok: false, status: 500, error: 'GitHub nie zwrócił zawartości pliku.' };
    const source = base64ToText(data.content);
    let block;
    try { block = extractSongBlock(source, current.number); }
    catch (error) { return { ok: false, status: error.status || 400, error: error.message }; }
    sessionSet('editor-token', token); // tylko do zamknięcia karty (sessionStorage)
    if ($('passwordDialog').open) closePassword();
    openEditor(token, { file, book: book.name, markdown: block.markdown, sha: data.sha, source });
    return { ok: true };
  } catch {
    return { ok: false, status: 0, error: 'Brak połączenia z GitHubem.' };
  }
}
async function requestEditorOpen(password) {
  if (!current) return { ok: false, status: 0, error: 'Brak pieśni do edycji.' };
  if (staticMode) return requestGithubEditorOpen(password);
  try {
    const response = await fetch('/api/editor/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password, book: current.source, number: current.number }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, status: response.status, error: data.error || 'Nie udało się otworzyć edytora.' };
    sessionSet('editor-password', password); // tylko do zamknięcia karty (sessionStorage)
    if ($('passwordDialog').open) closePassword();
    openEditor(password, data);
    return { ok: true };
  } catch {
    return { ok: false, status: 0, error: 'Brak połączenia z serwerem.' };
  }
}
async function beginEdit() {
  if (!current) return;
  const saved = sessionGet(editorSessionKey);
  if (!saved) { askPassword(); return; }
  const result = await requestEditorOpen(saved);
  if (result.ok) return;
  const authFail = staticMode ? Boolean(result.auth) : result.status === 401;
  if (authFail) sessionSet(editorSessionKey, null);
  askPassword();
  if (staticMode) { if (result.error) showPasswordError(result.error); }
  else if (!authFail && result.status !== 401) showPasswordError(result.error);
}
async function saveEditor() {
  if (!editor || editor.saving) return;
  const markdown = $('editorText').value;
  if (markdown === editor.original) { setEditorStatus('Brak zmian do zapisania.', ''); return; }
  editor.saving = true; $('editorSave').disabled = true;
  setEditorStatus(staticMode ? 'Zapisuję na GitHubie…' : 'Zapisuję…', '');
  try {
    if (editor.static) {
      let nextSource;
      try { nextSource = replaceSongBlock(editor.source, editor.number, markdown); }
      catch (error) { setEditorStatus(error.message || 'Nie można zapisać zmian.', 'error'); return; }
      const parsed = parseBook(nextSource, editor.file);
      if (!parsed.book) { setEditorStatus('Nie można zapisać: ' + (parsed.warnings[0] || 'uszkodzony nagłówek pliku'), 'error'); return; }
      const { response, data } = await githubRequest(contentsPath(editor.file), editor.credential, {
        method: 'PUT',
        body: { message: `Edycja pieśni ${editor.number}. ${current?.title ?? ''}`.trim(), content: textToBase64(nextSource), sha: editor.sha, branch: repo.branch }
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) sessionSet('editor-token', null);
        setEditorStatus(githubError(response.status, data, 'save'), 'error');
        return;
      }
      editor.sha = data.content?.sha || editor.sha;
      editor.source = nextSource; editor.original = markdown; editor.confirm = false;
      const warnings = parsed.warnings || [];
      applyStaticSongUpdate(parsed, editor.number);
      closeEditor();
      toast(warnings.length ? 'Zapisano na GitHubie, ale są uwagi: ' + warnings.join(' · ') : 'Zapisano na GitHubie — GitHub Pages opublikuje zmianę po chwili');
      return;
    }
    const response = await fetch('/api/editor/song', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: editor.credential, book: editor.book, number: editor.number, markdown }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { setEditorStatus(data.error || 'Nie udało się zapisać zmian.', 'error'); return; }
    editor.original = markdown; editor.confirm = false;
    try { await refreshFromServer(); } catch { toast('Zapisano, ale nie udało się odświeżyć biblioteki'); }
    if (data.warnings?.length) {
      setEditorStatus('Zapisano, ale są uwagi do pliku: ' + data.warnings.join(' · '), 'warn');
    } else {
      closeEditor(); toast('Zapisano zmiany w pieśni');
    }
  } catch {
    setEditorStatus(staticMode ? 'Brak połączenia z GitHubem. Sprawdź internet i spróbuj ponownie.' : 'Brak połączenia z serwerem. Spróbuj ponownie.', 'error');
  } finally {
    if (editor) editor.saving = false;
    $('editorSave').disabled = false;
  }
}
$('editSong').addEventListener('click', beginEdit);
$('passwordForm').addEventListener('submit', async event => {
  event.preventDefault();
  const password = $('editorPassword').value;
  if (!password || !current) return;
  const button = $('passwordSubmit'); button.disabled = true; showPasswordError('');
  try {
    const result = await requestEditorOpen(password);
    if (!result.ok) showPasswordError(result.error);
  } finally { button.disabled = false; }
});
for (const id of ['passwordClose', 'passwordCancel']) $(id).addEventListener('click', closePassword);
for (const id of ['editorClose', 'editorCancel']) $(id).addEventListener('click', requestCloseEditor);
$('editorSave').addEventListener('click', saveEditor);
$('viewCode').addEventListener('click', () => { setEditorView('code'); $('editorText').focus(); });
$('viewPreview').addEventListener('click', () => { setEditorView('preview'); refreshPreview(); });
$('editorText').addEventListener('input', () => { if (editor) editor.confirm = false; schedulePreview(); });
$('editorText').addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); saveEditor(); return; }
  if (event.key === 'Tab') {
    event.preventDefault();
    const area = event.target, start = area.selectionStart, end = area.selectionEnd;
    area.setRangeText('  ', start, end, 'end');
    schedulePreview();
  }
});
$('editorDialog').addEventListener('cancel', event => { event.preventDefault(); requestCloseEditor(); });
$('passwordDialog').addEventListener('click', event => {
  if (event.target !== $('passwordDialog')) return;
  const r = $('passwordDialog').getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closePassword();
});
$('editorDialog').addEventListener('click', event => {
  if (event.target !== $('editorDialog')) return;
  const r = $('editorDialog').getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) requestCloseEditor();
});

async function fetchCatalog() {
  const response = await fetch(catalogUrl, { cache: 'no-store' });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const data = await response.json();
  for (const song of data.songs) song.search = songSearchText(song);
  return data;
}
async function refreshFromServer() {
  catalog = await fetchCatalog();
  render();
  if (!current) return;
  const fresh = catalog.songs.find(s => s.id === current.id);
  if (!fresh) { closeReader(false); return; }
  const top = $('readerScroll').scrollTop;
  current = fresh; fillSong(fresh);
  activeSection = Math.min(activeSection, Math.max(0, fresh.sections.length - 1));
  if (jumpedIndex >= fresh.sections.length) jumpedIndex = -1;
  renderBody(); $('readerScroll').scrollTop = top; updateBar();
  if (editor && $('editorDialog').open) $('editorTitle').textContent = `Edytuj: ${fresh.number}. ${fresh.title}`;
}

async function load() {
  try {
    catalog = await fetchCatalog();
    // Starsze ustawienia zapisywały listę włączonych śpiewników — zamieniamy ją na listę ukrytych.
    if (!hidden) hidden = Array.isArray(preferences.enabled) ? catalog.books.map(b => b.id).filter(id => !preferences.enabled.includes(id)) : [];
    render(); hashRoute();
  } catch {
    $('summary').textContent = 'Nie udało się wczytać biblioteki';
    const error = element('div', 'empty'); error.append(element('h2', '', 'Biblioteka jest chwilowo niedostępna'), element('p', '', 'Sprawdź połączenie z serwerem i spróbuj ponownie.'));
    const retry = element('button', 'button', 'Spróbuj ponownie'); retry.addEventListener('click', load); error.append(retry); $('results').replaceChildren(error);
  }
}
load();
