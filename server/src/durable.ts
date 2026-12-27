// Banco durável de contas (Neon Postgres) do Dominó Online.
//
// Por quê: no Render grátis o disco é temporário e cada deploy/restart
// apagava o SQLite inteiro — a conta que a pessoa criou sumia e ela tinha
// que criar outra a cada atualização. Com DATABASE_URL no ambiente, contas,
// sessões e fichas de conta moram no Postgres (Neon grátis, fora do
// servidor do jogo) e sobrevivem a qualquer deploy. Salas, fila, voz e
// carteira de visitante continuam no SQLite local: sala aberta pode cair
// num restart (avisado na privacidade), conta não.
//
// Sem DATABASE_URL, cai pro comportamento antigo (tudo no SQLite local) —
// é o modo de desenvolvimento/teste e a contingência: o jogo nunca quebra
// por falta da variável. A connection string é segredo: mora só na variável
// de ambiente do Render, nunca em código, arquivo ou log.
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as pgSchema from "./pg-schema";
import * as localSchema from "./schema";
import type { AccountStore } from "./auth";

export function initDurable(localDb: any): AccountStore {
  const caches = { sessions: new Map(), wallets: new Map() };
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.log(
      "DATABASE_URL não definida: contas/fichas no SQLite local (modo antigo).",
    );
    return {
      kind: "sqlite",
      db: localDb,
      accounts: localSchema.accounts,
      sessions: localSchema.sessions,
      wallets: localSchema.wallets,
      localDb,
      local: localSchema,
      caches,
    };
  }

  const pool = new Pool({
    connectionString: url,
    // Poucas conexões: o Neon grátis tem limite de horas de compute e o
    // jogo é pequeno; os caches em memória seguram o polling longe daqui.
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  // Erro em conexão ociosa não pode derrubar o servidor. A mensagem do pg
  // não carrega a connection string; mesmo assim, log curto e sem detalhe.
  pool.on("error", () => {
    console.error("Banco durável de contas: conexão ociosa caiu (segue o jogo).");
  });
  const db = drizzle(pool, { schema: pgSchema });

  // Cria as tabelas na subida, sem travar o servidor: se o Neon estiver
  // dormindo/fora do ar, a primeira operação de conta tenta de novo
  // (ensureReady), e visitante/robôs jogam normalmente enquanto isso.
  let ready: Promise<void> | null = null;
  const ensureReady = (): Promise<void> => {
    if (!ready) {
      ready = pool
        .query(pgSchema.PG_DDL)
        .then(() => {
          console.log("Banco durável de contas (Postgres) pronto.");
        })
        .catch((error) => {
          ready = null; // próxima operação tenta de novo
          throw error;
        });
    }
    return ready;
  };
  ensureReady().catch(() => {
    console.error(
      "Banco durável de contas não respondeu na subida; tento de novo no primeiro login.",
    );
  });

  return {
    kind: "pg",
    db,
    accounts: pgSchema.accounts,
    sessions: pgSchema.sessions,
    wallets: pgSchema.wallets,
    localDb,
    local: localSchema,
    caches,
    ensureReady,
  };
}
