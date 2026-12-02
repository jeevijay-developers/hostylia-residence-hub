import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    // Imported on demand: route definitions ship in the entry bundle of every
    // page, so a static import would load the Supabase SDK on the marketing site too.
    const { supabase } = await import("@/integrations/supabase/client");
    // getSession() reads the stored session (refreshing an expired token only when needed), so
    // a navigation no longer waits on a round-trip to the Auth server — getUser() made every
    // click in the app pay one, which on a slow connection looked like the page doing nothing.
    // This guard is UX only: every read and write is still checked by RLS / the server
    // middleware against the real token, so a stale or revoked session gets no data.
    const { data, error } = await supabase.auth.getSession();
    const user = data.session?.user;
    if (error || !user) {
      throw redirect({ to: "/login" });
    }
    return { user };
  },
  component: () => <Outlet />,
});
