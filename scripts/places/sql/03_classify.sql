-- Classification function for place-v1 (docs/analysis-place-genre-plan.md §1.1, §1.3).
-- Idempotent (CREATE OR REPLACE).
--
-- mwm_classify_points(ids, lats, lons) returns one row per input point, in input order:
--   id, category (primary), categories (all hit categories, highest priority first).
--   category = 'outside' when the point is outside the active run's Japan extent
--              (or has a NULL / out-of-range coordinate); categories is then empty.
--   category = 'other'   when inside the extent with no hit.
-- Uses the single active import run (osm_import_runs.is_active).
-- Never logs or raises with coordinate values.

CREATE OR REPLACE FUNCTION mwm_active_versions()
RETURNS TABLE (import_run_id int, classifier_version text, osm_version text)
LANGUAGE sql STABLE AS $$
    SELECT id, classifier_version, osm_version FROM osm_import_runs WHERE is_active;
$$;

CREATE OR REPLACE FUNCTION mwm_classify_points(ids uuid[], lats float8[], lons float8[])
RETURNS TABLE (id uuid, category text, categories text[])
LANGUAGE plpgsql STABLE AS $$
DECLARE
    run int;
BEGIN
    IF cardinality(ids) IS DISTINCT FROM cardinality(lats)
       OR cardinality(ids) IS DISTINCT FROM cardinality(lons) THEN
        RAISE EXCEPTION 'mwm_classify_points: array lengths differ';
    END IF;
    SELECT r.id INTO run FROM osm_import_runs r WHERE r.is_active;
    IF run IS NULL THEN
        RAISE EXCEPTION 'mwm_classify_points: no active import run';
    END IF;

    RETURN QUERY
    WITH pts AS (
        SELECT u.pid, u.ord,
               CASE WHEN u.lat BETWEEN -90 AND 90 AND u.lon BETWEEN -180 AND 180
                    THEN ST_SetSRID(ST_MakePoint(u.lon, u.lat), 4326) END AS g
        FROM unnest(ids, lats, lons) WITH ORDINALITY AS u(pid, lat, lon, ord)
    )
    SELECT p.pid,
           CASE WHEN NOT x.inside THEN 'outside'
                WHEN h.hits IS NULL THEN 'other'
                ELSE h.hits[1] END,
           CASE WHEN NOT x.inside THEN '{}'::text[] ELSE coalesce(h.hits, '{}'::text[]) END
    FROM pts p
    CROSS JOIN LATERAL (
        SELECT p.g IS NOT NULL AND EXISTS (
            SELECT 1 FROM data_extent e WHERE e.import_run_id = run AND ST_Intersects(e.geom, p.g)
        ) AS inside
    ) x
    CROSS JOIN LATERAL (
        SELECT array_agg(c.code ORDER BY c.priority) AS hits
        FROM (
            SELECT DISTINCT a.category
            FROM osm_place_areas a
            WHERE p.g IS NOT NULL AND a.import_run_id = run AND ST_Intersects(a.geom, p.g)
        ) d
        JOIN place_categories c ON c.code = d.category
    ) h
    ORDER BY p.ord;
END;
$$;
