import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Check, ChevronsUpDown, Loader2 } from "lucide-react";

import { PaginationBar } from "@/components/dashboard/PaginationBar";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useStudentsInProperty } from "@/lib/ops";
import { createVisitor, isExpectedYearValid } from "@/lib/operations.functions";
import { cn, getErrorMessage } from "@/lib/utils";

const HOST_PAGE_SIZE = 20;

/** Register a visitor for a host student (createVisitor). Logic unchanged from the old page. */
export function RegisterVisitorDialog({
  open,
  onOpenChange,
  propertyId,
  createVis,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  propertyId: string | null;
  createVis: ReturnType<typeof useServerFn<typeof createVisitor>>;
}) {
  const qc = useQueryClient();
  const [hostPage, setHostPage] = useState(0);
  const [hostSearch, setHostSearch] = useState("");
  const [debouncedHostSearch, setDebouncedHostSearch] = useState("");
  const [hostLabel, setHostLabel] = useState("");
  useEffect(() => {
    if (hostSearch === debouncedHostSearch) return;
    const timer = window.setTimeout(() => {
      setDebouncedHostSearch(hostSearch);
      setHostPage(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [hostSearch, debouncedHostSearch]);
  const students = useStudentsInProperty(propertyId, {
    page: hostPage,
    pageSize: HOST_PAGE_SIZE,
    search: debouncedHostSearch,
  });
  const hostRows = students.data?.rows ?? [];
  const [hostId, setHostId] = useState("");
  const [hostPickerOpen, setHostPickerOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [purpose, setPurpose] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [expectedTime, setExpectedTime] = useState("");

  function reset() {
    setHostId("");
    setHostLabel("");
    setHostSearch("");
    setHostPage(0);
    setName("");
    setPhone("");
    setPurpose("");
    setExpectedDate("");
    setExpectedTime("");
  }

  const registerMut = useMutation({
    mutationFn: async () => {
      const expected_at = expectedDate
        ? new Date(`${expectedDate}T${expectedTime || "00:00"}`).toISOString()
        : undefined;
      return createVis({
        data: { host_student_id: hostId, name, phone, purpose, expected_at },
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["visitors"] });
      toast.success("Visitor registered.");
      reset();
      onOpenChange(false);
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not register visitor.")),
  });

  const expectedDateInvalid = !!expectedDate && !isExpectedYearValid(expectedDate);

  const canSubmit =
    !!hostId &&
    name.trim().length >= 2 &&
    phone.trim().length >= 6 &&
    purpose.trim().length >= 2 &&
    !expectedDateInvalid;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader className="text-left">
          <DialogTitle>Register visitor</DialogTitle>
          <DialogDescription>
            Who is visiting, and which student are they here to meet?
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="visitor-host">Host student</Label>
            <Popover open={hostPickerOpen} onOpenChange={setHostPickerOpen}>
              <PopoverTrigger asChild>
                <Button
                  id="visitor-host"
                  variant="outline"
                  role="combobox"
                  aria-expanded={hostPickerOpen}
                  className="h-10 w-full justify-between rounded-xl font-normal"
                >
                  <span className="truncate">
                    {hostId ? hostLabel || "Selected student" : "Select student"}
                  </span>
                  <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-(--radix-popover-trigger-width) p-0">
                <Command shouldFilter={false}>
                  <CommandInput
                    placeholder="Search by name…"
                    value={hostSearch}
                    onValueChange={setHostSearch}
                  />
                  <CommandList>
                    <CommandEmpty>
                      {students.isLoading ? "Loading…" : "No student found."}
                    </CommandEmpty>
                    <CommandGroup>
                      {hostRows.map((s) => (
                        <CommandItem
                          key={s.id}
                          value={s.full_name}
                          className="min-h-10"
                          onSelect={() => {
                            setHostId(s.id);
                            setHostLabel(s.full_name);
                            setHostPickerOpen(false);
                          }}
                        >
                          <Check
                            className={cn("h-4 w-4", hostId === s.id ? "opacity-100" : "opacity-0")}
                            aria-hidden="true"
                          />
                          {s.full_name}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                  {(students.data?.total ?? 0) > HOST_PAGE_SIZE && (
                    <PaginationBar
                      page={hostPage}
                      pageSize={HOST_PAGE_SIZE}
                      total={students.data?.total ?? 0}
                      onPageChange={setHostPage}
                    />
                  )}
                </Command>
              </PopoverContent>
            </Popover>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="visitor-name">Visitor name</Label>
            <Input
              id="visitor-name"
              className="h-10 rounded-xl"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Full name"
              autoComplete="off"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="visitor-phone">Phone</Label>
            <Input
              id="visitor-phone"
              className="h-10 rounded-xl"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="10-digit phone"
              autoComplete="off"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="visitor-purpose">Purpose</Label>
            <Input
              id="visitor-purpose"
              className="h-10 rounded-xl"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="e.g. Meeting, delivery"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="visitor-date">Expected date (optional)</Label>
              <Input
                id="visitor-date"
                type="date"
                className="h-10 rounded-xl"
                value={expectedDate}
                min={`${new Date().getFullYear()}-01-01`}
                max={`${new Date().getFullYear()}-12-31`}
                onChange={(e) => setExpectedDate(e.target.value)}
                aria-invalid={expectedDateInvalid}
                aria-describedby={expectedDateInvalid ? "visitor-date-error" : undefined}
              />
              {expectedDateInvalid && (
                <p id="visitor-date-error" className="text-xs text-destructive">
                  Enter a valid date within the current year
                </p>
              )}
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="visitor-time">Expected time (optional)</Label>
              <Input
                id="visitor-time"
                type="time"
                className="h-10 rounded-xl"
                value={expectedTime}
                onChange={(e) => setExpectedTime(e.target.value)}
                disabled={!expectedDate}
              />
            </div>
          </div>
        </div>
        <DialogFooter className="flex-row justify-end gap-2 space-x-0">
          <Button
            variant="outline"
            className="h-10 flex-1 rounded-xl sm:flex-none"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            className="h-10 flex-1 rounded-xl sm:flex-none"
            disabled={!canSubmit || registerMut.isPending}
            onClick={() => registerMut.mutate()}
          >
            {registerMut.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Registering…
              </>
            ) : (
              "Register"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
