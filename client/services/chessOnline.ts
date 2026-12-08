/**
 * Client for server-hosted multiplayer chess.
 *
 * Moves and actions are sent over HTTP; the room snapshot arrives through an
 * SSE stream. There is no peer-to-peer or WebRTC dependency, so games work on
 * restrictive networks and can resume after a refresh.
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

export interface ChessOnlineChatMessage {
  id: string;
  sender: ChessColor;
  text: string;
  at: number;
}

export interface ChessOnlineState {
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
  chat: ChessOnlineChatMessage[];
  connected: { host: boolean; guest: boolean };
  round: number;
}

export interface ChessRoomSession {
  roomId: string;
  role: ChessRole;
  token: string;
  color: ChessColor;
  opponentColor: ChessColor;
  timeLimit: number;
  state: ChessOnlineState;
}

export interface ChessOnlineCallbacks {
  onState: (state: ChessOnlineState) => void;
  onConnectionChange?: (connected: boolean) => void;
  onError?: (message: string, code?: string) => void;
}

export class ChessOnlineApiError extends Error {
  code: string;
  state?: ChessOnlineState;

  constructor(
    message: string,
    code = "request_failed",
    state?: ChessOnlineState,
  ) {
    super(message);
    this.name = "ChessOnlineApiError";
    this.code = code;
    this.state = state;
  }
}

interface StoredSeat {
  token: string;
  role: ChessRole;
}

const STORAGE_PREFIX = "chess.online.seat.";

function readStoredSeat(roomId: string): StoredSeat | null {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${roomId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.token === "string" &&
      (parsed.role === "host" || parsed.role === "guest")
    ) {
      return { token: parsed.token, role: parsed.role };
    }
  } catch {
    // Storage can be unavailable in private mode.
  }
  return null;
}

function writeStoredSeat(roomId: string, seat: StoredSeat) {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${roomId}`, JSON.stringify(seat));
  } catch {
    // Ignore quota/privacy failures.
  }
}

function clearStoredSeat(roomId: string) {
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${roomId}`);
  } catch {
    // Ignore.
  }
}

async function readJson(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

export class ChessOnlineManager {
  private roomId = "";
  private token = "";
  private role: ChessRole = "host";
  private eventSource: EventSource | null = null;
  private lastRevision = -1;
  private callbacks: ChessOnlineCallbacks;

  constructor(callbacks: ChessOnlineCallbacks) {
    this.callbacks = callbacks;
  }

  public getRoomId(): string {
    return this.roomId;
  }

  public getRole(): ChessRole {
    return this.role;
  }

  public getToken(): string {
    return this.token;
  }

  public isActive(): boolean {
    return Boolean(this.roomId && this.token);
  }

  /**
   * Creates a lobby on the server. The response contains the private seat
   * token that lets this browser resume the game later.
   */
  async createRoom(
    colorPreference: ChessColor | "random",
    timeLimit: number,
  ): Promise<ChessRoomSession> {
    this.cleanup();
    const res = await fetch("/api/chess/room/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ colorPreference, timeLimit }),
    });
    const data = await readJson(res);
    if (!res.ok) {
      throw new ChessOnlineApiError(
        data.error || "Failed to create room",
        data.code || "room_create_failed",
      );
    }
    return this.activateSession(data);
  }

  /**
   * Joins a room by invite code. If this browser already has a seat for the
   * room, the stored token is sent so the player resumes instead of taking a
   * second seat.
   */
  async joinRoom(roomId: string): Promise<ChessRoomSession> {
    this.cleanup();
    const cleanRoomId = roomId.trim().toUpperCase();
    const stored = readStoredSeat(cleanRoomId);
    const res = await fetch("/api/chess/room/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roomId: cleanRoomId,
        ...(stored ? { playerId: stored.token } : {}),
      }),
    });
    const data = await readJson(res);
    if (!res.ok) {
      if (data.code === "room_not_found" || data.code === "room_full") {
        clearStoredSeat(cleanRoomId);
      }
      throw new ChessOnlineApiError(
        data.error || "Failed to join room",
        data.code || "room_join_failed",
        data.state,
      );
    }
    return this.activateSession(data);
  }

  private activateSession(data: any): ChessRoomSession {
    this.roomId = String(data.roomId);
    this.token = String(data.token);
    this.role = data.role === "guest" ? "guest" : "host";
    this.lastRevision = -1;

    writeStoredSeat(this.roomId, { token: this.token, role: this.role });

    const state = data.state as ChessOnlineState;
    if (state) this.applyState(state, true);
    this.startEvents();

    return {
      roomId: this.roomId,
      role: this.role,
      token: this.token,
      color: data.color,
      opponentColor: data.opponentColor,
      timeLimit: data.timeLimit,
      state,
    };
  }

  private startEvents() {
    if (typeof EventSource === "undefined" || !this.roomId || !this.token) {
      return;
    }

    const source = new EventSource(
      `/api/chess/room/${encodeURIComponent(this.roomId)}/events?playerId=${encodeURIComponent(this.token)}`,
    );
    this.eventSource = source;

    source.addEventListener("connected", () => {
      this.callbacks.onConnectionChange?.(true);
    });

    source.addEventListener("state", (event) => {
      try {
        const state = JSON.parse((event as MessageEvent).data);
        this.applyState(state);
      } catch {
        // Ignore malformed frames; the next snapshot will resync.
      }
    });

    source.onopen = () => {
      this.callbacks.onConnectionChange?.(true);
    };

    source.onerror = () => {
      // EventSource reconnects automatically. Keep the room active while it
      // retries so the player can continue after a network blip.
      this.callbacks.onConnectionChange?.(false);
    };
  }

  private applyState(state: ChessOnlineState, force = false) {
    if (!state || typeof state.revision !== "number") return;
    if (!force && state.revision < this.lastRevision) return;
    this.lastRevision = state.revision;
    this.callbacks.onState(state);
  }

  /**
   * Sends a move to the authoritative server. The response snapshot is
   * applied immediately; the SSE broadcast updates the opponent.
   */
  async sendMove(move: {
    from: string;
    to: string;
    promotion?: string;
  }): Promise<void> {
    if (!this.roomId || !this.token) return;
    const res = await fetch(
      `/api/chess/room/${encodeURIComponent(this.roomId)}/move`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playerId: this.token,
          ...move,
        }),
      },
    );
    const data = await readJson(res);
    if (data.state) this.applyState(data.state);
    if (!res.ok) {
      throw new ChessOnlineApiError(
        data.error || "Move rejected",
        data.code || "move_failed",
        data.state,
      );
    }
  }

  /**
   * Sends a chat message, draw/takeback/rematch response, or resignation.
   */
  async sendAction(action: Record<string, unknown>): Promise<void> {
    if (!this.roomId || !this.token) return;
    const res = await fetch(
      `/api/chess/room/${encodeURIComponent(this.roomId)}/action`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playerId: this.token,
          ...action,
        }),
      },
    );
    const data = await readJson(res);
    if (data.state) this.applyState(data.state);
    if (!res.ok) {
      throw new ChessOnlineApiError(
        data.error || "Action rejected",
        data.code || "action_failed",
        data.state,
      );
    }
  }

  /** Best-effort notification that the player is leaving the lobby. */
  async leaveRoom(): Promise<void> {
    if (!this.roomId || !this.token) return;
    const roomId = this.roomId;
    const token = this.token;
    this.cleanup();
    try {
      await fetch(`/api/chess/room/${encodeURIComponent(roomId)}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerId: token, action: "leave" }),
      });
    } catch {
      // Leaving is best-effort; the room expires on its own.
    }
  }

  /** Closes the live connection but keeps the stored seat for a later resume. */
  public cleanup() {
    if (this.eventSource) {
      try {
        this.eventSource.close();
      } catch {
        // Ignore.
      }
      this.eventSource = null;
    }
    this.callbacks.onConnectionChange?.(false);
    this.roomId = "";
    this.token = "";
    this.role = "host";
    this.lastRevision = -1;
  }
}
