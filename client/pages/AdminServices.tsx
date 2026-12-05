import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ArrowLeft } from "lucide-react";
import {
  getScanTypeOption,
  getServiceStatusMeta,
  SERVICE_STATUS_META,
  serviceFetch,
  type ServiceRequest,
  type ServiceScanType,
  type ServiceStatus,
} from "@/lib/services";

export default function AdminServices() {
  const { session } = useAuth();
  const { t } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();
  const token = session?.access_token;

  usePageTitle(t("titles.adminServices", undefined, "Services Admin"));

  const [requests, setRequests] = useState<ServiceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    const load = async () => {
      try {
        const params = new URLSearchParams();
        if (statusFilter !== "all") params.set("status", statusFilter);
        if (typeFilter !== "all") params.set("type", typeFilter);
        const query = params.toString();
        const data = await serviceFetch<{ requests: ServiceRequest[] }>(
          `/api/admin/services/requests${query ? `?${query}` : ""}`,
          token,
        );
        if (!cancelled) setRequests(data.requests || []);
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

    setLoading(true);
    void load();
    const interval = setInterval(load, 30000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [token, statusFilter, typeFilter]);

  return (
    <Layout>
      <div className="space-y-6">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => navigate("/admin")}
            title={t("common.back", undefined, "Back to Admin Panel")}
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              {t("admin.servicesTitle", undefined, "Service Requests")}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t(
                "admin.servicesDesc",
                undefined,
                "Review security service requests and update their status.",
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">
                {t("admin.allStatuses", undefined, "All statuses")}
              </SelectItem>
              {(Object.keys(SERVICE_STATUS_META) as ServiceStatus[]).map(
                (status) => (
                  <SelectItem key={status} value={status}>
                    {t(
                      SERVICE_STATUS_META[status].labelKey,
                      undefined,
                      SERVICE_STATUS_META[status].defaultLabel,
                    )}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>

          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">
                {t("admin.allTypes", undefined, "All scan types")}
              </SelectItem>
              {(
                [
                  "pentest",
                  "dependencies",
                  "code",
                  "crypto",
                ] as ServiceScanType[]
              ).map((value) => {
                const option = getScanTypeOption(value);
                return (
                  <SelectItem key={value} value={value}>
                    {t(
                      option.titleKey,
                      undefined,
                      option.defaultTitle,
                    )}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>
              {t("admin.serviceRequests", undefined, "Requests")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="text-muted-foreground">
                {t("common.loading", undefined, "Loading...")}
              </p>
            ) : requests.length === 0 ? (
              <p className="text-muted-foreground">
                {t(
                  "admin.noServiceRequests",
                  undefined,
                  "No service requests found.",
                )}
              </p>
            ) : (
              <div className="space-y-3">
                {requests.map((request) => {
                  const scan = getScanTypeOption(request.scan_type);
                  const status = getServiceStatusMeta(request.status);
                  return (
                    <div
                      key={request.id}
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        navigate(`/admin/services/${request.id}`)
                      }
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          navigate(`/admin/services/${request.id}`);
                        }
                      }}
                      className="flex flex-col gap-3 rounded-lg border p-4 transition-colors hover:bg-muted/50 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="truncate font-medium">
                          {request.repo_owner}/{request.repo_name}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                          <span>
                            {t(
                              scan.titleKey,
                              undefined,
                              scan.defaultTitle,
                            )}
                          </span>
                          <span>•</span>
                          <span>
                            {request.profiles?.username ||
                              t("admin.unknownUser", undefined, "Unknown user")}
                          </span>
                          <span>•</span>
                          <span>
                            {new Date(
                              request.created_at,
                            ).toLocaleString()}
                          </span>
                        </div>
                      </div>
                      <Badge variant="outline" className={status.className}>
                        {t(
                          status.labelKey,
                          undefined,
                          status.defaultLabel,
                        )}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </Layout>
  );
}
