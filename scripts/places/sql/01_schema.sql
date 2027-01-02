-- Local place classification DB (mwm_places, PostgreSQL 18 + PostGIS, localhost:5433).
-- docs/analysis-place-genre-plan.md §1.3. NOT a Supabase migration.
-- Idempotent: safe to run before every import.

SET client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS place_categories (
    code text PRIMARY KEY,
    label_ja text NOT NULL,
    -- 1 = highest. NULL for codes that are not OSM hits (other/outside/no_location).
    priority int UNIQUE
);

INSERT INTO place_categories (code, label_ja, priority) VALUES
    ('station', '駅・駅周辺', 1),
    ('railway', '線路上', 2),
    ('park', '公園・緑地', 3),
    ('water', '水辺', 4),
    ('education', '学校・大学', 5),
    ('commercial', '商業地', 6),
    ('industrial', '工業地', 7),
    ('residential', '住宅地', 8),
    ('major_road', '幹線道路沿い', 9),
    ('other', '該当なし（その他）', NULL),
    ('outside', '範囲外', NULL),
    ('no_location', '位置なし', NULL)
ON CONFLICT (code) DO UPDATE SET label_ja = EXCLUDED.label_ja, priority = EXCLUDED.priority;

CREATE TABLE IF NOT EXISTS osm_import_runs (
    id serial PRIMARY KEY,
    osm_version text NOT NULL,              -- e.g. geofabrik-japan-270101 (written to every result row)
    classifier_version text NOT NULL,       -- e.g. place-v1
    source_file text NOT NULL,              -- file name actually imported
    source_url text NOT NULL,
    data_timestamp timestamptz,             -- osmosis_replication_timestamp of the file
    source_md5 text NOT NULL,
    source_md5_official text NOT NULL,      -- contents of Geofabrik's .md5 file
    source_sha256 text NOT NULL,
    source_bytes bigint NOT NULL,
    extent_file text NOT NULL,
    extent_url text NOT NULL,
    extent_sha256 text NOT NULL,
    filter_expressions text NOT NULL,       -- contents of osm-filter.txt
    filtered_bytes bigint,
    lua_sha256 text NOT NULL,
    build_sql_sha256 text NOT NULL,
    category_counts jsonb,                  -- rows in osm_place_areas per category
    durations_s jsonb,                      -- filter / osm2pgsql / build seconds
    tool_versions jsonb,
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    is_active boolean NOT NULL DEFAULT false,
    notes text
);
CREATE UNIQUE INDEX IF NOT EXISTS osm_import_runs_one_active ON osm_import_runs (is_active) WHERE is_active;

-- Japan extent (Geofabrik japan.poly), subdivided. Separates outside from other.
CREATE TABLE IF NOT EXISTS data_extent (
    id bigserial PRIMARY KEY,
    import_run_id int NOT NULL REFERENCES osm_import_runs(id) ON DELETE CASCADE,
    geom geometry(Polygon, 4326) NOT NULL
);
CREATE INDEX IF NOT EXISTS data_extent_geom ON data_extent USING gist (geom);
CREATE INDEX IF NOT EXISTS data_extent_run ON data_extent (import_run_id);

-- Classification polygons (bands already buffered), simplified and subdivided.
CREATE TABLE IF NOT EXISTS osm_place_areas (
    id bigserial PRIMARY KEY,
    import_run_id int NOT NULL REFERENCES osm_import_runs(id) ON DELETE CASCADE,
    category text NOT NULL REFERENCES place_categories(code),
    osm_type char(1) NOT NULL,
    osm_id bigint NOT NULL,
    source_tag text NOT NULL,
    kind text NOT NULL,
    name text,
    geom geometry(Polygon, 4326) NOT NULL
);
CREATE INDEX IF NOT EXISTS osm_place_areas_geom ON osm_place_areas USING gist (geom);
CREATE INDEX IF NOT EXISTS osm_place_areas_run ON osm_place_areas (import_run_id);
