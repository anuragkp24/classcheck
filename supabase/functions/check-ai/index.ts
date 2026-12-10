// Edge function: checks one submission with Pangram and saves the result.
// Needs the secret PANGRAM_API_KEY. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
import { createClient } from "npm:@supabase/supabase-js@2";

const PANGRAM = "https://text.external-api.pangram.com";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const key = Deno.env.get("PANGRAM_API_KEY");
  if (!key) return json({ error: "PANGRAM_API_KEY secret is not set" }, 500);
  const { submission_id } = await req.json().catch(() => ({}));
  if (!submission_id) return json({ error: "submission_id is required" }, 400);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: sub, error } = await db.from("submissions").select("id, body").eq("id", submission_id).single();
  if (error || !sub) return json({ error: "Submission not found" }, 404);
  await db.from("submissions").update({ status: "checking", check_error: null }).eq("id", sub.id);

  const fail = async (msg: string, status = 502) => {
    await db.from("submissions").update({ status: "check_failed", check_error: msg }).eq("id", sub.id);
    return json({ error: msg }, status);
  };

  const headers = { "Content-Type": "application/json", "x-api-key": key };
  const created = await fetch(`${PANGRAM}/task`, {
    method: "POST", headers, body: JSON.stringify({ text: sub.body, model: "pangram-4", public_dashboard_link: false }),
  });
  if (!created.ok) return fail(`Pangram returned ${created.status}`);
  const { task_id } = await created.json();

  let wait = 700;
  for (let i = 0; i < 40; i++) {
    await sleep(wait);
    wait = Math.min(wait * 1.4, 3000);
    const r = await fetch(`${PANGRAM}/task/${task_id}`, { headers });
    if (!r.ok) return fail(`Pangram returned ${r.status}`);
    const result = await r.json();
    if (result.stage === "STAGE_SUCCESS") {
      const ai_share = (result.fraction_ai ?? 0) + (result.fraction_ai_assisted ?? 0);
      const { data: saved } = await db.from("submissions").update({
        status: "checked", pangram: result, ai_share, prediction: result.prediction_short ?? null,
      }).eq("id", sub.id).select().single();
      return json({ submission: saved });
    }
    if (result.stage === "STAGE_FAILED") return fail("Pangram could not check this text");
  }
  return fail("Pangram took too long", 504);
});
