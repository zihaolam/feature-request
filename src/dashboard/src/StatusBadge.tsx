import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  api,
  STATUSES,
  STATUS_LABELS,
  type FeatureRequest,
  type Status,
} from "./api";

const DOT: Record<Status, string> = {
  open: "bg-sky-500",
  triaged: "bg-violet-500",
  in_progress: "bg-amber-500",
  pr_opened: "bg-fuchsia-500",
  done: "bg-emerald-500",
  wont_do: "bg-neutral-400",
};

export function StatusDot({ status }: { status: Status }) {
  return <span className={cn("size-1.5 shrink-0 rounded-full", DOT[status])} />;
}

export default function StatusBadge({ status }: { status: Status }) {
  return (
    <Badge variant="outline" className="gap-1.5 bg-background font-normal">
      <StatusDot status={status} />
      {STATUS_LABELS[status]}
    </Badge>
  );
}

/** A status picker that saves on change. */
export function StatusSelect({ request }: { request: FeatureRequest }) {
  const qc = useQueryClient();
  const update = useMutation({
    mutationFn: (status: Status) =>
      api<FeatureRequest>(`/requests/${request.id}`, {
        method: "PATCH",
        json: { status },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["request", request.id] });
      void qc.invalidateQueries({ queryKey: ["requests"] });
    },
  });
  return (
    <Select
      value={update.variables ?? request.status}
      onValueChange={(v) => update.mutate(v as Status)}
    >
      <SelectTrigger size="sm" className="w-40 bg-background">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {STATUSES.map((s) => (
          <SelectItem key={s} value={s}>
            <StatusDot status={s} />
            {STATUS_LABELS[s]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
