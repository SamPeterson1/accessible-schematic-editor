/*
 * Application state, commands, input handling and start-up.
 */
(function () {
  'use strict';
  const SE = window.SE;
  const LIB = SE.LIBRARY;
  const $ = (s) => document.querySelector(s);
  const STORAGE_KEY = location.hash === '#selftest' ? 'accessible-schematic-editor/selftest' : 'accessible-schematic-editor/project';

  const app = (SE.app = {
    doc: SE.emptyDoc(),
    nets: { list: [], pinNet: {} },
    savedJSON: '',
    dirty: false,
    undoStack: [],
    redoStack: [],
    selection: [],
    found: [],
    tool: 'select', // select | wire | noconnect | place
    placing: null, // library type while tool === 'place'
    wireStart: null, // pin key while drawing a wire with the mouse
    cursor: null, // world coordinates of the mouse
    boxSel: null,
    view: { tx: 0, ty: 0, s: 1.5 },
  });
  let tree;

  /* ---------- references, labels and descriptions ---------- */

  app.exists = function (ref) {
    const d = app.doc;
    switch (ref.kind) {
      case 'comp': return !!SE.getComp(d, ref.uid);
      case 'pin':
      case 'net': return !!app.nets.pinNet[ref.key];
      case 'wire': return d.wires.some((w) => w.id === ref.id);
      case 'note': return d.notes.some((n) => n.id === ref.id);
      default: return false;
    }
  };

  app.refLabel = function (ref) {
    const d = app.doc;
    switch (ref.kind) {
      case 'comp': return SE.compSummary(SE.getComp(d, ref.uid));
      case 'pin': return SE.pinLabel(d, ref.key);
      case 'wire': {
        const w = d.wires.find((x) => x.id === ref.id);
        return `connection from ${SE.pinLabel(d, w.a)} to ${SE.pinLabel(d, w.b)}`;
      }
      case 'net': return 'net ' + SE.netLabel(app.nets.pinNet[ref.key]);
      case 'note': return SE.noteSummary(d.notes.find((n) => n.id === ref.id));
      default: return '';
    }
  };

  app.describeSelection = function () {
    const s = app.selection;
    const d = app.doc;
    if (!s.length) return 'Selection cleared.';
    if (s.length > 1) return `${s.length} items selected: ${s.slice(0, 6).map(app.refLabel).join('; ')}${s.length > 6 ? '; and more' : ''}.`;
    const r = s[0];
    if (r.kind === 'comp') {
      const c = SE.getComp(d, r.uid);
      const notes = SE.notesFor(d, c.uid);
      let msg = 'Selected ' + SE.compSummary(c) + '.';
      if (c.description) msg += ' ' + c.description + '.';
      if (notes.length) msg += ` ${notes.length} ${notes.length === 1 ? 'note' : 'notes'} attached, press N to read.`;
      return msg;
    }
    if (r.kind === 'pin') {
      const net = app.nets.pinNet[r.key];
      const others = net.members.filter((m) => m !== r.key);
      const status = others.length
        ? `Net ${SE.netLabel(net)}, connected to ${others.map((o) => SE.pinLabel(d, o)).join(', ')}.`
        : d.noConnects.includes(r.key) ? 'Marked no-connect.' : 'Not connected.';
      return `Selected ${SE.pinLabel(d, r.key)}. ${status}`;
    }
    if (r.kind === 'net') {
      const net = app.nets.pinNet[r.key];
      return `Selected net ${SE.netLabel(net)}, ${net.members.length} pins: ${net.members.map((m) => SE.pinLabel(d, m)).join(', ')}.`;
    }
    return 'Selected ' + app.refLabel(r) + '.';
  };

  /* ---------- document changes and undo ---------- */

  /** Rebuild everything derived from the document and redraw. */
  app.refresh = function (opts = {}) {
    app.nets = SE.computeNets(app.doc);
    app.selection = app.selection.filter(app.exists);
    if (app.wireStart && !app.nets.pinNet[app.wireStart]) app.wireStart = null;
    SE.ui.refreshFind();
    app.found = app.found.filter(app.exists);
    SE.renderCanvas();
    tree.setNodes(SE.buildTreeNodes(app.doc, app.nets));
    tree.setSelection(new Set(app.selection.map(SE.refId)), false);
    if (!opts.keepProps) SE.ui.renderProps();
    updateChrome();
  };

  const netSig = (n) => n.members.join('|');

  /**
   * Apply one undoable change. Returns false if nothing actually changed.
   * If the change leaves a new net without a name of its own (for example a
   * deletion that splits a net in two), the user is asked to name it; cancelling
   * that reverts the change.
   */
  app.change = function (label, mutate, opts = {}) {
    const before = JSON.stringify(app.doc);
    const alreadyPending = new Set(SE.netsNeedingNames(app.nets).map(netSig));
    mutate(app.doc);
    if (JSON.stringify(app.doc) === before) return false;
    // Live typing in one field (one visit to it) is a single undo step.
    const top = app.undoStack[app.undoStack.length - 1];
    if (opts.coalesce && top && top.coalesce === opts.coalesce) app.redoStack = [];
    else pushUndo(before, label, opts.coalesce);
    app.refresh(opts);
    const fresh = SE.netsNeedingNames(app.nets).map(netSig).filter((s) => !alreadyPending.has(s));
    if (fresh.length) nameNewNets(label, fresh);
    return true;
  };

  /** Why a net name is not allowed, or null. Nets in `except` may already have the name. */
  app.netNameError = function (name, except = []) {
    name = name.trim();
    if (!name) return 'Every net needs a name.';
    const clash = app.nets.list.find((n) => n.name === name && (n.power || n.members.length > 1) && !except.includes(n));
    return clash ? `${name} is already the name of another net.` : null;
  };

  /** Ask the user to name each net in sigs in turn; cancelling undoes the change that created them. */
  function nameNewNets(label, sigs) {
    const next = () => {
      const net = SE.netsNeedingNames(app.nets).find((n) => sigs.includes(netSig(n)));
      if (!net) return;
      SE.ui.openNameDialog({
        title: 'Name the new net',
        okLabel: 'Name net',
        validate: (v) => app.netNameError(v),
        onOk: (name) => {
          for (const m of net.members) app.doc.netNames[m] = name;
          app.refresh();
          SE.announce(`Named the new net ${name}.`);
          next();
        },
        onCancel: () => app.revert(`Cancelled ${label}.`),
      });
    };
    next();
  }

  /** Throw away the most recent change entirely (it can't be redone). */
  app.revert = function (msg) {
    const e = app.undoStack.pop();
    if (!e) return;
    app.doc = JSON.parse(e.json);
    app.refresh();
    SE.announce(msg);
  };

  function pushUndo(json, label, coalesce) {
    app.undoStack.push({ json, label, coalesce });
    if (app.undoStack.length > 200) app.undoStack.shift();
    app.redoStack = [];
  }

  app.undo = function () {
    const e = app.undoStack.pop();
    if (!e) return SE.announce('Nothing to undo.');
    app.redoStack.push({ json: JSON.stringify(app.doc), label: e.label });
    app.doc = JSON.parse(e.json);
    app.refresh();
    SE.announce(`Undid ${e.label}.`);
  };

  app.redo = function () {
    const e = app.redoStack.pop();
    if (!e) return SE.announce('Nothing to redo.');
    app.undoStack.push({ json: JSON.stringify(app.doc), label: e.label });
    app.doc = JSON.parse(e.json);
    app.refresh();
    SE.announce(`Redid ${e.label}.`);
  };

  /** Window title, unsaved-changes badge and undo/redo button state. */
  function updateChrome() {
    app.dirty = JSON.stringify(app.doc) !== app.savedJSON;
    const name = app.doc.name.trim() || 'Untitled project';
    // Spelled out rather than an asterisk so screen readers announce it clearly.
    document.title = `${name}${app.dirty ? ' (Unsaved changes)' : ''} – Schematic Editor`;
    $('#dirtyFlag').hidden = !app.dirty;
    const pn = $('#projectName');
    if (document.activeElement !== pn) pn.value = app.doc.name;
    const u = app.undoStack[app.undoStack.length - 1];
    const r = app.redoStack[app.redoStack.length - 1];
    const undoBtn = $('[data-cmd="undo"]');
    const redoBtn = $('[data-cmd="redo"]');
    undoBtn.setAttribute('aria-disabled', String(!u));
    redoBtn.setAttribute('aria-disabled', String(!r));
    undoBtn.title = u ? `Undo ${u.label}` : 'Nothing to undo';
    redoBtn.title = r ? `Redo ${r.label}` : 'Nothing to redo';
  }

  /* ---------- selection ---------- */

  /**
   * Replace the selection. source 'tree' means the Navigator already has focus
   * on the item (the screen reader reads it), so no extra announcement is made.
   */
  app.select = function (refs, opts = {}) {
    const seen = new Set();
    app.selection = refs.filter((r) => app.exists(r) && !seen.has(SE.refId(r)) && seen.add(SE.refId(r)));
    SE.renderCanvas();
    tree.setSelection(new Set(app.selection.map(SE.refId)), opts.source !== 'tree');
    SE.ui.renderProps();
    if (opts.announce !== false && opts.source !== 'tree') SE.announce(app.describeSelection());
  };

  app.toggleSelect = function (ref, source) {
    const id = SE.refId(ref);
    const next = app.selection.some((r) => SE.refId(r) === id) ? app.selection.filter((r) => SE.refId(r) !== id) : [...app.selection, ref];
    app.select(next, { source, announce: false });
    if (source === 'tree') SE.announce(`${next.length} ${next.length === 1 ? 'item' : 'items'} selected.`);
    else SE.announce(app.describeSelection());
  };

  const isSelected = (ref) => app.selection.some((r) => SE.refId(r) === SE.refId(ref));
  const selOf = (kind) => app.selection.filter((r) => r.kind === kind);
  const selComps = () => selOf('comp').map((r) => SE.getComp(app.doc, r.uid)).filter(Boolean);

  /* ---------- view ---------- */

  const viewSize = () => {
    const svg = $('#canvasSvg');
    return [svg.clientWidth || 800, svg.clientHeight || 600];
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  app.zoomAt = function (factor, sx, sy) {
    const v = app.view;
    const ns = clamp(v.s * factor, 0.2, 6);
    const wx = (sx - v.tx) / v.s;
    const wy = (sy - v.ty) / v.s;
    v.s = ns;
    v.tx = sx - wx * ns;
    v.ty = sy - wy * ns;
    SE.renderCanvas();
  };

  app.panBy = function (dx, dy) {
    app.view.tx += dx;
    app.view.ty += dy;
    SE.renderCanvas();
  };

  function unionBox(boxes) {
    boxes = boxes.filter(Boolean);
    if (!boxes.length) return null;
    const x0 = Math.min(...boxes.map((b) => b.x));
    const y0 = Math.min(...boxes.map((b) => b.y));
    const x1 = Math.max(...boxes.map((b) => b.x + b.w));
    const y1 = Math.max(...boxes.map((b) => b.y + b.h));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  const pointBox = (p) => ({ x: p[0] - 10, y: p[1] - 10, w: 20, h: 20 });

  app.refsBox = function (refs) {
    const d = app.doc;
    const boxes = [];
    const rc = SE.routeContext(d);
    const wireBox = (w) => unionBox(SE.wirePoints(d, w, rc).map(pointBox));
    for (const r of refs) {
      if (!app.exists(r)) continue;
      if (r.kind === 'comp') boxes.push(SE.compBox(SE.getComp(d, r.uid)));
      if (r.kind === 'pin') boxes.push(pointBox(SE.pinEndByKey(d, r.key)));
      if (r.kind === 'wire') boxes.push(wireBox(d.wires.find((w) => w.id === r.id)));
      if (r.kind === 'note') boxes.push(SE.noteLayout(d.notes.find((n) => n.id === r.id)));
      if (r.kind === 'net') {
        const net = app.nets.pinNet[r.key];
        for (const m of net.members) boxes.push(pointBox(SE.pinEndByKey(d, m)));
        for (const w of net.wires) boxes.push(wireBox(w));
      }
    }
    return unionBox(boxes);
  };

  app.zoomToBox = function (b, maxScale) {
    const [W, H] = viewSize();
    const pad = 40;
    const v = app.view;
    v.s = clamp(Math.min((W - 2 * pad) / Math.max(b.w, 1), (H - 2 * pad) / Math.max(b.h, 1)), 0.2, maxScale || 3);
    v.tx = W / 2 - (b.x + b.w / 2) * v.s;
    v.ty = H / 2 - (b.y + b.h / 2) * v.s;
    SE.renderCanvas();
  };

  /** Bring items into view: centre on them, zooming out only if they don't fit. */
  app.revealRefs = function (refs) {
    const b = app.refsBox(refs);
    if (!b) return;
    const [W, H] = viewSize();
    const v = app.view;
    if (b.w * v.s > W - 60 || b.h * v.s > H - 60) return app.zoomToBox(b, v.s);
    v.tx = W / 2 - (b.x + b.w / 2) * v.s;
    v.ty = H / 2 - (b.y + b.h / 2) * v.s;
    SE.renderCanvas();
  };

  /** Pan only if the box is not already fully visible. */
  function ensureVisible(b) {
    const [W, H] = viewSize();
    const v = app.view;
    const sx = b.x * v.s + v.tx;
    const sy = b.y * v.s + v.ty;
    if (sx < 10 || sy < 10 || sx + b.w * v.s > W - 10 || sy + b.h * v.s > H - 10) {
      v.tx = W / 2 - (b.x + b.w / 2) * v.s;
      v.ty = H / 2 - (b.y + b.h / 2) * v.s;
      SE.renderCanvas();
    }
  }

  function viewCenterWorld() {
    const [W, H] = viewSize();
    return [(W / 2 - app.view.tx) / app.view.s, (H / 2 - app.view.ty) / app.view.s];
  }

  /** Keyboard zoom centres on the selection (when it is on screen) instead of the mouse. */
  function keyboardZoom(factor) {
    const [W, H] = viewSize();
    const b = app.refsBox(app.selection);
    if (b) {
      const v = app.view;
      let sx = (b.x + b.w / 2) * v.s + v.tx;
      let sy = (b.y + b.h / 2) * v.s + v.ty;
      if (sx < 0 || sy < 0 || sx > W || sy > H) {
        v.tx += W / 2 - sx;
        v.ty += H / 2 - sy;
        sx = W / 2;
        sy = H / 2;
      }
      app.zoomAt(factor, sx, sy);
    } else {
      app.zoomAt(factor, W / 2, H / 2);
    }
    SE.announce(`Zoom ${Math.round(app.view.s * 100)}%${b ? ', centred on the selection' : ''}.`);
  }

  /* ---------- placement ---------- */

  /**
   * Find a free spot for a new part, scanning the drawing in reading order and
   * avoiding symbols, notes and wires. Used when placement is skipped.
   */
  app.freeSpot = function (def) {
    const d = app.doc;
    const rc = SE.routeContext(d);
    const obstacles = rc.boxes.concat(d.notes.map(SE.noteLayout));
    const segs = [];
    for (const w of d.wires) {
      const pts = SE.wirePoints(d, w, rc);
      for (let i = 0; i + 1 < pts.length; i++) segs.push([pts[i], pts[i + 1]]);
    }
    if (!obstacles.length) return viewCenterWorld().map(SE.snapTo);
    const all = unionBox(obstacles);
    const [bx, by, bw, bh] = def.bbox;
    const m = 20;
    const free = (ox, oy) => {
      const b = { x: ox + bx - m, y: oy + by - m, w: bw + 2 * m, h: bh + 2 * m };
      const overlaps = (o) => o.x < b.x + b.w && o.x + o.w > b.x && o.y < b.y + b.h && o.y + o.h > b.y;
      if (obstacles.some(overlaps)) return false;
      return !segs.some(([p, q]) => overlaps({ x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(p[0] - q[0]), h: Math.abs(p[1] - q[1]) }));
    };
    const step = 20;
    for (let y = all.y - by; y < all.y + all.h + 400; y += step) {
      for (let x = all.x - bx; x < all.x + all.w + 200; x += step) {
        const ox = SE.snapTo(x);
        const oy = SE.snapTo(y);
        if (free(ox, oy)) return [ox, oy];
      }
    }
    return [SE.snapTo(all.x - bx), SE.snapTo(all.y + all.h + 60 - by)];
  };

  app.addComponent = function (type, at) {
    const def = LIB[type];
    const pos = at || app.freeSpot(def);
    let uid;
    app.change(`add ${def.label}`, (d) => {
      uid = 'c' + d.seq++;
      d.components.push({ uid, type, ref: SE.nextRef(d, def.prefix), x: pos[0], y: pos[1], rot: 0, value: def.defaultValue, mpn: '', description: '' });
    });
    const c = SE.getComp(app.doc, uid);
    app.select([{ kind: 'comp', uid }], { announce: false });
    ensureVisible(SE.compBox(c));
    SE.announce(`Added ${SE.compSummary(c)}${at ? '' : ', placed automatically'}.`);
  };

  app.setTool = function (tool, placing, opts = {}) {
    app.tool = tool;
    app.placing = tool === 'place' ? placing : null;
    app.wireStart = null;
    for (const b of document.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
    const msgs = {
      select: 'Select tool.',
      wire: 'Wire tool.',
      noconnect: 'No-connect tool.',
      place: `Placing ${placing ? LIB[placing].label : ''}.`,
    };
    if (!opts.silent) SE.announce(msgs[tool]);
    SE.renderCanvas();
  };

  /* ---------- editing operations ---------- */

  app.connectPins = function (a, b) {
    const d = app.doc;
    if (a === b) return;
    const la = SE.pinLabel(d, a);
    const lb = SE.pinLabel(d, b);
    const na = app.nets.pinNet[a];
    const nb = app.nets.pinNet[b];
    if (na === nb) return SE.announce(`${la} and ${lb} are already connected, on net ${SE.netLabel(na)}.`);

    const connect = (name) => {
      const cleared = [a, b].filter((k) => d.noConnects.includes(k));
      const members = na.members.concat(nb.members);
      app.change(`connect ${la} to ${lb}`, (doc) => {
        doc.wires.push({ id: 'w' + doc.seq++, a, b });
        doc.noConnects = doc.noConnects.filter((k) => k !== a && k !== b);
        if (name) for (const m of members) doc.netNames[m] = name;
      });
      const net = app.nets.pinNet[a];
      let msg = `Connected ${la} to ${lb}. Net ${SE.netLabel(net)} now has ${net.members.length} pins.`;
      if (cleared.length) msg += ` Removed the no-connect mark from ${cleared.map((k) => SE.pinLabel(app.doc, k)).join(' and ')}.`;
      SE.announce(msg);
    };

    // Power symbols name their net; joining an existing net keeps its name.
    // Only a brand-new net (or two nets being merged) needs the user to choose a name.
    const live = (n) => n.power || n.members.length > 1;
    if (na.power || nb.power) return connect(null);
    if (live(na) !== live(nb)) return connect((live(na) ? na : nb).name || null);
    const merging = live(na) && live(nb);
    SE.ui.openNameDialog({
      title: merging ? 'Name the merged net' : 'Name the new net',
      value: merging ? na.name || nb.name : '',
      okLabel: 'Connect',
      validate: (v) => app.netNameError(v, [na, nb]),
      onOk: connect,
      onCancel: () => SE.announce('Connection cancelled.'),
    });
  };

  app.toggleNoConnect = function (pins) {
    const msgs = [];
    const toggle = [];
    for (const k of pins) {
      if (app.nets.pinNet[k].members.length > 1) msgs.push(`${SE.pinLabel(app.doc, k)} is connected; disconnect it before marking it no-connect.`);
      else toggle.push(k);
    }
    if (toggle.length) {
      app.change('toggle no-connect', (d) => {
        for (const k of toggle) {
          const i = d.noConnects.indexOf(k);
          if (i >= 0) d.noConnects.splice(i, 1);
          else d.noConnects.push(k);
        }
      });
      msgs.unshift(...toggle.map((k) => `${SE.pinLabel(app.doc, k)} ${app.doc.noConnects.includes(k) ? 'marked no-connect' : 'no longer marked no-connect'}.`));
    }
    SE.announce(msgs.join(' '));
  };

  /** Where a new note goes: to the right of the components it describes, or the middle of the view. */
  function notePosition(comps, kind, text) {
    const d = app.doc;
    const b = unionBox(comps.map(SE.compBox));
    let [x, y] = b ? [b.x + b.w + 30, b.y] : viewCenterWorld();
    x = SE.snapTo(x);
    y = SE.snapTo(y);
    const others = d.components.map(SE.compBox).concat(d.notes.map(SE.noteLayout));
    for (let i = 0; i < 40; i++) {
      const L = SE.noteLayout({ kind, text, x, y });
      if (!others.some((o) => o.x < L.x + L.w && o.x + o.w > L.x && o.y < L.y + L.h && o.y + o.h > L.y)) break;
      y += 20;
    }
    return [x, y];
  }

  /* ---------- commands (toolbar buttons and shortcuts) ---------- */

  const cmd = (SE.cmd = {});

  cmd.add = () => SE.ui.openPicker({
    title: 'Add component',
    filter: false,
    items: SE.LIBRARY_ORDER.map((t) => {
      const def = LIB[t];
      return {
        id: t,
        label: def.label,
        detail: `${def.power ? 'Power symbol' : 'References ' + def.prefix + '1, ' + def.prefix + '2, …'}, default value ${def.defaultValue}, ${def.pins.length} ${def.pins.length === 1 ? 'pin' : 'pins'}`,
      };
    }),
    primary: 'Add (auto-place)',
    secondary: 'Place with mouse',
    preview: (it) => SE.renderPreview(it.id),
    onChoose: (it, which) => (which === 'secondary' ? app.setTool('place', it.id) : app.addComponent(it.id)),
  });

  cmd.connect = function () {
    const d = app.doc;
    const pins = selOf('pin').map((r) => r.key);
    if (pins.length === 2 && app.selection.length === 2) return app.connectPins(pins[0], pins[1]);
    if (pins.length !== 1 || app.selection.length !== 1) {
      const comps = selComps();
      return SE.announce(comps.length === 1 && !LIB[comps[0].type].power
        ? `Select one of ${comps[0].ref}'s pins first.`
        : 'Select a pin first.');
    }
    const from = pins[0];
    const net = app.nets.pinNet[from];
    const items = [];
    const comps = d.components.slice().sort((a, b) => SE.natural(a.ref, b.ref));
    for (const c of comps) {
      const def = SE.getDef(c);
      for (const p of SE.sortedPins(c)) {
        const k = SE.pinKey(c.uid, p.num);
        if (net.members.includes(k)) continue;
        const theirNet = app.nets.pinNet[k];
        items.push({
          id: k,
          label: SE.pinLabel(d, k),
          detail: [def.power ? null : def.label + (c.value ? ' ' + c.value : ''),
            theirNet.members.length > 1 ? 'net ' + theirNet.name : 'not connected',
            d.noConnects.includes(k) ? 'marked no-connect' : null].filter(Boolean).join(', '),
          keywords: `${c.description} ${theirNet.name}`,
        });
      }
    }
    if (!items.length) return SE.announce('There are no other pins to connect to.');
    SE.ui.openPicker({
      title: `Connect ${SE.pinLabel(d, from)} to…`,
      inputLabel: 'Filter pins',
      items,
      primary: 'Connect',
      onChoose: (it) => app.connectPins(from, it.id),
    });
  };

  cmd.noConnect = function () {
    const pins = selOf('pin').map((r) => r.key);
    if (!pins.length) {
      if (selComps().length) return SE.announce('Select a pin first.');
      return app.setTool(app.tool === 'noconnect' ? 'select' : 'noconnect');
    }
    app.toggleNoConnect(pins);
  };

  cmd.delete = function () {
    const s = app.selection.slice();
    if (!s.length) return SE.announce('Nothing selected to delete.');
    const labels = s.map(app.refLabel);
    const nets = app.nets;
    const pinOnly = s.every((r) => r.kind === 'pin');
    let orphanCount = 0;
    const ok = app.change(pinOnly ? 'disconnect ' + labels.join(', ') : s.length === 1 ? 'delete ' + labels[0] : `delete ${s.length} items`, (d) => {
      const uids = new Set();
      const pins = new Set();
      const wires = new Set();
      const notes = new Set();
      for (const r of s) {
        if (r.kind === 'comp') uids.add(r.uid);
        if (r.kind === 'pin') pins.add(r.key);
        if (r.kind === 'wire') wires.add(r.id);
        if (r.kind === 'net') for (const w of nets.pinNet[r.key].wires) wires.add(w.id);
        if (r.kind === 'note') notes.add(r.id);
      }
      const gone = (k) => uids.has(SE.splitPinKey(k).uid);
      d.wires = d.wires.filter((w) => !wires.has(w.id) && !gone(w.a) && !gone(w.b) && !pins.has(w.a) && !pins.has(w.b));
      d.components = d.components.filter((c) => !uids.has(c.uid));
      d.noConnects = d.noConnects.filter((k) => !gone(k));
      for (const k of Object.keys(d.netNames)) if (gone(k)) delete d.netNames[k];
      // A note belongs to components: drop notes whose last linked component is deleted.
      const orphaned = (n) => n.links.length > 0 && n.links.every((u) => uids.has(u));
      orphanCount = d.notes.filter((n) => !notes.has(n.id) && orphaned(n)).length;
      d.notes = d.notes.filter((n) => !notes.has(n.id) && !orphaned(n));
      for (const n of d.notes) n.links = n.links.filter((u) => !uids.has(u));
    });
    if (!ok) return SE.announce(pinOnly ? `${labels.join(', ')} has no connections to remove.` : 'Nothing was deleted.');
    if (pinOnly) SE.announce(`Disconnected ${labels.join(', ')}.`);
    else {
      app.select([], { announce: false });
      const extra = orphanCount ? ` Also deleted ${orphanCount} attached ${orphanCount === 1 ? 'note' : 'notes'}.` : '';
      SE.announce(`Deleted ${labels.join('; ')}.${extra}`);
    }
  };

  function transformSel(label, fn) {
    const comps = selComps();
    if (!comps.length) return SE.announce(`Select a component to ${label}.`);
    const uids = comps.map((c) => c.uid);
    app.change(label, (d) => uids.forEach((u) => fn(SE.getComp(d, u))));
    SE.announce(uids.map((u) => {
      const c = SE.getComp(app.doc, u);
      return `${c.ref} rotated ${c.rot} degrees`;
    }).join('; ') + '.');
  }
  cmd.rotate = () => transformSel('rotate', (c) => { c.rot = (c.rot + 90) % 360; });

  function addNote(kind) {
    const uids = new Set(selComps().map((c) => c.uid));
    for (const r of selOf('pin')) uids.add(SE.splitPinKey(r.key).uid);
    const comps = [...uids].map((u) => SE.getComp(app.doc, u));
    if (!comps.length) return SE.announce('Select a component first.');
    const refs = comps.map((c) => c.ref);
    SE.ui.openNoteDialog(kind, refs, (text) => {
      if (!text.trim()) return SE.announce('Note not added because it was empty.');
      const [x, y] = notePosition(comps, kind, text);
      let id;
      app.change(kind === 'box' ? 'add text box' : 'add text note', (d) => {
        id = 'n' + d.seq++;
        d.notes.push({ id, kind, text, x, y, links: comps.map((c) => c.uid) });
      });
      app.select([{ kind: 'note', id }], { announce: false });
      ensureVisible(SE.noteLayout(app.doc.notes.find((n) => n.id === id)));
      SE.announce(`Added ${kind === 'box' ? 'text box' : 'text note'} linked to ${refs.join(', ')}.`);
    });
  }
  cmd.text = () => addNote('text');
  cmd.textBox = () => addNote('box');

  cmd.readNotes = function () {
    const d = app.doc;
    const notes = [];
    const add = (n) => { if (n && !notes.includes(n)) notes.push(n); };
    for (const r of app.selection) {
      if (r.kind === 'comp') SE.notesFor(d, r.uid).forEach(add);
      if (r.kind === 'pin') SE.notesFor(d, SE.splitPinKey(r.key).uid).forEach(add);
      if (r.kind === 'note') add(d.notes.find((n) => n.id === r.id));
    }
    if (!app.selection.length) return SE.announce('Nothing selected.');
    if (!notes.length) return SE.announce('No notes are attached to the selection.');
    SE.announce(notes.map((n, i) => `Note ${i + 1} of ${notes.length}: ${n.text}`).join(' '));
  };

  cmd.edit = function () {
    const f = $('#props').querySelector('input, textarea');
    if (f) f.focus();
    else SE.announce(app.selection.length ? 'The selection has no editable properties.' : 'Nothing selected to edit.');
  };

  cmd.find = () => SE.ui.openFind();
  cmd.help = () => SE.ui.openHelp();
  cmd.zoomIn = () => keyboardZoom(1.25);
  cmd.zoomOut = () => keyboardZoom(1 / 1.25);
  cmd.zoomFit = function () {
    const d = app.doc;
    const b = unionBox(d.components.map(SE.compBox).concat(d.notes.map(SE.noteLayout)));
    if (!b) {
      const [W, H] = viewSize();
      app.view = { tx: W / 2, ty: H / 2, s: 1.5 };
      SE.renderCanvas();
    } else {
      app.zoomToBox(b, 3);
    }
    SE.announce(`Zoomed to fit everything, ${Math.round(app.view.s * 100)}%.`);
  };
  cmd.zoomSel = function () {
    const b = app.refsBox(app.selection);
    if (!b) return SE.announce('Nothing selected to zoom to.');
    app.zoomToBox(b, 3);
    SE.announce(`Zoomed to the selection, ${Math.round(app.view.s * 100)}%.`);
  };

  cmd.escape = function () {
    if (app.tool === 'wire' && app.wireStart) {
      app.wireStart = null;
      SE.renderCanvas();
      return SE.announce('Wire cancelled.');
    }
    if (app.tool !== 'select') return app.setTool('select');
    if (SE.ui.findOpen()) return SE.ui.closeFind();
    if (app.selection.length) app.select([]);
  };

  cmd.undo = () => app.undo();
  cmd.redo = () => app.redo();

  /* ---------- saving and loading ---------- */

  app.load = function (doc, saved) {
    app.doc = doc;
    app.nets = SE.computeNets(doc);
    app.undoStack = [];
    app.redoStack = [];
    app.selection = [];
    app.found = [];
    if (saved) app.savedJSON = JSON.stringify(doc);
    app.setTool('select', null, { silent: true });
    app.refresh();
    cmd.zoomFit();
  };

  cmd.save = function () {
    SE.ui.flushEdits();
    const name = app.doc.name.trim() || 'Untitled project';
    try {
      const json = JSON.stringify(app.doc);
      localStorage.setItem(STORAGE_KEY, json);
      app.savedJSON = json;
      updateChrome();
      SE.announce(`Saved “${name}” in this browser.`);
    } catch (e) {
      SE.announce(`Could not save in this browser (${e.message}). Use Export file instead.`);
    }
  };

  cmd.export = function () {
    SE.ui.flushEdits();
    const name = (app.doc.name.trim() || 'schematic').replace(/[^\w.-]+/g, '_');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(app.doc, null, 2)], { type: 'application/json' }));
    a.download = name + '.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    SE.announce(`Exported ${a.download}.`);
  };

  cmd.import = function () {
    if (app.dirty && !confirm('Open a file? Unsaved changes to this project will be lost.')) return;
    $('#importInput').click();
  };

  cmd.new = function () {
    if (app.dirty && !confirm('Start a new project? Unsaved changes to this project will be lost.')) return;
    app.load(SE.emptyDoc(), false);
    SE.announce('New empty project.');
  };

  /* ---------- keyboard ---------- */

  /**
   * Panels: the toolbar across the top, then Project Navigator | canvas | Properties.
   *   Alt+Left / Alt+Right  move along the row (wrapping round),
   *   Alt+Up                goes to the toolbar, Alt+Down comes back down.
   * They work in text fields too, except on a Mac, where Option+arrows move the text
   * cursor by word. Alt+Left/Right are always swallowed so the browser never goes Back.
   * Tab stays inside the focused panel. A panel is re-entered where focus last was in it;
   * otherwise at the Navigator's current item, the canvas itself, the first text box (or
   * button) in Properties, or the first toolbar button. Properties is skipped when
   * nothing is selected, as it then has nothing to focus.
   */
  const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), [tabindex]';
  const tabbables = (scope) => [scope, ...scope.querySelectorAll(TABBABLE)]
    .filter((el) => el.matches(TABBABLE) && el.tabIndex >= 0 && el.getClientRects().length);
  const PANELS = {
    toolbar: { sel: '.topbar', enter: () => { $('.toolbar button').focus(); return true; } },
    nav: { sel: '.sidebar.left', enter: () => { tree.focusEl(); return true; } },
    canvas: { sel: '#canvasWrap', enter: () => { $('#canvasWrap').focus(); return true; } },
    props: { sel: '.sidebar.right', enter: () => SE.ui.focusProps() },
  };
  const ROW = ['nav', 'canvas', 'props'];
  const lastFocus = {};
  let lastBelow = 'canvas';
  const panelOf = (el) => (el && el.closest ? Object.keys(PANELS).find((k) => el.closest(PANELS[k].sel)) : undefined);
  document.addEventListener('focusin', (e) => {
    const p = panelOf(e.target);
    if (!p) return;
    lastFocus[p] = e.target;
    if (p !== 'toolbar') lastBelow = p;
  });

  function focusPanel(name) {
    const r = lastFocus[name];
    const root = $(PANELS[name].sel);
    // Tree items come and go; the tree itself remembers its current item.
    if (r && r.isConnected && root.contains(r) && !r.closest('#tree') && tabbables(root).includes(r)) {
      r.focus();
      return true;
    }
    return PANELS[name].enter();
  }

  /** Step through `order` from the current panel, skipping panels with nothing to focus. */
  function stepPanel(order, dir) {
    const i = order.indexOf(panelOf(document.activeElement));
    let next = i < 0 ? (dir > 0 ? 0 : order.length - 1) : i + dir;
    for (let n = 0; n < order.length; n++, next += dir) {
      if (focusPanel(order[(next + order.length) % order.length])) return;
    }
  }

  /** dir: 'left', 'right', 'up' or 'down'. */
  app.movePanel = function (dir) {
    const cur = panelOf(document.activeElement);
    if (dir === 'up') return cur === 'toolbar' ? undefined : focusPanel('toolbar');
    if (dir === 'down') return cur && cur !== 'toolbar' ? undefined : focusPanel(lastBelow) || focusPanel('canvas');
    if (cur === 'toolbar') return undefined;
    return stepPanel(ROW, dir === 'right' ? 1 : -1);
  };

  /** Tab / Shift+Tab wrap around inside the focused panel (or open dialog) instead of leaving it. */
  function wrapTab(e) {
    const dialog = document.querySelector('dialog[open]');
    const p = panelOf(document.activeElement);
    const scope = dialog || (p ? $(PANELS[p].sel) : document.body);
    const list = tabbables(scope);
    if (!list.length) return;
    const active = document.activeElement;
    const inside = active && active !== document.body && scope.contains(active);
    const target = e.shiftKey
      ? (!inside || active === list[0] ? list[list.length - 1] : null)
      : (!inside || active === list[list.length - 1] ? list[0] : null);
    if (!target) return; // ordinary Tab within the page: let the browser move focus
    e.preventDefault();
    target.focus();
  }

  const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

  function onGlobalKey(e) {
    if (e.defaultPrevented || e.isComposing) return;
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      wrapTab(e);
      return;
    }
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const mod = e.ctrlKey || e.metaKey;
    const modal = document.querySelector('dialog[open]');
    const typing = e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]');
    // File shortcuts. e.code is layout-independent and unaffected by Alt on macOS.
    // (Browsers reserve Ctrl+N, so New is Ctrl+Alt+N.)
    const fileCmd = !mod ? null
      : e.code === 'KeyS' && !e.altKey ? (e.shiftKey ? cmd.export : cmd.save)
      : e.code === 'KeyO' && !e.altKey && !e.shiftKey ? cmd.import
      : e.code === 'KeyN' && e.altKey && !e.shiftKey ? cmd.new
      : null;
    if (fileCmd) {
      e.preventDefault();
      if (!modal) fileCmd();
      return;
    }
    const arrowDir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[e.key];
    if (arrowDir && e.altKey && !mod && !e.shiftKey && !(IS_MAC && typing)) {
      e.preventDefault();
      if (!modal) app.movePanel(arrowDir);
      return;
    }
    if (modal) return;
    if (mod && !e.altKey && key === 'f') {
      e.preventDefault();
      cmd.find();
      return;
    }
    if (typing) return;
    if (mod && !e.altKey && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) app.redo();
      else app.undo();
      return;
    }
    if (mod && !e.altKey && key === 'y') {
      e.preventDefault();
      app.redo();
      return;
    }
    if (mod || e.altKey) return;
    const map = {
      a: cmd.add, c: cmd.connect, q: cmd.noConnect, t: cmd.text, b: cmd.textBox,
      r: cmd.rotate, n: cmd.readNotes, e: cmd.edit,
      z: cmd.zoomSel, w: () => app.setTool(app.tool === 'wire' ? 'select' : 'wire'),
      '+': cmd.zoomIn, '=': cmd.zoomIn, '-': cmd.zoomOut, _: cmd.zoomOut, 0: cmd.zoomFit, '?': cmd.help,
      Delete: cmd.delete, Backspace: cmd.delete, Escape: cmd.escape,
    };
    const fn = map[key];
    if (!fn) return;
    // Let buttons keep their own Enter/Space, and Escape inside the Navigator still clears selection.
    e.preventDefault();
    fn();
  }

  function onCanvasKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return; // Alt+arrows move between panels
    const step = e.shiftKey ? 200 : 50;
    const pans = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (!pans[e.key]) return;
    e.preventDefault();
    app.panBy(...pans[e.key]);
  }

  /* ---------- mouse ---------- */

  function bindCanvas() {
    const wrap = $('#canvasWrap');
    const svg = $('#canvasSvg');
    let drag = null;
    const capture = (e) => {
      try { svg.setPointerCapture(e.pointerId); } catch (err) { /* synthetic or already-released pointer */ }
    };
    const toWorld = (e) => {
      const r = svg.getBoundingClientRect();
      return [(e.clientX - r.left - app.view.tx) / app.view.s, (e.clientY - r.top - app.view.ty) / app.view.s];
    };

    svg.addEventListener('pointerdown', (e) => {
      wrap.focus({ preventScroll: true });
      const p = toWorld(e);
      app.cursor = p;
      if (e.button === 1 || (e.button === 0 && e.altKey)) {
        drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, tx: app.view.tx, ty: app.view.ty };
        capture(e);
        e.preventDefault();
        return;
      }
      if (e.button !== 0) return;
      const t = e.target;
      const pinEl = t.closest('[data-pin]');
      const compEl = t.closest('[data-comp]');
      const wireEl = t.closest('[data-wire]');
      const noteEl = t.closest('[data-note]');
      const additive = e.shiftKey || e.ctrlKey || e.metaKey;

      if (app.tool === 'place') {
        const type = app.placing;
        app.setTool('select', null, { silent: true });
        app.addComponent(type, [SE.snapTo(p[0]), SE.snapTo(p[1])]);
        return;
      }
      if (app.tool === 'wire') {
        if (!pinEl) {
          if (app.wireStart) { app.wireStart = null; SE.renderCanvas(); SE.announce('Wire cancelled.'); }
          return;
        }
        const k = pinEl.dataset.pin;
        if (!app.wireStart) {
          app.wireStart = k;
          SE.renderCanvas();
          SE.announce(`Wire from ${SE.pinLabel(app.doc, k)}: click another pin.`);
        } else if (k === app.wireStart) {
          app.wireStart = null;
          SE.renderCanvas();
          SE.announce('Wire cancelled.');
        } else {
          const a = app.wireStart;
          app.wireStart = null;
          app.connectPins(a, k);
        }
        return;
      }
      if (app.tool === 'noconnect') {
        if (pinEl) app.toggleNoConnect([pinEl.dataset.pin]);
        return;
      }

      if (pinEl) {
        const ref = { kind: 'pin', key: pinEl.dataset.pin };
        if (additive) app.toggleSelect(ref);
        else app.select([ref]);
        return;
      }
      if (compEl || noteEl) {
        const ref = compEl ? { kind: 'comp', uid: compEl.dataset.comp } : { kind: 'note', id: noteEl.dataset.note };
        if (additive) {
          app.toggleSelect(ref);
          if (!isSelected(ref)) return;
        } else if (!isSelected(ref)) {
          app.select([ref]);
        }
        const items = app.selection.filter((r) => r.kind === 'comp' || r.kind === 'note').map((r) => {
          const obj = r.kind === 'comp' ? SE.getComp(app.doc, r.uid) : app.doc.notes.find((n) => n.id === r.id);
          return { obj, x0: obj.x, y0: obj.y };
        });
        drag = { mode: 'move', start: p, sx: e.clientX, sy: e.clientY, moved: false, before: JSON.stringify(app.doc), items };
        capture(e);
        return;
      }
      if (wireEl) {
        const ref = { kind: 'wire', id: wireEl.dataset.wire };
        if (additive) app.toggleSelect(ref);
        else app.select([ref]);
        return;
      }
      drag = { mode: 'box', additive };
      app.boxSel = { x0: p[0], y0: p[1], x1: p[0], y1: p[1] };
      capture(e);
    });

    svg.addEventListener('pointermove', (e) => {
      const p = toWorld(e);
      app.cursor = p;
      if (!drag) {
        if (app.tool === 'place' || (app.tool === 'wire' && app.wireStart)) SE.renderCanvas();
        return;
      }
      if (drag.mode === 'pan') {
        app.view.tx = drag.tx + (e.clientX - drag.sx);
        app.view.ty = drag.ty + (e.clientY - drag.sy);
        SE.renderCanvas();
      } else if (drag.mode === 'move') {
        if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
        drag.moved = true;
        const dx = SE.snapTo(p[0] - drag.start[0]);
        const dy = SE.snapTo(p[1] - drag.start[1]);
        for (const it of drag.items) {
          it.obj.x = it.x0 + dx;
          it.obj.y = it.y0 + dy;
        }
        SE.renderCanvas();
      } else if (drag.mode === 'box') {
        app.boxSel.x1 = p[0];
        app.boxSel.y1 = p[1];
        SE.renderCanvas();
      }
    });

    const endDrag = (e, cancelled) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (d.mode === 'move' && d.moved) {
        if (cancelled) {
          for (const it of d.items) { it.obj.x = it.x0; it.obj.y = it.y0; }
          SE.renderCanvas();
        } else if (JSON.stringify(app.doc) !== d.before) {
          pushUndo(d.before, 'move');
          app.refresh();
          SE.announce(`Moved ${app.selection.length} ${app.selection.length === 1 ? 'item' : 'items'}.`);
        }
      }
      if (d.mode === 'box') {
        const b = app.boxSel;
        app.boxSel = null;
        const box = { x: Math.min(b.x0, b.x1), y: Math.min(b.y0, b.y1), w: Math.abs(b.x1 - b.x0), h: Math.abs(b.y1 - b.y0) };
        if (cancelled || (box.w * app.view.s < 4 && box.h * app.view.s < 4)) {
          if (!cancelled && !d.additive && app.selection.length) app.select([]);
          else SE.renderCanvas();
          return;
        }
        const hit = (o) => o.x < box.x + box.w && o.x + o.w > box.x && o.y < box.y + box.h && o.y + o.h > box.y;
        const refs = app.doc.components.filter((c) => hit(SE.compBox(c))).map((c) => ({ kind: 'comp', uid: c.uid }))
          .concat(app.doc.notes.filter((n) => hit(SE.noteLayout(n))).map((n) => ({ kind: 'note', id: n.id })));
        app.select(d.additive ? app.selection.concat(refs) : refs);
      }
    };
    svg.addEventListener('pointerup', (e) => endDrag(e, false));
    svg.addEventListener('pointercancel', (e) => endDrag(e, true));
    svg.addEventListener('pointerleave', () => {
      if (drag) return;
      app.cursor = null;
      if (app.tool === 'place' || app.wireStart) SE.renderCanvas();
    });
    svg.addEventListener('dblclick', (e) => {
      const wireEl = e.target.closest('[data-wire]');
      if (app.tool !== 'select' || !wireEl) return;
      const w = app.doc.wires.find((x) => x.id === wireEl.dataset.wire);
      if (w) app.select([{ kind: 'net', key: w.a }]);
    });
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      app.zoomAt(Math.exp(-dy * 0.0015), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    svg.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });
    wrap.addEventListener('keydown', onCanvasKey);
  }

  /* ---------- demo project ---------- */

  /** A small example circuit so the editor isn't empty on first visit. */
  SE.demoDoc = function () {
    const d = SE.emptyDoc('LED blinker example');
    const add = (type, ref, x, y, extra) => {
      const uid = 'c' + d.seq++;
      d.components.push(Object.assign({ uid, type, ref, x, y, rot: 0, value: LIB[type].defaultValue, mpn: '', description: '' }, extra));
      return uid;
    };
    const wire = (a, b) => d.wires.push({ id: 'w' + d.seq++, a, b });
    const k = SE.pinKey;

    const u2 = add('mcu', 'U2', -200, 40, { description: 'Firmware drives GPIO5 as the blink clock and GPIO3 as the flip-flop reset.' });
    const u1 = add('dff', 'U1', 40, 10, { mpn: 'SN74HCT74N', description: 'Toggle flip-flop: halves the clock to blink the LED.' });
    const r1 = add('resistor', 'R1', 130, 0, { rot: 90, value: '1k', description: 'LED current limit.' });
    const d1 = add('led', 'D1', 190, 30, { description: 'Status LED.' });
    const c1 = add('capacitor', 'C1', -330, 40, { description: 'Decoupling for U2.' });
    const vccA = add('vcc', 'Supply 1', -200, -40);
    const gndA = add('gnd', 'Ground 1', -200, 120);
    const vccB = add('vcc', 'Supply 2', 40, -60);
    const gndB = add('gnd', 'Ground 2', 190, 80);

    wire(k(u2, '1'), k(vccA, '1'));
    wire(k(u2, '8'), k(gndA, '1'));
    wire(k(c1, '1'), k(u2, '1'));
    wire(k(c1, '2'), k(u2, '8'));
    wire(k(u2, '7'), k(u1, '3'));
    wire(k(u2, '5'), k(u1, '1'));
    wire(k(u1, '4'), k(vccB, '1'));
    wire(k(u1, '6'), k(u1, '2'));
    wire(k(u1, '5'), k(r1, '2'));
    wire(k(r1, '1'), k(d1, '1'));
    wire(k(d1, '2'), k(gndB, '1'));
    d.noConnects.push(k(u2, '2'), k(u2, '4'), k(u2, '6'));
    d.netNames[k(u2, '7')] = d.netNames[k(u1, '3')] = 'BLINK_CLK';
    d.netNames[k(u2, '5')] = d.netNames[k(u1, '1')] = 'BLINK_RST';
    d.netNames[k(u1, '6')] = d.netNames[k(u1, '2')] = 'TOGGLE_FB';
    d.netNames[k(u1, '5')] = d.netNames[k(r1, '2')] = 'Q_OUT';
    d.netNames[k(r1, '1')] = d.netNames[k(d1, '1')] = 'LED_ANODE';

    d.notes.push({
      id: 'n' + d.seq++, kind: 'box', x: 230, y: -150, links: [u1],
      text: 'U1 toggles on every rising edge of BLINK_CLK because ~Q feeds back into D. Firmware holds BLINK_RST low to keep the LED off.',
    });
    d.notes.push({ id: 'n' + d.seq++, kind: 'text', x: 110, y: 120, links: [r1], text: 'R1: (5 V - 2 V) / 1k = 3 mA' });
    return d;
  };

  /* ---------- start-up ---------- */

  function init() {
    tree = app.tree = new SE.Tree($('#tree'), {
      onSelectNode: (node) => app.select([node.ref], { source: 'tree' }),
      onToggleNode: (node) => app.toggleSelect(node.ref, 'tree'),
      onActivate: (node) => {
        app.select([node.ref], { source: 'tree' });
        app.revealRefs([node.ref]);
        SE.announce(`Showing ${app.refLabel(node.ref)} on the canvas.`);
      },
    });
    SE.ui.init();

    for (const b of document.querySelectorAll('[data-cmd]')) {
      b.addEventListener('click', () => {
        if (b.getAttribute('aria-disabled') === 'true') return SE.announce(b.title + '.');
        cmd[b.dataset.cmd]();
      });
    }
    for (const b of document.querySelectorAll('[data-tool]')) b.addEventListener('click', () => app.setTool(b.dataset.tool));

    const pn = $('#projectName');
    pn.addEventListener('change', () => {
      const name = pn.value.trim() || 'Untitled project';
      app.change('rename project', (d) => { d.name = name; }, { keepProps: true });
    });
    pn.addEventListener('keydown', (e) => { if (e.key === 'Enter') pn.dispatchEvent(new Event('change')); });

    $('#importInput').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try {
        const doc = SE.normalizeDoc(JSON.parse(await f.text()));
        app.load(doc, false);
        SE.announce(`Opened ${f.name}.`);
      } catch (err) {
        SE.announce(`Could not open ${f.name}: ${err.message}`);
      }
    });

    document.addEventListener('keydown', onGlobalKey);
    bindCanvas();
    window.addEventListener('resize', () => SE.renderCanvas());
    window.addEventListener('beforeunload', (e) => {
      if (app.dirty) { e.preventDefault(); e.returnValue = ''; }
    });

    let doc = null;
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) doc = SE.normalizeDoc(JSON.parse(stored));
    } catch (err) {
      doc = null;
    }
    if (doc) {
      app.savedJSON = JSON.stringify(doc);
      app.load(doc, false);
      SE.announce(`Opened “${doc.name}”.`);
    } else {
      app.load(SE.demoDoc(), true);
      SE.announce('Loaded the example project. Press ? for keyboard shortcuts.');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
