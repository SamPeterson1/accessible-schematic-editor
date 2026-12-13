/*
 * In-browser self-test. Open index.html#selftest (it uses its own storage key,
 * so your saved project is untouched). Results appear in a panel at the top
 * right, and document.title starts with PASS or FAIL.
 *
 * Headless run:
 *   firefox --headless --screenshot out.png --window-size=1400,900 "file://$PWD/index.html#selftest"
 */
(function () {
  'use strict';
  const errors = [];
  window.addEventListener('error', (e) => errors.push(`${e.message} @ ${(e.filename || '').split('/').pop()}:${e.lineno}`));
  try { localStorage.removeItem('accessible-schematic-editor/selftest'); } catch (e) { /* ignore */ }

  window.addEventListener('load', () => {
    const SE = window.SE;
    const app = SE.app;
    const results = [];
    const check = (name, cond, extra) => results.push({ name, ok: !!cond, extra: cond ? '' : extra || '' });
    const run = (name, fn) => {
      try { fn(); } catch (e) { results.push({ name, ok: false, extra: 'threw ' + e.message + ' ' + String(e.stack || '').split('\n').slice(0, 2).join(' | ') }); }
    };
    const $ = (s) => document.querySelector(s);
    // A headless or background window gets no focus events. Emulate focusin so the
    // Project Navigator's "arriving in the tree" handling is exercised as in a real browser.
    if (!document.hasFocus()) {
      const realFocus = HTMLElement.prototype.focus;
      HTMLElement.prototype.focus = function (...args) {
        const before = document.activeElement;
        realFocus.apply(this, args);
        if (document.activeElement === this && before !== this) {
          this.dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: before === document.body ? null : before }));
        }
      };
    }
    const key = (k, opts = {}) => {
      const t = opts.target || document.activeElement || document.body;
      const code = /^[a-z]$/i.test(k) ? 'Key' + k.toUpperCase() : '';
      const ev = new KeyboardEvent('keydown', Object.assign({ key: k, code, bubbles: true, cancelable: true }, opts));
      t.dispatchEvent(ev);
    };
    const type = (el, text) => {
      el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const comp = (ref) => app.doc.components.find((c) => c.ref === ref);
    const pk = (ref, num) => SE.pinKey(comp(ref).uid, num);
    const netOf = (ref, num) => app.nets.pinNet[pk(ref, num)];
    const screenOf = (w) => {
      const r = $('#canvasSvg').getBoundingClientRect();
      return [r.left + w[0] * app.view.s + app.view.tx, r.top + w[1] * app.view.s + app.view.ty];
    };
    const pointer = (typ, pt, opts = {}) => {
      const el = document.elementFromPoint(pt[0], pt[1]);
      el.dispatchEvent(new PointerEvent(typ, Object.assign({ clientX: pt[0], clientY: pt[1], button: 0, bubbles: true, cancelable: true, pointerId: 1 }, opts)));
      return el;
    };

    run('demo project loads', () => {
      check('demo has 9 components', app.doc.components.length === 9, app.doc.components.length);
      check('demo has 11 connections', app.doc.wires.length === 11, app.doc.wires.length);
      const power = app.doc.components.filter((c) => SE.getDef(c).power).map((c) => c.ref);
      check('power symbols are called Supply n / Ground n', power.join() === 'Supply 1,Ground 1,Supply 2,Ground 2', power.join());
      check('power symbols read well', SE.compSummary(comp('Ground 1')) === 'Ground 1, power symbol, GND' && SE.pinLabel(app.doc, pk('Ground 1', '1')) === 'Ground 1 (GND)',
        SE.compSummary(comp('Ground 1')) + ' / ' + SE.pinLabel(app.doc, pk('Ground 1', '1')));
      const old = SE.normalizeDoc({ components: [{ uid: 'c1', type: 'gnd', ref: '#PWR1' }, { uid: 'c2', type: 'vcc', ref: '#PWR2' }, { uid: 'c3', type: 'gnd', ref: '#PWR3' }] });
      check('old #PWR references are renamed on load', old.components.map((c) => c.ref).join() === 'Ground 1,Supply 1,Ground 2', old.components.map((c) => c.ref).join());
      check('title has no unsaved marker', !document.title.includes('Unsaved'), document.title);
      check('title names project', document.title.startsWith('LED blinker example'), document.title);
    });

    run('nets', () => {
      const gnd = netOf('U2', '8');
      check('GND net joins both ground symbols', gnd.name === 'GND' && gnd.members.length === 5, gnd.name + ' ' + gnd.members.length);
      const vcc = netOf('U1', '4');
      check('VCC net', vcc.name === 'VCC' && vcc.members.length === 5, vcc.name + ' ' + vcc.members.length);
      check('user net name', netOf('U1', '3').name === 'BLINK_CLK', netOf('U1', '3').name);
      check('no generated names', app.nets.list.every((n) => !/^Net-/.test(n.name)));
      check('every connected net named by the user', app.nets.list.filter(SE.netIsConnected).every((n) => n.name) && !SE.netsNeedingNames(app.nets).length);
    });

    run('routing', () => {
      const w = app.doc.wires.find((x) => x.a === pk('U1', '6'));
      const pts = SE.wirePoints(app.doc, w);
      const b = SE.compBox(comp('U1'));
      const inside = pts.some((p, i) => i > 0 && i < pts.length - 1 && p[0] > b.x && p[0] < b.x + b.w && p[1] > b.y && p[1] < b.y + b.h);
      check('feedback wire detours around U1', pts.length >= 4 && !inside, JSON.stringify(pts));
      const html = $('#world').innerHTML;
      check('crossings drawn as hops', / A4,4 0 0 1 /.test(html));
      check('junction dots drawn', /class="junction"/.test(html));
      check('no-connect marks drawn', (html.match(/class="noconnect"/g) || []).length === 3);
    });

    run('tree structure', () => {
      const items = document.querySelectorAll('#tree [role="treeitem"]');
      check('tree has items', items.length > 10, items.length);
      check('treeitems have levels', [...items].every((li) => li.getAttribute('aria-level')));
      check('exactly one tab stop', [...items].filter((li) => li.tabIndex === 0).length === 1);
    });

    run('selection announces notes', () => {
      app.select([{ kind: 'comp', uid: comp('U1').uid }]);
      check('announcement mentions note', /1 note attached/.test(SE.lastAnnouncement), SE.lastAnnouncement);
      check('selection outline drawn', /class="sel-box"/.test($('#world').innerHTML));
      key('n', { target: document.body });
      check('N reads note', /toggles on every rising edge/.test(SE.lastAnnouncement), SE.lastAnnouncement);
    });

    run('walk connections in the tree', () => {
      check('navigator is titled Project Navigator', $('#navHeading').textContent === 'Project Navigator' && !$('#navHint'));
      app.tree.focusKey('c:' + comp('U1').uid);
      app.tree.toggleExpanded('c:' + comp('U1').uid, false);
      key('ArrowRight');
      key('ArrowRight');
      const a = document.activeElement;
      check('Right, Right reaches first pin', a.dataset && a.dataset.key === 'p:' + pk('U1', '1'), a.dataset && a.dataset.key);
      check('pin selected', app.selection[0] && app.selection[0].key === pk('U1', '1'));
      check('pin Properties has no "Select component" button', ![...document.querySelectorAll('#props button')].some((b) => b.textContent.startsWith('Select ')));
      key('ArrowDown');
      check('ArrowDown moves to pin 2', document.activeElement.dataset.key === 'p:' + pk('U1', '2'), document.activeElement.dataset.key);
      check('selection follows focus', app.selection[0].key === pk('U1', '2'));
      key('ArrowRight');
      check('ArrowRight expands', document.activeElement.getAttribute('aria-expanded') === 'true');
      key('ArrowRight');
      check('ArrowRight enters connection', document.activeElement.dataset.key.startsWith('l:'), document.activeElement.dataset.key);
      key('Enter');
      check('Enter jumps to connected pin', document.activeElement.dataset.key === 'p:' + pk('U1', '6'), document.activeElement.dataset.key);
      key('ArrowLeft');
      key('ArrowLeft');
      check('ArrowLeft goes to parent component', document.activeElement.dataset.key === 'c:' + comp('U1').uid, document.activeElement.dataset.key);
    });

    run('from a note to its component', () => {
      const act = () => document.activeElement;
      const note = app.doc.notes.find((n) => n.text.startsWith('R1:'));
      const r1 = comp('R1').uid;
      app.tree.focusKey('o:' + note.id);
      key('ArrowRight');
      key('ArrowRight');
      check('a note lists the component it is attached to', act().dataset.key === `o:${note.id}>${r1}` && act().querySelector('.tree-label').textContent === 'Attached to R1, Resistor, 1k', act().textContent);
      key('Enter');
      check('Enter jumps to the component', act().dataset.key === 'c:' + r1 && app.selection[0] && app.selection[0].uid === r1, act().dataset.key);
      const under = app.tree.index.get(`cn:${r1}:${note.id}`);
      check('under its own component, a note does not list that component again', under && !under.node.children.length);
      app.select([]);
    });

    run('panels, Tab and selecting on arrival', () => {
      const alt = (k) => key(k, { altKey: true });
      const act = () => document.activeElement;
      const undoBtn = $('[data-cmd="undo"]');
      check('no skip link', !$('.skip-link'));
      app.select([]);
      app.tree.setCurrent('g:comps');
      undoBtn.focus();
      $('#canvasWrap').focus();
      alt('ArrowLeft');
      const first = app.tree.firstItemKey();
      check('Alt+Left from the canvas enters the Navigator on the first component', act().dataset.key === first, act().dataset && act().dataset.key);
      check('arriving selects it', app.selection.length === 1 && 'c:' + app.selection[0].uid === first, JSON.stringify(app.selection));
      const view = JSON.stringify(app.view);
      alt('ArrowRight');
      check('Alt+Right moves to the canvas', act().id === 'canvasWrap', act().id);
      const ref = SE.getComp(app.doc, app.selection[0].uid).ref;
      alt('ArrowRight');
      check('Alt+Right moves to the Properties heading', act() === $('#propsHeading'), act().id);
      check('Alt+arrows did not pan the canvas', JSON.stringify(app.view) === view);
      check('the Properties heading is a Tab stop', $('#propsHeading').tabIndex === 0);
      check('the Properties panel is labelled by its heading', $('#propsHeading').textContent.startsWith(ref)
        && $('#props').getAttribute('aria-labelledby') === 'propsHeading', $('#propsHeading').textContent);
      alt('ArrowRight');
      check('Alt+Right from Properties wraps round to the same Navigator item', act().dataset.key === first && app.selection.length === 1, act().dataset.key);
      alt('ArrowDown');
      check('Alt+Down in the Navigator does not move within the tree', act().dataset.key === first, act().dataset.key);
      alt('ArrowLeft');
      check('Alt+Left wraps round to Properties', act().closest('.sidebar.right'), act().id);
      alt('ArrowLeft');
      alt('ArrowLeft');
      check('Alt+Left twice more reaches the Navigator', act().dataset.key === first, act().id);
      alt('ArrowUp');
      check('Alt+Up goes to the toolbar, where focus last was', act() === undoBtn, act().id);
      alt('ArrowDown');
      check('Alt+Down comes back to the panel it left', act().dataset.key === first, act().id);
      $('#props input').focus();
      alt('ArrowUp');
      check('Alt+Up works from a text field', act().closest('.topbar'), act().id);
      const back = new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true });
      act().dispatchEvent(back);
      check('Alt+Left in the toolbar is swallowed, so the browser does not go Back', back.defaultPrevented && act().closest('.topbar'));
      check('F6 does nothing', (() => { const ev = new KeyboardEvent('keydown', { key: 'F6', bubbles: true, cancelable: true }); act().dispatchEvent(ev); return !ev.defaultPrevented; })());
      $('#canvasWrap').focus();
      const v0 = app.view.tx;
      key('ArrowLeft', { shiftKey: true });
      check('Shift+arrow on the canvas pans in a big step', app.view.tx - v0 === 200, app.view.tx - v0);
      key('ArrowRight', { shiftKey: true });
      app.tree.focusEl();
      key('Escape');
      check('Escape in the Navigator clears the selection, and it stays clear', app.selection.length === 0, JSON.stringify(app.selection));
      app.tree.setCurrent('g:nets');
      app.tree.focusEl();
      app.tree.toggleExpanded('g:nets', false);
      key('ArrowRight');
      check('expanding a group keeps focus on it and selects nothing',
        act().dataset.key === 'g:nets' && act().getAttribute('aria-expanded') === 'true' && app.selection.length === 0,
        act().dataset.key + ' ' + app.selection.length);
      $('#canvasWrap').focus();
      alt('ArrowLeft');
      check('arriving on a group heading selects its first item', act().dataset.key === app.tree.index.get('g:nets').node.children[0].key && app.selection[0] && app.selection[0].kind === 'net',
        act().dataset.key);
      app.select([]);
      check('Properties says only "Nothing selected."', $('#props').textContent === 'PropertiesNothing selected.', $('#props').textContent);
      $('#canvasWrap').focus();
      alt('ArrowRight');
      check('with nothing selected, Properties is skipped', act().closest('#tree'), act().id);
      app.select([{ kind: 'comp', uid: comp('C1').uid }]);
      const del = [...$('#props').querySelectorAll('button')].find((b) => b.textContent.startsWith('Delete'));
      del.focus();
      del.click();
      check('after deleting from Properties, focus goes to the canvas', !comp('C1') && act().id === 'canvasWrap', act().id);
      app.undo();
      check('undo restores C1', !!comp('C1'));
      app.select([{ kind: 'comp', uid: comp('C1').uid }]);
      const lastBtn = [...$('#props').querySelectorAll('button')].pop();
      lastBtn.focus();
      key('Tab');
      check('Tab on the last control in Properties wraps to its heading', act() === $('#propsHeading'), act().id);
      key('Tab', { shiftKey: true });
      check('Shift+Tab on the first wraps to the last', act() === lastBtn, act().id);
      [...document.querySelectorAll(".toolbar button")].pop().focus();
      key('Tab');
      check('Tab on the last toolbar button wraps to the project name', act().id === 'projectName', act().id);
      $('#canvasWrap').focus();
      key('Tab');
      check('Tab on the canvas stays on the canvas', act().id === 'canvasWrap', act().id);
      app.tree.focusEl();
      key('Tab');
      check('Tab in the Navigator stays in the Navigator', act().closest('#tree'), act().id);
      undoBtn.focus();
      const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      act().dispatchEvent(ev);
      check('Tab in the middle of a panel is left to the browser', !ev.defaultPrevented);
      SE.cmd.help();
      key('Tab');
      check('Tab wraps inside an open dialog', act().id === 'helpClose', act().id);
      $('#helpClose').click();
      app.select([]);
    });

    run('find', () => {
      document.body.focus();
      key('f', { ctrlKey: true, target: document.body });
      check('Ctrl+F opens find', !$('#findPanel').hidden && document.activeElement === $('#findInput'));
      type($('#findInput'), 'gpio5');
      check('pin found by name', app.found.some((r) => r.kind === 'pin' && r.key === pk('U2', '7')), JSON.stringify(app.found));
      check('found outline drawn', /found-ring/.test($('#world').innerHTML));
      type($('#findInput'), 'blink');
      check('net found by name', app.found.some((r) => r.kind === 'net'), JSON.stringify(app.found));
      type($('#findInput'), 'R1');
      key('Enter', { target: $('#findInput') });
      check('Enter selects result', app.selection.length === 1 && app.selection[0].uid === comp('R1').uid, JSON.stringify(app.selection));
      type($('#findInput'), 'gnd');
      key('Enter', { target: $('#findInput'), shiftKey: true });
      check('Shift+Enter selects all results', app.selection.length === app.found.length && app.found.length > 1, app.selection.length + '/' + app.found.length);
      key('Escape', { target: $('#findInput') });
      check('Escape closes find and clears highlight', $('#findPanel').hidden && app.found.length === 0);
    });

    run('connect with keyboard', () => {
      app.select([{ kind: 'pin', key: pk('U2', '6') }]);
      key('c', { target: document.body });
      check('C opens picker', $('#pickerDialog').open);
      type($('#pickerInput'), 'U1 pin 5');
      check('picker filters', $('#pickerList').children.length === 1, $('#pickerList').children.length);
      key('Enter', { target: $('#pickerInput') });
      check('picker closed', !$('#pickerDialog').open);
      check('connection made', netOf('U2', '6') === netOf('U1', '5'));
      check('no-connect cleared on connect', !app.doc.noConnects.includes(pk('U2', '6')));
      check('connect announced', /^Connected U2 pin 6/.test(SE.lastAnnouncement), SE.lastAnnouncement);
      check('title shows unsaved', document.title.includes('(Unsaved changes)'), document.title);
      key('z', { ctrlKey: true, target: document.body });
      check('undo removes connection', netOf('U2', '6') !== netOf('U1', '5') && app.doc.noConnects.includes(pk('U2', '6')));
      key('y', { ctrlKey: true, target: document.body });
      check('redo restores connection', netOf('U2', '6') === netOf('U1', '5'));
      key('z', { ctrlKey: true, target: document.body });
    });

    run('connect two selected pins', () => {
      app.select([{ kind: 'pin', key: pk('U2', '3') }, { kind: 'pin', key: pk('U1', '5') }]);
      key('c', { target: document.body });
      check('two pins connected directly', netOf('U2', '3') === netOf('U1', '5'));
      app.select([{ kind: 'pin', key: pk('U2', '3') }]);
      key('Delete', { target: document.body });
      check('Delete on a pin disconnects only that pin', netOf('U2', '3').members.length === 1 && netOf('U1', '5') === netOf('R1', '2'));
    });

    run('no-connect toggle', () => {
      app.select([{ kind: 'pin', key: pk('U2', '3') }]);
      key('q', { target: document.body });
      check('Q marks no-connect', app.doc.noConnects.includes(pk('U2', '3')));
      key('q', { target: document.body });
      check('Q again clears it', !app.doc.noConnects.includes(pk('U2', '3')));
      app.select([{ kind: 'pin', key: pk('U1', '5') }]);
      key('q', { target: document.body });
      check('Q refuses connected pin', !app.doc.noConnects.includes(pk('U1', '5')) && /is connected/.test(SE.lastAnnouncement), SE.lastAnnouncement);
    });

    run('new nets must be named', () => {
      const p3 = pk('U2', '3');
      const p4 = pk('U2', '4');
      const p2 = pk('U2', '2');
      const p6 = pk('U2', '6');
      const name = $('#nameInput');
      app.select([{ kind: 'pin', key: p3 }, { kind: 'pin', key: p4 }]);
      key('c', { target: document.body });
      check('new net asks for a name', $('#nameDialog').open && name.value === '');
      key('Enter', { target: name });
      check('empty name rejected', $('#nameDialog').open && name.getAttribute('aria-invalid') === 'true');
      name.value = 'GND';
      key('Enter', { target: name });
      check('existing name rejected', $('#nameDialog').open && /already the name/.test($('#nameError').textContent));
      $('#nameCancel').click();
      check('cancel makes no connection', !$('#nameDialog').open && netOf('U2', '3') !== netOf('U2', '4'));

      app.select([{ kind: 'pin', key: p3 }, { kind: 'pin', key: p4 }]);
      key('c', { target: document.body });
      name.value = 'LINK';
      key('Enter', { target: name });
      check('new net gets the typed name', netOf('U2', '3') === netOf('U2', '4') && netOf('U2', '3').name === 'LINK', netOf('U2', '3').name);
      app.connectPins(p4, p2);
      check('joining an existing net keeps its name without asking', !$('#nameDialog').open && netOf('U2', '2').name === 'LINK');
      app.connectPins(p2, p6);

      const w = app.doc.wires.find((x) => x.a === p4 && x.b === p2);
      app.select([{ kind: 'wire', id: w.id }]);
      key('Delete', { target: document.body });
      check('a split asks to name the new piece', $('#nameDialog').open, SE.lastAnnouncement);
      name.value = 'LINK2';
      key('Enter', { target: name });
      const names = [netOf('U2', '3').name, netOf('U2', '2').name].sort().join();
      check('split pieces have distinct user names', names === 'LINK,LINK2', names);

      app.connectPins(p4, p2);
      check('merging asks, prefilled with an existing name', $('#nameDialog').open && /^LINK2?$/.test(name.value), name.value);
      name.value = 'LINK';
      key('Enter', { target: name });
      check('merged under the chosen name', netOf('U2', '3') === netOf('U2', '6') && netOf('U2', '6').name === 'LINK');

      const w2 = app.doc.wires.find((x) => x.a === p4 && x.b === p2);
      app.select([{ kind: 'wire', id: w2.id }]);
      key('Delete', { target: document.body });
      $('#nameCancel').click();
      check('cancelling the split name undoes the delete', app.doc.wires.some((x) => x.id === w2.id) && netOf('U2', '3') === netOf('U2', '6'), SE.lastAnnouncement);
    });

    run('toolbar and file shortcuts', () => {
      const gone = ['connect', 'noConnect', 'text', 'textBox', 'rotate', 'mirrorX', 'mirrorY', 'delete', 'zoomSel', 'listPins'];
      check('selection-only commands are not in the toolbar', gone.every((c) => !document.querySelector(`[data-cmd="${c}"]`)));
      check('tools stay in the toolbar', ['select', 'wire', 'noconnect'].every((t) => document.querySelector(`[data-tool="${t}"]`)));
      const calls = [];
      const real = {};
      for (const c of ['new', 'import', 'export']) {
        real[c] = SE.cmd[c];
        SE.cmd[c] = () => calls.push(c);
      }
      key('n', { ctrlKey: true, altKey: true, target: document.body });
      key('o', { ctrlKey: true, target: document.body });
      key('S', { ctrlKey: true, shiftKey: true, target: document.body });
      Object.assign(SE.cmd, real);
      check('Ctrl+Alt+N, Ctrl+O, Ctrl+Shift+S', calls.join() === 'new,import,export', calls.join());
      check('no Shortcuts button in the toolbar', !document.querySelector('.toolbar [data-cmd="help"]'));
      check('file buttons advertise shortcuts', ['new', 'import', 'save', 'export'].every((c) => $(`[data-cmd="${c}"]`).getAttribute('aria-keyshortcuts')));
    });

    run('Properties text is reachable with Tab', () => {
      const stop = (el) => el && el.tabIndex === 0;
      const r1 = comp('R1');
      app.select([{ kind: 'comp', uid: r1.uid }]);
      check('heading is a Tab stop', stop($('#propsHeading')));
      const noteStops = [...document.querySelectorAll('#props .note-callout p')];
      check('the note count and each note are Tab stops', noteStops.length === 2 && noteStops.every(stop)
        && noteStops[0].textContent === '1 note attached' && /3 mA/.test(noteStops[1].textContent), noteStops.map((p) => p.textContent).join('|'));
      const plain = () => [...document.querySelectorAll('#props [tabindex="0"]')].every((el) => !el.children.length);
      check('each Tab stop holds plain text only, so VoiceOver does not read it as a group', plain());
      const pins = [...document.querySelectorAll('#props .props-list li')];
      check('each pin is a Tab stop', pins.length === 2 && pins.every(stop), pins.length);
      app.select([{ kind: 'pin', key: SE.pinKey(r1.uid, SE.sortedPins(r1)[0].num) }]);
      const rows = [...document.querySelectorAll('#props .facts p')];
      check('pin facts are Tab stops, read as "Label: value"', rows.length === 5 && rows.every(stop) && rows.some((d) => /^Pin name: /.test(d.textContent)), rows.map((p) => p.textContent).join('|'));
      check('pin Tab stops hold plain text only', plain());
      app.select([]);
      check('with nothing selected, Properties has no Tab stop', !$('#props [tabindex="0"]'));
    });

    run('add component without placement', () => {
      app.select([]);
      key('a', { target: document.body });
      check('A opens picker', $('#pickerDialog').open);
      check('preview shown', /preview-svg/.test($('#pickerPreview').innerHTML));
      check('no filter box; the list of parts has focus', $('#pickerInput').hidden && document.activeElement === $('#pickerList'), document.activeElement.id);
      key('ArrowDown');
      check('Down highlights the capacitor', $('#pickerList').getAttribute('aria-activedescendant') === 'pk-1' && $('#pk-1').textContent.startsWith('Capacitor'), $('#pickerList').getAttribute('aria-activedescendant'));
      key('Enter');
      const c2 = comp('C2');
      check('C2 added', !!c2);
      const b = SE.compBox(c2);
      const overlap = app.doc.components.filter((c) => c !== c2).some((c) => {
        const o = SE.compBox(c);
        return o.x < b.x + b.w && o.x + o.w > b.x && o.y < b.y + b.h && o.y + o.h > b.y;
      });
      check('auto-placed without overlap', !overlap, JSON.stringify(b));
      check('new part selected', app.selection[0] && app.selection[0].uid === c2.uid);
      key('r', { target: document.body });
      check('R rotates', comp('C2').rot === 90);
      key('x', { target: document.body });
      check('X does nothing (no mirroring)', !('mirror' in comp('C2')) && comp('C2').rot === 90);
      app.select([{ kind: 'pin', key: pk('C2', '1') }]);
      SE.cmd.connect();
      check('Connect still has its filter box', !$('#pickerInput').hidden && document.activeElement === $('#pickerInput') && !$('#pickerList').hasAttribute('tabindex'));
      $('#pickerCancel').click();
      app.select([{ kind: 'comp', uid: comp('C2').uid }]);
    });

    run('linked notes', () => {
      app.select([]);
      key('t', { target: document.body });
      check('T needs a component', !$('#noteDialog').open && /Select a component first/.test(SE.lastAnnouncement), SE.lastAnnouncement);
      app.select([{ kind: 'comp', uid: comp('C2').uid }]);
      key('t', { target: document.body });
      check('T opens note dialog, titled with the component', $('#noteDialog').open && $('#noteTitle').textContent === 'Add text note to C2', $('#noteTitle').textContent);
      check('no explanatory text in the note dialog', !$('#noteLinks') && !$('#noteAreaHint') && !$('#nameDesc') && !$('#pickerDesc') && !$('#findHint'));
      $('#noteInput').value = 'Bulk capacitor';
      key('Enter', { target: $('#noteInput') });
      const note = app.doc.notes.find((n) => n.text === 'Bulk capacitor');
      check('note added and linked', note && note.links[0] === comp('C2').uid);
      app.select([{ kind: 'comp', uid: comp('C2').uid }]);
      check('selecting part mentions note', /1 note attached/.test(SE.lastAnnouncement), SE.lastAnnouncement);
      key('Delete', { target: document.body });
      check('delete removes part', !comp('C2'));
      check('its note is deleted with it', note && !app.doc.notes.some((n) => n.id === note.id) && /Also deleted 1 attached note/.test(SE.lastAnnouncement), SE.lastAnnouncement);
    });

    run('properties editing', () => {
      app.select([{ kind: 'comp', uid: comp('R1').uid }]);
      const val = $('#prop-value');
      val.focus();
      type(val, '47');
      type(val, '470');
      check('value updates live as you type', comp('R1').value === '470');
      const desc = $('#prop-desc');
      desc.focus();
      const descBefore = comp('R1').description;
      const steps = app.undoStack.length;
      type(desc, 'Current');
      type(desc, 'Current limit');
      check('description updates live', comp('R1').description === 'Current limit');
      check('one visit of typing is one undo step', app.undoStack.length === steps + 1, app.undoStack.length - steps);
      app.undo();
      check('undo restores the description', comp('R1').description === descBefore);
      const box = app.doc.notes.find((n) => n.kind === 'box');
      app.select([{ kind: 'note', id: box.id }]);
      check('no Ctrl+Enter text for a text box', !/Ctrl\+Enter/.test($('#props').textContent));
      $('#prop-note').focus();
      type($('#prop-note'), 'Edited live');
      check('note text updates live', app.doc.notes.find((n) => n.id === box.id).text === 'Edited live');
      app.select([{ kind: 'comp', uid: comp('R1').uid }]);
      check('reference is not shown as an editable field or extra text', !$('#prop-ref') && !/assigned automatically/.test($('#props').textContent) && $('#propsHeading').textContent.startsWith('R1'));
      check('no hint under Description', !/What this part does/.test($('#props').textContent));
      const boxBtn = [...$('#props').querySelectorAll('button')].find((b) => b.textContent.startsWith('Add text box'));
      check('Properties has an Add text box button with shortcut B', boxBtn && boxBtn.getAttribute('aria-keyshortcuts') === 'B');
      boxBtn.click();
      check('it opens the text box dialog', $('#noteDialog').open && $('#noteTitle').textContent === 'Add text box to R1', $('#noteTitle').textContent);
      $('#noteCancel').click();
      app.select([{ kind: 'net', key: pk('U1', '3') }]);
      const nn = $('#prop-netname');
      nn.value = 'CLK';
      nn.dispatchEvent(new Event('change'));
      check('net renamed', netOf('U1', '3').name === 'CLK', netOf('U1', '3').name);
      const nn2 = $('#prop-netname');
      nn2.value = 'VCC';
      nn2.dispatchEvent(new Event('change'));
      check('rename to an existing net name rejected', netOf('U1', '3').name === 'CLK' && nn2.getAttribute('aria-invalid') === 'true');
      app.select([{ kind: 'comp', uid: comp('Ground 1').uid }]);
      check('a power symbol shows its net name read-only', $('#prop-value').readOnly && $('#prop-value').value === 'GND');
      app.select([{ kind: 'net', key: pk('Ground 1', '1') }]);
      check('a power net shows its name read-only, without extra text', $('#prop-netname').readOnly && $('#prop-netname').value === 'GND' && !/named by its power symbols/.test($('#props').textContent));
    });

    run('mouse wire tool and selection', () => {
      app.load(SE.demoDoc(), false);
      app.setTool('wire');
      app.revealRefs([{ kind: 'pin', key: pk('U2', '3') }]);
      const a = screenOf(SE.pinEndByKey(app.doc, pk('U2', '3')));
      const b = screenOf(SE.pinEndByKey(app.doc, pk('U2', '4')));
      const el = pointer('pointerdown', a);
      check('pin hit target under cursor', el.dataset && el.dataset.pin === pk('U2', '3'), el.outerHTML.slice(0, 80));
      pointer('pointerup', a);
      pointer('pointerdown', b);
      pointer('pointerup', b);
      check('mouse wire to a new net asks for a name', $('#nameDialog').open);
      $('#nameInput').value = 'GPIO_PAIR';
      key('Enter', { target: $('#nameInput') });
      check('mouse wire connects pins', netOf('U2', '3') === netOf('U2', '4') && netOf('U2', '3').name === 'GPIO_PAIR');
      key('Escape', { target: document.body });
      check('Escape returns to select tool', app.tool === 'select');
      const r = screenOf([comp('U1').x, comp('U1').y]);
      pointer('pointerdown', r);
      pointer('pointerup', r);
      check('click selects component', app.selection.length === 1 && app.selection[0].uid === comp('U1').uid, JSON.stringify(app.selection));
    });

    run('zoom keys', () => {
      const s0 = app.view.s;
      key('+', { target: document.body });
      check('+ zooms in', app.view.s > s0);
      key('-', { target: document.body });
      check('- zooms out', Math.abs(app.view.s - s0) < 1e-9);
      const tx = app.view.tx;
      key('ArrowLeft', { target: $('#canvasWrap') });
      check('arrow pans canvas', app.view.tx !== tx);
    });

    run('save', () => {
      key('s', { ctrlKey: true, target: document.body });
      check('saved clears unsaved marker', !document.title.includes('Unsaved') && $('#dirtyFlag').hidden, document.title);
      check('stored', !!localStorage.getItem('accessible-schematic-editor/selftest'));
      const round = SE.normalizeDoc(JSON.parse(localStorage.getItem('accessible-schematic-editor/selftest')));
      check('round-trips', JSON.stringify(round) === JSON.stringify(SE.normalizeDoc(app.doc)));
    });

    for (const e of errors) results.push({ name: 'page error', ok: false, extra: e });
    const failed = results.filter((r) => !r.ok);
    document.title = `${failed.length ? 'FAIL' : 'PASS'} ${results.length - failed.length}/${results.length}`;
    const panel = document.createElement('div');
    panel.id = 'selftest';
    panel.style.cssText = 'position:fixed;top:4px;right:4px;width:560px;max-height:96vh;overflow:auto;background:#fff;border:3px solid ' +
      (failed.length ? '#b00020' : '#1b7f3b') + ';font:12px/1.35 monospace;padding:8px;z-index:99;';
    panel.innerHTML = `<b>${document.title}</b><br>` + (failed.length ? failed : results.slice(-12)).map((r) =>
      `<div style="color:${r.ok ? '#1b7f3b' : '#b00020'}">${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.extra ? ' — ' + String(r.extra).replace(/</g, '&lt;') : ''}</div>`).join('');
    document.body.append(panel);
  });
})();
