import type { Status } from "@feature-request/worker/types";

export { STATUSES, type Status } from "@feature-request/worker/types";

export const STATUS_LABELS: Record<Status, string> = {
  open: "Open",
  triaged: "Triaged",
  in_progress: "In progress",
  pr_opened: "PR opened",
  done: "Done",
  wont_do: "Won't do",
};
