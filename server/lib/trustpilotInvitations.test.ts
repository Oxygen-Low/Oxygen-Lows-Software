import { describe, expect, it } from "vitest";
import {
  claimTrustpilotInvitation,
  getTrustpilotInvitationRecordForTests,
  hasTrustpilotInvitationBeenSent,
} from "./trustpilotInvitations.ts";

describe("Trustpilot invitation registry", () => {
  it("persists the claim and prevents duplicate claims by user or email", () => {
    const userId = "registry-user-1";
    const email = "Registry@Example.com";

    expect(
      hasTrustpilotInvitationBeenSent({ userId, email }),
    ).toBe(false);
    expect(claimTrustpilotInvitation({ userId, email })).toBe(true);
    expect(hasTrustpilotInvitationBeenSent({ userId, email })).toBe(true);
    expect(claimTrustpilotInvitation({ userId, email })).toBe(false);
    expect(
      claimTrustpilotInvitation({
        userId: "another-user",
        email: "registry@example.com",
      }),
    ).toBe(false);
    expect(
      claimTrustpilotInvitation({
        userId,
        email: "different@example.com",
      }),
    ).toBe(false);

    const record = getTrustpilotInvitationRecordForTests(userId);
    expect(record).toMatchObject({
      userId,
      email: "registry@example.com",
    });
    expect(typeof record?.sentAt).toBe("string");
  });

  it("rejects claims without both a user id and a valid email", () => {
    expect(
      claimTrustpilotInvitation({ userId: "u1", email: "" }),
    ).toBe(false);
    expect(
      claimTrustpilotInvitation({ userId: "", email: "a@example.com" }),
    ).toBe(false);
  });
});
