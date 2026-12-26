import type { ReactNode } from "react";
import {
  CircleAlert,
  CircleCheck,
  Download,
  Hourglass,
  Loader2,
  RefreshCw,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { IconTile, type StudentTone } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useReceiptDownload } from "@/lib/finance-downloads";
import { formatInr } from "@/lib/finance";
import { cn } from "@/lib/utils";
import { usePaymentConfirmation, type AwaitedCheckout } from "./usePaymentConfirmation";

/**
 * After checkout (mobile PaymentConfirmSheet): waits for the server's payment row and never claims
 * "paid" on the checkout result. When checkout ended without a result it only says it is checking.
 * Mount it with `key={paymentOrderId}`.
 */
export function PaymentConfirmDialog({
  checkout,
  onClose,
}: {
  checkout: AwaitedCheckout;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { state, checkAgain } = usePaymentConfirmation(checkout);
  const receipt = useReceiptDownload();
  const { isUnsure } = checkout;

  const closeButton = (label: string) => (
    <Button type="button" variant="outline" onClick={onClose}>
      {label}
    </Button>
  );

  let icon: LucideIcon = Loader2;
  let tone: StudentTone = "primary";
  let title = t(`parent.payments.confirm.${isUnsure ? "checkingTitle" : "title"}`);
  let body = t(`parent.payments.confirm.${isUnsure ? "checkingBody" : "body"}`);
  let footer: ReactNode = closeButton(t("parent.payments.confirm.close"));

  if (state.kind === "confirmed") {
    const { payment } = state;
    const isDownloading = receipt.downloadingId === payment.id;
    icon = CircleCheck;
    tone = "success";
    title = t("parent.payments.confirm.doneTitle");
    body = t("parent.payments.confirm.doneBody", { number: payment.payment_number });
    footer = (
      <>
        {closeButton(t("parent.payments.confirm.done"))}
        <Button
          type="button"
          onClick={() =>
            void receipt.download(payment.id, t("parent.payments.receiptDownloadError"))
          }
          aria-disabled={isDownloading || undefined}
          aria-busy={isDownloading}
          className="aria-disabled:cursor-progress aria-disabled:opacity-70"
        >
          {isDownloading ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <Download aria-hidden="true" />
          )}
          {t("parent.payments.downloadReceipt")}
        </Button>
      </>
    );
  } else if (state.kind === "failed") {
    icon = CircleAlert;
    tone = "danger";
    title = t("parent.payments.confirm.failedTitle");
    body = t("parent.payments.confirm.failedBody");
  } else if (state.kind === "timeout") {
    icon = Hourglass;
    tone = "warning";
    title = t(`parent.payments.confirm.${isUnsure ? "unsureTitle" : "slowTitle"}`);
    body = t(`parent.payments.confirm.${isUnsure ? "unsureBody" : "slowBody"}`);
    footer = (
      <>
        {closeButton(t("parent.payments.confirm.close"))}
        <Button type="button" onClick={checkAgain}>
          <RefreshCw aria-hidden="true" />
          {t("parent.payments.confirm.checkAgain")}
        </Button>
      </>
    );
  }

  const amount = state.kind === "confirmed" ? state.payment.amount_paise : checkout.amountPaise;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="max-w-sm"
        // A stray click beside the dialog must not end the wait; Close, X and Esc do.
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader className="items-center text-center sm:text-center" aria-live="polite">
          <IconTile
            icon={icon}
            tone={tone}
            size="lg"
            shape="circle"
            className={cn(state.kind === "confirming" && "[&>svg]:animate-spin")}
          />
          <DialogTitle className="pt-2">{title}</DialogTitle>
          <p className="py-1 font-display text-3xl font-bold tabular-nums text-foreground">
            {formatInr(amount)}
          </p>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:justify-center sm:gap-0">{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
