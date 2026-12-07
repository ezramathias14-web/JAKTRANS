import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MapViewer } from "@hatch/space-sdk/map";
import {
AlertTriangle,
ArrowUpDown,
Bus,
CheckCircle2,
ChevronRight,
Clock,
Compass,
Footprints,
Gauge,
History,
Info,
LocateFixed,
Map as MapIcon,
MapPin,
Minus,
Navigation,
Plus,
Radio,
RefreshCw,
Route as RouteIcon,
Search,
Star,
Train,
Trash2,
Wallet,
WifiOff,
X,
} from "lucide-react";
import { api, type ApiResponse } from "./api";
import {
  useLiveVehicles,
  compassLabel,
  haversineM,
  STALE_MS,
  type LiveState,
  type LiveVehicle,
} from "./live";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();

type Bootstrap = ApiResponse<typeof api, "getBootstrap">;
type Operator = Bootstrap["operators"][number];
type Place = ApiResponse<typeof api, "searchPlaces">["results"][number];
type Itinerary = ApiResponse<typeof api, "planJourney">["itineraries"][number];
type RouteRow = ApiResponse<typeof api, "listRoutes">["routes"][number];
type NearbyItem = ApiResponse<typeof api, "nearbyStops">["items"][number];
type Favorite = ApiResponse<typeof api, "listFavorites">["favorites"][number];

type View = "rute" | "peta" | "live" | "terdekat" | "info" | "favorit" | "tentang";

type LiveSeed = {
  routeCode: string;
  stopName: string;
  lat: number;
  lon: number;
  nonce: number;
} | null;

const KIND_LABEL: Record<string, string> = {
  brt: "BRT",
  nonbrt: "Non-BRT",
  mikrotrans: "Mikrotrans",
  royaltrans: "Royaltrans",
};

function rp(n: number): string {
  return n === 0 ? "Gratis" : `Rp${n.toLocaleString("id-ID")}`;
}

function nowWIB(): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date());
  } catch {
    return "08:00";
  }
}

// ---------------------------------------------------------------------------
// Map wrapper with honest fallback
// ---------------------------------------------------------------------------

function MapBlock({
  places,
  center,
  zoom,
  height,
  selectedIndex,
  onSelectPlace,
}: {
  places: { label: string; lat: number; lng: number }[];
  center?: { lat: number; lng: number };
  zoom?: number;
  height: number;
  selectedIndex?: number | null;
  onSelectPlace?: (i: number | null) => void;
}) {
  const [unavailable, setUnavailable] = useState(false);
  if (unavailable) {
    return (
      <div
        className="flex w-full items-center justify-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-alt)] px-4 text-center text-sm text-[var(--dim)]"
        style={{ height }}
      >
        Peta interaktif tidak dapat dimuat di perangkat ini. Daftar halte dan
        rute di halaman ini tetap lengkap.
      </div>
    );
  }
  return (
    <MapViewer
      places={places}
      center={center}
      zoom={zoom}
      selectedIndex={selectedIndex ?? null}
      onSelectPlace={onSelectPlace}
      onUnavailable={() => setUnavailable(true)}
      className="w-full overflow-hidden rounded-[var(--radius)] border border-[var(--border)]"
      style={{ height }}
    />
  );
}

// ---------------------------------------------------------------------------
// Place autocomplete field (GTFS stops + OpenStreetMap via server cache)
// ---------------------------------------------------------------------------

function PlaceField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: Place | null;
  onChange: (p: Place | null) => void;
  placeholder: string;
}) {
  const [text, setText] = useState(value?.name ?? "");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setText(value?.name ?? "");
  }, [value]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const search = useQuery({
    queryKey: ["places", debounced],
    queryFn: () => api.searchPlaces({ query: debounced }),
    enabled: open && debounced.length >= 2,
  });

  return (
    <div ref={boxRef} className="relative">
      <label
        htmlFor={`pf-${label}`}
        className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[var(--dim)]"
      >
        {label}
      </label>
      <div className="relative">
        <MapPin
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dim)]"
          aria-hidden
        />
        <input
          id={`pf-${label}`}
          aria-label={label}
          {...FIELDS.searchPlaces.query}
          value={text}
          placeholder={placeholder}
          onChange={(e) => {
            setText(e.target.value);
            onChange(null);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] py-2.5 pl-9 pr-9 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
        />
        {text && (
          <button
            type="button"
            aria-label={`Hapus isian ${label}`}
            onClick={() => {
              setText("");
              onChange(null);
            }}
            className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[var(--dim)]"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>
      {open && debounced.length >= 2 && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-lg">
          {search.isPending && (
            <p className="px-3 py-3 text-sm text-[var(--dim)]">Mencari…</p>
          )}
          {search.data && search.data.results.length === 0 && (
            <p className="px-3 py-3 text-sm text-[var(--dim)]">
              Tidak ada hasil. Coba nama halte atau tempat lain.
            </p>
          )}
          {(search.data?.results ?? []).map((r, i) => (
            <button
              key={`${r.name}-${r.lat}-${i}`}
              type="button"
              onClick={() => {
                onChange(r);
                setText(r.name);
                setOpen(false);
              }}
              className="flex w-full items-start gap-2 px-3 py-2.5 text-left hover:bg-[var(--surface-alt)]"
            >
              {r.kind === "halte" || r.kind === "stasiun" ? (
                <Bus className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden />
              ) : (
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[var(--dim)]" aria-hidden />
              )}
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-[var(--text)]">
                  {r.name}
                </span>
                <span className="block truncate text-xs text-[var(--dim)]">
                  {r.displayName}
                </span>
              </span>
            </button>
          ))}
          {search.data && !search.data.nominatimOk && (
            <p className="border-t border-[var(--border)] px-3 py-2 text-xs text-[var(--dim)]">
              Pencarian tempat (OpenStreetMap) sedang tidak terjangkau — hasil
              halte tetap ditampilkan.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Journey planner
// ---------------------------------------------------------------------------

const MODE_OPTIONS = [
  { id: "brt", label: "BRT" },
  { id: "nonbrt", label: "Non-BRT" },
  { id: "mikrotrans", label: "Mikrotrans" },
  { id: "royaltrans", label: "Royaltrans" },
] as const;
type ModeId = (typeof MODE_OPTIONS)[number]["id"];

function ItineraryCard({
  it,
  selected,
  onSelect,
}: {
  it: Itinerary;
  selected: boolean;
  onSelect: () => void;
}) {
  const rideLegs = it.legs.filter((l) => l.kind === "ride");
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`w-full rounded-[var(--radius)] border bg-[var(--surface)] p-4 text-left transition ${
        selected
          ? "border-[var(--accent)] ring-1 ring-[var(--accent)]"
          : "border-[var(--border)]"
      }`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-bold uppercase tracking-wide text-[var(--accent)]">
          {it.label}
        </span>
        <span className="mono text-lg font-semibold text-[var(--text)]">
          {it.departTime} → {it.arriveTime}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1.5">
        {rideLegs.length === 0 && (
          <span className="text-sm text-[var(--dim)]">Jalan kaki saja</span>
        )}
        {rideLegs.map((l, i) => (
          <span key={i} className="flex items-center gap-1.5">
            {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-[var(--dim)]" aria-hidden />}
            <span
              className="route-chip rounded-md px-2 py-0.5 text-xs"
              style={{
                backgroundColor: l.color ?? "#0057A8",
                color: "#fff",
              }}
            >
              {l.routeShortName}
            </span>
          </span>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-[var(--dim)]">
        <span className="flex items-center gap-1">
          <Clock className="h-4 w-4" aria-hidden /> {it.durationMin} mnt
        </span>
        <span className="flex items-center gap-1">
          <Wallet className="h-4 w-4" aria-hidden /> {rp(it.fareIdr)}
        </span>
        <span className="flex items-center gap-1">
          <Footprints className="h-4 w-4" aria-hidden /> jalan{" "}
          {it.walkMeters >= 1000
            ? `${(it.walkMeters / 1000).toFixed(1)} km`
            : `${it.walkMeters} m`}
        </span>
        <span>{it.transfers === 0 ? "Tanpa transit" : `${it.transfers}× transit`}</span>
      </div>
    </button>
  );
}

function ItineraryDetail({
  it,
  from,
  to,
  liveVehicles,
  liveStatus,
  onShowLive,
}: {
  it: Itinerary;
  from: Place;
  to: Place;
  liveVehicles: LiveVehicle[];
  liveStatus: LiveState["status"];
  onShowLive: (seed: NonNullable<LiveSeed>) => void;
}) {
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState("");
  const addFav = useMutation({
    mutationFn: async () =>
      await api.addFavorite({
        label: `${from.name} → ${to.name}`,
        fromName: from.name,
        fromLat: from.lat,
        fromLon: from.lon,
        toName: to.name,
        toLat: to.lat,
        toLon: to.lon,
      }),
    onSuccess: () => {
      setSaved(true);
      void queryClient.invalidateQueries({ queryKey: ["favorites"] });
    },
    onError: (e) => setSaveError(e instanceof Error ? e.message : "Gagal menyimpan."),
  });

  const pins = useMemo(() => {
    const pts: { label: string; lat: number; lng: number }[] = [
      { label: from.name, lat: from.lat, lng: from.lon },
    ];
    for (const leg of it.legs) {
      if (leg.kind === "ride") pts.push({ label: leg.toName, lat: 0, lng: 0 });
    }
    pts.push({ label: to.name, lat: to.lat, lng: to.lon });
    // Replace placeholder coords with polyline points at leg boundaries.
    const poly = it.polyline;
    return pts.map((p, i) => {
      if (p.lat !== 0) return p;
      const approx = poly[Math.min(poly.length - 1, Math.max(1, i * 2))];
      return approx ? { label: p.label, lat: approx.lat, lng: approx.lon } : p;
    }).filter((p) => p.lat !== 0);
  }, [it, from, to]);

  const center = useMemo(
    () => ({
      lat: (from.lat + to.lat) / 2,
      lng: (from.lon + to.lon) / 2,
    }),
    [from, to],
  );

  return (
    <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-bold text-[var(--text)]">
          Rincian perjalanan — {it.label}
        </h3>
        <button
          type="button"
          disabled={saved || addFav.isPending}
          onClick={() => addFav.mutate()}
          className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-1.5 text-sm font-medium text-[var(--accent)] disabled:opacity-60"
        >
          {saved ? (
            <CheckCircle2 className="h-4 w-4" aria-hidden />
          ) : (
            <Star className="h-4 w-4" aria-hidden />
          )}
          {saved ? "Tersimpan di Favorit" : "Simpan rute favorit"}
        </button>
      </div>
      {saveError && <p className="mt-1 text-sm text-red-600">{saveError}</p>}

      <div className="mt-3">
        <MapBlock places={pins} center={center} zoom={12} height={260} />
        <p className="mt-1.5 text-xs text-[var(--dim)]">
          Pin menunjukkan titik naik, titik transit, dan tujuan. Garis jalan
          persis mengikuti jaringan jalan tidak ditampilkan.
        </p>
      </div>

      {(() => {
        const firstRide = it.legs.find((l) => l.kind === "ride");
        if (!firstRide?.routeShortName) return null;
        const code = firstRide.routeShortName;
        const onRoute = liveVehicles
          .filter((v) => v.routeCode === code)
          .map((v) => ({
            v,
            d: haversineM(from.lat, from.lon, v.lat, v.lon),
          }))
          .sort((a, b) => a.d - b.d)
          .slice(0, 3);
        return (
          <div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-alt)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="flex items-center gap-1.5 text-sm font-bold text-[var(--text)]">
                <Radio className="h-4 w-4 text-[var(--accent)]" aria-hidden />
                Kendaraan live di rute {code}
              </h4>
              <button
                type="button"
                onClick={() =>
                  onShowLive({
                    routeCode: code,
                    stopName: firstRide.fromName,
                    lat: from.lat,
                    lon: from.lon,
                    nonce: Date.now(),
                  })
                }
                className="rounded-full border border-[var(--accent)] px-3 py-1.5 text-sm font-semibold text-[var(--accent)]"
              >
                Buka di Peta Live
              </button>
            </div>
            {liveStatus !== "connected" ? (
              <p className="mt-1.5 text-sm text-[var(--dim)]">
                Posisi kendaraan sungguhan untuk rute ini tampil di Peta Live
                (feed MQTT TransJakarta). Ketuk tombol di atas untuk
                menghubungkan dan melihat bus yang sedang melayani rute ini —
                JAKTRANS tidak menampilkan posisi kendaraan tebakan di sini.
              </p>
            ) : onRoute.length === 0 ? (
              <p className="mt-1.5 text-sm text-[var(--dim)]">
                Saat ini tidak ada kendaraan rute {code} yang terdeteksi di
                feed live. Jadwal statis GTFS di atas tetap menjadi acuan.
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {onRoute.map(({ v, d }) => (
                  <li key={v.id} className="text-sm text-[var(--text)]">
                    <span className="font-semibold">{v.id}</span>
                    {v.headsign ? ` → ${v.headsign}` : ""}{" "}
                    <span className="text-[var(--dim)]">
                      ·{" "}
                      {d >= 1000
                        ? `${(d / 1000).toFixed(1)} km`
                        : `${Math.round(d)} m`}{" "}
                      dari titik keberangkatan
                      {v.nextStopName ? ` · halte berikutnya ${v.nextStopName}` : ""}
                      {v.nextStopEta ? ` · ETA ${v.nextStopEta}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-1.5 text-xs text-[var(--dim)]">
              Posisi dan ETA di atas adalah data real-time dari feed MQTT
              TransJakarta — terpisah dari estimasi jadwal statis GTFS untuk
              perjalanan ini.
            </p>
          </div>
        );
      })()}

      <ol className="mt-4 space-y-0">
        {it.legs.map((leg, i) => (
          <li key={i} className="relative flex gap-3 pb-5 last:pb-0">
            <div className="flex flex-col items-center">
              <span
                className="z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white"
                style={{
                  backgroundColor:
                    leg.kind === "ride" ? (leg.color ?? "#0057A8") : "#5B7186",
                }}
              >
                {leg.kind === "ride" ? (
                  <Bus className="h-4 w-4" aria-hidden />
                ) : (
                  <Footprints className="h-4 w-4" aria-hidden />
                )}
              </span>
              {i < it.legs.length - 1 && (
                <span className="w-0.5 flex-1 bg-[var(--border)]" aria-hidden />
              )}
            </div>
            <div className="min-w-0 flex-1 pt-0.5">
              {leg.kind === "walk" ? (
                <p className="text-sm text-[var(--text)]">
                  Jalan kaki {Math.round(leg.distanceM)} m dari{" "}
                  <strong>{leg.fromName}</strong> ke <strong>{leg.toName}</strong>{" "}
                  <span className="text-[var(--dim)]">(±{leg.durationMin} mnt)</span>
                </p>
              ) : (
                <>
                  <p className="text-sm text-[var(--text)]">
                    Naik{" "}
                    <span
                      className="route-chip rounded px-1.5 py-0.5 text-xs text-white"
                      style={{ backgroundColor: leg.color ?? "#0057A8" }}
                    >
                      {leg.routeShortName}
                    </span>{" "}
                    <strong>{leg.routeLongName}</strong>
                  </p>
                  <p className="mt-0.5 text-sm text-[var(--dim)]">
                    {leg.fromName} → {leg.toName} · {leg.stopsCount} halte · ±
                    {leg.durationMin} mnt
                    {leg.headwayMin
                      ? ` · bus tiap ±${leg.headwayMin} mnt (headway GTFS)`
                      : ""}
                  </p>
                  {leg.stopNames.length > 2 && (
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
                      Melewati: {leg.stopNames.slice(1, -1).join(" · ")}
                    </p>
                  )}
                </>
              )}
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-3 border-t border-[var(--border)] pt-3 text-xs leading-relaxed text-[var(--dim)]">
        Estimasi sistem: waktu naik kendaraan dari pola stop_times GTFS, waktu
        tunggu = setengah headway, jalan kaki ±4,9 km/jam. Tarif menurut
        fare_attributes GTFS (satu tap untuk jaringan berbayar TransJakarta;
        Mikrotrans gratis; Royaltrans per naik). Bukan data real-time.
      </p>
    </div>
  );
}

function PlannerView({
  seed,
  networkReady,
  liveVehicles,
  liveStatus,
  onShowLive,
}: {
  seed: { from: Place; to: Place; nonce: number } | null;
  networkReady: boolean;
  liveVehicles: LiveVehicle[];
  liveStatus: LiveState["status"];
  onShowLive: (seed: NonNullable<LiveSeed>) => void;
}) {
  const [from, setFrom] = useState<Place | null>(null);
  const [to, setTo] = useState<Place | null>(null);
  const [timeMode, setTimeMode] = useState<"depart" | "arrive">("depart");
  const [time, setTime] = useState(nowWIB());
  const [modes, setModes] = useState<ModeId[]>(["brt", "nonbrt", "mikrotrans"]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formError, setFormError] = useState("");

  useEffect(() => {
    if (seed) {
      setFrom(seed.from);
      setTo(seed.to);
      setSelectedId(null);
    }
  }, [seed]);

  const plan = useMutation({
    mutationFn: async () => {
      if (!from || !to) throw new Error("Pilih titik keberangkatan dan tujuan dulu.");
      return await api.planJourney({
        fromName: from.name,
        fromLat: from.lat,
        fromLon: from.lon,
        toName: to.name,
        toLat: to.lat,
        toLon: to.lon,
        timeMode,
        timeHHmm: time,
        modes,
      });
    },
    onSuccess: (data) => {
      setSelectedId(data.itineraries[0]?.id ?? null);
    },
    onError: (e) => setFormError(e instanceof Error ? e.message : "Pencarian gagal."),
  });

  const submit = () => {
    setFormError("");
    if (!from) return setFormError("Pilih lokasi keberangkatan dari daftar saran.");
    if (!to) return setFormError("Pilih lokasi tujuan dari daftar saran.");
    if (modes.length === 0) return setFormError("Aktifkan minimal satu moda.");
    plan.mutate();
  };

  const useMyLocation = (which: "from" | "to") => {
    if (!("geolocation" in navigator)) {
      setFormError("Perangkat ini tidak menyediakan lokasi.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p: Place = {
          name: "Lokasi saya",
          displayName: "Posisi GPS perangkat",
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          kind: "lokasi",
        };
        if (which === "from") setFrom(p);
        else setTo(p);
      },
      () => setFormError("Izin lokasi ditolak. Pilih titik dari daftar saran saja."),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const selected = plan.data?.itineraries.find((i) => i.id === selectedId) ?? null;

  return (
    <section aria-label="Perencana perjalanan">
      <h2 className="text-2xl font-extrabold tracking-tight text-[var(--text)]">
        Mau ke mana hari ini?
      </h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Rute multimoda TransJakarta — BRT, non-BRT, Mikrotrans, Royaltrans —
        dihitung dari GTFS resmi. Moda rel tampil di peta dan Info, belum bisa
        dirutekan (lihat alasannya di Info Transportasi).
      </p>

      {!networkReady && (
        <div className="mt-4 flex gap-2 rounded-[var(--radius)] border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            Data jaringan belum diimpor. Buka <strong>Info Transportasi</strong>{" "}
            lalu jalankan impor GTFS resmi TransJakarta agar pencarian rute
            aktif.
          </span>
        </div>
      )}

      <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
          <div>
            <PlaceField
              label="Dari"
              value={from}
              onChange={setFrom}
              placeholder="Halte, stasiun, atau tempat…"
            />
            <button
              type="button"
              onClick={() => useMyLocation("from")}
              className="mt-1.5 flex items-center gap-1 text-xs font-medium text-[var(--accent)]"
            >
              <LocateFixed className="h-3.5 w-3.5" aria-hidden /> Gunakan lokasi saya
            </button>
          </div>
          <button
            type="button"
            aria-label="Tukar keberangkatan dan tujuan"
            onClick={() => {
              setFrom(to);
              setTo(from);
            }}
            className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] text-[var(--accent)] max-sm:rotate-90"
          >
            <ArrowUpDown className="h-4 w-4" aria-hidden />
          </button>
          <div>
            <PlaceField
              label="Ke"
              value={to}
              onChange={setTo}
              placeholder="Tujuan perjalanan…"
            />
            <button
              type="button"
              onClick={() => useMyLocation("to")}
              className="mt-1.5 flex items-center gap-1 text-xs font-medium text-[var(--accent)]"
            >
              <LocateFixed className="h-3.5 w-3.5" aria-hidden /> Gunakan lokasi saya
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div>
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">
              Waktu
            </span>
            <div className="flex overflow-hidden rounded-full border border-[var(--border)]">
              {(
                [
                  ["depart", "Berangkat"],
                  ["arrive", "Tiba"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={timeMode === id}
                  onClick={() => setTimeMode(id)}
                  className={`px-3 py-2 text-sm font-medium ${
                    timeMode === id
                      ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "text-[var(--dim)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label
              htmlFor="waktu-berangkat"
              className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[var(--dim)]"
            >
              Pukul (WIB)
            </label>
            <input
              id="waktu-berangkat"
              aria-label="Pukul dalam WIB"
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="mono rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)]"
            />
          </div>
          <div className="min-w-0 flex-1">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">
              Moda yang dipakai
            </span>
            <div className="flex flex-wrap gap-1.5">
              {MODE_OPTIONS.map((m) => {
                const active = modes.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setModes((prev) =>
                        active ? prev.filter((x) => x !== m.id) : [...prev, m.id],
                      )
                    }
                    className={`rounded-full border px-3 py-1.5 text-sm font-medium ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                        : "border-[var(--border)] text-[var(--dim)]"
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
              <span className="flex items-center gap-1 rounded-full border border-dashed border-[var(--border)] px-3 py-1.5 text-sm text-[var(--dim)]">
                <Train className="h-3.5 w-3.5" aria-hidden /> MRT · LRT · KRL — rute
                belum tersedia
              </span>
            </div>
          </div>
        </div>

        {formError && (
          <p className="mt-3 text-sm font-medium text-red-600" role="alert">
            {formError}
          </p>
        )}
        <button
          type="button"
          onClick={submit}
          disabled={plan.isPending}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--accent)] py-3 text-base font-bold text-[var(--accent-ink)] disabled:opacity-60"
        >
          <Search className="h-5 w-5" aria-hidden />
          {plan.isPending ? "Menghitung rute…" : "Cari rute"}
        </button>
      </div>

      {plan.isPending && (
        <div className="mt-4 space-y-3" aria-label="Sedang memuat hasil">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-28 rounded-[var(--radius)]" />
          ))}
        </div>
      )}

      {plan.data && (
        <div className="mt-4">
          {plan.data.itineraries.length === 0 ? (
            <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 text-center">
              <Navigation className="mx-auto h-8 w-8 text-[var(--dim)]" aria-hidden />
              <p className="mt-2 text-sm text-[var(--dim)]">{plan.data.note}</p>
            </div>
          ) : (
            <>
              <div className="space-y-3">
                {plan.data.itineraries.map((it) => (
                  <ItineraryCard
                    key={it.id}
                    it={it}
                    selected={it.id === selectedId}
                    onSelect={() => setSelectedId(it.id)}
                  />
                ))}
              </div>
              <p className="mt-2 text-xs text-[var(--dim)]">{plan.data.note}</p>
              {selected && from && to && (
                <ItineraryDetail
                  it={selected}
                  from={from}
                  to={to}
                  liveVehicles={liveVehicles}
                  liveStatus={liveStatus}
                  onShowLive={onShowLive}
                />
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Explore: route catalogue + route detail with map
// ---------------------------------------------------------------------------

function ExploreView() {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dirIdx, setDirIdx] = useState(0);
  const [stopIdx, setStopIdx] = useState<number | null>(null);

  const routes = useQuery({
    queryKey: ["routes", query, kind],
    queryFn: () => api.listRoutes({ query, kind, limit: 80 }),
  });
  const detail = useQuery({
    queryKey: ["route-detail", selectedId],
    queryFn: () => api.getRouteDetail({ routeId: selectedId ?? "" }),
    enabled: !!selectedId,
  });

  const direction = detail.data?.directions[dirIdx] ?? detail.data?.directions[0];
  const pins = useMemo(
    () =>
      (direction?.stops ?? []).map((s) => ({
        label: s.name,
        lat: s.lat,
        lng: s.lon,
      })),
    [direction],
  );

  return (
    <section aria-label="Peta dan katalog rute">
      <h2 className="text-2xl font-extrabold tracking-tight text-[var(--text)]">
        Peta &amp; katalog rute
      </h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Semua rute dan halte di bawah ini berasal dari GTFS resmi TransJakarta.
        Pilih rute untuk melihat urutan halte dan posisinya di peta.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dim)]"
            aria-hidden
          />
          <input
            aria-label="Cari rute"
            {...FIELDS.listRoutes.query}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari nomor atau nama rute — mis. 1, 6H, Blok M…"
            className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] py-2.5 pl-9 pr-3 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
          />
        </div>
        {["", "brt", "nonbrt", "mikrotrans", "royaltrans"].map((k) => (
          <button
            key={k || "all"}
            type="button"
            aria-pressed={kind === k}
            onClick={() => setKind(k)}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium ${
              kind === k
                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                : "border-[var(--border)] text-[var(--dim)]"
            }`}
          >
            {k === "" ? "Semua" : KIND_LABEL[k]}
          </button>
        ))}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[380px_1fr]">
        <div className="max-h-[520px] space-y-2 overflow-auto pr-1">
          {routes.isPending && (
            <>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="skeleton h-16 rounded-[var(--radius)]" />
              ))}
            </>
          )}
          {routes.data && routes.data.routes.length === 0 && (
            <p className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
              Belum ada rute yang cocok. Jika data belum diimpor, jalankan impor
              GTFS dari Info Transportasi.
            </p>
          )}
          {(routes.data?.routes ?? []).map((r: RouteRow) => (
            <button
              key={r.id}
              type="button"
              onClick={() => {
                setSelectedId(r.id);
                setDirIdx(0);
                setStopIdx(null);
              }}
              aria-pressed={selectedId === r.id}
              className={`flex w-full items-center gap-3 rounded-[var(--radius)] border bg-[var(--surface)] p-3 text-left ${
                selectedId === r.id
                  ? "border-[var(--accent)] ring-1 ring-[var(--accent)]"
                  : "border-[var(--border)]"
              }`}
            >
              <span
                className="route-chip shrink-0 rounded-md px-2 py-1 text-sm text-white"
                style={{ backgroundColor: r.color }}
              >
                {r.shortName}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-[var(--text)]">
                  {r.longName}
                </span>
                <span className="block text-xs text-[var(--dim)]">
                  {KIND_LABEL[r.kind] ?? r.kind}
                  {r.headwayMin ? ` · tiap ±${r.headwayMin} mnt` : ""} · {rp(r.fareIdr)}
                </span>
              </span>
            </button>
          ))}
        </div>

        <div>
          {!selectedId && (
            <>
              <MapBlock
                places={[]}
                center={{ lat: -6.2088, lng: 106.8456 }}
                zoom={11}
                height={420}
              />
              <p className="mt-2 text-sm text-[var(--dim)]">
                Peta Jakarta. Pilih rute di daftar untuk menampilkan halte-haltenya
                sebagai pin bernomor urut.
              </p>
            </>
          )}
          {selectedId && detail.isPending && (
            <div className="skeleton h-64 rounded-[var(--radius)]" />
          )}
          {selectedId && detail.data?.route && (
            <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="route-chip rounded-md px-2.5 py-1 text-base text-white"
                  style={{ backgroundColor: detail.data.route.color }}
                >
                  {detail.data.route.shortName}
                </span>
                <h3 className="text-lg font-bold text-[var(--text)]">
                  {detail.data.route.longName}
                </h3>
              </div>
              <p className="mt-1 text-sm text-[var(--dim)]">
                {KIND_LABEL[detail.data.route.kind] ?? detail.data.route.kind} ·
                tarif {rp(detail.data.route.fareIdr)}
                {detail.data.route.headwayMin
                  ? ` · headway ±${detail.data.route.headwayMin} menit (GTFS frequencies)`
                  : " · headway tidak tercantum di GTFS"}
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {detail.data.directions.map((d, i) => (
                  <button
                    key={d.directionId}
                    type="button"
                    aria-pressed={dirIdx === i}
                    onClick={() => {
                      setDirIdx(i);
                      setStopIdx(null);
                    }}
                    className={`rounded-full border px-3 py-1.5 text-sm font-medium ${
                      dirIdx === i
                        ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                        : "border-[var(--border)] text-[var(--dim)]"
                    }`}
                  >
                    Arah {d.headsign || `jurusan ${i + 1}`}
                  </button>
                ))}
              </div>
              <div className="mt-3">
                <MapBlock
                  places={pins}
                  height={340}
                  selectedIndex={stopIdx}
                  onSelectPlace={(i) => setStopIdx(i)}
                />
              </div>
              <ol className="mt-3 max-h-80 space-y-0 overflow-auto">
                {(direction?.stops ?? []).map((s, i) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => setStopIdx(i)}
                      className={`flex w-full items-center gap-3 px-2 py-2 text-left text-sm ${
                        stopIdx === i
                          ? "rounded-md bg-[var(--surface-alt)] font-semibold text-[var(--text)]"
                          : "text-[var(--text)]"
                      }`}
                    >
                      <span className="mono w-7 shrink-0 text-right text-xs text-[var(--dim)]">
                        {i + 1}
                      </span>
                      <span className="flex-1">{s.name}</span>
                      <span className="mono text-xs text-[var(--dim)]">
                        +{s.offsetMin} mnt
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
              <p className="mt-2 text-xs text-[var(--dim)]">
                Waktu +mnt adalah offset dari keberangkatan awal menurut pola
                stop_times GTFS (jadwal statis, bukan posisi real-time). Pin di
                peta terhubung dengan daftar: ketuk salah satu untuk menyorot
                yang lain.
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Live vehicle tracking (MQTT TransJakarta)
// ---------------------------------------------------------------------------

const LIVE_FILTERS = [
  { id: "all", label: "Semua kendaraan" },
  { id: "brt", label: "TransJakarta BRT" },
  { id: "nonbrt", label: "Non-BRT" },
  { id: "mikrotrans", label: "Mikrotrans" },
  { id: "royaltrans", label: "Royaltrans" },
] as const;

const JAKARTA_CENTER = { lat: -6.2088, lon: 106.8456 };
const MAX_MAP_VEHICLES = 250;

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtAgo(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 5) return "baru saja";
  if (s < 60) return `${s} dtk lalu`;
  return `${Math.floor(s / 60)} mnt ${s % 60} dtk lalu`;
}

function fmtClockWIB(ts: number): string {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleTimeString("id-ID");
  }
}

function LiveView({ live, seed }: { live: LiveState; seed: LiveSeed }) {
  const [category, setCategory] = useState<string>("all");
  const [routeFilter, setRouteFilter] = useState<string>("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [userPos, setUserPos] = useState<{ lat: number; lon: number } | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lon: number; zoom: number } | null>(null);
  const [mapUnavailable, setMapUnavailable] = useState(false);
  const [geoError, setGeoError] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(iv);
  }, []);

  useEffect(() => {
    if (seed) {
      setRouteFilter(seed.routeCode);
      setCategory("all");
      setSelectedId(null);
      setFocus({ lat: seed.lat, lon: seed.lon, zoom: 13 });
    }
  }, [seed]);

  const kindMap = useQuery({
    queryKey: ["route-kind-map"],
    queryFn: () => api.getRouteKindMap({}),
  });

  const routeSearch = useQuery({
    queryKey: ["live-route-search", routeFilter],
    queryFn: () => api.listRoutes({ query: routeFilter, kind: "", limit: 20 }),
    enabled: !!routeFilter,
  });
  const routeId =
    routeSearch.data?.routes.find((r) => r.shortName === routeFilter)?.id ?? null;
  const routeDetail = useQuery({
    queryKey: ["route-detail", routeId],
    queryFn: () => api.getRouteDetail({ routeId: routeId ?? "" }),
    enabled: !!routeId,
  });
  const direction = useMemo(() => {
    const dirs = routeDetail.data?.directions ?? [];
    if (dirs.length === 0) return null;
    if (seed && routeFilter === seed.routeCode) {
      const want = seed.stopName.toLowerCase();
      const hit = dirs.find((d) =>
        d.stops.some((s) => s.name.toLowerCase().includes(want) || want.includes(s.name.toLowerCase())),
      );
      if (hit) return hit;
    }
    return dirs[0] ?? null;
  }, [routeDetail.data, seed, routeFilter]);

  const overlays = useMemo(() => {
    if (!direction || direction.stops.length < 2) return undefined;
    const color = routeDetail.data?.route?.color ?? "#0057A8";
    return [
      {
        id: "live-route-line",
        data: {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "LineString",
                coordinates: direction.stops.map((s) => [s.lon, s.lat]),
              },
            },
          ],
        },
        layers: [
          {
            id: "live-route-line-l",
            type: "line",
            source: "live-route-line",
            paint: { "line-color": color, "line-width": 3, "line-opacity": 0.85 },
          },
        ],
      },
      {
        id: "live-route-stops",
        data: {
          type: "FeatureCollection",
          features: direction.stops.map((s) => ({
            type: "Feature",
            properties: { name: s.name },
            geometry: { type: "Point", coordinates: [s.lon, s.lat] },
          })),
        },
        layers: [
          {
            id: "live-route-stops-l",
            type: "circle",
            source: "live-route-stops",
            paint: {
              "circle-radius": 4,
              "circle-color": "#ffffff",
              "circle-stroke-color": color,
              "circle-stroke-width": 2,
            },
          },
        ],
      },
    ];
  }, [direction, routeDetail.data]);

  const vehicles = live.vehicles;
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const v of vehicles) m.set(v.category, (m.get(v.category) ?? 0) + 1);
    return m;
  }, [vehicles]);
  const staleCount = useMemo(
    () => vehicles.filter((v) => now - v.updatedAt > STALE_MS).length,
    [vehicles, now],
  );

  const filtered = useMemo(
    () =>
      vehicles.filter(
        (v) =>
          (category === "all" || v.category === category) &&
          (!routeFilter || v.routeCode === routeFilter),
      ),
    [vehicles, category, routeFilter],
  );

  const focusPoint = userPos ?? focus ?? JAKARTA_CENTER;
  const displayed = useMemo(
    () =>
      [...filtered]
        .map((v) => ({ v, d: haversineM(focusPoint.lat, focusPoint.lon, v.lat, v.lon) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, MAX_MAP_VEHICLES)
        .map((x) => x.v),
    [filtered, focusPoint],
  );

  const selected = selectedId
    ? (vehicles.find((v) => v.id === selectedId) ?? null)
    : null;

  const places = useMemo(() => {
    const arr = displayed.map((v) => ({ label: v.id, lat: v.lat, lng: v.lon }));
    if (userPos) arr.push({ label: "Lokasi saya", lat: userPos.lat, lng: userPos.lon });
    return arr;
  }, [displayed, userPos]);

  const selectedIndex = selected
    ? displayed.findIndex((v) => v.id === selected.id)
    : null;

  const marker = (
    _place: { label: string; lat: number; lng: number },
    index: number,
    sel: boolean,
  ): string => {
    if (userPos && index === displayed.length) {
      return `<div style="width:16px;height:16px;border-radius:50%;background:#2563eb;border:3px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.45)" title="Lokasi saya"></div>`;
    }
    const v = displayed[index];
    if (!v) return "";
    const stale = now - v.updatedAt > STALE_MS;
    const bg = stale ? "#8a9bab" : v.routeColor;
    const outline = sel ? "outline:3px solid #0b1f33;outline-offset:1px;" : "";
    const arrow =
      v.bearing !== null
        ? `<span style="display:inline-block;transform:rotate(${Math.round(v.bearing)}deg);font-size:8px;line-height:1">▲</span>`
        : "";
    return `<div style="display:flex;align-items:center;gap:2px;background:${bg};color:#fff;font:600 10px/1 'IBM Plex Mono',monospace;padding:4px 5px;border-radius:6px;border:1.5px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);white-space:nowrap;${outline}">${arrow}${escHtml(v.routeCode)}</div>`;
  };

  const locate = () => {
    setGeoError("");
    if (!("geolocation" in navigator)) {
      setGeoError("Perangkat ini tidak menyediakan lokasi.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        setUserPos(p);
        setFocus({ ...p, zoom: 15 });
      },
      () => setGeoError("Izin lokasi ditolak. Peta tetap menampilkan kendaraan di sekitar pusat Jakarta."),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const zoomBy = (delta: number) => {
    setFocus((f) => {
      const base = f ?? { ...JAKARTA_CENTER, zoom: 12 };
      return { ...base, zoom: Math.min(17, Math.max(10, base.zoom + delta)) };
    });
  };

  const approaching = useMemo(() => {
    if (!seed || routeFilter !== seed.routeCode) return [];
    return vehicles
      .filter((v) => v.routeCode === seed.routeCode)
      .map((v) => ({ v, d: haversineM(seed.lat, seed.lon, v.lat, v.lon) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 3);
  }, [seed, routeFilter, vehicles]);

  const nearestList = useMemo(
    () =>
      [...filtered]
        .map((v) => ({ v, d: haversineM(focusPoint.lat, focusPoint.lon, v.lat, v.lon) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 20),
    [filtered, focusPoint],
  );

  const statusPill = {
    connected: { text: "Terhubung", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100" },
    connecting: { text: "Menghubungkan…", cls: "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-100" },
    reconnecting: { text: "Menyambung ulang…", cls: "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-100" },
    unavailable: { text: "Tidak tersedia", cls: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-100" },
    idle: { text: "Belum terhubung", cls: "bg-[var(--surface-alt)] text-[var(--dim)]" },
  }[live.status];

  return (
    <section aria-label="Peta live kendaraan TransJakarta">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-[var(--text)]">
          <span className="relative flex h-3 w-3" aria-hidden>
            <span
              className={`absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-60 ${live.status === "connected" ? "animate-ping motion-reduce:animate-none" : ""}`}
            />
            <span className="relative inline-flex h-3 w-3 rounded-full bg-red-500" />
          </span>
          LIVE TRACKING
        </h2>
        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusPill.cls}`}>
          {statusPill.text}
        </span>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Posisi kendaraan TransJakarta dari feed GPS resmi operator via MQTT
        (broker <span className="mono">mqtt.tj.co.id</span>, topik{" "}
        <span className="mono">/mobile_armada/#</span>) — data real-time,
        terpisah dari jadwal statis GTFS.
      </p>

      <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-2.5">
          <dd className="mono text-xl font-bold text-[var(--text)]">
            {vehicles.length.toLocaleString("id-ID")}
          </dd>
          <dt className="text-[11px] font-medium text-[var(--dim)]">
            kendaraan terdeteksi{staleCount > 0 ? ` (${staleCount} basi)` : ""}
          </dt>
        </div>
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-2.5">
          <dd className="mono text-xl font-bold text-[var(--text)]">
            {displayed.length.toLocaleString("id-ID")}
          </dd>
          <dt className="text-[11px] font-medium text-[var(--dim)]">
            tampil di peta (terdekat dari fokus)
          </dt>
        </div>
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-2.5">
          <dd className="mono text-xl font-bold text-[var(--text)]">
            {live.lastMessageAt ? fmtClockWIB(live.lastMessageAt) : "—"}
          </dd>
          <dt className="text-[11px] font-medium text-[var(--dim)]">
            pembaruan terakhir (WIB)
            {live.lastMessageAt ? ` · ${fmtAgo(now - live.lastMessageAt)}` : ""}
          </dt>
        </div>
      </dl>

      {live.status === "unavailable" && (
        <div className="mt-3 flex gap-2 rounded-[var(--radius)] border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <div>
            <p>
              <strong>Live tracking sedang tidak tersedia.</strong> Broker MQTT
              TransJakarta tidak terjangkau dari perangkat ini saat ini, jadi
              posisi kendaraan tidak ditampilkan — JAKTRANS tidak menampilkan
              posisi kendaraan palsu. Koneksi otomatis terus dicoba ulang.
            </p>
            <button
              type="button"
              onClick={live.retry}
              className="mt-2 flex items-center gap-1.5 rounded-full border border-current px-3 py-1.5 text-sm font-semibold"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Coba sambungkan lagi
            </button>
          </div>
        </div>
      )}
      {(live.status === "connecting" || live.status === "idle") && (
        <p className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 text-sm text-[var(--dim)]">
          Menghubungkan ke broker MQTT TransJakarta… posisi kendaraan pertama
          biasanya tiba dalam beberapa detik (broker mengirim ulang posisi
          terakhir setiap kendaraan saat langganan dimulai).
        </p>
      )}
      {live.status === "connected" && vehicles.length === 0 && (
        <p className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 text-sm text-[var(--dim)]">
          Terhubung — menunggu data kendaraan pertama dari feed…
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter kategori kendaraan">
        {LIVE_FILTERS.map((f) => {
          const count = f.id === "all" ? vehicles.length : (counts.get(f.id) ?? 0);
          const disabled = f.id !== "all" && count === 0;
          const active = category === f.id;
          return (
            <button
              key={f.id}
              type="button"
              aria-pressed={active}
              disabled={disabled}
              title={disabled ? "Belum ada kendaraan kategori ini di feed live" : undefined}
              onClick={() => setCategory(f.id)}
              className={`rounded-full border px-3 py-1.5 text-sm font-medium ${
                active
                  ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border-[var(--border)] text-[var(--dim)]"
              } disabled:cursor-not-allowed disabled:opacity-45`}
            >
              {f.label} · {count.toLocaleString("id-ID")}
            </button>
          );
        })}
        {(counts.get("unknown") ?? 0) > 0 && (
          <button
            type="button"
            aria-pressed={category === "unknown"}
            onClick={() => setCategory("unknown")}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium ${
              category === "unknown"
                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                : "border-[var(--border)] text-[var(--dim)]"
            }`}
          >
            Kategori lain · {(counts.get("unknown") ?? 0).toLocaleString("id-ID")}
          </button>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label htmlFor="live-route-select" className="text-sm font-medium text-[var(--dim)]">
          Rute di peta
        </label>
        <select
          id="live-route-select"
          aria-label="Pilih rute untuk ditampilkan jalurnya di Peta Live"
          value={routeFilter}
          onChange={(e) => {
            setRouteFilter(e.target.value);
            setSelectedId(null);
          }}
          className="min-w-0 flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] sm:max-w-xs"
        >
          <option value="">Semua rute (tanpa garis jalur)</option>
          {(kindMap.data?.routes ?? [])
            .slice()
            .sort((a, b) => a.code.localeCompare(b.code, "id", { numeric: true }))
            .map((r) => (
              <option key={r.code} value={r.code}>
                {r.code} — {r.longName}
              </option>
            ))}
        </select>
        {routeFilter && (
          <button
            type="button"
            onClick={() => setRouteFilter("")}
            className="flex items-center gap-1 rounded-full border border-[var(--border)] px-3 py-1.5 text-sm font-medium text-[var(--dim)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden /> Hapus filter rute
          </button>
        )}
      </div>
      {routeFilter && routeDetail.data?.route && direction && (
        <p className="mt-1.5 text-xs text-[var(--dim)]">
          Garis jalur {routeDetail.data.route.shortName} arah {direction.headsign}{" "}
          digambar halte-ke-halte dari koordinat GTFS; titik putih adalah
          halte-haltenya. Kendaraan rute lain tetap tampil sebagai marker.
        </p>
      )}

      <div className="relative mt-3">
        {mapUnavailable ? (
          <div
            className="flex w-full items-center justify-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-alt)] px-4 text-center text-sm text-[var(--dim)]"
            style={{ height: 420 }}
          >
            Peta interaktif tidak dapat dimuat di perangkat ini. Daftar
            kendaraan terdekat di bawah peta tetap lengkap dan live.
          </div>
        ) : (
          <MapViewer
            places={places}
            overlays={overlays}
            center={focus ? { lat: focus.lat, lng: focus.lon } : undefined}
            zoom={focus?.zoom}
            marker={marker}
            selectedIndex={selectedIndex}
            onSelectPlace={(i) => {
              if (i === null || i >= displayed.length) {
                setSelectedId(null);
                return;
              }
              setSelectedId(displayed[i]?.id ?? null);
            }}
            onUnavailable={() => setMapUnavailable(true)}
            className="w-full overflow-hidden rounded-[var(--radius)] border border-[var(--border)]"
            style={{ height: 420 }}
          />
        )}
        <div className="absolute right-3 top-3 flex flex-col gap-1.5">
          <button
            type="button"
            aria-label="Perbesar peta"
            onClick={() => zoomBy(1)}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow"
          >
            <Plus className="h-4 w-4" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Perkecil peta"
            onClick={() => zoomBy(-1)}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow"
          >
            <Minus className="h-4 w-4" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Kembali ke lokasi saya"
            onClick={locate}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--accent)] shadow"
          >
            <LocateFixed className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>
      {geoError && <p className="mt-2 text-sm text-red-600">{geoError}</p>}
      <p className="mt-1.5 text-xs text-[var(--dim)]">
        Marker berkode rute berwarna sesuai warna rute di feed; panah kecil
        menunjukkan arah hadap kendaraan (bearing GPS). Marker abu-abu berarti
        tidak ada pembaruan &gt;2 menit dan akan hilang setelah 4 menit.
        {filtered.length > displayed.length
          ? ` Dari ${filtered.length.toLocaleString("id-ID")} kendaraan sesuai filter, ${displayed.length} terdekat dari titik fokus yang digambar agar peta tetap ringan.`
          : ""}
      </p>

      {seed && routeFilter === seed.routeCode && (
        <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
          <h3 className="font-bold text-[var(--text)]">
            Mendekati halte keberangkatan — {seed.stopName}
          </h3>
          {approaching.length === 0 ? (
            <p className="mt-1 text-sm text-[var(--dim)]">
              Belum ada kendaraan rute {seed.routeCode} yang terdeteksi di feed
              live saat ini.
            </p>
          ) : (
            <ul className="mt-2 space-y-2">
              {approaching.map(({ v, d }) => {
                const feedEta =
                  v.nextStopName &&
                  (seed.stopName.toLowerCase().includes(v.nextStopName.toLowerCase()) ||
                    v.nextStopName.toLowerCase().includes(seed.stopName.toLowerCase()))
                    ? v.nextStopEta
                    : null;
                const estMin = Math.max(1, Math.round(d / 5 / 60));
                return (
                  <li key={v.id} className="text-sm text-[var(--text)]">
                    <span className="font-semibold">{v.id}</span>
                    {v.headsign ? ` → ${v.headsign}` : ""}{" "}
                    <span className="text-[var(--dim)]">
                      · {d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`} dari halte ·{" "}
                      {feedEta
                        ? `ETA ${feedEta}`
                        : `estimasi sistem ±${estMin} mnt dari posisi GPS (bukan ETA feed)`}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {selected ? (
        <div
          className="mt-4 rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--surface)] p-4"
          aria-label={`Detail kendaraan ${selected.id}`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="route-chip rounded-md px-2 py-1 text-sm text-white"
              style={{ backgroundColor: selected.routeColor }}
            >
              {selected.routeCode}
            </span>
            <h3 className="text-lg font-bold text-[var(--text)]">{selected.id}</h3>
            {now - selected.updatedAt > STALE_MS && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900 dark:text-amber-100">
                Data basi — {fmtAgo(now - selected.updatedAt)}
              </span>
            )}
            <button
              type="button"
              aria-label="Tutup panel kendaraan"
              onClick={() => setSelectedId(null)}
              className="ml-auto flex h-8 w-8 items-center justify-center rounded-full text-[var(--dim)]"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
          <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--dim)]">Tujuan perjalanan</dt>
              <dd className="text-right font-medium text-[var(--text)]">
                {selected.headsign || selected.routeLongName || "Tidak tersedia dari feed"}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--dim)]">Kategori</dt>
              <dd className="font-medium text-[var(--text)]">
                {KIND_LABEL[selected.category] ?? "Belum terklasifikasi"}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--dim)]">Posisi terakhir</dt>
              <dd className="mono text-right text-[13px] text-[var(--text)]">
                {selected.lat.toFixed(5)}, {selected.lon.toFixed(5)}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--dim)]">Terakhir diperbarui</dt>
              <dd className="font-medium text-[var(--text)]">
                {fmtClockWIB(selected.updatedAt)} WIB · {fmtAgo(now - selected.updatedAt)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-1 text-[var(--dim)]">
                <Gauge className="h-3.5 w-3.5" aria-hidden /> Kecepatan
              </dt>
              <dd className="font-medium text-[var(--text)]">
                {selected.speedKmh !== null
                  ? `${Math.round(selected.speedKmh)} km/jam (dari feed)`
                  : "Tidak tersedia dari feed"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-1 text-[var(--dim)]">
                <Compass className="h-3.5 w-3.5" aria-hidden /> Arah kendaraan
              </dt>
              <dd className="font-medium text-[var(--text)]">
                {selected.bearing !== null
                  ? `${Math.round(selected.bearing)}° · ${compassLabel(selected.bearing)}`
                  : "Tidak tersedia dari feed"}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--dim)]">Halte berikutnya</dt>
              <dd className="text-right font-medium text-[var(--text)]">
                {selected.nextStopName ?? "Tidak tersedia dari feed"}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--dim)]">Estimasi tiba di halte berikutnya</dt>
              <dd className="text-right font-medium text-[var(--text)]">
                {selected.nextStopEta ?? "Tidak tersedia dari feed"}
              </dd>
            </div>
          </dl>
          <button
            type="button"
            onClick={() => setRouteFilter(selected.routeCode)}
            className="mt-3 rounded-full border border-[var(--accent)] px-3 py-1.5 text-sm font-semibold text-[var(--accent)]"
          >
            Tampilkan jalur rute {selected.routeCode} di peta
          </button>
        </div>
      ) : (
        <p className="mt-4 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-4 text-center text-sm text-[var(--dim)]">
          Ketuk marker kendaraan di peta — atau pilih dari daftar di bawah —
          untuk melihat ID kendaraan, tujuan, arah, dan halte berikutnya.
        </p>
      )}

      <h3 className="mt-5 font-bold text-[var(--text)]">
        Kendaraan terdekat dari titik fokus
      </h3>
      {nearestList.length === 0 ? (
        <p className="mt-2 text-sm text-[var(--dim)]">
          Belum ada kendaraan yang cocok dengan filter saat ini.
        </p>
      ) : (
        <ul className="mt-2 space-y-2">
          {nearestList.map(({ v, d }) => {
            const stale = now - v.updatedAt > STALE_MS;
            return (
              <li key={v.id}>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(v.id);
                    setFocus({ lat: v.lat, lon: v.lon, zoom: 15 });
                  }}
                  aria-pressed={selectedId === v.id}
                  className={`flex w-full items-center gap-3 rounded-[var(--radius)] border bg-[var(--surface)] p-3 text-left ${
                    selectedId === v.id
                      ? "border-[var(--accent)] ring-1 ring-[var(--accent)]"
                      : "border-[var(--border)]"
                  }`}
                >
                  <span
                    className="route-chip shrink-0 rounded-md px-2 py-1 text-xs text-white"
                    style={{ backgroundColor: stale ? "#8a9bab" : v.routeColor }}
                  >
                    {v.routeCode}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-[var(--text)]">
                      {v.id}
                      {v.headsign ? ` → ${v.headsign}` : ""}
                    </span>
                    <span className="block text-xs text-[var(--dim)]">
                      {KIND_LABEL[v.category] ?? "Kendaraan"} ·{" "}
                      {fmtAgo(now - v.updatedAt)}
                      {stale ? " · data basi" : ""}
                      {v.nextStopName ? ` · berikutnya: ${v.nextStopName}` : ""}
                    </span>
                  </span>
                  <span className="mono shrink-0 text-sm text-[var(--accent)]">
                    {d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">
        Sumber posisi: feed MQTT publik TransJakarta (topik /mobile_armada/#),
        diterima langsung oleh perangkatmu lewat WebSocket — tanpa polling.
        Setiap kendaraan diperbarui menurut irama GPS-nya sendiri (umumnya
        belasan detik); kendaraan yang berhenti mengirim &gt;4 menit dihapus
        dari peta. Posisi tidak pernah diinterpolasi atau ditebak.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Nearby stops & stations
// ---------------------------------------------------------------------------

function NearbyView() {
  const [center, setCenter] = useState<Place | null>(null);
  const [radius, setRadius] = useState(1200);
  const [selected, setSelected] = useState<number | null>(null);
  const [geoError, setGeoError] = useState("");

  const nearby = useQuery({
    queryKey: ["nearby", center?.lat, center?.lon, radius],
    queryFn: () =>
      api.nearbyStops({ lat: center?.lat ?? 0, lon: center?.lon ?? 0, radiusM: radius, limit: 30 }),
    enabled: !!center,
  });

  const items = nearby.data?.items ?? [];
  const pins = useMemo(
    () => items.map((i) => ({ label: i.name, lat: i.lat, lng: i.lon })),
    [items],
  );

  const locate = () => {
    setGeoError("");
    if (!("geolocation" in navigator)) {
      setGeoError("Perangkat ini tidak menyediakan lokasi.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        setCenter({
          name: "Lokasi saya",
          displayName: "Posisi GPS perangkat",
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          kind: "lokasi",
        }),
      () => setGeoError("Izin lokasi ditolak. Pilih titik lewat kolom pencarian saja."),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  return (
    <section aria-label="Halte dan stasiun terdekat">
      <h2 className="text-2xl font-extrabold tracking-tight text-[var(--text)]">
        Terdekat dari kamu
      </h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Halte TransJakarta dari GTFS resmi dan stasiun rel yang koordinatnya
        terpetakan dari OpenStreetMap, diurutkan dari jarak sebenarnya.
      </p>

      <div className="mt-4 grid gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <PlaceField
          label="Titik acuan"
          value={center}
          onChange={setCenter}
          placeholder="Cari halte, stasiun, atau tempat…"
        />
        <button
          type="button"
          onClick={locate}
          className="flex items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2.5 font-semibold text-[var(--accent-ink)]"
        >
          <LocateFixed className="h-4 w-4" aria-hidden /> Lokasi saya
        </button>
      </div>
      {geoError && <p className="mt-2 text-sm text-red-600">{geoError}</p>}

      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Radius pencarian">
        {[500, 1200, 2500].map((r) => (
          <button
            key={r}
            type="button"
            aria-pressed={radius === r}
            onClick={() => setRadius(r)}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium ${
              radius === r
                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                : "border-[var(--border)] text-[var(--dim)]"
            }`}
          >
            {r >= 1000 ? `${r / 1000} km` : `${r} m`}
          </button>
        ))}
      </div>

      {!center && (
        <div className="mt-6 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-6 text-center text-sm text-[var(--dim)]">
          Tentukan titik acuan dulu — lewat tombol Lokasi saya atau kolom
          pencarian — untuk melihat halte dan stasiun di sekitarmu.
        </div>
      )}
      {center && nearby.isPending && (
        <div className="mt-4 space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-16 rounded-[var(--radius)]" />
          ))}
        </div>
      )}
      {center && nearby.data && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_380px]">
          <div className="order-2 lg:order-1">
            {items.length === 0 ? (
              <p className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
                Tidak ada halte atau stasiun dalam radius ini. Perbesar radius
                atau geser titik acuan.
              </p>
            ) : (
              <ul className="space-y-2">
                {items.map((item: NearbyItem, i: number) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setSelected(i)}
                      aria-pressed={selected === i}
                      className={`w-full rounded-[var(--radius)] border bg-[var(--surface)] p-3 text-left ${
                        selected === i
                          ? "border-[var(--accent)] ring-1 ring-[var(--accent)]"
                          : "border-[var(--border)]"
                      }`}
                    >
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold text-[var(--text)]">
                          {item.name}
                        </span>
                        <span className="mono shrink-0 text-sm text-[var(--accent)]">
                          {item.distanceM >= 1000
                            ? `${(item.distanceM / 1000).toFixed(1)} km`
                            : `${item.distanceM} m`}
                        </span>
                      </span>
                      <span className="mt-0.5 block text-xs text-[var(--dim)]">
                        {item.kind === "halte" ? "Halte" : "Stasiun"} · {item.operatorName}
                      </span>
                      {item.routes.length > 0 && (
                        <span className="mt-1.5 flex flex-wrap gap-1">
                          {item.routes.map((r) => (
                            <span
                              key={r}
                              className="route-chip rounded bg-[var(--surface-alt)] px-1.5 py-0.5 text-[11px] text-[var(--text)]"
                            >
                              {r}
                            </span>
                          ))}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="order-1 lg:order-2">
            <MapBlock
              places={pins}
              center={{ lat: center.lat, lng: center.lon }}
              zoom={14}
              height={320}
              selectedIndex={selected}
              onSelectPlace={(i) => setSelected(i)}
            />
          </div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Transport information: data status, operators, rail stations, live status
// ---------------------------------------------------------------------------

const RAIL_BROWSER = [
  { id: "mrt", label: "MRT Jakarta" },
  { id: "lrt-jakarta", label: "LRT Jakarta" },
  { id: "lrt-jabodebek", label: "LRT Jabodebek" },
] as const;

function InfoView({
  bootstrap,
  onOpenLive,
}: {
  bootstrap: Bootstrap | undefined;
  onOpenLive: () => void;
}) {
  const queryClient = useQueryClient();
  const [railOp, setRailOp] = useState<string>("mrt");
  const [importMsg, setImportMsg] = useState("");
  const [importErr, setImportErr] = useState("");

  const rail = useQuery({
    queryKey: ["rail", railOp],
    queryFn: () => api.listRailStations({ operatorId: railOp }),
  });

  const doImport = useMutation({
    mutationFn: async () => await api.importGtfs({}),
    onSuccess: (data) => {
      setImportMsg(data.message);
      setImportErr("");
      void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
      void queryClient.invalidateQueries({ queryKey: ["routes"] });
      void queryClient.invalidateQueries({ queryKey: ["rail"] });
    },
    onError: (e) =>
      setImportErr(e instanceof Error ? e.message : "Impor gagal. Coba lagi."),
  });

  const lines = useMemo(() => {
    const map = new Map<string, NonNullable<typeof rail.data>["stations"]>();
    for (const s of rail.data?.stations ?? []) {
      const arr = map.get(s.lineName);
      if (arr) arr.push(s);
      else map.set(s.lineName, [s]);
    }
    return [...map.entries()];
  }, [rail.data]);

  const railPins = useMemo(
    () =>
      (rail.data?.stations ?? [])
        .filter((s) => s.lat !== null && s.lon !== null)
        .map((s) => ({ label: s.name, lat: s.lat ?? 0, lng: s.lon ?? 0 })),
    [rail.data],
  );

  const feedDate = bootstrap?.feedFileDate
    ? new Date(bootstrap.feedFileDate).toLocaleDateString("id-ID", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : null;

  return (
    <section aria-label="Informasi transportasi">
      <h2 className="text-2xl font-extrabold tracking-tight text-[var(--text)]">
        Info transportasi
      </h2>

      <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="flex items-center gap-2 font-bold text-[var(--text)]">
          <RefreshCw className="h-4 w-4 text-[var(--accent)]" aria-hidden /> Status
          data GTFS
        </h3>
        {bootstrap?.imported ? (
          <p className="mt-1 text-sm text-[var(--dim)]">
            Terimpor: <strong className="text-[var(--text)]">{bootstrap.stopsCount.toLocaleString("id-ID")} halte</strong>{" "}
            dan <strong className="text-[var(--text)]">{bootstrap.routesCount} rute</strong>{" "}
            dari feed resmi PT Transportasi Jakarta
            {feedDate ? ` (berkas feed ${feedDate})` : ""}. Stasiun rel
            terpetakan {bootstrap.railResolved} dari {bootstrap.railTotal}.
          </p>
        ) : (
          <p className="mt-1 text-sm text-[var(--dim)]">
            Data jaringan belum diimpor — pencarian rute dan katalog masih
            kosong.
          </p>
        )}
        <button
          type="button"
          disabled={doImport.isPending}
          onClick={() => doImport.mutate()}
          className="mt-3 flex items-center gap-2 rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2.5 font-semibold text-[var(--accent-ink)] disabled:opacity-60"
        >
          <RefreshCw
            className={`h-4 w-4 ${doImport.isPending ? "animate-spin" : ""}`}
            aria-hidden
          />
          {doImport.isPending
            ? "Mengimpor…"
            : bootstrap?.imported
              ? "Perbarui data GTFS"
              : "Impor data GTFS sekarang"}
        </button>
        {importMsg && (
          <p className="mt-2 flex items-center gap-1.5 text-sm text-[var(--good)]">
            <CheckCircle2 className="h-4 w-4" aria-hidden /> {importMsg}
          </p>
        )}
        {importErr && (
          <p className="mt-2 text-sm text-red-600" role="alert">
            {importErr}
          </p>
        )}
      </div>

      <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="font-bold text-[var(--text)]">Informasi langsung (live)</h3>
        <dl className="mt-2 space-y-2 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-[var(--dim)]">Posisi kendaraan TransJakarta</dt>
            <dd className="font-semibold text-[var(--text)]">
              Real-time — feed MQTT operator (tab Peta Live)
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-[var(--dim)]">Estimasi kedatangan</dt>
            <dd className="font-semibold text-[var(--text)]">
              Dari feed MQTT bila operator menyertakannya; selain itu estimasi
              sistem berlabel
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-[var(--dim)]">Posisi real-time MRT / LRT / KRL</dt>
            <dd className="font-semibold text-[var(--text)]">Tidak tersedia</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-[var(--dim)]">Gangguan &amp; keterlambatan</dt>
            <dd className="font-semibold text-[var(--text)]">Tidak tersedia</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-[var(--dim)]">Jadwal &amp; headway</dt>
            <dd className="font-semibold text-[var(--text)]">
              Data statis GTFS (bukan real-time)
            </dd>
          </div>
        </dl>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
          TransJakarta menerbitkan posisi GPS armadanya lewat broker MQTT
          publik (<span className="mono">wss://mqtt.tj.co.id:8084/mqtt</span>,
          topik <span className="mono">/mobile_armada/#</span>) — tab Peta Live
          menampilkannya apa adanya, dengan waktu pembaruan terakhir dan
          penanda data basi. Tidak ada feed GTFS-Realtime publik; gangguan
          operasional tidak diterbitkan operator dalam bentuk feed, dan moda
          rel tidak memiliki feed posisi publik — untuk keduanya, cek kanal
          resmi operator. Angka perjalanan di Journey Planner tetap jadwal
          statis GTFS + estimasi sistem, selalu dilabeli seperti itu.
        </p>
        <button
          type="button"
          onClick={onOpenLive}
          className="mt-3 flex items-center gap-2 rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2.5 font-semibold text-[var(--accent-ink)]"
        >
          <Radio className="h-4 w-4" aria-hidden /> Buka Peta Live
        </button>
      </div>

      <h3 className="mt-6 text-lg font-bold text-[var(--text)]">Operator &amp; tarif</h3>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        {(bootstrap?.operators ?? []).map((op: Operator) => (
          <article
            key={op.id}
            className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="flex items-center gap-2 font-bold text-[var(--text)]">
                <span
                  className="flex h-7 w-7 items-center justify-center rounded-full text-white"
                  style={{ backgroundColor: op.color }}
                >
                  {op.mode === "bus" ? (
                    <Bus className="h-4 w-4" aria-hidden />
                  ) : (
                    <Train className="h-4 w-4" aria-hidden />
                  )}
                </span>
                {op.name}
              </h4>
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                  op.dataStatus === "gtfs"
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100"
                    : "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-100"
                }`}
              >
                {op.dataStatus === "gtfs" ? "Rute GTFS aktif" : "Info saja"}
              </span>
            </div>
            <p className="mt-2 text-sm font-medium text-[var(--text)]">{op.fareSummary}</p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{op.description}</p>
            {op.dataStatus !== "gtfs" && (
              <p className="mt-2 text-xs font-medium text-[var(--warn)]">
                Status: pencarian rute untuk moda ini belum tersedia di
                JAKTRANS karena operator belum menerbitkan GTFS terbuka.
              </p>
            )}
          </article>
        ))}
      </div>

      <h3 className="mt-6 text-lg font-bold text-[var(--text)]">Stasiun rel di peta</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Nama stasiun sesuai daftar terpublikasi operator; koordinat diselesaikan
        dari OpenStreetMap. Stasiun yang tidak terpetakan ditandai dan tidak
        diberi koordinat tebakan.
      </p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {RAIL_BROWSER.map((r) => (
          <button
            key={r.id}
            type="button"
            aria-pressed={railOp === r.id}
            onClick={() => setRailOp(r.id)}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium ${
              railOp === r.id
                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                : "border-[var(--border)] text-[var(--dim)]"
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>
      <div className="mt-3 grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          {rail.isPending && <div className="skeleton h-40 rounded-[var(--radius)]" />}
          {rail.data && rail.data.stations.length === 0 && (
            <p className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
              Daftar stasiun belum tersedia — jalankan impor data di atas
              terlebih dahulu.
            </p>
          )}
          {lines.map(([lineName, sts]) => (
            <div
              key={lineName}
              className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
            >
              <h4 className="font-bold text-[var(--text)]">{lineName}</h4>
              <ol className="mt-2 space-y-1">
                {sts.map((s) => (
                  <li key={s.id} className="flex items-baseline gap-2 text-sm">
                    <span className="mono w-6 shrink-0 text-right text-xs text-[var(--dim)]">
                      {s.seq}
                    </span>
                    <span className="text-[var(--text)]">{s.name}</span>
                    {s.lat === null && (
                      <span className="text-xs text-[var(--warn)]">
                        koordinat belum terpetakan
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
        <MapBlock places={railPins} height={360} />
      </div>

      <h3 className="mt-6 text-lg font-bold text-[var(--text)]">Sumber data</h3>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[var(--dim)]">
        <li>
          GTFS TransJakarta — PT Transportasi Jakarta, CC BY 4.0:{" "}
          <a
            className="text-[var(--accent)] underline"
            href="https://gtfs.transjakarta.co.id/files/file_gtfs.zip"
            target="_blank"
            rel="noopener"
          >
            gtfs.transjakarta.co.id/files/file_gtfs.zip
          </a>{" "}
          · lisensi:{" "}
          <a
            className="text-[var(--accent)] underline"
            href="https://ppid.transjakarta.co.id/informasi/berkala"
            target="_blank"
            rel="noopener"
          >
            PPID TransJakarta
          </a>{" "}
          · arsip feed:{" "}
          <a
            className="text-[var(--accent)] underline"
            href="https://www.transit.land/data/feeds/f-transjakarta~id"
            target="_blank"
            rel="noopener"
          >
            Transitland
          </a>
        </li>
        <li>
          Posisi kendaraan real-time: broker MQTT publik PT Transportasi
          Jakarta (<span className="mono">wss://mqtt.tj.co.id:8084/mqtt</span>,
          topik <span className="mono">/mobile_armada/#</span>, akses anonim);
          skema payload terverifikasi dari tangkapan independen:{" "}
          <a
            className="text-[var(--accent)] underline"
            href="https://git.rasyidanaf.com/0xrsydn/research/src/branch/main/transjakarta-live-data/analysis.md"
            target="_blank"
            rel="noopener"
          >
            analisis feed live TransJakarta
          </a>
          .
        </li>
        <li>
          Pencarian tempat &amp; koordinat stasiun rel: OpenStreetMap /
          Nominatim (© kontributor OpenStreetMap, ODbL).
        </li>
        <li>
          Tarif rel terpublikasi:{" "}
          <a
            className="text-[var(--accent)] underline"
            href="https://halte.id/panduan/tarif-dan-pembayaran/"
            target="_blank"
            rel="noopener"
          >
            halte.id — Tarif &amp; Cara Bayar 2026
          </a>{" "}
          dan{" "}
          <a
            className="text-[var(--accent)] underline"
            href="https://www.isonai.com/alat/tarif-krl-mrt-lrt/"
            target="_blank"
            rel="noopener"
          >
            isonai.com — Cek Tarif KRL, MRT, LRT
          </a>
          ; daftar stasiun LRT Jakarta:{" "}
          <a
            className="text-[var(--accent)] underline"
            href="https://smartcity.jakarta.go.id/id/blog/09-2026-lrt-jakarta-kelapa-gading-manggarai-resmi-beroperasi-tarif-mulai-rp8"
            target="_blank"
            rel="noopener"
          >
            Jakarta Smart City
          </a>
          .
        </li>
        <li>
          Tarif integrasi JakLingko (TransJakarta + MRT + LRT Jakarta, maks.
          Rp10.000 dalam 180 menit) berlaku di gerbang operator; hitungan
          JAKTRANS mengikuti tarif per moda dari GTFS.
        </li>
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Favorites + history
// ---------------------------------------------------------------------------

function FavoritesView({
  onPick,
}: {
  onPick: (f: Favorite) => void;
}) {
  const queryClient = useQueryClient();
  const favorites = useQuery({
    queryKey: ["favorites"],
    queryFn: () => api.listFavorites({}),
  });
  const history = useQuery({
    queryKey: ["history"],
    queryFn: () => api.listHistory({ limit: 20 }),
  });
  const del = useMutation({
    mutationFn: async (id: number) => await api.deleteFavorite({ id }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["favorites"] }),
  });
  const clear = useMutation({
    mutationFn: async () => await api.clearHistory({}),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["history"] }),
  });

  return (
    <section aria-label="Rute favorit dan riwayat">
      <h2 className="text-2xl font-extrabold tracking-tight text-[var(--text)]">
        Favorit &amp; riwayat
      </h2>

      <h3 className="mt-5 flex items-center gap-2 font-bold text-[var(--text)]">
        <Star className="h-4 w-4 text-[var(--accent)]" aria-hidden /> Rute favorit
      </h3>
      {favorites.isPending && (
        <div className="mt-3 space-y-2">
          {[0, 1].map((i) => (
            <div key={i} className="skeleton h-16 rounded-[var(--radius)]" />
          ))}
        </div>
      )}
      {favorites.data && favorites.data.favorites.length === 0 && (
        <p className="mt-3 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-5 text-center text-sm text-[var(--dim)]">
          Belum ada rute favorit. Cari rute di halaman Rute, buka rinciannya,
          lalu ketuk “Simpan rute favorit”.
        </p>
      )}
      <ul className="mt-3 space-y-2">
        {(favorites.data?.favorites ?? []).map((f) => (
          <li
            key={f.id}
            className="flex items-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3"
          >
            <button
              type="button"
              onClick={() => onPick(f)}
              className="min-w-0 flex-1 text-left"
            >
              <span className="block truncate font-semibold text-[var(--text)]">
                {f.label}
              </span>
              <span className="block text-xs text-[var(--dim)]">
                Ketuk untuk mencari ulang rute ini
              </span>
            </button>
            <button
              type="button"
              aria-label={`Hapus favorit ${f.label}`}
              onClick={() => del.mutate(f.id)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--dim)] hover:text-red-600"
            >
              <Trash2 className="h-4 w-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-6 flex items-center justify-between">
        <h3 className="flex items-center gap-2 font-bold text-[var(--text)]">
          <History className="h-4 w-4 text-[var(--accent)]" aria-hidden /> Riwayat
          pencarian
        </h3>
        {(history.data?.history.length ?? 0) > 0 && (
          <button
            type="button"
            onClick={() => clear.mutate()}
            className="text-sm font-medium text-[var(--accent)]"
          >
            Hapus semua
          </button>
        )}
      </div>
      {history.data && history.data.history.length === 0 && (
        <p className="mt-3 text-sm text-[var(--dim)]">
          Belum ada pencarian. Riwayat muncul di sini setelah kamu mencari rute.
        </p>
      )}
      <ul className="mt-3 space-y-2">
        {(history.data?.history ?? []).map((h) => (
          <li
            key={h.id}
            className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm"
          >
            <span className="font-medium text-[var(--text)]">{h.fromName}</span>
            <span className="text-[var(--dim)]"> → </span>
            <span className="font-medium text-[var(--text)]">{h.toName}</span>
            <span className="block text-xs text-[var(--dim)]">
              {new Date(h.createdAt).toLocaleString("id-ID", {
                timeZone: "Asia/Jakarta",
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}{" "}
              WIB
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// About
// ---------------------------------------------------------------------------

function AboutView() {
  return (
    <section aria-label="Tentang JAKTRANS" className="max-w-3xl">
      <h2 className="text-2xl font-extrabold tracking-tight text-[var(--text)]">
        Tentang JAKTRANS
      </h2>
      <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-[var(--text)]">
        <p>
          JAKTRANS adalah satu pintu pencarian perjalanan transportasi umum
          Jakarta dan sekitarnya: TransJakarta (BRT dan non-BRT), Mikrotrans /
          JakLingko, MRT Jakarta, LRT Jakarta, LRT Jabodebek, dan KRL Commuter
          Line.
        </p>
        <p>
          <strong>Yang benar-benar dihitung dari data:</strong> pencarian rute
          berjalan di atas GTFS resmi PT Transportasi Jakarta (lisensi CC BY
          4.0) yang diimpor ke basis data aplikasi — 8.000+ halte dan 240-an
          rute beserta urutan halte, pola waktu tempuh (stop_times), headway
          (frequencies), dan tarif (fare_attributes). Perpindahan antarmoda
          hanya terjadi di halte yang sama atau halte tetangga dalam jarak
          jalan kaki nyata dari koordinat GTFS.
        </p>
        <p>
          <strong>Yang belum tersedia, dan ditampilkan apa adanya:</strong>{" "}
          MRT, LRT, dan KRL belum menerbitkan GTFS terbuka, jadi JAKTRANS tidak
          mengarang rute atau jadwal untuk moda itu — ketiganya tampil sebagai
          informasi tarif terpublikasi dan peta stasiun (nama dari daftar resmi
          operator, koordinat dari OpenStreetMap).
        </p>
        <p>
          <strong>Yang real-time, dan batasnya:</strong> posisi bus TransJakarta
          di tab Peta Live berasal dari feed GPS operator sendiri lewat broker
          MQTT publiknya — setiap marker adalah pesan GPS sungguhan dengan
          waktu pembaruannya; kendaraan yang berhenti mengirim ditandai basi
          lalu dihapus, dan bila broker tidak terjangkau tab itu menyatakan
          live tracking tidak tersedia alih-alih menampilkan posisi tebakan.
          Gangguan operasional dan posisi real-time moda rel tetap tidak
          tersedia karena operator tidak menerbitkannya sebagai feed publik.
        </p>
        <p>
          <strong>Cara estimasi bekerja:</strong> waktu naik kendaraan diambil
          dari pola stop_times perjalanan templat GTFS; waktu tunggu dihitung
          setengah headway; jalan kaki ±4,9 km/jam dari koordinat sebenarnya.
          Hasil selalu menyediakan tiga sudut pandang: tercepat, termurah, dan
          transit paling sedikit. Tarif integrasi JakLingko di gerbang operator
          bisa lebih murah dari penjumlahan per moda — cek kartu JakLingko-mu.
        </p>
        <p>
          <strong>Catatan implementasi:</strong> brief awal menyebut Next.js,
          PostgreSQL/PostGIS, MapLibre, dan OpenTripPlanner. Di platform ini
          JAKTRANS berjalan dengan React + server actions + SQLite, peta
          interaktif Meta Maps berbasis data OpenStreetMap, dan mesin rute graf
          sendiri di atas jaringan GTFS — fungsi yang sama, tumpukan teknologi
          yang tersedia di sini. Pencarian lokasi memakai Nominatim
          (OpenStreetMap) dengan cache di server.
        </p>
        <p className="text-sm text-[var(--dim)]">
          Atribusi: © PT Transportasi Jakarta (GTFS, CC BY 4.0) · © kontributor
          OpenStreetMap (ODbL) · Tarif rel dirujuk dari halte.id dan isonai.com
          (tautan lengkap di Info Transportasi). Selalu periksa kanal resmi
          operator sebelum berangkat — rute dan tarif dapat berubah.
        </p>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// App shell: sidebar (desktop) + bottom navigation (mobile)
// ---------------------------------------------------------------------------

const NAV: { id: View; label: string; icon: typeof RouteIcon }[] = [
  { id: "rute", label: "Rute", icon: RouteIcon },
  { id: "peta", label: "Peta Rute", icon: MapIcon },
  { id: "live", label: "Peta Live", icon: Radio },
  { id: "terdekat", label: "Terdekat", icon: LocateFixed },
  { id: "info", label: "Info", icon: Info },
  { id: "favorit", label: "Favorit", icon: Star },
  { id: "tentang", label: "Tentang", icon: Bus },
];

export function App() {
  const [view, setView] = useState<View>("rute");
  const [seed, setSeed] = useState<{ from: Place; to: Place; nonce: number } | null>(null);
  const [liveSeed, setLiveSeed] = useState<LiveSeed>(null);

  const bootstrap = useQuery({
    queryKey: ["bootstrap"],
    queryFn: () => api.getBootstrap({}),
  });

  const live = useLiveVehicles();
  const { start: startLive, setKindMap: setLiveKindMap } = live;
  const kindMapQuery = useQuery({
    queryKey: ["route-kind-map"],
    queryFn: () => api.getRouteKindMap({}),
  });
  useEffect(() => {
    if (kindMapQuery.data) setLiveKindMap(kindMapQuery.data.routes);
  }, [kindMapQuery.data, setLiveKindMap]);

  useEffect(() => {
    if (view === "live") startLive();
  }, [view, startLive]);

  const showLive = (s: NonNullable<LiveSeed>) => {
    startLive();
    setLiveSeed(s);
    setView("live");
  };

  const pickFavorite = (f: Favorite) => {
    setSeed({
      from: {
        name: f.fromName,
        displayName: f.fromName,
        lat: f.fromLat,
        lon: f.fromLon,
        kind: "favorit",
      },
      to: {
        name: f.toName,
        displayName: f.toName,
        lat: f.toLat,
        lon: f.toLon,
        kind: "favorit",
      },
      nonce: Date.now(),
    });
    setView("rute");
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)] lg:flex">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] p-4 lg:flex">
        <nav aria-label="Navigasi utama" className="space-y-1">
          {NAV.map((n) => {
            const Icon = n.icon;
            const active = view === n.id;
            return (
              <button
                key={n.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => setView(n.id)}
                className={`flex w-full items-center gap-3 rounded-[var(--radius)] px-3 py-2.5 text-left text-[15px] font-semibold ${
                  active
                    ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "text-[var(--text)] hover:bg-[var(--surface-alt)]"
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden /> {n.label}
              </button>
            );
          })}
        </nav>
        <div className="mt-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-alt)] p-3 text-xs leading-relaxed text-[var(--dim)]">
          {bootstrap.data?.imported ? (
            <>
              <span className="font-semibold text-[var(--text)]">Data GTFS aktif</span>
              <br />
              {bootstrap.data.stopsCount.toLocaleString("id-ID")} halte ·{" "}
              {bootstrap.data.routesCount} rute · stasiun rel{" "}
              {bootstrap.data.railResolved}/{bootstrap.data.railTotal}
            </>
          ) : (
            <>
              <span className="font-semibold text-[var(--text)]">Data belum diimpor</span>
              <br />
              Jalankan impor GTFS dari halaman Info.
            </>
          )}
        </div>
      </aside>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-28 pt-5 lg:px-8 lg:pb-12">
        {view === "rute" && (
          <PlannerView
            seed={seed}
            networkReady={!!bootstrap.data?.imported}
            liveVehicles={live.vehicles}
            liveStatus={live.status}
            onShowLive={showLive}
          />
        )}
        {view === "peta" && <ExploreView />}
        {view === "live" && <LiveView live={live} seed={liveSeed} />}
        {view === "terdekat" && <NearbyView />}
        {view === "info" && (
          <InfoView bootstrap={bootstrap.data} onOpenLive={() => setView("live")} />
        )}
        {view === "favorit" && <FavoritesView onPick={pickFavorite} />}
        {view === "tentang" && <AboutView />}
      </main>

      <nav
        aria-label="Navigasi utama"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] bg-[var(--surface)] pb-safe lg:hidden"
      >
        <div className="grid grid-cols-7">
          {NAV.map((n) => {
            const Icon = n.icon;
            const active = view === n.id;
            return (
              <button
                key={n.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => setView(n.id)}
                className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold ${
                  active ? "text-[var(--accent)]" : "text-[var(--dim)]"
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden />
                {n.label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
