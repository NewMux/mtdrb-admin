// The papers and photo a business keeps on a trainer. They live in the private
// "trainer-documents" bucket and their paths in trainers.metadata: the table has no
// columns for them.

export const TRAINER_DOCUMENTS_BUCKET = "trainer-documents";
/** What the bucket takes. */
export const TRAINER_DOCUMENT_TYPES = [
  "image/jpeg",
  "image/png",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];
export const TRAINER_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

export interface TrainerFiles {
  photo: string | null;
  certifications: string[];
  nationalId: string | null;
}

const path = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);

export function trainerFiles(metadata: Record<string, unknown> | null | undefined): TrainerFiles {
  const certifications = Array.isArray(metadata?.certifications) ? metadata.certifications : [];
  return {
    photo: path(metadata?.photo_path),
    certifications: certifications.flatMap((item) => path((item as { url?: unknown } | null)?.url) ?? []),
    nationalId: path(metadata?.national_id_url),
  };
}

export const trainerFilePaths = (metadata: Record<string, unknown> | null | undefined): string[] => {
  const files = trainerFiles(metadata);
  return [files.photo, ...files.certifications, files.nationalId].filter((p): p is string => p !== null);
};
