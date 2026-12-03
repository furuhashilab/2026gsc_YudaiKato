import assert from "node:assert/strict";
import test from "node:test";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  getResearchConsentStatus,
  recordResearchConsent,
  withdrawResearchConsent,
} from "./research-consents.ts";

type Row = { id: string; user_id: string; event_type: string; version: string; created_at: string };

/**
 * consent_eventsに対して実装側が実際に発行する2種類のチェーンだけを再現する、
 * 最小限のインメモリfake。
 *  - select().eq().order().limit().maybeSingle()
 *  - insert(...).select().single()
 */
function createFakeClient(initialRows: Row[] = []) {
  const rows: Row[] = [...initialRows];
  let idCounter = 0;

  const client = {
    from(table: string) {
      assert.equal(table, "consent_events");
      return {
        select() {
          return {
            eq(column: keyof Row, value: string) {
              const filtered = rows.filter((row) => row[column] === value);
              return {
                order() {
                  const sorted = [...filtered].sort((a, b) => b.created_at.localeCompare(a.created_at));
                  return {
                    limit(count: number) {
                      const limited = sorted.slice(0, count);
                      return {
                        async maybeSingle() {
                          return { data: limited[0] ?? null, error: null };
                        },
                      };
                    },
                  };
                },
              };
            },
          };
        },
        insert(values: { user_id: string; event_type: string; version: string }) {
          idCounter += 1;
          const row: Row = {
            id: `generated-${idCounter}`,
            user_id: values.user_id,
            event_type: values.event_type,
            version: values.version,
            // insert順でcreated_atが単調増加するようにする(実DBはトリガーでnow()を入れる)。
            created_at: new Date(2026, 0, 1, 0, 0, idCounter).toISOString(),
          };
          rows.push(row);
          return {
            select() {
              return {
                async single() {
                  return { data: row, error: null };
                },
              };
            },
          };
        },
      };
    },
  };

  return { client: client as unknown as SupabaseClient, rows };
}

const USER_ID = "11111111-1111-1111-1111-111111111111";

test("一度も同意したことがなければ未同意かつ再同意が必要", async () => {
  const { client } = createFakeClient();
  const status = await getResearchConsentStatus(client, USER_ID);
  assert.equal(status.consented, false);
  assert.equal(status.needsReconsent, true);
  assert.equal(status.latestEvent, null);
});

test("現行バージョンへのgrantedが最新なら同意済み", async () => {
  const { client } = createFakeClient([
    { id: "e1", user_id: USER_ID, event_type: "granted", version: "v1", created_at: "2026-01-01T00:00:00Z" },
  ]);
  const status = await getResearchConsentStatus(client, USER_ID);
  assert.equal(status.consented, true);
  assert.equal(status.needsReconsent, false);
  assert.equal(status.latestEvent?.version, "v1");
});

test("recordResearchConsentは現行バージョンへの同意が最新なら新規イベントを追加しない(冪等)", async () => {
  const { client, rows } = createFakeClient([
    { id: "e1", user_id: USER_ID, event_type: "granted", version: "v1", created_at: "2026-01-01T00:00:00Z" },
  ]);
  const result = await recordResearchConsent(client, USER_ID);
  assert.equal(result.id, "e1");
  assert.equal(rows.length, 1, "既にgranted済みなら新規行を追加しない");
});

test("recordResearchConsentは未同意なら新規にgrantedイベントを追加する", async () => {
  const { client, rows } = createFakeClient();
  const result = await recordResearchConsent(client, USER_ID);
  assert.equal(result.eventType, "granted");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].event_type, "granted");
});

test("withdrawResearchConsentは一度も同意していなければ何もせずnullを返す(冪等)", async () => {
  const { client, rows } = createFakeClient();
  const result = await withdrawResearchConsent(client, USER_ID);
  assert.equal(result, null);
  assert.equal(rows.length, 0);
});

test("withdrawResearchConsentはgranted中なら撤回イベントを1件だけ追加する", async () => {
  const { client, rows } = createFakeClient([
    { id: "e1", user_id: USER_ID, event_type: "granted", version: "v1", created_at: "2026-01-01T00:00:00Z" },
  ]);
  const result = await withdrawResearchConsent(client, USER_ID);
  assert.equal(result?.eventType, "withdrawn");
  assert.equal(result?.version, "v1", "何に対する撤回かがわかるよう、撤回対象のバージョンを引き継ぐ");
  assert.equal(rows.length, 2);
});

test("withdrawResearchConsentは既に撤回済みなら重複して追加しない(冪等)", async () => {
  const { client, rows } = createFakeClient([
    { id: "e1", user_id: USER_ID, event_type: "granted", version: "v1", created_at: "2026-01-01T00:00:00Z" },
    { id: "e2", user_id: USER_ID, event_type: "withdrawn", version: "v1", created_at: "2026-01-02T00:00:00Z" },
  ]);
  const result = await withdrawResearchConsent(client, USER_ID);
  assert.equal(result?.id, "e2");
  assert.equal(rows.length, 2, "既にwithdrawnなら新規行を追加しない");
});

test("extended data collection (mood/transport/weather) is enabled only when the current version is v2", async () => {
  const { isExtendedDataCollectionEnabled, EXTENDED_COLLECTION_CONSENT_VERSION } = await import("./types.ts");
  assert.equal(EXTENDED_COLLECTION_CONSENT_VERSION, "v2");
  assert.equal(isExtendedDataCollectionEnabled("v1"), false);
  assert.equal(isExtendedDataCollectionEnabled("v2"), true);
});

test("v3: P1 features stay enabled from v2 onward, ListenBrainz ingestion only from v3", async () => {
  const types = await import("./types.ts");
  assert.deepEqual([...types.ALLOWED_CONSENT_VERSIONS], ["v1", "v2", "v3"]);
  assert.equal(types.isExtendedDataCollectionEnabled("v3"), true);
  assert.equal(types.isListenBrainzSourceEnabled("v1"), false);
  assert.equal(types.isListenBrainzSourceEnabled("v2"), false);
  assert.equal(types.isListenBrainzSourceEnabled("v3"), true);
  assert.equal(types.isConsentVersionAtLeast("v3", "v2"), true);
  assert.equal(types.isConsentVersionAtLeast("v2", "v3"), false);
});
