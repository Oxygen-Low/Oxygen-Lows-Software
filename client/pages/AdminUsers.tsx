import { useEffect, useState } from "react";
import { ArrowLeft, Users } from "lucide-react";
import { Link } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
  adminUserProviderFilters,
  adminUserSearchLimit,
  adminUserSorts,
  adminUserStatusFilters,
  type AdminUserProvider,
  type AdminUsersResponse,
} from "@shared/adminUsers";

const columns = [
  "user",
  "email",
  "github",
  "google",
  "joined",
  "lastActive",
  "lastLogin",
  "signIns",
] as const;
const providers = ["github", "google"] as const;
const selectClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm";

export default function AdminUsers() {
  const { session } = useAuth();
  const token = session?.access_token;
  const { t, languageCode } = useTranslation();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [provider, setProvider] = useState("all");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("created_desc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("25");
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<AdminUsersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<"forbidden" | "loadError" | null>(null);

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
    setResult(null);
    if (!token) return;

    const controller = new AbortController();
    const params = new URLSearchParams({
      q: search,
      provider,
      status,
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
          if (!controller.signal.aborted)
            setError(response.status === 403 ? "forbidden" : "loadError");
          return;
        }
        const data: AdminUsersResponse = await response.json();
        if (!controller.signal.aborted) setResult(data);
      } catch {
        if (!controller.signal.aborted) setError("loadError");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void loadUsers();
    return () => controller.abort();
  }, [token, search, provider, status, sort, page, pageSize, retry]);

  const dateFormat = new Intl.DateTimeFormat(languageCode, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const relativeFormat = new Intl.RelativeTimeFormat(languageCode, {
    numeric: "auto",
  });
  const numberFormat = new Intl.NumberFormat(languageCode);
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

  function providerBadge(connection: AdminUserProvider) {
    return (
      <Badge
        variant={connection.linked ? "secondary" : "outline"}
        title={
          [connection.login, connection.email].filter(Boolean).join(" · ") ||
          undefined
        }
      >
        {connection.linked
          ? t("adminUsers.connected")
          : t("adminUsers.notConnected")}
      </Badge>
    );
  }

  return (
    <Layout>
      <main className="mx-auto min-w-0 max-w-7xl space-y-6">
        <Link
          to="/admin"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> {t("admin.backToAdmin")}
        </Link>
        <div className="flex items-start gap-3">
          <Users className="h-9 w-9 text-indigo-500" />
          <div>
            <h1 className="text-3xl font-bold">{t("admin.usersTitle")}</h1>
            <p className="text-muted-foreground">{t("adminUsers.subtitle")}</p>
          </div>
        </div>

        {result && (
          <>
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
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
            <p className="text-sm text-muted-foreground">
              {t("adminUsers.activityHint")}
            </p>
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
            {[
              {
                name: "provider",
                value: provider,
                update: setProvider,
                options: adminUserProviderFilters,
              },
              {
                name: "status",
                value: status,
                update: setStatus,
                options: adminUserStatusFilters,
              },
              {
                name: "sort",
                value: sort,
                update: setSort,
                options: adminUserSorts,
              },
              {
                name: "pageSize",
                value: pageSize,
                update: setPageSize,
                options: ["25", "50", "100"],
              },
            ].map(({ name, value, update, options }) => (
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
                      {name === "pageSize"
                        ? numberFormat.format(Number(option))
                        : t(`adminUsers.options.${option}`)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}

        <Card className="overflow-hidden">
          {loading && (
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
                  {result.users.map((user) => (
                    <TableRow key={user.id}>
                      <TableCell>
                        <div className="font-medium">
                          {user.username || t("admin.unknownUser")}
                        </div>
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
                      {providers.map((name) => (
                        <TableCell key={name}>
                          {providerBadge(user.oauth[name])}
                        </TableCell>
                      ))}
                      <TableCell>{dateLabel(user.created_at)}</TableCell>
                      <TableCell>{dateLabel(user.last_active_at)}</TableCell>
                      <TableCell>{dateLabel(user.last_login_at)}</TableCell>
                      <TableCell>
                        {user.last_login_at
                          ? numberFormat.format(user.login_count)
                          : t("adminUsers.notRecorded")}
                      </TableCell>
                    </TableRow>
                  ))}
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
    </Layout>
  );
}
