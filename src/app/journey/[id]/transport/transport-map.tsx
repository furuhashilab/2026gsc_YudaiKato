"use client";

import { useEffect, useRef } from "react";
import { LngLatBounds, Map as MapLibreMap, setWorkerUrl } from "maplibre-gl";
import type { AddLayerObject, GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

import { modeAtTime, TRANSPORT_MODES } from "@/lib/transport-segments";
import type { TransportMode } from "@/lib/transport-segments";

// journey-map-view.tsxと同じ理由（Turbopackでのworker解決）で、同梱Workerを直接指定する。
setWorkerUrl("/maplibre-gl-worker.mjs");

const MAP_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
const DEFAULT_CENTER: [number, number] = [139.7671, 35.6812];
/** これ以上離れた連続サンプルは線でつながない（journey-map-viewのGPS_TRACK_GAP_MSと同じ）。 */
const GAP_MS = 60_000;

export const TRANSPORT_MODE_COLORS: Record<TransportMode, string> = {
  walk: "#248354",
  bicycle: "#b07d00",
  train: "#1f5fbf",
  bus: "#8a3fb5",
  car: "#c43a3a",
  other: "#526071",
};
const UNKNOWN_COLOR = "#b8c0cc";

export type MapPoint = { t: string; lon: number; lat: number };
export type MapTimelineItem = { mode: TransportMode | null; startedAt: string; endedAt: string | null };

type Props = {
  points: MapPoint[];
  /** 編集中のタイムライン（保存前でも地図の色に反映する）。modeがnullの区間は未選択。 */
  items: MapTimelineItem[];
  /** 曲一覧で選んだ曲の区間。地図上で太線で強調する。 */
  highlight: { startMs: number; endMs: number } | null;
};

type Feature = {
  type: "Feature";
  geometry: { type: "LineString"; coordinates: [number, number][] } | { type: "Point"; coordinates: [number, number] };
  properties: Record<string, string>;
};
type FeatureCollection = { type: "FeatureCollection"; features: Feature[] };

const empty = (): FeatureCollection => ({ type: "FeatureCollection", features: [] });

/** 位置サンプルを、その時刻の移動手段ごとの連続した線に分ける。 */
function buildModeLines(points: MapPoint[], items: MapTimelineItem[]): FeatureCollection {
  const decided = items.filter((item): item is MapTimelineItem & { mode: TransportMode } => item.mode !== null);
  const features: Feature[] = [];
  let run: [number, number][] = [];
  let runMode: string | null = null;
  let previousMs: number | null = null;

  const flush = () => {
    if (run.length >= 2 && runMode !== null) {
      features.push({ type: "Feature", geometry: { type: "LineString", coordinates: run }, properties: { mode: runMode } });
    }
  };

  for (const point of points) {
    const ms = Date.parse(point.t);
    const mode = modeAtTime(decided, ms) ?? "unknown";
    const position: [number, number] = [point.lon, point.lat];
    const gap = previousMs !== null && ms - previousMs >= GAP_MS;
    if (mode !== runMode || gap) {
      // 手段の切り替わりでは線が途切れないよう、直前の点を次の線の始点にも使う。
      const carry = !gap && run.length > 0 ? [run[run.length - 1]] : [];
      flush();
      run = [...carry, position];
      runMode = mode;
    } else {
      run.push(position);
    }
    previousMs = ms;
  }
  flush();
  return { type: "FeatureCollection", features };
}

function buildHighlight(points: MapPoint[], highlight: Props["highlight"]): FeatureCollection {
  if (!highlight) return empty();
  const inRange = points
    .filter((point) => {
      const ms = Date.parse(point.t);
      return ms >= highlight.startMs && ms < highlight.endMs;
    })
    .map((point): [number, number] => [point.lon, point.lat]);
  if (inRange.length === 0) return empty();
  const geometry: Feature["geometry"] = inRange.length === 1
    ? { type: "Point", coordinates: inRange[0] }
    : { type: "LineString", coordinates: inRange };
  return { type: "FeatureCollection", features: [{ type: "Feature", geometry, properties: {} }] };
}

/** 各区間の開始時刻に最も近い位置サンプルに、乗り換え地点のマーカーを置く。 */
function buildBoundaries(points: MapPoint[], items: MapTimelineItem[]): FeatureCollection {
  if (points.length === 0) return empty();
  const times = points.map((point) => Date.parse(point.t));
  const features: Feature[] = items.map((item) => {
    const targetMs = Date.parse(item.startedAt);
    let bestIndex = 0;
    for (let index = 1; index < times.length; index += 1) {
      if (Math.abs(times[index] - targetMs) < Math.abs(times[bestIndex] - targetMs)) bestIndex = index;
    }
    return {
      type: "Feature",
      geometry: { type: "Point", coordinates: [points[bestIndex].lon, points[bestIndex].lat] },
      properties: { mode: item.mode ?? "unknown" },
    };
  });
  return { type: "FeatureCollection", features };
}

/** maplibre-glはExpressionSpecificationを直接exportしていないため、レイヤー定義の型から取り出す。 */
type LineColor = NonNullable<Extract<AddLayerObject, { type: "line" }>["paint"]>["line-color"];

/** 区間のmodeプロパティから色を引く式（未回答・未選択は灰色）。 */
const modeColorExpression = [
  "match", ["get", "mode"],
  ...TRANSPORT_MODES.flatMap((mode) => [mode, TRANSPORT_MODE_COLORS[mode]]),
  UNKNOWN_COLOR,
] as unknown as LineColor;

export function TransportMap({ points, items, highlight }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const loadedRef = useRef(false);
  const latestRef = useRef({ points, items, highlight });

  // 地図は位置サンプルが変わったときだけ作り直す（編集操作のたびに再生成しない）。
  useEffect(() => {
    if (!containerRef.current) return;
    const map = new MapLibreMap({
      container: containerRef.current,
      style: MAP_STYLE_URL,
      center: DEFAULT_CENTER,
      zoom: 11,
    });
    mapRef.current = map;
    loadedRef.current = false;

    map.on("load", () => {
      const current = latestRef.current;
      map.addSource("mode-lines", { type: "geojson", data: buildModeLines(current.points, current.items) });
      map.addSource("highlight", { type: "geojson", data: buildHighlight(current.points, current.highlight) });
      map.addSource("boundaries", { type: "geojson", data: buildBoundaries(current.points, current.items) });
      map.addLayer({
        id: "highlight-line",
        type: "line",
        source: "highlight",
        filter: ["==", ["geometry-type"], "LineString"],
        paint: { "line-color": "#ffbd59", "line-width": 12, "line-opacity": 0.85 },
      });
      map.addLayer({
        id: "highlight-point",
        type: "circle",
        source: "highlight",
        filter: ["==", ["geometry-type"], "Point"],
        paint: { "circle-color": "#ffbd59", "circle-radius": 10 },
      });
      map.addLayer({
        id: "mode-lines",
        type: "line",
        source: "mode-lines",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": modeColorExpression, "line-width": 5 },
      });
      map.addLayer({
        id: "boundaries",
        type: "circle",
        source: "boundaries",
        paint: {
          "circle-radius": 7,
          "circle-color": "#ffffff",
          "circle-stroke-width": 3,
          "circle-stroke-color": modeColorExpression,
        },
      });

      if (current.points.length > 0) {
        const bounds = new LngLatBounds();
        for (const point of current.points) bounds.extend([point.lon, point.lat]);
        map.fitBounds(bounds, { padding: 32, maxZoom: 17, duration: 0 });
      }
      loadedRef.current = true;
    });

    return () => {
      loadedRef.current = false;
      mapRef.current = null;
      map.remove();
    };
  }, [points]);

  useEffect(() => {
    latestRef.current = { points, items, highlight };
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    (map.getSource("mode-lines") as GeoJSONSource | undefined)?.setData(buildModeLines(points, items));
    (map.getSource("boundaries") as GeoJSONSource | undefined)?.setData(buildBoundaries(points, items));
    (map.getSource("highlight") as GeoJSONSource | undefined)?.setData(buildHighlight(points, highlight));
  }, [points, items, highlight]);

  return <div ref={containerRef} className="map-canvas transport-map" />;
}
