import { useCallback, useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Loader2,
  LogIn,
  LogOut,
  RotateCcw,
  XCircle,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { cn } from "@/lib/utils";

type ScanState =
  | "idle"
  | "requesting-camera"
  | "scanning"
  | "validating"
  | "success"
  | "invalid"
  | "expired"
  | "already-used"
  | "denied"
  | "camera-error";

/** Server / QR outcomes (the camera itself worked). */
const ERROR_STATES: ScanState[] = ["invalid", "expired", "already-used", "denied"];
/** States in which the <video> element is mounted. */
const VIDEO_STATES: ScanState[] = ["requesting-camera", "scanning", "validating"];

/**
 * Classifies scanGatePass's existing thrown messages into a friendly scan
 * outcome — no new validation, this only labels what the server already
 * decided (src/lib/operations.functions.ts:scanGatePass).
 */
function classifyScanError(message: string): "invalid" | "expired" | "already-used" | "denied" {
  const m = message.toLowerCase();
  if (m.includes("invalid qr token") || m.includes("pass not found") || m.includes("no qr issued"))
    return "invalid";
  if (m.includes("expired")) return "expired";
  if (
    m.includes("cannot check out from status") ||
    m.includes("not currently active") ||
    m.includes("not awaiting")
  )
    return "already-used";
  return "denied";
}

const STATE_LABEL: Partial<Record<ScanState, string>> = {
  success: "Success",
  invalid: "Invalid QR",
  expired: "Expired QR",
  "already-used": "Already used",
  denied: "Access denied",
};

type CameraErrorKind =
  "insecure" | "unsupported" | "permission" | "not-found" | "in-use" | "unknown";

const CAMERA_ERROR: Record<CameraErrorKind, { title: string; body: string }> = {
  insecure: {
    title: "Camera needs a secure connection",
    body: "Browsers only allow the camera on HTTPS pages. Open Hostylia over https:// and try again, or enter the pass manually below.",
  },
  unsupported: {
    title: "Camera not available in this browser",
    body: "This browser can't open the camera. Try Chrome or Safari, or enter the pass manually below.",
  },
  permission: {
    title: "Camera permission is blocked",
    body: "Allow camera access for this site (tap the lock or settings icon next to the address), then tap Try again.",
  },
  "not-found": {
    title: "No camera found",
    body: "This device has no camera we can use. Enter the pass manually below.",
  },
  "in-use": {
    title: "Camera is busy",
    body: "Another app or tab is using the camera. Close it, then tap Try again.",
  },
  unknown: {
    title: "Couldn't start the camera",
    body: "Something stopped the camera from starting. Tap Try again, or enter the pass manually below.",
  },
};

function errorName(e: unknown): string {
  if (typeof e === "object" && e !== null && "name" in e && typeof e.name === "string") {
    return e.name;
  }
  return "";
}

function classifyCameraError(e: unknown): CameraErrorKind {
  switch (errorName(e)) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return "permission";
    case "SecurityError":
      return "insecure";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return "not-found";
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return "in-use";
    default:
      return "unknown";
  }
}

/** Rear camera when there is one; any camera otherwise (laptops, desktop webcams). */
async function openCamera(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    });
  } catch (e) {
    if (errorName(e) !== "OverconstrainedError") throw e;
    return navigator.mediaDevices.getUserMedia({ audio: false, video: true });
  }
}

/** jsQR is CPU-bound: decode a downscaled frame so phones stay smooth. */
const MAX_DECODE_WIDTH = 640;

export function CameraQrScanner({
  direction,
  onDirectionChange,
  onDetected,
}: {
  direction: "IN" | "OUT";
  onDirectionChange: (d: "IN" | "OUT") => void;
  /** Reuses the same scanGatePass mutation the manual form already calls — this component never validates on its own. */
  onDetected: (payload: { pass_id: string; token: string }) => Promise<void>;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const scanningRef = useRef(false);
  const mountedRef = useRef(false);
  /** Bumped by every start/stop so a slow getUserMedia can't revive a cancelled scan. */
  const attemptRef = useRef(0);
  // Latest props for the rAF loop, which outlives any single render.
  const directionRef = useRef(direction);
  const onDetectedRef = useRef(onDetected);
  directionRef.current = direction;
  onDetectedRef.current = onDetected;

  const [state, setState] = useState<ScanState>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<CameraErrorKind | null>(null);
  /** Autoplay was refused (e.g. iOS Low Power Mode): the preview needs one tap. */
  const [needsTap, setNeedsTap] = useState(false);
  /** The action row (Start / Cancel / Scan Again / Try again). */
  const actionsRef = useRef<HTMLDivElement>(null);
  /**
   * Set when one of the action buttons is pressed. Each state renders a different
   * button, so the pressed one unmounts and focus would drop to <body>; while
   * this is set, focus moves to whichever action the next state shows.
   */
  const restoreActionFocusRef = useRef(false);

  const releaseCamera = useCallback(() => {
    scanningRef.current = false;
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const handleDecoded = useCallback(
    async (raw: string) => {
      scanningRef.current = false;
      setState("validating");
      let payload: { id?: unknown; t?: unknown };
      try {
        payload = JSON.parse(raw) as { id?: unknown; t?: unknown };
      } catch {
        payload = {};
      }
      if (
        typeof payload !== "object" ||
        payload === null ||
        typeof payload.id !== "string" ||
        typeof payload.t !== "string" ||
        !payload.id ||
        !payload.t
      ) {
        setState("invalid");
        setMessage("This QR code isn't a Hostylia gate pass.");
        releaseCamera();
        return;
      }
      // Narrowed copies: the checks above don't carry into the async call below.
      const passId = payload.id;
      const token = payload.t;
      const scannedDirection = directionRef.current;
      try {
        await onDetectedRef.current({ pass_id: passId, token });
        if (!mountedRef.current) return;
        setState("success");
        setMessage(`Checked ${scannedDirection === "OUT" ? "out" : "in"} successfully.`);
      } catch (e) {
        if (!mountedRef.current) return;
        const msg = e instanceof Error ? e.message : "Could not validate this pass.";
        setState(classifyScanError(msg));
        setMessage(msg);
      } finally {
        releaseCamera();
      }
    },
    [releaseCamera],
  );

  const tick = useCallback(() => {
    if (!scanningRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (
      video &&
      canvas &&
      video.readyState >= video.HAVE_CURRENT_DATA &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
    ) {
      const scale = Math.min(1, MAX_DECODE_WIDTH / video.videoWidth);
      const width = Math.round(video.videoWidth * scale);
      const height = Math.round(video.videoHeight * scale);
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(video, 0, 0, width, height);
        const imageData = ctx.getImageData(0, 0, width, height);
        const code = jsQR(imageData.data, width, height, { inversionAttempts: "dontInvert" });
        if (code?.data) {
          void handleDecoded(code.data);
          return;
        }
      }
    }
    rafRef.current = requestAnimationFrame(tick);
  }, [handleDecoded]);

  const beginDecoding = useCallback(() => {
    setNeedsTap(false);
    if (scanningRef.current) return;
    scanningRef.current = true;
    rafRef.current = requestAnimationFrame(tick);
  }, [tick]);

  // Mount / unmount: always hand the camera back (tab switch, route change).
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      attemptRef.current += 1;
      releaseCamera();
    };
  }, [releaseCamera]);

  // Leaving the app (screen off, app switch) releases the camera too.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "hidden" || !streamRef.current) return;
      attemptRef.current += 1;
      releaseCamera();
      setNeedsTap(false);
      // A pass already being checked keeps its own result; a live preview goes back to idle.
      setState((s) => (s === "requesting-camera" || s === "scanning" ? "idle" : s));
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [releaseCamera]);

  // The stream is attached only once the <video> is in the DOM. (The old version
  // set srcObject while the element was still unmounted, so the preview stayed black.)
  useEffect(() => {
    if (state !== "scanning") return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) return;
    let isCancelled = false;
    // iOS Safari only plays inline, muted media without a gesture; set the
    // properties as well as the attributes React renders.
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "true");
    if (video.srcObject !== stream) video.srcObject = stream;
    video
      .play()
      .then(() => {
        if (!isCancelled) beginDecoding();
      })
      .catch((e: unknown) => {
        if (isCancelled) return;
        if (errorName(e) === "NotAllowedError") {
          setNeedsTap(true);
          return;
        }
        // AbortError etc.: the element may still start once data arrives.
        beginDecoding();
      });
    return () => {
      isCancelled = true;
    };
  }, [state, beginDecoding]);

  // Keep keyboard / screen-reader focus on the action row across state changes,
  // but only when focus was left on <body> by the unmounted button.
  useEffect(() => {
    if (!restoreActionFocusRef.current) return;
    const active = document.activeElement;
    if (active && active !== document.body && !actionsRef.current?.contains(active)) {
      restoreActionFocusRef.current = false;
      return;
    }
    const next = actionsRef.current?.querySelector<HTMLButtonElement>("button");
    if (next && next !== active) next.focus();
  }, [state]);

  async function start() {
    restoreActionFocusRef.current = true;
    const attempt = ++attemptRef.current;
    releaseCamera();
    setMessage(null);
    setNeedsTap(false);
    setCameraError(null);
    if (typeof window !== "undefined" && !window.isSecureContext) {
      setCameraError("insecure");
      setState("camera-error");
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("unsupported");
      setState("camera-error");
      return;
    }
    setState("requesting-camera");
    let stream: MediaStream;
    try {
      stream = await openCamera();
    } catch (e) {
      if (!mountedRef.current || attempt !== attemptRef.current) return;
      setCameraError(classifyCameraError(e));
      setState("camera-error");
      return;
    }
    if (!mountedRef.current || attempt !== attemptRef.current) {
      // Cancelled (or unmounted) while the permission prompt was open.
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      // The page was hidden (screen locked, app switched) before the camera
      // opened: the visibility handler had no stream to release then, so hand it
      // back here instead of leaving the camera running in the background.
      stream.getTracks().forEach((t) => t.stop());
      setState("idle");
      return;
    }
    streamRef.current = stream;
    setState("scanning");
  }

  function cancel() {
    restoreActionFocusRef.current = true;
    attemptRef.current += 1;
    releaseCamera();
    setNeedsTap(false);
    setState("idle");
  }

  function playAfterTap() {
    const video = videoRef.current;
    if (!video) return;
    void video
      .play()
      .then(beginDecoding)
      .catch(() => {
        setNeedsTap(false);
        setCameraError("unknown");
        setState("camera-error");
        releaseCamera();
      });
  }

  const isError = ERROR_STATES.includes(state);
  const isVideoShown = VIDEO_STATES.includes(state);
  const isBusy = isVideoShown;
  const cameraErrorCopy = cameraError ? CAMERA_ERROR[cameraError] : null;
  /** Spoken progress for the overlays below (results use their own role="alert"). */
  const liveStatus =
    state === "requesting-camera"
      ? "Starting camera. Allow camera access if your browser asks."
      : state === "scanning"
        ? needsTap
          ? "Camera ready. Tap to show camera."
          : "Camera on. Point the camera at the pass QR code."
        : state === "validating"
          ? "Checking pass."
          : "";

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Scan direction">
        <Button
          type="button"
          className="h-10 rounded-xl"
          variant={direction === "OUT" ? "default" : "outline"}
          aria-pressed={direction === "OUT"}
          disabled={isBusy}
          onClick={() => onDirectionChange("OUT")}
        >
          <LogOut className="h-4 w-4" aria-hidden="true" /> Check OUT
        </Button>
        <Button
          type="button"
          className="h-10 rounded-xl"
          variant={direction === "IN" ? "default" : "outline"}
          aria-pressed={direction === "IN"}
          disabled={isBusy}
          onClick={() => onDirectionChange("IN")}
        >
          <LogIn className="h-4 w-4" aria-hidden="true" /> Check IN
        </Button>
      </div>

      {(state === "idle" || state === "camera-error") && (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/30 px-4 py-8 text-center">
          <span
            className={cn(
              "grid h-11 w-11 place-items-center rounded-full",
              state === "camera-error"
                ? "bg-destructive/10 text-destructive"
                : "bg-primary/10 text-primary",
            )}
          >
            {state === "camera-error" ? (
              <CameraOff className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Camera className="h-5 w-5" aria-hidden="true" />
            )}
          </span>
          <p className="text-xs text-muted-foreground">
            {state === "camera-error" ? "Camera is off" : "Camera is off — start it to scan a pass"}
          </p>
        </div>
      )}

      {isVideoShown && (
        <div className="relative aspect-[4/3] overflow-hidden rounded-xl border border-border bg-muted sm:aspect-video">
          <video
            ref={videoRef}
            className="absolute inset-0 h-full w-full object-cover"
            autoPlay
            muted
            playsInline
            aria-label="Camera preview"
          />
          <canvas ref={canvasRef} className="hidden" aria-hidden="true" />
          {state === "scanning" && !needsTap && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 aspect-square h-3/5 -translate-x-1/2 -translate-y-1/2 rounded-2xl border-2 border-background/80 dark:border-foreground/80"
            />
          )}
          {state === "requesting-camera" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/80 px-4 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
              <p className="text-sm font-medium text-foreground">Starting camera…</p>
              <p className="text-xs text-muted-foreground">
                Allow camera access if your browser asks.
              </p>
            </div>
          )}
          {state === "scanning" && needsTap && (
            <div className="absolute inset-0 flex items-center justify-center bg-background/80 px-4">
              <Button type="button" className="h-10 rounded-xl" onClick={playAfterTap}>
                <Camera className="h-4 w-4" aria-hidden="true" /> Tap to show camera
              </Button>
            </div>
          )}
          {state === "validating" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/70">
              <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
              <p className="text-sm font-medium text-foreground">Checking pass…</p>
            </div>
          )}
          {state === "scanning" && !needsTap && (
            <p className="absolute inset-x-0 bottom-0 bg-background/80 p-1.5 text-center text-xs text-muted-foreground">
              Point the camera at the pass QR code
            </p>
          )}
        </div>
      )}

      {state === "success" && (
        <Alert className="border-success/30 text-success">
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription className="text-success">{message}</AlertDescription>
        </Alert>
      )}

      {isError && (
        <Alert variant="destructive">
          <XCircle className="h-4 w-4" />
          <AlertDescription>
            <span className="font-medium">{STATE_LABEL[state]}.</span> {message}
          </AlertDescription>
        </Alert>
      )}

      {state === "camera-error" && cameraErrorCopy && (
        <Alert variant="destructive">
          <CameraOff className="h-4 w-4" />
          <AlertTitle>{cameraErrorCopy.title}</AlertTitle>
          <AlertDescription>{cameraErrorCopy.body}</AlertDescription>
        </Alert>
      )}

      <p className="sr-only" role="status" aria-live="polite">
        {liveStatus}
      </p>

      <div ref={actionsRef} className="flex gap-2">
        {state === "idle" && (
          <Button type="button" className="h-10 rounded-xl" onClick={() => void start()}>
            <Camera className="h-4 w-4" aria-hidden="true" /> Start Camera
          </Button>
        )}
        {state === "camera-error" && (
          <Button type="button" className="h-10 rounded-xl" onClick={() => void start()}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> Try again
          </Button>
        )}
        {(state === "requesting-camera" || state === "scanning") && (
          <Button type="button" variant="outline" className="h-10 rounded-xl" onClick={cancel}>
            Cancel
          </Button>
        )}
        {(state === "success" || isError) && (
          <Button
            type="button"
            variant="outline"
            className="h-10 rounded-xl"
            onClick={() => void start()}
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> Scan Again
          </Button>
        )}
      </div>
      <p className={cn("text-xs text-muted-foreground", state !== "idle" && "sr-only")}>
        Or paste the Pass ID and token manually below.
      </p>
    </div>
  );
}
