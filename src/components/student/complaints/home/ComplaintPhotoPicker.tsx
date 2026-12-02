import { useEffect, useRef } from "react";
import { Camera, Upload, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { COMPLAINT_PHOTO_ACCEPT, MAX_COMPLAINT_PHOTOS } from "../create-complaint";

/** A picked photo plus its local preview URL (revoked by the owner on removal / reset). */
export interface PickedPhoto {
  id: string;
  file: File;
  previewUrl: string;
}

type FocusTarget = { kind: "remove"; id: string } | { kind: "upload" };

export interface ComplaintPhotoPickerProps {
  photos: readonly PickedPhoto[];
  /** Raw files from either input; the owner validates them and enforces the limit. */
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
  disabled?: boolean;
  /** id of the visible "Add Photos" label, so both buttons are announced in context. */
  labelId: string;
}

/**
 * "Take Photo" (rear camera on phones via capture="environment") + "Upload"
 * buttons, each driving a hidden file input, and a row of removable thumbnails.
 * Desktop browsers ignore `capture` and open the normal file picker.
 */
export function ComplaintPhotoPicker({
  photos,
  onAdd,
  onRemove,
  disabled = false,
  labelId,
}: ComplaintPhotoPickerProps) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const uploadButtonRef = useRef<HTMLButtonElement>(null);
  const removeButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  // Where focus goes after a removal unmounts the focused remove button.
  const pendingFocus = useRef<FocusTarget | null>(null);
  const isFull = photos.length >= MAX_COMPLAINT_PHOTOS;
  const isDisabled = disabled || isFull;

  // Runs after the removal commits, so the Upload button is enabled again
  // (it is disabled while the picker is full).
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    if (target.kind === "remove") removeButtonRefs.current.get(target.id)?.focus();
    else uploadButtonRef.current?.focus();
  }, [photos]);

  const handleRemove = (index: number) => {
    const photo = photos[index];
    if (!photo) return;
    // Next thumbnail's remove button, else the previous one, else Upload.
    const neighbour = photos[index + 1] ?? photos[index - 1];
    pendingFocus.current = neighbour ? { kind: "remove", id: neighbour.id } : { kind: "upload" };
    onRemove(photo.id);
  };

  const handleFiles = (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? []);
    // Reset so picking the same file again (after removing it) still fires onChange.
    input.value = "";
    if (files.length > 0) onAdd(files);
  };

  return (
    <div className="space-y-2">
      <div role="group" aria-labelledby={labelId} className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant="outline"
          className="h-11 rounded-xl"
          disabled={isDisabled}
          onClick={() => cameraRef.current?.click()}
        >
          <Camera className="h-4 w-4" aria-hidden="true" />
          Take Photo
        </Button>
        <Button
          ref={uploadButtonRef}
          type="button"
          variant="outline"
          className="h-11 rounded-xl"
          disabled={isDisabled}
          onClick={() => uploadRef.current?.click()}
        >
          <Upload className="h-4 w-4" aria-hidden="true" />
          Upload
        </Button>
        <input
          ref={cameraRef}
          type="file"
          accept={COMPLAINT_PHOTO_ACCEPT}
          capture="environment"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => handleFiles(e.currentTarget)}
        />
        <input
          ref={uploadRef}
          type="file"
          accept={COMPLAINT_PHOTO_ACCEPT}
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => handleFiles(e.currentTarget)}
        />
      </div>

      <p className="text-xs text-muted-foreground">
        {isFull
          ? `You've added the maximum of ${MAX_COMPLAINT_PHOTOS} photos.`
          : `Up to ${MAX_COMPLAINT_PHOTOS} photos · JPG, PNG or WebP · max 2 MB each`}
      </p>

      {photos.length > 0 ? (
        <ul aria-label="Selected photos" className="flex flex-wrap gap-3 pt-1">
          {photos.map((photo, index) => (
            <li key={photo.id} className="relative">
              <img
                src={photo.previewUrl}
                alt={`Photo ${index + 1}: ${photo.file.name}`}
                className="h-20 w-20 rounded-xl border border-border object-cover"
              />
              {/* 40px hit area around a 24px visual badge on the thumbnail corner. */}
              <button
                ref={(el) => {
                  if (el) removeButtonRefs.current.set(photo.id, el);
                  else removeButtonRefs.current.delete(photo.id);
                }}
                type="button"
                onClick={() => handleRemove(index)}
                disabled={disabled}
                aria-label={`Remove photo ${index + 1}`}
                className={cn(
                  "absolute -right-3 -top-3 grid h-10 w-10 place-items-center rounded-full",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  "disabled:pointer-events-none disabled:opacity-50",
                )}
              >
                <span className="grid h-6 w-6 place-items-center rounded-full border border-border bg-background text-foreground shadow-sm">
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
