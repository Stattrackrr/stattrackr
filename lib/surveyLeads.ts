import type { SupabaseClient } from '@supabase/supabase-js';
import { boardPath, isVisitorId, type BoardAnswers } from '@/lib/boardLink';

const TABLE = 'home_survey_responses';

const STEP_RANK: Record<string, number> = {
  started: 0, q1: 1, q2: 2, q3: 3, q4: 4, q5: 5, q6: 6,
  email_prompt: 7, email: 8, offer: 9, board_emailed: 10, pro: 11, free: 11,
};

/**
 * Put an email on a survey row that doesn't have one yet (from checkout, signup or the
 * "email me my board" box). An email already on the row is never overwritten.
 */
export async function attachSurveyEmail(
  supabase: SupabaseClient,
  visitorId: string | null | undefined,
  email: string | null | undefined
): Promise<void> {
  if (!isVisitorId(visitorId) || !email) return;
  const { error } = await supabase
    .from(TABLE)
    .update({ email: email.trim().toLowerCase(), updated_at: new Date().toISOString() })
    .eq('visitor_id', visitorId)
    .is('email', null);
  if (error) console.error('[survey-leads] attach email failed:', error.message);
}

/**
 * Record an "email me my board" lead on the visitor's survey row (creating the row if the
 * survey save hasn't landed yet). Returns the answers to build the email from.
 */
export async function recordBoardEmailed(
  supabase: SupabaseClient,
  visitorId: string,
  email: string,
  fallback: BoardAnswers
): Promise<BoardAnswers> {
  const now = new Date().toISOString();
  const { data: row, error } = await supabase
    .from(TABLE)
    .select('id, email, sports, stats, goal, last_step')
    .eq('visitor_id', visitorId)
    .maybeSingle();
  if (error) throw new Error(`Survey lookup failed: ${error.message}`);

  if (!row) {
    const insert = await supabase.from(TABLE).insert({
      visitor_id: visitorId,
      email,
      sports: fallback.sports,
      stats: fallback.stats,
      goal: fallback.goal ?? null,
      last_step: 'board_emailed',
      created_at: now,
      updated_at: now,
    });
    if (!insert.error) return fallback;
    if (insert.error.code !== '23505') throw new Error(`Survey insert failed: ${insert.error.message}`);
    // Raced with the survey save: fall through to update it.
    return recordBoardEmailed(supabase, visitorId, email, fallback);
  }

  const keepStep = (STEP_RANK[row.last_step ?? ''] ?? 0) > STEP_RANK.board_emailed;
  const patch: Record<string, unknown> = { updated_at: now, exited_at: null };
  if (!row.email) patch.email = email;
  if (!keepStep) patch.last_step = 'board_emailed';
  const { error: updateError } = await supabase.from(TABLE).update(patch).eq('id', row.id);
  if (updateError) throw new Error(`Survey update failed: ${updateError.message}`);

  return {
    sports: row.sports?.length ? row.sports : fallback.sports,
    stats: row.stats?.length ? row.stats : fallback.stats,
    goal: row.goal ?? fallback.goal,
  };
}

const SPORT_LABEL: Record<string, string> = {
  nba: 'NBA', nbl: 'NBL', afl: 'AFL', soccer: 'Soccer', atp: 'ATP', wta: 'WTA',
};
const STAT_LABEL: Record<string, string> = {
  opponent: 'opponent breakdowns', advanced: 'advanced stats', form: 'player form', ai: 'AI models',
};

function listText(ids: string[], labels: Record<string, string>, all: string, allCount: number) {
  const names = ids.map((id) => labels[id]).filter(Boolean);
  if (names.length === 0 || names.length >= allCount) return all;
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export async function sendBoardEmail(opts: {
  to: string;
  answers: BoardAnswers;
  visitorId: string;
  appUrl: string;
}): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn('[survey-leads] RESEND_API_KEY not set; board email not sent');
    return;
  }
  const { Resend } = await import('resend');
  const from = process.env.RESEND_FROM_EMAIL
    ? `StatTrackr <${process.env.RESEND_FROM_EMAIL}>`
    : 'StatTrackr <onboarding@resend.dev>';
  const sports = listText(opts.answers.sports, SPORT_LABEL, 'every sport', 6);
  const stats = listText(opts.answers.stats, STAT_LABEL, 'every stat', 4);
  const link = `${opts.appUrl}${boardPath(opts.answers, opts.visitorId)}`;
  const { error } = await new Resend(apiKey).emails.send({
    from,
    to: opts.to,
    subject: 'Your StatTrackr board',
    html: `<p>Here's the board we built from your answers: <strong>${sports}</strong>, with <strong>${stats}</strong>.</p>
<p><a href="${link}">Open your board</a></p>
<p>Pro unlocks every row, for $20 AUD a month. Cancel anytime.</p>
<p style="color:#888;font-size:12px">You're getting this because you asked StatTrackr to email you your board.</p>`,
  });
  if (error) throw new Error(`Resend failed: ${error.message}`);
}
