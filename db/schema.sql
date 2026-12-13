-- Pandu PostgreSQL Schema (sesuai TDD-pandu.md Bagian 3)
-- Siap dijalankan di PostgreSQL 15+, Supabase, atau Neon.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('PUBLIC', 'SAR', 'ADMIN');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'ADMIN';

DO $$ BEGIN
  CREATE TYPE zone_level AS ENUM ('AMAN', 'RAWAN', 'BAHAYA');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE hazard_type AS ENUM ('VOLCANIC', 'LANDSLIDE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE data_source AS ENUM ('MAGMA', 'MANUAL');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE travel_mode AS ENUM ('driving', 'walking');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE road_status AS ENUM ('CLEAR', 'LIMITED', 'BLOCKED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  role          user_role NOT NULL DEFAULT 'PUBLIC',
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hazard_zones (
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

CREATE INDEX IF NOT EXISTS hazard_zones_active_idx
  ON hazard_zones (is_active, level);

CREATE TABLE IF NOT EXISTS evacuation_points (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  address    text NOT NULL,
  lat        double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng        double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  capacity   integer CHECK (capacity > 0),
  is_active  boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS safe_routes (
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

CREATE INDEX IF NOT EXISTS safe_routes_point_idx
  ON safe_routes (evacuation_point_id, is_active);

CREATE TABLE IF NOT EXISTS field_reports (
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

CREATE INDEX IF NOT EXISTS field_reports_active_idx
  ON field_reports (valid_until)
  WHERE resolved_at IS NULL;

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  key        text PRIMARY KEY,
  count      integer NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS user_locations (
  user_id        uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  lat            double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng            double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  in_danger_zone boolean NOT NULL DEFAULT false,
  volcano_name   text,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
