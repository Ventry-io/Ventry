import { useMemo } from "react";
import { spotToPoint } from "@/lib/events/indoor";
import type { VenueFloor, VenueMap } from "@/types/schemas/event/venue-map";
import { mapRooms } from "./rooms";
import type { MapPin } from "./VenueMap";

/** What the map draws of one floor. */
export function useFloorView(map: VenueMap, floor: VenueFloor, selectedId: string | null) {
  const plan = useMemo(() => ({ url: floor.url, lat: 0, lng: 0, widthMeters: floor.widthMeters, aspect: floor.aspect, rotation: 0 }), [floor]);
  const pins = useMemo((): MapPin[] => [
    ...map.locations.filter(location => location.floorId === floor.id).map(({ id, name, x, y }) => ({ id, name, ...spotToPoint(floor, { x, y }) })),
    ...map.connectors.flatMap(({ id, name, kind, stops }) => stops.filter(stop => stop.floorId === floor.id).map(stop => ({ id, name, kind, ...spotToPoint(floor, stop) }))),
  ], [map, floor]);
  const rooms = useMemo(() => mapRooms(map.rooms, floor, selectedId), [map, floor, selectedId]);
  // On a plan image the corridors are visible already.
  const paths = useMemo(() => floor.url ? [] : map.paths.filter(path => path.floorId === floor.id)
    .map(path => ({ line: path.points.map(({ x, y }) => { const { lat, lng } = spotToPoint(floor, { x, y }); return [lng, lat] as [number, number]; }) })), [map, floor]);
  return { plan, pins, rooms, paths };
}
