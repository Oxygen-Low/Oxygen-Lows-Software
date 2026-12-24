import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { db } from "@/lib/db";
import { getLocalSession } from "@/lib/localSession";
import { normalizeActivityPath } from "@shared/userActivity";

function createEventId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {}
  return `pv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Reports authenticated SPA page views. Mounted once inside the router.
 * Page views are best-effort and never block navigation.
 */
export function UserActivityTracker() {
  const location = useLocation();
  const [authVersion, setAuthVersion] = useState(0);
  const lastReportedPath = useRef<string | null>(null);

  useEffect(() => {
    const subscription = db.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
        lastReportedPath.current = null;
        setAuthVersion((value) => value + 1);
      }
    });
    const onStorage = (event: StorageEvent) => {
      if (event.key === "oxygen_auth_session") {
        lastReportedPath.current = null;
        setAuthVersion((value) => value + 1);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      subscription.data.subscription.unsubscribe();
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    const session = getLocalSession();
    const token = session?.access_token;
    if (!token) {
      lastReportedPath.current = null;
      return;
    }
    const path = normalizeActivityPath(location.pathname);
    if (!path) {
      lastReportedPath.current = null;
      return;
    }
    if (lastReportedPath.current === path) return;
    lastReportedPath.current = path;

    const eventId = createEventId();
    void fetch("/api/activity/page-view", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ path, eventId }),
      keepalive: true,
    }).catch(() => {
      // Analytics are best-effort; failures must never affect the page.
    });
  }, [location.pathname, authVersion]);

  return null;
}
