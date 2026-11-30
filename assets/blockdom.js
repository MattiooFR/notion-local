// Block → HTML, shared by the server (first paint) and the browser (live editing).
(function (g) {
  var TEXT = { p: 1, h1: 1, h2: 1, h3: 1, bullet: 1, num: 1, todo: 1, quote: 1 };
  var LIST = { bullet: 1, num: 1, todo: 1 };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  var GUT = '<div class="gut" contenteditable="false"><span class="gut-add" title="Ajouter un bloc dessous">+</span><span class="gut-grip" draggable="true" title="Glisser pour déplacer · cliquer pour le menu">⋮⋮</span></div>';

  function table(b) {
    var h = '<table class="simple"><tbody>';
    b.rows.forEach(function (r, ri) {
      h += '<tr>' + r.map(function (c, ci) { return '<' + (ri ? 'td' : 'th') + ' class="cell" data-r="' + ri + '" data-c="' + ci + '">' + ((b.cells && b.cells[ri] && b.cells[ri][ci]) || esc(c)) + '</' + (ri ? 'td' : 'th') + '>'; }).join('') + '</tr>';
    });
    return h + '</tbody></table><div class="tbl-add" contenteditable="false"><span data-add="row">+ ligne</span><span data-add="col">+ colonne</span></div>';
  }
  function one(b) {
    var lvl = Math.round((b.indent || 0) / 4);
    var h = '<div class="blk b-' + b.type + (b.checked ? ' done' : '') + (b.hidden ? ' b-hidden' : '') + '" data-id="' + b.id + '"' + (lvl ? ' style="margin-left:' + (lvl * 1.6) + 'em"' : '') + '>' + GUT;
    if (TEXT[b.type]) {
      if (b.type === 'bullet') h += '<span class="mk">•</span>';
      else if (b.type === 'num') h += '<span class="mk">' + (b.n || 1) + '.</span>';
      else if (b.type === 'todo') h += '<span class="cb' + (b.checked ? ' on' : '') + '" role="checkbox"></span>';
      h += '<div class="tx">' + (b.html || '') + '</div>';
    } else if (b.type === 'callout') {
      var first = b.children[0], img = first && first.iconImg;
      h += '<aside class="callout"><div class="callout-ic">' + (img ? first.html : esc(first && first.icon ? first.icon : '💡')) + '</div><div class="callout-body">'
        + b.children.map(function (c, i) { return i === 0 && img ? '' : one(c); }).join('') + '</div></aside>';
    } else if (b.type === 'table') h += table(b);
    else if (b.type === 'hr') h += '<div class="atom"><hr></div>';
    else h += '<div class="atom">' + (b.html || '') + '</div>';
    return h + '</div>';
  }
  // numbered lists: 1. 2. 3. per run of items at the same depth
  function number(blocks) {
    var counters = {};
    blocks.forEach(function (b) {
      var d = b.indent || 0;
      Object.keys(counters).forEach(function (k) { if (+k > d) delete counters[k]; });
      if (b.type === 'num') {
        var start = parseInt((b.prefix || '').trim(), 10);
        counters[d] = counters[d] == null ? (isNaN(start) ? 1 : start) : counters[d] + 1;
        b.n = counters[d];
      } else if (!LIST[b.type] || true) { if (b.type !== 'num' && (b.indent || 0) <= d) delete counters[d]; }
      if (b.children) number(b.children);
    });
  }
  g.NVBlocks = { one: one, render: function (bs) { return bs.map(one).join(''); }, number: number, TEXT: TEXT, LIST: LIST, esc: esc };
})(typeof globalThis !== 'undefined' ? globalThis : window);
