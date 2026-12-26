const imageAspect = (url: string) => new Promise<number>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image.naturalHeight / image.naturalWidth);
  image.onerror = () => reject(new Error("The uploaded image could not be loaded"));
  image.src = url;
});

/** Stores a plan image for the event and returns its address and height/width ratio. */
export async function uploadPlanImage(eventId: number, file: File) {
  const body = new FormData();
  body.append("file", file);
  body.append("eventId", String(eventId));
  const response = await fetch("/api/admin/media/page", { method: "POST", body });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Upload failed");
  const url: string = data.posterUrl;
  return { url, aspect: await imageAspect(url) };
}
