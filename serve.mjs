#!/usr/bin/env node
// notion-local — the same site as build.mjs, plus editing.
//
//   node serve.mjs <archive> [--port 3018]
//
// Listens on 127.0.0.1 only. Every save:
//   1. refuses if the file changed on disk since you opened it (no silent overwrite);
//   2. keeps the previous version in <archive>/_historique/<page path>/<date>.md;
//   3. writes the Markdown, and for a database row copies its properties into the base's CSV;
//   4. rebuilds the site.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { build, parseCSV } from './build.mjs';

const args = process.argv.slice(2);
const root = path.resolve(args.find((a) => !a.startsWith('--')) || '');
const port = +(args[args.indexOf('--port') + 1] || process.env.PORT || 3018);
if (!args.length || !fs.existsSync(root)) { console.error('Usage: node serve.mjs <archive-folder> [--port 3018]'); process.exit(1); }

let ctx = build(root);
const HIST = path.join(root, '_historique');
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
const read = (p) => fs.readFileSync(p, 'utf8').replace(/^﻿/, '');
const node = (id) => ctx.pages[+id];
const siteUrl = (n) => '/' + path.relative(root, n.out).split(path.sep).map(encodeURIComponent).join('/');

// ---------- CSV ----------
const csvCell = (v) => (/[",\n\r]|^\s|\s$/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
const csvWrite = (file, rows) => fs.writeFileSync(file, '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n');

function backup(abs) {
  if (!fs.existsSync(abs)) return;
  const rel = path.relative(root, abs);
  const dir = path.join(HIST, rel);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(abs, path.join(dir, new Date().toISOString().replace(/[:.]/g, '-') + path.extname(abs)));
}

// a database row: copy the properties written at the top of the page into the CSV
function syncRow(n) {
  if (!n.row || n.row.vals || !n.row.db.csv) return 0;
  const csv = n.row.db.csv;
  const rows = parseCSV(fs.readFileSync(csv, 'utf8'));
  const header = rows[0], data = rows[n.row.i + 1];
  if (!header || !data) return 0;
  const cols = header.map((c) => c.trim());
  const props = ctx.rowProps(n, cols);
  const title = (read(n.abs).match(/^# (.*)$/m) || [])[1];
  let changed = 0;
  if (title !== undefined && data[0] !== title.trim()) { data[0] = title.trim(); changed++; }
  cols.forEach((c, i) => {
    if (i === 0 || props[c] === undefined) return; // a property line you delete is left as is in the CSV
    if ((data[i] ?? '') !== props[c]) { data[i] = props[c]; changed++; }
  });
  if (changed) { backup(csv); csvWrite(csv, rows); }
  return changed;
}

function safeName(t) {
  return (t.trim() || 'Sans titre').replace(/[\/\\:*?"<>|\n\r\t]/g, ' ').replace(/\s+/g, ' ').slice(0, 100).trim();
}

// ---------- API ----------
const api = {
  'GET /api/ping': () => ({ ok: true }),
  'GET /api/page': (q) => {
    const n = node(q.get('id'));
    if (!n || n.virtual || n.kind === 'w') return { error: 'Cette page n’a pas de fichier à modifier.' };
    const md = read(n.abs);
    return { md, hash: sha(md), rel: n.rel, kind: n.kind, isRow: !!(n.row && !n.row.vals) };
  },
  'POST /api/preview': (q, b) => {
    const n = node(b.id);
    if (!n) return { error: 'Page inconnue' };
    return { html: ctx.renderPage(n, String(b.md).replace(/^﻿/, '')) };
  },
  'POST /api/save': (q, b) => {
    const n = node(b.id);
    if (!n || n.virtual) return { error: 'Page inconnue' };
    const current = read(n.abs);
    if (sha(current) !== b.hash) return { error: 'conflict', message: 'La page a changé sur le disque depuis son ouverture. Recharge-la avant d’enregistrer.' };
    if (current === b.md) return { ok: true, unchanged: true };
    backup(n.abs);
    fs.writeFileSync(n.abs, b.md);
    const synced = syncRow(n);
    ctx = build(root, { quiet: true });
    return { ok: true, synced };
  },
  'POST /api/new': (q, b) => {
    const parent = node(b.parent);
    if (!parent) return { error: 'Page parente inconnue' };
    const title = String(b.title || '').trim() || 'Sans titre';
    // a page's children live in the folder that has its name (Notion's export layout)
    const dir = parent.kind === 'w' ? path.join(root, parent.ws) : parent.abs.replace(/\.md$/, '');
    fs.mkdirSync(dir, { recursive: true });
    let name = safeName(title), file = path.join(dir, name + '.md'), k = 2;
    while (fs.existsSync(file)) file = path.join(dir, `${name} ${k++}.md`);
    let props = '';
    if (parent.kind === 'd' && parent.csv) { // new database row: one empty line per property, ready to fill
      const rows = parseCSV(fs.readFileSync(parent.csv, 'utf8'));
      props = rows[0].slice(1).map((c) => `${c.trim()}: `).join('\n') + '\n\n';
      backup(parent.csv);
      rows.push([title, ...Array(Math.max(0, rows[0].length - 1)).fill('')]);
      csvWrite(parent.csv, rows);
    }
    fs.writeFileSync(file, `# ${title}\n\n${props}`);
    ctx = build(root, { quiet: true });
    const created = ctx.byAbs.get(file);
    return { ok: true, url: created ? siteUrl(created) : null };
  },
  'GET /api/history': (q) => {
    const n = node(q.get('id'));
    if (!n || n.virtual) return { versions: [] };
    const dir = path.join(HIST, n.rel);
    const versions = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().reverse() : [];
    return { versions: versions.map((f) => ({ file: f, date: f.replace(/^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d).*$/, '$1 $2:$3:$4') })) };
  },
  'GET /api/version': (q) => {
    const n = node(q.get('id'));
    const f = path.basename(q.get('file') || '');
    const p = n && path.join(HIST, n.rel, f);
    return p && fs.existsSync(p) ? { md: read(p) } : { error: 'Version introuvable' };
  },
};

// ---------- static files (with Range, for videos) ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.woff2': 'font/woff2', '.csv': 'text/csv; charset=utf-8', '.md': 'text/markdown; charset=utf-8' };
function serveFile(req, res, urlPath) {
  let rel; try { rel = decodeURIComponent(urlPath); } catch { res.writeHead(400).end(); return; }
  if (rel === '/' || rel === '') { res.writeHead(302, { Location: '/_site/index.html' }).end(); return; }
  const abs = path.normalize(path.join(root, rel));
  if (!abs.startsWith(root + path.sep) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) { res.writeHead(404).end('Not found'); return; }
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
  const handler = api[`${req.method} ${u.pathname}`];
  if (!handler) return serveFile(req, res, u.pathname);
  // only this machine's pages may call the API (blocks cross-site requests from other tabs)
  const origin = req.headers.origin;
  if (req.method === 'POST' && origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) { res.writeHead(403).end(); return; }
  let body = '';
  req.on('data', (c) => { body += c; if (body.length > 20e6) req.destroy(); });
  req.on('end', () => {
    let out;
    try { out = handler(u.searchParams, body ? JSON.parse(body) : {}); }
    catch (e) { out = { error: e.message }; }
    res.writeHead(out && out.error === 'conflict' ? 409 : out && out.error ? 400 : 200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(out));
  });
}).listen(port, '127.0.0.1', () => console.log(`Editable on http://127.0.0.1:${port}/  (Ctrl+C to stop)`));
