import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2Icon,
  ExternalLinkIcon,
  RotateCwIcon,
  Trash2Icon,
  XCircleIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { dateTime, timeAgo } from "./format";
import LoadError from "./LoadError";
import Loading from "./Loading";
import { go } from "./route";
import { StatusSelect } from "./StatusBadge";
import { trpc } from "./trpc";

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-3 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

export default function RequestView({ id }: { id: string }) {
  const qc = useQueryClient();
  const me = useQuery(trpc.me.queryOptions());
  const req = useQuery(
    trpc.requests.get.queryOptions({ id }, { refetchInterval: 10_000 }),
  );
  const redeliver = useMutation(
    trpc.requests.redeliver.mutationOptions({
      onSuccess: () =>
        setTimeout(
          () =>
            void qc.invalidateQueries(trpc.requests.get.queryFilter({ id })),
          1500,
        ),
    }),
  );
  const remove = useMutation(
    trpc.requests.delete.mutationOptions({
      onSuccess: () => {
        void qc.invalidateQueries(trpc.requests.list.pathFilter());
        go("mine");
      },
    }),
  );

  if (req.isPending) return <Loading />;
  if (req.isError) return <LoadError error={req.error} />;
  const r = req.data;
  const el = r.element;
  const ctx = r.context;

  return (
    <div className="mx-auto grid w-full max-w-5xl gap-4 lg:grid-cols-[1fr_20rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <Card>
          <CardHeader className="gap-3">
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <Badge variant="secondary">{r.project.name}</Badge>
              <span>#{r.number}</span>
              <span>·</span>
              <span title={dateTime(r.created_at)}>
                {timeAgo(r.created_at)}
              </span>
              <span>·</span>
              <span>{r.reporter.email}</span>
            </div>
            <CardTitle className="text-xl">{r.title}</CardTitle>
          </CardHeader>
          <CardContent>
            {r.description ? (
              <p className="text-sm leading-relaxed whitespace-pre-wrap">
                {r.description}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground italic">
                No description.
              </p>
            )}
          </CardContent>
        </Card>

        {r.screenshot_urls.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {r.screenshot_urls.length === 1 ? "Screenshot" : "Screenshots"}
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col items-start gap-4">
              {r.screenshot_urls.map((url, i) => (
                <a key={i} href={url} target="_blank" rel="noreferrer">
                  <img
                    src={url}
                    alt={`Part ${i + 1} of the page that the reporter selected`}
                    className="max-h-[32rem] max-w-full rounded-md border"
                  />
                </a>
              ))}
            </CardContent>
          </Card>
        )}

        {el && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Selected element</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <dl>
                <Row label="Element">
                  <code className="font-mono text-xs">&lt;{el.tag}&gt;</code>
                  {el.text && (
                    <span className="text-muted-foreground">
                      {" "}
                      “{el.text.slice(0, 120)}”
                    </span>
                  )}
                </Row>
                <Row label="Selector">
                  <code className="font-mono text-xs break-all">
                    {el.selector}
                  </code>
                </Row>
                {el.componentStack.length > 0 && (
                  <Row label="Components">
                    <div className="flex flex-col gap-0.5">
                      {el.componentStack.map((f, i) => (
                        <div key={i} className="font-mono text-xs">
                          {i > 0 && (
                            <span className="text-muted-foreground">in </span>
                          )}
                          {f.name}
                          {f.source && (
                            <span className="text-muted-foreground">
                              {" "}
                              ({f.source})
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </Row>
                )}
                {Object.keys(el.attributes).length > 0 && (
                  <Row label="Attributes">
                    <div className="flex flex-wrap gap-1">
                      {Object.entries(el.attributes).map(([k, v]) => (
                        <Badge
                          key={k}
                          variant="outline"
                          className="font-mono font-normal"
                        >
                          {k}="{v}"
                        </Badge>
                      ))}
                    </div>
                  </Row>
                )}
              </dl>
              <pre className="max-h-64 overflow-auto rounded-md border bg-muted/50 p-3 font-mono text-xs whitespace-pre-wrap break-all">
                {el.html}
              </pre>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">Webhook deliveries</CardTitle>
            <Button
              variant="outline"
              size="sm"
              disabled={redeliver.isPending}
              onClick={() => redeliver.mutate({ id })}
            >
              <RotateCwIcon
                className={redeliver.isPending ? "animate-spin" : ""}
              />
              Redeliver
            </Button>
          </CardHeader>
          <CardContent>
            {r.deliveries.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No deliveries. Add a webhook under Settings → Webhooks to send
                new requests to your agent.
              </p>
            ) : (
              <ul className="divide-y text-sm">
                {r.deliveries.map((d) => (
                  <li key={d.id} className="flex items-center gap-2 py-2">
                    {d.ok ? (
                      <CheckCircle2Icon className="size-4 text-emerald-600" />
                    ) : (
                      <XCircleIcon className="size-4 text-destructive" />
                    )}
                    <span className="font-medium">
                      {d.webhook_name ?? d.webhook_id}
                    </span>
                    <span className="text-muted-foreground">
                      {d.status_code ?? d.error ?? "no response"} · attempt{" "}
                      {d.attempt}
                      {d.duration_ms !== null && ` · ${d.duration_ms}ms`}
                    </span>
                    <span className="ml-auto text-muted-foreground">
                      {timeAgo(d.created_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col gap-4">
        <Card>
          <CardContent className="flex flex-col gap-1">
            <dl>
              <Row label="Status">
                <StatusSelect request={r} />
              </Row>
              <Row label="Project">{r.project.name}</Row>
              <Row label="Reporter">{r.reporter.email}</Row>
              <Row label="Created">{dateTime(r.created_at)}</Row>
              <Row label="Updated">{dateTime(r.updated_at)}</Row>
              {r.page.url && (
                <Row label="Page">
                  <a
                    href={r.page.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 underline-offset-4 hover:underline"
                  >
                    <span className="break-all">
                      {r.page.title || r.page.url}
                    </span>
                    <ExternalLinkIcon className="size-3 shrink-0" />
                  </a>
                </Row>
              )}
              {ctx?.viewport && (
                <Row label="Viewport">
                  {ctx.viewport.width}×{ctx.viewport.height}
                </Row>
              )}
              {ctx?.userAgent && (
                <Row label="Browser">
                  <span className="text-xs text-muted-foreground">
                    {ctx.userAgent}
                  </span>
                </Row>
              )}
            </dl>
          </CardContent>
        </Card>
        {me.data?.email === r.reporter.email && (
          <Button
            variant="outline"
            className="text-destructive"
            disabled={remove.isPending}
            onClick={() => {
              if (
                confirm("Delete this feature request? This cannot be undone.")
              )
                remove.mutate({ id });
            }}
          >
            <Trash2Icon /> Delete request
          </Button>
        )}
      </div>
    </div>
  );
}
