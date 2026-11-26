// Recherche façon Notion : texte intégral, filtres, tri, extraits surlignés, aperçu,
// puis surlignage des occurrences dans la page ouverte.
(function () {
  var P = NAV.p, ROOT = NV.root, CUR = NV.id;
  var T = 0, ICON = 1, HREF = 2, PAR = 3, KIND = 4, WSI = 5;
  var MARKS = /[̀-ͯ]/g;

  // ---------- normalisation : minuscules, sans accents, même longueur que l'original ----------
  function normChar(c) {
    var n = c.normalize('NFD').replace(MARKS, '').toLowerCase();
    if (n === '’' || n === 'ʼ' || n === '‘') n = "'";
    return n.length === c.length ? n : c.toLowerCase().length === c.length ? c.toLowerCase() : c;
  }
  function norm(s) {
    var n = s.toLowerCase().normalize('NFD').replace(MARKS, '').replace(/[’ʼ‘]/g, "'");
    if (n.length === s.length) return n;
    var out = '';
    for (var i = 0; i < s.length; i++) out += normChar(s[i]);
    return out;
  }
  var isW = function (c) { return c !== undefined && /[a-z0-9]/.test(c); };
  // occurrences en début de mot
  function hits(hay, tok, cap) {
    var n = 0, i = hay.indexOf(tok);
    while (i >= 0 && n < cap) { if (!isW(hay[i - 1]) || !isW(tok[0])) n++; i = hay.indexOf(tok, i + 1); }
    return n;
  }
  function firstHit(hay, tok, from) {
    var i = hay.indexOf(tok, from || 0);
    while (i >= 0) { if (!isW(hay[i - 1]) || !isW(tok[0])) return i; i = hay.indexOf(tok, i + 1); }
    return -1;
  }
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };

  // ---------- index ----------
  var DOCS = null, loaded = 0, loading = false, onReady = [];
  var tnorm = P.map(function (p) { return norm(p[T]); });
  function loadIndex(cb) {
    if (DOCS) return cb();
    onReady.push(cb);
    if (loading) return;
    loading = true;
    window.NV_IDX_DONE = function () {
      if (++loaded < NAV.ws.length) return;
      DOCS = [];
      NAV.ws.forEach(function (_, wi) {
        (NV_IDX[wi] || []).forEach(function (r) { DOCS.push({ id: r[0], text: r[1], n: norm(r[1]), date: r[2] }); });
      });
      onReady.splice(0).forEach(function (f) { f(); });
    };
    NAV.ws.forEach(function (_, wi) {
      var s = document.createElement('script');
      s.src = ROOT + '/assets/search-' + wi + '.js';
      s.onerror = function () { window.NV_IDX_DONE(wi); };
      document.head.appendChild(s);
    });
  }

  // ---------- requête : mots, "expressions exactes", -exclus ----------
  function parse(q) {
    var phrases = [], excl = [], words = [];
    q = q.replace(/"([^"]+)"/g, function (_, p) { p = norm(p.trim()); if (p) phrases.push(p); return ' '; });
    q.split(/\s+/).forEach(function (w) {
      if (!w) return;
      if (w[0] === '-' && w.length > 1) excl.push(norm(w.slice(1)));
      else words.push(norm(w));
    });
    return { words: words, phrases: phrases, excl: excl, all: norm(q.replace(/(^|\s)-\S+/g, ' ').trim()) };
  }

  function ancestors(i) { var a = []; for (var x = P[i][PAR]; x >= 0; x = P[x][PAR]) a.push(x); return a; }
  function crumb(i) {
    var a = ancestors(i).reverse().map(function (x) { return P[x][T]; });
    return a.join(' / ');
  }
  function year(d) { return d ? new Date(d).getFullYear() : 0; }

  // ---------- état des filtres ----------
  var state = {
    sort: 'best', titles: false, ws: -1, inside: -1, kind: 'all', year: 0,
  };
  try { var saved = JSON.parse(sessionStorage.getItem('nv-search') || 'null'); if (saved) state = Object.assign(state, saved.state); } catch (e) {}

  function search(q, opts) {
    var Q = parse(q);
    var terms = Q.words.concat(Q.phrases);
    if (!terms.length) return { list: [], Q: Q };
    var res = [];
    for (var k = 0; k < DOCS.length; k++) {
      var d = DOCS[k], i = d.id, p = P[i];
      if (state.ws >= 0 && p[WSI] !== state.ws) continue;
      if (state.kind !== 'all' && p[KIND] !== state.kind) continue;
      if (state.year && year(d.date) !== state.year) continue;
      if (state.inside >= 0 && i !== state.inside && ancestors(i).indexOf(state.inside) < 0) continue;
      var tt = tnorm[i], body = state.titles ? '' : d.n, ok = true, score = 0;
      for (var w = 0; w < Q.words.length && ok; w++) {
        var tok = Q.words[w];
        var th = hits(tt, tok, 5), bh = body ? hits(body, tok, 60) : 0;
        if (!th && !bh) ok = false;
        else score += (th ? 14 : 0) + Math.log2(1 + bh) * 3;
      }
      for (var f = 0; f < Q.phrases.length && ok; f++) {
        var ph = Q.phrases[f];
        var inT = tt.indexOf(ph) >= 0, inB = body && body.indexOf(ph) >= 0;
        if (!inT && !inB) ok = false; else score += (inT ? 20 : 0) + (inB ? 8 : 0);
      }
      for (var x = 0; x < Q.excl.length && ok; x++) if (tt.indexOf(Q.excl[x]) >= 0 || (body && body.indexOf(Q.excl[x]) >= 0)) ok = false;
      if (!ok) continue;
      if (Q.all) {
        if (tt === Q.all) score += 60;
        else if (tt.indexOf(Q.all) === 0) score += 30;
        else if (tt.indexOf(Q.all) >= 0) score += 15;
        if (Q.words.length > 1 && body && body.indexOf(Q.all) >= 0) score += 10;
      }
      if (p[KIND] !== 'r') score += 2;
      score -= tt.length / 60;
      res.push({ i: i, d: d, score: score });
    }
    var fuzzy = false, fixed = null;
    if (!res.length && Q.words.length && !opts) {
      var c = correct(Q.words);
      if (c) {
        var again = search(c.join(' ') + Q.phrases.map(function (p) { return ' "' + p + '"'; }).join('') + Q.excl.map(function (x) { return ' -' + x; }).join(''), true);
        if (again.list.length) return { list: again.list, Q: again.Q, fixed: c.join(' ') };
      }
      if (!Q.phrases.length) { res = fuzzyTitles(Q.words); fuzzy = res.length > 0; }
    }
    var by = {
      best: function (a, b) { return b.score - a.score; },
      recent: function (a, b) { return (b.d.date || 0) - (a.d.date || 0) || b.score - a.score; },
      old: function (a, b) { return (a.d.date || 9e15) - (b.d.date || 9e15) || b.score - a.score; },
      az: function (a, b) { return P[a.i][T].localeCompare(P[b.i][T], 'fr'); },
    }[state.sort];
    res.sort(by);
    return { list: res, Q: Q, fuzzy: fuzzy };
  }

  // tolérance aux fautes de frappe : une lettre d'écart par mot, sur les titres
  function lev1(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    var i = 0, j = 0, e = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++e > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return e + (a.length - i) + (b.length - j) <= 1;
  }
  function dist(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev2 = null, prev = [], cur;
    for (var j = 0; j <= b.length; j++) prev[j] = j;
    for (var i = 1; i <= a.length; i++) {
      cur = [i]; var best = i;
      for (var j = 1; j <= b.length; j++) {
        var c = a[i - 1] === b[j - 1] ? 0 : 1;
        var v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur[j] = v; if (v < best) best = v;
      }
      if (best > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }
  // vocabulaire de l'archive (mot -> fréquence), pour corriger les fautes de frappe
  var VOCAB = null;
  function vocab() {
    if (VOCAB) return VOCAB;
    VOCAB = new Map();
    DOCS.forEach(function (d) {
      (d.n.match(/[a-z0-9]{3,}/g) || []).forEach(function (w) { VOCAB.set(w, (VOCAB.get(w) || 0) + 1); });
      (tnorm[d.id].match(/[a-z0-9]{3,}/g) || []).forEach(function (w) { VOCAB.set(w, (VOCAB.get(w) || 0) + 5); });
    });
    return VOCAB;
  }
  // « rendment » -> « rendement » : le mot connu le plus fréquent à 1 faute (2 pour les mots longs)
  function correct(words) {
    var V = vocab(), changed = false;
    var out = words.map(function (w) {
      if (w.length < 4 || !/^[a-z0-9]+$/.test(w)) return w;
      var known = false;
      V.forEach(function (_, k) { if (!known && k.indexOf(w) === 0) known = true; });
      if (known) return w;
      var max = w.length >= 8 ? 2 : 1, best = null, bestScore = -1;
      V.forEach(function (n, k) {
        if (Math.abs(k.length - w.length) > max) return;
        var dd = dist(w, k, max);
        if (dd > max) return;
        var sc = n / (dd * dd);
        if (sc > bestScore) { bestScore = sc; best = k; }
      });
      if (best) { changed = true; return best; }
      return w;
    });
    return changed ? out : null;
  }
  function fuzzyTitles(words) {
    var out = [];
    DOCS.forEach(function (d) {
      var i = d.id, p = P[i];
      if (state.ws >= 0 && p[WSI] !== state.ws) return;
      if (state.kind !== 'all' && p[KIND] !== state.kind) return;
      var tw = tnorm[i].split(/[^a-z0-9']+/);
      var ok = words.every(function (w) {
        return w.length < 3 ? tw.some(function (x) { return x.indexOf(w) === 0; }) : tw.some(function (x) { return lev1(w, x) || (x.length > w.length && lev1(w, x.slice(0, w.length))); });
      });
      if (ok) out.push({ i: i, d: d, score: 10 - tnorm[i].length / 60 });
    });
    return out.slice(0, 200);
  }

  // ---------- extraits surlignés ----------
  function mark(orig, nrm, terms) {
    var spans = [];
    terms.forEach(function (t) {
      if (!t) return;
      var i = firstHit(nrm, t, 0);
      while (i >= 0) { spans.push([i, i + t.length]); i = firstHit(nrm, t, i + t.length); }
    });
    spans.sort(function (a, b) { return a[0] - b[0]; });
    var out = '', at = 0;
    spans.forEach(function (s) {
      if (s[0] < at) return;
      out += esc(orig.slice(at, s[0])) + '<mark>' + esc(orig.slice(s[0], s[1])) + '</mark>';
      at = s[1];
    });
    return out + esc(orig.slice(at));
  }
  function snippets(d, Q, max, width) {
    var terms = Q.words.concat(Q.phrases);
    if (!terms.length || !d.n) return [];
    var starts = [];
    var anchor = Q.all && Q.words.length > 1 ? Q.all : null;
    var order = anchor ? [anchor].concat(terms) : terms.slice().sort(function (a, b) { return hits(d.n, a, 60) - hits(d.n, b, 60); });
    order.forEach(function (t) {
      var i = firstHit(d.n, t, 0);
      while (i >= 0 && starts.length < max * 3) { starts.push(i); i = firstHit(d.n, t, i + t.length); }
    });
    starts.sort(function (a, b) { return a - b; });
    var out = [], lastEnd = -1;
    for (var k = 0; k < starts.length && out.length < max; k++) {
      var pos = starts[k];
      if (pos < lastEnd) continue;
      var ls = d.text.lastIndexOf('\n', pos) + 1, le = d.text.indexOf('\n', pos); if (le < 0) le = d.text.length;
      var a = Math.max(ls, pos - Math.floor(width / 3)), b = Math.min(le, a + width);
      if (a > ls) { var sp = d.text.indexOf(' ', a); if (sp > 0 && sp < pos) a = sp + 1; }
      out.push((a > ls ? '…' : '') + mark(d.text.slice(a, b), d.n.slice(a, b), terms) + (b < le ? '…' : ''));
      lastEnd = b;
    }
    return out;
  }

  function icon(i) {
    var p = P[i];
    if (p[ICON]) return '<span class="ic emoji">' + p[ICON] + '</span>';
    return '<span class="ic glyph ' + (p[KIND] === 'd' ? 'g-db' : p[KIND] === 'w' ? 'g-ws' : 'g-page') + '"></span>';
  }
  var fmtDate = function (t) { return t ? new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; };
  var href = function (i, q) { return ROOT + '/' + P[i][HREF] + (q ? '#nvq=' + encodeURIComponent(q) : ''); };

  // ---------- fenêtre de recherche ----------
  var KINDS = { all: 'Tout', p: 'Pages', d: 'Bases', r: 'Fiches' };
  var SORTS = { best: 'Meilleurs résultats', recent: 'Date : plus récentes', old: 'Date : plus anciennes', az: 'Titre : A → Z' };

  function open(initial) {
    if (document.querySelector('.ns-back')) return;
    var back = document.createElement('div'); back.className = 'ns-back';
    back.innerHTML = '<div class="ns">'
      + '<div class="ns-top"><span class="ns-ic">⌕</span><input class="ns-input" placeholder="Rechercher ou aller à une page…" spellcheck="false"><span class="ns-count"></span></div>'
      + '<div class="ns-filters"></div>'
      + '<div class="ns-body"><div class="ns-list"></div><div class="ns-prev"></div></div>'
      + '<div class="ns-foot"><span><kbd>↑</kbd><kbd>↓</kbd> choisir</span><span><kbd>↵</kbd> ouvrir</span><span><kbd>⌘</kbd><kbd>↵</kbd> nouvel onglet</span><span><kbd>"…"</kbd> expression exacte</span><span><kbd>-mot</kbd> exclure</span><span><kbd>esc</kbd> fermer</span></div></div>';
    document.body.appendChild(back);
    var input = back.querySelector('.ns-input'), list = back.querySelector('.ns-list'), prev = back.querySelector('.ns-prev');
    var filters = back.querySelector('.ns-filters'), count = back.querySelector('.ns-count');
    var res = [], cur = 0, shown = 40, lastQ = null, timer = 0;
    try { var s0 = JSON.parse(sessionStorage.getItem('nv-search') || 'null'); input.value = initial != null ? initial : s0 ? s0.q : ''; } catch (e) { input.value = initial || ''; }

    function save() { try { sessionStorage.setItem('nv-search', JSON.stringify({ q: input.value, state: state })); } catch (e) {} }

    // ----- filtres -----
    function chip(key, label, active, menu) {
      return '<div class="ns-chip' + (active ? ' on' : '') + '" data-k="' + key + '">' + label + (menu ? ' <span class="chev">▾</span>' : '') + '</div>';
    }
    function drawFilters() {
      var wsName = state.ws >= 0 ? NAV.ws[state.ws].name : 'Tous les espaces';
      var inName = state.inside >= 0 ? P[state.inside][T] : 'Dans…';
      filters.innerHTML =
        chip('sort', 'Tri : ' + SORTS[state.sort], state.sort !== 'best', true)
        + chip('titles', 'Titres seulement', state.titles, false)
        + chip('ws', wsName, state.ws >= 0, true)
        + chip('inside', inName, state.inside >= 0, true)
        + chip('kind', KINDS[state.kind], state.kind !== 'all', true)
        + chip('year', state.year ? 'Année ' + state.year : 'Date', !!state.year, true)
        + ((state.sort !== 'best' || state.titles || state.ws >= 0 || state.inside >= 0 || state.kind !== 'all' || state.year) ? '<div class="ns-chip ns-reset" data-k="reset">Réinitialiser</div>' : '');
    }
    function menu(anchor, items, pick, withSearch) {
      closeMenu();
      var m = document.createElement('div'); m.className = 'ns-menu';
      m.innerHTML = (withSearch ? '<input class="ns-menu-q" placeholder="Filtrer…">' : '') + '<div class="ns-menu-list"></div>';
      var r = anchor.getBoundingClientRect(), box = back.querySelector('.ns').getBoundingClientRect();
      m.style.left = (r.left - box.left) + 'px'; m.style.top = (r.bottom - box.top + 4) + 'px';
      back.querySelector('.ns').appendChild(m);
      var lst = m.querySelector('.ns-menu-list');
      function draw(f) {
        var fn = norm(f || '');
        var f2 = items.filter(function (it) { return !fn || norm(it.label).indexOf(fn) >= 0; });
        if (fn) f2.sort(function (a, b) { // titre qui commence par le filtre, puis titre qui le contient
          var ta = norm(it0(a)), tb = norm(it0(b));
          return (ta.indexOf(fn) === 0 ? 0 : ta.indexOf(fn) > 0 ? 1 : 2) - (tb.indexOf(fn) === 0 ? 0 : tb.indexOf(fn) > 0 ? 1 : 2) || ta.length - tb.length;
        });
        lst.innerHTML = f2.slice(0, 300).map(function (it) {
          return '<div class="ns-mi' + (it.on ? ' on' : '') + '" data-v="' + it.value + '">' + (it.html || esc(it.label)) + '</div>';
        }).join('') || '<div class="ns-mi dim">Rien</div>';
      }
      draw('');
      lst.addEventListener('click', function (e) { var it = e.target.closest('.ns-mi'); if (!it || !it.dataset.v) return; pick(it.dataset.v); closeMenu(); run(true); input.focus(); });
      if (withSearch) { var mq = m.querySelector('.ns-menu-q'); mq.addEventListener('input', function () { draw(mq.value); }); mq.focus(); }
    }
    function it0(it) { return it.title || it.label; }
    function closeMenu() { var m = back.querySelector('.ns-menu'); if (m) m.remove(); }
    filters.addEventListener('click', function (e) {
      var c = e.target.closest('.ns-chip'); if (!c) return;
      var k = c.dataset.k;
      if (k === 'reset') { state = { sort: 'best', titles: false, ws: -1, inside: -1, kind: 'all', year: 0 }; run(true); return; }
      if (k === 'titles') { state.titles = !state.titles; run(true); return; }
      if (back.querySelector('.ns-menu') && back.querySelector('.ns-menu').dataset.k === k) { closeMenu(); return; }
      if (k === 'sort') menu(c, Object.keys(SORTS).map(function (v) { return { value: v, label: SORTS[v], on: state.sort === v }; }), function (v) { state.sort = v; });
      if (k === 'kind') menu(c, Object.keys(KINDS).map(function (v) { return { value: v, label: KINDS[v], on: state.kind === v }; }), function (v) { state.kind = v; });
      if (k === 'ws') menu(c, [{ value: '-1', label: 'Tous les espaces', on: state.ws < 0 }].concat(NAV.ws.map(function (w, i) {
        return { value: String(i), label: w.name, on: state.ws === i, html: '<span class="ws-av">' + esc(w.name[0]) + '</span> ' + esc(w.name) };
      })), function (v) { state.ws = +v; if (state.inside >= 0 && P[state.inside][WSI] !== state.ws && state.ws >= 0) state.inside = -1; });
      if (k === 'inside') {
        var items = [{ value: '-1', label: 'Partout', on: state.inside < 0 }];
        P.forEach(function (p, i) {
          if (p[KIND] === 'r' || p[KIND] === 'w') return;
          if (state.ws >= 0 && p[WSI] !== state.ws) return;
          items.push({ value: String(i), title: p[T], label: p[T] + ' ' + crumb(i), on: state.inside === i, html: icon(i) + ' <span>' + esc(p[T]) + '</span><span class="ns-mi-path">' + esc(crumb(i)) + '</span>' });
        });
        menu(c, items, function (v) { state.inside = +v; }, true);
      }
      if (k === 'year') {
        var ys = {}; DOCS && DOCS.forEach(function (d) { var y = year(d.date); if (y) ys[y] = (ys[y] || 0) + 1; });
        menu(c, [{ value: '0', label: 'Toutes les dates', on: !state.year }].concat(Object.keys(ys).sort().reverse().map(function (y) {
          return { value: y, label: y + ' (' + ys[y] + ')', on: state.year === +y };
        })), function (v) { state.year = +v; });
      }
      var m = back.querySelector('.ns-menu'); if (m) m.dataset.k = k;
    });

    // ----- résultats -----
    function recent() {
      var r = []; try { r = JSON.parse(localStorage.getItem('nv-recent') || '[]'); } catch (e) {}
      return r.filter(function (i) { return P[i]; }).map(function (i) { return { i: i, d: null, score: 0 }; });
    }
    function run(force) {
      drawFilters(); save();
      var q = input.value.trim();
      if (!force && q === lastQ) return;
      lastQ = q; cur = 0; shown = 40;
      if (!q) { res = recent(); count.textContent = ''; draw('Pages récentes'); return; }
      if (!DOCS) { list.innerHTML = '<div class="ns-empty">Chargement de l\'index…</div>'; loadIndex(function () { lastQ = null; run(true); }); return; }
      var t0 = performance.now();
      var out = search(q);
      res = out.list; res.Q = out.Q; res.fixed = out.fixed;
      count.textContent = res.length ? res.length + ' résultat' + (res.length > 1 ? 's' : '') + ' · ' + Math.max(1, Math.round(performance.now() - t0)) + ' ms' : '';
      draw(out.fixed ? 'Résultats pour « ' + out.fixed + ' » (aucun pour « ' + q + ' »)' : out.fuzzy ? 'Aucun résultat exact — titres approchants' : (state.sort === 'best' ? 'Meilleurs résultats' : SORTS[state.sort]));
    }
    function draw(head) {
      if (!res.length) {
        list.innerHTML = '<div class="ns-empty">' + (input.value.trim() ? 'Aucun résultat' + (state.ws >= 0 || state.inside >= 0 || state.kind !== 'all' || state.year || state.titles ? '<br><span>Des filtres sont actifs.</span>' : '') : 'Aucune page récente') + '</div>';
        prev.innerHTML = ''; return;
      }
      var Q = res.Q;
      var html = '<div class="ns-head">' + esc(head) + '</div>';
      res.slice(0, shown).forEach(function (r, n) {
        var i = r.i, sn = Q && r.d && !state.titles ? snippets(r.d, Q, 1, 150) : [];
        var title = Q ? mark(P[i][T], tnorm[i], Q.words.concat(Q.phrases)) : esc(P[i][T]);
        html += '<a class="ns-item' + (n === cur ? ' on' : '') + '" data-n="' + n + '" href="' + href(i, res.fixed || input.value.trim()) + '">' + icon(i)
          + '<div class="ns-main"><div class="ns-line"><span class="ns-title">' + title + '</span><span class="ns-path">' + esc(NAV.ws[P[i][WSI]].name + (crumb(i).indexOf('/') >= 0 ? ' / ' + crumb(i).split(' / ').slice(1).join(' / ') : '')) + '</span>'
          + (r.d && r.d.date ? '<span class="ns-date">' + fmtDate(r.d.date) + '</span>' : '') + '</div>'
          + (sn.length ? '<div class="ns-snip">' + sn[0] + '</div>' : '') + '</div></a>';
      });
      if (res.length > shown) html += '<div class="ns-more">' + (res.length - shown) + ' autres résultats — descendre pour voir la suite</div>';
      list.innerHTML = html;
      preview();
    }
    function preview() {
      var r = res[cur];
      if (!r || window.innerWidth < 1000) { prev.innerHTML = ''; return; }
      var i = r.i, Q = res.Q;
      if (!r.d && DOCS) r.d = DOCS.find(function (d) { return d.id === i; });
      var parts = Q && r.d ? snippets(r.d, Q, 12, 220) : [];
      var total = 0;
      if (Q && r.d) Q.words.concat(Q.phrases).forEach(function (t) { total += hits(r.d.n, t, 999); });
      var lead = r.d && !parts.length ? esc(r.d.text.slice(0, 600)) + (r.d.text.length > 600 ? '…' : '') : '';
      prev.innerHTML = '<div class="ns-pv-path">' + esc([NAV.ws[P[i][WSI]].name].concat(crumb(i).split(' / ').slice(1)).filter(Boolean).join(' / ')) + '</div>'
        + '<div class="ns-pv-title">' + (P[i][ICON] ? '<span>' + P[i][ICON] + '</span> ' : '') + esc(P[i][T]) + '</div>'
        + (r.d && r.d.date ? '<div class="ns-pv-meta">' + fmtDate(r.d.date) + '</div>' : '')
        + (total ? '<div class="ns-pv-meta">' + total + ' occurrence' + (total > 1 ? 's' : '') + ' dans la page</div>' : '')
        + (parts.length ? parts.map(function (s) { return '<div class="ns-pv-snip">' + s + '</div>'; }).join('') : '<div class="ns-pv-lead">' + (lead || '<span class="dim">Page vide</span>') + '</div>');
    }
    function move(d) {
      cur = Math.max(0, Math.min(res.length - 1, cur + d));
      if (cur >= shown) { shown += 40; draw(list.querySelector('.ns-head').textContent); }
      list.querySelectorAll('.ns-item').forEach(function (el) { el.classList.toggle('on', +el.dataset.n === cur); });
      var on = list.querySelector('.ns-item.on'); if (on) on.scrollIntoView({ block: 'nearest' });
      preview();
    }
    function go(n, newTab) {
      var r = res[n]; if (!r) return;
      var rr = []; try { rr = JSON.parse(localStorage.getItem('nv-recent') || '[]'); } catch (e) {}
      rr = rr.filter(function (x) { return x !== r.i; }); rr.unshift(r.i);
      try { localStorage.setItem('nv-recent', JSON.stringify(rr.slice(0, 12))); } catch (e) {}
      var u = href(r.i, res.fixed || input.value.trim());
      if (newTab) window.open(u, '_blank'); else { close(); location.href = u; if (r.i === CUR) highlightPage(); }
    }
    function close() { back.remove(); document.removeEventListener('keydown', esc2, true); }
    function esc2(e) { if (e.key === 'Escape') { if (back.querySelector('.ns-menu')) closeMenu(); else close(); e.stopPropagation(); } }
    document.addEventListener('keydown', esc2, true);

    input.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(run, DOCS ? 60 : 0); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { move(1); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { move(-1); e.preventDefault(); }
      else if (e.key === 'Enter') { e.preventDefault(); go(cur, e.metaKey || e.ctrlKey); }
    });
    list.addEventListener('click', function (e) {
      var it = e.target.closest('.ns-item'); if (!it) return;
      e.preventDefault(); go(+it.dataset.n, e.metaKey || e.ctrlKey);
    });
    list.addEventListener('mousemove', function (e) {
      var it = e.target.closest('.ns-item'); if (!it || +it.dataset.n === cur) return;
      cur = +it.dataset.n; list.querySelectorAll('.ns-item').forEach(function (el) { el.classList.toggle('on', el === it); }); preview();
    });
    list.addEventListener('scroll', function () {
      if (list.scrollTop + list.clientHeight > list.scrollHeight - 200 && res.length > shown) { shown += 40; var st = list.scrollTop; draw(list.querySelector('.ns-head').textContent); list.scrollTop = st; }
    });
    back.addEventListener('mousedown', function (e) { if (e.target === back) close(); else if (!e.target.closest('.ns-menu') && !e.target.closest('.ns-chip')) closeMenu(); });
    loadIndex(function () { if (input.value.trim()) { lastQ = null; run(true); } });
    run(true); input.focus(); input.select();
  }

  // ---------- surlignage dans la page ouverte depuis la recherche ----------
  var bar = null, marks = [], at = 0;
  function highlightPage() {
    var m = location.hash.match(/nvq=([^&]*)/);
    clearMarks();
    if (!m) return;
    var Q = parse(decodeURIComponent(m[1]));
    var terms = Q.words.concat(Q.phrases).filter(function (t) { return t.length > 0; });
    if (!terms.length) return;
    var root = document.querySelector('.page');
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) { return n.parentNode.closest('script,style,.katex-mathml,mark.nv-hit,[hidden]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT; },
    });
    var nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (tn) {
      var t = tn.nodeValue, n = norm(t), spans = [];
      terms.forEach(function (term) { var i = firstHit(n, term, 0); while (i >= 0) { spans.push([i, i + term.length]); i = firstHit(n, term, i + term.length); } });
      if (!spans.length) return;
      spans.sort(function (a, b) { return a[0] - b[0]; });
      var frag = document.createDocumentFragment(), last = 0;
      spans.forEach(function (s) {
        if (s[0] < last) return;
        frag.appendChild(document.createTextNode(t.slice(last, s[0])));
        var mk = document.createElement('mark'); mk.className = 'nv-hit'; mk.textContent = t.slice(s[0], s[1]);
        frag.appendChild(mk); marks.push(mk); last = s[1];
      });
      frag.appendChild(document.createTextNode(t.slice(last)));
      tn.parentNode.replaceChild(frag, tn);
    });
    if (!marks.length) return;
    bar = document.createElement('div'); bar.className = 'nv-find';
    bar.innerHTML = '<span class="nv-find-q">' + esc(decodeURIComponent(m[1])) + '</span><span class="nv-find-n"></span><button data-d="-1" title="Précédent (⇧↵)">↑</button><button data-d="1" title="Suivant (↵)">↓</button><button data-x="1" title="Fermer (esc)">✕</button>';
    document.body.appendChild(bar);
    bar.addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; if (b.dataset.x) clearMarks(true); else step(+b.dataset.d); });
    at = 0; step(0);
  }
  function step(d) {
    if (!marks.length) return;
    if (marks[at]) marks[at].classList.remove('cur');
    at = (at + d + marks.length) % marks.length;
    var mk = marks[at]; mk.classList.add('cur');
    var det = mk.closest('details:not([open])'); if (det) det.open = true;
    mk.scrollIntoView({ block: 'center' });
    bar.querySelector('.nv-find-n').textContent = (at + 1) + ' / ' + marks.length;
  }
  function clearMarks(dropHash) {
    marks.forEach(function (mk) { if (mk.parentNode) mk.replaceWith(document.createTextNode(mk.textContent)); });
    marks = []; if (bar) { bar.remove(); bar = null; }
    var pg = document.querySelector('.page'); if (pg) pg.normalize();
    if (dropHash) history.replaceState(null, '', location.pathname + location.search);
  }
  document.addEventListener('keydown', function (e) {
    if (!bar || document.querySelector('.ns-back')) return;
    if (e.key === 'Enter' && !/input|textarea/i.test(e.target.tagName)) { step(e.shiftKey ? -1 : 1); e.preventDefault(); }
    if (e.key === 'Escape') clearMarks(true);
  });
  window.addEventListener('hashchange', highlightPage);
  highlightPage();

  window.NVSearch = { open: open };
})();
