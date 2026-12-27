// Tabelas duráveis no Postgres (Neon): só contas, sessões e a carteira de
// fichas de quem tem conta. Salas, fila, voz e carteira de visitante ficam
// no SQLite local (ver schema.ts) — sala aberta pode cair num restart, mas
// a conta e as fichas dela não somem mais a cada atualização do jogo.
//
// Mesmos nomes de tabela/coluna do schema SQLite. Timestamps são epoch em
// milissegundos: precisam de bigint (mode "number"), porque estouram o
// integer de 32 bits do Postgres.
import { bigint, integer, pgTable, serial, text } from "drizzle-orm/pg-core";

export const accounts = pgTable("accounts", {
  id: serial("id").primaryKey(),
  username: text("username").notNull(),
  usernameKey: text("username_key").notNull().unique(),
  email: text("email"),
  emailKey: text("email_key").unique(),
  passwordHash: text("password_hash"),
  googleSub: text("google_sub").unique(),
  displayName: text("display_name").notNull(),
  avatarUrl: text("avatar_url"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
});

export const sessions = pgTable("sessions", {
  id: serial("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  accountId: integer("account_id").notNull(),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
});

export const wallets = pgTable("wallets", {
  id: serial("id").primaryKey(),
  playerId: text("player_id").notNull().unique(),
  chips: integer("chips").notNull().default(100),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
});

// DDL de subida, mesmo padrão do SQLite em index.ts: CREATE TABLE IF NOT
// EXISTS, sem ferramenta de migração. Rodar de novo não apaga nada.
export const PG_DDL = `
  CREATE TABLE IF NOT EXISTS accounts (
    id SERIAL PRIMARY KEY,
    username TEXT NOT NULL,
    username_key TEXT NOT NULL UNIQUE,
    email TEXT,
    email_key TEXT UNIQUE,
    password_hash TEXT,
    google_sub TEXT UNIQUE,
    display_name TEXT NOT NULL,
    avatar_url TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id SERIAL PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    account_id INTEGER NOT NULL,
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS wallets (
    id SERIAL PRIMARY KEY,
    player_id TEXT NOT NULL UNIQUE,
    chips INTEGER NOT NULL DEFAULT 100,
    updated_at BIGINT NOT NULL
  );
`;
