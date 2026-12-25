/** @vitest-environment jsdom */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocalSession } from "@/lib/localSession";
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

describe("TrustpilotInvitation", () => {
  beforeEach(() => {
    localStorage.clear();
    delete (window as any).tp;
  });

  afterEach(() => {
    cleanup();
    delete (window as any).tp;
    localStorage.clear();
  });

  it("queues a createInvitation call with the signed-in user's details", async () => {
    setLocalSession(session);
    const tp = vi.fn();
    (window as any).tp = tp;

    render(<TrustpilotInvitation />);

    await waitFor(() => expect(tp).toHaveBeenCalledTimes(1));
    expect(tp).toHaveBeenCalledWith("createInvitation", {
      recipientEmail: "john@example.com",
      recipientName: "John Doe",
      referenceId: "OXLOW_USER_user-42",
      source: "InvitationScript",
    });
  });

  it("falls back to the username when no full name is set", async () => {
    setLocalSession({
      ...session,
      user: { ...session.user, user_metadata: {} },
    });
    const tp = vi.fn();
    (window as any).tp = tp;

    render(<TrustpilotInvitation />);

    await waitFor(() => expect(tp).toHaveBeenCalledTimes(1));
    expect(tp.mock.calls[0][1].recipientName).toBe("John");
  });

  it("does not queue an invitation for signed-out visitors", async () => {
    const tp = vi.fn();
    (window as any).tp = tp;

    render(<TrustpilotInvitation />);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(tp).not.toHaveBeenCalled();
  });

  it("does not queue when the Trustpilot script is unavailable", async () => {
    setLocalSession(session);

    render(<TrustpilotInvitation />);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(localStorage.getItem("trustpilot_invitation_sent:user-42")).toBeNull();
  });

  it("sends at most one invitation per account per browser", async () => {
    setLocalSession(session);
    const tp = vi.fn();
    (window as any).tp = tp;

    const first = render(<TrustpilotInvitation />);
    await waitFor(() => expect(tp).toHaveBeenCalledTimes(1));
    first.unmount();

    render(<TrustpilotInvitation />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(tp).toHaveBeenCalledTimes(1);
  });
});
