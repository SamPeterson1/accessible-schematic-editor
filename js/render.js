/*
 * Canvas rendering. The whole world layer is regenerated from the document on
 * every change; schematics in this editor are small enough for that to be fast.
 *
 * Visual rules from the redesign notes:
 *  - Symbols and wires differ in both colour and line weight.
 *  - Selected and found items are never marked by colour alone: they also get a
 *    heavier line weight and an outline (solid for selection, dashed for search results).
 *  - A wire crossing another net hops over it with a small arc; connected
 *    crossings and tees get a junction dot.
 */
(function () {
  'use strict';
  const SE = window.SE;

  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const r1 = (n) => Math.round(n * 10) / 10;

  /** Stable string id for a selection reference; nets resolve through any member pin. */
  SE.refId = function (ref) {
    if (!ref) return '';
    if (ref.kind === 'net') {
      const net = SE.app.nets.pinNet[ref.key];
      return 'net:' + (net ? net.id : ref.key);
    }
    return ref.kind + ':' + (ref.uid || ref.key || ref.id);
  };

  function idSet(refs) {
    return new Set(refs.map(SE.refId));
  }

  function textEl(x, y, str, cls, anchor) {
    return `<text class="${cls}" x="${r1(x)}" y="${r1(y)}" text-anchor="${anchor}">${esc(str)}</text>`;
  }

  /** A pin name, with an overline for active-low names such as "~Q". */
  function pinNameEl(x, y, name, anchor) {
    const fs = 8;
    const bare = name.startsWith('~') ? name.slice(1) : name;
    let out = textEl(x, y, bare, 'pin-name', anchor);
    if (bare !== name) {
      const w = bare.length * fs * SE.CHAR_W;
      const x0 = anchor === 'start' ? x : anchor === 'middle' ? x - w / 2 : x - w;
      out += `<path class="overline" d="M${r1(x0)},${r1(y - 7)} H${r1(x0 + w)}"/>`;
    }
    return out;
  }

  function symbolGroup(comp, def, cls, extraAttrs) {
    const t = `translate(${comp.x} ${comp.y}) rotate(${comp.rot})`;
    const [bx, by, bw, bh] = def.bbox;
    let s = `<g class="${cls}" transform="${t}"${extraAttrs || ''}>`;
    s += `<rect class="hit" x="${bx}" y="${by}" width="${bw}" height="${bh}"/>`;
    for (const p of def.pins) {
      const [dx, dy] = SE.DIRS[p.dir];
      s += `<path class="pin-line" d="M${p.x},${p.y} L${p.x - dx * p.len},${p.y - dy * p.len}"/>`;
    }
    for (const b of def.body) {
      const bc = ['body', b.thick ? 'thick' : '', b.thin ? 'thin' : '', b.fill ? 'filled' : ''].filter(Boolean).join(' ');
      s += `<path class="${bc}" d="${b.d}"/>`;
    }
    return s + '</g>';
  }

  function compTexts(comp, def, out) {
    // Reference and value labels stay upright whatever the symbol's orientation.
    const lp = def.labelPos;
    const [vx, vy] = SE.xformVec(comp, lp.x, lp.y);
    let anchor = lp.anchor;
    if (comp.rot !== 0) anchor = Math.abs(vx) >= Math.abs(vy) ? (vx >= 0 ? 'start' : 'end') : 'middle';
    const lines = def.power ? [[comp.value || def.defaultValue, 'label value']] : [[comp.ref, 'label ref'], [comp.value, 'label value']];
    const shown = lines.filter((l) => l[0]);
    let y = comp.y + vy;
    if (anchor === 'middle' && vy < 0) y -= 11 * (shown.length - 1);
    if (anchor === 'middle' && vy > 0 && !def.power) y += 5;
    shown.forEach((l, i) => out.push(textEl(comp.x + vx, y + i * 11, l[0], l[1], anchor)));

    for (const p of def.pins) {
      const [ex, ey] = SE.pinEnd(comp, p);
      const [dx, dy] = SE.pinDir(comp, p);
      const bx = ex - dx * p.len;
      const by = ey - dy * p.len;
      if (def.showPinNumbers) {
        const mx = (ex + bx) / 2;
        const my = (ey + by) / 2;
        out.push(dx !== 0 ? textEl(mx, my - 2, p.num, 'pin-num', 'middle') : textEl(mx - 3, my + 3, p.num, 'pin-num', 'end'));
      }
      if (def.showPinNames) {
        const inset = p.nameInset || 4;
        const nx = bx - dx * inset;
        const ny = by - dy * inset;
        if (dx !== 0) out.push(pinNameEl(nx, ny + 3, SE.pinName(comp, p), dx < 0 ? 'start' : 'end'));
        else out.push(pinNameEl(nx, dy < 0 ? ny + 6 : ny - 1, SE.pinName(comp, p), 'middle'));
      }
    }
  }

  /** Split wires into segments and work out hop-overs and junction dots. */
  function wireGeometry(doc, nets) {
    const segs = [];
    const paths = {};
    const rc = SE.routeContext(doc);
    for (const w of doc.wires) {
      const pts = SE.wirePoints(doc, w, rc);
      paths[w.id] = pts;
      const net = nets.pinNet[w.a].id;
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (a[0] === b[0] && a[1] === b[1]) continue;
        const horiz = a[1] === b[1];
        const vert = a[0] === b[0];
        segs.push({ a, b, net, wire: w.id, horiz, vert, hops: [] });
      }
    }

    const dots = new Map();
    const addDot = (x, y) => dots.set(x + ',' + y, [x, y]);

    // Count line ends meeting at each point: three or more means a junction.
    const ends = new Map();
    const bump = (p, n) => ends.set(p[0] + ',' + p[1], { p, n: ((ends.get(p[0] + ',' + p[1]) || {}).n || 0) + n });
    for (const s of segs) { bump(s.a, 1); bump(s.b, 1); }
    const wired = new Set();
    for (const w of doc.wires) { wired.add(w.a); wired.add(w.b); }
    for (const k of wired) bump(SE.pinEndByKey(doc, k), 1);
    for (const { p, n } of ends.values()) if (n >= 3) addDot(p[0], p[1]);

    const between = (v, a, b) => v > Math.min(a, b) && v < Math.max(a, b);
    for (const h of segs) {
      if (!h.horiz) continue;
      const hy = h.a[1];
      for (const v of segs) {
        if (!v.vert || v === h) continue;
        const vx = v.a[0];
        const crossX = between(vx, h.a[0], h.b[0]);
        const crossY = between(hy, v.a[1], v.b[1]);
        if (crossX && crossY) {
          if (h.net === v.net) addDot(vx, hy);
          else h.hops.push(vx);
        } else if (h.net === v.net) {
          // A tee: one segment ends on the middle of another on the same net.
          if (crossX && (hy === v.a[1] || hy === v.b[1])) addDot(vx, hy);
          if (crossY && (vx === h.a[0] || vx === h.b[0])) addDot(vx, hy);
        }
      }
    }
    return { segs, paths, dots: [...dots.values()] };
  }

  function segPath(s) {
    if (!s.horiz || !s.hops.length) return `M${s.a[0]},${s.a[1]} L${s.b[0]},${s.b[1]}`;
    const y = s.a[1];
    const x1 = Math.min(s.a[0], s.b[0]);
    const x2 = Math.max(s.a[0], s.b[0]);
    const R = 4;
    let d = `M${x1},${y}`;
    let cur = x1;
    for (const x of s.hops.slice().sort((a, b) => a - b)) {
      if (x - R < cur + 1 || x + R > x2 - 1) continue;
      d += ` L${x - R},${y} A${R},${R} 0 0 1 ${x + R},${y}`;
      cur = x + R;
    }
    return d + ` L${x2},${y}`;
  }

  const polyline = (pts) => 'M' + pts.map((p) => p[0] + ',' + p[1]).join(' L');

  function boxRect(b, pad, cls) {
    return `<rect class="${cls}" x="${r1(b.x - pad)}" y="${r1(b.y - pad)}" width="${r1(b.w + pad * 2)}" height="${r1(b.h + pad * 2)}"/>`;
  }

  SE.renderCanvas = function () {
    const app = SE.app;
    const { doc, nets, view } = app;
    const svg = document.getElementById('canvasSvg');
    const world = document.getElementById('world');
    const W = svg.clientWidth || 800;
    const H = svg.clientHeight || 600;
    world.setAttribute('transform', `translate(${r1(view.tx)} ${r1(view.ty)}) scale(${view.s})`);

    const sel = idSet(app.selection);
    const found = idSet(app.found);
    const has = (set, kind, id) => set.has(kind + ':' + id);

    const out = [];
    const x0 = -view.tx / view.s;
    const y0 = -view.ty / view.s;
    out.push(`<rect class="grid" x="${r1(x0)}" y="${r1(y0)}" width="${r1(W / view.s)}" height="${r1(H / view.s)}" fill="url(#${view.s < 0.6 ? 'gridCoarse' : 'gridFine'})"/>`);

    // Dotted leader lines from notes to the components they describe.
    for (const n of doc.notes) {
      const L = SE.noteLayout(n);
      for (const uid of n.links) {
        const c = SE.getComp(doc, uid);
        if (c) out.push(`<path class="leader" d="M${r1(L.x + L.w / 2)},${r1(L.y + L.h / 2)} L${c.x},${c.y}"/>`);
      }
    }

    for (const c of doc.components) {
      const cls = ['comp', has(sel, 'comp', c.uid) ? 'sel' : '', has(found, 'comp', c.uid) ? 'found' : ''].filter(Boolean).join(' ');
      out.push(symbolGroup(c, SE.getDef(c), cls, ` data-comp="${esc(c.uid)}"`));
    }

    const geo = wireGeometry(doc, nets);
    const byWire = {};
    for (const s of geo.segs) (byWire[s.wire] = byWire[s.wire] || []).push(s);
    for (const w of doc.wires) {
      const netId = nets.pinNet[w.a].id;
      const cls = ['wire',
        has(sel, 'wire', w.id) ? 'sel' : '',
        has(sel, 'net', netId) ? 'sel-net' : '',
        has(found, 'net', netId) ? 'found-net' : ''].filter(Boolean).join(' ');
      let s = `<g class="${cls}" data-wire="${esc(w.id)}">`;
      for (const seg of byWire[w.id] || []) s += `<path class="wire-line" d="${segPath(seg)}"/>`;
      s += `<path class="wire-hit" d="${polyline(geo.paths[w.id])}"/></g>`;
      out.push(s);
    }
    for (const [x, y] of geo.dots) out.push(`<circle class="junction" cx="${x}" cy="${y}" r="2.6"/>`);

    for (const k of doc.noConnects) {
      const [x, y] = SE.pinEndByKey(doc, k);
      out.push(`<path class="noconnect" d="M${x - 4},${y - 4} L${x + 4},${y + 4} M${x - 4},${y + 4} L${x + 4},${y - 4}"/>`);
    }

    const texts = [];
    for (const c of doc.components) compTexts(c, SE.getDef(c), texts);
    out.push(`<g class="texts">${texts.join('')}</g>`);

    for (const n of doc.notes) {
      const L = SE.noteLayout(n);
      const cls = ['note', 'note-' + n.kind, has(sel, 'note', n.id) ? 'sel' : '', has(found, 'note', n.id) ? 'found' : ''].filter(Boolean).join(' ');
      let s = `<g class="${cls}" data-note="${esc(n.id)}"><rect class="note-bg" x="${r1(L.x)}" y="${r1(L.y)}" width="${r1(L.w)}" height="${r1(L.h)}"/>`;
      L.lines.forEach((line, i) => {
        s += `<text class="note-text" x="${r1(L.x + L.pad)}" y="${r1(L.y + L.pad + SE.NOTE_FONT + i * L.lineH - 2)}" xml:space="preserve">${esc(line)}</text>`;
      });
      out.push(s + '</g>');
    }

    // Pin targets sit on top so they can be clicked even over a symbol.
    for (const c of doc.components) {
      for (const p of SE.getDef(c).pins) {
        const k = SE.pinKey(c.uid, p.num);
        const [x, y] = SE.pinEnd(c, p);
        out.push(`<circle class="pin-hit" data-pin="${esc(k)}" cx="${x}" cy="${y}" r="4.5"/>`);
      }
    }

    // Selection and search overlays: shape cues, not just colour.
    const overlay = [];
    for (const c of doc.components) {
      if (has(sel, 'comp', c.uid)) overlay.push(boxRect(SE.compBox(c), 6, 'sel-box'));
      if (has(found, 'comp', c.uid)) overlay.push(boxRect(SE.compBox(c), 10, 'found-box'));
    }
    for (const n of doc.notes) {
      if (has(sel, 'note', n.id)) overlay.push(boxRect(SE.noteLayout(n), 4, 'sel-box'));
      if (has(found, 'note', n.id)) overlay.push(boxRect(SE.noteLayout(n), 8, 'found-box'));
    }
    const ring = (key, cls, r) => {
      const [x, y] = SE.pinEndByKey(doc, key);
      overlay.push(`<circle class="${cls}" cx="${x}" cy="${y}" r="${r}"/>`);
    };
    for (const ref of app.selection) {
      if (ref.kind === 'pin' && nets.pinNet[ref.key]) ring(ref.key, 'sel-ring', 7);
      if (ref.kind === 'net' && nets.pinNet[ref.key]) for (const m of nets.pinNet[ref.key].members) ring(m, 'sel-ring', 6);
    }
    for (const ref of app.found) {
      if (ref.kind === 'pin' && nets.pinNet[ref.key]) ring(ref.key, 'found-ring', 10);
      if (ref.kind === 'net' && nets.pinNet[ref.key]) for (const m of nets.pinNet[ref.key].members) ring(m, 'found-ring', 9);
    }
    out.push(`<g class="overlay">${overlay.join('')}</g>`);

    // Transient interaction feedback.
    if (app.tool === 'place' && app.placing && app.cursor) {
      const g = { x: SE.snap(app.cursor[0]), y: SE.snap(app.cursor[1]), rot: 0 };
      out.push(symbolGroup(g, SE.LIBRARY[app.placing], 'comp ghost', ''));
    }
    if (app.tool === 'wire' && app.wireStart && app.cursor) {
      const [x, y] = SE.pinEndByKey(doc, app.wireStart);
      out.push(`<path class="rubber" d="M${x},${y} L${r1(app.cursor[0])},${r1(app.cursor[1])}"/>`);
      ring(app.wireStart, 'sel-ring', 7);
      out.push(overlay.pop());
    }
    if (app.boxSel) {
      const b = app.boxSel;
      out.push(`<rect class="box-sel" x="${r1(Math.min(b.x0, b.x1))}" y="${r1(Math.min(b.y0, b.y1))}" width="${r1(Math.abs(b.x1 - b.x0))}" height="${r1(Math.abs(b.y1 - b.y0))}"/>`);
    }

    world.innerHTML = out.join('');
    svg.parentElement.dataset.tool = app.tool;
  };

  SE.snap = (v) => Math.round(v / SE.GRID) * SE.GRID;

  /** Small symbol preview for the Add Component dialog. */
  SE.renderPreview = function (type) {
    const def = SE.LIBRARY[type];
    const [bx, by, bw, bh] = def.bbox;
    const pad = 24;
    const fake = { uid: 'preview', type, ref: def.prefix + '?', value: def.defaultValue, x: 0, y: 0, rot: 0 };
    const texts = [];
    compTexts(fake, def, texts);
    return `<svg class="preview-svg" viewBox="${bx - pad} ${by - pad} ${bw + pad * 2 + 40} ${bh + pad * 2}" aria-hidden="true" focusable="false">` +
      symbolGroup(fake, def, 'comp', '') + `<g class="texts">${texts.join('')}</g></svg>`;
  };
})();
