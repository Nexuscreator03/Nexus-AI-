import jsQR from 'jsqr';

/**
 * Decodes a QR code directly from an ImageData buffer (normal + inverted contrast retry).
 */
export function decodeQrFromImageData(imageData: ImageData): string | null {
  try {
    const direct = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'attemptBoth',
    });
    if (direct && direct.data && direct.data.trim()) {
      return direct.data.trim();
    }
  } catch {
    // Ignore decode errors on noisy frames
  }
  return null;
}

/**
 * Fast QR decoder for live camera video frames via a reusable offscreen canvas.
 * Tries native BarcodeDetector first when available, falling back to jsQR.
 */
export async function decodeQrFromVideo(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement
): Promise<string | null> {
  if (!video.videoWidth || !video.videoHeight || video.readyState < 2) {
    return null;
  }

  // Optional native BarcodeDetector fast path (Chrome Android / Desktop)
  const BarcodeDetectorCtor = (globalThis as any).BarcodeDetector;
  if (typeof BarcodeDetectorCtor === 'function') {
    try {
      const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
      const codes = await detector.detect(video);
      if (Array.isArray(codes) && codes.length > 0) {
        const raw = typeof codes[0]?.rawValue === 'string' ? codes[0].rawValue.trim() : '';
        if (raw) return raw;
      }
    } catch {
      // Fallback to jsQR below
    }
  }

  // Downscale slightly if video is huge so CPU stays light while preserving QR sharpness
  const maxDim = 960;
  const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
  const w = Math.max(160, Math.round(video.videoWidth * scale));
  const h = Math.max(120, Math.round(video.videoHeight * scale));
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);

  // First try center square crop (where user aims the reticle), then full frame
  const cropSize = Math.round(Math.min(w, h) * 0.72);
  const cx = Math.round((w - cropSize) / 2);
  const cy = Math.round((h - cropSize) / 2);
  const centerResult = decodeQrFromImageData(ctx.getImageData(cx, cy, cropSize, cropSize));
  if (centerResult) return centerResult;

  return decodeQrFromImageData(ctx.getImageData(0, 0, w, h));
}

/**
 * Decodes a QR code from a captured or uploaded image data URL.
 */
export async function decodeQrFromDataUrl(dataUrl: string): Promise<string | null> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = async () => {
      try {
        const BarcodeDetectorCtor = (globalThis as any).BarcodeDetector;
        if (typeof BarcodeDetectorCtor === 'function') {
          try {
            const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
            const codes = await detector.detect(img);
            if (Array.isArray(codes) && codes.length > 0) {
              const raw = typeof codes[0]?.rawValue === 'string' ? codes[0].rawValue.trim() : '';
              if (raw) return resolve(raw);
            }
          } catch {
            // Fall through to jsQR
          }
        }

        const canvas = document.createElement('canvas');
        const maxDim = 1400;
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, w, h);
        const found = decodeQrFromImageData(ctx.getImageData(0, 0, w, h));
        if (found) return resolve(found);

        // Second pass: slightly smaller size helps dense/noisy smartphone photos
        if (Math.max(w, h) > 640) {
          const s2 = 640 / Math.max(w, h);
          const w2 = Math.max(1, Math.round(w * s2));
          const h2 = Math.max(1, Math.round(h * s2));
          canvas.width = w2;
          canvas.height = h2;
          ctx.drawImage(img, 0, 0, w2, h2);
          return resolve(decodeQrFromImageData(ctx.getImageData(0, 0, w2, h2)));
        }
        return resolve(null);
      } catch {
        return resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

/**
 * Extracts a safe http/https URL if the QR payload is directly a web link.
 */
export function extractSafeHttpUrl(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Allow bare domain-like URLs only if no dangerous scheme prefix
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed) && !/^(javascript|data|vbscript|file):/i.test(trimmed)) {
      try {
        const parsed = new URL(`https://${trimmed}`);
        return parsed.protocol === 'https:' ? parsed.toString() : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Classifies QR payload type for concise preview badges in the UI.
 */
export function describeQrKind(raw: string): { kind: 'url' | 'pix' | 'wifi' | 'contact' | 'risky' | 'text'; label: string } {
  const trimmed = String(raw || '').trim();
  if (/^(javascript|data|vbscript|file|intent):/i.test(trimmed)) {
    return { kind: 'risky', label: 'Esquema potencialmente perigoso' };
  }
  if (/^000201/.test(trimmed) && /br\.gov\.bcb\.pix/i.test(trimmed)) {
    return { kind: 'pix', label: 'QR Code Pix' };
  }
  if (/^WIFI:/i.test(trimmed)) {
    return { kind: 'wifi', label: 'Rede Wi-Fi' };
  }
  if (/^BEGIN:VCARD/i.test(trimmed) || /^MECARD:/i.test(trimmed)) {
    return { kind: 'contact', label: 'Cartão de contato' };
  }
  if (extractSafeHttpUrl(trimmed)) {
    return { kind: 'url', label: 'Link da internet' };
  }
  return { kind: 'text', label: 'Texto / Código' };
}
