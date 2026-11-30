// Barre latérale, changement d'espace, recherche ⌘K, vues des bases, thème.
(function () {
  var P = NAV.p, ROOT = NV.root, ID = NV.id;
  var T = 0, ICON = 1, HREF = 2, PAR = 3, KIND = 4, WSI = 5;
  var kids = P.map(function () { return []; });
  P.forEach(function (p, i) { if (p[PAR] >= 0) kids[p[PAR]].push(i); });
  var coll = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
  var strip = function (s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); };
  kids.forEach(function (k) { k.sort(function (a, b) { return coll.compare(P[a][T], P[b][T]); }); });
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };
  var href = function (i) { return ROOT + '/' + P[i][HREF]; };
  try { localStorage.setItem('nv-last', P[ID][HREF]); } catch (e) {}
  var ws = P[ID][WSI];
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var icon = function (i) {
    var p = P[i];
    if (p[ICON]) return '<span class="ic emoji">' + p[ICON] + '</span>';
    return '<span class="ic glyph ' + (p[KIND] === 'd' ? 'g-db' : p[KIND] === 'w' ? 'g-ws' : 'g-page') + '"></span>';
  };
  // dans la barre latérale, comme dans Notion : pas les fiches des bases
  var sideKids = function (i) { return kids[i].filter(function (k) { return P[k][KIND] !== 'r'; }); };

  // ----- barre latérale -----
  var open = store.get('nv-open', {});
  for (var a = P[ID][PAR]; a >= 0; a = P[a][PAR]) open[a] = 1;
  if (P[ID][KIND] === 'r') { /* une fiche : ouvrir jusqu'à sa base */ }
  var sb = document.getElementById('sidebar');
  var app = document.querySelector('.app');
  if (store.get('nv-sb-closed', false)) app.classList.add('sb-closed');

  function row(i, depth) {
    var has = sideKids(i).length > 0;
    var sel = i === ID || (P[ID][KIND] === 'r' && P[ID][PAR] === i);
    var html = '<div class="tree-row' + (sel ? ' sel' : '') + (open[i] ? ' open' : '') + '" data-i="' + i + '" style="padding-left:' + (8 + depth * 12) + 'px">'
      + '<span class="tw' + (has ? ' has' : '') + '">' + icon(i) + '<span class="chev">▶</span></span><span class="lbl">' + esc(P[i][T]) + '</span><span class="tree-add" title="Ajouter une page dedans">+</span></div>';
    if (open[i]) {
      var k = sideKids(i);
      html += k.length ? k.map(function (c) { return row(c, depth + 1); }).join('') : '';
    }
    return html;
  }
  function renderSidebar() {
    var home = NAV.ws[ws].home;
    var top = sideKids(home);
    sb.innerHTML =
      '<div class="ws-switch" id="wsSwitch"><span class="ws-av">' + esc(NAV.ws[ws].name[0]) + '</span><span class="name">' + esc(NAV.ws[ws].name) + '</span><span class="chev">▼</span>'
      + '<button class="sb-close" id="sbClose" title="Fermer la barre latérale">«</button></div>'
      + '<div class="sb-actions"><div class="sb-btn" id="qfBtn"><span class="ic">⌕</span>Rechercher<kbd>⌘K</kbd></div>'
      + '<a class="sb-btn" href="' + href(home) + '"><span class="ic">⌂</span>Accueil</a></div>'
      + '<div class="sb-scroll"><div class="sb-section">Pages</div>' + top.map(function (i) { return row(i, 0); }).join('') + '</div>'
      + '<div class="sb-foot"><div class="sb-btn" id="themeBtn"><span class="ic">◐</span>Thème : ' + themeName() + '</div></div>';
    var s = sb.querySelector('.sel');
    if (s && !renderSidebar.done) { s.scrollIntoView({ block: 'center' }); renderSidebar.done = 1; }
  }
  sb.addEventListener('click', function (e) {
    if (e.target.closest('#sbClose')) { app.classList.add('sb-closed'); store.set('nv-sb-closed', true); e.stopPropagation(); return; }
    if (e.target.closest('#wsSwitch')) { toggleWsMenu(); return; }
    if (e.target.closest('#qfBtn')) { quickFind(); return; }
    if (e.target.closest('#themeBtn')) { cycleTheme(); return; }
    var r = e.target.closest('.tree-row');
    if (!r) return;
    var i = +r.dataset.i;
    if (e.target.closest('.tw.has')) {
      if (open[i]) delete open[i]; else open[i] = 1;
      store.set('nv-open', open); var st = sb.querySelector('.sb-scroll').scrollTop; renderSidebar(); sb.querySelector('.sb-scroll').scrollTop = st;
      return;
    }
    location.href = href(i);
  });
  document.getElementById('sbOpen').addEventListener('click', function () { app.classList.remove('sb-closed'); store.set('nv-sb-closed', false); });

  function toggleWsMenu() {
    var m = sb.querySelector('.ws-menu');
    if (m) { m.remove(); return; }
    m = document.createElement('div'); m.className = 'ws-menu';
    m.innerHTML = NAV.ws.map(function (w, i) {
      var n = kids.length ? P.filter(function (p) { return p[WSI] === i; }).length : 0;
      return '<a class="item' + (i === ws ? ' on' : '') + '" href="' + href(w.home) + '"><span class="ws-av">' + esc(w.name[0]) + '</span><span>' + esc(w.name) + '</span><span style="color:var(--fg3);font-size:12px;margin-left:6px">' + n + '</span></a>';
    }).join('');
    sb.appendChild(m);
    setTimeout(function () { document.addEventListener('click', function close(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('click', close); } }); });
  }

  // ----- thème -----
  function themeName() { var t = store.get('nv-theme-v', 'auto'); return t === 'dark' ? 'sombre' : t === 'light' ? 'clair' : 'auto'; }
  function cycleTheme() {
    var t = store.get('nv-theme-v', 'auto'); t = t === 'auto' ? 'light' : t === 'light' ? 'dark' : 'auto';
    store.set('nv-theme-v', t);
    try { if (t === 'auto') localStorage.removeItem('nv-theme'); else localStorage.setItem('nv-theme', t); } catch (e) {}
    if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    renderSidebar();
  }

  // ----- recherche -----
  // la recherche complète est dans search-ui.js
  function quickFind() { if (window.NVSearch) NVSearch.open(); }
  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'p')) { e.preventDefault(); quickFind(); }
    if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); app.classList.toggle('sb-closed'); store.set('nv-sb-closed', app.classList.contains('sb-closed')); }
  });
  // page récente
  var r0 = store.get('nv-recent', []).filter(function (x) { return x !== ID; }); r0.unshift(ID); store.set('nv-recent', r0.slice(0, 12));

  // ----- vues des bases -----
  document.addEventListener('click', function (e) {
    var t = e.target.closest('.db-tabs .tab');
    if (!t) return;
    var db = t.closest('.db');
    db.querySelectorAll('.db-tabs .tab').forEach(function (b) { b.classList.toggle('on', b === t); });
    db.querySelectorAll('.view').forEach(function (v) { v.hidden = !v.classList.contains('v-' + t.dataset.view); });
  });

  // ----- bouton « Copier » des blocs de code -----
  document.addEventListener('click', function (e) {
    var b = e.target.closest('.code-copy');
    if (!b) return;
    var txt = b.closest('.code').querySelector('code').innerText;
    var done = function () { b.textContent = 'Copié'; setTimeout(function () { b.textContent = 'Copier'; }, 1200); };
    if (navigator.clipboard && window.isSecureContext !== false) navigator.clipboard.writeText(txt).then(done, fallback); else fallback();
    function fallback() { var t = document.createElement('textarea'); t.value = txt; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); done(); } catch (x) {} t.remove(); }
  });

  renderSidebar();
  window.NVApp = { renderSidebar: renderSidebar };
})();
