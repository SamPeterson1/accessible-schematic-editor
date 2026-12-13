/*
 * Project Navigator: a WAI-ARIA tree that is the keyboard and screen-reader way to
 * explore the schematic ("navigate along wires").
 *
 *   Components
 *     R1, Resistor, 20k
 *       Pin 1: net Net-R1-1, connected to 2 pins
 *         Connected to C1 pin 1, ...        (Enter jumps to that pin)
 *       Notes (1)
 *   Nets
 *     GND: 4 pins
 *       U1 pin 7 (GND) ...                  (Enter jumps to that pin)
 *   Notes
 *
 * Keys: Up/Down move, Right/Left expand/collapse or go to child/parent,
 * Home/End, Enter activates (jumps, or zooms the canvas to the item),
 * Ctrl+Space adds or removes the item from the selection.
 * Selection follows focus unless Ctrl is held while moving. Arriving in the tree with
 * nothing selected selects the item that receives focus (the first component by default).
 */
(function () {
  'use strict';
  const SE = window.SE;

  SE.buildTreeNodes = function (doc, nets) {
    // Real parts first, power symbols after them.
    const comps = doc.components.slice().sort((a, b) => (SE.getDef(a).power ? 1 : 0) - (SE.getDef(b).power ? 1 : 0) || SE.natural(a.ref, b.ref));

    const linkLabel = (key) => {
      const { uid } = SE.splitPinKey(key);
      const c = SE.getComp(doc, uid);
      const def = SE.getDef(c);
      return def.power ? SE.pinLabel(doc, key) : `${SE.pinLabel(doc, key)}, ${def.label}${c.value ? ' ' + c.value : ''}`;
    };

    /** "Attached to R1, Resistor, 1k" entries under a note; Enter jumps to the component. */
    const attachedTo = (n, keyBase, skipUid) => n.links
      .filter((u) => u !== skipUid && SE.getComp(doc, u))
      .map((u) => ({ key: `${keyBase}>${u}`, label: 'Attached to ' + SE.compSummary(SE.getComp(doc, u)), ref: { kind: 'comp', uid: u }, jump: 'c:' + u }));

    const compNodes = comps.map((c) => {
      const def = SE.getDef(c);
      const notes = SE.notesFor(doc, c.uid);
      const children = [];
      for (const p of SE.sortedPins(c)) {
        const key = SE.pinKey(c.uid, p.num);
        const net = nets.pinNet[key];
        const others = net.members.filter((m) => m !== key);
        const name = SE.pinName(c, p);
        let status;
        if (others.length) status = `net ${SE.netLabel(net)}, connected to ${others.length} ${others.length === 1 ? 'pin' : 'pins'}`;
        else if (doc.noConnects.includes(key)) status = 'marked no-connect';
        else status = 'not connected';
        children.push({
          key: 'p:' + key,
          label: def.power ? `Pin: ${status}` : `Pin ${p.num}${name !== p.num ? ', ' + SE.spoken(name) : ''}: ${status}`,
          ref: { kind: 'pin', key },
          children: others.map((o) => ({ key: `l:${key}>${o}`, label: 'Connected to ' + linkLabel(o), ref: { kind: 'pin', key: o }, jump: 'p:' + o })),
        });
      }
      if (notes.length) {
        children.push({
          key: 'cn:' + c.uid,
          label: `Notes (${notes.length})`,
          children: notes.map((n) => ({ key: `cn:${c.uid}:${n.id}`, label: SE.noteSummary(n, 200), ref: { kind: 'note', id: n.id }, children: attachedTo(n, `cn:${c.uid}:${n.id}`, c.uid) })),
        });
      }
      let label = SE.compSummary(c);
      if (c.description) label += ' — ' + c.description;
      if (notes.length) label += `, ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`;
      return { key: 'c:' + c.uid, label, ref: { kind: 'comp', uid: c.uid }, children };
    });

    const netNodes = nets.list.filter(SE.netIsConnected).map((n) => ({
      key: 'n:' + n.id,
      label: `${SE.netLabel(n)}: ${n.members.length} pins`,
      ref: { kind: 'net', key: n.id },
      children: n.members.map((m) => ({ key: `nm:${n.id}>${m}`, label: linkLabel(m), ref: { kind: 'pin', key: m }, jump: 'p:' + m })),
    }));

    const noteNodes = doc.notes.map((n) => {
      const linked = n.links.map((u) => (SE.getComp(doc, u) || {}).ref).filter(Boolean);
      return { key: 'o:' + n.id, label: SE.noteSummary(n, 200) + (linked.length ? ` (linked to ${linked.join(', ')})` : ''), ref: { kind: 'note', id: n.id }, children: attachedTo(n, 'o:' + n.id) };
    });

    return [
      { key: 'g:comps', label: `Components (${compNodes.length})`, children: compNodes },
      { key: 'g:nets', label: `Nets (${netNodes.length})`, children: netNodes },
      { key: 'g:notes', label: `Notes (${noteNodes.length})`, children: noteNodes },
    ];
  };

  class Tree {
    /**
     * @param {HTMLElement} el  the role="tree" list
     * @param {object} opts     onSelectNode(node), onToggleNode(node), onActivate(node)
     */
    constructor(el, opts) {
      this.el = el;
      this.opts = opts;
      this.expanded = new Set(['g:comps', 'g:nets', 'g:notes']);
      this.current = null;
      this.currentParent = null;
      this.selectedIds = new Set();
      this.nodes = [];
      this.index = new Map();
      this.primaryByRef = new Map();
      el.addEventListener('keydown', (e) => this.onKey(e));
      el.addEventListener('click', (e) => this.onClick(e));
      el.addEventListener('focusin', (e) => this.onFocusIn(e));
      el.addEventListener('dblclick', (e) => {
        const li = e.target.closest('[role="treeitem"]');
        if (li) this.activate(li.dataset.key);
      });
    }

    setNodes(nodes) {
      this.nodes = nodes;
      this.index.clear();
      this.primaryByRef.clear();
      const walk = (list, parent, level) => {
        list.forEach((n, i) => {
          this.index.set(n.key, { node: n, parent, level, pos: i + 1, size: list.length });
          if (n.ref && !n.jump && !this.primaryByRef.has(SE.refId(n.ref))) this.primaryByRef.set(SE.refId(n.ref), n.key);
          if (n.children) walk(n.children, n.key, level + 1);
        });
      };
      walk(nodes, null, 1);
      if (!this.index.has(this.current)) this.current = this.index.has(this.currentParent) ? this.currentParent : this.firstItemKey();
      this.render();
    }

    isExpanded(key) {
      const n = this.index.get(key);
      return !!(n && n.node.children && n.node.children.length && this.expanded.has(key));
    }

    visibleKeys() {
      const out = [];
      const walk = (list) => {
        for (const n of list) {
          out.push(n.key);
          if (this.isExpanded(n.key)) walk(n.children);
        }
      };
      walk(this.nodes);
      return out;
    }

    render() {
      const hadFocus = this.el.contains(document.activeElement);
      const build = (list, level) => {
        const frag = document.createDocumentFragment();
        list.forEach((n, i) => {
          const li = document.createElement('li');
          li.setAttribute('role', 'treeitem');
          li.dataset.key = n.key;
          li.setAttribute('aria-level', level);
          li.setAttribute('aria-setsize', list.length);
          li.setAttribute('aria-posinset', i + 1);
          li.tabIndex = n.key === this.current ? 0 : -1;
          if (n.ref && !n.jump) li.setAttribute('aria-selected', this.selectedIds.has(SE.refId(n.ref)) ? 'true' : 'false');
          const hasKids = n.children && n.children.length;
          const row = document.createElement('span');
          row.className = 'tree-row';
          row.style.setProperty('--level', level);
          const tog = document.createElement('span');
          tog.className = 'tree-toggle';
          tog.setAttribute('aria-hidden', 'true');
          tog.textContent = hasKids ? (this.expanded.has(n.key) ? '▾' : '▸') : n.jump ? '↪' : '';
          const label = document.createElement('span');
          label.className = 'tree-label';
          label.textContent = n.label;
          row.append(tog, label);
          li.append(row);
          if (hasKids) {
            li.setAttribute('aria-expanded', this.expanded.has(n.key) ? 'true' : 'false');
            if (this.expanded.has(n.key)) {
              const ul = document.createElement('ul');
              ul.setAttribute('role', 'group');
              ul.append(build(n.children, level + 1));
              li.append(ul);
            }
          }
          frag.append(li);
        });
        return frag;
      };
      this.rendering = true; // focus moving back onto the rebuilt item is not "arriving in the tree"
      try {
        this.el.replaceChildren(build(this.nodes, 1));
        if (hadFocus) this.focusEl();
      } finally {
        this.rendering = false;
      }
    }

    el_(key) {
      return this.el.querySelector(`[data-key="${CSS.escape(key)}"]`);
    }

    focusEl() {
      const li = this.el_(this.current);
      if (li) {
        li.focus({ preventScroll: true });
        li.querySelector('.tree-row').scrollIntoView({ block: 'nearest' });
      }
    }

    setCurrent(key) {
      const old = this.el_(this.current);
      if (old) old.tabIndex = -1;
      this.current = key;
      const info = this.index.get(key);
      this.currentParent = info ? info.parent : null;
      const li = this.el_(key);
      if (li) li.tabIndex = 0;
    }

    /** Expand every ancestor of key; returns true if anything changed. */
    reveal(key) {
      let changed = false;
      let p = this.index.get(key) && this.index.get(key).parent;
      while (p) {
        if (!this.expanded.has(p)) { this.expanded.add(p); changed = true; }
        p = this.index.get(p).parent;
      }
      return changed;
    }

    /** Move keyboard focus to a node, expanding its ancestors (and optionally the node itself). */
    focusKey(key, opts = {}) {
      if (!this.index.has(key)) return false;
      let changed = this.reveal(key);
      if (opts.expand && !this.expanded.has(key)) { this.expanded.add(key); changed = true; }
      this.setCurrent(key);
      if (changed) this.render();
      this.focusEl();
      if (opts.select !== false) this.selectNode(key);
      return true;
    }

    /** Reflect the app's selection; if reveal is set, make the first selected item the tree's current item. */
    setSelection(ids, reveal) {
      this.selectedIds = ids;
      for (const li of this.el.querySelectorAll('[aria-selected]')) {
        const n = this.index.get(li.dataset.key);
        li.setAttribute('aria-selected', n && this.selectedIds.has(SE.refId(n.node.ref)) ? 'true' : 'false');
      }
      if (!reveal) return;
      const first = [...ids].map((id) => this.primaryByRef.get(id)).find(Boolean);
      if (!first) return;
      if (this.reveal(first)) this.render();
      this.setCurrent(first);
      const li = this.el_(first);
      if (li) li.querySelector('.tree-row').scrollIntoView({ block: 'nearest' });
    }

    selectNode(key) {
      const n = this.index.get(key);
      if (n && n.node.ref) this.opts.onSelectNode(n.node);
    }

    toggleExpanded(key, open) {
      const n = this.index.get(key);
      if (!n || !n.node.children || !n.node.children.length) return;
      const isOpen = this.expanded.has(key);
      if (open === isOpen) return;
      if (isOpen) this.expanded.delete(key);
      else this.expanded.add(key);
      this.render();
    }

    activate(key) {
      const n = this.index.get(key);
      if (!n) return;
      if (n.node.jump) {
        this.focusKey(n.node.jump);
        return;
      }
      if (!n.node.ref) {
        this.toggleExpanded(key, !this.expanded.has(key));
        return;
      }
      this.opts.onActivate(n.node);
    }

    /** The first real item (normally the first component), or the first group if the project is empty. */
    firstItemKey() {
      const group = this.nodes.find((n) => n.children && n.children.length);
      return group ? group.children[0].key : this.nodes[0].key;
    }

    /**
     * When focus arrives from outside the tree and nothing is selected yet, select the
     * focused item so that arriving in the tree always gives a selection to act on.
     * A group heading ("Components") is skipped in favour of its first item.
     */
    onFocusIn(e) {
      if (this.rendering || this.el.contains(e.relatedTarget) || this.selectedIds.size) return;
      if (e.target !== this.el_(this.current)) return; // a mouse click on another item selects that one
      const info = this.index.get(this.current);
      if (!info.node.ref) {
        const kids = info.node.children || [];
        if (!kids.length) return;
        if (!this.expanded.has(this.current)) this.expanded.add(this.current);
        this.setCurrent(kids[0].key);
        this.render(); // focus is inside, so this moves it to the first item
      }
      this.selectNode(this.current);
    }

    onClick(e) {
      const li = e.target.closest('[role="treeitem"]');
      if (!li) return;
      const key = li.dataset.key;
      if (e.target.classList.contains('tree-toggle')) {
        this.toggleExpanded(key, !this.expanded.has(key));
        return;
      }
      this.setCurrent(key);
      this.focusEl();
      const n = this.index.get(key);
      if (n.node.ref) {
        if (e.ctrlKey || e.metaKey || e.shiftKey) this.opts.onToggleNode(n.node);
        else this.opts.onSelectNode(n.node);
      }
    }

    onKey(e) {
      if (e.altKey) return; // Alt+arrows move between panels
      const keys = this.visibleKeys();
      const i = keys.indexOf(this.current);
      const info = this.index.get(this.current);
      const move = (key) => {
        if (!key) return;
        this.setCurrent(key);
        this.focusEl();
        if (!(e.ctrlKey || e.metaKey)) this.selectNode(key);
      };
      switch (e.key) {
        case 'ArrowDown': move(keys[i + 1]); break;
        case 'ArrowUp': move(keys[i - 1]); break;
        case 'Home': move(keys[0]); break;
        case 'End': move(keys[keys.length - 1]); break;
        case 'ArrowRight':
          if (info && info.node.children && info.node.children.length) {
            if (!this.expanded.has(this.current)) this.toggleExpanded(this.current, true);
            else move(info.node.children[0].key);
          }
          break;
        case 'ArrowLeft':
          if (this.isExpanded(this.current)) this.toggleExpanded(this.current, false);
          else if (info && info.parent) move(info.parent);
          break;
        case 'Enter':
          this.activate(this.current);
          break;
        case ' ':
          if (info && info.node.ref) {
            if (e.ctrlKey || e.metaKey) this.opts.onToggleNode(info.node);
            else this.opts.onSelectNode(info.node);
          }
          break;
        default:
          return;
      }
      e.preventDefault();
    }
  }

  SE.Tree = Tree;
})();
