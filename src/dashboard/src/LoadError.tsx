import { AlertCircleIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ApiError } from "./api";

const textOf = (error: unknown, fallback: string) => {
  if (error instanceof ApiError && error.status === 401)
    return "Your Cloudflare Access sign-in has expired. Reload the page to sign in again.";
  if (error instanceof ApiError && error.status === 404)
    return "This could not be found. It may have been deleted.";
  if (
    error instanceof ApiError &&
    error.status === 500 &&
    error.code.startsWith("Server misconfigured")
  )
    return error.code;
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
