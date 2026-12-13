/*
 * Panels and dialogs: Properties, Find, the searchable picker (Add component /
 * Connect pin), the note dialog, help, and the screen-reader status region.
 */
(function () {
  'use strict';
  const SE = window.SE;
  const $ = (s) => document.querySelector(s);
  const ui = (SE.ui = {});

  /* ---------- status announcements ---------- */

  let announceTimer = 0;
  /** Show a message in the status bar and have screen readers speak it (role="status"). */
  SE.announce = function (msg) {
    if (!msg) return;
    SE.lastAnnouncement = msg;
    const el = $('#status');
    el.textContent = '';
    clearTimeout(announceTimer);
    // Clearing first and setting on a later tick makes repeated messages be spoken again.
    announceTimer = setTimeout(() => { el.textContent = msg; }, 50);
  };

  /* ---------- tiny DOM helper ---------- */

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  }
  ui.h = h;

  /**
   * Read-only text in Properties that is also a Tab stop, so a screen reader reads it on focus.
   * Give it plain text only: VoiceOver reads a focused element with several children as a group.
   */
  function r(tag, attrs, ...kids) {
    return h(tag, { ...attrs, tabindex: 0, class: ((attrs && attrs.class || '') + ' readable').trim() }, ...kids);
  }

  /** Label/value rows, each one Tab stop read as "Label: value". */
  function facts(rows) {
    return h('div', { class: 'facts' }, rows.map(([k, v]) => r('p', {}, `${k}: ${v}`)));
  }

  function button(label, onClick, opts = {}) {
    const id = opts.id || 'act-' + label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '');
    return h('button', { type: 'button', id, 'aria-keyshortcuts': opts.keys, onclick: onClick, disabled: opts.disabled },
      label, opts.kbd ? h('kbd', { 'aria-hidden': 'true' }, opts.kbd) : null);
  }

  /**
   * A labelled text field. With opts.live it commits as you type, and onCommit gets a
   * session key that is the same for one visit to the field (so the typing undoes as one
   * step); otherwise it commits on change (blur) or Enter. onCommit returns an error
   * string to reject the value.
   */
  let sessionSeq = 0;
  function field(id, label, value, onCommit, opts = {}) {
    const input = opts.multiline ? h('textarea', { id, rows: opts.rows || 3 }) : h('input', { id, type: 'text', autocomplete: 'off' });
    input.value = value;
    if (opts.readonly) input.readOnly = true;
    const err = h('p', { class: 'hint error', id: id + '-err', hidden: true });
    const describedBy = [opts.hint ? opts.hintId : null, id + '-err'].filter(Boolean).join(' ');
    input.setAttribute('aria-describedby', describedBy);
    let committed = value;
    let session = null;
    const commit = () => {
      if (input.value === committed) return;
      if (!session) session = `${id}:${++sessionSeq}`;
      const error = onCommit(input.value, session);
      if (error) {
        input.setAttribute('aria-invalid', 'true');
        err.textContent = error;
        if (err.hidden || !opts.live) SE.announce(error); // while typing, say it once
        err.hidden = false;
      } else {
        committed = input.value;
        input.removeAttribute('aria-invalid');
        err.hidden = true;
      }
    };
    if (opts.live) {
      input.addEventListener('focusin', () => { session = null; });
      input.addEventListener('input', commit);
    } else input.addEventListener('change', commit);
    if (!opts.live) input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !opts.multiline) {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') {
        input.value = committed;
        input.removeAttribute('aria-invalid');
        err.hidden = true;
      }
    });
    return [h('label', { for: id }, label), input, opts.hint ? h('p', { class: 'hint', id: opts.hintId }, opts.hint) : null, err];
  }

  /* ---------- properties panel ---------- */

  /** Focus the first Tab stop in Properties (its heading). Returns false if it has none. */
  ui.focusProps = function () {
    const el = $('#props').querySelector('.readable, input, textarea, button:not([disabled])');
    if (el) el.focus();
    return !!el;
  };

  ui.renderProps = function () {
    const app = SE.app;
    const { doc, nets } = app;
    const root = $('#props');
    const hadFocusId = root.contains(document.activeElement) ? document.activeElement.id : null;
    const out = [];
    const sel = app.selection;
    const cmd = SE.cmd;

    if (!sel.length) {
      out.push(h('h2', { id: 'propsHeading' }, 'Properties'),
        h('p', { class: 'hint' }, 'Nothing selected.'));
    } else if (sel.length > 1) {
      const comps = sel.filter((r) => r.kind === 'comp');
      const pins = sel.filter((r) => r.kind === 'pin');
      out.push(r('h2', { id: 'propsHeading' }, `${sel.length} items selected`),
        h('ul', { class: 'props-list' }, sel.map((x) => r('li', {}, app.refLabel(x)))));
      const actions = [];
      if (pins.length === 2 && sel.length === 2) actions.push(button('Connect these pins', cmd.connect, { keys: 'C', kbd: 'C' }));
      if (comps.length) {
        actions.push(button('Rotate', cmd.rotate, { keys: 'R', kbd: 'R' }));
        actions.push(button('Add note', cmd.text, { keys: 'T', kbd: 'T' }));
        actions.push(button('Add text box', cmd.textBox, { keys: 'B', kbd: 'B' }));
      }
      actions.push(button('Delete', cmd.delete, { keys: 'Delete', kbd: 'Del' }));
      out.push(h('div', { class: 'actions' }, actions));
    } else {
      const ref = sel[0];
      if (ref.kind === 'comp') out.push(...compProps(SE.getComp(doc, ref.uid)));
      else if (ref.kind === 'pin') out.push(...pinProps(ref.key));
      else if (ref.kind === 'wire') out.push(...wireProps(doc.wires.find((w) => w.id === ref.id)));
      else if (ref.kind === 'net') out.push(...netProps(nets.pinNet[ref.key]));
      else if (ref.kind === 'note') out.push(...noteProps(doc.notes.find((n) => n.id === ref.id)));
    }
    root.replaceChildren(...out.filter(Boolean));
    if (hadFocusId !== null) {
      // Keep keyboard focus in the panel: the same control if it still exists and is usable,
      // else the first control. With nothing left to focus (e.g. after Delete), go to the canvas.
      const el = hadFocusId && document.getElementById(hadFocusId);
      if (el && root.contains(el) && !el.disabled) el.focus();
      else if (!ui.focusProps()) $('#canvasWrap').focus();
    }
  };

  function compProps(c) {
    const app = SE.app;
    const { doc, nets } = app;
    const def = SE.getDef(c);
    const cmd = SE.cmd;
    const notes = SE.notesFor(doc, c.uid);
    const uid = c.uid;
    const edit = (label, fn, session) => app.change(label, (d) => fn(SE.getComp(d, uid)), { keepProps: true, coalesce: session });
    const out = [r('h2', { id: 'propsHeading' }, `${c.ref} · ${def.label}`)];
    if (notes.length) {
      out.push(h('div', { class: 'note-callout' },
        r('p', { class: 'note-count' }, `${notes.length} ${notes.length === 1 ? 'note' : 'notes'} attached`),
        notes.map((n) => r('p', {}, n.text))));
    }
    if (def.power) {
      // A power symbol's net name (GND, VCC) is fixed.
      out.push(...field('prop-value', 'Net name', c.value, () => null, { readonly: true }));
    } else {
      out.push(...field('prop-value', 'Value', c.value, (v, s) => { edit(`change ${c.ref} value`, (x) => { x.value = v.trim(); }, s); return null; }, { live: true }));
      out.push(...field('prop-mpn', 'Manufacturer part number', c.mpn, (v, s) => { edit(`change ${c.ref} part number`, (x) => { x.mpn = v.trim(); }, s); return null; }, { live: true }));
    }
    out.push(...field('prop-desc', 'Description', c.description, (v, s) => { edit(`change ${c.ref} description`, (x) => { x.description = v.trim(); }, s); return null; },
      { multiline: true, live: true }));

    if (!def.power) {
      out.push(r('h3', {}, 'Pins'));
      out.push(h('ul', { class: 'props-list' }, SE.sortedPins(c).map((p) => {
        const key = SE.pinKey(c.uid, p.num);
        const net = nets.pinNet[key];
        const name = SE.pinName(c, p);
        const status = net.members.length > 1 ? `net ${SE.netLabel(net)}` : doc.noConnects.includes(key) ? 'no-connect' : 'not connected';
        return r('li', {}, `${p.num}${name !== p.num ? ' ' + SE.spoken(name) : ''}: ${status}`);
      })));
    }
    out.push(r('p', { class: 'hint' }, `Rotation ${c.rot}°.`));
    out.push(h('div', { class: 'actions' },
      button('Rotate', cmd.rotate, { keys: 'R', kbd: 'R' }),
      button('Add note', cmd.text, { keys: 'T', kbd: 'T' }),
      button('Add text box', cmd.textBox, { keys: 'B', kbd: 'B' }),
      button('Delete', cmd.delete, { keys: 'Delete', kbd: 'Del' })));
    return out;
  }

  function pinProps(key) {
    const app = SE.app;
    const { doc, nets } = app;
    const cmd = SE.cmd;
    const { uid, num } = SE.splitPinKey(key);
    const c = SE.getComp(doc, uid);
    const p = SE.getPinDef(c, num);
    const net = nets.pinNet[key];
    const others = net.members.filter((m) => m !== key);
    const nc = doc.noConnects.includes(key);
    const wired = doc.wires.some((w) => w.a === key || w.b === key);
    const name = SE.pinName(c, p);
    return [
      r('h2', { id: 'propsHeading' }, SE.pinLabel(doc, key)),
      facts([
        ['Component', SE.compSummary(c)],
        ['Pin number', num],
        ['Pin name', SE.spoken(name)],
        ['Net', others.length ? SE.netLabel(net) : 'none'],
        ['Status', others.length ? `connected to ${others.length} ${others.length === 1 ? 'pin' : 'pins'}` : nc ? 'marked no-connect' : 'not connected']]),
      r('h3', {}, 'Connected to'),
      others.length ? h('ul', { class: 'props-list' }, others.map((o) => r('li', {}, SE.pinLabel(doc, o)))) : r('p', { class: 'hint' }, 'Nothing.'),
      h('div', { class: 'actions' },
        button('Connect to…', cmd.connect, { keys: 'C', kbd: 'C' }),
        button(nc ? 'Remove no-connect' : 'Mark no-connect', cmd.noConnect, { id: 'act-noconnect', keys: 'Q', kbd: 'Q', disabled: others.length > 0 }),
        button('Disconnect', cmd.delete, { keys: 'Delete', kbd: 'Del', disabled: !wired })),
    ];
  }

  function wireProps(w) {
    const app = SE.app;
    const { doc, nets } = app;
    const net = nets.pinNet[w.a];
    return [
      r('h2', { id: 'propsHeading' }, 'Connection'),
      facts([['From', SE.pinLabel(doc, w.a)], ['To', SE.pinLabel(doc, w.b)], ['Net', SE.netLabel(net)]]),
      h('div', { class: 'actions' },
        button('Select whole net', () => app.select([{ kind: 'net', key: w.a }])),
        button('Delete connection', SE.cmd.delete, { keys: 'Delete', kbd: 'Del' })),
    ];
  }

  function netProps(net) {
    const app = SE.app;
    const { doc, nets } = app;
    const out = [r('h2', { id: 'propsHeading' }, net.name ? `Net ${net.name}` : 'Unnamed net')];
    if (net.power) {
      // Named by its power symbols, whose names are fixed.
      out.push(...field('prop-netname', 'Net name', net.name, () => null, { readonly: true }));
    } else {
      out.push(...field('prop-netname', 'Net name', net.name, (v) => {
        const name = v.trim();
        const error = app.netNameError(name, [net]);
        if (error) return error;
        const members = net.members.slice();
        app.change(`rename net to ${name}`, (d) => { for (const m of members) d.netNames[m] = name; }, { keepProps: true });
        return null;
      }));
    }
    out.push(r('h3', {}, `Pins (${net.members.length})`),
      h('ul', { class: 'props-list' }, net.members.map((m) => r('li', {}, SE.pinLabel(doc, m)))),
      h('div', { class: 'actions' }, button('Delete all connections in net', SE.cmd.delete, { keys: 'Delete', kbd: 'Del', disabled: !net.wires.length })));
    return out;
  }

  function noteProps(n) {
    const app = SE.app;
    const { doc } = app;
    const id = n.id;
    const linked = n.links.map((u) => SE.getComp(doc, u)).filter(Boolean).map((c) => c.ref);
    return [
      r('h2', { id: 'propsHeading' }, n.kind === 'box' ? 'Text box' : 'Text note'),
      r('p', { class: 'hint' }, linked.length ? `Linked to ${linked.join(', ')}.` : 'Not linked to any component.'),
      ...field('prop-note', 'Text', n.text, (v, s) => {
        if (!v.trim()) return 'A note cannot be empty; delete it instead.';
        app.change('edit note', (d) => { d.notes.find((x) => x.id === id).text = v; }, { keepProps: true, coalesce: s });
        return null;
      }, { multiline: n.kind === 'box', rows: 6, live: true }),
      h('div', { class: 'actions' }, button('Delete note', SE.cmd.delete, { keys: 'Delete', kbd: 'Del' })),
    ];
  }

  /** Commit any half-typed field so it is included in a save or export. */
  ui.flushEdits = function () {
    const el = document.activeElement;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) el.dispatchEvent(new Event('change'));
  };

  /* ---------- listbox navigation shared by Find and the picker ---------- */

  function listKeys(e, count, active) {
    if (e.altKey) return null; // Alt+arrows move between panels
    switch (e.key) {
      case 'ArrowDown': return Math.min(count - 1, active + 1);
      case 'ArrowUp': return Math.max(0, active - 1);
      case 'PageDown': return Math.min(count - 1, active + 8);
      case 'PageUp': return Math.max(0, active - 8);
      default: return null;
    }
  }

  function renderOptions(list, input, items, active, idPrefix, onPick) {
    list.replaceChildren(...items.map((it, i) => h('li', {
      role: 'option', id: idPrefix + i, 'aria-selected': i === active ? 'true' : 'false',
      onclick: () => onPick(i, false), ondblclick: () => onPick(i, true),
    }, it.label, it.detail ? h('span', { class: 'opt-detail' }, it.detail) : null)));
    setActive(list, input, active, idPrefix);
  }

  function setActive(list, input, active, idPrefix) {
    for (const li of list.children) li.setAttribute('aria-selected', li.id === idPrefix + active ? 'true' : 'false');
    const el = document.getElementById(idPrefix + active);
    if (el) {
      input.setAttribute('aria-activedescendant', el.id);
      el.scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  /* ---------- picker dialog ---------- */

  /**
   * opts: { title, inputLabel, filter (false hides the filter box), items: [{ id, label, detail, keywords }],
   *         primary, secondary, preview(item) -> html, onChoose(item, 'primary'|'secondary') }
   */
  ui.openPicker = function (opts) {
    const dlg = $('#pickerDialog');
    const input = $('#pickerInput');
    const list = $('#pickerList');
    const primary = $('#pickerPrimary');
    const secondary = $('#pickerSecondary');
    const preview = $('#pickerPreview');
    $('#pickerTitle').textContent = opts.title;
    $('#pickerInputLabel').textContent = opts.inputLabel || 'Filter';
    // A short list (Add component) has no filter box: the list itself takes focus.
    const filter = opts.filter !== false;
    for (const el of [$('#pickerInputLabel'), input, $('#pickerCount')]) el.hidden = !filter;
    $('.picker').classList.toggle('no-filter', !filter);
    const keyTarget = filter ? input : list;
    if (filter) {
      list.removeAttribute('tabindex');
      list.removeAttribute('aria-activedescendant');
      list.onkeydown = null;
    } else {
      list.tabIndex = 0;
      input.removeAttribute('aria-activedescendant');
      input.onkeydown = null;
    }
    $('.picker').classList.toggle('no-preview', !opts.preview);
    primary.textContent = opts.primary;
    secondary.hidden = !opts.secondary;
    secondary.textContent = opts.secondary || '';
    input.value = '';
    let filtered = [];
    let active = 0;

    const update = () => {
      setActive(list, keyTarget, active, 'pk-');
      const it = filtered[active];
      preview.innerHTML = opts.preview && it ? opts.preview(it) : '';
      primary.disabled = secondary.disabled = !it;
    };
    const refilter = () => {
      const q = input.value.trim().toLowerCase();
      filtered = opts.items.filter((it) => !q || `${it.label} ${it.detail || ''} ${it.keywords || ''}`.toLowerCase().includes(q));
      active = 0;
      renderOptions(list, keyTarget, filtered, active, 'pk-', (i, confirm) => {
        active = i;
        update();
        if (confirm) choose('primary');
        else keyTarget.focus();
      });
      $('#pickerCount').textContent = filtered.length ? `${filtered.length} ${filtered.length === 1 ? 'match' : 'matches'}` : 'No matches';
      update();
    };
    const choose = (which) => {
      const it = filtered[active];
      if (!it) return;
      dlg.close();
      opts.onChoose(it, which);
    };

    input.oninput = refilter;
    keyTarget.onkeydown = (e) => {
      const next = listKeys(e, filtered.length, active);
      if (next !== null) {
        e.preventDefault();
        active = next;
        update();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        choose(e.shiftKey && opts.secondary ? 'secondary' : 'primary');
      }
    };
    primary.onclick = () => choose('primary');
    secondary.onclick = () => choose('secondary');
    $('#pickerCancel').onclick = () => dlg.close();
    refilter();
    openModal(dlg, keyTarget);
  };

  /** Show a modal dialog and return focus to where it came from when it closes. */
  function openModal(dlg, focusEl) {
    const back = document.activeElement;
    dlg.onclose = () => {
      const a = document.activeElement;
      if ((!a || a === document.body || dlg.contains(a)) && back && back.isConnected) back.focus();
    };
    dlg.showModal();
    if (focusEl) focusEl.focus();
  }

  /* ---------- note dialog ---------- */

  ui.openNoteDialog = function (kind, linkedRefs, onOk) {
    const dlg = $('#noteDialog');
    const isBox = kind === 'box';
    const input = $('#noteInput');
    const area = $('#noteArea');
    $('#noteTitle').textContent = `${isBox ? 'Add text box' : 'Add text note'} to ${linkedRefs.join(', ')}`;
    input.hidden = isBox;
    area.hidden = !isBox;
    $('#noteLabel').htmlFor = isBox ? 'noteArea' : 'noteInput';
    input.value = '';
    area.value = '';
    const field = isBox ? area : input;
    const ok = () => {
      dlg.close();
      onOk(field.value);
    };
    $('#noteOk').onclick = ok;
    $('#noteCancel').onclick = () => dlg.close();
    field.onkeydown = (e) => {
      if (e.key === 'Enter' && (!isBox || e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        ok();
      }
    };
    openModal(dlg, field);
  };

  /**
   * Ask for a net name. opts: { title, value, validate(v) -> error|null,
   * okLabel, onOk(name), onCancel() }. Cancel (button or Escape) calls onCancel.
   */
  ui.openNameDialog = function (opts) {
    const dlg = $('#nameDialog');
    const input = $('#nameInput');
    const err = $('#nameError');
    $('#nameTitle').textContent = opts.title;
    $('#nameOk').textContent = opts.okLabel || 'OK';
    input.value = opts.value || '';
    input.removeAttribute('aria-invalid');
    err.hidden = true;
    let settled = false;
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      dlg.close();
      fn();
    };
    const ok = () => {
      const name = input.value.trim();
      const error = opts.validate(name);
      if (error) {
        input.setAttribute('aria-invalid', 'true');
        err.textContent = error;
        err.hidden = false;
        input.focus();
        SE.announce(error);
        return;
      }
      finish(() => opts.onOk(name));
    };
    $('#nameOk').onclick = ok;
    $('#nameCancel').onclick = () => finish(opts.onCancel);
    input.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        ok();
      }
    };
    openModal(dlg, input);
    // Escape closes the dialog without our buttons. A callback may re-open this dialog, so a
    // close event that arrives while it is open again is stale and ignored.
    const restore = dlg.onclose;
    dlg.onclose = () => {
      if (dlg.open) return;
      restore();
      if (!settled) {
        settled = true;
        opts.onCancel();
      }
    };
  };

  ui.openHelp = function () {
    const dlg = $('#helpDialog');
    $('#helpClose').onclick = () => dlg.close();
    openModal(dlg, $('#helpClose'));
  };

  /* ---------- find panel ---------- */

  let findResults = [];
  let findActive = 0;
  let findReturn = null;

  ui.findOpen = () => !$('#findPanel').hidden;

  ui.openFind = function () {
    const panel = $('#findPanel');
    const input = $('#findInput');
    if (panel.hidden) findReturn = document.activeElement;
    panel.hidden = false;
    input.focus();
    input.select();
    runFind(true);
    SE.renderCanvas();
  };

  ui.closeFind = function () {
    $('#findPanel').hidden = true;
    findResults = [];
    SE.app.found = [];
    SE.renderCanvas();
    const back = findReturn && findReturn.isConnected && findReturn !== document.body ? findReturn : $('#canvasWrap');
    back.focus();
    SE.announce('Find closed.');
  };

  function runFind(resetActive) {
    const app = SE.app;
    const input = $('#findInput');
    findResults = SE.search(app.doc, app.nets, input.value);
    if (resetActive || findActive >= findResults.length) findActive = 0;
    app.found = findResults.map((r) => r.ref);
    renderOptions($('#findResults'), input, findResults, findActive, 'fr-', (i, confirm) => {
      findActive = i;
      setActive($('#findResults'), input, findActive, 'fr-');
      selectFound(confirm);
    });
    input.setAttribute('aria-expanded', findResults.length ? 'true' : 'false');
    const q = input.value.trim();
    $('#findCount').textContent = !q ? '' : findResults.length ? `${findResults.length} ${findResults.length === 1 ? 'result' : 'results'}` : 'No results';
    $('#findSelectAll').disabled = !findResults.length;
  }

  /** Re-run the search after the document changes, without moving focus. */
  ui.refreshFind = function () {
    if (ui.findOpen()) runFind(false);
  };

  function selectFound() {
    const r = findResults[findActive];
    if (!r) return;
    SE.app.select([r.ref], { source: 'find' });
    SE.app.revealRefs([r.ref]);
  }

  function selectAllFound() {
    if (!findResults.length) return SE.announce('No results to select.');
    const refs = findResults.map((r) => r.ref);
    SE.app.select(refs, { source: 'find', announce: false });
    SE.app.revealRefs(refs);
    SE.announce(`Selected all ${refs.length} results.`);
  }

  ui.init = function () {
    const input = $('#findInput');
    input.addEventListener('input', () => {
      runFind(true);
      SE.renderCanvas();
    });
    input.addEventListener('keydown', (e) => {
      const next = listKeys(e, findResults.length, findActive);
      if (next !== null && findResults.length) {
        e.preventDefault();
        findActive = next;
        setActive($('#findResults'), input, findActive, 'fr-');
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (e.shiftKey) selectAllFound();
        else selectFound();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        ui.closeFind();
      }
    });
    $('#findSelectAll').addEventListener('click', selectAllFound);
    $('#findClose').addEventListener('click', ui.closeFind);
  };
})();
