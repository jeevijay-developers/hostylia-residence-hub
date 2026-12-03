import { useId, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Flag, Loader2, RotateCw, Send, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { categoryVisual } from "@/components/student/complaints/complaint-category";
import { COMPLAINT_PRIORITIES } from "@/components/student/complaints/complaint-priority";
import { softCardClasses, toneTextClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useComplaintCategories } from "@/lib/complaint";
import type { ParentChild } from "@/lib/parent";
import { cn } from "@/lib/utils";
import { complaintFormSchema } from "@/schemas/complaint";
import { parentComplaintPriority } from "./complaint-labels";

const TITLE_MAX = 160;
const DESCRIPTION_MAX = 4000;
/** Select sentinel for "no explicit priority" (Radix items cannot use ""). */
const DEFAULT_PRIORITY = "default";

type FieldKey = "category_id" | "title" | "description";

/**
 * Parent "raise a complaint for my child" form. The insert is unchanged from
 * the previous ParentComplaintForm: explicit child (tenant/property/student),
 * created_by = the parent's own user id, is_anonymous = false, priority
 * defaulting to MEDIUM, complaint_number / sla_due_at filled by triggers.
 * RLS ("complaints parent insert") enforces the guardian link +
 * can_create_complaints — the caller only renders this when that flag is on.
 */
export function ParentRaiseComplaintCard({
  child,
  userId,
  onDone,
  onCancel,
}: {
  child: ParentChild;
  userId: string;
  onDone?: () => void;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const ids = {
    category: useId(),
    title: useId(),
    description: useId(),
    priority: useId(),
  };
  const cats = useComplaintCategories(child.property_id);
  const qc = useQueryClient();

  const [categoryId, setCategoryId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<string>("");
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});

  const submit = useMutation({
    mutationFn: async () => {
      const parsed = complaintFormSchema.parse({
        category_id: categoryId,
        title,
        description,
        priority: priority || undefined,
        is_anonymous: false,
      });
      const { error } = await supabase.from("complaints").insert({
        tenant_id: child.tenant_id,
        property_id: child.property_id,
        student_id: child.student_id,
        category_id: parsed.category_id,
        title: parsed.title,
        description: parsed.description,
        priority: parsed.priority ?? "MEDIUM",
        is_anonymous: false,
        created_by: userId,
        complaint_number: "", // trigger fills
        sla_due_at: new Date().toISOString(), // trigger overwrites
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      toast.success(t("parent.complaints.form.submitted"));
      setCategoryId("");
      setTitle("");
      setDescription("");
      setPriority("");
      setErrors({});
      qc.invalidateQueries({ queryKey: ["complaints"] });
      onDone?.();
    },
    onError: (e) =>
      toast.error(e instanceof Error ? e.message : t("parent.complaints.form.failed")),
  });

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submit.isPending) return;
    // Same schema the mutation parses; checked first so problems show inline.
    const check = complaintFormSchema.safeParse({
      category_id: categoryId,
      title,
      description,
      priority: priority || undefined,
      is_anonymous: false,
    });
    if (!check.success) {
      const next: Partial<Record<FieldKey, string>> = {};
      for (const issue of check.error.issues) {
        const key = issue.path[0];
        if (key === "category_id" || key === "title" || key === "description") {
          next[key] ??= t(`parent.complaints.form.errors.${key}`);
        }
      }
      setErrors(next);
      return;
    }
    setErrors({});
    submit.mutate();
  }

  const categories = cats.data ?? [];

  return (
    <section
      aria-labelledby={`${ids.title}-heading`}
      className={cn(softCardClasses, "space-y-4 p-4 sm:p-5")}
    >
      <div>
        <h2
          id={`${ids.title}-heading`}
          className="font-display text-lg font-bold tracking-tight text-foreground"
        >
          {t("parent.complaints.form.title")}
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {t("parent.complaints.form.subtitle", { name: child.student_name })}
        </p>
      </div>

      <form noValidate className="space-y-4" onSubmit={handleSubmit}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor={ids.category}>{t("parent.complaints.form.category")}</Label>
            {cats.isError ? (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                {t("parent.complaints.form.categoriesError")}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="ml-auto min-h-10"
                  onClick={() => void cats.refetch()}
                >
                  <RotateCw className="h-4 w-4" aria-hidden="true" />
                  {t("parent.frame.retry")}
                </Button>
              </div>
            ) : (
              <Select
                value={categoryId}
                onValueChange={(v) => {
                  setCategoryId(v);
                  setErrors((prev) => ({ ...prev, category_id: undefined }));
                }}
                disabled={cats.isLoading}
              >
                <SelectTrigger
                  id={ids.category}
                  className="min-h-11"
                  aria-invalid={errors.category_id ? true : undefined}
                  aria-describedby={errors.category_id ? `${ids.category}-error` : undefined}
                >
                  <SelectValue
                    placeholder={
                      cats.isLoading
                        ? t("parent.complaints.form.categoriesLoading")
                        : t("parent.complaints.form.categoryPlaceholder")
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((c) => {
                    const visual = categoryVisual(c.name);
                    return (
                      <SelectItem key={c.id} value={c.id} className="min-h-10">
                        <span className="inline-flex items-center gap-2">
                          <visual.icon
                            className={cn("h-4 w-4 shrink-0", toneTextClasses[visual.tone])}
                            aria-hidden="true"
                          />
                          {c.name}
                        </span>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            )}
            <FieldError id={`${ids.category}-error`} message={errors.category_id} />
          </div>

          <div className="min-w-0 space-y-1.5">
            <Label htmlFor={ids.priority}>{t("parent.complaints.form.priority")}</Label>
            <Select
              value={priority || DEFAULT_PRIORITY}
              onValueChange={(v) => setPriority(v === DEFAULT_PRIORITY ? "" : v)}
            >
              <SelectTrigger id={ids.priority} className="min-h-11">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={DEFAULT_PRIORITY} className="min-h-10">
                  <span className="inline-flex items-center gap-2">
                    <Flag className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {t("parent.complaints.form.priorityDefault")}
                  </span>
                </SelectItem>
                {COMPLAINT_PRIORITIES.map((p) => {
                  const meta = parentComplaintPriority(t, p);
                  return (
                    <SelectItem key={p} value={p} className="min-h-10">
                      <span className="inline-flex items-center gap-2">
                        <meta.icon
                          className={cn("h-4 w-4 shrink-0", toneTextClasses[meta.tone])}
                          aria-hidden="true"
                        />
                        {meta.label}
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <Label htmlFor={ids.title}>{t("parent.complaints.form.titleLabel")}</Label>
            <span className="text-xs tabular-nums text-muted-foreground">
              {title.length.toLocaleString("en-IN")}/{TITLE_MAX}
            </span>
          </div>
          <Input
            id={ids.title}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setErrors((prev) => ({ ...prev, title: undefined }));
            }}
            maxLength={TITLE_MAX}
            required
            className="min-h-11"
            placeholder={t("parent.complaints.form.titlePlaceholder")}
            aria-invalid={errors.title ? true : undefined}
            aria-describedby={errors.title ? `${ids.title}-error` : undefined}
          />
          <FieldError id={`${ids.title}-error`} message={errors.title} />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <Label htmlFor={ids.description}>{t("parent.complaints.form.description")}</Label>
            <span className="text-xs tabular-nums text-muted-foreground">
              {description.length.toLocaleString("en-IN")}/{DESCRIPTION_MAX.toLocaleString("en-IN")}
            </span>
          </div>
          <Textarea
            id={ids.description}
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              setErrors((prev) => ({ ...prev, description: undefined }));
            }}
            rows={4}
            maxLength={DESCRIPTION_MAX}
            required
            placeholder={t("parent.complaints.form.descriptionPlaceholder", {
              name: child.student_name,
            })}
            aria-invalid={errors.description ? true : undefined}
            aria-describedby={errors.description ? `${ids.description}-error` : undefined}
          />
          <FieldError id={`${ids.description}-error`} message={errors.description} />
        </div>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {onCancel ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-10"
              disabled={submit.isPending}
              onClick={onCancel}
            >
              <X className="h-4 w-4" aria-hidden="true" />
              {t("parent.complaints.form.cancel")}
            </Button>
          ) : null}
          <Button type="submit" className="min-h-10" disabled={submit.isPending}>
            {submit.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
            {submit.isPending
              ? t("parent.complaints.form.submitting")
              : t("parent.complaints.form.submit")}
          </Button>
        </div>
      </form>
    </section>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-xs text-destructive">
      {message}
    </p>
  );
}
