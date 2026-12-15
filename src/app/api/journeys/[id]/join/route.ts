import { NextResponse } from "next/server";

import { runJourneyJoin } from "@/lib/journey-join";
import { getJourney } from "@/lib/journeys";
import { createSupabaseServiceRoleClient, getAuthenticatedUser } from "@/lib/supabase/server-client.ts";
import { errorForLog } from "@/lib/error-log";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です。" }, { status: 401 });
  }

  const { id } = await params;
  const db = createSupabaseServiceRoleClient();

  try {
    const journey = await getJourney(db, user.id, id);
    if (!journey) {
      return NextResponse.json({ error: "Journeyが見つかりません。" }, { status: 404 });
    }

    const summary = await runJourneyJoin(db, journey);
    return NextResponse.json(
      {
        joinRunId: summary.joinRun.id,
        algorithmVersion: summary.joinRun.algorithmVersion,
        listeningEventCount: summary.listeningEventCount,
        locationSampleCount: summary.locationSampleCount,
        joinedCount: summary.joinedCount,
        startUnknownCount: summary.startUnknownCount,
      },
      { status: 201 },
    );
  } catch (cause) {
    console.error("Failed to join timeline for journey", errorForLog(cause));
    return NextResponse.json(
      { error: "Journeyの結合処理に失敗しました。" },
      { status: 500 },
    );
  }
}
