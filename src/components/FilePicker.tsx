"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { IconCamera, IconUpload } from "@/components/icons";

/**
 * A file button that speaks the page's language. The phone's own <input type="file"> shows
 * 「选择文件 / 未选择任何文件」 in the phone's language whatever language the page is in, so every
 * upload in the system uses this instead: the real input is hidden and our own button (and the
 * chosen file's name) is shown in the language the person picked.
 */
export default function FilePicker({
  onFiles,
  accept = "image/*,application/pdf",
  multiple = false,
  capture,
  disabled = false,
  label,
  size = "md",
  showName = true,
  className = "",
  inputRef,
}: {
  /** The files picked (the input is cleared straight after, so the same file can be picked again). */
  onFiles: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  /** "environment" opens the camera straight away on phones. */
  capture?: "environment" | "user";
  disabled?: boolean;
  /** Button text; defaults to 选择文件 / Choose file (拍照 / Take photo with capture). */
  label?: ReactNode;
  size?: "sm" | "md";
  /** Show the chosen file's name (or 「还没选文件」) next to the button. */
  showName?: boolean;
  className?: string;
  /** To open the picker from somewhere else (inputRef.current.click()). */
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const { t } = useLanguage();
  const id = useId();
  const own = useRef<HTMLInputElement>(null);
  const ref = inputRef ?? own;
  const [name, setName] = useState("");

  const text = label ?? (capture ? t("拍照", "Take photo") : multiple ? t("选择文件", "Choose files") : t("选择文件", "Choose file"));
  const pad = size === "sm" ? "px-2.5 py-1.5 text-xs" : "px-3.5 py-2 text-sm";

  return (
    <div className={`flex min-w-0 items-center gap-2.5 ${className}`}>
      <label
        htmlFor={id}
        className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-brand font-semibold text-white hover:bg-brand-dark focus-within:ring-4 focus-within:ring-brand/20 ${pad} ${
          disabled ? "pointer-events-none opacity-50" : ""
        }`}
      >
        {capture ? <IconCamera size={size === "sm" ? 14 : 16} /> : <IconUpload size={size === "sm" ? 14 : 16} />}
        {text}
      </label>
      <input
        id={id}
        ref={ref}
        type="file"
        accept={accept}
        multiple={multiple}
        capture={capture}
        disabled={disabled}
        className="sr-only"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (!files.length) return;
          setName(files.length === 1 ? files[0].name : t(`${files.length} 个文件`, `${files.length} files`));
          onFiles(files);
        }}
      />
      {showName && <span className="min-w-0 truncate text-xs text-gray-500">{name || t("还没选文件", "No file chosen")}</span>}
    </div>
  );
}
