#!/usr/bin/env node
// notion-local — the same site as build.mjs, editable in place like Notion.
//
//   node serve.mjs <archive> [--port 3018]
//
// Listens on 127.0.0.1 only. Pages are rendered on the fly as blocks; the browser sends back
// the page's Markdown, in which only the blocks you touched have changed. Every save:
//   1. is refused if the file changed on disk since the page was loaded (no silent overwrite);
//   2. keeps the previous version in <archive>/_historique/ (at most one copy per 10 minutes);
//   3. for a database row, copies its title and properties into the base's CSV.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { build, parseCSV } from './build.mjs';

const args = process.argv.slice(2);
const root = path.resolve(args.find((a) => !a.startsWith('--')) || '');
const port = +(args[args.indexOf('--port') + 1] || process.env.PORT || 3018);
if (!args.length || !fs.existsSync(root)) { console.error('Usage: node serve.mjs <archive-folder> [--port 3018]'); process.exit(1); }

let ctx, byOut, byRel;
function rebuild(quiet = true) {
  ctx = build(root, { quiet });
  byOut = new Map(ctx.pages.map((n) => [n.out, n]));
  byRel = new Map(ctx.pages.filter((n) => !n.virtual).map((n) => [n.rel, n]));
}
rebuild(false);
// the static copy and the search index are refreshed once you stop typing for a while
let idle = null;
const refreshLater = () => { clearTimeout(idle); idle = setTimeout(() => rebuild(), 20000); };

const HIST = path.join(root, '_historique');
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
const read = (p) => fs.readFileSync(p, 'utf8').replace(/^﻿/, '');
// A page is named by its file path (never changes). A page number is only valid for the list of
// pages it was issued with: after a page is created elsewhere, an old tab is told to reload.
class Stale extends Error {}
const mine = (o) => (o.rel ? byRel.get(o.rel) : null) || null;
function byNumber(id, gen) { if (gen !== ctx.gen) throw new Stale(); return ctx.pages[+id] || null; }
const siteUrl = (n) => '/' + path.relative(root, n.out).split(path.sep).map(encodeURIComponent).join('/');
const titleOf = (md) => { const m = md.match(/^# (.*)$/m); return m ? m[1].trim() : null; };

// ---------- history ----------
const lastCopy = new Map();
function backup(abs, force = false) {
  if (!fs.existsSync(abs)) return;
  const now = Date.now();
  if (!force && now - (lastCopy.get(abs) || 0) < 10 * 60 * 1000) return;
  lastCopy.set(abs, now);
  const dir = path.join(HIST, path.relative(root, abs));
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(abs, path.join(dir, new Date().toISOString().replace(/[:.]/g, '-') + path.extname(abs)));
}

// ---------- CSV ----------
const csvCell = (v) => (/[",\n\r]|^\s|\s$/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
const csvWrite = (file, rows) => fs.writeFileSync(file, '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n');
const isRow = (n) => n && n.row && !n.row.vals && n.row.db.csv;

// a database row: copy the title and the "Property: value" lines of the page into the CSV
function syncRow(n) {
  if (!isRow(n)) return 0;
  const csv = n.row.db.csv;
  const rows = parseCSV(fs.readFileSync(csv, 'utf8'));
  const header = rows[0], data = rows[n.row.i + 1];
  if (!header || !data) return 0;
  const cols = header.map((c) => c.trim());
  const props = ctx.rowProps(n, cols);
  const title = titleOf(read(n.abs));
  let changed = 0;
  if (title !== null && data[0] !== title) { data[0] = title; changed++; }
  cols.forEach((c, i) => {
    if (i === 0 || props[c] === undefined) return;
    if ((data[i] ?? '') !== props[c]) { data[i] = props[c]; changed++; }
  });
  if (changed) { backup(csv); csvWrite(csv, rows); ctx.dropDb(n.row.db); ctx.loadDb(n.row.db); }
  return changed;
}

// set one property of a row: in the page (its "Property: value" lines) and in the CSV
function setProp(n, ci, value) {
  const db = ctx.loadDb(n.row.db);
  const cols = db.cols, col = cols[ci];
  value = String(value).replace(/\r?\n/g, ' ').trim();
  const lines = read(n.abs).split('\n');
  let i = /^# /.test(lines[0] || '') ? 1 : 0;
  const top = i;
  while (i < lines.length && lines[i].trim() === '') i++;
  const start = i; const have = {};
  while (i < lines.length) {
    const m = lines[i].match(/^([^:]{1,80}): (.*)$/);
    if (!m || !cols.includes(m[1])) break;
    have[m[1]] = m[2]; i++;
  }
  if (value) have[col] = value; else delete have[col];
  const block = cols.slice(1).filter((c) => have[c] !== undefined).map((c) => `${c}: ${have[c]}`);
  let rest = lines.slice(i);
  while (rest.length && rest[0].trim() === '') rest.shift();
  const out = lines.slice(0, top);
  if (top) out.push('');
  if (block.length) { out.push(...block); if (rest.length) out.push(''); }
  out.push(...rest);
  backup(n.abs);
  fs.writeFileSync(n.abs, out.join('\n'));
  if (isRow(n)) {
    const csv = n.row.db.csv;
    const rows = parseCSV(fs.readFileSync(csv, 'utf8'));
    const data = rows[n.row.i + 1];
    if (data) { while (data.length < cols.length) data.push(''); data[ci] = value; backup(csv); csvWrite(csv, rows); }
  }
  const base = n.row.db;
  ctx.dropDb(base); ctx.loadDb(base);
  refreshLater();
}

function safeName(t) {
  return (t.trim() || 'Sans titre').replace(/[\/\\:*?"<>|\n\r\t]/g, ' ').replace(/\s+/g, ' ').slice(0, 100).trim();
}
const mdLink = (text, fromAbs, toAbs) => `[${text.replace(/[\[\]]/g, '')}](${path.relative(path.dirname(fromAbs), toAbs).split(path.sep).map(encodeURIComponent).join('/')})`;

// ---------- API ----------
const api = {
  'GET /api/ping': () => ({ ok: true }),
  'GET /api/doc': (o) => {
    const n = mine(o);
    if (!n || n.virtual) return { error: 'Cette page n’a pas de fichier.' };
    return ctx.liveDoc(n);
  },
  // render blocks typed, pasted or edited as source: Markdown in, decorated blocks out
  'POST /api/blocks': (b) => {
    const n = mine(b);
    if (!n) return { error: 'Page inconnue' };
    return { blocks: ctx.renderBlocks(n, String(b.md)) };
  },
  'POST /api/inline': (b) => {
    const n = mine(b);
    if (!n) return { error: 'Page inconnue' };
    return { html: (b.texts || []).map((t) => ctx.renderInline(n, String(t))) };
  },
  'POST /api/save': (b) => {
    const n = mine(b);
    if (!n || n.virtual) return { error: 'Page inconnue' };
    const current = read(n.abs);
    if (sha(current) !== b.hash) return { error: 'conflict', message: 'La page a changé sur le disque depuis son ouverture.' };
    if (current === b.md) return { ok: true, hash: b.hash };
    backup(n.abs);
    fs.writeFileSync(n.abs, b.md);
    const retitled = titleOf(current) !== titleOf(b.md);
    syncRow(n);
    if (retitled) rebuild(); else refreshLater();
    return { ok: true, hash: sha(b.md), retitled };
  },
  'POST /api/new': (b) => {
    const parent = byNumber(b.parent, b.gen);
    if (!parent) return { error: 'Page parente inconnue' };
    const title = String(b.title || '').trim() || 'Sans titre';
    // a page's children live in the folder that has its name (Notion's export layout)
    const dir = parent.kind === 'w' ? path.join(root, parent.ws) : parent.abs.replace(/\.md$/, '');
    fs.mkdirSync(dir, { recursive: true });
    let name = safeName(title), file = path.join(dir, name + '.md'), k = 2;
    while (fs.existsSync(file)) file = path.join(dir, `${name} ${k++}.md`);
    if (parent.kind === 'd' && parent.csv) { // new database row
      const rows = parseCSV(fs.readFileSync(parent.csv, 'utf8'));
      backup(parent.csv);
      rows.push([title, ...Array(Math.max(0, rows[0].length - 1)).fill('')]);
      csvWrite(parent.csv, rows);
    }
    fs.writeFileSync(file, `# ${title}\n\n`);
    rebuild();
    const created = ctx.byAbs.get(file);
    const from = b.from ? byRel.get(b.from) : null; // the page that asked: give it a link to insert
    return { ok: true, url: created ? siteUrl(created) : null, link: from && !from.virtual ? mdLink(title, from.abs, file) : null };
  },
  // a property of a row: its current value and what can be chosen
  'GET /api/cell': (o) => {
    const n = byNumber(o.id, o.gen), ci = +o.c;
    if (!n || !n.row) return { error: 'Fiche inconnue' };
    const db = ctx.loadDb(n.row.db);
    const r = n.row.vals || db.rows[n.row.i];
    return { col: db.cols[ci], type: db.types[ci], value: r[ci] || '', options: [...(db.colors[ci]?.keys() || [])] };
  },
  'POST /api/cell': (b) => {
    const n = byNumber(b.id, b.gen);
    if (!n || !n.row || n.virtual) return { error: 'Fiche inconnue' };
    setProp(n, +b.c, b.value ?? '');
    const md = read(n.abs);
    return { ok: true, hash: sha(md), props: ctx.propsBlock(n), doc: b.doc ? ctx.liveDoc(n) : null };
  },
  'GET /api/history': (o) => {
    const n = mine(o);
    if (!n || n.virtual) return { versions: [] };
    const dir = path.join(HIST, n.rel);
    const versions = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().reverse() : [];
    return { versions: versions.map((f) => ({ file: f, date: f.replace(/^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d).*$/, '$1 $2:$3:$4 UTC') })) };
  },
  'POST /api/restore': (b) => {
    const n = mine(b);
    const p = n && path.join(HIST, n.rel, path.basename(b.file || ''));
    if (!p || !fs.existsSync(p)) return { error: 'Version introuvable' };
    backup(n.abs, true);
    fs.writeFileSync(n.abs, read(p));
    syncRow(n);
    rebuild();
    return { ok: true };
  },
};

// a pasted or dropped file: stored next to the workspace's other attachments
function upload(req, res, u) {
  const n = byRel.get(u.searchParams.get('rel')) || null;
  const chunks = []; let size = 0;
  req.on('data', (c) => { size += c.length; if (size > 200e6) req.destroy(); else chunks.push(c); });
  req.on('end', () => {
    let out;
    try {
      if (!n || n.virtual) throw new Error('Page inconnue');
      const name = safeName(u.searchParams.get('name') || 'fichier').replace(/\s/g, '_') || 'fichier';
      const dir = path.join(root, n.ws, 'attachments', crypto.randomUUID());
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, name);
      fs.writeFileSync(file, Buffer.concat(chunks));
      const link = mdLink(name, n.abs, file);
      out = { ok: true, md: /\.(png|jpe?g|gif|webp|svg|avif|mp4|mov|webm|mp3|m4a|wav|pdf)$/i.test(name) ? '!' + link : link };
    } catch (e) { out = { error: e.message }; }
    res.writeHead(out.error ? 400 : 200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(out));
  });
}

// ---------- pages and files ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.woff2': 'font/woff2', '.csv': 'text/csv; charset=utf-8', '.md': 'text/markdown; charset=utf-8' };
function serveFile(req, res, urlPath) {
  let rel; try { rel = decodeURIComponent(urlPath); } catch { res.writeHead(400).end(); return; }
  if (rel === '/' || rel === '') { res.writeHead(302, { Location: '/_site/index.html' }).end(); return; }
  let abs = path.normalize(path.join(root, rel));
  if (!abs.startsWith(root + path.sep)) { res.writeHead(404).end('Not found'); return; }
  const page = byOut.get(abs);
  if (page) { // rendered now, from the Markdown as it is on disk
    let html;
    try { html = ctx.livePage(page); } catch (e) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Erreur de rendu : ' + e.message); return; }
    res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store' }).end(html);
    return;
  }
  if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) { res.writeHead(404).end('Not found'); return; }
  const size = fs.statSync(abs).size;
  const type = TYPES[path.extname(abs).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range && req.headers.range.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const start = range[1] ? +range[1] : 0, end = range[2] ? Math.min(+range[2], size - 1) : size - 1;
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
    fs.createReadStream(abs, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
    fs.createReadStream(abs).pipe(res);
  }
}

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  // only this machine's pages may write (blocks requests sent by other websites)
  const origin = req.headers.origin;
  if (req.method === 'POST' && origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) { res.writeHead(403).end(); return; }
  if (req.method === 'POST' && u.pathname === '/api/upload') return upload(req, res, u);
  const handler = api[`${req.method} ${u.pathname}`];
  if (!handler) return serveFile(req, res, u.pathname);
  let body = '';
  req.on('data', (c) => { body += c; if (body.length > 20e6) req.destroy(); });
  req.on('end', () => {
    let out;
    try { out = handler(req.method === 'GET' ? Object.fromEntries(u.searchParams) : JSON.parse(body || '{}')); }
    catch (e) { out = { error: e instanceof Stale ? 'stale' : e.message }; }
    res.writeHead(out && out.error === 'conflict' ? 409 : out && out.error ? 400 : 200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(out));
  });
}).listen(port, '127.0.0.1', () => console.log(`Editable on http://127.0.0.1:${port}/  (Ctrl+C to stop)`));
