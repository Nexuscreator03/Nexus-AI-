/**
 * Smart client-side image compression for faster uploads and vision responses.
 * Always called AFTER QR decoding so dense QR codes retain crisp original resolution.
 */

export interface CompressedImageResult {
  dataUrl: string;
  base64Data: string;
  mimeType: string;
  size: number;
  compressed: boolean;
}

const MIN_BYTES_TO_COMPRESS = 180 * 1024; // 180 KB
const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.84;
const WEBP_QUALITY = 0.84;
const MIN_SAVINGS_RATIO = 0.85; // Keep compressed only if <= 85% of original size

export async function compressImageDataUrl(
  originalDataUrl: string,
  originalMime: string,
  originalSize: number
): Promise<CompressedImageResult> {
  const mime = (originalMime || 'image/jpeg').split(';')[0].trim().toLowerCase();
  const base64Original = originalDataUrl.replace(/^data:[^;]+;base64,/, '');
  const fallback: CompressedImageResult = {
    dataUrl: originalDataUrl,
    base64Data: base64Original,
    mimeType: mime,
    size: originalSize,
    compressed: false,
  };

  // Skip animated GIFs, SVGs, or already-light images
  if (!/^image\/(jpeg|jpg|png|webp|bmp)$/i.test(mime)) return fallback;
  if (originalSize <= MIN_BYTES_TO_COMPRESS) return fallback;
  if (typeof document === 'undefined' || typeof Image === 'undefined') return fallback;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('IMAGE_LOAD_FAILED'));
      el.src = originalDataUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) return fallback;

    const scale = Math.min(1, MAX_DIMENSION / Math.max(natW, natH));
    const targetW = Math.max(1, Math.round(natW * scale));
    const targetH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return fallback;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Prefer WebP when available; fall back to JPEG (preserve PNG only if transparent screenshot isn't shrunk enough)
    const outMime = mime === 'image/png' ? 'image/webp' : 'image/jpeg';
    const quality = outMime === 'image/webp' ? WEBP_QUALITY : JPEG_QUALITY;

    if (outMime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const compressedUrl = canvas.toDataURL(outMime, quality);
    if (!compressedUrl.startsWith(`data:${outMime};base64,`)) {
      return fallback;
    }

    const compressedBase64 = compressedUrl.replace(/^data:[^;]+;base64,/, '');
    const estimatedBytes = Math.floor((compressedBase64.length * 3) / 4);

    if (estimatedBytes <= 0 || estimatedBytes >= originalSize * MIN_SAVINGS_RATIO) {
      return fallback;
    }

    return {
      dataUrl: compressedUrl,
      base64Data: compressedBase64,
      mimeType: outMime,
      size: estimatedBytes,
      compressed: true,
    };
  } catch {
    return fallback;
  }
}
