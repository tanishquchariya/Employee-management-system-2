import React, { useEffect, useRef, useState } from 'react';
import { ModalLayer } from '../../../components/ui/ModalLayer';
import { X, Upload, Camera } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Avatar } from '../../../components/ui/Avatar';

/**
 * Choose a photograph and upload it.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHAT THIS REPLACES — THREE OPTIONS, NONE OF WHICH UPLOADED A PHOTOGRAPH
 *
 * "Option 1: Upload Local Image" called `URL.createObjectURL(file)` and saved
 * the resulting handle to the server. The bytes were never sent anywhere. A
 * `blob:` URL is scoped to the document that created it, so the value was dead
 * in every other tab, every other browser and for every other viewer — the
 * photograph appeared to work for exactly as long as the uploader stayed on the
 * page. The handler was named `handleSimulatedFileUpload` and the local
 * variable `fakeObjectUrl`.
 *
 * "Option 2: Image URL" stored an arbitrary remote URL, which every viewer of
 * the directory then fetched. Any employee could point it at a server they
 * control and collect the IP address, user agent and timing of every HR user
 * who opened the employee list. It looked like a feature.
 *
 * "Option 3: Corporate Presets" stored a ~500-byte generated SVG initials tile
 * seeded by the letters A–H — so choosing a preset saved a tile bearing
 * somebody else's initial — when the client already generates exactly this
 * from the person's own name, for free, whenever there is no photograph.
 *
 * What is left is the one thing that was missing: sending the file. The preview
 * is a local object URL, which is the correct use of one — it is read by this
 * document, in this tab, and revoked when the dialog closes.
 * ─────────────────────────────────────────────────────────────────────────
 */

/** Mirrors the server's per-kind cap for EMPLOYEE_AVATAR. */
const MAX_BYTES = 2 * 1024 * 1024;

/** Mirrors the server's magic-byte table, filtered to the image kinds. */
const ACCEPTED = ['image/png', 'image/jpeg'];

interface AvatarUploadModalProps {
  isOpen: boolean;
  /** Whose photograph, for the "current" preview. */
  employeeId?: string | null;
  hasPhoto?: boolean;
  name: string;
  onClose: () => void;
  onSave: (file: File) => Promise<void>;
}

/* Unmounting the dialog body on close is what resets its state. */
export const AvatarUploadModal: React.FC<AvatarUploadModalProps> = ({ isOpen, ...rest }) =>
  isOpen ? <AvatarUploadDialog {...rest} /> : null;

const AvatarUploadDialog: React.FC<Omit<AvatarUploadModalProps, 'isOpen'>> = ({
  employeeId,
  hasPhoto,
  name,
  onClose,
  onSave,
}) => {
  const [selection, setSelection] = useState<{ file: File; url: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const file = selection?.file ?? null;
  const previewUrl = selection?.url ?? null;

  /* The object URL is revoked when it stops being shown. Not doing so leaks the
   * file for as long as the document lives, which for a single-page app is the
   * whole session. */
  useEffect(() => {
    if (!selection) return undefined;
    const { url } = selection;
    return () => URL.revokeObjectURL(url);
  }, [selection]);

  const handleChoose = (e: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = e.target.files?.[0] ?? null;
    e.target.value = '';
    setProblem(null);
    if (!chosen) return;

    /*
     * Checked here as a courtesy, and enforced on the server regardless. These
     * two checks exist so the person is told immediately rather than after a
     * two-megabyte upload; they are not the validation. The server identifies
     * the file by its leading bytes, because a `type` of "image/png" on a
     * `File` comes from the operating system's guess at the extension.
     */
    if (chosen.size > MAX_BYTES) {
      setProblem(`That file is ${(chosen.size / (1024 * 1024)).toFixed(1)} MB. The limit is 2 MB.`);
      return;
    }
    if (chosen.type && !ACCEPTED.includes(chosen.type)) {
      setProblem('Photographs must be PNG or JPEG.');
      return;
    }
    setSelection({ file: chosen, url: URL.createObjectURL(chosen) });
  };

  const handleSave = async () => {
    if (!file) return;
    setProblem(null);
    setIsUploading(true);
    try {
      await onSave(file);
      onClose();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'The upload was refused.');
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <ModalLayer onClose={onClose} label="Upload profile photo" className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-5 relative">
        <button
          onClick={onClose}
          className="absolute top-5 right-5 text-muted-foreground hover:text-foreground p-1.5 rounded-xl hover:bg-muted transition-colors cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-primary/10 text-primary border border-primary/20">
            <Camera className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-lg font-black text-foreground">Update Profile Photograph</h2>
            <p className="text-xs text-muted-foreground">PNG or JPEG, up to 2 MB.</p>
          </div>
        </div>

        <div className="flex flex-col items-center justify-center p-4 rounded-2xl bg-muted/30 border border-border space-y-2">
          <Avatar
            src={previewUrl ?? undefined}
            employeeId={employeeId}
            hasPhoto={hasPhoto}
            name={name}
            size="xl"
            className="h-28 w-28 border-4 border-primary/30 shadow-md"
          />
          <span className="text-[11px] font-bold text-muted-foreground">
            {file ? file.name : 'Current photograph'}
          </span>
        </div>

        <div className="space-y-2">
          <label className="flex items-center justify-center gap-2 p-3 rounded-2xl border-2 border-dashed border-border hover:border-primary/50 bg-background cursor-pointer text-xs font-bold text-muted-foreground hover:text-foreground transition-all">
            <Upload className="h-4 w-4 text-primary" />
            <span>Choose a photograph (PNG or JPEG)</span>
            <input
              ref={inputRef}
              type="file"
              accept={ACCEPTED.join(',')}
              className="hidden"
              onChange={handleChoose}
            />
          </label>
        </div>

        {problem && (
          <p className="text-xs font-semibold text-destructive bg-destructive/10 border border-destructive/20 rounded-2xl p-3">
            {problem}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
          <Button variant="outline" size="sm" onClick={onClose} className="rounded-xl">
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={handleSave}
            disabled={!file || isUploading}
            className="rounded-xl font-bold"
          >
            {isUploading ? 'Uploading...' : 'Save Photograph'}
          </Button>
        </div>
    </ModalLayer>
  );
};
