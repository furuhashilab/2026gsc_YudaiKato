-- Speed check for mwm_classify_points with synthetic random points (no participant data).
-- Usage: psql -v n=10000 -f bench.sql
\set ON_ERROR_STOP on
\timing on
SELECT setseed(0.42);
CREATE TEMP TABLE bench_pts ON COMMIT PRESERVE ROWS AS
SELECT gen_random_uuid() AS id,
       35.55 + random() * 0.25 AS lat,   -- central Tokyo / Kawasaki / Yokohama north
       139.55 + random() * 0.35 AS lon
FROM generate_series(1, :n);
SELECT category, count(*)
FROM mwm_classify_points(
    (SELECT array_agg(id ORDER BY id) FROM bench_pts),
    (SELECT array_agg(lat ORDER BY id) FROM bench_pts),
    (SELECT array_agg(lon ORDER BY id) FROM bench_pts))
GROUP BY 1 ORDER BY 2 DESC;
