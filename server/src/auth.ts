// Contas do Dominó Online (PONTIPLAY): cadastro/login com nome de usuário
// + senha e "Entrar com Google" (OAuth 2.0, authorization code).
//
// Segurança:
// - Senha nunca é guardada em texto puro nem logada: só hash scrypt com sal.
// - A sessão é um token aleatório guardado no aparelho; no banco fica só o
//   hash (SHA-256) do token, com validade de 90 dias.
// - Logado, a identidade na mesa é `acct:<id da conta>` — fichas, salas e
//   fila ficam ligados à conta, não ao aparelho. A mesma conta em dois
//   aparelhos é o mesmo jogador (não senta em duas cadeiras).
// - Visitante continua jogando sem conta, identificado pelo aparelho.
//
// Google: só funciona com GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET nas
// variáveis de ambiente (ver README). Sem elas, o botão nem aparece.
//
// Onde as contas moram: com DATABASE_URL no ambiente, contas/sessões/fichas
// de conta ficam no Postgres durável (Neon, ver durable.ts) e sobrevivem a
// deploy/restart do servidor. Sem a variável, tudo cai pro SQLite local
// (modo antigo). Salas/fila/voz e carteira de visitante são sempre locais.
// As funções daqui recebem um AccountStore com o banco e as tabelas certos
// pra cada mundo, então a lógica é uma só pros dois.
import {
  createHash,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, lt } from "drizzle-orm";

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number },
) => Promise<Buffer>;

export interface AccountInfo {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  email: string | null;
  google: boolean;
}

type Db = any;

/**
 * Banco de contas + banco local, juntos. `db`/`accounts`/`sessions`/
 * `wallets` são o mundo durável (Postgres com DATABASE_URL, ou o próprio
 * SQLite no modo antigo); `localDb`/`local` são sempre o SQLite das salas,
 * fila, voz e carteira de visitante.
 */
export interface AccountStore {
  kind: "pg" | "sqlite";
  db: Db;
  accounts: any;
  sessions: any;
  wallets: any;
  localDb: Db;
  local: any;
  caches: {
    sessions: Map<string, { account: AccountInfo; expiresAt: number; cachedAt: number }>;
    wallets: Map<string, { chips: number; cachedAt: number }>;
  };
  /** Garante as tabelas duráveis criadas (só no Postgres; retenta se falhar). */
  ensureReady?: () => Promise<void>;
}

const SESSION_MS = 90 * 86400_000;
const START_CHIPS = 100;

// Caches em memória: a tela busca estado a cada 1,5s e cada requisição
// resolve a sessão — sem cache, isso bateria no Neon o tempo todo e
// queimaria as horas grátis dele. Sessão resolvida e saldo de conta ficam
// 5 min em memória; logout e débito/crédito invalidam na hora.
const CACHE_MS = 5 * 60_000;

export function cacheWallet(store: AccountStore, playerId: string, chips: number) {
  store.caches.wallets.set(playerId, { chips, cachedAt: Date.now() });
}

export function cachedWallet(
  store: AccountStore,
  playerId: string,
  allowStale = false,
): number | null {
  const entry = store.caches.wallets.get(playerId);
  if (!entry) return null;
  if (!allowStale && Date.now() - entry.cachedAt > CACHE_MS) return null;
  return entry.chips;
}

export function invalidateWalletCache(store: AccountStore, playerId: string) {
  store.caches.wallets.delete(playerId);
}

// Banco de contas fora do ar vira erro claro em português, sem vazar
// detalhe técnico (host, código do Postgres) pra tela.
export const DB_DOWN_MESSAGE =
  "O banco de contas tá fora do ar agora. Tenta de novo em instantes — dá pra jogar como visitante enquanto isso.";

function isUniqueViolation(error: any): boolean {
  // O drizzle pode embrulhar o erro do driver em `cause`.
  const code = error?.code ?? error?.cause?.code;
  return (
    code === "23505" || // Postgres unique_violation
    String(code ?? "").startsWith("SQLITE_CONSTRAINT") ||
    /UNIQUE constraint failed/i.test(String(error?.message ?? "")) ||
    /duplicate key value violates unique constraint/i.test(
      String(error?.cause?.message ?? error?.message ?? ""),
    )
  );
}

/** Roda uma operação no banco durável traduzindo falha de banco. */
async function durable<T>(store: AccountStore, fn: () => Promise<T>): Promise<T> {
  try {
    await store.ensureReady?.();
    return await fn();
  } catch (error: any) {
    // Erros de regra (usuário existe, senha errada...) já são mensagens
    // prontas pra tela e passam direto; o resto é banco fora do ar.
    if (error instanceof Error && error.message === DB_DOWN_MESSAGE) throw error;
    if (error?.__userMessage) throw error;
    // Colisão de único (corrida de cadastro/carteira) quem chamou trata.
    if (isUniqueViolation(error)) throw error;
    throw new Error(DB_DOWN_MESSAGE);
  }
}

function userError(message: string): Error {
  const error = new Error(message) as any;
  error.__userMessage = true;
  return error;
}

function toInfo(row: any): AccountInfo {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl ?? null,
    email: row.email ?? null,
    google: !!row.googleSub,
  };
}

// ---------- Senha (scrypt com sal) ----------

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB64, hashB64] = parts as [string, string, string, string, string, string];
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// ---------- Validação ----------

const USERNAME_RE = /^[\p{L}\p{N}._-]{3,20}$/u;

export function validateUsername(raw: string): string {
  const username = raw.trim();
  if (!USERNAME_RE.test(username))
    throw new Error(
      "Nome de usuário precisa ter de 3 a 20 letras ou números (pode ponto, traço e underline, sem espaço).",
    );
  return username;
}

export function validatePassword(password: string): void {
  if (password.length < 6)
    throw new Error("A senha precisa ter pelo menos 6 caracteres.");
  if (password.length > 72)
    throw new Error("Senha longa demais — usa até 72 caracteres.");
}

// ---------- Sessão ----------

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(
  store: AccountStore,
  accountId: number,
): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  await durable(store, async () => {
    // Limpeza oportunista de sessões vencidas.
    await store.db.delete(store.sessions).where(lt(store.sessions.expiresAt, now));
    await store.db.insert(store.sessions).values({
      tokenHash: tokenHash(token),
      accountId,
      createdAt: now,
      expiresAt: now + SESSION_MS,
    });
  });
  return token;
}

/** Guarda a sessão recém-criada no cache (login/cadastro/Google). */
export function primeSessionCache(
  store: AccountStore,
  token: string,
  account: AccountInfo,
) {
  store.caches.sessions.set(tokenHash(token), {
    account,
    expiresAt: Date.now() + SESSION_MS,
    cachedAt: Date.now(),
  });
}

export async function resolveSession(
  store: AccountStore,
  token: string | undefined | null,
): Promise<AccountInfo | null> {
  if (!token || token.length < 20 || token.length > 200) return null;
  const hash = tokenHash(token);
  const cached = store.caches.sessions.get(hash);
  if (
    cached &&
    cached.expiresAt > Date.now() &&
    Date.now() - cached.cachedAt <= CACHE_MS
  )
    return cached.account;
  try {
    return await durable(store, async () => {
      const rows = await store.db
        .select()
        .from(store.sessions)
        .where(
          and(
            eq(store.sessions.tokenHash, hash),
            gt(store.sessions.expiresAt, Date.now()),
          ),
        )
        .limit(1);
      const session = rows[0];
      if (!session) {
        store.caches.sessions.delete(hash);
        return null;
      }
      const accounts = await store.db
        .select()
        .from(store.accounts)
        .where(eq(store.accounts.id, session.accountId))
        .limit(1);
      if (!accounts[0]) return null;
      const account = toInfo(accounts[0]);
      store.caches.sessions.set(hash, {
        account,
        expiresAt: Number(session.expiresAt),
        cachedAt: Date.now(),
      });
      return account;
    });
  } catch {
    // Banco de contas fora do ar não pode derrubar o jogo: quem já estava
    // logado continua pela sessão em memória (se não venceu); sem cache,
    // entra como visitante e robôs/visitante seguem jogando.
    if (cached && cached.expiresAt > Date.now()) return cached.account;
    return null;
  }
}

export async function deleteSession(
  store: AccountStore,
  token: string | undefined | null,
) {
  if (!token) return;
  store.caches.sessions.delete(tokenHash(token));
  // Logout é melhor esforço: se o banco estiver fora, o cache já caiu e o
  // aparelho descarta o token; a sessão órfã vence sozinha.
  try {
    await durable(store, async () => {
      await store.db
        .delete(store.sessions)
        .where(eq(store.sessions.tokenHash, tokenHash(token)));
    });
  } catch {
    // segue o logout
  }
}

// ---------- Fichas do visitante -> conta ----------

/**
 * Ao cadastrar/logar, se a conta ainda não tem carteira e o visitante deste
 * aparelho tem uma, as fichas do visitante passam pra conta (e a carteira do
 * visitante some, pra não duplicar). Se a conta já tem carteira, nada mexe:
 * o saldo da conta é o que vale em qualquer aparelho. Carteira da conta é
 * durável; a do visitante é local — a migração cruza os dois bancos em
 * passos sequenciais, sem transação distribuída (o pior caso é a carteira
 * do visitante sobrar e ser descartada na próxima entrada como visitante).
 */
export async function migrateGuestWallet(
  store: AccountStore,
  guestPlayerId: string | undefined,
  accountId: number,
): Promise<number> {
  const acctId = `acct:${accountId}`;
  const existing = await durable(store, () =>
    store.db
      .select()
      .from(store.wallets)
      .where(eq(store.wallets.playerId, acctId))
      .limit(1),
  );
  if (existing[0]) {
    cacheWallet(store, acctId, existing[0].chips);
    return existing[0].chips;
  }

  let chips = START_CHIPS;
  if (guestPlayerId && guestPlayerId.length >= 8) {
    const guestId = `guest:${guestPlayerId}`;
    const guest = await store.localDb
      .select()
      .from(store.local.wallets)
      .where(eq(store.local.wallets.playerId, guestId))
      .limit(1);
    if (guest[0]) {
      chips = guest[0].chips;
      await store.localDb
        .delete(store.local.wallets)
        .where(eq(store.local.wallets.playerId, guestId));
    }
  }
  try {
    await durable(store, () =>
      store.db.insert(store.wallets).values({
        playerId: acctId,
        chips,
        updatedAt: Date.now(),
      }),
    );
  } catch (error: any) {
    if (error?.message === DB_DOWN_MESSAGE) throw error;
    const again = await durable(store, () =>
      store.db
        .select()
        .from(store.wallets)
        .where(eq(store.wallets.playerId, acctId))
        .limit(1),
    );
    const found = again[0]?.chips ?? chips;
    cacheWallet(store, acctId, found);
    return found;
  }
  cacheWallet(store, acctId, chips);
  return chips;
}

/**
 * Migração completa do visitante deste aparelho pra conta: fichas (acima),
 * cadeiras em salas abertas, fila online e registro de membro passam a ser
 * da conta — quem se cadastra no meio de uma mesa não perde a cadeira nem a
 * entrada da mesa de fichas. Se a conta já está sentada na mesma sala, a
 * cadeira do visitante é liberada (mesma conta nunca ocupa duas). Salas,
 * fila e membros são sempre do banco local.
 */
export async function migrateGuestIdentity(
  store: AccountStore,
  guestPlayerId: string | undefined,
  accountId: number,
): Promise<number> {
  const chips = await migrateGuestWallet(store, guestPlayerId, accountId);
  if (!guestPlayerId || guestPlayerId.length < 8) return chips;
  const db = store.localDb;
  const local = store.local;
  const guestId = `guest:${guestPlayerId}`;
  const acctId = `acct:${accountId}`;

  const roomRows = await db.select().from(local.rooms);
  for (const row of roomRows) {
    if (!row.state.includes(guestId)) continue;
    const st = JSON.parse(row.state);
    const acctSeated = st.seats?.some((s: any) => s.playerId === acctId);
    let changed = false;
    for (const seat of st.seats ?? []) {
      if (seat.playerId !== guestId) continue;
      if (acctSeated) {
        seat.kind = "empty";
        seat.playerId = null;
        seat.name = "";
        seat.avatarUrl = null;
      } else {
        seat.playerId = acctId;
      }
      changed = true;
    }
    if (Array.isArray(st.rematchPaid) && st.rematchPaid.includes(guestId)) {
      st.rematchPaid = st.rematchPaid.map((id: string) => (id === guestId ? acctId : id));
      changed = true;
    }
    if (changed)
      await db
        .update(local.rooms)
        .set({ state: JSON.stringify(st), version: row.version + 1, updatedAt: Date.now() })
        .where(eq(local.rooms.id, row.id));
  }

  await db
    .update(local.roomMembers)
    .set({ playerId: acctId, updatedAt: Date.now() })
    .where(eq(local.roomMembers.playerId, guestId));

  const acctQueue = await db
    .select()
    .from(local.matchQueue)
    .where(eq(local.matchQueue.playerId, acctId))
    .limit(1);
  if (acctQueue[0]) {
    await db.delete(local.matchQueue).where(eq(local.matchQueue.playerId, guestId));
  } else {
    await db
      .update(local.matchQueue)
      .set({ playerId: acctId, updatedAt: Date.now() })
      .where(eq(local.matchQueue.playerId, guestId));
  }
  return chips;
}

// ---------- Cadastro e login nome/senha ----------

// Freio simples contra tentativa de adivinhar senha: 10 erros em 10 minutos
// por usuário (em memória; zera no restart, tudo bem pra este tamanho).
const loginFailures = new Map<string, { count: number; until: number }>();

function checkLoginThrottle(usernameKey: string) {
  const entry = loginFailures.get(usernameKey);
  if (entry && entry.count >= 10 && entry.until > Date.now())
    throw new Error("Muitas tentativas erradas. Espera uns minutos e tenta de novo.");
}

function noteLoginFailure(usernameKey: string) {
  const now = Date.now();
  const entry = loginFailures.get(usernameKey);
  if (!entry || entry.until <= now)
    loginFailures.set(usernameKey, { count: 1, until: now + 10 * 60_000 });
  else entry.count += 1;
}

export async function registerAccount(
  store: AccountStore,
  rawUsername: string,
  password: string,
  displayName?: string,
): Promise<AccountInfo> {
  const username = validateUsername(rawUsername);
  validatePassword(password);
  const usernameKey = username.toLowerCase();
  return durable(store, async () => {
    const existing = await store.db
      .select()
      .from(store.accounts)
      .where(eq(store.accounts.usernameKey, usernameKey))
      .limit(1);
    if (existing[0])
      throw userError("Esse nome de usuário já existe. Escolhe outro ou entra na conta.");
    const now = Date.now();
    const name = (displayName ?? "").trim().slice(0, 24) || username;
    try {
      const inserted = await store.db
        .insert(store.accounts)
        .values({
          username,
          usernameKey,
          email: null,
          emailKey: null,
          passwordHash: await hashPassword(password),
          googleSub: null,
          displayName: name,
          avatarUrl: null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      return toInfo(inserted[0]);
    } catch (error: any) {
      if (isUniqueViolation(error))
        throw userError("Esse nome de usuário já existe. Escolhe outro ou entra na conta.");
      throw error;
    }
  });
}

export async function loginAccount(
  store: AccountStore,
  rawUsername: string,
  password: string,
): Promise<AccountInfo> {
  const usernameKey = rawUsername.trim().toLowerCase();
  checkLoginThrottle(usernameKey);
  return durable(store, async () => {
    const rows = await store.db
      .select()
      .from(store.accounts)
      .where(eq(store.accounts.usernameKey, usernameKey))
      .limit(1);
    const row = rows[0];
    // Mesma mensagem pra usuário inexistente e senha errada, sem entregar qual foi.
    if (!row || !row.passwordHash || !(await verifyPassword(password, row.passwordHash))) {
      noteLoginFailure(usernameKey);
      throw userError(
        row && !row.passwordHash
          ? "Essa conta entra pelo Google. Toca em “Entrar com Google”."
          : "Usuário ou senha errados. Confere e tenta de novo.",
      );
    }
    loginFailures.delete(usernameKey);
    return toInfo(row);
  });
}

// ---------- Entrar com Google (OAuth 2.0) ----------

export function googleConfigured(): boolean {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function googleRedirectUri(req: {
  headers: Record<string, string | string[] | undefined>;
}): string {
  if (process.env.GOOGLE_REDIRECT_URI) return process.env.GOOGLE_REDIRECT_URI;
  const proto =
    (req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0]?.trim() ||
    "https";
  const host = req.headers.host ?? "localhost";
  return `${proto}://${host}/auth/google/callback`;
}

export function googleAuthUrl(state: string, redirectUri: string): string {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export interface GoogleProfile {
  sub: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
}

export async function exchangeGoogleCode(
  code: string,
  redirectUri: string,
): Promise<GoogleProfile> {
  try {
    return await exchangeGoogleCodeInner(code, redirectUri);
  } catch (error) {
    if (error instanceof Error && /Google/.test(error.message)) throw error;
    throw new Error("Não consegui falar com o Google agora. Tenta de novo em instantes.");
  }
}

async function exchangeGoogleCodeInner(
  code: string,
  redirectUri: string,
): Promise<GoogleProfile> {
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID ?? "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!tokenRes.ok) throw new Error("O Google não confirmou o login. Tenta de novo.");
  const token = (await tokenRes.json()) as { access_token?: string };
  if (!token.access_token) throw new Error("O Google não confirmou o login. Tenta de novo.");
  const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Bearer ${token.access_token}` },
  });
  if (!infoRes.ok) throw new Error("Não consegui ler seu perfil do Google. Tenta de novo.");
  const info = (await infoRes.json()) as any;
  if (!info.sub) throw new Error("Não consegui ler seu perfil do Google. Tenta de novo.");
  return {
    sub: String(info.sub),
    email: info.email ? String(info.email) : null,
    emailVerified: info.email_verified === true || info.email_verified === "true",
    name: info.name ? String(info.name) : null,
    picture: info.picture ? String(info.picture) : null,
  };
}

function usernameFromGoogle(profile: GoogleProfile): string {
  const base =
    (profile.email?.split("@")[0] ?? profile.name ?? "jogador")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9._-]/g, "")
      .slice(0, 16) || "jogador";
  return base.length >= 3 ? base : `${base}123`.slice(0, 20);
}

/**
 * Conta Google vira conta do jogo. Decisão sobre e-mail repetido: se o e-mail
 * (verificado pelo Google) já tem conta nome/senha, o Google é LIGADO nessa
 * mesma conta — mesma carteira de fichas, sem duplicar, e a senha continua
 * funcionando. Sem e-mail verificado, cria conta nova só do Google.
 */
export async function upsertGoogleAccount(
  store: AccountStore,
  profile: GoogleProfile,
): Promise<AccountInfo> {
  return durable(store, () => upsertGoogleAccountInner(store, profile));
}

async function upsertGoogleAccountInner(
  store: AccountStore,
  profile: GoogleProfile,
): Promise<AccountInfo> {
  const now = Date.now();
  const bySub = await store.db
    .select()
    .from(store.accounts)
    .where(eq(store.accounts.googleSub, profile.sub))
    .limit(1);
  if (bySub[0]) {
    const row = bySub[0];
    const displayName = (profile.name ?? row.displayName).slice(0, 24);
    await store.db
      .update(store.accounts)
      .set({
        displayName,
        avatarUrl: profile.picture ?? row.avatarUrl,
        email: profile.emailVerified ? (profile.email ?? row.email) : row.email,
        emailKey:
          profile.emailVerified && profile.email
            ? profile.email.toLowerCase()
            : row.emailKey,
        updatedAt: now,
      })
      .where(eq(store.accounts.id, row.id));
    return toInfo({ ...row, displayName, avatarUrl: profile.picture ?? row.avatarUrl });
  }

  if (profile.email && profile.emailVerified) {
    const byEmail = await store.db
      .select()
      .from(store.accounts)
      .where(eq(store.accounts.emailKey, profile.email.toLowerCase()))
      .limit(1);
    if (byEmail[0]) {
      const row = byEmail[0];
      await store.db
        .update(store.accounts)
        .set({
          googleSub: profile.sub,
          avatarUrl: profile.picture ?? row.avatarUrl,
          updatedAt: now,
        })
        .where(eq(store.accounts.id, row.id));
      return toInfo({ ...row, googleSub: profile.sub, avatarUrl: profile.picture ?? row.avatarUrl });
    }
  }

  // Conta nova: nome de usuário derivado do e-mail/nome, com sufixo se ocupado.
  const base = usernameFromGoogle(profile);
  for (let attempt = 0; attempt < 20; attempt++) {
    const username = attempt === 0 ? base : `${base}${attempt + 1}`.slice(0, 20);
    try {
      const inserted = await store.db
        .insert(store.accounts)
        .values({
          username,
          usernameKey: username.toLowerCase(),
          // E-mail só é guardado (e único) quando verificado pelo Google;
          // sem verificação ele não prova nada e poderia colidir/roubar vínculo.
          email: profile.emailVerified ? profile.email : null,
          emailKey:
            profile.emailVerified && profile.email ? profile.email.toLowerCase() : null,
          passwordHash: null,
          googleSub: profile.sub,
          displayName: (profile.name ?? username).slice(0, 24),
          avatarUrl: profile.picture,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      return toInfo(inserted[0]);
    } catch (error: any) {
      // Nome ocupado: tenta o próximo sufixo. Banco fora do ar não é nome
      // ocupado — sobe pro durable() virar erro claro.
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw userError("Não consegui criar sua conta com o Google agora. Tenta de novo.");
}
