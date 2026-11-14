// Draws one illustration per course and per bundle (track) of the institute, as small flat SVG files.
//
//   node tools/make-illustrations.mjs          # writes api/assets/illustrations/<courses|bundles>/<slug>.svg and index.json
//
// Why drawn in code: the pictures on the site were screenshots on a free host (top4top.io) whose certificates have lapsed; these are
// ours, resolution-independent, 3-6 KB each before they are turned into WebP (api/tools/set-illustrations.cjs), and the same slug always
// gives the same picture. No text is drawn in them (a server without the right font would print boxes), only shapes.
// Each scene is a handful of the figures below, placed to say what the course is about; the background palette follows the field
// (therapy, children, diagnosis, family, personal growth …). A designer can replace any of them from the admin screen at any time.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'api', 'assets', 'illustrations');
const W = 960, H = 540;

// ── palettes: [background from, background to, accent, accent 2, light] ───────────────────────────────────────────────────────────
const PAL = {
  rose:   ['#6d1744', '#c0396b', '#ffd166', '#ffe4ec', '#ffffff'],
  indigo: ['#1b2566', '#4f46e5', '#ffd166', '#a5b4fc', '#ffffff'],
  teal:   ['#0b4350', '#1fa6a0', '#ffd166', '#a7f3d0', '#ffffff'],
  sky:    ['#0a4a85', '#38bdf8', '#fbbf24', '#e0f2fe', '#ffffff'],
  sun:    ['#b2410c', '#fb923c', '#fde047', '#ffedd5', '#ffffff'],
  green:  ['#14532d', '#34d399', '#fde047', '#d1fae5', '#ffffff'],
  purple: ['#46197f', '#a855f7', '#fbbf24', '#f5d0fe', '#ffffff'],
  night:  ['#0f172a', '#475569', '#f87171', '#e2e8f0', '#ffffff'],
  gold:   ['#78350f', '#d97706', '#fde68a', '#fff7ed', '#ffffff'],
};

// ── small helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const hash = text => { let h = 2166136261; for (const ch of String(text)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const rng = seed => { let a = seed || 1; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const g = (x, y, s, body, rot = 0, flip = false) => `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${flip ? -s : s} ${s})">${body}</g>`;
const SKIN = ['#f2c9a0', '#e0a979', '#c68642', '#f6d5b5'];

// ── figures, each drawn around (0,0) in a box of about ±100 ─────────────────────────────────────────────────────────────────────────
const face = (y = 0, sc = 1) => `<circle cx="${-8 * sc}" cy="${y}" r="${2.4 * sc}" fill="#2b2b2b"/><circle cx="${8 * sc}" cy="${y}" r="${2.4 * sc}" fill="#2b2b2b"/><path d="M${-7 * sc} ${y + 9 * sc} Q0 ${y + 17 * sc} ${7 * sc} ${y + 9 * sc}" stroke="#2b2b2b" stroke-width="${2 * sc}" fill="none" stroke-linecap="round"/>`;
const person = (kind, shirt, skin, hair = '#2b2b2b') => {
  if (kind === 'child') return `<path d="M-30 70 Q-30 26 0 26 Q30 26 30 70 Z" fill="${shirt}"/><circle cy="-6" r="26" fill="${skin}"/><path d="M-26 -10 Q-22 -40 0 -38 Q24 -40 26 -10 Q10 -24 -26 -10Z" fill="${hair}"/>${face(-4, 1.1)}`;
  if (kind === 'woman') return `<path d="M-42 92 Q-44 30 0 28 Q44 30 42 92 Z" fill="${shirt}"/><circle cy="-8" r="34" fill="${hair}"/><ellipse cy="-4" rx="21" ry="25" fill="${skin}"/>${face(-4)}`;
  return `<path d="M-38 92 Q-38 32 0 30 Q38 32 38 92 Z" fill="${shirt}"/><path d="M-6 30 L0 48 L6 30Z" fill="#fff" opacity=".85"/><circle cy="-8" r="25" fill="${skin}"/><path d="M-26 -12 Q-24 -42 0 -40 Q24 -42 26 -12 Q8 -26 -26 -12Z" fill="${hair}"/>${face(-4)}`;
};
const brain = (a, b) => {
  const half = `<path d="M0 -62 C-30 -88 -80 -72 -86 -30 C-106 -16 -102 28 -76 38 C-72 66 -26 80 0 62 Z" fill="${a}"/><path d="M-22 -40 C-44 -32 -32 -10 -54 -8 M-26 12 C-48 18 -38 38 -60 42 M-60 -34 C-70 -20 -62 -14 -74 -4" stroke="${b}" stroke-width="5" fill="none" stroke-linecap="round"/>`;
  return half + `<g transform="scale(-1 1)">${half}</g><path d="M0 -62 V62" stroke="${b}" stroke-width="4" opacity=".6"/>`;
};
const heart = c => `<path d="M0 62 C-96 0 -52 -76 0 -30 C52 -76 96 0 0 62Z" fill="${c}"/>`;
const bulb = (c, ray) => `<circle cy="-14" r="44" fill="${c}"/><rect x="-20" y="26" width="40" height="14" rx="5" fill="#cbd5e1"/><rect x="-14" y="42" width="28" height="10" rx="5" fill="#94a3b8"/>${[-70, -35, 0, 35, 70].map(a => `<path d="M0 -68 V-84" stroke="${ray}" stroke-width="5" stroke-linecap="round" transform="rotate(${a} 0 -14)"/>`).join('')}`;
const gear = c => `${[0, 45, 90, 135].map(a => `<rect x="-9" y="-48" width="18" height="96" rx="4" fill="${c}" transform="rotate(${a})"/>`).join('')}<circle r="34" fill="${c}"/><circle r="14" fill="none" stroke="#fff" stroke-width="6" opacity=".9"/>`;
const star = c => `<path d="M0 -50 L14 -16 L50 -14 L22 8 L32 44 L0 24 L-32 44 L-22 8 L-50 -14 L-14 -16Z" fill="${c}"/>`;
const bubble = (c, dots = 3, dot = '#ffffff') => `<rect x="-74" y="-46" width="148" height="86" rx="26" fill="${c}"/><path d="M-34 36 L-58 70 L-6 38Z" fill="${c}"/>${Array.from({ length: dots }, (_, i) => `<circle cx="${(i - (dots - 1) / 2) * 30}" cy="-3" r="8" fill="${dot}"/>`).join('')}`;
const puzzle = c => `<rect x="-42" y="-42" width="84" height="84" rx="10" fill="${c}"/><circle cx="0" cy="-48" r="17" fill="${c}"/><circle cx="48" cy="0" r="17" fill="${c}"/><circle cx="-42" cy="0" r="16" fill="none"/><path d="M-42 -14 A16 16 0 0 1 -42 14" fill="#fff" opacity=".28"/>`;
const book = (a, b) => `<path d="M-4 -34 L-90 -48 L-90 40 L-4 56Z" fill="${a}"/><path d="M4 -34 L90 -48 L90 40 L4 56Z" fill="${b}"/><path d="M-74 -26 L-18 -17 M-74 -6 L-18 3 M-74 14 L-18 23 M74 -26 L18 -17 M74 -6 L18 3 M74 14 L18 23" stroke="#fff" stroke-width="5" opacity=".75" stroke-linecap="round"/>`;
const clip = (c, ok) => `<rect x="-58" y="-76" width="116" height="152" rx="14" fill="${c}"/><rect x="-26" y="-88" width="52" height="24" rx="8" fill="#334155"/>${[-34, 2, 38].map(y => `<path d="M-38 ${y + 4} l8 9 l15 -17" stroke="${ok}" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/><rect x="-6" y="${y - 2}" width="46" height="9" rx="4.5" fill="#fff" opacity=".7"/>`).join('')}`;
const scale = (c, tilt = 0) => `<rect x="-5" y="-70" width="10" height="136" rx="4" fill="${c}"/><rect x="-46" y="60" width="92" height="12" rx="6" fill="${c}"/><g transform="rotate(${tilt} 0 -62)"><rect x="-92" y="-67" width="184" height="10" rx="5" fill="${c}"/>${[-86, 86].map(x => `<path d="M${x} -58 L${x - 26} -6 M${x} -58 L${x + 26} -6" stroke="${c}" stroke-width="4"/><path d="M${x - 34} -6 H${x + 34} Q${x + 30} 22 ${x} 22 Q${x - 30} 22 ${x - 34} -6Z" fill="${c}"/>`).join('')}</g>`;
const sun = c => `<circle r="34" fill="${c}"/>${Array.from({ length: 12 }, (_, i) => `<rect x="-4" y="-62" width="8" height="18" rx="4" fill="${c}" transform="rotate(${i * 30})"/>`).join('')}`;
const plant = (a, b) => `<path d="M0 60 C0 20 0 0 0 -34" stroke="${a}" stroke-width="8" fill="none" stroke-linecap="round"/><ellipse cx="-30" cy="-16" rx="32" ry="15" fill="${a}" transform="rotate(-35 -30 -16)"/><ellipse cx="30" cy="-36" rx="32" ry="15" fill="${a}" transform="rotate(35 30 -36)"/><path d="M-34 58 H34 L26 96 H-26Z" fill="${b}"/>`;
const mountain = (a, b, flag) => `<path d="M-110 80 L-26 -50 L34 36 L56 4 L116 80Z" fill="${a}"/><path d="M-26 -50 L-8 -24 L-26 -30 L-44 -22Z" fill="#fff" opacity=".85"/><path d="M-110 80 H116 V90 H-110Z" fill="${b}"/><path d="M-26 -50 V-96" stroke="#fff" stroke-width="5"/><path d="M-26 -96 L10 -84 L-26 -72Z" fill="${flag}"/>`;
const compass = c => `<circle r="62" fill="none" stroke="${c}" stroke-width="10"/><path d="M0 -46 L14 0 L0 46 L-14 0Z" fill="${c}"/><path d="M0 -46 L14 0 L-14 0Z" fill="#fff" opacity=".85"/><circle r="6" fill="#fff"/>`;
const mask = c => `<path d="M-70 -50 Q0 -78 70 -50 Q76 20 38 56 Q0 80 -38 56 Q-76 20 -70 -50Z" fill="${c}"/><ellipse cx="-28" cy="-14" rx="16" ry="10" fill="#0f172a"/><ellipse cx="28" cy="-14" rx="16" ry="10" fill="#0f172a"/><path d="M-26 30 Q0 50 26 30" stroke="#0f172a" stroke-width="6" fill="none" stroke-linecap="round"/>`;
const strings = c => `${[-52, 0, 52].map(x => `<line x1="${x}" y1="-130" x2="${x * 0.6}" y2="-60" stroke="${c}" stroke-width="3" opacity=".8"/>`).join('')}<rect x="-70" y="-136" width="140" height="10" rx="5" fill="${c}"/>`;
const mic = c => `<rect x="-20" y="-70" width="40" height="76" rx="20" fill="${c}"/><path d="M-36 -8 Q-36 36 0 36 Q36 36 36 -8" stroke="${c}" stroke-width="8" fill="none" stroke-linecap="round"/><rect x="-5" y="36" width="10" height="34" fill="${c}"/><rect x="-30" y="68" width="60" height="9" rx="4" fill="${c}"/>`;
const waves = (c, n = 3) => Array.from({ length: n }, (_, i) => `<path d="M${14 + i * 22} -${14 + i * 12} Q${34 + i * 22} 0 ${14 + i * 22} ${14 + i * 12}" stroke="${c}" stroke-width="7" fill="none" stroke-linecap="round" opacity="${1 - i * 0.22}"/>`).join('');
const layers = (a, b, c) => `<rect x="-82" y="14" width="164" height="38" rx="14" fill="${c}"/><rect x="-66" y="-24" width="132" height="38" rx="14" fill="${b}"/><rect x="-50" y="-62" width="100" height="38" rx="14" fill="${a}"/>`;
const chain = c => `<rect x="-90" y="-22" width="86" height="44" rx="22" fill="none" stroke="${c}" stroke-width="12" transform="rotate(-18 -47 0)"/><rect x="6" y="-22" width="86" height="44" rx="22" fill="none" stroke="${c}" stroke-width="12" stroke-dasharray="70 40" transform="rotate(18 49 0)"/><path d="M-6 -44 L-2 -26 M6 -48 L4 -28 M-14 -40 L-10 -26" stroke="#fff" stroke-width="5" stroke-linecap="round"/>`;
const magnifier = c => `<circle cx="-12" cy="-12" r="46" fill="#fff" opacity=".22" stroke="${c}" stroke-width="12"/><path d="M22 22 L70 70" stroke="${c}" stroke-width="16" stroke-linecap="round"/>`;
const chart = (c, d) => `<rect x="-70" y="10" width="26" height="50" rx="5" fill="${c}"/><rect x="-32" y="-18" width="26" height="78" rx="5" fill="${c}"/><rect x="6" y="-48" width="26" height="108" rx="5" fill="${d}"/><rect x="44" y="-76" width="26" height="136" rx="5" fill="${d}"/><path d="M-80 66 H80" stroke="#fff" stroke-width="5" opacity=".7" stroke-linecap="round"/>`;
const target = (a, b) => `<circle r="64" fill="${a}"/><circle r="46" fill="#fff"/><circle r="30" fill="${a}"/><circle r="14" fill="${b}"/><path d="M0 0 L66 -66" stroke="#fff" stroke-width="6"/><path d="M52 -80 L82 -80 L82 -50 Z" fill="#fff"/>`;
const tree = (a, b) => `<rect x="-9" y="10" width="18" height="70" rx="6" fill="${b}"/><circle cx="-34" cy="-6" r="42" fill="${a}"/><circle cx="34" cy="-6" r="42" fill="${a}"/><circle cy="-42" r="46" fill="${a}"/>${g(0, -10, 0.3, heart('#fff'))}`;
const house = (roof, wall) => `<path d="M-92 -4 L0 -78 L92 -4Z" fill="${roof}"/><rect x="-70" y="-6" width="140" height="84" rx="6" fill="${wall}"/><rect x="-16" y="30" width="32" height="48" rx="6" fill="${roof}"/><rect x="-54" y="14" width="26" height="24" rx="4" fill="#fff" opacity=".8"/><rect x="28" y="14" width="26" height="24" rx="4" fill="#fff" opacity=".8"/>`;
const cubes = (a, b, c) => `<rect x="-86" y="10" width="76" height="76" rx="10" fill="${a}"/><circle cx="-48" cy="48" r="22" fill="#fff" opacity=".85"/><rect x="10" y="10" width="76" height="76" rx="10" fill="${b}"/><path d="M48 24 L72 72 H24Z" fill="#fff" opacity=".85"/><rect x="-38" y="-70" width="76" height="76" rx="10" fill="${c}"/><rect x="-18" y="-50" width="36" height="36" rx="6" fill="#fff" opacity=".85"/>`;
const stones = (a, b, c) => `<ellipse cy="52" rx="86" ry="26" fill="${a}"/><ellipse cy="14" rx="62" ry="22" fill="${b}"/><ellipse cy="-20" rx="38" ry="17" fill="${c}"/><path d="M0 -37 C-4 -64 12 -76 30 -80 C28 -58 16 -42 0 -37Z" fill="#86efac"/>`;
const stairs = (c, d) => `${[0, 1, 2, 3].map(i => `<rect x="${-90 + i * 45}" y="${50 - i * 32}" width="46" height="${40 + i * 32}" rx="4" fill="${i % 2 ? c : d}"/>`).join('')}<path d="M52 -72 V-110" stroke="#fff" stroke-width="5"/><path d="M52 -110 L88 -98 L52 -86Z" fill="#fde047"/>`;
const board = (c, d) => `<rect x="-100" y="-66" width="200" height="124" rx="12" fill="#fff"/><rect x="-100" y="-66" width="200" height="124" rx="12" fill="none" stroke="${c}" stroke-width="8"/><path d="M-76 30 L-40 -4 L-6 16 L40 -34 L76 -20" stroke="${d}" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/><rect x="-80" y="58" width="12" height="40" fill="${c}"/><rect x="68" y="58" width="12" height="40" fill="${c}"/>`;
const thought = c => `<circle cx="-40" cy="-10" r="42" fill="${c}"/><circle cx="14" cy="-34" r="46" fill="${c}"/><circle cx="56" cy="-4" r="38" fill="${c}"/><rect x="-60" y="-14" width="140" height="50" rx="24" fill="${c}"/><circle cx="-62" cy="58" r="12" fill="${c}"/><circle cx="-86" cy="82" r="7" fill="${c}"/>`;
const cycle = (c, d) => `<path d="M-60 -10 A60 60 0 0 1 40 -46" stroke="${c}" stroke-width="14" fill="none" stroke-linecap="round"/><path d="M60 10 A60 60 0 0 1 -40 46" stroke="${d}" stroke-width="14" fill="none" stroke-linecap="round"/><path d="M26 -78 L62 -42 L16 -34Z" fill="${c}"/><path d="M-26 78 L-62 42 L-16 34Z" fill="${d}"/>`;
const nodes = cols => { const pos = Array.from({ length: 8 }, (_, i) => [Math.cos(i * Math.PI / 4) * 84, Math.sin(i * Math.PI / 4) * 70]); return `${pos.map(p => `<line x1="0" y1="0" x2="${p[0]}" y2="${p[1]}" stroke="#fff" stroke-width="4" opacity=".6"/>`).join('')}${pos.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="20" fill="${cols[i % cols.length]}"/>`).join('')}<circle r="36" fill="#fff"/><circle r="22" fill="${cols[0]}"/>`; };
const quad = cols => `<rect x="-86" y="-86" width="80" height="80" rx="18" fill="${cols[0]}"/><rect x="6" y="-86" width="80" height="80" rx="18" fill="${cols[1]}"/><rect x="-86" y="6" width="80" height="80" rx="18" fill="${cols[2]}"/><rect x="6" y="6" width="80" height="80" rx="18" fill="${cols[3]}"/><circle cx="-46" cy="-46" r="20" fill="#fff" opacity=".85"/><path d="M46 -66 L66 -26 H26Z" fill="#fff" opacity=".85"/><rect x="-66" y="26" width="40" height="40" rx="8" fill="#fff" opacity=".85"/><path d="M46 28 L66 46 L46 64 L26 46Z" fill="#fff" opacity=".85"/>`;
const key = c => `<circle cx="-40" cy="0" r="30" fill="none" stroke="${c}" stroke-width="14"/><rect x="-12" y="-7" width="96" height="14" rx="5" fill="${c}"/><rect x="48" y="0" width="12" height="26" rx="3" fill="${c}"/><rect x="68" y="0" width="12" height="20" rx="3" fill="${c}"/>`;
// Two cupped hands, one under the other, carrying whatever is placed above them.
const hands = c => `<path d="M-100 -4 C-100 44 -58 78 -4 78 L-4 50 C-40 46 -66 26 -74 -4Z" fill="${c}"/><path d="M100 -4 C100 44 58 78 4 78 L4 50 C40 46 66 26 74 -4Z" fill="${c}"/><path d="M-66 8 C-52 34 -30 44 -4 46 M66 8 C52 34 30 44 4 46" stroke="#0f766e" stroke-width="5" fill="none" stroke-linecap="round" opacity=".35"/><ellipse cy="86" rx="64" ry="9" fill="#000" opacity=".12"/>`;
const sparkle = (x, y, s, c) => `<path d="M${x} ${y - 12 * s} Q${x} ${y} ${x + 12 * s} ${y} Q${x} ${y} ${x} ${y + 12 * s} Q${x} ${y} ${x - 12 * s} ${y} Q${x} ${y} ${x} ${y - 12 * s}Z" fill="${c}"/>`;

// ── the scenes: [palette, parts], with a part = [function result, x, y, scale, rotation, flip] ───────────────────────────────────────
// Positions are in the 960 x 540 frame; the middle of the picture is (480, 270) and a figure is about 200 units tall at scale 1.
const sk = i => SKIN[i % SKIN.length];
const SCENES = (P, c, d, l) => ({
  // ── courses ──
  'mdkhl-alm-alnfs-alayjabya': ['sun', [[sun(c), 720, 140, 1.5], [person('woman', P[3], sk(0), '#7c3aed'), 470, 270, 2.4], [plant('#86efac', '#a16207'), 700, 380, 1.3], [star(c), 250, 150, 0.8, 15]]],
  'nzra-amyqa-fa-altrbya': ['indigo', [[person('man', '#e0e7ff', sk(1)), 340, 270, 2.1], [person('child', c, sk(0)), 560, 340, 1.9], [magnifier(l), 700, 190, 1.4], [heart(c), 250, 130, 0.5, -12]]],
  'asasyat-alsha-alnfsya': ['teal', [[brain('#fff', '#5eead4'), 400, 270, 1.7], [heart(c), 640, 320, 1.1], [cubes('#fb7185', '#fde047', '#38bdf8'), 760, 400, 0.6]]],
  'alarshad-alasra-w-aljlsa-alarshadya': ['rose', [[person('woman', '#fff', sk(0), '#7c1d4e'), 330, 270, 1.9], [person('man', '#fde68a', sk(2)), 630, 270, 1.9], [bubble(c, 3), 480, 120, 1.0], [heart('#ffe4ec'), 480, 340, 0.55]]],
  'brnamj-alzkaaat-almtadda': ['purple', [[nodes(['#fbbf24', '#34d399', '#38bdf8', '#fb7185', '#f0abfc', '#a3e635', '#fb923c', '#60a5fa']), 480, 270, 1.75]]],
  'mbti': ['indigo', [[quad(['#fbbf24', '#34d399', '#fb7185', '#38bdf8']), 480, 270, 1.65], [sparkle(250, 130, 1.6, l), 0, 0, 1], [sparkle(740, 400, 1.3, c), 0, 0, 1]]],
  'altshkhys-w-alalaj-almstwa-alawl': ['sky', [[clip('#fff', '#16a34a'), 360, 270, 1.8], [brain(c, '#fff'), 620, 250, 1.0], [magnifier(l), 700, 380, 0.9]]],
  'tot': ['gold', [[board('#92400e', '#16a34a'), 440, 250, 1.75], [person('woman', '#fff', sk(2), '#1e3a8a'), 770, 330, 1.7], [star(c), 700, 110, 0.7, 12]]],
  'psychologicalbalance': ['teal', [[stones('#e2e8f0', '#fde68a', '#a7f3d0'), 480, 290, 1.9], [sparkle(280, 150, 1.5, '#fff'), 0, 0, 1], [sparkle(700, 140, 1.2, c), 0, 0, 1]]],
  'nlp': ['purple', [[person('man', '#f5d0fe', sk(1)), 330, 280, 2.1], [gear(c), 620, 200, 1.1], [gear('#fff'), 730, 330, 0.7, 20], [bulb(c, '#fff'), 590, 360, 0.8]]],
  'art-of-speaking-and-influencing': ['rose', [[mic('#fff'), 400, 270, 2.0], [waves(c, 3), 440, 270, 2.0], [bubble('#ffe4ec', 3, '#c0396b'), 700, 160, 0.9], [bubble(c, 2, '#fff'), 760, 350, 0.65, 0, true]]],
  'reparinganaddictiontherapist': ['green', [[chain(l), 400, 260, 1.8], [person('woman', '#d1fae5', sk(0), '#14532d'), 700, 290, 1.7], [sun(c), 780, 110, 0.9]]],
  'life-coach': ['sky', [[mountain('#0c4a6e', '#075985', c), 450, 290, 1.9], [compass(c), 770, 170, 0.9], [star(l), 200, 130, 0.6, 14]]],
  'positive-psychology': ['sun', [[sun('#fff'), 330, 150, 1.2], [person('child', '#fff', sk(0), '#92400e'), 500, 300, 2.3], [plant('#16a34a', '#7c2d12'), 710, 340, 1.5], [heart('#fde047'), 740, 140, 0.6, 12]]],
  'developing-childrens-skills': ['sun', [[cubes('#fb7185', '#38bdf8', '#a3e635'), 340, 300, 1.8], [person('child', '#fff', sk(3), '#7c2d12'), 640, 300, 2.1], [star('#fde047'), 760, 130, 0.9, 10], [star('#fff'), 230, 130, 0.5]]],
  'utism': ['sky', [[puzzle('#fbbf24'), 360, 250, 1.8, -12], [puzzle('#fb7185'), 560, 330, 1.5, 14], [heart('#fff'), 690, 160, 0.9], [sparkle(250, 400, 1.5, '#fff'), 0, 0, 1]]],
  'dark-psychology': ['night', [[mask('#e2e8f0'), 480, 340, 1.9], [strings('#f87171'), 480, 260, 1.0], [sparkle(250, 150, 1.4, '#f87171'), 0, 0, 1]]],
  'special-education': ['green', [[person('woman', '#fff', sk(0), '#064e3b'), 330, 280, 2.0], [person('child', '#fde047', sk(2)), 580, 340, 1.8], [book(c, '#fff'), 740, 160, 0.8], [heart('#d1fae5'), 480, 130, 0.5]]],
  'behavior-modification': ['teal', [[cycle(c, '#fff'), 340, 270, 1.6], [person('child', '#a7f3d0', sk(1)), 650, 320, 1.9], [star(c), 770, 150, 0.8, 12], [star('#fff'), 640, 130, 0.5]]],
  'learning-difficulties': ['indigo', [[book('#fff', '#a5b4fc'), 400, 300, 1.7], [bulb(c, '#fff'), 650, 190, 1.3], [person('child', '#fde68a', sk(0)), 710, 380, 1.1]]],
  'schema-therapy-2': ['purple', [[layers('#f5d0fe', '#d8b4fe', '#c084fc'), 420, 300, 1.7], [key(c), 700, 200, 1.0, -20], [heart('#fff'), 330, 140, 0.5]]],
  'speecht-herapist': ['sun', [[bubble('#fff', 3, '#fb923c'), 400, 190, 1.4], [person('child', '#fde047', sk(3)), 440, 380, 1.5], [person('woman', '#fff', sk(0), '#9a3412'), 720, 300, 1.7], [waves(c, 3), 560, 190, 1.0]]],
  'act': ['green', [[hands('#fff'), 460, 330, 1.7], [heart(c), 460, 278, 0.95], [compass('#d1fae5'), 740, 160, 0.8], [sparkle(240, 150, 1.5, c), 0, 0, 1]]],
  'schema': ['indigo', [[layers('#a5b4fc', '#818cf8', '#6366f1'), 400, 300, 1.7], [brain('#fff', '#a5b4fc'), 700, 230, 1.0], [key(c), 700, 400, 0.8, -15]]],
  'cbt': ['teal', [[thought('#fff'), 330, 230, 1.5], [bulb(c, '#fb923c'), 340, 232, 0.62], [gear(c), 650, 190, 0.9], [heart('#fb7185'), 690, 380, 0.8], [person('man', '#a7f3d0', sk(1)), 330, 410, 0.9]]],
  'dbt': ['purple', [[scale('#fff', -8), 480, 280, 1.6], [heart('#fb7185'), 330, 380, 0.5], [brain(c, '#fff'), 650, 380, 0.5], [sparkle(740, 140, 1.4, c), 0, 0, 1]]],
  'positive-parenting': ['rose', [[person('woman', '#fff', sk(0), '#7c1d4e'), 360, 270, 2.0], [person('child', c, sk(3)), 590, 340, 1.8], [heart('#ffe4ec'), 480, 130, 0.9], [star(c), 720, 170, 0.6, 10]]],
  'clinical-psychology': ['sky', [[brain('#fff', '#7dd3fc'), 380, 260, 1.5], [chart(c, '#fff'), 690, 290, 1.1], [clip('#fff', '#16a34a'), 780, 130, 0.5]]],
  'mental-health': ['green', [[tree('#bbf7d0', '#854d0e'), 460, 280, 1.9], [brain('#fff', '#86efac'), 740, 200, 0.7], [sun(c), 230, 130, 0.9]]],
  'family-counseling': ['rose', [[house('#fff', '#ffe4ec'), 360, 290, 1.7], [person('woman', '#fff', sk(0), '#7c1d4e'), 590, 310, 1.35], [person('man', '#fde68a', sk(2)), 700, 320, 1.35], [person('child', c, sk(3)), 645, 395, 1.0], [heart('#ffe4ec'), 520, 120, 0.7]]],
  // ── bundles (tracks) ──
  'b-1776608174758': ['purple', [[stairs(c, '#f5d0fe'), 420, 300, 1.7], [brain('#fff', '#d8b4fe'), 740, 190, 0.9], [book(c, '#fff'), 740, 380, 0.7]]],
  'b-1774278595776': ['indigo', [[brain('#fff', '#a5b4fc'), 480, 270, 1.6], [heart(c), 250, 200, 0.7], [person('child', '#fde68a', sk(0)), 760, 360, 0.9], [scale('#a5b4fc', 6), 720, 160, 0.55]]],
  'b-1774349853262': ['sky', [[clip('#fff', '#16a34a'), 340, 270, 1.6], [thought('#fff'), 690, 210, 0.9], [gear(c), 760, 380, 0.6], [magnifier(l), 470, 380, 0.7]]],
  'b-1774353052042': ['teal', [[person('woman', '#fff', sk(0), '#0f766e'), 320, 280, 1.9], [person('man', '#a7f3d0', sk(2)), 650, 290, 1.9], [heart(c), 485, 150, 0.8], [brain('#fff', '#5eead4'), 485, 390, 0.5]]],
  'b-1774356299214': ['night', [[layers('#fda4af', '#f87171', '#ef4444'), 380, 300, 1.7], [key(c), 700, 190, 1.0, -15], [brain('#e2e8f0', '#94a3b8'), 720, 390, 0.6]]],
  'b-1774358781323': ['sun', [[bubble('#fff', 3, '#fb923c'), 360, 190, 1.2], [puzzle('#fff'), 640, 190, 1.0, 10], [person('child', '#fde047', sk(3)), 380, 390, 1.4], [person('woman', '#fff', sk(0), '#9a3412'), 700, 370, 1.4]]],
  'b-1774367092041': ['gold', [[mountain('#92400e', '#78350f', '#fff'), 440, 300, 1.8], [sun('#fff'), 770, 140, 1.1], [compass(c), 750, 380, 0.7]]],
});

function svg(slug, scene) {
  const [paletteName, parts] = scene;
  const P = PAL[paletteName];
  const rnd = rng(hash(slug));
  const gid = `bg${hash(slug).toString(36)}`;
  const blobs = Array.from({ length: 5 }, () => `<circle cx="${Math.round(rnd() * W)}" cy="${Math.round(rnd() * H)}" r="${Math.round(60 + rnd() * 150)}" fill="#fff" opacity="${(0.04 + rnd() * 0.07).toFixed(2)}"/>`).join('');
  const dots = Array.from({ length: 14 }, () => `<circle cx="${Math.round(rnd() * W)}" cy="${Math.round(rnd() * H)}" r="${(2 + rnd() * 4).toFixed(1)}" fill="#fff" opacity=".35"/>`).join('');
  const body = parts.map(p => g(p[1], p[2], p[3], p[0], p[4] || 0, p[5] || false)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${P[0]}"/><stop offset="1" stop-color="${P[1]}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#${gid})"/>${blobs}<circle cx="480" cy="290" r="230" fill="#fff" opacity=".10"/><circle cx="480" cy="290" r="170" fill="#fff" opacity=".08"/>${dots}${body}</svg>`;
}

// The accent colours of a scene come from its own palette: the table is built once per palette and each scene is read from its own.
const table = {};
for (const name of Object.keys(PAL)) {
  const P = PAL[name];
  for (const [slug, scene] of Object.entries(SCENES(P, P[2], P[3], P[4]))) if (scene[0] === name) table[slug] = scene;
}

fs.rmSync(OUT, { recursive: true, force: true });
const index = { courses: [], bundles: [] };
const seen = new Set();
for (const [slug, scene] of Object.entries(table)) {
  const kind = slug.startsWith('b-') ? 'bundles' : 'courses';
  const dir = path.join(OUT, kind);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${slug}.svg`), svg(slug, scene));
  index[kind].push({ slug, file: `${kind}/${slug}.svg`, palette: scene[0] });
  seen.add(slug);
}
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 1));
console.log(`wrote ${seen.size} illustrations (${index.courses.length} courses, ${index.bundles.length} bundles) to ${OUT}`);
