// Substituto local do @hatch/space-sdk, só com o que o jogo usa.
// Fora do Muse não existe conta da plataforma: quem não tem conta do jogo
// entra como visitante, identificado pelo token guardado no aparelho
// (playerId). Quem fez login/cadastro ou entrou com Google vem resolvido
// em ctx.account a partir do token de sessão (ver auth.ts e index.ts).
import { z } from "zod";
import type { AccountInfo } from "./auth";

export { z };

export interface Ctx {
  db<T = unknown>(): any;
  viewer?: undefined;
  /** Conta logada nesta requisição (null/undefined = visitante). */
  account?: AccountInfo | null;
  /** Token de sessão bruto da requisição, só pra logout. Nunca logar. */
  sessionToken?: string;
  invalidateQueries(): void;
}

export interface ActionDef<Req = any, Res = any> {
  description?: string;
  request: z.ZodType<Req>;
  response: z.ZodType<Res>;
  handler: (ctx: Ctx, args: Req) => Promise<Res> | Res;
}

export type ActionsModule = Record<string, ActionDef<any, any>>;

export function defineAction<Req, Res>(def: ActionDef<Req, Res>): ActionDef<Req, Res> {
  return def;
}
