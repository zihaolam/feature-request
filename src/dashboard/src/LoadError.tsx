import { AlertCircleIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { errorCode } from "./trpc";

const textOf = (error: unknown, fallback: string) => {
  const e = errorCode(error);
  if (e?.code === "UNAUTHORIZED")
    return "Your Cloudflare Access sign-in has expired. Reload the page to sign in again.";
  if (e?.code === "NOT_FOUND")
    return "This could not be found. It may have been deleted.";
  if (e?.message.startsWith("Server misconfigured")) return e.message;
  return fallback;
};

export default function LoadError({
  error,
  fallback = "Could not load this view. Reload the page to try again.",
}: {
  error: unknown;
  fallback?: string;
}) {
  return (
    <Alert variant="destructive">
      <AlertCircleIcon />
      <AlertDescription>{textOf(error, fallback)}</AlertDescription>
    </Alert>
  );
}
