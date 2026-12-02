// Browser download helpers (an object URL on a temporary anchor, cleaned up right after).

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Give the browser a moment to start the download before the URL is released.
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadArrayBuffer(buffer: ArrayBuffer, filename: string, mimeType: string): void {
  triggerDownload(new Blob([buffer], { type: mimeType }), filename);
}

export function downloadText(text: string, filename: string, mimeType: string): void {
  triggerDownload(new Blob([text], { type: mimeType }), filename);
}

/** File-name safe slug: lowercase words joined by dashes ("My Toy!" → "my-toy"). */
export function slugifyFilename(name: string, fallback = 'toy'): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug.length > 0 ? slug : fallback;
}
