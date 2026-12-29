import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { readAuthRedirectError } from "@/lib/auth-redirect-error";
import { resolvePostLoginDestination } from "@/lib/post-login.functions";

/**
 * After successful auth, resolve the user's role and navigate to the right shell.
 * Delegates to `resolvePostLoginDestination` (server) so phone→guardian/student
 * linking and invite activation happen before role checks.
 */
export function RoleRedirect() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const [provisioning, setProvisioning] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function resolve() {
      // Back from Google without a session: explain on the login page.
      const redirectError = readAuthRedirectError(window.location.href);
      if (redirectError) {
        if (redirectError !== "cancelled") {
          toast.error(
            t(redirectError === "banned" ? "auth.accountDisabled" : "auth.googleFailed"),
            { id: "auth-redirect-error" },
          );
        }
        navigate({ to: "/login", replace: true });
        return;
      }
      try {
        setProvisioning(true);
        const result = await resolvePostLoginDestination();

        if (cancelled) return;

        if (result.kind === "login") {
          navigate({ to: "/login" });
          return;
        }
        if (result.kind === "destination") {
          navigate({ to: result.destination });
          return;
        }
        navigate({
          to: "/access-pending",
          search: result.as ? { as: result.as } : undefined,
        });
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Something went wrong");
        }
      } finally {
        if (!cancelled) setProvisioning(false);
      }
    }

    resolve();

    return () => {
      cancelled = true;
    };
  }, [navigate, t]);

  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center">
      <Loader2 className="h-6 w-6 animate-spin text-primary" />
      <p className="text-sm text-muted-foreground">
        {provisioning ? "Signing you in…" : "Taking you to your dashboard…"}
      </p>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
