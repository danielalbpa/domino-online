import { useEffect, useRef, useState, type CSSProperties } from "react";
import { TileView } from "./board";
import woodImg from "./assets/wood";
import dirtImg from "./assets/dirt";
import barrelImg from "./assets/barrel-red";

// Entrada animada do jogo: tábua em 3D, as pedras caem uma a uma e montam
// a cruz de quatro pontas, a luz varre e o título surge com profundidade e
// fica parado pra apreciar. Só transform/opacity (leve no celular), dura
// ~7s e tocar pula pro menu.

interface IntroTile {
  a: number;
  b: number;
  length: number;
  /** deslocamento final a partir do centro do palco, em px */
  fx: number;
  fy: number;
  /** rotação final */
  fr: number;
  /** de onde a pedra despenca (deslocamento horizontal inicial) */
  sx: number;
  delay: number;
  shadowW: number;
  shadowDy: number;
}

const TILES: IntroTile[] = [
  // carroça do meio cai primeiro
  { a: 6, b: 6, length: 132, fx: 0, fy: 0, fr: -2, sx: 0, delay: 0.8, shadowW: 128, shadowDy: 34 },
  // depois os quatro braços, um de cada vez
  { a: 3, b: 6, length: 108, fx: 0, fy: -95, fr: 88, sx: -30, delay: 1.45, shadowW: 62, shadowDy: 52 },
  { a: 6, b: 1, length: 108, fx: 126, fy: 2, fr: 3, sx: 60, delay: 2.1, shadowW: 104, shadowDy: 28 },
  { a: 6, b: 5, length: 108, fx: 0, fy: 95, fr: 92, sx: 26, delay: 2.75, shadowW: 62, shadowDy: 52 },
  { a: 2, b: 6, length: 108, fx: -126, fy: -2, fr: -3, sx: -60, delay: 3.4, shadowW: 104, shadowDy: 28 },
];

const SPARKS = [
  { left: "12%", top: "22%", delay: "1.4s", size: 5 },
  { left: "84%", top: "18%", delay: "2.1s", size: 4 },
  { left: "70%", top: "34%", delay: "2.9s", size: 6 },
  { left: "22%", top: "44%", delay: "3.6s", size: 4 },
  { left: "90%", top: "52%", delay: "1.8s", size: 5 },
  { left: "8%", top: "62%", delay: "4.3s", size: 4 },
  { left: "58%", top: "12%", delay: "5.1s", size: 4 },
  { left: "38%", top: "28%", delay: "2.5s", size: 5 },
];

export function Intro({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const [scale, setScale] = useState(1);
  const doneRef = useRef(false);

  useEffect(() => {
    const fit = () =>
      setScale(
        Math.min(1.12, window.innerWidth / 400, window.innerHeight / 700),
      );
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const finish = (fadeMs: number) => {
    if (doneRef.current) return;
    doneRef.current = true;
    setLeaving(true);
    window.setTimeout(onDone, fadeMs);
  };

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t = window.setTimeout(() => finish(380), reduced ? 1800 : 7200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Pular entrada e ir pro menu"
      onPointerDown={() => finish(200)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") finish(200);
      }}
      className="fixed inset-0 z-[70] touch-none select-none overflow-hidden text-[var(--text)]"
      style={{
        backgroundImage: `radial-gradient(120% 95% at 50% 40%, transparent 55%, rgba(24,12,2,.55) 100%), linear-gradient(180deg, rgba(43,24,8,.5), rgba(43,24,8,.12) 32%, rgba(24,12,2,.6)), url(${dirtImg})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
        opacity: leaving ? 0 : 1,
        transform: leaving ? "scale(1.045)" : "scale(1)",
        transition: "opacity 380ms ease, transform 380ms ease",
      }}
    >
      {/* holofote quente descendo sobre a tábua */}
      <div
        aria-hidden="true"
        className="intro-glow pointer-events-none absolute left-1/2 top-[-18%] h-[72dvh] w-[130vw] max-w-[720px] -translate-x-1/2"
        style={{
          background:
            "radial-gradient(50% 50% at 50% 42%, rgba(255,196,92,.42) 0%, rgba(255,160,60,.16) 45%, transparent 72%)",
        }}
      />
      {SPARKS.map((s, i) => (
        <span
          key={i}
          aria-hidden="true"
          className="intro-spark pointer-events-none absolute rounded-full"
          style={{
            left: s.left,
            top: s.top,
            width: s.size,
            height: s.size,
            background: "#ffd98a",
            boxShadow: "0 0 10px 2px rgba(255,196,92,.8)",
            animationDelay: s.delay,
          }}
        />
      ))}

      <div className="relative flex h-dvh flex-col items-center justify-center px-4 pb-safe pt-safe">
        <div
          className="flex shrink-0 flex-col items-center"
          style={{ transform: `scale(${scale})` }}
        >
          {/* título com profundidade */}
          <div
            className="intro-title relative text-center"
            style={{ transformStyle: "preserve-3d" }}
          >
            <h1
              className="font-display relative text-[54px] leading-none tracking-wide text-[#fff3d6]"
              style={{
                textShadow:
                  "0 1px 0 #c98f2e, 0 2px 0 #b57e24, 0 3px 0 #9c6a1a, 0 4px 0 #7d5412, 0 5px 0 #5f3f0c, 0 7px 0 #422b06, 0 14px 26px rgba(0,0,0,.65)",
              }}
            >
              DOMINÓ
              <span
                aria-hidden="true"
                className="intro-shine absolute inset-0"
                style={{
                  backgroundImage:
                    "linear-gradient(105deg, transparent 32%, rgba(255,255,255,.95) 50%, transparent 68%)",
                  backgroundSize: "240% 100%",
                  WebkitBackgroundClip: "text",
                  backgroundClip: "text",
                  color: "transparent",
                }}
              >
                DOMINÓ
              </span>
            </h1>
            <p
              className="font-display mt-1 text-[19px] tracking-[0.62em] text-[var(--brass)]"
              style={{ textShadow: "0 2px 0 #5f3f0c, 0 6px 14px rgba(0,0,0,.6)" }}
            >
              ONLINE
            </p>
          </div>

          {/* palco 3D: tábua inclinada + pedras caindo */}
          <div
            className="relative mt-3 h-[324px] w-[380px]"
            style={{ perspective: "950px" }}
            aria-hidden="true"
          >
            <div
              className="intro-board absolute left-1/2 top-1/2 h-[304px] w-[362px] overflow-hidden rounded-[30px] border border-[#6b4423]"
              style={{
                backgroundImage: `linear-gradient(180deg, rgba(255,214,150,.14), transparent 34%, rgba(20,10,0,.34)), url(${woodImg})`,
                backgroundSize: "cover",
                backgroundPosition: "center",
                boxShadow:
                  "0 16px 0 #4a2c10, 0 22px 0 #33200b, 0 44px 54px rgba(0,0,0,.62), inset 0 2px 0 rgba(255,226,170,.35), inset 0 0 46px rgba(30,16,2,.5)",
              }}
            >
              {/* luz varrendo a tábua depois que as pedras pousam */}
              <div
                className="intro-sweep absolute inset-y-[-20%] left-0 w-[46%]"
                style={{
                  background:
                    "linear-gradient(100deg, transparent, rgba(255,236,190,.5) 45%, rgba(255,255,255,.75) 55%, transparent)",
                  mixBlendMode: "screen",
                }}
              />
            </div>

            {TILES.map((t) => (
              <span
                key={`${t.a}-${t.b}-${t.fx}-${t.fy}`}
                className="intro-shadow absolute left-1/2 top-1/2 rounded-[50%]"
                style={
                  {
                    width: t.shadowW,
                    height: 20,
                    background:
                      "radial-gradient(50% 50% at 50% 50%, rgba(18,8,0,.62), transparent 70%)",
                    animationDelay: `${t.delay}s`,
                    "--fx": `${t.fx}px`,
                    "--fy": `${t.fy + t.shadowDy}px`,
                  } as CSSProperties
                }
              />
            ))}
            {TILES.map((t) => (
              <span
                key={`tile-${t.a}-${t.b}-${t.fx}-${t.fy}`}
                className="intro-drop absolute left-1/2 top-1/2"
                style={
                  {
                    animationDelay: `${t.delay}s`,
                    "--fx": `${t.fx}px`,
                    "--fy": `${t.fy}px`,
                    "--fr": `${t.fr}deg`,
                    "--sx": `${t.sx}px`,
                    filter: "drop-shadow(0 10px 10px rgba(20,10,0,.45))",
                  } as CSSProperties
                }
              >
                <TileView a={t.a} b={t.b} length={t.length} />
              </span>
            ))}
          </div>

          {/* tambor de gasolina sob a tábua */}
          <div
            aria-hidden="true"
            className="intro-rise relative -mt-1 flex h-9 w-[330px] items-center justify-center overflow-hidden rounded-b-3xl border border-t-0 border-[#5d130c]"
            style={{
              backgroundImage: `linear-gradient(180deg, rgba(255,190,140,.22), transparent 45%, rgba(0,0,0,.4)), url(${barrelImg})`,
              backgroundSize: "cover",
              backgroundPosition: "center",
              boxShadow: "0 18px 30px rgba(0,0,0,.55)",
              animationDelay: "0.85s",
            }}
          >
            <span
              className="font-display text-[17px] tracking-[0.42em] text-[#ffd9a8]"
              style={{ textShadow: "0 2px 3px rgba(0,0,0,.65)" }}
            >
              GASOLINA
            </span>
          </div>

          <p
            className="intro-rise mt-4 text-[15px] font-bold text-[#ffe9bd]"
            style={{ textShadow: "0 2px 6px rgba(0,0,0,.7)", animationDelay: "5.55s" }}
          >
            Quatro pontas · cinquenta · até 200
          </p>
          <p
            className="intro-hint mt-2 text-xs font-semibold text-[#ffe9bd]/85"
            style={{ textShadow: "0 1px 4px rgba(0,0,0,.7)" }}
          >
            Toque pra pular
          </p>
        </div>
      </div>

      {/* nome da empresa, bem pequeno no cantinho */}
      <p className="absolute bottom-safe-offset-3 right-4 text-[11px] font-bold tracking-[0.22em] text-[#ffe9bd]/80 [text-shadow:0_1px_4px_rgba(0,0,0,.8)]">
        PONTIPLAY
      </p>
    </div>
  );
}
