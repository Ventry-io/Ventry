import type { SerializedLocation } from "@/types/event";

export function buildAddressOnly(location: SerializedLocation) {
  return [
    location.address,
    `${location.postalCode} ${location.city}`,
    location.state,
    location.country,
  ]
    .filter(Boolean)
    .join(", ");
}

async function search(params: Record<string, string>, signal: AbortSignal) {
  const query = new URLSearchParams({ format: "jsonv2", limit: "1", ...params });
  const response = await fetch(`https://nominatim.openstreetmap.org/search?${query.toString()}`, {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("Failed to geocode location");
  return ((await response.json()) as Array<{ lat: string; lon: string }>)[0];
}

/** Looks up an event address in the browser; null when OpenStreetMap does not know it. */
export async function geocodeLocation(location: SerializedLocation, signal: AbortSignal) {
  const result = await search({
    street: location.address,
    city: location.city,
    state: location.state,
    postalcode: location.postalCode,
    country: location.country,
  }, signal) ?? await search({ q: buildAddressOnly(location) }, signal);
  const lat = Number(result?.lat);
  const lng = Number(result?.lon);
  return Number.isNaN(lat) || Number.isNaN(lng) ? null : { lat, lng };
}
