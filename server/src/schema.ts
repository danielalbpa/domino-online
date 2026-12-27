import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const rooms = sqliteTable("rooms", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  code: text("code").notNull().unique(),
  state: text("state").notNull(),
  version: integer("version").notNull().default(1),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const matchQueue = sqliteTable("match_queue", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  playerId: text("player_id").notNull().unique(),
  name: text("name").notNull(),
  mode: text("mode").notNull(),
  target: integer("target").notNull(),
  roomCode: text("room_code"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const wallets = sqliteTable("wallets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  playerId: text("player_id").notNull().unique(),
  chips: integer("chips").notNull().default(100),
  updatedAt: integer("updated_at").notNull(),
});

// Voz ao vivo dentro da sala (WebRTC entre os aparelhos): o servidor só
// guarda quem está na conversa e repassa a sinalização da conexão.
// Nenhum áudio passa por aqui nem fica guardado.
export const voicePresence = sqliteTable("voice_presence", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  roomCode: text("room_code").notNull(),
  playerId: text("player_id").notNull(),
  seat: integer("seat").notNull(),
  micOn: integer("mic_on").notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
});

export const voiceSignals = sqliteTable("voice_signals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  roomCode: text("room_code").notNull(),
  fromSeat: integer("from_seat").notNull(),
  toSeat: integer("to_seat").notNull(),
  kind: text("kind").notNull(),
  payload: text("payload").notNull(),
  createdAt: integer("created_at").notNull(),
});

// Contas do jogo (login/cadastro e Google). Senha só como hash scrypt com
// sal; conta só do Google tem passwordHash nulo. usernameKey/emailKey são as
// versões minúsculas, únicas sem diferenciar maiúsculas.
export const accounts = sqliteTable("accounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  username: text("username").notNull(),
  usernameKey: text("username_key").notNull().unique(),
  email: text("email"),
  emailKey: text("email_key").unique(),
  passwordHash: text("password_hash"),
  googleSub: text("google_sub").unique(),
  displayName: text("display_name").notNull(),
  avatarUrl: text("avatar_url"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

// Sessões de login: no banco fica só o hash do token guardado no aparelho.
export const sessions = sqliteTable("sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tokenHash: text("token_hash").notNull().unique(),
  accountId: integer("account_id").notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export const roomMembers = sqliteTable("room_members", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  roomId: integer("room_id").notNull(),
  playerId: text("player_id").notNull(),
  seat: integer("seat").notNull(),
  name: text("name").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
