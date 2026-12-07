// Live vehicle tracking over TransJakarta's public MQTT broker.
//
// Broker: wss://mqtt.tj.co.id:8084/mqtt (MQTT 3.1.1 over WSS, anonymous).
// Topic:  /mobile_armada/<grid-cell>/<route-code>/<trip-id>/<bus-body-no>
// Payload (verified by independent capture, Oct 2026 — see DATA-PLAN.md):
// one JSON object per bus with latitude/longitude (+ snap_* variants),
// bearing, route_code, route_long_name, route_color, trip_headsign,
// bus_body_no, next_stops/curr_stops, eta fields, timestamp (epoch ms).
//
// Honesty rules: a vehicle is only ever shown after a real message for it
// arrives; coordinates are validated against the Jabodetabek bounding box;
// vehicles with no update for >120 s are marked stale and removed after
// 240 s. Nothing is interpolated, simulated, or carried over between
// sessions.

import { useCallback, useEffect, useRef, useState } from "react";
import mqtt, { type MqttClient } from "mqtt";

export const LIVE_BROKER_URL = "wss://mqtt.tj.co.id:8084/mqtt";
export const LIVE_TOPIC = "/mobile_armada/#";
export const STALE_MS = 120_000;
export const EXPIRE_MS = 240_000;

export type LiveStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "unavailable";

export interface LiveVehicle {
  id: string; // bus_body_no, the feed's unique vehicle id
  lat: number;
  lon: number;
  bearing: number | null; // degrees, 0 = north
  routeCode: string;
  routeLongName: string;
  routeColor: string; // #RRGGBB
  headsign: string; // trip_headsign (destination), "" when absent
  direction: string | null;
  speedKmh: number | null; // feed usually omits speed -> null
  nextStopName: string | null;
  nextStopEta: string | null; // human text derived from feed eta fields
  category: string; // brt | nonbrt | mikrotrans | royaltrans | unknown
  updatedAt: number; // epoch ms of the vehicle's own timestamp
}

export interface RouteKind {
  code: string;
  kind: string;
  color: string;
  longName: string;
}

function num(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : (v as number);
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function stopNameOf(v: unknown): string | null {
  if (typeof v === "string") return v.trim() || null;
  if (Array.isArray(v)) {
    for (const item of v) {
      const n = stopNameOf(item);
      if (n) return n;
    }
    return null;
  }
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return str(o.name) || str(o.stop_name) || null;
  }
  return null;
}

function etaTextOf(p: Record<string, unknown>): string | null {
  // Prefer the stops[] entry for the next stop, then the flat eta fields.
  const stops = Array.isArray(p.stops) ? (p.stops as Record<string, unknown>[]) : [];
  for (const s of stops) {
    const eta = num(s?.eta);
    if (eta !== null && eta > 0) return formatEta(eta);
  }
  for (const key of ["eta", "estimated_time_next_stops", "next_gate_eta", "next_parent_gate_eta"]) {
    const raw = p[key];
    if (typeof raw === "string" && raw.trim()) return raw.trim();
    const n = num(raw);
    if (n !== null && n > 0) return formatEta(n);
  }
  return null;
}

function formatEta(seconds: number): string {
  if (seconds < 90) return `±${Math.round(seconds)} detik (dari feed)`;
  return `±${Math.round(seconds / 60)} menit (dari feed)`;
}

export function classifyCategory(
  routeCode: string,
  payload: Record<string, unknown>,
  kindMap: Map<string, RouteKind>,
): { category: string; color: string; longName: string } {
  const fromGtfs = kindMap.get(routeCode);
  const rawColor = str(payload.route_color);
  const color =
    (rawColor ? `#${rawColor.replace(/^#/, "")}` : "") ||
    fromGtfs?.color ||
    "#0057A8";
  const longName = str(payload.route_long_name) || fromGtfs?.longName || "";
  if (fromGtfs) return { category: fromGtfs.kind, color, longName };
  // Fallbacks for route codes missing from the imported GTFS (e.g. feed
  // running ahead of the static import). Never guess beyond these rules.
  const typeText =
    `${str(payload.bus_type)} ${str(payload.type)}`.toLowerCase();
  if (routeCode.toUpperCase().startsWith("JAK")) {
    return { category: "mikrotrans", color, longName };
  }
  if (typeText.includes("royal")) return { category: "royaltrans", color, longName };
  if (typeText.includes("mikro") || typeText.includes("angkot")) {
    return { category: "mikrotrans", color, longName };
  }
  if (typeText.includes("brt")) return { category: "brt", color, longName };
  return { category: "unknown", color, longName };
}

export function parseVehicleMessage(
  topic: string,
  payloadText: string,
  kindMap: Map<string, RouteKind>,
  receivedAt: number,
): LiveVehicle | null {
  let p: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(payloadText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    p = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  // Topic: /mobile_armada/<cell>/<route>/<trip>/<bus-body-no>
  const parts = topic.split("/").filter(Boolean);
  const topicRoute = parts[2] ?? "";
  const topicBus = parts[4] ?? "";

  const lat = num(p.snap_latitude) ?? num(p.latitude);
  const lon = num(p.snap_longitude) ?? num(p.longitude);
  if (lat === null || lon === null) return null;
  // Jabodetabek bounding box — anything outside is a broken GPS fix.
  if (lat < -6.95 || lat > -5.85 || lon < 106.2 || lon > 107.35) return null;
  if (lat === 0 && lon === 0) return null;

  const id = str(p.bus_body_no) || str(p.busBodyNo) || topicBus;
  if (!id) return null;
  const routeCode = str(p.route_code) || topicRoute;
  if (!routeCode) return null;

  const { category, color, longName } = classifyCategory(routeCode, p, kindMap);

  const tsRaw = num(p.timestamp) ?? num(p.last_update) ?? num(p.deviceTimestamp);
  let updatedAt = receivedAt;
  if (tsRaw !== null) {
    // Guard against device clock skew: never accept a future timestamp far
    // ahead of our own clock.
    updatedAt = tsRaw > receivedAt + 60_000 ? receivedAt : tsRaw;
  }

  const bearingRaw = num(p.bearing);
  const speedRaw = num(p.speed);
  const dirRaw = p.direction;
  return {
    id,
    lat,
    lon,
    bearing:
      bearingRaw !== null ? ((bearingRaw % 360) + 360) % 360 : null,
    routeCode,
    routeLongName: longName,
    routeColor: /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#0057A8",
    headsign: str(p.trip_headsign) || str(p.trip_short_name),
    direction:
      typeof dirRaw === "string" || typeof dirRaw === "number"
        ? String(dirRaw)
        : null,
    speedKmh: speedRaw !== null && speedRaw >= 0 && speedRaw <= 120 ? speedRaw : null,
    nextStopName: stopNameOf(p.next_stops) ?? stopNameOf(p.next_gate),
    nextStopEta: etaTextOf(p),
    category,
    updatedAt,
  };
}

export interface LiveState {
  status: LiveStatus;
  vehicles: LiveVehicle[];
  lastMessageAt: number | null;
  receivedCount: number;
  start: () => void;
  retry: () => void;
  setKindMap: (routes: RouteKind[]) => void;
}

export function useLiveVehicles(): LiveState {
  const storeRef = useRef(new Map<string, LiveVehicle>());
  const kindMapRef = useRef(new Map<string, RouteKind>());
  const receivedRef = useRef(0);
  const lastMessageRef = useRef<number | null>(null);
  const failRef = useRef(0);
  const clientRef = useRef<MqttClient | null>(null);

  const [started, setStarted] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [status, setStatus] = useState<LiveStatus>("idle");
  const [vehicles, setVehicles] = useState<LiveVehicle[]>([]);
  const [lastMessageAt, setLastMessageAt] = useState<number | null>(null);
  const [receivedCount, setReceivedCount] = useState(0);

  const start = useCallback(() => setStarted(true), []);
  const retry = useCallback(() => {
    failRef.current = 0;
    setStatus("connecting");
    setRetryNonce((n) => n + 1);
    setStarted(true);
  }, []);

  const setKindMap = useCallback((routes: RouteKind[]) => {
    const map = new Map<string, RouteKind>();
    for (const r of routes) map.set(r.code, r);
    kindMapRef.current = map;
    // Reclassify vehicles that arrived before the map was loaded.
    for (const v of storeRef.current.values()) {
      const hit = map.get(v.routeCode);
      if (hit) {
        v.category = hit.kind;
        if (!v.routeLongName) v.routeLongName = hit.longName;
      }
    }
  }, []);

  useEffect(() => {
    if (!started) return;
    setStatus("connecting");
    const client = mqtt.connect(LIVE_BROKER_URL, {
      protocolVersion: 4, // MQTT 3.1.1
      clean: true,
      reconnectPeriod: 5000,
      connectTimeout: 20000,
      keepalive: 60,
      resubscribe: true,
      clientId: `jaktrans-${Math.random().toString(36).slice(2, 10)}`,
    });
    clientRef.current = client;

    // If the broker never answers, surface the honest unavailable state
    // (the client keeps auto-reconnecting in the background).
    const connectTimer = setTimeout(() => {
      setStatus((s) => (s === "connected" ? s : "unavailable"));
    }, 30000);

    client.on("connect", () => {
      failRef.current = 0;
      setStatus("connected");
      client.subscribe(LIVE_TOPIC, { qos: 0 }, (err) => {
        if (err) setStatus("unavailable");
      });
    });
    client.on("message", (topic: string, payload: Buffer) => {
      const now = Date.now();
      lastMessageRef.current = now;
      const v = parseVehicleMessage(
        topic,
        payload.toString(),
        kindMapRef.current,
        now,
      );
      if (!v) return;
      receivedRef.current += 1;
      storeRef.current.set(v.id, v);
    });
    client.on("reconnect", () => {
      setStatus((s) => (s === "unavailable" ? s : "reconnecting"));
    });
    client.on("offline", () => {
      setStatus((s) => (s === "connected" || s === "reconnecting" ? "reconnecting" : s));
    });
    client.on("error", () => {
      failRef.current += 1;
      if (failRef.current >= 3) setStatus("unavailable");
    });

    return () => {
      clearTimeout(connectTimer);
      client.end(true);
      clientRef.current = null;
    };
  }, [started, retryNonce]);

  // Batched sync from the mutable store into React state: at most one
  // re-render every 2.5 s regardless of message rate, plus pruning of
  // expired vehicles. No polling of any HTTP endpoint is involved.
  useEffect(() => {
    if (!started) return;
    const tick = () => {
      const now = Date.now();
      let pruned = false;
      for (const [id, v] of storeRef.current) {
        if (now - v.updatedAt > EXPIRE_MS) {
          storeRef.current.delete(id);
          pruned = true;
        }
      }
      setVehicles([...storeRef.current.values()]);
      setLastMessageAt(lastMessageRef.current);
      setReceivedCount(receivedRef.current);
      void pruned;
    };
    tick();
    const iv = setInterval(tick, 2500);
    return () => clearInterval(iv);
  }, [started]);

  return { status, vehicles, lastMessageAt, receivedCount, start, retry, setKindMap };
}

const COMPASS = [
  "Utara",
  "Timur Laut",
  "Timur",
  "Tenggara",
  "Selatan",
  "Barat Daya",
  "Barat",
  "Barat Laut",
];

export function compassLabel(bearing: number): string {
  return COMPASS[Math.round(bearing / 45) % 8] ?? "Utara";
}

export function haversineM(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
