import { useEffect } from "react";
import { useAuth } from "@/hooks/useAuth";
import { sendTrustpilotInvitation } from "@/lib/trustpilot";

/**
 * Queues a Trustpilot review invitation for the signed-in user once per
 * account/browser. Mounted once inside the app shell.
 */
export function TrustpilotInvitation() {
  const { session } = useAuth();
  const user = session?.user;
  const userId = user?.id;
  const email = user?.email;
  const username = user?.username;
  const fullName = user?.user_metadata?.full_name;

  useEffect(() => {
    if (!userId) return;

    const invite = () => {
      sendTrustpilotInvitation({
        id: userId,
        email,
        username,
        fullName,
      });
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", invite, { once: true });
      return () => document.removeEventListener("DOMContentLoaded", invite);
    }

    invite();
  }, [userId, email, username, fullName]);

  return null;
}
