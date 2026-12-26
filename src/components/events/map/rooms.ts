import { localToPosition, roomCenter, spotToPoint, toLocal } from "@/lib/events/indoor";
import type { VenueFloor, VenueMap } from "@/types/schemas/event/venue-map";
import type { MapRoom } from "./VenueMap";

/** Rooms of one floor for the map. A room is selected by its own id or by its location. */
export const mapRooms = (rooms: VenueMap["rooms"], floor: VenueFloor, selectedId: string | null): MapRoom[] =>
  rooms.filter(room => room.floorId === floor.id).map(({ id, name, points, locationId }) => ({
    name, linked: !!locationId, active: selectedId !== null && (id === selectedId || locationId === selectedId),
    ring: points.map(point => localToPosition(toLocal(floor, point))), label: spotToPoint(floor, roomCenter(points)),
  }));
