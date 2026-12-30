import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// Lets the primary platform owner (see platform_admins table) list all businesses on the
// platform and switch their active view/test context to any of them. Once
// switched, current_business_id() (used by every RLS policy) returns the target
// business's id for this user, so the whole app transparently operates against
// that business's data - for testing/support purposes only.

Deno.serve(async (req: Request) => {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
  };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: cors });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return new Response(JSON.stringify({ error: "Missing authorization" }), { status: 401, headers: { ...cors, "Content-Type": "application/json" } });

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

    const callerClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: userErr } = await callerClient.auth.getUser();
    if (userErr || !user) return new Response(JSON.stringify({ error: "Invalid session" }), { status: 401, headers: { ...cors, "Content-Type": "application/json" } });

    const adminClient = createClient(supabaseUrl, serviceKey);

    const { data: platformAdmin, error: platformLookupError } = await adminClient.from("platform_admins").select("user_id,is_primary_owner").eq("user_id", user.id).maybeSingle();
    if (platformLookupError) throw platformLookupError;
    if (platformAdmin?.is_primary_owner !== true) {
      return new Response(JSON.stringify({ error: "Primary platform owner required" }), { status: 403, headers: { ...cors, "Content-Type": "application/json" } });
    }

    let body;
    try { body = await req.json(); } catch { return new Response(JSON.stringify({ error: "Invalid JSON" }), { status: 400, headers: cors }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return new Response(JSON.stringify({ error: "Invalid request" }), { status: 400, headers: cors });

    if (body.action === "list") {
      const { data: businesses, error: businessesError } = await adminClient.from("businesses").select("id, name, business_type").eq("active", true).order("name");
      const { data: active, error: activeError } = await adminClient.from("platform_active_business").select("business_id").eq("user_id", user.id).maybeSingle();
      if (businessesError || activeError) throw businessesError || activeError;
      return new Response(JSON.stringify({ success: true, businesses: businesses || [], active_business_id: active?.business_id || null }), { headers: { ...cors, "Content-Type": "application/json" } });
    }

    if (body.action === "switch") {
      const { business_id } = body;
      if (typeof business_id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(business_id)) return new Response(JSON.stringify({ error: "Choose a valid business" }), { status: 400, headers: { ...cors, "Content-Type": "application/json" } });
      const { data: biz, error: businessLookupError } = await adminClient.from("businesses").select("id, name, active").eq("id", business_id).maybeSingle();
      if (businessLookupError) throw businessLookupError;
      if (!biz) return new Response(JSON.stringify({ error: "Business not found" }), { status: 404, headers: { ...cors, "Content-Type": "application/json" } });
      if (biz.active !== true) return new Response(JSON.stringify({ error: "Reactivate this business before switching workspace" }), { status: 409, headers: cors });
      const { error } = await adminClient.from("platform_active_business").upsert({ user_id: user.id, business_id, updated_at: new Date().toISOString() });
      if (error) throw error;
      return new Response(JSON.stringify({ success: true, business: biz }), { headers: { ...cors, "Content-Type": "application/json" } });
    }

    if (body.action === "clear") {
      const { error } = await adminClient.from("platform_active_business").delete().eq("user_id", user.id);
      if (error) throw error;
      return new Response(JSON.stringify({ success: true }), { headers: { ...cors, "Content-Type": "application/json" } });
    }

    return new Response(JSON.stringify({ error: "Unknown action" }), { status: 400, headers: { ...cors, "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ error: "Workspace switch is temporarily unavailable" }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
  }
});
