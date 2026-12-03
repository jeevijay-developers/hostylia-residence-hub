import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useAvatarUrl } from "@/lib/avatar";
import type { ParentChild } from "@/lib/parent";
import { cn } from "@/lib/utils";
import { childInitial } from "./child-format";

export type ChildAvatarSize = "sm" | "md" | "lg";

const SIZE: Record<ChildAvatarSize, string> = {
  sm: "h-9 w-9 text-sm",
  md: "h-12 w-12 text-lg",
  lg: "h-16 w-16 text-2xl sm:h-20 sm:w-20",
};

/**
 * Child photo (signed URL from the private `avatars` bucket; storage RLS lets
 * a linked guardian read it) with the first-letter fallback. Decorative —
 * the child's name is always rendered next to it.
 */
export function ChildAvatar({
  child,
  size = "md",
  className,
}: {
  child: Pick<ParentChild, "student_name" | "photo_path">;
  size?: ChildAvatarSize;
  className?: string;
}) {
  const url = useAvatarUrl(child.photo_path);
  return (
    <Avatar aria-hidden="true" className={cn("shrink-0 rounded-full", SIZE[size], className)}>
      <AvatarImage src={url} alt="" className="object-cover" />
      <AvatarFallback className="rounded-full bg-primary/15 font-display font-bold text-primary">
        {childInitial(child.student_name)}
      </AvatarFallback>
    </Avatar>
  );
}
