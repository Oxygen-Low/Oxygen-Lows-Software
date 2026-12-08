import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import crypto from "node:crypto";
import { Chess } from "chess.js";
import { rateLimiter } from "../lib/rateLimiter.ts";

/**
 * Server-hosted multiplayer chess.
 *
 * Game state is authoritative on the server: clients send moves/actions over
 * HTTP and receive the full room snapshot through an SSE stream. This replaces
 * the old WebRTC P2P DataChannel transport, which failed on networks without
 * TURN access. Invite links only need to carry the 6-character room code.
 */

export type ChessColor = "w" | "b";
export type ChessRole = "host" | "guest";
export type ChessRoomStatus = "waiting" | "playing" | "finished";
export type ChessResultReason =
  | "checkmate"
  | "resign"
  | "timeout"
  | "stalemate"
  | "repetition"
  | "insufficient"
  | "draw_agreed"
  | "draw";

export interface ChessChatMessage {
  id: string;
  sender: ChessColor;
  text: string;
  at: number;
}

export interface ChessRoom {
  id: string;
  hostToken: string;
  guestToken: string | null;
  hostColor: ChessColor;
  guestColor: ChessColor;
  colorPreference: "w" | "b" | "random";
  timeLimit: number; // 0 for untimed, otherwise minutes
  game: Chess;
  status: ChessRoomStatus;
  result: { winner: ChessColor | null; reason: ChessResultReason } | null;
  whiteTimeMs: number;
  blackTimeMs: number;
  turnStartedAt: number | null;
  drawOfferBy: ChessColor | null;
  takebackOfferBy: ChessColor | null;
  rematchOfferBy: ChessColor | null;
  chat: ChessChatMessage[];
  round: number;
  revision: number;
  createdAt: number;
  lastActive: number;
  timeoutTimer: ReturnType<typeof setTimeout> | null;
}

export interface ChessPublicState {
  roomId: string;
  revision: number;
  status: ChessRoomStatus;
  hostColor: ChessColor;
  guestColor: ChessColor;
  timeLimit: number;
  fen: string;
  pgn: string;
  history: string[];
  turn: ChessColor;
  check: boolean;
  result: { winner: ChessColor | null; reason: ChessResultReason } | null;
  whiteTimeMs: number;
  blackTimeMs: number;
  turnStartedAt: number | null;
  serverNow: number;
  drawOfferBy: ChessColor | null;
  takebackOfferBy: ChessColor | null;
  rematchOfferBy: ChessColor | null;
  chat: ChessChatMessage[];
  connected: { host: boolean; guest: boolean };
  round: number;
}

const rooms = new Map<string, ChessRoom>();

type SseSender = (state: ChessPublicState) => Promise<void> | void;
// roomId -> token -> open SSE connections
const roomSubscribers = new Map<string, Map<string, Set<SseSender>>>();

const ROOM_ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_ID_LENGTH = 6;
const MAX_ROOMS = 1000;
const MAX_STREAMS_PER_PLAYER = 5;
const MAX_TIME_CONTROL_MINUTES = 60;
const MAX_CHAT_MESSAGES = 100;
const MAX_CHAT_LENGTH = 500;
const MAX_TOKEN_LENGTH = 128;
const MAX_UNDO_PLIES = 6;
const ROOM_TTL_MS = 2 * 60 * 60 * 1000;

const ROOM_JOIN_RATE_LIMIT = rateLimiter(20, 60_000, "chess-room-join", () => ({
  error: "Too many join attempts. Please try again shortly.",
  code: "rate_limited",
}));
const ROOM_CREATE_RATE_LIMIT = rateLimiter(
  10,
  60_000,
  "chess-room-create",
  () => ({
    error: "Too many rooms created. Please try again shortly.",
    code: "rate_limited",
  }),
);

function generateRoomId(): string {
  let id = "";
  for (let i = 0; i < ROOM_ID_LENGTH; i++) {
    id += ROOM_ID_ALPHABET.charAt(crypto.randomInt(ROOM_ID_ALPHABET.length));
  }
  return id;
}

function generatePlayerToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

function oppositeColor(color: ChessColor): ChessColor {
  return color === "w" ? "b" : "w";
}

function playerToken(room: ChessRoom, role: ChessRole): string {
  return role === "host" ? room.hostToken : (room.guestToken ?? "");
}

function playerColor(room: ChessRoom, role: ChessRole): ChessColor {
  return role === "host" ? room.hostColor : room.guestColor;
}

function roleForToken(
  room: ChessRoom,
  token: string | undefined,
): ChessRole | null {
  if (!token) return null;
  if (token === room.hostToken) return "host";
  if (room.guestToken && token === room.guestToken) return "guest";
  return null;
}

function isPlayerConnected(room: ChessRoom, role: ChessRole): boolean {
  const token = playerToken(room, role);
  if (!token) return false;
  return (roomSubscribers.get(room.id)?.get(token)?.size ?? 0) > 0;
}

function serializeState(room: ChessRoom): ChessPublicState {
  return {
    roomId: room.id,
    revision: room.revision,
    status: room.status,
    hostColor: room.hostColor,
    guestColor: room.guestColor,
    timeLimit: room.timeLimit,
    fen: room.game.fen(),
    pgn: room.game.pgn(),
    history: room.game.history(),
    turn: room.game.turn(),
    check: room.game.isCheck(),
    result: room.result ? { ...room.result } : null,
    whiteTimeMs: room.whiteTimeMs,
    blackTimeMs: room.blackTimeMs,
    turnStartedAt: room.turnStartedAt,
    serverNow: Date.now(),
    drawOfferBy: room.drawOfferBy,
    takebackOfferBy: room.takebackOfferBy,
    rematchOfferBy: room.rematchOfferBy,
    chat: room.chat.slice(-MAX_CHAT_MESSAGES),
    connected: {
      host: isPlayerConnected(room, "host"),
      guest: isPlayerConnected(room, "guest"),
    },
    round: room.round,
  };
}

/**
 * Bumps the room revision, broadcasts the new snapshot to every open SSE
 * stream, and returns the snapshot for HTTP responses.
 */
function pushState(room: ChessRoom): ChessPublicState {
  room.revision += 1;
  room.lastActive = Date.now();
  const state = serializeState(room);
  const subscribers = roomSubscribers.get(room.id);
  if (subscribers) {
    for (const senders of subscribers.values()) {
      for (const sender of [...senders]) {
        try {
          void sender(state);
        } catch {
          // Connection is shutting down; onAbort will clean it up.
        }
      }
    }
  }
  return state;
}

function clearTurnTimer(room: ChessRoom) {
  if (room.timeoutTimer) {
    clearTimeout(room.timeoutTimer);
    room.timeoutTimer = null;
  }
}

function finishRoom(
  room: ChessRoom,
  winner: ChessColor | null,
  reason: ChessResultReason,
) {
  room.status = "finished";
  room.result = { winner, reason };
  room.turnStartedAt = null;
  room.drawOfferBy = null;
  room.takebackOfferBy = null;
  clearTurnTimer(room);
}

function activeClock(room: ChessRoom, color: ChessColor): number {
  return color === "w" ? room.whiteTimeMs : room.blackTimeMs;
}

function setActiveClock(room: ChessRoom, color: ChessColor, value: number) {
  if (color === "w") room.whiteTimeMs = Math.max(0, value);
  else room.blackTimeMs = Math.max(0, value);
}

function evaluateGameEnd(room: ChessRoom) {
  const game = room.game;
  if (game.isCheckmate()) {
    finishRoom(room, oppositeColor(game.turn()), "checkmate");
    return;
  }
  if (game.isDraw()) {
    let reason: ChessResultReason = "draw";
    if (game.isStalemate()) reason = "stalemate";
    else if (game.isThreefoldRepetition()) reason = "repetition";
    else if (game.isInsufficientMaterial()) reason = "insufficient";
    finishRoom(room, null, reason);
  }
}

/** Finishes the game if the player to move has already run out of time. */
function expireIfNeeded(room: ChessRoom): boolean {
  if (
    room.status !== "playing" ||
    room.timeLimit === 0 ||
    !room.turnStartedAt
  ) {
    return false;
  }
  const active = room.game.turn();
  const elapsed = Date.now() - room.turnStartedAt;
  const remaining = activeClock(room, active) - elapsed;
  if (remaining > 0) return false;

  setActiveClock(room, active, 0);
  finishRoom(room, oppositeColor(active), "timeout");
  pushState(room);
  return true;
}

function scheduleTurnTimeout(room: ChessRoom) {
  clearTurnTimer(room);
  if (
    room.status !== "playing" ||
    room.timeLimit === 0 ||
    !room.turnStartedAt
  ) {
    return;
  }

  const active = room.game.turn();
  const remaining =
    activeClock(room, active) - (Date.now() - room.turnStartedAt);
  const timer = setTimeout(
    () => {
      room.timeoutTimer = null;
      if (expireIfNeeded(room)) return;
      scheduleTurnTimeout(room);
    },
    Math.max(0, remaining) + 50,
  );
  // Do not keep the process alive purely for a chess clock.
  (timer as any).unref?.();
  room.timeoutTimer = timer;
}

function applyTakeback(room: ChessRoom, requester: ChessColor) {
  const turnBefore = room.game.turn();
  const minimumUndos = turnBefore === requester ? 2 : 1;
  let undos = 0;
  while (room.game.history().length > 0 && undos < MAX_UNDO_PLIES) {
    if (undos >= minimumUndos && room.game.turn() === requester) break;
    room.game.undo();
    undos += 1;
  }
}

function resetForRematch(room: ChessRoom) {
  const hostColor = room.guestColor;
  room.hostColor = hostColor;
  room.guestColor = oppositeColor(hostColor);
  room.game = new Chess();
  room.result = null;
  room.status = "playing";
  room.whiteTimeMs = room.timeLimit * 60_000;
  room.blackTimeMs = room.timeLimit * 60_000;
  room.turnStartedAt = room.timeLimit > 0 ? Date.now() : null;
  room.drawOfferBy = null;
  room.takebackOfferBy = null;
  room.rematchOfferBy = null;
  room.round += 1;
  scheduleTurnTimeout(room);
}

function parseRoomId(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase();
}

function readString(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.slice(0, maxLength) : "";
}

function readBool(value: unknown): boolean {
  return value === true;
}

function errorResponse(
  c: any,
  status: 400 | 403 | 404 | 409 | 500,
  code: string,
  message: string,
  room?: ChessRoom,
) {
  return c.json(
    {
      error: message,
      code,
      ...(room ? { state: serializeState(room) } : {}),
    },
    status,
  );
}

export const chessRouter = new Hono();

/**
 * POST /api/chess/room/create
 * Creates a server-hosted lobby and returns the host's private token.
 */
chessRouter.post("/room/create", ROOM_CREATE_RATE_LIMIT, async (c) => {
  try {
    if (rooms.size >= MAX_ROOMS) {
      return errorResponse(c, 500, "server_busy", "Server is busy. Please try again shortly.");
    }
    const body = await c.req.json().catch(() => ({}));
    const colorPreference =
      body?.colorPreference === "w" ||
      body?.colorPreference === "b" ||
      body?.colorPreference === "random"
        ? body.colorPreference
        : "random";
    const requestedTime =
      typeof body?.timeLimit === "number" ? Math.floor(body.timeLimit) : 0;
    const timeLimit = Math.max(
      0,
      Math.min(MAX_TIME_CONTROL_MINUTES, requestedTime),
    );

    const hostColor: ChessColor =
      colorPreference === "random"
        ? crypto.randomInt(2) === 0
          ? "w"
          : "b"
        : colorPreference;

    let roomId = generateRoomId();
    let attempts = 0;
    while (rooms.has(roomId) && attempts < 100) {
      roomId = generateRoomId();
      attempts += 1;
    }
    if (rooms.has(roomId)) {
      return errorResponse(
        c,
        500,
        "room_create_failed",
        "Could not create a room",
      );
    }

    const now = Date.now();
    const room: ChessRoom = {
      id: roomId,
      hostToken: generatePlayerToken(),
      guestToken: null,
      hostColor,
      guestColor: oppositeColor(hostColor),
      colorPreference,
      timeLimit,
      game: new Chess(),
      status: "waiting",
      result: null,
      whiteTimeMs: timeLimit * 60_000,
      blackTimeMs: timeLimit * 60_000,
      turnStartedAt: null,
      drawOfferBy: null,
      takebackOfferBy: null,
      rematchOfferBy: null,
      chat: [],
      round: 1,
      revision: 0,
      createdAt: now,
      lastActive: now,
      timeoutTimer: null,
    };
    rooms.set(roomId, room);

    return c.json({
      roomId,
      role: "host" as ChessRole,
      token: room.hostToken,
      color: room.hostColor,
      opponentColor: room.guestColor,
      timeLimit: room.timeLimit,
      state: serializeState(room),
    });
  } catch (err) {
    console.error("Failed to create chess room", err);
    return errorResponse(
      c,
      500,
      "room_create_failed",
      "Could not create a room",
    );
  }
});

/**
 * POST /api/chess/room/join
 * Joins a lobby by invite code, or resumes an existing seat with its token.
 */
chessRouter.post("/room/join", ROOM_JOIN_RATE_LIMIT, async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const roomId = parseRoomId(body?.roomId);
    const providedToken = readString(
      body?.playerId ?? body?.token,
      MAX_TOKEN_LENGTH,
    );

    if (roomId.length !== ROOM_ID_LENGTH) {
      return errorResponse(c, 400, "invalid_request", "Invalid room code");
    }

    const room = rooms.get(roomId);
    if (!room) {
      return errorResponse(c, 404, "room_not_found", "Room not found");
    }

    const existingRole = roleForToken(room, providedToken);
    if (existingRole) {
      room.lastActive = Date.now();
      const role = existingRole;
      return c.json({
        roomId,
        role,
        token: playerToken(room, role),
        color: playerColor(room, role),
        opponentColor: oppositeColor(playerColor(room, role)),
        timeLimit: room.timeLimit,
        state: serializeState(room),
      });
    }

    if (room.guestToken || room.status !== "waiting") {
      return errorResponse(c, 409, "room_full", "Room is already full");
    }

    const now = Date.now();
    room.guestToken = generatePlayerToken();
    room.status = "playing";
    room.turnStartedAt = now;
    scheduleTurnTimeout(room);
    const state = pushState(room);

    return c.json({
      roomId,
      role: "guest" as ChessRole,
      token: room.guestToken,
      color: room.guestColor,
      opponentColor: room.hostColor,
      timeLimit: room.timeLimit,
      state,
    });
  } catch (err) {
    console.error("Failed to join chess room", err);
    return errorResponse(c, 500, "room_join_failed", "Could not join the room");
  }
});

/**
 * GET /api/chess/room/:roomId?playerId=...
 * Returns the latest snapshot for a seated player (used as a fallback when
 * the SSE stream is unavailable).
 */
chessRouter.get("/room/:roomId", async (c) => {
  const roomId = parseRoomId(c.req.param("roomId"));
  const room = rooms.get(roomId);
  if (!room) {
    return errorResponse(c, 404, "room_not_found", "Room not found");
  }

  const role = roleForToken(room, c.req.query("playerId"));
  if (!role) {
    return errorResponse(
      c,
      403,
      "not_a_player",
      "You are not a player in this room",
    );
  }

  room.lastActive = Date.now();
  expireIfNeeded(room);
  return c.json({
    roomId,
    role,
    state: serializeState(room),
  });
});

/**
 * GET /api/chess/room/:roomId/events?playerId=...
 * SSE stream with the full room snapshot whenever anything changes.
 *
 * The room-scoped player token is passed as a query parameter because the
 * native EventSource API cannot set an Authorization header. It is not an
 * account credential and grants access only to this single room.
 */
chessRouter.get("/room/:roomId/events", async (c) => {
  const roomId = parseRoomId(c.req.param("roomId"));
  const token = readString(c.req.query("playerId"), MAX_TOKEN_LENGTH);

  const room = rooms.get(roomId);
  if (!room) {
    return errorResponse(c, 404, "room_not_found", "Room not found");
  }
  const role = roleForToken(room, token);
  if (!role) {
    return errorResponse(
      c,
      403,
      "not_a_player",
      "You are not a player in this room",
    );
  }
  if (
    (roomSubscribers.get(roomId)?.get(token)?.size ?? 0) >=
    MAX_STREAMS_PER_PLAYER
  ) {
    return c.json(
      { error: "Too many open connections for this player", code: "too_many_streams" },
      429,
    );
  }

  return streamSSE(c, async (stream) => {
    room.lastActive = Date.now();
    expireIfNeeded(room);

    let subscribers = roomSubscribers.get(roomId);
    if (!subscribers) {
      subscribers = new Map();
      roomSubscribers.set(roomId, subscribers);
    }
    let senders = subscribers.get(token);
    if (!senders) {
      senders = new Set();
      subscribers.set(token, senders);
    }

    const sender: SseSender = async (state) => {
      try {
        await stream.writeSSE({
          event: "state",
          data: JSON.stringify(state),
        });
      } catch {
        // Stream closed; the abort handler removes it.
      }
    };
    senders.add(sender);

    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      const currentSubscribers = roomSubscribers.get(roomId);
      const currentSenders = currentSubscribers?.get(token);
      currentSenders?.delete(sender);
      if (currentSenders && currentSenders.size === 0) {
        currentSubscribers?.delete(token);
      }
      if (currentSubscribers && currentSubscribers.size === 0) {
        roomSubscribers.delete(roomId);
      }
      const currentRoom = rooms.get(roomId);
      if (currentRoom) pushState(currentRoom);
    };

    try {
      await stream.writeSSE({
        event: "connected",
        data: JSON.stringify({
          roomId,
          role,
          status: room.status,
        }),
      });
      // Notify both sides that this player is online.
      pushState(room);
    } catch {
      cleanup();
      return;
    }

    stream.onAbort(cleanup);

    while (!stream.aborted) {
      await stream.sleep(25_000);
      // Keep the room alive while at least one player is connected.
      room.lastActive = Date.now();
      try {
        await stream.writeSSE({ event: "ping", data: "heartbeat" });
      } catch {
        break;
      }
    }

    cleanup();
  });
});

/**
 * POST /api/chess/room/:roomId/move
 * Validates and applies a move server-side, then broadcasts the new state.
 */
chessRouter.post("/room/:roomId/move", async (c) => {
  try {
    const roomId = parseRoomId(c.req.param("roomId"));
    const body = await c.req.json().catch(() => ({}));
    const room = rooms.get(roomId);
    if (!room) {
      return errorResponse(c, 404, "room_not_found", "Room not found");
    }

    const role = roleForToken(
      room,
      readString(body?.playerId ?? body?.token, MAX_TOKEN_LENGTH),
    );
    if (!role) {
      return errorResponse(
        c,
        403,
        "not_a_player",
        "You are not a player in this room",
        room,
      );
    }
    const color = playerColor(room, role);

    if (expireIfNeeded(room)) {
      return errorResponse(
        c,
        409,
        "game_finished",
        "The game has already ended",
        room,
      );
    }
    if (room.status !== "playing") {
      return errorResponse(
        c,
        409,
        "game_not_active",
        "The game is not active",
        room,
      );
    }
    if (room.game.turn() !== color) {
      return errorResponse(
        c,
        409,
        "not_your_turn",
        "It is not your turn",
        room,
      );
    }

    const now = Date.now();
    if (room.timeLimit > 0 && room.turnStartedAt) {
      const remaining = activeClock(room, color) - (now - room.turnStartedAt);
      if (remaining <= 0) {
        setActiveClock(room, color, 0);
        finishRoom(room, oppositeColor(color), "timeout");
        const state = pushState(room);
        return c.json({ error: "Time expired", code: "timeout", state }, 409);
      }
      setActiveClock(room, color, remaining);
    }

    const from = readString(body?.from, 2);
    const to = readString(body?.to, 2);
    const promotion = readString(body?.promotion, 1);
    if (from.length !== 2 || to.length !== 2) {
      return errorResponse(c, 400, "invalid_move", "Invalid move", room);
    }

    try {
      room.game.move({
        from,
        to,
        ...(promotion ? { promotion } : {}),
      });
    } catch {
      return errorResponse(c, 400, "invalid_move", "Invalid move", room);
    }

    if (room.timeLimit > 0) room.turnStartedAt = now;

    evaluateGameEnd(room);
    scheduleTurnTimeout(room);
    const state = pushState(room);
    return c.json({ ok: true, state });
  } catch (err) {
    console.error("Failed to apply chess move", err);
    return errorResponse(c, 500, "move_failed", "Could not apply the move");
  }
});

/**
 * POST /api/chess/room/:roomId/action
 * Chat, draw offers, takebacks, resignation and rematch handling.
 */
chessRouter.post("/room/:roomId/action", async (c) => {
  try {
    const roomId = parseRoomId(c.req.param("roomId"));
    const body = await c.req.json().catch(() => ({}));
    const room = rooms.get(roomId);
    if (!room) {
      return errorResponse(c, 404, "room_not_found", "Room not found");
    }

    const role = roleForToken(
      room,
      readString(body?.playerId ?? body?.token, MAX_TOKEN_LENGTH),
    );
    if (!role) {
      return errorResponse(
        c,
        403,
        "not_a_player",
        "You are not a player in this room",
        room,
      );
    }
    const color = playerColor(room, role);
    const action = readString(body?.action, 32);

    // Lazily settle a clock that ran out while no move arrived. Every action
    // below still performs its own state validation.
    expireIfNeeded(room);

    switch (action) {
      case "chat": {
        const text = readString(body?.text, MAX_CHAT_LENGTH).trim();
        if (!text) {
          return errorResponse(
            c,
            400,
            "invalid_request",
            "Message cannot be empty",
            room,
          );
        }
        room.chat.push({
          id: crypto.randomUUID(),
          sender: color,
          text,
          at: Date.now(),
        });
        if (room.chat.length > MAX_CHAT_MESSAGES) {
          room.chat = room.chat.slice(-MAX_CHAT_MESSAGES);
        }
        break;
      }

      case "draw_offer": {
        if (room.status !== "playing") {
          return errorResponse(
            c,
            409,
            "game_not_active",
            "The game is not active",
            room,
          );
        }
        if (room.drawOfferBy === color) {
          break;
        }
        room.drawOfferBy = color;
        break;
      }

      case "draw_response": {
        if (!room.drawOfferBy || room.drawOfferBy === color) {
          return errorResponse(
            c,
            409,
            "no_offer",
            "There is no draw offer to answer",
            room,
          );
        }
        const accepted = readBool(body?.accepted);
        room.drawOfferBy = null;
        if (accepted) {
          finishRoom(room, null, "draw_agreed");
        }
        break;
      }

      case "resign": {
        if (room.status !== "playing") {
          return errorResponse(
            c,
            409,
            "game_not_active",
            "The game is not active",
            room,
          );
        }
        finishRoom(room, oppositeColor(color), "resign");
        break;
      }

      case "takeback_offer": {
        if (room.status !== "playing" || room.game.history().length === 0) {
          return errorResponse(
            c,
            409,
            "game_not_active",
            "There is nothing to take back",
            room,
          );
        }
        if (room.takebackOfferBy === color) {
          break;
        }
        room.takebackOfferBy = color;
        break;
      }

      case "takeback_response": {
        if (!room.takebackOfferBy || room.takebackOfferBy === color) {
          return errorResponse(
            c,
            409,
            "no_offer",
            "There is no takeback request to answer",
            room,
          );
        }
        const requester = room.takebackOfferBy;
        const accepted = readBool(body?.accepted);
        room.takebackOfferBy = null;
        if (accepted && room.status === "playing") {
          applyTakeback(room, requester);
        }
        break;
      }

      case "rematch_offer": {
        if (room.status !== "finished") {
          return errorResponse(
            c,
            409,
            "game_not_finished",
            "The game is still in progress",
            room,
          );
        }
        if (room.rematchOfferBy === color) {
          break;
        }
        room.rematchOfferBy = color;
        break;
      }

      case "rematch_response": {
        if (
          room.status !== "finished" ||
          !room.rematchOfferBy ||
          room.rematchOfferBy === color
        ) {
          return errorResponse(
            c,
            409,
            "no_offer",
            "There is no rematch offer to answer",
            room,
          );
        }
        const accepted = readBool(body?.accepted);
        room.rematchOfferBy = null;
        if (accepted) {
          resetForRematch(room);
        }
        break;
      }

      case "leave": {
        if (room.status === "waiting" && role === "host") {
          clearTurnTimer(room);
          rooms.delete(roomId);
          const subscribers = roomSubscribers.get(roomId);
          roomSubscribers.delete(roomId);
          if (subscribers) {
            for (const senders of subscribers.values()) {
              for (const sender of [...senders]) {
                try {
                  void sender(serializeState(room));
                } catch {
                  // ignore closed streams
                }
              }
            }
          }
          return c.json({ ok: true, closed: true });
        }
        break;
      }

      default:
        return errorResponse(c, 400, "invalid_request", "Unknown action", room);
    }

    const state = pushState(room);
    return c.json({ ok: true, state });
  } catch (err) {
    console.error("Failed to handle chess action", err);
    return errorResponse(
      c,
      500,
      "action_failed",
      "Could not perform that action",
    );
  }
});

// Expire inactive rooms and their clocks/subscribers.
const cleanupTimer = setInterval(
  () => {
    const now = Date.now();
    for (const [id, room] of rooms.entries()) {
      if (now - room.lastActive > ROOM_TTL_MS) {
        clearTurnTimer(room);
        rooms.delete(id);
        roomSubscribers.delete(id);
      }
    }
  },
  15 * 60 * 1000,
);
(cleanupTimer as any).unref?.();
