-- Known-point tests for mwm_classify_points (docs/analysis-place-genre-plan.md §1.4 step 7).
-- Points are public places picked from public maps; no participant data.
-- expected_name: a feature of the expected primary category whose name contains this text
-- must be among the hits (checks that the right OSM feature, not a neighbour, decided it).
-- Fails (non-zero exit with ON_ERROR_STOP) if any case does not match.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

CREATE TEMP TABLE known_points (
    ord int PRIMARY KEY,
    label text NOT NULL,
    lat float8,
    lon float8,
    expected text NOT NULL,
    expected_name text,
    also_expected text[] NOT NULL DEFAULT '{}'
);

INSERT INTO known_points (ord, label, lat, lon, expected, expected_name, also_expected) VALUES
 ( 1, '東京駅 丸の内口',                 35.6812,   139.7671,   'station',     '東京',            '{railway}'),
 ( 2, '銀座四丁目交差点（駅 150 m 以内）', 35.6717,   139.7650,   'station',     '銀座',            '{}'),
 ( 3, '東急多摩川線 線路上（駅から離れた所）', 35.573489, 139.682574, 'railway',     '東急多摩川線',    '{}'),
 ( 4, '新宿御苑',                        35.6852,   139.7100,   'park',        '新宿御苑',        '{}'),
 ( 5, '代々木公園',                      35.6717,   139.6949,   'park',        '代々木公園',      '{}'),
 ( 6, '札幌 大通公園',                   43.0597,   141.3470,   'park',        '大通公園',        '{}'),
 ( 7, '那覇 首里城公園',                 26.2170,   127.7195,   'park',        '首里城',          '{}'),
 ( 8, '琵琶湖',                          35.25,     136.08,     'water',       '琵琶湖',          '{}'),
 ( 9, '東京大学 本郷キャンパス 工学部',  35.7145,   139.7620,   'education',   '東京大学',        '{}'),
 (10, '幕張メッセ',                      35.6480,   140.0340,   'commercial',  '幕張メッセ',      '{}'),
 (11, 'イオンレイクタウン OUTLET',       35.880349, 139.825249, 'commercial',  'イオンレイクタウン', '{}'),
 (12, 'JFE スチール 千葉地区',           35.575,    140.085,    'industrial',  'JFE',             '{}'),
 (13, '札幌 美園団地',                   43.035487, 141.388065, 'residential', '美園団地',        '{}'),
 (14, '相模原 芝溝街道',                 35.562345, 139.388496, 'major_road',  '芝溝街道',        '{}'),
 (15, '東京湾の海上（海は面がないのでその他）', 35.50, 139.85, 'other',      NULL,              '{}'),
 (16, '富士山頂',                        35.3606,   138.7274,   'other',       NULL,              '{}'),
 (17, 'ソウル（範囲外）',                37.5665,   126.9780,   'outside',     NULL,              '{}'),
 (18, '太平洋 東経 160 度（範囲外）',    30.0,      160.0,      'outside',     NULL,              '{}'),
 (19, '座標なし',                        NULL,      NULL,       'outside',     NULL,              '{}'),
 (20, '範囲外の値（緯度 91 度）',        91.0,      139.0,      'outside',     NULL,              '{}');

-- One batch call, as the nightly run does; also checks that output order follows input order.
CREATE TEMP TABLE known_results AS
WITH input AS (
    SELECT array_agg(md5(ord::text)::uuid ORDER BY ord) AS ids,
           array_agg(lat ORDER BY ord) AS lats,
           array_agg(lon ORDER BY ord) AS lons
    FROM known_points
)
SELECT row_number() OVER () AS pos, r.*
FROM input, LATERAL mwm_classify_points(input.ids, input.lats, input.lons) r;

CREATE TEMP TABLE known_report AS
SELECT k.ord, k.label, k.expected, r.category AS got, r.categories,
       CASE
         WHEN r.id IS DISTINCT FROM md5(k.ord::text)::uuid THEN 'FAIL (order)'
         WHEN r.category IS DISTINCT FROM k.expected THEN 'FAIL'
         WHEN NOT (r.categories @> k.also_expected) THEN 'FAIL (also_expected)'
         WHEN k.expected_name IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM osm_place_areas a
              WHERE a.import_run_id = (SELECT import_run_id FROM mwm_active_versions())
                AND a.category = k.expected
                AND a.name LIKE '%' || k.expected_name || '%'
                AND ST_Intersects(a.geom, ST_SetSRID(ST_MakePoint(k.lon, k.lat), 4326)))
              THEN 'FAIL (feature name)'
         ELSE 'ok'
       END AS result
FROM known_points k LEFT JOIN known_results r ON r.pos = k.ord;

SELECT ord, label, expected, got, categories, result FROM known_report ORDER BY ord;

-- Station point bands are 150 m circles.
CREATE TEMP TABLE radius_report AS
SELECT round(min(r)) AS radius_min_m, round(max(r)) AS radius_max_m
FROM (
    SELECT ST_Distance(ST_Centroid(geom)::geography, (ST_DumpPoints(ST_ExteriorRing(geom))).geom::geography) AS r
    FROM (SELECT geom FROM osm_place_areas WHERE kind = 'station_point' ORDER BY id LIMIT 500) s
) x;
SELECT radius_min_m AS station_point_radius_min_m, radius_max_m AS station_point_radius_max_m FROM radius_report;

DO $$
DECLARE
    failed int;
    rmin numeric;
    rmax numeric;
    length_check_fired boolean := false;
BEGIN
    SELECT count(*) INTO failed FROM known_report WHERE result <> 'ok';
    IF failed > 0 THEN
        RAISE EXCEPTION 'known-point tests: % case(s) failed', failed;
    END IF;
    SELECT radius_min_m, radius_max_m INTO rmin, rmax FROM radius_report;
    IF rmin <> 150 OR rmax <> 150 THEN
        RAISE EXCEPTION 'station point radius is not 150 m';
    END IF;
    BEGIN
        PERFORM * FROM mwm_classify_points(ARRAY[gen_random_uuid()], ARRAY[35.0, 36.0], ARRAY[139.0]);
    EXCEPTION WHEN raise_exception THEN
        length_check_fired := SQLERRM = 'mwm_classify_points: array lengths differ';
    END;
    IF NOT length_check_fired THEN
        RAISE EXCEPTION 'array length check did not fire';
    END IF;
    RAISE WARNING 'known-point tests: all passed (% cases)', (SELECT count(*) FROM known_report);
END;
$$;
