/** Multipart overhead allowed on top of the file limit (boundaries, other fields). */
const FORM_OVERHEAD = 64 * 1024;

/**
 * True when an upload must be rejected before `req.formData()` buffers it: no declared length (chunked) or a
 * declared length past the limit. Browsers always send Content-Length for FormData bodies.
 */
export function uploadTooLarge(headers: Headers, maxFileBytes: number) {
  const length = Number(headers.get("content-length"));
  return !Number.isFinite(length) || length <= 0 || length > maxFileBytes + FORM_OVERHEAD;
}
