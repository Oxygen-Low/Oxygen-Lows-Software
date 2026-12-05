import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "@/contexts/LanguageContext";
import { usePageTitle } from "@/hooks/usePageTitle";
import { useToast } from "@/hooks/use-toast";
import { useAiModels, type Model } from "@/hooks/useAiModels";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { GithubIcon } from "@/components/ui/GithubIcon";
import {
  ArrowRight,
  Code2,
  KeyRound,
  Mail,
  PackageSearch,
  ShieldCheck,
} from "lucide-react";
import {
  getScanTypeOption,
  getServiceStatusMeta,
  SCAN_TYPE_OPTIONS,
  serviceFetch,
  type GithubReportType,
  type ServiceReportChannel,
  type ServiceRequest,
  type ServiceScanType,
} from "@/lib/services";

const SCAN_ICONS = {
  pentest: ShieldCheck,
  dependencies: PackageSearch,
  code: Code2,
  crypto: KeyRound,
} as const;

type GithubLink = {
  linked: boolean;
  login?: string;
  email?: string;
};

function normalizeGithubLink(raw: any): GithubLink | null {
  if (!raw || (!raw.linked && !raw.id)) return null;
  return {
    linked: true,
    login: raw.login,
    email: raw.email,
  };
}

function modelKey(model: Model) {
  return `${model.provider}::${model.model_id}`;
}

export default function Services() {
  const { session } = useAuth();
  const { t } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { models } = useAiModels();
  const token = session?.access_token;

  usePageTitle(t("titles.services", undefined, "Services"), {
    description: t(
      "services.subtitle",
      undefined,
      "Request security reviews and track their progress.",
    ),
  });

  const [requests, setRequests] = useState<ServiceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [githubLoading, setGithubLoading] = useState(true);
  const [github, setGithub] = useState<GithubLink | null>(() =>
    normalizeGithubLink(session?.user?.oauth?.github),
  );

  const [repoUrl, setRepoUrl] = useState("");
  const [scanType, setScanType] = useState<ServiceScanType>("pentest");
  const [agentCount, setAgentCount] = useState("10");
  const [modelKeyValue, setModelKeyValue] = useState("");
  const [targetUrl, setTargetUrl] = useState("");
  const [reportChannel, setReportChannel] =
    useState<ServiceReportChannel>("email");
  const [reportEmail, setReportEmail] = useState(
    session?.user?.email || "",
  );
  const [githubReportType, setGithubReportType] =
    useState<GithubReportType>("issues");
  const [authorized, setAuthorized] = useState(false);

  const selectedModel = useMemo(() => {
    return (
      models.find((model) => modelKey(model) === modelKeyValue) ||
      models[0]
    );
  }, [models, modelKeyValue]);

  const githubReady = Boolean(github?.linked && github.login);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    let firstLoad = true;

    const load = async () => {
      try {
        const data = await serviceFetch<{ requests: ServiceRequest[] }>(
          "/api/services",
          token,
        );
        if (!cancelled) setRequests(data.requests || []);
      } catch (error: any) {
        if (!cancelled && firstLoad) {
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
        firstLoad = false;
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    const interval = setInterval(load, 30000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [token, reloadKey]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    const loadGithub = async () => {
      try {
        const response = await fetch("/api/auth/session", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) return;
        const data = await response.json();
        if (!cancelled) {
          setGithub(normalizeGithubLink(data?.user?.oauth?.github));
        }
      } catch {
        // Keep the session-provided link state if the refresh fails.
      } finally {
        if (!cancelled) setGithubLoading(false);
      }
    };

    void loadGithub();
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!models.length) return;
    setModelKeyValue((current) => {
      if (current && models.some((model) => modelKey(model) === current)) {
        return current;
      }
      return modelKey(models[0]);
    });
  }, [models]);

  useEffect(() => {
    if (!reportEmail && session?.user?.email) {
      setReportEmail(session.user.email);
    }
  }, [session?.user?.email, reportEmail]);

  const resetForm = () => {
    setRepoUrl("");
    setScanType("pentest");
    setAgentCount("10");
    setTargetUrl("");
    setReportChannel("email");
    setReportEmail(session?.user?.email || "");
    setGithubReportType("issues");
    setAuthorized(false);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token || submitting) return;

    if (!githubReady) {
      toast({
        title: t("services.githubRequired", undefined, "GitHub required"),
        description: t(
          "services.githubRequired",
          undefined,
          "Connect a GitHub account before requesting this service.",
        ),
        variant: "destructive",
      });
      return;
    }
    if (!repoUrl.trim()) {
      toast({
        title: t("common.error", undefined, "Error"),
        description: t(
          "services.repository",
          undefined,
          "GitHub repository",
        ),
        variant: "destructive",
      });
      return;
    }
    if (scanType !== "dependencies") {
      const count = Number(agentCount);
      if (!Number.isInteger(count) || count < 1 || count > 300) {
        toast({
          title: t("common.error", undefined, "Error"),
          description: t(
            "services.agentsHelp",
            undefined,
            "Choose between 1 and 300 agents.",
          ),
          variant: "destructive",
        });
        return;
      }
    }
    if (scanType === "pentest" && !targetUrl.trim()) {
      toast({
        title: t("common.error", undefined, "Error"),
        description: t(
          "services.targetUrl",
          undefined,
          "Target URL",
        ),
        variant: "destructive",
      });
      return;
    }
    if (reportChannel === "email" && !reportEmail.trim()) {
      toast({
        title: t("common.error", undefined, "Error"),
        description: t(
          "services.reportEmailLabel",
          undefined,
          "Report email",
        ),
        variant: "destructive",
      });
      return;
    }
    if (!selectedModel) {
      toast({
        title: t("common.error", undefined, "Error"),
        description: t("services.model", undefined, "Model"),
        variant: "destructive",
      });
      return;
    }

    setSubmitting(true);
    try {
      await serviceFetch<{ request: ServiceRequest }>(
        "/api/services",
        token,
        {
          method: "POST",
          body: JSON.stringify({
            service: "security",
            scan_type: scanType,
            repo_url: repoUrl.trim(),
            target_url:
              scanType === "pentest" ? targetUrl.trim() : undefined,
            agent_count:
              scanType === "dependencies"
                ? undefined
                : Number(agentCount),
            model_provider: selectedModel.provider,
            model_id: selectedModel.model_id,
            model_name: selectedModel.name || selectedModel.model_id,
            report_channel: reportChannel,
            report_email:
              reportChannel === "email" ? reportEmail.trim() : undefined,
            github_report_type:
              reportChannel === "github" ? githubReportType : undefined,
            authorization: authorized,
          }),
        },
      );

      toast({
        title: t(
          "services.requestCreated",
          undefined,
          "Security service request submitted.",
        ),
      });
      setDialogOpen(false);
      resetForm();
      setReloadKey((key) => key + 1);
    } catch (error: any) {
      if (error?.status === 429) {
        const minutes = Math.max(
          1,
          Math.ceil((Number(error.retryAfter) || 60) / 60),
        );
        toast({
          title: t("common.error", undefined, "Error"),
          description: t(
            "services.limitReached",
            { minutes },
            `You can submit up to 4 service requests per hour. Try again in ${minutes} minutes.`,
          ),
          variant: "destructive",
        });
      } else if (error?.code === "GITHUB_REQUIRED") {
        toast({
          title: t("services.githubRequired", undefined, "GitHub required"),
          description: t(
            "services.githubRequired",
            undefined,
            "Connect a GitHub account before requesting this service.",
          ),
          variant: "destructive",
        });
      } else if (error?.code === "GITHUB_RELINK_REQUIRED") {
        toast({
          title: t("common.error", undefined, "Error"),
          description: t(
            "services.githubRelink",
            undefined,
            "Re-link your GitHub account so your profile can be shown to the team.",
          ),
          variant: "destructive",
        });
      } else {
        toast({
          title: t("common.error", undefined, "Error"),
          description:
            t(
              "services.requestFailed",
              undefined,
              "Failed to submit the request.",
            ),
          variant: "destructive",
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Layout>
      <div className="space-y-6">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-bold tracking-tight">
            {t("services.title", undefined, "Services")}
          </h1>
          <p className="text-muted-foreground">
            {t(
              "services.subtitle",
              undefined,
              "Request security reviews and track their progress.",
            )}
          </p>
        </div>

        <Card className="border-primary/20">
          <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-4">
              <div className="rounded-xl bg-primary/10 p-3 text-primary">
                <ShieldCheck className="h-7 w-7" />
              </div>
              <div>
                <CardTitle className="text-2xl">
                  {t("services.securityTitle", undefined, "Security")}
                </CardTitle>
                <CardDescription className="mt-2 max-w-3xl">
                  {t(
                    "services.securityDesc",
                    undefined,
                    "Request a security review of your GitHub repository. Our team performs the scan and sends the report to your chosen destination.",
                  )}
                </CardDescription>
              </div>
            </div>
            <Button onClick={() => setDialogOpen(true)} className="shrink-0">
              <ShieldCheck className="mr-2 h-4 w-4" />
              {t(
                "services.request",
                undefined,
                "Request Security Review",
              )}
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {SCAN_TYPE_OPTIONS.map((option) => (
                <Badge key={option.value} variant="secondary">
                  {t(
                    option.titleKey,
                    undefined,
                    option.defaultTitle,
                  )}
                </Badge>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              {t(
                "services.hourlyLimit",
                undefined,
                "Up to 4 requests per hour.",
              )}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              {t("services.myRequests", undefined, "My Requests")}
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
                  "services.noRequests",
                  undefined,
                  "You have not requested any services yet.",
                )}
              </p>
            ) : (
              <div className="space-y-3">
                {requests.map((request) => {
                  const scan = getScanTypeOption(request.scan_type);
                  const status = getServiceStatusMeta(request.status);
                  return (
                    <button
                      key={request.id}
                      type="button"
                      onClick={() => navigate(`/services/${request.id}`)}
                      className="flex w-full flex-col gap-3 rounded-lg border p-4 text-left transition-colors hover:bg-muted/50 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 sm:flex-row sm:items-center sm:justify-between"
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
                            {new Date(
                              request.created_at,
                            ).toLocaleString()}
                          </span>
                          <span>•</span>
                          <span>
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
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge
                          variant="outline"
                          className={status.className}
                        >
                          {t(
                            status.labelKey,
                            undefined,
                            status.defaultLabel,
                          )}
                        </Badge>
                        <ArrowRight className="h-4 w-4 text-muted-foreground" />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {t(
                "services.request",
                undefined,
                "Request Security Review",
              )}
            </DialogTitle>
            <DialogDescription>
              {t(
                "services.dialogDesc",
                undefined,
                "Our team performs the scan on their own devices and sends the report to your chosen destination.",
              )}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-5 pt-2">
            <div className="rounded-lg border bg-muted/30 p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <GithubIcon className="h-4 w-4" />
                  <span className="text-sm font-medium">
                    {t(
                      "services.githubAccount",
                      undefined,
                      "GitHub account",
                    )}
                  </span>
                </div>
                {githubLoading ? (
                  <span className="text-sm text-muted-foreground">
                    {t("common.loading", undefined, "Loading...")}
                  </span>
                ) : githubReady ? (
                  <a
                    href={`https://github.com/${encodeURIComponent(github.login)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm font-medium text-primary hover:underline"
                  >
                    @{github.login}
                  </a>
                ) : (
                  <Button asChild size="sm" variant="outline">
                    <Link to="/security">
                      {t(
                        "services.connectGithub",
                        undefined,
                        "Connect GitHub",
                      )}
                    </Link>
                  </Button>
                )}
              </div>
              {!githubLoading && !githubReady && (
                <p className="mt-2 text-xs text-amber-600">
                  {github?.linked
                    ? t(
                        "services.githubRelink",
                        undefined,
                        "Re-link your GitHub account so your profile can be shown to the team.",
                      )
                    : t(
                        "services.githubRequired",
                        undefined,
                        "Connect a GitHub account before requesting this service.",
                      )}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="service-repo">
                {t(
                  "services.repository",
                  undefined,
                  "GitHub repository",
                )}
              </Label>
              <Input
                id="service-repo"
                required
                value={repoUrl}
                onChange={(event) => setRepoUrl(event.target.value)}
                placeholder={t(
                  "services.repositoryPlaceholder",
                  undefined,
                  "https://github.com/owner/repository",
                )}
              />
            </div>

            <div className="space-y-2">
              <Label>
                {t("services.scanType", undefined, "Scan type")}
              </Label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {SCAN_TYPE_OPTIONS.map((option) => {
                  const Icon =
                    SCAN_ICONS[option.value as ServiceScanType];
                  const active = scanType === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setScanType(option.value)}
                      aria-pressed={active}
                      className={`rounded-lg border p-3 text-left transition-colors ${
                        active
                          ? "border-primary bg-primary/5 ring-1 ring-primary"
                          : "hover:bg-muted/50"
                      }`}
                    >
                      <div className="flex items-center gap-2 font-medium">
                        <Icon className="h-4 w-4" />
                        {t(
                          option.titleKey,
                          undefined,
                          option.defaultTitle,
                        )}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t(
                          option.descKey,
                          undefined,
                          option.defaultDesc,
                        )}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="service-agents">
                  {t(
                    "services.agents",
                    undefined,
                    "Number of agents",
                  )}
                </Label>
                {scanType === "dependencies" ? (
                  <div className="rounded-md border bg-muted/40 p-3">
                    <p className="text-sm font-medium">
                      {t(
                        "services.agentsAuto",
                        undefined,
                        "Automatic — one agent per package",
                      )}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t(
                        "services.agentsAutoHelp",
                        undefined,
                        "Dependency scanning always uses one agent per package.",
                      )}
                    </p>
                  </div>
                ) : (
                  <>
                    <Input
                      id="service-agents"
                      type="number"
                      min={1}
                      max={300}
                      required
                      value={agentCount}
                      onChange={(event) =>
                        setAgentCount(event.target.value)
                      }
                    />
                    <p className="text-xs text-muted-foreground">
                      {t(
                        "services.agentsHelp",
                        undefined,
                        "More agents can improve results. Choose between 1 and 300.",
                      )}
                    </p>
                  </>
                )}
              </div>

              <div className="space-y-2">
                <Label>
                  {t("services.model", undefined, "Model")}
                </Label>
                <Select
                  value={modelKeyValue}
                  onValueChange={setModelKeyValue}
                >
                  <SelectTrigger>
                    <SelectValue
                      placeholder={t(
                        "services.model",
                        undefined,
                        "Model",
                      )}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {models.map((model) => (
                      <SelectItem
                        key={modelKey(model)}
                        value={modelKey(model)}
                      >
                        {model.name || model.model_id}
                        <span className="ml-2 text-xs text-muted-foreground">
                          {model.model_id}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {t(
                    "services.modelHelp",
                    undefined,
                    "Larger models can identify better dependency updates.",
                  )}
                </p>
              </div>
            </div>

            {scanType === "pentest" && (
              <div className="space-y-2">
                <Label htmlFor="service-target">
                  {t("services.targetUrl", undefined, "Target URL")}
                </Label>
                <Input
                  id="service-target"
                  required
                  value={targetUrl}
                  onChange={(event) => setTargetUrl(event.target.value)}
                  placeholder={t(
                    "services.targetUrlPlaceholder",
                    undefined,
                    "https://example.com",
                  )}
                />
                <p className="text-xs text-muted-foreground">
                  {t(
                    "services.targetUrlHelp",
                    undefined,
                    "The service to test. Our team scans from their own devices.",
                  )}
                </p>
              </div>
            )}

            <Separator />

            <div className="space-y-2">
              <Label>
                {t(
                  "services.reportDestination",
                  undefined,
                  "Report destination",
                )}
              </Label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setReportChannel("email")}
                  aria-pressed={reportChannel === "email"}
                  className={`flex items-center gap-2 rounded-lg border p-3 text-left transition-colors ${
                    reportChannel === "email"
                      ? "border-primary bg-primary/5 ring-1 ring-primary"
                      : "hover:bg-muted/50"
                  }`}
                >
                  <Mail className="h-4 w-4" />
                  <span className="text-sm font-medium">
                    {t("services.reportEmail", undefined, "Email")}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setReportChannel("github")}
                  aria-pressed={reportChannel === "github"}
                  className={`flex items-center gap-2 rounded-lg border p-3 text-left transition-colors ${
                    reportChannel === "github"
                      ? "border-primary bg-primary/5 ring-1 ring-primary"
                      : "hover:bg-muted/50"
                  }`}
                >
                  <GithubIcon className="h-4 w-4" />
                  <span className="text-sm font-medium">
                    {t("services.reportGithub", undefined, "GitHub")}
                  </span>
                </button>
              </div>
            </div>

            {reportChannel === "email" ? (
              <div className="space-y-2">
                <Label htmlFor="service-report-email">
                  {t(
                    "services.reportEmailLabel",
                    undefined,
                    "Report email",
                  )}
                </Label>
                <Input
                  id="service-report-email"
                  type="email"
                  required
                  value={reportEmail}
                  onChange={(event) =>
                    setReportEmail(event.target.value)
                  }
                  placeholder={t(
                    "services.reportEmailPlaceholder",
                    undefined,
                    "you@example.com",
                  )}
                />
              </div>
            ) : (
              <div className="space-y-2">
                <Label>
                  {t(
                    "services.reportGithubType",
                    undefined,
                    "GitHub report type",
                  )}
                </Label>
                <Select
                  value={githubReportType}
                  onValueChange={(value) =>
                    setGithubReportType(value as GithubReportType)
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="issues">
                      {t(
                        "services.githubIssues",
                        undefined,
                        "Issues",
                      )}
                    </SelectItem>
                    <SelectItem value="advisories">
                      {t(
                        "services.githubAdvisories",
                        undefined,
                        "Security advisories",
                      )}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="flex items-start gap-3 rounded-lg border p-3">
              <Checkbox
                id="service-authorization"
                checked={authorized}
                onCheckedChange={(checked) =>
                  setAuthorized(checked === true)
                }
              />
              <Label
                htmlFor="service-authorization"
                className="text-sm leading-relaxed"
              >
                {t(
                  "services.authorization",
                  undefined,
                  "I confirm that I own this repository and am authorized to request this security review.",
                )}
              </Label>
            </div>

            <p className="text-xs text-muted-foreground">
              {t(
                "services.reportNotice",
                undefined,
                "Our team will send the report to the destination you selected, then mark the request completed.",
              )}
            </p>

            <Button
              type="submit"
              className="w-full"
              disabled={
                submitting ||
                !authorized ||
                !githubReady ||
                !selectedModel
              }
            >
              {submitting
                ? t("common.submitting", undefined, "Submitting...")
                : t("services.submit", undefined, "Submit Request")}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </Layout>
  );
}
