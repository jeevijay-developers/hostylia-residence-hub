import { AlertTriangle, RotateCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { IconTile, softCardClasses } from "@/components/student/ui";
import { cn } from "@/lib/utils";

export interface WardenErrorStateProps {
  /** Short, friendly headline, e.g. "Couldn't load complaints". */
  title: string;
  description?: string;
  /** Retry handler (usually `() => void query.refetch()`). Omit to hide the button. */
  onRetry?: () => void;
  /** Disables the button and spins its icon while a refetch is running. */
  isRetrying?: boolean;
  className?: string;
}

/**
 * Inline error card with a retry button for warden screens/sections. Status is
 * colour + icon + text (never colour alone); role="alert" announces it.
 */
export function WardenErrorState({
  title,
  description = "Please check your connection and try again.",
  onRetry,
  isRetrying = false,
  className,
}: WardenErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        softCardClasses,
        "flex flex-col items-center gap-3 px-6 py-8 text-center",
        className,
      )}
    >
      <IconTile icon={AlertTriangle} tone="danger" size="md" shape="circle" />
      <div className="space-y-1">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        <p className="max-w-sm text-sm text-muted-foreground">{description}</p>
      </div>
      {onRetry ? (
        <Button
          type="button"
          variant="outline"
          className="min-h-10 rounded-xl"
          onClick={onRetry}
          disabled={isRetrying}
        >
          <RotateCw className={cn("h-4 w-4", isRetrying && "animate-spin")} aria-hidden="true" />
          Try again
        </Button>
      ) : null}
    </div>
  );
}
