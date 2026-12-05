import { Hono } from "hono";
import { resolveUserFromToken } from "../lib/auth.ts";
import {
  getProfileByUserId,
  queryTable,
  updateTable,
} from "../lib/dataStore.ts";
import {
  ADMIN_STATUS_TRANSITIONS,
  isServiceScanType,
  isServiceStatus,
  serializeServiceRequest,
  type ServiceStatus,
} from "../lib/serviceRequests.ts";

export const adminServicesRouter = new Hono();

adminServicesRouter.use("*", async (c, next) => {
  const authHeader = c.req.header("Authorization");
  const token = authHeader?.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : null;
  if (!token) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  const user = await resolveUserFromToken(token);
  if (!user) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  if (user.role !== "admin" && String(user.id) !== "1") {
    return c.json({ error: "Forbidden: Admin access required" }, 403);
  }

  c.set("user" as any, user);
  await next();
});

function withProfile(row: any) {
  const profile = row?.user_id
    ? getProfileByUserId(row.user_id)
    : null;
  return {
    ...serializeServiceRequest(row),
    profiles: profile
      ? {
          user_id: profile.user_id || profile.id,
          username: profile.username,
          avatar_url: profile.avatar_url,
        }
      : null,
  };
}

adminServicesRouter.get("/requests", async (c) => {
  try {
    const status = c.req.query("status");
    const scanType = c.req.query("type");

    if (status && !isServiceStatus(status)) {
      return c.json({ error: "Invalid status filter" }, 400);
    }
    if (scanType && !isServiceScanType(scanType)) {
      return c.json({ error: "Invalid scan type filter" }, 400);
    }

    const filters: any[] = [];
    if (status) {
      filters.push({ field: "status", operator: "eq", value: status });
    }
    if (scanType) {
      filters.push({ field: "scan_type", operator: "eq", value: scanType });
    }

    const requests = queryTable({
      table: "service_requests",
      filters: filters.length > 0 ? filters : undefined,
      order: { column: "created_at", ascending: false },
    });

    return c.json({
      requests: (requests || []).map(withProfile),
    });
  } catch (error: any) {
    console.error("Error listing service requests:", error);
    return c.json({ error: "Internal server error" }, 500);
  }
});

adminServicesRouter.get("/requests/:id", async (c) => {
  try {
    const id = c.req.param("id");
    const requests = queryTable({
      table: "service_requests",
      filters: [{ field: "id", operator: "eq", value: id }],
    });
    const request = requests && requests[0];
    if (!request) {
      return c.json({ error: "Service request not found" }, 404);
    }

    return c.json({ request: withProfile(request) });
  } catch (error: any) {
    console.error("Error fetching service request:", error);
    return c.json({ error: "Internal server error" }, 500);
  }
});

adminServicesRouter.patch("/requests/:id/status", async (c) => {
  try {
    const admin: any = c.get("user" as any);
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    const nextStatus = body?.status;

    if (!isServiceStatus(nextStatus)) {
      return c.json({ error: "Invalid status" }, 400);
    }

    const requests = queryTable({
      table: "service_requests",
      filters: [{ field: "id", operator: "eq", value: id }],
    });
    const request = requests && requests[0];
    if (!request) {
      return c.json({ error: "Service request not found" }, 404);
    }

    const currentStatus = (request.status || "pending") as ServiceStatus;
    const allowed = ADMIN_STATUS_TRANSITIONS[currentStatus] || [];
    if (!allowed.includes(nextStatus)) {
      return c.json(
        {
          error: "That status change is not allowed",
          code: "INVALID_STATUS_TRANSITION",
          allowed,
        },
        400,
      );
    }

    const now = new Date().toISOString();
    const patch: Record<string, any> = {
      status: nextStatus,
      status_updated_at: now,
      status_updated_by: String(admin.id),
    };
    if (nextStatus === "in_progress" && !request.started_at) {
      patch.started_at = now;
    }
    if (nextStatus === "completed") {
      patch.completed_at = now;
      patch.report_email = null;
      patch.github_report_type = null;
      patch.target_url = null;
    }
    if (nextStatus === "rejected") {
      patch.rejected_at = now;
    }
    if (nextStatus === "cancelled") {
      patch.cancelled_at = now;
    }

    const updated = updateTable(
      "service_requests",
      [{ field: "id", operator: "eq", value: id }],
      patch,
      request.user_id,
    );

    return c.json({ request: withProfile(updated?.[0]) });
  } catch (error: any) {
    console.error("Error updating service request status:", error);
    return c.json({ error: "Internal server error" }, 500);
  }
});
