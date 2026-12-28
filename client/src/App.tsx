import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { OneScreen, SafeAreaTopScrim } from "./sdk-shim";
import { api, SESSION_KEY, type ApiResponse } from "./api";

import {
  TileBack,
  TileView,
  ghostPlacement,
  layoutBoard,
  type ArmId,
  type Ghost,
  type Tile,
} from "./board";
import { Intro } from "./intro";
import { setMuted, sounds } from "./sound";
import { useVoiceChat, type VoiceChat } from "./voice";
import woodImg from "./assets/wood";
import menuBgImg from "./assets/menu-bg";
import dirtImg from "./assets/dirt";
import barrelImg from "./assets/barrel-red";

type View = ApiResponse<typeof api, "getState">["view"];
type Mode = View["mode"];

const ARM_LABEL: Record<ArmId, string> = {
  N: "ponta de cima",
  E: "ponta da direita",
  S: "ponta de baixo",
  W: "ponta da esquerda",
};

function getPlayerId(): string {
  let id = localStorage.getItem("domino-player-id");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("domino-player-id", id);
  }
  return id;
}

// Nome automático do visitante (sem cadastro): "Visitante" + número curto
// estável deste aparelho, pra diferenciar quem é quem na sala. Guardado no
// aparelho e reaproveitado silenciosamente; não há campo pra editar.
function getGuestName(playerId: string): string {
  const saved = localStorage.getItem("domino-guest-name");
  if (saved) return saved;
  let hash = 0;
  for (let i = 0; i < playerId.length; i++)
    hash = ((hash << 5) - hash + playerId.charCodeAt(i)) | 0;
  const name = `Visitante ${String(Math.abs(hash) % 10000).padStart(4, "0")}`;
  localStorage.setItem("domino-guest-name", name);
  return name;
}

const tileKey = (t: Tile) => `${t[0]}-${t[1]}`;
const teamOf = (seat: number) => seat % 2;

// Cor de cada dupla: Equipe A verde, Equipe B vermelha, igual ao placar.
// Só no modo Dupla 2×2 — solo e sem pontos ficam neutros pra não confundir.
const TEAM_STYLE = [
  {
    label: "EQUIPE A",
    short: "A",
    main: "#35d05a",
    soft: "rgba(53,208,90,.16)",
    deep: "rgba(20,83,45,.55)",
    textOn: "#0b2e16",
  },
  {
    label: "EQUIPE B",
    short: "B",
    main: "#ff5340",
    soft: "rgba(255,83,64,.16)",
    deep: "rgba(110,25,16,.55)",
    textOn: "#3a0d07",
  },
] as const;

function TeamChip({ team }: { team: number }) {
  const style = TEAM_STYLE[team] ?? TEAM_STYLE[0];
  return (
    <span
      className="font-display inline-block shrink-0 rounded-full px-1.5 py-0.5 text-[9px] leading-none tracking-wide"
      style={{ background: style.main, color: style.textOn }}
    >
      {style.label}
    </span>
  );
}

export function App() {
  const queryClient = useQueryClient();
  const [playerId] = useState(getPlayerId);
  const [code, setCode] = useState<string | null>(() =>
    localStorage.getItem("domino-room"),
  );
  const [guestName] = useState(() => getGuestName(playerId));
  const [notice, setNotice] = useState("");
  const [showRules, setShowRules] = useState(false);
  const [introDone, setIntroDone] = useState(false);
  // Porta de entrada: quem não está logado cai na tela de login antes do
  // menu. Visitante que já entrou nesta sessão contínua (sessionStorage
  // sobrevive a recarregar a página, mas não a fechar o jogo) segue direto
  // pro menu; quem está numa sala (code guardado) volta pra mesa sem login.
  const [guestEntered, setGuestEntered] = useState(
    () => sessionStorage.getItem("domino-guest-entered") === "1",
  );
  const [mutedState, setMutedState] = useState(
    () => localStorage.getItem("domino-muted") === "1",
  );

  useEffect(() => {
    setMuted(mutedState);
    localStorage.setItem("domino-muted", mutedState ? "1" : "0");
  }, [mutedState]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 4200);
    return () => clearTimeout(t);
  }, [notice]);

  // Retorno do "Entrar com Google": o servidor devolve o token de sessão no
  // fragmento da URL. Guarda no aparelho e limpa a URL na hora.
  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const session = hash.get("session");
    const authError = hash.get("authError");
    if (session) {
      localStorage.setItem(SESSION_KEY, session);
      window.history.replaceState(null, "", window.location.pathname);
      void queryClient.invalidateQueries({ queryKey: ["auth"] });
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
      setNotice("Entrou com Google! Conta e fichas ligadas a você.");
    } else if (authError) {
      window.history.replaceState(null, "", window.location.pathname);
      setNotice(authError);
    }
  }, [queryClient]);

  const auth = useQuery({
    queryKey: ["auth", playerId],
    queryFn: () => api.authStatus({ playerId }),
    enabled: !code,
  });
  const account = auth.data?.account ?? null;

  // Nome na mesa é automático: o nome do cadastro/conta (ou do Google).
  // Visitante usa o nome automático do aparelho. Sem campo pra editar.
  const tableName = account?.displayName ?? guestName;

  const profile = useQuery({
    queryKey: ["profile", playerId],
    queryFn: () => api.getProfile({ playerId }),
    enabled: !code,
  });

  const state = useQuery({
    queryKey: ["room", code],
    queryFn: () => api.getState({ playerId, code: code as string }),
    enabled: !!code,
    refetchInterval: 1500,
  });
  const view = state.data?.view ?? null;

  const applyView = useCallback(
    (next: View) => {
      queryClient.setQueryData(["room", next.code], { view: next });
      setCode(next.code);
      localStorage.setItem("domino-room", next.code);
    },
    [queryClient],
  );

  const fail = useCallback((error: unknown) => {
    sounds.error();
    setNotice(error instanceof Error ? error.message : "Algo deu errado. Tenta de novo.");
  }, []);

  const leave = useMutation({
    mutationFn: async () => {
      if (code) await api.leaveRoom({ playerId, code });
    },
    onSettled: () => {
      setCode(null);
      localStorage.removeItem("domino-room");
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
    },
  });

  // Se a sala sumiu (expirou), volta pra entrada.
  useEffect(() => {
    if (code && state.error && !state.data) {
      setCode(null);
      localStorage.removeItem("domino-room");
    }
  }, [code, state.error, state.data]);

  return (
    <div
      className="min-h-dvh text-[var(--text)]"
      style={{
        backgroundImage: `radial-gradient(115% 90% at 50% 42%, transparent 62%, rgba(30,16,4,.42) 100%), linear-gradient(180deg, rgba(43,24,8,.38), rgba(43,24,8,.10) 30%, rgba(30,16,4,.44)), url(${dirtImg})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
      }}
    >
      <SafeAreaTopScrim backgroundColor="rgba(24,13,4,.9)" />
      {!code && !account && !guestEntered ? (
        auth.isPending && localStorage.getItem(SESSION_KEY) ? (
          // Tem sessão guardada: espera confirmar a conta antes de mostrar
          // login ou menu (não força login de novo em quem já está logado).
          <div className="flex min-h-dvh items-center justify-center px-6 text-center">
            <p className="font-display text-lg text-[var(--brass)]">Chegando na mesa…</p>
          </div>
        ) : (
          <EntryScreen
            playerId={playerId}
            googleEnabled={auth.data?.googleEnabled ?? false}
            onAuthChange={() => {
              void queryClient.invalidateQueries({ queryKey: ["auth"] });
              void queryClient.invalidateQueries({ queryKey: ["profile"] });
            }}
            onNotice={setNotice}
            onRules={() => setShowRules(true)}
            onGuestEntered={() => {
              sessionStorage.setItem("domino-guest-entered", "1");
              setGuestEntered(true);
              void queryClient.invalidateQueries({ queryKey: ["profile"] });
            }}
          />
        )
      ) : !code ? (
        <Home
          playerId={playerId}
          name={tableName}
          account={account}
          googleEnabled={auth.data?.googleEnabled ?? false}
          onAuthChange={() => {
            void queryClient.invalidateQueries({ queryKey: ["auth"] });
            void queryClient.invalidateQueries({ queryKey: ["profile"] });
          }}
          onExitToEntry={() => {
            sessionStorage.removeItem("domino-guest-entered");
            setGuestEntered(false);
          }}
          chips={profile.data?.chips ?? null}
          rooms={profile.data?.rooms ?? []}
          onEnter={applyView}
          onNotice={setNotice}
          onRules={() => setShowRules(true)}
        />
      ) : view ? (
        <Room
          view={view}
          playerId={playerId}
          onView={applyView}
          onNotice={setNotice}
          onFail={fail}
          onLeave={() => leave.mutate()}
          onRules={() => setShowRules(true)}
          muted={mutedState}
          onToggleMute={() => setMutedState((m) => !m)}
        />
      ) : (
        <div className="flex min-h-dvh items-center justify-center px-6 text-center">
          <p className="font-display text-lg text-[var(--brass)]">Chegando na mesa…</p>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="toast-in fixed left-1/2 top-safe-offset-4 z-50 w-[min(92vw,420px)] -translate-x-1/2 rounded-2xl border border-[#e8b64c]/60 bg-[#2b1708]/95 px-4 py-3 text-center text-sm font-semibold shadow-2xl"
        >
          {notice}
        </div>
      )}
      {showRules && <RulesModal onClose={() => setShowRules(false)} />}
      {!introDone && <Intro onDone={() => setIntroDone(true)} />}
    </div>
  );
}

function RulesModal({ onClose }: { onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Regras da mesa"
    >
      <div className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-3xl border border-[var(--border)] bg-[#2b1708] p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-xl text-[var(--brass)]">Regras da mesa</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar regras"
            className="rounded-full bg-white/10 px-3 py-1 text-lg font-bold"
          >
            ×
          </button>
        </div>
        <ul className="space-y-2.5 text-[15px] leading-snug">
          <li><strong>Saída:</strong> quem tem a 6/6 sai na primeira mão, no meio da mesa. Nas outras, quem ganhou a mão sai com qualquer carroça; se não tiver, dá 10 pro outro time e a saída passa.</li>
          <li><strong>Quatro pontas:</strong> joga-se nos quatro lados da carroça do meio. Carroça sempre deitada, atravessada no braço.</li>
          <li><strong>Pontas:</strong> somam-se as pontas abertas. Múltiplo de 5 pontua arredondado pra cima: 5 vale 10, 15 vale 20, 25 vale 30. A carroça do meio só conta enquanto só tem um braço aberto; abriu o segundo, só somam as pontas. Carroça na ponta conta as duas metades.</li>
          <li><strong>Passe:</strong> quem passa dá 10 pro outro time. Passe mudo (passar logo depois de outro passe) não conta.</li>
          <li><strong>Cinquenta:</strong> grita antes de jogar. Se os três passarem e você jogar de novo, são 50. Se alguém jogar, ou você não conseguir jogar de novo, gritou errado: 50 pro outro time. Pode repetir na mesma mão.</li>
          <li><strong>Quatro carroças:</strong> pegou 4 carroças, pode gritar valendo 40. Jogou as quatro, ganha 40. Se não jogar, não ganha nada. Pegou 5, embaralha tudo de novo.</li>
          <li><strong>Batida:</strong> ganha a soma das pedras que sobraram na mão dos adversários, arredondada pra baixo de dez em dez. Batendo de carroça, mais 20.</li>
          <li><strong>Tranca:</strong> ninguém joga, junta a mão da dupla: quem tiver menos pedra ganha a soma da outra, arredondada pra baixo. Empate, ninguém ganha e sai quem tiver a 6/6.</li>
          <li><strong>Partida:</strong> quem fizer 200 primeiro leva. Na dupla, o ponto é do time. Cada um tem 60 segundos pra jogar — estourou, passou.</li>
          <li><strong>Mesas de fichas:</strong> fichas fictícias, só de brincadeira — não é dinheiro de verdade, não compra e não saca. Cada jogador entra com o valor da mesa (1, 3, 5, 8, 10, 15 ou 20 fichas). Na dupla, as fichas dos dois adversários se dividem entre os parceiros vencedores; no todos contra todos, o pote inteiro vai pra quem ganhou a partida. Saiu antes de começar, a entrada volta pra carteira.</li>
        </ul>
        <button
          type="button"
          onClick={onClose}
          className="font-display mt-5 w-full rounded-2xl bg-[var(--accent)] py-3 text-[var(--on-accent)]"
        >
          Bora jogar
        </button>
      </div>
    </div>
  );
}

function ContaScreen({
  playerId,
  account,
  googleEnabled,
  chips,
  onAuthChange,
  onNotice,
  onDone,
  entry = false,
  onGuestEntered,
  onLogout,
}: {
  playerId: string;
  account: ApiResponse<typeof api, "authStatus">["account"];
  googleEnabled: boolean;
  chips: number | null;
  onAuthChange: () => void;
  onNotice: (msg: string) => void;
  onDone: () => void;
  // entry: tela de entrada do jogo (antes do menu), com opção de visitante.
  entry?: boolean;
  onGuestEntered?: () => void;
  onLogout?: () => void;
}) {
  const [tab, setTab] = useState<"entrar" | "criar">("entrar");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  const submit = useMutation({
    mutationFn: () =>
      tab === "criar"
        ? api.register({ playerId, username: username.trim(), password })
        : api.login({ playerId, username: username.trim(), password }),
    onSuccess: (result) => {
      localStorage.setItem(SESSION_KEY, result.token);
      setPassword("");
      setError("");
      onAuthChange();
      onNotice(
        tab === "criar"
          ? `Conta criada, ${result.account.displayName}! Suas ${result.chips} fichas ficaram guardadas nela.`
          : `Bem-vindo de volta, ${result.account.displayName}! Você tem ${result.chips} fichas.`,
      );
      onDone();
    },
    onError: (e) => {
      sounds.error();
      setError(e instanceof Error ? e.message : "Não deu agora. Tenta de novo.");
    },
  });

  const logout = useMutation({
    mutationFn: () => api.logout({ playerId }),
    onSettled: () => {
      localStorage.removeItem(SESSION_KEY);
      onAuthChange();
      onNotice("Você saiu da conta. Suas fichas continuam guardadas nela.");
      // Sair da conta volta pra tela de entrada/login.
      if (onLogout) onLogout();
      else onDone();
    },
  });

  const enterGuest = useMutation({
    mutationFn: () => api.enterAsGuest({ playerId }),
    onSuccess: ({ chips: guestChips }) => {
      onNotice(
        `Entrou como visitante com ${guestChips} fichas. Visitante não guarda fichas: saiu, zerou.`,
      );
      onGuestEntered?.();
    },
    onError: (e) => {
      sounds.error();
      setError(e instanceof Error ? e.message : "Não deu agora. Tenta de novo.");
    },
  });

  if (account) {
    return (
      <>
        <h2 className="font-display mt-2 text-xl text-[#fff3d6]">MINHA CONTA</h2>
        <div className="account-card mt-2 flex items-center gap-3 px-3.5 py-2.5">
          {account.avatarUrl ? (
            <img
              src={account.avatarUrl}
              alt=""
              className="coin-avatar h-12 w-12 shrink-0 rounded-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <span
              className="font-display coin-avatar flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-xl"
              aria-hidden="true"
            >
              {account.displayName.slice(0, 1).toUpperCase()}
            </span>
          )}
          <span className="min-w-0">
            <span className="block break-words text-lg font-extrabold text-[#fff7e6]">{account.displayName}</span>
            <span className="block text-sm font-semibold text-[var(--dim)]">
              @{account.username}
              {account.google ? " · entrou com Google" : ""}
              {account.email ? ` · ${account.email}` : ""}
            </span>
            <span className="block text-sm font-bold text-[var(--brass)]">
              {chips !== null ? `${chips} fichas de brincadeira na conta` : "Fichas guardadas na conta"}
            </span>
          </span>
        </div>
        <p className="mt-3 text-sm font-semibold text-[var(--dim)]">
          Seu nome e suas fichas ficam ligados à conta: entra com ela em outro
          aparelho e continua de onde parou.
        </p>
        <button
          type="button"
          disabled={logout.isPending}
          onClick={() => logout.mutate()}
          className="menu-btn btn-red font-display mt-4 justify-center py-3 text-base disabled:opacity-60"
        >
          Sair da conta
        </button>
      </>
    );
  }

  const inputClass =
    "name-field mt-1 w-full px-4 py-2.5 text-base font-extrabold outline-none placeholder:font-semibold placeholder:text-[#a98a5f]";

  return (
    <>
      <h2 className="font-display mt-2 text-xl text-[#fff3d6]">
        {tab === "criar" ? "CRIAR CONTA" : "ENTRAR"}
      </h2>
      <p className="text-sm font-bold text-[var(--dim)]">
        {tab === "criar"
          ? "Cria sua conta: seu nome e suas fichas ficam guardados e valem em qualquer aparelho."
          : "Quem tem conta entra com usuário e senha: nome e fichas guardados em qualquer aparelho."}
      </p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!submit.isPending) submit.mutate();
        }}
      >
        <label className="mt-3 block text-sm font-bold text-[var(--dim)]" htmlFor="auth-username">
          Nome de usuário
        </label>
        <input
          id="auth-username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          maxLength={20}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="ex.: danielpontes"
          className={inputClass}
        />
        <label className="mt-2.5 block text-sm font-bold text-[var(--dim)]" htmlFor="auth-password">
          Senha
        </label>
        <input
          id="auth-password"
          name="password"
          type="password"
          autoComplete={tab === "criar" ? "new-password" : "current-password"}
          maxLength={72}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={tab === "criar" ? "Pelo menos 6 caracteres" : "Sua senha"}
          className={inputClass}
        />
        {error && (
          <p role="alert" className="mt-3 rounded-2xl border border-[#ff7a3c]/60 bg-[#3a1408]/90 px-4 py-2.5 text-sm font-bold text-[#ffd9a8]">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={submit.isPending || username.trim().length < 3 || password.length < 6}
          className="menu-btn btn-green font-display mt-4 justify-center py-3 text-base disabled:opacity-50"
        >
          {submit.isPending
            ? "Um instante…"
            : tab === "criar"
              ? "Criar conta e entrar"
              : "Entrar"}
        </button>
      </form>

      <p className="mt-3 text-center text-sm font-bold text-[var(--dim)]">
        {tab === "entrar" ? (
          <>
            Não tem conta?{" "}
            <button
              type="button"
              onClick={() => {
                setTab("criar");
                setError("");
              }}
              className="font-extrabold text-[var(--brass)] underline underline-offset-2"
            >
              Cadastre-se
            </button>
          </>
        ) : (
          <>
            Já tem conta?{" "}
            <button
              type="button"
              onClick={() => {
                setTab("entrar");
                setError("");
              }}
              className="font-extrabold text-[var(--brass)] underline underline-offset-2"
            >
              Entrar
            </button>
          </>
        )}
      </p>

      {googleEnabled && (
        <>
          <div className="mt-4 flex items-center gap-3" aria-hidden="true">
            <span className="h-px flex-1 bg-[var(--border)]" />
            <span className="text-xs font-extrabold text-[var(--dim)]">OU</span>
            <span className="h-px flex-1 bg-[var(--border)]" />
          </div>
          <a
            href={`/auth/google?guest=${encodeURIComponent(playerId)}`}
            className="font-display mt-3 flex w-full items-center justify-center gap-3 rounded-[20px] border-2 border-[#d9a441] bg-[linear-gradient(180deg,#fffdf4,#f3e3bc)] py-3 text-base text-[#2b1708] shadow-[inset_0_1px_0_#fff,0_5px_0_rgba(0,0,0,.45),0_10px_18px_rgba(0,0,0,.35)] transition active:translate-y-1"
          >
            <span
              className="flex h-7 w-7 items-center justify-center rounded-full bg-white font-sans text-lg font-extrabold shadow"
              aria-hidden="true"
            >
              <span className="text-[#4285f4]">G</span>
            </span>
            Entrar com Google
          </a>
          <p className="mt-2 text-center text-xs font-semibold text-[var(--dim)]">
            Usa seu nome e foto do Google no crachá da mesa.
          </p>
        </>
      )}

      {entry && (
        <div className="mt-4 border-t border-[var(--border)] pt-3 text-center">
          <button
            type="button"
            disabled={enterGuest.isPending}
            onClick={() => enterGuest.mutate()}
            className="font-display rounded-full border-2 border-[#c99a4a] bg-[linear-gradient(180deg,#5a3717,#2c1706)] px-5 py-2.5 text-sm text-[#ffe9bd] shadow-[inset_0_1px_0_rgba(255,214,150,.4),0_4px_10px_rgba(0,0,0,.45)] transition active:translate-y-0.5 disabled:opacity-60"
          >
            {enterGuest.isPending ? "Entrando…" : "Entrar como visitante"}
          </button>
          <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
            Visitante começa com 100 fichas e não guarda saldo: saiu do jogo,
            perdeu as fichas.
          </p>
        </div>
      )}
    </>
  );
}

/* Ícones do menu (SVG próprio, estilo dourado da referência). */
function PeopleIcon() {
  return (
    <svg viewBox="0 0 48 40" className="h-8 w-10" aria-hidden="true">
      <circle cx="10" cy="14" r="6" fill="#d99a1e" />
      <path d="M1 34c0-7 4-11 9-11s9 4 9 11Z" fill="#d99a1e" />
      <circle cx="38" cy="14" r="6" fill="#d99a1e" />
      <path d="M29 34c0-7 4-11 9-11s9 4 9 11Z" fill="#d99a1e" />
      <circle cx="24" cy="11" r="7.5" fill="#ffd95e" />
      <path d="M12 36c0-8.5 5.4-13 12-13s12 4.5 12 13Z" fill="#f6c445" />
      <ellipse cx="21.5" cy="8.5" rx="2.6" ry="1.8" fill="#fff3c4" opacity=".8" />
    </svg>
  );
}

function WifiIcon() {
  return (
    <svg viewBox="0 0 48 40" className="h-8 w-10" aria-hidden="true" fill="none" stroke="#fff7e6" strokeLinecap="round">
      <path d="M6 15a26 26 0 0 1 36 0" strokeWidth="5.5" />
      <path d="M13 23a16 16 0 0 1 22 0" strokeWidth="5.5" />
      <circle cx="24" cy="32" r="4" fill="#fff7e6" stroke="none" />
    </svg>
  );
}

function ChipsIcon() {
  const chip = (cx: number, cy: number, rx: number) => (
    <g key={`${cx}-${cy}`}>
      <ellipse cx={cx} cy={cy} rx={rx} ry={rx * 0.34} fill="#c81e1e" stroke="#7d0c0c" strokeWidth="1.4" />
      <ellipse cx={cx} cy={cy} rx={rx * 0.62} ry={rx * 0.2} fill="#e0231a" />
      <ellipse
        cx={cx}
        cy={cy}
        rx={rx * 0.86}
        ry={rx * 0.29}
        fill="none"
        stroke="#fff7e6"
        strokeWidth="3"
        strokeDasharray="5 6"
      />
    </g>
  );
  return (
    <svg viewBox="0 0 48 42" className="h-9 w-10" aria-hidden="true">
      <path d="M3 14v14c0 3.4 6.7 6 15 6s15-2.6 15-6V14l-15 4Z" fill="#9c1408" />
      <path d="M3 21c4 2.6 9 4 15 4s11-1.4 15-4M3 27c4 2.6 9 4 15 4s11-1.4 15-4" stroke="#fff7e6" strokeWidth="2.6" strokeDasharray="5 6" fill="none" />
      {chip(18, 13, 15)}
      <path d="M24 27v7c0 2.8 5 5 11 5s11-2.2 11-5v-7l-11 3Z" fill="#9c1408" />
      {chip(35, 26, 11)}
    </svg>
  );
}

function RobotIcon() {
  return (
    <svg viewBox="0 0 48 42" className="h-9 w-10" aria-hidden="true">
      <path d="M24 12V5" stroke="#c8ccd4" strokeWidth="3" strokeLinecap="round" />
      <circle cx="24" cy="4" r="3.4" fill="#57c8ff" />
      <rect x="2" y="19" width="5" height="11" rx="2.4" fill="#9aa0aa" />
      <rect x="41" y="19" width="5" height="11" rx="2.4" fill="#9aa0aa" />
      <rect x="6" y="12" width="36" height="27" rx="9" fill="#d7dbe2" />
      <rect x="10" y="16" width="28" height="19" rx="7" fill="#141c26" />
      <circle cx="18" cy="25.5" r="3.6" fill="#57c8ff" />
      <circle cx="30" cy="25.5" r="3.6" fill="#57c8ff" />
      <circle cx="19.2" cy="24.2" r="1.2" fill="#eaf7ff" />
      <circle cx="31.2" cy="24.2" r="1.2" fill="#eaf7ff" />
    </svg>
  );
}

function PersonIcon() {
  return (
    <svg viewBox="0 0 40 42" className="h-9 w-9" aria-hidden="true">
      <circle cx="20" cy="12" r="8" fill="#ffd95e" />
      <ellipse cx="17" cy="9" rx="3" ry="2" fill="#fff3c4" opacity=".85" />
      <path d="M4 40c1-10 7.6-15 16-15s15 5 16 15Z" fill="#f6c445" />
    </svg>
  );
}

function GasPumpIcon() {
  return (
    <svg viewBox="0 0 24 28" className="h-5 w-4 shrink-0" aria-hidden="true" fill="#fff7e6">
      <path d="M4 26V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v21h-3v-3H7v3H4Zm3-19v7h5V7H7Z" />
      <path d="M15 9l3.2 3.2a2.4 2.4 0 0 1 .7 1.7V20a2 2 0 0 0 4 0v-7.5l-3.4-4.6A1.6 1.6 0 0 0 17.3 7H15v2Z" />
    </svg>
  );
}

function BookIcon() {
  return (
    <svg viewBox="0 0 24 20" className="h-4 w-5" aria-hidden="true" fill="#ffe9bd">
      <path d="M12 4C10 2.4 7 1.8 3 2v15c4-.2 7 .4 9 2 2-1.6 5-2.2 9-2V2c-4-.2-7 .4-9 2Zm0 2.2v10.6c-1.8-1.2-4.2-1.7-7-1.7V4.2c2.8 0 5.2.5 7 2Zm7-2v10.9c-2.8 0-5.2.5-7 1.7V6.2c1.8-1.5 4.2-2 7-2Z" />
    </svg>
  );
}


function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true" fill="#e8b64c">
      <path d="M12 8.2A3.8 3.8 0 1 0 12 15.8 3.8 3.8 0 0 0 12 8.2Zm9.4 5.1 2-1.5-2-3.4-2.3 1a8.6 8.6 0 0 0-1.7-1L17 5.9h-4l-.4 2.5a8.6 8.6 0 0 0-1.7 1l-2.3-1-2 3.4 2 1.5a8.8 8.8 0 0 0 0 2l-2 1.5 2 3.4 2.3-1a8.6 8.6 0 0 0 1.7 1l.4 2.5h4l.4-2.5a8.6 8.6 0 0 0 1.7-1l2.3 1 2-3.4-2-1.5a8.8 8.8 0 0 0 0-2Z" transform="scale(.92) translate(1 1)" />
    </svg>
  );
}

/**
 * Plano de fundo do menu/login: imagem do usuário (parede de tábuas,
 * lampiões, corda/pedras no topo e mesa com pedras embaixo). Não aparece
 * na mesa de jogo. Estica pra tela toda pra composição não cortar os
 * lampiões nas laterais do celular.
 */
function MenuBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="menu-backdrop"
      style={{
        backgroundImage: `linear-gradient(180deg, rgba(43,24,8,.10), transparent 30%, transparent 72%, rgba(24,12,2,.28)), url(${menuBgImg})`,
      }}
    />
  );
}

function MenuButton({
  variant,
  icon,
  title,
  titleGold = false,
  sub,
  onClick,
  className = "",
}: {
  variant: "btn-green" | "btn-red" | "btn-goldbtn" | "btn-woodbtn";
  icon: ReactNode;
  title: string;
  titleGold?: boolean;
  sub: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button type="button" onClick={onClick} className={`menu-btn ${variant} ${className}`}>
      <span className="icon-slot" aria-hidden="true">
        {icon}
      </span>
      <span className="min-w-0">
        <span className={`font-display btn-title ${titleGold ? "btn-title-gold" : ""}`}>
          {title}
        </span>
        <span className="btn-sub">{sub}</span>
      </span>
    </button>
  );
}

function HomeHeader({ onRules }: { onRules: () => void }) {
  return (
    <header className="relative">
      <button
        type="button"
        onClick={onRules}
        className="rules-pill absolute right-0 top-0 z-20 flex items-center gap-1 px-2.5 py-1 text-[12px] font-extrabold"
      >
        <BookIcon />
        Regras da mesa
      </button>
      {/* Placa abaixo das pedras/corda do fundo, sem cobrir os lampiões. */}
      <div className="sign-wrap relative">
        <div className="rope-frame relative z-10">
          <div
            className="sign-board"
            style={{
              backgroundImage: `linear-gradient(180deg, rgba(74,39,13,.34), rgba(46,24,6,.52) 60%, rgba(30,15,3,.66)), url(${woodImg})`,
            }}
          >
            <h1 className="font-display title-gold">DOMINÓ</h1>
            <p className="sign-subtitle">Quatro pontas · cinquenta · até 200</p>
            <div className="gas-band">
              <GasPumpIcon />
              <span className="font-display text-[16px] tracking-[0.14em]">GASOLINA</span>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}

function HomeFooter() {
  return (
    <div className="menu-footer mt-auto shrink-0">
      <footer className="relative z-10 flex items-end justify-between px-1 pb-1 pt-2 text-[13px] font-bold text-[#ffe9bd] [text-shadow:0_1px_4px_rgba(0,0,0,.9)]">
        <span className="flex items-center gap-1.5">
          <GearIcon />
          <a href="/privacidade" className="underline underline-offset-2">
            Privacidade
          </a>
          {" · "}
          <a href="/termos" className="underline underline-offset-2">
            Termos
          </a>
        </span>
        <span className="font-display pontiplay-logo text-[15px]">PONTIPLAY</span>
      </footer>
    </div>
  );
}

/**
 * Tela de entrada do jogo: aparece depois da entrada animada pra quem não
 * está logado, antes das opções de jogar. Logar/cadastrar abre o menu pela
 * conta; visitante entra pelo botão discreto (fichas zeram ao sair).
 */
function EntryScreen({
  playerId,
  googleEnabled,
  onAuthChange,
  onNotice,
  onRules,
  onGuestEntered,
}: {
  playerId: string;
  googleEnabled: boolean;
  onAuthChange: () => void;
  onNotice: (msg: string) => void;
  onRules: () => void;
  onGuestEntered: () => void;
}) {
  return (
    <main className="relative mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pb-safe pt-3">
      <MenuBackdrop />
      <div className="relative z-10 flex flex-1 flex-col">
      <HomeHeader onRules={onRules} />
      <ContaScreen
        playerId={playerId}
        account={null}
        googleEnabled={googleEnabled}
        chips={null}
        onAuthChange={onAuthChange}
        onNotice={onNotice}
        onDone={() => {}}
        entry
        onGuestEntered={onGuestEntered}
      />
      <HomeFooter />
      </div>
    </main>
  );
}

function Home({
  playerId,
  name,
  account,
  googleEnabled,
  onAuthChange,
  onExitToEntry,
  chips,
  rooms,
  onEnter,
  onNotice,
  onRules,
}: {
  playerId: string;
  // Nome automático na mesa: nome da conta, ou "Visitante NNNN" sem cadastro.
  name: string;
  account: ApiResponse<typeof api, "authStatus">["account"];
  googleEnabled: boolean;
  onAuthChange: () => void;
  onExitToEntry: () => void;
  chips: number | null;
  rooms: ApiResponse<typeof api, "getProfile">["rooms"];
  onEnter: (view: View) => void;
  onNotice: (msg: string) => void;
  onRules: () => void;
}) {
  const [screen, setScreen] = useState<
    "menu" | "multiplayer" | "online" | "robots" | "apostas" | "conta"
  >("menu");
  const [mode, setMode] = useState<Mode>("dupla");
  const [stakeMode, setStakeMode] = useState<"dupla" | "solo">("dupla");
  const [target, setTarget] = useState(200);
  const [joinCode, setJoinCode] = useState("");
  const [searching, setSearching] = useState(false);
  const [waitingCount, setWaitingCount] = useState(1);
  const displayName = name;

  const create = useMutation({
    mutationFn: (quickStart: boolean) =>
      api.createRoom({
        playerId,
        name: displayName,
        mode,
        target,
        fillBots: true,
        quickStart,
      }),
    onSuccess: ({ view }) => onEnter(view),
    onError: (e) => onNotice(e instanceof Error ? e.message : "Não deu pra criar a sala."),
  });
  const join = useMutation({
    mutationFn: (code: string) =>
      api.joinRoom({ playerId, name: displayName, code }),
    onSuccess: ({ view }) => onEnter(view),
    onError: (e) => onNotice(e instanceof Error ? e.message : "Não deu pra entrar."),
  });
  const queue = useMutation({
    mutationFn: () =>
      api.joinQueue({
        playerId,
        name: displayName,
        mode: mode === "solo" ? "solo" : "dupla",
      }),
    onSuccess: (result) => {
      if (result.status === "matched" && result.view) {
        setSearching(false);
        sounds.shuffle();
        onEnter(result.view);
      } else {
        setWaitingCount(Math.max(1, result.waiting));
      }
    },
    onError: (e) => {
      setSearching(false);
      onNotice(e instanceof Error ? e.message : "Não deu pra entrar na fila.");
    },
  });
  const queueRef = useRef(queue);
  queueRef.current = queue;

  // Enquanto procura, bate na fila a cada 2s: mantém a vaga e fecha a mesa.
  useEffect(() => {
    if (!searching) return;
    const t = setInterval(() => {
      if (!queueRef.current.isPending) queueRef.current.mutate();
    }, 2000);
    return () => clearInterval(t);
  }, [searching]);

  const cancelSearch = () => {
    setSearching(false);
    void api.leaveQueue({ playerId }).catch(() => {});
  };

  const stakeTables = useQuery({
    queryKey: ["stake-tables", playerId, stakeMode],
    queryFn: () => api.getStakeTables({ playerId, mode: stakeMode }),
    enabled: screen === "apostas",
    refetchInterval: 3000,
  });
  const myChips = stakeTables.data?.chips ?? chips;
  const joinStake = useMutation({
    mutationFn: (args: { stake: number; tableIndex: number }) =>
      api.joinStakeTable({
        playerId,
        name: displayName,
        mode: stakeMode,
        stake: args.stake,
        tableIndex: args.tableIndex,
      }),
    onSuccess: ({ view }) => {
      sounds.shuffle();
      onEnter(view);
    },
    onError: (e) =>
      onNotice(e instanceof Error ? e.message : "Não deu pra sentar nessa mesa."),
  });
  const claim = useMutation({
    mutationFn: () => api.claimChips({ playerId }),
    onSuccess: ({ chips: next }) => {
      onNotice(`Carteira recarregada: ${next} fichas de brincadeira. Bora!`);
      void stakeTables.refetch();
    },
    onError: (e) =>
      onNotice(e instanceof Error ? e.message : "Não deu pra recarregar agora."),
  });

  const modeOptions: { id: Mode; label: string; hint: string }[] =
    screen === "online"
      ? [
          { id: "dupla", label: "Dupla 2×2", hint: "você e um parceiro" },
          { id: "solo", label: "Todos contra todos", hint: "cada um por si" },
        ]
      : [
          { id: "dupla", label: "Dupla 2×2", hint: "ponto do time" },
          { id: "solo", label: "Todos contra todos", hint: "cada um por si" },
          { id: "sem", label: "Sem pontos", hint: "só bater e trancar" },
        ];

  const modePicker = (
    <>
      <div
        className={`mt-3 grid gap-2 ${modeOptions.length === 2 ? "grid-cols-2" : "grid-cols-3"}`}
        role="radiogroup"
        aria-label="Modo de jogo"
      >
        {modeOptions.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={mode === m.id}
            onClick={() => setMode(m.id)}
            className={`rounded-2xl border px-2 py-3.5 text-center transition ${
              mode === m.id
                ? "border-[var(--accent)] bg-[#173d1e] shadow-[0_0_16px_rgba(53,208,90,.35)]"
                : "border-[var(--border)] bg-[#2b1708]/85"
            }`}
          >
            <span className="font-display block text-[15px] leading-tight">{m.label}</span>
            <span className="mt-1 block text-[11px] font-semibold leading-tight text-[var(--dim)]">
              {m.hint}
            </span>
          </button>
        ))}
      </div>
      {screen !== "online" && mode !== "sem" && (
        <div className="mt-2.5 flex items-center justify-between rounded-2xl border border-[var(--border)] bg-[#2b1708]/85 px-4 py-2">
          <span className="text-sm font-bold">Partida até</span>
          <div className="flex gap-1.5" role="radiogroup" aria-label="Pontos da partida">
            {[100, 200, 300].map((t) => (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={target === t}
                onClick={() => setTarget(t)}
                className={`font-display rounded-xl px-3 py-1.5 text-sm ${
                  target === t ? "bg-[var(--brass)] text-[#2b1708]" : "bg-white/10"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
      )}
      {screen === "online" && (
        <p className="mt-2.5 text-center text-sm font-bold text-[var(--dim)]">
          Partida até 200 pontos
        </p>
      )}
    </>
  );

  const backButton = (
    <button
      type="button"
      onClick={() => {
        if (searching) cancelSearch();
        setScreen("menu");
      }}
      className="mt-3 self-start rounded-full bg-white/10 px-4 py-1.5 text-sm font-bold"
    >
      ← Voltar
    </button>
  );

  return (
    <main className="relative mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pb-safe pt-3">
      <MenuBackdrop />
      <div className="relative z-10 flex flex-1 flex-col">
      <HomeHeader onRules={onRules} />

      {screen === "menu" && (
      <div className="account-card mt-2 flex items-center gap-2.5 px-3 py-1.5">
        {account?.avatarUrl ? (
          <img
            src={account.avatarUrl}
            alt=""
            className="coin-avatar h-9 w-9 shrink-0 rounded-full object-cover"
            referrerPolicy="no-referrer"
          />
        ) : (
          <span
            className="font-display coin-avatar flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg"
            aria-hidden="true"
          >
            {(account?.displayName ?? displayName).slice(0, 1).toUpperCase() || "?"}
          </span>
        )}
        <span className="min-w-0 flex-1">
          {/* Nome inteiro numa linha, sem reticências e sem quebrar a palavra. */}
          <span className="acct-name block whitespace-nowrap font-extrabold leading-tight text-[#fff7e6] [text-shadow:0_2px_2px_rgba(0,0,0,.6)]">
            {account
              ? `Conta: ${account.displayName}`
              : "Entrando como visitante"}
          </span>
          <span className="acct-sub mt-0.5 block text-[12px] font-semibold leading-snug text-[#f0d9ae]">
            {account
              ? `@${account.username}${account.google ? " · Google" : ""} · fichas guardadas`
              : `${displayName} · não guarda fichas: saiu, zerou.`}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <button
            type="button"
            onClick={() => setScreen("conta")}
            className="font-display flex items-center gap-1 rounded-full border-2 border-[#d9a441] bg-[linear-gradient(180deg,#3ecb62,#12913a_60%,#0b6b29)] px-2.5 py-1.5 text-[11px] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.5),0_4px_8px_rgba(0,0,0,.45)] transition active:translate-y-0.5"
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" aria-hidden="true" fill="#fff">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21c.8-4.4 4-6.5 8-6.5s7.2 2.1 8 6.5Z" />
            </svg>
            {account ? "MINHA CONTA" : "LOGIN"}
          </button>
          {!account && (
            <button
              type="button"
              onClick={() => {
                onNotice("Você saiu como visitante. As fichas não ficam guardadas.");
                onExitToEntry();
              }}
              className="px-2 text-[11px] font-extrabold text-[#f0d9ae] underline underline-offset-2"
            >
              Sair
            </button>
          )}
        </span>
      </div>

      )}

      {screen === "menu" && (
        <>
          <MenuButton
            variant="btn-green"
            icon={<PeopleIcon />}
            title="MULTIPLAYER"
            sub="Com amigos · sala com código pra convidar"
            onClick={() => setScreen("multiplayer")}
            className="mt-2.5"
          />
          <MenuButton
            variant="btn-red"
            icon={<WifiIcon />}
            title="ONLINE"
            sub="Com desconhecidos · entra na fila e a mesa fecha"
            onClick={() => setScreen("online")}
            className="mt-1.5"
          />
          <MenuButton
            variant="btn-goldbtn"
            icon={<ChipsIcon />}
            title="JOGAR APOSTANDO"
            sub={`Fichas de brincadeira · mesas de 1 a 20 fichas${myChips !== null ? ` · você tem ${myChips}` : ""}`}
            onClick={() => setScreen("apostas")}
            className="mt-1.5"
          />
          <MenuButton
            variant="btn-woodbtn"
            icon={<RobotIcon />}
            title="CONTRA ROBÔS"
            titleGold
            sub="Tião, Zé do Pião e Nego te esperando"
            onClick={() => setScreen("robots")}
            className="mt-1.5"
          />
          <MenuButton
            variant="btn-woodbtn"
            icon={<PersonIcon />}
            title={account ? "MINHA CONTA" : "LOGIN / CADASTRO"}
            sub={
              account
                ? `@${account.username} · nome e fichas guardados`
                : googleEnabled
                  ? "Guarda nome e fichas · ou entra com Google"
                  : "Guarda seu nome e suas fichas em qualquer aparelho"
            }
            onClick={() => setScreen("conta")}
            className="mt-1.5"
          />

          {rooms.length > 0 && (
            <div className="mt-4">
              <h2 className="text-sm font-bold text-[var(--dim)]">Suas mesas</h2>
              <div className="mt-2 space-y-2">
                {rooms.map((room) => (
                  <button
                    key={room.code}
                    type="button"
                    disabled={join.isPending}
                    onClick={() => join.mutate(room.code)}
                    className="account-card flex w-full items-center justify-between px-4 py-3 text-left"
                  >
                    <span>
                      <span className="font-display tracking-widest text-[var(--brass)]">
                        {room.code}
                      </span>
                      <span className="block text-xs font-semibold text-[var(--dim)]">
                        {room.players.join(" · ") || "Mesa vazia"}
                      </span>
                    </span>
                    <span className="text-sm font-bold text-[var(--accent)]">Voltar →</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {screen === "conta" && (
        <>
          {backButton}
          <ContaScreen
            playerId={playerId}
            account={account}
            googleEnabled={googleEnabled}
            chips={myChips}
            onAuthChange={onAuthChange}
            onNotice={onNotice}
            onDone={() => setScreen("menu")}
            onLogout={onExitToEntry}
          />
        </>
      )}

      {screen === "multiplayer" && (
        <>
          {backButton}
          <h2 className="font-display mt-2 text-2xl text-[#fff3d6]">MULTIPLAYER</h2>
          <p className="text-sm font-bold text-[var(--dim)]">
            Joga com amigos: cria a sala e manda o código, ou entra pelo código deles.
          </p>
          {modePicker}
          <button
            type="button"
            disabled={create.isPending}
            onClick={() => create.mutate(false)}
            className="font-display mt-4 w-full rounded-3xl bg-[var(--accent)] py-3.5 text-lg text-[var(--on-accent)] shadow-[0_6px_0_#1d7a36] transition active:translate-y-1 active:shadow-none disabled:opacity-60"
          >
            Criar sala pros amigos
          </button>
          <div className="mt-3 flex gap-2">
            <input
              name="code" autoComplete="off" maxLength={5}
              aria-label="Código da sala"
              value={joinCode}
              onChange={(e) =>
                setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5))
              }
              placeholder="CÓDIGO DA SALA"
              autoCapitalize="characters"
              className="font-display min-w-0 flex-1 rounded-2xl border border-[var(--border)] bg-[#2b1708]/90 px-4 py-3 text-center text-lg tracking-[0.3em] outline-none placeholder:text-sm placeholder:tracking-normal placeholder:text-[#a98a5f] focus:border-[var(--brass)]"
            />
            <button
              type="button"
              disabled={join.isPending || joinCode.length < 4}
              onClick={() => join.mutate(joinCode)}
              className="font-display shrink-0 rounded-2xl bg-[var(--barrel)] px-5 py-3 text-[#ffe9bd] shadow-[0_4px_0_rgba(0,0,0,.45)] transition active:translate-y-0.5 disabled:opacity-50"
            >
              Entrar
            </button>
          </div>
        </>
      )}

      {screen === "online" && (
        <>
          {backButton}
          <h2 className="font-display mt-2 text-2xl text-[#fff3d6]">ONLINE</h2>
          <p className="text-sm font-bold text-[var(--dim)]">
            Sem código: entra na fila e a mesa fecha com quem também tá procurando.
          </p>
          {modePicker}
          {searching ? (
            <div className="mt-6 rounded-3xl border border-[var(--brass)]/60 bg-[#2b1708]/92 px-5 py-6 text-center">
              <div className="flex items-end justify-center gap-2" aria-hidden="true">
                {[0, 1, 2, 3].map((i) => (
                  <span
                    key={i}
                    className={`font-display flex h-12 w-12 items-center justify-center rounded-full text-lg ${
                      i < waitingCount
                        ? "bg-[var(--accent)] text-[var(--on-accent)]"
                        : "animate-pulse bg-white/12 text-[var(--dim)]"
                    }`}
                  >
                    {i < waitingCount ? "✓" : "?"}
                  </span>
                ))}
              </div>
              <p className="font-display mt-4 text-lg text-[#fff3d6]" role="status">
                Procurando jogadores… {waitingCount}/4 na fila
              </p>
              <p className="mt-1 text-sm font-bold text-[var(--dim)]">
                {mode === "solo" ? "Todos contra todos" : "Dupla 2×2"} · até 200 pontos.
                Quando fechar 4, a partida começa sozinha.
              </p>
              <button
                type="button"
                onClick={cancelSearch}
                className="font-display mt-5 rounded-2xl bg-[#a31d14] px-6 py-3 text-[#ffe9bd]"
              >
                Cancelar busca
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={queue.isPending}
              onClick={() => {
                setWaitingCount(1);
                setSearching(true);
                queue.mutate();
              }}
              className="font-display mt-5 w-full rounded-3xl bg-[var(--barrel)] py-4 text-lg text-[#ffe9bd] shadow-[0_6px_0_rgba(0,0,0,.5)] transition active:translate-y-1 active:shadow-none disabled:opacity-60"
            >
              Procurar partida
            </button>
          )}
        </>
      )}

      {screen === "apostas" && (
        <>
          {backButton}
          <h2 className="font-display mt-2 text-2xl text-[#fff3d6]">JOGAR APOSTANDO</h2>
          <div className="mt-2 rounded-2xl border border-[var(--brass)]/60 bg-[#2b1708]/90 px-4 py-3">
            <p className="flex items-center justify-between gap-2">
              <span className="font-display text-[var(--brass)]">
                Suas fichas: {myChips ?? "…"}
              </span>
              {myChips !== null && myChips < 20 && (
                <button
                  type="button"
                  disabled={claim.isPending}
                  onClick={() => claim.mutate()}
                  className="font-display shrink-0 rounded-xl bg-[var(--accent)] px-3 py-2 text-xs text-[var(--on-accent)] disabled:opacity-60"
                >
                  Pegar 100 grátis
                </button>
              )}
            </p>
            <p className="mt-1.5 text-[13px] font-semibold leading-snug text-[var(--dim)]">
              Fichas fictícias, só de brincadeira: não é dinheiro de verdade, não dá
              pra comprar nem sacar. Cada um entra com o valor da mesa. Na dupla, as
              fichas dos adversários se dividem entre os parceiros vencedores; no
              todos contra todos, o pote inteiro vai pro vencedor.
            </p>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Modo das mesas de fichas">
            {(
              [
                { id: "dupla", label: "Dupla 2×2", hint: "pote dividido com o parceiro" },
                { id: "solo", label: "Todos contra todos", hint: "vencedor leva o pote todo" },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={stakeMode === m.id}
                onClick={() => setStakeMode(m.id)}
                className={`rounded-2xl border px-2 py-3.5 text-center transition ${
                  stakeMode === m.id
                    ? "border-[var(--brass)] bg-[#4a3208] shadow-[0_0_16px_rgba(232,182,76,.35)]"
                    : "border-[var(--border)] bg-[#2b1708]/85"
                }`}
              >
                <span className="font-display block text-[15px] leading-tight">{m.label}</span>
                <span className="mt-1 block text-[11px] font-semibold leading-tight text-[var(--dim)]">
                  {m.hint}
                </span>
              </button>
            ))}
          </div>

          <div className="mt-4 space-y-2.5">
            {[1, 3, 5, 8, 10, 15, 20].map((stake) => {
              const tables = (stakeTables.data?.tables ?? []).filter(
                (t) => t.stake === stake,
              );
              const cantAfford = myChips !== null && myChips < stake;
              return (
                <section
                  key={stake}
                  aria-label={`Mesas de ${stake} ${stake === 1 ? "ficha" : "fichas"}`}
                  className="rounded-3xl border border-[var(--border)] bg-[#2b1708]/88 px-3.5 py-3"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="font-display text-lg text-[var(--brass)]">
                      {stake} {stake === 1 ? "ficha" : "fichas"}
                    </h3>
                    <span className="text-xs font-bold text-[var(--dim)]">
                      pote de {stake * 4} fichas
                      {cantAfford ? " · faltam fichas" : ""}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-4 gap-1.5">
                    {[1, 2, 3, 4].map((tableIndex) => {
                      const table = tables.find((t) => t.tableIndex === tableIndex);
                      const seated = table?.seated ?? 0;
                      const phase = table?.phase ?? "lobby";
                      const playing =
                        phase === "playing" || phase === "picking" || phase === "handEnd";
                      const status = table?.iAmSeated
                        ? "você tá aqui"
                        : playing
                          ? "jogando"
                          : phase === "matchEnd"
                            ? "terminou"
                            : seated === 0
                              ? "livre"
                              : "esperando";
                      const canSit =
                        table?.iAmSeated || (phase === "lobby" && seated < 4);
                      const disabled =
                        joinStake.isPending || (canSit && cantAfford && !table?.iAmSeated);
                      return (
                        <button
                          key={tableIndex}
                          type="button"
                          disabled={disabled}
                          aria-label={`Sala ${tableIndex} de ${stake} fichas, ${seated} de 4 na mesa, ${status}`}
                          onClick={() => joinStake.mutate({ stake, tableIndex })}
                          className={`rounded-2xl border px-1 py-2.5 text-center transition active:scale-95 disabled:opacity-45 ${
                            table?.iAmSeated
                              ? "border-[var(--accent)] bg-[#173d1e]"
                              : seated > 0 && !playing
                                ? "border-[var(--brass)]/70 bg-[#3a2a08]"
                                : "border-[var(--border)] bg-white/5"
                          }`}
                        >
                          <span className="font-display block text-[13px] leading-tight">
                            Sala {tableIndex}
                          </span>
                          <span className="mt-0.5 block text-[11px] font-extrabold leading-tight text-[var(--dim)]">
                            {seated}/4 · {status}
                          </span>
                          {table && table.names.length > 0 && (
                            <span className="mt-0.5 block truncate text-[10px] font-semibold leading-tight text-[var(--dim)]">
                              {table.names.join(" · ")}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
          {stakeTables.isPending && (
            <p className="mt-3 text-center text-sm font-bold text-[var(--dim)]" role="status">
              Olhando as salas…
            </p>
          )}
          <p className="mt-3 text-center text-[13px] font-semibold text-[var(--dim)]">
            Sentou, a entrada sai da carteira. A sala fechou 4 jogadores, a partida
            começa. Também dá pra completar com robôs no lobby da sala.
          </p>
        </>
      )}

      {screen === "robots" && (
        <>
          {backButton}
          <h2 className="font-display mt-2 text-2xl text-[#fff3d6]">CONTRA ROBÔS</h2>
          <p className="text-sm font-bold text-[var(--dim)]">
            Pra treinar sozinho, sem esperar ninguém.
          </p>
          {modePicker}
          <button
            type="button"
            disabled={create.isPending}
            onClick={() => create.mutate(true)}
            className="font-display mt-5 w-full rounded-3xl bg-[var(--accent)] py-4 text-lg text-[var(--on-accent)] shadow-[0_6px_0_#1d7a36] transition active:translate-y-1 active:shadow-none disabled:opacity-60"
          >
            Jogar contra robôs
          </button>
        </>
      )}

      <HomeFooter />
      </div>
    </main>
  );
}
function Room({
  view,
  playerId,
  onView,
  onNotice,
  onFail,
  onLeave,
  onRules,
  muted,
  onToggleMute,
}: {
  view: View;
  playerId: string;
  onView: (view: View) => void;
  onNotice: (msg: string) => void;
  onFail: (error: unknown) => void;
  onLeave: () => void;
  onRules: () => void;
  muted: boolean;
  onToggleMute: () => void;
}) {
  const code = view.code;
  const [now, setNow] = useState(Date.now());
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const [banner, setBanner] = useState("");
  const [showLog, setShowLog] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const lastEventId = useRef<number | null>(null);
  const wasMyTurn = useRef(false);
  const serverOffset = useRef(0);

  useEffect(() => {
    serverOffset.current = view.serverNow - Date.now();
  }, [view.serverNow]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, []);

  const tickMut = useMutation({
    mutationFn: () => api.tick({ playerId, code }),
    onSuccess: ({ view: next }) => onView(next),
    onError: () => {},
  });
  const tickRef = useRef(tickMut);
  tickRef.current = tickMut;

  // Robôs, timeout de 60s e próxima mão automática andam pelo tick.
  useEffect(() => {
    if (view.phase === "lobby" || view.phase === "matchEnd") return;
    const serverNow = Date.now() + serverOffset.current;
    let wakeAt = Infinity;
    if (view.phase === "picking") {
      wakeAt = Math.min(view.nextBotAt, view.pickDeadline + 250);
    } else if (view.phase === "playing") {
      const turnSeat = view.seats[view.turn];
      wakeAt =
        turnSeat?.kind === "bot"
          ? Math.min(view.nextBotAt, view.turnDeadline + 250)
          : view.turnDeadline + 250;
    } else if (view.phase === "handEnd") {
      wakeAt = view.autoNextAt + 250;
    }
    const delay = Math.min(65_000, Math.max(220, wakeAt - serverNow));
    const t = setTimeout(() => {
      if (!tickRef.current.isPending) tickRef.current.mutate();
    }, delay);
    return () => clearTimeout(t);
  }, [view]);

  // Sons e avisos dos acontecimentos da mesa.
  useEffect(() => {
    const maxId = view.events.reduce((m, e) => Math.max(m, e.id), 0);
    if (lastEventId.current === null) {
      lastEventId.current = maxId;
      return;
    }
    const fresh = view.events.filter((e) => e.id > (lastEventId.current ?? 0));
    lastEventId.current = maxId;
    for (const event of fresh) {
      if (event.kind === "play") sounds.clack();
      else if (event.kind === "pass") sounds.pass();
      else if (event.kind === "hand" || event.kind === "redeal") sounds.shuffle();
      else if (event.kind === "shout") {
        sounds.shout();
        setBanner("CINQUENTA!");
        setTimeout(() => setBanner(""), 1700);
      } else if (event.kind === "cinquenta") {
        sounds.shout();
        if (event.text.startsWith("CINQUENTA")) {
          setBanner("CINQUENTA! +50");
          setTimeout(() => setBanner(""), 1900);
        }
      } else if (event.kind === "pontas" || event.kind === "quatro" || event.kind === "pote")
        sounds.points();
      else if (event.kind === "batida" || event.kind === "tranca" || event.kind === "match")
        sounds.win();
      if (
        event.points > 0 ||
        ["shout", "cinquenta", "quatro", "batida", "tranca", "match", "redeal", "leave", "pote"].includes(
          event.kind,
        )
      ) {
        setToasts((prev) => [...prev.slice(-2), { id: event.id, text: event.text }]);
        setTimeout(
          () => setToasts((prev) => prev.filter((t) => t.id !== event.id)),
          3800,
        );
      }
    }
  }, [view.events]);

  const myTurn =
    view.phase === "playing" && view.mySeat !== null && view.turn === view.mySeat;
  useEffect(() => {
    if (myTurn && !wasMyTurn.current) {
      try {
        navigator.vibrate?.(60);
      } catch {
        /* sem vibração */
      }
    }
    wasMyTurn.current = myTurn;
  }, [myTurn]);

  const remainingMs = (deadline: number) => deadline - (now + serverOffset.current);

  // Voz só dentro da sala e só com outra pessoa de verdade na mesa:
  // menu, fila e jogo contra robôs ficam sem microfone.
  const otherHuman = view.seats.some(
    (seat, i) => seat.kind === "human" && i !== view.mySeat,
  );
  const voice = useVoiceChat({
    code,
    playerId,
    mySeat: view.mySeat,
    otherHuman,
    onNotice,
  });

  if (view.phase === "lobby") {
    return (
      <Lobby
        view={view}
        playerId={playerId}
        voice={voice}
        onView={onView}
        onNotice={onNotice}
        onFail={onFail}
        onLeave={onLeave}
        onRules={onRules}
      />
    );
  }

  return (
    <Game
      view={view}
      playerId={playerId}
      voice={voice}
      onView={onView}
      onNotice={onNotice}
      onFail={onFail}
      onLeave={onLeave}
      onRules={onRules}
      muted={muted}
      onToggleMute={onToggleMute}
      toasts={toasts}
      banner={banner}
      showLog={showLog}
      setShowLog={setShowLog}
      confirmLeave={confirmLeave}
      setConfirmLeave={setConfirmLeave}
      remainingMs={remainingMs}
    />
  );
}

/** Botões discretos de voz da sala: microfone e silenciar os outros. */
function VoiceControls({ voice }: { voice: VoiceChat }) {
  if (!voice.active) return null;
  return (
    <>
      <button
        type="button"
        onClick={voice.toggleMic}
        aria-label={voice.micOn ? "Desligar microfone" : "Ligar microfone"}
        aria-pressed={voice.micOn}
        className={`rounded-2xl whitespace-nowrap px-2.5 py-1.5 text-[12px] font-extrabold shadow-[0_4px_0_rgba(0,0,0,.4)] ${
          voice.micOn
            ? "bg-[var(--accent)] text-[var(--on-accent)]"
            : "bg-white/12 text-[var(--text)]"
        }`}
      >
        <span aria-hidden="true" className={voice.micOn ? "" : "opacity-50 grayscale"}>
          🎤
        </span>{" "}
        {voice.starting ? "Ligando…" : voice.micOn ? "Mic ligado" : "Mic"}
      </button>
      <button
        type="button"
        onClick={voice.toggleHear}
        aria-label={
          voice.hearMuted ? "Ouvir a voz dos outros" : "Silenciar a voz dos outros"
        }
        aria-pressed={voice.hearMuted}
        className="rounded-2xl bg-white/10 whitespace-nowrap px-2.5 py-1.5 text-[12px] font-bold"
      >
        <span aria-hidden="true" className={voice.hearMuted ? "opacity-50 grayscale" : ""}>
          🎧
        </span>{" "}
        {voice.hearMuted ? "Mudo" : "Ouvindo"}
      </button>
    </>
  );
}

function Lobby({
  view,
  playerId,
  voice,
  onView,
  onNotice,
  onFail,
  onLeave,
  onRules,
}: {
  view: View;
  playerId: string;
  voice: VoiceChat;
  onView: (view: View) => void;
  onNotice: (msg: string) => void;
  onFail: (error: unknown) => void;
  onLeave: () => void;
  onRules: () => void;
}) {
  const [fillBots, setFillBots] = useState(view.fillBots);
  const isHost = view.mySeat !== null && view.mySeat === view.hostSeat;
  const seated = view.seats.filter((s) => s.kind !== "empty").length;

  const start = useMutation({
    mutationFn: () => api.startGame({ playerId, code: view.code, fillBots }),
    onSuccess: ({ view: next }) => {
      sounds.shuffle();
      onView(next);
    },
    onError: onFail,
  });

  const chooseTeam = useMutation({
    mutationFn: (team: number) =>
      api.chooseTeam({ playerId, code: view.code, team }),
    onSuccess: ({ view: next }, team) => {
      onView(next);
      onNotice(
        team === 0
          ? "Você entrou pra Equipe A, a verde."
          : "Você entrou pra Equipe B, a vermelha.",
      );
    },
    onError: onFail,
  });

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(view.code);
      onNotice(`Código ${view.code} copiado — manda pros amigos!`);
    } catch {
      onNotice(`Código da sala: ${view.code}`);
    }
  };

  const modeLabel =
    view.mode === "dupla"
      ? `Dupla 2×2 · até ${view.target}`
      : view.mode === "solo"
        ? `Todos contra todos · até ${view.target}`
        : "Sem pontos";

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pb-safe pt-6">
      {view.stake ? (
        <>
          <p className="text-center text-sm font-bold text-[var(--dim)]">
            Mesa de fichas · {modeLabel}
          </p>
          <div className="font-display mx-auto mt-2 rounded-3xl border-2 border-[var(--brass)] bg-[#2b1708]/90 px-8 py-4 text-center text-[var(--brass)]">
            <span className="block text-3xl">
              {view.stake} {view.stake === 1 ? "ficha" : "fichas"} · Sala {view.tableIndex}
            </span>
            <span className="mt-1 block font-sans text-sm font-bold text-[var(--dim)]">
              Pote de {view.stake * 4} fichas fictícias
            </span>
          </div>
          <p className="mt-2 text-center text-sm font-semibold text-[var(--dim)]">
            {view.mode === "solo"
              ? "Quem ganhar a partida leva o pote inteiro."
              : "A dupla vencedora divide as fichas dos adversários entre os parceiros."}{" "}
            Saiu antes de começar, sua entrada volta pra carteira.
          </p>
        </>
      ) : (
        <>
          <p className="text-center text-sm font-bold text-[var(--dim)]">
            Sala criada · {modeLabel}
          </p>
          <button
            type="button"
            onClick={copyCode}
            aria-label={`Copiar código da sala ${view.code}`}
            className="font-display mx-auto mt-2 rounded-3xl border-2 border-dashed border-[var(--brass)] bg-[#2b1708]/90 px-8 py-4 text-4xl tracking-[0.25em] text-[var(--brass)]"
          >
            {view.code}
          </button>
          <p className="mt-2 text-center text-sm font-semibold text-[var(--dim)]">
            Toca no código pra copiar e manda pros amigos entrarem por ele.
          </p>
        </>
      )}

      {view.mode === "dupla" ? (
        <>
          <p className="mt-6 text-center text-sm font-bold text-[var(--dim)]">
            Escolhe tua equipe — parceiros ficam frente a frente na mesa.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            {[0, 1].map((team) => {
              const style = TEAM_STYLE[team] ?? TEAM_STYLE[0];
              const idxs = [team, team + 2];
              const humans = idxs.filter(
                (i) => view.seats[i]?.kind === "human",
              ).length;
              const bots = idxs.filter(
                (i) => view.seats[i]?.kind === "bot",
              ).length;
              const mine =
                view.mySeat !== null && teamOf(view.mySeat) === team;
              const full = humans >= 2;
              const canChoose =
                view.mySeat !== null && !mine && !full && !chooseTeam.isPending;
              return (
                <section
                  key={team}
                  aria-label={`${style.label}, ${humans} de 2 jogadores`}
                  className="rounded-3xl border-2 p-3"
                  style={{
                    borderColor: style.main,
                    background: `linear-gradient(180deg, ${style.soft}, rgba(43,23,8,.92))`,
                    boxShadow: mine
                      ? `0 0 0 2px ${style.main}, 0 10px 24px rgba(0,0,0,.45)`
                      : "0 10px 24px rgba(0,0,0,.35)",
                  }}
                >
                  <header className="flex items-center justify-between gap-1">
                    <span
                      className="font-display text-[13px] tracking-wide"
                      style={{ color: style.main }}
                    >
                      {style.label}
                    </span>
                    <span className="text-[11px] font-extrabold text-[var(--dim)]">
                      {humans}/2
                      {bots > 0 ? ` · ${bots} robô${bots > 1 ? "s" : ""}` : ""}
                    </span>
                  </header>
                  <div className="mt-2.5 space-y-2">
                    {idxs.map((i) => {
                      const seat = view.seats[i];
                      if (!seat) return null;
                      const tappable = canChoose && seat.kind !== "human";
                      const sub =
                        [
                          seat.isMe ? "Você" : null,
                          i === view.hostSeat && seat.kind === "human"
                            ? "Dono da sala"
                            : null,
                          seat.kind === "bot"
                            ? tappable
                              ? "Robô · toca pra trocar"
                              : "Robô"
                            : seat.kind === "empty"
                              ? tappable
                                ? "Cadeira livre · toca pra entrar"
                                : "Cadeira livre"
                              : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "Na mesa";
                      const inner = (
                        <>
                          {seat.avatarUrl ? (
                            <img
                              src={seat.avatarUrl}
                              alt=""
                              className="h-10 w-10 shrink-0 rounded-full border-2 object-cover"
                              style={{ borderColor: style.main }}
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <span
                              className="font-display flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-base"
                              style={{
                                background:
                                  seat.kind === "empty"
                                    ? "rgba(255,255,255,.10)"
                                    : style.main,
                                color:
                                  seat.kind === "empty"
                                    ? "var(--dim)"
                                    : style.textOn,
                                border:
                                  seat.kind === "empty"
                                    ? `2px dashed ${style.main}`
                                    : undefined,
                              }}
                              aria-hidden="true"
                            >
                              {seat.kind === "empty"
                                ? "?"
                                : seat.name.slice(0, 1).toUpperCase()}
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-extrabold">
                              {seat.kind === "empty"
                                ? "Vaga aberta"
                                : seat.name}
                              {voice.micSeats.has(i) && (
                                <span
                                  className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[11px] ${
                                    voice.speaking.has(i)
                                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                                      : "bg-white/12"
                                  }`}
                                  aria-label={
                                    voice.speaking.has(i)
                                      ? "falando agora"
                                      : "microfone ligado"
                                  }
                                >
                                  🎤
                                </span>
                              )}
                            </span>
                            <span className="block text-[11px] font-semibold leading-tight text-[var(--dim)]">
                              {sub}
                            </span>
                          </span>
                        </>
                      );
                      const slotClass =
                        "flex w-full items-center gap-2 rounded-2xl bg-[#1d0f04]/70 px-2.5 py-2 text-left";
                      return tappable ? (
                        <button
                          key={i}
                          type="button"
                          onClick={() => chooseTeam.mutate(team)}
                          aria-label={`Entrar na ${style.label} pela cadeira livre`}
                          className={`${slotClass} transition active:scale-[.98]`}
                        >
                          {inner}
                        </button>
                      ) : (
                        <div key={i} className={slotClass}>
                          {inner}
                        </div>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    disabled={!canChoose}
                    onClick={() => chooseTeam.mutate(team)}
                    aria-label={
                      mine
                        ? `Você já está na ${style.label}`
                        : full
                          ? `${style.label} cheia`
                          : `Entrar na ${style.label}`
                    }
                    className="font-display mt-3 w-full rounded-2xl py-2.5 text-[13px] transition active:translate-y-0.5 disabled:opacity-70"
                    style={{
                      background: mine || canChoose ? style.main : "rgba(255,255,255,.12)",
                      color: mine || canChoose ? style.textOn : "var(--dim)",
                    }}
                  >
                    {mine
                      ? "Sua equipe ✓"
                      : full
                        ? "Equipe cheia"
                        : view.mySeat === null
                          ? "Você está assistindo"
                          : `Entrar na Equipe ${style.short}`}
                  </button>
                </section>
              );
            })}
          </div>
        </>
      ) : (
        <div className="mt-6 space-y-2.5">
          {view.seats.map((seat, i) => (
            <div
              key={i}
              className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[#2b1708]/85 px-4 py-3"
            >
              {seat.avatarUrl ? (
                <img
                  src={seat.avatarUrl}
                  alt=""
                  className="h-11 w-11 shrink-0 rounded-full border-2 border-[var(--brass)] object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span
                  className="font-display flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-lg text-[#1c1005]"
                  style={{
                    background: seat.kind === "empty" ? "#5a4630" : "#e8b64c",
                  }}
                  aria-hidden="true"
                >
                  {seat.kind === "empty" ? "?" : seat.name.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">
                  {seat.kind === "empty" ? "Cadeira vazia" : seat.name}
                  {seat.isMe ? " (você)" : ""}
                  {voice.micSeats.has(i) && (
                    <span
                      className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[11px] ${
                        voice.speaking.has(i)
                          ? "bg-[var(--accent)] text-[var(--on-accent)]"
                          : "bg-white/12"
                      }`}
                      aria-label={voice.speaking.has(i) ? "falando agora" : "microfone ligado"}
                    >
                      🎤
                    </span>
                  )}
                </span>
                <span className="block text-xs font-semibold text-[var(--dim)]">
                  {seat.kind === "bot"
                    ? "Robô"
                    : seat.kind === "empty"
                      ? "Esperando jogador…"
                      : i === view.hostSeat
                        ? "Dono da sala"
                        : "Na mesa"}
                </span>
              </span>
            </div>
          ))}
        </div>
      )}
      {isHost ? (
        <>
          <label className="mt-5 flex cursor-pointer items-center justify-between rounded-2xl border border-[var(--border)] bg-[#2b1708]/85 px-4 py-3">
            <span className="font-bold">Completar com robôs</span>
            <input
              type="checkbox"
              checked={fillBots}
              onChange={(e) => setFillBots(e.target.checked)}
              aria-label="Completar cadeiras vazias com robôs"
              className="h-6 w-6 accent-[#35d05a]"
            />
          </label>
          <button
            type="button"
            disabled={start.isPending || (!fillBots && seated < 4)}
            onClick={() => start.mutate()}
            className="font-display mt-4 w-full rounded-3xl bg-[var(--accent)] py-4 text-lg text-[var(--on-accent)] shadow-[0_6px_0_#1d7a36] transition active:translate-y-1 active:shadow-none disabled:opacity-50"
          >
            {seated < 4 && !fillBots
              ? `Esperando gente (${seated}/4)`
              : "Embaralhar e começar"}
          </button>
        </>
      ) : (
        <p className="mt-6 rounded-2xl border border-[var(--border)] bg-[#2b1708]/85 px-4 py-4 text-center font-bold">
          Esperando o dono da sala começar…
        </p>
      )}

      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <VoiceControls voice={voice} />
        <button
          type="button"
          onClick={onRules}
          className="rounded-full bg-white/10 px-5 py-2 text-sm font-bold"
        >
          Regras
        </button>
        <button
          type="button"
          onClick={onLeave}
          className="rounded-full bg-[#a31d14]/80 px-5 py-2 text-sm font-bold text-[#ffe9bd]"
        >
          Sair da sala
        </button>
      </div>
      <div className="h-24 shrink-0" aria-hidden="true" />
    </main>
  );
}

const HAT_COLORS = [
  { hat: "#6b4423", shirt: "#c0392b", skin: "#c68850" },
  { hat: "#2c2c33", shirt: "#e8a812", skin: "#8a5a33" },
  { hat: "#d9b96a", shirt: "#2e6fb7", skin: "#c68850" },
  { hat: "#4a2f16", shirt: "#c0392b", skin: "#a06a3a" },
];

function HatAvatar({
  seat,
  size = 40,
  ring,
}: {
  seat: number;
  size?: number;
  ring?: string;
}) {
  const c = HAT_COLORS[seat % 4] ?? HAT_COLORS[0];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className="shrink-0 rounded-full border-2"
      style={{
        background: "linear-gradient(180deg,#bfe0f2,#7fb6d9)",
        borderColor: ring ?? "rgba(232,182,76,.85)",
      }}
      aria-hidden="true"
    >
      <path d="M10 48c1-8 7-12 14-12s13 4 14 12z" fill={c?.shirt} />
      <circle cx="24" cy="27" r="9" fill={c?.skin} />
      <path d="M17 33c2 2.5 12 2.5 14 0-1 4-4 6-7 6s-6-2-7-6z" fill="#3a2410" />
      <ellipse cx="24" cy="20" rx="17" ry="4.5" fill={c?.hat} />
      <path d="M15 20c0-7 4-11 9-11s9 4 9 11z" fill={c?.hat} />
      <path d="M15 17.5h18v3H15z" fill="rgba(0,0,0,.35)" />
      <circle cx="20.5" cy="27" r="1.3" fill="#241708" />
      <circle cx="27.5" cy="27" r="1.3" fill="#241708" />
    </svg>
  );
}

function SeatBadge({
  view,
  seat,
  remainingMs,
  variant = "side",
  voice,
}: {
  view: View;
  seat: number;
  remainingMs: (deadline: number) => number;
  variant?: "top" | "side" | "me";
  voice?: VoiceChat;
}) {
  const info = view.seats[seat];
  if (!info) return null;
  const isTurn = view.phase === "playing" && view.turn === seat;
  const count = view.handCounts[seat] ?? 0;
  const timeLeft = isTurn ? Math.max(0, remainingMs(view.turnDeadline)) : 0;
  const pct = Math.min(100, (timeLeft / 60_000) * 100);
  const displayName = info.isMe ? "Você" : info.name;
  const speaking = voice?.speaking.has(seat) ?? false;
  const micOn = voice?.micSeats.has(seat) ?? false;
  // Dupla: quadro na cor da equipe (A verde, B vermelha) pra bater o olho
  // e saber quem é parceiro. A vez continua por cima: brilho, barra do
  // tempo e segundos. Solo/sem pontos: moldura neutra, sem cor de equipe.
  const teamStyle =
    view.mode === "dupla" ? (TEAM_STYLE[teamOf(seat)] ?? TEAM_STYLE[0]) : null;
  return (
    <div
      className={`relative flex items-center gap-1.5 rounded-2xl border-2 pl-1 pr-2 shadow-[0_8px_18px_rgba(30,12,2,.6)] ${
        variant === "top" ? "py-0.5" : "py-1"
      } ${
        isTurn ? "turn-glow" : ""
      } ${variant === "me" ? "w-[104px] shrink-0" : ""}`}
      style={{
        borderColor: isTurn
          ? "#fff3d6"
          : (teamStyle?.main ?? "rgba(232,182,76,.8)"),
        background: teamStyle
          ? `linear-gradient(180deg, ${teamStyle.deep}, rgba(18,12,7,.97))`
          : "linear-gradient(180deg,rgba(43,33,24,.97),rgba(18,12,7,.97))",
        boxShadow: speaking
          ? "0 0 0 2px #35d05a, 0 0 18px 5px rgba(53,208,90,.8)"
          : teamStyle
            ? `0 0 0 1px ${teamStyle.main}, 0 8px 18px rgba(30,12,2,.6)`
            : undefined,
      }}
      title={
        teamStyle ? `${info.name} · ${teamStyle.label}` : info.name
      }
    >
      {micOn && (
        <span
          className={`absolute -left-1.5 z-10 rounded-full border px-1 py-0.5 text-[10px] leading-none shadow ${
            variant === "top" ? "-top-2" : "-bottom-2.5"
          } ${
            speaking
              ? "border-[var(--accent)] bg-[var(--accent)]"
              : "border-[rgba(232,182,76,.8)] bg-[#2b1708]"
          }`}
          aria-label={speaking ? "falando agora" : "microfone ligado"}
        >
          🎤
        </span>
      )}
      {variant === "me" && isTurn && (
        <span className="font-display absolute -left-1.5 -top-2.5 z-10 rounded-full border-2 border-[var(--accent)] bg-black px-1.5 py-0.5 text-[11px] leading-none text-white">
          {Math.ceil(timeLeft / 1000)}
        </span>
      )}
      {info.avatarUrl ? (
        <img
          src={info.avatarUrl}
          alt=""
          width={variant === "me" ? 38 : variant === "top" ? 28 : 34}
          height={variant === "me" ? 38 : variant === "top" ? 28 : 34}
          className="shrink-0 rounded-full border-2 object-cover"
          style={{ borderColor: teamStyle?.main ?? "rgba(232,182,76,.85)" }}
          referrerPolicy="no-referrer"
        />
      ) : (
        <HatAvatar
          seat={seat}
          size={variant === "me" ? 38 : variant === "top" ? 28 : 34}
          ring={teamStyle?.main}
        />
      )}
      <span className="min-w-0">
        <span className="block text-[13px] font-extrabold leading-[1.05] [overflow-wrap:anywhere]">
          {displayName}
        </span>
        {variant === "top" ? (
          // Crachá do parceiro compacto numa faixa só acima da tábua:
          // selo da equipe e contagem lado a lado, pra nunca invadir a
          // madeira e tampar pedra na beira de cima.
          <span className="mt-0.5 flex items-center gap-1.5">
            {teamStyle && <TeamChip team={teamOf(seat)} />}
            <span className="whitespace-nowrap text-[10px] font-bold leading-tight text-[var(--dim)]">
              {info.kind === "bot" ? "robô · " : ""}
              {count} {count === 1 ? "pedra" : "pedras"}
              {view.mode === "solo" ? ` · ${view.scores[seat] ?? 0}` : ""}
            </span>
          </span>
        ) : (
          <>
            {teamStyle && (
              <span className="mt-0.5 block">
                <TeamChip team={teamOf(seat)} />
              </span>
            )}
            <span className="block whitespace-nowrap text-[10px] font-bold leading-tight text-[var(--dim)]">
              {info.kind === "bot" && variant !== "side" ? "robô · " : ""}
              {count} {count === 1 ? "pedra" : "pedras"}
              {view.mode === "solo" ? ` · ${view.scores[seat] ?? 0}` : ""}
            </span>
          </>
        )}
        {isTurn && variant !== "top" && (
          <span className="mt-0.5 block h-1.5 w-full min-w-10 overflow-hidden rounded-full bg-white/15">
            <span
              className="block h-full rounded-full transition-[width] duration-200"
              style={{
                width: `${pct}%`,
                background: timeLeft < 10_000 ? "#ff4444" : "#35d05a",
              }}
            />
          </span>
        )}
      </span>
      {view.cinquenta?.seat === seat && (
        <span className="font-display absolute -top-3 right-1 rotate-[-4deg] whitespace-nowrap rounded-lg bg-[#a31d14] px-1.5 py-0.5 text-[10px] text-[#ffe9bd] shadow">
          CINQUENTA!
        </span>
      )}
      {view.quatro.some((q) => q.seat === seat) && (
        <span
          className={`font-display absolute rotate-[3deg] whitespace-nowrap rounded-lg bg-[var(--brass)] px-1.5 py-0.5 text-[10px] text-[#2b1708] shadow ${
            variant === "top" ? "-top-3 left-1" : "-bottom-3 right-1"
          }`}
        >
          4 CARROÇAS
        </span>
      )}
    </div>
  );
}

// Suporte das pedras viradas de um oponente: fileirinha horizontal
// compacta que mora FORA da tábua (faixa de cima pro parceiro, faixa
// do GASOLINA pros lados, acima do crachá de cada um). Antes os lados
// ficavam verticais sobre a borda da madeira e tampavam a pedra da
// ponta quando o braço chegava na beira (reclamação dele em
// 2026-12-27: "esses lado aí tampando a pedra na beira").
function OpponentRack({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <div
      className="pointer-events-none flex flex-row items-center justify-center rounded-[5px] border border-[rgba(40,18,4,.8)] px-1 py-0.5 shadow-[0_10px_16px_rgba(30,12,2,.55),inset_0_2px_2px_rgba(255,220,170,.45)]"
      style={{ background: "linear-gradient(180deg, #8a5426, #5f3712)" }}
      aria-hidden="true"
    >
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="flex shrink-0 items-center justify-center"
          style={{ marginLeft: i === 0 ? 0 : 1, width: 10, height: 20 }}
        >
          <TileBack length={20} angle={90} />
        </div>
      ))}
    </div>
  );
}

function Game({
  view,
  playerId,
  voice,
  onView,
  onNotice,
  onFail,
  onLeave,
  onRules,
  muted,
  onToggleMute,
  toasts,
  banner,
  showLog,
  setShowLog,
  confirmLeave,
  setConfirmLeave,
  remainingMs,
}: {
  view: View;
  playerId: string;
  voice: VoiceChat;
  onView: (view: View) => void;
  onNotice: (msg: string) => void;
  onFail: (error: unknown) => void;
  onLeave: () => void;
  onRules: () => void;
  muted: boolean;
  onToggleMute: () => void;
  toasts: { id: number; text: string }[];
  banner: string;
  showLog: boolean;
  setShowLog: (v: boolean) => void;
  confirmLeave: boolean;
  setConfirmLeave: (v: boolean) => void;
  remainingMs: (deadline: number) => number;
}) {
  const code = view.code;
  const mySeat = view.mySeat;
  const refSeat = mySeat ?? view.hostSeat;
  const rightSeat = (refSeat + 1) % 4;
  const topSeat = (refSeat + 2) % 4;
  const leftSeat = (refSeat + 3) % 4;
  const myTurn = view.phase === "playing" && mySeat !== null && view.turn === mySeat;

  const [selected, setSelected] = useState<string | null>(null);
  const [shoutArmed, setShoutArmed] = useState(false);
  const [order, setOrder] = useState<string[]>([]);
  const [shake, setShake] = useState(0);
  const [drag, setDrag] = useState<{
    tile: Tile;
    x: number;
    y: number;
    hover: ArmId | "center" | null;
  } | null>(null);
  const dragStart = useRef<{ x: number; y: number; tile: Tile; moved: boolean } | null>(
    null,
  );
  const boardRef = useRef<HTMLDivElement>(null);
  const [boardSize, setBoardSize] = useState<{ w: number; h: number } | null>(null);
  const zoneCenters = useRef<Record<string, { x: number; y: number }>>({});

  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      setBoardSize({ w: el.clientWidth, h: el.clientHeight });
    });
    observer.observe(el);
    setBoardSize({ w: el.clientWidth, h: el.clientHeight });
    return () => observer.disconnect();
  }, [view.phase]);

  useEffect(() => {
    if (!myTurn) {
      setSelected(null);
      setShoutArmed(false);
      setDrag(null);
    }
  }, [myTurn]);

  const layout = useMemo(
    () =>
      view.center && boardSize
        ? layoutBoard(view.center, view.arms, boardSize.w, boardSize.h)
        : null,
    [view.center, view.arms, boardSize],
  );
  const unit = layout ? layout.tileLength / 2 : 36;

  const play = useMutation({
    mutationFn: (args: { tile: Tile; arm: ArmId | "center" }) =>
      api.playTile({
        playerId,
        code,
        tile: args.tile,
        arm: args.arm,
        shout: shoutArmed,
      }),
    onSuccess: ({ view: next }) => {
      setSelected(null);
      setShoutArmed(false);
      setDrag(null);
      onView(next);
    },
    onError: (error) => {
      setDrag(null);
      setShake((s) => s + 1);
      onFail(error);
    },
  });
  const pass = useMutation({
    mutationFn: () => api.passTurn({ playerId, code }),
    onSuccess: ({ view: next }) => onView(next),
    onError: onFail,
  });
  const pick = useMutation({
    mutationFn: (poolId: number) => api.pickTile({ playerId, code, poolId }),
    onSuccess: ({ view: next }) => {
      sounds.pick();
      onView(next);
    },
    onError: onFail,
  });
  const autoPick = useMutation({
    mutationFn: () => api.autoPick({ playerId, code }),
    onSuccess: ({ view: next }) => onView(next),
    onError: onFail,
  });
  const declare = useMutation({
    mutationFn: () => api.declareQuatro({ playerId, code }),
    onSuccess: ({ view: next }) => {
      sounds.shout();
      onView(next);
    },
    onError: onFail,
  });
  const nextHand = useMutation({
    mutationFn: () => api.nextHand({ playerId, code }),
    onSuccess: ({ view: next }) => onView(next),
    onError: onFail,
  });
  const rematch = useMutation({
    mutationFn: () => api.rematch({ playerId, code }),
    onSuccess: ({ view: next }) => onView(next),
    onError: onFail,
  });
  // Trocar de equipe antes da revanche (o servidor só aceita no lobby ou
  // com a partida encerrada, nunca no meio do jogo).
  const chooseTeam = useMutation({
    mutationFn: (team: number) => api.chooseTeam({ playerId, code, team }),
    onSuccess: ({ view: next }, team) => {
      onView(next);
      onNotice(
        team === 0
          ? "Você entrou pra Equipe A, a verde, pra revanche."
          : "Você entrou pra Equipe B, a vermelha, pra revanche.",
      );
    },
    onError: onFail,
  });

  const tryPlay = useCallback(
    (tile: Tile, arm: ArmId | "center") => {
      if (!myTurn || play.isPending) return;
      play.mutate({ tile, arm });
    },
    [myTurn, play],
  );

  const hoverArm = (clientX: number, clientY: number): ArmId | "center" | null => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best: ArmId | "center" | null = null;
    let bestDist = Math.max(46, unit * 1.7);
    const targets: (ArmId | "center")[] = view.center
      ? ["N", "E", "S", "W"]
      : ["center"];
    for (const target of targets) {
      const center = zoneCenters.current[target];
      if (!center) continue;
      const dist = Math.hypot(x - center.x, y - center.y);
      if (dist < bestDist) {
        bestDist = dist;
        best = target;
      }
    }
    return best;
  };

  const onTilePointerDown = (tile: Tile) => (e: ReactPointerEvent) => {
    if (!myTurn) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    dragStart.current = { x: e.clientX, y: e.clientY, tile, moved: false };
  };
  const onTilePointerMove = (e: ReactPointerEvent) => {
    const start = dragStart.current;
    if (!start || !myTurn) return;
    if (!start.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 12)
      return;
    start.moved = true;
    setDrag({
      tile: start.tile,
      x: e.clientX,
      y: e.clientY,
      hover: hoverArm(e.clientX, e.clientY),
    });
  };
  const onTilePointerUp = (e: ReactPointerEvent) => {
    const start = dragStart.current;
    dragStart.current = null;
    if (!start || !myTurn) {
      setDrag(null);
      return;
    }
    if (start.moved) {
      const target = hoverArm(e.clientX, e.clientY);
      setDrag(null);
      if (target) tryPlay(start.tile, target);
      return;
    }
    const key = tileKey(start.tile);
    setSelected((prev) => (prev === key ? null : key));
  };

  const sortedHand = useMemo(() => {
    const hand = [...view.myHand];
    if (order.length === 0) return hand;
    return hand.sort((a, b) => {
      const ia = order.indexOf(tileKey(a));
      const ib = order.indexOf(tileKey(b));
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
  }, [view.myHand, order]);

  const sortHand = () => {
    const sorted = [...view.myHand].sort((a, b) => {
      const da = a[0] === a[1] ? 0 : 1;
      const db = b[0] === b[1] ? 0 : 1;
      if (da !== db) return da - db;
      return b[0] + b[1] - (a[0] + a[1]);
    });
    setOrder(sorted.map(tileKey));
  };

  const timeLeftSec = Math.max(0, Math.ceil(remainingMs(view.turnDeadline) / 1000));
  const selectedTile = sortedHand.find((t) => tileKey(t) === selected) ?? null;

  // Destino verde = onde a pedra escolhida realmente cai: mesma conta
  // de layout da próxima jogada, encostada na ponta aberta (ou no lado
  // livre da carroça do meio), na orientação final e no tamanho final.
  const ghostTile = drag?.tile ?? selectedTile;
  const ghosts = useMemo<Partial<Record<ArmId, Ghost>>>(() => {
    if (!ghostTile || !view.center || !boardSize || !myTurn) return {};
    const out: Partial<Record<ArmId, Ghost>> = {};
    for (const arm of ["N", "E", "S", "W"] as ArmId[]) {
      const ghost = ghostPlacement(
        view.center,
        view.arms,
        boardSize.w,
        boardSize.h,
        arm,
        ghostTile,
      );
      if (ghost) out[arm] = ghost;
    }
    return out;
  }, [ghostTile, view.center, view.arms, boardSize, myTurn]);

  {
    const centers: Record<string, { x: number; y: number }> = boardSize
      ? { center: { x: boardSize.w / 2, y: boardSize.h / 2 } }
      : {};
    for (const arm of ["N", "E", "S", "W"] as ArmId[]) {
      const ghost = ghosts[arm];
      if (ghost) centers[arm] = { x: ghost.x, y: ghost.y };
      else if (layout && ghostTile && view.center) {
        // Sem fantasma (não coube encostado), o alvo de arrastar só
        // existe se a pedra realmente encaixa naquela ponta.
        const armTiles = view.arms[arm];
        const endValue = armTiles.length
          ? armTiles[armTiles.length - 1].b
          : view.center[0];
        if (ghostTile[0] === endValue || ghostTile[1] === endValue)
          centers[arm] = layout.ends[arm];
      }
    }
    zoneCenters.current = centers;
  }
  const turnName = view.seats[view.turn]?.name ?? "";
  const isHost = mySeat !== null && mySeat === view.hostSeat;

  return (
    <OneScreen className="mx-auto w-full max-w-[560px] px-0.5">
      {/* Placar: só Time A × Time B (ou solo), até a meta */}
      <header className="flex items-center gap-1.5 pb-0.5 pt-1">
        {view.mode === "solo" ? (
          <div className="flex flex-1 items-center justify-center gap-2 rounded-2xl border-[1.5px] border-[rgba(232,182,76,.65)] bg-[#2b1708]/92 px-3 py-1.5">
            <span className="font-display text-sm text-[var(--brass)]">
              SOLO · até {view.target}
            </span>
            <span className="text-xs font-bold text-[var(--dim)]">
              Mão {view.handNumber}
              {view.stake
                ? ` · mesa de ${view.stake} fichas · pote ${view.stake * 4}`
                : ` · Sala ${code}`}
            </span>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-stretch overflow-hidden rounded-2xl border-[1.5px] border-[rgba(232,182,76,.65)] bg-[#2b1708]/92">
            <div
              className="flex flex-1 items-center justify-center gap-1 py-1"
              style={
                view.mode === "dupla"
                  ? { background: TEAM_STYLE[0].soft }
                  : undefined
              }
            >
              <span
                className="font-display whitespace-nowrap text-[11px]"
                style={{
                  color:
                    view.mode === "dupla"
                      ? TEAM_STYLE[0].main
                      : "var(--brass)",
                }}
              >
                TIME A
              </span>
              <span className="font-display text-[22px] leading-none">
                {view.scores[0] ?? 0}
              </span>
            </div>
            <div className="flex shrink-0 flex-col items-center justify-center px-0.5 text-center">
              <span className="whitespace-nowrap text-[10px] font-extrabold leading-tight text-[var(--dim)]">
                {view.mode === "sem" ? "MÃOS" : `ATÉ ${view.target}`}
              </span>
              <span className="whitespace-nowrap text-[10px] font-extrabold leading-tight text-[var(--dim)]">
                Mão {view.handNumber}
                {view.stake ? (
                  <span className="text-[var(--brass)]">
                    {" "}
                    · pote {view.stake * 4}
                  </span>
                ) : null}
              </span>
            </div>
            <div
              className="flex flex-1 items-center justify-center gap-1 py-1"
              style={
                view.mode === "dupla"
                  ? { background: TEAM_STYLE[1].soft }
                  : undefined
              }
            >
              <span
                className="font-display whitespace-nowrap text-[11px]"
                style={{
                  color:
                    view.mode === "dupla"
                      ? TEAM_STYLE[1].main
                      : "var(--brass)",
                }}
              >
                TIME B
              </span>
              <span className="font-display text-[22px] leading-none">
                {view.scores[1] ?? 0}
              </span>
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={onToggleMute}
          aria-label={muted ? "Ligar som" : "Desligar som"}
          className="rounded-2xl border-[1.5px] border-[rgba(232,182,76,.65)] bg-[#2b1708]/92 px-2.5 py-1.5 text-base"
        >
          {muted ? "🔇" : "🔊"}
        </button>
        <button
          type="button"
          onClick={() => setShowLog(!showLog)}
          aria-label="Ver o que aconteceu na mesa"
          className="rounded-2xl border-[1.5px] border-[rgba(232,182,76,.65)] bg-[#2b1708]/92 px-2.5 py-1.5 text-base"
        >
          📜
        </button>
        <button
          type="button"
          onClick={onRules}
          aria-label="Regras da mesa"
          className="rounded-2xl border-[1.5px] border-[rgba(232,182,76,.65)] bg-[#2b1708]/92 px-2.5 py-1.5 text-base font-extrabold"
        >
          ?
        </button>
      </header>

      <OneScreen.Fill>
        {/* Cena do jogo antigo aprovado: tábua alta quase quadrada sobre o
            tambor vermelho, parceiro no topo, GASOLINA grande embaixo e
            os lados nos cantos de baixo com a mensagem da vez no meio. */}
        <div className="relative h-full">
          <div
            className="absolute inset-0 overflow-hidden border-2 border-[rgba(60,14,6,.65)]"
            style={{
              borderRadius: "46% 46% 42% 42% / 64px 64px 110px 110px",
              backgroundImage: `linear-gradient(90deg, rgba(40,8,2,.55), rgba(40,8,2,.08) 18%, rgba(255,190,130,.14) 42%, rgba(40,8,2,.10) 68%, rgba(40,8,2,.58)), url(${barrelImg})`,
              backgroundSize: "cover",
              backgroundPosition: "center",
              boxShadow:
                "inset 0 16px 24px rgba(255,180,120,.28), inset 0 -36px 56px rgba(0,0,0,.52), inset 44px 0 64px rgba(0,0,0,.38), inset -44px 0 64px rgba(0,0,0,.42), 0 26px 52px rgba(0,0,0,.5)",
            }}
            aria-hidden="true"
          >
            <div
              className="absolute inset-x-[2.5%] top-[4px] h-[54px] rounded-[50%]"
              style={{
                background:
                  "radial-gradient(70% 90% at 50% 40%, rgba(214,84,48,.9), rgba(120,30,14,.95) 78%)",
                boxShadow:
                  "inset 0 0 0 4px rgba(60,14,6,.5), inset 0 8px 18px rgba(255,190,130,.3), inset 0 -12px 20px rgba(0,0,0,.5)",
              }}
            />
          </div>

          {/* Parceiro no topo: crachá compacto e suporte dele na faixa
              acima da tábua (a tábua começa em pt-[44px]), sem invadir
              a madeira. Os suportes dos lados moram na faixa do
              GASOLINA, abaixo da tábua — nada tampa pedra na beira. */}
          <div className="absolute right-1 top-0 z-30">
            <SeatBadge view={view} seat={topSeat} remainingMs={remainingMs} variant="top" voice={voice} />
          </div>
          <div className="absolute left-[24%] top-[8px] z-20 -translate-x-1/2">
            <OpponentRack count={view.handCounts[topSeat] ?? 0} />
          </div>

          <div className="relative z-10 flex h-full flex-col px-[7px] pt-[44px]">
            <div
              ref={boardRef}
              className="relative min-h-0 w-full flex-1 overflow-hidden rounded-[10px] border-[3px] border-[#4c2c10] shadow-[inset_0_0_0_2px_rgba(255,220,170,.12),inset_0_0_34px_rgba(43,20,2,.38),0_18px_34px_rgba(20,8,0,.55)]"
              style={{
                backgroundImage: `radial-gradient(circle at 15px 15px, #d8d2c4 0 3px, #6e675a 4px 6px, transparent 7px), radial-gradient(circle at calc(100% - 15px) 15px, #d8d2c4 0 3px, #6e675a 4px 6px, transparent 7px), radial-gradient(circle at 15px calc(100% - 15px), #d8d2c4 0 3px, #6e675a 4px 6px, transparent 7px), radial-gradient(circle at calc(100% - 15px) calc(100% - 15px), #d8d2c4 0 3px, #6e675a 4px 6px, transparent 7px), linear-gradient(180deg, rgba(110,64,28,.62), rgba(92,52,22,.70)), url(${woodImg})`,
                backgroundSize: "auto, auto, auto, auto, cover, cover",
                backgroundPosition: "center",
              }}
            >
              {view.phase === "picking" ? (
                <PickingBoard
                  view={view}
                  mySeat={mySeat}
                  onPick={(id) => pick.mutate(id)}
                  picking={pick.isPending}
                  secondsLeft={Math.max(
                    0,
                    Math.ceil(remainingMs(view.pickDeadline) / 1000),
                  )}
                />
              ) : layout && boardSize ? (
                <>
                  {layout.tiles.map((tile) => {
                    const isLast =
                      view.lastMove !== null &&
                      view.lastMove.arm === tile.arm &&
                      tile.arm !== "center" &&
                      tile.index === (view.arms[tile.arm as ArmId]?.length ?? 0) - 1 &&
                      view.lastMove.tile[0] === tile.a &&
                      view.lastMove.tile[1] === tile.b;
                    return (
                      <div
                        key={`${tile.arm}-${tile.index}-${tile.a}-${tile.b}`}
                        className={`absolute ${
                          layout.snap
                            ? ""
                            : "transition-[left,top] duration-300 ease-out"
                        } ${isLast && !layout.snap ? "tile-in" : ""}`}
                        style={{
                          left: tile.x,
                          top: tile.y,
                          transform: "translate(-50%, -50%)",
                        }}
                      >
                        <TileView
                          a={tile.a}
                          b={tile.b}
                          length={layout.tileLength}
                          angle={tile.angle}
                        />
                      </div>
                    );
                  })}
                  {myTurn &&
                    (selectedTile || drag) &&
                    (view.center
                      ? (["N", "E", "S", "W"] as ArmId[]).map((arm) => {
                          const ghost = ghosts[arm];
                          if (!ghost) {
                            // A pedra encaixa mas o fantasma não coube
                            // encostado sem embolar: alvo discreto na
                            // ponta, sem desenhar pedra em lugar errado.
                            if (!selectedTile || !view.center || !layout)
                              return null;
                            const armTiles = view.arms[arm];
                            const endValue = armTiles.length
                              ? armTiles[armTiles.length - 1].b
                              : view.center[0];
                            if (
                              selectedTile[0] !== endValue &&
                              selectedTile[1] !== endValue
                            )
                              return null;
                            return (
                              <button
                                key={arm}
                                type="button"
                                aria-label={`Jogar na ${ARM_LABEL[arm]}`}
                                onClick={() => tryPlay(selectedTile, arm)}
                                className="absolute z-10 flex items-center justify-center rounded-full border-2 border-dashed border-[#39ff6e]/90 bg-[#35d05a]/20"
                                style={{
                                  left: layout.ends[arm].x,
                                  top: layout.ends[arm].y,
                                  width: 44,
                                  height: 44,
                                  transform: "translate(-50%, -50%)",
                                }}
                              />
                            );
                          }
                          const active = drag?.hover === arm;
                          return (
                            <button
                              key={arm}
                              type="button"
                              aria-label={`Jogar na ${ARM_LABEL[arm]}`}
                              onClick={() => {
                                if (selectedTile) tryPlay(selectedTile, arm);
                                else onNotice("Escolhe uma pedra da sua mão primeiro.");
                              }}
                              className={`absolute z-10 flex items-center justify-center rounded-[7px] border-2 border-dashed ${
                                active
                                  ? "border-white bg-[#35d05a]/55"
                                  : "border-[#39ff6e]/90 bg-[#35d05a]/20"
                              }`}
                              style={{
                                left: ghost.x,
                                top: ghost.y,
                                width: ghost.w,
                                height: ghost.h,
                                transform: "translate(-50%, -50%)",
                              }}
                            >
                              <span className="opacity-55" aria-hidden="true">
                                <TileView
                                  a={ghost.a}
                                  b={ghost.b}
                                  length={ghost.length}
                                  angle={ghost.angle}
                                />
                              </span>
                            </button>
                          );
                        })
                      : (() => {
                          const center = zoneCenters.current.center;
                          if (!center) return null;
                          return (
                            <button
                              type="button"
                              aria-label="Sair de carroça no meio da mesa"
                              onClick={() => {
                                if (selectedTile) tryPlay(selectedTile, "center");
                                else onNotice("Escolhe a carroça da saída.");
                              }}
                              className={`absolute z-10 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[7px] border-2 border-dashed ${
                                drag?.hover === "center"
                                  ? "border-white bg-[#35d05a]/55"
                                  : "border-[#39ff6e]/85 bg-black/20"
                              }`}
                              style={{
                                left: center.x,
                                top: center.y,
                                width: unit * 2.1,
                                height: unit * 1.05,
                              }}
                            >
                              <span className="font-display text-[11px] text-white drop-shadow">
                                SAÍDA
                              </span>
                            </button>
                          );
                        })())}
                </>
              ) : (
                <div className="relative flex h-full items-center justify-center px-6 text-center">
                  <p className="font-display absolute top-[16%] text-lg text-[#fff3d6] drop-shadow">
                    {view.phase === "playing"
                      ? myTurn
                        ? "Sua saída: joga a carroça no meio!"
                        : `${turnName} sai de carroça no meio…`
                      : "Preparando a mesa…"}
                  </p>
                  {myTurn && view.phase === "playing" && (selectedTile || drag) && (
                    <button
                      type="button"
                      aria-label="Sair de carroça no meio da mesa"
                      onClick={() => {
                        if (selectedTile) tryPlay(selectedTile, "center");
                        else onNotice("Escolhe a carroça da saída.");
                      }}
                      className={`absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[7px] border-2 border-dashed ${
                        drag?.hover === "center"
                          ? "border-white bg-[#35d05a]/55"
                          : "border-[#39ff6e]/85 bg-black/20"
                      }`}
                      style={{ width: 108, height: 54 }}
                    >
                      {ghostTile && (
                        <span className="absolute opacity-50" aria-hidden="true">
                          <TileView a={ghostTile[0]} b={ghostTile[1]} length={104} />
                        </span>
                      )}
                      <span className="font-display relative text-sm text-white drop-shadow">
                        SAÍDA
                      </span>
                    </button>
                  )}
                </div>
              )}

              {(view.phase === "handEnd" || view.phase === "matchEnd") && (
                <HandEndOverlay
                  view={view}
                  isHost={isHost}
                  seated={mySeat !== null}
                  autoSeconds={Math.max(
                    0,
                    Math.ceil(remainingMs(view.autoNextAt) / 1000),
                  )}
                  onNextHand={() => nextHand.mutate()}
                  onRematch={() => rematch.mutate()}
                  onChooseTeam={(team) => chooseTeam.mutate(team)}
                  choosingTeam={chooseTeam.isPending}
                  onLeave={onLeave}
                  busy={nextHand.isPending || rematch.isPending}
                />
              )}

              {showLog && (
                <div className="absolute inset-x-2 bottom-2 top-2 z-40 overflow-y-auto rounded-3xl border border-[var(--border)] bg-[#1d0f04]/97 p-4 shadow-2xl">
                  <div className="mb-2 flex items-center justify-between">
                    <h2 className="font-display text-[var(--brass)]">Na mesa</h2>
                    <button
                      type="button"
                      onClick={() => setShowLog(false)}
                      aria-label="Fechar histórico"
                      className="rounded-full bg-white/10 px-3 py-1 font-bold"
                    >
                      ×
                    </button>
                  </div>
                  <ul className="space-y-1.5 text-sm font-semibold">
                    {[...view.events].reverse().map((event) => (
                      <li key={event.id} className="border-b border-white/8 pb-1.5">
                        {event.text}
                      </li>
                    ))}
                    {view.events.length === 0 && <li>Nada ainda. Embaralha aí!</li>}
                  </ul>
                </div>
              )}
            </div>

            {/* Faixa do GASOLINA com os suportes dos lados nas pontas,
                acima do crachá de cada um e abaixo da tábua: o braço
                pode chegar na beira e dobrar no canto sem nada por cima. */}
            <div className="relative flex h-8 shrink-0 items-center justify-center">
              <div className="absolute left-0.5 top-1/2 z-20 -translate-y-1/2">
                <OpponentRack count={view.handCounts[rightSeat] ?? 0} />
              </div>
              <span
                className="font-display text-[clamp(24px,7.5vw,34px)] leading-none tracking-[0.16em] text-[rgba(246,231,205,.95)]"
                style={{
                  transform: "scaleY(1.08)",
                  textShadow: "0 2px 0 rgba(90,25,10,.65), 0 3px 10px rgba(0,0,0,.35)",
                }}
                aria-hidden="true"
              >
                GASOLINA
              </span>
              <div className="absolute right-0.5 top-1/2 z-20 -translate-y-1/2">
                <OpponentRack count={view.handCounts[leftSeat] ?? 0} />
              </div>
            </div>

            {/* Lados nos cantos de baixo, mensagem da vez no meio */}
            <div className="flex shrink-0 items-center justify-between gap-1.5 pb-1">
              <SeatBadge view={view} seat={rightSeat} remainingMs={remainingMs} voice={voice} />
              <p
                className={`min-w-0 flex-1 rounded-[26px] border px-2 py-1.5 text-center text-[13px] font-extrabold leading-tight shadow-[0_8px_18px_rgba(30,12,2,.55)] ${
                  myTurn
                    ? "border-[rgba(232,182,76,.8)] bg-[#2b1708]/95 text-[#fff3d6]"
                    : "border-[rgba(232,182,76,.45)] bg-[#2b1708]/88 text-[var(--dim)]"
                }`}
                role="status"
              >
                {view.phase === "picking"
                  ? "Escolhe suas 7 pedras!"
                  : view.phase === "playing"
                    ? myTurn
                      ? selectedTile
                        ? "Agora toca na ponta!"
                        : "Sua vez, pai! Escolhe uma pedra."
                      : `Vez de ${turnName} · ${timeLeftSec}s`
                    : "Mão encerrada"}
              </p>
              <SeatBadge view={view} seat={leftSeat} remainingMs={remainingMs} voice={voice} />
            </div>
          </div>

          {/* Avisos e grito sobre a faixa dos crachás, nunca sobre a
              tábua: mensagem não tampa pedra na beira. A pilha é
              cortada na altura da faixa (GASOLINA + crachás). */}
          <div className="pointer-events-none absolute inset-x-0 bottom-1 z-30 flex max-h-[86px] flex-col items-center justify-end gap-1.5 overflow-hidden px-2">
            {toasts.map((toast) => (
              <p
                key={toast.id}
                className="toast-in w-[min(88%,380px)] rounded-2xl bg-black/78 px-3.5 py-2 text-center text-[13px] font-bold leading-snug text-[#fff3d6] shadow-xl"
              >
                {toast.text}
              </p>
            ))}
          </div>
          {banner && (
            <div className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center px-2">
              <p className="shout-pop font-display rounded-3xl bg-[#a31d14] px-4 py-3 text-center text-3xl text-[#ffe9bd] shadow-2xl">
                {banner}
              </p>
            </div>
          )}
        </div>
      </OneScreen.Fill>

      {/* Minha parte: botões e, embaixo, Você + suporte da mão */}
      <div className="pb-safe">
        {mySeat === null ? (
          <div className="flex items-center justify-between gap-2 py-2">
            <p className="text-sm font-bold text-[var(--dim)]">
              Mesa cheia — você está assistindo. Sala {code}
            </p>
            <button
              type="button"
              onClick={onLeave}
              className="rounded-2xl bg-white/10 px-3 py-2 text-sm font-bold"
            >
              Sair
            </button>
          </div>
        ) : view.phase === "picking" ? (
          <div className="flex flex-wrap items-center justify-between gap-2 py-2">
            <p className="text-sm font-extrabold" role="status">
              {view.myHand.length >= 7
                ? "Suas 7 estão na mão. Esperando a mesa…"
                : `Escolhe suas pedras: ${view.myHand.length}/7`}
            </p>
            <VoiceControls voice={voice} />
            {view.myHand.length < 7 && (
              <button
                type="button"
                disabled={autoPick.isPending}
                onClick={() => autoPick.mutate()}
                className="font-display shrink-0 rounded-2xl bg-[var(--brass)] px-4 py-2 text-sm text-[#2b1708]"
              >
                Pegar automático
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
            {view.canDeclareQuatro && (
              <button
                type="button"
                disabled={declare.isPending}
                onClick={() => declare.mutate()}
                className="font-display rounded-2xl bg-[var(--brass)] whitespace-nowrap px-2.5 py-1.5 text-[12px] text-[#2b1708] shadow-[0_4px_0_rgba(0,0,0,.4)]"
              >
                Gritar 4 carroças · 40
              </button>
            )}
            {myTurn && view.mode !== "sem" && view.myHand.length > 1 && view.center && (
              <button
                type="button"
                aria-pressed={shoutArmed}
                onClick={() => {
                  setShoutArmed((s) => !s);
                  if (!shoutArmed) onNotice("Cinquenta armado: joga a pedra que tranca os três!");
                }}
                className={`font-display rounded-2xl whitespace-nowrap px-2.5 py-1.5 text-[12px] shadow-[0_4px_0_rgba(0,0,0,.4)] ${
                  shoutArmed
                    ? "bg-[#a31d14] text-[#ffe9bd]"
                    : "bg-white/12 text-[var(--text)]"
                }`}
              >
                {shoutArmed ? "CINQUENTA armado!" : "Gritar CINQUENTA"}
              </button>
            )}
            {myTurn && view.center && (
              <button
                type="button"
                disabled={pass.isPending}
                onClick={() => pass.mutate()}
                className="font-display rounded-2xl bg-white/12 whitespace-nowrap px-2.5 py-1.5 text-[12px]"
              >
                Passar
              </button>
            )}
            <button
              type="button"
              onClick={sortHand}
              className="rounded-2xl bg-white/10 whitespace-nowrap px-2.5 py-1.5 text-[12px] font-bold"
            >
              Ordenar
            </button>
            {myTurn && !view.center && (
              <p className="text-[13px] font-extrabold text-[var(--brass)]" role="status">
                {view.mustOpenWith
                  ? `Você tem a ${view.mustOpenWith[0]}/${view.mustOpenWith[1]} — sai no meio!`
                  : "Você ganhou a mão: sai de carroça no meio!"}
              </p>
            )}
            <span className="flex-1" />
            <VoiceControls voice={voice} />
            {confirmLeave ? (
              <>
                <button
                  type="button"
                  onClick={onLeave}
                  className="rounded-2xl bg-[#a31d14] whitespace-nowrap px-2.5 py-1.5 text-[12px] font-extrabold text-white"
                >
                  Sair mesmo
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmLeave(false)}
                  className="rounded-2xl bg-white/10 whitespace-nowrap px-2.5 py-1.5 text-[12px] font-bold"
                >
                  Ficar
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmLeave(true)}
                aria-label="Sair da mesa"
                className="rounded-2xl bg-white/10 whitespace-nowrap px-2.5 py-1.5 text-[12px] font-bold"
              >
                Sair
              </button>
            )}
          </div>
        )}

        {mySeat !== null && (
          <div className="flex items-end gap-1.5 pt-1.5">
            <div className="pb-1">
              <SeatBadge view={view} seat={refSeat} remainingMs={remainingMs} variant="me" voice={voice} />
            </div>
            <div
              key={shake}
              className={`relative min-w-0 flex-1 rounded-lg border-2 border-[rgba(40,18,4,.85)] px-1.5 pb-3 pt-2.5 shadow-[0_16px_28px_rgba(30,12,2,.65),inset_0_2px_2px_rgba(255,220,170,.55)] ${
                shake > 0 ? "shake-x" : ""
              }`}
              style={{
                background:
                  "linear-gradient(180deg, #9c6228, #6f4215 78%, #5a3410)",
              }}
            >
              <div className="flex min-h-[72px] items-end justify-center gap-[3px]">
                {sortedHand.map((tile) => {
                  const key = tileKey(tile);
                  const isSelected = selected === key;
                  const isDragging = drag?.tile === tile;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-label={`Pedra ${tile[0]} por ${tile[1]}${isSelected ? ", escolhida" : ""}`}
                      aria-pressed={isSelected}
                      disabled={!myTurn}
                      onPointerDown={onTilePointerDown(tile)}
                      onPointerMove={onTilePointerMove}
                      onPointerUp={onTilePointerUp}
                      onPointerCancel={() => {
                        dragStart.current = null;
                        setDrag(null);
                      }}
                      className="touch-none shrink-0 rounded-xl outline-none transition-transform duration-150 disabled:cursor-default"
                      style={{
                        transform: isSelected
                          ? "translateY(-16px) scale(1.05)"
                          : "translateY(0)",
                        opacity: isDragging ? 0.35 : 1,
                        filter: isSelected
                          ? "drop-shadow(0 0 10px rgba(255,215,94,.85))"
                          : undefined,
                      }}
                    >
                      <span className="flex h-[72px] w-[37px] items-center justify-center">
                        <TileView a={tile[0]} b={tile[1]} length={70} angle={90} />
                      </span>
                    </button>
                  );
                })}
                {sortedHand.length === 0 && view.phase === "playing" && (
                  <p className="pb-7 font-bold text-[#ffe9bd]">Mão vazia — bateu!</p>
                )}
              </div>
              <div
                className="pointer-events-none absolute inset-x-1.5 bottom-1 h-3 rounded"
                style={{
                  background: "linear-gradient(180deg, #b57a36, #7c4c18)",
                  boxShadow:
                    "inset 0 1px 1px rgba(255,230,180,.7), 0 2px 4px rgba(30,12,2,.5)",
                }}
                aria-hidden="true"
              />
            </div>
          </div>
        )}
      </div>

      {drag && (
        <div
          className="pointer-events-none fixed z-50"
          style={{
            left: drag.x,
            top: drag.y,
            transform: "translate(-50%, -50%) rotate(-4deg) scale(1.08)",
            filter: "drop-shadow(0 14px 18px rgba(0,0,0,.55))",
          }}
          aria-hidden="true"
        >
          <TileView a={drag.tile[0]} b={drag.tile[1]} length={92} />
        </div>
      )}
    </OneScreen>
  );
}

function PickingBoard({
  view,
  mySeat,
  onPick,
  picking,
  secondsLeft,
}: {
  view: View;
  mySeat: number | null;
  onPick: (poolId: number) => void;
  picking: boolean;
  secondsLeft: number;
}) {
  const mine = mySeat !== null ? (view.handCounts[mySeat] ?? 0) : 7;
  return (
    <div className="flex h-full flex-col items-center justify-center px-2 py-3">
      <p className="font-display text-center text-base text-[#fff3d6] drop-shadow" role="status">
        Embaralhou! Cada um escolhe 7
      </p>
      <p className="mb-2 text-xs font-bold text-[#ffe9bd]/90">
        {mine >= 7 ? "Esperando os outros pegarem…" : `Toca nas pedras viradas · ${secondsLeft}s`}
      </p>
      <div className="grid grid-cols-7 gap-1">
        {view.poolIds.map((id) => (
          <button
            key={id}
            type="button"
            aria-label="Pegar uma pedra virada"
            disabled={picking || mine >= 7 || mySeat === null}
            onClick={() => onPick(id)}
            className="flex h-[54px] w-[32px] items-center justify-center rounded-lg transition active:scale-90 disabled:opacity-70"
          >
            <TileBack length={50} angle={90} />
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs font-bold text-[#ffe9bd]">
        {view.seats.map((seat, i) => (
          <span
            key={i}
            style={
              view.mode === "dupla"
                ? { color: (TEAM_STYLE[teamOf(i)] ?? TEAM_STYLE[0]).main }
                : undefined
            }
          >
            {seat.name}
            {view.mode === "dupla"
              ? ` (${(TEAM_STYLE[teamOf(i)] ?? TEAM_STYLE[0]).label})`
              : ""}
            : {view.handCounts[i] ?? 0}/7
          </span>
        ))}
      </div>
    </div>
  );
}

function HandEndOverlay({
  view,
  isHost,
  seated,
  autoSeconds,
  onNextHand,
  onRematch,
  onChooseTeam,
  choosingTeam,
  onLeave,
  busy,
}: {
  view: View;
  isHost: boolean;
  seated: boolean;
  autoSeconds: number;
  onNextHand: () => void;
  onRematch: () => void;
  onChooseTeam: (team: number) => void;
  choosingTeam: boolean;
  onLeave: () => void;
  busy: boolean;
}) {
  const result = view.handResult;
  const matchEnd = view.phase === "matchEnd";
  const winnerLabel = matchEnd
    ? view.mode === "solo"
      ? `${view.seats[view.matchWinner ?? 0]?.name ?? "Alguém"} levou a partida!`
      : `${view.matchWinner === 0 ? "Time A" : "Time B"} levou a partida!`
    : (result?.text ?? "Mão encerrada");
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/55 p-3">
      <div className="toast-in max-h-full w-full max-w-[420px] overflow-y-auto rounded-3xl border border-[var(--brass)]/60 bg-[#2b1708]/97 p-4 shadow-2xl">
        <h2 className="font-display text-center text-xl leading-tight text-[var(--brass)]">
          {winnerLabel}
        </h2>
        {result && (
          <>
            <p className="mt-1 text-center text-sm font-bold text-[var(--dim)]">
              {matchEnd ? result.text : `Mão ${view.handNumber} encerrada`}
              {view.mode !== "sem" && result.points > 0
                ? ` · +${result.points} pontos`
                : ""}
            </p>
            <div className="mt-3 space-y-2">
              {view.seats.map((seat, i) => (
                <div
                  key={i}
                  className="flex items-center gap-2 rounded-2xl bg-white/6 px-3 py-2"
                  style={
                    view.mode === "dupla"
                      ? {
                          borderLeft: `5px solid ${(TEAM_STYLE[teamOf(i)] ?? TEAM_STYLE[0]).main}`,
                          background: (TEAM_STYLE[teamOf(i)] ?? TEAM_STYLE[0]).soft,
                        }
                      : undefined
                  }
                >
                  <span className="w-24 shrink-0">
                    <span className="block truncate text-sm font-extrabold">
                      {seat.name}
                    </span>
                    {view.mode === "dupla" && <TeamChip team={teamOf(i)} />}
                  </span>
                  <span className="flex flex-1 flex-wrap gap-1">
                    {(result.remaining[i] ?? []).map((tile, j) => (
                      <TileView key={j} a={tile[0]} b={tile[1]} length={40} />
                    ))}
                    {(result.remaining[i] ?? []).length === 0 && (
                      <span className="text-xs font-bold text-[var(--accent)]">
                        bateu — mão limpa
                      </span>
                    )}
                  </span>
                  <span className="font-display shrink-0 text-sm text-[var(--brass)]">
                    {result.handSums[i] ?? 0}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
        <p className="font-display mt-3 text-center text-lg">
          {view.mode === "solo" ? (
            view.seats
              .map((seat, i) => `${seat.name} ${view.scores[i] ?? 0}`)
              .join(" · ")
          ) : view.mode === "dupla" ? (
            <>
              <span style={{ color: TEAM_STYLE[0].main }}>
                Time A {view.scores[0] ?? 0}
              </span>
              {" × "}
              <span style={{ color: TEAM_STYLE[1].main }}>
                {view.scores[1] ?? 0} Time B
              </span>
            </>
          ) : (
            `Time A ${view.scores[0] ?? 0} × ${view.scores[1] ?? 0} Time B`
          )}
        </p>
        {matchEnd && view.stake && (
          <p className="font-display mt-2 rounded-2xl bg-[#4a3208] px-3 py-2.5 text-center text-[15px] leading-snug text-[var(--brass)]">
            {view.mode === "solo"
              ? view.mySeat !== null && view.mySeat === view.matchWinner
                ? `Você levou o pote de ${view.stake * 4} fichas!`
                : `${view.seats[view.matchWinner ?? 0]?.name ?? "O vencedor"} levou o pote de ${view.stake * 4} fichas.`
              : view.mySeat !== null && view.mySeat % 2 === view.matchWinner
                ? `Você e seu parceiro dividiram as fichas dos adversários: ${view.stake * 2} fichas pra cada um!`
                : `Cada vencedor levou ${view.stake * 2} fichas — a entrada de volta mais metade das fichas dos adversários.`}
          </p>
        )}
        {matchEnd && view.mode === "dupla" && seated && (
          <div className="mt-4">
            <p className="text-center text-sm font-bold text-[var(--dim)]">
              Equipes da revanche — toca pra trocar de equipe:
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {[0, 1].map((team) => {
                const style = TEAM_STYLE[team] ?? TEAM_STYLE[0];
                const idxs = [team, team + 2];
                const names = idxs
                  .map((i) => view.seats[i])
                  .filter((s) => s && s.kind !== "empty")
                  .map((s) => (s?.isMe ? `${s.name} (você)` : s?.name))
                  .join(" + ");
                const humans = idxs.filter(
                  (i) => view.seats[i]?.kind === "human",
                ).length;
                const mine =
                  view.mySeat !== null && teamOf(view.mySeat) === team;
                const full = humans >= 2;
                const canChoose = !mine && !full && !choosingTeam && !busy;
                return (
                  <button
                    key={team}
                    type="button"
                    disabled={!canChoose}
                    onClick={() => onChooseTeam(team)}
                    aria-label={
                      mine
                        ? `Você já está na ${style.label}`
                        : full
                          ? `${style.label} cheia`
                          : `Trocar pra ${style.label} na revanche`
                    }
                    className="rounded-2xl border-2 px-2 py-2.5 text-center transition active:scale-[.98] disabled:opacity-80"
                    style={{
                      borderColor: style.main,
                      background: style.soft,
                      boxShadow: mine
                        ? `0 0 0 2px ${style.main}`
                        : undefined,
                    }}
                  >
                    <span
                      className="font-display block text-[13px]"
                      style={{ color: style.main }}
                    >
                      {style.label}
                      {mine ? " ✓" : full ? " · cheia" : ""}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] font-bold text-[var(--dim)]">
                      {names || "Vaga aberta"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className="mt-4 flex gap-2">
          {matchEnd ? (
            view.stake ? (
              seated && !view.iPaidRematch ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onRematch}
                  className="font-display flex-1 rounded-2xl bg-[var(--accent)] px-2 py-3.5 text-[15px] leading-tight text-[var(--on-accent)] disabled:opacity-60"
                >
                  Revanche · minha entrada {view.stake} fichas
                  {view.rematchNeeded > 1
                    ? ` (${view.rematchPaid}/${view.rematchNeeded} confirmaram)`
                    : ""}
                </button>
              ) : (
                <p className="flex-1 py-2 text-center text-sm font-bold text-[var(--dim)]" role="status">
                  {view.iPaidRematch
                    ? `Você confirmou a revanche (${view.rematchPaid}/${view.rematchNeeded}). Esperando os outros confirmarem a entrada deles…`
                    : "Esperando os jogadores confirmarem a revanche…"}
                </p>
              )
            ) : isHost ? (
              <button
                type="button"
                disabled={busy}
                onClick={onRematch}
                className="font-display flex-1 rounded-2xl bg-[var(--accent)] py-3.5 text-[var(--on-accent)] disabled:opacity-60"
              >
                Revanche!
              </button>
            ) : (
              <p className="flex-1 py-2 text-center text-sm font-bold text-[var(--dim)]">
                Esperando o dono da sala pedir revanche…
              </p>
            )
          ) : (
            seated && (
              <button
                type="button"
                disabled={busy}
                onClick={onNextHand}
                className="font-display flex-1 rounded-2xl bg-[var(--accent)] py-3.5 text-[var(--on-accent)] disabled:opacity-60"
              >
                Próxima mão{autoSeconds > 0 ? ` (${autoSeconds}s)` : ""}
              </button>
            )
          )}
          <button
            type="button"
            onClick={onLeave}
            className="rounded-2xl bg-white/10 px-4 py-3.5 font-bold"
          >
            Sair
          </button>
        </div>
      </div>
    </div>
  );
}
