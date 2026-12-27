// Servidor standalone do Dominó Online (PONTIPLAY) para o Render.
// Serve a tela compilada (client/dist) e expõe as ações do jogo em
// POST /actions com { action, args } — a mesma semântica do Space,
// sem a barrinha da plataforma.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { Actions } from "./actions";
import * as schema from "./schema";
import type { Ctx } from "./sdk";
import {
  createSession,
  exchangeGoogleCode,
  googleAuthUrl,
  googleConfigured,
  googleRedirectUri,
  migrateGuestIdentity,
  primeSessionCache,
  resolveSession,
  upsertGoogleAccount,
} from "./auth";
import { initDurable } from "./durable";
import { randomBytes } from "node:crypto";
import { privacyPage, termsPage } from "./privacy";

const here = dirname(fileURLToPath(import.meta.url));
const clientDist = join(here, "..", "..", "client", "dist");
const port = Number(process.env.PORT ?? 3000);

// Banco SQLite em arquivo pras salas/fila/voz/visitante. No Render grátis
// o disco é efêmero: em restart ou deploy novo, salas abertas caem. Contas,
// sessões e fichas de conta moram no Postgres durável quando DATABASE_URL
// está no ambiente (ver durable.ts) e não somem mais a cada atualização.
const dbPath = process.env.DATABASE_PATH ?? join(here, "..", "domino-online.db");
mkdirSync(dirname(dbPath), { recursive: true });
const sqlite = new Database(dbPath);
sqlite.pragma("journal_mode = WAL");
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    state TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS room_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER NOT NULL,
    player_id TEXT NOT NULL,
    seat INTEGER NOT NULL,
    name TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS match_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    mode TEXT NOT NULL,
    target INTEGER NOT NULL,
    room_code TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS wallets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id TEXT NOT NULL UNIQUE,
    chips INTEGER NOT NULL DEFAULT 100,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS voice_presence (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_code TEXT NOT NULL,
    player_id TEXT NOT NULL,
    seat INTEGER NOT NULL,
    mic_on INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS voice_presence_room_player
    ON voice_presence (room_code, player_id);
  CREATE TABLE IF NOT EXISTS voice_signals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_code TEXT NOT NULL,
    from_seat INTEGER NOT NULL,
    to_seat INTEGER NOT NULL,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS voice_signals_room_to
    ON voice_signals (room_code, to_seat, id);
  CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    username_key TEXT NOT NULL UNIQUE,
    email TEXT,
    email_key TEXT UNIQUE,
    password_hash TEXT,
    google_sub TEXT UNIQUE,
    display_name TEXT NOT NULL,
    avatar_url TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash TEXT NOT NULL UNIQUE,
    account_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
`);
const db = drizzle(sqlite, { schema });

// Contas/sessões/fichas de conta: Postgres durável com DATABASE_URL, ou o
// SQLite local sem ela (modo antigo). Nunca quebra a subida do servidor.
const accountStore = initDurable(db);

// Contexto por requisição: resolve a conta logada a partir do token de
// sessão que o aparelho manda no cabeçalho (com cache em memória, pra não
// bater no banco durável a cada busca de estado da tela). Sem token
// válido — ou banco de contas fora do ar sem cache — visitante.
async function makeCtx(req: any): Promise<Ctx> {
  const header = req.headers["x-domino-session"];
  const token = typeof header === "string" ? header : undefined;
  const account = token ? await resolveSession(accountStore, token) : null;
  return {
    db: () => db,
    durable: () => accountStore,
    viewer: undefined,
    account,
    sessionToken: token,
    invalidateQueries: () => {},
  };
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

function sendJson(res: any, status: number, body: unknown) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(text);
}

async function handleAction(req: any, res: any) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1_000_000) {
      sendJson(res, 413, { error: "Pedido grande demais." });
      return;
    }
  }
  let body: any;
  try {
    body = JSON.parse(raw || "{}");
  } catch {
    sendJson(res, 400, { error: "Pedido inválido." });
    return;
  }
  const def = (Actions as Record<string, any>)[body?.action];
  if (!def) {
    sendJson(res, 404, { error: "Ação não encontrada." });
    return;
  }
  try {
    const args = def.request.parse(body.args ?? {});
    const result = await def.handler(await makeCtx(req), args);
    sendJson(res, 200, result ?? {});
  } catch (error: any) {
    const message =
      error?.name === "ZodError"
        ? "Dados inválidos. Confere e tenta de novo."
        : error instanceof Error
          ? error.message
          : "Algo deu errado. Tenta de novo.";
    sendJson(res, 400, { error: message });
  }
}

async function serveStatic(urlPath: string, res: any) {
  const clean = normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, "");
  let file = join(clientDist, clean === "/" ? "index.html" : clean);
  if (!file.startsWith(clientDist) || !existsSync(file) || !statSync(file).isFile()) {
    file = join(clientDist, "index.html"); // SPA fallback
  }
  try {
    const data = await readFile(file);
    const type = MIME[extname(file)] ?? "application/octet-stream";
    const cache = file.endsWith("index.html")
      ? "no-cache"
      : "public, max-age=31536000, immutable";
    res.writeHead(200, { "content-type": type, "cache-control": cache });
    res.end(data);
  } catch {
    res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end("Jogo não compilado. Rode npm run build.");
  }
}

// ---- Entrar com Google (OAuth 2.0, authorization code) ----
// Só existe com GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET no ambiente; sem elas
// o botão nem aparece na tela e estas rotas devolvem pra home com aviso.
// O token de sessão volta no fragmento da URL (#session=...), que não vai
// pra log de servidor; a tela guarda no aparelho e limpa a URL.
function redirectHome(res: any, fragment: string, extraHeaders: Record<string, string> = {}) {
  res.writeHead(302, { location: `/#${fragment}`, ...extraHeaders });
  res.end();
}

function handleGoogleStart(req: any, res: any, url: URL) {
  if (!googleConfigured()) {
    redirectHome(res, `authError=${encodeURIComponent("Entrar com Google ainda não foi ligado neste servidor.")}`);
    return;
  }
  const state = randomBytes(24).toString("base64url");
  const guest = (url.searchParams.get("guest") ?? "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 64);
  const cookie = `domino-oauth=${state}.${guest}; Path=/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${
    googleRedirectUri(req).startsWith("https://") ? "; Secure" : ""
  }`;
  res.writeHead(302, {
    location: googleAuthUrl(state, googleRedirectUri(req)),
    "set-cookie": cookie,
  });
  res.end();
}

async function handleGoogleCallback(req: any, res: any, url: URL) {
  const clearCookie = "domino-oauth=; Path=/auth/google; HttpOnly; SameSite=Lax; Max-Age=0";
  try {
    if (!googleConfigured()) throw new Error("Entrar com Google ainda não foi ligado neste servidor.");
    if (url.searchParams.get("error"))
      throw new Error("Login com Google cancelado. Pode jogar como visitante ou criar conta.");
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state") ?? "";
    const cookieHeader = (req.headers.cookie as string | undefined) ?? "";
    const cookie = cookieHeader
      .split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith("domino-oauth="))
      ?.slice("domino-oauth=".length);
    const [cookieState, guest] = (cookie ?? "").split(".");
    if (!code || !state || !cookieState || state !== cookieState)
      throw new Error("O login com Google expirou no caminho. Tenta de novo.");
    const profile = await exchangeGoogleCode(code, googleRedirectUri(req));
    const account = await upsertGoogleAccount(accountStore, profile);
    await migrateGuestIdentity(accountStore, guest || undefined, account.id);
    const token = await createSession(accountStore, account.id);
    primeSessionCache(accountStore, token, account);
    redirectHome(res, `session=${encodeURIComponent(token)}`, { "set-cookie": clearCookie });
  } catch (error: any) {
    const message = error instanceof Error ? error.message : "Não deu pra entrar com Google.";
    redirectHome(res, `authError=${encodeURIComponent(message)}`, {
      "set-cookie": clearCookie,
    });
  }
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/healthz") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
    return;
  }
  // Política de Privacidade e Termos: páginas públicas exigidas pelo
  // Google pra publicar o app OAuth do "Entrar com Google".
  if (
    (url.pathname === "/privacidade" || url.pathname === "/termos") &&
    (req.method === "GET" || req.method === "HEAD")
  ) {
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=3600",
    });
    res.end(url.pathname === "/privacidade" ? privacyPage : termsPage);
    return;
  }
  if (url.pathname === "/actions" && req.method === "POST") {
    void handleAction(req, res);
    return;
  }
  if (url.pathname === "/auth/google" && req.method === "GET") {
    handleGoogleStart(req, res, url);
    return;
  }
  if (url.pathname === "/auth/google/callback" && req.method === "GET") {
    void handleGoogleCallback(req, res, url);
    return;
  }
  if (req.method === "GET" || req.method === "HEAD") {
    void serveStatic(url.pathname, res);
    return;
  }
  res.writeHead(405);
  res.end();
});

server.listen(port, () => {
  console.log(`Dominó Online (PONTIPLAY) ouvindo na porta ${port}`);
});
