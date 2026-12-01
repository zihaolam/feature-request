import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  EyeIcon,
  EyeOffIcon,
  PlusIcon,
  RefreshCwIcon,
  SendIcon,
  Trash2Icon,
  WebhookIcon,
  XCircleIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { Switch } from "@/components/ui/switch";
import {
  api,
  ApiError,
  deliveriesQuery,
  projectsQuery,
  webhooksQuery,
  type Webhook,
} from "./api";
import CopyButton, { CodeBlock } from "./CopyButton";
import { timeAgo } from "./format";
import LoadError from "./LoadError";
import Loading from "./Loading";

const ALL = "__all";

function WebhookDialog({
  open,
  onOpenChange,
  webhook,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  webhook?: Webhook;
}) {
  const qc = useQueryClient();
  const projects = useQuery(projectsQuery());
  const [name, setName] = useState(webhook?.name ?? "");
  const [url, setUrl] = useState(webhook?.url ?? "");
  const [project, setProject] = useState(webhook?.project_id ?? ALL);
  const save = useMutation({
    mutationFn: () => {
      const json = { name, url, project_id: project === ALL ? null : project };
      return webhook
        ? api<Webhook>(`/webhooks/${webhook.id}`, { method: "PATCH", json })
        : api<Webhook>("/webhooks", { method: "POST", json });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["webhooks"] });
      onOpenChange(false);
      if (!webhook) {
        setName("");
        setUrl("");
        setProject(ALL);
      }
    },
  });
  const error =
    save.error instanceof ApiError && save.error.code === "invalid_url"
      ? "Enter a full https:// URL."
      : save.isError
        ? "Could not save the webhook."
        : null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {webhook ? "Edit webhook" : "New webhook"}
            </DialogTitle>
            <DialogDescription>
              Every new feature request is POSTed to this URL as signed JSON —
              point it at the routine that triages the request and opens a PR.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="w-url">Payload URL</Label>
            <Input
              id="w-url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://agent.example.com/hooks/feature-request"
              autoFocus
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="w-name">Name</Label>
            <Input
              id="w-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Triage agent"
            />
          </div>
          <div className="grid gap-2">
            <Label>Send requests from</Label>
            <Select value={project} onValueChange={setProject}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All projects</SelectItem>
                {projects.data?.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!url.trim() || save.isPending}>
              {webhook ? "Save" : "Add webhook"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function NewWebhookButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <PlusIcon /> New webhook
      </Button>
      <WebhookDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

function Deliveries({ id }: { id: string }) {
  const q = useQuery({ ...deliveriesQuery(id), refetchInterval: 10_000 });
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} />;
  if (q.data.length === 0)
    return <p className="text-sm text-muted-foreground">No deliveries yet.</p>;
  return (
    <ul className="divide-y rounded-md border text-sm">
      {q.data.map((d) => (
        <li key={d.id} className="flex flex-col gap-1 px-3 py-2">
          <div className="flex items-center gap-2">
            {d.ok ? (
              <CheckCircle2Icon className="size-4 shrink-0 text-emerald-600" />
            ) : (
              <XCircleIcon className="size-4 shrink-0 text-destructive" />
            )}
            <Badge variant="outline" className="font-mono font-normal">
              {d.event}
            </Badge>
            <span className="min-w-0 truncate">
              {d.request_id ? (
                <a
                  className="underline-offset-4 hover:underline"
                  href={`#/request?id=${d.request_id}`}
                >
                  {d.request_title ?? d.request_id}
                </a>
              ) : (
                <span className="text-muted-foreground">Test ping</span>
              )}
            </span>
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">
              {d.status_code ?? "—"} · {d.duration_ms ?? 0}ms · try {d.attempt}{" "}
              · {timeAgo(d.created_at)}
            </span>
          </div>
          {(d.error || (!d.ok && d.response_body)) && (
            <pre className="truncate pl-6 font-mono text-xs text-muted-foreground">
              {d.error ?? d.response_body}
            </pre>
          )}
        </li>
      ))}
    </ul>
  );
}

function WebhookCard({ hook }: { hook: Webhook }) {
  const qc = useQueryClient();
  const [showSecret, setShowSecret] = useState(false);
  const [editing, setEditing] = useState(false);
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["webhooks"] });
    void qc.invalidateQueries({ queryKey: ["deliveries", hook.id] });
  };
  const patch = useMutation({
    mutationFn: (json: Record<string, unknown>) =>
      api(`/webhooks/${hook.id}`, { method: "PATCH", json }),
    onSuccess: invalidate,
  });
  const test = useMutation({
    mutationFn: () =>
      api<{
        ok: boolean;
        last: { status_code: number | null; error: string | null } | null;
      }>(`/webhooks/${hook.id}/test`, { method: "POST" }),
    onSettled: invalidate,
  });
  const remove = useMutation({
    mutationFn: () => api(`/webhooks/${hook.id}`, { method: "DELETE" }),
    onSuccess: invalidate,
  });

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {hook.last_ok === 1 && (
            <span
              className="size-2 rounded-full bg-emerald-500"
              title="Last delivery succeeded"
            />
          )}
          {hook.last_ok === 0 && (
            <span
              className="size-2 rounded-full bg-destructive"
              title="Last delivery failed"
            />
          )}
          {hook.name}
          <Badge variant="secondary" className="font-normal">
            {hook.project_name ?? "All projects"}
          </Badge>
          {!hook.enabled && (
            <Badge variant="outline" className="font-normal">
              Paused
            </Badge>
          )}
        </CardTitle>
        <CardDescription className="font-mono text-xs break-all">
          {hook.url}
        </CardDescription>
        <CardAction className="flex items-center gap-2">
          <Switch
            checked={hook.enabled}
            onCheckedChange={(enabled) => patch.mutate({ enabled })}
            aria-label="Enabled"
          />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs text-muted-foreground">
            Signing secret
          </Label>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/50 px-2 py-1.5 font-mono text-xs">
              {showSecret ? hook.secret : "whsec_" + "•".repeat(24)}
            </code>
            <Button
              variant="outline"
              size="icon-sm"
              onClick={() => setShowSecret((s) => !s)}
              aria-label="Reveal secret"
            >
              {showSecret ? <EyeOffIcon /> : <EyeIcon />}
            </Button>
            <CopyButton text={hook.secret} />
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Rotate secret"
              title="Rotate secret"
              onClick={() => {
                if (
                  confirm(
                    "Rotate the signing secret? The receiver must be updated with the new one.",
                  )
                ) {
                  patch.mutate({ rotate_secret: true });
                }
              }}
            >
              <RefreshCwIcon />
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={test.isPending}
            onClick={() => test.mutate()}
          >
            <SendIcon /> {test.isPending ? "Sending…" : "Send test ping"}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive"
            onClick={() => {
              if (confirm(`Delete the webhook "${hook.name}"?`))
                remove.mutate();
            }}
          >
            <Trash2Icon /> Delete
          </Button>
          {test.data && (
            <span
              className={`text-sm ${test.data.ok ? "text-emerald-600" : "text-destructive"}`}
            >
              {test.data.ok
                ? `Delivered (${test.data.last?.status_code})`
                : `Failed: ${test.data.last?.error ?? `HTTP ${test.data.last?.status_code}`}`}
            </span>
          )}
          {hook.last_delivery_at && (
            <span className="ml-auto text-xs text-muted-foreground">
              Last delivery {timeAgo(hook.last_delivery_at)}
            </span>
          )}
        </div>
        <Collapsible>
          <CollapsibleTrigger className="group flex items-center gap-1 text-sm font-medium">
            <ChevronDownIcon className="size-4 transition-transform group-data-[state=closed]:-rotate-90" />
            Recent deliveries
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2">
            <Deliveries id={hook.id} />
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
      {editing && (
        <WebhookDialog
          open={editing}
          onOpenChange={setEditing}
          webhook={hook}
        />
      )}
    </Card>
  );
}

const SAMPLE_PAYLOAD = `{
  "id": "whd_…",
  "event": "feature_request.created",
  "sent_at": "2026-12-01T10:00:00.000Z",
  "project": { "id": "prj_…", "name": "Claims portal", "description": "…" },
  "feature_request": {
    "id": "fr_…", "number": 12, "status": "open",
    "title": "Bulk-export claims as CSV",
    "description": "…",
    "reporter": { "email": "jane@lawdify.ai" },
    "page": { "url": "https://app…/claims", "title": "Claims" },
    "element": {
      "selector": "#toolbar > button:nth-of-type(2)", "tag": "button",
      "text": "Export", "html": "<button …>Export</button>",
      "componentStack": [{ "name": "ClaimsToolbar", "source": "src/claims/Toolbar.tsx:42:7" }]
    },
    "context": { "viewport": { "width": 1440, "height": 900 }, "userAgent": "…" },
    "dashboard_url": "https://…/#/request?id=fr_…"
  }
}`;

const VERIFY = `// Node / Workers: verify X-FR-Signature before trusting the body
const ts = req.headers["x-fr-timestamp"];
const expected = "sha256=" + hmacSha256Hex(SECRET, \`\${ts}.\${rawBody}\`);
if (!timingSafeEqual(expected, req.headers["x-fr-signature"])) reject();
if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) reject(); // replay window`;

export default function WebhooksView() {
  const hooks = useQuery(webhooksQuery());
  const [creating, setCreating] = useState(false);
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-3">
      {hooks.isPending ? (
        <Loading />
      ) : hooks.isError ? (
        <LoadError error={hooks.error} />
      ) : hooks.data.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 py-12 text-center">
          <WebhookIcon className="size-8 text-muted-foreground" />
          <p className="font-medium">No webhooks yet</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Add a webhook to send every new feature request to an agent that
            triages it, makes the change and opens a pull request.
          </p>
          <Button size="sm" onClick={() => setCreating(true)}>
            <PlusIcon /> New webhook
          </Button>
        </Card>
      ) : (
        hooks.data.map((h) => <WebhookCard key={h.id} hook={h} />)
      )}
      <Card className="gap-4">
        <CardHeader>
          <CardTitle className="text-base">Payload</CardTitle>
          <CardDescription>
            <code className="font-mono text-xs">POST</code> with{" "}
            <code className="font-mono text-xs">application/json</code>.
            Headers: <code className="font-mono text-xs">X-FR-Event</code>,{" "}
            <code className="font-mono text-xs">X-FR-Delivery</code>,{" "}
            <code className="font-mono text-xs">X-FR-Timestamp</code>,{" "}
            <code className="font-mono text-xs">X-FR-Signature</code>. A non-2xx
            answer is retried twice (after 2s and 8s); a 4xx other than 408/429
            is not retried.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <CodeBlock code={SAMPLE_PAYLOAD} />
          <CodeBlock code={VERIFY} />
        </CardContent>
      </Card>
      <WebhookDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
