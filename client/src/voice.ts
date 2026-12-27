import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

/**
 * Voz ao vivo só dentro da sala.
 *
 * O áudio vai direto de aparelho pra aparelho (WebRTC, malha entre as
 * cadeiras com gente). O servidor do jogo só marca quem está na conversa
 * daquela sala e repassa a sinalização da conexão — nenhum áudio passa
 * pelo servidor, nada é gravado nem guardado.
 *
 * Começa com o microfone desligado: a permissão do navegador só é pedida
 * quando o jogador toca pra ligar. Quem está sentado ouve os outros
 * (dá pra silenciar no botão de fone) e o indicador acende no crachá de
 * quem está falando. Saiu da sala ou ficou só com robôs, desliga tudo.
 */

export interface VoiceChat {
  /** Há outra pessoa de verdade na sala: mostrar os botões de voz. */
  active: boolean;
  micOn: boolean;
  starting: boolean;
  hearMuted: boolean;
  /** Cadeiras falando agora (inclui a minha). */
  speaking: ReadonlySet<number>;
  /** Cadeiras com o microfone ligado (inclui a minha). */
  micSeats: ReadonlySet<number>;
  toggleMic: () => void;
  toggleHear: () => void;
}

interface PeerConn {
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  sender: RTCRtpSender | null;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

export function useVoiceChat(args: {
  code: string;
  playerId: string;
  mySeat: number | null;
  otherHuman: boolean;
  onNotice: (msg: string) => void;
}): VoiceChat {
  const { code, playerId, mySeat, otherHuman } = args;
  const active = mySeat !== null && otherHuman;

  const [micOn, setMicOn] = useState(false);
  const [starting, setStarting] = useState(false);
  const [hearMuted, setHearMuted] = useState(false);
  const [speaking, setSpeaking] = useState<ReadonlySet<number>>(new Set());
  const [micSeats, setMicSeats] = useState<ReadonlySet<number>>(new Set());

  const noticeRef = useRef(args.onNotice);
  noticeRef.current = args.onNotice;
  const micOnRef = useRef(false);
  const hearMutedRef = useRef(false);
  const activeRef = useRef(false);
  const peersRef = useRef(new Map<number, PeerConn>());
  const localStreamRef = useRef<MediaStream | null>(null);
  const audioElsRef = useRef(new Map<number, HTMLAudioElement>());
  const analysersRef = useRef(new Map<number, AnalyserNode>());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const syncingRef = useRef(false);
  const announcedRef = useRef(false);

  const sendSignal = useCallback(
    (toSeat: number, kind: "offer" | "answer" | "ice", payload: string) => {
      void api
        .voiceSignal({ playerId, code, toSeat, kind, payload })
        .catch(() => {
          /* sinal perdido: a renegociação/ICE tenta de novo */
        });
    },
    [code, playerId],
  );

  const ensureAudioCtx = useCallback((): AudioContext | null => {
    if (!audioCtxRef.current) {
      const AC =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AC) return null;
      audioCtxRef.current = new AC();
    }
    if (audioCtxRef.current.state === "suspended") {
      void audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const attachAnalyser = useCallback(
    (seat: number, stream: MediaStream) => {
      const ctx = ensureAudioCtx();
      if (!ctx) return;
      try {
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        analysersRef.current.set(seat, analyser);
      } catch {
        /* sem indicador de fala, a voz continua */
      }
    },
    [ensureAudioCtx],
  );

  const closePeer = useCallback((seat: number) => {
    const peer = peersRef.current.get(seat);
    if (peer) {
      peer.pc.onicecandidate = null;
      peer.pc.onnegotiationneeded = null;
      peer.pc.ontrack = null;
      peer.pc.close();
      peersRef.current.delete(seat);
    }
    const el = audioElsRef.current.get(seat);
    if (el) {
      el.srcObject = null;
      el.remove();
      audioElsRef.current.delete(seat);
    }
    analysersRef.current.delete(seat);
  }, []);

  const ensurePeer = useCallback(
    (seat: number): PeerConn | null => {
      if (mySeat === null) return null;
      const existing = peersRef.current.get(seat);
      if (existing) return existing;
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const peer: PeerConn = {
        pc,
        polite: mySeat > seat,
        makingOffer: false,
        ignoreOffer: false,
        sender: null,
      };
      peersRef.current.set(seat, peer);

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendSignal(seat, "ice", JSON.stringify(event.candidate.toJSON()));
        }
      };
      pc.onnegotiationneeded = () => {
        void (async () => {
          try {
            peer.makingOffer = true;
            await pc.setLocalDescription();
            if (pc.localDescription) {
              sendSignal(seat, "offer", JSON.stringify(pc.localDescription));
            }
          } catch {
            /* tenta na próxima renegociação */
          } finally {
            peer.makingOffer = false;
          }
        })();
      };
      pc.ontrack = (event) => {
        const stream = event.streams[0] ?? new MediaStream([event.track]);
        let el = audioElsRef.current.get(seat);
        if (!el) {
          el = document.createElement("audio");
          el.autoplay = true;
          el.setAttribute("playsinline", "");
          el.style.position = "fixed";
          el.style.width = "0";
          el.style.height = "0";
          el.style.opacity = "0";
          el.style.pointerEvents = "none";
          document.body.appendChild(el);
          audioElsRef.current.set(seat, el);
        }
        el.muted = hearMutedRef.current;
        if (el.srcObject !== stream) el.srcObject = stream;
        void el.play().catch(() => {
          /* navegador segurou o som: toca de novo no próximo gesto */
        });
        attachAnalyser(seat, stream);
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") {
          try {
            pc.restartIce();
          } catch {
            /* sem restart, a presença recria a conexão */
          }
        }
      };

      const track = localStreamRef.current?.getAudioTracks()[0] ?? null;
      if (track && localStreamRef.current) {
        peer.sender = pc.addTrack(track, localStreamRef.current);
      } else {
        // Só ouvindo por enquanto; o microfone entra depois se ligar.
        pc.addTransceiver("audio", { direction: "recvonly" });
      }
      return peer;
    },
    [attachAnalyser, mySeat, sendSignal],
  );

  const handleSignal = useCallback(
    async (fromSeat: number, kind: string, payload: string) => {
      const peer = ensurePeer(fromSeat);
      if (!peer) return;
      const { pc } = peer;
      try {
        if (kind === "offer" || kind === "answer") {
          const description = JSON.parse(payload) as RTCSessionDescriptionInit;
          const collision =
            description.type === "offer" &&
            (peer.makingOffer || pc.signalingState !== "stable");
          peer.ignoreOffer = !peer.polite && collision;
          if (peer.ignoreOffer) return;
          if (collision) {
            await pc.setLocalDescription({ type: "rollback" });
          }
          await pc.setRemoteDescription(description);
          if (description.type === "offer") {
            await pc.setLocalDescription();
            if (pc.localDescription) {
              sendSignal(fromSeat, "answer", JSON.stringify(pc.localDescription));
            }
          }
        } else if (kind === "ice") {
          const candidate = JSON.parse(payload) as RTCIceCandidateInit;
          try {
            await pc.addIceCandidate(candidate);
          } catch (error) {
            if (!peer.ignoreOffer) throw error;
          }
        }
      } catch {
        /* sinal fora de hora: a conexão se renegocia sozinha */
      }
    },
    [ensurePeer, sendSignal],
  );

  const sync = useCallback(async () => {
    if (syncingRef.current || !activeRef.current) return;
    syncingRef.current = true;
    try {
      const result = await api.voiceSync({
        playerId,
        code,
        micOn: micOnRef.current,
      });
      if (!activeRef.current) return;
      const present = new Set<number>();
      const mics = new Set<number>();
      if (micOnRef.current && mySeat !== null) mics.add(mySeat);
      for (const peerInfo of result.peers) {
        present.add(peerInfo.seat);
        if (peerInfo.micOn) mics.add(peerInfo.seat);
        ensurePeer(peerInfo.seat);
      }
      for (const seat of [...peersRef.current.keys()]) {
        if (!present.has(seat)) closePeer(seat);
      }
      setMicSeats((prev) => {
        const same =
          prev.size === mics.size && [...mics].every((seat) => prev.has(seat));
        return same ? prev : mics;
      });
      for (const signal of result.signals) {
        await handleSignal(signal.fromSeat, signal.kind, signal.payload);
      }
      // Se o navegador segurou o áudio remoto, tenta tocar de novo.
      for (const el of audioElsRef.current.values()) {
        if (el.paused && el.srcObject) void el.play().catch(() => {});
      }
    } catch {
      /* rede piscou: o próximo ciclo sincroniza */
    } finally {
      syncingRef.current = false;
    }
  }, [closePeer, code, ensurePeer, handleSignal, mySeat, playerId]);

  // Entra na conversa ao sentar com gente na sala; sai (e desliga o
  // microfone) ao sair da sala ou ficar só com robôs.
  useEffect(() => {
    if (!active) return;
    activeRef.current = true;
    void sync();
    const timer = setInterval(() => void sync(), 900);
    return () => {
      activeRef.current = false;
      clearInterval(timer);
      for (const seat of [...peersRef.current.keys()]) closePeer(seat);
      localStreamRef.current?.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
      analysersRef.current.clear();
      micOnRef.current = false;
      setMicOn(false);
      setSpeaking(new Set());
      setMicSeats(new Set());
      announcedRef.current = false;
      void api.voiceLeave({ playerId, code }).catch(() => {});
    };
  }, [active, closePeer, code, playerId, sync]);

  // Indicador de quem está falando, pelo volume de cada voz.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      const nowSpeaking = new Set<number>();
      const data = new Uint8Array(256);
      for (const [seat, analyser] of analysersRef.current) {
        if (seat === mySeat && !micOnRef.current) continue;
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const value of data) {
          const centered = (value - 128) / 128;
          sum += centered * centered;
        }
        const rms = Math.sqrt(sum / data.length);
        if (rms > 0.02) nowSpeaking.add(seat);
      }
      setSpeaking((prev) => {
        const same =
          prev.size === nowSpeaking.size &&
          [...nowSpeaking].every((seat) => prev.has(seat));
        return same ? prev : nowSpeaking;
      });
    }, 160);
    return () => clearInterval(timer);
  }, [active, mySeat]);

  const stopMic = useCallback(() => {
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    if (mySeat !== null) analysersRef.current.delete(mySeat);
    for (const peer of peersRef.current.values()) {
      if (peer.sender) void peer.sender.replaceTrack(null).catch(() => {});
    }
    micOnRef.current = false;
    setMicOn(false);
    void sync();
  }, [mySeat, sync]);

  const toggleMic = useCallback(() => {
    if (micOnRef.current) {
      stopMic();
      return;
    }
    if (starting) return;
    if (
      typeof RTCPeerConnection === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      noticeRef.current(
        "Esse aparelho ou navegador não suporta voz no jogo. O jogo continua normal.",
      );
      return;
    }
    ensureAudioCtx();
    setStarting(true);
    void (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (!activeRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        localStreamRef.current = stream;
        const track = stream.getAudioTracks()[0] ?? null;
        for (const peer of peersRef.current.values()) {
          if (peer.sender) {
            await peer.sender.replaceTrack(track).catch(() => {});
          } else if (track) {
            const transceiver = peer.pc
              .getTransceivers()
              .find((t) => t.receiver.track.kind === "audio");
            if (transceiver) {
              transceiver.direction = "sendrecv";
              peer.sender = transceiver.sender;
              await transceiver.sender.replaceTrack(track).catch(() => {});
            } else {
              peer.sender = peer.pc.addTrack(track, stream);
            }
          }
        }
        if (mySeat !== null) attachAnalyser(mySeat, stream);
        micOnRef.current = true;
        setMicOn(true);
        void sync();
        if (!announcedRef.current) {
          announcedRef.current = true;
          noticeRef.current("Microfone ligado — quem tá na sala te ouve.");
        }
      } catch (error) {
        const name = error instanceof Error ? error.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          noticeRef.current(
            "Permissão do microfone negada. Pra falar, libera o microfone nas configurações do navegador — o jogo continua normal.",
          );
        } else if (name === "NotFoundError" || name === "OverconstrainedError") {
          noticeRef.current(
            "Não achei microfone nesse aparelho. O jogo continua normal.",
          );
        } else {
          noticeRef.current(
            "Não consegui ligar o microfone agora. Tenta de novo — o jogo continua normal.",
          );
        }
      } finally {
        setStarting(false);
      }
    })();
  }, [attachAnalyser, ensureAudioCtx, mySeat, starting, stopMic, sync]);

  const toggleHear = useCallback(() => {
    ensureAudioCtx();
    setHearMuted((prev) => {
      const next = !prev;
      hearMutedRef.current = next;
      for (const el of audioElsRef.current.values()) {
        el.muted = next;
        if (!next) void el.play().catch(() => {});
      }
      return next;
    });
  }, [ensureAudioCtx]);

  return {
    active,
    micOn,
    starting,
    hearMuted,
    speaking,
    micSeats,
    toggleMic,
    toggleHear,
  };
}
