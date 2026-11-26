// Editing, when the site is opened through serve.mjs (http://127.0.0.1:…).
// Opened as files (file://) the site stays read-only and this script does nothing.
(function () {
  if (location.protocol !== 'http:') return;
  var ID = NV.id, P = NAV.p;
  var j = function (url, body) {
    return fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
      .then(function (r) { return r.json(); });
  };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };

  j('/api/ping').then(function (r) { if (r && r.ok) enable(); }).catch(function () {});

  function enable() {
    document.body.classList.add('nv-editable');
    var ro = document.querySelector('.top-right');
    var canEdit = P[ID] && P[ID][6];
    ro.innerHTML = '<span class="ed-status" id="edStatus"></span>'
      + (P[ID][4] !== 'r' ? '<button class="top-btn" id="edNew" title="Nouvelle sous-page">＋ Page</button>' : '')
      + (canEdit ? '<button class="top-btn primary" id="edOpen" title="Modifier (⌘E)">✎ Modifier</button>' : '');
    var b = document.getElementById('edOpen'); if (b) b.onclick = open;
    var nb = document.getElementById('edNew'); if (nb) nb.onclick = function () { newPage(ID); };
    document.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'e' && canEdit && !editing) { e.preventDefault(); open(); }
    });
    // « + » au survol d'une page de la barre latérale
    document.getElementById('sidebar').addEventListener('click', function (e) {
      var a = e.target.closest('.tree-add'); if (!a) return;
      e.stopPropagation(); e.preventDefault();
      newPage(+a.closest('.tree-row').dataset.i, a);
    }, true);
    if (/[?&]edit=1/.test(location.search) && canEdit) open();
  }

  function status(t, cls) { var s = document.getElementById('edStatus'); if (s) { s.textContent = t || ''; s.className = 'ed-status ' + (cls || ''); } }

  // petite fenêtre « Titre de la page » sous l'élément cliqué
  function ask(anchor, placeholder, done) {
    var old = document.querySelector('.ed-ask'); if (old) old.remove();
    var r = anchor.getBoundingClientRect();
    var box = document.createElement('div'); box.className = 'ed-ask';
    box.style.top = (r.bottom + 6) + 'px'; box.style.left = Math.min(r.left, window.innerWidth - 340) + 'px';
    box.innerHTML = '<input placeholder="' + esc(placeholder) + '"><div class="ed-ask-hint">Entrée pour créer · Échap pour annuler</div>';
    document.body.appendChild(box);
    var input = box.querySelector('input'); input.focus();
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); var v = input.value.trim(); box.remove(); done(v); }
      if (e.key === 'Escape') { e.stopPropagation(); box.remove(); }
    });
    setTimeout(function () { document.addEventListener('mousedown', function off(e) { if (!box.contains(e.target)) { box.remove(); document.removeEventListener('mousedown', off); } }); });
  }
  function newPage(parent, anchor) {
    var kind = P[parent][4];
    ask(anchor || document.getElementById('edNew') || document.querySelector('.topbar'), kind === 'd' ? 'Titre de la nouvelle fiche' : 'Titre de la nouvelle page', function (title) { create(parent, title); });
  }
  function create(parent, title) {
    status('Création…');
    j('/api/new', { parent: parent, title: title }).then(function (r) {
      if (r.error) { status(r.error, 'err'); return; }
      location.href = r.url + '?edit=1';
    });
  }

  // ---------- éditeur ----------
  var editing = false, orig = null, hash = null, ta, pv, timer, dirty = false;
  function open() {
    if (editing) return;
    status('Ouverture…');
    j('/api/page?id=' + ID).then(function (r) {
      if (r.error) { status(r.error, 'err'); return; }
      editing = true; orig = r.md; hash = r.hash; status('');
      var page = document.querySelector('.page');
      page.classList.add('editing'); document.body.classList.add('nv-editing');
      var box = document.createElement('div'); box.className = 'ed';
      box.innerHTML = '<div class="ed-bar">'
        + '<span class="ed-file" title="' + esc(r.rel) + '">' + esc(r.rel) + '</span>'
        + (r.isRow ? '<span class="ed-hint">Les lignes « Propriété : valeur » en haut vont aussi dans le tableau de la base.</span>' : '')
        + '<span class="ed-sp"></span>'
        + '<select class="ed-hist"><option value="">Versions…</option></select>'
        + '<button class="top-btn" data-a="cancel">Annuler</button>'
        + '<button class="top-btn primary" data-a="save">Enregistrer <kbd>⌘S</kbd></button></div>'
        + '<div class="ed-panes"><textarea class="ed-ta" spellcheck="true"></textarea><div class="ed-pv content"></div></div>';
      page.appendChild(box);
      ta = box.querySelector('.ed-ta'); pv = box.querySelector('.ed-pv');
      ta.value = r.md; grow(); preview();
      ta.focus(); ta.setSelectionRange(0, 0);
      box.querySelector('.ed-bar').addEventListener('click', function (e) {
        var a = e.target.closest('[data-a]'); if (!a) return;
        if (a.dataset.a === 'save') save(); else cancel();
      });
      ta.addEventListener('input', function () { dirty = ta.value !== orig; status(dirty ? 'Modifié' : ''); grow(); clearTimeout(timer); timer = setTimeout(preview, 250); });
      ta.addEventListener('keydown', keys);
      var hs = box.querySelector('.ed-hist');
      j('/api/history?id=' + ID).then(function (h) {
        h.versions.forEach(function (v) { var o = document.createElement('option'); o.value = v.file; o.textContent = v.date; hs.appendChild(o); });
        if (!h.versions.length) hs.options[0].textContent = 'Aucune version';
      });
      hs.addEventListener('change', function () {
        if (!hs.value) return;
        j('/api/version?id=' + ID + '&file=' + encodeURIComponent(hs.value)).then(function (v) {
          if (v.md == null) return;
          ta.value = v.md; dirty = true; grow(); preview();
          status('Version du ' + hs.options[hs.selectedIndex].textContent + ' chargée — Enregistrer pour la rétablir');
        });
      });
    });
  }
  function grow() { ta.style.height = 'auto'; ta.style.height = Math.max(ta.scrollHeight + 4, 300) + 'px'; }
  function preview() {
    j('/api/preview', { id: ID, md: ta.value }).then(function (r) { if (r.html != null) pv.innerHTML = r.html; });
  }
  var leaving = false;
  function cancel() {
    if (dirty && !leaving) { leaving = true; status('Modifications non enregistrées — Annuler encore (ou Échap) pour les abandonner', 'err'); setTimeout(function () { leaving = false; }, 4000); return; }
    dirty = false; location.href = location.pathname;
  }
  function save() {
    if (!dirty) { status('Rien à enregistrer'); return; }
    status('Enregistrement…');
    j('/api/save', { id: ID, md: ta.value, hash: hash }).then(function (r) {
      if (r.error) { status(r.message || r.error, 'err'); return; }
      dirty = false;
      status('Enregistré');
      location.href = location.pathname; // la page reconstruite
    }).catch(function (e) { status('Erreur : ' + e.message, 'err'); });
  }
  window.addEventListener('beforeunload', function (e) { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- raccourcis d'écriture ----------
  function wrap(before, after) {
    var s = ta.selectionStart, e = ta.selectionEnd, v = ta.value, sel = v.slice(s, e);
    ta.setRangeText(before + sel + after, s, e, 'select');
    if (!sel) ta.setSelectionRange(s + before.length, s + before.length);
    ta.dispatchEvent(new Event('input'));
  }
  function keys(e) {
    var mod = e.metaKey || e.ctrlKey;
    if (mod && e.key === 's') { e.preventDefault(); save(); return; }
    if (e.key === 'Escape') { e.preventDefault(); cancel(); return; }
    if (mod && e.key === 'b') { e.preventDefault(); wrap('**', '**'); return; }
    if (mod && e.key === 'i') { e.preventDefault(); wrap('*', '*'); return; }
    if (mod && e.shiftKey && (e.key === 'x' || e.key === 'X')) { e.preventDefault(); wrap('~~', '~~'); return; }
    if (mod && e.key === 'e') { e.preventDefault(); wrap('`', '`'); return; }
    if (mod && e.key === 'k') { e.preventDefault(); e.stopPropagation(); wrap('[', '](https://)'); return; }
    var v = ta.value, s = ta.selectionStart, ls = v.lastIndexOf('\n', s - 1) + 1, line = v.slice(ls, s);
    if (e.key === 'Tab') { // indenter / désindenter la ligne
      e.preventDefault();
      if (e.shiftKey) { if (v.slice(ls, ls + 4) === '    ') { ta.setRangeText('', ls, ls + 4, 'preserve'); ta.setSelectionRange(s - 4, s - 4); } }
      else { ta.setRangeText('    ', ls, ls, 'preserve'); ta.setSelectionRange(s + 4, s + 4); }
      ta.dispatchEvent(new Event('input')); return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !mod) { // continuer les listes, comme dans Notion
      var m = line.match(/^(\s*)([-*+] \[[ x]\] |[-*+] |(\d+)\. |> )/);
      if (!m) return;
      e.preventDefault();
      if (line.trim() === m[2].trim()) { ta.setRangeText('', ls, s, 'end'); ta.dispatchEvent(new Event('input')); return; } // élément vide : sortir de la liste
      var next = m[3] ? (+m[3] + 1) + '. ' : m[2].replace('[x]', '[ ]');
      ta.setRangeText('\n' + m[1] + next, s, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    }
  }
})();
