# Pandu: Technical Design Document (TDD)

Versi: 1.2
Lead proyek dan pemilik desain: Fajri. Keputusan akhir desain dan konflik antaranggota ada pada Fajri.
Stack aktual (sesuai `package.json`): Vite 6, React 18, TypeScript strict, Tailwind CSS 3, Dexie (IndexedDB), MapLibre GL, Turf.js, Lucide React, vite-plugin-pwa (deploy ke Vercel sebagai aplikasi SPA + PWA offline-first).

Catatan audit jam ke-0: stack di atas dipertahankan sesuai kode V1 yang sudah berjalan dan `AGENTS-pandu.md` bagian 1 (dilarang mengganti framework, ORM, atau library peta).

Dokumen ini adalah sumber kebenaran untuk penyimpanan lokal, folder, kontrak modul, aturan rute, dan UI. Jika kode berbeda, perbarui dokumen dengan persetujuan tim, lalu ubah kode.

---

## 0. Keputusan Desain Utama

| No | Keputusan | Alasan |
|----|-----------|--------|
| 1 | Mutasi dan penyimpanan lokal lewat Dexie (`src/db/offlineDb.ts`) + sinkronisasi antrean (`syncQueue`) saat online | Offline-first PWA untuk area blank spot, siap deploy langsung ke Vercel |
| 2 | Safe-routing memilih dan menyaring rute yang sudah dikurasi petugas, bukan membangun rute dari jaringan jalan | Selesai dalam 48 jam dan hasilnya bisa diverifikasi |
| 3 | Geometri disimpan sebagai GeoJSON `jsonb`, dihitung dengan Turf.js | Tanpa PostGIS |
| 4 | Client tidak pernah memanggil MAGMA langsung | Kredensial dan kuota dijaga server |
| 5 | Pembaruan lapangan memakai polling 15 detik | Tanpa WebSocket |
| 6 | Tidak ada rute lolos berarti daftar kosong. DILARANG menampilkan rute cadangan yang melintasi bahaya | Keselamatan |
| 7 | Area tanpa data bukan Zona Aman | Zona Aman hanya yang ditetapkan eksplisit |
| 8 | Antarfitur hanya lewat `index.ts` (client) dan `server.ts` (server) | Empat developer bekerja paralel |

### 0.1 Batasan yang Wajib Tampil di UI

1. "Pandu bukan kanal peringatan resmi. Ikuti arahan BPBD, PVMBG, dan petugas setempat."
2. Pada modal Google Maps: "Google Maps menghitung jalannya sendiri dan tidak mengetahui zona bahaya Pandu. Periksa rute sebelum berangkat."
3. Setiap data menampilkan sumber dan waktu pembaruan.

---

## 1. Arsitektur Sistem

```
Browser / PWA (Leaflet, TanStack Query, Service Worker)
   |  HTTPS JSON
   v
Route Handlers -> Zod -> requireUser / requireRole
   |
   v
src/features/<fitur>/server/* -> Prisma -> PostgreSQL
   |
   +-> features/hazard-map/server/magma-client.ts -> MAGMA Open API
```

### 1.1 Pohon Direktori (Vertical Slice)

`[Mervin]`, `[Adi]`, `[Irsyad]`, dan `[Fajri]` adalah developer. `[S]` shared dan wajib sinkronisasi.

```
pandu/
|-- docs/
|   |-- AGENTS-pandu.md                    [S]
|   `-- TDD-pandu.md                       [S]
|-- index.html, vite.config.ts             [S]
|-- tailwind.config.js                     [S]
|-- public/
|   `-- pwa-icon.svg                       [Mervin]
|-- src/
|   |-- App.tsx, main.tsx, index.css       [S]
|   |-- db/
|   |   `-- offlineDb.ts                   [Mervin] (Dexie IndexedDB + syncQueue)
|   |-- components/                        [Fajri / Adi]
|   |-- data/                              [Irsyad]
|   |-- services/                          [Adi / Irsyad]
|   |-- types/                             [S]
|   |-- features/
|   |   `-- auth/                          [Mervin] (sesi lokal, role PUBLIC/SAR, guard)
|   `-- shared/
|       |-- lib/                           [Mervin] (env, http, rate-limit, session, pwa-status)
|       `-- contracts/                     [S] (geo.ts: LatLng, ZoneLevel, ZoneShape, BlockingReport)
`-- tests/                                 [Mervin, Adi, Irsyad, Fajri]
```

Isi setiap fitur:

```
features/<fitur>/
|-- components/
|-- hooks/
|-- server/       (diawali import "server-only")
|-- schemas.ts    (Zod, dipakai client dan server)
|-- index.ts      (ekspor publik client)
`-- server.ts     (ekspor publik server)
```

### 1.2 Kontrak Lintas Fitur (Dibuat sebagai Stub pada Jam 0 sampai 4)

| Ekspor | Pemilik | Pemakai |
|--------|---------|---------|
| `requireUser()`, `requireRole(role)` | Mervin | Semua |
| `MapView({ zones, routes, markers, onPick })` | Adi | Irsyad, Fajri |
| `getActiveZones(now)` | Adi | Irsyad |
| `getBlockingReports(now)` | Fajri | Irsyad |
| `Button`, `Input`, `Modal`, `Panel` | Fajri | Semua |

```ts
// src/shared/contracts/geo.ts
export type LatLng = { lat: number; lng: number };
export type ZoneLevel = "AMAN" | "RAWAN" | "BAHAYA";
export type ZoneShape = { id: string; level: ZoneLevel; geometry: GeoJSON.Polygon };
export type BlockingReport = { id: string; location: LatLng; radiusM: number };
```

GeoJSON memakai urutan `[lng, lat]`. Objek `LatLng` memakai `{ lat, lng }`. Konversi hanya lewat helper di `shared/contracts/geo.ts`.

### 1.3 Variabel Lingkungan

```
DATABASE_URL=
AUTH_SECRET=
AUTH_URL=
MAGMA_BASE_URL=https://vsi.esdm.go.id/data
MAGMA_APP_ID=
MAGMA_APP_SECRET=
MAGMA_TOKEN=
SAR_INVITE_CODE=
CRON_SECRET=
VITE_API_BASE_URL=
VITE_ORS_API_KEY=
VITE_MAGMA_MOCK=1
```

Catatan keamanan: `MAGMA_BASE_URL`, `MAGMA_APP_ID`, `MAGMA_APP_SECRET`, dan `MAGMA_TOKEN` hanya boleh disimpan di environment server (tanpa prefiks `VITE_` atau `NEXT_PUBLIC_`) dan tidak boleh dimasukkan ke Git.

---

## 2. Integrasi MAGMA Indonesia

Kredensial operasional menggunakan base URL `https://vsi.esdm.go.id/data` dengan `MAGMA_APP_ID`, `MAGMA_APP_SECRET`, dan `MAGMA_TOKEN`. Endpoint berikut sudah diverifikasi terhadap respons resmi MAGMA Open API v2 (dengan `Authorization: Bearer <token>`):

| Endpoint (terverifikasi) | Pemakaian | Cache |
|--------------------------|-----------|-------|
| `POST /api/login/stakeholder?app_id=...&secret_key=...` | Token akses `Bearer` dan `expired_at` | Selama token berlaku |
| `GET /api/v2/volcano/var` | Daftar 69 gunung api aktif, koordinat, dan status | 2 menit |
| `GET /api/v2/volcano/list/status` | Ringkasan gunung api per level aktivitas (1-4) | 2 menit |
| `GET /api/v2/volcano/var/{code}` | Detail laporan terakhir, klimatologi, gempa, dan rekomendasi resmi | 15 menit |
| `GET /api/v2/ground-movement/latest` | Tanggapan kejadian gerakan tanah terbaru | 10 menit |
| `GET /api/v2/press-release` | Daftar laporan khusus / siaran pers PVMBG | 15 menit |
| `GET /api/public/geohazard/my-location?lat=...&lng=...` | Kerawanan gunung api dan gerakan tanah di satu titik (dipanggil via `POST /api/magma/my-location` dari client) | Tidak di-cache |
| `GET /api/public/geohazard/map-layer/layers` | Daftar layer geospasial (mengembalikan `layers: []` pada akun stakeholder; poligon KRB memakai seed resmi BIG/PVMBG dan input `MANUAL`) | 24 jam |

Aturan:

1. Semua respons divalidasi Zod. Data tidak valid ditolak, data lama dipertahankan.
2. Poligon zona diisi lewat `hazard_zones`. Jika MAGMA tidak menyediakan poligon, petugas memasukkan GeoJSON atau radius dari rekomendasi resmi, dengan `source = 'MANUAL'` dan `source_note` wajib.
3. DILARANG mengekstrak radius dari teks rekomendasi secara otomatis.
4. DILARANG membuat skor, prakiraan, atau mengubah makna status resmi.
5. Sediakan `mocks/magma/*.json` dan `MAGMA_MOCK=1` untuk pengembangan. Build demo WAJIB menampilkan label "Data simulasi" bila mock aktif.

---

## 3. Skema Database PostgreSQL

Lima tabel domain dan satu tabel infrastruktur. Jika proyek memakai Prisma, turunkan model dari SQL ini dan simpan `CHECK` di migration.

```sql
CREATE TYPE user_role     AS ENUM ('PUBLIC', 'SAR');
CREATE TYPE zone_level    AS ENUM ('AMAN', 'RAWAN', 'BAHAYA');
CREATE TYPE hazard_type   AS ENUM ('VOLCANIC', 'LANDSLIDE');
CREATE TYPE data_source   AS ENUM ('MAGMA', 'MANUAL');
CREATE TYPE travel_mode   AS ENUM ('driving', 'walking');
CREATE TYPE road_status   AS ENUM ('CLEAR', 'LIMITED', 'BLOCKED');

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  role          user_role NOT NULL DEFAULT 'PUBLIC',
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE hazard_zones (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL,
  hazard            hazard_type NOT NULL,
  level             zone_level NOT NULL,
  geometry          jsonb NOT NULL,
  source            data_source NOT NULL,
  source_ref        text,
  source_note       text,
  source_updated_at timestamptz NOT NULL,
  is_active         boolean NOT NULL DEFAULT true,
  created_by        uuid REFERENCES users(id),
  CHECK (geometry->>'type' = 'Polygon'),
  CHECK (source <> 'MANUAL' OR source_note IS NOT NULL),
  UNIQUE (source, source_ref)
);
CREATE INDEX hazard_zones_active_idx ON hazard_zones (is_active, level);

CREATE TABLE evacuation_points (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  address    text NOT NULL,
  lat        double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng        double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  capacity   integer CHECK (capacity > 0),
  is_active  boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE safe_routes (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  evacuation_point_id uuid NOT NULL REFERENCES evacuation_points(id) ON DELETE CASCADE,
  name                text NOT NULL,
  mode                travel_mode NOT NULL,
  path                jsonb NOT NULL,
  via_points          jsonb NOT NULL DEFAULT '[]',
  distance_m          integer NOT NULL CHECK (distance_m > 0),
  verified_by         uuid NOT NULL REFERENCES users(id),
  verified_at         timestamptz NOT NULL,
  is_active           boolean NOT NULL DEFAULT true,
  CHECK (path->>'type' = 'LineString'),
  CHECK (jsonb_array_length(via_points) <= 2)
);
CREATE INDEX safe_routes_point_idx ON safe_routes (evacuation_point_id, is_active);

CREATE TABLE field_reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id   uuid NOT NULL REFERENCES users(id),
  status      road_status NOT NULL,
  lat         double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng         double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  radius_m    integer NOT NULL DEFAULT 100 CHECK (radius_m BETWEEN 20 AND 2000),
  note        text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 280),
  created_at  timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz NOT NULL,
  resolved_at timestamptz
);
CREATE INDEX field_reports_active_idx ON field_reports (valid_until) WHERE resolved_at IS NULL;

CREATE TABLE rate_limit_buckets (
  key        text PRIMARY KEY,
  count      integer NOT NULL,
  expires_at timestamptz NOT NULL
);
```

Laporan aktif: `resolved_at IS NULL AND valid_until > now()`.

Laporan `BLOCKED` yang melewati `valid_until` tidak lagi menyaring rute. UI SAR WAJIB menampilkan laporan yang akan berakhir dalam 1 jam agar bisa diperpanjang.

---

## 4. Algoritma Safe-Routing

Fungsi murni di `features/safe-routing/server/evaluate-route.ts`. Tanpa akses database, `now` disuntikkan.

```ts
export type RouteVerdict =
  | { usable: true; warnings: ("RAWAN" | "LIMITED")[] }
  | { usable: false; reason: "DANGER_ZONE" | "BLOCKED" | "TOO_FAR" };

export function evaluateRoute(input: {
  origin: LatLng;
  path: GeoJSON.LineString;
  zones: ZoneShape[];
  blocked: BlockingReport[];
  limited: BlockingReport[];
}): RouteVerdict;
```

Urutan evaluasi:

1. Jarak `origin` ke titik awal rute lebih dari 500 m: `TOO_FAR`.
2. Bentuk garis uji: `origin`, lalu seluruh `path`.
3. Garis uji berada dalam `radius_m` laporan `BLOCKED`: `BLOCKED`.
4. Garis uji memotong zona `BAHAYA`: `DANGER_ZONE`.
5. Pengecualian: bila `origin` berada di dalam zona `BAHAYA`, garis uji boleh keluar dari zona itu satu kali. Masuk kembali ke zona mana pun yang `BAHAYA` tetap ditolak. Titik akhir WAJIB di luar semua zona `BAHAYA`.
6. Memotong zona `RAWAN` atau laporan `LIMITED`: lolos dengan peringatan.

Peringkat: tanpa peringatan lebih dulu, lalu jarak total terpendek. Kembalikan maksimum 3 rute.

Bila `origin` di dalam zona `BAHAYA`, UI menampilkan "Anda berada di Zona Bahaya" sebelum daftar rute.

Bila hasil kosong, UI menampilkan "Tidak ada rute terverifikasi. Hubungi petugas atau 112."

---

## 5. Kontrak API

### 5.1 Konvensi

- Base path `/api`. JSON UTF-8. Waktu ISO 8601 UTC.
- Sukses: `{ "data": ..., "serverTime": "..." }`.
- Gagal: `{ "error": { "code": "...", "message": "Teks untuk pengguna" } }`.
- Status: `400`, `401`, `403`, `404`, `409`, `422`, `429`, `502 UPSTREAM_ERROR`.
- Sesi: cookie httpOnly, secure, sameSite=lax. Mutasi memeriksa header `Origin`.

### 5.2 Endpoint

| Method dan path | Akses | Body atau query | Pemilik |
|-----------------|-------|-----------------|---------|
| `POST /api/auth/register` | Publik, 5/menit/IP | `name`, `email`, `password`, `sarInviteCode?` | Mervin |
| `GET /api/me` | Auth | Profil dan `role` | Mervin |
| `GET /api/hazard-zones` | Publik | `bbox` | Adi |
| `POST /api/hazard-zones` | SAR | `name`, `hazard`, `level`, `geometry`, `sourceNote` | Adi |
| `DELETE /api/hazard-zones/[id]` | SAR | Menonaktifkan, tidak menghapus | Adi |
| `GET /api/cron/sync-magma` | `Bearer CRON_SECRET` | Sinkronisasi | Adi |
| `GET /api/evacuation-points` | Publik | `lat?`, `lng?` | Irsyad |
| `POST /api/evacuation-points` | SAR | `name`, `address`, `lat`, `lng`, `capacity?` | Irsyad |
| `POST /api/routes/search` | Publik, 30/menit/IP | `origin`, `mode`, `evacuationPointId?` | Irsyad |
| `POST /api/routes` | SAR | `evacuationPointId`, `name`, `mode`, `path`, `viaPoints` | Irsyad |
| `GET /api/field-reports` | Publik | `bbox` | Fajri |
| `POST /api/field-reports` | SAR, 20/menit | `status`, `lat`, `lng`, `radiusM`, `note`, `validHours` (1, 3, 6, 12) | Fajri |
| `PATCH /api/field-reports/[id]` | SAR | `{ action: "RESOLVE" }` atau `{ action: "EXTEND", validHours }` | Fajri |

`POST /api/routes/search` memakai body agar koordinat pengguna tidak masuk URL atau log.

```json
// POST /api/routes/search
{ "origin": { "lat": -7.5921, "lng": 110.4312 }, "mode": "driving" }

// 200
{
  "data": {
    "originInDanger": false,
    "routes": [
      {
        "id": "uuid",
        "name": "Jalur Timur",
        "distanceM": 4200,
        "warnings": ["RAWAN"],
        "verifiedAt": "2026-12-11T02:00:00Z",
        "destination": { "id": "uuid", "name": "Balai Desa", "lat": -7.62, "lng": 110.45 },
        "path": { "type": "LineString", "coordinates": [[110.4313, -7.5922], [110.45, -7.62]] },
        "viaPoints": [{ "lat": -7.601, "lng": 110.44 }]
      }
    ]
  },
  "serverTime": "2026-12-11T03:00:00Z"
}
```

Aturan:

1. Registrasi menghasilkan `PUBLIC`. Role `SAR` hanya bila `sarInviteCode` cocok. Kode salah: `422`.
2. Password minimal 8 karakter, bcrypt cost 12.
3. `authorId`, `verifiedBy`, `role`, `createdAt`, dan `validUntil` ditentukan server.
4. Respons publik tidak memuat email atau nama penulis laporan.

### 5.3 Google Maps Deep-Link

```
https://www.google.com/maps/dir/?api=1
  &destination=LAT,LNG
  &waypoints=LAT,LNG|LAT,LNG|LAT,LNG
  &travelmode=driving
```

Ditampilkan per baris agar terbaca. URL asli tanpa spasi dan baris baru.

```ts
// src/features/evacuation/maps-link.ts
const fmt = (p: LatLng) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

export function buildMapsUrl(input: {
  routeStart: LatLng;
  viaPoints: LatLng[];
  destination: LatLng;
  mode: "driving" | "walking";
}): string {
  if (input.viaPoints.length > 2) throw new Error("TOO_MANY_WAYPOINTS");
  const params = new URLSearchParams({
    api: "1",
    destination: fmt(input.destination),
    waypoints: [input.routeStart, ...input.viaPoints].map(fmt).join("|"),
    travelmode: input.mode,
  });
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}
```

1. Maksimum 3 waypoint, batas yang didokumentasikan Google untuk browser ponsel. Titik awal rute memakai satu slot.
2. `origin` dikosongkan agar Maps memakai lokasi perangkat.
3. Panjang URL maksimum 2048 karakter.
4. Tautan hanya dibuat dari hasil `/api/routes/search` berumur kurang dari 60 detik. Lebih lama: cari ulang.
5. Irsyad WAJIB membuka tautan setiap rute demo di ponsel dan memastikan jalur Maps tidak melintasi zona bahaya. Bila melintasi, geser `viaPoints`.

---

## 6. PWA dan Offline

1. Service worker menyimpan app shell, serta respons terakhir `hazard-zones`, `evacuation-points`, dan `field-reports`.
2. Data dari cache menampilkan "Data lama, diperbarui pukul HH.mm".
3. Offline: pencarian rute dan pengiriman laporan dinonaktifkan dengan penjelasan. DILARANG menampilkan hasil rute lama sebagai rute aman.
4. DILARANG menyimpan tile peta secara massal.

---

## 7. Spesifikasi UI/UX

### 7.1 Sumber Token Warna

1. Warna final adalah yang sudah ada di kode hasil desain Fajri. Dokumen ini tidak menentukan nilai hex.
2. Jam 0: agen membaca berkas tema yang ada (`globals.css`, konfigurasi Tailwind, atau berkas token), mencatat semua token ke tabel 7.2, lalu Fajri menyetujui. Setelah itu nilai dikunci.
3. DILARANG mengubah nilai, menambah, atau menghapus token tanpa persetujuan Fajri.
4. Tema terang atau gelap mengikuti kode.
5. Satu peran satu token, satu makna satu warna. Warna Zona Bahaya hanya bermakna Bahaya. Legenda, isian peta, chip, dan teks status memakai token yang sama.

### 7.2 Tabel Token (diisi jam 0 dari `tailwind.config.js`)

| Peran | Nama token di kode | Nilai |
|-------|--------------------|-------|
| Latar halaman | `cmd-ivory` | `#F0EFE0` |
| Panel | `cmd-well`, `cmd-cyan` | `#F8F7EE`, `#83D7EA` |
| Garis tepi | `cmd-steel` | `#4688BD` |
| Teks utama | `ink-primary` | `#162238` |
| Teks sekunder | `ink-muted` | `#334A6E` |
| Aksi utama (tombol) | `cmd-navy` | `#304B8E` |
| Zona Bahaya | `hazard-red` | `#EF4444` |
| Zona Rawan | `hazard-yellow` | `#EAB308` |
| Zona Aman | `safe-emerald` | `#10B981` |
| Rute direkomendasikan | `safe-emerald`, `cmd-navy` | `#10B981`, `#304B8E` |
| Titik longsor dan terblokir | `hazard-red` | `#EF4444` |

### 7.3 Kontras dan Tampilan Zona

1. Teks terhadap latar minimal 4.5:1. Ikon bermakna dan garis minimal 3:1. Hitung dengan skrip kontras setelah tabel 7.2 terisi. Pelanggaran dilaporkan ke Fajri, tidak diperbaiki dengan warna baru.
2. Status tidak boleh hanya warna. Zona dibedakan oleh isian, jenis garis, dan teks.

| Elemen | Isian | Garis | Label |
|--------|-------|-------|-------|
| Bahaya | token Bahaya 55% | solid 4 px | "BAHAYA" |
| Rawan | token Rawan 40% | putus `8 6`, 3 px | "RAWAN" |
| Aman | token Aman 25% | titik `2 6`, 2 px | "AMAN" |
| Rute | - | token Rute 6 px | Nama rute |
| Titik terblokir | token Panel | token Terblokir 4 px, ikon `TriangleAlert` | "Terblokir" |

Legenda selalu terlihat. Kontrol, popup, dan marker bawaan Leaflet WAJIB di-override ke token. Warna tile peta pihak ketiga di luar aturan token. Atribusi tile wajib tampil.

### 7.4 Tipografi

Font proyek (dari `index.html` dan `tailwind.config.js`): `Fira Sans` (sans) dan `Fira Code` (mono).

| Peran | Ukuran | Bobot |
|-------|--------|-------|
| Judul halaman | 24 px | 700 |
| Judul panel | 20 px | 700 |
| Isi dan tombol | 16 px | 400, 700 untuk tombol |
| Metadata | 14 px | 400 |

Tidak ada ukuran lain. DILARANG menambah font.

### 7.5 Komponen dan Layout

1. Gaya taktis: kontras tinggi, tanpa gradien, tanpa glow, tanpa bayangan dekoratif. Radius dan tebal garis mengikuti komponen yang sudah ada.
2. Mobile-first 375 px. Peta penuh, daftar di bottom sheet. `lg:` memakai panel kiri 400 px.
3. Target sentuh minimal 48 px karena dipakai di lapangan.
4. Fokus: outline `primary` 3 px dengan offset 2 px.
5. Nonaktif: garis putus dan teks keterangan, bukan warna baru.
6. Galat: ikon dan teks, memakai token yang sudah ada.
7. Setiap daftar memiliki state loading, kosong, galat dengan tombol "Coba lagi", dan izin lokasi ditolak (pilih titik di peta).
8. Transisi hanya `opacity` dan `transform`, 150 sampai 200 ms.
9. Navigasi: Peta, Evakuasi, Laporan. Tombol "Buat laporan" hanya untuk SAR.

---

## 8. Pengujian

| ID | Kasus | Pemilik |
|----|-------|---------|
| U-RTE-01 | Rute memotong zona BAHAYA ditolak | Irsyad |
| U-RTE-02 | Rute dalam radius laporan BLOCKED ditolak | Irsyad |
| U-RTE-03 | Asal di zona BAHAYA: satu kali keluar diterima, masuk kembali ditolak | Irsyad |
| U-RTE-04 | Ruas penghubung asal ke awal rute ikut diperiksa | Irsyad |
| U-MAP-01 | URL memuat `api=1` dan maksimum 3 waypoint | Irsyad |
| I-AUTH-01 | Registrasi tanpa kode tidak bisa menjadi SAR | Mervin |
| I-SEC-01 | PUBLIC mendapat `403` pada semua mutasi SAR | Mervin, Adi, Irsyad, Fajri |
| I-RPT-01 | Laporan kedaluwarsa tidak menyaring rute | Fajri |
| I-MGM-01 | Respons MAGMA tidak valid tidak menimpa data lama | Adi |
| E2E-01 | SAR membuat laporan BLOCKED, rute terdampak hilang dari hasil publik | Irsyad, Fajri |
| E2E-02 | Publik mencari rute, membuka modal, tautan Maps benar | Irsyad |

---

## 9. Rencana 48 Jam

Jam 0 adalah saat dokumen disetujui. Jika sisa waktu kurang dari 48 jam, kurangi dari blok fitur, bukan dari QA dan submit.

| Jam | Mervin | Adi | Irsyad | Fajri |
|-----|----|----|----|----|
| 0 - 4 | Audit kode, schema, stub auth | Verifikasi MAGMA, mock | Data rute demo, stub verdict | Token, font, `shared/ui` |
| 4 - 16 | Auth dan role | MapView, zona, adapter MAGMA | `evaluate-route` dan uji | API dan form laporan |
| 16 - 28 | PWA, deploy | Input zona manual, sinkronisasi | Halaman evakuasi, modal Maps | Daftar laporan, polling |
| 28 - 34 | Integrasi seluruh fitur dan E2E-01 | | | |
| 34 | Feature freeze | | | |
| 34 - 42 | Perbaikan bug, uji di ponsel, data demo | | | |
| 42 - 46 | README, video, submit | | | |

Urutan pemangkasan: antrean cache offline selain app shell, form input zona (ganti seed), form input rute (ganti seed), sinkronisasi otomatis (ganti pemicu manual). Tidak boleh dipangkas: role, peta zona, penyaringan rute, modal Maps dengan peringatan, laporan lapangan.

---

## 10. Keputusan Terbuka

1. Akses, kredensial, kuota, dan ketentuan pemakaian MAGMA.
2. Ketersediaan poligon KRB dari sumber resmi.
3. Ketentuan lomba soal penafsiran data, label "Aman", dan rute buatan peserta.
4. Wilayah demo (satu gunung api atau satu kabupaten).
5. Layar desain memuat posisi unit lapangan (Tim SAR-01, Tim SAR-02) dan lencana "12 unit aktif". Belum ada di skema, dan melacak posisi petugas menambah aturan privasi. Putuskan masuk atau tidak sebelum jam 4.
6. Nama produk di desain (MAGMA-SAR) berbeda dengan Pandu, dan logo bergaya instansi dapat menyiratkan kanal resmi. Putuskan nama dan logo final.
