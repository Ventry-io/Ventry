import { z } from "zod";
import { PageImageUrlSchema } from "./page";

// Used in URL hashes (#map-<id>, #here-<id>), so only URL-safe characters.
const id = z.string().regex(/^[a-zA-Z0-9-]{1,40}$/);
// The map projection ends at 85° latitude.
const position = { lat: z.number().min(-85).max(85), lng: z.number().min(-180).max(180) };
/** Fractions of the floor plan from its top left corner, so a corrected width does not move anything on the image. */
const spot = { x: z.number().min(0).max(1), y: z.number().min(0).max(1) };
const place = { id, name: z.string().trim().min(1, "Every location needs a name").max(80), description: z.string().max(500) };
const unique = (items: string[]) => new Set(items).size === items.length;

const VenueLocationSchema = z.object({ ...place, ...position }).strict();

/** Site plan laid over the street map: center, real width, height/width ratio and clockwise rotation. */
const VenuePlanSchema = z.object({
  url: PageImageUrlSchema,
  ...position,
  widthMeters: z.number().min(1).max(5000),
  aspect: z.number().min(0.05).max(20),
  rotation: z.number().min(-180).max(180),
}).strict();

const FloorSchema = z.object({
  id,
  name: z.string().trim().min(1, "Every floor needs a name").max(40),
  url: PageImageUrlSchema.nullable(),
  widthMeters: z.number().min(1).max(5000),
  aspect: z.number().min(0.05).max(20),
}).strict();

// No defaults: an incomplete PUT must fail instead of wiping the stored map.
export const VenueMapSchema = z.object({
  /** From the lowest to the highest. */
  floors: z.array(FloorSchema).max(20),
  locations: z.array(z.object({ ...place, floorId: id, ...spot }).strict()).max(200),
  /** Drawn areas. Without a location, a room is only shown: storage, toilets, staff rooms. The name may be empty. */
  rooms: z.array(z.object({
    id, floorId: id, name: z.string().trim().max(80), locationId: id.nullable(),
    points: z.array(z.object(spot).strict()).min(3).max(50),
  }).strict()).max(300),
  /** Walkways. Lines that cross or touch are connected. */
  paths: z.array(z.object({ id, floorId: id, points: z.array(z.object(spot).strict()).min(2) }).strict()).max(500)
    // Visitors' phones compare every segment with every other one.
    .refine(paths => paths.reduce((sum, path) => sum + path.points.length, 0) <= 2000, "The walkways have too many points (2000 at most)"),
  connectors: z.array(z.object({
    id,
    kind: z.enum(["stairs", "elevator"]),
    name: z.string().trim().min(1, "Stairs and elevators need a name").max(40),
    stops: z.array(z.object({ floorId: id, ...spot }).strict()).min(1).max(20),
  }).strict()).max(50),
  /** Spots with known coordinates, so that phones find visitors on the plan. One spot also needs `rotation`: the compass direction of the top edge. */
  gps: z.object({
    points: z.array(z.object({ id, floorId: id, ...spot, ...position }).strict()).min(1).max(2),
    rotation: z.number().min(0).max(360).nullable(),
  }).strict().nullable(),
  /** Optional street map part, for example for an open-air area or the way to the entrance. */
  outdoor: z.object({ plan: VenuePlanSchema.nullable(), locations: z.array(VenueLocationSchema).max(200) }).strict(),
}).strict().superRefine((map, context) => {
  const floors = new Set(map.floors.map(floor => floor.id));
  const fail = (message: string) => context.addIssue({ code: "custom", message });
  if (floors.size !== map.floors.length) fail("Floor ids must be unique");
  if (!unique([...map.locations, ...map.rooms, ...map.connectors, ...map.outdoor.locations, ...(map.gps?.points ?? [])].map(item => item.id))) fail("Location and room ids must be unique");
  if (!unique(map.paths.map(path => path.id))) fail("Walkway ids must be unique");
  if ([...map.locations, ...map.rooms, ...map.paths, ...(map.gps?.points ?? []), ...map.connectors.flatMap(connector => connector.stops)].some(item => !floors.has(item.floorId))) fail("Something is placed on a floor that does not exist");
  if (map.rooms.some(room => room.locationId && !map.locations.some(item => item.id === room.locationId && item.floorId === room.floorId))) fail("A room belongs to a location that is not on its floor");
  if (map.connectors.some(connector => !unique(connector.stops.map(stop => stop.floorId)))) fail("Stairs and elevators stop once per floor");
});

export type VenueMap = z.infer<typeof VenueMapSchema>;
export type VenueFloor = VenueMap["floors"][number];
export type IndoorLocation = VenueMap["locations"][number];
export type VenueRoom = VenueMap["rooms"][number];
export type VenuePath = VenueMap["paths"][number];
export type VenueConnector = VenueMap["connectors"][number];
export type OutdoorMap = VenueMap["outdoor"];
export type VenueLocation = z.infer<typeof VenueLocationSchema>;
export type VenuePlan = z.infer<typeof VenuePlanSchema>;
/** What the schedule needs to link a session. */
export type VenuePlace = {
  id: string;
  name: string;
  /** Set if there are several floors, because names such as "Lounge" can repeat. */
  floor?: string;
};

export const emptyVenueMap = (): VenueMap => ({ floors: [], locations: [], rooms: [], paths: [], connectors: [], gps: null, outdoor: { plan: null, locations: [] } });

export function normalizeVenueMap(value: unknown): VenueMap {
  // Maps saved before GPS points existed have no `gps`.
  const parsed = VenueMapSchema.safeParse(value && typeof value === "object" ? { gps: null, ...value } : value);
  return parsed.success ? parsed.data : emptyVenueMap();
}

export const venuePlaces = (map: VenueMap): VenuePlace[] => [
  ...map.locations.map(({ id, name, floorId }) => ({
    id, name, ...(map.floors.length > 1 && { floor: map.floors.find(floor => floor.id === floorId)?.name }),
  })),
  ...map.outdoor.locations.map(({ id, name }) => ({ id, name })),
];
export const hasIndoorMap = (map: VenueMap) => map.locations.length > 0 || map.rooms.length > 0 || map.floors.some(floor => floor.url);
export const hasOutdoorMap = (map: VenueMap) => map.outdoor.locations.length > 0 || !!map.outdoor.plan;
