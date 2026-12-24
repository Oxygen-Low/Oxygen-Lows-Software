import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, RefreshCw, Users } from "lucide-react";
import { Link } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { ActivityTrendChart } from "@/components/admin/ActivityTrendChart";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useTranslation } from "@/contexts/LanguageContext";
import { useAuth } from "@/hooks/useAuth";
import { usePageTitle } from "@/hooks/usePageTitle";
import {
  adminUserActivityFilters,
  adminUserProviderFilters,
  adminUserRanges,
  adminUserSearchLimit,
  adminUserSorts,
  adminUserStatusFilters,
  type AdminUser,
  type AdminUserActivityEvent,
  type AdminUserActivityResponse,
  type AdminUserProvider,
  type AdminUsersResponse,
} from "@shared/adminUsers";

const columns = [
  "user",
  "email",
  "providers",
  "joined",
  "lastSeen",
  "lastLogin",
  "visits",
  "pageViews",
  "topPage",
] as const;
const providers = ["github", "google"] as const;
const selectClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm";
const autoRefreshMs = 60_000;

export default function AdminUsers() {
  const { session } = useAuth();
  const token = session?.access_token;
  const { t, languageCode } = useTranslation();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [provider, setProvider] = useState("all");
  const [status, setStatus] = useState("all");
  const [activity, setActivity] = useState("all");
  const [range, setRange] = useState("30");
  const [sort, setSort] = useState("last_seen_desc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("25");
  const [retry, setRetry] = useState(0);
  const [refreshTick, setRefreshTick] = useState(0);
  const [result, setResult] = useState<AdminUsersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<"forbidden" | "loadError" | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null);
  const [detail, setDetail] = useState<AdminUserActivityResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(false);
  const [detailRetry, setDetailRetry] = useState(0);

  usePageTitle(t("titles.adminUsers"), {
    description: t("adminUsers.subtitle"),
  });

  useEffect(() => {
    if (query.trim() === search) return;
    const timer = window.setTimeout(() => {
      setSearch(query.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, search]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        return;
      }
      setRefreshTick((value) => value + 1);
    }, autoRefreshMs);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const params = new URLSearchParams({
      q: search,
      provider,
      status,
      activity,
      range,
      sort,
      page: String(page),
      pageSize,
    });
    setLoading(true);
    setError(null);

    async function loadUsers() {
      try {
        const response = await fetch(`/api/admin/users?${params}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!response.ok) {
          if (!controller.signal.aborted) {
            if (response.status === 403) setResult(null);
            setError(response.status === 403 ? "forbidden" : "loadError");
          }
          return;
        }
        const data: AdminUsersResponse = await response.json();
        if (!controller.signal.aborted) {
          setResult(data);
          setLastUpdatedAt(Date.now());
        }
      } catch {
        if (!controller.signal.aborted) setError("loadError");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void loadUsers();
    return () => controller.abort();
  }, [
    token,
    search,
    provider,
    status,
    activity,
    range,
    sort,
    page,
    pageSize,
    retry,
    refreshTick,
  ]);

  useEffect(() => {
    if (!selectedUser || !token) {
      setDetail(null);
      setDetailError(false);
      setDetailLoading(false);
      return;
    }
    const controller = new AbortController();
    setDetail(null);
    setDetailError(false);
    setDetailLoading(true);

    async function loadDetail() {
      try {
        const params = new URLSearchParams({ range });
        const response = await fetch(
          `/api/admin/users/${encodeURIComponent(selectedUser!.id)}/activity?${params}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal,
          },
        );
        if (!response.ok) {
          if (!controller.signal.aborted) setDetailError(true);
          return;
        }
        const data: AdminUserActivityResponse = await response.json();
        if (!controller.signal.aborted) setDetail(data);
      } catch {
        if (!controller.signal.aborted) setDetailError(true);
      } finally {
        if (!controller.signal.aborted) setDetailLoading(false);
      }
    }

    void loadDetail();
    return () => controller.abort();
  }, [selectedUser, range, token, detailRetry]);

  const dateFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(languageCode, {
        dateStyle: "medium",
        timeStyle: "short",
      }),
    [languageCode],
  );
  const dateOnlyFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(languageCode, {
        dateStyle: "medium",
      }),
    [languageCode],
  );
  const timeFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(languageCode, {
        timeStyle: "medium",
      }),
    [languageCode],
  );
  const relativeFormat = useMemo(
    () =>
      new Intl.RelativeTimeFormat(languageCode, {
        numeric: "auto",
      }),
    [languageCode],
  );
  const numberFormat = useMemo(
    () => new Intl.NumberFormat(languageCode),
    [languageCode],
  );
  const now = Date.now();

  function dateLabel(value: string | null) {
    const timestamp = Date.parse(value ?? "");
    if (!Number.isFinite(timestamp)) return t("adminUsers.notRecorded");
    const minutes = Math.trunc((timestamp - now) / 60_000);
    const relative =
      Math.abs(minutes) < 60
        ? relativeFormat.format(minutes, "minute")
        : Math.abs(minutes) < 1440
          ? relativeFormat.format(Math.trunc(minutes / 60), "hour")
          : relativeFormat.format(Math.trunc(minutes / 1440), "day");
    return (
      <time dateTime={value!} title={dateFormat.format(timestamp)}>
        {relative}
      </time>
    );
  }

  function providerBadge(name: "github" | "google", connection: AdminUserProvider) {
    const providerLabel = t(`adminUsers.options.${name}`);
    return (
      <Badge
        key={name}
        variant={connection.linked ? "secondary" : "outline"}
        title={
          [connection.login, connection.email].filter(Boolean).join(" · ") ||
          undefined
        }
      >
        {providerLabel} ·{" "}
        {connection.linked
          ? t("adminUsers.connected")
          : t("adminUsers.notConnected")}
      </Badge>
    );
  }

  function lastSeenSource(user: AdminUser) {
    const seen = Date.parse(user.last_seen_at ?? "") || 0;
    if (!seen) return null;
    if ((Date.parse(user.last_page_view_at ?? "") || 0) === seen)
      return t("adminUsers.sourcePage");
    if ((Date.parse(user.last_api_activity_at ?? "") || 0) === seen)
      return t("adminUsers.sourceApi");
    if ((Date.parse(user.last_login_at ?? "") || 0) === seen)
      return t("adminUsers.sourceLogin");
    return null;
  }

  function activityEventLabel(event: AdminUserActivityEvent) {
    if (event.type === "page_view") {
      return `${t("adminUsers.activityPageView")}${
        event.path ? ` · ${event.path}` : ""
      }`;
    }
    if (event.type === "sign_in") {
      return t("adminUsers.activitySignIn");
    }
    return t("adminUsers.activityApi");
  }

  const trackingSinceLabel = useMemo(() => {
    const timestamp = Date.parse(result?.tracking_since ?? "");
    return Number.isFinite(timestamp) ? dateOnlyFormat.format(timestamp) : null;
  }, [result?.tracking_since, dateOnlyFormat]);

  const filterControls = [
    {
      name: "range",
      value: range,
      update: setRange,
      options: adminUserRanges,
      optionLabel: (option: string) => t(`adminUsers.options.range${option}`),
    },
    {
      name: "activity",
      value: activity,
      update: setActivity,
      options: adminUserActivityFilters,
      optionLabel: (option: string) => t(`adminUsers.options.${option}`),
    },
    {
      name: "provider",
      value: provider,
      update: setProvider,
      options: adminUserProviderFilters,
      optionLabel: (option: string) => t(`adminUsers.options.${option}`),
    },
    {
      name: "status",
      value: status,
      update: setStatus,
      options: adminUserStatusFilters,
      optionLabel: (option: string) => t(`adminUsers.options.${option}`),
    },
    {
      name: "sort",
      value: sort,
      update: setSort,
      options: adminUserSorts,
      optionLabel: (option: string) => t(`adminUsers.options.${option}`),
    },
    {
      name: "pageSize",
      value: pageSize,
      update: setPageSize,
      options: ["25", "50", "100"] as const,
      optionLabel: (option: string) => numberFormat.format(Number(option)),
    },
  ];

  return (
    <Layout>
      <main className="mx-auto min-w-0 max-w-7xl space-y-6">
        <Link
          to="/admin"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> {t("admin.backToAdmin")}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <Users className="h-9 w-9 text-indigo-500" />
            <div>
              <h1 className="text-3xl font-bold">{t("admin.usersTitle")}</h1>
              <p className="text-muted-foreground">
                {t("adminUsers.subtitle")}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {lastUpdatedAt && (
              <span className="text-xs text-muted-foreground">
                {t("adminUsers.lastUpdated", {
                  time: timeFormat.format(lastUpdatedAt),
                })}
              </span>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={loading || error === "forbidden"}
              onClick={() => setRefreshTick((value) => value + 1)}
            >
              <RefreshCw
                className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`}
              />
              {loading && result
                ? t("adminUsers.refreshing")
                : t("adminUsers.refresh")}
            </Button>
          </div>
        </div>

        {result && (
          <>
            <Card className="space-y-1 p-4 text-sm">
              {trackingSinceLabel && (
                <p className="font-medium">
                  {t("adminUsers.trackingSince", {
                    date: trackingSinceLabel,
                  })}
                </p>
              )}
              <p className="text-muted-foreground">
                {t("adminUsers.activityHint")}
              </p>
            </Card>
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              {Object.entries(result.stats).map(([name, count]) => (
                <Card key={name} className="p-4">
                  <dt className="text-sm text-muted-foreground">
                    {t(`adminUsers.stats.${name}`)}
                  </dt>
                  <dd className="text-2xl font-semibold">
                    {numberFormat.format(count)}
                  </dd>
                </Card>
              ))}
            </dl>
            <Card className="p-4">
              <h2 className="mb-3 text-sm font-semibold">
                {t("adminUsers.trendTitle")}
              </h2>
              <ActivityTrendChart
                data={result.daily}
                series={[
                  {
                    key: "activeUsers",
                    label: t("adminUsers.activeUsersLegend"),
                    color: "#6366f1",
                  },
                  {
                    key: "pageViews",
                    label: t("adminUsers.pageViewsLegend"),
                    color: "#10b981",
                  },
                ]}
                label={t("adminUsers.trendLabel")}
                emptyLabel={t("adminUsers.trendEmpty")}
                languageCode={languageCode}
              />
            </Card>
          </>
        )}

        {error !== "forbidden" && (
          <div className="flex flex-wrap items-end gap-3">
            <label className="min-w-48 flex-1 space-y-1 text-sm">
              <span>{t("adminUsers.search")}</span>
              <Input
                value={query}
                placeholder={t("adminUsers.searchPlaceholder")}
                maxLength={adminUserSearchLimit}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            {filterControls.map(
              ({ name, value, update, options, optionLabel }) => (
                <label key={name} className="grid gap-1 text-sm">
                  {t(`adminUsers.filters.${name}`)}
                  <select
                    className={selectClass}
                    value={value}
                    onChange={(event) => {
                      update(event.target.value);
                      setPage(1);
                    }}
                  >
                    {options.map((option) => (
                      <option key={option} value={option}>
                        {optionLabel(option)}
                      </option>
                    ))}
                  </select>
                </label>
              ),
            )}
          </div>
        )}

        <Card className="overflow-hidden">
          {loading && !result && (
            <p role="status" className="p-6">
              {t("adminUsers.loading")}
            </p>
          )}
          {error && (
            <div className="flex items-center gap-4 p-6">
              <p role="alert">{t(`adminUsers.${error}`)}</p>
              {error !== "forbidden" && (
                <Button variant="outline" onClick={() => setRetry(retry + 1)}>
                  {t("adminUsers.retry")}
                </Button>
              )}
            </div>
          )}
          {result &&
            !error &&
            (result.users.length === 0 ? (
              <p role="status" className="p-6">
                {t("adminUsers.empty")}
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    {columns.map((column) => (
                      <TableHead key={column} scope="col">
                        {t(`adminUsers.columns.${column}`)}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.users.map((user) => {
                    const source = lastSeenSource(user);
                    return (
                      <TableRow
                        key={user.id}
                        className="cursor-pointer"
                        onClick={() => setSelectedUser(user)}
                      >
                        <TableCell>
                          <button
                            type="button"
                            className="text-left font-medium hover:underline"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedUser(user);
                            }}
                          >
                            {user.username || t("admin.unknownUser")}
                          </button>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className="text-muted-foreground">
                              #{user.id}
                            </span>
                            <Badge variant="outline">
                              {t(`adminUsers.${user.role}`)}
                            </Badge>
                            <Badge
                              variant={
                                user.status === "suspended"
                                  ? "destructive"
                                  : "outline"
                              }
                            >
                              {t(`adminUsers.options.${user.status}`)}
                            </Badge>
                          </div>
                        </TableCell>
                        <TableCell>
                          {user.email ?? t("adminUsers.notRecorded")}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1.5">
                            {providers.map((name) =>
                              providerBadge(name, user.oauth[name]),
                            )}
                          </div>
                        </TableCell>
                        <TableCell>{dateLabel(user.created_at)}</TableCell>
                        <TableCell>
                          <div>{dateLabel(user.last_seen_at)}</div>
                          {source && (
                            <div className="mt-1 text-xs text-muted-foreground">
                              {source}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>{dateLabel(user.last_login_at)}</TableCell>
                        <TableCell>
                          {numberFormat.format(user.visit_count)}
                        </TableCell>
                        <TableCell>
                          {numberFormat.format(user.page_view_count)}
                        </TableCell>
                        <TableCell>
                          {user.top_page ? (
                            <code className="text-xs">{user.top_page}</code>
                          ) : (
                            <span className="text-muted-foreground">
                              {t("adminUsers.notRecorded")}
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            ))}
        </Card>
        {result && result.total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span role="status" className="text-sm text-muted-foreground">
              {t("adminUsers.showing", {
                start: numberFormat.format(
                  (result.page - 1) * result.pageSize + 1,
                ),
                end: numberFormat.format(
                  Math.min(result.page * result.pageSize, result.total),
                ),
                total: numberFormat.format(result.total),
              })}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={result.page === 1}
                onClick={() => setPage(result.page - 1)}
              >
                {t("adminUsers.previous")}
              </Button>
              <Button
                variant="outline"
                disabled={result.page * result.pageSize >= result.total}
                onClick={() => setPage(result.page + 1)}
              >
                {t("adminUsers.next")}
              </Button>
            </div>
          </div>
        )}
      </main>

      <Sheet
        open={Boolean(selectedUser)}
        onOpenChange={(open) => {
          if (!open) setSelectedUser(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-full overflow-y-auto sm:max-w-xl"
        >
          {selectedUser && (
            <>
              <SheetHeader>
                <SheetTitle>
                  {t("adminUsers.detailTitle", {
                    username:
                      selectedUser.username || t("admin.unknownUser"),
                  })}
                </SheetTitle>
                <SheetDescription>
                  {t("adminUsers.detailDescription")}
                </SheetDescription>
              </SheetHeader>
              <div className="mt-4 space-y-5">
                <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  <span>#{selectedUser.id}</span>
                  {selectedUser.email && <span>{selectedUser.email}</span>}
                  <Badge variant="outline">
                    {t(`adminUsers.${selectedUser.role}`)}
                  </Badge>
                </div>
                {detailLoading && (
                  <p role="status" className="text-sm text-muted-foreground">
                    {t("adminUsers.detailLoading")}
                  </p>
                )}
                {detailError && (
                  <div className="flex items-center gap-4">
                    <p role="alert" className="text-sm">
                      {t("adminUsers.detailError")}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setDetailRetry((value) => value + 1)}
                    >
                      {t("adminUsers.retry")}
                    </Button>
                  </div>
                )}
                {detail && (
                  <>
                    <dl className="grid grid-cols-2 gap-3">
                      {[
                        [
                          t("adminUsers.columns.visits"),
                          numberFormat.format(detail.summary.visits),
                        ],
                        [
                          t("adminUsers.columns.pageViews"),
                          numberFormat.format(detail.summary.page_views),
                        ],
                        [
                          t("adminUsers.stats.signInsInRange"),
                          numberFormat.format(detail.summary.sign_ins),
                        ],
                        [
                          t("adminUsers.activeDays"),
                          numberFormat.format(detail.summary.active_days),
                        ],
                      ].map(([label, value]) => (
                        <Card key={label} className="p-3">
                          <dt className="text-xs text-muted-foreground">
                            {label}
                          </dt>
                          <dd className="text-xl font-semibold">{value}</dd>
                        </Card>
                      ))}
                    </dl>
                    <div className="text-sm text-muted-foreground">
                      <p>
                        {t("adminUsers.columns.lastSeen")}:{" "}
                        {dateLabel(detail.summary.last_seen_at)}
                      </p>
                      <p>
                        {t("adminUsers.columns.lastLogin")}:{" "}
                        {dateLabel(detail.summary.last_login_at)}
                      </p>
                      <p>
                        {t("adminUsers.lastPage")}:{" "}
                        {detail.summary.last_page ? (
                          <code className="text-foreground">
                            {detail.summary.last_page}
                          </code>
                        ) : (
                          t("adminUsers.notRecorded")
                        )}
                      </p>
                      <p>
                        {t("adminUsers.columns.topPage")}:{" "}
                        {detail.summary.top_page ? (
                          <code className="text-foreground">
                            {detail.summary.top_page}
                          </code>
                        ) : (
                          t("adminUsers.notRecorded")
                        )}
                      </p>
                    </div>
                    <Card className="p-4">
                      <h3 className="mb-3 text-sm font-semibold">
                        {t("adminUsers.trendTitle")}
                      </h3>
                      <ActivityTrendChart
                        data={detail.daily.map((point) => ({
                          date: point.date,
                          pageViews: point.pageViews,
                          visits: point.visits,
                        }))}
                        series={[
                          {
                            key: "pageViews",
                            label: t("adminUsers.pageViewsLegend"),
                            color: "#10b981",
                          },
                          {
                            key: "visits",
                            label: t("adminUsers.columns.visits"),
                            color: "#6366f1",
                          },
                        ]}
                        label={t("adminUsers.trendLabel")}
                        emptyLabel={t("adminUsers.trendEmpty")}
                        languageCode={languageCode}
                      />
                    </Card>
                    <div>
                      <h3 className="mb-2 text-sm font-semibold">
                        {t("adminUsers.recentActivity")}
                      </h3>
                      {detail.recent.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                          {t("adminUsers.noRecentActivity")}
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {detail.recent.map((event, index) => (
                            <li
                              key={`${event.at}-${event.type}-${index}`}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm"
                            >
                              <span>{activityEventLabel(event)}</span>
                              <span className="text-muted-foreground">
                                {dateLabel(event.at)}
                              </span>
                            </li>

                          ))}
                        </ul>
                      )}
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </Layout>
  );
}
