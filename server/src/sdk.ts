// Substituto local do @hatch/space-sdk, só com o que o jogo usa.
// Fora do Muse não existe conta da plataforma: todo mundo entra como
// visitante, identificado pelo token guardado no aparelho (playerId),
// igual ao link publicado. O nome na mesa continua editável na tela.
import { z } from "zod";

export { z };

export interface Ctx {
  db<T = unknown>(): any;
  viewer?: undefined;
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
