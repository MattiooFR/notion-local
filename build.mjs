#!/usr/bin/env node
// notion-local — turns a cleaned Notion export (Markdown & CSV) into a site that looks and
// works like Notion: sidebar, databases (table + board), search, equations, code, media.
//
//   node build.mjs <archive>      writes <archive>/_site/ (static, works offline from file://)
//   node serve.mjs <archive>      same site + editing, on http://127.0.0.1:3018
//
// <archive> holds one folder per workspace (the output of scripts/clean_export.py).
// The Markdown and CSV files are the source of truth; _site/ is rebuilt from them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { Marked } from 'marked';
import katex from 'katex';
import crypto from 'node:crypto';
import { parse as parseBlocks, splitHead } from './blocks.mjs';
import './assets/blockdom.js'; // défini globalThis.NVBlocks (même code que dans le navigateur)
const require = createRequire(import.meta.url);
const hljs = require('highlight.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(HERE, 'assets');
const KATEX_DIST = path.join(path.dirname(require.resolve('katex/package.json')), 'dist');

// ---------- utilitaires ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const urlOf = (fromDir, toAbs) => path.relative(fromDir, toAbs).split(path.sep).map(encodeURIComponent).join('/');
const EMOJI_RE = /^((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|‍(?:\p{Extended_Pictographic})️?|\p{Emoji_Modifier}|\p{Regional_Indicator})*)\s*/u;
const splitIcon = (title) => {
  const m = title.match(EMOJI_RE);
  return m && m[0].length < title.length ? [m[1], title.slice(m[0].length).trim()] : ['', title];
};
const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
const sortKey = (t) => splitIcon(t)[1];

export function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = ''; rows.push(row); row = [];
    } else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((v) => v !== ''));
}

// Les CSV de Notion gardent les anciens chemins (avec identifiants) : les retrouver dans l'archive nettoyée.
const ID_SEG = /^(.*?)\s+([0-9a-f]{32})(_all)?(\.[A-Za-z0-9]+)?$/;
const BARE_SEG = /^(Export-[0-9a-f-]{36}|[0-9a-f]{32})$/;
function resolveOld(baseDir, href) {
  let cur = baseDir;
  for (const seg of decode(href).split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { cur = path.dirname(cur); continue; }
    if (BARE_SEG.test(seg)) continue;
    const m = seg.match(ID_SEG);
    if (!m) { cur = path.join(cur, seg); continue; }
    const base = m[1].trim() || 'Sans titre', uid = m[2], suf = (m[3] || '') + (m[4] || '');
    const cands = [32, 12, 8, 4].map((n) => `${base} ${uid.slice(0, n)}${suf}`).concat(base + suf);
    cur = path.join(cur, cands.find((c) => exists(path.join(cur, c))) ?? base + suf);
  }
  return cur;
}

export function build(rootDir, { quiet = false, write = true } = {}) {
const ROOT = path.resolve(rootDir);
const SITE = path.join(ROOT, '_site');
// ---------- 1. inventaire ----------
const WS = fs.readdirSync(ROOT).filter((d) => !d.startsWith('_') && !d.startsWith('.') && isDir(path.join(ROOT, d))).sort(collator.compare);
const pages = [];              // tous les noeuds
const byAbs = new Map();       // chemin .md absolu -> noeud
const dbByCsv = new Map();     // chemin _all.csv absolu -> noeud base

function readTitle(abs) {
  const head = fs.readFileSync(abs, 'utf8').slice(0, 2000).replace(/^﻿/, '');
  const m = head.match(/^# (.*)$/m);
  return (m && m[1].trim()) || path.basename(abs, '.md');
}

function walk(ws, dir, parent) {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith('.'));
  const names = new Set(entries.map((e) => e.name));
  const local = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.md')) continue;
    const abs = path.join(dir, e.name);
    const base = e.name.slice(0, -3);
    const csv = names.has(base + '_all.csv') ? path.join(dir, base + '_all.csv') : null;
    const node = mk(ws, abs, readTitle(abs), parent, csv ? 'd' : 'p');
    node.csv = csv;
    if (csv) dbByCsv.set(csv, node);
    local.push(node);
  }
  for (const e of entries) {
    if (!e.isDirectory() || e.name === 'attachments') continue;
    const sub = path.join(dir, e.name);
    let owner = local.find((n) => path.basename(n.abs, '.md') === e.name);
    if (!owner) { // dossier sans page : page virtuelle qui liste son contenu
      owner = mk(ws, sub + '.md', e.name, parent, 'p');
      owner.virtual = true;
      local.push(owner);
    }
    walk(ws, sub, owner);
  }
  // base sans page d'index ni dossier de fiches : le CSV seul
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('_all.csv')) continue;
    const abs = path.join(dir, e.name);
    if (dbByCsv.has(abs)) continue;
    const node = mk(ws, abs.replace(/_all\.csv$/, '.md'), e.name.replace(/_all\.csv$/, ''), parent, 'd');
    node.virtual = true; node.csv = abs; dbByCsv.set(abs, node);
  }
}

function mk(ws, abs, rawTitle, parent, kind) {
  const [icon, title] = splitIcon(rawTitle);
  const rel = path.relative(ROOT, abs);
  const node = {
    id: pages.length, ws, abs, rel, rawTitle, icon, title: title || 'Sans titre', parent, kind, children: [],
    out: path.join(SITE, rel.replace(/\.md$/, '.html')), backlinks: new Set(),
  };
  if (parent) parent.children.push(node);
  pages.push(node); byAbs.set(abs, node);
  return node;
}

const wsHome = {};
for (const ws of WS) {
  const home = mk(ws, path.join(ROOT, ws + '.md'), ws, null, 'w');
  home.virtual = true; home.out = path.join(SITE, ws + '.html');
  wsHome[ws] = home;
  walk(ws, path.join(ROOT, ws), home);
}
// fiches de base : les pages directement dans le dossier d'une base
for (const db of dbByCsv.values()) for (const c of db.children) if (c.kind === 'p' && !c.virtual) c.kind = 'r';

// ---------- 2. bases : lecture et typage des colonnes ----------
const DATE_RE = /^(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}( \d{1,2}:\d{2} (AM|PM))?( \(\w+\))?( → .*)?$/;
const REL_RE = /(.*?) \(([^()]*\.md)\)(?:, |$)/g;
const NAME_HINT = /status|statut|état|etat|stage|étape|type|cat[ée]gor|priorit|tag|para|area|niveau|kind/i;

function typeColumn(name, values) {
  const v = values.filter((x) => x !== '');
  if (!v.length) return 'text';
  if (v.every((x) => x === 'Yes' || x === 'No')) return 'checkbox';
  if (v.every((x) => DATE_RE.test(x))) return 'date';
  if (v.every((x) => /^-?[\d\s.,]+%?$/.test(x) && /\d/.test(x))) return 'number';
  if (v.every((x) => /^https?:\/\/\S+$/.test(x))) return 'url';
  if (v.every((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x))) return 'email';
  if (v.every((x) => /\([^()]*\.md\)(, |$)/.test(x))) return 'relation';
  if (v.some((x) => x.length > 60)) return 'text';
  const distinct = new Set(v);
  const tokens = v.flatMap((x) => x.split(', '));
  const dTok = new Set(tokens);
  if (v.some((x) => x.includes(', ')) && dTok.size <= 60 && tokens.length >= dTok.size * 1.3 && tokens.every((t) => t.length <= 40)) return 'multi';
  if (distinct.size <= 25 && (distinct.size <= v.length * 0.6 || NAME_HINT.test(name))) return 'select';
  return 'text';
}

const dbCache = new Map();
function loadDb(node) {
  if (dbCache.has(node.id)) return dbCache.get(node.id);
  const rows = parseCSV(fs.readFileSync(node.csv, 'utf8'));
  const cols = (rows.shift() || ['Name']).map((c) => c.trim());
  for (const r of rows) while (r.length < cols.length) r.push('');
  const types = cols.map((c, i) => (i === 0 ? 'title' : typeColumn(c, rows.map((r) => r[i]))));
  // relier chaque ligne à sa fiche (.md) : même titre, puis propriétés les plus proches
  const pool = node.children.filter((c) => c.kind === 'r').map((c) => ({ node: c, props: rowProps(c, cols) }));
  const links = rows.map((r) => {
    const want = r[0].trim() || 'Untitled';
    const cands = pool.filter((p) => p.node.rawTitle === want || (want === 'Untitled' && p.node.rawTitle === 'Sans titre'));
    if (!cands.length) return null;
    let best = cands[0], score = -1;
    for (const c of cands) {
      const s = cols.reduce((a, col, i) => a + (c.props[col] !== undefined && c.props[col] === r[i] ? 1 : 0), 0);
      if (s > score) { best = c; score = s; }
    }
    pool.splice(pool.indexOf(best), 1);
    return best.node;
  });
  const db = { cols, types, rows, links, extra: pool.map((p) => p.node) };
  // couleurs stables des options
  db.colors = cols.map(() => new Map());
  cols.forEach((c, i) => {
    if (types[i] !== 'select' && types[i] !== 'multi') return;
    for (const r of rows) for (const t of (types[i] === 'multi' ? r[i].split(', ') : [r[i]])) {
      if (t && !db.colors[i].has(t)) db.colors[i].set(t, COLORS[(db.colors[i].size + (i * 3)) % COLORS.length]);
    }
  });
  db.links.forEach((n, i) => { if (n) n.row = { db: node, i }; });
  // pages de la base absentes du CSV (modèles) : leurs propriétés viennent des lignes en tête de page
  for (const p of pool) p.node.row = { db: node, vals: cols.map((c, ci) => (ci === 0 ? p.node.rawTitle : p.props[c] ?? '')) };
  dbCache.set(node.id, db);
  return db;
}
const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red', 'default'];

function rowProps(node, cols) {
  const lines = fs.readFileSync(node.abs, 'utf8').replace(/^﻿/, '').split('\n');
  const props = {}; let i = 0;
  if (/^# /.test(lines[0])) i = 1;
  while (i < lines.length && lines[i].trim() === '') i++;
  for (; i < lines.length; i++) {
    const m = lines[i].match(/^([^:]{1,80}): (.*)$/);
    if (!m || !cols.includes(m[1])) break;
    props[m[1]] = m[2];
  }
  return props;
}

// ---------- 3. rendu des valeurs de base ----------
const TYPE_ICON = {
  title: 'Aa', text: '≡', number: '#', date: '▦', checkbox: '☑', url: '🔗', email: '@', select: '◉', multi: '☰', relation: '↗',
};
function cell(db, ci, value, fromDir, base) {
  const t = db.types[ci];
  if (value === '') return '';
  switch (t) {
    case 'checkbox': return `<span class="cb${value === 'Yes' ? ' on' : ''}"></span>`;
    case 'url': return `<a class="url" href="${esc(value)}" target="_blank" rel="noopener">${esc(value.replace(/^https?:\/\/(www\.)?/, ''))}</a>`;
    case 'email': return `<a class="url" href="mailto:${esc(value)}">${esc(value)}</a>`;
    case 'select': return tag(db, ci, value);
    case 'multi': return value.split(', ').map((v) => tag(db, ci, v)).join('');
    case 'relation': {
      const out = [];
      for (const m of value.matchAll(REL_RE)) {
        const target = byAbs.get(resolveOld(base, m[2]));
        out.push(target
          ? `<a class="rel" href="${urlOf(fromDir, target.out)}">${pageIcon(target)}<span>${esc(target.title)}</span></a>`
          : `<span class="rel">${esc(m[1])}</span>`);
      }
      return out.join('') || esc(value);
    }
    case 'number': return `<span class="num">${esc(value)}</span>`;
    default: return linkify(value);
  }
}
const tag = (db, ci, v) => `<span class="tag c-${db.colors[ci].get(v) || 'default'}">${esc(v)}</span>`;
const linkify = (v) => esc(v).replace(/https?:\/\/[^\s<]+/g, (u) => `<a class="url" href="${u}" target="_blank" rel="noopener">${u}</a>`).replace(/\n/g, '<br>');

function pageIcon(n, big = false) {
  if (n.icon) return `<span class="ic emoji">${n.icon}</span>`;
  return `<span class="ic glyph ${n.kind === 'd' ? 'g-db' : n.kind === 'w' ? 'g-ws' : 'g-page'}"></span>`;
}

function sortValue(t, v) {
  if (v === '') return null;
  if (t === 'date') return Date.parse(v.split(' → ')[0].replace(/ \(\w+\)$/, '')) || 0;
  if (t === 'number') return parseFloat(v.replace(/[\s,]/g, '')) || 0;
  if (t === 'checkbox') return v === 'Yes' ? 1 : 0;
  return v.toLocaleLowerCase('fr');
}
function sortedIdx(db, sorts) {
  const idx = db.rows.map((_, i) => i);
  const specs = (sorts || []).map((s) => ({ ci: db.cols.indexOf(s.prop), dir: s.dir === 'descending' ? -1 : 1 })).filter((s) => s.ci >= 0);
  if (!specs.length) return idx;
  return idx.sort((a, b) => {
    for (const s of specs) {
      const t = db.types[s.ci];
      const va = sortValue(t, db.rows[a][s.ci]), vb = sortValue(t, db.rows[b][s.ci]);
      if (va === vb) continue;
      if (va === null) return 1;
      if (vb === null) return -1;
      return (va < vb ? -1 : 1) * s.dir;
    }
    return a - b;
  });
}

function boardColumn(db) {
  const sel = db.types.map((t, i) => (t === 'select' ? i : -1)).filter((i) => i > 0);
  if (!sel.length) return -1;
  return sel.find((i) => /status|statut|état|etat|stage|étape/i.test(db.cols[i])) ?? sel.find((i) => NAME_HINT.test(db.cols[i])) ?? sel[0];
}

function renderDb(node, fromDir, { sorts = [], limit = Infinity, inline = false } = {}) {
  const db = loadDb(node);
  const base = path.dirname(node.csv);
  const order = sortedIdx(db, sorts);
  const shown = order.slice(0, limit);
  const titleCell = (i) => {
    const n = db.links[i];
    const raw = db.rows[i][0] || 'Sans titre';
    const [ic, t] = splitIcon(raw);
    const icon = ic ? `<span class="ic emoji">${ic}</span>` : '<span class="ic glyph g-page"></span>';
    return n ? `<a class="row-title" href="${urlOf(fromDir, n.out)}">${icon}<span>${esc(t)}</span></a>` : `<span class="row-title">${icon}<span>${esc(t)}</span></span>`;
  };
  let table = '<div class="tbl-wrap"><table class="tbl"><thead><tr>';
  db.cols.forEach((c, i) => { table += `<th class="t-${db.types[i]}"><span class="th-ic">${TYPE_ICON[db.types[i]]}</span>${esc(c)}</th>`; });
  table += '</tr></thead><tbody>';
  for (const i of shown) {
    const rid = db.links[i] ? db.links[i].id : -1;
    table += '<tr>' + db.cols.map((_, ci) => `<td class="t-${db.types[ci]}"${ci && rid >= 0 ? ` data-r="${rid}" data-c="${ci}"` : ''}>${ci === 0 ? titleCell(i) : cell(db, ci, db.rows[i][ci], fromDir, base)}</td>`).join('') + '</tr>';
  }
  table += '</tbody></table></div>';
  const more = order.length > shown.length
    ? `<a class="db-more" href="${urlOf(fromDir, node.out)}">+ ${order.length - shown.length} autres lignes — ouvrir la base</a>`
    : `<div class="db-count">Nombre <b>${order.length}</b></div>`;

  let board = '';
  const bc = boardColumn(db);
  if (bc > 0) {
    const groups = new Map([['', []]]);
    for (const v of db.colors[bc].keys()) groups.set(v, []);
    for (const i of order) groups.get(db.rows[i][bc]).push(i);
    if (!groups.get('').length) groups.delete('');
    board = '<div class="board">';
    for (const [v, list] of groups) {
      board += `<div class="lane"><div class="lane-head">${v ? tag(db, bc, v) : `<span class="tag c-none">Sans ${esc(db.cols[bc])}</span>`}<span class="lane-n">${list.length}</span></div>`;
      for (const i of list.slice(0, inline ? 30 : Infinity)) {
        const props = db.cols.map((_, ci) => ci).filter((ci) => ci !== 0 && ci !== bc && db.rows[i][ci] !== '' && db.types[ci] !== 'text').slice(0, 3);
        const n = db.links[i];
        const inner = `<div class="card-title">${titleCell(i).replace(/<\/?a[^>]*>/g, '')}</div>${props.map((ci) => `<div class="card-prop">${cell(db, ci, db.rows[i][ci], fromDir, base)}</div>`).join('')}`;
        board += n ? `<a class="card" href="${urlOf(fromDir, n.out)}">${inner.replace(/<a [^>]*>|<\/a>/g, '')}</a>` : `<div class="card">${inner}</div>`;
      }
      if (inline && list.length > 30) board += `<a class="db-more" href="${urlOf(fromDir, node.out)}">+ ${list.length - 30}</a>`;
      board += '</div>';
    }
    board += '</div>';
  }
  const tabs = `<div class="db-tabs"><button class="tab on" data-view="table"><span class="tab-ic">▦</span>Tableau</button>${board ? `<button class="tab" data-view="board"><span class="tab-ic">▥</span>Kanban · ${esc(db.cols[bc])}</button>` : ''}${sorts.length ? `<span class="db-sort">Trié par ${esc(sorts.map((s) => s.prop).join(', '))}</span>` : ''}</div>`;
  const head = inline ? `<a class="db-name" href="${urlOf(fromDir, node.out)}">${pageIcon(node)}<span>${esc(node.title)}</span></a>` : '';
  return `<div class="db${inline ? ' inline' : ''}">${head}${tabs}<div class="view v-table">${table}${more}</div>${board ? `<div class="view v-board" hidden>${board}</div>` : ''}</div>`;
}

// ---------- 4. blocs de Notion : équations, code, médias, fichiers, signets ----------
function tex(src, display) {
  try { return katex.renderToString(src, { displayMode: display, throwOnError: true, strict: false, output: 'htmlAndMathml' }); }
  catch { return null; }
}
const mathExt = {
  extensions: [
    { // bloc $$ … $$ (Notion : « Équation »)
      name: 'mathBlock', level: 'block',
      start: (s) => s.match(/^ {0,3}\$\$/m)?.index,
      tokenizer(s) {
        const m = s.match(/^ {0,3}\$\$[ \t]*\n([\s\S]*?)\n[ \t]*\$\$[ \t]*(?:\n|$)/) || s.match(/^ {0,3}\$\$([^\n]+?)\$\$[ \t]*(?:\n|$)/);
        if (m) return { type: 'mathBlock', raw: m[0], text: m[1].trim() };
      },
      renderer: (t) => { const h = tex(t.text, true); return h ? `<div class="eq">${h}</div>` : `<pre class="eq-err"><code>${esc(t.text)}</code></pre>`; },
    },
    { // $ … $ dans le texte (Notion : équation en ligne)
      name: 'mathInline', level: 'inline',
      // un « $ » collé derrière un chiffre est un prix (« 29$/mois »), pas une équation
      start: (s) => { for (let i = s.indexOf('$'); i >= 0; i = s.indexOf('$', i + 1)) if (i === 0 || !/[\d$]/.test(s[i - 1])) return i; },
      tokenizer(s) {
        const m = s.match(/^\$(?=[^\s$])((?:\\.|[^$\\])+?)(?<=[^\s\\])\$(?!\d)/);
        if (m && (m[1].length > 2000 || m[1].includes('\n\n'))) return;
        if (!m || /^(?:[,;:\/.!?)]|->)/.test(m[1])) return;
        const h = tex(m[1], false);
        if (h) return { type: 'mathInline', raw: m[0], html: h };
      },
      renderer: (t) => `<span class="eq-inline" data-md="${esc(t.raw)}" contenteditable="false">${t.html}</span>`,
    },
  ],
};
const LANG_NAME = { '': 'Plain Text', python: 'Python', bash: 'Bash', shell: 'Shell', sh: 'Shell', markdown: 'Markdown', css: 'CSS', html: 'HTML', makefile: 'Makefile', purescript: 'PureScript', r: 'R', c: 'C', jsx: 'JSX', json: 'JSON', javascript: 'JavaScript', js: 'JavaScript', typescript: 'TypeScript', sql: 'SQL', yaml: 'YAML' };
const HL_ALIAS = { jsx: 'javascript', purescript: 'haskell', html: 'xml', sh: 'bash', shell: 'bash' };
function codeBlock(text, lang) {
  lang = (lang || '').trim().toLowerCase();
  const id = HL_ALIAS[lang] || lang;
  let body = esc(text);
  if (id && hljs.getLanguage(id)) { try { body = hljs.highlight(text, { language: id, ignoreIllegals: true }).value; } catch {} }
  const name = LANG_NAME[lang] ?? (lang.charAt(0).toUpperCase() + lang.slice(1));
  return `<div class="code"><div class="code-bar"><span class="code-lang">${esc(name)}</span><button class="code-copy" type="button">Copier</button></div><pre><code class="hljs">${body}</code></pre></div>`;
}
const VIDEO = /\.(mp4|mov|m4v|webm|ogv)$/i, AUDIO = /\.(mp3|m4a|wav|ogg|oga|flac|aac)$/i, PDF = /\.pdf$/i, IMG = /\.(png|jpe?g|gif|webp|svg|avif|heic|bmp)$/i;
function fileSize(p) { try { const n = fs.statSync(p).size; return n > 1e6 ? (n / 1e6).toFixed(1) + ' Mo' : Math.max(1, Math.round(n / 1e3)) + ' Ko'; } catch { return ''; } }
// un fichier joint seul sur sa ligne : lecteur vidéo / audio, aperçu PDF, ou bloc « fichier »
function mediaBlock(abs, url, label) {
  const name = esc(label || path.basename(abs));
  if (VIDEO.test(abs)) return `<figure class="media"><video controls preload="metadata" src="${url}"></video><figcaption>${name}</figcaption></figure>`;
  if (AUDIO.test(abs)) return `<figure class="media audio"><audio controls preload="metadata" src="${url}"></audio><figcaption>${name}</figcaption></figure>`;
  if (IMG.test(abs)) return `<figure class="media"><img src="${url}" alt="${name}" loading="lazy"></figure>`;
  if (PDF.test(abs)) return `<details class="pdf"><summary><span class="file"><span class="file-ic">📄</span><span class="file-name">${name}</span><span class="file-size">${fileSize(abs)} · aperçu</span></span></summary><iframe src="${url}" loading="lazy" title="${name}"></iframe><a class="pdf-open" href="${url}" target="_blank">Ouvrir dans un onglet ↗</a></details>`;
  return fileChip(abs, url, label);
}
const fileChip = (abs, url, label) => `<a class="file" href="${url}" target="_blank"><span class="file-ic">📎</span><span class="file-name">${esc(label || path.basename(abs))}</span><span class="file-size">${fileSize(abs)}</span></a>`;
function bookmark(href, text) {
  let host = href; try { host = new URL(href).hostname.replace(/^www\./, ''); } catch {}
  const title = text && text !== href ? text : host;
  return `<a class="bookmark" href="${esc(href)}" target="_blank" rel="noopener"><span class="bm-title">${esc(title)}</span><span class="bm-url">${esc(href)}</span></a>`;
}

// ferme le <div class="todo-body"> ouvert dans chaque tâche, juste avant son </li> (en tenant compte des listes imbriquées)
function closeTodoBodies(html) {
  let out = '', depth = 0; const open = [];
  const re = /<li\b[^>]*>|<\/li>/g; let last = 0, m;
  while ((m = re.exec(html))) {
    out += html.slice(last, m.index); last = re.lastIndex;
    if (m[0] === '</li>') { depth--; if (open.length && open[open.length - 1] === depth) { open.pop(); out += '</div>'; } out += m[0]; }
    else { if (m[0].includes('class="todo')) open.push(depth); depth++; out += m[0]; }
  }
  return out + html.slice(last);
}

// ---------- 5. rendu d'une page ----------
const LINK_ONLY = /^\[([^\]]*)\]\(((?:[^()\n]|\([^()\n]*\))+)\)\s*$/;
function targetOf(srcDir, href) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) return null;
  return path.normalize(path.join(srcDir, decode(href.split('#')[0])));
}

function prepFragment(node, lines) {
  const fromDir = path.dirname(node.out);
  const srcDir = path.dirname(node.abs);
  // blocs spéciaux : vues de base intégrées, liens vers une page
  const blocks = []; const out = []; let fence = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const alone = !fence && (i === 0 || lines[i - 1].trim() === '') && (i + 1 >= lines.length || lines[i + 1].trim() === '');
    const indent = (l.match(/^\s*/) || [''])[0];
    const m = alone && l.trim().match(LINK_ONLY);
    if (m && indent) { // dans une liste : seulement les fichiers joints et les signets
      const tgt = targetOf(srcDir, m[2].trim());
      const block = tgt ? (!/\.(md|csv)$/i.test(tgt) && exists(tgt) ? mediaBlock(tgt, urlOf(fromDir, tgt), m[1]) : null)
        : /^https?:\/\//.test(m[2].trim()) ? bookmark(m[2].trim(), m[1]) : null;
      if (block) { blocks.push(block); out.push(`${indent}<div data-block="${blocks.length - 1}"></div>`); continue; }
    }
    if (m && !indent) {
      const href = m[2].trim();
      if (/^https?:\/\//.test(href)) { blocks.push(bookmark(href, m[1])); out.push(`\n<div data-block="${blocks.length - 1}"></div>\n`); continue; }
      const f = targetOf(srcDir, href);
      if (f && !/\.(md|csv)$/i.test(f) && exists(f)) { blocks.push(mediaBlock(f, urlOf(fromDir, f), m[1])); out.push(`\n<div data-block="${blocks.length - 1}"></div>\n`); continue; }
    }
    if (m && !indent) {
      const tgt = targetOf(srcDir, m[2].trim());
      const db = tgt && (dbByCsv.get(tgt) || (byAbs.get(tgt)?.kind === 'd' ? byAbs.get(tgt) : null));
      if (db) {
        const sorts = []; let j = i + 1;
        while (true) { // paragraphes « filters: » / « sort: » qui suivent
          let k = j; while (k < lines.length && lines[k].trim() === '') k++;
          if (!/^(sort|filters): ?$/.test(lines[k] || '')) break;
          let mode = null;
          for (; k < lines.length && lines[k].trim() !== ''; k++) {
            const h = lines[k].match(/^(sort|filters): ?$/);
            if (h) { mode = h[1]; continue; }
            const s = lines[k].match(/^(.*): (ascending|descending)$/);
            if (mode === 'sort' && s) sorts.push({ prop: s[1], dir: s[2] });
          }
          j = k;
        }
        const own = tgt === node.csv;
        if (!own) db.backlinks.add(node.id);
        blocks.push(renderDb(db, fromDir, { sorts, limit: own ? Infinity : 50, inline: !own }));
        out.push(`\n<div data-block="${blocks.length - 1}"></div>\n`);
        i = j - 1; continue;
      }
      const target = tgt && byAbs.get(tgt);
      if (target && target !== node) {
        target.backlinks.add(node.id);
        blocks.push(`<a class="page-link" href="${urlOf(fromDir, target.out)}">${pageIcon(target)}<span>${esc(target.title)}</span></a>`);
        out.push(`\n<div data-block="${blocks.length - 1}"></div>\n`);
        continue;
      }
    }
    if (!fence && /^(sort|filters): ?$/.test(l) && (i === 0 || lines[i - 1].trim() === '')) { // vue orpheline
      while (i + 1 < lines.length && lines[i + 1].trim() !== '') i++;
      continue;
    }
    if (!fence && /^\s*<aside>\s*$/.test(l)) { out.push('<aside>', ''); continue; }
    if (!fence && /^\s*<\/aside>\s*$/.test(l)) { out.push('', '</aside>'); continue; }
    out.push(l);
  }

  return { out, blocks };
}

function mdEngine(node, live) {
  const fromDir = path.dirname(node.out);
  const srcDir = path.dirname(node.abs);
  const marked = new Marked({ gfm: true, breaks: false });
  marked.use(mathExt);
  marked.use({
    renderer: {
      code({ text, lang }) { return codeBlock(text, lang); },
      text(token) { // en édition : garder l'échappement d'origine (« \* »)
        if (live && token.type === 'escape') return `<span data-md="${esc(token.raw)}" data-t="${esc(token.text)}">${esc(token.text)}</span>`;
        return false;
      },
      link(token) {
        const { href, tokens } = token;
        const text = this.parser.parseInline(tokens);
        const src = live ? ` data-href="${esc(href)}"` + (token.raw[0] !== '[' ? ` data-md="${esc(token.raw)}" data-t="${esc(token.text)}"` : '') : '';
        const tgt = targetOf(srcDir, href);
        if (!tgt) return `<a href="${esc(href)}"${src}${/^https?:/.test(href) ? ' target="_blank" rel="noopener"' : ''}>${text}</a>`;
        const anchor = href.includes('#') ? '#' + href.split('#').slice(1).join('#') : '';
        const page = byAbs.get(tgt) || dbByCsv.get(tgt);
        if (page) { if (page !== node) page.backlinks.add(node.id); return `<a class="mention" href="${urlOf(fromDir, page.out)}${anchor}"${src}>${text}</a>`; }
        if (exists(tgt)) return `<a href="${urlOf(fromDir, tgt)}"${src} target="_blank">${text}</a>`;
        return `<span class="broken" title="lien absent de l'export"${live ? ` data-md="${esc(token.raw)}" data-t="${esc(token.text)}"` : ''}>${text}</span>`;
      },
      html({ text }) { // HTML brut de l'export (<img>, <a>) : mêmes chemins que le Markdown
        return text.replace(/(src|href)="([^"]+)"/g, (all, attr, u) => {
          const tgt = targetOf(srcDir, u);
          if (!tgt) return all;
          const page = byAbs.get(tgt) || dbByCsv.get(tgt);
          return `${attr}="${page ? urlOf(fromDir, page.out) : urlOf(fromDir, tgt)}"`;
        });
      },
      image(token) {
        const { href, text } = token;
        const tgt = targetOf(srcDir, href);
        const src = tgt ? urlOf(fromDir, tgt) : href;
        if (tgt && (VIDEO.test(tgt) || AUDIO.test(tgt) || PDF.test(tgt))) return mediaBlock(tgt, src, text);
        return `<img src="${esc(src)}" alt="${esc(text)}" loading="lazy"${live ? ` data-md="${esc(token.raw)}" contenteditable="false"` : ''}>`;
      },
    },
  });
  return marked;
}

function postFragment(html, blocks) {
  html = html.replace(/<div data-block="(\d+)"><\/div>/g, (_, n) => blocks[+n]);
  html = html.replace(/<aside>\s*<p>((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|‍\p{Extended_Pictographic}️?|\p{Emoji_Modifier})*)\s*/gu,
    (_, ic) => `<aside class="callout"><div class="callout-ic">${ic}</div><div class="callout-body"><p>`)
    .replace(/<aside>\s*(<img [^>]*?width="40px"[^>]*>)\s*/g, (_, img) => `<aside class="callout"><div class="callout-ic">${img.replace(/ width="40px"/, '')}</div><div class="callout-body">`)
    .replace(/<aside>/g, '<aside class="callout"><div class="callout-ic">💡</div><div class="callout-body">');
  { // fermer chaque encadré une seule fois (l'export contient parfois un </aside> en trop)
    let depth = 0;
    html = html.replace(/<aside class="callout">|<\/aside>/g, (t) => (t !== '</aside>' ? (depth++, t) : depth > 0 ? (depth--, '</div></aside>') : ''));
  }
  html = html.replace(/<li>(<p>)?<input (checked="" )?disabled="" type="checkbox">\s*([\s\S]*?)(?=<(?:ul|ol|div|p|figure|details|pre|table|blockquote|a class="file")[\s>]|<\/p>|<\/li>)/g,
    (_, p, c, text) => `<li class="todo${c ? ' done' : ''}"><span class="cb${c ? ' on' : ''}"></span><div class="todo-body">${p || ''}<span class="todo-text">${text}</span>`)
  html = closeTodoBodies(html);

  return html;
}

// un morceau de Markdown -> HTML (live : garde de quoi retrouver la source en édition)
function renderFragment(node, md, live = false) {
  const { out, blocks } = prepFragment(node, md.split('\n'));
  const src = out.join('\n');
  return { html: postFragment(mdEngine(node, live).parse(src), blocks), text: mdText(src) };
}
const renderInline = (node, text) => mdEngine(node, true).parseInline(text);

// ce qui suit le contenu : sous-pages non citées, base, pages hors CSV
function appendix(node, html) {
  const fromDir = path.dirname(node.out);
  let out = '';
  // contenu d'une page virtuelle, ou sous-pages non citées dans le corps
  const linked = new Set([...html.matchAll(/href="([^"]+)"/g)].map((m) => decode(m[1])));
  const missing = node.children.filter((c) => c.kind !== 'r' && !linked.has(decode(urlOf(fromDir, c.out))));
  if (missing.length && node.kind !== 'd') {
    out += missing.sort((a, b) => collator.compare(sortKey(a.rawTitle), sortKey(b.rawTitle)))
      .map((c) => c.kind === 'd' && c.csv && node.kind === 'w' ? `<a class="page-link" href="${urlOf(fromDir, c.out)}">${pageIcon(c)}<span>${esc(c.title)}</span></a>`
        : `<a class="page-link" href="${urlOf(fromDir, c.out)}">${pageIcon(c)}<span>${esc(c.title)}</span></a>`).join('\n');
  }
    if (node.kind === 'd' && !html.includes('class="db"')) out += renderDb(node, fromDir);
  if (node.kind === 'd') {
    const extra = loadDb(node).extra;
    if (extra.length) out += `<h3>Autres pages de la base</h3>` + extra.map((c) => `<a class="page-link" href="${urlOf(fromDir, c.out)}">${pageIcon(c)}<span>${esc(c.title)}</span></a>`).join('');
  }
  return out;
}


function bodyLines(node, md) {
  let lines = md.split('\n');
  if (/^# /.test(lines[0] || '')) lines.shift();
  if (node.kind === 'r' && node.parent?.kind === 'd' && node.parent.csv) loadDb(node.parent);
  if (node.kind === 'r' && node.row) { // retirer les lignes de propriétés
    const cols = loadDb(node.row.db).cols;
    let i = 0;
    while (i < lines.length && lines[i].trim() === '') i++;
    while (i < lines.length && (/^([^:]{1,80}): /.test(lines[i]) && cols.includes(lines[i].split(': ')[0]))) i++;
    lines = lines.slice(i);
  }
  return lines;
}

function renderPage(node, override) {
  const md = override ?? (node.virtual ? '' : fs.readFileSync(node.abs, 'utf8').replace(/^\uFEFF/, ''));
  const r = renderFragment(node, bodyLines(node, md).join('\n'));
  node.text = r.text;
  return r.html + appendix(node, r.html);
}

// ---------- édition en direct : la page en blocs ----------
function linkKind(node) {
  const srcDir = path.dirname(node.abs);
  return (href) => {
    if (/^https?:\/\//.test(href)) return 'url';
    const t = targetOf(srcDir, href);
    if (!t) return null;
    if (dbByCsv.get(t) || byAbs.get(t)?.kind === 'd') return 'db';
    if (byAbs.get(t)) return byAbs.get(t) !== node ? 'page' : null;
    return !/\.(md|csv)$/i.test(t) && exists(t) ? 'file' : null;
  };
}
const TEXT_BLOCK = new Set(['p', 'h1', 'h2', 'h3', 'bullet', 'num', 'todo', 'quote']);
const dedent = (raw) => { const ls = raw.split('\n'); const n = Math.min(...ls.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length)); return ls.map((l) => l.slice(Number.isFinite(n) ? n : 0)).join('\n'); };
let blockSeq = 0;
function decorate(node, blocks) {
  for (const b of blocks) {
    b.id = 'b' + (++blockSeq);
    if (TEXT_BLOCK.has(b.type)) b.html = renderInline(node, b.text);
    else if (b.type === 'callout') decorate(node, b.children);
    else if (b.type === 'code') b.html = codeBlock(b.text, b.lang);
    else if (b.type === 'eq') { const h = tex(b.text, true); b.html = h ? `<div class="eq">${h}</div>` : `<pre class="eq-err"><code>${esc(b.text)}</code></pre>`; }
    else if (b.type === 'table') b.cells = b.rows.map((r) => r.map((c) => renderInline(node, c)));
    else if (b.hidden) b.html = '';
    else b.html = renderFragment(node, dedent(b.raw), true).html;
  }
  return blocks;
}
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
// changes when the list of pages changes: page numbers held by an open tab are then out of date
let gen; const genOf = () => (gen ??= sha(pages.map((n) => n.rel).join('\n')).slice(0, 12));
function liveDoc(node) {
  const md = fs.readFileSync(node.abs, 'utf8').replace(/^\uFEFF/, '');
  if (node.kind === 'r' && node.parent?.kind === 'd' && node.parent.csv) loadDb(node.parent);
  const { head, body } = splitHead(md, node.row ? loadDb(node.row.db).cols : null);
  const doc = parseBlocks(body, linkKind(node));
  return { head, lead: doc.lead, blocks: decorate(node, doc.blocks), hash: sha(md), rawTitle: node.rawTitle, icon: node.icon, title: node.title };
}
// rendu de blocs envoyés par l'éditeur (après une frappe, un collage, un changement de source)
function renderBlocks(node, md) { return decorate(node, parseBlocks(md, linkKind(node)).blocks); }
function livePage(node) {
  if (node.virtual || !fs.existsSync(node.abs)) return shell(node, renderPage(node), { live: true });
  const doc = liveDoc(node);
  NVBlocks.number(doc.blocks);
  const body = `<div class="blocks" id="nvBlocks">${NVBlocks.render(doc.blocks)}</div><div class="appendix">${appendix(node, JSON.stringify(doc.blocks))}</div>`
    + `<script type="application/json" id="nvDoc">${JSON.stringify(doc).replace(/</g, '\\u003c')}</script>`;
  return shell(node, body, { live: true });
}

// texte brut d'une page pour la recherche (sans les bases intégrées ni la syntaxe Markdown)
function mdText(src) {
  return src
    .replace(/<div data-block="\d+"><\/div>/g, ' ')
    .replace(/!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)/g, ' ')
    .replace(/\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '$1')
    .replace(/<[^>\n]{1,300}>/g, ' ')
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+\.)[ \t]+(?:\[[ x]\][ \t]+)?/gm, '')
    .replace(/^[ \t]*(?:```|~~~|\$\$).*$/gm, '')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/^[ \t]*\|?[-:| \t]+\|?[ \t]*$/gm, '')
    .replace(/[ \t]*\|[ \t]*/g, ' · ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ').replace(/\n[ \t]*/g, '\n').replace(/\n{2,}/g, '\n').trim();
}
// date connue d'une fiche : modifiée, sinon créée, sinon première colonne date
function rowDate(node) {
  if (!node.row) return 0;
  const db = loadDb(node.row.db);
  const r = node.row.vals || db.rows[node.row.i];
  const dateCols = db.cols.map((c, i) => i).filter((i) => db.types[i] === 'date');
  const pick = dateCols.find((i) => /updat|modif|edit/i.test(db.cols[i])) ?? dateCols.find((i) => /creat|cré/i.test(db.cols[i])) ?? dateCols[0];
  if (pick === undefined || !r[pick]) return 0;
  return Date.parse(r[pick].split(' → ')[0].replace(/ \(\w+\)$/, '')) || 0;
}

function propsBlock(node) {
  if (!node.row) return '';
  const db = loadDb(node.row.db);
  const r = node.row.vals || db.rows[node.row.i];
  const fromDir = path.dirname(node.out);
  return '<div class="props">' + db.cols.map((c, ci) => (ci === 0 ? '' :
    `<div class="prop"><div class="prop-name"><span class="th-ic">${TYPE_ICON[db.types[ci]]}</span>${esc(c)}</div><div class="prop-val t-${db.types[ci]}" data-r="${node.id}" data-c="${ci}">${cell(db, ci, r[ci], fromDir, path.dirname(node.row.db.csv)) || '<span class="empty">Vide</span>'}</div></div>`)).join('') + '</div>';
}

function crumbs(node) {
  const chain = [];
  for (let n = node; n; n = n.parent) chain.unshift(n);
  const fromDir = path.dirname(node.out);
  let parts = chain.map((n) => `<a class="crumb" href="${urlOf(fromDir, n.out)}">${n.kind === 'w' ? `<span class="ws-av">${esc(n.title[0])}</span>` : pageIcon(n)}<span>${esc(n.title)}</span></a>`);
  if (parts.length > 5) parts = [parts[0], parts[1], '<span class="crumb">…</span>', ...parts.slice(-2)];
  return parts.join('<span class="sep">/</span>');
}

function shell(node, body, { live = false } = {}) {
  const fromDir = path.dirname(node.out);
  const A = urlOf(fromDir, path.join(SITE, 'assets'));
  const full = node.kind === 'd' ? ' full' : '';
  const icon = node.kind === 'w' ? `<div class="page-icon ws-big">${esc(node.title[0])}</div>` : node.icon ? `<div class="page-icon">${node.icon}</div>` : '';
  const back = [...node.backlinks].map((id) => pages[id]).filter((p) => p !== node);
  const backHtml = back.length ? `<details class="backlinks"><summary>↗ ${back.length} lien${back.length > 1 ? 's' : ''} entrant${back.length > 1 ? 's' : ''}</summary>${back.map((p) => `<a class="page-link small" href="${urlOf(fromDir, p.out)}">${pageIcon(p)}<span>${esc(p.title)}</span></a>`).join('')}</details>` : '';
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(node.rawTitle)}</title>
<link rel="stylesheet" href="${A}/katex.css"><link rel="stylesheet" href="${A}/notion.css">
<script>window.NV={root:${JSON.stringify(urlOf(fromDir, SITE) || '.')},id:${node.id},gen:"${genOf()}"};try{var t=localStorage.getItem('nv-theme');if(t)document.documentElement.dataset.theme=t}catch(e){}</script>
<script src="${A}/nav.js" defer></script><script src="${A}/app.js" defer></script><script src="${A}/search-ui.js" defer></script>${live ? `<script src="${A}/blockdom.js" defer></script><script src="${A}/edit.js" defer></script>` : ''}
</head><body${live ? ' class="nv-live"' : ''}>
<div class="app"><nav class="sidebar" id="sidebar"></nav>
<main class="main"><header class="topbar"><button class="sb-open" id="sbOpen" title="Ouvrir la barre latérale">☰</button><div class="crumbs">${crumbs(node)}</div><div class="top-right">${live ? '<span class="ed-status" id="edStatus"></span>' : '<span class="ro">Archive · lecture seule</span>'}</div></header>
<div class="scroller"><article class="page${full}">${icon}<h1 class="page-title">${esc(node.title)}</h1>${backHtml}${propsBlock(node)}<div class="content">${body}</div></article></div></main></div>
</body></html>`;
}

// ---------- 5. écriture ----------
const t0 = Date.now();
if (!write) return { ROOT, SITE, pages, byAbs, renderPage, propsBlock, loadDb, rowProps, livePage, liveDoc, renderBlocks, renderInline, renderDb, dropDb: (n) => dbCache.delete(n.id), urlOf, gen: genOf() };
fs.rmSync(SITE, { recursive: true, force: true });
fs.mkdirSync(path.join(SITE, 'assets'), { recursive: true });
fs.cpSync(ASSETS, path.join(SITE, 'assets'), { recursive: true });
fs.copyFileSync(path.join(KATEX_DIST, 'katex.min.css'), path.join(SITE, 'assets', 'katex.css'));
fs.mkdirSync(path.join(SITE, 'assets', 'fonts'), { recursive: true });
for (const f of fs.readdirSync(path.join(KATEX_DIST, 'fonts'))) if (f.endsWith('.woff2')) fs.copyFileSync(path.join(KATEX_DIST, 'fonts', f), path.join(SITE, 'assets', 'fonts', f));

// rendu en deux passes : la première remplit les liens entrants, la seconde écrit
const bodies = pages.map((n) => { try { return renderPage(n); } catch (e) { console.error('ERREUR', n.rel, e.message); return `<p class="broken">Erreur de rendu : ${esc(e.message)}</p>`; } });
let bytes = 0;
pages.forEach((n, i) => {
  fs.mkdirSync(path.dirname(n.out), { recursive: true });
  const html = shell(n, bodies[i]);
  bytes += html.length;
  fs.writeFileSync(n.out, html);
});

// navigation : [titre, icône, lien depuis _site, parent, type, espace]
const nav = {
  ws: WS.map((w) => ({ name: w, home: wsHome[w].id })),
  p: pages.map((n) => [n.title, n.icon, path.relative(SITE, n.out).split(path.sep).map(encodeURIComponent).join('/'), n.parent ? n.parent.id : -1, n.kind, WS.indexOf(n.ws), n.virtual ? '' : n.rel]),
};
fs.writeFileSync(path.join(SITE, 'assets', 'nav.js'), 'window.NAV=' + JSON.stringify(nav) + ';\n');

// index de recherche, un fichier par espace (chargés à la première recherche) : [id, texte, date]
let idxBytes = 0;
WS.forEach((w, wi) => {
  const rows = pages.filter((n) => n.ws === w && n.kind !== 'w').map((n) => {
    let t = n.text || '';
    if (n.row) {
      const db = loadDb(n.row.db); const r = n.row.vals || db.rows[n.row.i];
      const props = db.cols.map((c, i) => (i && r[i] ? `${c} : ${db.types[i] === 'relation' ? r[i].replace(/ \([^()]*\.md\)/g, '') : r[i]}` : '')).filter(Boolean).join('\n');
      t = props + (t ? '\n' + t : '');
    }
    return [n.id, t, rowDate(n)];
  });
  const js = `(window.NV_IDX=window.NV_IDX||{})[${wi}]=${JSON.stringify(rows)};\nwindow.NV_IDX_DONE&&NV_IDX_DONE(${wi});\n`;
  idxBytes += js.length;
  fs.writeFileSync(path.join(SITE, 'assets', `search-${wi}.js`), js);
});
if (!quiet) console.log(`search index: ${(idxBytes / 1e6).toFixed(1)} MB`);
fs.writeFileSync(path.join(SITE, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Notion</title><script src="assets/nav.js"></script><script>
var last;try{last=localStorage.getItem('nv-last')}catch(e){}
var home=NAV.p[NAV.ws[0].home][2];location.replace(last&&NAV.p.some(function(p){return p[2]===last})?last:home);</script>`);
fs.writeFileSync(path.join(ROOT, 'Ouvrir comme Notion.html'), `<!doctype html><meta charset="utf-8"><title>Notion</title><meta http-equiv="refresh" content="0;url=_site/index.html"><a href="_site/index.html">Ouvrir</a>\n`);

const counts = pages.reduce((a, n) => ((a[n.kind] = (a[n.kind] || 0) + 1), a), {});
if (!quiet) console.log(`${pages.length} pages written (${counts.p || 0} pages, ${counts.d || 0} databases, ${counts.r || 0} rows, ${counts.w} workspaces), ${(bytes / 1e6).toFixed(1)} MB, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
return { ROOT, SITE, pages, byAbs, renderPage, propsBlock, loadDb, rowProps, livePage, liveDoc, renderBlocks, renderInline, renderDb, dropDb: (n) => dbCache.delete(n.id), urlOf, gen: genOf() };
}

// CLI
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const root = process.argv[2];
  if (!root) { console.error('Usage: node build.mjs <archive-folder>'); process.exit(1); }
  build(root);
}
