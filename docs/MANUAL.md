# Schematic Editor: User Manual

This editor lets you draw and review small circuit schematics. You can do
everything with the mouse, with the keyboard alone, or with a screen reader.

## 1. Screen Layout

![](images/overview.png)

| Panel | Purpose |
|---|---|
| **Toolbar** (top) | The project name and a list of commands and tools as buttons |
| **Project Navigator** (left) | A nested dropdown menu containing every component, pin, net and note. This is the main way to explore the circuit without the mouse. |
| **Canvas** (center) | The schematic diagram itelf. |
| **Properties** (right) | Details of whatever is selected, plus buttons to perform actions on it. |

The toolbar, Project Navigator, canvas and Properties are separate panels. The
panel that has keyboard focus is outlined in blue.
Use  **Alt+Arrow Keys** to navigate between panels.

**Tab** and **Shift+Tab** cycle between objects inside the current panel.

## 2. Exploring a circuit

### With the Project Navigator

![](images/navigator.png)

1. Focus the project navigator with **Alt+Arrow Keys** 
2. Use **Up** and **Down** arrows to move between items
3. **Right** arrow expands an entry in the navigator.
3. Pressing **Enter** on a "Connected to …" entry jumps to that pin, so you can follow a wire from part to part.
6. **Left** arrow goes back up the tree.

### With Find

![](images/find.png)

1. Press **Ctrl+F**.
2. Type any text that is a part of a component's name, description, value, part number, or any text appearing in a note or text box.
3. Use **Up / Down** arrows to move through the results. **Enter** selects one. **Shift+Enter** selects all results at once.
4. Press **Escape** to close Find.

### Zooming and panning

| Keys | Action |
|---|---|
| **+** / **−** | Zoom in or out around the selection. |
| **0** | Fit the whole schematic on screen. |
| **Z** | Zoom to the selection. |
| Arrow keys | Pan, when the canvas has focus. Hold **Shift** to pan further. |
| Mouse wheel | Zoom at the mouse pointer. |
| Middle-drag or Alt+drag | Pan. |

## 4. Adding components

![](images/add-component.png)

1. Press **A**, or choose **Add component** in the toolbar.
2. **Up / Down** choose a part.
3. Choose how to place it:
   - **Auto-place** puts the part in a free spot.
   - **Place with mouse**: click on the canvas where you want it.

## 5. Connecting pins

![](images/connect.png)

**With keyboard:**

1. Select a pin.
2. Press **C**, or choose **Connect to…** in the Properties panel.
3. Type to filter the list, then press **Enter** once you have selected a component to connect to.

**With mouse:**

Press **W** for the Wire tool. Click one pin, then the other.
Escape stops the tool.

### Naming a new net

![](images/name-net.png)

When connecting two pins, you may be asked to give the resulting net a name if it is new or to merge the names of two nets if your connection connects two existing nets.

On the canvas:

- A **dot** marks a point where wires on the same net join.
- A small **arc** means one wire hops over another without connecting to it.

### Disconnecting

Select a pin and press **Delete** to remove all of that pin's connections. You
can also select a single wire and press **Delete**. To remove every connection in a net, select the net and
press **Delete**.

### No-connect

To mark a pin as deliberately unused, select it and press **Q**, or choose
**Mark no-connect** in Properties. A red X is drawn on it. Press **Q** again to
remove the mark. A pin that is already connected can't be marked. With the
mouse, use the **No-connect tool** (or press **Q** with nothing selected) and
click a pin.

## 6. Nets

![](images/net.png)

A net is a set of pins that are all connected together. To rename a net, select it and edit **Net name** in Properties.

## 7. Editing properties

Select a component and press **Alt+Right** to reach the Properties panel. You can edit:

- **Value**
- **Manufacturer part number**
- **Description**

## 8. Notes

![](images/notes.png)

Every note and text box is attached to at least one component.

1. Select the components the note is about, or one of their pins.
2. Press **T** for a one-line text note, or **B** for a multi-line text box.
3. Type the text.

The note is joined to its components by a dotted line. When anyone later
selects one of those components, they are told a note is attached. **N** reads
it aloud.

In the Project Navigator, every note is listed under **Notes**, and also under
each component it is attached to.

## 9. Saving and sharing

The window title shows **(Unsaved changes)** whenever there is work you haven't saved.

| Command | Keys | What it does |
|---|---|---|
| **New** | Ctrl+Alt+N | Starts an empty project. |
| **Open file…** | Ctrl+O | Opens a `.json` project file. |
| **Save** | Ctrl+S | Saves the project in this browser. |
| **Export file** | Ctrl+Shift+S | Downloads the project as a `.json` file to share or back up. |
| **Undo / Redo** | Ctrl+Z / Ctrl+Y | Steps back and forward through changes. Screen readers hear what was undone. |
