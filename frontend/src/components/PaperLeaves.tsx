import { useId, type ReactNode } from 'react';

/**
 * Decorative paper-cut artwork for the signed-out pages: stacked paper sheets with a wavy,
 * shaded edge in front of layered tropical foliage (monstera, spiky palm fronds, blades).
 * Pure SVG in the Midnight Fern colours, drawn in code, so there is no image file to ship.
 * Decoration only: aria-hidden, not focusable.
 *
 *  variant="wave"  desktop: the white sheet melts into the form column; foliage sits behind the cut
 *  variant="full"  mobile: foliage fills the card behind the frosted-glass form
 */

/* ---------- leaf shapes ---------- */

/** Pointed leaf (lanceolate): base at (0,0), tip at (0,-length). */
function Blade({
  x, y, angle, length, width, fill, vein, opacity = 1,
}: { x: number; y: number; angle: number; length: number; width: number; fill: string; vein?: string; opacity?: number }) {
  const w = width;
  const d = `M0 0 C ${w} ${-length * 0.25} ${w * 0.7} ${-length * 0.75} 0 ${-length} C ${-w * 0.7} ${-length * 0.75} ${-w} ${-length * 0.25} 0 0 Z`;
  return (
    <g transform={`translate(${x} ${y}) rotate(${angle})`} opacity={opacity}>
      <path d={d} fill={fill} />
      {vein ? <path d={`M0 0 L0 ${-length * 0.96}`} stroke={vein} strokeWidth={1.4} fill="none" /> : null}
    </g>
  );
}

/** Spiky palm frond: a curved rachis with long, narrow, pointed leaflets fanning to both sides. */
function Palm({
  x, y, angle, length, leaflets, spread, fill, shade, opacity = 1,
}: { x: number; y: number; angle: number; length: number; leaflets: number; spread: number; fill: string; shade: string; opacity?: number }) {
  const bend = length * 0.16;
  const parts: ReactNode[] = [];
  for (let i = 1; i <= leaflets; i++) {
    const t = i / leaflets;
    const px = 2 * (1 - t) * t * bend;
    const py = -t * length;
    const l = spread * (0.35 + Math.sin(Math.PI * Math.min(1, t * 1.05)) * 0.85); // longest in the middle
    for (const side of [-1, 1]) {
      const a = side * (74 - t * 38);
      parts.push(
        <Blade key={`${i}:${side}`} x={px} y={py} angle={a} length={l} width={Math.max(2.6, l * 0.075)} fill={i % 2 ? fill : shade} />,
      );
    }
  }
  return (
    <g transform={`translate(${x} ${y}) rotate(${angle})`} opacity={opacity}>
      <path d={`M0 0 Q ${bend} ${-length / 2} 0 ${-length}`} stroke={shade} strokeWidth={3} fill="none" />
      {parts}
    </g>
  );
}

/** Broad monstera leaf with oval holes and marginal slits. */
function Monstera({
  x, y, angle, size, fill, hole, opacity = 1,
}: { x: number; y: number; angle: number; size: number; fill: string; hole: string; opacity?: number }) {
  const s = size;
  const body = `M0 0 C ${-0.95 * s} ${-0.05 * s} ${-1.1 * s} ${-0.95 * s} ${-0.2 * s} ${-1.1 * s} Q 0 ${-1.2 * s} ${0.2 * s} ${-1.1 * s} C ${1.1 * s} ${-0.95 * s} ${0.95 * s} ${-0.05 * s} 0 0 Z`;
  const holes = [
    [-0.42, -0.42, 0.07, 0.15, -18], [0.42, -0.42, 0.07, 0.15, 18],
    [-0.5, -0.7, 0.06, 0.13, -28], [0.5, -0.7, 0.06, 0.13, 28],
    [-0.28, -0.86, 0.05, 0.1, -12], [0.28, -0.86, 0.05, 0.1, 12],
  ];
  return (
    <g transform={`translate(${x} ${y}) rotate(${angle})`} opacity={opacity}>
      <path d={body} fill={fill} />
      <path d={`M0 0 L0 ${-1.05 * s}`} stroke={hole} strokeWidth={2} opacity={0.8} />
      {holes.map(([hx, hy, rx, ry, rot], i) => (
        <ellipse key={i} cx={hx * s} cy={hy * s} rx={rx * s} ry={ry * s} transform={`rotate(${rot} ${hx * s} ${hy * s})`} fill={hole} opacity={0.85} />
      ))}
    </g>
  );
}

/* ---------- paper sheets ---------- */

/**
 * One sheet: everything left of a wavy edge. Overscans top/bottom so shifting a sheet
 * vertically never exposes a gap. `o` is how far right the edge sits.
 */
const sheet = (o: number) =>
  `M0 -60 H${o + 70} C${o + 150} -10 ${o + 190} 110 ${o + 100} 210 S${o - 20} 300 ${o + 40} 400 S${o + 170} 470 ${o + 90} 570 S${o - 50} 650 ${o + 10} 730 S${o + 80} 800 ${o + 30} 860 H0 Z`;

const SHEETS = [
  { o: 240, dy: 8, base: '#c9d1cc', rim: '#7f8c85' },
  { o: 214, dy: -14, base: '#d6dcd8', rim: '#8f9b94' },
  { o: 188, dy: 16, base: '#e3e8e5', rim: '#a0aba5' },
  { o: 162, dy: -10, base: '#eef1ef', rim: '#b0bab4' },
  { o: 136, dy: 12, base: '#f7f9f8', rim: '#c3cbc6' },
  { o: 110, dy: -6, base: '#ffffff', rim: '#d5dbd7' },
];

/* ---------- foliage composition (640 x 800) ---------- */

const C = { hi: '#4d7b73', mid: '#3a665e', deep: '#27524b', dark: '#17322e', black: '#0a1412' };

function Foliage() {
  return (
    <>
      {/* back: big soft monstera leaves, low contrast */}
      <Monstera x={470} y={250} angle={-18} size={300} fill={C.deep} hole={C.dark} opacity={0.95} />
      <Monstera x={380} y={120} angle={-48} size={210} fill={C.dark} hole={C.black} opacity={0.9} />

      {/* middle: spiky palm fronds radiating up and to the left out of the lower right */}
      <Palm x={600} y={560} angle={-62} length={470} leaflets={19} spread={190} fill={C.mid} shade={C.deep} />
      <Palm x={560} y={640} angle={-40} length={520} leaflets={21} spread={210} fill={C.deep} shade={C.dark} />
      <Palm x={620} y={470} angle={-80} length={420} leaflets={17} spread={170} fill={C.hi} shade={C.mid} opacity={0.85} />
      <Palm x={520} y={700} angle={-14} length={500} leaflets={20} spread={200} fill={C.mid} shade={C.deep} />

      {/* front: dark blades and a hanging frond at the bottom */}
      <Blade x={470} y={810} angle={-28} length={380} width={46} fill={C.dark} vein={C.black} />
      <Blade x={560} y={820} angle={8} length={330} width={40} fill={C.black} vein={C.dark} opacity={0.9} />
      <Palm x={430} y={840} angle={-6} length={430} leaflets={16} spread={150} fill={C.dark} shade={C.black} />
    </>
  );
}

interface Props {
  variant: 'wave' | 'full';
  className?: string;
}

export function PaperLeaves({ variant, className = '' }: Props) {
  const uid = useId().replace(/:/g, '');
  const wave = variant === 'wave';

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox={wave ? '0 0 640 800' : '0 0 400 800'}
      preserveAspectRatio={wave ? 'xMinYMid slice' : 'xMidYMid slice'}
      className={className}
    >
      <defs>
        {/* shadow cast by each sheet onto what is behind it */}
        <filter id={`sheet-${uid}`} x="-25%" y="-5%" width="150%" height="110%">
          <feDropShadow dx="-8" dy="6" stdDeviation="8" floodColor="#0a1412" floodOpacity="0.42" />
        </filter>
        {/* shadow of the leaves on each other */}
        <filter id={`leaf-${uid}`} x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="3" dy="7" stdDeviation="5" floodColor="#0a1412" floodOpacity="0.45" />
        </filter>
        <filter id={`soft-${uid}`}>
          <feGaussianBlur stdDeviation={wave ? 0.4 : 2.2} />
        </filter>
        <linearGradient id={`bg-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#27524b" />
          <stop offset="1" stopColor="#0a1412" />
        </linearGradient>
        {/* darkens the cavity toward the bottom, like the deep cut in the reference */}
        <radialGradient id={`deep-${uid}`} cx="0.55" cy="0.85" r="0.7">
          <stop offset="0" stopColor="#0a1412" stopOpacity="0.65" />
          <stop offset="1" stopColor="#0a1412" stopOpacity="0" />
        </radialGradient>
        {SHEETS.map((s, i) => (
          <linearGradient key={i} id={`paper-${uid}-${i}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor={s.base} />
            <stop offset="0.86" stopColor={s.base} />
            <stop offset="1" stopColor={s.rim} />
          </linearGradient>
        ))}
      </defs>

      <rect width="640" height="800" fill={`url(#bg-${uid})`} />

      <g filter={`url(#soft-${uid})`} transform={wave ? undefined : 'translate(-150 0) scale(1.05)'}>
        <g filter={`url(#leaf-${uid})`}>
          <Foliage />
        </g>
        <rect width="640" height="800" fill={`url(#deep-${uid})`} />
      </g>

      {wave ? (
        /* paper sheets rear to front; the front one is plain white so it merges with the form panel */
        SHEETS.map((s, i) => (
          <path
            key={i}
            d={sheet(s.o)}
            transform={`translate(0 ${s.dy})`}
            fill={`url(#paper-${uid}-${i})`}
            filter={`url(#sheet-${uid})`}
          />
        ))
      ) : (
        /* mobile: soft light "fog" at the top so the glass card reads against the leaves */
        <rect width="640" height="320" fill="#dcebe6" opacity="0.28" />
      )}
    </svg>
  );
}

/** Blurred leaf shapes behind the whole page (the soft green haze in the reference). */
export function BackdropHaze() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden bg-[#eef3f1]">
      <div className="absolute -left-24 top-10 h-80 w-80 rotate-12 rounded-[60%_40%_70%_30%] bg-fern-300/50 blur-3xl" />
      <div className="absolute right-0 top-1/3 h-96 w-72 -rotate-12 rounded-[40%_60%_30%_70%] bg-fern-500/30 blur-3xl" />
      <div className="absolute -bottom-20 left-1/4 h-72 w-96 rotate-6 rounded-[50%] bg-fern-300/40 blur-3xl" />
    </div>
  );
}
