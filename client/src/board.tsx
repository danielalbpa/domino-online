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
  seg: number; // pedras já postas no trecho atual
  folds: number; // dobras já feitas neste braço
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
  minFirst = 0,
  minSeg = 0,
  outward = false,
): { placements: Placement[]; dirs: Dirs; L: number; endStates: Record<ArmId, ArmState> } | null {
  const cx = bw / 2;
  const cy = bh / 2;
  const W = L / 2;
  const gap = Math.max(1.2, L * 0.035);
  const clear = Math.max(2, L * 0.07);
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
      seg: 0,
      folds: 0,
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
    // Regra da mesa: cada ponta põe pelo menos 4 peças retas antes de
    // dobrar (minFirst no trecho inicial, minSeg nos seguintes) e a
    // dobra é sempre pra fora, no próprio canto: depois da primeira,
    // só dobra de novo já perto da borda pra onde o trecho caminha —
    // nunca volta pra dentro embolando no centro (o laço da direita).
    const turnAllowed =
      (state.folds === 0 ? idx >= minFirst : state.seg >= minSeg) &&
      (!outward ||
        state.folds === 0 ||
        (state.center[0] - cx) * state.dir[0] +
          (state.center[1] - cy) * state.dir[1] >
          (state.dir[0] !== 0 ? bw : bh) * 0.24);
    let tries: Cand[];
    if (stored) {
      const c =
        stored === dirName(state.dir)
          ? cs
          : stored === dirName(left) && turnAllowed
            ? ct
            : null;
      tries = c ? [c] : [];
    } else {
      // Reto primeiro, sempre: a dobra só entra quando seguir reto não
      // cabe (nada de dobrar cedo por preferência).
      tries = [cs, ct];
      // A dobra não cai numa carroça nem logo depois dela, pra
      // carroça ficar atravessada na fileira.
      if (!turnAllowed || (strict && (idx === 0 || dbl || state.prevDbl)))
        tries = [cs];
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
      const turned =
        cand.dir[0] !== state.dir[0] || cand.dir[1] !== state.dir[1];
      states[arm] = {
        center: [cand.cx, cand.cy],
        dir: cand.dir,
        along,
        across,
        rect: cand,
        prevDbl: dbl,
        seg: turned ? 1 : state.seg + 1,
        folds: state.folds + (turned ? 1 : 0),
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
  if (prev) {
    const ratio = Math.min(bw / prev.bw, bh / prev.bh);
    prevL = prev.L * ratio;
  }
  const minDim = Math.min(bw, bh);
  // Câmera perto no começo, afastando só conforme os braços crescem
  // (pedido dele em 2026-12-27: "quando mais pedra ficam menor aí" —
  // a pedra já nascia pequena porque o teto antecipava as 4 retas
  // laterais desde a primeira jogada). capStraight é o piso de zoom:
  // maior tamanho em que 4 peças retas cabem do centro até a borda
  // lateral, então mesmo com a mesa cheia a pedra nunca vira
  // miniatura. Acima dele, o alvo Lt só considera o braço mais
  // comprido de cada eixo + a próxima pedra (run), não as 4 retas
  // futuras: com 8 pedras na mesa a pedra fica ~50px, e o zoom
  // desce aos poucos até o piso quando algum braço chega às 4 retas.
  const capStraight = Math.min((bw / 2 - 3) / 4.64, (bh / 2 - 3) / 4.39);
  const runX = Math.min(4, Math.max(arms.E.length, arms.W.length) + 1);
  const runY = Math.min(4, Math.max(arms.N.length, arms.S.length) + 1);
  const capRun = Math.min(
    (bw / 2 - 3) / (0.5 + runX * 1.035),
    (bh / 2 - 3) / (0.25 + runY * 1.035),
  );
  const Lt = Math.max(capStraight, Math.min(82, minDim / 4.4, capRun));
  // Zoom suave: nunca encolhe mais de ~8% por jogada a caminho do
  // alvo (se a pedra nova não couber nem assim, a busca abaixo
  // desce o necessário — mas isso é exceção, não o caminho normal).
  const desired =
    prevL && !resized
      ? prevL > Lt
        ? Math.max(Lt, prevL * 0.92)
        : prevL
      : Lt;

  // Continuação exata no tamanho desejado: mesmas dobras guardadas,
  // respeitando as 4 retas e a dobra pra fora, pedra nova encostada
  // na ponta — o destino verde coincide com onde a pedra cai.
  // Não vale se o tamanho atual já colapsou muito abaixo do piso
  // (mesa antiga embolada): aí a busca abaixo remonta maior.
  if (prev && prevL && !resized && prevL >= capStraight * 0.82) {
    const exact =
      buildLayout(center, arms, bw, bh, desired, dirs0, true, true, 4, 4, true) ??
      buildLayout(center, arms, bw, bh, desired, dirs0, true, false, 4, 4, true);
    if (exact) return exact;
  }

  const free = emptyDirs();
  // Conjuntos de caminho, do mais estável pro mais livre: dobras
  // guardadas, redobrar só a ponta que cresceu, redobrar tudo.
  const dirSets: Dirs[] = [dirs0];
  if (newArm && arms[newArm].length > 1) {
    const refold: Dirs = {
      E: [...dirs0.E],
      N: [...dirs0.N],
      W: [...dirs0.W],
      S: [...dirs0.S],
    };
    refold[newArm] = refold[newArm].map(() => null);
    dirSets.push(refold);
  }
  dirSets.push(free);

  const tryAt = (Lv: number, minFirst: number): Built | null => {
    for (const dirs of dirSets) {
      const r =
        buildLayout(center, arms, bw, bh, Lv, dirs, true, true, minFirst, minFirst, true) ??
        buildLayout(center, arms, bw, bh, Lv, dirs, true, false, minFirst, minFirst, true);
      if (r) return r;
    }
    return null;
  };

  // Primeiro tenta manter as 4 retas encolhendo só um pouco; se não
  // couber, relaxa a regra o mínimo (3, 2, 1, 0 retas — o mais perto
  // de 4 que der) antes de aceitar pedra bem menor. Nunca mais o
  // colapso antigo: desistir da busca e jogar tudo embolado a 27px
  // no centro de uma tábua vazia.
  let best: Built | null = null;
  for (const floorRatio of [0.9, 0.78, 0.62, 0]) {
    const floor = Math.max(17, capStraight * floorRatio);
    for (const minFirst of [4, 3, 2, 1, 0]) {
      for (let Lv = desired; Lv >= floor; Lv *= 0.98) {
        best = tryAt(Lv, minFirst);
        if (best) break;
      }
      if (best) break;
    }
    if (best) break;
  }
  if (!best) {
    // Último recurso, sem quadrante: desce do tamanho desejado aos
    // poucos, nunca um tamanho fixo pequeno.
    for (let Lv = desired; !best && Lv >= 14; Lv *= 0.94)
      best =
        buildLayout(center, arms, bw, bh, Lv, free, false, false, 0, 0, false) ??
        buildLayout(center, arms, bw, bh, Lv, dirs0, false, false, 0, 0, false);
    if (best) best.snap = true;
  }
  if (best && (resized || !prev)) best.snap = true;
  // Remontagem que mexe muito nas pedras baixadas entra de uma vez
  // (snap), sem deslizar embolado pela tábua.
  if (best && prev && prevL && Math.abs(best.L - prevL) > prevL * 0.12)
    best.snap = true;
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
  const gap = Math.max(1.2, L * 0.035);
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
        seg: 0,
        folds: 0,
      };
      // Trecho/dobras atuais do braço, pra regra das 4 retas valer
      // também no destino verde.
      {
        let prevDir: DirName | null = null;
        for (let i = 0; i < idx; i++) {
          const d = stableDirs[arm][i] ?? ARM_DIR[arm];
          if (prevDir !== null && d !== prevDir) {
            state.folds++;
            state.seg = 1;
          } else state.seg++;
          prevDir = d;
        }
      }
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
        const gap = Math.max(1.2, len * 0.035);
        const clear = Math.max(2, len * 0.07);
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
        const gap = Math.max(1.2, L * 0.035);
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
      // Mesma ordem do layout da jogada: reto primeiro; dobra só com
      // 4 retas no trecho, pra fora perto da borda, e nunca em
      // carroça nem logo depois dela.
      const turnAllowed =
        (state.folds === 0 ? idx >= 4 : state.seg >= 4) &&
        (state.folds === 0 ||
          (state.center[0] - cx) * state.dir[0] +
            (state.center[1] - cy) * state.dir[1] >
            (state.dir[0] !== 0 ? bw : bh) * 0.24) &&
        idx > 0 &&
        !dbl &&
        !state.prevDbl;
      for (const factor of [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64, 0.58]) {
        const len = L * factor;
        const cs = makeCand(state, state.dir, false, len);
        const ct = makeCand(state, left, true, len);
        const order = turnAllowed ? [cs, ct] : [cs];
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
