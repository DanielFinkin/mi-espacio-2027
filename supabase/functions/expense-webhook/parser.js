/**
 * Mi Espacio 2027 - Parser Seguro de Notificaciones Android (Yape y Lemon Cash)
 * Extrae aplicación origen, monto exacto en céntimos enteros (PEN) y comercio/destinatario.
 * Filtra automáticamente ingresos, cashbacks, devoluciones y divisas distintas a PEN.
 */

export const SUPPORTED_APPS = {
  YAPE: 'yape',
  LEMON_CASH: 'lemon_cash'
};

export const APP_ACCOUNT_CONFIG = {
  [SUPPORTED_APPS.YAPE]: {
    defaultName: 'Yape',
    matchPattern: /yape/i,
    color: '#7C3AED',
    icon: '💜',
    label: 'Yape'
  },
  [SUPPORTED_APPS.LEMON_CASH]: {
    defaultName: 'Lemon Cash',
    matchPattern: /lemon/i,
    color: '#10B981',
    icon: '🍋',
    label: 'Lemon Cash'
  }
};

const INCOMING_OR_NON_EXPENSE_REGEX =
  /(?:^|[\s.,!¡?:;])(te\s+envi[oó]|recibiste|te\s+yape[oó]|te\s+transfiri[oó]|dep[oó]sito|acreditad[oa]|cashback|reintegro|reembolso|devoluci[oó]n|ingres[oó]\s+dinero|te\s+pag[oó]|ganaste|recarga\s+exitosa|abono\s+recibido|compra\s+rechazada|pago\s+rechazado|saldo\s+insuficiente)(?=$|[\s.,!¡?:;])/i;

const EXPENSE_HINT_REGEX =
  /(?:^|[\s.,!¡?:;])(yapeaste|pagaste|enviaste\s+un\s+pago|compra(\s+aprobada|\s+exitosa)?|compraste|gastaste|consumiste|usaste\s+tu|tu\s+pago\s+de|pago\s+(exitoso|realizado|aprobado|con\s+tu|de\s+servicio|de\s+S\/)|debitamos|se\s+descont[oó]|realizaste\s+un\s+pago|transferiste)(?=$|[\s.,!¡?:;])/i;

const NON_PEN_CURRENCY_REGEX = /\b(US\$|USD|ARS|EUR|BTC|ETH|USDT|USDC)\b|(?<![S\/a-zA-Z])\$(?!\/)/i;

/**
 * Detecta si la notificación pertenece a Yape o Lemon Cash.
 */
export function detectApp({ app = '', package_name = '', title = '', text = '' } = {}) {
  const hint = `${app} ${package_name}`.toLowerCase();
  if (hint.includes('yape')) return SUPPORTED_APPS.YAPE;
  if (hint.includes('lemon')) return SUPPORTED_APPS.LEMON_CASH;

  const content = `${title} ${text}`.toLowerCase();
  if (/\b(yape|yapeaste|yapeo)\b/i.test(content)) return SUPPORTED_APPS.YAPE;
  if (/\b(lemon|lemon\s*cash|lemon\s*card)\b/i.test(content)) return SUPPORTED_APPS.LEMON_CASH;

  return null;
}

/**
 * Convierte una cadena numérica monetaria a céntimos enteros exactos sin coma flotante.
 * Soporta "15.50", "15,50", "1,250.90", "1.250,90", "25".
 */
export function parseAmountStringToCents(rawNumber) {
  if (rawNumber === null || rawNumber === undefined) return null;
  let cleaned = String(rawNumber).trim().replace(/\s+/g, '');
  if (!cleaned) return null;

  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');

  if (hasDot && hasComma) {
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastComma > lastDot) {
      // Formato europeo/LATAM: 1.250,90
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // Formato estándar Perú/US: 1,250.90
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      cleaned = `${parts[0]}.${parts[1]}`;
    } else {
      // Separador de miles ej. "1,250"
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    const parts = cleaned.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      // Separador de miles ej. "1.250"
      cleaned = cleaned.replace(/\./g, '');
    }
  }

  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;

  const [wholePart, decPart = ''] = cleaned.split('.');
  const paddedDec = (decPart + '00').slice(0, 2);
  const cents = parseInt(wholePart, 10) * 100 + parseInt(paddedDec, 10);

  if (!Number.isSafeInteger(cents) || cents <= 0) return null;
  return cents;
}

/**
 * Extrae el monto en céntimos PEN desde el texto de la notificación.
 */
export function extractPenAmountCents(fullText) {
  if (!fullText || typeof fullText !== 'string') return { amountCents: null, nonPen: false };

  // 1. Buscar explícitamente formatos en Soles (S/, S/., PEN, soles)
  const penPatterns = [
    /(?:S\/\.?|PEN)\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})|[0-9]+(?:[.,][0-9]{1,2})?)/i,
    /([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})|[0-9]+(?:[.,][0-9]{1,2})?)\s*(?:soles|PEN)\b/i
  ];

  for (const regex of penPatterns) {
    const match = fullText.match(regex);
    if (match && match[1]) {
      const cents = parseAmountStringToCents(match[1]);
      if (cents) return { amountCents: cents, nonPen: false };
    }
  }

  // 2. Si no apareció S/ o PEN, verificar si es otra moneda (USD, ARS, crypto)
  if (NON_PEN_CURRENCY_REGEX.test(fullText)) {
    return { amountCents: null, nonPen: true };
  }

  return { amountCents: null, nonPen: false };
}

/**
 * Extrae el nombre del comercio o destinatario desde el texto de la notificación.
 */
export function extractMerchant(text, title = '') {
  const combined = `${text || ''}`.trim();
  if (!combined) return 'Consumo registrado';

  const patterns = [
    // "Pagaste S/ 45.00 en Starbucks Perú con tu..." / "Compra aprobada por S/ 20 en Tambo"
    /(?:S\/\.?|PEN)\s*[0-9.,]+\s+(?:en|a|para)\s+([^\n.!¡?]+)/i,
    // "45.00 soles en Tambo" / "45 soles a Juan Pérez"
    /[0-9.,]+\s*soles\s+(?:en|a|para)\s+([^\n.!¡?]+)/i,
    // "a favor de ..." / "comercio: ..."
    /(?:comercio|destinatario|establecimiento|beneficiario)\s*[:\-]\s*([^\n.!¡?]+)/i,
    // Genérico: "... en <Comercio>" o "... a <Destinatario>"
    /\b(?:yapeaste|pagaste|compraste|gastaste|consumiste|enviaste\s+un\s+pago)\b.*?\b(?:en|a)\s+([^\n.!¡?]+)/i
  ];

  let rawMerchant = '';
  for (const regex of patterns) {
    const match = combined.match(regex);
    if (match && match[1]) {
      rawMerchant = match[1].trim();
      break;
    }
  }

  if (!rawMerchant && title && !/^(yape!?|lemon(\s*cash)?|notificaci[oó]n)$/i.test(title.trim())) {
    rawMerchant = title.trim();
  }

  if (!rawMerchant) return 'Consumo sin comercio';

  // Limpiar colas informativas comunes de Yape / Lemon Cash
  let cleaned = rawMerchant
    .replace(/\s+(?:con\s+tu\s+(?:tarjeta|lemon\s*card|yape|cuenta)|fue\s+(?:exitos[oa]|aprobad[oa])|el\s+\d{1,2}[\/\-]\d{1,2}.*|por\s+(?:S\/|PEN).*|desde\s+tu.*|y\s+ganaste.*|revisa\s+tu.*).*$/i, '')
    .replace(/[\s\-–—:,;]+$/, '')
    .trim();

  if (!cleaned) cleaned = rawMerchant.trim();
  return cleaned.substring(0, 120);
}

/**
 * Sugiere la mejor categoría de gasto según el comercio y las categorías reales del usuario.
 */
export function matchExpenseCategory(merchant, categories = []) {
  const activeExpenses = categories.filter(c => c.type === 'expense' && c.is_active !== false && !c.deleted_at);
  if (activeExpenses.length === 0) return null;

  const text = (merchant || '').toLowerCase();

  const rules = [
    {
      keywords: /tambo|oxxo|mass|plaza\s*vea|metro|wong|vivanda|tottt?us|makro|rappi|pedidos\s*ya|uber\s*eats|starbucks|mcdonald|kfc|bembos|popeyes|pizza|papa\s*john|domino|burger|poller|chifa|restaur|caf[eé]|panader|bodega|mercado|supermercado|listo/i,
      catPattern: /alimentaci|comida|supermercado/i
    },
    {
      keywords: /uber|indrive|cabify|didi|yango|taxi|metropolitano|linea\s*1|tren|grifo|primax|repsol|petroper|pecsa|peaje|estacionamiento|cochera|combustible|gasolina/i,
      catPattern: /transporte|movilidad/i
    },
    {
      keywords: /enel|pluz|luz\s*del\s*sur|sedapal|claro|movistar|entel|bitel|win|wow|internet|electricidad|agua|calidda|gas\s*natural/i,
      catPattern: /servicios\s*b[aá]sicos|servicios/i
    },
    {
      keywords: /inkafarma|mifarma|botica|farmacia|cl[ií]nica|hospital|laboratorio|m[eé]dic|dental|salud/i,
      catPattern: /salud|farmacia/i
    },
    {
      keywords: /netflix|spotify|disney|hbo|max|prime\s*video|youtube|cineplanet|cinemark|cinepolis|steam|playstation|xbox|nintendo|twitch|teleticket|joinnus|bar|discoteca/i,
      catPattern: /entretenimiento|ocio/i
    },
    {
      keywords: /udemy|coursera|platzi|universidad|instituto|academia|librer|crisol|ibero|colegio|curso/i,
      catPattern: /educaci[oó]n|desarrollo/i
    },
    {
      keywords: /alquiler|renta|mantenimiento\s*edificio|condominio|sodimac|promart|maestro|homecenter/i,
      catPattern: /vivienda|alquiler|hogar/i
    }
  ];

  for (const rule of rules) {
    if (rule.keywords.test(text)) {
      const found = activeExpenses.find(c => rule.catPattern.test(c.name));
      if (found) return found;
    }
  }

  return activeExpenses.find(c => /otros\s*gastos/i.test(c.name)) || activeExpenses[0];
}

/**
 * Parsea un payload completo proveniente de MacroDroid.
 * Soporta tanto texto crudo de notificación (`title` + `text`) como campos pre-extraídos (`amount`, `merchant`).
 */
export function parseNotificationPayload(payload = {}) {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, ignored: false, error: 'Payload JSON inválido.' };
  }

  const title = typeof payload.title === 'string' ? payload.title.trim() : '';
  const text = typeof payload.text === 'string' ? payload.text.trim() : '';
  const fullText = `${title} ${text}`.trim();

  const app = detectApp({
    app: payload.app || payload.source || '',
    package_name: payload.package_name || '',
    title,
    text
  });

  if (!app) {
    return {
      ok: false,
      ignored: true,
      reason: 'unsupported_app',
      message: 'La notificación no corresponde a Yape ni a Lemon Cash.'
    };
  }

  // Modo pre-parseado explícito (si MacroDroid envía amount y merchant directos)
  const hasExplicitAmount = payload.amount !== undefined && payload.amount !== null && String(payload.amount).trim() !== '';

  if (!hasExplicitAmount && !payload.force_expense) {
    if (INCOMING_OR_NON_EXPENSE_REGEX.test(fullText)) {
      return {
        ok: false,
        ignored: true,
        reason: 'incoming_or_non_expense',
        app,
        message: 'Notificación ignorada: corresponde a ingreso, cashback, devolución o rechazo.'
      };
    }

    if (!EXPENSE_HINT_REGEX.test(fullText)) {
      return {
        ok: false,
        ignored: true,
        reason: 'not_a_payment_notification',
        app,
        message: 'Notificación informativa/promocional sin confirmación de pago.'
      };
    }
  }

  let amountCents = null;
  if (hasExplicitAmount) {
    amountCents = parseAmountStringToCents(payload.amount);
  } else {
    const extracted = extractPenAmountCents(fullText);
    if (extracted.nonPen) {
      return {
        ok: false,
        ignored: true,
        reason: 'currency_not_pen',
        app,
        message: 'Moneda distinta a Soles (PEN) ignorada para proteger la contabilidad en PEN.'
      };
    }
    amountCents = extracted.amountCents;
  }

  if (!amountCents || amountCents <= 0) {
    return {
      ok: false,
      ignored: true,
      reason: 'amount_not_found',
      app,
      message: 'No se encontró un importe válido en Soles (PEN) en la notificación.'
    };
  }

  const merchant = (typeof payload.merchant === 'string' && payload.merchant.trim())
    ? payload.merchant.trim().substring(0, 120)
    : extractMerchant(text, title);

  const appLabel = APP_ACCOUNT_CONFIG[app].label;
  const description = `${merchant} (${appLabel})`.substring(0, 255);

  return {
    ok: true,
    ignored: false,
    app,
    amount_cents: amountCents,
    merchant,
    description
  };
}
