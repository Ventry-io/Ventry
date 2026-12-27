// biome-ignore-all lint/correctness/useExhaustiveDependencies: Biome 2.2 does not know useEffectEvent; ESLint checks these hooks
"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { type ExpressionSpecification, type GeoJSONSource, type ImageSource, LngLatBounds, Map as MapLibre, type MapMouseEvent, type MapTouchEvent, Marker, NavigationControl, setWorkerUrl, type StyleSpecification } from "maplibre-gl";
import type { Feature, FeatureCollection } from "geojson";
import { Alert, Box, type SxProps, type Theme } from "@mui/material";
import type { Point, Position } from "@/lib/events/navigation";
import type { VenueConnector, VenuePlan } from "@/types/schemas/event/venue-map";
import type { UserPosition } from "./useLivePosition";

// A bundler cannot follow MapLibre's own worker lookup.
setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);

const STREET_STYLE = "https://tiles.openfreemap.org/styles/liberty";
/** Inside a building nothing comes from a map server. */
const INDOOR_STYLE: StyleSpecification = { version: 8, sources: {}, layers: [{ id: "background", type: "background", paint: { "background-color": "#dfe3e6" } }] };
/** Zoom levels: `near` for a single place, `walk` while navigating. */
const ZOOM = {
  street: { near: 17.5, fit: 18, line: 18.5, follow: 16.5, walk: 18.5, max: 22 },
  indoor: { near: 0, fit: 21, line: 20.5, follow: 19, walk: 20, max: 23 },
};
const MAP_ATTRIBUTION = '<a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener noreferrer">Fix the map</a>';
const METERS_PER_DEGREE = 40_075_017 / 360;
const BLUE = "#1a73e8";

export type Follow = "position" | "heading" | null;
export type RouteLines = { solid: Position[][]; dashed: Position[][] };
/** Without a `url`, the plan is an empty floor area. */
export type MapPlan = Omit<VenuePlan, "url"> & { url: string | null };
export type MapPin = Point & { id: string; name: string; kind?: VenueConnector["kind"] | "corner" | "door" | "gps" };
/** `label` is where the name goes. Rooms with a location get their name from its pin instead. */
export type MapRoom = { ring: Position[]; name: string; label: Point; linked: boolean; active: boolean };
/** Follows a finger or the mouse button. "start" returns whether the drag is used; otherwise it moves the map. */
export type MapDrag = (phase: "start" | "move" | "end" | "cancel", from: Point, to: Point) => boolean;
/** `excluded` marks the outline of an area that does not belong to the venue. */
export type MapPath = { line: Position[]; active?: boolean; excluded?: boolean };

const ICONS = {
  gps: "M12 8c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4m8.94 3c-.46-4.17-3.77-7.48-7.94-7.94V1h-2v2.06C6.83 3.52 3.52 6.83 3.06 11H1v2h2.06c.46 4.17 3.77 7.48 7.94 7.94V23h2v-2.06c4.17-.46 7.48-3.77 7.94-7.94H23v-2zM12 19c-3.87 0-7-3.13-7-7s3.13-7 7-7 7 3.13 7 7-3.13 7-7 7",
  stairs: "M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2m-1 5h-2.42v3.33H13v3.33h-2.58V18H6v-2h2.42v-3.33H11V9.33h2.58V6H18z",
  elevator: "M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2M8.5 6c.69 0 1.25.56 1.25 1.25S9.19 8.5 8.5 8.5s-1.25-.56-1.25-1.25S7.81 6 8.5 6m2.5 8h-1v4H7v-4H6v-2.5c0-1.1.9-2 2-2h1c1.1 0 2 .9 2 2zm4.5 3L13 13h5zM13 11l2.5-4 2.5 4z",
};

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const offset = ({ lat, lng }: Point, east: number, north: number): Position =>
  [lng + east / (METERS_PER_DEGREE * Math.cos(lat * Math.PI / 180)), lat + north / METERS_PER_DEGREE];

/** Corners clockwise from the top left, as an image source wants them. */
function planCorners(plan: Omit<MapPlan, "url">): [Position, Position, Position, Position] {
  const angle = plan.rotation * Math.PI / 180;
  const [x, y] = [plan.widthMeters / 2, plan.widthMeters * plan.aspect / 2];
  const corner = (east: number, north: number) =>
    offset(plan, east * Math.cos(angle) + north * Math.sin(angle), north * Math.cos(angle) - east * Math.sin(angle));
  return [corner(-x, y), corner(x, y), corner(x, -y), corner(-x, -y)];
}

const collection = (features: Feature[]): FeatureCollection => ({ type: "FeatureCollection", features });
const lineFeature = (coordinates: Position[], dashed: boolean): Feature => ({ type: "Feature", properties: { dashed }, geometry: { type: "LineString", coordinates } });
const circleFeature = (center: UserPosition): Feature => ({
  type: "Feature", properties: {},
  geometry: { type: "Polygon", coordinates: [Array.from({ length: 49 }, (_, index) => {
    const angle = index / 48 * 2 * Math.PI;
    return offset(center, center.accuracy * Math.sin(angle), center.accuracy * Math.cos(angle));
  })] },
});

function addLayers(map: MapLibre) {
  map.addSource("venue-floor", { type: "geojson", data: collection([]) });
  map.addSource("venue-rooms", { type: "geojson", data: collection([]) });
  map.addSource("venue-paths", { type: "geojson", data: collection([]) });
  map.addLayer({ id: "venue-floor", type: "fill", source: "venue-floor", paint: { "fill-color": "#fff", "fill-antialias": false } });
  map.addSource("venue-grid", { type: "geojson", data: collection([]) });
  map.addLayer({ id: "venue-grid", type: "line", source: "venue-grid", paint: { "line-color": "#e3e7eb", "line-width": 1 } });
  map.addLayer({ id: "venue-floor-outline", type: "line", source: "venue-floor", paint: { "line-color": "#9aa0a6", "line-width": 2 } });
  const active: ExpressionSpecification = ["get", "active"];
  map.addLayer({ id: "venue-rooms", type: "fill", source: "venue-rooms", paint: { "fill-color": ["case", active, "#8ab4f8", ["get", "linked"], "#d2e3fc", "#e8eaed"], "fill-opacity": 0.7 } });
  map.addLayer({ id: "venue-rooms-outline", type: "line", source: "venue-rooms", layout: { "line-join": "round" }, paint: { "line-color": ["case", active, BLUE, "#5f6368"], "line-width": ["case", active, 4, 2] } });
  const pathColor: ExpressionSpecification = ["case", ["get", "excluded"], "#b3261e", ["get", "active"], "#e8710a", "#80868b"];
  map.addLayer({ id: "venue-paths", type: "line", source: "venue-paths", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": pathColor, "line-width": 5, "line-opacity": 0.75 } });
  map.addLayer({ id: "venue-path-points", type: "circle", source: "venue-paths", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-color": "#fff", "circle-radius": 5, "circle-stroke-color": pathColor, "circle-stroke-width": 3 } });
  map.addSource("venue-accuracy", { type: "geojson", data: collection([]) });
  map.addSource("venue-route", { type: "geojson", data: collection([]) });
  map.addLayer({ id: "venue-accuracy", type: "fill", source: "venue-accuracy", paint: { "fill-color": BLUE, "fill-opacity": 0.12 } });
  const layout = { "line-cap": "round", "line-join": "round" } as const;
  map.addLayer({ id: "venue-route-casing", type: "line", source: "venue-route", filter: ["!", ["get", "dashed"]], layout, paint: { "line-color": "#0b4aa8", "line-width": 11 } });
  map.addLayer({ id: "venue-route", type: "line", source: "venue-route", filter: ["!", ["get", "dashed"]], layout, paint: { "line-color": "#4285f4", "line-width": 7 } });
  map.addLayer({ id: "venue-route-dashed", type: "line", source: "venue-route", filter: ["get", "dashed"], layout, paint: { "line-color": BLUE, "line-width": 6, "line-dasharray": [0, 2] } });
}

function pin(className: string, label: string) {
  // Built as DOM, never as an HTML string: the label is organizer input.
  const element = document.createElement("button");
  element.type = "button";
  element.className = className;
  // The visible name can be hidden.
  element.setAttribute("aria-label", label);
  const text = document.createElement("span");
  text.textContent = label;
  element.append(text);
  return element;
}

function connectorPin(kind: keyof typeof ICONS, label: string) {
  const element = pin("venue-pin venue-connector", label);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICONS[kind]);
  svg.append(path);
  element.prepend(svg);
  return element;
}

/** Shows a name only where it covers neither a pin nor another name. The selected pin and the earlier ones win. */
function placeNames(markers: Map<string, Marker>, rooms: Marker[], selectedId: string | null) {
  const pins = [...markers].map(([id, marker]) => {
    const element = marker.getElement();
    const box = element.getBoundingClientRect();
    return { id, element, name: element.querySelector("span")?.getBoundingClientRect(), icon: { left: box.left + 10, right: box.right - 10, top: box.top + 8, bottom: box.bottom - 4 } };
  }).sort((a, b) => Number(b.id === selectedId) - Number(a.id === selectedId));
  const taken: Pick<DOMRect, "left" | "right" | "top" | "bottom">[] = [];
  const names = [...pins, ...rooms.map(marker => ({ id: null, element: marker.getElement(), name: marker.getElement().getBoundingClientRect() }))];
  for (const { id, element, name } of names) {
    const free = !!name && ((id !== null && id === selectedId) || (!element.matches(".venue-connector, .venue-corner")
      && [...taken, ...pins.filter(other => other.id !== id).map(({ icon }) => icon)].every(box => name.right < box.left || name.left > box.right || name.bottom < box.top || name.top > box.bottom)));
    element.classList.toggle("venue-pin-named", free);
    if (free) taken.push(name);
  }
}

const mapSx = {
  position: "relative",
  width: "100%",
  // Keeps the map's own z-indexes below the app header and dialogs.
  isolation: "isolate",
  overflow: "hidden",
  bgcolor: "#f8f4f0",
  "& .maplibregl-map": { position: "absolute", inset: 0, font: "inherit" },
  // Organizer theme colors would make these links unreadable on the white box.
  // Leaves room for the round buttons at the bottom right.
  "& .maplibregl-ctrl-bottom-right": { left: 0, right: 68, display: "flex", justifyContent: "flex-end" },
  "& .maplibregl-ctrl-attrib": { fontSize: 11, lineHeight: 1.5 },
  "& .maplibregl-ctrl-attrib a": { color: "#333 !important" },
  "& .maplibregl-ctrl-group button": { width: 44, height: 44 },
  "& .venue-pin, & .venue-plan-handle": { width: 44, height: 44, p: 0, border: 0, background: "none", cursor: "pointer", font: "inherit" },
  "& .venue-pin": {
    zIndex: 1,
    "&::before": {
      content: '""', position: "absolute", left: 10, top: 8, width: 24, height: 24, boxSizing: "border-box",
      borderRadius: "50% 50% 50% 0", transform: "rotate(-45deg)", bgcolor: "#d93025", border: "3px solid #fff", boxShadow: "0 1px 4px rgba(0,0,0,.6)",
    },
    "& span": {
      position: "absolute", top: "100%", left: "50%", transform: "translateX(-50%)", px: 0.75, borderRadius: 1, whiteSpace: "nowrap",
      maxWidth: 140, overflow: "hidden", textOverflow: "ellipsis", bgcolor: "#fff", color: "#111", fontSize: 12, fontWeight: 600, boxShadow: "0 1px 3px rgba(0,0,0,.4)",
    },
    "&:focus-visible": { outline: `3px solid ${BLUE}`, borderRadius: 1 },
  },
  // Hidden but still measurable for placeNames.
  "& .venue-pin:not(.venue-pin-named) span": { visibility: "hidden" },
  "& .venue-room-name": {
    maxWidth: 120, color: "#3c4043", fontSize: 12, fontWeight: 600, lineHeight: 1.2, textAlign: "center", overflowWrap: "anywhere", pointerEvents: "none", textShadow: "0 0 3px #fff, 0 0 3px #fff",
    "&:not(.venue-pin-named)": { visibility: "hidden" },
  },
  "& .venue-floor-label": { px: 0.75, borderRadius: 1, bgcolor: "#3c4043", color: "#fff", fontSize: 12, fontWeight: 600, lineHeight: 1.5, whiteSpace: "nowrap", pointerEvents: "none" },
  "& .venue-corner": { zIndex: 4, cursor: "move", "&::before": { left: 13, top: 13, width: 18, height: 18, borderRadius: "50%", transform: "none", bgcolor: "#fff", border: `4px solid ${BLUE}` } },
  "& .venue-door": { zIndex: 5, "&::before": { borderRadius: "3px", borderColor: "#b3261e" } },
  "& .venue-pin-selected": { zIndex: 3, "&::before": { bgcolor: BLUE, scale: "1.35" } },
  "& .venue-connector": {
    zIndex: 0, "&::before": { display: "none" },
    "& svg": { position: "absolute", inset: 8, width: 28, height: 28, p: 0.25, boxSizing: "border-box", borderRadius: 1, bgcolor: "#3c4043", fill: "#fff", boxShadow: "0 1px 4px rgba(0,0,0,.6)" },
    "& span": { top: 38 },
    "&.venue-pin-selected svg": { bgcolor: BLUE },
  },
  "& .venue-plan-handle": {
    zIndex: 2,
    "&::before": { content: '"✥"', position: "absolute", inset: 4, display: "grid", placeItems: "center", borderRadius: "50%", bgcolor: "#111", color: "#fff", fontSize: 20 },
    "& span": { position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" },
  },
  "& .venue-user": {
    zIndex: 2, width: 22, height: 22, borderRadius: "50%", bgcolor: BLUE, border: "3px solid #fff", boxSizing: "border-box", boxShadow: "0 1px 6px rgba(0,0,0,.5)", pointerEvents: "none",
    "&.venue-user-heading::before": {
      content: '""', position: "absolute", left: "50%", bottom: "50%", width: 60, height: 60, transform: "translateX(-50%)", zIndex: -1,
      background: "radial-gradient(circle at 50% 100%, rgba(26,115,232,.65), rgba(26,115,232,0) 70%)", clipPath: "polygon(50% 100%, 12% 0, 88% 0)",
    },
  },
} as const;

/** Street map or, with `indoor`, only the floor plan; with pins, live position and route. Browser-only: import it with next/dynamic and ssr: false. */
export default function VenueMap({
  plan, locations, indoor = false, viewKey, paths, onMapClick, selectedId, onSelect, position, getHeading, fallbackHeading = null, follow = null, onFollowEnd, rooms, route, fitLine, cooperative = false,
  fallbackCenter, onReady, onMoveLocation, onDragLocation, onDrag, onMovePlan, floorLabel, grid, sx,
}: {
  plan: MapPlan | null;
  locations: MapPin[];
  /** Fixed for the lifetime of the component. */
  indoor?: boolean;
  /** Shows the whole plan again whenever it changes, for example the floor. */
  viewKey?: string;
  rooms?: MapRoom[];
  /** Walkways. Active ones are highlighted. */
  paths?: MapPath[];
  /** A tap next to the pins. */
  onMapClick?: (point: Point) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  position?: UserPosition | null;
  /** Current direction of the phone in degrees, polled per frame. */
  getHeading?: () => number | null;
  /** Used while the phone reports no direction, for example the direction of the route. */
  fallbackHeading?: number | null;
  /** "position" keeps the visitor centered, "heading" also tilts and turns the map with them. */
  follow?: Follow;
  /** The visitor moved the map by hand. */
  onFollowEnd?: () => void;
  route?: RouteLines | null;
  /** Zooms to this line whenever it changes. */
  fitLine?: Position[] | null;
  /** Inside a scrolling page: one finger scrolls the page, two move the map. */
  cooperative?: boolean;
  /** Shown while the map has neither locations nor a plan. */
  fallbackCenter?: Point | null;
  /** Receives the map once it is loaded, and null once it is gone. */
  onReady?: (map: MapLibre | null) => void;
  /** With these two, pins and the plan can be dragged. */
  onMoveLocation?: (id: string, to: Point) => void;
  onMovePlan?: (to: Point) => void;
  /** Called all the time while a pin is dragged, before onMoveLocation. */
  onDragLocation?: (id: string, to: Point) => void;
  /** Drags next to the pins, for drawing. Two fingers always move the map. */
  onDrag?: MapDrag;
  /** Written above the top left corner of an indoor plan. */
  floorLabel?: string;
  /** Size of the squares on an indoor plan, in meters. */
  grid?: number;
  sx?: SxProps<Theme>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const markers = useRef(new Map<string, Marker>());
  const roomNames = useRef<Marker[]>([]);
  const [map, setMap] = useState<MapLibre | null>(null);
  const [failed, setFailed] = useState(false);
  const zooms = ZOOM[indoor ? "indoor" : "street"];
  const selected = locations.find(location => location.id === selectedId);
  const lineZoom = zooms.line;
  const editable = !!onMoveLocation;
  const hasPosition = !!position;

  const select = useEffectEvent((id: string) => onSelect(id));
  const moveLocation = useEffectEvent((id: string, to: Point) => onMoveLocation?.(id, to));
  const dragLocation = useEffectEvent((id: string, to: Point) => onDragLocation?.(id, to));
  const drag = useEffectEvent<MapDrag>((phase, from, to) => onDrag?.(phase, from, to) ?? false);
  const movePlan = useEffectEvent((to: Point) => onMovePlan?.(to));
  const click = useEffectEvent((point: Point) => onMapClick?.(point));
  const ready = useEffectEvent((instance: MapLibre | null) => onReady?.(instance));
  const endFollow = useEffectEvent(() => { if (follow) onFollowEnd?.(); });
  const live = useEffectEvent(() => ({ position, follow, zooms, heading: getHeading?.() ?? fallbackHeading }));
  const contentBounds = useEffectEvent(() => {
    const bounds = new LngLatBounds();
    for (const location of locations) bounds.extend([location.lng, location.lat]);
    if (plan) for (const corner of planCorners(plan)) bounds.extend(corner);
    return bounds;
  });
  const initialView = useEffectEvent(() => {
    if (selected && !indoor) return { center: [selected.lng, selected.lat] as Position, zoom: zooms.near };
    const bounds = contentBounds();
    return bounds.isEmpty() ? { center: [10, 30] as Position, zoom: 1 } : { bounds, fitBoundsOptions: { padding: indoor ? 24 : 56, maxZoom: zooms.fit } };
  });
  const options = useEffectEvent(() => ({
    style: indoor ? INDOOR_STYLE : STREET_STYLE, maxZoom: zooms.max, minZoom: indoor ? 14 : 0,
    attributionControl: indoor ? false as const : { compact: true, customAttribution: MAP_ATTRIBUTION },
    ...initialView(),
  }));
  const nameTimer = useRef<number | undefined>(undefined);
  /** Measures all pins, so at most a few times per second while the map moves. */
  const updateNames = useEffectEvent(() => {
    nameTimer.current ??= window.setTimeout(() => {
      nameTimer.current = undefined;
      placeNames(markers.current, roomNames.current, selectedId);
    }, 120);
  });
  const highlight = useEffectEvent(() => {
    for (const [id, marker] of markers.current) {
      marker.getElement().classList.toggle("venue-pin-selected", id === selectedId);
      marker.getElement().setAttribute("aria-pressed", String(id === selectedId));
    }
    updateNames();
  });

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let instance: MapLibre | undefined;
    const fail = (error: unknown) => {
      console.error("Venue map failed to load:", error);
      setFailed(true);
    };
    try {
      instance = new MapLibre({ container: element, maxPitch: 65, ...options() });
    } catch (error) {
      // No WebGL 2.
      queueMicrotask(() => fail(error));
      return;
    }
    const created = instance;
    let loaded = false;
    created.addControl(new NavigationControl({ visualizePitch: true }), "top-right");
    created.on("error", ({ error }) => { if (!loaded) fail(error); });
    created.once("style.load", () => {
      loaded = true;
      addLayers(created);
      setFailed(false);
      setMap(created);
      ready(created);
    });
    created.on("move", () => updateNames());
    created.on("click", ({ lngLat }) => click(lngLat.wrap()));
    // Only gestures carry an original event, camera moves by code do not.
    for (const type of ["dragstart", "zoomstart", "rotatestart", "pitchstart"] as const) {
      created.on(type, event => { if (event.originalEvent) endFollow(); });
    }
    return () => {
      window.clearTimeout(nameTimer.current);
      nameTimer.current = undefined;
      created.remove();
      setMap(null);
      ready(null);
    };
  }, []);

  useEffect(() => {
    if (cooperative) map?.cooperativeGestures.enable();
    else map?.cooperativeGestures.disable();
  }, [map, cooperative]);

  useEffect(() => {
    if (map && fallbackCenter && contentBounds().isEmpty()) map.jumpTo({ center: [fallbackCenter.lng, fallbackCenter.lat], zoom: 17 });
  }, [map, fallbackCenter]);

  const drags = !!onDrag;
  useEffect(() => {
    if (!map || !drags) return;
    let from: Point | null = null;
    let to: Point | null = null;
    let pressed = { x: 0, y: 0 };
    const finish = (phase: "end" | "cancel") => {
      if (from && to) drag(phase, from, to);
      from = to = null;
    };
    const press = (event: MapMouseEvent | MapTouchEvent) => {
      if ("points" in event ? event.points.length > 1 : event.originalEvent.button !== 0 || event.originalEvent.ctrlKey) return finish("cancel");
      // Pins that can be moved handle their own drags.
      if (editable && event.originalEvent.target instanceof Element && event.originalEvent.target.closest(".venue-pin")) return;
      const { lat, lng } = event.lngLat.wrap();
      if (!drag("start", { lat, lng }, { lat, lng })) return;
      // Keeps the map still. A tap still arrives as a click.
      event.preventDefault();
      from = { lat, lng };
      pressed = event.point;
    };
    const move = (event: MapMouseEvent | MapTouchEvent) => {
      // MapLibre treats shorter movements as a click.
      if (!from || (!to && Math.hypot(event.point.x - pressed.x, event.point.y - pressed.y) <= 4)) return;
      const { lat, lng } = event.lngLat.wrap();
      to = { lat, lng };
      drag("move", from, to);
    };
    const release = () => finish("end");
    const abort = () => finish("cancel");
    map.on("mousedown", press);
    map.on("touchstart", press);
    map.on("mousemove", move);
    map.on("touchmove", move);
    // The finger or mouse may leave the map before it lets go.
    window.addEventListener("mouseup", release);
    window.addEventListener("touchend", release);
    window.addEventListener("touchcancel", abort);
    return () => {
      map.off("mousedown", press);
      map.off("touchstart", press);
      map.off("mousemove", move);
      map.off("touchmove", move);
      window.removeEventListener("mouseup", release);
      window.removeEventListener("touchend", release);
      window.removeEventListener("touchcancel", abort);
    };
  }, [map, drags, editable]);

  useEffect(() => {
    if (!map || !plan || !floorLabel) return;
    const element = document.createElement("div");
    element.className = "venue-floor-label";
    element.textContent = floorLabel;
    const marker = new Marker({ element, anchor: "bottom-left", offset: [0, -3] }).setLngLat(planCorners(plan)[0]).addTo(map);
    return () => { marker.remove(); };
  }, [map, plan, floorLabel]);

  useEffect(() => {
    if (!map || !plan || !grid) return;
    const [x, y] = [plan.widthMeters / 2, plan.widthMeters * plan.aspect / 2];
    const lines: Position[][] = [];
    for (let east = grid - x; east < x; east += grid) lines.push([offset(plan, east, -y), offset(plan, east, y)]);
    for (let south = grid - y; south < y; south += grid) lines.push([offset(plan, -x, -south), offset(plan, x, -south)]);
    map.getSource<GeoJSONSource>("venue-grid")?.setData(collection(lines.map(line => lineFeature(line, false))));
    return () => { if (map.style) map.getSource<GeoJSONSource>("venue-grid")?.setData(collection([])); };
  }, [map, plan, grid]);

  const planUrl = plan?.url;
  const corners = useEffectEvent(() => plan && planCorners(plan));
  useEffect(() => {
    const coordinates = corners();
    if (!map || !planUrl || !coordinates) return;
    map.addSource("venue-plan", { type: "image", url: planUrl, coordinates });
    map.addLayer({ id: "venue-plan", type: "raster", source: "venue-plan", paint: { "raster-fade-duration": 0 } }, "venue-rooms");
    // 3D buildings would stand in the floor plan.
    if (map.getLayer("building-3d")) map.setLayoutProperty("building-3d", "visibility", "none");
    return () => {
      // After map.remove() the style is gone already.
      if (!map.style) return;
      map.removeLayer("venue-plan");
      map.removeSource("venue-plan");
      if (map.getLayer("building-3d")) map.setLayoutProperty("building-3d", "visibility", "visible");
    };
  }, [map, planUrl]);

  // Separate from the image, so resizing and rotating do not load it again.
  useEffect(() => {
    if (!map || !plan) return;
    if (indoor) {
      const corners = planCorners(plan);
      map.getSource<GeoJSONSource>("venue-floor")?.setData(collection([{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[...corners, corners[0]]] } }]));
    }
    const place = (to: Point) => map.getSource<ImageSource>("venue-plan")?.setCoordinates(planCorners({ ...plan, ...to }));
    place(plan);
    if (!editable || indoor) return;
    const handle = new Marker({ element: pin("venue-plan-handle", "Drag to move the floor plan"), draggable: true }).setLngLat(plan).addTo(map);
    const point = () => {
      const { lat, lng } = handle.getLngLat();
      return { lat, lng };
    };
    handle.on("drag", () => place(point()));
    handle.on("dragend", () => {
      const { lat, lng } = handle.getLngLat().wrap();
      movePlan({ lat, lng });
    });
    return () => { handle.remove(); };
  }, [map, plan, editable, indoor]);

  useEffect(() => {
    if (!map) return;
    const current = markers.current;
    for (const location of locations) {
      const element = location.kind === "corner" ? pin("venue-pin venue-corner", location.name)
        : location.kind === "door" ? pin("venue-pin venue-corner venue-door", location.name)
        : location.kind ? connectorPin(location.kind, location.name) : pin("venue-pin", location.name);
      element.addEventListener("click", event => {
        event.stopPropagation();
        select(location.id);
      });
      const marker = new Marker({ element, ...(location.kind ? {} : { anchor: "bottom", offset: [0, 4] }), draggable: editable }).setLngLat(location).addTo(map);
      marker.on("drag", () => {
        const { lat, lng } = marker.getLngLat().wrap();
        dragLocation(location.id, { lat, lng });
      });
      marker.on("dragend", () => {
        const { lat, lng } = marker.getLngLat().wrap();
        moveLocation(location.id, { lat, lng });
      });
      current.set(location.id, marker);
    }
    highlight();
    return () => {
      for (const marker of current.values()) marker.remove();
      current.clear();
    };
  }, [map, locations, editable]);

  useEffect(() => {
    if (!map || !rooms) return;
    map.getSource<GeoJSONSource>("venue-rooms")?.setData(collection(rooms.map(({ ring, linked, active }) => ({
      type: "Feature", properties: { linked, active }, geometry: { type: "Polygon", coordinates: [[...ring, ring[0]]] },
    }))));
    roomNames.current = rooms.filter(({ name, linked }) => name && !linked).map(({ name, label }) => {
      const element = document.createElement("div");
      // Visible until measured, so the name does not flicker while the room changes.
      element.className = "venue-room-name venue-pin-named";
      element.textContent = name;
      return new Marker({ element }).setLngLat(label).addTo(map);
    });
    updateNames();
    return () => {
      for (const marker of roomNames.current) marker.remove();
      roomNames.current = [];
    };
  }, [map, rooms]);

  const focusSelected = useEffectEvent(() => {
    if (!map || !selected || (indoor && map.getBounds().contains(selected))) return;
    map.easeTo({ center: [selected.lng, selected.lat], zoom: Math.max(map.getZoom(), zooms.near) });
  });
  // Runs on selection only, so dragging or renaming the selected pin does not move the view.
  useEffect(() => {
    highlight();
    focusSelected();
  }, [selectedId]);

  useEffect(() => {
    map?.getSource<GeoJSONSource>("venue-accuracy")?.setData(collection(position?.accuracy ? [circleFeature(position)] : []));
  }, [map, position]);

  useEffect(() => {
    const features = route ? [...route.solid.map(line => lineFeature(line, false)), ...route.dashed.map(line => lineFeature(line, true))].filter(({ geometry }) => geometry.type === "LineString" && geometry.coordinates.length > 1) : [];
    map?.getSource<GeoJSONSource>("venue-route")?.setData(collection(features));
  }, [map, route]);

  useEffect(() => {
    const features = (paths ?? []).flatMap(({ line, active = false, excluded = false }): Feature[] => [
      ...(line.length > 1 ? [{ type: "Feature" as const, properties: { active, excluded }, geometry: { type: "LineString" as const, coordinates: line } }] : []),
      ...(active ? line.map(coordinates => ({ type: "Feature" as const, properties: { active, excluded }, geometry: { type: "Point" as const, coordinates } })) : []),
    ]);
    map?.getSource<GeoJSONSource>("venue-paths")?.setData(collection(features));
  }, [map, paths]);

  const showAll = useEffectEvent(() => {
    const bounds = contentBounds();
    if (map && !follow && !bounds.isEmpty()) map.fitBounds(bounds, { padding: 24, maxZoom: zooms.fit, bearing: 0, pitch: 0, duration: 0 });
  });
  // After the selection effect: a place on another floor shows that whole floor.
  useEffect(() => {
    if (viewKey) showAll();
  }, [viewKey]);

  useEffect(() => {
    if (!map || !fitLine) return;
    const bounds = new LngLatBounds();
    for (const point of fitLine) bounds.extend(point);
    const showLine = () => { map.fitBounds(bounds, { padding: 56, maxZoom: lineZoom, bearing: 0, pitch: 0 }); };
    showLine();
    // The sheet with the directions makes the map smaller. The map notices late, and then stops the animation.
    map.on("resize", showLine);
    return () => { map.off("resize", showLine); };
  }, [map, fitLine, lineZoom]);

  // One loop glides the dot and the camera between GPS fixes, which arrive only about once per second.
  useEffect(() => {
    if (!map || !hasPosition) return;
    const start = live().position;
    if (!start) return;
    const element = document.createElement("div");
    element.className = "venue-user";
    const marker = new Marker({ element, rotationAlignment: "map", pitchAlignment: "map" }).setLngLat(start).addTo(map);
    const still = reducedMotion();
    const shown = { lat: start.lat, lng: start.lng };
    let shownHeading: number | null = null;
    let following: Follow = null;
    let zoomGoal: number | null = null;
    let touching = false;
    let last = performance.now();
    let frame = 0;
    const turn = (from: number, to: number, share: number) => from + ((to - from + 540) % 360 - 180) * share;

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const share = still ? 1 : 1 - Math.exp(-(now - last) / 250);
      last = now;
      const goal = live();
      if (!goal.position) return;
      shown.lat += (goal.position.lat - shown.lat) * share;
      shown.lng += (goal.position.lng - shown.lng) * share;
      shownHeading = goal.heading === null ? null : shownHeading === null ? goal.heading : (turn(shownHeading, goal.heading, share) + 360) % 360;
      marker.setLngLat(shown);
      if (shownHeading !== null) marker.setRotation(shownHeading);
      element.classList.toggle("venue-user-heading", shownHeading !== null);

      if (goal.follow !== following) {
        if (following === "heading") map.easeTo({ bearing: 0, pitch: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: still ? 0 : 400 });
        following = goal.follow;
        zoomGoal = following === "heading" ? goal.zooms.walk : following ? Math.max(map.getZoom(), goal.zooms.follow) : null;
      }
      // A touch may become a gesture; moving the camera would cancel it.
      if (!following || zoomGoal === null || touching) return;
      const center = map.getCenter();
      const camera = { zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), top: map.getPadding().top ?? 0 };
      const tilted = following === "heading";
      const next = {
        lng: center.lng + (shown.lng - center.lng) * share,
        lat: center.lat + (shown.lat - center.lat) * share,
        zoom: camera.zoom + (zoomGoal - camera.zoom) * share,
        bearing: tilted && shownHeading !== null ? turn(camera.bearing, shownHeading, share) : camera.bearing,
        pitch: tilted ? camera.pitch + (50 - camera.pitch) * share : camera.pitch,
        // Puts the visitor into the lower part, so more of the way ahead is visible.
        top: tilted ? camera.top + (map.getContainer().clientHeight * 0.4 - camera.top) * share : camera.top,
      };
      const settled = Math.abs(next.lng - center.lng) < 1e-8 && Math.abs(next.lat - center.lat) < 1e-8 && Math.abs(next.zoom - camera.zoom) < 1e-3
        && Math.abs(next.bearing - camera.bearing) < 0.05 && Math.abs(next.pitch - camera.pitch) < 0.05 && Math.abs(next.top - camera.top) < 0.5;
      if (!settled) map.jumpTo({ center: [next.lng, next.lat], zoom: next.zoom, bearing: next.bearing, pitch: next.pitch, padding: { top: next.top, bottom: 0, left: 0, right: 0 } });
    };
    frame = requestAnimationFrame(tick);

    const canvas = map.getCanvasContainer();
    const press = () => { touching = true; };
    const release = () => { touching = false; };
    canvas.addEventListener("pointerdown", press);
    for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, release);
    return () => {
      cancelAnimationFrame(frame);
      canvas.removeEventListener("pointerdown", press);
      for (const type of ["pointerup", "pointercancel"]) window.removeEventListener(type, release);
      marker.remove();
    };
  }, [map, hasPosition]);

  return <Box role="region" aria-label="Venue map" sx={[mapSx, ...(Array.isArray(sx) ? sx : [sx])]}>
    <div ref={container} />
    {failed && <Alert severity="warning" sx={{ position: "absolute", inset: "16px 16px auto", zIndex: 5 }}>The map could not be loaded. Check your connection and reload the page.</Alert>}
  </Box>;
}
