import { defineAction, z, type ActionsModule, type Ctx } from "./sdk";
import {
  cacheWallet,
  cachedWallet,
  createSession,
  DB_DOWN_MESSAGE,
  deleteSession,
  googleConfigured,
  invalidateWalletCache,
  loginAccount,
  migrateGuestIdentity,
  primeSessionCache,
  registerAccount,
} from "./auth";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import * as schema from "./schema";
import {
  applyPass,
  applyPlay,
  autoPick,
  fillBots,
  isDouble,
  legalMoves,
  newRoom,
  pickTile,
  startHand,
  tick,
  type ArmId,
  type RoomState,
  type Tile,
} from "./game";

const tileSchema = z.tuple([z.number().int(), z.number().int()]);
const placedSchema = z.object({ a: z.number(), b: z.number() });
const eventSchema = z.object({
  id: z.number(),
  kind: z.string(),
  seat: z.number().nullable(),
  text: z.string(),
  points: z.number(),
  team: z.number().nullable(),
});
const handResultSchema = z.object({
  kind: z.enum(["batida", "tranca"]),
  winnerSeat: z.number().nullable(),
  winnerTeam: z.number().nullable(),
  points: z.number(),
  carroca: z.boolean(),
  handSums: z.array(z.number()),
  remaining: z.array(z.array(tileSchema)),
  text: z.string(),
});

const viewSchema = z.object({
  code: z.string(),
  mode: z.enum(["dupla", "solo", "sem"]),
  target: z.number(),
  fillBots: z.boolean(),
  stake: z.number().nullable(),
  tableIndex: z.number().nullable(),
  rematchPaid: z.number(),
  rematchNeeded: z.number(),
  iPaidRematch: z.boolean(),
  phase: z.enum(["lobby", "picking", "playing", "handEnd", "matchEnd"]),
  hostSeat: z.number(),
  mySeat: z.number().nullable(),
  seats: z.array(
    z.object({
      kind: z.enum(["empty", "human", "bot"]),
      name: z.string(),
      avatarUrl: z.string().nullable(),
      isMe: z.boolean(),
    }),
  ),
  scores: z.array(z.number()),
  handNumber: z.number(),
  myHand: z.array(tileSchema),
  handCounts: z.array(z.number()),
  poolIds: z.array(z.number()),
  pickDeadline: z.number(),
  center: tileSchema.nullable(),
  arms: z.object({
    N: z.array(placedSchema),
    E: z.array(placedSchema),
    S: z.array(placedSchema),
    W: z.array(placedSchema),
  }),
  turn: z.number(),
  turnDeadline: z.number(),
  openerSeat: z.number(),
  mustOpenWith: tileSchema.nullable(),
  cinquenta: z.object({ seat: z.number(), passes: z.number() }).nullable(),
  quatro: z.array(z.object({ seat: z.number(), played: z.number() })),
  canDeclareQuatro: z.boolean(),
  handResult: handResultSchema.nullable(),
  matchWinner: z.number().nullable(),
  autoNextAt: z.number(),
  nextBotAt: z.number(),
  events: z.array(eventSchema),
  lastMove: z
    .object({ seat: z.number(), tile: tileSchema, arm: z.string(), at: z.number() })
    .nullable(),
  serverNow: z.number(),
});
type View = z.infer<typeof viewSchema>;

function caller(
  ctx: Ctx,
  suppliedId?: string,
): { id: string; name: string | null; avatarUrl: string | null } {
  // Logado: a identidade é a conta (fichas/salas ligadas a ela, mesma conta
  // em dois aparelhos = mesmo jogador). Visitante: token do aparelho.
  if (ctx.account)
    return {
      id: `acct:${ctx.account.id}`,
      name: ctx.account.displayName,
      avatarUrl: ctx.account.avatarUrl,
    };
  return {
    id: `guest:${suppliedId && suppliedId.length >= 8 ? suppliedId : "anon"}`,
    name: null,
    avatarUrl: null,
  };
}

// Nome automático do visitante no servidor (mesma ideia do cliente):
// "Visitante" + número curto estável do aparelho, pra diferenciar na sala.
function guestName(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++)
    hash = ((hash << 5) - hash + id.charCodeAt(i)) | 0;
  return `Visitante ${String(Math.abs(hash) % 10000).padStart(4, "0")}`;
}

// Nome na mesa é automático e o servidor manda: logado, é sempre o nome do
// cadastro/conta (ou do Google), mesmo se o cliente mandar outro nome antigo
// guardado. Visitante usa o nome automático que o cliente gerou; sem nome,
// o servidor gera o dele a partir do aparelho.
function cleanName(
  raw: string | undefined,
  me: { id: string; name: string | null },
): string {
  if (me.name) return me.name.slice(0, 24);
  const name = (raw ?? "").trim().slice(0, 24);
  if (name) return name;
  return guestName(me.id);
}

function toView(st: RoomState, playerId: string): View {
  const mySeatIdx = st.seats.findIndex((s) => s.kind === "human" && s.playerId === playerId);
  const mySeat = mySeatIdx >= 0 ? mySeatIdx : null;
  const myHand = mySeat !== null ? (st.hands[mySeat] ?? []) : [];
  return {
    code: st.code,
    mode: st.mode,
    target: st.target,
    fillBots: st.fillBots,
    stake: st.stake ?? null,
    tableIndex: st.tableIndex ?? null,
    rematchPaid: st.seats.filter(
      (s) => s.kind === "human" && s.playerId && (st.rematchPaid ?? []).includes(s.playerId),
    ).length,
    rematchNeeded: st.seats.filter((s) => s.kind === "human").length,
    iPaidRematch: (st.rematchPaid ?? []).includes(playerId),
    phase: st.phase,
    hostSeat: st.hostSeat,
    mySeat,
    seats: st.seats.map((s, i) => ({
      kind: s.kind,
      name: s.name,
      avatarUrl: s.avatarUrl ?? null,
      isMe: i === mySeat,
    })),
    scores: st.scores,
    handNumber: st.handNumber,
    myHand: myHand.map((t) => [t[0], t[1]] as Tile),
    handCounts: st.hands.map((h) => h.length),
    poolIds: st.phase === "picking" ? st.pool.map((p) => p.id) : [],
    pickDeadline: st.pickDeadline,
    center: st.center ? ([st.center[0], st.center[1]] as Tile) : null,
    arms: st.arms,
    turn: st.turn,
    turnDeadline: st.turnDeadline,
    openerSeat: st.openerSeat,
    mustOpenWith: st.mustOpenWith
      ? ([st.mustOpenWith[0], st.mustOpenWith[1]] as Tile)
      : null,
    cinquenta: st.cinquenta,
    quatro: st.quatro,
    canDeclareQuatro:
      mySeat !== null &&
      st.mode !== "sem" &&
      st.phase === "playing" &&
      !st.playedThisHand[mySeat] &&
      myHand.filter(isDouble).length === 4 &&
      !st.quatro.some((q) => q.seat === mySeat),
    handResult: st.handResult
      ? {
          ...st.handResult,
          remaining: st.handResult.remaining.map((h) =>
            h.map((t) => [t[0], t[1]] as Tile),
          ),
        }
      : null,
    matchWinner: st.matchWinner,
    autoNextAt: st.autoNextAt,
    nextBotAt: st.nextBotAt,
    events: st.events.slice(-40),
    lastMove: st.lastMove
      ? { ...st.lastMove, tile: [st.lastMove.tile[0], st.lastMove.tile[1]] as Tile }
      : null,
    serverNow: Date.now(),
  };
}

async function loadRoom(ctx: Ctx, code: string) {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.rooms)
    .where(eq(schema.rooms.code, code.toUpperCase()))
    .limit(1);
  return rows[0] ?? null;
}

const START_CHIPS = 100;
export const STAKE_VALUES = [1, 3, 5, 8, 10, 15, 20];

/**
 * Carteira de fichas fictícias: começa com 100, sem compra e sem saque.
 * Conta logada (acct:) guarda no banco durável e sobrevive a deploy;
 * visitante (guest:) fica no banco local e zera ao sair, como combinado.
 * Saldo de conta tem cache em memória (a tela busca estado a cada 1,5s e
 * o Neon grátis tem limite de horas): débito/crédito invalidam na hora.
 */
function walletTarget(ctx: Ctx, playerId: string) {
  const store = ctx.durable();
  if (playerId.startsWith("acct:"))
    return { store, db: store.db, wallets: store.wallets, isAccount: true };
  return { store, db: ctx.db<typeof schema>(), wallets: schema.wallets, isAccount: false };
}

async function ensureWallet(ctx: Ctx, playerId: string): Promise<number> {
  const { store, db, wallets, isAccount } = walletTarget(ctx, playerId);
  if (isAccount) {
    const cached = cachedWallet(store, playerId);
    if (cached !== null) return cached;
  }
  try {
    if (isAccount) await store.ensureReady?.();
    const rows = await db
      .select()
      .from(wallets)
      .where(eq(wallets.playerId, playerId))
      .limit(1);
    if (rows[0]) {
      if (isAccount) cacheWallet(store, playerId, rows[0].chips);
      return rows[0].chips;
    }
    try {
      await db.insert(wallets).values({
        playerId,
        chips: START_CHIPS,
        updatedAt: Date.now(),
      });
      if (isAccount) cacheWallet(store, playerId, START_CHIPS);
      return START_CHIPS;
    } catch {
      const again = await db
        .select()
        .from(wallets)
        .where(eq(wallets.playerId, playerId))
        .limit(1);
      const chips = again[0]?.chips ?? START_CHIPS;
      if (isAccount && again[0]) cacheWallet(store, playerId, chips);
      return chips;
    }
  } catch (error) {
    if (!isAccount) throw error;
    // Banco de contas fora: mostra o último saldo conhecido se tiver;
    // sem ele, erro claro em vez de saldo inventado.
    const stale = cachedWallet(store, playerId, true);
    if (stale !== null) return stale;
    throw new Error(DB_DOWN_MESSAGE);
  }
}

async function creditChips(ctx: Ctx, playerId: string, amount: number) {
  if (amount <= 0) return;
  await ensureWallet(ctx, playerId);
  const { store, db, wallets, isAccount } = walletTarget(ctx, playerId);
  try {
    if (isAccount) await store.ensureReady?.();
    await db
      .update(wallets)
      .set({ chips: sql`${wallets.chips} + ${amount}`, updatedAt: Date.now() })
      .where(eq(wallets.playerId, playerId));
    if (isAccount) invalidateWalletCache(store, playerId);
  } catch (error) {
    if (isAccount) throw new Error(DB_DOWN_MESSAGE);
    throw error;
  }
}

/** Debita se tiver saldo; retorna false sem debitar quando falta ficha. */
async function debitChips(ctx: Ctx, playerId: string, amount: number): Promise<boolean> {
  await ensureWallet(ctx, playerId);
  const { store, db, wallets, isAccount } = walletTarget(ctx, playerId);
  try {
    if (isAccount) await store.ensureReady?.();
    const updated = await db
      .update(wallets)
      .set({ chips: sql`${wallets.chips} - ${amount}`, updatedAt: Date.now() })
      .where(and(eq(wallets.playerId, playerId), gte(wallets.chips, amount)))
      .returning({ id: wallets.id });
    if (isAccount && updated.length > 0) invalidateWalletCache(store, playerId);
    return updated.length > 0;
  } catch (error) {
    if (isAccount) throw new Error(DB_DOWN_MESSAGE);
    throw error;
  }
}

/**
 * Divisão do pote das mesas de fichas:
 * dupla — as fichas dos dois adversários se dividem entre os parceiros
 * vencedores (cada um recebe a própria entrada + metade do pote adversário);
 * solo — todas as fichas vão pra quem ganhou a partida.
 */
function stakePayouts(st: RoomState): { playerId: string; amount: number }[] {
  const stake = st.stake;
  if (!stake || st.matchWinner === null) return [];
  const payouts: { playerId: string; amount: number }[] = [];
  if (st.mode === "solo") {
    const winner = st.seats[st.matchWinner];
    if (winner?.kind === "human" && winner.playerId)
      payouts.push({ playerId: winner.playerId, amount: stake * 4 });
  } else {
    st.seats.forEach((seat, i) => {
      if (i % 2 === st.matchWinner && seat.kind === "human" && seat.playerId)
        payouts.push({ playerId: seat.playerId, amount: stake * 2 });
    });
  }
  return payouts;
}

/** Zera o placar e começa outra partida (mesa de fichas completa com robôs). */
function beginRematch(st: RoomState) {
  if (st.stake) fillBots(st);
  st.scores = st.mode === "solo" ? [0, 0, 0, 0] : [0, 0];
  st.handNumber = 0;
  st.nextOpener = null;
  st.matchWinner = null;
  st.settled = false;
  st.rematchPaid = [];
  startHand(st, Date.now());
}

function stakeTableCode(mode: "dupla" | "solo", stake: number, tableIndex: number): string {
  return `F${mode === "dupla" ? "D" : "S"}${String(stake).padStart(2, "0")}-${tableIndex}`;
}

/** Lê, muta e salva com trava otimista; repete em conflito. */
async function withRoom<T>(
  ctx: Ctx,
  code: string,
  fn: (st: RoomState) => { changed: boolean; result: T },
): Promise<T> {
  const db = ctx.db<typeof schema>();
  for (let attempt = 0; attempt < 6; attempt++) {
    const row = await loadRoom(ctx, code);
    if (!row) throw new Error("Sala não encontrada. Confere o código.");
    const st = JSON.parse(row.state) as RoomState;
    st.stake = st.stake ?? null;
    st.tableIndex = st.tableIndex ?? null;
    st.settled = st.settled ?? false;
    st.rematchPaid = st.rematchPaid ?? [];
    const { changed, result } = fn(st);
    if (!changed) return result;
    // Fim de partida em mesa de fichas: marca o pote como pago na mesma
    // gravação e credita as carteiras logo depois.
    let payouts: { playerId: string; amount: number }[] = [];
    if (st.stake && st.phase === "matchEnd" && !st.settled) {
      st.settled = true;
      payouts = stakePayouts(st);
      st.eventSeq += 1;
      st.events.push({
        id: st.eventSeq,
        kind: "pote",
        seat: null,
        text:
          st.mode === "solo"
            ? `${st.seats[st.matchWinner ?? 0]?.name ?? "O vencedor"} levou o pote de ${st.stake * 4} fichas!`
            : `Pote dividido: cada vencedor levou ${st.stake * 2} fichas (a entrada de volta + metade das fichas dos adversários).`,
        points: 0,
        team: null,
      });
    }
    const updated = await db
      .update(schema.rooms)
      .set({ state: JSON.stringify(st), version: row.version + 1, updatedAt: Date.now() })
      .where(and(eq(schema.rooms.id, row.id), eq(schema.rooms.version, row.version)))
      .returning({ id: schema.rooms.id });
    if (updated.length > 0) {
      for (const payout of payouts) await creditChips(ctx, payout.playerId, payout.amount);
      ctx.invalidateQueries();
      return result;
    }
  }
  throw new Error("A mesa tá movimentada — tenta de novo.");
}

async function syncMember(
  ctx: Ctx,
  roomId: number,
  playerId: string,
  seat: number,
  name: string,
) {
  const db = ctx.db<typeof schema>();
  await db
    .delete(schema.roomMembers)
    .where(
      and(eq(schema.roomMembers.roomId, roomId), eq(schema.roomMembers.playerId, playerId)),
    );
  await db.insert(schema.roomMembers).values({
    roomId,
    playerId,
    seat,
    name,
    updatedAt: Date.now(),
  });
}

function requireSeat(st: RoomState, playerId: string): number {
  const seat = st.seats.findIndex((s) => s.kind === "human" && s.playerId === playerId);
  if (seat < 0) throw new Error("Você não está sentado nessa mesa.");
  return seat;
}

const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function makeCode(): string {
  let code = "";
  for (let i = 0; i < 5; i++)
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return code;
}

const playerIdField = z.string().max(80).optional();
const nameField = z.string().trim().max(24).optional();
const codeField = z.string().trim().min(4).max(8);

const accountSchema = z.object({
  username: z.string(),
  displayName: z.string(),
  avatarUrl: z.string().nullable(),
  email: z.string().nullable(),
  google: z.boolean(),
});

function publicAccount(account: {
  username: string;
  displayName: string;
  avatarUrl: string | null;
  email: string | null;
  google: boolean;
}) {
  return {
    username: account.username,
    displayName: account.displayName,
    avatarUrl: account.avatarUrl,
    email: account.email,
    google: account.google,
  };
}

export const Actions = {
  // ---- Conta: login/cadastro (Google é rota HTTP, ver index.ts) ----
  authStatus: defineAction({
    description: "Diz se há conta logada neste aparelho e se o login com Google está ligado.",
    request: z.object({ playerId: playerIdField }),
    response: z.object({
      account: accountSchema.nullable(),
      googleEnabled: z.boolean(),
      chips: z.number(),
    }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      return {
        account: ctx.account ? publicAccount(ctx.account) : null,
        googleEnabled: googleConfigured(),
        chips: await ensureWallet(ctx, me.id),
      };
    },
  }),

  register: defineAction({
    description: "Cria conta com nome de usuário e senha e já entra logado.",
    request: z.object({
      playerId: playerIdField,
      username: z.string().max(40),
      password: z.string().max(200),
      name: nameField,
    }),
    response: z.object({ token: z.string(), account: accountSchema, chips: z.number() }),
    async handler(ctx, args) {
      const store = ctx.durable();
      const account = await registerAccount(store, args.username, args.password, args.name);
      const chips = await migrateGuestIdentity(store, args.playerId, account.id);
      const token = await createSession(store, account.id);
      primeSessionCache(store, token, account);
      return { token, account: publicAccount(account), chips };
    },
  }),

  login: defineAction({
    description: "Entra numa conta existente com nome de usuário e senha.",
    request: z.object({
      playerId: playerIdField,
      username: z.string().max(40),
      password: z.string().max(200),
    }),
    response: z.object({ token: z.string(), account: accountSchema, chips: z.number() }),
    async handler(ctx, args) {
      const store = ctx.durable();
      const account = await loginAccount(store, args.username, args.password);
      const chips = await migrateGuestIdentity(store, args.playerId, account.id);
      const token = await createSession(store, account.id);
      primeSessionCache(store, token, account);
      return { token, account: publicAccount(account), chips };
    },
  }),

  logout: defineAction({
    description: "Sai da conta neste aparelho (a conta e as fichas continuam guardadas).",
    request: z.object({ playerId: playerIdField }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx): Promise<{ ok: true }> {
      await deleteSession(ctx.durable(), ctx.sessionToken);
      return { ok: true };
    },
  }),

  enterAsGuest: defineAction({
    description:
      "Entra como visitante: cada entrada nova começa com 100 fichas e o saldo da visita anterior é descartado. Conta logada não é afetada.",
    request: z.object({ playerId: playerIdField }),
    response: z.object({ chips: z.number() }),
    async handler(ctx, args) {
      // Nunca mexe na carteira de uma conta logada.
      if (ctx.account)
        throw new Error("Você já está logado na conta. Pra jogar como visitante, sai da conta primeiro.");
      if (!args.playerId || args.playerId.length < 8)
        throw new Error("Não consegui identificar este aparelho. Recarrega a página e tenta de novo.");
      const guestId = `guest:${args.playerId}`;
      const db = ctx.db<typeof schema>();
      // Se o visitante ainda está sentado numa mesa de fichas (ex.: fechou o
      // jogo no meio e a cadeira/entrada continuam valendo), não zera: as
      // fichas daquela mesa precisam continuar contando até o fim dela.
      const memberRows = await db
        .select()
        .from(schema.roomMembers)
        .where(eq(schema.roomMembers.playerId, guestId));
      for (const member of memberRows) {
        const rows = await db
          .select()
          .from(schema.rooms)
          .where(eq(schema.rooms.id, member.roomId))
          .limit(1);
        const row = rows[0];
        if (!row) continue;
        const st = JSON.parse(row.state) as RoomState;
        if (st.stake && st.seats.some((s) => s.playerId === guestId))
          return { chips: await ensureWallet(ctx, guestId) };
      }
      await ensureWallet(ctx, guestId);
      await db
        .update(schema.wallets)
        .set({ chips: START_CHIPS, updatedAt: Date.now() })
        .where(eq(schema.wallets.playerId, guestId));
      return { chips: START_CHIPS };
    },
  }),

  getProfile: defineAction({
    description: "Retorna o nome do perfil de quem abriu e as salas onde a pessoa está sentada.",
    request: z.object({ playerId: playerIdField }),
    response: z.object({
      viewerName: z.string().nullable(),
      chips: z.number(),
      rooms: z.array(
        z.object({
          code: z.string(),
          mode: z.enum(["dupla", "solo", "sem"]),
          phase: z.string(),
          players: z.array(z.string()),
          updatedAt: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const db = ctx.db<typeof schema>();
      const mine = await db
        .select()
        .from(schema.roomMembers)
        .where(eq(schema.roomMembers.playerId, me.id))
        .orderBy(desc(schema.roomMembers.updatedAt))
        .limit(8);
      const rooms = [];
      for (const member of mine) {
        const rows = await db
          .select()
          .from(schema.rooms)
          .where(eq(schema.rooms.id, member.roomId))
          .limit(1);
        const row = rows[0];
        if (!row) continue;
        const st = JSON.parse(row.state) as RoomState;
        if (!st.seats.some((s) => s.playerId === me.id)) continue;
        rooms.push({
          code: st.code,
          mode: st.mode,
          phase: st.phase,
          players: st.seats.filter((s) => s.kind !== "empty").map((s) => s.name),
          updatedAt: row.updatedAt,
        });
      }
      const chips = await ensureWallet(ctx, me.id);
      return { viewerName: me.name, chips, rooms };
    },
  }),

  createRoom: defineAction({
    description: "Cria uma sala de dominó com código e senta quem criou na primeira cadeira.",
    request: z.object({
      playerId: playerIdField,
      name: nameField,
      mode: z.enum(["dupla", "solo", "sem"]),
      target: z.number().int().min(50).max(500),
      fillBots: z.boolean(),
      quickStart: z.boolean(),
    }),
    response: z.object({ view: viewSchema }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const name = cleanName(args.name, me);
      const db = ctx.db<typeof schema>();
      // Limpeza oportunista de salas velhas.
      await db.delete(schema.rooms).where(lt(schema.rooms.updatedAt, Date.now() - 7 * 86400_000));
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = makeCode();
        const existing = await loadRoom(ctx, code);
        if (existing) continue;
        const st = newRoom(code, args.mode, args.target, args.fillBots, { playerId: me.id, name, avatarUrl: me.avatarUrl }, Date.now());
        if (args.quickStart) {
          fillBots(st);
          startHand(st, Date.now());
        }
        const inserted = await db
          .insert(schema.rooms)
          .values({
            code,
            state: JSON.stringify(st),
            version: 1,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          })
          .returning({ id: schema.rooms.id });
        const row = inserted[0];
        if (row) await syncMember(ctx, row.id, me.id, 0, name);
        ctx.invalidateQueries();
        return { view: toView(st, me.id) };
      }
      throw new Error("Não consegui criar a sala agora. Tenta de novo.");
    },
  }),

  joinRoom: defineAction({
    description: "Entra numa sala pelo código e senta na primeira cadeira livre.",
    request: z.object({ playerId: playerIdField, name: nameField, code: codeField }),
    response: z.object({ view: viewSchema }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const name = cleanName(args.name, me);
      const row = await loadRoom(ctx, args.code);
      if (!row) throw new Error("Sala não encontrada. Confere o código.");
      const view = await withRoom(ctx, args.code, (st) => {
        const already = st.seats.findIndex((s) => s.kind === "human" && s.playerId === me.id);
        if (already >= 0) {
          const seat = st.seats[already];
          if (seat) seat.name = name;
          if (seat && me.avatarUrl) seat.avatarUrl = me.avatarUrl;
          return { changed: true, result: toView(st, me.id) };
        }
        if (st.stake)
          throw new Error("Essa é uma mesa de fichas — entra por ela na tela Jogar apostando.");
        // Cadeira livre: vazia, ou robô no lobby (amigo tem prioridade).
        let idx = st.seats.findIndex((s) => s.kind === "empty");
        if (idx < 0 && st.phase === "lobby") idx = st.seats.findIndex((s) => s.kind === "bot");
        if (idx < 0) {
          // Mesa cheia: entra de espectador.
          return { changed: false, result: toView(st, me.id) };
        }
        st.seats[idx] = { kind: "human", playerId: me.id, name, avatarUrl: me.avatarUrl };
        return { changed: true, result: toView(st, me.id) };
      });
      if (view.mySeat !== null) await syncMember(ctx, row.id, me.id, view.mySeat, name);
      return { view };
    },
  }),

  getState: defineAction({
    description: "Lê o estado público da sala e a mão de quem está pedindo.",
    request: z.object({ playerId: playerIdField, code: codeField }),
    response: z.object({ view: viewSchema }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const row = await loadRoom(ctx, args.code);
      if (!row) throw new Error("Sala não encontrada. Confere o código.");
      const st = JSON.parse(row.state) as RoomState;
      return { view: toView(st, me.id) };
    },
  }),

  chooseTeam: defineAction({
    description:
      "Escolhe a equipe (A ou B) na sala de espera de uma partida em dupla, ou antes da revanche. Parceiros sentam frente a frente; máximo de 2 por equipe e ninguém troca depois que a partida começou.",
    request: z.object({
      playerId: playerIdField,
      code: codeField,
      team: z.number().int().min(0).max(1),
    }),
    response: z.object({ view: viewSchema }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const row = await loadRoom(ctx, args.code);
      if (!row) throw new Error("Sala não encontrada. Confere o código.");
      const view = await withRoom(ctx, args.code, (st) => {
        if (st.mode !== "dupla")
          throw new Error("Escolha de equipe é só no modo Dupla 2×2.");
        if (st.phase !== "lobby" && st.phase !== "matchEnd")
          throw new Error(
            "A partida já começou — equipe só troca na sala de espera ou antes da revanche.",
          );
        const seat = requireSeat(st, me.id);
        if (seat % 2 === args.team)
          return { changed: false, result: toView(st, me.id) };
        // Equipe é a paridade da cadeira: A = cadeiras 0 e 2, B = 1 e 3,
        // parceiros frente a frente. Escolher equipe é mudar de cadeira.
        const targets = [args.team, args.team + 2];
        const emptyIdx = targets.find((i) => st.seats[i]?.kind === "empty");
        const botIdx = targets.find((i) => st.seats[i]?.kind === "bot");
        const idx = emptyIdx ?? botIdx;
        if (idx === undefined)
          throw new Error(
            `Equipe ${args.team === 0 ? "A" : "B"} já tá cheia (2 jogadores). Escolhe a outra ou espera alguém trocar.`,
          );
        const mine = st.seats[seat] as (typeof st.seats)[number];
        const displaced = st.seats[idx] as (typeof st.seats)[number];
        st.seats[idx] = mine;
        // Cadeira vazia: a antiga fica livre pra quem chegar. Robô na
        // cadeira escolhida: ele troca de lugar com o jogador e vai pra
        // outra equipe, sem duplicar nem sumir.
        st.seats[seat] =
          displaced.kind === "bot"
            ? displaced
            : { kind: "empty", playerId: null, name: "" };
        if (st.hostSeat === seat) st.hostSeat = idx;
        st.eventSeq += 1;
        st.events.push({
          id: st.eventSeq,
          kind: "team",
          seat: idx,
          text: `${mine.name} entrou pra Equipe ${args.team === 0 ? "A" : "B"}.`,
          points: 0,
          team: args.team,
        });
        return { changed: true, result: toView(st, me.id) };
      });
      if (view.mySeat !== null) {
        const name = view.seats[view.mySeat]?.name ?? "";
        await syncMember(ctx, row.id, me.id, view.mySeat, name);
        // A voz da sala segue a cadeira nova.
        const db = ctx.db<typeof schema>();
        await db
          .update(schema.voicePresence)
          .set({ seat: view.mySeat, updatedAt: Date.now() })
          .where(
            and(
              eq(schema.voicePresence.roomCode, args.code.toUpperCase()),
              eq(schema.voicePresence.playerId, me.id),
            ),
          );
      }
      return { view };
    },
  }),

  startGame: defineAction({
    description: "O dono da sala começa a partida, completando com robôs se for o caso.",
    request: z.object({ playerId: playerIdField, code: codeField, fillBots: z.boolean() }),
    response: z.object({ view: viewSchema }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const view = await withRoom(ctx, args.code, (st) => {
        const seat = requireSeat(st, me.id);
        if (seat !== st.hostSeat) throw new Error("Só quem criou a sala começa o jogo.");
        if (st.phase !== "lobby") throw new Error("O jogo já começou.");
        st.fillBots = args.fillBots;
        if (args.fillBots) fillBots(st);
        if (st.seats.some((s) => s.kind === "empty"))
          throw new Error("Falta gente na mesa — chama os amigos ou completa com robôs.");
        st.scores = st.mode === "solo" ? [0, 0, 0, 0] : [0, 0];
        st.handNumber = 0;
        st.nextOpener = null;
        st.matchWinner = null;
        st.settled = false;
        st.rematchPaid = [];
        startHand(st, Date.now());
        return { changed: true, result: toView(st, me.id) };
      });
      return { view };
    },
  }),

  pickTile: defineAction({
    description: "Escolhe uma pedra virada da mesa no início da mão.",
    request: z.object({
      playerId: playerIdField,
      code: codeField,
      poolId: z.number().int().min(0).max(27),
    }),
    response: z.object({ view: viewSchema }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const view = await withRoom(ctx, args.code, (st) => {
        const seat = requireSeat(st, me.id);
        pickTile(st, seat, args.poolId, Date.now());
        return { changed: true, result: toView(st, me.id) };
      });
      return { view };
    },
  }),

  autoPick: defineAction({
    description: "Pega o resto das pedras automaticamente no início da mão.",
    request: z.object({ playerId: playerIdField, code: codeField }),
    response: z.object({ view: viewSchema }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const view = await withRoom(ctx, args.code, (st) => {
        const seat = requireSeat(st, me.id);
        autoPick(st, seat, Date.now());
        return { changed: true, result: toView(st, me.id) };
      });
      return { view };
    },
  }),

  playTile: defineAction({
    description: "Joga uma pedra numa das quatro pontas (ou no meio, na saída), podendo gritar cinquenta.",
    request: z.object({
      playerId: playerIdField,
      code: codeField,
      tile: tileSchema,
      arm: z.enum(["N", "E", "S", "W", "center"]),
      shout: z.boolean(),
    }),
    response: z.object({ view: viewSchema }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const view = await withRoom(ctx, args.code, (st) => {
        const seat = requireSeat(st, me.id);
        if (st.phase !== "playing") throw new Error("Não é hora de jogar pedra.");
        if (st.turn !== seat) throw new Error("Ainda não é sua vez.");
        applyPlay(st, seat, args.tile as Tile, args.arm as ArmId | "center", args.shout, Date.now());
        return { changed: true, result: toView(st, me.id) };
      });
      return { view };
    },
  }),

  passTurn: defineAction({
    description: "Passa a vez quando não tem pedra que encaixe.",
    request: z.object({ playerId: playerIdField, code: codeField }),
    response: z.object({ view: viewSchema }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const view = await withRoom(ctx, args.code, (st) => {
        const seat = requireSeat(st, me.id);
        if (st.phase !== "playing") throw new Error("Não é hora de passar.");
        if (st.turn !== seat) throw new Error("Ainda não é sua vez.");
        if (!st.center) throw new Error("Quem sai tem que jogar a carroça.");
        if (legalMoves(st, seat).length > 0)
          throw new Error("Você tem pedra pra jogar — não pode passar!");
        applyPass(st, seat, false, Date.now());
        return { changed: true, result: toView(st, me.id) };
      });
      return { view };
    },
  }),

  declareQuatro: defineAction({
    description: "Grita as quatro carroças valendo 40 antes de jogar a primeira pedra da mão.",
    request: z.object({ playerId: playerIdField, code: codeField }),
    response: z.object({ view: viewSchema }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const view = await withRoom(ctx, args.code, (st) => {
        const seat = requireSeat(st, me.id);
        const hand = st.hands[seat] ?? [];
        if (st.phase !== "playing" || st.mode === "sem" || st.playedThisHand[seat])
          throw new Error("Agora não dá mais pra gritar as quatro carroças.");
        if (hand.filter(isDouble).length !== 4)
          throw new Error("Você não está com quatro carroças.");
        if (st.quatro.some((q) => q.seat === seat)) throw new Error("Você já gritou.");
        st.quatro.push({ seat, played: 0 });
        st.eventSeq += 1;
        st.events.push({
          id: st.eventSeq,
          kind: "quatro",
          seat,
          text: `${st.seats[seat]?.name ?? "Jogador"} gritou: estou com quatro carroças, valendo 40!`,
          points: 0,
          team: null,
        });
        return { changed: true, result: toView(st, me.id) };
      });
      return { view };
    },
  }),

  nextHand: defineAction({
    description: "Começa a próxima mão depois que a anterior terminou.",
    request: z.object({ playerId: playerIdField, code: codeField }),
    response: z.object({ view: viewSchema }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const view = await withRoom(ctx, args.code, (st) => {
        requireSeat(st, me.id);
        if (st.phase !== "handEnd") throw new Error("A mão ainda não terminou.");
        startHand(st, Date.now());
        return { changed: true, result: toView(st, me.id) };
      });
      return { view };
    },
  }),

  rematch: defineAction({
    description:
      "Pede revanche; na mesa de fichas cada jogador confirma e paga só a própria entrada, e a partida recomeça quando todos confirmarem.",
    request: z.object({ playerId: playerIdField, code: codeField }),
    response: z.object({ view: viewSchema }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const row = await loadRoom(ctx, args.code);
      if (!row) throw new Error("Sala não encontrada. Confere o código.");
      const before = JSON.parse(row.state) as RoomState;
      if (!before.stake) {
        const view = await withRoom(ctx, args.code, (st) => {
          const seat = requireSeat(st, me.id);
          if (seat !== st.hostSeat) throw new Error("Só quem criou a sala pede revanche.");
          if (st.phase !== "matchEnd" && st.phase !== "handEnd")
            throw new Error("Termina a partida primeiro.");
          beginRematch(st);
          return { changed: true, result: toView(st, me.id) };
        });
        return { view };
      }
      // Mesa de fichas: ninguém paga pelo outro. Cada um confirma a própria
      // entrada; quando todos os jogadores sentados confirmarem, recomeça.
      const stake = before.stake;
      if (before.phase !== "matchEnd")
        throw new Error("Na mesa de fichas a revanche é só depois da partida.");
      if (!before.seats.some((s) => s.kind === "human" && s.playerId === me.id))
        throw new Error("Você não está sentado nessa mesa.");
      if ((before.rematchPaid ?? []).includes(me.id))
        return { view: toView(before, me.id) };
      if (!(await debitChips(ctx, me.id, stake)))
        throw new Error(
          `Você tá com poucas fichas pra revanche de ${stake}. Sai da mesa e pega fichas grátis na tela inicial.`,
        );
      let alreadyPaid = false;
      try {
        const view = await withRoom(ctx, args.code, (st) => {
          requireSeat(st, me.id);
          if (st.phase !== "matchEnd") throw new Error("A revanche já começou.");
          if (st.rematchPaid.includes(me.id)) {
            alreadyPaid = true;
            return { changed: false, result: toView(st, me.id) };
          }
          st.rematchPaid.push(me.id);
          const humans = st.seats.filter((s) => s.kind === "human" && s.playerId);
          const allPaid = humans.every(
            (s) => s.playerId && st.rematchPaid.includes(s.playerId),
          );
          if (allPaid) beginRematch(st);
          else {
            st.eventSeq += 1;
            st.events.push({
              id: st.eventSeq,
              kind: "rematch",
              seat: null,
              text: `${st.seats.find((s) => s.playerId === me.id)?.name ?? "Um jogador"} confirmou a revanche (${st.rematchPaid.length}/${humans.length}).`,
              points: 0,
              team: null,
            });
          }
          return { changed: true, result: toView(st, me.id) };
        });
        if (alreadyPaid) await creditChips(ctx, me.id, stake);
        return { view };
      } catch (error) {
        await creditChips(ctx, me.id, stake);
        throw error;
      }
    },
  }),

  leaveRoom: defineAction({
    description: "Sai da sala; no meio do jogo um robô assume a cadeira.",
    request: z.object({ playerId: playerIdField, code: codeField }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const me = caller(ctx, args.playerId);
      const row = await loadRoom(ctx, args.code);
      if (row) {
        let refund = 0;
        await withRoom(ctx, args.code, (st) => {
          const seat = st.seats.findIndex((s) => s.kind === "human" && s.playerId === me.id);
          if (seat < 0) return { changed: false, result: null };
          if (st.phase === "lobby" || (st.stake && st.phase === "matchEnd")) {
            // Mesa de fichas: saiu antes de começar, a entrada volta.
            if (st.stake && st.phase === "lobby") refund = st.stake;
            // Confirmou a revanche e saiu antes dela começar: entrada volta.
            if (st.stake && st.phase === "matchEnd" && st.rematchPaid.includes(me.id)) {
              refund = st.stake;
              st.rematchPaid = st.rematchPaid.filter((id) => id !== me.id);
            }
            st.seats[seat] = { kind: "empty", playerId: null, name: "" };
          } else {
            const used = new Set(st.seats.map((s) => s.name));
            const botName =
              ["Tião", "Zé do Pião", "Nego", "Chico"].find((n) => !used.has(n)) ?? "Robô";
            st.seats[seat] = { kind: "bot", playerId: null, name: botName };
            st.eventSeq += 1;
            st.events.push({
              id: st.eventSeq,
              kind: "leave",
              seat,
              text: `${botName} assumiu a cadeira.`,
              points: 0,
              team: null,
            });
            if (st.turn === seat) st.nextBotAt = Date.now() + 900;
          }
          if (st.hostSeat === seat) {
            const nextHuman = st.seats.findIndex((s) => s.kind === "human");
            if (nextHuman >= 0) st.hostSeat = nextHuman;
          }
          // Quem ficou já confirmou a revanche: ela começa com robôs no lugar.
          if (st.stake && st.phase === "matchEnd") {
            const humans = st.seats.filter((x) => x.kind === "human" && x.playerId);
            if (
              humans.length > 0 &&
              humans.every((x) => x.playerId && st.rematchPaid.includes(x.playerId))
            )
              beginRematch(st);
          }
          // Mesa de fichas sem nenhum jogador: libera a sala pra próxima turma.
          if (st.stake && !st.seats.some((s) => s.kind === "human")) {
            st.seats = st.seats.map(() => ({ kind: "empty" as const, playerId: null, name: "" }));
            st.phase = "lobby";
            st.hostSeat = 0;
            st.scores = st.mode === "solo" ? [0, 0, 0, 0] : [0, 0];
            st.handNumber = 0;
            st.nextOpener = null;
            st.matchWinner = null;
            st.handResult = null;
            st.settled = false;
            st.rematchPaid = [];
            st.center = null;
            st.arms = { N: [], E: [], S: [], W: [] };
            st.hands = [[], [], [], []];
            st.pool = [];
          }
          return { changed: true, result: null };
        });
        if (refund > 0) await creditChips(ctx, me.id, refund);
        const db = ctx.db<typeof schema>();
        // Saiu da sala, saiu da conversa por voz junto.
        await db
          .delete(schema.voicePresence)
          .where(
            and(
              eq(schema.voicePresence.roomCode, args.code.toUpperCase()),
              eq(schema.voicePresence.playerId, me.id),
            ),
          );
        await db
          .delete(schema.roomMembers)
          .where(
            and(eq(schema.roomMembers.roomId, row.id), eq(schema.roomMembers.playerId, me.id)),
          );
      }
      return { ok: true };
    },
  }),

  joinQueue: defineAction({
    description:
      "Entra na fila online do modo escolhido; quando junta 4 jogadores, cria a mesa e começa a partida.",
    request: z.object({
      playerId: playerIdField,
      name: nameField,
      mode: z.enum(["dupla", "solo"]),
    }),
    response: z.object({
      status: z.enum(["waiting", "matched"]),
      waiting: z.number(),
      view: viewSchema.nullable(),
    }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const name = cleanName(args.name, me);
      const target = 200;
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      // Fila velha de quem sumiu não segura vaga.
      await db
        .delete(schema.matchQueue)
        .where(
          and(
            isNull(schema.matchQueue.roomCode),
            lt(schema.matchQueue.updatedAt, now - 3 * 60_000),
          ),
        );
      const existing = await db
        .select()
        .from(schema.matchQueue)
        .where(eq(schema.matchQueue.playerId, me.id))
        .limit(1);
      const mine = existing[0];
      if (mine?.roomCode) {
        const row = await loadRoom(ctx, mine.roomCode);
        if (row) {
          const st = JSON.parse(row.state) as RoomState;
          if (st.seats.some((s) => s.playerId === me.id)) {
            return { status: "matched" as const, waiting: 4, view: toView(st, me.id) };
          }
        }
        await db.delete(schema.matchQueue).where(eq(schema.matchQueue.id, mine.id));
      } else if (mine) {
        await db
          .update(schema.matchQueue)
          .set({ name, mode: args.mode, target, updatedAt: now })
          .where(eq(schema.matchQueue.id, mine.id));
      } else {
        await db.insert(schema.matchQueue).values({
          playerId: me.id,
          name,
          mode: args.mode,
          target,
          roomCode: null,
          createdAt: now,
          updatedAt: now,
        });
      }

      // Tenta fechar a mesa com os 4 primeiros da fila do mesmo modo.
      for (let attempt = 0; attempt < 3; attempt++) {
        const waitingRows = await db
          .select()
          .from(schema.matchQueue)
          .where(
            and(
              eq(schema.matchQueue.mode, args.mode),
              eq(schema.matchQueue.target, target),
              isNull(schema.matchQueue.roomCode),
              gt(schema.matchQueue.updatedAt, Date.now() - 20_000),
            ),
          )
          .orderBy(asc(schema.matchQueue.createdAt))
          .limit(4);
        if (waitingRows.length < 4) break;
        if (!waitingRows.some((r) => r.playerId === me.id)) break;
        const code = makeCode();
        if (await loadRoom(ctx, code)) continue;
        const claimed = await db
          .update(schema.matchQueue)
          .set({ roomCode: code, updatedAt: Date.now() })
          .where(
            and(
              inArray(
                schema.matchQueue.id,
                waitingRows.map((r) => r.id),
              ),
              isNull(schema.matchQueue.roomCode),
            ),
          )
          .returning({ id: schema.matchQueue.id });
        if (claimed.length < 4) {
          // Outro fechamento pegou parte da fila; devolve o que peguei e tenta de novo.
          await db
            .update(schema.matchQueue)
            .set({ roomCode: null })
            .where(eq(schema.matchQueue.roomCode, code));
          continue;
        }
        const host = waitingRows[0] as (typeof waitingRows)[number];
        // Foto de quem entrou logado (conta Google) vai pro crachá.
        const acctIds = waitingRows
          .map((r) => r.playerId)
          .filter((id) => id.startsWith("acct:"))
          .map((id) => Number(id.slice(5)))
          .filter((id) => Number.isInteger(id));
        const avatarByPlayer = new Map<string, string | null>();
        if (acctIds.length > 0) {
          try {
            const store = ctx.durable();
            await store.ensureReady?.();
            const acctRows = await store.db
              .select()
              .from(store.accounts)
              .where(inArray(store.accounts.id, acctIds));
            for (const a of acctRows) avatarByPlayer.set(`acct:${a.id}`, a.avatarUrl ?? null);
          } catch {
            // sem foto desta vez; a partida não pode travar por isso
          }
        }
        const st = newRoom(
          code,
          args.mode,
          target,
          false,
          {
            playerId: host.playerId,
            name: host.name,
            avatarUrl: avatarByPlayer.get(host.playerId) ?? null,
          },
          Date.now(),
        );
        waitingRows.forEach((row, seat) => {
          st.seats[seat] = {
            kind: "human",
            playerId: row.playerId,
            name: row.name,
            avatarUrl: avatarByPlayer.get(row.playerId) ?? null,
          };
        });
        startHand(st, Date.now());
        const inserted = await db
          .insert(schema.rooms)
          .values({
            code,
            state: JSON.stringify(st),
            version: 1,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          })
          .returning({ id: schema.rooms.id });
        const roomRow = inserted[0];
        if (roomRow) {
          for (let seat = 0; seat < 4; seat++) {
            const row = waitingRows[seat] as (typeof waitingRows)[number];
            await syncMember(ctx, roomRow.id, row.playerId, seat, row.name);
          }
        }
        ctx.invalidateQueries();
        return { status: "matched" as const, waiting: 4, view: toView(st, me.id) };
      }

      // Alguém pode ter fechado a mesa comigo enquanto eu tentava.
      const after = await db
        .select()
        .from(schema.matchQueue)
        .where(eq(schema.matchQueue.playerId, me.id))
        .limit(1);
      if (after[0]?.roomCode) {
        const row = await loadRoom(ctx, after[0].roomCode);
        if (row) {
          const st = JSON.parse(row.state) as RoomState;
          return { status: "matched" as const, waiting: 4, view: toView(st, me.id) };
        }
      }
      const waitingRows = await db
        .select({ id: schema.matchQueue.id })
        .from(schema.matchQueue)
        .where(
          and(
            eq(schema.matchQueue.mode, args.mode),
            eq(schema.matchQueue.target, target),
            isNull(schema.matchQueue.roomCode),
            gt(schema.matchQueue.updatedAt, Date.now() - 20_000),
          ),
        );
      return { status: "waiting" as const, waiting: waitingRows.length, view: null };
    },
  }),

  leaveQueue: defineAction({
    description: "Sai da fila online antes de a mesa fechar.",
    request: z.object({ playerId: playerIdField }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const me = caller(ctx, args.playerId);
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.matchQueue)
        .where(
          and(
            eq(schema.matchQueue.playerId, me.id),
            isNull(schema.matchQueue.roomCode),
          ),
        );
      return { ok: true };
    },
  }),

  getStakeTables: defineAction({
    description:
      "Lista as mesas de fichas fictícias (1, 3, 5, 8, 10, 15 e 20 fichas, 4 salas de cada) no modo escolhido, com a ocupação de cada sala e o saldo de fichas.",
    request: z.object({
      playerId: playerIdField,
      mode: z.enum(["dupla", "solo"]),
    }),
    response: z.object({
      chips: z.number(),
      tables: z.array(
        z.object({
          stake: z.number(),
          tableIndex: z.number(),
          seated: z.number(),
          humans: z.number(),
          phase: z.string(),
          names: z.array(z.string()),
          iAmSeated: z.boolean(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const chips = await ensureWallet(ctx, me.id);
      const codes: string[] = [];
      for (const stake of STAKE_VALUES)
        for (let i = 1; i <= 4; i++) codes.push(stakeTableCode(args.mode, stake, i));
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.rooms)
        .where(inArray(schema.rooms.code, codes));
      const byCode = new Map(rows.map((r) => [r.code, r]));
      const tables = [];
      for (const stake of STAKE_VALUES) {
        for (let tableIndex = 1; tableIndex <= 4; tableIndex++) {
          const row = byCode.get(stakeTableCode(args.mode, stake, tableIndex));
          if (!row) {
            tables.push({
              stake, tableIndex, seated: 0, humans: 0, phase: "lobby",
              names: [] as string[], iAmSeated: false,
            });
            continue;
          }
          const st = JSON.parse(row.state) as RoomState;
          tables.push({
            stake,
            tableIndex,
            seated: st.seats.filter((s) => s.kind !== "empty").length,
            humans: st.seats.filter((s) => s.kind === "human").length,
            phase: st.phase,
            names: st.seats.filter((s) => s.kind !== "empty").map((s) => s.name),
            iAmSeated: st.seats.some((s) => s.kind === "human" && s.playerId === me.id),
          });
        }
      }
      return { chips, tables };
    },
  }),

  joinStakeTable: defineAction({
    description:
      "Senta numa mesa de fichas fictícias cobrando a entrada da carteira; quando a sala fecha 4 jogadores, a partida começa.",
    request: z.object({
      playerId: playerIdField,
      name: nameField,
      mode: z.enum(["dupla", "solo"]),
      stake: z.number().int(),
      tableIndex: z.number().int().min(1).max(4),
    }),
    response: z.object({ view: viewSchema, chips: z.number() }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const name = cleanName(args.name, me);
      if (!STAKE_VALUES.includes(args.stake))
        throw new Error("Essa mesa não existe. Escolhe um dos valores da tela.");
      const code = stakeTableCode(args.mode, args.stake, args.tableIndex);
      const db = ctx.db<typeof schema>();
      let row = await loadRoom(ctx, code);
      if (!row) {
        const st = newRoom(
          code, args.mode, 200, true,
          { playerId: me.id, name, avatarUrl: me.avatarUrl }, Date.now(), args.stake, args.tableIndex,
        );
        // A primeira cadeira nasce com quem criou; a cobrança vem logo abaixo
        // e, se faltar ficha, a cadeira é liberada.
        try {
          const inserted = await db
            .insert(schema.rooms)
            .values({
              code,
              state: JSON.stringify(st),
              version: 1,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            })
            .returning({ id: schema.rooms.id });
          row = (await loadRoom(ctx, code)) ?? null;
          if (inserted[0] && row) {
            if (!(await debitChips(ctx, me.id, args.stake))) {
              await withRoom(ctx, code, (s) => {
                s.seats[0] = { kind: "empty", playerId: null, name: "" };
                return { changed: true, result: null };
              });
              throw new Error(
                `Você tá com poucas fichas pra mesa de ${args.stake}. Pega fichas grátis ou escolhe uma mesa menor.`,
              );
            }
            await syncMember(ctx, row.id, me.id, 0, name);
            ctx.invalidateQueries();
            return { view: toView(st, me.id), chips: await ensureWallet(ctx, me.id) };
          }
        } catch (error) {
          if (error instanceof Error && error.message.includes("poucas fichas")) throw error;
          row = await loadRoom(ctx, code);
          if (!row) throw new Error("Não consegui abrir a sala agora. Tenta de novo.");
        }
      }
      if (!row) throw new Error("Não consegui abrir a sala agora. Tenta de novo.");
      const roomRow = row;
      // Confere o saldo antes de sentar, pra não fechar a mesa sem pagar.
      const current = JSON.parse(roomRow.state) as RoomState;
      const alreadySeated = current.seats.some(
        (s) => s.kind === "human" && s.playerId === me.id,
      );
      if (
        !alreadySeated &&
        current.phase === "lobby" &&
        current.seats.some((s) => s.kind === "empty") &&
        (await ensureWallet(ctx, me.id)) < args.stake
      )
        throw new Error(
          `Você tá com poucas fichas pra mesa de ${args.stake}. Pega fichas grátis ou escolhe uma mesa menor.`,
        );
      let newlySeated = false;
      let chargeOnJoin = false;
      const view = await withRoom(ctx, code, (st) => {
        const already = st.seats.findIndex(
          (s) => s.kind === "human" && s.playerId === me.id,
        );
        if (already >= 0) {
          const seat = st.seats[already];
          if (seat) seat.name = name;
          if (seat && me.avatarUrl) seat.avatarUrl = me.avatarUrl;
          return { changed: true, result: toView(st, me.id) };
        }
        let idx = -1;
        if (st.phase === "lobby" || st.phase === "matchEnd")
          idx = st.seats.findIndex((s) => s.kind === "empty");
        if (idx < 0) {
          // Mesa cheia ou partida rolando: entra de espectador, sem cobrar.
          return { changed: false, result: toView(st, me.id) };
        }
        st.seats[idx] = { kind: "human", playerId: me.id, name, avatarUrl: me.avatarUrl };
        if (!st.seats.some((s, i) => i !== idx && s.kind === "human"))
          st.hostSeat = idx;
        newlySeated = true;
        // Sentou com a partida já encerrada: paga só na revanche.
        chargeOnJoin = st.phase === "lobby";
        // Fechou 4 jogadores no lobby: a partida começa sozinha.
        if (st.phase === "lobby" && st.seats.every((s) => s.kind === "human")) {
          st.scores = st.mode === "solo" ? [0, 0, 0, 0] : [0, 0];
          st.handNumber = 0;
          st.nextOpener = null;
          st.matchWinner = null;
          st.settled = false;
          st.rematchPaid = [];
          startHand(st, Date.now());
        }
        return { changed: true, result: toView(st, me.id) };
      });
      if (newlySeated && chargeOnJoin) {
        if (!(await debitChips(ctx, me.id, args.stake))) {
          await withRoom(ctx, code, (st) => {
            const seat = st.seats.findIndex(
              (s) => s.kind === "human" && s.playerId === me.id,
            );
            if (seat >= 0 && st.phase === "lobby")
              st.seats[seat] = { kind: "empty", playerId: null, name: "" };
            return { changed: seat >= 0, result: null };
          });
          throw new Error(
            `Você tá com poucas fichas pra mesa de ${args.stake}. Pega fichas grátis ou escolhe uma mesa menor.`,
          );
        }
      }
      if (newlySeated && view.mySeat !== null)
        await syncMember(ctx, roomRow.id, me.id, view.mySeat, name);
      return { view, chips: await ensureWallet(ctx, me.id) };
    },
  }),

  claimChips: defineAction({
    description: "Recarrega a carteira com fichas fictícias grátis quando o saldo fica baixo.",
    request: z.object({ playerId: playerIdField }),
    response: z.object({ chips: z.number() }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const chips = await ensureWallet(ctx, me.id);
      if (chips >= 20)
        throw new Error("Você ainda tem ficha pra jogar. A recarga grátis libera abaixo de 20.");
      const { store, db, wallets, isAccount } = walletTarget(ctx, me.id);
      try {
        if (isAccount) await store.ensureReady?.();
        await db
          .update(wallets)
          .set({ chips: START_CHIPS, updatedAt: Date.now() })
          .where(eq(wallets.playerId, me.id));
      } catch (error) {
        if (isAccount) throw new Error(DB_DOWN_MESSAGE);
        throw error;
      }
      if (isAccount) cacheWallet(store, me.id, START_CHIPS);
      ctx.invalidateQueries();
      return { chips: START_CHIPS };
    },
  }),

  // ---- Voz ao vivo dentro da sala ----
  // O áudio vai direto de aparelho pra aparelho (WebRTC); o servidor só
  // marca quem está na conversa daquela sala e repassa a sinalização da
  // conexão entre cadeiras. Nada de áudio é gravado ou guardado.
  voiceSync: defineAction({
    description:
      "Marca presença na conversa por voz da sala e recebe quem está nela e os sinais de conexão pendentes.",
    request: z.object({
      playerId: playerIdField,
      code: codeField,
      micOn: z.boolean(),
    }),
    response: z.object({
      peers: z.array(z.object({ seat: z.number(), micOn: z.boolean() })),
      signals: z.array(
        z.object({
          id: z.number(),
          fromSeat: z.number(),
          kind: z.string(),
          payload: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const code = args.code.toUpperCase();
      const row = await loadRoom(ctx, code);
      if (!row) throw new Error("Sala não encontrada. Confere o código.");
      const st = JSON.parse(row.state) as RoomState;
      const mySeat = requireSeat(st, me.id);
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      await db
        .insert(schema.voicePresence)
        .values({
          roomCode: code,
          playerId: me.id,
          seat: mySeat,
          micOn: args.micOn ? 1 : 0,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [schema.voicePresence.roomCode, schema.voicePresence.playerId],
          set: { seat: mySeat, micOn: args.micOn ? 1 : 0, updatedAt: now },
        });
      // Quem fechou a tela some da conversa; sinal velho é descartado.
      await db
        .delete(schema.voicePresence)
        .where(
          and(
            eq(schema.voicePresence.roomCode, code),
            lt(schema.voicePresence.updatedAt, now - 12_000),
          ),
        );
      await db
        .delete(schema.voiceSignals)
        .where(
          and(
            eq(schema.voiceSignals.roomCode, code),
            lt(schema.voiceSignals.createdAt, now - 90_000),
          ),
        );
      const presence = await db
        .select()
        .from(schema.voicePresence)
        .where(eq(schema.voicePresence.roomCode, code));
      const peers = presence
        .filter((p) => p.playerId !== me.id && p.seat !== mySeat)
        // Só cadeira com gente de verdade na sala entra na conversa.
        .filter((p) => st.seats[p.seat]?.kind === "human")
        .map((p) => ({ seat: p.seat, micOn: p.micOn === 1 }));
      const pending = await db
        .select()
        .from(schema.voiceSignals)
        .where(
          and(
            eq(schema.voiceSignals.roomCode, code),
            eq(schema.voiceSignals.toSeat, mySeat),
          ),
        )
        .orderBy(asc(schema.voiceSignals.id))
        .limit(60);
      if (pending.length > 0) {
        await db
          .delete(schema.voiceSignals)
          .where(
            inArray(
              schema.voiceSignals.id,
              pending.map((s) => s.id),
            ),
          );
      }
      return {
        peers,
        signals: pending.map((s) => ({
          id: s.id,
          fromSeat: s.fromSeat,
          kind: s.kind,
          payload: s.payload,
        })),
      };
    },
  }),

  voiceSignal: defineAction({
    description: "Repassa um sinal de conexão de voz pra outra cadeira da mesma sala.",
    request: z.object({
      playerId: playerIdField,
      code: codeField,
      toSeat: z.number().int().min(0).max(3),
      kind: z.enum(["offer", "answer", "ice"]),
      payload: z.string().min(2).max(30_000),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const code = args.code.toUpperCase();
      const row = await loadRoom(ctx, code);
      if (!row) throw new Error("Sala não encontrada. Confere o código.");
      const st = JSON.parse(row.state) as RoomState;
      const mySeat = requireSeat(st, me.id);
      if (args.toSeat === mySeat) throw new Error("Sinal pra si mesmo não vale.");
      if (st.seats[args.toSeat]?.kind !== "human")
        throw new Error("Essa cadeira não tem gente pra ouvir.");
      const db = ctx.db<typeof schema>();
      await db.insert(schema.voiceSignals).values({
        roomCode: code,
        fromSeat: mySeat,
        toSeat: args.toSeat,
        kind: args.kind,
        payload: args.payload,
        createdAt: Date.now(),
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  voiceLeave: defineAction({
    description: "Sai da conversa por voz da sala e apaga os sinais pendentes.",
    request: z.object({ playerId: playerIdField, code: codeField }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const code = args.code.toUpperCase();
      const db = ctx.db<typeof schema>();
      const mine = await db
        .select()
        .from(schema.voicePresence)
        .where(
          and(
            eq(schema.voicePresence.roomCode, code),
            eq(schema.voicePresence.playerId, me.id),
          ),
        )
        .limit(1);
      await db
        .delete(schema.voicePresence)
        .where(
          and(
            eq(schema.voicePresence.roomCode, code),
            eq(schema.voicePresence.playerId, me.id),
          ),
        );
      const mySeat = mine[0]?.seat;
      if (mySeat !== undefined) {
        await db
          .delete(schema.voiceSignals)
          .where(
            and(
              eq(schema.voiceSignals.roomCode, code),
              sql`(${schema.voiceSignals.fromSeat} = ${mySeat} OR ${schema.voiceSignals.toSeat} = ${mySeat})`,
            ),
          );
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  tick: defineAction({
    description: "Avança robôs, timeouts de 60 segundos e a próxima mão automática.",
    request: z.object({ playerId: playerIdField, code: codeField }),
    response: z.object({ view: viewSchema }),
    async handler(ctx, args) {
      const me = caller(ctx, args.playerId);
      const view = await withRoom(ctx, args.code, (st) => {
        const changed = tick(st, Date.now());
        return { changed, result: toView(st, me.id) };
      });
      return { view };
    },
  }),
} satisfies ActionsModule;
