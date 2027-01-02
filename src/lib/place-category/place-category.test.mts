import assert from "node:assert/strict";
import test from "node:test";

import type { MapLocationSample } from "../journey-map/journey-map-data.ts";
import { GPS_TRACK_GAP_MS } from "../journey-map/journey-map-data.ts";
import { aggregateSegmentPlace } from "./aggregate.ts";
import {
  OSM_PLACE_CATEGORIES,
  PLACE_CATEGORY_LABELS_JA,
  SAMPLE_PLACE_CATEGORY_ORDER,
  isSamplePlaceCategory,
} from "./categories.ts";
import type { SamplePlaceCategory, SegmentPlaceCategory } from "./categories.ts";
import {
  COARSE_MAPS,
  coarseMajorityAfterGrouping,
  toCoarseGroup,
  toCoarseShares,
} from "./coarse-map.ts";
import { PLACE_COARSE_VERSION } from "./version.ts";

const T0 = Date.parse("2027-01-03T08:00:00Z");
const SEC = 1_000;
const iso = (ms: number) => new Date(T0 + ms).toISOString();

function sample(id: string, atMs: number, geoMs: number | null = atMs): MapLocationSample {
  return {
    id,
    recordedAt: iso(atMs),
    geolocationRecordedAt: geoMs === null ? null : iso(geoMs),
    latitude: 35,
    longitude: 139,
    accuracyM: 5,
  };
}

const places = (entries: [string, SamplePlaceCategory][]) => new Map(entries);

// ---- aggregateSegmentPlace ----

test("no samples in the segment gives no_location", () => {
  const result = aggregateSegmentPlace({
    samples: [sample("a", 0)],
    startedAtMs: T0 + 10 * SEC,
    endedAtMs: T0 + 20 * SEC,
    placeBySampleId: places([["a", "park"]]),
  });
  assert.equal(result.category, "no_location");
  assert.equal(result.share, null);
  assert.equal(result.sampleCount, 0);
});

test("majority is weighted by time to the next sample, last sample weighted to the segment end", () => {
  // a: 0→10 s (10 s), b: 10→15 s (5 s), c: 15→40 s (25 s, to segment end)
  const result = aggregateSegmentPlace({
    samples: [sample("a", 0), sample("b", 10 * SEC), sample("c", 15 * SEC)],
    startedAtMs: T0,
    endedAtMs: T0 + 40 * SEC,
    placeBySampleId: places([
      ["a", "station"],
      ["b", "station"],
      ["c", "residential"],
    ]),
  });
  assert.equal(result.category, "residential");
  assert.equal(result.share, 25 / 40);
  assert.deepEqual(result.shares, { station: 15 / 40, residential: 25 / 40 });
  assert.deepEqual(result.weightsMs, { station: 15 * SEC, residential: 25 * SEC });
  assert.equal(result.weightedByCount, false);
  assert.equal(result.sampleCount, 3);
  assert.equal(result.unclassifiedSampleCount, 0);
});

test("weights are capped at GPS_TRACK_GAP_MS", () => {
  // a: 0→300 s capped to 60 s; b: 300→350 s (50 s)
  const result = aggregateSegmentPlace({
    samples: [sample("a", 0), sample("b", 300 * SEC)],
    startedAtMs: T0,
    endedAtMs: T0 + 350 * SEC,
    placeBySampleId: places([
      ["a", "park"],
      ["b", "commercial"],
    ]),
  });
  assert.equal(GPS_TRACK_GAP_MS, 60 * SEC);
  assert.equal(result.category, "park");
  assert.equal(result.share, 60 / 110);
});

test("ties go to the higher-priority category", () => {
  const result = aggregateSegmentPlace({
    samples: [sample("a", 0), sample("b", 10 * SEC)],
    startedAtMs: T0,
    endedAtMs: T0 + 20 * SEC,
    placeBySampleId: places([
      ["a", "residential"],
      ["b", "railway"],
    ]),
  });
  assert.equal(result.category, "railway");
  assert.equal(result.share, 0.5);
});

test("other beats outside on a tie; OSM categories beat other", () => {
  const tieOtherOutside = aggregateSegmentPlace({
    samples: [sample("a", 0), sample("b", 10 * SEC)],
    startedAtMs: T0,
    endedAtMs: T0 + 20 * SEC,
    placeBySampleId: places([
      ["a", "outside"],
      ["b", "other"],
    ]),
  });
  assert.equal(tieOtherOutside.category, "other");
  const tieRoadOther = aggregateSegmentPlace({
    samples: [sample("a", 0), sample("b", 10 * SEC)],
    startedAtMs: T0,
    endedAtMs: T0 + 20 * SEC,
    placeBySampleId: places([
      ["a", "other"],
      ["b", "major_road"],
    ]),
  });
  assert.equal(tieRoadOther.category, "major_road");
});

test("samples without a result are excluded and counted; all missing gives null (pending)", () => {
  const partial = aggregateSegmentPlace({
    samples: [sample("a", 0), sample("b", 10 * SEC)],
    startedAtMs: T0,
    endedAtMs: T0 + 20 * SEC,
    placeBySampleId: places([["b", "water"]]),
  });
  assert.equal(partial.category, "water");
  assert.equal(partial.share, 1);
  assert.equal(partial.unclassifiedSampleCount, 1);

  const none = aggregateSegmentPlace({
    samples: [sample("a", 0)],
    startedAtMs: T0,
    endedAtMs: T0 + 20 * SEC,
    placeBySampleId: places([]),
  });
  assert.equal(none.category, null);
  assert.equal(none.share, null);
  assert.equal(none.sampleCount, 1);
  assert.equal(none.unclassifiedSampleCount, 1);
});

test("segment is half-open and uses the map/join time basis (geolocation time first)", () => {
  // b has recordedAt inside but geolocation time at the end boundary → excluded (half-open).
  const result = aggregateSegmentPlace({
    samples: [sample("a", 0), sample("b", 5 * SEC, 20 * SEC)],
    startedAtMs: T0,
    endedAtMs: T0 + 20 * SEC,
    placeBySampleId: places([
      ["a", "park"],
      ["b", "station"],
    ]),
  });
  assert.equal(result.sampleCount, 1);
  assert.equal(result.category, "park");
});

test("samples at the same time only are counted by number", () => {
  const result = aggregateSegmentPlace({
    samples: [sample("a", 20 * SEC), sample("b", 20 * SEC), sample("c", 20 * SEC)],
    startedAtMs: T0,
    endedAtMs: T0 + 20 * SEC + 0,
    placeBySampleId: places([
      ["a", "park"],
      ["b", "park"],
      ["c", "station"],
    ]),
  });
  // All samples are at the (exclusive) end → no samples.
  assert.equal(result.category, "no_location");

  const sameTime = aggregateSegmentPlace({
    samples: [sample("a", 10 * SEC), sample("b", 10 * SEC), sample("c", 10 * SEC)],
    startedAtMs: T0,
    endedAtMs: T0 + 10 * SEC + 1,
    placeBySampleId: places([
      ["a", "park"],
      ["b", "park"],
      ["c", "station"],
    ]),
  });
  // Weights: a→b 0, b→c 0, c→end 1 ms → station has all the weight.
  assert.equal(sameTime.category, "station");
  assert.deepEqual(sameTime.weightsMs, { park: 0, station: 1 });
});

// ---- categories ----

test("category order and labels cover every category exactly once", () => {
  assert.equal(new Set(SAMPLE_PLACE_CATEGORY_ORDER).size, SAMPLE_PLACE_CATEGORY_ORDER.length);
  assert.equal(SAMPLE_PLACE_CATEGORY_ORDER.length, OSM_PLACE_CATEGORIES.length + 2);
  assert.deepEqual(Object.keys(PLACE_CATEGORY_LABELS_JA).sort(), [...SAMPLE_PLACE_CATEGORY_ORDER, "no_location"].sort());
  assert.equal(isSamplePlaceCategory("station"), true);
  assert.equal(isSamplePlaceCategory("no_location"), false);
  assert.equal(isSamplePlaceCategory("Station"), false);
});

// ---- coarse map ----

const ALL_SEGMENT_CATEGORIES: SegmentPlaceCategory[] = [...SAMPLE_PLACE_CATEGORY_ORDER, "no_location"];

test("every coarse map version contains every category exactly once", () => {
  for (const [version, map] of Object.entries(COARSE_MAPS)) {
    assert.equal(map.version, version);
    const listed = map.groups.flatMap((g) => g.categories);
    assert.equal(listed.length, ALL_SEGMENT_CATEGORIES.length, version);
    assert.deepEqual([...listed].sort(), [...ALL_SEGMENT_CATEGORIES].sort(), version);
    assert.equal(new Set(map.groups.map((g) => g.code)).size, map.groups.length, version);
  }
});

test("place-coarse-v1 groups as planned", () => {
  const code = (c: SegmentPlaceCategory) => toCoarseGroup(c, "place-coarse-v1").code;
  assert.equal(PLACE_COARSE_VERSION, "place-coarse-v1");
  assert.equal(code("station"), "station_railway");
  assert.equal(code("railway"), "station_railway");
  assert.equal(code("park"), "park_water");
  assert.equal(code("water"), "park_water");
  assert.equal(code("residential"), "residential");
  assert.equal(code("commercial"), "commercial");
  for (const c of ["education", "industrial", "major_road", "other"] as const) assert.equal(code(c), "other");
  assert.equal(toCoarseGroup("outside", "place-coarse-v1").missing, true);
  assert.equal(toCoarseGroup("no_location", "place-coarse-v1").missing, true);
  assert.throws(() => toCoarseGroup("station", "place-coarse-v0"));
});

test("majority-then-group and group-then-majority can differ", () => {
  // Fine majority: residential (0.4). Grouped: station_railway 0.3 + 0.3 = 0.6.
  const shares = { station: 0.3, railway: 0.3, residential: 0.4 };
  const coarse = toCoarseShares(shares, "place-coarse-v1");
  assert.ok(Math.abs(coarse.station_railway - 0.6) < 1e-12);
  assert.equal(coarse.residential, 0.4);
  assert.equal(coarse.missing, 0);
  assert.equal(toCoarseGroup("residential", "place-coarse-v1").code, "residential");
  assert.equal(coarseMajorityAfterGrouping(shares, "place-coarse-v1")?.code, "station_railway");
  assert.equal(coarseMajorityAfterGrouping({}, "place-coarse-v1"), null);
});
