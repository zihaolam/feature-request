import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { InboxIcon, SearchIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { hostPath, timeAgo } from "./format";
import LoadError from "./LoadError";
import Loading from "./Loading";
import { go, hrefOf } from "./route";
import { STATUSES, STATUS_LABELS } from "./status";
import StatusBadge, { StatusDot } from "./StatusBadge";
import { trpc } from "./trpc";

const ANY = "__any";

export default function RequestsView({
  scope,
  query,
}: {
  scope: "mine" | "all";
  query: URLSearchParams;
}) {
  const project = query.get("project");
  // The URL can hold anything: only a known status is a filter.
  const status = STATUSES.find((s) => s === query.get("status")) ?? null;
  const q = query.get("q") ?? "";
  const [search, setSearch] = useState(q);
  const projects = useQuery(trpc.projects.list.queryOptions());
  const requests = useQuery(
    trpc.requests.list.queryOptions({ scope, project, status, q, limit: 100 }),
  );

  const set = (patch: Record<string, string | null>) =>
    go(scope, { project, status, q: q || null, ...patch });

  // Debounce search into the URL.
  useEffect(() => {
    if (search === q) return;
    const t = setTimeout(() => set({ q: search || null }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const filtered = Boolean(project || status || q);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              scope === "all"
                ? "Search title, description, reporter…"
                : "Search title or description…"
            }
            className="bg-background pl-8"
          />
        </div>
        <Select
          value={project ?? ANY}
          onValueChange={(v) => set({ project: v === ANY ? null : v })}
        >
          <SelectTrigger className="w-44 bg-background">
            <SelectValue placeholder="All projects" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>All projects</SelectItem>
            {projects.data?.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={status ?? ANY}
          onValueChange={(v) => set({ status: v === ANY ? null : v })}
        >
          <SelectTrigger className="w-40 bg-background">
            <SelectValue placeholder="Any status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Any status</SelectItem>
            {STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                <StatusDot status={s} />
                {STATUS_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {requests.isPending ? (
        <Loading />
      ) : requests.isError ? (
        <LoadError error={requests.error} />
      ) : requests.data.items.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 py-12 text-center">
          <InboxIcon className="size-8 text-muted-foreground" />
          <p className="font-medium">
            {filtered
              ? "No requests match these filters"
              : "No feature requests yet"}
          </p>
          <p className="max-w-sm text-sm text-muted-foreground">
            {filtered
              ? "Try clearing a filter."
              : scope === "mine"
                ? "Use the widget on any project that embeds it: click the pointer, pick an element, describe what you want."
                : "Create a project and embed the widget to start collecting requests."}
          </p>
        </Card>
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50">
                <TableHead className="w-16 pl-4">#</TableHead>
                <TableHead>Request</TableHead>
                <TableHead className="hidden md:table-cell">Project</TableHead>
                {scope === "all" && (
                  <TableHead className="hidden lg:table-cell">
                    Reporter
                  </TableHead>
                )}
                <TableHead>Status</TableHead>
                <TableHead className="pr-4 text-right">Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {requests.data.items.map((r) => (
                <TableRow
                  key={r.id}
                  className="cursor-pointer"
                  onClick={() =>
                    (window.location.hash = hrefOf("request", {
                      id: r.id,
                      back: scope,
                    }))
                  }
                >
                  <TableCell className="pl-4 text-muted-foreground tabular-nums">
                    {r.number}
                  </TableCell>
                  <TableCell className="max-w-0 w-full">
                    <div className="truncate font-medium">{r.title}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {r.element ? (
                        <span className="font-mono">
                          {r.element.componentStack[0]?.name
                            ? `${r.element.componentStack[0].name} · `
                            : ""}
                          &lt;
                          {r.element.tag}&gt;
                        </span>
                      ) : (
                        "General"
                      )}
                      {r.page.url && <> · {hostPath(r.page.url)}</>}
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {r.project.name}
                  </TableCell>
                  {scope === "all" && (
                    <TableCell className="hidden text-muted-foreground lg:table-cell">
                      {r.reporter.email}
                    </TableCell>
                  )}
                  <TableCell>
                    <StatusBadge status={r.status} />
                  </TableCell>
                  <TableCell className="pr-4 text-right whitespace-nowrap text-muted-foreground">
                    {timeAgo(r.created_at)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
