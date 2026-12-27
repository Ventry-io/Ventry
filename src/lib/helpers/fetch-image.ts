/** Hosts whose avatars we import or render server-side. Anything else is refused (SSRF, #183). */
export const OAUTH_AVATAR_HOSTS = ["lh3.googleusercontent.com", "avatars.githubusercontent.com"];

export function isOAuthAvatarUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && !url.username && !url.password && OAUTH_AVATAR_HOSTS.includes(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Server-side image fetch for URLs that passed an allowlist: no redirects (they could point inside the
 * network), a timeout, and a streamed size cap so a huge body is never buffered.
 */
export async function fetchImageBytes(url: string | URL, maxBytes: number) {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!response.ok || !response.body || !response.headers.get("content-type")?.startsWith("image/")) {
    throw new Error(`Image unavailable (status ${response.status})`);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) throw new Error("Image too large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(chunks);
}
