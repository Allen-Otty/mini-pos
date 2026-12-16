import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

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
    if (!platformAdmin) return fail("Not authorized - Super Admin access only", 403);

    let body: any;
    try {
      body = await req.json();
    } catch {
      return fail("Invalid JSON request body");
    }
    const action = typeof body?.action === "string" ? body.action : "";
    const payload = body?.payload && typeof body.payload === "object" ? body.payload : {};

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

    return fail("Unknown action", 400);
  } catch (e) {
    return new Response(JSON.stringify({ success: false, error: String(e) }), {
      status: 500,
      headers: { ...JSON_HEADERS, "Access-Control-Allow-Origin": "*" },
    });
  }
});
