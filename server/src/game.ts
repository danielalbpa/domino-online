// Motor do dominó da mesa do usuário. Estado autoritativo no servidor;
// o cliente só recebe a própria mão e informações públicas.

export type Tile = [number, number];
export type ArmId = "N" | "E" | "S" | "W";
export type Mode = "dupla" | "solo" | "sem";
export type Phase = "lobby" | "picking" | "playing" | "handEnd" | "matchEnd";

export interface Placed {
  a: number; // lado que encosta na pedra anterior
  b: number; // ponta aberta
}
export interface Seat {
  kind: "empty" | "human" | "bot";
  playerId: string | null;
  name: string;
  /** Foto do perfil (conta Google), quando houver. */
  avatarUrl?: string | null;
}
export interface GameEvent {
  id: number;
  kind: string;
  seat: number | null;
  text: string;
  points: number;
  team: number | null;
}
export interface HandResult {
  kind: "batida" | "tranca";
  winnerSeat: number | null;
  winnerTeam: number | null;
  points: number;
  carroca: boolean;
  handSums: number[];
  remaining: Tile[][];
  text: string;
}
export interface RoomState {
  code: string;
  mode: Mode;
  target: number;
  fillBots: boolean;
  /** Mesa de fichas fictícias: valor da entrada por jogador (null = mesa comum). */
  stake: number | null;
  /** Número da sala dentro do valor (1–4), só nas mesas de fichas. */
  tableIndex: number | null;
  /** Pote já pago aos vencedores nesta partida (mesas de fichas). */
  settled: boolean;
  /** Jogadores que já confirmaram e pagaram a própria entrada da revanche. */
  rematchPaid: string[];
  phase: Phase;
  hostSeat: number;
  seats: Seat[];
  scores: number[]; // dupla/sem: [timeA, timeB]; solo: por cadeira
  handNumber: number;
  pool: { id: number; tile: Tile }[];
  hands: Tile[][];
  pickDeadline: number;
  nextBotAt: number;
  center: Tile | null;
  arms: Record<ArmId, Placed[]>;
  turn: number;
  turnDeadline: number;
  openerSeat: number;
  mustOpenWith: Tile | null;
  consecutivePasses: number;
  cinquenta: { seat: number; passes: number } | null;
  quatro: { seat: number; played: number }[];
  playedThisHand: boolean[];
  nextOpener: number | null;
  handResult: HandResult | null;
  matchWinner: number | null; // time (dupla/sem) ou cadeira (solo)
  autoNextAt: number;
  events: GameEvent[];
  eventSeq: number;
  lastMove: { seat: number; tile: Tile; arm: string; at: number } | null;
  createdAt: number;
}

export const TURN_MS = 60_000;
export const BOT_NAMES = ["Tião", "Zé do Pião", "Nego", "Chico"];
export const ARMS: ArmId[] = ["N", "E", "S", "W"];

export const teamOf = (seat: number) => seat % 2;
export const tileSum = (t: Tile) => t[0] + t[1];
export const isDouble = (t: Tile) => t[0] === t[1];
export const handSum = (hand: Tile[]) => hand.reduce((s, t) => s + tileSum(t), 0);

function shuffledDeck(): Tile[] {
  const deck: Tile[] = [];
  for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) deck.push([a, b]);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = deck[i] as Tile;
    deck[i] = deck[j] as Tile;
    deck[j] = tmp;
  }
  return deck;
}

export function newRoom(
  code: string,
  mode: Mode,
  target: number,
  fillBots: boolean,
  host: { playerId: string; name: string; avatarUrl?: string | null },
  now: number,
  stake: number | null = null,
  tableIndex: number | null = null,
): RoomState {
  return {
    code,
    mode,
    target,
    fillBots,
    stake,
    tableIndex,
    settled: false,
    rematchPaid: [],
    phase: "lobby",
    hostSeat: 0,
    seats: [
      { kind: "human", playerId: host.playerId, name: host.name, avatarUrl: host.avatarUrl ?? null },
      { kind: "empty", playerId: null, name: "" },
      { kind: "empty", playerId: null, name: "" },
      { kind: "empty", playerId: null, name: "" },
    ],
    scores: mode === "solo" ? [0, 0, 0, 0] : [0, 0],
    handNumber: 0,
    pool: [],
    hands: [[], [], [], []],
    pickDeadline: 0,
    nextBotAt: 0,
    center: null,
    arms: { N: [], E: [], S: [], W: [] },
    turn: 0,
    turnDeadline: 0,
    openerSeat: 0,
    mustOpenWith: null,
    consecutivePasses: 0,
    cinquenta: null,
    quatro: [],
    playedThisHand: [false, false, false, false],
    nextOpener: null,
    handResult: null,
    matchWinner: null,
    autoNextAt: 0,
    events: [],
    eventSeq: 0,
    lastMove: null,
    createdAt: now,
  };
}

function log(
  st: RoomState,
  kind: string,
  seat: number | null,
  text: string,
  points = 0,
  team: number | null = null,
) {
  st.eventSeq += 1;
  st.events.push({ id: st.eventSeq, kind, seat, text, points, team });
  if (st.events.length > 60) st.events = st.events.slice(-60);
}

export function seatName(st: RoomState, seat: number): string {
  return st.seats[seat]?.name || `Jogador ${seat + 1}`;
}
function teamLabel(st: RoomState, seat: number): string {
  if (st.mode === "solo") return seatName(st, seat);
  return teamOf(seat) === 0 ? "Time A" : "Time B";
}

/** Pontua para a cadeira beneficiada (na dupla vira ponto do time). */
function award(st: RoomState, beneficiarySeat: number, points: number) {
  if (points <= 0 || st.mode === "sem") return;
  if (st.mode === "solo") {
    st.scores[beneficiarySeat] = (st.scores[beneficiarySeat] ?? 0) + points;
    if ((st.scores[beneficiarySeat] ?? 0) >= st.target && st.phase !== "matchEnd") {
      st.phase = "matchEnd";
      st.matchWinner = beneficiarySeat;
      log(st, "match", beneficiarySeat, `${seatName(st, beneficiarySeat)} fechou a partida!`, 0, null);
    }
  } else {
    const team = teamOf(beneficiarySeat);
    st.scores[team] = (st.scores[team] ?? 0) + points;
    if ((st.scores[team] ?? 0) >= st.target && st.phase !== "matchEnd") {
      st.phase = "matchEnd";
      st.matchWinner = team;
      log(st, "match", null, `${team === 0 ? "Time A" : "Time B"} fechou a partida!`, 0, team);
    }
  }
}

/** Pontua para o outro time (dupla) ou para a cadeira indicada (solo). */
function awardOther(st: RoomState, fromSeat: number, points: number, soloBeneficiary: number) {
  if (st.mode === "solo") award(st, soloBeneficiary, points);
  else award(st, (fromSeat + 1) % 4, points);
}

export function openValue(st: RoomState, arm: ArmId): number | null {
  if (!st.center) return null;
  const list = st.arms[arm];
  if (list.length === 0) return st.center[0];
  return list[list.length - 1]?.b ?? null;
}

/** Soma das pontas: centro só conta com menos de 2 braços abertos. */
export function endsSum(st: RoomState): number {
  if (!st.center) return 0;
  let sum = 0;
  let openArms = 0;
  for (const arm of ARMS) {
    const list = st.arms[arm];
    const last = list[list.length - 1];
    if (last) {
      openArms += 1;
      sum += last.a === last.b ? last.b * 2 : last.b;
    }
  }
  if (openArms < 2) sum += st.center[0] + st.center[1];
  return sum;
}

export function pontasPoints(sum: number): number {
  if (sum <= 0 || sum % 5 !== 0) return 0;
  return Math.ceil(sum / 10) * 10;
}

export interface Move {
  tile: Tile;
  arm: ArmId | "center";
}

export function legalMoves(st: RoomState, seat: number): Move[] {
  const hand = st.hands[seat] ?? [];
  const moves: Move[] = [];
  if (!st.center) {
    for (const tile of hand) {
      if (st.mustOpenWith) {
        if (tile[0] === st.mustOpenWith[0] && tile[1] === st.mustOpenWith[1])
          moves.push({ tile, arm: "center" });
      } else if (isDouble(tile)) {
        moves.push({ tile, arm: "center" });
      }
    }
    return moves;
  }
  for (const arm of ARMS) {
    const value = openValue(st, arm);
    if (value === null) continue;
    for (const tile of hand) {
      if (tile[0] === value || tile[1] === value) moves.push({ tile, arm });
    }
  }
  return moves;
}

function advanceTurn(st: RoomState, now: number) {
  st.turn = (st.turn + 1) % 4;
  st.turnDeadline = now + TURN_MS;
  if (st.seats[st.turn]?.kind === "bot") {
    st.nextBotAt = now + 1100 + Math.random() * 1300;
  }
}

function endHand(st: RoomState, result: HandResult, now: number) {
  st.handResult = result;
  st.cinquenta = null;
  if (st.phase !== "matchEnd") {
    st.phase = "handEnd";
    st.autoNextAt = now + 25_000;
  }
}

function resolveTranca(st: RoomState, now: number) {
  const sums = st.hands.map(handSum);
  const remaining = st.hands.map((h) => [...h]);
  if (st.mode === "solo") {
    const min = Math.min(...sums);
    const winners = sums.map((s, i) => (s === min ? i : -1)).filter((i) => i >= 0);
    if (winners.length === 1) {
      const winner = winners[0] as number;
      const others = sums.reduce((acc, s, i) => (i === winner ? acc : acc + s), 0);
      const points = Math.floor(others / 10) * 10;
      award(st, winner, points);
      st.nextOpener = winner;
      log(st, "tranca", winner, `Trancou! ${seatName(st, winner)} tinha menos pedra e levou ${points}.`, points, null);
      endHand(st, {
        kind: "tranca", winnerSeat: winner, winnerTeam: null, points, carroca: false,
        handSums: sums, remaining,
        text: `Trancou! ${seatName(st, winner)} ganhou com a menor mão.`,
      }, now);
    } else {
      st.nextOpener = null;
      log(st, "tranca", null, "Trancou empatado — ninguém pontua. Sai quem tiver a 6/6.", 0, null);
      endHand(st, {
        kind: "tranca", winnerSeat: null, winnerTeam: null, points: 0, carroca: false,
        handSums: sums, remaining, text: "Trancou empatado — ninguém pontua.",
      }, now);
    }
    return;
  }
  const teamSums = [(sums[0] ?? 0) + (sums[2] ?? 0), (sums[1] ?? 0) + (sums[3] ?? 0)];
  if (teamSums[0] === teamSums[1]) {
    st.nextOpener = null;
    log(st, "tranca", null, "Trancou empatado — ninguém pontua. Sai quem tiver a 6/6.", 0, null);
    endHand(st, {
      kind: "tranca", winnerSeat: null, winnerTeam: null, points: 0, carroca: false,
      handSums: sums, remaining, text: "Trancou empatado — ninguém pontua.",
    }, now);
    return;
  }
  const winnerTeam = (teamSums[0] as number) < (teamSums[1] as number) ? 0 : 1;
  const loserSum = teamSums[1 - winnerTeam] as number;
  const points = st.mode === "sem" ? 0 : Math.floor(loserSum / 10) * 10;
  if (st.mode === "sem") st.scores[winnerTeam] = (st.scores[winnerTeam] ?? 0) + 1;
  else award(st, winnerTeam, points);
  const partners = [winnerTeam, winnerTeam + 2];
  st.nextOpener =
    (sums[partners[0] as number] ?? 0) <= (sums[partners[1] as number] ?? 0)
      ? (partners[0] as number)
      : (partners[1] as number);
  log(
    st, "tranca", null,
    `Trancou! ${winnerTeam === 0 ? "Time A" : "Time B"} tinha menos pedra (${teamSums[winnerTeam]} × ${loserSum})${st.mode === "sem" ? " e levou a mão" : ` e levou ${points}`}.`,
    points, winnerTeam,
  );
  endHand(st, {
    kind: "tranca", winnerSeat: null, winnerTeam, points, carroca: false,
    handSums: sums, remaining,
    text: `Trancou! ${winnerTeam === 0 ? "Time A" : "Time B"} ganhou com a menor mão.`,
  }, now);
}

function resolveBatida(st: RoomState, seat: number, lastTile: Tile, now: number) {
  const sums = st.hands.map(handSum);
  const remaining = st.hands.map((h) => [...h]);
  const carroca = isDouble(lastTile);
  let points = 0;
  if (st.mode === "sem") {
    const team = teamOf(seat);
    st.scores[team] = (st.scores[team] ?? 0) + 1;
    log(st, "batida", seat, `${seatName(st, seat)} bateu${carroca ? " de carroça" : ""}! Mão do ${team === 0 ? "Time A" : "Time B"}.`, 0, team);
    st.nextOpener = seat;
    endHand(st, {
      kind: "batida", winnerSeat: seat, winnerTeam: team, points: 0, carroca,
      handSums: sums, remaining, text: `${seatName(st, seat)} bateu${carroca ? " de carroça" : ""}!`,
    }, now);
    return;
  }
  const opponents =
    st.mode === "solo" ? [0, 1, 2, 3].filter((i) => i !== seat) : [(seat + 1) % 4, (seat + 3) % 4];
  const oppSum = opponents.reduce((acc, i) => acc + (sums[i] ?? 0), 0);
  points = Math.floor(oppSum / 10) * 10 + (carroca ? 20 : 0);
  award(st, seat, points);
  st.nextOpener = seat;
  log(
    st, "batida", seat,
    `${seatName(st, seat)} bateu${carroca ? " de carroça (+20)" : ""}! Pedras dos adversários somaram ${oppSum} — ${points} pro ${teamLabel(st, seat)}.`,
    points, st.mode === "solo" ? null : teamOf(seat),
  );
  endHand(st, {
    kind: "batida", winnerSeat: seat, winnerTeam: st.mode === "solo" ? null : teamOf(seat),
    points, carroca, handSums: sums, remaining,
    text: `${seatName(st, seat)} bateu${carroca ? " de carroça" : ""} e levou ${points}.`,
  }, now);
}

export function applyPlay(
  st: RoomState,
  seat: number,
  tile: Tile,
  arm: ArmId | "center",
  shout: boolean,
  now: number,
) {
  const hand = st.hands[seat] as Tile[];
  const idx = hand.findIndex((t) => t[0] === tile[0] && t[1] === tile[1]);
  if (idx < 0) throw new Error("Essa pedra não está na sua mão.");
  const played = hand[idx] as Tile;

  if (!st.center) {
    if (arm !== "center") throw new Error("A saída vai no meio da mesa.");
    if (st.mustOpenWith && !(played[0] === st.mustOpenWith[0] && played[1] === st.mustOpenWith[1]))
      throw new Error(`Quem sai é quem tem a ${st.mustOpenWith[0]}/${st.mustOpenWith[1]}.`);
    if (!isDouble(played)) throw new Error("A saída tem que ser de carroça.");
    hand.splice(idx, 1);
    st.center = played;
    log(st, "play", seat, `${seatName(st, seat)} saiu de ${played[0]}/${played[1]}.`, 0, null);
  } else {
    if (arm === "center") throw new Error("Escolhe uma das quatro pontas.");
    const value = openValue(st, arm);
    if (value === null || (played[0] !== value && played[1] !== value))
      throw new Error("Essa pedra não encaixa nessa ponta.");
    hand.splice(idx, 1);
    const other = played[0] === value ? played[1] : played[0];
    st.arms[arm].push({ a: value, b: other });
    log(st, "play", seat, `${seatName(st, seat)} jogou ${played[0]}/${played[1]}.`, 0, null);
  }
  st.playedThisHand[seat] = true;
  st.consecutivePasses = 0;
  st.lastMove = { seat, tile: played, arm, at: now };

  // Cinquenta em andamento: jogar quebra (ou confirma, se for o gritador).
  if (st.cinquenta) {
    if (st.cinquenta.seat === seat && st.cinquenta.passes >= 3) {
      log(st, "cinquenta", seat, `CINQUENTA! ${seatName(st, seat)} trancou os três e jogou de novo: +50 pro ${teamLabel(st, seat)}.`, 50, st.mode === "solo" ? null : teamOf(seat));
      award(st, seat, 50);
    } else if (st.cinquenta.seat !== seat) {
      const shouter = st.cinquenta.seat;
      log(st, "cinquenta", shouter, `${seatName(st, shouter)} gritou errado! +50 pro ${teamLabel(st, seat)}.`, 50, st.mode === "solo" ? null : teamOf(seat));
      award(st, seat, 50);
    }
    st.cinquenta = null;
  }

  // Quatro carroças declaradas.
  if (isDouble(played)) {
    const decl = st.quatro.find((q) => q.seat === seat);
    if (decl) {
      decl.played += 1;
      if (decl.played === 4) {
        log(st, "quatro", seat, `${seatName(st, seat)} jogou as quatro carroças: +40 pro ${teamLabel(st, seat)}!`, 40, st.mode === "solo" ? null : teamOf(seat));
        award(st, seat, 40);
      }
    }
  }

  // Pontas.
  if (st.phase !== "matchEnd") {
    const sum = endsSum(st);
    const points = pontasPoints(sum);
    if (points > 0 && st.mode !== "sem") {
      log(st, "pontas", seat, `Pontas somaram ${sum}: +${points} pro ${teamLabel(st, seat)}.`, points, st.mode === "solo" ? null : teamOf(seat));
      award(st, seat, points);
    }
  }

  if (hand.length === 0) {
    if (st.phase !== "matchEnd") resolveBatida(st, seat, played, now);
    return;
  }
  if (st.phase === "matchEnd") return;

  if (shout && st.mode !== "sem") {
    st.cinquenta = { seat, passes: 0 };
    log(st, "shout", seat, `${seatName(st, seat)} gritou: CINQUENTA!`, 0, null);
  }
  advanceTurn(st, now);
}

export function applyPass(st: RoomState, seat: number, timedOut: boolean, now: number) {
  if (!st.center) throw new Error("Quem sai não pode passar.");
  const name = seatName(st, seat);
  if (st.cinquenta) {
    if (st.cinquenta.seat === seat) {
      // Gritou, os três passaram, mas ele também não joga: gritou errado.
      log(st, "cinquenta", seat, `${name} gritou errado e não conseguiu jogar de novo! +50 pro outro ${st.mode === "solo" ? "jogador" : "time"}.`, 50, st.mode === "solo" ? null : 1 - teamOf(seat));
      awardOther(st, seat, 50, (seat + 1) % 4);
      st.cinquenta = null;
    } else {
      st.cinquenta.passes += 1;
      log(st, "pass", seat, `${name} passou${timedOut ? " (tempo esgotado)" : ""}.`, 0, null);
    }
  } else if (st.consecutivePasses === 0 && st.mode !== "sem") {
    log(st, "pass", seat, `${name} passou${timedOut ? " (tempo esgotado)" : ""}: +10 pro ${st.mode === "solo" ? seatName(st, (seat + 3) % 4) : teamLabel(st, (seat + 1) % 4)}.`, 10, st.mode === "solo" ? null : 1 - teamOf(seat));
    awardOther(st, seat, 10, (seat + 3) % 4);
  } else {
    log(st, "pass", seat, `${name} passou${st.consecutivePasses > 0 && st.mode !== "sem" ? " mudo" : ""}${timedOut ? " (tempo esgotado)" : ""}.`, 0, null);
  }
  st.consecutivePasses += 1;
  st.lastMove = { seat, tile: [-1, -1], arm: "pass", at: now };
  if (st.phase === "matchEnd") return;
  if (st.consecutivePasses >= 4) {
    resolveTranca(st, now);
    return;
  }
  advanceTurn(st, now);
}

export function startHand(st: RoomState, now: number) {
  st.handNumber += 1;
  st.phase = "picking";
  st.pool = shuffledDeck().map((tile, id) => ({ id, tile }));
  st.hands = [[], [], [], []];
  st.pickDeadline = now + 75_000;
  st.nextBotAt = now + 700;
  st.center = null;
  st.arms = { N: [], E: [], S: [], W: [] };
  st.consecutivePasses = 0;
  st.cinquenta = null;
  st.quatro = [];
  st.playedThisHand = [false, false, false, false];
  st.handResult = null;
  st.lastMove = null;
  log(st, "hand", null, `Mão ${st.handNumber}: embaralhou! Cada um escolhe suas 7 pedras.`, 0, null);
}

function finishPicking(st: RoomState, now: number) {
  // Invariante: as 28 pedras são únicas entre as 4 mãos. Se algo
  // duplicar, embaralha de novo em vez de jogar com pedra repetida.
  const seen = new Set<string>();
  for (const hand of st.hands)
    for (const t of hand) seen.add(`${Math.min(t[0], t[1])}-${Math.max(t[0], t[1])}`);
  if (seen.size !== 28) {
    st.handNumber -= 1;
    startHand(st, now);
    return;
  }
  // 5 carroças na mão: embaralha de novo.
  const five = st.hands.findIndex((h) => h.filter(isDouble).length >= 5);
  if (five >= 0) {
    log(st, "redeal", five, `${seatName(st, five)} pegou 5 carroças — embaralha tudo de novo!`, 0, null);
    st.handNumber -= 1;
    startHand(st, now);
    return;
  }
  st.phase = "playing";
  // Robôs com 4 carroças gritam na hora.
  st.seats.forEach((s, seat) => {
    if (s.kind === "bot" && st.mode !== "sem" && (st.hands[seat] ?? []).filter(isDouble).length === 4) {
      st.quatro.push({ seat, played: 0 });
      log(st, "quatro", seat, `${seatName(st, seat)} gritou: estou com quatro carroças, valendo 40!`, 0, null);
    }
  });
  if (st.nextOpener === null) {
    const holder = st.hands.findIndex((h) => h.some((t) => t[0] === 6 && t[1] === 6));
    st.openerSeat = holder >= 0 ? holder : 0;
    st.mustOpenWith = [6, 6];
    log(st, "open", st.openerSeat, `${seatName(st, st.openerSeat)} está com a 6/6 e sai jogando.`, 0, null);
  } else {
    let opener = st.nextOpener;
    st.mustOpenWith = null;
    for (let i = 0; i < 4; i++) {
      if ((st.hands[opener] ?? []).some(isDouble)) break;
      if (st.mode !== "sem") {
        log(st, "open", opener, `${seatName(st, opener)} não tem carroça pra sair: +10 pro ${st.mode === "solo" ? seatName(st, (opener + 1) % 4) : teamLabel(st, (opener + 1) % 4)} e a saída passa.`, 10, st.mode === "solo" ? null : 1 - teamOf(opener));
        awardOther(st, opener, 10, (opener + 1) % 4);
        if ((st.phase as Phase) === "matchEnd") return;
      } else {
        log(st, "open", opener, `${seatName(st, opener)} não tem carroça pra sair — a saída passa.`, 0, null);
      }
      opener = (opener + 1) % 4;
    }
    st.openerSeat = opener;
    log(st, "open", opener, `${seatName(st, opener)} sai de carroça.`, 0, null);
  }
  st.turn = st.openerSeat;
  st.turnDeadline = now + TURN_MS;
  if (st.seats[st.turn]?.kind === "bot") st.nextBotAt = now + 1200;
}

export function pickTile(st: RoomState, seat: number, poolId: number, now: number) {
  if (st.phase !== "picking") throw new Error("Não é hora de escolher pedra.");
  if ((st.hands[seat] ?? []).length >= 7) throw new Error("Você já pegou suas 7 pedras.");
  const idx = st.pool.findIndex((p) => p.id === poolId);
  if (idx < 0) throw new Error("Essa pedra já foi pega.");
  const [picked] = st.pool.splice(idx, 1);
  if (picked) (st.hands[seat] as Tile[]).push(picked.tile);
  if (st.hands.every((h) => h.length === 7)) finishPicking(st, now);
}

export function autoPick(st: RoomState, seat: number, now: number) {
  if (st.phase !== "picking") return;
  while ((st.hands[seat] ?? []).length < 7 && st.pool.length > 0) {
    const idx = Math.floor(Math.random() * st.pool.length);
    const [picked] = st.pool.splice(idx, 1);
    if (picked) (st.hands[seat] as Tile[]).push(picked.tile);
  }
  if (st.hands.every((h) => h.length === 7)) finishPicking(st, now);
}

function botMove(st: RoomState, seat: number, now: number) {
  const moves = legalMoves(st, seat);
  if (moves.length === 0) {
    applyPass(st, seat, false, now);
    return;
  }
  let best: Move = moves[0] as Move;
  let bestScore = -Infinity;
  for (const move of moves) {
    // Simula a soma das pontas depois da jogada.
    const sim: RoomState = JSON.parse(JSON.stringify(st)) as RoomState;
    const hand = sim.hands[seat] as Tile[];
    const i = hand.findIndex((t) => t[0] === move.tile[0] && t[1] === move.tile[1]);
    hand.splice(i, 1);
    if (move.arm === "center") sim.center = move.tile;
    else {
      const value = openValue(sim, move.arm) as number;
      sim.arms[move.arm].push({ a: value, b: move.tile[0] === value ? move.tile[1] : move.tile[0] });
    }
    const points = st.mode === "sem" ? 0 : pontasPoints(endsSum(sim));
    const score =
      points * 4 + tileSum(move.tile) + (isDouble(move.tile) ? -2 : 0) + Math.random() * 5;
    if (score > bestScore) {
      bestScore = score;
      best = move;
    }
  }
  // Grita cinquenta se fechar todas as pontas num número que ele ainda tem.
  let shout = false;
  if (st.mode !== "sem" && best.arm !== "center" && (st.hands[seat] ?? []).length > 2) {
    const sim: RoomState = JSON.parse(JSON.stringify(st)) as RoomState;
    const hand = sim.hands[seat] as Tile[];
    const i = hand.findIndex((t) => t[0] === best.tile[0] && t[1] === best.tile[1]);
    hand.splice(i, 1);
    const value = openValue(sim, best.arm) as number;
    sim.arms[best.arm].push({ a: value, b: best.tile[0] === value ? best.tile[1] : best.tile[0] });
    const ends = ARMS.map((a) => openValue(sim, a)).filter((v) => v !== null) as number[];
    const opened = ARMS.filter((a) => sim.arms[a].length > 0).length;
    if (opened >= 2 && ends.every((v) => v === ends[0])) {
      const v = ends[0] as number;
      if (hand.some((t) => t[0] === v || t[1] === v)) shout = true;
    }
  }
  applyPlay(st, seat, best.tile, best.arm, shout, now);
}

/** Avança robôs, timeouts e a próxima mão automática. Retorna se mudou. */
export function tick(st: RoomState, now: number): boolean {
  let changed = false;
  for (let guard = 0; guard < 24; guard++) {
    if (st.phase === "picking") {
      if (now > st.pickDeadline) {
        for (let seat = 0; seat < 4; seat++) autoPick(st, seat, now);
        changed = true;
        continue;
      }
      const botsNeeding = st.seats
        .map((s, seat) => (s.kind === "bot" && (st.hands[seat] ?? []).length < 7 ? seat : -1))
        .filter((s) => s >= 0);
      if (botsNeeding.length > 0 && now >= st.nextBotAt) {
        for (const seat of botsNeeding) {
          if (st.pool.length === 0) break;
          const idx = Math.floor(Math.random() * st.pool.length);
          const [picked] = st.pool.splice(idx, 1);
          if (picked) (st.hands[seat] as Tile[]).push(picked.tile);
        }
        st.nextBotAt = now + 600;
        changed = true;
        if (st.hands.every((h) => h.length === 7)) finishPicking(st, now);
        continue;
      }
      break;
    }
    if (st.phase === "playing") {
      if (now > st.turnDeadline) {
        const seat = st.turn;
        if (legalMoves(st, seat).length === 0 || st.center) {
          applyPass(st, seat, true, now);
          changed = true;
          continue;
        }
        // Saída travada no tempo: robô joga pelo jogador pra mesa não parar.
        botMove(st, seat, now);
        changed = true;
        continue;
      }
      if (st.seats[st.turn]?.kind === "bot" && now >= st.nextBotAt) {
        botMove(st, st.turn, now);
        changed = true;
        break; // um movimento de robô por tick, pra dar ritmo
      }
      break;
    }
    if (st.phase === "handEnd" && now > st.autoNextAt) {
      startHand(st, now);
      changed = true;
      continue;
    }
    break;
  }
  return changed;
}

export function fillBots(st: RoomState) {
  const used = new Set(st.seats.map((s) => s.name));
  st.seats.forEach((seat, i) => {
    if (seat.kind === "empty") {
      const name = BOT_NAMES.find((n) => !used.has(n)) ?? `Robô ${i + 1}`;
      used.add(name);
      st.seats[i] = { kind: "bot", playerId: null, name };
    }
  });
}
