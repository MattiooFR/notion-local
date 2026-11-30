// Live editing, like Notion: click in the page and type. Loaded only by serve.mjs.
// The page is a list of blocks. A block you don't touch keeps its exact Markdown source;
// a block you edit is rewritten from what you see. The file is saved as you type.
(function () {
  if (!document.body.classList.contains('nv-live')) return;
  var B = NVBlocks, TEXT = B.TEXT, LIST = B.LIST, esc = B.esc;
  var ID = NV.id, P = NAV.p, REL = P[ID] ? P[ID][6] : '';
  var docEl = document.getElementById('nvDoc');
  var DOC = docEl ? JSON.parse(docEl.textContent) : null;
  var root = document.getElementById('nvBlocks');
  var readOnly = !DOC;

  function api(url, body) {
    return fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
      .then(function (r) { return r.json(); })
      .then(function (r) { if (r && r.error === 'stale') { stale(); throw new Error('stale'); } return r; });
  }
  var me = function (o) { o = o || {}; o.rel = REL; o.gen = NV.gen; return o; };
  function status(t, cls) { var s = document.getElementById('edStatus'); if (s) { s.textContent = t || ''; s.className = 'ed-status ' + (cls || ''); } }
  function stale() { if (!pending && !saving) location.reload(); else banner('L’archive a changé (page créée ailleurs).', 'Recharger', function () { location.reload(); }); }
  function banner(text, label, fn) {
    var old = document.querySelector('.ed-banner'); if (old) old.remove();
    var d = document.createElement('div'); d.className = 'ed-banner';
    d.innerHTML = '<span>' + esc(text) + '</span><button class="top-btn primary">' + esc(label) + '</button>';
    d.querySelector('button').onclick = fn;
    document.querySelector('.scroller').prepend(d);
  }

  // ---------- small popups ----------
  function closePops() { document.querySelectorAll('.ed-pop').forEach(function (p) { p.remove(); }); }
  // below the anchor when it fits, else on the roomier side, never taller than the room there
  function place(d, rect) {
    var below = innerHeight - rect.bottom - 14, above = rect.top - 14, h = d.offsetHeight;
    var up = h > below && below < 260 && above > below, room = Math.max(120, up ? above : below);
    if (h > room) { d.style.maxHeight = room + 'px'; d.style.overflowY = 'auto'; h = room; }
    d.style.left = Math.max(8, Math.min(rect.left, innerWidth - d.offsetWidth - 8)) + 'px';
    d.style.top = Math.max(8, up ? rect.top - h - 6 : rect.bottom + 6) + 'px';
  }
  function pop(rect, html, cls) {
    closePops();
    var d = document.createElement('div'); d.className = 'ed-pop ' + (cls || '');
    d.innerHTML = html; document.body.appendChild(d);
    place(d, rect);
    setTimeout(function () {
      document.addEventListener('mousedown', function off(e) {
        if (!d.isConnected) { document.removeEventListener('mousedown', off); return; }
        if (!d.contains(e.target)) { d.dispatchEvent(new Event('dismiss')); d.remove(); document.removeEventListener('mousedown', off); }
      });
    });
    return d;
  }
  function ask(rect, placeholder, value, done) {
    var d = pop(rect, '<input class="ed-in" placeholder="' + esc(placeholder) + '"><div class="ed-hint">Entrée pour valider · Échap pour annuler</div>', 'ed-ask');
    var input = d.querySelector('input'); input.value = value || ''; input.focus(); input.select();
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); var v = input.value.trim(); d.remove(); done(v); }
      if (e.key === 'Escape') { e.stopPropagation(); d.remove(); }
    });
  }
  function menu(rect, items, pick) {
    var d = pop(rect, items.map(function (it, i) {
      return it.sep ? '<div class="ed-sep">' + esc(it.sep) + '</div>' : '<div class="ed-mi" data-i="' + i + '"><span class="ed-mi-ic">' + (it.ic || '') + '</span>' + esc(it.t) + '</div>';
    }).join(''), 'ed-menu');
    d.addEventListener('click', function (e) { var m = e.target.closest('.ed-mi'); if (!m || !pick) return; d.remove(); pick(items[+m.dataset.i]); });
    return d;
  }

  // ---------- topbar: new page, versions ----------
  var tr = document.querySelector('.top-right');
  if (P[ID] && P[ID][4] !== 'r') tr.insertAdjacentHTML('beforeend', '<button class="top-btn" id="edNew" title="Nouvelle sous-page">＋ Page</button>');
  if (DOC) tr.insertAdjacentHTML('beforeend', '<button class="top-btn" id="edHist" title="Versions précédentes de cette page">Versions</button>');
  function newPage(parent, rect, from) {
    ask(rect, P[parent] && P[parent][4] === 'd' ? 'Titre de la nouvelle fiche' : 'Titre de la nouvelle page', '', function (title) {
      status('Création…');
      flush().then(function () { return api('/api/new', { parent: parent, gen: NV.gen, title: title, from: from ? REL : null }); }).then(function (r) {
        if (r.error) { status(r.error, 'err'); return; }
        if (from && r.link) {
          return api('/api/blocks', { rel: REL, md: r.link }).then(function (x) { insertBlocks(from, x.blocks); return flush(); }).then(function () { location.reload(); });
        }
        location.href = r.url;
      }).catch(function () {});
    });
  }
  document.addEventListener('click', function (e) {
    if (e.target.closest('#edNew')) newPage(ID, e.target.getBoundingClientRect());
    var add = e.target.closest('.tree-add');
    if (add) { e.stopPropagation(); e.preventDefault(); newPage(+add.closest('.tree-row').dataset.i, add.getBoundingClientRect()); }
    if (e.target.closest('#edHist')) {
      var rect = e.target.getBoundingClientRect();
      api('/api/history?rel=' + encodeURIComponent(REL)).then(function (h) {
        if (!h.versions.length) { pop(rect, '<div class="ed-hint">Aucune version enregistrée pour cette page.<br>Une copie est gardée avant chaque série de modifications.</div>', 'ed-ask'); return; }
        var vs = h.versions.slice(0, 30), armed = null;
        var d = menu(rect, [{ sep: 'Rétablir une version' }].concat(vs.map(function (v) { return { t: v.date }; })), null);
        d.addEventListener('click', function (ev) {
          var m = ev.target.closest('.ed-mi'); if (!m) return;
          var v = vs[+m.dataset.i - 1];
          if (armed !== m) { if (armed) armed.lastChild.nodeValue = armed.dataset.t; armed = m; m.dataset.t = v.date; m.lastChild.nodeValue = 'Cliquer encore pour rétablir'; return; }
          flush().then(function () { return api('/api/restore', me({ file: v.file })); }).then(function () { location.reload(); });
        });
      });
    }
  }, true);

  // ---------- database cells and row properties ----------
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-r][data-c]');
    if (!el || el.classList.contains('cell') || e.target.closest('a, .ed-pop')) return;
    e.preventDefault();
    var rid = +el.dataset.r, ci = +el.dataset.c, rect = el.getBoundingClientRect();
    api('/api/cell?id=' + rid + '&c=' + ci + '&gen=' + NV.gen).then(function (c) {
      if (c.error) return;
      var saveCell = function (value) {
        if (value === c.value) return;
        status('Enregistrement…');
        flush().then(function () { return api('/api/cell', { id: rid, c: ci, gen: NV.gen, value: value, doc: rid === ID }); }).then(function (r) {
          if (r.error) { status(r.error, 'err'); return; }
          status('Enregistré', 'ok');
          if (rid === ID && r.doc) { // this page's own properties
            DOC.head = r.doc.head; DOC.hash = r.doc.hash; lastMd = assemble();
            var pb = document.querySelector('.page > .props'); if (pb) pb.outerHTML = r.props;
            return;
          }
          var blk = el.closest('.blk'), b = blk && DOC && byId[blk.dataset.id];
          if (!b) { location.reload(); return; }
          var view = blk.querySelector('.tab.on');
          api('/api/blocks', { rel: REL, md: dedent(b.raw) }).then(function (x) {
            b.html = x.blocks[0] ? x.blocks[0].html : b.html; rerender(b);
            if (view && view.dataset.view !== 'table') { var t = elOf(b).querySelector('.tab[data-view="' + view.dataset.view + '"]'); if (t) t.click(); }
          });
        }).catch(function () {});
      };
      if (c.type === 'checkbox') { saveCell(c.value === 'Yes' ? 'No' : 'Yes'); return; }
      var multi = c.type === 'multi', opts = c.type === 'select' || multi ? c.options : [];
      var d = pop(rect, '<div class="ed-cell-h">' + esc(c.col) + '</div><input class="ed-in" placeholder="' + (c.type === 'date' ? 'March 3, 2026' : 'Vide') + '">'
        + (opts.length ? '<div class="ed-opts">' + opts.map(function (o) { return '<span class="tag c-default" data-o="' + esc(o) + '">' + esc(o) + '</span>'; }).join('') + '</div>' : '')
        + '<div class="ed-hint">Entrée pour valider · Échap pour annuler' + (multi ? ' · plusieurs valeurs : sépare par une virgule' : '') + '</div>', 'ed-ask ed-cell');
      var input = d.querySelector('input'); input.value = c.value; input.focus(); input.select();
      var done = false, commitCell = function () { if (done) return; done = true; var v = input.value.trim(); d.remove(); saveCell(v); };
      input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); commitCell(); } if (ev.key === 'Escape') { done = true; d.remove(); } });
      d.addEventListener('dismiss', commitCell);
      d.addEventListener('mousedown', function (ev) {
        var o = ev.target.closest('[data-o]'); if (!o) return; ev.preventDefault();
        if (!multi) { input.value = o.dataset.o; commitCell(); return; }
        var cur = input.value.split(',').map(function (x) { return x.trim(); }).filter(Boolean), k = cur.indexOf(o.dataset.o);
        if (k >= 0) cur.splice(k, 1); else cur.push(o.dataset.o);
        input.value = cur.join(', ');
      });
    }).catch(function () {});
  });

  var pending = null, saving = false;
  function flush0() { return Promise.resolve(); }
  var flush = flush0, byId = {}, lastMd = null, assemble = function () { return ''; }, rerender = function () {}, elOf = function () { return null; }, insertBlocks = function () {};
  var dedent = function (raw) { var ls = raw.split('\n'), n = Infinity; ls.forEach(function (l) { if (l.trim()) n = Math.min(n, l.match(/^\s*/)[0].length); }); return ls.map(function (l) { return l.slice(isFinite(n) ? n : 0); }).join('\n'); };
  if (!DOC) return; // a folder or workspace page: nothing to type in

  // ---------- the document ----------
  var parent = {};
  function index() { byId = {}; parent = {}; (function w(list, p) { list.forEach(function (b) { byId[b.id] = b; parent[b.id] = p; if (b.children) w(b.children, b); }); })(DOC.blocks, null); }
  function listOf(b) { return parent[b.id] ? parent[b.id].children : DOC.blocks; }
  elOf = function (b) { return root.querySelector('.blk[data-id="' + b.id + '"]'); };
  function txOf(b) { var e = elOf(b); return e && e.querySelector(':scope > .tx'); }
  function blockOf(el) { var k = el && el.closest('.blk'); return k ? byId[k.dataset.id] : null; }
  var uid = 0; function newId() { return 'n' + (++uid) + Date.now().toString(36); }
  function reid(list) { list.forEach(function (b) { b.id = newId(); b.touched = true; if (b.children) reid(b.children); }); return list; }
  function flat() { var out = []; (function w(l) { l.forEach(function (b) { if (b.children) w(b.children); else if (!b.hidden) out.push(b); }); })(DOC.blocks); return out; }
  var indentStr = function (b) { return ' '.repeat(b.indent || 0); };

  function marker(type, like) {
    if (type === 'num') { var n = like && like.type === 'num' ? parseInt(like.prefix.trim(), 10) + 1 : 1; return (isNaN(n) ? 1 : n) + '. '; }
    return { p: '', h1: '# ', h2: '## ', h3: '### ', bullet: '- ', todo: '- [ ] ', quote: '> ' }[type];
  }
  function compose(b) {
    var ind = indentStr(b), lines = b.text.split('\n');
    if (b.type[0] === 'h') return b.prefix + lines.join(' ');
    if (b.type === 'quote') return lines.map(function (l) { return ind + (l ? '> ' + l : '>'); }).join('\n');
    if (LIST[b.type]) { var pad = ' '.repeat(b.prefix.length); return b.prefix + lines.map(function (l, i) { return i ? pad + l : l; }).join('\n'); }
    return lines.map(function (l, i) { return (i ? ind : b.prefix) + l; }).join('\n');
  }
  function composeCode(b) {
    var ind = indentStr(b), f = '```'; while (b.text.indexOf(f) >= 0) f += '`';
    return ind + f + (b.lang || '') + '\n' + b.text.split('\n').map(function (l) { return l ? ind + l : l; }).join('\n') + '\n' + ind + f;
  }
  function composeTable(b) {
    var n = b.rows[0].length, row = function (r) { return '| ' + r.map(function (c) { return c || ' '; }).join(' | ') + ' |'; };
    var delim = b.delim && b.delim.split('|').length - 2 === n ? b.delim : '| ' + b.rows[0].map(function () { return '---'; }).join(' | ') + ' |';
    return [row(b.rows[0]), delim].concat(b.rows.slice(1).map(row)).join('\n');
  }
  function mk(type, like) {
    var b = { id: newId(), type: type, indent: like && (LIST[like.type] || like.type === 'p') ? like.indent || 0 : 0, sep: '\n\n', touched: true, text: '', html: '', raw: '' };
    if (TEXT[type]) { b.prefix = indentStr(b) + marker(type, like); b.raw = compose(b); }
    else if (type === 'code') { b.lang = ''; b.raw = composeCode(b); b.html = '<div class="code"><div class="code-bar"><span class="code-lang">Plain Text</span><button class="code-copy" type="button">Copier</button></div><pre><code class="hljs"></code></pre></div>'; }
    else if (type === 'eq') { b.raw = '$$\n\n$$'; b.html = '<div class="eq eq-empty">Équation vide : clique pour l’écrire</div>'; }
    else if (type === 'hr') b.raw = '---';
    else if (type === 'table') { b.rows = [['', ''], ['', '']]; b.cells = [['', ''], ['', '']]; b.delim = '| --- | --- |'; b.raw = composeTable(b); }
    else if (type === 'callout') { var c = mk('p'); c.prefix = '💡 '; c.icon = '💡'; c.raw = compose(c); b.open = '<aside>\n'; b.close = '</aside>'; b.children = [c]; }
    return b;
  }

  // Markdown of the page: untouched blocks keep their bytes
  var anyTouched = false;
  function mdOf(b) { return b.type === 'callout' ? b.open + seq(b.children, true) + b.close : b.raw; }
  function seq(list, inside) {
    var live = list.filter(function (b) { return !(b.type === 'p' && b.touched && b.text === '' && !b.icon); }), out = '';
    live.forEach(function (a, i) {
      var n = live[i + 1], s = a.sep;
      if (n && (a.touched || n.touched)) {
        if (LIST[a.type] && LIST[n.type]) { if (s.indexOf('\n') < 0) s = '\n'; }
        else if (!/\n[ \t]*\n/.test(s)) s = '\n\n';
      }
      if (!n && inside && a.touched && s.indexOf('\n') < 0) s = '\n\n';
      out += mdOf(a) + s;
    });
    return out;
  }
  assemble = function () {
    var body = seq(DOC.blocks), head = DOC.head;
    if (body && head && anyTouched && !/\n[ \t]*\n$/.test(head)) head += /\n$/.test(head) ? '\n' : '\n\n';
    return head + (body ? DOC.lead : '') + body;
  };

  // ---------- inline HTML -> Markdown ----------
  function wrap(mark, inner) { var m = inner.match(/^(\s*)([\s\S]*?)(\s*)$/); return m[2] ? m[1] + mark + m[2] + mark + m[3] : inner; }
  function ser(node) {
    var out = '';
    node.childNodes.forEach(function (n) {
      if (n.nodeType === 3) { out += n.nodeValue.replace(/​/g, ''); return; }
      if (n.nodeType !== 1) return;
      var md = n.getAttribute('data-md'), t0 = n.getAttribute('data-t');
      if (md != null && (t0 == null || n.textContent === t0)) { out += md; return; }
      var tag = n.tagName;
      if (tag === 'BR') { out += '\n'; return; }
      var inner = ser(n);
      if (tag === 'B' || tag === 'STRONG') out += wrap('**', inner);
      else if (tag === 'I' || tag === 'EM') out += wrap('*', inner);
      else if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') out += wrap('~~', inner);
      else if (tag === 'CODE') { var c = n.textContent; out += c ? (c.indexOf('`') >= 0 ? '`` ' + c + ' ``' : '`' + c + '`') : ''; }
      else if (tag === 'U') out += inner ? '<u>' + inner + '</u>' : '';
      else if (tag === 'A') { var h = n.getAttribute('data-href') || n.getAttribute('href') || ''; out += inner ? (inner === h ? h : '[' + inner + '](' + h + ')') : ''; }
      else if (tag === 'DIV' || tag === 'P') out += (out && !/\n$/.test(out) ? '\n' : '') + inner;
      else out += inner; // spans (search highlight, styles added by the browser)
    });
    return out;
  }
  function serTx(tx) { var t = ser(tx); if (tx.lastChild && tx.lastChild.nodeName === 'BR') t = t.replace(/\n$/, ''); return t; }
  function unmark(el) { if (!el.querySelector('mark.nv-hit')) return; el.querySelectorAll('mark.nv-hit').forEach(function (m) { m.replaceWith(document.createTextNode(m.textContent)); }); el.normalize(); }

  // ---------- saving ----------
  var again = false, waiters = [];
  function dirty() { if (readOnly) return; anyTouched = true; status('Modifié…'); clearTimeout(pending); pending = setTimeout(save, 700); }
  function save() {
    clearTimeout(pending); pending = null;
    if (readOnly) return settle();
    if (saving) { again = true; return; }
    syncActive();
    var md = assemble();
    if (md === lastMd) { status('Enregistré', 'ok'); settle(); return; }
    saving = true; status('Enregistrement…');
    api('/api/save', me({ md: md, hash: DOC.hash })).then(function (r) {
      saving = false;
      if (r.error) {
        status(r.message || r.error, 'err'); readOnly = true;
        banner(r.error === 'conflict' ? 'Cette page a été modifiée ailleurs (Obsidian, autre onglet). Tes dernières frappes ne sont pas enregistrées.' : 'Enregistrement impossible : ' + r.error, 'Recharger la page', function () { location.reload(); });
        settle(); return;
      }
      DOC.hash = r.hash; lastMd = md; status('Enregistré', 'ok');
      if (r.retitled) retitled();
      if (again) { again = false; save(); } else settle();
    }).catch(function (e) { saving = false; if (e.message !== 'stale') status('Serveur injoignable : relance « Modifier comme Notion »', 'err'); settle(); });
  }
  function settle() { if (!saving && !pending) waiters.splice(0).forEach(function (f) { f(); }); }
  flush = function () { return new Promise(function (ok) { if (!pending && !saving) { syncActive(); if (readOnly || assemble() === lastMd) return ok(); } waiters.push(ok); save(); }); };
  window.addEventListener('pagehide', function () {
    if (readOnly) return;
    syncActive(); var md = assemble();
    if (md !== lastMd) navigator.sendBeacon('/api/save', new Blob([JSON.stringify(me({ md: md, hash: DOC.hash }))], { type: 'text/plain' }));
  });
  function retitled() {
    P[ID][0] = DOC.title; document.title = (DOC.icon ? DOC.icon + ' ' : '') + DOC.title;
    var c = document.querySelectorAll('.crumbs .crumb'); c = c[c.length - 1]; if (c) c.lastElementChild.textContent = DOC.title;
    if (window.NVApp) NVApp.renderSidebar();
  }

  // ---------- undo ----------
  var undo = [], redo = [];
  function snapshot() { syncActive(); return JSON.stringify({ b: DOC.blocks, h: DOC.head, t: DOC.title }); }
  function checkpoint() { var s = snapshot(); if (undo[undo.length - 1] !== s) { undo.push(s); if (undo.length > 200) undo.shift(); redo = []; } }
  function restore(s) {
    var o = JSON.parse(s); DOC.blocks = o.b; DOC.head = o.h; DOC.title = o.t;
    active = null; activeCode = null; selected = null;
    draw(); titleEl.textContent = DOC.title; dirty();
  }
  function draw() { index(); B.number(DOC.blocks); root.innerHTML = B.render(DOC.blocks); }
  function renumber() { B.number(DOC.blocks); root.querySelectorAll('.blk.b-num').forEach(function (e) { var b = byId[e.dataset.id]; if (b) e.querySelector(':scope > .mk').textContent = b.n + '.'; }); }

  // ---------- caret ----------
  var sel = function () { return window.getSelection(); };
  function caret() { var s = sel(); return s.rangeCount ? s.getRangeAt(0) : null; }
  function setCaret(tx, where) {
    var r = document.createRange();
    if (where === 'start') { r.setStart(tx, 0); r.collapse(true); }
    else if (typeof where === 'number') {
      var w = document.createTreeWalker(tx, NodeFilter.SHOW_TEXT), n, left = where, done = false;
      while ((n = w.nextNode())) { if (left <= n.nodeValue.length) { r.setStart(n, left); done = true; break; } left -= n.nodeValue.length; }
      if (!done) r.selectNodeContents(tx);
      r.collapse(done);
    } else {
      r.selectNodeContents(tx);
      if (tx.lastChild && tx.lastChild.nodeName === 'BR') r.setEndBefore(tx.lastChild);
      r.collapse(false);
    }
    var s = sel(); s.removeAllRanges(); s.addRange(r);
  }
  function side(tx, before) {
    var r = caret(); if (!r || !tx.contains(r.startContainer)) return null;
    var x = document.createRange(); x.selectNodeContents(tx);
    if (before) x.setEnd(r.startContainer, r.startOffset); else x.setStart(r.endContainer, r.endOffset);
    return x;
  }
  function empty(range) { if (!range) return false; var f = range.cloneContents(); return f.textContent.replace(/​/g, '') === '' && !f.querySelector('img,[data-md]'); }
  var atStart = function (tx) { var r = caret(); return !!r && r.collapsed && empty(side(tx, true)); };
  var atEnd = function (tx) { var r = caret(); return !!r && r.collapsed && empty(side(tx, false)); };
  function edge(tx, top) {
    var r = caret(); if (!r) return true;
    var c = r.getClientRects()[0], box = tx.getBoundingClientRect();
    if (!c) return true;
    var lh = parseFloat(getComputedStyle(tx).lineHeight) || 24;
    return top ? c.top - box.top < lh * 0.8 : box.bottom - c.bottom < lh * 0.8;
  }

  // ---------- typing in a block ----------
  var active = null, activeCode = null, selected = null;
  function activate(tx, where) {
    if (readOnly || !tx) return;
    if (active === tx) { if (where != null) setCaret(tx, where); return; }
    var s = sel(), keep = where == null && s.rangeCount && tx.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null;
    if (active) deactivate();
    select(null);
    if (keep && tx.querySelector('mark.nv-hit')) keep = null;
    unmark(tx);
    tx.contentEditable = 'true'; active = tx; tx._orig = serTx(tx);
    tx.focus({ preventScroll: true });
    if (keep && tx.contains(keep.startContainer)) { s.removeAllRanges(); s.addRange(keep); } else setCaret(tx, where == null ? 'end' : where);
    checkpoint();
  }
  function deactivate() {
    var tx = active; if (!tx) return;
    active = null; closeSlash();
    var before = tx._orig, b = blockOf(tx);
    commit(tx);
    tx.contentEditable = 'false';
    if (tx.isConnected && b && (tx._edited || before !== tx._orig)) { tx._edited = false; refresh(tx); }
  }
  // DOM -> model for one text block or table cell; true when its Markdown changed
  function commit(tx) {
    var b = blockOf(tx); if (!b) return false;
    var t = serTx(tx);
    if (tx.classList.contains('cell')) {
      var r = +tx.dataset.r, c = +tx.dataset.c;
      if (b.cells) b.cells[r][c] = tx.innerHTML;
      if (t === tx._orig) return false;
      tx._orig = t; tx._edited = true; b.rows[r][c] = t.replace(/\n/g, ' ').replace(/\|/g, '\\|'); b.raw = composeTable(b); b.touched = true; dirty(); return true;
    }
    b.html = tx.innerHTML;
    if (t === tx._orig) return false;
    tx._orig = t; tx._edited = true; b.text = t; b.raw = compose(b); b.touched = true; dirty();
    return true;
  }
  function syncActive() { if (active && active.isConnected) commit(active); }
  // show what was typed as Markdown (**gras**, [lien](…), $x$) once the caret leaves
  function refresh(tx) {
    var b = blockOf(tx); if (!b) return;
    var cell = tx.classList.contains('cell'), text = cell ? b.rows[+tx.dataset.r][+tx.dataset.c] : b.text;
    if (!/[*_`\[\]$~<\\]|https?:\/\/|www\./.test(text)) return;
    api('/api/inline', { rel: REL, texts: [text] }).then(function (r) {
      if (active === tx || !tx.isConnected || serTx(tx) !== tx._orig) return;
      tx.innerHTML = r.html[0];
      if (cell) b.cells[+tx.dataset.r][+tx.dataset.c] = r.html[0]; else b.html = r.html[0];
    }).catch(function () {});
  }
  function focusBlock(b, where) {
    if (!b) return;
    if (TEXT[b.type]) { var tx = txOf(b); if (tx) { activate(tx, where == null ? 'end' : where); tx.scrollIntoView({ block: 'nearest' }); } }
    else if (b.type === 'table') { var c = elOf(b).querySelector('.cell'); if (c) activate(c, 'end'); }
    else { if (active) deactivate(); select(b); elOf(b).scrollIntoView({ block: 'nearest' }); }
  }
  rerender = function (b) {
    var e = elOf(b); if (!e) return;
    if (active && e.contains(active)) active = null;
    B.number(DOC.blocks);
    var t = document.createElement('div'); t.innerHTML = B.one(b);
    e.replaceWith(t.firstChild);
  };
  function insertAfter(ref, nb, before) {
    var list = ref ? listOf(ref) : DOC.blocks, i = ref ? list.indexOf(ref) : list.length - 1;
    if (before) { list.splice(i, 0, nb); nb.sep = LIST[nb.type] && LIST[ref.type] ? '\n' : '\n\n'; }
    else {
      list.splice(i + 1, 0, nb);
      if (ref) { nb.sep = ref.sep; ref.sep = LIST[nb.type] && LIST[ref.type] ? '\n' : '\n\n'; ref.touched = true; }
    }
    index();
    var html = B.one(nb);
    if (!ref) root.insertAdjacentHTML('beforeend', html); else elOf(ref).insertAdjacentHTML(before ? 'beforebegin' : 'afterend', html);
    renumber(); dirty();
    return nb;
  }
  insertBlocks = function (ref, blocks) { // parsed by the server (paste, upload, link to a new page)
    if (!ref) ref = DOC.blocks[DOC.blocks.length - 1] || null;
    reid(blocks);
    var last = ref;
    blocks.forEach(function (nb) { insertAfter(last, nb); last = nb; });
    return last;
  };
  function remove(b) {
    var list = listOf(b), i = list.indexOf(b), prev = list[i - 1], next = list[i + 1];
    var e = elOf(b);
    if (active && e && e.contains(active)) active = null;
    if (selected === b) selected = null;
    list.splice(i, 1);
    if (prev) { prev.touched = true; if (!next) prev.sep = b.sep; }
    if (next) next.touched = true;
    var p = parent[b.id];
    if (e) e.remove();
    index(); anyTouched = true;
    if (p && !p.children.length) remove(p);
    renumber(); dirty();
  }
  function convert(b, type) {
    if (b.type === type) return;
    syncActive();
    b.type = type; b.checked = false; b.prefix = indentStr(b) + marker(type, null) + (b.icon ? b.icon + ' ' : ''); b.raw = compose(b); b.touched = true;
    rerender(b); renumber(); dirty();
    activate(txOf(b), 'end');
  }
  function setIndent(b, d) {
    var n = Math.max(0, (b.indent || 0) + d); if (n === (b.indent || 0)) return;
    syncActive();
    var pre = active ? side(active, true) : null, off = pre ? pre.toString().length : null;
    b.indent = n; b.prefix = indentStr(b) + b.prefix.replace(/^\s+/, ''); b.raw = compose(b); b.touched = true;
    rerender(b); renumber(); dirty();
    activate(txOf(b), off == null ? 'end' : off);
  }

  function splitBlock(b, tx) {
    checkpoint();
    var r = caret(); r.deleteContents();
    var list = LIST[b.type];
    if (list && tx.textContent.replace(/​/g, '') === '') { if (b.indent >= 4) setIndent(b, -4); else convert(b, 'p'); return; }
    if (atStart(tx) && tx.textContent) { insertAfter(b, mk(list ? b.type : 'p', b), true); return; } // Enter at the very start: push the block down
    var tail = document.createRange(); tail.setStart(r.endContainer, r.endOffset); tail.setEnd(tx, tx.childNodes.length);
    var tmp = document.createElement('div'); tmp.appendChild(tail.extractContents());
    var nb = mk(list ? b.type : 'p', b);
    nb.html = tmp.innerHTML; nb.text = serTx(tmp); nb.raw = compose(nb);
    commit(tx); b.touched = true;
    insertAfter(b, nb);
    activate(txOf(nb), 'start');
  }
  function mergeUp(b, tx) {
    var list = listOf(b), i = list.indexOf(b), p = list[i - 1];
    if (!p) return;
    if (!TEXT[p.type]) { if (!tx.textContent) { checkpoint(); remove(b); } focusBlock(p); return; }
    checkpoint();
    var ptx = txOf(p);
    if (ptx.lastChild && ptx.lastChild.nodeName === 'BR') ptx.lastChild.remove();
    var at = ptx.textContent.length;
    active = null; tx.contentEditable = 'false';
    activate(ptx, 'end');
    while (tx.firstChild) ptx.appendChild(tx.firstChild);
    ptx.normalize();
    remove(b);
    setCaret(ptx, at); commit(ptx);
  }

  // formatting
  function fmt(cmd) { document.execCommand(cmd); }
  function toggleCode() {
    var r = caret(); if (!r || r.collapsed) return;
    var host = r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentNode, inCode = host.closest('code');
    if (inCode && active.contains(inCode)) { inCode.replaceWith(document.createTextNode(inCode.textContent)); return; }
    var c = document.createElement('code'); c.textContent = r.toString(); r.deleteContents(); r.insertNode(c);
    var s = sel(); s.removeAllRanges(); var n = document.createRange(); n.selectNodeContents(c); s.addRange(n);
  }
  function addLink() {
    var r = caret(); if (!r || r.collapsed) return;
    var keep = r.cloneRange(), tx = active, p0 = r.startContainer.parentNode, a0 = p0.closest ? p0.closest('a') : null;
    ask(r.getBoundingClientRect(), 'Colle un lien (https://…)', a0 ? a0.getAttribute('data-href') || a0.getAttribute('href') : '', function (url) {
      activate(tx); var s = sel(); s.removeAllRanges(); s.addRange(keep);
      if (!url) { fmt('unlink'); commit(tx); return; }
      document.execCommand('createLink', false, url);
      var pn = sel().anchorNode && sel().anchorNode.parentNode, a = pn && pn.closest ? pn.closest('a') : null;
      if (a) a.setAttribute('data-href', url);
      commit(tx);
    });
  }

  // ---------- slash menu ----------
  var KINDS = [
    { k: 'p', t: 'Texte', ic: 'T' }, { k: 'h1', t: 'Titre 1', ic: 'H1' }, { k: 'h2', t: 'Titre 2', ic: 'H2' }, { k: 'h3', t: 'Titre 3', ic: 'H3' },
    { k: 'bullet', t: 'Liste à puces', ic: '•' }, { k: 'num', t: 'Liste numérotée', ic: '1.' }, { k: 'todo', t: 'Liste de tâches', ic: '☐' },
    { k: 'quote', t: 'Citation', ic: '❝' }, { k: 'callout', t: 'Encadré', ic: '💡' }, { k: 'code', t: 'Code', ic: '{ }' }, { k: 'eq', t: 'Équation', ic: '∑' },
    { k: 'table', t: 'Tableau', ic: '▦' }, { k: 'hr', t: 'Séparateur', ic: '―' }, { k: 'page', t: 'Page', ic: '▤' },
  ];
  var slash = null;
  var plain = function (s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); };
  function closeSlash() { if (slash) { slash.el.remove(); slash = null; } }
  function trackSlash() {
    var r = caret();
    if (!r || !r.collapsed || r.startContainer.nodeType !== 3) return closeSlash();
    var pre = r.startContainer.nodeValue.slice(0, r.startOffset), m = pre.match(/(?:^|\s)\/([^\s\/]{0,20})$/);
    if (!m) return closeSlash();
    var q = plain(m[1]), items = KINDS.filter(function (k) { return plain(k.t).indexOf(q) >= 0 || k.k.indexOf(q) === 0; });
    if (!items.length) return closeSlash();
    var rect = r.getBoundingClientRect();
    if (!rect.width && !rect.height && !rect.top) rect = active.getBoundingClientRect();
    var cur = slash ? Math.min(slash.cur, items.length - 1) : 0;
    if (slash) slash.el.remove();
    var el = document.createElement('div'); el.className = 'ed-pop ed-menu ed-slash';
    el.innerHTML = '<div class="ed-sep">Blocs</div>' + items.map(function (it, i) { return '<div class="ed-mi' + (i === cur ? ' on' : '') + '" data-i="' + i + '"><span class="ed-mi-ic">' + it.ic + '</span>' + esc(it.t) + '</div>'; }).join('');
    document.body.appendChild(el);
    place(el, rect);
    var on = el.querySelector('.ed-mi.on'); if (on) on.scrollIntoView({ block: 'nearest' });
    el.addEventListener('mousedown', function (e) { var mi = e.target.closest('.ed-mi'); if (!mi) return; e.preventDefault(); slash.cur = +mi.dataset.i; pickSlash(); });
    slash = { el: el, items: items, cur: cur, node: r.startContainer, from: r.startOffset - m[1].length - 1, to: r.startOffset };
  }
  function slashKey(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      slash.cur = (slash.cur + (e.key === 'ArrowDown' ? 1 : -1) + slash.items.length) % slash.items.length;
      slash.el.querySelectorAll('.ed-mi').forEach(function (m, i) { m.classList.toggle('on', i === slash.cur); if (i === slash.cur) m.scrollIntoView({ block: 'nearest' }); });
      e.preventDefault(); return true;
    }
    if (e.key === 'Enter') { e.preventDefault(); pickSlash(); return true; }
    if (e.key === 'Escape') { e.preventDefault(); closeSlash(); return true; }
    return false;
  }
  function pickSlash() {
    var s = slash, it = s.items[s.cur], tx = active, b = blockOf(tx);
    closeSlash();
    checkpoint();
    var r = document.createRange(); r.setStart(s.node, s.from); r.setEnd(s.node, s.to); r.deleteContents();
    setCaret(tx, 'end'); commit(tx);
    applyKind(it.k, b, tx);
  }
  function applyKind(k, b, tx) {
    var blank = tx.textContent.replace(/​/g, '').trim() === '';
    if (TEXT[k]) { if (blank || b.type === 'p') convert(b, k); else { var nb = insertAfter(b, mk(k, b)); activate(txOf(nb), 'start'); } return; }
    if (k === 'page') { deactivate(); newPage(ID, elOf(b).getBoundingClientRect(), b); return; }
    var x = insertAfter(b, mk(k, b));
    if (blank && b.type === 'p' && !b.icon) remove(b);
    if (k === 'code') editCode(elOf(x).querySelector('pre code'));
    else if (k === 'eq') editEq(x);
    else if (k === 'callout') activate(txOf(x.children[0]), 'end');
    else if (k === 'table') activate(elOf(x).querySelector('.cell'), 'end');
    else if (k === 'hr') { var after = insertAfter(x, mk('p')); activate(txOf(after), 'start'); }
  }

  // ---------- keyboard ----------
  var SHORT = [[/^#\s$/, 'h1'], [/^##\s$/, 'h2'], [/^###\s$/, 'h3'], [/^[-*+]\s$/, 'bullet'], [/^1[.)]\s$/, 'num'], [/^\[\s?\]\s$/, 'todo'], [/^>\s$/, 'quote']];
  var lastType = 0;
  root.addEventListener('beforeinput', function () { var now = Date.now(); if (now - lastType > 1500) checkpoint(); lastType = now; });
  root.addEventListener('input', function (e) {
    var tx = active; if (!tx || !tx.contains(e.target)) return;
    var b = blockOf(tx);
    if (b && b.type === 'p' && !b.icon && !tx.classList.contains('cell')) {
      var t = tx.textContent.replace(/ /g, ' ');
      for (var i = 0; i < SHORT.length; i++) if (SHORT[i][0].test(t)) { tx.textContent = ''; convert(b, SHORT[i][1]); return; }
      if (/^```$/.test(t)) { tx.textContent = ''; commit(tx); applyKind('code', b, tx); return; }
      if (/^---$/.test(t)) { tx.textContent = ''; commit(tx); applyKind('hr', b, tx); return; }
      if (/^\$\$$/.test(t)) { tx.textContent = ''; commit(tx); applyKind('eq', b, tx); return; }
    }
    if (!tx.classList.contains('cell')) trackSlash();
    commit(tx);
  });
  root.addEventListener('keydown', function (e) {
    var tx = active; if (!tx || !tx.contains(e.target) || e.isComposing) return;
    if (slash && slashKey(e)) return;
    var b = blockOf(tx), mod = e.metaKey || e.ctrlKey, k = e.key;
    if (mod && !e.shiftKey && k === 'b') { e.preventDefault(); fmt('bold'); commit(tx); return; }
    if (mod && !e.shiftKey && k === 'i') { e.preventDefault(); fmt('italic'); commit(tx); return; }
    if (mod && !e.shiftKey && k === 'u') { e.preventDefault(); fmt('underline'); commit(tx); return; }
    if (mod && e.shiftKey && (k === 'x' || k === 'X' || k === 's' || k === 'S')) { e.preventDefault(); fmt('strikeThrough'); commit(tx); return; }
    if (mod && !e.shiftKey && k === 'e') { e.preventDefault(); toggleCode(); commit(tx); return; }
    if (mod && !e.shiftKey && k === 'k' && !sel().isCollapsed) { e.preventDefault(); e.stopPropagation(); addLink(); return; }
    if (k === 'Escape') { deactivate(); sel().removeAllRanges(); return; }
    if (tx.classList.contains('cell')) return cellKey(e, tx, b);
    if (k === 'Enter' && e.shiftKey) { e.preventDefault(); document.execCommand('insertLineBreak'); commit(tx); return; }
    if (k === 'Enter') { e.preventDefault(); splitBlock(b, tx); return; }
    if (k === 'Tab') { e.preventDefault(); if (LIST[b.type] || b.type === 'p') { checkpoint(); setIndent(b, e.shiftKey ? -4 : 4); } return; }
    if (k === 'Backspace' && atStart(tx)) {
      e.preventDefault();
      if (b.type !== 'p') { checkpoint(); convert(b, 'p'); setCaret(txOf(b), 'start'); }
      else if (b.indent > 0) { checkpoint(); setIndent(b, -4); setCaret(txOf(b), 'start'); }
      else mergeUp(b, tx);
      return;
    }
    if (k === 'Delete' && atEnd(tx)) {
      var l = listOf(b), nx = l[l.indexOf(b) + 1];
      if (nx && TEXT[nx.type]) { e.preventDefault(); mergeUp(nx, txOf(nx)); }
      return;
    }
    if (mod || e.altKey || e.shiftKey) return; // ⌘↓, ⇧↓… keep their usual meaning
    var all, i;
    if ((k === 'ArrowUp' && edge(tx, true)) || (k === 'ArrowLeft' && atStart(tx))) { all = flat(); i = all.indexOf(b); if (all[i - 1]) { e.preventDefault(); focusBlock(all[i - 1], 'end'); } return; }
    if ((k === 'ArrowDown' && edge(tx, false)) || (k === 'ArrowRight' && atEnd(tx))) { all = flat(); i = all.indexOf(b); if (all[i + 1]) { e.preventDefault(); focusBlock(all[i + 1], 'start'); } return; }
  });
  function cellKey(e, tx, b) {
    var r = +tx.dataset.r, c = +tx.dataset.c, rows = b.rows.length, cols = b.rows[0].length, go = null;
    if (e.key === 'Tab') { e.preventDefault(); var n = r * cols + c + (e.shiftKey ? -1 : 1); if (n >= 0 && n < rows * cols) go = [Math.floor(n / cols), n % cols]; }
    else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (r + 1 >= rows) addToTable(b, 'row'); go = [r + 1, c]; }
    if (go) { var el = elOf(b).querySelector('.cell[data-r="' + go[0] + '"][data-c="' + go[1] + '"]'); if (el) activate(el, 'end'); }
  }
  function addToTable(b, what) {
    checkpoint(); syncActive();
    if (!b.cells) b.cells = b.rows.map(function (r) { return r.map(esc); });
    if (what === 'row') { b.rows.push(b.rows[0].map(function () { return ''; })); b.cells.push(b.rows[0].map(function () { return ''; })); }
    else { b.rows.forEach(function (r) { r.push(''); }); b.cells.forEach(function (r) { r.push(''); }); b.delim = null; }
    b.raw = composeTable(b); b.touched = true; rerender(b); dirty();
  }

  // undo / redo, save, and keys on a selected block
  document.addEventListener('keydown', function (e) {
    var mod = e.metaKey || e.ctrlKey, inField = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    if (mod && (e.key === 'z' || e.key === 'Z') && !inField && !activeCode && !readOnly) {
      e.preventDefault();
      if (e.shiftKey) { if (redo.length) { undo.push(snapshot()); restore(redo.pop()); } return; }
      var cur = snapshot();
      while (undo.length && undo[undo.length - 1] === cur) undo.pop();
      if (undo.length) { redo.push(cur); restore(undo.pop()); }
      return;
    }
    if (mod && e.key === 's') { e.preventDefault(); save(); return; }
    if (!selected || active || activeCode || inField || document.querySelector('.ed-pop')) return;
    var all = flat(), i = all.indexOf(selected);
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); checkpoint(); var b = selected; select(null); remove(b); focusBlock(all[i - 1] || all[i + 1]); }
    else if (e.key === 'Enter') { e.preventDefault(); checkpoint(); var nb = insertAfter(selected, mk('p')); activate(txOf(nb), 'start'); }
    else if (e.key === 'ArrowUp' && all[i - 1]) { e.preventDefault(); focusBlock(all[i - 1], 'end'); }
    else if (e.key === 'ArrowDown' && all[i + 1]) { e.preventDefault(); focusBlock(all[i + 1], 'start'); }
    else if (e.key === 'Escape') select(null);
  });
  function select(b) {
    if (selected) { var e0 = elOf(selected); if (e0) e0.classList.remove('sel'); }
    selected = b && byId[b.id] ? b : null;
    if (selected) elOf(selected).classList.add('sel');
  }

  // ---------- mouse ----------
  root.addEventListener('mousedown', function (e) {
    if (active && !active.contains(e.target)) deactivate(); // leaving the block: commit before the click lands
  });
  root.addEventListener('click', function (e) {
    if (readOnly) return;
    var t = e.target;
    if (t.closest('.gut-add')) { var b0 = blockOf(t); checkpoint(); var nb = insertAfter(b0, mk('p', TEXT[b0.type] ? b0 : null)); activate(txOf(nb), 'start'); return; }
    if (t.closest('.gut-grip')) { gripMenu(blockOf(t), t.getBoundingClientRect()); return; }
    var cb = t.closest('.blk.b-todo > .cb');
    if (cb) {
      var bt = blockOf(cb); checkpoint();
      bt.checked = !bt.checked; bt.prefix = bt.prefix.replace(/\[[ xX]\]/, bt.checked ? '[x]' : '[ ]'); bt.raw = compose(bt); bt.touched = true;
      cb.classList.toggle('on', bt.checked); elOf(bt).classList.toggle('done', bt.checked); dirty(); return;
    }
    var add = t.closest('.tbl-add [data-add]'); if (add) { addToTable(blockOf(add), add.dataset.add); return; }
    var lang = t.closest('.code-lang'); if (lang && blockOf(lang).type === 'code') { editLang(lang); return; }
    if (t.closest('.code-copy')) return;
    var pre = t.closest('.b-code pre'); if (pre) { editCode(pre.querySelector('code')); return; }
    var tx = t.closest('.tx, .cell');
    if (tx && root.contains(tx)) {
      var link = t.closest('a');
      if (link && active !== tx && !e.altKey) return; // a link in a block you are not typing in: follow it
      if (link) e.preventDefault();
      if (!sel().isCollapsed && active !== tx) return; // selecting text across blocks to copy it
      activate(tx);
      return;
    }
    var atom = t.closest('.atom');
    if (atom) {
      var b = blockOf(atom);
      if (b.type === 'eq') { editEq(b); return; }
      if (t.closest('a, button, video, audio, summary, input, iframe, [data-r]')) return;
      if (active) deactivate();
      select(b);
    }
  });
  root.addEventListener('dblclick', function (e) {
    var atom = e.target.closest('.atom'); if (!atom || readOnly) return;
    var b = blockOf(atom);
    if (b.type === 'raw' || b.type === 'media' || b.type === 'link') { e.preventDefault(); editSource(b); }
  });
  // click under the last block: keep writing
  document.querySelector('.page').addEventListener('click', function (e) {
    var t = e.target;
    if (readOnly || !(t.classList.contains('page') || t.classList.contains('content') || t === root || t.classList.contains('appendix'))) return;
    if (e.clientY < root.getBoundingClientRect().bottom) return;
    var last = DOC.blocks[DOC.blocks.length - 1];
    if (last && last.type === 'p' && !last.text && txOf(last)) activate(txOf(last), 'end');
    else { checkpoint(); var nb = insertAfter(last || null, mk('p')); activate(txOf(nb), 'start'); }
  });
  root.addEventListener('focusout', function (e) {
    var tx = active; if (!tx || e.target !== tx) return;
    setTimeout(function () { if (active === tx && document.activeElement !== tx && !document.querySelector('.ed-pop')) deactivate(); }, 0);
  });

  // block menu (⋮⋮) and drag to move
  function gripMenu(b, rect) {
    var items = [{ t: 'Supprimer', ic: '✕', a: 'del' }, { t: 'Dupliquer', ic: '⧉', a: 'dup' }, { t: 'Modifier la source', ic: '‹›', a: 'src' }];
    if (TEXT[b.type]) items = items.concat([{ sep: 'Transformer en' }], KINDS.filter(function (k) { return TEXT[k.k]; }).map(function (k) { return { t: k.t, ic: k.ic, a: 'to', k: k.k }; }));
    if (active) deactivate();
    menu(rect, items, function (it) {
      checkpoint();
      if (it.a === 'del') remove(b);
      else if (it.a === 'dup') { var c = JSON.parse(JSON.stringify(b)); reid([c]); insertAfter(b, c); }
      else if (it.a === 'src') editSource(b);
      else if (it.a === 'to') convert(b, it.k);
    });
  }
  var dragId = null;
  root.addEventListener('dragstart', function (e) {
    var g = e.target.closest && e.target.closest('.gut-grip'); if (!g || readOnly) return;
    var blk = g.closest('.blk'); dragId = blk.dataset.id;
    if (active) deactivate();
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); e.dataTransfer.setDragImage(blk, 0, 0);
    blk.classList.add('dragging');
  });
  function dropTarget(e) {
    var blk = e.target.closest && e.target.closest('.blk'); if (!blk || !root.contains(blk)) return null;
    var r = blk.getBoundingClientRect(); return { blk: blk, after: e.clientY > r.top + r.height / 2 };
  }
  function clearDrop() { root.querySelectorAll('.drop-before, .drop-after, .dragging').forEach(function (x) { x.classList.remove('drop-before', 'drop-after', 'dragging'); }); }
  root.addEventListener('dragover', function (e) {
    var files = !dragId && e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0;
    if ((!dragId && !files) || readOnly) return;
    var t = dropTarget(e); if (!t) return;
    e.preventDefault();
    root.querySelectorAll('.drop-before, .drop-after').forEach(function (x) { x.classList.remove('drop-before', 'drop-after'); });
    t.blk.classList.add(t.after ? 'drop-after' : 'drop-before');
  });
  root.addEventListener('dragend', function () { dragId = null; clearDrop(); });
  root.addEventListener('drop', function (e) {
    var t = dropTarget(e), id = dragId; dragId = null; clearDrop();
    if (!t || readOnly) return;
    e.preventDefault();
    var target = byId[t.blk.dataset.id];
    if (!id) { if (e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files, target); return; }
    var b = byId[id];
    if (!b || b === target || (b.children && elOf(b).contains(t.blk))) return;
    checkpoint();
    var from = listOf(b), fi = from.indexOf(b), prev = from[fi - 1];
    from.splice(fi, 1); if (prev) prev.touched = true;
    var to = listOf(target), ti = to.indexOf(target) + (t.after ? 1 : 0);
    to.splice(ti, 0, b); b.touched = true; target.touched = true;
    if (!/\n/.test(b.sep)) b.sep = '\n\n';
    active = null; selected = null; draw(); dirty();
  });

  // ---------- code, equation, source ----------
  function editCode(code) {
    if (readOnly || !code || activeCode === code) return;
    if (active) deactivate();
    select(null);
    var b = blockOf(code); checkpoint();
    code.textContent = b.text; // plain text while typing; colours come back when you leave
    code.contentEditable = 'plaintext-only'; if (code.contentEditable !== 'plaintext-only') code.contentEditable = 'true';
    activeCode = code; code.focus();
    code.oninput = function () { b.text = code.innerText.replace(/\n$/, ''); b.raw = composeCode(b); b.touched = true; dirty(); };
    code.onkeydown = function (e) {
      if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); }
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault(); var enter = e.key === 'Enter'; code.blur();
        if (enter) { var nb = insertAfter(b, mk('p')); activate(txOf(nb), 'start'); }
      }
      if (!((e.metaKey || e.ctrlKey) && e.key === 's')) e.stopPropagation();
    };
    code.onblur = function () { code.contentEditable = 'false'; activeCode = null; recolor(b); };
  }
  function recolor(b) {
    api('/api/blocks', { rel: REL, md: dedent(b.raw) }).then(function (r) { if (r.blocks && r.blocks[0] && byId[b.id] && !activeCode) { b.html = r.blocks[0].html; rerender(b); } }).catch(function () {});
  }
  function editLang(el) {
    var b = blockOf(el);
    ask(el.getBoundingClientRect(), 'Langage (python, bash, js…)', b.lang || '', function (v) {
      checkpoint(); b.lang = v.toLowerCase().replace(/[^a-z0-9+#-]/g, ''); b.raw = composeCode(b); b.touched = true; dirty(); recolor(b);
    });
  }
  function editEq(b) {
    if (readOnly) return;
    if (active) deactivate();
    select(null); checkpoint();
    var d = pop(elOf(b).getBoundingClientRect(), '<textarea class="ed-in ed-tex" rows="3" placeholder="E = mc^2" spellcheck="false"></textarea><div class="ed-hint">LaTeX · ⌘Entrée ou clic ailleurs pour fermer</div>', 'ed-ask ed-eq');
    var ta = d.querySelector('textarea'), timer; ta.value = b.text; ta.focus();
    var show = function () {
      b.raw = '$$\n' + b.text + '\n$$'; b.touched = true; dirty();
      api('/api/blocks', { rel: REL, md: b.raw }).then(function (r) {
        if (!r.blocks || !byId[b.id]) return;
        b.html = b.text && r.blocks[0] ? r.blocks[0].html : '<div class="eq eq-empty">Équation vide : clique pour l’écrire</div>';
        elOf(b).querySelector('.atom').innerHTML = b.html;
      }).catch(function () {});
    };
    ta.addEventListener('input', function () { b.text = ta.value.trim(); clearTimeout(timer); timer = setTimeout(show, 200); });
    ta.addEventListener('keydown', function (e) { if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); d.remove(); } e.stopPropagation(); });
  }
  function editSource(b) {
    if (readOnly) return;
    if (active) deactivate();
    select(null); syncActive();
    var e = elOf(b), src = mdOf(b);
    var ta = document.createElement('textarea'); ta.className = 'ed-src'; ta.value = src; ta.spellcheck = false;
    ta.rows = Math.min(30, src.split('\n').length + 1);
    e.innerHTML = ''; e.appendChild(ta); ta.focus();
    var done = false, close = function (cancel) {
      if (done) return; done = true;
      if (cancel || ta.value === src) { rerender(b); return; }
      checkpoint();
      if (!ta.value.trim()) { remove(b); return; }
      api('/api/blocks', { rel: REL, md: ta.value }).then(function (r) {
        var list = listOf(b), i = list.indexOf(b), nbs = reid(r.blocks);
        if (!nbs.length) { remove(b); return; }
        nbs[nbs.length - 1].sep = b.sep;
        Array.prototype.splice.apply(list, [i, 1].concat(nbs));
        active = null; selected = null; draw(); dirty();
      }).catch(function () { rerender(b); });
    };
    ta.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') close(true); if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) close(false); ev.stopPropagation(); });
    ta.addEventListener('blur', function () { close(false); });
  }

  // ---------- paste and files ----------
  function uploadFiles(files, afterBlock) {
    var list = Array.prototype.slice.call(files), last = afterBlock;
    status('Envoi du fichier…');
    return list.reduce(function (p, f) {
      return p.then(function () { return fetch('/api/upload?rel=' + encodeURIComponent(REL) + '&name=' + encodeURIComponent(f.name || 'image.png'), { method: 'POST', body: f }).then(function (r) { return r.json(); }); })
        .then(function (u) { if (u.error) throw new Error(u.error); return api('/api/blocks', { rel: REL, md: u.md }); })
        .then(function (r) { last = insertBlocks(last, r.blocks); });
    }, Promise.resolve()).then(function () { dirty(); }).catch(function (e) { status('Envoi impossible : ' + e.message, 'err'); });
  }
  root.addEventListener('paste', function (e) {
    var tx = active; if (!tx || !tx.contains(e.target)) return;
    var cd = e.clipboardData, b = blockOf(tx);
    if (cd.files && cd.files.length) { e.preventDefault(); checkpoint(); uploadFiles(cd.files, b); return; }
    var text = cd.getData('text/plain'); if (!text) return;
    e.preventDefault();
    if (tx.classList.contains('cell') || text.replace(/\n+$/, '').indexOf('\n') < 0) { document.execCommand('insertText', false, text.replace(/\n+$/, '')); return; }
    checkpoint();
    var blank = !tx.textContent.trim();
    api('/api/blocks', { rel: REL, md: text.replace(/\r\n?/g, '\n') }).then(function (r) {
      var last = insertBlocks(b, r.blocks);
      if (blank && b.type === 'p' && !b.icon) remove(b);
      focusBlock(last, 'end');
    }).catch(function () {});
  });

  // ---------- title ----------
  var titleEl = document.querySelector('.page-title');
  titleEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || (e.key === 'ArrowDown' && !e.metaKey && !e.shiftKey && !e.altKey)) { e.preventDefault(); var f = flat()[0]; titleEl.blur(); if (f) focusBlock(f, 'start'); }
    if (e.key === 'Escape') { titleEl.textContent = DOC.title; titleEl.blur(); }
  });
  titleEl.addEventListener('focus', function () { if (active) deactivate(); select(null); });
  titleEl.addEventListener('blur', function () {
    var t = titleEl.textContent.replace(/\s+/g, ' ').trim();
    if (!t) { titleEl.textContent = DOC.title; return; }
    if (t === DOC.title || readOnly) return;
    checkpoint();
    DOC.title = t;
    var lines = DOC.head.split('\n'), raw = (DOC.icon ? DOC.icon + ' ' : '') + t;
    if (/^# /.test(lines[0])) lines[0] = '# ' + raw; else lines.unshift('# ' + raw, '');
    DOC.head = lines.join('\n');
    dirty();
  });

  // ---------- start ----------
  index(); B.number(DOC.blocks);
  lastMd = assemble();
  // the page must come back byte for byte before anything is allowed to write it
  var enc = new TextEncoder().encode(lastMd);
  (window.crypto && crypto.subtle ? crypto.subtle.digest('SHA-1', enc).then(function (h) { return Array.prototype.map.call(new Uint8Array(h), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }) : Promise.resolve(DOC.hash))
    .then(function (h) {
      if (h !== DOC.hash) { readOnly = true; document.body.classList.add('nv-ro'); status('Lecture seule : l’éditeur ne sait pas réécrire cette page sans risque', 'err'); return; }
      document.body.classList.add('nv-editable');
      titleEl.contentEditable = 'plaintext-only'; if (titleEl.contentEditable !== 'plaintext-only') titleEl.contentEditable = 'true';
      titleEl.spellcheck = false;
      if (!DOC.blocks.length) { DOC.blocks.push(mk('p')); index(); root.innerHTML = B.render(DOC.blocks); }
    });
  window.NVEdit = { doc: DOC, assemble: assemble, ser: serTx, flush: flush, blocks: function () { return byId; } };
})();
