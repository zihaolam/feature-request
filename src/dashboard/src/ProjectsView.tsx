import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CodeIcon, FolderKanbanIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { Textarea } from "@/components/ui/textarea";
import { api, projectsQuery, type Project } from "./api";
import CopyButton, { CodeBlock } from "./CopyButton";
import { timeAgo } from "./format";
import LoadError from "./LoadError";
import Loading from "./Loading";
import { hrefOf } from "./route";

export const embedSnippet = (projectId: string) =>
  `<script\n  src="${window.location.origin}/widget.js"\n  data-project-id="${projectId}"\n  defer\n></script>`;

function EmbedDialog({
  project,
  onClose,
}: {
  project: Project | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={project !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Embed the widget in {project?.name}</DialogTitle>
          <DialogDescription>
            Paste this into the <code>&lt;head&gt;</code> of the app. Feature
            requests from it go to this project.
          </DialogDescription>
        </DialogHeader>
        {project && (
          <div className="flex min-w-0 flex-col gap-4 text-sm">
            <CodeBlock code={embedSnippet(project.id)} />
            <div className="flex flex-col gap-1.5">
              <p className="font-medium">Options</p>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                <li>
                  <code className="font-mono text-xs">
                    data-position="right"
                  </code>{" "}
                  puts the toolbar bottom-right (default is bottom-center;{" "}
                  <code className="font-mono text-xs">"left"</code> also works).
                </li>
                <li>
                  Control it from code with{" "}
                  <code className="font-mono text-xs">
                    window.FeatureRequest.select()
                  </code>
                  , <code className="font-mono text-xs">.open()</code>,{" "}
                  <code className="font-mono text-xs">.hide()</code>.
                </li>
                <li>
                  Only load it for internal users (e.g. staging, or behind your
                  own feature flag).
                </li>
              </ul>
            </div>
            <p className="font-medium">React / Next.js</p>
            <CodeBlock
              code={`import Script from "next/script";\n\n<Script\n  src="${window.location.origin}/widget.js"\n  data-project-id="${project.id}"\n  strategy="afterInteractive"\n/>`}
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ProjectDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const create = useMutation({
    mutationFn: () =>
      api<Project>("/projects", {
        method: "POST",
        json: { name, description },
      }),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: ["projects"] });
      onOpenChange(false);
      setName("");
      setDescription("");
      window.dispatchEvent(
        new CustomEvent("feature-request:show-embed", { detail: p }),
      );
    },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>
              A project is one app that embeds the widget. You'll get a project
              id to paste into its script tag.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="p-name">Name</Label>
            <Input
              id="p-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Claims portal"
              autoFocus
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="p-desc">Description</Label>
            <Textarea
              id="p-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional. Passed along to webhooks, so your agent knows which repo this is."
            />
          </div>
          {create.isError && (
            <p className="text-sm text-destructive">
              Could not create the project.
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || create.isPending}>
              Create project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function NewProjectButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <PlusIcon /> New project
      </Button>
      <ProjectDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

export default function ProjectsView() {
  const qc = useQueryClient();
  const projects = useQuery(projectsQuery());
  const [embed, setEmbed] = useState<Project | null>(null);
  const [creating, setCreating] = useState(false);
  const remove = useMutation({
    mutationFn: (id: string) => api(`/projects/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["projects"] });
      void qc.invalidateQueries({ queryKey: ["requests"] });
    },
  });

  // A freshly created project opens its embed instructions.
  useEffect(() => {
    const onShow = (e: Event) => setEmbed((e as CustomEvent<Project>).detail);
    window.addEventListener("feature-request:show-embed", onShow);
    return () =>
      window.removeEventListener("feature-request:show-embed", onShow);
  }, []);

  if (projects.isPending) return <Loading />;
  if (projects.isError) return <LoadError error={projects.error} />;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-3">
      {projects.data.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 py-12 text-center">
          <FolderKanbanIcon className="size-8 text-muted-foreground" />
          <p className="font-medium">No projects yet</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Create a project for each app you want feedback on, then paste its
            script tag into that app.
          </p>
          <Button size="sm" onClick={() => setCreating(true)}>
            <PlusIcon /> New project
          </Button>
        </Card>
      ) : (
        projects.data.map((p) => (
          <Card key={p.id} className="gap-3">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {p.name}
                <Badge variant="secondary" className="font-normal">
                  <a href={hrefOf("all", { project: p.id })}>
                    {p.request_count} request{p.request_count === 1 ? "" : "s"}
                  </a>
                </Badge>
              </CardTitle>
              <CardDescription className="flex flex-col gap-1">
                {p.description && <span>{p.description}</span>}
                <span className="flex items-center gap-2">
                  <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                    {p.id}
                  </code>
                  <CopyButton text={p.id} />
                  <span className="text-xs">
                    created by {p.created_by} · {timeAgo(p.created_at)}
                  </span>
                </span>
              </CardDescription>
              <CardAction className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setEmbed(p)}>
                  <CodeIcon /> Embed
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Delete project"
                  onClick={() => {
                    if (
                      confirm(
                        `Delete "${p.name}" and its ${p.request_count} request(s)? This cannot be undone.`,
                      )
                    )
                      remove.mutate(p.id);
                  }}
                >
                  <Trash2Icon />
                </Button>
              </CardAction>
            </CardHeader>
          </Card>
        ))
      )}
      <EmbedDialog project={embed} onClose={() => setEmbed(null)} />
      <ProjectDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
