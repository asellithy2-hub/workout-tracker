/* Hand-drawn stick-figure diagrams: start pose | end pose.
   Every limb is placed with explicit coordinates inside a 60x118 panel. */

const C = { near: '#e6eef9', far: '#647a94', prop: '#3a5878', ground: '#2b4059', mark: '#22c55e' };

const L = (x1, y1, x2, y2, c, w = 3) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`;

const P = (pts, c, w = 3) =>
  `<polyline points="${pts.map((q) => q[0] + ',' + q[1]).join(' ')}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;

const arrow = (x1, y1, x2, y2) => {
  const a = Math.atan2(y2 - y1, x2 - x1), s = 4.2;
  return L(x1, y1, x2, y2, C.mark, 2) +
    P([[x2 - s * Math.cos(a - 0.5), y2 - s * Math.sin(a - 0.5)], [x2, y2], [x2 - s * Math.cos(a + 0.5), y2 - s * Math.sin(a + 0.5)]], C.mark, 2);
};

function pose(p) {
  let s = '';
  (p.a || []).filter((a) => a[4] === 'f').forEach((a) => { s += P([[p.nk[0], p.nk[1]], [a[0], a[1]], [a[2], a[3]]], C.far, 2.6); });
  (p.l || []).filter((l) => l[4] === 'f').forEach((l) => { s += P([[p.hp[0], p.hp[1]], [l[0], l[1]], [l[2], l[3]]], C.far, 2.6); });
  s += p.sp ? `<path d="${p.sp}" fill="none" stroke="${C.near}" stroke-width="3.4" stroke-linecap="round"/>`
            : L(p.nk[0], p.nk[1], p.hp[0], p.hp[1], C.near, 3.4);
  (p.l || []).filter((l) => l[4] !== 'f').forEach((l) => { s += P([[p.hp[0], p.hp[1]], [l[0], l[1]], [l[2], l[3]]], C.near); });
  (p.a || []).filter((a) => a[4] !== 'f').forEach((a) => { s += P([[p.nk[0], p.nk[1]], [a[0], a[1]], [a[2], a[3]]], C.near); });
  s += L(p.nk[0], p.nk[1], p.hd[0], p.hd[1], C.near, 3);
  s += `<circle cx="${p.hd[0]}" cy="${p.hd[1]}" r="6" fill="none" stroke="${C.near}" stroke-width="2.8"/>`;
  if (p.ex) s += p.ex;
  return s;
}

const G = L(3, 108, 57, 108, C.ground, 2.2);
const WALL = L(6, 6, 6, 108, C.prop, 2.6);
const WALL_L = L(14, 6, 14, 108, C.prop, 2.6);
const chair = (x, seat = 82) =>
  L(x, seat, x + 24, seat, C.prop, 2.6) + L(x + 24, seat, x + 24, seat - 26, C.prop, 2.4) +
  L(x + 3, seat, x + 3, 108, C.prop, 2) + L(x + 21, seat, x + 21, 108, C.prop, 2);
const stepProp = L(32, 96, 57, 96, C.prop, 2.8) + L(57, 96, 57, 108, C.prop, 2.4) + L(32, 96, 32, 108, C.prop, 2.4);
const door = L(46, 8, 46, 108, C.prop, 2.6) + L(46, 8, 30, 8, C.prop, 2.2);

function fig(start, end, props = G, propsEnd = null) {
  return `<svg viewBox="0 0 132 118" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true">
<g>${props}${pose(start)}</g><g transform="translate(72,0)">${propsEnd || props}${pose(end)}</g></svg>`;
}

const walking = (front) => ({
  hd: [24, 22], nk: [25, 30], hp: [27, 60],
  a: front ? [[33, 43, 38, 53, 'f'], [19, 43, 14, 52]] : [[19, 43, 14, 52, 'f'], [33, 43, 38, 53]],
  l: front ? [[20, 82, 12, 105, 'f'], [35, 82, 43, 106]] : [[35, 82, 43, 106, 'f'], [20, 82, 12, 105]]
});

const bridgeDown = { hd: [12, 100], nk: [20, 101], hp: [42, 101], a: [[30, 106, 38, 108]], l: [[52, 86, 57, 107]] };
const bridgeUp = { hd: [12, 100], nk: [20, 101], hp: [42, 92], a: [[30, 105, 38, 108]], l: [[52, 82, 57, 107]] };

const catUp = { hd: [18, 78], nk: [25, 72], hp: [45, 74], sp: 'M25,72 Q35,57 45,74', a: [[25, 88, 24, 105]], l: [[46, 105, 56, 105]] };
const catDown = { hd: [18, 66], nk: [25, 72], hp: [45, 74], sp: 'M25,72 Q35,88 45,74', a: [[25, 88, 24, 105]], l: [[46, 105, 56, 105]] };

const chinIn = { hd: [30, 26], nk: [28, 36], hp: [28, 66], a: [[32, 48, 32, 60]], l: [[30, 88, 30, 108], [26, 88, 26, 108, 'f']] };
const chinOut = { hd: [24, 26], nk: [28, 36], hp: [28, 66], a: [[32, 48, 32, 60]], l: [[30, 88, 30, 108], [26, 88, 26, 108, 'f']], ex: arrow(34, 24, 26, 24) };

const wallAngelLow = { hd: [24, 30], nk: [23, 38], hp: [23, 68], a: [[17, 48, 15, 58], [30, 48, 29, 58, 'f']], l: [[26, 86, 26, 108], [22, 86, 22, 108, 'f']] };
const wallAngelHigh = { hd: [24, 30], nk: [23, 38], hp: [23, 68], a: [[17, 40, 16, 24], [30, 40, 30, 24, 'f']], l: [[26, 86, 26, 108], [22, 86, 22, 108, 'f']] };

const chestOpen = { hd: [26, 28], nk: [26, 36], hp: [26, 66], a: [[35, 44, 46, 42], [22, 46, 19, 58, 'f']], l: [[28, 86, 28, 108], [24, 86, 24, 108, 'f']] };
const chestStretch = { hd: [21, 28], nk: [24, 36], hp: [26, 66], a: [[35, 44, 46, 42], [21, 46, 18, 58, 'f']], l: [[28, 86, 28, 108], [24, 86, 24, 108, 'f']] };

const seatedStretchA = { hd: [24, 70], nk: [29, 78], hp: [38, 100], a: [[35, 86, 44, 90]], l: [[50, 102, 58, 102], [43, 92, 49, 99, 'f']] };
const seatedStretchB = { hd: [31, 80], nk: [34, 88], hp: [39, 101], a: [[40, 94, 48, 96]], l: [[50, 102, 58, 102], [43, 93, 49, 100, 'f']] };

export const figs = {
  a1: fig(walking(true), walking(false)),
  b1: fig(walking(true), walking(false)),
  d6: fig(walking(false), walking(true)),

  a2: fig(
    { hd: [40, 44], nk: [39, 52], hp: [39, 81], a: [[33, 64, 30, 76]], l: [[49, 84, 49, 106], [46, 84, 46, 106, 'f']] },
    { hd: [34, 24], nk: [34, 32], hp: [34, 62], a: [[30, 46, 27, 58]], l: [[36, 84, 36, 106], [33, 84, 33, 106, 'f']] },
    chair(24) + G, G
  ),

  a3: fig(
    { hd: [23, 33], nk: [21, 41], hp: [34, 73], a: [[13, 49, 7, 47]], l: [[38, 92, 42, 107], [36, 92, 40, 107, 'f']] },
    { hd: [31, 35], nk: [29, 43], hp: [40, 75], a: [[17, 47, 7, 45]], l: [[43, 92, 46, 107], [41, 92, 44, 107, 'f']] },
    WALL + G
  ),
  c3: fig(
    { hd: [23, 33], nk: [21, 41], hp: [34, 73], a: [[13, 49, 7, 47]], l: [[38, 92, 42, 107], [36, 92, 40, 107, 'f']] },
    { hd: [31, 35], nk: [29, 43], hp: [40, 75], a: [[17, 47, 7, 45]], l: [[43, 92, 46, 107], [41, 92, 44, 107, 'f']] },
    WALL + G
  ),

  a4: fig(bridgeDown, bridgeUp),
  b3: fig(bridgeUp, { hd: [12, 100], nk: [20, 101], hp: [42, 92], a: [[30, 105, 38, 108]], l: [[52, 82, 57, 107], [58, 92, 66, 88, 'f']] }),

  a5: fig(
    { hd: [20, 64], nk: [27, 70], hp: [44, 71], a: [[26, 88, 25, 104]], l: [[46, 104, 56, 104]] },
    { hd: [19, 63], nk: [27, 70], hp: [44, 71], a: [[16, 62, 7, 57], [26, 88, 25, 104, 'f']], l: [[52, 84, 60, 77], [46, 104, 56, 104, 'f']] }
  ),

  a6: fig(
    { hd: [12, 98], nk: [20, 100], hp: [44, 102], a: [[22, 88, 26, 76]], l: [[53, 86, 45, 84]] },
    { hd: [12, 98], nk: [20, 100], hp: [44, 102], a: [[15, 88, 7, 82]], l: [[55, 96, 63, 104]] }
  ),

  a7: fig(seatedStretchA, seatedStretchB),
  b8: fig(
    { hd: [28, 24], nk: [28, 32], hp: [28, 62], a: [[34, 44, 40, 54], [22, 44, 16, 52, 'f']], l: [[30, 84, 30, 108], [26, 84, 26, 108, 'f']] },
    { hd: [35, 26], nk: [32, 34], hp: [28, 62], a: [[40, 42, 44, 28], [26, 44, 22, 56, 'f']], l: [[30, 84, 30, 108], [26, 84, 26, 108, 'f']] }
  ),

  b2: fig(
    { hd: [12, 96], nk: [20, 98], hp: [44, 98], a: [[31, 103, 39, 106]], l: [[53, 84, 58, 106]], ex: arrow(40, 108, 40, 101) },
    { hd: [12, 96], nk: [20, 98], hp: [44, 102], a: [[31, 103, 39, 106]], l: [[53, 84, 58, 106]] }
  ),

  b4: fig(
    { hd: [17, 56], nk: [23, 64], hp: [44, 92], a: [[22, 84, 14, 100]], l: [[50, 100, 56, 104]] },
    { hd: [16, 50], nk: [22, 58], hp: [44, 90], a: [[21, 80, 13, 100]], l: [[50, 98, 56, 104]] }
  ),

  b5: fig(catUp, catDown),
  d4: fig(catUp, catDown),

  b6: fig(
    { hd: [14, 104], nk: [22, 104], hp: [46, 104], a: [[26, 96, 24, 104]], l: [[50, 106, 58, 108]] },
    { hd: [18, 86], nk: [24, 92], hp: [46, 104], a: [[27, 90, 24, 104]], l: [[50, 106, 58, 108]] }
  ),

  b7: fig(
    { hd: [24, 40], nk: [24, 48], hp: [24, 78], a: [[32, 60, 34, 72]], l: [[40, 80, 40, 106], [36, 80, 36, 106, 'f']] },
    { hd: [24, 46], nk: [24, 54], hp: [24, 82], a: [[32, 66, 34, 78]], l: [[42, 84, 42, 106], [38, 84, 38, 106, 'f']] },
    WALL_L + G
  ),

  c1: fig(walking(true), walking(false)),
  c2: fig(wallAngelLow, wallAngelHigh, WALL_L + G),
  d2: fig(wallAngelLow, wallAngelHigh, WALL_L + G),

  c4: fig(
    { hd: [30, 26], nk: [30, 34], hp: [30, 64], a: [[37, 44, 44, 46], [35, 46, 42, 48, 'f']], l: [[32, 86, 32, 108], [28, 86, 28, 108, 'f']] },
    { hd: [30, 26], nk: [30, 34], hp: [30, 64], a: [[34, 44, 26, 46], [32, 46, 24, 48, 'f']], l: [[32, 86, 32, 108], [28, 86, 28, 108, 'f']] }
  ),

  c5: fig(
    { hd: [16, 100], nk: [24, 102], hp: [46, 104], a: [[18, 92, 12, 84]], l: [[52, 106, 60, 108]] },
    { hd: [16, 100], nk: [24, 102], hp: [46, 104], a: [[31, 94, 40, 92]], l: [[52, 106, 60, 108]] }
  ),

  c6: fig(chinOut, chinIn),
  d1: fig(chinOut, chinIn),

  c7: fig(
    { hd: [26, 26], nk: [26, 34], hp: [26, 64], a: [[32, 46, 36, 56]], l: [[38, 80, 44, 94], [22, 86, 20, 106, 'f']] },
    { hd: [38, 12], nk: [38, 20], hp: [38, 50], a: [[34, 34, 30, 46]], l: [[42, 74, 44, 94], [34, 76, 36, 94, 'f']] },
    stepProp + G
  ),

  c8: fig(chestOpen, chestStretch, door + G),
  d3: fig(chestOpen, chestStretch, door + G),

  d5: fig(
    { hd: [28, 26], nk: [28, 34], hp: [28, 64], a: [[34, 46, 40, 52], [22, 46, 18, 56, 'f']], l: [[30, 86, 30, 108], [32, 84, 41, 76, 'f']] },
    { hd: [28, 26], nk: [28, 34], hp: [28, 64], a: [[35, 48, 42, 60], [22, 46, 18, 56, 'f']], l: [[30, 86, 30, 108], [34, 88, 44, 82, 'f']] }
  )
};
