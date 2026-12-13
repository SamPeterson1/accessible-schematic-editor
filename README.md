# Accessible Schematic Editor

A small circuit-schematic editor that runs in the browser and can be used
entirely from the keyboard and with a screen reader. It implements the changes
proposed in *LMC 3403 Accessible Document Redesign Analysis Notes*. It is
deliberately **not** a full schematic editor: it has a seven-part library and
only the features from those notes.

## Running it

Open `index.html` in a browser. There is no build step and nothing to install.
You can also serve the folder with any static file server.

On first visit an example project (an LED blinker) is loaded.

See the [user manual](docs/MANUAL.md) for a walkthrough with screenshots.

## How the redesign notes map to the app

| Notes item | What the app does |
|---|---|
| Project title | The window title is `<Project> (Unsaved changes) – Schematic Editor` instead of using an asterisk. A visible "Unsaved changes" badge sits next to the project name. |
| Save, Undo/Redo | Ctrl+S saves to browser storage. Ctrl+Z and Ctrl+Y (or Ctrl+Shift+Z) undo and redo, and each one announces what it undid. **Export file** (Ctrl+Shift+S) and **Open file…** (Ctrl+O) move projects between computers as JSON. **New** is Ctrl+Alt+N, because browsers reserve Ctrl+N. |
| Find | Ctrl+F searches components, pins (number, name, or spoken name such as "Q bar"), nets and notes. Up/Down move through the results and Enter selects one. Shift+Enter selects every result. Results are marked on the canvas with heavier lines and a dashed outline, not only colour. |
| Zoom | `+` and `−` zoom around the selection instead of the mouse. `0` fits everything, `Z` zooms to the selection, and the arrow keys pan when the canvas has focus. The mouse wheel still zooms at the cursor. |
| Rotate/mirror | `R` rotates. Mirroring and flipping are not offered. |
| Select tool | Mouse click, Shift/Ctrl-click and drag-box selection still work. You can also select from the Project Navigator, from Find, or several items at once with Ctrl+Space in the Project Navigator. |
| Place component | `A` opens the part list with a preview. Enter adds the part at a free spot automatically (no placement needed). **Place with mouse** (Shift+Enter) lets you position it yourself. |
| Place wire | Connecting is separate from drawing. Select a pin and press `C`, then pick the other pin from a filterable list, or select two pins and press `C`. The wire is drawn automatically. Sighted users can also use the Wire tool (`W`): click a pin, then another pin. A connection that creates a new net, or merges two nets, asks you to type the net's name. |
| No-connect | `Q` toggles the no-connect mark on the selected pin(s). With nothing selected, it switches to the mouse No-connect tool. |
| Text / text box | `T` adds a one-line note and `B` adds a text box. A component must be selected first: each note is linked to the selected components and drawn with a dotted leader line. Selecting a linked component announces "1 note attached, press N to read", and `N` reads it. In the Project Navigator, Enter on a note's "Attached to …" entry jumps to the component. |
| Wire navigation | The **Project Navigator** tree lists Components, then each component's pins, then the pins each one is connected to. Enter on "Connected to …" jumps to that pin. A Nets section lists every net and its pins. |
| Junction | Drawn automatically wherever a net branches. No tool is needed. |
| Crossing | A wire that crosses a different net hops over it with a small arc. |
| Component ID | References are assigned automatically (R1, C2, U3…; power symbols are Ground 1, Supply 1…) and can't be edited. Every component also has a **Description** field. |
| Component symbol | Symbols are near-black with heavy lines and wires are blue with thinner lines, so they differ in both colour and line weight. Selected items get an orange colour, heavier lines and a solid outline. Every selection is announced with the component type, for example "R1, Resistor, 1k". |
| Pin name | Each component's pins are listed under it in the Project Navigator. Active-low names such as `~Q` are drawn with an overline and read as "Q bar". |
| Net selector | Double-click a wire, or select a net in the Project Navigator or Find. A selected net is drawn with heavier lines. Every net has a name, and names are never generated: power symbol nets take the symbol's name, and any other new net must be named by the user. That includes a net split off by deleting a connection; cancelling the name undoes the deletion. |

### Component library

Resistor, capacitor, LED, D flip-flop (74HCT74, one unit), a generic 8-pin
microcontroller (VCC, GND, GPIO0–GPIO5), and the GND and supply power symbols.
Power symbols with the same name are on the same net.

## Toolbar

The toolbar holds only commands that work without a selection: file commands,
undo/redo, find, zoom, Add component and the mouse tools. Commands
that act on a selection (connect, no-connect, notes, rotate, delete, zoom to
selection) are available through their keyboard shortcuts and as buttons in the
Properties panel.

## Keyboard shortcuts

Press `?` in the app for the full list. Single-key shortcuts work anywhere
except while you are typing in a text field.

| Keys | Action |
|---|---|
| Alt + arrows | Move to another panel: Left/Right between Project Navigator, canvas and Properties; Up to the toolbar, Down back. Works in text fields too (on a Mac, Tab to a button first) |
| Tab / Shift+Tab | Move between the controls in the current panel |
| Ctrl+Alt+N, Ctrl+O, Ctrl+S, Ctrl+Shift+S | New, open file, save, export file |
| Ctrl+Z, Ctrl+Y, Ctrl+F | Undo, redo, find |
| A | Add component |
| C | Connect the selected pin to another pin |
| Q | Toggle no-connect |
| T / B | Add text note / text box, linked to the selection |
| N | Read notes attached to the selection |
| E | Edit properties |
| R | Rotate |
| Delete | Delete the selection (on a pin: disconnect it) |
| + − 0 Z | Zoom in, zoom out, fit all, zoom to selection |
| Arrows | Pan (canvas focused) or explore (Project Navigator) |
| W | Mouse wire tool |
| Ctrl+Enter | Add the text box (in the text box dialog) |
| Escape | Cancel the tool, then close Find, then clear the selection |

## Code layout

- `js/library.js` defines the parts: symbol drawing, pins and default values.
- `js/model.js` holds the document format, nets, wire routing, labels and search.
- `js/render.js` draws the SVG canvas: symbols, wires, hops, junctions and highlights.
- `js/tree.js` is the Project Navigator (WAI-ARIA tree).
- `js/ui.js` has the Properties panel, Find, dialogs and screen-reader announcements.
- `js/app.js` has the state, undo/redo, commands, keyboard and mouse handling, and the example project.

## Self-test

Open `index.html#selftest`. It uses its own storage slot, so your saved project
is untouched. It drives the editor with simulated keyboard and pointer events and
shows the results in a panel. You can also run it headless:

```sh
firefox --headless --screenshot out.png --window-size=1400,900 "file://$PWD/index.html#selftest"
```
