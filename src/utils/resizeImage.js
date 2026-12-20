/**
 * Huddle — Lightweight client-side image resize & JPEG compression helper (WBS 2.2.2).
 *
 * SECURITY.md & budget guardrails:
 * - Zero cloud storage uploads: resizing runs strictly in-browser via an off-screen <canvas>.
 * - Rejects unsupported formats and files > 10 MB with calm, plain-language errors.
 * - Caps the longest edge at 1800px and encodes PNG (for small crisp PNG screenshots) or JPEG
 *   (~0.88 quality) so thin timetable grid lines and dotted :30 midlines stay razor-sharp.
 */

export const SUPPORTED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const MAX_SOURCE_IMAGE_BYTES = 10 * 1024 * 1024 // 10 MB
export const DEFAULT_MAX_IMAGE_SIDE = 1800
export const DEFAULT_JPEG_QUALITY = 0.88
const LOSSLESS_PNG_MAX_SOURCE_BYTES = 1.2 * 1024 * 1024

const EXTENSION_TO_MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
}

function inferImageMimeType(file) {
  const rawType = typeof file?.type === 'string' ? file.type.trim().toLowerCase() : ''
  if (rawType) return rawType
  const name = typeof file?.name === 'string' ? file.name.trim().toLowerCase() : ''
  const ext = name.includes('.') ? name.split('.').pop() : ''
  return EXTENSION_TO_MIME[ext] || ''
}

function estimateBase64Bytes(base64Data) {
  if (!base64Data) return 0
  const padding = base64Data.endsWith('==') ? 2 : base64Data.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((base64Data.length * 3) / 4) - padding)
}

export function formatApproxBytes(bytes) {
  const numeric = Number(bytes)
  if (!Number.isFinite(numeric) || numeric <= 0) return '0 KB'
  if (numeric < 1024) return `${Math.round(numeric)} B`
  if (numeric < 1024 * 1024) return `${Math.max(1, Math.round(numeric / 1024))} KB`
  return `${(numeric / (1024 * 1024)).toFixed(1)} MB`
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () =>
      reject(new Error('Huddle couldn’t read that image file. Try choosing a different screenshot or photo.'))
    img.src = src
  })
}

/**
 * Resizes an image File/Blob so its longest side is at most `maxSide` px (default 1280px)
 * and compresses it as JPEG (~0.78 quality).
 *
 * Returns `{ base64Data, mimeType, previewUrl, approxBytes }`.
 */
export async function resizeImage(
  file,
  { maxSide = DEFAULT_MAX_IMAGE_SIDE, quality = DEFAULT_JPEG_QUALITY } = {},
) {
  if (!file || typeof file.size !== 'number') {
    throw new Error('Choose a screenshot or photo first.')
  }

  const mimeType = inferImageMimeType(file)
  if (!SUPPORTED_IMAGE_MIME_TYPES.includes(mimeType)) {
    throw new Error('Unsupported image format. Please choose a JPG, PNG, or WebP screenshot or photo.')
  }

  if (file.size > MAX_SOURCE_IMAGE_BYTES) {
    throw new Error('That image is larger than 10 MB. Try cropping it or choosing a smaller screenshot.')
  }

  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('Image resizing isn’t available in this browser.')
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await loadImageElement(objectUrl)
    const srcWidth = img.naturalWidth || img.width
    const srcHeight = img.naturalHeight || img.height
    if (!srcWidth || !srcHeight) {
      throw new Error('That image appears to be empty. Try choosing another screenshot or photo.')
    }

    const longestSide = Math.max(srcWidth, srcHeight)
    const scale = longestSide > maxSide ? maxSide / longestSide : 1
    const targetWidth = Math.max(1, Math.round(srcWidth * scale))
    const targetHeight = Math.max(1, Math.round(srcHeight * scale))

    const canvas = document.createElement('canvas')
    canvas.width = targetWidth
    canvas.height = targetHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('Huddle couldn’t prepare that image on this device. Try another screenshot or paste text instead.')
    }

    // Fill with white so transparent PNG/WebP screenshots stay readable after JPEG encoding.
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, targetWidth, targetHeight)
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight)

    // Keep small, already-crisp PNG screenshots lossless so dotted :30 midlines never blur;
    // otherwise encode high-quality JPEG (~0.88) to stay comfortably under serverless limits.
    const keepPng = mimeType === 'image/png' && scale === 1 && file.size <= LOSSLESS_PNG_MAX_SOURCE_BYTES
    const outputMime = keepPng ? 'image/png' : 'image/jpeg'
    const safeQuality = Number.isFinite(quality) ? Math.min(0.95, Math.max(0.4, quality)) : DEFAULT_JPEG_QUALITY
    const dataUrl = keepPng
      ? canvas.toDataURL(outputMime)
      : canvas.toDataURL(outputMime, safeQuality)
    const prefix = `data:${outputMime};base64,`
    if (!dataUrl.startsWith(prefix)) {
      throw new Error('Huddle couldn’t compress that image. Try choosing a smaller screenshot.')
    }

    const base64Data = dataUrl.slice(prefix.length)
    const approxBytes = estimateBase64Bytes(base64Data)

    // Release canvas backing buffer promptly on mobile browsers.
    canvas.width = 0
    canvas.height = 0

    return {
      base64Data,
      mimeType: outputMime,
      previewUrl: dataUrl,
      approxBytes,
    }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
