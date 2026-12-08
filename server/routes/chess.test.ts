import { describe, it, expect } from "vitest";
import { Hono } from "hono";
import { chessRouter } from "./chess.ts";

const app = new Hono();
app.route("/api/chess", chessRouter);

function post(path: string, body: unknown) {
  return app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function createRoom(overrides: Record<string, unknown> = {}) {
  const res = await post("/api/chess/room/create", {
    colorPreference: "w",
    timeLimit: 0,
    ...overrides,
  });
  expect(res.status).toBe(200);
  return res.json();
}

async function joinRoom(roomId: string, playerId?: string) {
  return post("/api/chess/room/join", { roomId, playerId });
}

describe("Chess Multiplayer Server Rooms", () => {
  it("creates a hosted room with a host token and waiting state", async () => {
    const data = await createRoom({ timeLimit: 10 });

    expect(data.roomId).toHaveLength(6);
    expect(data.role).toBe("host");
    expect(data.color).toBe("w");
    expect(data.opponentColor).toBe("b");
    expect(data.token).toEqual(expect.any(String));
    expect(data.token.length).toBeGreaterThan(20);
    expect(data.timeLimit).toBe(10);
    expect(data.state.status).toBe("waiting");
    expect(data.state.fen).toContain(" w ");
    expect(data.state.whiteTimeMs).toBe(600_000);
  });

  it("joins a hosted room as the guest with the opposite color", async () => {
    const room = await createRoom();
    const res = await joinRoom(room.roomId);

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.roomId).toBe(room.roomId);
    expect(data.role).toBe("guest");
    expect(data.color).toBe("b");
    expect(data.opponentColor).toBe("w");
    expect(data.state.status).toBe("playing");
    expect(data.state.turn).toBe("w");
    expect(data.state.turnStartedAt).toEqual(expect.any(Number));
  });

  it("resumes an existing seat instead of treating it as a third player", async () => {
    const room = await createRoom();
    const joined = await joinRoom(room.roomId);
    const guest = await joined.json();

    const res = await joinRoom(room.roomId, guest.token);
    expect(res.status).toBe(200);
    const resumed = await res.json();
    expect(resumed.role).toBe("guest");
    expect(resumed.color).toBe("b");
    expect(resumed.state.status).toBe("playing");

    const hostRes = await joinRoom(room.roomId, room.token);
    const host = await hostRes.json();
    expect(host.role).toBe("host");
    expect(host.color).toBe("w");
  });

  it("rejects a third player once both seats are taken", async () => {
    const room = await createRoom();
    await joinRoom(room.roomId);

    const res = await joinRoom(room.roomId);
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.code).toBe("room_full");
  });

  it("returns 404 for an unknown invite code", async () => {
    const res = await joinRoom("ZZZZZZ");
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.code).toBe("room_not_found");
  });

  it("applies legal moves and enforces turn ownership", async () => {
    const room = await createRoom();
    const joined = await joinRoom(room.roomId);
    const guest = await joined.json();

    const hostMove = await post(`/api/chess/room/${room.roomId}/move`, {
      playerId: room.token,
      from: "e2",
      to: "e4",
    });
    expect(hostMove.status).toBe(200);
    const afterHost = (await hostMove.json()).state;
    expect(afterHost.history).toEqual(["e4"]);
    expect(afterHost.turn).toBe("b");

    // Host cannot move twice.
    const outOfTurn = await post(`/api/chess/room/${room.roomId}/move`, {
      playerId: room.token,
      from: "d2",
      to: "d4",
    });
    expect(outOfTurn.status).toBe(409);
    expect((await outOfTurn.json()).code).toBe("not_your_turn");

    const guestMove = await post(`/api/chess/room/${room.roomId}/move`, {
      playerId: guest.token,
      from: "e7",
      to: "e5",
    });
    expect(guestMove.status).toBe(200);
    const afterGuest = (await guestMove.json()).state;
    expect(afterGuest.history).toEqual(["e4", "e5"]);
    expect(afterGuest.turn).toBe("w");
  });

  it("rejects invalid moves and players without a seat", async () => {
    const room = await createRoom();
    await joinRoom(room.roomId);

    const invalid = await post(`/api/chess/room/${room.roomId}/move`, {
      playerId: room.token,
      from: "e2",
      to: "e5",
    });
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).code).toBe("invalid_move");

    const outsider = await post(`/api/chess/room/${room.roomId}/move`, {
      playerId: "not-a-real-token",
      from: "e2",
      to: "e4",
    });
    expect(outsider.status).toBe(403);
    expect((await outsider.json()).code).toBe("not_a_player");
  });

  it("handles a draw offer and acceptance", async () => {
    const room = await createRoom();
    const joined = await joinRoom(room.roomId);
    const guest = await joined.json();

    const offer = await post(`/api/chess/room/${room.roomId}/action`, {
      playerId: room.token,
      action: "draw_offer",
    });
    expect(offer.status).toBe(200);
    expect((await offer.json()).state.drawOfferBy).toBe("w");

    const accept = await post(`/api/chess/room/${room.roomId}/action`, {
      playerId: guest.token,
      action: "draw_response",
      accepted: true,
    });
    expect(accept.status).toBe(200);
    const state = (await accept.json()).state;
    expect(state.status).toBe("finished");
    expect(state.result).toEqual({ winner: null, reason: "draw_agreed" });
  });

  it("handles resignation and rematch color swapping", async () => {
    const room = await createRoom();
    const joined = await joinRoom(room.roomId);
    const guest = await joined.json();

    const resign = await post(`/api/chess/room/${room.roomId}/action`, {
      playerId: guest.token,
      action: "resign",
    });
    expect(resign.status).toBe(200);
    const finished = (await resign.json()).state;
    expect(finished.status).toBe("finished");
    expect(finished.result).toEqual({ winner: "w", reason: "resign" });

    const offer = await post(`/api/chess/room/${room.roomId}/action`, {
      playerId: room.token,
      action: "rematch_offer",
    });
    expect(offer.status).toBe(200);

    const response = await post(`/api/chess/room/${room.roomId}/action`, {
      playerId: guest.token,
      action: "rematch_response",
      accepted: true,
    });
    expect(response.status).toBe(200);
    const rematch = (await response.json()).state;
    expect(rematch.status).toBe("playing");
    expect(rematch.result).toBeNull();
    expect(rematch.hostColor).toBe("b");
    expect(rematch.guestColor).toBe("w");
    expect(rematch.history).toEqual([]);
    expect(rematch.round).toBe(2);
  });

  it("stores chat messages in the room snapshot", async () => {
    const room = await createRoom();
    const joined = await joinRoom(room.roomId);
    const guest = await joined.json();

    const res = await post(`/api/chess/room/${room.roomId}/action`, {
      playerId: guest.token,
      action: "chat",
      text: "Good luck!",
    });
    expect(res.status).toBe(200);
    const state = (await res.json()).state;
    expect(state.chat).toHaveLength(1);
    expect(state.chat[0]).toMatchObject({
      sender: "b",
      text: "Good luck!",
    });
  });

  it("serves state snapshots only to seated players", async () => {
    const room = await createRoom();
    await joinRoom(room.roomId);

    const publicRes = await app.request(`/api/chess/room/${room.roomId}`);
    expect(publicRes.status).toBe(403);

    const hostRes = await app.request(
      `/api/chess/room/${room.roomId}?playerId=${encodeURIComponent(room.token)}`,
    );
    expect(hostRes.status).toBe(200);
    const data = await hostRes.json();
    expect(data.role).toBe("host");
    expect(data.state.roomId).toBe(room.roomId);
  });
});
