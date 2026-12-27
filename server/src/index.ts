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

const here = dirname(fileURLToPath(import.meta.url));
const clientDist = join(here, "..", "..", "client", "dist");
const port = Number(process.env.PORT ?? 3000);

// Banco SQLite em arquivo. No Render grátis o disco é efêmero: em restart
// ou deploy novo, salas e fichas podem zerar. DATABASE_URL fica reservada
// para um Postgres futuro (exigiria trocar o schema sqlite por pg).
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
`);
const db = drizzle(sqlite, { schema });

const ctx: Ctx = {
  db: () => db,
  viewer: undefined,
  invalidateQueries: () => {},
};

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
    const result = await def.handler(ctx, args);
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

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/healthz") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
    return;
  }
  if (url.pathname === "/actions" && req.method === "POST") {
    void handleAction(req, res);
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
