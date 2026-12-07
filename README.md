# JAKTRANS — Jakarta Public Transportation

Platform pencarian rute transportasi umum terintegrasi di Jakarta dan sekitarnya: satu pintu untuk menemukan perjalanan multimoda dengan TransJakarta (BRT dan non-BRT), MRT Jakarta, LRT Jakarta, LRT Jabodebek, KRL Commuter Line, dan Mikrotrans/JakLingko.

## Teknologi yang dipakai

| Lapisan | Teknologi |
|---|---|
| **Frontend** | React + TypeScript |
| **Backend** | Bun + TypeScript — server actions di `server/src/actions.ts` |
| **Database** | SQLite (server-side, file `app.db`) via **Drizzle ORM** — skema di `server/src/schema.ts`, migrasi di `drizzle/` |
| **Peta** | MapViewer bawaan platform (SDK) dengan fallback daftar |
| **Routing** | Mesin graf di atas data GTFS (bukan server OpenTripPlanner terpisah) |
| **Live tracking** | mqtt.js ke broker resmi TransJakarta (langsung dari browser) |

### Adaptasi dari spesifikasi awal

Spesifikasi produk awal menargetkan Next.js + PostgreSQL/PostGIS + MapLibre + OpenTripPlanner + Nominatim. Implementasi ini memakai stack platform yang setara (React + server actions + SQLite/Drizzle, MapViewer SDK, mesin routing graf internal). Semua adaptasi juga dijelaskan terbuka di halaman Tentang/Info aplikasi.

## Fitur utama

- **Journey Planner:** lokasi keberangkatan dan tujuan (autocomplete halte), pilihan waktu berangkat/tiba, pilihan moda, tiga rekomendasi rute — tercepat, termurah, transit paling sedikit — dengan rincian per leg, halte, headway, tarif, jarak jalan kaki, dan jumlah transit.
- **Live Map (Peta Live):** tab khusus dengan marker kendaraan TransJakarta yang bergerak mengikuti GPS asli dari broker MQTT resmi `wss://mqtt.tj.co.id:8084/mqtt` (topik `/mobile_armada/#`), garis jalur koridor dari GTFS, marker halte/terminal, posisi pengguna, tombol zoom dan kembali ke lokasi. Header LIVE TRACKING menampilkan status koneksi, jumlah kendaraan terdeteksi, dan waktu pembaruan terakhir (WIB). Filter BRT / Non-BRT / Mikrotrans / Royaltrans hanya aktif bila kategori itu benar-benar ada di feed. Klik marker menampilkan detail kendaraan (ID, tujuan, posisi terakhir, kecepatan, ETA halte berikutnya bila feed menyertakannya). Kendaraan basi (>2 menit) ditandai, yang hilang (>4 menit) dihapus; reconnect otomatis. Bila broker tidak terjangkau, aplikasi menampilkan status "live tracking sedang tidak tersedia" — tidak ada posisi kendaraan yang dikarang.
- **Explore Map:** peta interaktif dengan halte TransJakarta, stasiun MRT/LRT/KRL, dan jalur transportasi.
- **Route Details:** estimasi waktu dan biaya total, jarak berjalan kaki, jumlah transit, moda yang digunakan, nama halte/stasiun, urutan perjalanan, dan estimasi kedatangan bila tersedia.
- **Nearby Stations:** halte/stasiun terdekat dari posisi pengguna.
- **Favorite Routes & riwayat pencarian:** simpan rute favorit dan lihat pencarian sebelumnya.
- **Transport Information:** status data per moda dan panel live (real-time dinyatakan tidak tersedia bila memang tidak ada feed-nya).
- **About:** penjelasan stack, sumber data, dan lisensi.

## Kualitas data — tanpa data karangan

- **TransJakarta:** data GTFS resmi PT Transportasi Jakarta (lisensi CC BY 4.0), diimpor otomatis saat pertama dibuka — 8.149 halte, 241 rute, 25.715 baris stop_times. Tarif dari `fare_attributes` GTFS.
- **MRT Jakarta, LRT Jakarta, LRT Jabodebek, KRL:** belum menerbitkan GTFS terbuka, jadi tampil sebagai info tarif yang terpublikasi dan peta stasiun (50 stasiun; yang belum terpetakan ditandai "koordinat belum terpetakan", termasuk daftar stasiun KRL yang belum tersedia).
- **Real-time:** tidak ada feed GTFS-RT publik, jadi informasi real-time dinyatakan tidak tersedia — kecuali live tracking bus TransJakarta lewat MQTT, yang datanya memang GPS asli dari feed resmi.
- Posisi kendaraan tidak pernah diinterpolasi: marker bergerak mengikuti irama GPS asli kendaraan, tanpa mengarang posisi di antaranya.

## Struktur proyek

- `client/` — aplikasi React
  - `src/App.tsx` — halaman dan navigasi (sidebar desktop, bottom navigation mobile)
  - `src/live.ts` — koneksi MQTT + parsing payload GPS live
  - `src/api.ts` — client RPC ke server actions
- `server/src/` — backend
  - `actions.ts` — semua server actions (perencanaan rute, impor GTFS, halte terdekat, favorit, riwayat)
  - `schema.ts` — skema database Drizzle
- `drizzle/` — migrasi database (0001–0002)
- `DATA-PLAN.md` — dokumentasi arsitektur data, termasuk skema broker MQTT (berdasarkan tangkapan independen terverifikasi, Okt 2026)

## Tabel database

`operators`, `routes`, `stops`, `route_stops`, `gtfs_trips`, `gtfs_stop_times`, `gtfs_calendars`, `rail_stations`, `gtfs_meta`, `place_cache`, `user_profiles`, `favorites`, `search_history`.

## Menjalankan

Install dependensi dengan Bun, lalu lihat `scripts` di `package.json` untuk perintah menjalankan dan build. Migrasi database diterapkan lewat Drizzle; GTFS diimpor sekali saat pertama dibuka (aksi `importGtfs`); data pengguna tersimpan di SQLite (`app.db`, tidak ikut di-commit).

## Catatan

`app.db` sengaja tidak ikut di-commit. Tidak ada API key rahasia yang dibutuhkan aplikasi ini; koneksi MQTT TransJakarta bersifat anonim.
