import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { createBusinessAccount, parseOnboarding } from "./onboarding.mjs";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const reply = (body: object, status: number) => Response.json(body, { status, headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  let account;
  try {
    account = parseOnboarding(await req.json());
  } catch (error) {
    return reply({ error: error instanceof SyntaxError ? "Invalid JSON" : (error as Error).message }, 400);
  }
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { status, ...body } = await createBusinessAccount(admin, account);
    return reply(body, status);
  } catch (_) {
    return reply({ error: "Signup is temporarily unavailable. Try signing in before retrying." }, 503);
  }
});
