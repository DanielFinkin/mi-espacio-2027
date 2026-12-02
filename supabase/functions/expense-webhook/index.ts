/**
 * Mi Espacio 2027 - Supabase Edge Function: expense-webhook
 * Recibe notificaciones Android de Yape y Lemon Cash enviadas desde MacroDroid,
 * valida el secreto compartido con comparación en tiempo constante, parsea monto (PEN)
 * y comercio, evita duplicados, inserta el gasto liquidado en `public.transactions`
 * y actualiza el saldo real/proyectado de la cuenta en `public.accounts`.
 */

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { APP_ACCOUNT_CONFIG, matchExpenseCategory, parseNotificationPayload } from "./parser.js";

const DEFAULT_USER_ID = "d60dbd7f-15ea-4f7d-92c7-607bbab53bf5";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-webhook-secret, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}

/**
 * Comparación en tiempo constante para evitar ataques de temporización sobre el secreto.
 */
function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const bytesA = enc.encode(a);
  const bytesB = enc.encode(b);
  if (bytesA.length !== bytesB.length) return false;
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

function getLimaDateString(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

async function computeDedupHash(app: string, amountCents: number, merchant: string): Promise<string> {
  // Ventana de 2 minutos para absorber re-disparos duplicados de Android/MacroDroid
  const bucket2Min = Math.floor(Date.now() / 120000);
  const normalized = `${app}|${amountCents}|${merchant.toLowerCase().trim()}|${bucket2Min}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "Método no permitido. Usa POST." }, 405);
  }

  // 1. Autenticación estricta mediante secreto configurado en Supabase Edge Function Secrets
  const expectedSecret = (Deno.env.get("WEBHOOK_SECRET") || "").trim();
  if (!expectedSecret) {
    return jsonResponse({
      ok: false,
      error: "WEBHOOK_SECRET no configurado en los secretos del proyecto Supabase."
    }, 500);
  }

  const headerSecret = (req.headers.get("x-webhook-secret") || "").trim();
  const authHeader = (req.headers.get("authorization") || "").trim();
  const bearerSecret = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const providedSecret = headerSecret || bearerSecret;

  if (!providedSecret || !timingSafeEqualStr(providedSecret, expectedSecret)) {
    return jsonResponse({ ok: false, error: "No autorizado: secreto inválido o ausente." }, 401);
  }

  // 2. Parsear cuerpo JSON
  let payload: Record<string, unknown>;
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ ok: false, error: "El cuerpo de la petición debe ser JSON válido." }, 400);
  }

  // 3. Extraer y validar notificación de Yape / Lemon Cash
  const parsed = parseNotificationPayload(payload);
  if (!parsed.ok) {
    if (parsed.ignored) {
      return jsonResponse({
        ok: true,
        ignored: true,
        reason: parsed.reason,
        message: parsed.message
      }, 200);
    }
    return jsonResponse({ ok: false, error: parsed.error || "Notificación inválida." }, 400);
  }

  // 4. Conectar al proyecto Supabase con Service Role (lado servidor seguro)
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const targetUserId = (Deno.env.get("WEBHOOK_USER_ID") || DEFAULT_USER_ID).trim();

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ ok: false, error: "Entorno interno de Supabase incompleto." }, 500);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  // 5. Protección contra duplicados (idempotencia 2 min)
  const dedupHash = await computeDedupHash(parsed.app, parsed.amount_cents, parsed.merchant);
  const { data: existingDups, error: dupErr } = await supabase
    .from("transactions")
    .select("id")
    .eq("user_id", targetUserId)
    .is("deleted_at", null)
    .contains("metadata", { dedup_hash: dedupHash })
    .limit(1);

  if (!dupErr && existingDups && existingDups.length > 0) {
    return jsonResponse({
      ok: true,
      duplicated: true,
      transaction_id: existingDups[0].id,
      message: "Notificación duplicada detectada en ventana de 2 minutos; no se duplicó el gasto."
    }, 200);
  }

  // 6. Buscar (o crear automáticamente) la cuenta Yape o Lemon Cash del usuario
  const accountCfg = APP_ACCOUNT_CONFIG[parsed.app];
  const { data: userAccounts, error: accReadErr } = await supabase
    .from("accounts")
    .select("*")
    .eq("user_id", targetUserId)
    .is("deleted_at", null)
    .eq("is_active", true);

  if (accReadErr) {
    return jsonResponse({ ok: false, error: `Error leyendo cuentas: ${accReadErr.message}` }, 500);
  }

  const nowIso = new Date().toISOString();
  let targetAccount = (userAccounts || []).find((a) => accountCfg.matchPattern.test(a.name));

  if (!targetAccount) {
    const newAccount = {
      id: crypto.randomUUID(),
      user_id: targetUserId,
      name: accountCfg.defaultName,
      type: "digital_wallet",
      currency: "PEN",
      initial_balance_cents: 0,
      current_balance_cents: 0,
      projected_balance_cents: 0,
      credit_limit_cents: 0,
      color: accountCfg.color,
      icon: accountCfg.icon,
      include_in_net: true,
      is_active: true,
      version: 1,
      created_at: nowIso,
      updated_at: nowIso,
      deleted_at: null
    };

    const { error: createAccErr } = await supabase.from("accounts").insert(newAccount);
    if (createAccErr) {
      return jsonResponse({ ok: false, error: `Error creando cuenta ${accountCfg.defaultName}: ${createAccErr.message}` }, 500);
    }
    targetAccount = newAccount;
  }

  // 7. Resolver categoría de gasto automáticamente (con respaldo garantizado)
  const { data: userCategories, error: catReadErr } = await supabase
    .from("categories")
    .select("*")
    .eq("user_id", targetUserId)
    .is("deleted_at", null);

  if (catReadErr) {
    return jsonResponse({ ok: false, error: `Error leyendo categorías: ${catReadErr.message}` }, 500);
  }

  let targetCategory = matchExpenseCategory(parsed.merchant, userCategories || []);
  if (!targetCategory) {
    const fallbackCategory = {
      id: crypto.randomUUID(),
      user_id: targetUserId,
      name: "Otros Gastos",
      type: "expense",
      parent_id: null,
      icon: "📦",
      color: "#64748B",
      is_active: true,
      is_system: true,
      version: 1,
      created_at: nowIso,
      updated_at: nowIso,
      deleted_at: null
    };
    const { error: createCatErr } = await supabase.from("categories").insert(fallbackCategory);
    if (createCatErr) {
      return jsonResponse({ ok: false, error: `Error creando categoría por defecto: ${createCatErr.message}` }, 500);
    }
    targetCategory = fallbackCategory;
  }

  // 8. Insertar movimiento como GASTO LIQUIDADO (cleared) en public.transactions
  const operationDate = (typeof payload.operation_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(payload.operation_date))
    ? payload.operation_date
    : getLimaDateString();

  const txId = crypto.randomUUID();
  const newTx = {
    id: txId,
    user_id: targetUserId,
    type: "expense",
    amount_cents: parsed.amount_cents,
    account_id: targetAccount.id,
    destination_account_id: null,
    category_id: targetCategory.id,
    status: "cleared",
    operation_date: operationDate,
    description: parsed.description,
    accounting_nature: "operating",
    is_budgetable: true,
    metadata: {
      source: "macrodroid_webhook",
      app: parsed.app,
      merchant: parsed.merchant,
      dedup_hash: dedupHash,
      raw_title: typeof payload.title === "string" ? payload.title.slice(0, 120) : "",
      raw_text: typeof payload.text === "string" ? payload.text.slice(0, 250) : ""
    },
    version: 1,
    created_at: nowIso,
    updated_at: nowIso,
    deleted_at: null
  };

  const { error: txInsertErr } = await supabase.from("transactions").insert(newTx);
  if (txInsertErr) {
    return jsonResponse({ ok: false, error: `Error insertando gasto: ${txInsertErr.message}` }, 500);
  }

  // 9. Actualizar saldos real y proyectado de la cuenta (coherencia contable exacta)
  const nextCurrent = Number(targetAccount.current_balance_cents || 0) - parsed.amount_cents;
  const nextProjected = Number(targetAccount.projected_balance_cents || 0) - parsed.amount_cents;
  const nextVersion = Number(targetAccount.version || 1) + 1;

  const { error: accUpdateErr } = await supabase
    .from("accounts")
    .update({
      current_balance_cents: nextCurrent,
      projected_balance_cents: nextProjected,
      version: nextVersion,
      updated_at: nowIso
    })
    .eq("user_id", targetUserId)
    .eq("id", targetAccount.id);

  if (accUpdateErr) {
    // Rollback compensatorio si falló la actualización del saldo de la cuenta
    await supabase.from("transactions").delete().eq("user_id", targetUserId).eq("id", txId);
    return jsonResponse({ ok: false, error: `Error actualizando saldo de cuenta: ${accUpdateErr.message}` }, 500);
  }

  return jsonResponse({
    ok: true,
    ignored: false,
    duplicated: false,
    transaction_id: txId,
    account: {
      id: targetAccount.id,
      name: targetAccount.name,
      current_balance_cents: nextCurrent
    },
    category: {
      id: targetCategory.id,
      name: targetCategory.name
    },
    amount_cents: parsed.amount_cents,
    merchant: parsed.merchant,
    operation_date: operationDate,
    description: parsed.description
  }, 201);
});
