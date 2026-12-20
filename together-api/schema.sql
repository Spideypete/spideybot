CREATE EXTENSION IF NOT EXISTS postgis;
CREATE SCHEMA IF NOT EXISTS together;
CREATE TABLE IF NOT EXISTS together.accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid text UNIQUE NOT NULL,
  email text,
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS together.circles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  owner_account_id uuid NOT NULL REFERENCES together.accounts(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS together.circle_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  circle_id uuid NOT NULL REFERENCES together.circles(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES together.accounts(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','adult','guardian','child')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(circle_id, account_id)
);
CREATE TABLE IF NOT EXISTS together.sharing_preferences (
  member_id uuid PRIMARY KEY REFERENCES together.circle_members(id) ON DELETE CASCADE,
  location_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS together.location_updates (
  id bigserial PRIMARY KEY,
  member_id uuid NOT NULL REFERENCES together.circle_members(id) ON DELETE CASCADE,
  circle_id uuid NOT NULL REFERENCES together.circles(id) ON DELETE CASCADE,
  point geography(Point,4326) NOT NULL,
  accuracy_m double precision NOT NULL CHECK (accuracy_m > 0),
  source text NOT NULL CHECK (source IN ('gps','wifi','cellular','fused')),
  captured_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS together_location_member_time ON together.location_updates(member_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS together_location_point_gix ON together.location_updates USING gist(point);
CREATE TABLE IF NOT EXISTS together.audit_events (
  id bigserial PRIMARY KEY,
  actor_uid text NOT NULL,
  event_type text NOT NULL,
  circle_id uuid REFERENCES together.circles(id) ON DELETE SET NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
