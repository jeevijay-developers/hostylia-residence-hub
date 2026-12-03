import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, LogOut } from "lucide-react";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { fetchOwnProfile } from "@/components/dashboard/EditProfileDialog";
import { useAvatarUrl } from "@/lib/avatar";
import { signOut } from "@/lib/auth";
import { usePropertyStore } from "@/stores/property-store";

interface SignOutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  confirmLabel?: string;
}

/**
 * Sign-out confirmation: icon, the account being signed out (photo/initial,
 * name, email — from the cached ["own-profile"] query the top bar already
 * loads), a short reassurance, and Cancel / Sign out. While signing out the
 * dialog stays open with a spinner and cannot be dismissed, so a slow network
 * doesn't look like nothing happened.
 */
export function SignOutDialog({
  open,
  onOpenChange,
  title = "Sign out?",
  confirmLabel = "Sign out",
}: SignOutDialogProps) {
  const [isSigningOut, setIsSigningOut] = useState(false);
  const { data: profile } = useQuery({
    queryKey: ["own-profile"],
    queryFn: fetchOwnProfile,
    enabled: open,
  });
  const avatarUrl = useAvatarUrl(open ? profile?.avatar_path : null);
  const name = profile?.full_name || profile?.preferred_name || "";
  const initial = name.trim()[0]?.toUpperCase() ?? "?";

  const handleSignOut = async () => {
    setIsSigningOut(true);
    try {
      await signOut();
    } finally {
      // The persisted property belongs to this user's tenant — don't carry it
      // over to whoever signs in next on this browser. Wipe the stored copy only
      // after the network call: a mounted PropertySwitcher reconciles a null
      // in-memory selection back to its first property while signOut() is in
      // flight, so resetting state up front would just be re-persisted.
      // clearStorage() leaves in-memory state alone, so nothing rewrites it
      // before the hard redirect below drops the store.
      usePropertyStore.persist.clearStorage();
      window.location.href = "/login";
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!isSigningOut) onOpenChange(next);
      }}
    >
      <AlertDialogContent className="max-w-sm gap-5 rounded-3xl p-6">
        <AlertDialogHeader className="items-center space-y-3 text-center sm:text-center">
          <span
            className="grid h-14 w-14 place-items-center rounded-full bg-destructive/10 text-destructive"
            aria-hidden="true"
          >
            <LogOut className="h-6 w-6" />
          </span>
          <AlertDialogTitle className="font-display text-xl">{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-center">
            You&apos;ll need to sign in again to get back to your dashboard. Nothing you&apos;ve
            saved will be lost.
          </AlertDialogDescription>
        </AlertDialogHeader>

        {name || profile?.email ? (
          <div className="flex items-center gap-3 rounded-2xl border border-border/70 bg-muted/40 p-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-primary/15 text-sm font-semibold text-primary">
              {avatarUrl ? (
                <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                initial
              )}
            </span>
            <span className="min-w-0">
              <span className="block text-xs text-muted-foreground">Signed in as</span>
              <span className="block truncate text-sm font-semibold text-foreground">
                {name || profile?.email}
              </span>
              {name && profile?.email ? (
                <span className="block truncate text-xs text-muted-foreground">
                  {profile.email}
                </span>
              ) : null}
            </span>
          </div>
        ) : null}

        <AlertDialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:space-x-0">
          <AlertDialogCancel disabled={isSigningOut} className="mt-0 min-h-11 flex-1 sm:mt-0">
            Stay signed in
          </AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            className="min-h-11 flex-1"
            disabled={isSigningOut}
            onClick={() => void handleSignOut()}
          >
            {isSigningOut ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <LogOut className="h-4 w-4" aria-hidden="true" />
            )}
            {isSigningOut ? "Signing out…" : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
