// Substitutos locais dos componentes que antes vinham do SDK da
// plataforma. Fora do Muse não há conta nem barrinha: visitante com
// nome editável na mesa, tela cheia do próprio jogo.
import type { CSSProperties, ReactNode } from "react";

export function useSpaceViewer(): null {
  return null;
}

export function SafeAreaTopScrim({
  backgroundColor,
}: {
  backgroundColor?: string;
}) {
  return (
    <div
      aria-hidden
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        height: "env(safe-area-inset-top)",
        background: backgroundColor ?? "transparent",
        zIndex: 50,
        pointerEvents: "none",
      }}
    />
  );
}

function OneScreenRoot({
  className,
  style,
  children,
}: {
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <div
      className={className}
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100dvh",
        maxHeight: "100dvh",
        overflow: "hidden",
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function OneScreenFill({
  className,
  style,
  children,
}: {
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <div
      className={className}
      style={{ flex: "1 1 auto", minHeight: 0, position: "relative", ...style }}
    >
      {children}
    </div>
  );
}

export const OneScreen = Object.assign(OneScreenRoot, { Fill: OneScreenFill });
