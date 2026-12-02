import { useRef } from "react";
import { Search, X } from "lucide-react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface NoticeSearchFieldProps {
  query: string;
  onQueryChange: (next: string) => void;
  disabled?: boolean;
}

/** Client-side search over the loaded notices (title + body). */
export function NoticeSearchField({
  query,
  onQueryChange,
  disabled = false,
}: NoticeSearchFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const clearQuery = () => {
    onQueryChange("");
    // The clear button unmounts once the query is empty; keep focus in the field.
    inputRef.current?.focus();
  };

  return (
    <div className="relative" role="search" aria-label="Search notices">
      <Search
        className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        ref={inputRef}
        type="search"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        placeholder="Search notices…"
        aria-label="Search notices by title or message"
        enterKeyHint="search"
        autoComplete="off"
        maxLength={80}
        disabled={disabled}
        className={cn(
          "h-12 rounded-2xl bg-card pl-11 shadow-card-ambient",
          "[&::-webkit-search-cancel-button]:appearance-none",
          query ? "pr-11" : "pr-3.5",
        )}
      />
      {query ? (
        <button
          type="button"
          onClick={clearQuery}
          aria-label="Clear search"
          className="absolute right-1 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
