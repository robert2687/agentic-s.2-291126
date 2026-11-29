export interface Attachment {
  id: string;
  name: string;
  kind: 'image' | 'text';
  mimeType: string;
  /** image: base64 (no data: prefix), text: plain text */
  data: string;
  /** small preview for the UI (images only) */
  previewUrl?: string;
  /** original raw bytes kept client-side so an image can also be saved to public/assets/ */
  assetBytes?: Uint8Array;
  /** when true, inject this image into public/assets/<name> before starting the runtime */
  saveAsAsset?: boolean;
}

const MAX_IMAGES = 4;
const MAX_TEXT_FILES = 4;
const MAX_IMAGE_INPUT_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_CHARS = 20_000;
const MAX_IMAGE_SIDE = 1600; // downscale so uploads stay small and cheap
const TEXT_EXT = /\.(txt|md|json|csv|jsx?|tsx?|css|html|svg|yaml|yml)$/i;

/** Downscale an image and return base64 JPEG (strips EXIF as a side effect). */
async function processImage(file: File): Promise<Attachment> {
  if (file.size > MAX_IMAGE_INPUT_BYTES) {
    throw new Error(`${file.name}: image is larger than 8 MB`);
  }
  const assetBytes = new Uint8Array(await file.arrayBuffer());
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  return {
    id: crypto.randomUUID(),
    name: file.name,
    kind: 'image',
    mimeType: 'image/jpeg',
    data: dataUrl.split(',')[1],
    previewUrl: dataUrl,
    assetBytes,
    saveAsAsset: false,
  };
}

async function processText(file: File): Promise<Attachment> {
  const text = (await file.text()).slice(0, MAX_TEXT_CHARS);
  return {
    id: crypto.randomUUID(),
    name: file.name,
    kind: 'text',
    mimeType: 'text/plain',
    data: text,
  };
}

/** Validates and converts dropped/pasted/selected files. Returns accepted items and error messages. */
export async function processFiles(
  files: File[],
  existing: Attachment[]
): Promise<{ added: Attachment[]; errors: string[] }> {
  const added: Attachment[] = [];
  const errors: string[] = [];
  let images = existing.filter((a) => a.kind === 'image').length;
  let texts = existing.filter((a) => a.kind === 'text').length;

  for (const f of files) {
    try {
      if (f.type.startsWith('image/') && f.type !== 'image/svg+xml') {
        if (images >= MAX_IMAGES) throw new Error(`max ${MAX_IMAGES} images`);
        added.push(await processImage(f));
        images++;
      } else if (TEXT_EXT.test(f.name)) {
        if (texts >= MAX_TEXT_FILES) throw new Error(`max ${MAX_TEXT_FILES} text files`);
        added.push(await processText(f));
        texts++;
      } else {
        throw new Error('unsupported type');
      }
    } catch (e) {
      errors.push(`${f.name}: ${(e as Error).message}`);
    }
  }
  return { added, errors };
}
