import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

Deno.serve(async (req: Request) => {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  const J = { ...cors, "Content-Type": "application/json" };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const adminClient = createClient(supabaseUrl, serviceKey);

    const { business_name, business_type, full_name, email, password, phone, redirect_to, plan, billing } = await req.json();
    if (!business_name || !full_name || !email || !password) {
      return new Response(JSON.stringify({ error: "Business name, your name, email, and password are all required" }), { status: 400, headers: J });
    }
    if (String(password).length < 6) {
      return new Response(JSON.stringify({ error: "Password must be at least 6 characters" }), { status: 400, headers: J });
    }
    // Kenyan numbers normalised to 2547XXXXXXXX / 2541XXXXXXXX; anything else kept as typed (digits and +)
    let cleanPhone: string | null = null;
    if (phone) {
      const d = String(phone).replace(/[^\d+]/g, "");
      cleanPhone = /^0[17]\d{8}$/.test(d) ? "254" + d.slice(1)
        : /^\+?254[17]\d{8}$/.test(d) ? d.replace("+", "")
        : /^[17]\d{8}$/.test(d) ? "254" + d : d.slice(0, 20) || null;
    }

    // Email verification is a platform switch (Admin > Team > Security). OFF = account is pre-confirmed
    // (works without any email service). ON = the owner must click the emailed link before signing in;
    // turn it on only after SMTP is set up in Supabase, or no one will receive the link.
    const { data: ps } = await adminClient.from("platform_settings").select("require_email_verification").eq("id", true).maybeSingle();
    const needVerify = !!(ps && ps.require_email_verification);

    const selectedPlan = plan || "Free";
    const selectedBilling = billing || "monthly";
    const { data: selected, error: selectedErr } = await adminClient.from("plan_definitions").select("plan,active,price_monthly,price_yearly").eq("plan", selectedPlan).maybeSingle();
    if (selectedErr || !selected?.active || !["monthly","yearly"].includes(selectedBilling) || (selectedPlan !== "Free" && Number(selectedBilling === "yearly" ? selected.price_yearly : selected.price_monthly) <= 0)) {
      return new Response(JSON.stringify({error:"Invalid or unavailable subscription plan"}), {status:400,headers:J});
    }
    // Create the auth user directly via the Admin API. This endpoint IS the signup flow (verify_jwt=false).
    const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
      email, password, email_confirm: !needVerify,
    });
    if (createErr) {
      const msg = /already.*registered|already.*exists/i.test(createErr.message)
        ? "This email is already registered. Please sign in instead."
        : createErr.message;
      return new Response(JSON.stringify({ error: msg }), { status: 400, headers: J });
    }
    const user = created.user;

    const { data: biz, error: bizErr } = await adminClient
      .from("businesses")
      .insert({ name: business_name, business_type: business_type || "Retail", owner_id: user.id })
      .select().single();
    if (bizErr) {
      await adminClient.auth.admin.deleteUser(user.id);
      return new Response(JSON.stringify({ error: bizErr.message }), { status: 400, headers: J });
    }

    const { error: profErr } = await adminClient.from("profiles").insert({
      id: user.id, business_id: biz.id, full_name: full_name || "", role: "admin", active: true,
    });
    if (profErr) {
      await adminClient.from("businesses").delete().eq("id", biz.id);
      await adminClient.auth.admin.deleteUser(user.id);
      return new Response(JSON.stringify({ error: profErr.message }), { status: 400, headers: J });
    }

    // Store the owner's contact next to the account. Best effort: never fail a signup over it
    // (also keeps working before the 20261024 migration adds the columns).
    await adminClient.from("businesses")
      .update({ owner_email: String(email).toLowerCase(), owner_phone: cleanPhone })
      .eq("id", biz.id);

    // Paid plan chosen at signup: the account stays locked until the M-Pesa payment is confirmed
    // (the payment functions clear pending_plan). Price/validity come from plan_definitions, never the browser.
    let pendingPlan: string | null = null;
    if (plan && plan !== "Free") {
      pendingPlan = selected.plan;
      const { error: pendingErr } = await adminClient.from("businesses")
        .update({ pending_plan: pendingPlan, pending_billing: selectedBilling }).eq("id", biz.id);
      if (pendingErr) {
        await adminClient.from("businesses").delete().eq("id", biz.id);
        await adminClient.auth.admin.deleteUser(user.id);
        return new Response(JSON.stringify({error:"Could not record subscription selection"}), {status:500,headers:J});
      }
    }

    let verificationEmailError: string | null = null;
    if (needVerify) {
      // Only send links that return to our own site
      const safeRedirect = typeof redirect_to === "string" && /^https:\/\/(dogopos\.allenotiende\.workers\.dev|dogo-pos-app\.netlify\.app|allen-otty\.github\.io\/mini-pos)\//i.test(redirect_to)
        ? redirect_to : "https://allen-otty.github.io/mini-pos/";
      const anon = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!);
      const { error: mailErr } = await anon.auth.resend({ type: "signup", email, options: { emailRedirectTo: safeRedirect } });
      if (mailErr) verificationEmailError = mailErr.message;
    }

    // Tell the super admin on Telegram (best effort, never blocks the signup)
    try {
      const tgToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
      if (tgToken) {
        const { data: links } = await adminClient.from("admin_bot_links").select("chat_id");
        const esc = (x: unknown) => String(x ?? "").replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch]!));
        const text = `\u{1F195} <b>New signup</b>\n${esc(business_name)} (${esc(business_type || "Retail")})\n${esc(full_name)} \u00b7 ${esc(email)}${cleanPhone ? " \u00b7 " + esc(cleanPhone) : ""}\nPlan: ${esc(pendingPlan ? pendingPlan + " (awaiting payment)" : "Free")}`;
        await Promise.all((links ?? []).map((l: any) => fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: l.chat_id, text, parse_mode: "HTML" }),
        }).catch(() => {})));
      }
    } catch (_) { /* ignore */ }

    return new Response(JSON.stringify({
      success: true, business_id: biz.id,
      verification_required: needVerify,
      pending_plan: pendingPlan,
      verification_email_error: verificationEmailError,
    }), { headers: J });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: J });
  }
});
