export const SHOT_MAX_SIDE = 1600
export const SHOT_MAX_BYTES = 1024 * 1024

/** Fits the longest side to `max` and never upscales. The Android copy, apps/android/app/src/main/java/ch/getu/app/logic/Screenshot.kt, has the same test cases. */
export const fitSize = (w: number, h: number, max = SHOT_MAX_SIDE) => {
  const s = Math.min(1, max / Math.max(w, h))
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) }
}

const blobTo = (c: HTMLCanvasElement, q: number) => new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', q))
const b64 = (b: Blob) => new Promise<string>((res, rej) => {
  const fr = new FileReader()
  fr.onload = () => res(String(fr.result).replace(/^data:[^,]*,/, ''))
  fr.onerror = () => rej(fr.error)
  fr.readAsDataURL(b)
})

/** Turns a picked image into a downscaled JPEG: base64 plus an object URL for the preview. Returns null when the image is too big or unreadable. */
export async function prepareScreenshot(file: File): Promise<{ data: string; url: string } | null> {
  try {
    const bmp = await createImageBitmap(file)
    const { width, height } = fitSize(bmp.width, bmp.height)
    const c = document.createElement('canvas')
    c.width = width
    c.height = height
    c.getContext('2d')!.drawImage(bmp, 0, 0, width, height)
    bmp.close()
    for (const q of [0.8, 0.6]) {
      const blob = await blobTo(c, q)
      if (blob && blob.size * 4 / 3 <= SHOT_MAX_BYTES) return { data: await b64(blob), url: URL.createObjectURL(blob) }
    }
  } catch { /* An unreadable image gets the same message as a too big one. */ }
  return null
}
