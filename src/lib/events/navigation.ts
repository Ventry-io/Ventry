import { formatDistance } from "./distance";

export type Point = { lat: number; lng: number };
/** GeoJSON order: longitude, latitude. */
export type Position = [number, number];

export function formatDuration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** GPS cannot do better than a few meters, so guidance is rounded to 10 m. */
export const formatGuidance = (meters: number) => meters < 1000 ? `${Math.max(10, Math.round(meters / 10) * 10)} m` : formatDistance(meters);

/**
 * Compass direction the phone points to, clockwise from north, from `deviceorientationabsolute` angles.
 * Adds the direction of the screen's top edge and of the back camera, so it works flat in the hand and held upright.
 */
export function compassHeading(alpha: number, beta: number, gamma: number, screenAngle: number) {
  const rad = Math.PI / 180;
  const [sa, ca, sb, cb, sg, cg] = [alpha, beta, gamma].flatMap(angle => [Math.sin(angle * rad), Math.cos(angle * rad)]);
  const [ss, cs] = [Math.sin(screenAngle * rad), Math.cos(screenAngle * rad)];
  const top = [cs * -cb * sa + ss * (ca * cg - sa * sb * sg), cs * cb * ca + ss * (sa * cg + ca * sb * sg)];
  const back = [-ca * sg - sa * sb * cg, -sa * sg + ca * sb * cg];
  return (Math.atan2(top[0] + back[0], top[1] + back[1]) * 180 / Math.PI + 360) % 360;
}
