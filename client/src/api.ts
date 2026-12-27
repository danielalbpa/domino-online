// Cliente RPC standalone: POST /actions com { action, args }.
// Tipos vêm de server/src/actions.ts (import type, nada do servidor
// entra no bundle do navegador).
import type { Actions } from "../../server/src/actions";
import type { z } from "zod";

type Req<A> = A extends { request: z.ZodType<infer T> } ? T : never;
type Res<A> = A extends { response: z.ZodType<infer T> } ? T : never;

export type ApiRequest<T, K extends keyof T> = Req<T[K]>;
export type ApiResponse<T, K extends keyof T> = Res<T[K]>;

export const SESSION_KEY = "domino-session";

async function call(action: string, args: unknown): Promise<unknown> {
  const session = localStorage.getItem(SESSION_KEY);
  const res = await fetch("/actions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(session ? { "x-domino-session": session } : {}),
    },
    body: JSON.stringify({ action, args: args ?? {} }),
  });
  const data = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) {
    throw new Error(data?.error ?? "Algo deu errado. Tenta de novo.");
  }
  return data;
}

export const api = new Proxy(
  {},
  {
    get: (_target, prop: string) => (args?: unknown) => call(prop, args),
  },
) as { [K in keyof Actions]: (args: Req<Actions[K]>) => Promise<Res<Actions[K]>> };
