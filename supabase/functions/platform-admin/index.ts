import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {readPlatformSettings,savePlatformSettings,linkedAdminChat,telegramRequest} from "./settings.mjs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };

Deno.serve(async (req: Request) => {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  const headers = { ...cors, ...JSON_HEADERS };

  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ success: false, error: "Method not allowed" }), { status: 405, headers });
  }

  const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers });
  const fail = (error: string, status = 400) =>
    new Response(JSON.stringify({ success: false, error }), { status, headers });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return fail("Missing authorization", 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!supabaseUrl || !serviceKey || !anonKey) return fail("Platform admin service is not configured", 503);

    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userErr } = await callerClient.auth.getUser();
    if (userErr || !user) return fail("Invalid session", 401);

    const adminClient = createClient(supabaseUrl, serviceKey);
    const { data: platformAdmin, error: adminLookupError } = await adminClient
      .from("platform_admins")
      .select("user_id,is_primary_owner")
      .eq("user_id", user.id)
      .maybeSingle();

    if (adminLookupError) throw adminLookupError;
    if (platformAdmin?.is_primary_owner !== true) return fail("Not authorized - Primary platform owner only", 403);

    let body: any;
    try {
      body = await req.json();
    } catch {
      return fail("Invalid JSON request body");
    }
    const action = typeof body?.action === "string" ? body.action : "";
    const payload = body?.payload && typeof body.payload === "object" ? body.payload : {};

    if(action==="platform_settings_read")return ok(await readPlatformSettings(adminClient));
    if(action==="platform_settings_save")return ok(await savePlatformSettings(adminClient,payload.settings));
    if(action==="telegram_linked_chat")return ok(await linkedAdminChat(adminClient,user.id));
    if(action==="telegram_request")return ok(await telegramRequest(adminClient,user.id,payload));

    if (action === "list_businesses") {
      const { data, error } = await adminClient
        .from("businesses")
        .select("*, profiles(count)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return ok(data || []);
    }

    if (action === "stats") {
      const { data, error } = await adminClient.from("platform_stats").select("*").single();
      if (error) throw error;
      return ok(data);
    }

    if (action === "global_search") {
      const rawQuery = String(payload.query || "").trim();
      const query = rawQuery
        .replace(/[^a-zA-Z0-9@.+\-\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);
      if (query.length < 2) return fail("Enter at least 2 letters or numbers to search.");

      const pattern = "%" + query + "%";
      const businessFields = "id,name,business_type,location,owner_email,owner_phone,active,subscription_plan,subscription_status,created_at";
      const [businessRes, profileRes, salesRes, ledgerRes, subscriptionRes, requestRes, exactBusinessRes] = await Promise.all([
        adminClient.from("businesses").select(businessFields)
          .or("name.ilike." + pattern + ",owner_email.ilike." + pattern + ",owner_phone.ilike." + pattern + ",location.ilike." + pattern)
          .order("created_at", { ascending: false }).limit(10),
        adminClient.from("profiles").select("id,business_id,full_name,role,active,last_seen_at,last_seen_platform")
          .ilike("full_name", pattern).order("created_at", { ascending: false }).limit(10),
        adminClient.from("sales").select("id,business_id,receipt_no,mpesa_receipt_no,total,payment_method,created_at")
          .or("receipt_no.ilike." + pattern + ",mpesa_receipt_no.ilike." + pattern)
          .order("created_at", { ascending: false }).limit(10),
        adminClient.from("payment_ledger").select("id,business_id,gateway,amount,currency,status,provider_reference,created_at")
          .ilike("provider_reference", pattern).order("created_at", { ascending: false }).limit(10),
        adminClient.from("subscription_payments").select("id,business_id,plan,billing,amount_expected,amount_paid,status,mpesa_receipt,created_at")
          .or("mpesa_receipt.ilike." + pattern + ",checkout_request_id.ilike." + pattern + ",merchant_request_id.ilike." + pattern)
          .order("created_at", { ascending: false }).limit(10),
        adminClient.from("payment_requests").select("id,business_id,amount,status,mpesa_receipt,checkout_request_id,created_at")
          .or("mpesa_receipt.ilike." + pattern + ",checkout_request_id.ilike." + pattern + ",merchant_request_id.ilike." + pattern)
          .order("created_at", { ascending: false }).limit(10),
        UUID_RE.test(query)
          ? adminClient.from("businesses").select(businessFields).eq("id", query).limit(1)
          : Promise.resolve({ data: [], error: null }),
      ]);

      const warnings: string[] = [];
      const rows = (result: any, label: string) => {
        if (result?.error) {
          warnings.push(label);
          return [];
        }
        return result?.data || [];
      };

      const businessRows = [...rows(businessRes, "businesses"), ...rows(exactBusinessRes, "business ID lookup")];
      const businessMap = new Map<string, any>();
      businessRows.forEach((item: any) => businessMap.set(item.id, item));
      const teamRows = rows(profileRes, "team members");
      const salesRows = rows(salesRes, "sales receipts");
      const ledgerRows = rows(ledgerRes, "payment ledger");
      const subscriptionRows = rows(subscriptionRes, "subscription payments");
      const requestRows = rows(requestRes, "payment requests");

      const relatedIds = [...new Set([
        ...teamRows.map((x: any) => x.business_id),
        ...salesRows.map((x: any) => x.business_id),
        ...ledgerRows.map((x: any) => x.business_id),
        ...subscriptionRows.map((x: any) => x.business_id),
        ...requestRows.map((x: any) => x.business_id),
      ].filter(Boolean))];

      if (relatedIds.length) {
        const { data: relatedBusinesses, error } = await adminClient
          .from("businesses").select("id,name,business_type").in("id", relatedIds);
        if (error) warnings.push("business name lookup");
        else (relatedBusinesses || []).forEach((b: any) => businessMap.set(b.id, { ...(businessMap.get(b.id) || {}), ...b }));
      }

      const businessName = (id: string) => businessMap.get(id)?.name || "Business";
      const payments = [
        ...ledgerRows.map((x: any) => ({
          id: x.id, business_id: x.business_id, business_name: businessName(x.business_id),
          kind: "Payment", gateway: x.gateway, amount: x.amount, currency: x.currency,
          status: x.status, reference: x.provider_reference, created_at: x.created_at,
        })),
        ...subscriptionRows.map((x: any) => ({
          id: x.id, business_id: x.business_id, business_name: businessName(x.business_id),
          kind: "Subscription", gateway: "M-Pesa", amount: x.amount_paid ?? x.amount_expected,
          currency: "KES", status: x.status, reference: x.mpesa_receipt, created_at: x.created_at,
        })),
        ...requestRows.map((x: any) => ({
          id: x.id, business_id: x.business_id, business_name: businessName(x.business_id),
          kind: "Payment request", gateway: "M-Pesa", amount: x.amount,
          currency: "KES", status: x.status, reference: x.mpesa_receipt || x.checkout_request_id,
          created_at: x.created_at,
        })),
      ].sort((a: any, b: any) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()).slice(0, 20);

      return ok({
        query,
        businesses: [...businessMap.values()].filter((x: any) => x.name).slice(0, 10),
        team: teamRows.map((x: any) => ({ ...x, business_name: businessName(x.business_id) })),
        sales: salesRows.map((x: any) => ({ ...x, business_name: businessName(x.business_id) })),
        payments,
        warnings,
      });
    }

    if (action === "business_360") {
      const businessId = String(payload.business_id || "");
      if (!UUID_RE.test(businessId)) return fail("A valid business ID is required.");

      const [businessRes, teamRes, productsRes, salesRes, expensesRes, branchesRes, customersRes,
        ledgerRes, subscriptionsRes, requestsRes, activityRes, notesRes] = await Promise.all([
        adminClient.from("businesses").select(
          "id,name,business_type,location,kra_pin,owner_email,owner_phone,active,suspended_reason,suspended_at,created_at,subscription_plan,subscription_status,subscription_started_at,subscription_renews_at,extra_tellers,extra_branches,extra_products,feature_overrides,receipt_phone"
        ).eq("id", businessId).maybeSingle(),
        adminClient.from("profiles").select("id,full_name,role,active,created_at,last_seen_at,last_seen_platform", { count: "exact" })
          .eq("business_id", businessId).order("created_at", { ascending: false }).limit(25),
        adminClient.from("products").select("id", { count: "exact", head: true }).eq("business_id", businessId),
        adminClient.from("sales").select("id,receipt_no,total,payment_method,mpesa_receipt_no,created_at", { count: "exact" })
          .eq("business_id", businessId).order("created_at", { ascending: false }).limit(10),
        adminClient.from("expenses").select("id,category,description,amount,created_at", { count: "exact" })
          .eq("business_id", businessId).order("created_at", { ascending: false }).limit(8),
        adminClient.from("branches").select("id", { count: "exact", head: true }).eq("business_id", businessId),
        adminClient.from("customers").select("id", { count: "exact", head: true }).eq("business_id", businessId),
        adminClient.from("payment_ledger").select("id,gateway,amount,currency,status,provider_reference,created_at", { count: "exact" })
          .eq("business_id", businessId).order("created_at", { ascending: false }).limit(10),
        adminClient.from("subscription_payments").select("id,plan,billing,amount_expected,amount_paid,status,mpesa_receipt,needs_review,created_at", { count: "exact" })
          .eq("business_id", businessId).order("created_at", { ascending: false }).limit(8),
        adminClient.from("payment_requests").select("id,amount,status,mpesa_receipt,created_at", { count: "exact" })
          .eq("business_id", businessId).order("created_at", { ascending: false }).limit(8),
        adminClient.from("audit_log").select("id,actor_role,action,target_table,target_id,created_at")
          .eq("business_id", businessId).order("created_at", { ascending: false }).limit(12),
        adminClient.from("business_admin_notes").select("notes,last_contacted_at,updated_at")
          .eq("business_id", businessId).maybeSingle(),
      ]);

      if (businessRes.error) throw businessRes.error;
      if (!businessRes.data) return fail("Business not found.", 404);

      const warnings: string[] = [];
      const dataOrEmpty = (result: any, label: string) => {
        if (result?.error) {
          warnings.push(label);
          return [];
        }
        return result?.data || [];
      };
      const countOrNull = (result: any, label: string) => {
        if (result?.error) {
          if (!warnings.includes(label)) warnings.push(label);
          return null;
        }
        return result?.count ?? 0;
      };

      return ok({
        business: businessRes.data,
        counts: {
          staff: countOrNull(teamRes, "staff"),
          products: countOrNull(productsRes, "products"),
          sales: countOrNull(salesRes, "sales"),
          expenses: countOrNull(expensesRes, "expenses"),
          branches: countOrNull(branchesRes, "branches"),
          customers: countOrNull(customersRes, "customers"),
          payment_ledger: countOrNull(ledgerRes, "payment ledger"),
          subscription_payments: countOrNull(subscriptionsRes, "subscription payments"),
          payment_requests: countOrNull(requestsRes, "payment requests"),
        },
        team: dataOrEmpty(teamRes, "staff"),
        recent_sales: dataOrEmpty(salesRes, "sales"),
        recent_expenses: dataOrEmpty(expensesRes, "expenses"),
        recent_payments: dataOrEmpty(ledgerRes, "payment ledger"),
        recent_subscriptions: dataOrEmpty(subscriptionsRes, "subscription payments"),
        recent_payment_requests: dataOrEmpty(requestsRes, "payment requests"),
        recent_activity: dataOrEmpty(activityRes, "activity"),
        admin_notes: notesRes?.error ? null : notesRes?.data || null,
        warnings,
      });
    }

    if (action === "platform_health") {
      const probes = [
        ["businesses", "Business records"],
        ["profiles", "Team profiles"],
        ["sales", "Sales records"],
        ["payment_ledger", "Payment ledger"],
        ["subscription_payments", "Subscription payments"],
      ];
      const checks = await Promise.all(probes.map(async ([key, label]) => {
        const started = performance.now();
        const { count, error } = await adminClient.from(key).select("id", { count: "exact", head: true });
        return {
          key,
          label,
          status: error ? "degraded" : "operational",
          latency_ms: Math.max(0, Math.round(performance.now() - started)),
          record_count: error ? null : count ?? 0,
        };
      }));
      const healthy = checks.filter((x) => x.status === "operational").length;
      return ok({
        checked_at: new Date().toISOString(),
        checks,
        summary: { total: checks.length, healthy, degraded: checks.length - healthy },
      });
    }

    if (action === "financial_reconciliation") {
      // Read-only reconciliation snapshot. Never mutates payment or sales records.
      const sampleLimit = 500;
      const stalePendingMs = 15 * 60 * 1000;
      const { data: ledgerRows, count, error: ledgerError } = await adminClient
        .from("payment_ledger")
        .select("id,business_id,gateway,amount,currency,status,provider_reference,sale_id,created_at", { count: "exact" })
        .order("created_at", { ascending: false })
        .limit(sampleLimit);
      if (ledgerError) throw ledgerError;

      const rows = ledgerRows || [];
      const saleIds = [...new Set(rows.map((row: any) => row.sale_id).filter(Boolean))];
      let salesById = new Map<string, any>();
      if (saleIds.length) {
        const { data: sales, error: salesError } = await adminClient
          .from("sales")
          .select("id,business_id,total")
          .in("id", saleIds)
          .limit(sampleLimit);
        if (salesError) throw salesError;
        salesById = new Map((sales || []).map((sale: any) => [sale.id, sale]));
      }

      const now = Date.now();
      const statusCounts: Record<string, number> = {};
      const issueCounts: Record<string, number> = {
        successful_payment_unlinked: 0,
        successful_payment_missing_reference: 0,
        linked_sale_missing: 0,
        linked_sale_business_mismatch: 0,
        linked_sale_amount_mismatch: 0,
        non_success_payment_linked: 0,
        pending_payment_over_15_minutes: 0,
      };
      const issues: any[] = [];
      const addIssue = (row: any, code: string, detail: string) => {
        issueCounts[code] = (issueCounts[code] || 0) + 1;
        if (issues.length < 100) {
          issues.push({
            id: row.id,
            business_id: row.business_id,
            gateway: row.gateway,
            amount: row.amount,
            currency: row.currency,
            status: row.status,
            provider_reference: row.provider_reference,
            sale_id: row.sale_id,
            created_at: row.created_at,
            issue: code,
            detail,
          });
        }
      };

      for (const row of rows) {
        const status = String(row.status || "unknown").toLowerCase();
        statusCounts[status] = (statusCounts[status] || 0) + 1;

        if (status === "success") {
          if (!row.provider_reference) {
            addIssue(row, "successful_payment_missing_reference", "Marked successful but no provider reference is recorded.");
          }
          if (!row.sale_id) {
            addIssue(row, "successful_payment_unlinked", "Confirmed payment has not been linked to a sale. Review before any manual correction.");
          }
        }

        if (row.sale_id) {
          if (status !== "success") {
            addIssue(row, "non_success_payment_linked", "A non-successful payment is linked to a sale. Verify the payment and sale records.");
          }
          const sale = salesById.get(row.sale_id);
          if (!sale) {
            addIssue(row, "linked_sale_missing", "The linked sale could not be found in the same database.");
          } else {
            if (sale.business_id !== row.business_id) {
              addIssue(row, "linked_sale_business_mismatch", "Payment and linked sale belong to different businesses.");
            }
            const paymentAmount = Number(row.amount);
            const saleAmount = Number(sale.total);
            if (!Number.isFinite(paymentAmount) || !Number.isFinite(saleAmount) ||
                Math.round(paymentAmount * 100) !== Math.round(saleAmount * 100)) {
              addIssue(row, "linked_sale_amount_mismatch", "Payment amount does not match the linked sale total.");
            }
          }
        }

        if (status === "pending" && row.created_at) {
          const createdAt = new Date(row.created_at).getTime();
          if (Number.isFinite(createdAt) && now - createdAt > stalePendingMs) {
            addIssue(row, "pending_payment_over_15_minutes", "Payment has remained pending for more than 15 minutes.");
          }
        }
      }

      return ok({
        generated_at: new Date(now).toISOString(),
        total_records: count ?? rows.length,
        scanned_records: rows.length,
        sample_limit: sampleLimit,
        truncated: (count ?? rows.length) > rows.length,
        stale_pending_threshold_minutes: 15,
        status_counts: statusCounts,
        issue_counts: issueCounts,
        total_issues: Object.values(issueCounts).reduce((sum, value) => sum + value, 0),
        issues,
        issues_sample_truncated: Object.values(issueCounts).reduce((sum, value) => sum + value, 0) > issues.length,
      });
    }

    if (action === "security_scan") {
      // Read-only, server-side security heuristics. Sensitive identifiers are masked before returning evidence.
      const now = Date.now();
      const since24h = new Date(now - 24 * 60 * 60 * 1000).toISOString();
      const since7d = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
      const [loginRes, profileRes, requestRes, ledgerRes, auditRes, adminsRes] = await Promise.all([
        adminClient.from("login_history").select("id,user_id,business_id,ip_address,is_new_device,success,created_at")
          .gte("created_at", since24h).order("created_at", { ascending: false }).limit(1000),
        adminClient.from("profiles").select("id,business_id,failed_login_attempts,locked_until")
          .limit(1000),
        adminClient.from("payment_requests").select("id,business_id,phone,amount,status,mpesa_receipt,created_at")
          .gte("created_at", since24h).order("created_at", { ascending: false }).limit(1000),
        adminClient.from("payment_ledger").select("id,business_id,gateway,amount,currency,status,provider_reference,sale_id,created_at")
          .gte("created_at", since7d).order("created_at", { ascending: false }).limit(1000),
        adminClient.from("audit_log").select("id,business_id,actor_id,actor_role,action,created_at")
          .gte("created_at", since7d).order("created_at", { ascending: false }).limit(1000),
        adminClient.from("platform_admins").select("user_id,is_primary_owner,created_at").limit(100),
      ]);

      const sourceStatus: any[] = [];
      const warnings: string[] = [];
      const takeRows = (key: string, result: any, limit: number) => {
        const rows = result?.data || [];
        sourceStatus.push({
          source: key,
          status: result?.error ? "unavailable" : "available",
          records: rows.length,
          limit,
          possibly_truncated: rows.length >= limit,
        });
        if (result?.error) warnings.push(key + ": " + String(result.error.message || "read failed"));
        return rows;
      };
      const logins = takeRows("login_history", loginRes, 1000);
      const profiles = takeRows("profiles", profileRes, 1000);
      const paymentRequests = takeRows("payment_requests", requestRes, 1000);
      const ledger = takeRows("payment_ledger", ledgerRes, 1000);
      const audit = takeRows("audit_log", auditRes, 1000);
      const admins = takeRows("platform_admins", adminsRes, 100);

      const maskIp = (value: any) => {
        const ip = String(value || "").trim();
        if (!ip) return "IP unavailable";
        if (ip.includes(".")) return ip.split(".").slice(0, 2).join(".") + ".x.x";
        if (ip.includes(":")) return ip.split(":").slice(0, 2).join(":") + ":…";
        return "IP redacted";
      };
      const maskPhone = (value: any) => {
        const digits = String(value || "").replace(/\D/g, "");
        if (digits.length < 5) return "phone redacted";
        return digits.slice(0, 3) + "•••" + digits.slice(-2);
      };
      const maskReference = (value: any) => {
        const ref = String(value || "");
        return ref.length < 5 ? "reference redacted" : ref.slice(0, 2) + "…" + ref.slice(-2);
      };
      const shortId = (value: any) => String(value || "").slice(0, 8);
      const findings: any[] = [];
      const addFinding = (level: string, title: string, detail: string, evidence: string[] = []) => {
        findings.push({ level, title, detail, evidence: evidence.slice(0, 8) });
      };

      const failedLogins = logins.filter((row: any) => row.success === false);
      const failedByIp = new Map<string, any[]>();
      for (const row of failedLogins) {
        const key = String(row.ip_address || "unknown:" + (row.user_id || "user"));
        const group = failedByIp.get(key) || [];
        group.push(row);
        failedByIp.set(key, group);
      }
      let loginBursts = 0;
      const loginEvidence: string[] = [];
      for (const [ip, rows] of failedByIp.entries()) {
        const sorted = rows.slice().sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
        let start = 0;
        for (let end = 0; end < sorted.length; end++) {
          while (start < end && new Date(sorted[end].created_at).getTime() - new Date(sorted[start].created_at).getTime() > 15 * 60 * 1000) start++;
          if (end - start + 1 >= 5) {
            loginBursts++;
            if (loginEvidence.length < 8) loginEvidence.push(maskIp(ip) + " · " + (end - start + 1) + " failed attempts · " + sorted[end].created_at);
            break;
          }
        }
      }
      if (loginBursts) addFinding("high", "Repeated failed-login bursts",
        loginBursts + " source group(s) recorded at least five failed logins within a 15-minute window. This may indicate credential guessing; verify the affected accounts and source activity.",
        loginEvidence);

      const newDeviceLogins = logins.filter((row: any) => row.success === true && row.is_new_device === true);
      if (newDeviceLogins.length) addFinding("medium", "Successful logins from new devices",
        newDeviceLogins.length + " successful new-device login event(s) were recorded in the last 24 hours. Confirm they are expected.",
        newDeviceLogins.slice(0, 8).map((row: any) => shortId(row.user_id) + " · " + maskIp(row.ip_address) + " · " + row.created_at));

      const lockedProfiles = profiles.filter((row: any) =>
        Number(row.failed_login_attempts || 0) >= 5 ||
        (row.locked_until && new Date(row.locked_until).getTime() > now));
      if (lockedProfiles.length) addFinding("medium", "Accounts with lockout indicators",
        lockedProfiles.length + " profile(s) have at least five failed-login attempts or an active lockout timestamp.",
        lockedProfiles.slice(0, 8).map((row: any) => shortId(row.id) + " · business " + shortId(row.business_id) +
          " · failures " + Number(row.failed_login_attempts || 0) + " · locked until " + (row.locked_until || "—")));

      const paymentBursts = new Map<string, any[]>();
      for (const row of paymentRequests) {
        const status = String(row.status || "").toLowerCase();
        if (!["pending", "failed", "cancelled"].includes(status)) continue;
        const key = String(row.business_id || "unknown") + "|" + String(row.phone || "unknown");
        const group = paymentBursts.get(key) || [];
        group.push(row);
        paymentBursts.set(key, group);
      }
      let paymentBurstCount = 0;
      const paymentBurstEvidence: string[] = [];
      for (const rows of paymentBursts.values()) {
        const sorted = rows.slice().sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
        let start = 0;
        for (let end = 0; end < sorted.length; end++) {
          while (start < end && new Date(sorted[end].created_at).getTime() - new Date(sorted[start].created_at).getTime() > 10 * 60 * 1000) start++;
          if (end - start + 1 >= 4) {
            paymentBurstCount++;
            if (paymentBurstEvidence.length < 8) paymentBurstEvidence.push("business " + shortId(sorted[end].business_id) +
              " · " + maskPhone(sorted[end].phone) + " · " + (end - start + 1) + " requests");
            break;
          }
        }
      }
      if (paymentBurstCount) addFinding("medium", "Unusual payment-request bursts",
        paymentBurstCount + " business/phone group(s) recorded at least four pending, failed or cancelled payment requests within ten minutes. This can also result from repeated customer retries.",
        paymentBurstEvidence);

      const receiptGroups = new Map<string, any[]>();
      for (const row of paymentRequests) {
        const receipt = String(row.mpesa_receipt || "").trim().toUpperCase();
        if (!receipt) continue;
        const group = receiptGroups.get(receipt) || [];
        group.push(row);
        receiptGroups.set(receipt, group);
      }
      const duplicateReceipts = [...receiptGroups.entries()].filter(([, rows]) => rows.length > 1);
      if (duplicateReceipts.length) addFinding("high", "Duplicate M-Pesa receipt references",
        duplicateReceipts.length + " receipt reference(s) appear on multiple payment-request records. Check provider callbacks and reconciliation before taking action.",
        duplicateReceipts.slice(0, 8).map(([receipt, rows]) => maskReference(receipt) + " · " + rows.length + " records"));

      const invalidRequests = paymentRequests.filter((row: any) => !Number.isFinite(Number(row.amount)) || Number(row.amount) <= 0);
      if (invalidRequests.length) addFinding("critical", "Invalid payment-request amounts",
        invalidRequests.length + " payment request(s) have a zero, negative or non-numeric amount.",
        invalidRequests.slice(0, 8).map((row: any) => shortId(row.id) + " · business " + shortId(row.business_id) + " · " + row.amount));

      const successfulUnlinked = ledger.filter((row: any) => String(row.status).toLowerCase() === "success" && !row.sale_id);
      if (successfulUnlinked.length) addFinding("medium", "Confirmed payments not linked to sales",
        successfulUnlinked.length + " successful ledger payment(s) have no linked sale. These may be incomplete checkouts and should be reconciled.",
        successfulUnlinked.slice(0, 8).map((row: any) => shortId(row.id) + " · " + row.gateway + " · " + row.currency + " " + row.amount));
      const successfulMissingRef = ledger.filter((row: any) => String(row.status).toLowerCase() === "success" && !row.provider_reference);
      if (successfulMissingRef.length) addFinding("high", "Successful ledger entries missing provider references",
        successfulMissingRef.length + " successful payment(s) have no provider reference recorded.",
        successfulMissingRef.slice(0, 8).map((row: any) => shortId(row.id) + " · business " + shortId(row.business_id)));
      const invalidLedger = ledger.filter((row: any) => !Number.isFinite(Number(row.amount)) || Number(row.amount) <= 0);
      if (invalidLedger.length) addFinding("critical", "Invalid payment-ledger amounts",
        invalidLedger.length + " payment-ledger record(s) have a zero, negative or non-numeric amount.",
        invalidLedger.slice(0, 8).map((row: any) => shortId(row.id) + " · business " + shortId(row.business_id) + " · " + row.amount));

      const sensitiveAudit = audit.filter((row: any) =>
        /promote|demote|platform[_-]?admin|role|suspend|reactivate|delete|refund|payout|gateway|credential/i.test(String(row.action || "")));
      if (sensitiveAudit.length) addFinding("medium", "Sensitive administrative changes",
        sensitiveAudit.length + " security-sensitive or account-lifecycle audit event(s) were recorded in the last seven days. Verify each action was authorised.",
        sensitiveAudit.slice(0, 8).map((row: any) => row.created_at + " · " + row.action + " · " + (row.actor_role || "system") + " · actor " + shortId(row.actor_id)));

      const primaryOwners = admins.filter((row: any) => row.is_primary_owner === true).length;
      if (adminsRes?.error) {
        // Coverage warning is reported below; do not infer owner integrity from an unavailable source.
      } else if (primaryOwners !== 1) {
        addFinding("high", "Primary platform-owner configuration needs review",
          "Expected exactly one primary platform owner but found " + primaryOwners + ". Verify the authorised owner roster.");
      }

      const severityOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
      findings.sort((a, b) => severityOrder[a.level] - severityOrder[b.level]);
      const summary = { critical: 0, high: 0, medium: 0, low: 0 };
      findings.forEach((finding) => { summary[finding.level] = (summary[finding.level] || 0) + 1; });

      return ok({
        generated_at: new Date(now).toISOString(),
        window_hours: 24,
        status: warnings.length ? "partial" : "complete",
        sources: sourceStatus,
        warnings,
        summary,
        total_findings: findings.length,
        findings: findings.slice(0, 100),
      });
    }

    if (action === "customer_success_overview") {
      // Read-only customer-success queue built from business activity, team usage, renewals and support history.
      const now = Date.now();
      const since30d = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
      const since7d = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
      const [businessRes, profileRes, salesRes, notesRes, paymentRes, subscriptionRes] = await Promise.all([
        adminClient.from("businesses").select("id,name,business_type,location,owner_id,owner_email,owner_phone,active,subscription_plan,subscription_status,subscription_renews_at,created_at")
          .order("created_at", { ascending: false }).limit(500),
        adminClient.from("profiles").select("id,business_id,full_name,active,last_seen_at").limit(2000),
        adminClient.from("sales").select("business_id,total,created_at")
          .order("created_at", { ascending: false }).limit(5000),
        adminClient.from("business_admin_notes").select("business_id,last_contacted_at,updated_at").limit(500),
        adminClient.from("payment_requests").select("business_id,status,created_at")
          .gte("created_at", since7d).order("created_at", { ascending: false }).limit(2000),
        adminClient.from("subscription_payments").select("business_id,status,needs_review,created_at")
          .gte("created_at", since30d).order("created_at", { ascending: false }).limit(2000),
      ]);

      const sourceStatus: any[] = [];
      const warnings: string[] = [];
      const takeRows = (key: string, result: any, limit: number) => {
        const rows = result?.data || [];
        sourceStatus.push({
          source: key,
          status: result?.error ? "unavailable" : "available",
          records: rows.length,
          limit,
          possibly_truncated: rows.length >= limit,
        });
        if (result?.error) warnings.push(key + ": " + String(result.error.message || "read failed"));
        return rows;
      };
      const businesses = takeRows("businesses", businessRes, 500);
      const profiles = takeRows("profiles", profileRes, 2000);
      const sales = takeRows("sales", salesRes, 5000);
      const notes = takeRows("business_admin_notes", notesRes, 500);
      const payments = takeRows("payment_requests", paymentRes, 2000);
      const subscriptions = takeRows("subscription_payments", subscriptionRes, 2000);

      const profileById = new Map<string, any>();
      const profilesByBusiness = new Map<string, any[]>();
      for (const profile of profiles) {
        profileById.set(profile.id, profile);
        const group = profilesByBusiness.get(profile.business_id) || [];
        group.push(profile);
        profilesByBusiness.set(profile.business_id, group);
      }
      const salesByBusiness = new Map<string, any[]>();
      for (const sale of sales) {
        const group = salesByBusiness.get(sale.business_id) || [];
        group.push(sale);
        salesByBusiness.set(sale.business_id, group);
      }
      const notesByBusiness = new Map<string, any>();
      notes.forEach((note: any) => notesByBusiness.set(note.business_id, note));
      const paymentCounts = new Map<string, number>();
      payments.forEach((payment: any) => {
        if (["failed", "cancelled", "expired"].includes(String(payment.status || "").toLowerCase())) {
          paymentCounts.set(payment.business_id, (paymentCounts.get(payment.business_id) || 0) + 1);
        }
      });
      const reviewCounts = new Map<string, number>();
      subscriptions.forEach((payment: any) => {
        if (payment.needs_review === true || String(payment.status || "").toLowerCase() === "needs_review") {
          reviewCounts.set(payment.business_id, (reviewCounts.get(payment.business_id) || 0) + 1);
        }
      });

      const dayMs = 24 * 60 * 60 * 1000;
      const daysSince = (value: any) => {
        if (!value) return null;
        const timestamp = new Date(value).getTime();
        return Number.isFinite(timestamp) ? Math.max(0, Math.floor((now - timestamp) / dayMs)) : null;
      };
      const customerRows = businesses.map((business: any) => {
        const businessProfiles = profilesByBusiness.get(business.id) || [];
        const owner = profileById.get(business.owner_id);
        const activity = businessProfiles.map((profile: any) => profile.last_seen_at).filter(Boolean)
          .sort((a: string, b: string) => new Date(b).getTime() - new Date(a).getTime());
        const lastSeenAt = activity[0] || null;
        const businessSales = (salesByBusiness.get(business.id) || []).slice()
          .sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
        const lastSaleAt = businessSales[0]?.created_at || null;
        const sales30 = businessSales.filter((sale: any) => new Date(sale.created_at).getTime() >= now - 30 * dayMs);
        const sales90 = businessSales.filter((sale: any) => new Date(sale.created_at).getTime() >= now - 90 * dayMs);
        const sales30Value = sales30.reduce((sum: number, sale: any) => sum + Number(sale.total || 0), 0);
        const note = notesByBusiness.get(business.id) || {};
        const lastContactedAt = note.last_contacted_at || null;
        const renewalAt = business.subscription_renews_at || null;
        const daysToRenewal = renewalAt ? Math.floor((new Date(renewalAt).getTime() - now) / dayMs) : null;
        const daysSinceLastSale = daysSince(lastSaleAt);
        const daysSinceLastSeen = daysSince(lastSeenAt);
        const daysSinceContact = daysSince(lastContactedAt);
        const daysSinceJoined = daysSince(business.created_at) ?? 0;
        const failedPaymentCount = paymentCounts.get(business.id) || 0;
        const subscriptionReviewCount = reviewCounts.get(business.id) || 0;
        const activeStaff = businessProfiles.filter((profile: any) => profile.active !== false).length;

        let score = 100;
        if (business.active === false) {
          score = 0;
        } else {
          if (sales30.length === 0) score -= daysSinceJoined > 14 ? 35 : daysSinceJoined > 7 ? 18 : 5;
          else if (daysSinceLastSale !== null && daysSinceLastSale > 30) score -= 30;
          else if (daysSinceLastSale !== null && daysSinceLastSale > 14) score -= 20;
          else if (daysSinceLastSale !== null && daysSinceLastSale > 7) score -= 10;

          if (daysSinceLastSeen === null) score -= daysSinceJoined > 14 ? 15 : 5;
          else if (daysSinceLastSeen > 30) score -= 25;
          else if (daysSinceLastSeen > 14) score -= 15;

          if (daysToRenewal !== null && daysToRenewal < 0) score -= 25;
          else if (daysToRenewal !== null && daysToRenewal <= 7) score -= 15;
          else if (daysToRenewal !== null && daysToRenewal <= 14) score -= 8;

          if (failedPaymentCount >= 3) score -= 12;
          else if (failedPaymentCount > 0) score -= 5;
          if (subscriptionReviewCount > 0) score -= 10;
          if (daysSinceContact === null || daysSinceContact > 30) score -= 5;
          if (!business.owner_phone && !business.owner_email) score -= 5;
        }
        score = Math.max(0, Math.min(100, score));

        let segment = "healthy";
        if (business.active === false) segment = "suspended";
        else if (daysToRenewal !== null && daysToRenewal < 0) segment = "renewal_overdue";
        else if (daysSinceJoined <= 14 && sales30.length === 0) segment = "onboarding";
        else if (score < 55) segment = "at_risk";
        else if (score < 75) segment = "watch";

        let nextAction = "Monitor — no immediate action needed";
        if (business.active === false) nextAction = "Review suspended account status";
        else if (subscriptionReviewCount > 0) nextAction = "Review subscription payment";
        else if (daysToRenewal !== null && daysToRenewal < 0) nextAction = "Contact about overdue renewal";
        else if (daysToRenewal !== null && daysToRenewal <= 7) nextAction = "Send renewal reminder";
        else if (failedPaymentCount >= 3) nextAction = "Investigate repeated payment failures";
        else if (sales30.length === 0 && daysSinceJoined > 7) nextAction = "Offer first-sale onboarding";
        else if (daysSinceLastSale !== null && daysSinceLastSale > 14) nextAction = "Re-engage on sales activity";
        else if (daysSinceLastSeen !== null && daysSinceLastSeen > 14) nextAction = "Check in with inactive team";
        else if (daysSinceContact === null || daysSinceContact > 30) nextAction = "Schedule proactive customer check-in";

        const priority = segment === "suspended" || segment === "renewal_overdue" || score < 40
          ? "urgent" : score < 65 || (daysToRenewal !== null && daysToRenewal <= 7) || subscriptionReviewCount > 0
            ? "high" : "normal";

        return {
          id: business.id,
          name: business.name,
          business_type: business.business_type,
          location: business.location,
          owner_name: owner?.full_name || null,
          owner_email: business.owner_email,
          owner_phone: business.owner_phone,
          active: business.active !== false,
          plan: business.subscription_plan || "Free",
          subscription_status: business.subscription_status,
          joined_at: business.created_at,
          renewal_at: renewalAt,
          days_to_renewal: daysToRenewal,
          health_score: score,
          segment,
          priority,
          next_action: nextAction,
          sales_30d_count: sales30.length,
          sales_30d_value: Math.round(sales30Value * 100) / 100,
          sales_90d_count: sales90.length,
          last_sale_at: lastSaleAt,
          days_since_last_sale: daysSinceLastSale,
          active_staff: activeStaff,
          last_seen_at: lastSeenAt,
          days_since_last_seen: daysSinceLastSeen,
          last_contacted_at: lastContactedAt,
          days_since_contact: daysSinceContact,
          failed_payment_count_7d: failedPaymentCount,
          subscription_review_count_30d: subscriptionReviewCount,
        };
      });

      const priorityOrder: Record<string, number> = { urgent: 0, high: 1, normal: 2 };
      customerRows.sort((a: any, b: any) => priorityOrder[a.priority] - priorityOrder[b.priority] ||
        a.health_score - b.health_score || String(a.name || "").localeCompare(String(b.name || "")));
      const summary = {
        total: customerRows.length,
        urgent: customerRows.filter((row: any) => row.priority === "urgent").length,
        high_priority: customerRows.filter((row: any) => row.priority === "high").length,
        at_risk: customerRows.filter((row: any) => row.segment === "at_risk" || row.segment === "renewal_overdue").length,
        onboarding: customerRows.filter((row: any) => row.segment === "onboarding").length,
        renewals_due_7d: customerRows.filter((row: any) => row.days_to_renewal !== null && row.days_to_renewal >= 0 && row.days_to_renewal <= 7).length,
        contact_overdue: customerRows.filter((row: any) => row.days_since_contact === null || row.days_since_contact > 30).length,
      };
      return ok({
        generated_at: new Date(now).toISOString(),
        status: warnings.length ? "partial" : "complete",
        summary,
        sources: sourceStatus,
        warnings,
        businesses: customerRows,
      });
    }

    if (action === "suspend_business") {
      const { business_id, reason } = payload;
      const { error } = await adminClient.from("businesses").update({
        active: false,
        suspended_reason: reason || "Suspended by platform admin",
        suspended_at: new Date().toISOString(),
      }).eq("id", business_id);
      if (error) throw error;
      await adminClient.from("audit_log").insert({
        business_id, actor_id: user.id, actor_role: "super_admin",
        action: "business.suspend", details: { reason },
      });
      return ok({ success: true });
    }

    if (action === "reactivate_business") {
      const { business_id } = payload;
      const { error } = await adminClient.from("businesses")
        .update({ active: true, suspended_reason: null, suspended_at: null }).eq("id", business_id);
      if (error) throw error;
      await adminClient.from("audit_log").insert({
        business_id, actor_id: user.id, actor_role: "super_admin",
        action: "business.reactivate", details: {},
      });
      return ok({ success: true });
    }

    if (action === "delete_business") {
      const { business_id } = payload;
      const { error } = await adminClient.from("businesses").delete().eq("id", business_id);
      if (error) throw error;
      await adminClient.from("audit_log").insert({
        business_id: null, actor_id: user.id, actor_role: "super_admin",
        action: "business.delete", details: { deleted_business_id: business_id },
      });
      return ok({ success: true });
    }

    if (action === "promote_platform_admin") {
      const { target_email } = payload;
      const { data: users } = await adminClient.auth.admin.listUsers();
      const target = users.users.find((u: any) => u.email?.toLowerCase() === String(target_email || "").toLowerCase());
      if (!target) return fail("No user found with that email", 404);
      const { error } = await adminClient.from("platform_admins").insert({
        user_id: target.id, is_primary_owner: false, added_by: user.id,
      });
      if (error) throw error;
      return ok({ success: true });
    }

    if (action === "demote_platform_admin") {
      const { target_user_id } = payload;
      if (target_user_id === user.id && platformAdmin.is_primary_owner) {
        return fail("The primary owner cannot demote themselves.", 400);
      }
      const { error } = await adminClient.from("platform_admins").delete().eq("user_id", target_user_id);
      if (error) throw error;
      return ok({ success: true });
    }

    if (action === "list_platform_admins") {
      const { data, error } = await adminClient.from("platform_admins").select("*");
      if (error) throw error;
      const withEmails = await Promise.all((data || []).map(async (a: any) => {
        const { data: u } = await adminClient.auth.admin.getUserById(a.user_id);
        return { ...a, email: u?.user?.email };
      }));
      return ok(withEmails);
    }

    if (action === "business_detail") {
      const { business_id } = payload;
      const [biz, profiles, products, sales, expenses] = await Promise.all([
        adminClient.from("businesses").select("*").eq("id", business_id).single(),
        adminClient.from("profiles").select("*").eq("business_id", business_id),
        adminClient.from("products").select("*").eq("business_id", business_id),
        adminClient.from("sales").select("*").eq("business_id", business_id).order("created_at", { ascending: false }).limit(50),
        adminClient.from("expenses").select("*").eq("business_id", business_id),
      ]);
      return ok({ business: biz.data, profiles: profiles.data, products: products.data, sales: sales.data, expenses: expenses.data });
    }

    if (action === "audit_log") {
      const { data, error } = await adminClient.from("audit_log")
        .select("*").order("created_at", { ascending: false }).limit(200);
      if (error) throw error;
      return ok(data || []);
    }


    if (action === "modules_overview") {
      // Read-only snapshot of the newer platform modules. A missing table (migration not applied yet)
      // is reported as "not_applied" instead of failing the whole request.
      const count = async (table: string, since?: string) => {
        let q = adminClient.from(table).select("*", { count: "exact", head: true });
        if (since) q = q.gte("created_at", since);
        const { count: n, error } = await q;
        return { value: error ? null : (n ?? 0), state: error ? (["42P01","PGRST205"].includes(error.code) ? "not_applied" : "unavailable") : "installed" };
      };
      const sevenDays = new Date(Date.now() - 7 * 86400000).toISOString();
      const defs: Array<{ key: string; label: string; tab?: string; metrics: Array<[string, string, string?]> }> = [
        { key: "b2b", label: "Dogo Wholesale", metrics: [["Suppliers","b2b_sellers"],["Orders","b2b_orders"],["Reported payments","b2b_payments"]] },
        { key: "payments", label: "Payments ledger", tab: "payouts", metrics: [["Ledger entries", "payment_ledger"], ["Quotes", "payment_quotes"], ["Initiation claims", "payment_initiation_claims"], ["Refunds", "payment_refunds"], ["Subscription payments", "subscription_payments"]] },
        { key: "offline", label: "Offline sales", metrics: [["Pricing grants", "offline_pricing_grants"], ["Offline submissions", "offline_sale_submissions"]] },
        { key: "pricing", label: "Price history", metrics: [["Price versions", "product_price_versions"]] },
        { key: "purchasing", label: "Purchasing & stock", metrics: [["Purchase orders", "purchase_orders"], ["Suppliers", "suppliers"], ["Stock movements", "stock_movements"], ["Stock counts", "stock_counts"]] },
        { key: "cms", label: "Website CMS", tab: "website-cms", metrics: [["Pages", "cms_pages"], ["Revisions", "cms_page_revisions"]] },
        { key: "telegram", label: "Telegram admin bot", metrics: [["Linked admins", "admin_bot_links"]] },
        { key: "etims", label: "KRA eTIMS", metrics: [["Submissions", "etims_submissions"]] },
        { key: "signins", label: "Sign-in security", tab: "health", metrics: [["Sign-ins (all time)", "login_history"], ["Sign-ins (7 days)", "login_history", sevenDays]] },
      ];
      const modules = await Promise.all(defs.map(async (d) => {
        const metrics = await Promise.all(d.metrics.map(async ([label, table, since]) => ({ label, ...await count(table, since) })));
        const installed = metrics.every((m) => m.state === "installed");
        const status = installed ? "installed" : metrics.some(m=>m.state==="unavailable") ? "unavailable" : metrics.some(m=>m.state==="installed") ? "partial" : "not_applied";
        return { key: d.key, label: d.label, tab: d.tab || null, status, metrics };
      }));

      const {data: marketplace,error: marketError}=await callerClient.rpc("marketplace_admin_overview",{
        p_search:String(payload.search||"").slice(0,100),p_filter:String(payload.filter||""),
        p_page:Math.max(0,Math.min(100000,Math.floor(Number(payload.page)||0))),p_size:25
      });
      return ok({generated_at:new Date().toISOString(),modules,marketplace:marketError?
        {available:false,error:"Marketplace admin migration or database connection unavailable",stores:[],totals:{}}:marketplace});
    }
    if (action === "marketplace_set_approval") {
      const {business_id,approved,reason}=payload;
      if(typeof business_id!=="string"||!UUID_RE.test(business_id))return fail("Invalid business id");
      if(typeof approved!=="boolean"||typeof reason!=="string"||reason.trim().length<8||reason.length>300)return fail("Approval and review reason required");
      const {error}=await callerClient.rpc("marketplace_admin_review",{p_business:business_id,p_approved:approved,p_reason:reason.trim()});
      if(error)throw error;
      return ok({success:true});
    }
    if (action === "marketplace_authorize_operator") {
      if(!platformAdmin.is_primary_owner)return fail("Platform owner only",403);
      const {business_id,email,enable,reason}=payload;
      if(typeof business_id!=="string"||!UUID_RE.test(business_id)||typeof email!=="string"||email.length>254||typeof enable!=="boolean"||typeof reason!=="string")return fail("Verification details required");
      const {error}=await callerClient.rpc("marketplace_admin_authorize",{p_business:business_id,p_email:email,p_enable:enable,p_reason:reason});
      if(error)throw error;
      return ok({success:true});
    }
    if (action === "marketplace_create_draft") {
      const {business_id,slug,name,town,phone,reason}=payload;
      if(typeof business_id!=="string"||!UUID_RE.test(business_id)||[slug,name,town,phone,reason].some(x=>typeof x!=="string"))return fail("Draft details required");
      const {error}=await callerClient.rpc("marketplace_admin_draft",{p_business:business_id,p_slug:slug,p_name:name,p_town:town,p_phone:phone,p_reason:reason});
      if(error)throw error;
      return ok({success:true});
    }

    return fail("Unknown action", 400);
  } catch (e) {
    return new Response(JSON.stringify({ success: false, error: String(e) }), {
      status: 500,
      headers: { ...JSON_HEADERS, "Access-Control-Allow-Origin": "*" },
    });
  }
});
