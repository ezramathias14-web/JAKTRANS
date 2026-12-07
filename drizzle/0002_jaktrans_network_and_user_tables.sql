DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE operators (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mode TEXT NOT NULL,
  color TEXT NOT NULL,
  data_status TEXT NOT NULL,
  fare_summary TEXT NOT NULL,
  description TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE routes (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL,
  short_name TEXT NOT NULL,
  long_name TEXT NOT NULL,
  kind TEXT NOT NULL,
  color TEXT NOT NULL,
  text_color TEXT NOT NULL,
  headway_secs INTEGER,
  fare_idr INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE stops (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  wheelchair INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE route_stops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id TEXT NOT NULL,
  route_id TEXT NOT NULL,
  direction_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  stop_id TEXT NOT NULL,
  offset_secs INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX idx_route_stops_route ON route_stops(route_id);
--> statement-breakpoint
CREATE INDEX idx_route_stops_stop ON route_stops(stop_id);
--> statement-breakpoint
CREATE TABLE rail_stations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operator_id TEXT NOT NULL,
  line_name TEXT NOT NULL,
  seq INTEGER NOT NULL,
  name TEXT NOT NULL,
  lat REAL,
  lon REAL
);
--> statement-breakpoint
CREATE TABLE place_cache (
  query TEXT PRIMARY KEY,
  results_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE favorites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_key TEXT NOT NULL,
  label TEXT NOT NULL,
  from_name TEXT NOT NULL,
  from_lat REAL NOT NULL,
  from_lon REAL NOT NULL,
  to_name TEXT NOT NULL,
  to_lat REAL NOT NULL,
  to_lon REAL NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE search_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_key TEXT NOT NULL,
  from_name TEXT NOT NULL,
  to_name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE gtfs_meta (
  id INTEGER PRIMARY KEY,
  imported_at INTEGER NOT NULL,
  feed_file_date TEXT NOT NULL,
  stops_count INTEGER NOT NULL,
  routes_count INTEGER NOT NULL,
  rail_resolved INTEGER NOT NULL DEFAULT 0,
  rail_total INTEGER NOT NULL DEFAULT 0
);
