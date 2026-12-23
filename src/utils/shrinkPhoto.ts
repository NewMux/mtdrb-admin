// A listing photo, made small enough before it is uploaded: a page opens quickly on a phone,
// and WhatsApp leaves out the picture under a link when the file is large.

export const COVER_LONGEST = 1600;
export const LOGO_LONGEST = 512;

/** Width and height with the longer side at most `longest`. */
export function fitWithin(width: number, height: number, longest: number): { width: number; height: number } {
  const scale = Math.min(1, longest / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * A JPEG (a PNG stays one, for a logo's see-through corners). The file itself comes back when
 * it is small already or cannot be read here: the checks that follow say what is wrong with it.
 */
export async function shrinkPhoto(file: File, longest: number): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const picture = await createImageBitmap(file);
    const size = fitWithin(picture.width, picture.height, longest);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(picture, 0, 0, size.width, size.height);
    picture.close();
    const type = file.type === "image/png" && longest <= LOGO_LONGEST ? "image/png" : "image/jpeg";
    const small = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.82));
    return small && small.size < file.size ? new File([small], file.name.replace(/\.\w+$/, type === "image/png" ? ".png" : ".jpg"), { type }) : file;
  } catch {
    return file;
  }
}
