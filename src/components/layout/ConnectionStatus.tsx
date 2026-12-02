import { useEffect, useRef, useState } from "react";
import { WifiOff } from "lucide-react";
import { toast } from "sonner";

/**
 * Tells the user when their connection drops. While offline, data requests pause instead of
 * failing (TanStack Query's default "online" network mode) and pages keep showing what they had;
 * when the connection returns, every page refetches by itself (refetchOnReconnect) and a short
 * "Back online" note confirms it.
 */
export function ConnectionStatus() {
  const [isOffline, setIsOffline] = useState(false);
  const wasOffline = useRef(false);

  useEffect(() => {
    const update = () => {
      const offline = !navigator.onLine;
      setIsOffline(offline);
      if (!offline && wasOffline.current) toast.success("Back online — refreshing your data.");
      wasOffline.current = offline;
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  if (!isOffline) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-4 z-[100] mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-2 rounded-full border border-warning/30 bg-card px-4 py-2 text-sm text-foreground shadow-lg"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
      <span>
        You&apos;re offline. Showing what was already loaded — we&apos;ll refresh when you&apos;re
        back.
      </span>
    </div>
  );
}
