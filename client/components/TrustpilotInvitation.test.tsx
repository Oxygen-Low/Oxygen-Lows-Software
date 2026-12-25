/** @vitest-environment jsdom */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocalSession } from "@/lib/localSession";
import { clearTrustpilotInvitationRecord } from "@/lib/trustpilot";
import { TrustpilotInvitation } from "./TrustpilotInvitation";

const session = {
  access_token: "user-token",
  token_type: "bearer",
  user: {
    id: "user-42",
    email: "John@Example.com",
    username: "John",
    user_metadata: { full_name: "John Doe" },
  },
};

const invitation = {
  recipientEmail: "john@example.com",
  recipientName: "John Doe",
  referenceId: "OXLOW_USER_user-42",
  source: "InvitationScript",
};

describe("TrustpilotInvitation", () => {
  beforeEach(() => {
    localStorage.clear();
    delete (window as any).tp;
  });

  afterEach(() => {
    cleanup();
    delete (window as any).tp;
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("claims the invitation from the server and queues it with Trustpilot", async () => {
    setLocalSession(session);
    const tp = vi.fn();
    (window as any).tp = tp;
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        Response.json({ shouldSend: true, invitation }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<TrustpilotInvitation />);

    await waitFor(() => expect(tp).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/trustpilot/invitation",
      expect.objectContaining({
        method: "POST",
        headers: { Authorization: "Bearer user-token" },
      }),
    );
    expect(tp).toHaveBeenCalledWith("createInvitation", invitation);
    expect(localStorage.getItem("trustpilot_invitation_v2:user-42")).toBe("1");
  });

  it("does not queue when the server says the invitation was already claimed", async () => {
    setLocalSession(session);
    const tp = vi.fn();
    (window as any).tp = tp;
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        Response.json({ shouldSend: false, reason: "already-sent" }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<TrustpilotInvitation />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(tp).not.toHaveBeenCalled();
    expect(localStorage.getItem("trustpilot_invitation_v2:user-42")).toBeNull();
  });

  it("does not call the server for signed-out visitors", async () => {
    const tp = vi.fn();
    (window as any).tp = tp;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(<TrustpilotInvitation />);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tp).not.toHaveBeenCalled();
  });

  it("does not claim when the Trustpilot script is unavailable", async () => {
    setLocalSession(session);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(<TrustpilotInvitation />);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        String(url).includes("/api/trustpilot/invitation"),
      ),
    ).toHaveLength(0);
  });

  it("sends at most one invitation per account per browser", async () => {
    setLocalSession(session);
    const tp = vi.fn();
    (window as any).tp = tp;
    const fetchMock = vi
      .fn()
      .mockResolvedValue(Response.json({ shouldSend: true, invitation }));
    vi.stubGlobal("fetch", fetchMock);

    const first = render(<TrustpilotInvitation />);
    await waitFor(() => expect(tp).toHaveBeenCalledTimes(1));
    first.unmount();

    clearTrustpilotInvitationRecord("other-user");
    render(<TrustpilotInvitation />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(tp).toHaveBeenCalledTimes(1);
    const invitationCalls = fetchMock.mock.calls.filter(([url]) =>
      String(url).includes("/api/trustpilot/invitation"),
    );
    expect(invitationCalls).toHaveLength(1);
  });
});
