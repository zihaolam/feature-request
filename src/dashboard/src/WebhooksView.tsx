import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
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
import { Textarea } from "@/components/ui/textarea";
import {
  api,
  ApiError,
  deliveriesQuery,
  encryptionKeyQuery,
  projectsQuery,
  webhooksQuery,
  type Webhook,
} from "./api";
import CopyButton, { CodeBlock } from "./CopyButton";
import { timeAgo } from "./format";
import HeadersEditor, { keepsStored, newRow, toRows } from "./HeadersEditor";
import LoadError from "./LoadError";
import Loading from "./Loading";

const ALL = "__all";

/** The body and headers that a known system needs. A preset only fills in the form. */
const CLAUDE_BODY = `{
  "text": "New feature request:\\n\\n{{feature_request}}"
}`;
const claudeHeaders = () => [
  newRow({ name: "Authorization", value: "Bearer ", secret: true }),
  newRow({ name: "anthropic-version", value: "2023-06-01" }),
  newRow({
    name: "anthropic-beta",
    value: "experimental-cc-routine-2026-04-01",
  }),
];

const ERRORS: Record<string, string> = {
  invalid_url: "Enter a full https:// URL.",
  invalid_template:
    "The body must be valid JSON, and each placeholder must name a field of the event.",
  invalid_header_name: "A header name is not valid.",
  invalid_header_value: "A header value has characters that are not allowed.",
  header_value_required: "Each header needs a name and a value.",
  duplicate_header: "Two headers have the same name.",
  reserved_header:
    "Host, Content-Type, Content-Length, User-Agent and X-FR-* are set for you.",
  secrets_need_reentry:
    "The URL is on another host, so type each secret header again.",
  conflict: "Someone else changed this webhook. Close this and try again.",
};

function SigningSecret({ secret }: { secret: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 rounded-md border bg-muted/50 px-2 py-1.5 font-mono text-xs break-all">
          {secret}
        </code>
        <CopyButton text={secret} />
      </div>
      <p className="text-xs text-muted-foreground">
        Copy it now. It is not shown again.
      </p>
    </div>
  );
}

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
  const [headers, setHeaders] = useState(() => toRows(webhook?.headers ?? []));
  const [template, setTemplate] = useState(webhook?.body_template ?? "");
  const [created, setCreated] = useState<string | null>(null);
  const reset = () => {
    setName("");
    setUrl("");
    setProject(ALL);
    setHeaders([]);
    setTemplate("");
    setCreated(null);
    save.reset();
  };
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o && !webhook) reset();
  };
  const save = useMutation({
    mutationFn: () => {
      const json = {
        name,
        url,
        project_id: project === ALL ? null : project,
        body_template: template.trim() || null,
        // An empty secret has no value: the server keeps the stored one.
        headers: headers
          .filter((h) => h.name.trim() || h.value.trim())
          .map(({ name, value, secret }) => ({ name, value, secret })),
      };
      return webhook
        ? api<Webhook>(`/webhooks/${webhook.id}`, { method: "PATCH", json })
        : api<Webhook>("/webhooks", { method: "POST", json });
    },
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: ["webhooks"] });
      void qc.invalidateQueries({ queryKey: ["encryption-key"] });
      // Only a receiver of the default body checks the signature.
      if (!webhook && !saved.body_template && saved.signing_secret)
        setCreated(saved.signing_secret);
      else close(false);
    },
  });
  const error =
    save.error instanceof ApiError && ERRORS[save.error.code]
      ? ERRORS[save.error.code]
      : save.isError
        ? "Could not save the webhook."
        : null;
  if (created)
    return (
      <Dialog open={open} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Webhook added</DialogTitle>
            <DialogDescription>
              The receiver checks X-FR-Signature with this signing secret.
            </DialogDescription>
          </DialogHeader>
          <SigningSecret secret={created} />
          <DialogFooter>
            <Button onClick={() => close(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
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
              Every new feature request is POSTed to this URL as JSON.
            </DialogDescription>
          </DialogHeader>
          {!webhook && (
            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">Fill in for</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setName((n) => n || "Claude routine");
                  setHeaders(claudeHeaders());
                  setTemplate(CLAUDE_BODY);
                }}
              >
                Claude routine
              </Button>
            </div>
          )}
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
          <div className="grid gap-2">
            <Label>Headers</Label>
            <HeadersEditor rows={headers} onChange={setHeaders} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="w-body">Body</Label>
            <Textarea
              id="w-body"
              className="min-h-24 font-mono text-xs md:text-xs"
              spellCheck={false}
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
              placeholder={
                'Empty: the whole event\n\n{ "text": "{{feature_request.title}}" }'
              }
            />
            <p className="text-xs text-muted-foreground">
              <code className="font-mono">{"{{feature_request.title}}"}</code>{" "}
              puts in text.{" "}
              <code className="font-mono">{'"{{json feature_request}}"'}</code>{" "}
              puts in the JSON value. The fields are in the payload on this
              page.
            </p>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => close(false)}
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
          {(d.error || d.response_body) && (
            <pre className="pl-6 font-mono text-xs break-all whitespace-pre-wrap text-muted-foreground">
              {(d.error ?? d.response_body ?? "").slice(0, 400)}
            </pre>
          )}
        </li>
      ))}
    </ul>
  );
}

function WebhookCard({ hook }: { hook: Webhook }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["webhooks"] });
    void qc.invalidateQueries({ queryKey: ["deliveries", hook.id] });
  };
  const patch = useMutation({
    mutationFn: (json: Record<string, unknown>) =>
      api<Webhook>(`/webhooks/${hook.id}`, { method: "PATCH", json }),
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
        {hook.headers.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs text-muted-foreground">Headers</Label>
            <dl className="rounded-md border bg-muted/50 px-2 py-1.5 font-mono text-xs">
              {hook.headers.map((h) => (
                <div key={h.name} className="flex gap-2">
                  <dt className="shrink-0">{h.name}:</dt>
                  <dd className="min-w-0 truncate text-muted-foreground">
                    {h.secret ? "••••••••" : h.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        {patch.data?.signing_secret && (
          <SigningSecret secret={patch.data.signing_secret} />
        )}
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
            variant="outline"
            size="sm"
            onClick={() => {
              if (
                confirm(
                  "Make a new signing secret? The old one stops working at once.",
                )
              )
                patch.mutate({ rotate_secret: true });
            }}
          >
            <RefreshCwIcon /> New signing secret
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

function EncryptionKeyCard() {
  const qc = useQueryClient();
  const q = useQuery(encryptionKeyQuery());
  const rotate = useMutation({
    mutationFn: () => api("/encryption-key/rotate", { method: "POST" }),
    onSuccess: () =>
      void qc.invalidateQueries({ queryKey: ["encryption-key"] }),
  });
  if (!q.data?.key) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Encryption key</CardTitle>
        <CardDescription>
          {rotate.isError
            ? "Could not rotate the key. The old key still works."
            : `Encrypts the secrets. Made ${timeAgo(q.data.key.created_at)} by ${q.data.key.created_by}.`}
        </CardDescription>
        <CardAction>
          <Button
            variant="outline"
            size="sm"
            disabled={rotate.isPending}
            onClick={() => rotate.mutate()}
          >
            <RefreshCwIcon /> Rotate
          </Button>
        </CardAction>
      </CardHeader>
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
      <EncryptionKeyCard />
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
            is not retried. A webhook with its own body is not sent again after
            a timeout.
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
