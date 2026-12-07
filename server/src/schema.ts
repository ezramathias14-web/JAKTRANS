// JAKTRANS schema: GTFS network tables (operators, routes, stops, trips,
// stop_times, calendars), rail station reference rows, geocoding cache,
// and per-user favorites + search history.

import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const operators = sqliteTable("operators", {
  id: text("id").primaryKey(), // transjakarta | mrt | lrt-jakarta | lrt-jabodebek | krl
  name: text("name").notNull(),
  mode: text("mode").notNull(), // bus | mrt | lrt | krl
  color: text("color").notNull(),
  dataStatus: text("data_status").notNull(), // gtfs | info-only
  fareSummary: text("fare_summary").notNull(),
  description: text("description").notNull(),
});

export const routes = sqliteTable("routes", {
  id: text("id").primaryKey(), // GTFS route_id
  operatorId: text("operator_id").notNull(),
  shortName: text("short_name").notNull(),
  longName: text("long_name").notNull(),
  kind: text("kind").notNull(), // brt | nonbrt | mikrotrans | royaltrans
  color: text("color").notNull(),
  textColor: text("text_color").notNull(),
  headwaySecs: integer("headway_secs"), // min headway from GTFS frequencies
  fareIdr: integer("fare_idr").notNull(), // per GTFS fare_attributes mapping
});

export const stops = sqliteTable("stops", {
  id: text("id").primaryKey(), // GTFS stop_id
  name: text("name").notNull(),
  lat: real("lat").notNull(),
  lon: real("lon").notNull(),
  wheelchair: integer("wheelchair").notNull().default(0),
});

export const routeStops = sqliteTable("route_stops", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tripId: text("trip_id").notNull(),
  routeId: text("route_id").notNull(),
  directionId: integer("direction_id").notNull(),
  seq: integer("seq").notNull(),
  stopId: text("stop_id").notNull(),
  // seconds from trip start (from GTFS stop_times of the template trip)
  offsetSecs: integer("offset_secs").notNull(),
});

export const railStations = sqliteTable("rail_stations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  operatorId: text("operator_id").notNull(),
  lineName: text("line_name").notNull(),
  seq: integer("seq").notNull(),
  name: text("name").notNull(),
  lat: real("lat"),
  lon: real("lon"),
});

export const placeCache = sqliteTable("place_cache", {
  query: text("query").primaryKey(),
  resultsJson: text("results_json").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const favorites = sqliteTable("favorites", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userKey: text("user_key").notNull(),
  label: text("label").notNull(),
  fromName: text("from_name").notNull(),
  fromLat: real("from_lat").notNull(),
  fromLon: real("from_lon").notNull(),
  toName: text("to_name").notNull(),
  toLat: real("to_lat").notNull(),
  toLon: real("to_lon").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const searchHistory = sqliteTable("search_history", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userKey: text("user_key").notNull(),
  fromName: text("from_name").notNull(),
  toName: text("to_name").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const gtfsMeta = sqliteTable("gtfs_meta", {
  id: integer("id").primaryKey(),
  importedAt: integer("imported_at", { mode: "timestamp_ms" }).notNull(),
  feedFileDate: text("feed_file_date").notNull(),
  stopsCount: integer("stops_count").notNull(),
  routesCount: integer("routes_count").notNull(),
  railResolved: integer("rail_resolved").notNull().default(0),
  railTotal: integer("rail_total").notNull().default(0),
});
