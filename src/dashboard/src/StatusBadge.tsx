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
import { STATUSES, STATUS_LABELS, type Status } from "./status";
import { trpc } from "./trpc";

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
export function StatusSelect({
  request,
}: {
  request: { id: string; status: Status };
}) {
  const qc = useQueryClient();
  const update = useMutation(
    trpc.requests.setStatus.mutationOptions({
      onSuccess: () => void qc.invalidateQueries(trpc.requests.pathFilter()),
    }),
  );
  return (
    <Select
      value={update.variables?.status ?? request.status}
      onValueChange={(v) =>
        update.mutate({ id: request.id, status: v as Status })
      }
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
