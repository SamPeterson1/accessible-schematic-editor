/*
 * Document model: the saved data, plus everything derived from it
 * (nets, geometry, human-readable labels and search).
 *
 * A document is plain JSON:
 *   components: [{ uid, type, ref, x, y, rot, value, mpn, description }]
 *   wires:      [{ id, a: pinKey, b: pinKey }]   one electrical connection each
 *   noConnects: [pinKey]
 *   notes:      [{ id, kind: 'text' | 'box', text, x, y, links: [uid] }]
 *   netNames:   { pinKey: name }                user-chosen net names
 *
 * A pin key is "<component uid>:<pin number>". Connections are stored
 * between pins, independent of how they are drawn; the canvas derives the
 * wire drawing from them.
 */
(function () {
  'use strict';
  const SE = window.SE;
  const LIB = SE.LIBRARY;

  const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  SE.natural = natural;

  SE.emptyDoc = function (name) {
    return { version: 1, name: name || 'Untitled project', seq: 1, components: [], wires: [], noConnects: [], notes: [], netNames: {} };
  };

  /** Make an imported or stored document safe to use: drop anything that references missing parts. */
  SE.normalizeDoc = function (raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.components)) throw new Error('This file is not a schematic project.');
    const doc = SE.emptyDoc(typeof raw.name === 'string' ? raw.name : undefined);
    doc.seq = Number.isFinite(raw.seq) ? raw.seq : 1;
    const str = (v) => (typeof v === 'string' ? v : '');
    for (const c of raw.components) {
      if (!c || !LIB[c.type] || typeof c.uid !== 'string') continue;
      doc.components.push({
        uid: c.uid, type: c.type, ref: str(c.ref) || c.uid,
        x: Number(c.x) || 0, y: Number(c.y) || 0, rot: [0, 90, 180, 270].includes(c.rot) ? c.rot : 0,
        value: str(c.value), mpn: str(c.mpn), description: str(c.description),
      });
    }
    // Power symbols were once numbered "#PWR1", "#PWR2", which reads badly aloud.
    for (const c of doc.components) {
      const prefix = LIB[c.type].prefix;
      if (LIB[c.type].power && !(c.ref.startsWith(prefix) && /^\d+$/.test(c.ref.slice(prefix.length)))) c.ref = SE.nextRef(doc, prefix);
    }
    const valid = new Set();
    for (const c of doc.components) for (const p of LIB[c.type].pins) valid.add(SE.pinKey(c.uid, p.num));
    for (const w of raw.wires || []) if (w && valid.has(w.a) && valid.has(w.b) && w.a !== w.b) doc.wires.push({ id: str(w.id) || 'w' + doc.seq++, a: w.a, b: w.b });
    doc.noConnects = (raw.noConnects || []).filter((k) => valid.has(k));
    const uids = new Set(doc.components.map((c) => c.uid));
    for (const n of raw.notes || []) {
      if (!n || typeof n.text !== 'string') continue;
      doc.notes.push({ id: str(n.id) || 'n' + doc.seq++, kind: n.kind === 'box' ? 'box' : 'text', text: n.text, x: Number(n.x) || 0, y: Number(n.y) || 0, links: (n.links || []).filter((u) => uids.has(u)) });
    }
    for (const [k, v] of Object.entries(raw.netNames || {})) if (valid.has(k) && typeof v === 'string' && v.trim()) doc.netNames[k] = v.trim();
    // Make sure newly generated ids never collide with loaded ones.
    let maxSeq = doc.seq;
    for (const id of [...doc.components.map((c) => c.uid), ...doc.wires.map((w) => w.id), ...doc.notes.map((n) => n.id)]) {
      const m = /^[a-z](\d+)$/.exec(id);
      if (m) maxSeq = Math.max(maxSeq, Number(m[1]) + 1);
    }
    doc.seq = maxSeq;
    return doc;
  };

  /* ---------- lookups and labels ---------- */

  SE.pinKey = (uid, num) => uid + ':' + num;
  SE.splitPinKey = (key) => {
    const i = key.lastIndexOf(':');
    return { uid: key.slice(0, i), num: key.slice(i + 1) };
  };
  SE.getComp = (doc, uid) => doc.components.find((c) => c.uid === uid);
  SE.getDef = (comp) => LIB[comp.type];
  SE.getPinDef = (comp, num) => LIB[comp.type].pins.find((p) => p.num === num);
  SE.sortedPins = (comp) => LIB[comp.type].pins.slice().sort((a, b) => natural(a.num, b.num));

  /** The pin's name as stored ("~Q"); power symbols take their pin name from their value. */
  SE.pinName = (comp, pinDef) => (LIB[comp.type].power ? comp.value || pinDef.name : pinDef.name);
  /** A pin name as it should be read aloud: "~Q" becomes "Q bar". */
  SE.spoken = (name) => (name.startsWith('~') ? name.slice(1) + ' bar' : name);

  /** "U1 pin 6 (Q bar)", "R1 pin 1", or "Ground 2 (GND)" for a power symbol. */
  SE.pinLabel = function (doc, key) {
    const { uid, num } = SE.splitPinKey(key);
    const comp = SE.getComp(doc, uid);
    if (!comp) return key;
    const def = SE.getDef(comp);
    if (def.power) return `${comp.ref} (${comp.value || def.defaultValue})`;
    const name = SE.pinName(comp, SE.getPinDef(comp, num));
    return name === num ? `${comp.ref} pin ${num}` : `${comp.ref} pin ${num} (${SE.spoken(name)})`;
  };

  /** "R1, Resistor, 20k" plus the part number when there is one. */
  SE.compSummary = function (comp) {
    const def = SE.getDef(comp);
    if (def.power) return `${comp.ref}, power symbol, ${comp.value || def.defaultValue}`;
    const parts = [comp.ref, def.label];
    if (comp.value) parts.push(comp.value);
    if (comp.mpn) parts.push('part number ' + comp.mpn);
    return parts.join(', ');
  };

  SE.notesFor = (doc, uid) => doc.notes.filter((n) => n.links.includes(uid));

  SE.noteSummary = function (note, max) {
    const kind = note.kind === 'box' ? 'Text box' : 'Text';
    const t = note.text.replace(/\s+/g, ' ').trim();
    const limit = max || 80;
    return `${kind}: ${t.length > limit ? t.slice(0, limit - 1) + '…' : t || '(empty)'}`;
  };

  SE.nextRef = function (doc, prefix) {
    let max = 0;
    const re = new RegExp('^' + prefix.replace(/[^A-Za-z0-9]/g, '\\$&') + '(\\d+)$');
    for (const c of doc.components) {
      const m = re.exec(c.ref);
      if (m) max = Math.max(max, Number(m[1]));
    }
    return prefix + (max + 1);
  };

  /* ---------- geometry ---------- */

  /** Local symbol coordinates to world coordinates (rotate clockwise, then translate). */
  SE.xformVec = function (comp, x, y) {
    const px = x;
    const py = y;
    switch (((comp.rot % 360) + 360) % 360) {
      case 90: return [-py, px];
      case 180: return [-px, -py];
      case 270: return [py, -px];
      default: return [px, py];
    }
  };
  SE.xform = function (comp, x, y) {
    const v = SE.xformVec(comp, x, y);
    return [comp.x + v[0], comp.y + v[1]];
  };

  SE.pinEnd = (comp, pinDef) => SE.xform(comp, pinDef.x, pinDef.y);
  SE.pinDir = (comp, pinDef) => SE.xformVec(comp, ...SE.DIRS[pinDef.dir]);
  SE.pinEndByKey = function (doc, key) {
    const { uid, num } = SE.splitPinKey(key);
    const comp = SE.getComp(doc, uid);
    return SE.pinEnd(comp, SE.getPinDef(comp, num));
  };

  /** World-space bounding box { x, y, w, h } of a component's symbol. */
  SE.compBox = function (comp) {
    const [bx, by, bw, bh] = SE.getDef(comp).bbox;
    const pts = [SE.xform(comp, bx, by), SE.xform(comp, bx + bw, by + bh)];
    const x = Math.min(pts[0][0], pts[1][0]);
    const y = Math.min(pts[0][1], pts[1][1]);
    return { x, y, w: Math.abs(pts[0][0] - pts[1][0]), h: Math.abs(pts[0][1] - pts[1][1]) };
  };

  SE.NOTE_FONT = 10;
  SE.CHAR_W = 0.6; // monospace advance width as a fraction of the font size

  /** Split note text into lines no longer than maxChars, respecting explicit line breaks. */
  SE.wrapText = function (text, maxChars) {
    const out = [];
    for (const para of text.split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        if (!line) line = word;
        else if (line.length + 1 + word.length <= maxChars) line += ' ' + word;
        else { out.push(line); line = word; }
        while (line.length > maxChars) { out.push(line.slice(0, maxChars)); line = line.slice(maxChars); }
      }
      out.push(line);
    }
    return out;
  };

  /** Layout of a note: its lines and world-space box. The note's (x, y) is its top-left corner. */
  SE.noteLayout = function (note) {
    const fs = SE.NOTE_FONT;
    const lines = note.kind === 'box' ? SE.wrapText(note.text || ' ', 34) : [(note.text || ' ').replace(/\s+/g, ' ')];
    const longest = Math.max(1, ...lines.map((l) => l.length));
    const pad = note.kind === 'box' ? 6 : 0;
    return { lines, pad, lineH: fs * 1.3, x: note.x, y: note.y, w: longest * fs * SE.CHAR_W + pad * 2, h: lines.length * fs * 1.3 + pad * 2 };
  };

  /** Obstacles for wire routing: symbol bodies and pin ends. Compute once per render. */
  SE.routeContext = function (doc) {
    const boxes = doc.components.map(SE.compBox);
    const pins = [];
    for (const c of doc.components) for (const p of SE.getDef(c).pins) pins.push({ key: SE.pinKey(c.uid, p.num), pt: SE.pinEnd(c, p) });
    return { boxes, pins };
  };

  /** Remove repeated and collinear points from an axis-aligned polyline. */
  function simplify(pts) {
    const out = [];
    for (const p of pts) {
      const last = out[out.length - 1];
      if (last && last[0] === p[0] && last[1] === p[1]) continue;
      out.push(p);
      while (out.length >= 3) {
        const [a, b, c] = out.slice(-3);
        if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) out.splice(out.length - 2, 1);
        else break;
      }
    }
    return out;
  }

  /**
   * Route a connection as an axis-aligned polyline. A handful of candidate
   * shapes (straight, L, Z, and detours around the two symbols) are scored by
   * length and bends, with heavy penalties for running through a symbol body or
   * over another pin's end (which would look like a false connection).
   */
  SE.wirePoints = function (doc, wire, rc) {
    rc = rc || SE.routeContext(doc);
    const ka = SE.splitPinKey(wire.a);
    const kb = SE.splitPinKey(wire.b);
    const ca = SE.getComp(doc, ka.uid);
    const cb = SE.getComp(doc, kb.uid);
    const pa = SE.getPinDef(ca, ka.num);
    const pb = SE.getPinDef(cb, kb.num);
    const A = SE.pinEnd(ca, pa);
    const B = SE.pinEnd(cb, pb);
    if (A[0] === B[0] && A[1] === B[1]) return [A, B];
    const dA = SE.pinDir(ca, pa);
    const dB = SE.pinDir(cb, pb);
    const S = SE.GRID;
    const A1 = [A[0] + dA[0] * S, A[1] + dA[1] * S];
    const B1 = [B[0] + dB[0] * S, B[1] + dB[1] * S];

    const cands = [];
    if (A[0] === B[0] || A[1] === B[1]) cands.push([A, B]);
    cands.push([A, [B[0], A[1]], B], [A, [A[0], B[1]], B]);
    const mids = [[[B1[0], A1[1]]], [[A1[0], B1[1]]]];
    const mx = SE.snapTo((A1[0] + B1[0]) / 2);
    const my = SE.snapTo((A1[1] + B1[1]) / 2);
    mids.push([[mx, A1[1]], [mx, B1[1]]], [[A1[0], my], [B1[0], my]]);
    const ba = SE.compBox(ca);
    const bb = SE.compBox(cb);
    const top = Math.min(ba.y, bb.y) - 2 * S;
    const bottom = Math.max(ba.y + ba.h, bb.y + bb.h) + 2 * S;
    const left = Math.min(ba.x, bb.x) - 2 * S;
    const right = Math.max(ba.x + ba.w, bb.x + bb.w) + 2 * S;
    for (const y of [top, bottom].map(SE.snapTo)) mids.push([[A1[0], y], [B1[0], y]]);
    for (const x of [left, right].map(SE.snapTo)) mids.push([[x, A1[1]], [x, B1[1]]]);
    for (const m of mids) cands.push([A, A1, ...m, B1, B]);

    const segHitsBox = (p, q, b) => {
      // Strictly inside the box, so touching its edge (where pins end) is fine.
      const x0 = b.x + 1, x1 = b.x + b.w - 1, y0 = b.y + 1, y1 = b.y + b.h - 1;
      if (p[1] === q[1]) return p[1] > y0 && p[1] < y1 && Math.max(p[0], q[0]) > x0 && Math.min(p[0], q[0]) < x1;
      return p[0] > x0 && p[0] < x1 && Math.max(p[1], q[1]) > y0 && Math.min(p[1], q[1]) < y1;
    };
    const onSeg = (pt, p, q) =>
      (p[1] === q[1] && pt[1] === p[1] && pt[0] >= Math.min(p[0], q[0]) && pt[0] <= Math.max(p[0], q[0])) ||
      (p[0] === q[0] && pt[0] === p[0] && pt[1] >= Math.min(p[1], q[1]) && pt[1] <= Math.max(p[1], q[1]));

    let best = null;
    let bestCost = Infinity;
    for (const raw of cands) {
      const pts = simplify(raw);
      let cost = 8 * (pts.length - 2);
      for (let i = 0; i + 1 < pts.length; i++) {
        const p = pts[i];
        const q = pts[i + 1];
        cost += Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]);
        for (const b of rc.boxes) if (segHitsBox(p, q, b)) cost += 1000;
        for (const pin of rc.pins) if (pin.key !== wire.a && pin.key !== wire.b && onSeg(pin.pt, p, q)) cost += 400;
      }
      // Leaving a pin backwards (into its own symbol) reads badly even when it misses the body box.
      const back = (P, d, n) => (n[0] - P[0]) * d[0] + (n[1] - P[1]) * d[1] < 0;
      if (back(A, dA, pts[1])) cost += 200;
      if (back(B, dB, pts[pts.length - 2])) cost += 200;
      if (cost < bestCost) { bestCost = cost; best = pts; }
    }
    return best;
  };

  SE.snapTo = (v) => Math.round(v / SE.GRID) * SE.GRID;

  /* ---------- nets ---------- */

  /**
   * Group pins into nets. Pins are joined by connections, and power symbols
   * with the same value (for example every "GND") share one net.
   * A net's name comes from its power symbol or from the name the user typed
   * when creating it; names are never generated. A net with no name (only
   * possible in an imported file) has name '' and is shown as "unnamed net".
   */
  SE.computeNets = function (doc) {
    const parent = {};
    const find = (k) => {
      while (parent[k] !== k) { parent[k] = parent[parent[k]]; k = parent[k]; }
      return k;
    };
    const union = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };
    const powerName = {};
    const powerRoot = {};
    for (const c of doc.components) {
      const def = SE.getDef(c);
      for (const p of def.pins) parent[SE.pinKey(c.uid, p.num)] = SE.pinKey(c.uid, p.num);
      if (def.power) {
        const key = SE.pinKey(c.uid, def.pins[0].num);
        const name = (c.value || def.defaultValue).trim();
        powerName[key] = name;
        if (powerRoot[name]) union(powerRoot[name], key);
        else powerRoot[name] = key;
      }
    }
    for (const w of doc.wires) if (parent[w.a] && parent[w.b]) union(w.a, w.b);

    const groups = {};
    for (const k of Object.keys(parent)) (groups[find(k)] = groups[find(k)] || []).push(k);

    const sortKeys = (a, b) => {
      const A = SE.splitPinKey(a);
      const B = SE.splitPinKey(b);
      const ca = SE.getComp(doc, A.uid);
      const cb = SE.getComp(doc, B.uid);
      const pa = SE.getDef(ca).power ? 1 : 0;
      const pb = SE.getDef(cb).power ? 1 : 0;
      return pa - pb || natural(ca.ref, cb.ref) || natural(A.num, B.num);
    };

    const list = [];
    const pinNet = {};
    for (const root of Object.keys(groups)) {
      const members = groups[root].sort(sortKeys);
      const net = { id: members[0], members, wires: [], name: '', power: false, named: false };
      const power = members.map((k) => powerName[k]).filter(Boolean).sort(natural);
      const user = members.map((k) => doc.netNames[k]).filter(Boolean).sort(natural);
      if (power.length) { net.name = power[0]; net.power = true; }
      else if (user.length && members.length > 1) { net.name = user[0]; net.named = true; }
      list.push(net);
      for (const k of members) pinNet[k] = net;
    }
    for (const w of doc.wires) if (pinNet[w.a]) pinNet[w.a].wires.push(w);

    list.sort((a, b) => natural(a.name, b.name) || natural(a.id, b.id));
    return { list, pinNet };
  };

  /** How a net is referred to in text. */
  SE.netLabel = (net) => net.name || 'unnamed net';

  /**
   * Connected, non-power nets that still need a name from the user: unnamed
   * ones, and all but the largest of any group sharing a name (as happens when
   * deleting a connection splits a net in two).
   */
  SE.netsNeedingNames = function (nets) {
    const out = [];
    const byName = {};
    for (const n of nets.list) {
      if (n.members.length < 2 || n.power) continue;
      if (!n.name) out.push(n);
      else (byName[n.name] = byName[n.name] || []).push(n);
    }
    for (const group of Object.values(byName)) {
      group.sort((a, b) => b.members.length - a.members.length || natural(a.id, b.id));
      out.push(...group.slice(1));
    }
    return out;
  };

  /** True if a net is worth listing: it actually joins two or more pins. */
  SE.netIsConnected = (net) => net.members.length > 1;

  /* ---------- search ---------- */

  /**
   * Find components, pins, nets and notes whose text contains the query
   * (case-insensitive). Returns [{ ref, label }] where ref is a selection reference.
   */
  SE.search = function (doc, nets, query) {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    // Rank: exact match on any field, then prefix match, then substring match.
    let rank = 3;
    const hit = (...fields) => {
      rank = 3;
      for (const f of fields) {
        const s = f ? String(f).toLowerCase() : '';
        if (s === q) rank = Math.min(rank, 0);
        else if (s.startsWith(q)) rank = Math.min(rank, 1);
        else if (s.includes(q)) rank = Math.min(rank, 2);
      }
      return rank < 3;
    };
    const results = [];
    const add = (r) => results.push(Object.assign(r, { rank, order: results.length }));
    const comps = doc.components.slice().sort((a, b) => natural(a.ref, b.ref));
    for (const c of comps) {
      const def = SE.getDef(c);
      if (hit(c.ref, c.value, c.mpn, c.description, def.label)) {
        add({ ref: { kind: 'comp', uid: c.uid }, label: SE.compSummary(c) + (c.description ? ' — ' + c.description : '') });
      }
    }
    for (const c of comps) {
      if (SE.getDef(c).power) continue;
      for (const p of SE.sortedPins(c)) {
        const name = SE.pinName(c, p);
        if (hit(`${c.ref} pin ${p.num}`, `${c.ref}.${p.num}`, name, SE.spoken(name), name.replace('~', ''))) {
          const key = SE.pinKey(c.uid, p.num);
          add({ ref: { kind: 'pin', key }, label: `Pin ${SE.pinLabel(doc, key)}, ${nets.pinNet[key].members.length > 1 ? 'net ' + SE.netLabel(nets.pinNet[key]) : 'not connected'}` });
        }
      }
    }
    for (const net of nets.list) {
      if (SE.netIsConnected(net) && hit(net.name)) {
        add({ ref: { kind: 'net', key: net.id }, label: `Net ${net.name}, ${net.members.length} pins` });
      }
    }
    for (const n of doc.notes) if (hit(n.text)) add({ ref: { kind: 'note', id: n.id }, label: SE.noteSummary(n) });
    return results.sort((a, b) => a.rank - b.rank || a.order - b.order).map(({ ref, label }) => ({ ref, label }));
  };
})();
