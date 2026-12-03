"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, FileText, Paperclip, Upload, X } from "lucide-react";
import {
  ATTACHMENT_TYPES,
  MAX_ATTACHMENTS_PER_ENTRY,
  MAX_ATTACHMENT_BYTES,
  type AttachmentDTO,
  type UploadTargetDTO,
} from "@tem/shared";
import { api, errorMessage } from "@/lib/api";
import { Alert, cx } from "./ui";

/** Long side of a receipt photo after compression: sharp enough to read, small enough for mobile data. */
const MAX_SIDE = 1600;
const JPEG_QUALITY = 0.8;

export interface PendingFile {
  id: string;
  blob: Blob;
  name: string;
  type: string;
  preview: string | null;
}

let seq = 0;
const nextId = () => `f${Date.now().toString(36)}${(seq++).toString(36)}`;

const isAllowed = (type: string) => (ATTACHMENT_TYPES as readonly string[]).includes(type);
const isImage = (type: string) => type.startsWith("image/");

/** Downscales photos to JPEG in the browser. PDFs and already-small files go up untouched. */
export async function prepareFile(file: File): Promise<PendingFile> {
  const base = { id: nextId(), name: file.name || "photo.jpg" };
  if (isImage(file.type) && typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff"; // transparent PNGs would turn black in a JPEG
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
      if (blob && (blob.size < file.size || !isAllowed(file.type))) {
        const name = base.name.replace(/\.[^.]+$/, "") + ".jpg";
        return { ...base, name, blob, type: "image/jpeg", preview: URL.createObjectURL(blob) };
      }
    } catch {
      // Fall through and upload the original if the browser can't decode it.
    }
  }
  if (!isAllowed(file.type)) throw new Error(`${file.name}: use a JPG, PNG or WebP photo, or a PDF`);
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error(`${file.name} is over 10 MB`);
  return { ...base, blob: file, type: file.type, preview: isImage(file.type) ? URL.createObjectURL(file) : null };
}

/** Upload link → PUT the bytes (to R2, or this server) → confirm so the API attaches it. */
export async function uploadFile(entryId: string, f: PendingFile): Promise<AttachmentDTO> {
  const target = await api<UploadTargetDTO>(`/transactions/${entryId}/attachments/upload-url`, {
    method: "POST",
    body: { contentType: f.type, sizeBytes: f.blob.size, fileName: f.name },
  });
  const put = await fetch(target.url, { method: target.method, headers: target.headers, body: f.blob });
  if (!put.ok) throw new Error(`${f.name} didn't upload (${put.status}). Check the connection and try again`);
  const { attachment } = await api<{ attachment: AttachmentDTO }>(`/transactions/${entryId}/attachments`, {
    method: "POST",
    body: { key: target.key, fileName: f.name },
  });
  return attachment;
}

function useCoarsePointer() {
  const [coarse, setCoarse] = useState(false);
  useEffect(() => setCoarse(window.matchMedia("(pointer: coarse)").matches), []);
  return coarse;
}

/** Camera (phones) and file buttons. Hands prepared files to onFiles. */
export function FilePicker({ disabled, room, onFiles, onError }: { disabled?: boolean; room: number; onFiles: (files: PendingFile[]) => void; onError: (msg: string) => void }) {
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const coarse = useCoarsePointer();
  const [busy, setBusy] = useState(false);

  async function take(list: FileList | null) {
    if (!list?.length) return;
    const files = Array.from(list).slice(0, room);
    if (list.length > room) onError(`An entry can have up to ${MAX_ATTACHMENTS_PER_ENTRY} files`);
    setBusy(true);
    const ready: PendingFile[] = [];
    for (const f of files) {
      try {
        ready.push(await prepareFile(f));
      } catch (e) {
        onError(errorMessage(e));
      }
    }
    setBusy(false);
    if (ready.length) onFiles(ready);
  }

  const off = disabled || busy || room <= 0;
  const btn = "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg border border-dashed border-brand/50 px-3 text-sm font-semibold text-brand hover:bg-brand-soft disabled:cursor-not-allowed disabled:border-line disabled:text-muted/50 sm:flex-none";
  return (
    <div className="flex flex-wrap gap-2">
      {coarse && (
        <button type="button" className={btn} disabled={off} onClick={() => camera.current?.click()}>
          <Camera className="size-4" aria-hidden /> Take photo
        </button>
      )}
      <button type="button" className={btn} disabled={off} onClick={() => picker.current?.click()}>
        <Upload className="size-4" aria-hidden /> {busy ? "Preparing…" : coarse ? "Choose file" : "Add photo or PDF"}
      </button>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void take(e.target.files); e.target.value = ""; }} />
      <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf" multiple hidden onChange={(e) => { void take(e.target.files); e.target.value = ""; }} />
    </div>
  );
}

function Thumb({ name, type, src, href, onRemove, busy }: { name: string; type: string; src: string | null; href?: string; onRemove?: () => void; busy?: boolean }) {
  const body = isImage(type) && src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={name} className="size-full object-cover" />
  ) : (
    <span className="flex size-full flex-col items-center justify-center gap-1 p-1 text-center text-[10px] leading-tight text-muted">
      <FileText className="size-6" aria-hidden />
      <span className="line-clamp-2 break-all">{name}</span>
    </span>
  );
  return (
    <li className={cx("relative size-24", busy && "opacity-50")}>
      <div className="size-full overflow-hidden rounded-lg border border-line bg-soft">
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className="block size-full" aria-label={`Open ${name}`}>{body}</a>
        ) : body}
      </div>
      {onRemove && (
        // 44px tap area centred on the corner, so it never covers the middle of the picture.
        <button
          type="button"
          onClick={onRemove}
          disabled={busy}
          aria-label={`Remove ${name}`}
          className="absolute -top-3.5 -right-3.5 grid size-11 place-items-center"
        >
          <span className="grid size-6 place-items-center rounded-full bg-navy text-white ring-2 ring-white"><X className="size-3.5" aria-hidden /></span>
        </button>
      )}
    </li>
  );
}

export const attachmentLabel = (type: "debit" | "credit") => (type === "credit" ? "Payment proof" : "Receipt photos");

/** Files picked on a new entry, uploaded after the entry is saved. */
export function PendingAttachments({ files, onChange, label }: { files: PendingFile[]; onChange: (f: PendingFile[]) => void; label: string }) {
  const [error, setError] = useState("");
  const current = useRef(files);
  current.current = files;
  useEffect(() => () => current.current.forEach((f) => f.preview && URL.revokeObjectURL(f.preview)), []);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-medium text-muted">{label} <span className="font-normal">· optional, up to {MAX_ATTACHMENTS_PER_ENTRY}</span></p>
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-4 pt-2 pr-2">
          {files.map((f) => (
            <Thumb
              key={f.id}
              name={f.name}
              type={f.type}
              src={f.preview}
              onRemove={() => {
                if (f.preview) URL.revokeObjectURL(f.preview);
                onChange(files.filter((x) => x.id !== f.id));
              }}
            />
          ))}
        </ul>
      )}
      <FilePicker room={MAX_ATTACHMENTS_PER_ENTRY - files.length} onFiles={(f) => { setError(""); onChange([...files, ...f]); }} onError={setError} />
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}

/** Files already on an entry. With canEdit, new files upload straight away and can be removed. */
export function EntryAttachments({ entryId, attachments, canEdit, label, onChanged }: { entryId: string; attachments: AttachmentDTO[]; canEdit: boolean; label: string; onChanged: () => void }) {
  const [uploading, setUploading] = useState<PendingFile[]>([]);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const room = MAX_ATTACHMENTS_PER_ENTRY - attachments.length - uploading.length;

  async function add(files: PendingFile[]) {
    setError("");
    setUploading((u) => [...u, ...files]);
    for (const f of files) {
      try {
        await uploadFile(entryId, f);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setUploading((u) => u.filter((x) => x.id !== f.id));
        if (f.preview) URL.revokeObjectURL(f.preview);
      }
    }
    onChanged();
  }

  async function remove(a: AttachmentDTO) {
    setError("");
    setRemoving(a.id);
    try {
      await api(`/transactions/${entryId}/attachments/${a.id}`, { method: "DELETE" });
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRemoving(null);
    }
  }

  if (!canEdit && attachments.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
        <Paperclip className="size-3.5" aria-hidden /> {label}
        {canEdit && <span className="font-normal">· {attachments.length} of {MAX_ATTACHMENTS_PER_ENTRY}</span>}
      </p>
      {(attachments.length > 0 || uploading.length > 0) && (
        <ul className="flex flex-wrap gap-4 pt-2 pr-2">
          {attachments.map((a) => (
            <Thumb key={a.id} name={a.fileName || "file"} type={a.mimeType} src={a.url} href={a.url} busy={removing === a.id} onRemove={canEdit ? () => void remove(a) : undefined} />
          ))}
          {uploading.map((f) => <Thumb key={f.id} name={f.name} type={f.type} src={f.preview} busy />)}
        </ul>
      )}
      {uploading.length > 0 && <p role="status" className="text-xs text-muted">Uploading {uploading.length} file{uploading.length === 1 ? "" : "s"}…</p>}
      {canEdit && <FilePicker room={room} onFiles={(f) => void add(f)} onError={setError} />}
      {error && <Alert>{error}</Alert>}
    </div>
  );
}

/** Paperclip and count for lists. */
export function AttachmentCount({ count, className }: { count: number; className?: string }) {
  const label = useMemo(() => `${count} file${count === 1 ? "" : "s"} attached`, [count]);
  if (!count) return null;
  return (
    <span className={cx("inline-flex items-center gap-0.5 text-xs text-muted", className)} title={label}>
      <Paperclip className="size-3.5" aria-hidden />
      <span aria-hidden>{count}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}
