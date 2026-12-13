/*
 * Component library: the small, fixed set of parts this editor supports.
 *
 * Coordinates are in world units (1 grid step = 10). Every pin has an
 * "end" (x, y), where connections attach, and a `dir` that points from the
 * symbol body out toward that end. The pin line is drawn from the end back
 * toward the body for `len` units.
 *
 * Pin names starting with "~" are active-low and drawn with an overline;
 * they are read aloud as "<name> bar" (for example "~Q" is "Q bar").
 */
(function () {
  'use strict';
  const SE = (window.SE = window.SE || {});

  SE.GRID = 10;

  SE.DIRS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

  SE.LIBRARY = {
    resistor: {
      type: 'resistor',
      label: 'Resistor',
      prefix: 'R',
      defaultValue: '10k',
      body: [{ d: 'M0,-20 L0,-17 L6,-14 L-6,-8 L6,-2 L-6,4 L6,10 L-6,16 L0,17 L0,20' }],
      pins: [
        { num: '1', name: '1', x: 0, y: -30, dir: 'up', len: 10 },
        { num: '2', name: '2', x: 0, y: 30, dir: 'down', len: 10 },
      ],
      bbox: [-8, -30, 16, 60],
      labelPos: { x: 12, y: -3, anchor: 'start' },
      showPinNumbers: false,
      showPinNames: false,
    },

    capacitor: {
      type: 'capacitor',
      label: 'Capacitor',
      prefix: 'C',
      defaultValue: '100nF',
      body: [
        { d: 'M-12,-4 L12,-4', thick: true },
        { d: 'M-12,4 L12,4', thick: true },
      ],
      pins: [
        { num: '1', name: '1', x: 0, y: -30, dir: 'up', len: 26 },
        { num: '2', name: '2', x: 0, y: 30, dir: 'down', len: 26 },
      ],
      bbox: [-12, -30, 24, 60],
      labelPos: { x: 16, y: -3, anchor: 'start' },
      showPinNumbers: false,
      showPinNames: false,
    },

    led: {
      type: 'led',
      label: 'LED',
      prefix: 'D',
      defaultValue: 'Red',
      body: [
        { d: 'M-10,-8 L10,-8 L0,8 Z', fill: true },
        { d: 'M-10,8 L10,8' },
        { d: 'M12,-6 L20,-14 M16,-14 L20,-14 L20,-10 M12,2 L20,-6 M16,-6 L20,-6 L20,-2', thin: true },
      ],
      pins: [
        { num: '1', name: 'A', x: 0, y: -30, dir: 'up', len: 22 },
        { num: '2', name: 'K', x: 0, y: 30, dir: 'down', len: 22 },
      ],
      bbox: [-10, -30, 32, 60],
      labelPos: { x: 24, y: 6, anchor: 'start' },
      showPinNumbers: false,
      showPinNames: false,
    },

    gnd: {
      type: 'gnd',
      label: 'Ground (power symbol)',
      prefix: 'Ground ',
      defaultValue: 'GND',
      power: true,
      body: [{ d: 'M-12,10 L12,10 M-7,15 L7,15 M-2,20 L2,20' }],
      pins: [{ num: '1', name: 'GND', x: 0, y: 0, dir: 'up', len: 10 }],
      bbox: [-12, 0, 24, 22],
      labelPos: { x: 0, y: 32, anchor: 'middle' },
      showPinNumbers: false,
      showPinNames: false,
    },

    vcc: {
      type: 'vcc',
      label: 'Supply (power symbol)',
      prefix: 'Supply ',
      defaultValue: 'VCC',
      power: true,
      body: [{ d: 'M-10,-10 L10,-10' }],
      pins: [{ num: '1', name: 'VCC', x: 0, y: 0, dir: 'down', len: 10 }],
      bbox: [-10, -12, 20, 12],
      labelPos: { x: 0, y: -15, anchor: 'middle' },
      showPinNumbers: false,
      showPinNames: false,
    },

    dff: {
      type: 'dff',
      label: 'D flip-flop',
      prefix: 'U',
      defaultValue: '74HCT74',
      body: [
        { d: 'M-30,-30 L30,-30 L30,30 L-30,30 Z', fill: true },
        { d: 'M-30,4 L-22,10 L-30,16', thin: true },
      ],
      pins: [
        { num: '1', name: '~R', x: 0, y: 50, dir: 'down', len: 20 },
        { num: '2', name: 'D', x: -50, y: -10, dir: 'left', len: 20 },
        { num: '3', name: 'CLK', x: -50, y: 10, dir: 'left', len: 20, nameInset: 11 },
        { num: '4', name: '~S', x: 0, y: -50, dir: 'up', len: 20 },
        { num: '5', name: 'Q', x: 50, y: -10, dir: 'right', len: 20 },
        { num: '6', name: '~Q', x: 50, y: 10, dir: 'right', len: 20 },
      ],
      bbox: [-50, -50, 100, 100],
      labelPos: { x: 34, y: -38, anchor: 'start' },
      showPinNumbers: true,
      showPinNames: true,
    },

    mcu: {
      type: 'mcu',
      label: 'Microcontroller (8-pin)',
      prefix: 'U',
      defaultValue: 'MCU-8',
      body: [{ d: 'M-40,-40 L40,-40 L40,40 L-40,40 Z', fill: true }],
      pins: [
        { num: '1', name: 'VCC', x: 0, y: -60, dir: 'up', len: 20 },
        { num: '2', name: 'GPIO0', x: -60, y: -20, dir: 'left', len: 20 },
        { num: '3', name: 'GPIO1', x: -60, y: 0, dir: 'left', len: 20 },
        { num: '4', name: 'GPIO2', x: -60, y: 20, dir: 'left', len: 20 },
        { num: '5', name: 'GPIO3', x: 60, y: 20, dir: 'right', len: 20 },
        { num: '6', name: 'GPIO4', x: 60, y: 0, dir: 'right', len: 20 },
        { num: '7', name: 'GPIO5', x: 60, y: -20, dir: 'right', len: 20 },
        { num: '8', name: 'GND', x: 0, y: 60, dir: 'down', len: 20 },
      ],
      bbox: [-60, -60, 120, 120],
      labelPos: { x: 44, y: -44, anchor: 'start' },
      showPinNumbers: true,
      showPinNames: true,
    },
  };

  /** Library entries in the order they are offered in the Add Component dialog. */
  SE.LIBRARY_ORDER = ['resistor', 'capacitor', 'led', 'dff', 'mcu', 'gnd', 'vcc'];
})();
