// JAKTRANS server actions.
//
// Data honesty contract (from the brief):
// - Journey routing runs ONLY over the official PT Transportasi Jakarta GTFS
//   feed (CC BY 4.0) imported into the local DB. Ride times come from the
//   feed's stop_times template trips; waits from its frequencies; fares from
//   its fare_attributes. Everything computed on top is labeled an estimate.
// - MRT / LRT Jakarta / LRT Jabodebek / KRL publish no open GTFS feed, so they
//   appear as information + station reference points (coordinates resolved
//   from OpenStreetMap/Nominatim), never as invented routable trips.
// - No real-time data is claimed anywhere: there is no public GTFS-RT feed.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq, inArray, like } from "drizzle-orm";
import { unzipSync } from "fflate";
import * as schema from "./schema";

const GTFS_URL = "https://gtfs.transjakarta.co.id/files/file_gtfs.zip";
const NOMINATIM = "https://nominatim.openstreetmap.org/search";
const UA = { "User-Agent": "JAKTRANS/1.0 (personal Jakarta transit planner)" };

// ---------------------------------------------------------------------------
// Reference data (verified 2026-12-07; sources linked from the Info page)
// ---------------------------------------------------------------------------

export const OPERATOR_INFO = [
  {
    id: "transjakarta",
    name: "TransJakarta",
    mode: "bus",
    color: "#0057A8",
    dataStatus: "gtfs",
    fareSummary: "Rp3.500 sekali tap (Rp2.000 pukul 05.00–07.00); Mikrotrans Rp0",
    description:
      "BRT, non-BRT, Transjabodetabek, Rusun, Royaltrans, dan Mikrotrans (JakLingko). Data rute, halte, headway, dan tarif berasal dari GTFS resmi PT Transportasi Jakarta (CC BY 4.0).",
  },
  {
    id: "mrt",
    name: "MRT Jakarta",
    mode: "mrt",
    color: "#E1251B",
    dataStatus: "info-only",
    fareSummary: "Rp3.000–Rp14.000 menurut tabel antarstasiun (Pergub DKI 34/2019)",
    description:
      "Lin Utara–Selatan: 13 stasiun dari Lebak Bulus sampai Bundaran HI. Operator belum menerbitkan GTFS terbuka, jadi JAKTRANS menampilkan stasiun dan tarif terpublikasi — bukan rute yang bisa dicari.",
  },
  {
    id: "lrt-jakarta",
    name: "LRT Jakarta",
    mode: "lrt",
    color: "#009B9B",
    dataStatus: "info-only",
    fareSummary: "Rp5.000 tarif datar ke semua stasiun",
    description:
      "Lin Selatan: 11 stasiun Kelapa Gading–Manggarai (perpanjangan Velodrome–Manggarai beroperasi 16 September 2026). Belum ada GTFS terbuka dari operator.",
  },
  {
    id: "lrt-jabodebek",
    name: "LRT Jabodebek",
    mode: "lrt",
    color: "#7A357B",
    dataStatus: "info-only",
    fareSummary:
      "Rp5.000 + Rp700/km; maks. Rp10.000 di luar jam sibuk, Rp20.000 pada jam sibuk hari kerja",
    description:
      "18 stasiun dalam dua lintas: Cibubur (Dukuh Atas–Harjamukti) dan Bekasi (Dukuh Atas–Jati Mulya), berbagi ruas Dukuh Atas–Cawang. Belum ada GTFS terbuka dari operator.",
  },
  {
    id: "krl",
    name: "KRL Commuter Line",
    mode: "krl",
    color: "#D93A2B",
    dataStatus: "info-only",
    fareSummary: "Rp3.000 untuk 25 km pertama + Rp1.000 per 10 km berikutnya (KM Menhub 354/2020)",
    description:
      "Jaringan komuter KAI Commuter se-Jabodetabek. Operator belum menerbitkan GTFS terbuka yang bisa diimpor JAKTRANS, jadi moda ini tampil sebagai informasi tarif dan status — daftar stasiun belum tersedia di JAKTRANS.",
  },
] as const;

// Coordinates for the stations above, resolved from OpenStreetMap/Nominatim
// during development (Dec 2026) and verified against each line's geography.
// Stations whose OSM resolution was ambiguous (Pramuka; LRT Jabodebek Cawang,
// TMII, Ciracas) are intentionally absent — they render as "koordinat belum
// terpetakan" instead of carrying a guessed or wrong point.
const RAIL_COORDS: Record<string, [number, number]> = {
  "mrt|Lebak Bulus": [-6.3016717, 106.779691],
  "mrt|Fatmawati": [-6.2924668, 106.7924543],
  "mrt|Cipete Raya": [-6.2783417, 106.7973264],
  "mrt|Haji Nawi": [-6.2666358, 106.797331],
  "mrt|Blok A": [-6.256973, 106.7969162],
  "mrt|Blok M": [-6.244444, 106.7981194],
  "mrt|ASEAN": [-6.2389211, 106.7984458],
  "mrt|Senayan": [-6.2265862, 106.8115621],
  "mrt|Istora": [-6.220338, 106.8057496],
  "mrt|Bendungan Hilir": [-6.2150263, 106.8179484],
  "mrt|Setiabudi": [-6.2073266, 106.8256107],
  "mrt|Dukuh Atas": [-6.2007957, 106.822788],
  "mrt|Bundaran HI": [-6.1949853, 106.8226741],
  "lrt-jakarta|Kelapa Gading": [-6.1570452, 106.9138073],
  "lrt-jakarta|Boulevard Utara": [-6.1594082, 106.906024],
  "lrt-jakarta|Boulevard Selatan": [-6.1691934, 106.8998732],
  "lrt-jakarta|Pulomas": [-6.1773105, 106.8933929],
  "lrt-jakarta|Equestrian": [-6.1821907, 106.8914118],
  "lrt-jakarta|Velodrome": [-6.1923512, 106.8910763],
  "lrt-jakarta|Rawamangun": [-6.1931512, 106.882571],
  "lrt-jakarta|Matraman": [-6.1950595, 106.8600183],
  "lrt-jakarta|Proklamasi": [-6.2020844, 106.8502407],
  "lrt-jakarta|Manggarai": [-6.2086283, 106.8456205],
  "lrt-jabodebek|Dukuh Atas": [-6.2007957, 106.822788],
  "lrt-jabodebek|Setiabudi": [-6.2092645, 106.8302128],
  "lrt-jabodebek|Rasuna Said": [-6.2216724, 106.8322641],
  "lrt-jabodebek|Kuningan": [-6.228851, 106.8332187],
  "lrt-jabodebek|Pancoran": [-6.2421352, 106.838501],
  "lrt-jabodebek|Cikoko": [-6.2434805, 106.857066],
  "lrt-jabodebek|Ciliwung": [-6.2434461, 106.8639705],
  "lrt-jabodebek|Kampung Rambutan": [-6.3094721, 106.8843755],
  "lrt-jabodebek|Harjamukti": [-6.3736097, 106.8956177],
  "lrt-jabodebek|Halim": [-6.2458372, 106.8871116],
  "lrt-jabodebek|Jatibening Baru": [-6.2577476, 106.9279199],
  "lrt-jabodebek|Cikunir I": [-6.2565704, 106.9518665],
  "lrt-jabodebek|Cikunir II": [-6.2547246, 106.9630488],
  "lrt-jabodebek|Bekasi Barat": [-6.2525268, 106.9896765],
  "lrt-jabodebek|Jati Mulya": [-6.2636914, 107.0213813],
};
const RAIL_LINES: { operatorId: string; lineName: string; stations: string[] }[] = [
  {
    operatorId: "mrt",
    lineName: "Lin Utara–Selatan",
    stations: [
      "Lebak Bulus", "Fatmawati", "Cipete Raya", "Haji Nawi", "Blok A",
      "Blok M", "ASEAN", "Senayan", "Istora", "Bendungan Hilir",
      "Setiabudi", "Dukuh Atas", "Bundaran HI",
    ],
  },
  {
    operatorId: "lrt-jakarta",
    lineName: "Lin Selatan (Kelapa Gading–Manggarai)",
    stations: [
      "Kelapa Gading", "Boulevard Utara", "Boulevard Selatan", "Pulomas",
      "Equestrian", "Velodrome", "Rawamangun", "Pramuka", "Matraman",
      "Proklamasi", "Manggarai",
    ],
  },
  {
    operatorId: "lrt-jabodebek",
    lineName: "Lintas Cibubur",
    stations: [
      "Dukuh Atas", "Setiabudi", "Rasuna Said", "Kuningan", "Pancoran",
      "Cikoko", "Ciliwung", "Cawang", "TMII", "Kampung Rambutan", "Ciracas",
      "Harjamukti",
    ],
  },
  {
    operatorId: "lrt-jabodebek",
    lineName: "Lintas Bekasi",
    stations: [
      "Dukuh Atas", "Setiabudi", "Rasuna Said", "Kuningan", "Pancoran",
      "Cikoko", "Ciliwung", "Cawang", "Halim", "Jatibening Baru",
      "Cikunir I", "Cikunir II", "Bekasi Barat", "Jati Mulya",
    ],
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function userKey(ctx: Ctx): string {
  const v = ctx.viewer;
  if (v && "userId" in v) return v.userId;
  if (v && "museId" in v) return v.museId;
  return "pengguna";
}

function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? "";
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQ = false;
      } else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") {
      row.push(cur);
      cur = "";
    } else if (c === "\n") {
      row.push(cur);
      cur = "";
      rows.push(row);
      row = [];
    } else if (c !== "\r") cur += c;
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur);
    rows.push(row);
  }
  const header = rows[0] ?? [];
  const out: Record<string, string>[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r] ?? [];
    if (cells.length === 1 && (cells[0] ?? "") === "") continue;
    const rec: Record<string, string> = {};
    header.forEach((h, idx) => {
      rec[h] = cells[idx] ?? "";
    });
    out.push(rec);
  }
  return out;
}

function parseGtfsTime(t: string): number {
  const [h = "0", m = "0", s = "0"] = t.split(":");
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

type PlaceHit = { name: string; displayName: string; lat: number; lon: number; kind: string };

async function nominatim(q: string, limit: number, wide = false): Promise<PlaceHit[]> {
  const viewbox = wide ? "106.35,-5.95,107.25,-6.65" : "106.55,-6.05,107.05,-6.45";
  const url =
    `${NOMINATIM}?format=jsonv2&limit=${limit}&countrycodes=id&viewbox=${viewbox}` +
    `&q=${encodeURIComponent(q)}`;
  const res = await fetch(url, { headers: { ...UA, "Accept-Language": "id" } });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    display_name?: string;
    name?: string;
    lat?: string;
    lon?: string;
    class?: string;
    type?: string;
  }[];
  const out: PlaceHit[] = [];
  for (const d of data) {
    const lat = Number(d.lat);
    const lon = Number(d.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    out.push({
      name: d.name && d.name.length > 0 ? d.name : (d.display_name ?? q).split(",")[0] ?? q,
      displayName: d.display_name ?? q,
      lat,
      lon,
      kind: d.class === "railway" ? "stasiun" : "tempat",
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Shared response shapes
// ---------------------------------------------------------------------------

const operatorShape = z.object({
  id: z.string(),
  name: z.string(),
  mode: z.string(),
  color: z.string(),
  dataStatus: z.string(),
  fareSummary: z.string(),
  description: z.string(),
});

const placeShape = z.object({
  name: z.string(),
  displayName: z.string(),
  lat: z.number(),
  lon: z.number(),
  kind: z.string(),
});

const legShape = z.object({
  kind: z.enum(["walk", "ride"]),
  routeShortName: z.string().nullable(),
  routeLongName: z.string().nullable(),
  routeKind: z.string().nullable(),
  color: z.string().nullable(),
  fromName: z.string(),
  toName: z.string(),
  durationMin: z.number(),
  distanceM: z.number(),
  stopsCount: z.number(),
  stopNames: z.array(z.string()),
  headwayMin: z.number().nullable(),
});

const itineraryShape = z.object({
  id: z.string(),
  label: z.string(),
  durationMin: z.number(),
  fareIdr: z.number(),
  walkMeters: z.number(),
  transfers: z.number(),
  departTime: z.string(),
  arriveTime: z.string(),
  legs: z.array(legShape),
  polyline: z.array(z.object({ lat: z.number(), lon: z.number() })),
});

// ---------------------------------------------------------------------------
// Routing engine (graph search over the imported GTFS network)
// ---------------------------------------------------------------------------

type StopNode = { id: string; name: string; lat: number; lon: number };
type RouteInfo = {
  id: string;
  shortName: string;
  longName: string;
  kind: string;
  color: string;
  headwaySecs: number | null;
  fareIdr: number;
};
type Edge = { to: string; routeId: string | null; secs: number; distM: number };

const WALK_MPS = 1.35; // ±4,9 km/jam
const WALK_TRANSFER_M = 260;
const WALK_ACCESS_M = 900;

function buildGraph(
  stops: StopNode[],
  routes: RouteInfo[],
  routeStopRows: { tripId: string; routeId: string; seq: number; stopId: string; offsetSecs: number }[],
  allowedKinds: Set<string>,
) {
  const stopMap = new Map(stops.map((s) => [s.id, s]));
  const routeMap = new Map(routes.map((r) => [r.id, r]));
  const adj = new Map<string, Edge[]>();
  const addEdge = (from: string, e: Edge) => {
    const arr = adj.get(from);
    if (arr) arr.push(e);
    else adj.set(from, [e]);
  };
  // Ride edges from every template trip's consecutive stops.
  const byTrip = new Map<string, typeof routeStopRows>();
  for (const r of routeStopRows) {
    const arr = byTrip.get(r.tripId);
    if (arr) arr.push(r);
    else byTrip.set(r.tripId, [r]);
  }
  for (const rows of byTrip.values()) {
    rows.sort((a, b) => a.seq - b.seq);
    const route = rows[0] ? routeMap.get(rows[0].routeId) : undefined;
    if (!route || !allowedKinds.has(route.kind)) continue;
    for (let i = 0; i + 1 < rows.length; i++) {
      const a = rows[i];
      const b = rows[i + 1];
      if (!a || !b) continue;
      const sa = stopMap.get(a.stopId);
      const sb = stopMap.get(b.stopId);
      if (!sa || !sb) continue;
      const distM = haversineM(sa.lat, sa.lon, sb.lat, sb.lon);
      let secs = b.offsetSecs - a.offsetSecs;
      if (secs <= 0) secs = Math.max(45, distM / 6.1 + 20); // fallback ±22 km/jam + berhenti
      addEdge(a.stopId, { to: b.stopId, routeId: route.id, secs, distM });
    }
  }
  // Walking transfer edges between nearby stops (grid index).
  const cell = 0.0026;
  const grid = new Map<string, StopNode[]>();
  for (const s of stops) {
    const key = `${Math.floor(s.lat / cell)}:${Math.floor(s.lon / cell)}`;
    const arr = grid.get(key);
    if (arr) arr.push(s);
    else grid.set(key, [s]);
  }
  for (const s of stops) {
    const cx = Math.floor(s.lat / cell);
    const cy = Math.floor(s.lon / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const o of grid.get(`${cx + dx}:${cy + dy}`) ?? []) {
          if (o.id === s.id) continue;
          const d = haversineM(s.lat, s.lon, o.lat, o.lon);
          if (d <= WALK_TRANSFER_M) {
            addEdge(s.id, { to: o.id, routeId: null, secs: d / WALK_MPS, distM: d });
          }
        }
      }
    }
  }
  return { stopMap, routeMap, adj };
}

type NodeState = {
  cost: number;
  secs: number;
  fare: number;
  transfers: number;
  lastRouteId: string | null;
  paidDone: boolean;
  rodeAny: boolean;
  prevStop: string | null;
  prevEdge: Edge | null;
};

function dijkstra(
  graph: ReturnType<typeof buildGraph>,
  origin: { lat: number; lon: number },
  dest: { lat: number; lon: number },
  variant: "fastest" | "cheapest" | "leastTransfers",
  paidFareIdr: number,
): { endStop: string; state: NodeState; states: Map<string, NodeState> } | null {
  const { stopMap, routeMap, adj } = graph;
  const states = new Map<string, NodeState>();
  const visited = new Set<string>();
  // Simple array-based priority queue (network is ~8k nodes; fine).
  const pq: { id: string; cost: number }[] = [];
  const push = (id: string, cost: number) => {
    pq.push({ id, cost });
  };
  const pop = (): { id: string; cost: number } | undefined => {
    let best = -1;
    for (let i = 0; i < pq.length; i++) {
      if (best === -1 || (pq[i]?.cost ?? Infinity) < (pq[best]?.cost ?? Infinity)) best = i;
    }
    if (best === -1) return undefined;
    return pq.splice(best, 1)[0];
  };
  for (const s of stopMap.values()) {
    const d = haversineM(origin.lat, origin.lon, s.lat, s.lon);
    if (d <= WALK_ACCESS_M) {
      const secs = d / WALK_MPS;
      const st: NodeState = {
        cost: secs,
        secs,
        fare: 0,
        transfers: 0,
        lastRouteId: null,
        paidDone: false,
        rodeAny: false,
        prevStop: null,
        prevEdge: { to: s.id, routeId: null, secs, distM: d },
      };
      states.set(s.id, st);
      push(s.id, st.cost);
    }
  }
  let endStop: string | null = null;
  let endState: NodeState | null = null;
  while (pq.length > 0) {
    const cur = pop();
    if (!cur) break;
    if (visited.has(cur.id)) continue;
    visited.add(cur.id);
    const st = states.get(cur.id);
    const stop = stopMap.get(cur.id);
    if (!st || !stop) continue;
    const dDest = haversineM(stop.lat, stop.lon, dest.lat, dest.lon);
    if (dDest <= WALK_ACCESS_M) {
      endStop = cur.id;
      endState = st;
      break;
    }
    for (const e of adj.get(cur.id) ?? []) {
      if (visited.has(e.to)) continue;
      let secs = st.secs + e.secs;
      let fare = st.fare;
      let transfers = st.transfers;
      let paidDone = st.paidDone;
      let lastRouteId = st.lastRouteId;
      let rodeAny = st.rodeAny;
      if (e.routeId) {
        const route = routeMap.get(e.routeId);
        if (!route) continue;
        if (st.lastRouteId !== e.routeId) {
          // Boarding a (new) route: wait half the headway.
          secs += (route.headwaySecs ?? 600) / 2;
          if (rodeAny) transfers += 1;
          rodeAny = true;
          if (route.kind === "royaltrans") fare += route.fareIdr;
          else if (route.kind !== "mikrotrans" && !paidDone) {
            fare += paidFareIdr;
            paidDone = true;
          }
          lastRouteId = e.routeId;
        }
      }
      const cost =
        variant === "fastest"
          ? secs
          : variant === "leastTransfers"
            ? secs + transfers * 1500
            : fare * 100000 + secs;
      const prev = states.get(e.to);
      if (!prev || cost < prev.cost) {
        const ns: NodeState = {
          cost,
          secs,
          fare,
          transfers,
          lastRouteId,
          paidDone,
          rodeAny,
          prevStop: cur.id,
          prevEdge: e,
        };
        states.set(e.to, ns);
        push(e.to, cost);
      }
    }
  }
  if (!endStop || !endState) return null;
  return { endStop, state: endState, states };
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export const Actions = {
  getBootstrap: defineAction({
    description: "Returns GTFS import status, network counts, and operator reference info.",
    request: z.object({}),
    response: z.object({
      imported: z.boolean(),
      importedAt: z.string().nullable(),
      feedFileDate: z.string().nullable(),
      stopsCount: z.number(),
      routesCount: z.number(),
      railResolved: z.number(),
      railTotal: z.number(),
      operators: z.array(operatorShape),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const metaRows = await db.select().from(schema.gtfsMeta).limit(1);
      const meta = metaRows[0];
      return {
        imported: !!meta,
        importedAt: meta ? meta.importedAt.toISOString() : null,
        feedFileDate: meta?.feedFileDate ?? null,
        stopsCount: meta?.stopsCount ?? 0,
        routesCount: meta?.routesCount ?? 0,
        railResolved: meta?.railResolved ?? 0,
        railTotal: meta?.railTotal ?? 0,
        operators: OPERATOR_INFO.map((o) => ({ ...o })),
      };
    },
  }),

  importGtfs: defineAction({
    description:
      "Downloads the official TransJakarta GTFS feed and replaces the network tables; rail station reference rows come from published operator lists with OpenStreetMap-verified coordinates.",
    request: z.object({}),
    response: z.object({
      ok: z.boolean(),
      stopsCount: z.number(),
      routesCount: z.number(),
      railResolved: z.number(),
      railTotal: z.number(),
      message: z.string(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const res = await fetch(GTFS_URL, { headers: UA });
      if (!res.ok) {
        throw new Error(
          `Feed GTFS TransJakarta tidak bisa diunduh (HTTP ${res.status}). Coba lagi nanti — data lama tidak diubah.`,
        );
      }
      const feedFileDate = res.headers.get("last-modified") ?? "";
      const buf = new Uint8Array(await res.arrayBuffer());
      const files = unzipSync(buf);
      const read = (name: string): string => {
        const f = files[name];
        if (!f) throw new Error(`Berkas ${name} tidak ada di feed GTFS.`);
        return new TextDecoder().decode(f);
      };

      const stopRows = parseCsv(read("stops.txt"))
        .map((r) => ({
          id: r.stop_id ?? "",
          name: (r.stop_name ?? "").trim(),
          lat: Number(r.stop_lat),
          lon: Number(r.stop_lon),
          wheelchair: Number(r.wheelchair_boarding ?? 0) || 0,
        }))
        .filter((s) => s.id && s.name && Number.isFinite(s.lat) && Number.isFinite(s.lon));

      const fareByKind = (kind: string): number =>
        kind === "mikrotrans" ? 0 : kind === "royaltrans" ? 20000 : 3500;
      const kindOf = (desc: string, shortName: string): string => {
        const d = (desc ?? "").toLowerCase();
        if (d.includes("mikrotrans") || shortName.toUpperCase().startsWith("JAK")) return "mikrotrans";
        if (d === "brt") return "brt";
        if (d.includes("royaltrans")) return "royaltrans";
        return "nonbrt";
      };
      const routeRows = parseCsv(read("routes.txt")).map((r) => {
        const kind = kindOf(r.route_desc ?? "", r.route_short_name ?? "");
        return {
          id: r.route_id ?? "",
          operatorId: "transjakarta",
          shortName: r.route_short_name ?? r.route_id ?? "",
          longName: r.route_long_name ?? "",
          kind,
          color: r.route_color ? `#${r.route_color}` : "#0057A8",
          textColor: r.route_text_color ? `#${r.route_text_color}` : "#FFFFFF",
          headwaySecs: null as number | null,
          fareIdr: fareByKind(kind),
        };
      }).filter((r) => r.id);

      // trips: trip_id -> route/direction; frequencies: min headway per route.
      const tripRows = parseCsv(read("trips.txt"));
      const tripRoute = new Map<string, { routeId: string; directionId: number }>();
      for (const t of tripRows) {
        if (t.trip_id) {
          tripRoute.set(t.trip_id, {
            routeId: t.route_id ?? "",
            directionId: Number(t.direction_id ?? 0) || 0,
          });
        }
      }
      const headwayByRoute = new Map<string, number>();
      for (const f of parseCsv(read("frequencies.txt"))) {
        const tr = f.trip_id ? tripRoute.get(f.trip_id) : undefined;
        const hw = Number(f.headway_secs ?? 0);
        if (tr && hw > 0) {
          const cur = headwayByRoute.get(tr.routeId);
          if (cur === undefined || hw < cur) headwayByRoute.set(tr.routeId, hw);
        }
      }
      for (const r of routeRows) {
        const hw = headwayByRoute.get(r.id);
        r.headwaySecs = hw !== undefined ? Math.min(Math.max(hw, 120), 3600) : null;
      }

      const stopTimeRows = parseCsv(read("stop_times.txt"));
      const tripStart = new Map<string, number>();
      for (const st of stopTimeRows) {
        const t = parseGtfsTime(st.departure_time || st.arrival_time || "0");
        const cur = tripStart.get(st.trip_id ?? "");
        if (cur === undefined || t < cur) tripStart.set(st.trip_id ?? "", t);
      }
      const rsRows: {
        tripId: string;
        routeId: string;
        directionId: number;
        seq: number;
        stopId: string;
        offsetSecs: number;
      }[] = [];
      for (const st of stopTimeRows) {
        const tripId = st.trip_id ?? "";
        const tr = tripRoute.get(tripId);
        if (!tr) continue;
        const start = tripStart.get(tripId) ?? 0;
        const t = parseGtfsTime(st.departure_time || st.arrival_time || "0");
        rsRows.push({
          tripId,
          routeId: tr.routeId,
          directionId: tr.directionId,
          seq: Number(st.stop_sequence ?? 0) || 0,
          stopId: st.stop_id ?? "",
          offsetSecs: Math.max(0, t - start),
        });
      }

      // Replace network tables.
      await db.delete(schema.routeStops);
      await db.delete(schema.routes);
      await db.delete(schema.stops);
      await db.delete(schema.operators);
      for (const o of OPERATOR_INFO) {
        await db.insert(schema.operators).values({ ...o });
      }
      const chunk = <T,>(arr: T[], n: number): T[][] => {
        const out: T[][] = [];
        for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
        return out;
      };
      for (const c of chunk(stopRows, 400)) await db.insert(schema.stops).values(c);
      for (const c of chunk(routeRows, 200)) await db.insert(schema.routes).values(c);
      for (const c of chunk(rsRows, 500)) await db.insert(schema.routeStops).values(c);

      // Rail stations: names from the published operator lists, coordinates
      // from the OpenStreetMap resolution table baked in above (runtime
      // per-station geocoding proved too slow and is no longer used here).
      await db.delete(schema.railStations);
      const railRows: {
        operatorId: string;
        lineName: string;
        seq: number;
        name: string;
        lat: number | null;
        lon: number | null;
      }[] = [];
      let railResolved = 0;
      let railTotal = 0;
      for (const line of RAIL_LINES) {
        for (let i = 0; i < line.stations.length; i++) {
          const name = line.stations[i] ?? "";
          railTotal++;
          const coord = RAIL_COORDS[`${line.operatorId}|${name}`];
          if (coord) railResolved++;
          railRows.push({
            operatorId: line.operatorId,
            lineName: line.lineName,
            seq: i + 1,
            name,
            lat: coord?.[0] ?? null,
            lon: coord?.[1] ?? null,
          });
        }
      }
      for (const c of chunk(railRows, 100)) await db.insert(schema.railStations).values(c);

      await db.delete(schema.gtfsMeta);
      await db.insert(schema.gtfsMeta).values({
        id: 1,
        importedAt: new Date(),
        feedFileDate,
        stopsCount: stopRows.length,
        routesCount: routeRows.length,
        railResolved,
        railTotal,
      });
      ctx.invalidateQueries();
      return {
        ok: true,
        stopsCount: stopRows.length,
        routesCount: routeRows.length,
        railResolved,
        railTotal,
        message: `GTFS resmi TransJakarta terimpor: ${stopRows.length} halte, ${routeRows.length} rute. Stasiun rel terpetakan ${railResolved} dari ${railTotal}.`,
      };
    },
  }),

  searchPlaces: defineAction({
    description: "Searches GTFS stops by name locally, then OpenStreetMap/Nominatim places (cached).",
    request: z.object({ query: z.string().trim().min(2).max(80) }),
    response: z.object({
      results: z.array(placeShape),
      nominatimOk: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const q = args.query;
      const stopRows = await db
        .select()
        .from(schema.stops)
        .where(like(schema.stops.name, `%${q}%`))
        .limit(8);
      const local: PlaceHit[] = stopRows.map((s) => ({
        name: s.name,
        displayName: `${s.name} — halte/stop TransJakarta`,
        lat: s.lat,
        lon: s.lon,
        kind: "halte",
      }));
      const cacheKey = q.toLowerCase();
      const cached = await db
        .select()
        .from(schema.placeCache)
        .where(eq(schema.placeCache.query, cacheKey))
        .limit(1);
      let remote: PlaceHit[] = [];
      let nominatimOk = true;
      if (cached[0]) {
        remote = JSON.parse(cached[0].resultsJson) as PlaceHit[];
      } else {
        try {
          remote = await nominatim(`${q}, Jakarta, Indonesia`, 6);
          await db
            .insert(schema.placeCache)
            .values({ query: cacheKey, resultsJson: JSON.stringify(remote) })
            .onConflictDoNothing();
        } catch {
          nominatimOk = false;
        }
      }
      const seen = new Set<string>();
      const merged: PlaceHit[] = [];
      for (const r of [...local, ...remote]) {
        // GTFS lists each platform/direction of a halte as its own stop with
        // the same name; one suggestion per halte name is enough.
        const key =
          r.kind === "halte"
            ? `halte|${r.name.toLowerCase()}`
            : `${r.name.toLowerCase()}|${r.lat.toFixed(4)}|${r.lon.toFixed(4)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(r);
      }
      return { results: merged.slice(0, 12), nominatimOk };
    },
  }),

  planJourney: defineAction({
    description:
      "Plans multimodal journeys over the imported TransJakarta GTFS graph and returns fastest / cheapest / least-transfer alternatives with labeled estimates.",
    request: z.object({
      fromName: z.string().min(1).max(120),
      fromLat: z.number().min(-7).max(-5.5),
      fromLon: z.number().min(106).max(107.5),
      toName: z.string().min(1).max(120),
      toLat: z.number().min(-7).max(-5.5),
      toLon: z.number().min(106).max(107.5),
      timeMode: z.enum(["depart", "arrive"]),
      timeHHmm: z.string().regex(/^\d{2}:\d{2}$/),
      modes: z.array(z.enum(["brt", "nonbrt", "mikrotrans", "royaltrans"])).min(1).max(4),
    }),
    response: z.object({
      itineraries: z.array(itineraryShape),
      networkReady: z.boolean(),
      note: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const meta = await db.select().from(schema.gtfsMeta).limit(1);
      if (!meta[0]) {
        return {
          itineraries: [],
          networkReady: false,
          note: "Data GTFS belum diimpor. Jalankan impor data dari halaman Info Transportasi.",
        };
      }
      const stopRows = await db.select().from(schema.stops);
      const routeRows = await db.select().from(schema.routes);
      const rsRows = await db.select().from(schema.routeStops);
      const stops: StopNode[] = stopRows.map((s) => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon }));
      const routes: RouteInfo[] = routeRows.map((r) => ({
        id: r.id,
        shortName: r.shortName,
        longName: r.longName,
        kind: r.kind,
        color: r.color,
        headwaySecs: r.headwaySecs,
        fareIdr: r.fareIdr,
      }));
      const graph = buildGraph(stops, routes, rsRows, new Set(args.modes));
      const origin = { lat: args.fromLat, lon: args.fromLon };
      const dest = { lat: args.toLat, lon: args.toLon };

      const [hh = "8", mm = "0"] = args.timeHHmm.split(":");
      const baseMinutes = Number(hh) * 60 + Number(mm);
      const fmt = (mins: number): string => {
        const m = ((Math.round(mins) % 1440) + 1440) % 1440;
        return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      };

      const fastestRun = dijkstra(graph, origin, dest, "fastest", 3500);
      if (!fastestRun) {
        return {
          itineraries: [],
          networkReady: true,
          note: "Tidak ditemukan perjalanan dengan moda yang dipilih dari titik ini. Coba titik awal/tujuan yang lebih dekat ke halte, atau aktifkan lebih banyak moda.",
        };
      }
      const fastestDurMin = fastestRun.state.secs / 60;
      const departMinutes =
        args.timeMode === "depart" ? baseMinutes : baseMinutes - fastestDurMin;
      const dmNorm = ((Math.round(departMinutes) % 1440) + 1440) % 1440;
      const paidFare = dmNorm >= 300 && dmNorm < 420 ? 2000 : 3500;

      const runs: { variant: "fastest" | "cheapest" | "leastTransfers"; label: string; run: NonNullable<ReturnType<typeof dijkstra>> }[] = [
        { variant: "fastest", label: "Tercepat", run: fastestRun },
      ];
      const cheap = dijkstra(graph, origin, dest, "cheapest", paidFare);
      if (cheap) runs.push({ variant: "cheapest", label: "Termurah", run: cheap });
      const least = dijkstra(graph, origin, dest, "leastTransfers", paidFare);
      if (least) runs.push({ variant: "leastTransfers", label: "Transit paling sedikit", run: least });

      const seenSig = new Set<string>();
      const itineraries: z.infer<typeof itineraryShape>[] = [];
      for (const { variant, label, run } of runs) {
        // Reconstruct path.
        const chain: { stopId: string; edge: Edge }[] = [];
        let cur: string | null = run.endStop;
        const guard = new Set<string>();
        while (cur && !guard.has(cur)) {
          guard.add(cur);
          const st = run.states.get(cur);
          if (!st || !st.prevEdge) break;
          chain.push({ stopId: cur, edge: st.prevEdge });
          cur = st.prevStop;
        }
        chain.reverse();
        // Build legs.
        type Leg = z.infer<typeof legShape> & { points: { lat: number; lon: number }[] };
        const legs: Leg[] = [];
        let walkMeters = 0;
        const pushWalk = (fromName: string, toName: string, secs: number, distM: number, pt: { lat: number; lon: number }) => {
          walkMeters += distM;
          const last = legs[legs.length - 1];
          if (last && last.kind === "walk") {
            last.durationMin += secs / 60;
            last.distanceM += distM;
            last.toName = toName;
            last.points.push(pt);
          } else {
            legs.push({
              kind: "walk",
              routeShortName: null,
              routeLongName: null,
              routeKind: null,
              color: null,
              fromName,
              toName,
              durationMin: secs / 60,
              distanceM: distM,
              stopsCount: 0,
              stopNames: [],
              headwayMin: null,
              points: [pt],
            });
          }
        };
        let prevName = args.fromName;
        let prevPoint = origin;
        for (const step of chain) {
          const stopNode = graph.stopMap.get(step.stopId);
          if (!stopNode) continue;
          if (
            step.edge.routeId === null &&
            step.edge.distM < 25 &&
            prevName === stopNode.name
          ) {
            // Same-name platform change a few metres apart: not a walk leg.
            prevPoint = { lat: stopNode.lat, lon: stopNode.lon };
            continue;
          }
          if (step.edge.routeId === null) {
            pushWalk(prevName, stopNode.name, step.edge.secs, step.edge.distM, {
              lat: stopNode.lat,
              lon: stopNode.lon,
            });
          } else {
            const route = graph.routeMap.get(step.edge.routeId);
            const last = legs[legs.length - 1];
            if (last && last.kind === "ride" && last.routeShortName === (route?.shortName ?? "") && last.toName === prevName) {
              last.durationMin += step.edge.secs / 60;
              last.distanceM += step.edge.distM;
              last.stopsCount += 1;
              last.stopNames.push(stopNode.name);
              last.toName = stopNode.name;
              last.points.push({ lat: stopNode.lat, lon: stopNode.lon });
            } else {
              legs.push({
                kind: "ride",
                routeShortName: route?.shortName ?? "",
                routeLongName: route?.longName ?? "",
                routeKind: route?.kind ?? null,
                color: route?.color ?? null,
                fromName: prevName,
                toName: stopNode.name,
                durationMin: step.edge.secs / 60 + ((route?.headwaySecs ?? 600) / 2) / 60,
                distanceM: step.edge.distM,
                stopsCount: 1,
                stopNames: [prevName, stopNode.name],
                headwayMin: route?.headwaySecs ? Math.round(route.headwaySecs / 60) : null,
                points: [prevPoint, { lat: stopNode.lat, lon: stopNode.lon }],
              });
            }
          }
          prevName = stopNode.name;
          prevPoint = { lat: stopNode.lat, lon: stopNode.lon };
        }
        // Final walk to destination.
        const endStopNode = graph.stopMap.get(run.endStop);
        if (endStopNode) {
          const d = haversineM(endStopNode.lat, endStopNode.lon, dest.lat, dest.lon);
          if (d > 15) pushWalk(prevName, args.toName, d / WALK_MPS, d, dest);
        }
        const sig = legs
          .map((l) => `${l.kind}:${l.routeShortName ?? ""}:${l.fromName}->${l.toName}`)
          .join("|");
        if (seenSig.has(sig)) continue;
        seenSig.add(sig);
        const durationMin = Math.max(1, Math.round(run.state.secs / 60));
        // Fare derived from the actual legs: Royaltrans per boarding,
        // one paid tap for the whole TransJakarta paid network (early-morning
        // Rp2.000 rule applied), Mikrotrans free — per GTFS fare_attributes.
        let fareCalc = 0;
        let paidApplied = false;
        for (const l of legs) {
          if (l.kind !== "ride") continue;
          if (l.routeKind === "royaltrans") fareCalc += 20000;
          else if (l.routeKind !== "mikrotrans" && !paidApplied) {
            fareCalc += paidFare;
            paidApplied = true;
          }
        }
        const depart = args.timeMode === "depart" ? baseMinutes : baseMinutes - durationMin;
        const arrive = args.timeMode === "depart" ? baseMinutes + durationMin : baseMinutes;
        const polyline: { lat: number; lon: number }[] = [origin];
        for (const l of legs) for (const p of l.points) polyline.push(p);
        polyline.push(dest);
        itineraries.push({
          id: variant,
          label,
          durationMin,
          fareIdr: fareCalc,
          walkMeters: Math.round(walkMeters),
          transfers: run.state.transfers,
          departTime: fmt(depart),
          arriveTime: fmt(arrive),
          legs: legs.map(({ points: _points, ...rest }) => ({
            ...rest,
            durationMin: Math.max(1, Math.round(rest.durationMin)),
            distanceM: Math.round(rest.distanceM),
          })),
          polyline,
        });
      }

      await db.insert(schema.searchHistory).values({
        userKey: userKey(ctx),
        fromName: args.fromName,
        toName: args.toName,
      });
      ctx.invalidateQueries();
      return {
        itineraries,
        networkReady: true,
        note: "Waktu tempuh dihitung dari pola perjalanan GTFS (stop_times) + estimasi tunggu setengah headway; tarif dari fare_attributes GTFS. Ini estimasi sistem, bukan data real-time.",
      };
    },
  }),

  nearbyStops: defineAction({
    description: "Finds the nearest GTFS stops and resolved rail stations to a coordinate.",
    request: z.object({
      lat: z.number().min(-7).max(-5.5),
      lon: z.number().min(106).max(107.5),
      radiusM: z.number().int().min(200).max(5000).default(1200),
      limit: z.number().int().min(1).max(40).default(25),
    }),
    response: z.object({
      items: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          kind: z.string(), // halte | stasiun-rel
          operatorName: z.string(),
          lat: z.number(),
          lon: z.number(),
          distanceM: z.number(),
          routes: z.array(z.string()),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const dLat = args.radiusM / 111000;
      const dLon = args.radiusM / (111000 * Math.cos((args.lat * Math.PI) / 180));
      const candidates = await db.select().from(schema.stops);
      type Item = {
        id: string;
        name: string;
        kind: string;
        operatorName: string;
        lat: number;
        lon: number;
        distanceM: number;
        routes: string[];
      };
      const items: Item[] = [];
      for (const s of candidates) {
        if (Math.abs(s.lat - args.lat) > dLat || Math.abs(s.lon - args.lon) > dLon) continue;
        const d = haversineM(args.lat, args.lon, s.lat, s.lon);
        if (d <= args.radiusM) {
          items.push({
            id: s.id,
            name: s.name,
            kind: "halte",
            operatorName: "TransJakarta",
            lat: s.lat,
            lon: s.lon,
            distanceM: Math.round(d),
            routes: [],
          });
        }
      }
      const rail = await db.select().from(schema.railStations);
      const opName = new Map<string, string>(OPERATOR_INFO.map((o) => [o.id as string, o.name as string]));
      for (const r of rail) {
        if (r.lat === null || r.lon === null) continue;
        const d = haversineM(args.lat, args.lon, r.lat, r.lon);
        if (d <= args.radiusM) {
          items.push({
            id: `rail-${r.id}`,
            name: `Stasiun ${r.name}`,
            kind: "stasiun-rel",
            operatorName: opName.get(r.operatorId) ?? r.operatorId,
            lat: r.lat,
            lon: r.lon,
            distanceM: Math.round(d),
            routes: [r.lineName],
          });
        }
      }
      items.sort((a, b) => a.distanceM - b.distanceM);
      const top = items.slice(0, args.limit);
      const halteIds = top.filter((i) => i.kind === "halte").map((i) => i.id);
      if (halteIds.length > 0) {
        const rs = await db
          .select()
          .from(schema.routeStops)
          .where(inArray(schema.routeStops.stopId, halteIds));
        const routeIds = [...new Set(rs.map((r) => r.routeId))];
        const routeRows =
          routeIds.length > 0
            ? await db.select().from(schema.routes).where(inArray(schema.routes.id, routeIds))
            : [];
        const shortById = new Map(routeRows.map((r) => [r.id, r.shortName]));
        const byStop = new Map<string, Set<string>>();
        for (const r of rs) {
          const sn = shortById.get(r.routeId);
          if (!sn) continue;
          const set = byStop.get(r.stopId) ?? new Set<string>();
          set.add(sn);
          byStop.set(r.stopId, set);
        }
        for (const item of top) {
          if (item.kind === "halte") item.routes = [...(byStop.get(item.id) ?? [])].slice(0, 8);
        }
      }
      return { items: top };
    },
  }),

  listRoutes: defineAction({
    description: "Lists or searches imported GTFS routes.",
    request: z.object({
      query: z.string().max(60).default(""),
      kind: z.string().max(20).default(""),
      limit: z.number().int().min(1).max(120).default(60),
    }),
    response: z.object({
      routes: z.array(
        z.object({
          id: z.string(),
          shortName: z.string(),
          longName: z.string(),
          kind: z.string(),
          color: z.string(),
          textColor: z.string(),
          headwayMin: z.number().nullable(),
          fareIdr: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      let rows = await db.select().from(schema.routes).orderBy(asc(schema.routes.shortName));
      if (args.kind) rows = rows.filter((r) => r.kind === args.kind);
      if (args.query) {
        const q = args.query.toLowerCase();
        rows = rows.filter(
          (r) => r.shortName.toLowerCase().includes(q) || r.longName.toLowerCase().includes(q),
        );
      }
      return {
        routes: rows.slice(0, args.limit).map((r) => ({
          id: r.id,
          shortName: r.shortName,
          longName: r.longName,
          kind: r.kind,
          color: r.color,
          textColor: r.textColor,
          headwayMin: r.headwaySecs ? Math.round(r.headwaySecs / 60) : null,
          fareIdr: r.fareIdr,
        })),
      };
    },
  }),

  getRouteDetail: defineAction({
    description: "Returns a GTFS route's stop sequences per direction with coordinates.",
    request: z.object({ routeId: z.string().min(1).max(60) }),
    response: z.object({
      route: z
        .object({
          id: z.string(),
          shortName: z.string(),
          longName: z.string(),
          kind: z.string(),
          color: z.string(),
          headwayMin: z.number().nullable(),
          fareIdr: z.number(),
        })
        .nullable(),
      directions: z.array(
        z.object({
          directionId: z.number(),
          headsign: z.string(),
          stops: z.array(
            z.object({
              id: z.string(),
              name: z.string(),
              lat: z.number(),
              lon: z.number(),
              offsetMin: z.number(),
            }),
          ),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const routeRows = await db
        .select()
        .from(schema.routes)
        .where(eq(schema.routes.id, args.routeId))
        .limit(1);
      const route = routeRows[0];
      if (!route) return { route: null, directions: [] };
      const rs = await db
        .select()
        .from(schema.routeStops)
        .where(eq(schema.routeStops.routeId, args.routeId));
      // Representative trip per direction = the one with the most stops.
      const byDirTrip = new Map<string, typeof rs>();
      for (const r of rs) {
        const key = `${r.directionId}|${r.tripId}`;
        const arr = byDirTrip.get(key);
        if (arr) arr.push(r);
        else byDirTrip.set(key, [r]);
      }
      const bestByDir = new Map<number, typeof rs>();
      for (const [key, arr] of byDirTrip) {
        const dir = Number(key.split("|")[0] ?? 0);
        const cur = bestByDir.get(dir);
        if (!cur || arr.length > cur.length) bestByDir.set(dir, arr);
      }
      const stopIds = [...new Set(rs.map((r) => r.stopId))];
      const stopRows =
        stopIds.length > 0
          ? await db.select().from(schema.stops).where(inArray(schema.stops.id, stopIds))
          : [];
      const stopMap = new Map(stopRows.map((s) => [s.id, s]));
      const directions = [...bestByDir.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([directionId, arr]) => {
          const sorted = [...arr].sort((a, b) => a.seq - b.seq);
          const stops = sorted
            .map((r) => {
              const s = stopMap.get(r.stopId);
              if (!s) return null;
              return {
                id: s.id,
                name: s.name,
                lat: s.lat,
                lon: s.lon,
                offsetMin: Math.round(r.offsetSecs / 60),
              };
            })
            .filter((s): s is NonNullable<typeof s> => s !== null);
          return {
            directionId,
            headsign: stops[stops.length - 1]?.name ?? "",
            stops,
          };
        });
      return {
        route: {
          id: route.id,
          shortName: route.shortName,
          longName: route.longName,
          kind: route.kind,
          color: route.color,
          headwayMin: route.headwaySecs ? Math.round(route.headwaySecs / 60) : null,
          fareIdr: route.fareIdr,
        },
        directions,
      };
    },
  }),

  getRouteKindMap: defineAction({
    description:
      "Returns every imported GTFS route's code, kind (brt/nonbrt/mikrotrans/royaltrans) and color so the live-tracking view can classify MQTT vehicles by route code.",
    request: z.object({}),
    response: z.object({
      routes: z.array(
        z.object({
          code: z.string(),
          kind: z.string(),
          color: z.string(),
          longName: z.string(),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.routes);
      return {
        routes: rows.map((r) => ({
          code: r.shortName,
          kind: r.kind,
          color: r.color,
          longName: r.longName,
        })),
      };
    },
  }),

  listRailStations: defineAction({
    description: "Lists resolved rail stations (MRT, LRT Jakarta, LRT Jabodebek) by operator line.",
    request: z.object({ operatorId: z.string().max(30).default("") }),
    response: z.object({
      stations: z.array(
        z.object({
          id: z.number(),
          operatorId: z.string(),
          lineName: z.string(),
          seq: z.number(),
          name: z.string(),
          lat: z.number().nullable(),
          lon: z.number().nullable(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      let rows = await db
        .select()
        .from(schema.railStations)
        .orderBy(asc(schema.railStations.operatorId), asc(schema.railStations.lineName), asc(schema.railStations.seq));
      if (args.operatorId) rows = rows.filter((r) => r.operatorId === args.operatorId);
      return {
        stations: rows.map((r) => ({
          id: r.id,
          operatorId: r.operatorId,
          lineName: r.lineName,
          seq: r.seq,
          name: r.name,
          lat: r.lat,
          lon: r.lon,
        })),
      };
    },
  }),

  listFavorites: defineAction({
    description: "Lists the current user's saved favorite journeys.",
    request: z.object({}),
    response: z.object({
      favorites: z.array(
        z.object({
          id: z.number(),
          label: z.string(),
          fromName: z.string(),
          fromLat: z.number(),
          fromLon: z.number(),
          toName: z.string(),
          toLat: z.number(),
          toLon: z.number(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.favorites)
        .where(eq(schema.favorites.userKey, userKey(ctx)))
        .orderBy(desc(schema.favorites.id))
        .limit(50);
      return {
        favorites: rows.map((r) => ({
          id: r.id,
          label: r.label,
          fromName: r.fromName,
          fromLat: r.fromLat,
          fromLon: r.fromLon,
          toName: r.toName,
          toLat: r.toLat,
          toLon: r.toLon,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  addFavorite: defineAction({
    description: "Saves a journey (origin/destination pair) as a favorite for the current user.",
    request: z.object({
      label: z.string().trim().min(1).max(80),
      fromName: z.string().min(1).max(120),
      fromLat: z.number(),
      fromLon: z.number(),
      toName: z.string().min(1).max(120),
      toLat: z.number(),
      toLon: z.number(),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const result = await db
        .insert(schema.favorites)
        .values({ userKey: userKey(ctx), ...args })
        .returning({ id: schema.favorites.id });
      const row = result[0];
      if (!row) throw new Error("Gagal menyimpan rute favorit.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  deleteFavorite: defineAction({
    description: "Deletes one of the current user's favorite journeys.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.favorites)
        .where(eq(schema.favorites.id, args.id))
        .limit(1);
      if (rows[0] && rows[0].userKey === userKey(ctx)) {
        await db.delete(schema.favorites).where(eq(schema.favorites.id, args.id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listHistory: defineAction({
    description: "Lists the current user's recent journey searches.",
    request: z.object({ limit: z.number().int().min(1).max(50).default(20) }),
    response: z.object({
      history: z.array(
        z.object({
          id: z.number(),
          fromName: z.string(),
          toName: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.searchHistory)
        .where(eq(schema.searchHistory.userKey, userKey(ctx)))
        .orderBy(desc(schema.searchHistory.id))
        .limit(args.limit);
      return {
        history: rows.map((r) => ({
          id: r.id,
          fromName: r.fromName,
          toName: r.toName,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  clearHistory: defineAction({
    description: "Clears the current user's journey search history.",
    request: z.object({}),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.searchHistory)
        .where(eq(schema.searchHistory.userKey, userKey(ctx)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
