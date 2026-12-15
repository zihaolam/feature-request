import { PlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { WebhookHeader } from "./trpc";

export interface HeaderRow {
  key: string;
  name: string;
  value: string;
  secret: boolean;
  /** The name of the stored secret that an empty value keeps. */
  stored?: string;
}

export const newRow = (h: Partial<HeaderRow> = {}): HeaderRow => ({
  key: crypto.randomUUID(),
  name: "",
  value: "",
  secret: false,
  ...h,
});

export const toRows = (headers: WebhookHeader[]) =>
  headers.map((h) =>
    newRow({
      name: h.name,
      value: h.secret ? "" : h.value,
      secret: h.secret,
      stored: h.secret ? h.name : undefined,
    }),
  );

export const keepsStored = (r: HeaderRow) =>
  r.secret && r.stored?.toLowerCase() === r.name.trim().toLowerCase();

/** Key and value rows, like the variables of a Cloudflare Worker. */
export default function HeadersEditor({
  rows,
  onChange,
}: {
  rows: HeaderRow[];
  onChange: (rows: HeaderRow[]) => void;
}) {
  const set = (key: string, patch: Partial<HeaderRow>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <div className="flex flex-col gap-2">
      {rows.map((r) => (
        <div key={r.key} className="flex items-center gap-2">
          <Input
            className="w-2/5 font-mono text-xs"
            value={r.name}
            onChange={(e) => set(r.key, { name: e.target.value })}
            placeholder="Authorization"
            aria-label="Header name"
          />
          <Input
            className="min-w-0 flex-1 font-mono text-xs"
            type={r.secret ? "password" : "text"}
            autoComplete={r.secret ? "new-password" : "off"}
            value={r.value}
            onChange={(e) => set(r.key, { value: e.target.value })}
            placeholder={keepsStored(r) ? "Saved. Type to replace" : "Value"}
            aria-label="Header value"
          />
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Switch
              checked={r.secret}
              onCheckedChange={(secret) => set(r.key, { secret })}
            />
            Secret
          </label>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Remove header"
            onClick={() => onChange(rows.filter((x) => x.key !== r.key))}
          >
            <Trash2Icon />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => onChange([...rows, newRow()])}
      >
        <PlusIcon /> Add header
      </Button>
    </div>
  );
}
