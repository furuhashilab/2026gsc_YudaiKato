"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import {
  formatTimeOfDay,
  insertSegmentAt,
  isTransportMode,
  resolveTimeOfDay,
  sessionTimelineBounds,
  splitTimelineAt,
  TRANSPORT_MODE_HINT,
  TRANSPORT_MODE_LABELS,
  TRANSPORT_MODES,
  validateTimeline,
} from "@/lib/transport-segments";
import type { TransportMode, TransportTimelineItem } from "@/lib/transport-segments";

import { fetchJourneyAnnotations, formatClock, formatTrackTime, requestJson } from "../../annotations-client.ts";
import type { JourneyAnnotations } from "../../annotations-client.ts";
import { TRANSPORT_MODE_COLORS, TransportMap } from "./transport-map.tsx";

/** 編集中の1区間。modeが""は未選択（保存前に選んでもらう）。keyはReact用の安定キー。 */
type EditorItem = {
  key: string;
  id?: string;
  mode: TransportMode | "";
  startedAt: string;
  endedAt: string | null;
  source: "live" | "post" | "new";
};

type Props = { journeyId: string };

let keyCounter = 0;
const nextKey = () => `item-${(keyCounter += 1)}`;

function toEditorItems(segments: JourneyAnnotations["transportSegments"]): EditorItem[] {
  return segments.map((segment) => ({
    key: nextKey(),
    id: segment.id,
    mode: segment.mode,
    startedAt: segment.startedAt,
    endedAt: segment.endedAt,
    source: segment.source,
  }));
}

/**
 * 移動手段の事後修正画面。曲一覧（再生開始時刻つき）と地図の軌跡を同じ画面に並べ、
 * 「どの曲の途中で乗り換えたか」から区間の境界を決められるようにする。
 */
export function TransportEditor({ journeyId }: Props) {
  const [data, setData] = useState<JourneyAnnotations | null>(null);
  const [items, setItems] = useState<EditorItem[]>([]);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<{ kind: "idle" | "saving" | "saved" | "error"; message?: string }>(
    { kind: "idle" },
  );
  const [dirty, setDirty] = useState(false);
  const [nowMs] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    fetchJourneyAnnotations(journeyId, { includeGps: true })
      .then((annotations) => {
        if (cancelled) return;
        setData(annotations);
        setItems(toEditorItems(annotations.transportSegments));
      })
      .catch((cause: unknown) => {
        if (!cancelled) setLoadError(cause instanceof Error ? cause.message : "読み込みに失敗しました。");
      });
    return () => {
      cancelled = true;
    };
  }, [journeyId]);

  const bounds = useMemo(
    () => (data ? sessionTimelineBounds(data.session, nowMs) : null),
    [data, nowMs],
  );

  const updateItems = useCallback((next: EditorItem[]) => {
    setItems(next);
    setDirty(true);
    setSaveState({ kind: "idle" });
  }, []);

  const validation = useMemo(() => {
    if (!bounds) return null;
    if (items.some((item) => item.mode === "")) {
      return { ok: false as const, error: "移動手段が未選択の区間があります。" };
    }
    return validateTimeline(
      items.map((item): TransportTimelineItem => ({
        ...(item.id ? { id: item.id } : {}),
        mode: item.mode as TransportMode,
        startedAt: item.startedAt,
        endedAt: item.endedAt,
      })),
      bounds,
    );
  }, [items, bounds]);

  const tracks = useMemo(() => data?.tracks ?? [], [data]);
  const selectedTrack = tracks.find((track) => track.listeningEventId === selectedTrackId) ?? null;
  const highlight = useMemo(() => {
    if (!selectedTrack || !bounds || !selectedTrack.startTimeKnown) return null;
    const startMs = Date.parse(selectedTrack.startedAt);
    const index = tracks.indexOf(selectedTrack);
    const fallbackEnd = tracks[index + 1] ? Date.parse(tracks[index + 1].startedAt) : bounds.endMs;
    const endMs = selectedTrack.estimatedEndedAt ? Date.parse(selectedTrack.estimatedEndedAt) : fallbackEnd;
    return { startMs, endMs: Math.max(endMs, startMs + 1) };
  }, [selectedTrack, tracks, bounds]);

  const mapItems = useMemo(
    () => items.map((item) => ({ mode: item.mode === "" ? null : item.mode, startedAt: item.startedAt, endedAt: item.endedAt })),
    [items],
  );
  const gpsPoints = useMemo(() => data?.gpsPoints ?? [], [data]);

  /** 曲の開始時刻を乗り換え時刻にする（その時刻を含む区間を分割、隙間なら区間を追加）。 */
  const transferAt = useCallback((atIso: string) => {
    if (!bounds) return;
    const atMs = Date.parse(atIso);
    const split = splitTimelineAt(items, atMs, (target, splitIso) => ({
      key: nextKey(),
      mode: "" as const,
      startedAt: splitIso,
      endedAt: target.endedAt,
      source: "new" as const,
    }));
    if (split) {
      // 分割された前半はidが外れ、保存時に新しい区間（source=post）として扱われる。
      updateItems(split.map((item) => (item.id ? item : { ...item, source: "new" as const })));
      return;
    }
    const inserted = insertSegmentAt(items, atMs, bounds.endMs, (startedAt, endedAt) => ({
      key: nextKey(),
      mode: "" as const,
      startedAt,
      endedAt,
      source: "new" as const,
    }));
    if (inserted) updateItems(inserted);
  }, [items, bounds, updateItems]);

  const patchItem = (key: string, patch: Partial<EditorItem>) => {
    updateItems(items.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  };

  const changeTime = (item: EditorItem, field: "startedAt" | "endedAt", value: string) => {
    const current = item[field];
    const referenceMs = current ? Date.parse(current) : (bounds?.endMs ?? Date.now());
    const resolved = resolveTimeOfDay(value, referenceMs);
    if (resolved === null) return;
    patchItem(item.key, { [field]: new Date(resolved).toISOString() });
  };

  const addSegmentAtEnd = () => {
    if (!bounds) return;
    const lastEnd = items.reduce<number | null>((latest, item) => {
      const endMs = item.endedAt ? Date.parse(item.endedAt) : Date.parse(item.startedAt);
      return latest === null ? endMs : Math.max(latest, endMs);
    }, null);
    const startMs = lastEnd ?? bounds.startMs;
    const endMs = Math.max(bounds.endMs, startMs + 60_000);
    updateItems([...items, {
      key: nextKey(),
      mode: "",
      startedAt: new Date(startMs).toISOString(),
      endedAt: new Date(endMs).toISOString(),
      source: "new",
    }]);
  };

  const save = async () => {
    if (!data || !validation?.ok) return;
    setSaveState({ kind: "saving" });
    try {
      const response = await requestJson<{ segments: JourneyAnnotations["transportSegments"] }>(
        `/api/recording-sessions/${data.session.id}/transport-segments`,
        { method: "PUT", body: { segments: validation.items } },
      );
      setItems(toEditorItems(response.segments));
      setDirty(false);
      setSaveState({ kind: "saved" });
    } catch (cause) {
      setSaveState({ kind: "error", message: cause instanceof Error ? cause.message : "保存に失敗しました。" });
    }
  };

  const reset = () => {
    if (!data) return;
    setItems(toEditorItems(data.transportSegments));
    setDirty(false);
    setSaveState({ kind: "idle" });
  };

  if (loadError) return <p className="error" role="alert"><strong>エラー:</strong> {loadError}</p>;
  if (!data || !bounds) return <p className="summary">読み込み中…</p>;
  if (!data.extendedCollection) {
    return <p className="notice">この記録は移動手段の記録に対応していません。</p>;
  }
  if (data.session.status === "recording") {
    return <p className="notice">記録中です。移動手段は記録画面で切り替えてください。</p>;
  }

  return (
    <>
      <p className="summary">
        記録：{formatClock(new Date(bounds.startMs).toISOString())}〜{formatClock(new Date(bounds.endMs).toISOString())}。
        曲を選ぶと地図の該当区間が黄色で強調されます。「この曲から乗り換え」で、曲の再生開始時刻を区間の境界にできます。
        {TRANSPORT_MODE_HINT}
      </p>

      <section>
        {gpsPoints.length === 0 && <p className="notice">表示できる位置情報がありません。</p>}
        <TransportMap points={gpsPoints} items={mapItems} highlight={highlight} />
        <ul className="transport-legend" aria-label="凡例">
          {TRANSPORT_MODES.map((mode) => (
            <li key={mode}>
              <span className="legend-swatch" style={{ background: TRANSPORT_MODE_COLORS[mode] }} />
              {TRANSPORT_MODE_LABELS[mode]}
            </li>
          ))}
          <li><span className="legend-swatch legend-unknown" />未回答</li>
          <li><span className="legend-swatch legend-highlight" />選択中の曲</li>
        </ul>
      </section>

      <section className="transport-editor-columns">
        <div>
          <h2>曲一覧</h2>
          {tracks.length === 0 ? (
            <p className="summary">この記録には曲がありません。</p>
          ) : (
            <ol className="transport-track-list">
              {tracks.map((track) => (
                <li
                  key={track.listeningEventId}
                  className={track.listeningEventId === selectedTrackId ? "is-selected" : ""}
                >
                  <button
                    type="button"
                    className="track-select"
                    aria-pressed={track.listeningEventId === selectedTrackId}
                    onClick={() => setSelectedTrackId(
                      track.listeningEventId === selectedTrackId ? null : track.listeningEventId,
                    )}
                  >
                    <span className="song-time">{formatTrackTime(track)}</span>
                    <strong>{track.trackName}</strong>
                    <span className="summary">{track.artistName}</span>
                  </button>
                  {/* 開始時刻が不明な曲は、乗り換えの境界に使える時刻が無いので押せないようにする。 */}
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => transferAt(track.startedAt)}
                    disabled={!track.startTimeKnown}
                  >
                    この曲から乗り換え
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div>
          <h2>移動手段の区間</h2>
          {items.length === 0 && <p className="summary">区間がありません（未回答）。</p>}
          <ol className="transport-rows">
            {items.map((item, index) => {
              const isLast = index === items.length - 1;
              return (
                <li key={item.key} className="transport-row">
                  <span
                    className="legend-swatch"
                    style={{ background: item.mode ? TRANSPORT_MODE_COLORS[item.mode] : undefined }}
                  />
                  <label>
                    手段
                    <select
                      value={item.mode}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (isTransportMode(value)) patchItem(item.key, { mode: value });
                      }}
                    >
                      <option value="" disabled>選択してください</option>
                      {TRANSPORT_MODES.map((mode) => (
                        <option key={mode} value={mode}>{TRANSPORT_MODE_LABELS[mode]}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    開始
                    <input
                      type="time"
                      step={1}
                      value={formatTimeOfDay(Date.parse(item.startedAt), true)}
                      onChange={(event) => changeTime(item, "startedAt", event.target.value)}
                    />
                  </label>
                  <label>
                    終了
                    {item.endedAt === null ? (
                      <span className="summary">不明</span>
                    ) : (
                      <input
                        type="time"
                        step={1}
                        value={formatTimeOfDay(Date.parse(item.endedAt), true)}
                        onChange={(event) => changeTime(item, "endedAt", event.target.value)}
                      />
                    )}
                  </label>
                  {isLast && item.endedAt === null && (
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => patchItem(item.key, {
                        endedAt: new Date(Math.max(bounds.endMs, Date.parse(item.startedAt) + 60_000)).toISOString(),
                      })}
                    >
                      記録終了までにする
                    </button>
                  )}
                  {item.source !== "new" && (
                    <span className="source-tag">{item.source === "live" ? "記録中に入力" : "修正済み"}</span>
                  )}
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => updateItems(items.filter((candidate) => candidate.key !== item.key))}
                  >
                    削除
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="actions">
            <button type="button" className="secondary-button" onClick={addSegmentAtEnd}>区間を追加</button>
          </div>

          {validation && !validation.ok && <p className="notice">{validation.error}</p>}
          <div className="actions">
            <button
              type="button"
              onClick={() => void save()}
              disabled={!dirty || !validation?.ok || saveState.kind === "saving"}
            >
              {saveState.kind === "saving" ? "保存中…" : "保存する"}
            </button>
            <button type="button" className="secondary-button" onClick={reset} disabled={!dirty}>
              変更を取り消す
            </button>
          </div>
          {saveState.kind === "saved" && <p className="notice">保存しました。</p>}
          {saveState.kind === "error" && (
            <p className="error" role="alert"><strong>エラー:</strong> {saveState.message}</p>
          )}
        </div>
      </section>

      <div className="actions">
        <a href={`/journey/${journeyId}/result`}>記録結果に戻る</a>
      </div>
    </>
  );
}
