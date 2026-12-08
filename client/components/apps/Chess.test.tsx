/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
  act,
} from "@testing-library/react";
import { ChessApp } from "./Chess";
import { LanguageProvider } from "@/contexts/LanguageContext";

global.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function makeState(overrides: Record<string, unknown> = {}) {
  return {
    roomId: "ABC123",
    revision: 1,
    status: "playing",
    hostColor: "w",
    guestColor: "b",
    timeLimit: 5,
    fen: START_FEN,
    pgn: "",
    history: [],
    turn: "w",
    check: false,
    result: null,
    whiteTimeMs: 300000,
    blackTimeMs: 300000,
    turnStartedAt: Date.now(),
    serverNow: Date.now(),
    drawOfferBy: null,
    takebackOfferBy: null,
    rematchOfferBy: null,
    chat: [],
    connected: { host: true, guest: true },
    round: 1,
    ...overrides,
  };
}

beforeEach(() => {
  window.Element.prototype.getBoundingClientRect = () => ({
    width: 50,
    height: 50,
    top: 0,
    left: 0,
    bottom: 50,
    right: 50,
    x: 0,
    y: 0,
    toJSON: () => {},
  });
  localStorage.clear();
  (globalThis as any).EventSource = undefined;
  window.history.replaceState({}, "", "/");
});

describe("ChessApp Component", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("renders ChessApp header, status, control buttons, and move history", () => {
    render(
      <LanguageProvider>
        <ChessApp />
      </LanguageProvider>,
    );

    expect(screen.getByText("Play vs AI")).toBeDefined();
    expect(screen.getByText("Status")).toBeDefined();
    expect(screen.getByText("Your Turn")).toBeDefined();
    expect(screen.getByText("White to move")).toBeDefined();
    expect(screen.getByRole("button", { name: /Play White/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /Play Black/i })).toBeDefined();
    expect(screen.getByText("Move History")).toBeDefined();
    expect(screen.getByText("No moves yet")).toBeDefined();
  });

  it("handles clicking on squares and making a move", async () => {
    render(
      <LanguageProvider>
        <ChessApp />
      </LanguageProvider>,
    );

    // Initial state: White to move
    expect(screen.getByText("White to move")).toBeDefined();

    // Click e2 square to select pawn
    const e2Square = document.querySelector('[data-square="e2"]');
    if (e2Square) {
      fireEvent.click(e2Square);

      // Click e4 square to make move
      const e4Square = document.querySelector('[data-square="e4"]');
      if (e4Square) {
        fireEvent.click(e4Square);
      }
    }

    // AI thinking state or AI makes response after timer
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
  });

  it("allows resetting game and playing as Black, triggering AI first move", async () => {
    render(
      <LanguageProvider>
        <ChessApp />
      </LanguageProvider>,
    );

    const playBlackBtn = screen.getByRole("button", { name: /Play Black/i });
    fireEvent.click(playBlackBtn);

    // Turn is now White (which is AI)
    expect(screen.getByText("AI Thinking...")).toBeDefined();

    // Advance timer to let AI make its move
    await act(async () => {
      vi.advanceTimersByTime(600);
    });

    // After AI plays White's move, it becomes Black's turn (Your Turn)
    await waitFor(() => {
      expect(screen.getByText("Your Turn")).toBeDefined();
      expect(screen.getByText("Black to move")).toBeDefined();
    });

    // Move history should contain the AI move (e.g. 1. e4 or d4 or Nf3 etc.)
    expect(screen.queryByText("No moves yet")).toBeNull();
  });

  it("resets move history and state when clicking Play White", async () => {
    render(
      <LanguageProvider>
        <ChessApp />
      </LanguageProvider>,
    );

    // Switch to Black to get 1 move from AI
    fireEvent.click(screen.getByRole("button", { name: /Play Black/i }));
    await act(async () => {
      vi.advanceTimersByTime(600);
    });

    expect(screen.queryByText("No moves yet")).toBeNull();

    // Reset to White
    fireEvent.click(screen.getByRole("button", { name: /Play White/i }));

    expect(screen.getByText("Your Turn")).toBeDefined();
    expect(screen.getByText("White to move")).toBeDefined();
    expect(screen.getByText("No moves yet")).toBeDefined();
  });

  it("switches to Play Online tab and renders the multiplayer lobby", async () => {
    render(
      <LanguageProvider>
        <ChessApp />
      </LanguageProvider>,
    );

    const onlineTabBtn = screen.getByRole("button", { name: /Play Online/i });
    fireEvent.click(onlineTabBtn);

    expect(screen.getAllByText("Create Game")[0]).toBeDefined();
    expect(screen.getAllByText("Join Game")[0]).toBeDefined();
    expect(screen.getByText("Time Control")).toBeDefined();
    expect(screen.getByText("Room Code")).toBeDefined();
    expect(screen.getByPlaceholderText(/Enter 6-character/i)).toBeDefined();
  });

  it("creates a hosted room and shows the waiting screen with an invite code", async () => {
    const mockRoomId = "XYZ789";
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes("/api/chess/room/create")) {
        return {
          ok: true,
          json: async () => ({
            roomId: mockRoomId,
            role: "host",
            token: "host-token",
            color: "w",
            opponentColor: "b",
            timeLimit: 5,
            state: makeState({
              roomId: mockRoomId,
              status: "waiting",
              turnStartedAt: null,
            }),
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    render(
      <LanguageProvider>
        <ChessApp />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Play Online/i }));

    const createBtn = screen.getAllByRole("button", {
      name: /Create Game/i,
    })[0];
    await act(async () => {
      fireEvent.click(createBtn);
    });

    expect(
      screen.getByText("Waiting for opponent to connect..."),
    ).toBeDefined();
    expect(screen.getByText(mockRoomId)).toBeDefined();
    expect(screen.getByRole("button", { name: /Copy Link/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /Leave Room/i })).toBeDefined();
    // The host seat is stored so the game can be resumed after a refresh.
    expect(localStorage.getItem(`chess.online.seat.${mockRoomId}`)).toContain(
      "host-token",
    );
  });

  it("joins a hosted room and enters the playing view", async () => {
    const mockRoomId = "ABC123";
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes("/api/chess/room/join")) {
        return {
          ok: true,
          json: async () => ({
            roomId: mockRoomId,
            role: "guest",
            token: "guest-token",
            color: "b",
            opponentColor: "w",
            timeLimit: 5,
            state: makeState({ roomId: mockRoomId }),
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    render(
      <LanguageProvider>
        <ChessApp />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Play Online/i }));

    const codeInput = screen.getByPlaceholderText(/Enter 6-character/i);
    fireEvent.change(codeInput, { target: { value: mockRoomId } });

    const joinBtn = screen.getByRole("button", { name: /^Join$/i });
    await act(async () => {
      fireEvent.click(joinBtn);
    });

    // In playing state
    expect(screen.getByText("Offer Draw")).toBeDefined();
    expect(screen.getByText("Takeback")).toBeDefined();
    expect(screen.getByText("Resign")).toBeDefined();
    expect(screen.getByText("Chat")).toBeDefined();
    expect(screen.getByText("You")).toBeDefined();
    expect(screen.getByText("Opponent")).toBeDefined();
  });

  it("auto-joins the room from an invite link query parameter", async () => {
    const mockRoomId = "INV123";
    window.history.replaceState({}, "", `/?room=${mockRoomId}`);
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes("/api/chess/room/join")) {
        return {
          ok: true,
          json: async () => ({
            roomId: mockRoomId,
            role: "guest",
            token: "guest-token",
            color: "w",
            opponentColor: "b",
            timeLimit: 0,
            state: makeState({ roomId: mockRoomId, timeLimit: 0 }),
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    render(
      <LanguageProvider>
        <ChessApp />
      </LanguageProvider>,
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/chess/room/join",
        expect.objectContaining({
          method: "POST",
          body: expect.stringContaining(mockRoomId),
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByText("Offer Draw")).toBeDefined();
    });
  });

  it("shows a friendly error when the invite code is unknown", async () => {
    global.fetch = vi.fn().mockImplementation(async () => ({
      ok: false,
      json: async () => ({
        error: "Room not found",
        code: "room_not_found",
      }),
    }));

    render(
      <LanguageProvider>
        <ChessApp />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Play Online/i }));
    const codeInput = screen.getByPlaceholderText(/Enter 6-character/i);
    fireEvent.change(codeInput, { target: { value: "ZZZZZZ" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Join$/i }));
    });

    expect(
      screen.getByText("Room not found. Check the invite code."),
    ).toBeDefined();
  });
});
