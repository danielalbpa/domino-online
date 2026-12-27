import type { CSSProperties } from "react";

export type Tile = [number, number];
export type ArmId = "N" | "E" | "S" | "W";
export interface Placed {
  a: number;
  b: number;
}

// Desenho da metade com a pedra DEITADA (eixo local +x): 6 = 3 colunas
// × 2 fileiras, diagonais do 2 e do 3 viradas. A pedra inteira gira pelo
// ângulo, então os pontos giram junto — em pé o 6 volta a 2 × 3, igual
// à pedra de verdade e ao jogo antigo aprovado.
const PIPS: Record<number, number[]> = {
  0: [],
  1: [4],
  2: [6, 2],
  3: [6, 4, 2],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 1, 2, 6, 7, 8],
};

function Half({ value, size }: { value: number; size: number }) {
  const pips = PIPS[value] ?? [];
  const pip = Math.max(3, size * (value === 1 ? 0.34 : 0.23));
  return (
    <div
      className="relative shrink-0 transition-[width,height] duration-300 ease-out"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {pips.map((pos) => {
        const col = pos % 3;
        const row = Math.floor(pos / 3);
        return (
          <span
            key={pos}
            className="absolute rounded-full"
            style={{
              width: pip,
              height: pip,
              left: `${18 + col * 32}%`,
              top: `${18 + row * 32}%`,
              transform: "translate(-50%, -50%)",
              background:
                "radial-gradient(circle at 35% 30%, #4a3a28, #17100a 70%)",
              boxShadow: "inset 0 1px 2px rgba(0,0,0,.8)",
            }}
          />
        );
      })}
    </div>
  );
}

/** Pedra de marfim: comprimento = length, largura = length/2. a = metade esquerda. */
export function TileView({
  a,
  b,
  length,
  angle = 0,
  style,
  className = "",
}: {
  a: number;
  b: number;
  length: number;
  angle?: number;
  style?: CSSProperties;
  className?: string;
}) {
  const half = length / 2;
  const divider = Math.max(2, length * 0.03);
  const inner = (length - divider) / 2;
  return (
    <div
      role="img"
      aria-label={`Pedra ${a} por ${b}`}
      className={`pointer-events-none relative flex shrink-0 items-center transition-[width,height] duration-300 ease-out ${className}`}
      style={{
        width: length,
        height: half,
        borderRadius: Math.max(4, length * 0.09),
        background:
          "linear-gradient(145deg, #fffaf0 0%, #f5eedd 45%, #e9dcc0 100%)",
        border: "1px solid #b8a888",
        boxShadow:
          "0 3px 6px rgba(20,10,0,.55), inset 0 1px 0 rgba(255,255,255,.9), inset 0 -2px 3px rgba(120,90,40,.35)",
        transform: angle ? `rotate(${angle}deg)` : undefined,
        ...style,
      }}
    >
      <Half value={a} size={inner} />
      <span
        className="shrink-0"
        style={{
          width: divider,
          height: half,
          background: "rgba(40,34,26,.8)",
        }}
      />
      <Half value={b} size={inner} />
      <span
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{
          width: Math.max(4, length * 0.07),
          height: Math.max(4, length * 0.07),
          background:
            "radial-gradient(circle at 35% 30%, #d8d8de, #6a6a72 60%, #2c2c33)",
          boxShadow: "0 1px 2px rgba(0,0,0,.5)",
        }}
      />
    </div>
  );
}

export function TileBack({
  length,
  angle = 0,
  style,
}: {
  length: number;
  angle?: number;
  style?: CSSProperties;
}) {
  const half = length / 2;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none flex shrink-0 items-center justify-center"
      style={{
        width: length,
        height: half,
        borderRadius: Math.max(4, length * 0.09),
        background:
          "linear-gradient(160deg, #fffef8, #efe4c8 70%, #ddcda3)",
        border: "1px solid #c9b98f",
        boxShadow:
          "0 3px 6px rgba(35,16,2,.45), inset 0 2px 2px #fff, inset 0 0 0 3px rgba(255,255,255,.35)",
        transform: angle ? `rotate(${angle}deg)` : undefined,
        ...style,
      }}
    >
      <span
        className="block rotate-45 border border-[rgba(140,110,60,.55)]"
        style={{ width: half * 0.42, height: half * 0.42 }}
      />
    </div>
  );
}

// ---- Layout da cruz: algoritmo estável do jogo antigo aprovado ----
// Cada braço dobra sempre à esquerda e fica no seu quadrante (direita
// sobe pelo canto de cima-direita, cima vai pra esquerda, esquerda
// desce, baixo vai pra direita), sem cruzar o centro nem outro braço,
// com respiro entre fileiras. O caminho de cada pedra já baixada fica
// guardado e nunca muda numa jogada normal: só a pedra nova escolhe
// seguir reto ou dobrar à esquerda. O zoom só afasta durante a mão e
// antecipa o braço mais comprido, encolhendo aos poucos em escala
// uniforme — pedra encostada continua encostada. O desenho final é
// calculado inteiro antes de ir pra tela: a mesa nasce arrumada.

export interface LaidTile {
  a: number;
  b: number;
  arm: ArmId | "center";
  index: number;
  x: number; // centro, em px da tábua
  y: number;
  angle: number; // graus; eixo local +x aponta pra fora do braço
}

export interface BoardLayout {
  tiles: LaidTile[];
  ends: Record<ArmId, { x: number; y: number }>;
  tileLength: number;
  snap: boolean;
}

type DirName = "right" | "left" | "up" | "down";
const ARM_DIR: Record<ArmId, DirName> = {
  E: "right",
  W: "left",
  N: "up",
  S: "down",
};
const DIR_VEC: Record<DirName, [number, number]> = {
  right: [1, 0],
  down: [0, 1],
  left: [-1, 0],
  up: [0, -1],
};
const ARM_ORDER: ArmId[] = ["E", "N", "W", "S"];

interface Rect {
  arm: ArmId | "center";
  idx: number;
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Cand extends Rect {
  cx: number;
  cy: number;
  dir: [number, number];
  along: number;
  across: number;
}
interface ArmState {
  center: [number, number];
  dir: [number, number];
  along: number;
  across: number;
  rect: Rect;
  prevDbl: boolean;
}
interface Placement extends Rect {
  a: number;
  b: number;
  dir: DirName | "center";
}
type Dirs = Record<ArmId, (DirName | null)[]>;

const emptyDirs = (): Dirs => ({ E: [], N: [], W: [], S: [] });

let stableDirs: Dirs = emptyDirs();
let stableSeq: Record<ArmId, string[]> | null = null;
let stablePrev: {
  map: Record<string, Rect>;
  L: number;
  bw: number;
  bh: number;
} | null = null;

function buildLayout(
  center: Tile,
  arms: Record<ArmId, Placed[]>,
  bw: number,
  bh: number,
  L: number,
  dirs: Dirs,
  confined: boolean,
  strict: boolean,
): { placements: Placement[]; dirs: Dirs; L: number; endStates: Record<ArmId, ArmState> } | null {
  const cx = bw / 2;
  const cy = bh / 2;
  const W = L / 2;
  const gap = Math.max(1.5, L * 0.045);
  const clear = Math.max(2.5, L * 0.1);
  const placements: Placement[] = [
    {
      arm: "center",
      idx: -1,
      a: center[0],
      b: center[1],
      dir: "center",
      x: cx - L / 2,
      y: cy - W / 2,
      w: L,
      h: W,
    },
  ];
  const rects: Rect[] = [placements[0] as Rect];

  const overlaps = (c: Rect, exclude: Rect): boolean => {
    for (const o of rects) {
      if (o === exclude) continue;
      const nearCenter = o.arm === "center" || o.idx === 0 || c.idx === 0;
      const pad = nearCenter ? gap * 0.9 : clear;
      if (
        c.x < o.x + o.w + pad &&
        c.x + c.w > o.x - pad &&
        c.y < o.y + o.h + pad &&
        c.y + c.h > o.y - pad
      )
        return true;
    }
    return false;
  };
  const quadrantOk = (arm: ArmId, c: Rect): boolean => {
    if (!confined) return true;
    if (arm === "E") return c.x >= cx + W * 0.7 && c.y + c.h <= cy + L / 2 + 1;
    if (arm === "W") return c.x + c.w <= cx - W * 0.7 && c.y >= cy - L / 2 - 1;
    if (arm === "N") return c.x + c.w <= cx + L / 2 + 1 && c.y + c.h <= cy - W * 0.35;
    return c.x >= cx - L / 2 - 1 && c.y >= cy + W * 0.35;
  };
  const fits = (arm: ArmId, c: Rect, exclude: Rect): boolean => {
    if (c.x < 3 || c.y < 3 || c.x + c.w > bw - 3 || c.y + c.h > bh - 3)
      return false;
    if (!quadrantOk(arm, c)) return false;
    return !overlaps(c, exclude);
  };
  const dirName = (d: [number, number]): DirName =>
    d[0] === 1 ? "right" : d[0] === -1 ? "left" : d[1] === 1 ? "down" : "up";
  const candidate = (
    state: ArmState,
    d: [number, number],
    isTurn: boolean,
    along: number,
    across: number,
  ): Cand => {
    const centerPos: [number, number] = !isTurn
      ? [
          state.center[0] + d[0] * (state.along / 2 + gap + along / 2),
          state.center[1] + d[1] * (state.along / 2 + gap + along / 2),
        ]
      : [
          state.center[0] +
            state.dir[0] * (state.along / 2 - W / 2) +
            d[0] * (state.across / 2 + gap + along / 2),
          state.center[1] +
            state.dir[1] * (state.along / 2 - W / 2) +
            d[1] * (state.across / 2 + gap + along / 2),
        ];
    const w = d[0] !== 0 ? along : across;
    const h = d[0] !== 0 ? across : along;
    return {
      arm: "center",
      idx: 0,
      cx: centerPos[0],
      cy: centerPos[1],
      x: centerPos[0] - w / 2,
      y: centerPos[1] - h / 2,
      w,
      h,
      dir: d,
      along,
      across,
    };
  };

  const outDirs = emptyDirs();
  const states = {} as Record<ArmId, ArmState>;
  const endStates = {} as Record<ArmId, ArmState>;
  for (const arm of ARM_ORDER) {
    const horiz = arm === "W" || arm === "E";
    states[arm] = {
      center: [cx, cy],
      dir: [...DIR_VEC[ARM_DIR[arm]]] as [number, number],
      along: horiz ? L : W,
      across: horiz ? W : L,
      rect: placements[0] as Rect,
      prevDbl: false,
    };
  }
  const tasks: [ArmId, number][] = [];
  for (const arm of ARM_ORDER)
    for (let i = 0; i < arms[arm].length; i++) tasks.push([arm, i]);

  let nodes = 0;
  const dfs = (ti: number): boolean => {
    if (ti >= tasks.length) return true;
    if (++nodes > 30000) return false;
    const [arm, idx] = tasks[ti] as [ArmId, number];
    const state = states[arm];
    const t = arms[arm][idx] as Placed;
    const dbl = t.a === t.b;
    const along = dbl ? W : L;
    const across = dbl ? L : W;
    const left: [number, number] = [state.dir[1], -state.dir[0]];
    const cs = candidate(state, state.dir, false, along, across);
    const ct = candidate(state, left, true, along, across);
    cs.arm = arm;
    cs.idx = idx;
    ct.arm = arm;
    ct.idx = idx;
    const stored = dirs[arm][idx];
    let tries: Cand[];
    if (stored) {
      const c =
        stored === dirName(state.dir)
          ? cs
          : stored === dirName(left)
            ? ct
            : null;
      tries = c ? [c] : [];
    } else {
      tries = [cs, ct];
      // A dobra não cai numa carroça nem logo depois dela, pra
      // carroça ficar atravessada na fileira.
      if (strict && (idx === 0 || dbl || state.prevDbl)) tries = [cs];
      else if (
        idx === arms[arm].length - 1 &&
        fits(arm, cs, state.rect) &&
        fits(arm, ct, state.rect)
      ) {
        const look = (cand: Cand): number => {
          const ns: ArmState = {
            center: [cand.cx, cand.cy],
            dir: cand.dir,
            along,
            across,
            rect: cand,
            prevDbl: dbl,
          };
          rects.push(cand);
          const l2: [number, number] = [cand.dir[1], -cand.dir[0]];
          const n1 = candidate(ns, cand.dir, false, L, W);
          n1.arm = arm;
          n1.idx = idx + 1;
          const n2 = candidate(ns, l2, true, L, W);
          n2.arm = arm;
          n2.idx = idx + 1;
          const ok = fits(arm, n1, cand) || fits(arm, n2, cand) ? 1 : 0;
          rects.pop();
          return ok;
        };
        if (look(ct) > look(cs)) tries = [ct, cs];
      }
    }
    for (const cand of tries) {
      if (!fits(arm, cand, state.rect)) continue;
      rects.push(cand);
      placements.push({
        arm,
        idx,
        a: t.a,
        b: t.b,
        dir: dirName(cand.dir),
        x: cand.x,
        y: cand.y,
        w: cand.w,
        h: cand.h,
      });
      outDirs[arm][idx] = dirName(cand.dir);
      const saved = states[arm];
      states[arm] = {
        center: [cand.cx, cand.cy],
        dir: cand.dir,
        along,
        across,
        rect: cand,
        prevDbl: dbl,
      };
      if (dfs(ti + 1)) {
        endStates[arm] = states[arm];
        return true;
      }
      states[arm] = saved;
      rects.pop();
      placements.pop();
      if (nodes > 30000) return false;
    }
    return false;
  };
  if (!dfs(0)) return null;
  for (const arm of ARM_ORDER)
    if (!endStates[arm]) endStates[arm] = states[arm];
  return { placements, dirs: outDirs, L, endStates };
}

type Built = NonNullable<ReturnType<typeof buildLayout>> & {
  refold?: number;
  cost?: number;
  maxMove?: number;
  snap?: boolean;
};
type PrevLayout = {
  map: Record<string, Rect>;
  L: number;
  bw: number;
  bh: number;
};

function placementAngle(p: Placement): number {
  const base =
    p.dir === "center"
      ? 0
      : (Math.atan2(DIR_VEC[p.dir][1], DIR_VEC[p.dir][0]) * 180) / Math.PI;
  return p.a === p.b && p.dir !== "center" ? base + 90 : base;
}

// Núcleo puro do layout: dada a mesa (e o caminho guardado da jogada
// anterior), escolhe tamanho e dobras. Não mexe no estado estável —
// quem chama decide se confirma. É isso que permite ao destino verde
// rodar a MESMA conta com a pedra hipotética e mostrar exatamente
// onde ela vai cair quando for jogada.
function computeLayout(
  center: Tile,
  arms: Record<ArmId, Placed[]>,
  bw: number,
  bh: number,
  dirs0: Dirs,
  prev: PrevLayout | null,
  newArm: ArmId | null,
): Built | null {
  const resized = prev !== null && (prev.bw !== bw || prev.bh !== bh);
  let prevL: number | null = null;
  let prevMap: Record<string, Rect> | null = null;
  if (prev) {
    const ratio = Math.min(bw / prev.bw, bh / prev.bh);
    prevL = prev.L * ratio;
    prevMap = {};
    for (const [k, q] of Object.entries(prev.map)) {
      prevMap[k] = {
        arm: q.arm,
        idx: q.idx,
        x: (q.x * bw) / prev.bw,
        y: (q.y * bh) / prev.bh,
        w: q.w * ratio,
        h: q.h * ratio,
      };
    }
  }
  const placed =
    1 + ARM_ORDER.reduce((sum, arm) => sum + arms[arm].length, 0);
  const longest = Math.max(...ARM_ORDER.map((arm) => arms[arm].length));
  const n = Math.min(28, placed + 1);
  const minDim = Math.min(bw, bh);
  // Câmera perto como no jogo antigo: pedra grande no começo da mão e
  // afastando bem pouco conforme a mesa enche. O alvo é generoso de
  // propósito — quem manda no tamanho final é a busca de encaixe abaixo
  // (desce de pouquinho até caber sem embolar nem sair da tábua), então
  // a pedra fica do maior tamanho que a tábua aguenta em cada jogada.
  const Lmax = Math.max(56, Math.min(100, minDim / 3.5));
  let Lt = Math.max(Lmax * Math.pow(11 / (n + 10), 0.34), minDim / 8);
  Lt = Math.min(Lt, Math.max(30, minDim / (3.4 + 0.45 * longest)));
  Lt = Math.min(Lmax, Math.max(30, Lt));
  // Durante a mão o tamanho quase não encolhe preventivamente: no
  // máximo 1% por jogada rumo ao alvo, e só desce mais (na busca
  // abaixo) quando a mesa não cabe. Assim a pedra fica grande por
  // mais tempo, o zoom afasta devagar e o destino verde encosta na
  // ponta praticamente na mesma escala das pedras da mesa.
  const LtTarget = Lt;
  if (prevL && !resized) Lt = Math.min(prevL, Math.max(Lt, prevL * 0.99));
  // Continuação exata: se a mesa atual (mesmo tamanho, mesmas dobras)
  // comporta a pedra nova encostada na ponta, esse é o layout final —
  // nenhuma pedra já baixada se mexe e o zoom não encolhe. É isso que
  // faz o destino verde, calculado sobre a mesa que está na tela,
  // coincidir com onde a pedra realmente cai. Só vale enquanto o
  // tamanho atual está perto do alvo do zoom; muito acima dele os
  // braços batem no canto da tábua e o destino some, então a busca
  // abaixo encolhe/redobra como antes.
  if (prev && prevL && !resized && prevL <= Math.max(LtTarget * 1.12, 30)) {
    const exact =
      buildLayout(center, arms, bw, bh, prevL, dirs0, true, true) ??
      buildLayout(center, arms, bw, bh, prevL, dirs0, true, false) ??
      buildLayout(center, arms, bw, bh, prevL, dirs0, false, false);
    if (exact) return exact;
  }
  const Ls: number[] = [];
  for (let a = 0; a < 80; a++) {
    const L = Lt * Math.pow(0.965, a);
    if (L < 25) break;
    Ls.push(L);
  }
  if (!Ls.length) Ls.push(Math.max(12, Lt));

  const tryBuild = (Lv: number, dirs: Dirs, confined: boolean): Built | null =>
    buildLayout(center, arms, bw, bh, Lv, dirs, confined, true) ??
    buildLayout(center, arms, bw, bh, Lv, dirs, confined, false);
  const disruption = (res: Built): number => {
    if (!prevMap) return Math.max(0, Lt - res.L) * 7;
    let maxd = 0;
    let sum = 0;
    let cnt = 0;
    for (const p of res.placements) {
      const q = prevMap[`${p.arm}:${p.idx}`];
      if (!q) continue;
      const d = Math.hypot(
        p.x + p.w / 2 - (q.x + q.w / 2),
        p.y + p.h / 2 - (q.y + q.h / 2),
      );
      if (d > maxd) maxd = d;
      sum += d;
      cnt++;
    }
    res.maxMove = maxd;
    // Encolher a pedra custa caro: prefere redobrar a ponta do braço
    // (pedras se ajeitam) a deixar a mesa miúda no meio da tábua.
    return (
      maxd * 0.6 +
      1.2 * (cnt ? sum / cnt : 0) +
      Math.max(0, Lt - res.L) * 7 +
      Math.max(0, 30 - res.L) * 4
    );
  };

  const ms = [0];
  if (newArm) {
    const len = arms[newArm].length;
    for (const m of [1, 2, 3, 4, 6, 9, len])
      if (m >= 1 && m <= len && !ms.includes(m)) ms.push(m);
  }
  const candidates: Built[] = [];
  for (const m of ms) {
    let dirs = dirs0;
    if (m > 0 && newArm) {
      dirs = {
        E: [...dirs0.E],
        N: [...dirs0.N],
        W: [...dirs0.W],
        S: [...dirs0.S],
      };
      for (let i = arms[newArm].length - m; i < arms[newArm].length; i++)
        dirs[newArm][i] = null;
    }
    for (const Lv of Ls) {
      const r = tryBuild(Lv, dirs, true);
      if (r) {
        r.refold = m;
        r.cost = disruption(r);
        candidates.push(r);
        break;
      }
    }
  }
  let best: Built | null = null;
  if (candidates.length) {
    candidates.sort((x, y) => (x.cost ?? 0) - (y.cost ?? 0));
    best = candidates[0] ?? null;
  } else {
    best = buildLayout(center, arms, bw, bh, Math.min(27, Lt), dirs0, false, false);
    for (let L2 = 24; !best && L2 >= 12; L2 -= 2)
      best = buildLayout(center, arms, bw, bh, L2, dirs0, false, false);
    if (!best) {
      const free = emptyDirs();
      for (let L3 = Lt; !best && L3 >= 12; L3 *= 0.94)
        best = buildLayout(center, arms, bw, bh, L3, free, L3 > 26, false);
      if (best) best.snap = true;
    }
  }
  if (best) {
    if ((best.refold ?? 0) > 0 && (best.maxMove ?? 0) > best.L * 0.6)
      best.snap = true;
    if (resized || !prev) best.snap = true;
  }
  return best;
}

export function layoutBoard(
  center: Tile,
  arms: Record<ArmId, Placed[]>,
  bw: number,
  bh: number,
): BoardLayout {
  const seq = {} as Record<ArmId, string[]>;
  let prefixOk = stableSeq !== null;
  let newArm: ArmId | null = null;
  let grew = 0;
  for (const arm of ARM_ORDER) {
    seq[arm] = arms[arm].map((t) => `${t.a}-${t.b}`);
    if (prefixOk && stableSeq) {
      const prevSeq = stableSeq[arm];
      if (seq[arm].length < prevSeq.length) prefixOk = false;
      else {
        for (let i = 0; i < prevSeq.length; i++)
          if (seq[arm][i] !== prevSeq[i]) prefixOk = false;
        if (seq[arm].length > prevSeq.length) {
          grew += seq[arm].length - prevSeq.length;
          newArm = arm;
        }
      }
    }
  }
  let dirs0 = stableDirs;
  let prev = stablePrev;
  if (!prefixOk || grew > 1) {
    dirs0 = emptyDirs();
    prev = null;
    newArm = null;
  }
  const best = computeLayout(center, arms, bw, bh, dirs0, prev, newArm);
  if (!best) {
    // Último recurso: só a carroça do meio, nunca embolar.
    const L = Math.min(64, Math.min(bw, bh) / 4.8);
    stableDirs = emptyDirs();
    stableSeq = seq;
    stablePrev = null;
    return {
      tiles: [
        { a: center[0], b: center[1], arm: "center", index: 0, x: bw / 2, y: bh / 2, angle: 0 },
      ],
      ends: {
        N: { x: bw / 2, y: bh / 2 - L },
        E: { x: bw / 2 + L, y: bh / 2 },
        S: { x: bw / 2, y: bh / 2 + L },
        W: { x: bw / 2 - L, y: bh / 2 },
      },
      tileLength: L,
      snap: true,
    };
  }
  stableDirs = best.dirs;
  stableSeq = seq;
  const map: Record<string, Rect> = {};
  for (const p of best.placements) map[`${p.arm}:${p.idx}`] = p;
  stablePrev = { map, L: best.L, bw, bh };

  const L = best.L;
  const gap = Math.max(1.5, L * 0.045);
  const ends = {} as Record<ArmId, { x: number; y: number }>;
  for (const arm of ARM_ORDER) {
    const st = best.endStates[arm];
    const dist = st.along / 2 + gap + L / 2;
    ends[arm] = {
      x: st.center[0] + st.dir[0] * dist,
      y: st.center[1] + st.dir[1] * dist,
    };
  }
  return {
    tiles: best.placements.map((p) => ({
      a: p.a,
      b: p.b,
      arm: p.arm,
      index: p.idx,
      x: p.x + p.w / 2,
      y: p.y + p.h / 2,
      angle: placementAngle(p),
    })),
    ends,
    tileLength: L,
    snap: !!best.snap,
  };
}

export interface Ghost {
  x: number; // centro, em px da tábua
  y: number;
  w: number; // pegada final da pedra (já na orientação do braço)
  h: number;
  angle: number;
  length: number;
  a: number;
  b: number;
}

// Onde a pedra escolhida cai se for jogada neste braço. O fantasma é
// calculado sobre a mesa que está NA TELA (mesmo tamanho de pedra,
// mesmas dobras guardadas): a pedra nova encosta ponta com ponta na
// ponta aberta — ou no lado livre da carroça do meio — sem vão, sem
// sobrepor pedra já jogada e dentro da tábua. Como o layout da jogada
// prefere a continuação exata (ver computeLayout), a pedra cai
// exatamente onde o fantasma está. Pedra que não encaixa na ponta não
// ganha destino nenhum.
export function ghostPlacement(
  center: Tile,
  arms: Record<ArmId, Placed[]>,
  bw: number,
  bh: number,
  arm: ArmId,
  tile: Tile,
): Ghost | null {
  const last = arms[arm][arms[arm].length - 1];
  const endValue = last ? last.b : center[0];
  if (tile[0] !== endValue && tile[1] !== endValue) return null;
  const placed: Placed =
    tile[0] === endValue
      ? { a: tile[0], b: tile[1] }
      : { a: tile[1], b: tile[0] };
  const idx = arms[arm].length;
  const dbl = placed.a === placed.b;

  const toGhost = (c: Cand, length: number): Ghost => ({
    x: c.cx,
    y: c.cy,
    w: c.w,
    h: c.h,
    angle: placementAngle({
      arm,
      idx,
      a: placed.a,
      b: placed.b,
      dir:
        c.dir[0] === 1
          ? "right"
          : c.dir[0] === -1
            ? "left"
            : c.dir[1] === 1
              ? "down"
              : "up",
      x: c.x,
      y: c.y,
      w: c.w,
      h: c.h,
    }),
    length,
    a: placed.a,
    b: placed.b,
  });

  if (stablePrev && stablePrev.bw === bw && stablePrev.bh === bh) {
    const L = stablePrev.L;
    const W = L / 2;
    const cx = bw / 2;
    const cy = bh / 2;
    const rects = Object.values(stablePrev.map);
    const endRect = last
      ? stablePrev.map[`${arm}:${idx - 1}`]
      : stablePrev.map["center:-1"];
    if (endRect) {
      const horiz = arm === "W" || arm === "E";
      const lastDbl = last ? last.a === last.b : false;
      const state: ArmState = {
        center: [endRect.x + endRect.w / 2, endRect.y + endRect.h / 2],
        dir: last
          ? ([...DIR_VEC[stableDirs[arm][idx - 1] ?? ARM_DIR[arm]]] as [
              number,
              number,
            ])
          : ([...DIR_VEC[ARM_DIR[arm]]] as [number, number]),
        along: last ? (lastDbl ? W : L) : horiz ? L : W,
        across: last ? (lastDbl ? L : W) : horiz ? W : L,
        rect: endRect,
        prevDbl: lastDbl,
      };
      const quadrantOk = (c: Rect): boolean => {
        if (arm === "E") return c.x >= cx + W * 0.7 && c.y + c.h <= cy + L / 2 + 1;
        if (arm === "W") return c.x + c.w <= cx - W * 0.7 && c.y >= cy - L / 2 - 1;
        if (arm === "N") return c.x + c.w <= cx + L / 2 + 1 && c.y + c.h <= cy - W * 0.35;
        return c.x >= cx - L / 2 - 1 && c.y >= cy + W * 0.35;
      };
      const fitsAt = (
        c: Cand,
        len: number,
        extra: Rect[],
        mode: "strict" | "relaxed" = "strict",
      ): boolean => {
        if (c.x < 3 || c.y < 3 || c.x + c.w > bw - 3 || c.y + c.h > bh - 3)
          return false;
        if (mode === "strict" && !quadrantOk(c)) return false;
        const gap = Math.max(1.5, len * 0.045);
        const clear = Math.max(2.5, len * 0.1);
        for (const o of [...rects, ...extra]) {
          if (o === endRect) continue;
          const nearCenter = o.arm === "center" || o.idx === 0 || c.idx === 0;
          const pad =
            mode === "relaxed" ? 0.5 : nearCenter ? gap * 0.9 : clear;
          if (
            c.x < o.x + o.w + pad &&
            c.x + c.w > o.x - pad &&
            c.y < o.y + o.h + pad &&
            c.y + c.h > o.y - pad
          )
            return false;
        }
        return true;
      };
      const makeCand = (
        st: ArmState,
        d: [number, number],
        isTurn: boolean,
        len: number,
        asDbl: boolean = dbl,
      ): Cand => {
        const w2 = len / 2;
        const along = asDbl ? w2 : len;
        const across = asDbl ? len : w2;
        const gap = Math.max(1.5, L * 0.045);
        const centerPos: [number, number] = !isTurn
          ? [
              st.center[0] + d[0] * (st.along / 2 + gap + along / 2),
              st.center[1] + d[1] * (st.along / 2 + gap + along / 2),
            ]
          : [
              st.center[0] +
                st.dir[0] * (st.along / 2 - W / 2) +
                d[0] * (st.across / 2 + gap + along / 2),
              st.center[1] +
                st.dir[1] * (st.along / 2 - W / 2) +
                d[1] * (st.across / 2 + gap + along / 2),
            ];
        const w = d[0] !== 0 ? along : across;
        const h = d[0] !== 0 ? across : along;
        return {
          arm,
          idx,
          cx: centerPos[0],
          cy: centerPos[1],
          x: centerPos[0] - w / 2,
          y: centerPos[1] - h / 2,
          w,
          h,
          dir: d,
          along,
          across,
        };
      };
      const left: [number, number] = [state.dir[1], -state.dir[0]];
      // Mesma ordem de tentativa do layout da jogada: reto primeiro,
      // dobra à esquerda depois; dobra não cai em carroça nem logo
      // depois dela; se os dois cabem, prefere o que deixa saída pra
      // próxima pedra.
      for (const factor of [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64, 0.58]) {
        const len = L * factor;
        const cs = makeCand(state, state.dir, false, len);
        const ct = makeCand(state, left, true, len);
        let order = [cs, ct];
        if (idx === 0 || dbl || state.prevDbl) order = [cs, ct].slice(0, 1).concat(ct);
        else if (fitsAt(cs, len, []) && fitsAt(ct, len, [])) {
          const look = (cand: Cand): number => {
            const ns: ArmState = {
              center: [cand.cx, cand.cy],
              dir: cand.dir,
              along: cand.along,
              across: cand.across,
              rect: cand,
              prevDbl: dbl,
            };
            const l2: [number, number] = [cand.dir[1], -cand.dir[0]];
            const n1 = makeCand(ns, cand.dir, false, len, false);
            const n2 = makeCand(ns, l2, true, len, false);
            return fitsAt(n1, len, [cand]) || fitsAt(n2, len, [cand]) ? 1 : 0;
          };
          if (look(ct) > look(cs)) order = [ct, cs];
        }
        // Antes de encolher o fantasma, aceita encostar no tamanho da
        // mesa mesmo cruzando um pouquinho o quadrante do braço ou
        // chegando perto de outra fileira — continua encostado na
        // ponta, dentro da tábua e sem sobrepor pedra jogada.
        for (const mode of ["strict", "relaxed"] as const)
          for (const cand of order)
            if (fitsAt(cand, len, [], mode)) return toGhost(cand, len);
      }
      // Nem menorzinha encosta sem embolar no desenho atual: tenta o
      // layout da próxima jogada (que encolhe/redobra pra caber), mas
      // só mostra se, sobre a mesa da tela, ele também ficar
      // encostado na ponta e sem sobrepor pedra jogada. Senão, nenhum
      // destino — nunca um flutuando ou embolado.
      const hypo: Record<ArmId, Placed[]> = {
        N: arms.N,
        E: arms.E,
        S: arms.S,
        W: arms.W,
      };
      hypo[arm] = [...arms[arm], placed];
      const best = computeLayout(center, hypo, bw, bh, stableDirs, stablePrev, arm);
      const hp = best?.placements.find((q) => q.arm === arm && q.idx === idx);
      if (best && hp) {
        const dx = Math.max(
          0,
          Math.max(hp.x - (endRect.x + endRect.w), endRect.x - (hp.x + hp.w)),
        );
        const dy = Math.max(
          0,
          Math.max(hp.y - (endRect.y + endRect.h), endRect.y - (hp.y + hp.h)),
        );
        const overlapsNow = rects.some(
          (o) =>
            hp.x < o.x + o.w - 0.5 &&
            hp.x + hp.w > o.x + 0.5 &&
            hp.y < o.y + o.h - 0.5 &&
            hp.y + hp.h > o.y + 0.5,
        );
        if (
          !overlapsNow &&
          Math.hypot(dx, dy) <= 5 &&
          hp.x >= 0 &&
          hp.y >= 0 &&
          hp.x + hp.w <= bw &&
          hp.y + hp.h <= bh
        )
          return {
            x: hp.x + hp.w / 2,
            y: hp.y + hp.h / 2,
            w: hp.w,
            h: hp.h,
            angle: placementAngle(hp),
            length: best.L,
            a: hp.a,
            b: hp.b,
          };
      }
      return null;
    }
  }

  // Sem mesa estável guardada (primeira renderização): conta do
  // layout hipotético, como antes.
  const hypo: Record<ArmId, Placed[]> = {
    N: arms.N,
    E: arms.E,
    S: arms.S,
    W: arms.W,
  };
  hypo[arm] = [...arms[arm], placed];
  const best = computeLayout(center, hypo, bw, bh, stableDirs, stablePrev, arm);
  if (!best) return null;
  const p = best.placements.find((q) => q.arm === arm && q.idx === idx);
  if (!p) return null;
  return {
    x: p.x + p.w / 2,
    y: p.y + p.h / 2,
    w: p.w,
    h: p.h,
    angle: placementAngle(p),
    length: best.L,
    a: p.a,
    b: p.b,
  };
}
