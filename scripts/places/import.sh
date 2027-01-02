#!/usr/bin/env bash
# Import a Geofabrik extract into the LOCAL place classification DB (mwm_places).
# docs/analysis-place-genre-plan.md §1.4. Touches no Supabase DB and sends nothing anywhere.
#
# Usage:
#   scripts/places/import.sh <data_dir> <pbf_file> <osm_version> <source_url> <extent_url> [notes]
# Example:
#   scripts/places/import.sh ~/Sotsuron/osm-data/japan-270101 japan-270101.osm.pbf \
#     geofabrik-japan-270101 https://download.geofabrik.de/asia/japan/japan-270101.osm.pbf \
#     https://download.geofabrik.de/asia/japan.poly
#
# <data_dir> must contain <pbf_file>, <pbf_file>.md5 (from Geofabrik) and japan.poly.
# Local DB: PGHOST=localhost PGPORT=5433 PGDATABASE=mwm_places (override by env; host must be local).
set -euo pipefail

if [ $# -lt 5 ]; then
  sed -n '2,14p' "$0"
  exit 2
fi
DATA_DIR=$(cd "$1" && pwd)
PBF=$2
OSM_VERSION=$3
SOURCE_URL=$4
EXTENT_URL=$5
NOTES=${6:-}
CLASSIFIER_VERSION=place-v1

HERE=$(cd "$(dirname "$0")" && pwd)
export PGHOST=${PGHOST:-localhost}
export PGPORT=${PGPORT:-5433}
export PGDATABASE=${PGDATABASE:-mwm_places}
case "$PGHOST" in
  localhost|127.0.0.1|::1) ;;
  *) echo "refusing: PGHOST must be local (got a non-local host)" >&2; exit 1 ;;
esac
PSQL=(psql -X -q -v ON_ERROR_STOP=1)

FILTER_FILE=$HERE/osm-filter.txt
LUA_FILE=$HERE/place-v1.lua
BUILD_SQL=$HERE/sql/02_build_areas.sql
POLY=$DATA_DIR/japan.poly
FILTERED=$DATA_DIR/filtered-$CLASSIFIER_VERSION.osm.pbf
cd "$DATA_DIR"

log() { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }

log "1/8 verify source file"
MD5=$(md5 -q "$PBF")
MD5_OFFICIAL=$(awk '{print $1}' "$PBF.md5")
if [ "$MD5" != "$MD5_OFFICIAL" ]; then
  echo "md5 mismatch: got $MD5, official $MD5_OFFICIAL" >&2
  exit 1
fi
SHA256=$(shasum -a 256 "$PBF" | awk '{print $1}')
BYTES=$(stat -f %z "$PBF")
DATA_TS=$(osmium fileinfo -g header.option.osmosis_replication_timestamp "$PBF")
EXTENT_SHA256=$(shasum -a 256 "$POLY" | awk '{print $1}')
LUA_SHA256=$(shasum -a 256 "$LUA_FILE" | awk '{print $1}')
BUILD_SHA256=$(shasum -a 256 "$BUILD_SQL" | awk '{print $1}')
TOOLS=$(printf '{"osmium":"%s","osm2pgsql":"%s"}' \
  "$(osmium --version | head -1)" "$(osm2pgsql --version 2>&1 | head -1)")
log "   md5 ok ($MD5), data timestamp $DATA_TS"

log "2/8 schema and functions"
"${PSQL[@]}" -f "$HERE/sql/01_schema.sql"
"${PSQL[@]}" -f "$HERE/sql/03_classify.sql"

log "3/8 filter tags"
T0=$(date +%s)
osmium tags-filter --overwrite -e "$FILTER_FILE" -o "$FILTERED" "$PBF"
T_FILTER=$(( $(date +%s) - T0 ))
FILTERED_BYTES=$(stat -f %z "$FILTERED")

log "4/8 osm2pgsql (raw table osm_raw)"
T0=$(date +%s)
osm2pgsql -O flex -S "$LUA_FILE" -s --drop -C 1500 --number-processes 4 "$FILTERED" 2>&1 \
  | grep -E 'ERROR|WARNING|All done' || true
T_OSM2PGSQL=$(( $(date +%s) - T0 ))

log "5/8 record import run and Japan extent"
WKT=$(node "$HERE/poly-to-wkt.mjs" "$POLY")
OUTERS=$(printf '%s\n' "$WKT" | sed -n 1p)
HOLES=$(printf '%s\n' "$WKT" | sed -n 2p)
RUN_ID=$("${PSQL[@]}" -At \
  -v osm_version="$OSM_VERSION" -v classifier_version="$CLASSIFIER_VERSION" \
  -v source_file="$PBF" -v source_url="$SOURCE_URL" -v data_ts="$DATA_TS" \
  -v md5="$MD5" -v md5_official="$MD5_OFFICIAL" -v sha256="$SHA256" -v bytes="$BYTES" \
  -v extent_url="$EXTENT_URL" -v extent_sha256="$EXTENT_SHA256" \
  -v filter="$(cat "$FILTER_FILE")" -v filtered_bytes="$FILTERED_BYTES" \
  -v lua_sha256="$LUA_SHA256" -v build_sha256="$BUILD_SHA256" -v tools="$TOOLS" \
  -v notes="$NOTES" -v outers="$OUTERS" -v holes="$HOLES" <<'SQL'
BEGIN;
INSERT INTO osm_import_runs (
  osm_version, classifier_version, source_file, source_url, data_timestamp,
  source_md5, source_md5_official, source_sha256, source_bytes,
  extent_file, extent_url, extent_sha256, filter_expressions, filtered_bytes,
  lua_sha256, build_sql_sha256, tool_versions, notes)
VALUES (
  :'osm_version', :'classifier_version', :'source_file', :'source_url', :'data_ts',
  :'md5', :'md5_official', :'sha256', :'bytes',
  'japan.poly', :'extent_url', :'extent_sha256', :'filter', :'filtered_bytes',
  :'lua_sha256', :'build_sha256', :'tools'::jsonb, nullif(:'notes', ''))
RETURNING id \gset
INSERT INTO data_extent (import_run_id, geom)
SELECT :id, d.geom
FROM ST_Subdivide(
  ST_Difference(ST_GeomFromText(:'outers', 4326), ST_GeomFromText(:'holes', 4326)), 256) AS s(g)
CROSS JOIN LATERAL ST_Dump(s.g) d
WHERE GeometryType(d.geom) = 'POLYGON';
COMMIT;
SELECT :id;
SQL
)
log "   import run id $RUN_ID"

log "6/8 build classification polygons"
T0=$(date +%s)
"${PSQL[@]}" -v run_id="$RUN_ID" -f "$BUILD_SQL"
T_BUILD=$(( $(date +%s) - T0 ))

log "7/8 activate run, drop raw table and older runs' polygons"
"${PSQL[@]}" -v run_id="$RUN_ID" \
  -v durations="{\"filter\":$T_FILTER,\"osm2pgsql\":$T_OSM2PGSQL,\"build\":$T_BUILD}" <<'SQL'
BEGIN;
UPDATE osm_import_runs SET is_active = false WHERE is_active AND id <> :run_id;
UPDATE osm_import_runs
   SET is_active = true, finished_at = now(), durations_s = :'durations'::jsonb
 WHERE id = :run_id;
DELETE FROM osm_place_areas WHERE import_run_id <> :run_id;
DELETE FROM data_extent WHERE import_run_id <> :run_id;
DROP TABLE IF EXISTS osm_raw;
DROP TABLE IF EXISTS osm2pgsql_properties;
COMMIT;
VACUUM ANALYZE osm_place_areas;
VACUUM ANALYZE data_extent;
SQL

log "8/8 known-point tests"
"${PSQL[@]}" -f "$HERE/sql/test_known_points.sql"

"${PSQL[@]}" -At -v run_id="$RUN_ID" <<'SQL'
SELECT 'run ' || id || ' ' || osm_version || ' ' || classifier_version
       || ' durations ' || durations_s::text || ' counts ' || category_counts::text
FROM osm_import_runs WHERE id = :run_id;
SQL
log "done"
