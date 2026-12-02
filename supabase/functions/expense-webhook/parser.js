/**
 * Mi Espacio 2027 - Parser Seguro de Notificaciones Android (Yape, Lemon Cash y Gmail)
 *
 * Reglas soportadas:
 * 1. Yape propio ("Daniel Elías Diaz te envió un pago") -> Transferencia liquidada Lemon Cash -> Yape.
 * 2. Yape de terceros ("<Otra Persona> te envió un pago") -> Ingreso liquidado en Yape.
 * 3. Yape saliente ("Yapeaste S/ ... a ...") -> Gasto liquidado en Yape.
 * 4. Lemon Cash (app o correo Gmail com.google.android.gm):
 *    - Comprobante de transferencia hacia Daniel Elías Díaz -> Transferencia Lemon Cash -> Yape (dedup compartido con Yape).
 *    - Comprobante de pago / transferencia a terceros o comercios -> Gasto liquidado en Lemon Cash.
 * 5. Filtra automáticamente promociones, OTPs, cashbacks, depósitos recibidos en Lemon y divisas distintas a PEN.
 */

export const SUPPORTED_APPS = {
  YAPE: 'yape',
  LEMON_CASH: 'lemon_cash'
};

export const OPERATION_KINDS = {
  EXPENSE: 'expense',
  INCOME: 'income',
  TRANSFER: 'transfer'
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

// Coincidencia flexible sin tildes para el propietario (Daniel Elías Díaz)
const DEFAULT_OWNER_NAME_REGEX =
  /\b(?:daniel\s+(?:elias\s+)?diaz(?:\s+chunga)?|diaz\s+(?:chunga\s+)?daniel)\b/i;

const YAPE_INCOMING_REGEX =
  /(?:^|[\s.,!¡?:;])(te\s+envi[oó](?:\s+un\s+pago)?|te\s+yape[oó]|recibiste\s+(?:un\s+)?(?:pago|yapeo|S\/)|te\s+pag[oó])(?=$|[\s.,!¡?:;])/i;

const LEMON_NON_EXPENSE_REGEX =
  /(?:^|[\s.,!¡?:;])(recibiste|te\s+envi[oó]|te\s+transfiri[oó]|dep[oó]sito|acreditad[oa]|cashback|reintegro|reembolso|devoluci[oó]n|ingres[oó]\s+dinero|ganaste|recarga\s+exitosa|abono\s+recibido|compra\s+rechazada|pago\s+rechazado|saldo\s+insuficiente|c[oó]digo\s+de\s+verificaci[oó]n)(?=$|[\s.,!¡?:;])/i;

const EXPENSE_HINT_REGEX =
  /(?:^|[\s.,!¡?:;])(yapeaste|pagaste|enviaste\s+(?:un\s+pago|una\s+transferencia|dinero|S\/)|compra(\s+aprobada|\s+exitosa)?|compraste|gastaste|consumiste|usaste\s+tu|tu\s+pago\s+de|pago\s+(exitoso|realizado|aprobado|con\s+tu|de\s+servicio|de\s+S\/)|comprobante\s+de\s+(pago|transferencia|compra)|debitamos|se\s+descont[oó]|realizaste\s+(?:un\s+pago|una\s+transferencia)|transferiste|transferencia\s+(exitosa|realizada|enviada|aprobada|de\s+S\/|por\s+S\/))(?=$|[\s.,!¡?:;])/i;

const NON_PEN_CURRENCY_REGEX = /\b(US\$|USD|ARS|EUR|BTC|ETH|USDT|USDC)\b|(?<![S\/a-zA-Z])\$(?!\/)/i;

export function normalizeForMatch(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isOwnerName(text, customOwnerPattern = null) {
  const normalized = normalizeForMatch(text);
  if (!normalized) return false;
  if (customOwnerPattern) {
    try {
      const rx = new RegExp(normalizeForMatch(customOwnerPattern), 'i');
      if (rx.test(normalized)) return true;
    } catch (_) {}
  }
  return DEFAULT_OWNER_NAME_REGEX.test(normalized);
}

/**
 * Detecta la fuente de la notificación: Yape, Lemon Cash o Gmail con comprobante de Lemon Cash.
 */
export function detectSource({ app = '', package_name = '', title = '', text = '', big_text = '' } = {}) {
  const pkg = `${app} ${package_name}`.toLowerCase();
  const content = `${title} ${text} ${big_text}`.toLowerCase();

  // 1. Notificación de Gmail -> solo aceptar correos de Lemon Cash
  if (pkg.includes('com.google.android.gm') || pkg.includes('gmail')) {
    if (/\blemon(\s*cash|\s*card)?\b/i.test(content)) {
      return { app: SUPPORTED_APPS.LEMON_CASH, channel: 'gmail' };
    }
    return { app: null, channel: 'gmail' };
  }

  // 2. App directa Yape o Lemon Cash
  if (pkg.includes('yape')) return { app: SUPPORTED_APPS.YAPE, channel: 'app' };
  if (pkg.includes('lemon')) return { app: SUPPORTED_APPS.LEMON_CASH, channel: 'app' };

  // 3. Fallback por contenido si no vino package_name
  if (/\b(yape|yapeaste|yapeo)\b/i.test(content)) {
    return { app: SUPPORTED_APPS.YAPE, channel: 'app' };
  }
  if (/\b(lemon|lemon\s*cash|lemon\s*card)\b/i.test(content)) {
    return { app: SUPPORTED_APPS.LEMON_CASH, channel: 'app' };
  }

  return { app: null, channel: 'unknown' };
}

/**
 * Convierte una cadena numérica monetaria a céntimos enteros exactos sin coma flotante.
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
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      cleaned = `${parts[0]}.${parts[1]}`;
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    const parts = cleaned.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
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

  if (NON_PEN_CURRENCY_REGEX.test(fullText)) {
    return { amountCents: null, nonPen: true };
  }

  return { amountCents: null, nonPen: false };
}

/**
 * Extrae el remitente de un Yape recibido (ej. "Juan Pérez te envió un pago por S/ 50").
 */
export function extractYapeSender(text, title = '') {
  const combined = `${text || ''}`.trim();

  const patterns = [
    // "Yape! Juan Pérez te envió un pago por S/ 20" o "Daniel Elías Diaz te envió un pago..."
    /^(?:yape!?\s*[:\-–]?\s*)?([^\n.!¡?]+?)\s+(?:te\s+envi[oó]|te\s+yape[oó]|te\s+pag[oó])/i,
    // "Recibiste un pago de S/ 20 de Juan Pérez" / "Recibiste S/ 20 de María López"
    /recibiste\s+(?:un\s+(?:pago|yapeo)\s+(?:por\s+|de\s+)?)?(?:(?:S\/\.?|PEN)\s*[0-9.,]+\s+)?de\s+([^\n.!¡?]+)/i
  ];

  for (const regex of patterns) {
    const match = combined.match(regex);
    if (match && match[1]) {
      const cleaned = match[1]
        .replace(/^(?:yape!?\s*[:\-–]?\s*|confirmaci[oó]n\s+de\s+pago\s*[:\-–]?\s*)/i, '')
        .replace(/\s+(?:por\s+(?:S\/|PEN).*|el\s+\d{1,2}[\/\-]\d{1,2}.*)$/i, '')
        .replace(/[\s\-–—:,;]+$/, '')
        .trim();
      if (cleaned) return cleaned.substring(0, 120);
    }
  }

  if (title && !/^(yape!?|confirmaci[oó]n\s+de\s+pago|notificaci[oó]n)$/i.test(title.trim())) {
    return title.trim().substring(0, 120);
  }

  return 'Contacto Yape';
}

/**
 * Extrae el nombre del comercio o destinatario desde pagos/transferencias salientes.
 */
export function extractMerchant(text, title = '') {
  const combined = `${text || ''}`.trim();
  if (!combined) return 'Consumo registrado';

  const patterns = [
    /(?:S\/\.?|PEN)\s*[0-9.,]+\s+(?:en|a|para)\s+([^\n.!¡?]+)/i,
    /[0-9.,]+\s*soles\s+(?:en|a|para)\s+([^\n.!¡?]+)/i,
    /(?:comercio|destinatario|establecimiento|beneficiario)\s*[:\-]\s*([^\n.!¡?]+)/i,
    /\b(?:yapeaste|pagaste|compraste|gastaste|consumiste|transferiste|enviaste\s+(?:un\s+pago|una\s+transferencia))\b.*?\b(?:en|a)\s+([^\n.!¡?]+)/i
  ];

  let rawMerchant = '';
  for (const regex of patterns) {
    const match = combined.match(regex);
    if (match && match[1]) {
      rawMerchant = match[1].trim();
      break;
    }
  }

  if (!rawMerchant && title && !/^(yape!?|lemon(\s*cash)?|gmail|notificaci[oó]n|comprobante\s+de\s+(pago|transferencia))$/i.test(title.trim())) {
    rawMerchant = title.trim();
  }

  if (!rawMerchant) return 'Consumo sin comercio';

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
 * Sugiere la categoría de ingreso para Yapes recibidos de terceros.
 */
export function matchIncomeCategory(categories = []) {
  const activeIncomes = categories.filter(c => c.type === 'income' && c.is_active !== false && !c.deleted_at);
  if (activeIncomes.length === 0) return null;
  return activeIncomes.find(c => /otros\s*ingresos/i.test(c.name)) || activeIncomes[0];
}

/**
 * Parsea un payload completo proveniente de MacroDroid (Yape, Lemon Cash o Gmail de Lemon Cash).
 */
export function parseNotificationPayload(payload = {}, options = {}) {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, ignored: false, error: 'Payload JSON inválido.' };
  }

  const title = typeof payload.title === 'string' ? payload.title.trim() : '';
  const text = typeof payload.text === 'string' ? payload.text.trim() : '';
  const bigText = typeof payload.big_text === 'string' ? payload.big_text.trim() : '';
  const bodyText = [text, bigText].filter(Boolean).join(' ').trim();
  const fullText = [title, bodyText].filter(Boolean).join(' ').trim();

  const { app, channel } = detectSource({
    app: payload.app || payload.source || '',
    package_name: payload.package_name || '',
    title,
    text,
    big_text: bigText
  });

  if (!app) {
    return {
      ok: false,
      ignored: true,
      reason: channel === 'gmail' ? 'gmail_not_lemon_cash' : 'unsupported_app',
      message: channel === 'gmail'
        ? 'Correo de Gmail ignorado: no corresponde a Lemon Cash.'
        : 'La notificación no corresponde a Yape ni a Lemon Cash.'
    };
  }

  const hasExplicitAmount = payload.amount !== undefined && payload.amount !== null && String(payload.amount).trim() !== '';

  // Extraer monto en PEN (o detectar otra divisa)
  let amountCents = null;
  let nonPen = false;
  if (hasExplicitAmount) {
    amountCents = parseAmountStringToCents(payload.amount);
  } else {
    const extracted = extractPenAmountCents(fullText);
    amountCents = extracted.amountCents;
    nonPen = extracted.nonPen;
  }

  // =========================================================================
  // RAMA A: YAPE RECIBIDO ("te envió un pago" / "te yapeó" / "recibiste...")
  //   - Si el remitente es el propio usuario (Daniel Elías Díaz) -> TRANSFERENCIA Lemon Cash -> Yape
  //   - Si el remitente es otra persona -> INGRESO liquidado en Yape
  // =========================================================================
  if (app === SUPPORTED_APPS.YAPE && !hasExplicitAmount && YAPE_INCOMING_REGEX.test(fullText)) {
    if (nonPen) {
      return {
        ok: false,
        ignored: true,
        reason: 'currency_not_pen',
        app,
        message: 'Moneda distinta a Soles (PEN) ignorada.'
      };
    }
    if (!amountCents || amountCents <= 0) {
      return {
        ok: false,
        ignored: true,
        reason: 'amount_not_found',
        app,
        message: 'No se encontró un importe válido en Soles (PEN) en el Yape recibido.'
      };
    }

    const sender = extractYapeSender(bodyText || fullText, title);
    const isSelf = isOwnerName(sender, options.ownerNamePattern) || isOwnerName(fullText, options.ownerNamePattern);

    if (isSelf) {
      return {
        ok: true,
        ignored: false,
        kind: OPERATION_KINDS.TRANSFER,
        app: SUPPORTED_APPS.YAPE,
        channel,
        source_app: SUPPORTED_APPS.LEMON_CASH,
        destination_app: SUPPORTED_APPS.YAPE,
        amount_cents: amountCents,
        merchant: sender,
        description: 'Transferencia Lemon Cash → Yape (Recarga propia)',
        dedup_key: `transfer|lemon_to_yape|${amountCents}`
      };
    }

    return {
      ok: true,
      ignored: false,
      kind: OPERATION_KINDS.INCOME,
      app: SUPPORTED_APPS.YAPE,
      channel,
      source_app: SUPPORTED_APPS.YAPE,
      destination_app: null,
      amount_cents: amountCents,
      merchant: sender,
      description: `Yape recibido de ${sender}`.substring(0, 255),
      dedup_key: `income|yape|${amountCents}|${normalizeForMatch(sender).toLowerCase()}`
    };
  }

  // =========================================================================
  // RAMA B: GASTOS / TRANSFERENCIAS SALIENTES (Yape saliente, Lemon Cash app o Gmail Lemon Cash)
  // =========================================================================
  if (!hasExplicitAmount && !payload.force_expense) {
    if (LEMON_NON_EXPENSE_REGEX.test(fullText)) {
      return {
        ok: false,
        ignored: true,
        reason: 'incoming_or_non_expense',
        app,
        message: 'Notificación ignorada: corresponde a ingreso, cashback, devolución, OTP o rechazo.'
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

  if (nonPen) {
    return {
      ok: false,
      ignored: true,
      reason: 'currency_not_pen',
      app,
      message: 'Moneda distinta a Soles (PEN) ignorada para proteger la contabilidad en PEN.'
    };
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
    : extractMerchant(bodyText || fullText, title);

  // Si un comprobante de Lemon Cash (app o Gmail) es una transferencia a Daniel Elías Díaz (propia hacia Yape),
  // registrarlo como Transferencia Lemon Cash -> Yape con el MISMO dedup_key que la notificación de Yape
  // para garantizar que nunca se duplique ni se descuente dos veces de Lemon Cash.
  if (app === SUPPORTED_APPS.LEMON_CASH && isOwnerName(merchant, options.ownerNamePattern)) {
    return {
      ok: true,
      ignored: false,
      kind: OPERATION_KINDS.TRANSFER,
      app: SUPPORTED_APPS.LEMON_CASH,
      channel,
      source_app: SUPPORTED_APPS.LEMON_CASH,
      destination_app: SUPPORTED_APPS.YAPE,
      amount_cents: amountCents,
      merchant,
      description: 'Transferencia Lemon Cash → Yape (Recarga propia)',
      dedup_key: `transfer|lemon_to_yape|${amountCents}`
    };
  }

  const appLabel = APP_ACCOUNT_CONFIG[app].label;
  const description = `${merchant} (${appLabel})`.substring(0, 255);

  return {
    ok: true,
    ignored: false,
    kind: OPERATION_KINDS.EXPENSE,
    app,
    channel,
    source_app: app,
    destination_app: null,
    amount_cents: amountCents,
    merchant,
    description,
    dedup_key: `expense|${app}|${amountCents}|${normalizeForMatch(merchant).toLowerCase()}`
  };
}
