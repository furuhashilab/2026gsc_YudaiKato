-- Build osm_place_areas for one import run from the osm2pgsql raw table osm_raw.
-- docs/analysis-place-genre-plan.md §1.1, §1.4 step 4.
-- Usage: psql -v run_id=<id> -f 02_build_areas.sql
--
-- Buffers (metres, on geography so they are true metres anywhere in Japan):
--   station_point 150, station_area / station_line 30, rail_line 25, road_line 15.
-- Areas are made valid and simplified by ~2 m (0.00002 deg).
-- Everything is subdivided to at most 256 vertices per polygon for fast point lookups.

\set ON_ERROR_STOP on

BEGIN;

DELETE FROM osm_place_areas WHERE import_run_id = :run_id;

INSERT INTO osm_place_areas (import_run_id, category, osm_type, osm_id, source_tag, kind, name, geom)
SELECT :run_id, b.category, b.osm_type, b.osm_id, b.source_tag, b.kind, b.name, d.geom
FROM (
    SELECT
        r.category, r.osm_type, r.osm_id, r.source_tag, r.kind, r.name,
        CASE r.kind
            WHEN 'area' THEN
                ST_CollectionExtract(ST_MakeValid(ST_SimplifyPreserveTopology(r.geom, 0.00002)), 3)
            WHEN 'station_point' THEN ST_Buffer(r.geom::geography, 150)::geometry
            WHEN 'station_area' THEN
                ST_Buffer(ST_CollectionExtract(ST_MakeValid(r.geom), 3)::geography, 30)::geometry
            WHEN 'station_line' THEN ST_Buffer(r.geom::geography, 30)::geometry
            WHEN 'rail_line' THEN ST_Buffer(r.geom::geography, 25)::geometry
            WHEN 'road_line' THEN ST_Buffer(r.geom::geography, 15)::geometry
        END AS g
    FROM osm_raw r
) b
CROSS JOIN LATERAL ST_Subdivide(b.g, 256) AS s(g)
CROSS JOIN LATERAL ST_Dump(s.g) d
WHERE b.g IS NOT NULL AND NOT ST_IsEmpty(b.g) AND GeometryType(d.geom) = 'POLYGON';

UPDATE osm_import_runs
SET category_counts = (
    SELECT jsonb_object_agg(category, n ORDER BY category)
    FROM (
        SELECT category, count(*) AS n FROM osm_place_areas WHERE import_run_id = :run_id GROUP BY category
    ) c
)
WHERE id = :run_id;

COMMIT;
