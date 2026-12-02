/**
 * Mi Espacio 2027 - Supabase Edge Function: expense-webhook (v2)
 * Automatización completa desde MacroDroid (Android):
 *  1. Yape recibido de Daniel Elías Díaz -> Transferencia liquidada Lemon Cash -> Yape.
 *  2. Yape recibido de terceros -> Ingreso liquidado en Yape.
 *  3. Yape saliente -> Gasto liquidado en Yape.
 *  4. Lemon Cash (app o correo Gmail com.google.android.gm) -> Gasto liquidado en Lemon Cash
 *     (o Transferencia Lemon Cash -> Yape deduplicada si el destinatario es Daniel Elías Díaz).
 */

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import {
  APP_ACCOUNT_CONFIG,
  OPERATION_KINDS,
  matchExpenseCategory,
  matchIncomeCategory,
  parseNotificationPayload
} from "./parser.js";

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

async function computeDedupHash(dedupKey: string): Promise<string> {
  // Ventana de 2 minutos para evitar duplicados entre re-disparos o entre Gmail y Yape/Lemon
  const bucket2Min = Math.floor(Date.now() / 120000);
  const normalized = `${dedupKey}|${bucket2Min}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function resolveOrCreateAccount(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  userAccounts: Record<string, unknown>[],
  appKey: string,
  nowIso: string
) {
  const cfg = APP_ACCOUNT_CONFIG[appKey];
  const existing = userAccounts.find((a) => cfg.matchPattern.test(String(a.name || "")));
  if (existing) return existing;

  const newAccount = {
    id: crypto.randomUUID(),
    user_id: userId,
    name: cfg.defaultName,
    type: "digital_wallet",
    currency: "PEN",
    initial_balance_cents: 0,
    current_balance_cents: 0,
    projected_balance_cents: 0,
    credit_limit_cents: 0,
    color: cfg.color,
    icon: cfg.icon,
    include_in_net: true,
    is_active: true,
    version: 1,
    created_at: nowIso,
    updated_at: nowIso,
    deleted_at: null
  };

  const { error } = await supabase.from("accounts").insert(newAccount);
  if (error) {
    throw new Error(`Error creando cuenta ${cfg.defaultName}: ${error.message}`);
  }
  userAccounts.push(newAccount);
  return newAccount;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "Método no permitido. Usa POST." }, 405);
  }

  // 1. Autenticación estricta en tiempo constante contra WEBHOOK_SECRET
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

  // 2. Parsear JSON
  let payload: Record<string, unknown>;
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ ok: false, error: "El cuerpo de la petición debe ser JSON válido." }, 400);
  }

  // 3. Parsear y clasificar la notificación (gasto, ingreso o transferencia)
  const ownerNamePattern = (Deno.env.get("OWNER_NAME_PATTERN") || "").trim() || null;
  const parsed = parseNotificationPayload(payload, { ownerNamePattern });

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

  // 4. Conectar con Service Role del lado servidor
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const targetUserId = (Deno.env.get("WEBHOOK_USER_ID") || DEFAULT_USER_ID).trim();

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ ok: false, error: "Entorno interno de Supabase incompleto." }, 500);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  // 5. Deduplicación cruzada (2 min) entre re-disparos y entre Gmail + Yape/Lemon
  const dedupHash = await computeDedupHash(parsed.dedup_key);
  const { data: existingDups, error: dupErr } = await supabase
    .from("transactions")
    .select("id, type")
    .eq("user_id", targetUserId)
    .is("deleted_at", null)
    .contains("metadata", { dedup_hash: dedupHash })
    .limit(1);

  if (!dupErr && existingDups && existingDups.length > 0) {
    return jsonResponse({
      ok: true,
      duplicated: true,
      transaction_id: existingDups[0].id,
      type: existingDups[0].type,
      message: "Operación duplicada detectada en ventana de 2 minutos; no se duplicó el registro."
    }, 200);
  }

  // 6. Leer cuentas activas del usuario
  const { data: accountsRows, error: accReadErr } = await supabase
    .from("accounts")
    .select("*")
    .eq("user_id", targetUserId)
    .is("deleted_at", null)
    .eq("is_active", true);

  if (accReadErr) {
    return jsonResponse({ ok: false, error: `Error leyendo cuentas: ${accReadErr.message}` }, 500);
  }

  const userAccounts = [...(accountsRows || [])];
  const nowIso = new Date().toISOString();
  const operationDate = (typeof payload.operation_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(payload.operation_date))
    ? payload.operation_date
    : getLimaDateString();

  let sourceAccount: Record<string, unknown>;
  let destAccount: Record<string, unknown> | null = null;
  let targetCategory: Record<string, unknown> | null = null;

  try {
    sourceAccount = await resolveOrCreateAccount(supabase, targetUserId, userAccounts, parsed.source_app, nowIso);
    if (parsed.kind === OPERATION_KINDS.TRANSFER && parsed.destination_app) {
      destAccount = await resolveOrCreateAccount(supabase, targetUserId, userAccounts, parsed.destination_app, nowIso);
    }
  } catch (err) {
    return jsonResponse({ ok: false, error: (err as Error).message }, 500);
  }

  // 7. Resolver categoría (solo para expense e income; transfer SIEMPRE tiene category_id = null)
  if (parsed.kind !== OPERATION_KINDS.TRANSFER) {
    const { data: userCategories, error: catReadErr } = await supabase
      .from("categories")
      .select("*")
      .eq("user_id", targetUserId)
      .is("deleted_at", null);

    if (catReadErr) {
      return jsonResponse({ ok: false, error: `Error leyendo categorías: ${catReadErr.message}` }, 500);
    }

    if (parsed.kind === OPERATION_KINDS.EXPENSE) {
      targetCategory = matchExpenseCategory(parsed.merchant, userCategories || []);
      if (!targetCategory) {
        const fallbackExp = {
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
        const { error: catErr } = await supabase.from("categories").insert(fallbackExp);
        if (catErr) return jsonResponse({ ok: false, error: `Error creando categoría de gasto: ${catErr.message}` }, 500);
        targetCategory = fallbackExp;
      }
    } else if (parsed.kind === OPERATION_KINDS.INCOME) {
      targetCategory = matchIncomeCategory(userCategories || []);
      if (!targetCategory) {
        const fallbackInc = {
          id: crypto.randomUUID(),
          user_id: targetUserId,
          name: "Otros Ingresos",
          type: "income",
          parent_id: null,
          icon: "💵",
          color: "#10B981",
          is_active: true,
          is_system: true,
          version: 1,
          created_at: nowIso,
          updated_at: nowIso,
          deleted_at: null
        };
        const { error: catErr } = await supabase.from("categories").insert(fallbackInc);
        if (catErr) return jsonResponse({ ok: false, error: `Error creando categoría de ingreso: ${catErr.message}` }, 500);
        targetCategory = fallbackInc;
      }
    }
  }

  // 8. Insertar movimiento liquidado (expense, income o transfer)
  const txId = crypto.randomUUID();
  const newTx = {
    id: txId,
    user_id: targetUserId,
    type: parsed.kind,
    amount_cents: parsed.amount_cents,
    account_id: String(sourceAccount.id),
    destination_account_id: destAccount ? String(destAccount.id) : null,
    category_id: targetCategory ? String(targetCategory.id) : null,
    status: "cleared",
    operation_date: operationDate,
    description: parsed.description,
    accounting_nature: "operating",
    is_budgetable: parsed.kind === OPERATION_KINDS.EXPENSE,
    metadata: {
      source: "macrodroid_webhook",
      channel: parsed.channel,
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
    return jsonResponse({ ok: false, error: `Error insertando movimiento: ${txInsertErr.message}` }, 500);
  }

  // 9. Actualizar saldos exactos en public.accounts (con rollback compensatorio si algo falla)
  const sourceDelta = parsed.kind === OPERATION_KINDS.INCOME ? parsed.amount_cents : -parsed.amount_cents;
  const origSourceCurr = Number(sourceAccount.current_balance_cents || 0);
  const origSourceProj = Number(sourceAccount.projected_balance_cents || 0);
  const origSourceVer = Number(sourceAccount.version || 1);

  const nextSourceCurr = origSourceCurr + sourceDelta;
  const nextSourceProj = origSourceProj + sourceDelta;

  const { error: srcUpdErr } = await supabase
    .from("accounts")
    .update({
      current_balance_cents: nextSourceCurr,
      projected_balance_cents: nextSourceProj,
      version: origSourceVer + 1,
      updated_at: nowIso
    })
    .eq("user_id", targetUserId)
    .eq("id", String(sourceAccount.id));

  if (srcUpdErr) {
    await supabase.from("transactions").delete().eq("user_id", targetUserId).eq("id", txId);
    return jsonResponse({ ok: false, error: `Error actualizando cuenta origen: ${srcUpdErr.message}` }, 500);
  }

  let nextDestCurr: number | null = null;
  if (parsed.kind === OPERATION_KINDS.TRANSFER && destAccount) {
    const origDestCurr = Number(destAccount.current_balance_cents || 0);
    const origDestProj = Number(destAccount.projected_balance_cents || 0);
    const origDestVer = Number(destAccount.version || 1);

    nextDestCurr = origDestCurr + parsed.amount_cents;
    const nextDestProj = origDestProj + parsed.amount_cents;

    const { error: destUpdErr } = await supabase
      .from("accounts")
      .update({
        current_balance_cents: nextDestCurr,
        projected_balance_cents: nextDestProj,
        version: origDestVer + 1,
        updated_at: nowIso
      })
      .eq("user_id", targetUserId)
      .eq("id", String(destAccount.id));

    if (destUpdErr) {
      // Revertir cuenta origen y borrar transacción
      await supabase
        .from("accounts")
        .update({
          current_balance_cents: origSourceCurr,
          projected_balance_cents: origSourceProj,
          version: origSourceVer,
          updated_at: String(sourceAccount.updated_at || nowIso)
        })
        .eq("user_id", targetUserId)
        .eq("id", String(sourceAccount.id));
      await supabase.from("transactions").delete().eq("user_id", targetUserId).eq("id", txId);
      return jsonResponse({ ok: false, error: `Error actualizando cuenta destino: ${destUpdErr.message}` }, 500);
    }
  }

  return jsonResponse({
    ok: true,
    ignored: false,
    duplicated: false,
    transaction_id: txId,
    type: parsed.kind,
    account: {
      id: sourceAccount.id,
      name: sourceAccount.name,
      current_balance_cents: nextSourceCurr
    },
    destination_account: destAccount ? {
      id: destAccount.id,
      name: destAccount.name,
      current_balance_cents: nextDestCurr
    } : null,
    category: targetCategory ? {
      id: targetCategory.id,
      name: targetCategory.name
    } : null,
    amount_cents: parsed.amount_cents,
    merchant: parsed.merchant,
    operation_date: operationDate,
    description: parsed.description
  }, 201);
});
