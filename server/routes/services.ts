import { Hono } from "hono";
import { localAuthMiddleware } from "../lib/auth.ts";
import {
  getUserOAuthStatus,
  insertTable,
  queryTable,
  updateTable,
} from "../lib/dataStore.ts";
import {
  getServiceRateLimit,
  HOURLY_SERVICE_LIMIT,
  isGithubReportType,
  isServiceReportChannel,
  isServiceScanType,
  isValidReportEmail,
  MAX_SERVICE_AGENTS,
  normalizeTargetUrl,
  parseGithubRepo,
  serializeServiceRequest,
} from "../lib/serviceRequests.ts";

export const servicesRouter = new Hono();

servicesRouter.use("*", localAuthMiddleware);

function readString(value: unknown, maxLength: number): string {
  return typeof value === "string"
    ? value.trim().slice(0, maxLength)
    : "";
}

servicesRouter.post("/", async (c) => {
  try {
    const user: any = c.get("user" as any);
    const body = await c.req.json().catch(() => ({}));
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return c.json({ error: "Invalid request body" }, 400);
    }

    const service = readString(body.service, 32) || "security";
    if (service !== "security") {
      return c.json({ error: "Unsupported service" }, 400);
    }

    const scanType = readString(body.scan_type, 32);
    if (!isServiceScanType(scanType)) {
      return c.json({ error: "Invalid scan type" }, 400);
    }

    const repo = parseGithubRepo(readString(body.repo_url, 500));
    if (!repo) {
      return c.json(
        { error: "Enter a valid GitHub repository URL" },
        400,
      );
    }

    if (body.authorization !== true) {
      return c.json(
        {
          error:
            "Confirm that you own the repository and are authorized to request this review",
          code: "AUTHORIZATION_REQUIRED",
        },
        400,
      );
    }

    const oauth: any = getUserOAuthStatus(user.id);
    const github = oauth?.github;
    if (!github?.linked) {
      return c.json(
        {
          error: "Connect a GitHub account before requesting this service",
          code: "GITHUB_REQUIRED",
        },
        400,
      );
    }

    const githubLogin = readString(github.login, 39);
    if (
      !githubLogin ||
      !/^[A-Za-z0-9-]{1,39}$/.test(githubLogin)
    ) {
      return c.json(
        {
          error:
            "Re-link your GitHub account so your profile can be shown to the team",
          code: "GITHUB_RELINK_REQUIRED",
        },
        400,
      );
    }

    const reportChannel = readString(body.report_channel, 16);
    if (!isServiceReportChannel(reportChannel)) {
      return c.json({ error: "Invalid report destination" }, 400);
    }

    let reportEmail: string | null = null;
    let githubReportType: string | null = null;
    if (reportChannel === "email") {
      reportEmail = readString(body.report_email, 254);
      if (!isValidReportEmail(reportEmail)) {
        return c.json({ error: "Enter a valid report email" }, 400);
      }
    } else {
      const requestedType = readString(body.github_report_type, 16);
      if (!isGithubReportType(requestedType)) {
        return c.json({ error: "Invalid GitHub report type" }, 400);
      }
      githubReportType = requestedType;
    }

    let agentMode: "auto" | "manual" = "manual";
    let agentCount: number | null = null;
    if (scanType === "dependencies") {
      agentMode = "auto";
    } else {
      agentCount = Number(body.agent_count);
      if (
        !Number.isInteger(agentCount) ||
        agentCount < 1 ||
        agentCount > MAX_SERVICE_AGENTS
      ) {
        return c.json(
          {
            error: `Agent count must be between 1 and ${MAX_SERVICE_AGENTS}`,
          },
          400,
        );
      }
    }

    let targetUrl: string | null = null;
    if (scanType === "pentest") {
      targetUrl = normalizeTargetUrl(readString(body.target_url, 2048));
      if (!targetUrl) {
        return c.json(
          { error: "Enter a valid target URL for full pentesting" },
          400,
        );
      }
    }

    const modelProvider = readString(body.model_provider, 64);
    const modelId = readString(body.model_id, 200);
    const modelName = readString(body.model_name, 120);
    if (!modelProvider || !modelId) {
      return c.json({ error: "Select a model" }, 400);
    }

    const rateLimit = getServiceRateLimit(String(user.id));
    if (rateLimit.count >= HOURLY_SERVICE_LIMIT) {
      c.header("Retry-After", String(rateLimit.retryAfter));
      return c.json(
        {
          error:
            "You can submit up to 4 service requests per hour. Please try again later.",
          code: "SERVICE_LIMIT_REACHED",
          retryAfter: rateLimit.retryAfter,
        },
        429,
      );
    }

    const now = new Date().toISOString();
    const request = insertTable(
      "service_requests",
      {
        service: "security",
        scan_type: scanType,
        repo_url: repo.url,
        repo_owner: repo.owner,
        repo_name: repo.name,
        github_login: githubLogin,
        github_profile_url: `https://github.com/${githubLogin}`,
        target_url: targetUrl,
        agent_mode: agentMode,
        agent_count: agentCount,
        model_provider: modelProvider,
        model_id: modelId,
        model_name: modelName || modelId,
        report_channel: reportChannel,
        report_email: reportEmail,
        github_report_type: githubReportType,
        status: "pending",
        authorization_confirmed_at: now,
      },
      user.id,
    );

    return c.json({ request: serializeServiceRequest(request) }, 201);
  } catch (error: any) {
    console.error("Error creating service request:", error);
    return c.json({ error: "Internal server error" }, 500);
  }
});

servicesRouter.get("/", async (c) => {
  try {
    const user: any = c.get("user" as any);
    const requests = queryTable({
      table: "service_requests",
      userId: user.id,
      order: { column: "created_at", ascending: false },
    });

    return c.json({
      requests: (requests || []).map(serializeServiceRequest),
    });
  } catch (error: any) {
    console.error("Error listing service requests:", error);
    return c.json({ error: "Internal server error" }, 500);
  }
});

servicesRouter.get("/:id", async (c) => {
  try {
    const user: any = c.get("user" as any);
    const id = c.req.param("id");
    const request = queryTable({
      table: "service_requests",
      userId: user.id,
      filters: [{ field: "id", operator: "eq", value: id }],
      single: true,
    });

    if (!request) {
      return c.json({ error: "Service request not found" }, 404);
    }

    return c.json({ request: serializeServiceRequest(request) });
  } catch (error: any) {
    console.error("Error fetching service request:", error);
    return c.json({ error: "Internal server error" }, 500);
  }
});

servicesRouter.post("/:id/cancel", async (c) => {
  try {
    const user: any = c.get("user" as any);
    const id = c.req.param("id");
    const request = queryTable({
      table: "service_requests",
      userId: user.id,
      filters: [{ field: "id", operator: "eq", value: id }],
      single: true,
    });

    if (!request) {
      return c.json({ error: "Service request not found" }, 404);
    }
    if (request.status !== "pending" && request.status !== "in_progress") {
      return c.json(
        {
          error: "This request can no longer be cancelled",
          code: "NOT_CANCELLABLE",
        },
        409,
      );
    }

    const now = new Date().toISOString();
    const updated = updateTable(
      "service_requests",
      [{ field: "id", operator: "eq", value: id }],
      {
        status: "cancelled",
        cancelled_at: now,
        status_updated_at: now,
        status_updated_by: String(user.id),
      },
      user.id,
    );

    return c.json({ request: serializeServiceRequest(updated?.[0]) });
  } catch (error: any) {
    console.error("Error cancelling service request:", error);
    return c.json({ error: "Internal server error" }, 500);
  }
});
