import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "@/contexts/LanguageContext";
import { usePageTitle } from "@/hooks/usePageTitle";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { GithubIcon } from "@/components/ui/GithubIcon";
import { ArrowLeft, ExternalLink } from "lucide-react";
import {
  ADMIN_STATUS_TRANSITIONS,
  getScanTypeOption,
  getServiceStatusMeta,
  serviceFetch,
  type ServiceRequest,
  type ServiceStatus,
} from "@/lib/services";

function DetailRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:justify-between sm:gap-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-sm font-medium break-words sm:text-right">
        {children}
      </span>
    </div>
  );
}

export default function AdminServiceRequest() {
  const { id } = useParams<{ id: string }>();
  const { session } = useAuth();
  const { t } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();
  const token = session?.access_token;

  const [request, setRequest] = useState<ServiceRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);

  usePageTitle(
    request
      ? `${request.repo_owner}/${request.repo_name}`
      : t("titles.adminServices", undefined, "Services Admin"),
  );

  useEffect(() => {
    if (!token || !id) return;
    let cancelled = false;

    const load = async () => {
      try {
        const data = await serviceFetch<{ request: ServiceRequest }>(
          `/api/admin/services/requests/${encodeURIComponent(id)}`,
          token,
        );
        if (!cancelled) setRequest(data.request);
      } catch (error: any) {
        if (!cancelled) {
          toast({
            title: t("common.error", undefined, "Error"),
            description:
              t(
                "services.loadFailed",
                undefined,
                "Failed to load service requests.",
              ),
            variant: "destructive",
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [token, id]);

  const updateStatus = async (status: ServiceStatus) => {
    if (!token || !id || updating) return;
    setUpdating(true);
    try {
      const data = await serviceFetch<{ request: ServiceRequest }>(
        `/api/admin/services/requests/${encodeURIComponent(id)}/status`,
        token,
        {
          method: "PATCH",
          body: JSON.stringify({ status }),
        },
      );
      setRequest(data.request);
      toast({
        title: t("admin.statusUpdated", undefined, "Status updated."),
      });
    } catch (error: any) {
      toast({
        title: t("common.error", undefined, "Error"),
        description:
          t(
            "admin.statusUpdateFailed",
            undefined,
            "Failed to update the status.",
          ),
        variant: "destructive",
      });
    } finally {
      setUpdating(false);
    }
  };

  if (loading && !request) {
    return (
      <Layout>
        <p className="text-muted-foreground">
          {t("common.loading", undefined, "Loading...")}
        </p>
      </Layout>
    );
  }

  if (!request) {
    return (
      <Layout>
        <div className="space-y-4">
          <p className="text-muted-foreground">
            {t(
              "services.notFound",
              undefined,
              "This service request could not be found.",
            )}
          </p>
          <Button variant="outline" onClick={() => navigate("/admin/services")}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t("admin.backToServices", undefined, "Back to Service Requests")}
          </Button>
        </div>
      </Layout>
    );
  }

  const scan = getScanTypeOption(request.scan_type);
  const status = getServiceStatusMeta(request.status);
  const allowed = ADMIN_STATUS_TRANSITIONS[request.status] || [];

  const statusLabel = (value: ServiceStatus) => {
    const meta = getServiceStatusMeta(value);
    return t(meta.labelKey, undefined, meta.defaultLabel);
  };

  return (
    <Layout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate("/admin/services")}
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t("admin.backToServices", undefined, "Back to Service Requests")}
          </Button>
          <Badge variant="outline" className={status.className}>
            {t(status.labelKey, undefined, status.defaultLabel)}
          </Badge>
        </div>

        <div>
          <h1 className="text-3xl font-bold tracking-tight">
            {request.repo_owner}/{request.repo_name}
          </h1>
          <p className="mt-1 text-muted-foreground">
            {t(
              "services.requestDetails",
              undefined,
              "Service Request Details",
            )}
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>
              {t("services.requestInfo", undefined, "Request Details")}
            </CardTitle>
          </CardHeader>
          <CardContent className="divide-y">
            <DetailRow
              label={t("services.githubAccount", undefined, "GitHub account")}
            >
              {request.github_login ? (
                <a
                  href={
                    request.github_profile_url ||
                    `https://github.com/${request.github_login}`
                  }
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  <GithubIcon className="h-4 w-4" />@{request.github_login}
                </a>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </DetailRow>
            <DetailRow label={t("services.repository", undefined, "Repository")}>
              <a
                href={request.repo_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 break-all text-primary hover:underline"
              >
                {request.repo_owner}/{request.repo_name}
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              </a>
            </DetailRow>
            <DetailRow label={t("services.scanType", undefined, "Scan type")}>
              {t(scan.titleKey, undefined, scan.defaultTitle)}
            </DetailRow>
            {request.target_url && (
              <DetailRow
                label={t("services.targetUrl", undefined, "Target URL")}
              >
                <span className="break-all">{request.target_url}</span>
              </DetailRow>
            )}
            <DetailRow
              label={t("services.agents", undefined, "Number of agents")}
            >
              {request.agent_mode === "auto"
                ? t(
                    "services.agentsAuto",
                    undefined,
                    "Automatic — one agent per package",
                  )
                : t(
                    "services.agentsShort",
                    { count: request.agent_count },
                    `${request.agent_count} agents`,
                  )}
            </DetailRow>
            {(request.model_name || request.model_id) && (
              <DetailRow label={t("services.model", undefined, "Model")}>
                {request.model_name || request.model_id}
              </DetailRow>
            )}
            {(request.report_email || request.github_report_type) && <DetailRow
              label={t("services.reportDestination", undefined, "Report destination")}
            >
              {request.report_channel === "email"
                ? request.report_email
                : `GitHub ${request.github_report_type === "advisories" ? t("services.githubAdvisories", undefined, "Security advisories") : t("services.githubIssues", undefined, "Issues")}`}
            </DetailRow>}
            <DetailRow label={t("admin.requestedBy", undefined, "Requested by")}>
              {request.profiles?.username || "—"}
              {request.user_id ? (
                <span className="ml-1 font-mono text-xs text-muted-foreground">
                  ({request.user_id})
                </span>
              ) : null}
            </DetailRow>
            <DetailRow label={t("services.createdAt", undefined, "Created")}>
              {new Date(request.created_at).toLocaleString()}
            </DetailRow>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              {t("admin.updateStatus", undefined, "Update Status")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {t(
                "admin.serviceStatusHelp",
                undefined,
                "Deliver the report manually, then mark the request completed.",
              )}
            </p>
            <Separator />
            {allowed.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t(
                  "admin.terminalStatus",
                  undefined,
                  "This request is closed and cannot be changed.",
                )}
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {allowed.map((nextStatus) => (
                  <Button
                    key={nextStatus}
                    variant={
                      nextStatus === "completed"
                        ? "default"
                        : nextStatus === "rejected" || nextStatus === "cancelled"
                          ? "destructive"
                          : "outline"
                    }
                    disabled={updating}
                    onClick={() => updateStatus(nextStatus)}
                  >
                    {t("admin.markAs", undefined, "Mark as")}{" "}
                    {statusLabel(nextStatus)}
                  </Button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </Layout>
  );
}
