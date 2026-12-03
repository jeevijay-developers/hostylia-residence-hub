/**
 * Accountant screen chrome — deliberately the SAME components as the Warden's
 * (identical layout contract: one sr-only <h1>, no visible in-page title, a
 * centred max-w-6xl column or a full-width "wide" variant; inline error card
 * with retry), re-exported under accountant names so accountant screens read
 * naturally and the two staff apps can never drift apart visually.
 *
 * `AccountantScreen` props: `title?` (sr-only h1 — omit ONLY when the content
 * already renders a `ModulePageHeader` / `FinancePageHeader` / `PageHeader`
 * with a title, which emits the sr-only h1 under the Accountant layout's
 * `PageChromeProvider hideTitle`), `width?: "default" | "wide"`,
 * `className?`, `children`.
 *
 * `AccountantErrorState` props: `title`, `description?`, `onRetry?`,
 * `isRetrying?`, `className?`.
 */
export {
  WardenScreen as AccountantScreen,
  type WardenScreenProps as AccountantScreenProps,
} from "@/components/warden/ui/WardenScreen";
export {
  WardenErrorState as AccountantErrorState,
  type WardenErrorStateProps as AccountantErrorStateProps,
} from "@/components/warden/ui/WardenErrorState";
