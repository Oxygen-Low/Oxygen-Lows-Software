import React, { useState, useEffect, useCallback, useRef } from "react";
import { Chess, Move } from "chess.js";
import { Chessboard } from "react-chessboard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  RotateCcw,
  Sparkles,
  Trophy,
  AlertTriangle,
  Users,
  Bot,
  Clock,
  Copy,
  Check,
  Flag,
  Handshake,
  Undo2,
  Send,
  MessageSquare,
  ArrowLeft,
  Loader2,
  History,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useTranslation } from "@/contexts/LanguageContext";
import {
  ChessOnlineApiError,
  ChessOnlineManager,
  ChessOnlineState,
  ChessResultReason,
  ChessRole,
} from "@/services/chessOnline";

// Piece values for simple evaluation
const PIECE_VALUES: Record<string, number> = {
  p: 10,
  n: 30,
  b: 30,
  r: 50,
  q: 90,
  k: 900,
};

// Evaluate the board from AI's perspective
function evaluateBoard(game: Chess, aiColor: "w" | "b"): number {
  if (game.isCheckmate()) {
    return game.turn() === aiColor ? -10000 : 10000;
  }
  if (game.isDraw()) {
    return 0;
  }
  let totalEvaluation = 0;
  const board = game.board();

  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      const piece = board[i][j];
      if (piece) {
        const val = PIECE_VALUES[piece.type] || 0;
        totalEvaluation += piece.color === aiColor ? val : -val;
      }
    }
  }
  return totalEvaluation;
}

// Simple 1-ply search to find the best move
function calculateBestMove(game: Chess, aiColor: "w" | "b"): string {
  const possibleMoves = game.moves({ verbose: true }) as Move[];

  if (possibleMoves.length === 0) return "";

  let bestMove = possibleMoves[0];
  let bestValue = -99999;

  for (const move of possibleMoves) {
    game.move(move.san);
    const boardValue = evaluateBoard(game, aiColor);
    game.undo();

    const randomValue = Math.random() * 0.1;
    if (boardValue + randomValue > bestValue) {
      bestValue = boardValue + randomValue;
      bestMove = move;
    }
  }

  return bestMove.san;
}

interface ChatMessage {
  id: string;
  sender: "me" | "opponent";
  text: string;
  time: string;
}

function formatClockTime(seconds: number): string {
  const totalSeconds = Math.floor(Math.max(0, seconds));
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

function formatOnlineResult(
  result: { winner: "w" | "b" | null; reason: ChessResultReason },
  t: (key: any, params?: any, fallback?: string) => string,
): string {
  switch (result.reason) {
    case "checkmate":
      return result.winner === "w"
        ? t("games.chessWhiteWins")
        : t("games.chessBlackWins");
    case "resign":
      return result.winner === "w"
        ? t("games.chessWhiteWinsResign")
        : t("games.chessBlackWinsResign");
    case "timeout":
      return result.winner === "w"
        ? t("games.chessTimeWhiteWins")
        : t("games.chessTimeBlackWins");
    case "stalemate":
      return t("games.chessDrawStalemate");
    case "repetition":
      return t("games.chessDrawRepetition");
    case "insufficient":
      return t("games.chessDrawMaterial");
    default:
      return t("games.chessDraw");
  }
}

function roomUrl(roomId: string | null) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (roomId) {
    url.searchParams.set("room", roomId);
  } else {
    url.searchParams.delete("room");
  }
  window.history.replaceState(
    {},
    "",
    `${url.pathname}${url.search}${url.hash}`,
  );
}

export function ChessApp() {
  const { t } = useTranslation();

  // Mode Selection: "ai" | "online"
  const [mode, setMode] = useState<"ai" | "online">("ai");

  // Core Game State (shared by both modes)
  const [game, setGame] = useState<Chess>(() => new Chess());
  const [playerColor, setPlayerColor] = useState<"w" | "b">("w");
  const [gameStatus, setGameStatus] = useState<string>("");
  const [isGameOver, setIsGameOver] = useState<boolean>(false);
  const [boardWidth, setBoardWidth] = useState(400);
  const [moveFrom, setMoveFrom] = useState<string | null>(null);
  const [optionSquares, setOptionSquares] = useState<
    Record<string, React.CSSProperties>
  >({});
  const containerRef = useRef<HTMLDivElement>(null);

  // Online Multiplayer State
  const [onlineState, setOnlineState] = useState<
    "lobby" | "waiting" | "playing"
  >("lobby");
  const [colorPref, setColorPref] = useState<"w" | "b" | "random">("random");
  const [timeControl, setTimeControl] = useState<number>(5); // minutes (0 = untimed)
  const [roomId, setRoomId] = useState<string>("");
  const [joinCodeInput, setJoinCodeInput] = useState<string>("");
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  const [onlineMyColor, setOnlineMyColor] = useState<"w" | "b">("w");
  const [onlineOpponentColor, setOnlineOpponentColor] = useState<"w" | "b">(
    "b",
  );
  const [whiteClock, setWhiteClock] = useState<number>(300);
  const [blackClock, setBlackClock] = useState<number>(300);
  const [isPeerConnected, setIsPeerConnected] = useState<boolean>(false);
  const [isOnlineConnected, setIsOnlineConnected] = useState<boolean>(false);
  const [onlineRoom, setOnlineRoom] = useState<ChessOnlineState | null>(null);
  const [clockNow, setClockNow] = useState<number>(Date.now());

  // Interactive In-Game Dialog States
  const [incomingDrawOffer, setIncomingDrawOffer] = useState<boolean>(false);
  const [drawOfferPending, setDrawOfferPending] = useState<boolean>(false);
  const [incomingTakeback, setIncomingTakeback] = useState<boolean>(false);
  const [takebackPending, setTakebackPending] = useState<boolean>(false);
  const [incomingRematch, setIncomingRematch] = useState<boolean>(false);
  const [rematchPending, setRematchPending] = useState<boolean>(false);
  const [notificationBanner, setNotificationBanner] = useState<string | null>(
    null,
  );

  // In-Game Chat
  const [activeSideTab, setActiveSideTab] = useState<"moves" | "chat">("moves");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState<string>("");
  const [hasUnreadChat, setHasUnreadChat] = useState<boolean>(false);
  const chatBottomRef = useRef<HTMLDivElement>(null);

  const onlineRef = useRef<ChessOnlineManager | null>(null);
  const onlineRoomRef = useRef<ChessOnlineState | null>(null);
  const onlineReceivedAtRef = useRef<number>(0);
  const lastChatCountRef = useRef<number>(0);
  const activeSideTabRef = useRef(activeSideTab);
  const notificationTimerRef = useRef<number | null>(null);
  const inviteHandledRef = useRef(false);
  activeSideTabRef.current = activeSideTab;

  // Board Resizing
  useEffect(() => {
    const handleResize = () => {
      if (containerRef.current) {
        const width = containerRef.current.offsetWidth;
        setBoardWidth(Math.max(280, Math.min(600, width)));
      }
    };

    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Update Game Status Text
  const updateStatus = useCallback(
    (currentGame: Chess) => {
      if (currentGame.isCheckmate()) {
        setIsGameOver(true);
        const winner =
          currentGame.turn() === "w"
            ? t("games.chessBlackWins")
            : t("games.chessWhiteWins");
        setGameStatus(winner);
      } else if (currentGame.isDraw()) {
        setIsGameOver(true);
        if (currentGame.isStalemate()) {
          setGameStatus(t("games.chessDrawStalemate"));
        } else if (currentGame.isThreefoldRepetition()) {
          setGameStatus(t("games.chessDrawRepetition"));
        } else if (currentGame.isInsufficientMaterial()) {
          setGameStatus(t("games.chessDrawMaterial"));
        } else {
          setGameStatus(t("games.chessDraw"));
        }
      } else {
        setIsGameOver(false);
        let statusText =
          currentGame.turn() === "w"
            ? t("games.chessWhiteToMove")
            : t("games.chessBlackToMove");
        if (currentGame.isCheck()) {
          statusText += ` - ${t("games.chessCheck")}`;
        }
        setGameStatus(statusText);
      }
    },
    [t],
  );

  // AI status text. Online status is driven by the authoritative server state.
  useEffect(() => {
    if (mode === "ai") updateStatus(game);
  }, [updateStatus, game, mode]);

  // Local ticker so the online clocks move smoothly between server snapshots.
  useEffect(() => {
    if (
      mode !== "online" ||
      onlineState !== "playing" ||
      !onlineRoom ||
      onlineRoom.status !== "playing" ||
      onlineRoom.timeLimit === 0
    ) {
      return;
    }
    setClockNow(Date.now());
    const timer = window.setInterval(() => setClockNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [mode, onlineState, onlineRoom?.status, onlineRoom?.timeLimit]);

  const showNotification = useCallback((text: string) => {
    setNotificationBanner(text);
    if (notificationTimerRef.current !== null) {
      window.clearTimeout(notificationTimerRef.current);
    }
    notificationTimerRef.current = window.setTimeout(() => {
      setNotificationBanner(null);
      notificationTimerRef.current = null;
    }, 4000);
  }, []);

  useEffect(
    () => () => {
      if (notificationTimerRef.current !== null) {
        window.clearTimeout(notificationTimerRef.current);
      }
    },
    [],
  );

  // Apply a full room snapshot broadcast by the server.
  const applyOnlineState = useCallback(
    (state: ChessOnlineState) => {
      if (!state) return;
      const role: ChessRole = onlineRef.current?.getRole() ?? "host";
      const myColor = role === "host" ? state.hostColor : state.guestColor;
      const opponentColor = myColor === "w" ? "b" : "w";
      const previous = onlineRoomRef.current;

      let nextGame: Chess;
      try {
        nextGame = new Chess();
        nextGame.load(state.fen);
      } catch (err) {
        console.error("Failed to load the online position", err);
        return;
      }

      onlineRoomRef.current = state;
      onlineReceivedAtRef.current = Date.now();
      setOnlineRoom(state);
      setGame(nextGame);
      setOnlineMyColor(myColor);
      setOnlineOpponentColor(opponentColor);
      setWhiteClock(Math.ceil(state.whiteTimeMs / 1000));
      setBlackClock(Math.ceil(state.blackTimeMs / 1000));
      setOnlineState(state.status === "waiting" ? "waiting" : "playing");
      setIsPeerConnected(
        role === "host" ? state.connected.guest : state.connected.host,
      );

      if (state.status === "finished" && state.result) {
        setIsGameOver(true);
        setGameStatus(formatOnlineResult(state.result, t));
      } else {
        setIsGameOver(false);
        let statusText =
          state.turn === "w"
            ? t("games.chessWhiteToMove")
            : t("games.chessBlackToMove");
        if (state.check) statusText += ` - ${t("games.chessCheck")}`;
        setGameStatus(statusText);
      }

      setIncomingDrawOffer(
        state.drawOfferBy !== null && state.drawOfferBy !== myColor,
      );
      setDrawOfferPending(state.drawOfferBy === myColor);
      setIncomingTakeback(
        state.takebackOfferBy !== null && state.takebackOfferBy !== myColor,
      );
      setTakebackPending(state.takebackOfferBy === myColor);
      setIncomingRematch(
        state.rematchOfferBy !== null && state.rematchOfferBy !== myColor,
      );
      setRematchPending(state.rematchOfferBy === myColor);

      const chat = state.chat.map((message) => ({
        id: message.id,
        sender:
          message.sender === myColor ? ("me" as const) : ("opponent" as const),
        text: message.text,
        time: new Date(message.at).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      }));
      setChatMessages(chat);
      if (chat.length > lastChatCountRef.current) {
        const newest = state.chat[state.chat.length - 1];
        if (
          newest &&
          newest.sender !== myColor &&
          activeSideTabRef.current !== "chat"
        ) {
          setHasUnreadChat(true);
        }
      }
      lastChatCountRef.current = chat.length;

      // The opponent answered one of our offers.
      if (previous) {
        if (
          previous.drawOfferBy === myColor &&
          state.drawOfferBy === null &&
          previous.status === "playing" &&
          state.status === "playing"
        ) {
          showNotification(t("games.chessDrawDeclined"));
        }
        if (
          previous.takebackOfferBy === myColor &&
          state.takebackOfferBy === null &&
          previous.status === "playing" &&
          state.status === "playing" &&
          state.history.length === previous.history.length
        ) {
          showNotification(t("games.chessTakebackDeclined"));
        }
        if (state.round !== previous.round) {
          setMoveFrom(null);
          setOptionSquares({});
          setNotificationBanner(null);
        }
      }
    },
    [t, showNotification],
  );

  const applyOnlineStateRef = useRef(applyOnlineState);
  useEffect(() => {
    applyOnlineStateRef.current = applyOnlineState;
  }, [applyOnlineState]);

  // Server-hosted connection manager (SSE + HTTP actions).
  useEffect(() => {
    const manager = new ChessOnlineManager({
      onState: (state) => applyOnlineStateRef.current(state),
      onConnectionChange: (connected) => setIsOnlineConnected(connected),
      onError: (message) => setErrorMessage(message),
    });
    onlineRef.current = manager;

    return () => {
      manager.cleanup();
      onlineRef.current = null;
    };
  }, []);

  // Scroll chat to bottom
  useEffect(() => {
    if (activeSideTab === "chat") {
      chatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
      setHasUnreadChat(false);
    }
  }, [chatMessages, activeSideTab]);

  const onlineErrorMessage = useCallback(
    (err: unknown): string => {
      const code = err instanceof ChessOnlineApiError ? err.code : "";
      switch (code) {
        case "room_not_found":
          return t("games.chessErrorRoomNotFound");
        case "room_full":
          return t("games.chessErrorRoomFull");
        case "rate_limited":
          return t("games.chessErrorRateLimited");
        default:
          return (err as Error)?.message || t("games.chessErrorGeneric");
      }
    },
    [t],
  );

  const sendOnlineAction = useCallback(
    (action: Record<string, unknown>) => {
      const manager = onlineRef.current;
      if (!manager) return;
      manager.sendAction(action).catch((err) => {
        const apiError = err instanceof ChessOnlineApiError ? err : null;
        if (apiError?.state) applyOnlineStateRef.current(apiError.state);
        if (apiError?.code !== "no_offer") {
          showNotification(onlineErrorMessage(err));
        }
      });
    },
    [onlineErrorMessage, showNotification],
  );

  // Execute Move
  const makeMove = useCallback(
    (move: any) => {
      if (mode === "online") {
        if (
          !onlineRef.current ||
          !onlineRoom ||
          onlineRoom.status !== "playing" ||
          isGameOver ||
          onlineRoom.turn !== onlineMyColor
        ) {
          return false;
        }

        if (typeof move === "string") return false;
        const payload = {
          from: move.from,
          to: move.to,
          ...(move.promotion ? { promotion: move.promotion } : {}),
        };

        onlineRef.current.sendMove(payload).catch((err) => {
          const apiError = err instanceof ChessOnlineApiError ? err : null;
          if (apiError?.state) applyOnlineStateRef.current(apiError.state);
          if (apiError?.code === "invalid_move") {
            showNotification(t("games.chessInvalidMove"));
          } else if (apiError?.code === "not_your_turn") {
            showNotification(t("games.chessOpponentTurn"));
          }
        });
        return true;
      }

      try {
        const gameCopy = new Chess();
        if (game.history().length > 0) {
          gameCopy.loadPgn(game.pgn());
        }
        const result = gameCopy.move(move);

        if (result) {
          setGame(gameCopy);
          updateStatus(gameCopy);
          return true;
        }
      } catch {
        // Invalid move
      }
      return false;
    },
    [
      game,
      mode,
      onlineRoom,
      onlineMyColor,
      isGameOver,
      updateStatus,
      showNotification,
      t,
    ],
  );

  // AI Move logic
  useEffect(() => {
    if (mode === "ai" && !isGameOver && game.turn() !== playerColor) {
      const aiColor = playerColor === "w" ? "b" : "w";
      const timer = setTimeout(() => {
        const gameCopy = new Chess();
        if (game.history().length > 0) {
          gameCopy.loadPgn(game.pgn());
        }
        const bestMove = calculateBestMove(gameCopy, aiColor);

        if (bestMove) {
          makeMove(bestMove);
        }
      }, 500);

      return () => clearTimeout(timer);
    }
  }, [mode, game, isGameOver, makeMove, playerColor]);

  // Online: Create hosted lobby
  const handleCreateRoom = async () => {
    if (!onlineRef.current) return;
    setIsConnecting(true);
    setErrorMessage("");

    try {
      const session = await onlineRef.current.createRoom(
        colorPref,
        timeControl,
      );
      setRoomId(session.roomId);
      setJoinCodeInput(session.roomId);
      setTimeControl(session.timeLimit);
      setChatMessages([]);
      lastChatCountRef.current = 0;
      setMoveFrom(null);
      setOptionSquares({});
      setNotificationBanner(null);
      setOnlineState(
        session.state?.status === "playing" ? "playing" : "waiting",
      );
      roomUrl(session.roomId);
    } catch (err) {
      setErrorMessage(onlineErrorMessage(err));
    } finally {
      setIsConnecting(false);
    }
  };

  // Online: Join or resume a hosted lobby
  const handleJoinRoom = async (codeOverride?: string) => {
    const cleanCode = (codeOverride ?? joinCodeInput).trim().toUpperCase();
    if (!onlineRef.current || !cleanCode) return;
    setIsConnecting(true);
    setErrorMessage("");

    try {
      const session = await onlineRef.current.joinRoom(cleanCode);
      setRoomId(session.roomId);
      setJoinCodeInput(session.roomId);
      setTimeControl(session.timeLimit);
      setChatMessages([]);
      lastChatCountRef.current = 0;
      setMoveFrom(null);
      setOptionSquares({});
      setNotificationBanner(null);
      setOnlineState(
        session.state?.status === "waiting" ? "waiting" : "playing",
      );
      roomUrl(session.roomId);
    } catch (err) {
      setErrorMessage(onlineErrorMessage(err));
    } finally {
      setIsConnecting(false);
    }
  };

  // Leave room and return to lobby
  const handleLeaveOnlineRoom = () => {
    void onlineRef.current?.leaveRoom();
    onlineRoomRef.current = null;
    lastChatCountRef.current = 0;
    setOnlineRoom(null);
    setOnlineState("lobby");
    setRoomId("");
    setIsPeerConnected(false);
    setIsOnlineConnected(false);
    setNotificationBanner(null);
    setIncomingDrawOffer(false);
    setDrawOfferPending(false);
    setIncomingTakeback(false);
    setTakebackPending(false);
    setIncomingRematch(false);
    setRematchPending(false);
    setChatMessages([]);
    setHasUnreadChat(false);
    roomUrl(null);

    const newGame = new Chess();
    setGame(newGame);
    setIsGameOver(false);
    setGameStatus("");
  };

  // Copy invite link
  const handleCopyLink = () => {
    const url = new URL(window.location.href);
    url.searchParams.set("room", roomId);
    navigator.clipboard.writeText(url.toString()).catch(() => {});
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  // In-Game Online Actions: Draw
  const handleOfferDraw = () => {
    if (
      isGameOver ||
      drawOfferPending ||
      !onlineRoom ||
      onlineRoom.status !== "playing"
    ) {
      return;
    }
    setDrawOfferPending(true);
    sendOnlineAction({ action: "draw_offer" });
  };

  const handleRespondDraw = (accepted: boolean) => {
    setIncomingDrawOffer(false);
    sendOnlineAction({ action: "draw_response", accepted });
  };

  // In-Game Online Actions: Resign
  const handleResign = () => {
    if (isGameOver || !onlineRef.current?.isActive()) return;
    if (window.confirm(t("games.chessResignConfirm"))) {
      sendOnlineAction({ action: "resign" });
    }
  };

  // In-Game Online Actions: Takeback
  const handleRequestTakeback = () => {
    if (
      isGameOver ||
      takebackPending ||
      !onlineRoom ||
      onlineRoom.status !== "playing" ||
      onlineRoom.history.length === 0
    ) {
      return;
    }
    setTakebackPending(true);
    sendOnlineAction({ action: "takeback_offer" });
  };

  const handleRespondTakeback = (accepted: boolean) => {
    setIncomingTakeback(false);
    sendOnlineAction({ action: "takeback_response", accepted });
  };

  // In-Game Online Actions: Rematch
  const handleOfferRematch = () => {
    if (rematchPending || onlineRoom?.status !== "finished") return;
    setRematchPending(true);
    sendOnlineAction({ action: "rematch_offer" });
  };

  const handleRespondRematch = (accepted: boolean) => {
    setIncomingRematch(false);
    sendOnlineAction({ action: "rematch_response", accepted });
  };

  // In-Game Online Actions: Send Chat
  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;

    sendOnlineAction({ action: "chat", text });
    setChatInput("");
  };

  // Invite links open the game directly as an online room.
  useEffect(() => {
    if (inviteHandledRef.current) return;
    const roomParam = new URLSearchParams(window.location.search)
      .get("room")
      ?.trim()
      .toUpperCase();
    if (!roomParam) return;
    inviteHandledRef.current = true;
    setMode("online");
    setJoinCodeInput(roomParam);
    void handleJoinRoom(roomParam);
    // Runs once on mount; handleJoinRoom only reads refs and explicit args.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Drag & Drop Handling
  function onPieceDrop({
    piece,
    sourceSquare,
    targetSquare,
  }: {
    piece: { pieceType: string };
    sourceSquare: string;
    targetSquare: string | null;
  }): boolean {
    const activeColor = mode === "ai" ? playerColor : onlineMyColor;
    if (
      !targetSquare ||
      game.turn() !== activeColor ||
      isGameOver ||
      (mode === "online" && (!onlineRoom || onlineRoom.status !== "playing"))
    ) {
      return false;
    }

    const isPawn = piece.pieceType.toLowerCase().endsWith("p");
    const isPromotion =
      isPawn &&
      ((activeColor === "w" && targetSquare.endsWith("8")) ||
        (activeColor === "b" && targetSquare.endsWith("1")));

    const success = makeMove({
      from: sourceSquare,
      to: targetSquare,
      promotion: isPromotion ? "q" : undefined,
    });

    if (success) {
      setMoveFrom(null);
      setOptionSquares({});
    }
    return Boolean(success);
  }

  function canDragPiece({ piece }: { piece: { pieceType: string } }): boolean {
    const activeColor = mode === "ai" ? playerColor : onlineMyColor;
    if (
      isGameOver ||
      game.turn() !== activeColor ||
      (mode === "online" && (!onlineRoom || onlineRoom.status !== "playing"))
    ) {
      return false;
    }
    return piece.pieceType.startsWith(activeColor);
  }

  function getMoveOptions(square: string) {
    const moves = game.moves({
      square: square as any,
      verbose: true,
    }) as Move[];
    if (moves.length === 0) {
      setOptionSquares({});
      return false;
    }

    const newSquares: Record<string, React.CSSProperties> = {};
    moves.forEach((move) => {
      newSquares[move.to] = {
        background:
          game.get(move.to as any) &&
          game.get(move.to as any)?.color !== game.get(square as any)?.color
            ? "radial-gradient(circle, rgba(239, 68, 68, 0.5) 85%, transparent 85%)"
            : "radial-gradient(circle, rgba(0, 0, 0, 0.3) 25%, transparent 25%)",
        borderRadius: "50%",
      };
    });
    newSquares[square] = {
      background: "rgba(255, 255, 0, 0.4)",
    };
    setOptionSquares(newSquares);
    return true;
  }

  function onSquareClick({ square }: { square: string }) {
    const activeColor = mode === "ai" ? playerColor : onlineMyColor;
    if (
      game.turn() !== activeColor ||
      isGameOver ||
      (mode === "online" && (!onlineRoom || onlineRoom.status !== "playing"))
    ) {
      return;
    }

    if (!moveFrom) {
      const hasMoveOptions = getMoveOptions(square);
      if (hasMoveOptions) setMoveFrom(square);
      return;
    }

    const moveOptions = game.moves({
      square: moveFrom as any,
      verbose: true,
    }) as Move[];

    const foundMove = moveOptions.find((m) => m.to === square);

    if (foundMove) {
      const isPromotion = foundMove.promotion !== undefined;
      const success = makeMove({
        from: moveFrom,
        to: square,
        promotion: isPromotion ? "q" : undefined,
      });
      if (success) {
        setMoveFrom(null);
        setOptionSquares({});
      }
    } else {
      const hasMoveOptions = getMoveOptions(square);
      if (hasMoveOptions) {
        setMoveFrom(square);
      } else {
        setMoveFrom(null);
        setOptionSquares({});
      }
    }
  }

  // AI Game Reset
  function resetAiGame(color: "w" | "b" = playerColor) {
    const newGame = new Chess();
    setGame(newGame);
    setPlayerColor(color);
    updateStatus(newGame);
    setIsGameOver(false);
    setMoveFrom(null);
    setOptionSquares({});
  }

  // Live display clocks. The server stores the remaining time at the start of
  // the current turn; the local ticker only helps the numbers move smoothly.
  const onlineClockFor = (baseSeconds: number, color: "w" | "b") => {
    if (
      mode !== "online" ||
      !onlineRoom ||
      onlineRoom.status !== "playing" ||
      onlineRoom.timeLimit === 0 ||
      !onlineRoom.turnStartedAt ||
      onlineRoom.turn !== color
    ) {
      return baseSeconds;
    }
    const estimatedServerNow =
      onlineRoom.serverNow + (clockNow - onlineReceivedAtRef.current);
    const elapsedSeconds =
      Math.max(0, estimatedServerNow - onlineRoom.turnStartedAt) / 1000;
    return Math.max(0, baseSeconds - elapsedSeconds);
  };
  const displayWhiteClock = onlineClockFor(whiteClock, "w");
  const displayBlackClock = onlineClockFor(blackClock, "b");
  const displayedHistory =
    mode === "online" ? (onlineRoom?.history ?? []) : game.history();

  return (
    <div className="flex flex-col items-center justify-center p-4 max-w-5xl mx-auto h-full w-full">
      {/* Top Mode Segmented Switch */}
      <div className="flex items-center justify-between w-full mb-6">
        <div className="flex items-center gap-3">
          {mode === "ai" ? (
            <Sparkles className="w-8 h-8 text-cyan-500" />
          ) : (
            <Users className="w-8 h-8 text-cyan-500" />
          )}
          <h2 className="text-3xl font-bold text-white tracking-tight">
            {t("games.chessTitle")}
          </h2>
        </div>

        <div className="flex items-center bg-slate-900/80 p-1.5 rounded-xl border border-slate-800">
          <Button
            onClick={() => {
              setMode("ai");
              setNotificationBanner(null);
            }}
            variant="ghost"
            size="sm"
            className={`flex items-center gap-2 rounded-lg text-sm px-3.5 transition-all ${
              mode === "ai"
                ? "bg-cyan-600 text-white font-semibold shadow-md"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <Bot className="w-4 h-4" />
            {t("games.chessPlayVsAi")}
          </Button>
          <Button
            onClick={() => {
              setMode("online");
              setNotificationBanner(null);
            }}
            variant="ghost"
            size="sm"
            className={`flex items-center gap-2 rounded-lg text-sm px-3.5 transition-all ${
              mode === "online"
                ? "bg-cyan-600 text-white font-semibold shadow-md"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <Users className="w-4 h-4" />
            {t("games.chessPlayOnline")}
          </Button>
        </div>
      </div>

      {/* ONLINE LOBBY VIEW */}
      {mode === "online" && onlineState === "lobby" && (
        <div className="grid md:grid-cols-2 gap-8 w-full max-w-3xl my-6">
          {/* Create Room Card */}
          <Card className="bg-slate-900/60 border-slate-800 p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 mb-4 text-cyan-400">
                <Sparkles className="w-5 h-5" />
                <h3 className="text-xl font-bold text-white">
                  {t("games.chessCreateGame")}
                </h3>
              </div>

              <div className="flex flex-col gap-4 mb-6">
                {/* Color Selection */}
                <div>
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-2">
                    {t("games.chessColorPreference")}
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setColorPref("w")}
                      className={`text-sm py-2 border-slate-700 ${
                        colorPref === "w"
                          ? "bg-white text-slate-950 font-bold border-white"
                          : "text-slate-300 hover:bg-slate-800"
                      }`}
                    >
                      {t("games.chessColorWhite")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setColorPref("random")}
                      className={`text-sm py-2 border-slate-700 ${
                        colorPref === "random"
                          ? "bg-cyan-600 text-white font-bold border-cyan-500"
                          : "text-slate-300 hover:bg-slate-800"
                      }`}
                    >
                      {t("games.chessColorRandom")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setColorPref("b")}
                      className={`text-sm py-2 border-slate-700 ${
                        colorPref === "b"
                          ? "bg-slate-950 text-white font-bold border-purple-500"
                          : "text-slate-300 hover:bg-slate-800"
                      }`}
                    >
                      {t("games.chessColorBlack")}
                    </Button>
                  </div>
                </div>

                {/* Time Controls */}
                <div>
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-2">
                    {t("games.chessTimeControl")}
                  </label>
                  <div className="grid grid-cols-5 gap-1.5">
                    {[0, 3, 5, 10, 15].map((mins) => (
                      <Button
                        key={mins}
                        type="button"
                        variant="outline"
                        onClick={() => setTimeControl(mins)}
                        className={`text-xs py-1.5 px-1 border-slate-700 ${
                          timeControl === mins
                            ? "bg-cyan-600 text-white font-bold border-cyan-500"
                            : "text-slate-300 hover:bg-slate-800"
                        }`}
                      >
                        {mins === 0
                          ? t("games.chessUntimed")
                          : `${mins} ${t("games.chessMinutes")}`}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <Button
              onClick={handleCreateRoom}
              disabled={isConnecting}
              className="w-full bg-cyan-600 hover:bg-cyan-500 text-white font-semibold py-5"
            >
              {isConnecting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  {t("games.chessConnecting")}
                </>
              ) : (
                t("games.chessCreateGame")
              )}
            </Button>
          </Card>

          {/* Join Room Card */}
          <Card className="bg-slate-900/60 border-slate-800 p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 mb-4 text-purple-400">
                <Users className="w-5 h-5" />
                <h3 className="text-xl font-bold text-white">
                  {t("games.chessJoinGame")}
                </h3>
              </div>

              <div className="flex flex-col gap-4 mb-6">
                <div>
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-2">
                    {t("games.chessRoomCode")}
                  </label>
                  <Input
                    placeholder={t("games.chessEnterCode")}
                    value={joinCodeInput}
                    maxLength={6}
                    onChange={(e) =>
                      setJoinCodeInput(e.target.value.toUpperCase())
                    }
                    className="bg-slate-950 border-slate-700 text-white font-mono text-center tracking-widest text-lg uppercase py-5"
                  />
                </div>
                {errorMessage && (
                  <p className="text-sm text-red-400 font-medium">
                    {errorMessage}
                  </p>
                )}
              </div>
            </div>

            <Button
              onClick={() => handleJoinRoom()}
              disabled={isConnecting || !joinCodeInput.trim()}
              className="w-full bg-purple-600 hover:bg-purple-500 text-white font-semibold py-5"
            >
              {isConnecting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  {t("games.chessConnecting")}
                </>
              ) : (
                t("games.chessJoin")
              )}
            </Button>
          </Card>

          <p className="md:col-span-2 text-center text-xs text-slate-500">
            {t("games.chessServerHostedHint")}
          </p>
        </div>
      )}

      {/* ONLINE WAITING ROOM VIEW */}
      {mode === "online" && onlineState === "waiting" && (
        <Card className="bg-slate-900/60 border-slate-800 p-8 max-w-md w-full text-center my-8">
          <div className="flex justify-center mb-4">
            <Loader2 className="w-10 h-10 text-cyan-400 animate-spin" />
          </div>
          <h3 className="text-xl font-bold text-white mb-2">
            {t("games.chessWaitingForOpponent")}
          </h3>
          <p className="text-sm text-slate-400 mb-6">
            {t("games.chessShareCodePrompt")}
          </p>

          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 mb-6">
            <span className="font-mono text-4xl font-bold tracking-widest text-cyan-400 select-all">
              {roomId}
            </span>
          </div>

          <div className="flex gap-3">
            <Button
              onClick={handleCopyLink}
              variant="outline"
              className="flex-1 border-slate-700 hover:bg-slate-800 text-white gap-2"
            >
              {copiedLink ? (
                <Check className="w-4 h-4 text-green-400" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
              {copiedLink ? t("games.chessCopied") : t("games.chessCopyLink")}
            </Button>
            <Button
              onClick={handleLeaveOnlineRoom}
              variant="ghost"
              className="text-slate-400 hover:text-white"
            >
              <ArrowLeft className="w-4 h-4 mr-1" />
              {t("games.chessLeaveRoom")}
            </Button>
          </div>
        </Card>
      )}

      {/* ACTIVE GAME VIEW (AI Mode or Online Playing Mode) */}
      {(mode === "ai" || (mode === "online" && onlineState === "playing")) && (
        <div className="grid md:grid-cols-12 gap-8 w-full">
          {/* Left Column: Game Info / Controls */}
          <div className="md:col-span-4 flex flex-col gap-4">
            <Card className="bg-slate-900/50 border-slate-800">
              <CardContent className="p-6 flex flex-col gap-4">
                {/* Status Header */}
                <div className="flex items-center justify-between border-b border-slate-800 pb-4">
                  <span className="text-slate-400 font-medium">
                    {t("games.chessStatus")}
                  </span>
                  <Badge
                    variant="outline"
                    className={
                      isGameOver
                        ? "bg-red-500/10 text-red-400 border-red-500/20"
                        : mode === "ai"
                          ? game.turn() === playerColor
                            ? "bg-cyan-500/10 text-cyan-400 border-cyan-500/20"
                            : "bg-purple-500/10 text-purple-400 border-purple-500/20"
                          : game.turn() === onlineMyColor
                            ? "bg-cyan-500/10 text-cyan-400 border-cyan-500/20"
                            : "bg-purple-500/10 text-purple-400 border-purple-500/20"
                    }
                  >
                    {isGameOver
                      ? t("games.chessGameOver")
                      : mode === "ai"
                        ? game.turn() === playerColor
                          ? t("games.chessYourTurn")
                          : t("games.chessAiThinking")
                        : game.turn() === onlineMyColor
                          ? t("games.chessYourTurn")
                          : t("games.chessOpponentTurn")}
                  </Badge>
                </div>

                {/* Status Description */}
                <div className="py-2 flex items-center gap-3">
                  {isGameOver ? (
                    <Trophy className="w-6 h-6 text-yellow-500 shrink-0" />
                  ) : game.isCheck() ? (
                    <AlertTriangle className="w-6 h-6 text-red-500 shrink-0" />
                  ) : null}
                  <p className="text-base font-semibold text-white">
                    {gameStatus}
                  </p>
                </div>

                {/* Server / opponent connection banner */}
                {mode === "online" && !isOnlineConnected && (
                  <div className="bg-red-950/60 border border-red-700/50 rounded-lg p-3 text-sm text-red-300 flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>{t("games.chessServerReconnecting")}</span>
                  </div>
                )}
                {mode === "online" &&
                  isOnlineConnected &&
                  !isPeerConnected &&
                  onlineRoom?.status === "playing" &&
                  !isGameOver && (
                    <div className="bg-amber-950/60 border border-amber-700/50 rounded-lg p-3 text-sm text-amber-300 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{t("games.chessOpponentDisconnectedWaiting")}</span>
                    </div>
                  )}

                {/* Notification Alert Banner */}
                {notificationBanner && (
                  <div className="bg-cyan-950/60 border border-cyan-700/50 rounded-lg p-3 text-sm text-cyan-300">
                    {notificationBanner}
                  </div>
                )}

                {/* Interactive Incoming Offers in Online Mode */}
                {mode === "online" && (
                  <>
                    {incomingDrawOffer && (
                      <div className="bg-slate-800 border border-slate-700 p-3 rounded-lg flex flex-col gap-2">
                        <p className="text-xs font-medium text-slate-200">
                          {t("games.chessDrawOffered")}
                        </p>
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            onClick={() => handleRespondDraw(true)}
                            className="bg-green-600 hover:bg-green-500 text-xs py-1 px-3"
                          >
                            {t("games.chessAccept")}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleRespondDraw(false)}
                            className="text-slate-400 hover:text-white text-xs py-1 px-3"
                          >
                            {t("games.chessDecline")}
                          </Button>
                        </div>
                      </div>
                    )}

                    {incomingTakeback && (
                      <div className="bg-slate-800 border border-slate-700 p-3 rounded-lg flex flex-col gap-2">
                        <p className="text-xs font-medium text-slate-200">
                          {t("games.chessTakebackRequested")}
                        </p>
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            onClick={() => handleRespondTakeback(true)}
                            className="bg-green-600 hover:bg-green-500 text-xs py-1 px-3"
                          >
                            {t("games.chessAccept")}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleRespondTakeback(false)}
                            className="text-slate-400 hover:text-white text-xs py-1 px-3"
                          >
                            {t("games.chessDecline")}
                          </Button>
                        </div>
                      </div>
                    )}

                    {incomingRematch && (
                      <div className="bg-slate-800 border border-slate-700 p-3 rounded-lg flex flex-col gap-2">
                        <p className="text-xs font-medium text-slate-200">
                          {t("games.chessRematchOffered")}
                        </p>
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            onClick={() => handleRespondRematch(true)}
                            className="bg-green-600 hover:bg-green-500 text-xs py-1 px-3"
                          >
                            {t("games.chessAccept")}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleRespondRematch(false)}
                            className="text-slate-400 hover:text-white text-xs py-1 px-3"
                          >
                            {t("games.chessDecline")}
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {/* AI Controls: Play White / Play Black */}
                {mode === "ai" && (
                  <div className="pt-4 border-t border-slate-800 flex gap-2">
                    <Button
                      onClick={() => resetAiGame("w")}
                      variant="secondary"
                      className={`flex-1 flex items-center justify-center gap-2 text-white ${
                        playerColor === "w"
                          ? "bg-cyan-600 hover:bg-cyan-500"
                          : "bg-slate-800 hover:bg-slate-700"
                      }`}
                    >
                      <RotateCcw className="w-4 h-4" />
                      {t("games.chessPlayWhite")}
                    </Button>
                    <Button
                      onClick={() => resetAiGame("b")}
                      variant="secondary"
                      className={`flex-1 flex items-center justify-center gap-2 text-white ${
                        playerColor === "b"
                          ? "bg-purple-600 hover:bg-purple-500"
                          : "bg-slate-800 hover:bg-slate-700"
                      }`}
                    >
                      <RotateCcw className="w-4 h-4" />
                      {t("games.chessPlayBlack")}
                    </Button>
                  </div>
                )}

                {/* Online Controls: Resign, Draw, Takeback, Rematch */}
                {mode === "online" && (
                  <div className="pt-4 border-t border-slate-800 flex flex-col gap-2">
                    {!isGameOver ? (
                      <div className="grid grid-cols-3 gap-2">
                        <Button
                          onClick={handleOfferDraw}
                          disabled={
                            drawOfferPending ||
                            !onlineRoom ||
                            onlineRoom.status !== "playing"
                          }
                          variant="outline"
                          size="sm"
                          className="border-slate-700 text-slate-300 hover:bg-slate-800 text-xs flex items-center gap-1.5"
                        >
                          <Handshake className="w-3.5 h-3.5" />
                          {t("games.chessOfferDraw")}
                        </Button>
                        <Button
                          onClick={handleRequestTakeback}
                          disabled={
                            takebackPending ||
                            !onlineRoom ||
                            onlineRoom.status !== "playing" ||
                            onlineRoom.history.length === 0
                          }
                          variant="outline"
                          size="sm"
                          className="border-slate-700 text-slate-300 hover:bg-slate-800 text-xs flex items-center gap-1.5"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                          {t("games.chessRequestTakeback")}
                        </Button>
                        <Button
                          onClick={handleResign}
                          disabled={
                            !onlineRoom || onlineRoom.status !== "playing"
                          }
                          variant="outline"
                          size="sm"
                          className="border-red-900/50 text-red-400 hover:bg-red-950/50 text-xs flex items-center gap-1.5"
                        >
                          <Flag className="w-3.5 h-3.5" />
                          {t("games.chessResign")}
                        </Button>
                      </div>
                    ) : (
                      <div className="flex gap-2">
                        <Button
                          onClick={handleOfferRematch}
                          disabled={
                            rematchPending || onlineRoom?.status !== "finished"
                          }
                          className="flex-1 bg-cyan-600 hover:bg-cyan-500 text-white text-xs flex items-center justify-center gap-2"
                        >
                          <RotateCcw className="w-4 h-4" />
                          {rematchPending
                            ? t("games.chessConnecting")
                            : t("games.chessRematch")}
                        </Button>
                        <Button
                          onClick={handleLeaveOnlineRoom}
                          variant="ghost"
                          className="text-slate-400 hover:text-white text-xs"
                        >
                          {t("games.chessLeaveRoom")}
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Side Panel: Tabs for Move History & Chat */}
            <Card className="bg-slate-900/50 border-slate-800 flex-grow">
              <CardContent className="p-4">
                {mode === "online" ? (
                  <div className="flex flex-col h-64">
                    <div className="flex items-center gap-2 border-b border-slate-800 pb-2 mb-3">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setActiveSideTab("moves")}
                        className={`flex items-center gap-1.5 text-xs py-1 px-3 ${
                          activeSideTab === "moves"
                            ? "bg-slate-800 text-white font-semibold"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        <History className="w-3.5 h-3.5" />
                        {t("games.chessMoveHistory")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setActiveSideTab("chat")}
                        className={`flex items-center gap-1.5 text-xs py-1 px-3 relative ${
                          activeSideTab === "chat"
                            ? "bg-slate-800 text-white font-semibold"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        {t("games.chessChat")}
                        {hasUnreadChat && activeSideTab !== "chat" && (
                          <span className="w-2 h-2 rounded-full bg-cyan-400 absolute top-1 right-1" />
                        )}
                      </Button>
                    </div>

                    {activeSideTab === "moves" ? (
                      <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar">
                        {displayedHistory.length === 0 ? (
                          <p className="text-slate-600 text-center italic mt-12">
                            {t("games.chessNoMoves")}
                          </p>
                        ) : (
                          <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                            {displayedHistory
                              .reduce((result: any[], move, index) => {
                                if (index % 2 === 0) {
                                  result.push([move]);
                                } else {
                                  result[result.length - 1].push(move);
                                }
                                return result;
                              }, [])
                              .map((pair: string[], i: number) => (
                                <React.Fragment key={i}>
                                  <div className="text-slate-300 font-mono">
                                    <span className="text-slate-600 w-6 inline-block">
                                      {i + 1}.
                                    </span>{" "}
                                    {pair[0]}
                                  </div>
                                  <div className="text-cyan-400 font-mono">
                                    {pair[1] || ""}
                                  </div>
                                </React.Fragment>
                              ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-col h-full">
                        <div className="flex-1 overflow-y-auto space-y-2 pr-2 custom-scrollbar">
                          {chatMessages.length === 0 ? (
                            <p className="text-slate-600 text-center italic mt-12 text-xs">
                              {t("games.chessChatPlaceholder")}
                            </p>
                          ) : (
                            chatMessages.map((msg) => (
                              <div
                                key={msg.id}
                                className={`flex flex-col ${
                                  msg.sender === "me"
                                    ? "items-end"
                                    : "items-start"
                                }`}
                              >
                                <div
                                  className={`rounded-lg px-3 py-1.5 text-xs max-w-[85%] ${
                                    msg.sender === "me"
                                      ? "bg-cyan-600 text-white"
                                      : "bg-slate-800 text-slate-200"
                                  }`}
                                >
                                  {msg.text}
                                </div>
                                <span className="text-[10px] text-slate-500 px-1 mt-0.5">
                                  {msg.time}
                                </span>
                              </div>
                            ))
                          )}
                          <div ref={chatBottomRef} />
                        </div>

                        <form
                          onSubmit={handleSendChat}
                          className="flex gap-2 mt-2 pt-2 border-t border-slate-800"
                        >
                          <Input
                            placeholder={t("games.chessChatPlaceholder")}
                            value={chatInput}
                            onChange={(e) => setChatInput(e.target.value)}
                            className="bg-slate-950 border-slate-700 text-xs py-1 h-8"
                          />
                          <Button
                            type="submit"
                            size="sm"
                            disabled={!chatInput.trim()}
                            className="bg-cyan-600 hover:bg-cyan-500 h-8 px-2.5"
                          >
                            <Send className="w-3.5 h-3.5" />
                          </Button>
                        </form>
                      </div>
                    )}
                  </div>
                ) : (
                  <div>
                    <h3 className="text-sm font-medium text-slate-400 uppercase tracking-wider mb-4">
                      {t("games.chessMoveHistory")}
                    </h3>
                    <div className="h-48 overflow-y-auto pr-2 custom-scrollbar">
                      {displayedHistory.length === 0 ? (
                        <p className="text-slate-600 text-center italic mt-10">
                          {t("games.chessNoMoves")}
                        </p>
                      ) : (
                        <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                          {displayedHistory
                            .reduce((result: any[], move, index) => {
                              if (index % 2 === 0) {
                                result.push([move]);
                              } else {
                                result[result.length - 1].push(move);
                              }
                              return result;
                            }, [])
                            .map((pair: string[], i: number) => (
                              <React.Fragment key={i}>
                                <div className="text-slate-300 font-mono">
                                  <span className="text-slate-600 w-6 inline-block">
                                    {i + 1}.
                                  </span>{" "}
                                  {pair[0]}
                                </div>
                                <div className="text-cyan-400 font-mono">
                                  {pair[1] || ""}
                                </div>
                              </React.Fragment>
                            ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Right Column: Board with Clocks */}
          <div
            className="md:col-span-8 flex flex-col justify-center items-center gap-2"
            ref={containerRef}
          >
            {/* Top Opponent Banner in Online Mode */}
            {mode === "online" && (
              <div
                className="w-full flex items-center justify-between px-3 py-2 bg-slate-900/60 rounded-t-lg border-t border-x border-slate-800"
                style={{ maxWidth: boardWidth }}
              >
                <div className="flex items-center gap-2">
                  <div
                    className={`w-3.5 h-3.5 rounded-full ${
                      onlineOpponentColor === "w"
                        ? "bg-white border border-slate-400"
                        : "bg-slate-900 border border-slate-600"
                    }`}
                  />
                  <span className="text-sm font-semibold text-slate-200">
                    {t("games.chessOpponent")}
                  </span>
                </div>
                {onlineRoom && onlineRoom.timeLimit > 0 && (
                  <div
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-mono text-sm font-bold ${
                      (onlineOpponentColor === "w"
                        ? displayWhiteClock
                        : displayBlackClock) < 30
                        ? "bg-red-500/20 text-red-400 animate-pulse"
                        : game.turn() === onlineOpponentColor
                          ? "bg-cyan-500/20 text-cyan-300"
                          : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    {formatClockTime(
                      onlineOpponentColor === "w"
                        ? displayWhiteClock
                        : displayBlackClock,
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Chessboard */}
            <div
              className={`w-full overflow-hidden shadow-2xl border-4 border-slate-800 ${
                mode === "online" ? "rounded-none" : "rounded-lg"
              }`}
              style={{ maxWidth: boardWidth }}
            >
              <Chessboard
                options={{
                  position: game.fen(),
                  onPieceDrop: onPieceDrop,
                  onSquareClick: onSquareClick,
                  canDragPiece: canDragPiece,
                  squareStyles: optionSquares,
                  darkSquareStyle: { backgroundColor: "#334155" },
                  lightSquareStyle: { backgroundColor: "#cbd5e1" },
                  boardOrientation:
                    mode === "ai"
                      ? playerColor === "w"
                        ? "white"
                        : "black"
                      : onlineMyColor === "w"
                        ? "white"
                        : "black",
                  animationDurationInMs: 200,
                }}
              />
            </div>

            {/* Bottom Player Banner in Online Mode */}
            {mode === "online" && (
              <div
                className="w-full flex items-center justify-between px-3 py-2 bg-slate-900/60 rounded-b-lg border-b border-x border-slate-800"
                style={{ maxWidth: boardWidth }}
              >
                <div className="flex items-center gap-2">
                  <div
                    className={`w-3.5 h-3.5 rounded-full ${
                      onlineMyColor === "w"
                        ? "bg-white border border-slate-400"
                        : "bg-slate-900 border border-slate-600"
                    }`}
                  />
                  <span className="text-sm font-semibold text-slate-200">
                    {t("games.chessYou")}
                  </span>
                </div>
                {onlineRoom && onlineRoom.timeLimit > 0 && (
                  <div
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-mono text-sm font-bold ${
                      (onlineMyColor === "w"
                        ? displayWhiteClock
                        : displayBlackClock) < 30
                        ? "bg-red-500/20 text-red-400 animate-pulse"
                        : game.turn() === onlineMyColor
                          ? "bg-cyan-500/20 text-cyan-300"
                          : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    {formatClockTime(
                      onlineMyColor === "w"
                        ? displayWhiteClock
                        : displayBlackClock,
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
