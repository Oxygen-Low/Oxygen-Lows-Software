import { useEffect } from "react";
import { useAuth } from "@/hooks/useAuth";
import {
  hasLocalTrustpilotInvitation,
  isTrustpilotAvailable,
  markLocalTrustpilotInvitation,
  sendTrustpilotInvitation,
} from "@/lib/trustpilot";

/**
 * Queues the single Trustpilot review invitation for the signed-in user.
 * The server's persistent registry is authoritative, so an account/email can
 * only ever be invited once across browsers and devices.
 */
export function TrustpilotInvitation() {
  const { session } = useAuth();
  const userId = session?.user?.id;
  const token = session?.access_token;

  useEffect(() => {
    if (!userId || !token) return;
    if (hasLocalTrustpilotInvitation(userId)) return;
    if (!isTrustpilotAvailable()) return;

    let cancelled = false;

    const claimAndSend = async () => {
      try {
        const res = await fetch("/api/trustpilot/invitation", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        if (!res.ok) return;
        const json = await res.json();
        if (cancelled || !json?.shouldSend || !json?.invitation) return;
        if (sendTrustpilotInvitation(json.invitation)) {
          markLocalTrustpilotInvitation(userId);
        }
      } catch {
        // Best-effort: failures must never affect the app.
      }
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", claimAndSend, {
        once: true,
      });
      return () => {
        cancelled = true;
        document.removeEventListener("DOMContentLoaded", claimAndSend);
      };
    }

    void claimAndSend();
    return () => {
      cancelled = true;
    };
  }, [userId, token]);

  return null;
}
