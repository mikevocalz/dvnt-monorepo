import { useState, type ReactNode } from "react";

export function EventFlyerDropZone({
  accept,
  label,
  aspectRatio,
  disabled,
  onFile,
  onMultiple,
  children,
}: {
  accept: string;
  label: string;
  aspectRatio: number;
  disabled: boolean;
  onFile: (file: File) => void;
  onMultiple: () => void;
  children: ReactNode;
}) {
  const [dragging, setDragging] = useState(false);

  return (
    <label
      data-event-flyer-drop={accept}
      style={{ aspectRatio }}
      className={`relative flex w-full cursor-pointer flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border border-dashed text-white/55 focus-within:ring-2 focus-within:ring-white/70 ${dragging && !disabled ? "border-white/80 bg-white/10" : "border-white/20 bg-white/[0.03]"}`}
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = disabled ? "none" : "copy";
        if (!disabled) setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
          setDragging(false);
        }
      }}
      onDrop={(event) => {
        setDragging(false);
        const files = event.dataTransfer.files;
        if (!files.length && !Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        if (disabled) return;
        if (files.length > 1) onMultiple();
        else if (files[0]) onFile(files[0]);
      }}
    >
      {children}
      <input
        type="file"
        accept={accept}
        aria-label={label}
        className="sr-only"
        disabled={disabled}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) onFile(file);
        }}
      />
    </label>
  );
}
