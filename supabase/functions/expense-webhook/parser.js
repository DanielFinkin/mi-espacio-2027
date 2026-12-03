/**
 * Mi Espacio 2027 - Parser OCR de Comprobantes Compartidos desde MacroDroid ("source": "ocr_share")
 *
 * Modo exclusivo OCR (notificaciones automáticas de Yape/Gmail desactivadas para evitar
 * duplicar pagos fijos manuales):
 *  1. Transferencias entre mis cuentas (transfer):
 *     Si el comprobante de Lemon Cash, BBVA, Interbank o Yape muestra el nombre del titular
 *     (Daniel Elías Díaz / Daniel Díaz) como destinatario/receptor, identifica la cuenta de
 *     origen y destino (por defecto Yape) y genera una Transferencia Liquidada.
 *  2. Comidas y gastos diarios (expense):
 *     Si el destinatario es cualquier comercio o tercero (y NO aparece el titular como receptor),
 *     descuenta el importe en Soles (S/) como Gasto Liquidado desde la cuenta emisora
 *     (Yape, Lemon Cash, BBVA o Interbank), asignando por defecto "Alimentación y Supermercado"
 *     (o la categoría específica si el comercio pertenece a Transporte, Salud, Servicios, etc.).
 */

export const SUPPORTED_ACCOUNTS = {
  YAPE: 'yape',
  LEMON_CASH: 'lemon_cash',
  BBVA: 'bbva',
  INTERBANK: 'interbank'
};

export const OPERATION_KINDS = {
  EXPENSE: 'expense',
  TRANSFER: 'transfer'
};

export const ACCOUNT_CONFIG = {
  [SUPPORTED_ACCOUNTS.YAPE]: {
    defaultName: 'Yape',
    accountType: 'digital_wallet',
    matchPattern: /yape/i,
    color: '#7C3AED',
    icon: '💜',
    label: 'Yape'
  },
  [SUPPORTED_ACCOUNTS.LEMON_CASH]: {
    defaultName: 'Lemon Cash',
    accountType: 'digital_wallet',
    matchPattern: /lemon/i,
    color: '#10B981',
    icon: '🍋',
    label: 'Lemon Cash'
  },
  [SUPPORTED_ACCOUNTS.BBVA]: {
    defaultName: 'BBVA SUELDO',
    accountType: 'bank_checking',
    matchPattern: /bbva/i,
    color: '#1D4ED8',
    icon: '🏦',
    label: 'BBVA SUELDO'
  },
  [SUPPORTED_ACCOUNTS.INTERBANK]: {
    defaultName: 'Interbank',
    accountType: 'bank_savings',
    matchPattern: /interbank/i,
    color: '#059669',
    icon: '🏦',
    label: 'Interbank'
  }
};

// Coincidencia flexible sin tildes para Daniel Elías Díaz (y variantes comunes de OCR)
const DEFAULT_OWNER_NAME_REGEX =
  /\b(?:daniel\s+(?:elias\s+)?diaz(?:\s+chunga)?|diaz\s+(?:chunga\s+)?daniel(?:\s+elias)?|d\.\s*elias\s*diaz)\b/i;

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
 * Extrae el monto en céntimos PEN desde el texto OCR (tolera espacios o saltos de línea tras S/).
 */
export function extractPenAmountCents(fullText) {
  if (!fullText || typeof fullText !== 'string') return { amountCents: null, nonPen: false };

  const penPatterns = [
    /(?:S\s*\/\.?|PEN)\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})|[0-9]+(?:[.,][0-9]{1,2})?)/i,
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
 * Extrae número/código de operación del comprobante OCR si está presente (refuerzo antiduplicados).
 */
export function extractOperationCode(text) {
  if (!text || typeof text !== 'string') return null;
  const patterns = [
    /(?:n[°ºo.]?\s*de\s*operaci[oó]n|c[oó]d(?:igo)?\.?\s*de\s*operaci[oó]n|operaci[oó]n\s*n[°ºo.]?|id\s*de\s*(?:operaci[oó]n|transacci[oó]n)|referencia)\s*[:#\-]?\s*([A-Z0-9\-]{5,24})/i
  ];
  for (const rx of patterns) {
    const m = text.match(rx);
    if (m && m[1]) return m[1].trim().toUpperCase();
  }
  return null;
}

/**
 * Normaliza un texto de cuenta explícito (ej. "BBVA SUELDO", "Lemon Cash", "Interbank", "Yape").
 */
export function resolveAccountKeyFromHint(hint) {
  if (!hint || typeof hint !== 'string') return null;
  const low = normalizeForMatch(hint).toLowerCase();
  if (low.includes('lemon')) return SUPPORTED_ACCOUNTS.LEMON_CASH;
  if (low.includes('bbva') || low.includes('lukita')) return SUPPORTED_ACCOUNTS.BBVA;
  if (low.includes('interbank')) return SUPPORTED_ACCOUNTS.INTERBANK;
  if (low.includes('yape')) return SUPPORTED_ACCOUNTS.YAPE;
  return null;
}

/**
 * Detecta la cuenta/banco de ORIGEN de la captura OCR.
 */
export function detectOriginAccount(rawText, explicitOrigin = null) {
  const fromHint = resolveAccountKeyFromHint(explicitOrigin);
  if (fromHint) return fromHint;

  const text = String(rawText || '');
  const norm = normalizeForMatch(text).toLowerCase();

  // 1. Señales inequívocas de cuenta origen explícita en el comprobante
  const originLineMatch = text.match(
    /(?:cuenta\s*(?:de\s*)?origen|desde\s*(?:tu\s*cuenta|cuenta)?|enviado\s*desde|pagado\s*con|banco\s*origen)\s*[:\-]?\s*([^\n]{2,80})/i
  );
  if (originLineMatch && originLineMatch[1]) {
    const key = resolveAccountKeyFromHint(originLineMatch[1]);
    if (key) return key;
  }

  // 2. Señales fuertes de pantalla propia de cada app bancaria/billetera
  // Yape saliente ("¡Yapeaste!", "Te yapeamos", "Código de seguridad" propio de voucher Yape)
  if (/(?:¡?\s*yapeaste!?|c[oó]digo\s+de\s+seguridad|comprobante\s+yape)/i.test(text)) {
    return SUPPORTED_ACCOUNTS.YAPE;
  }

  // BBVA Perú ("BBVA", "Cuenta Sueldo", "BBVA Móvil")
  if (/\bbbva\b|\bcuenta\s+sueldo\b/i.test(norm) && !/(?:destino|banco\s+destino|entidad\s+destino)\s*[:\-]?\s*[^\n]*bbva/i.test(norm)) {
    return SUPPORTED_ACCOUNTS.BBVA;
  }

  // Interbank ("Interbank", "Cuenta Simple", "Constancia de transferencia")
  if (/\binterbank\b|\bcuenta\s+simple\b/i.test(norm) && !/(?:destino|banco\s+destino|entidad\s+destino)\s*[:\-]?\s*[^\n]*interbank/i.test(norm)) {
    return SUPPORTED_ACCOUNTS.INTERBANK;
  }

  // Lemon Cash ("Lemon", "Lemon Cash", "Lemon Card", "$tag")
  if (/\blemon(?:\s*cash|\s*card)?\b/i.test(norm) && !/(?:destino|banco\s+destino|entidad\s+destino)\s*[:\-]?\s*[^\n]*lemon/i.test(norm)) {
    return SUPPORTED_ACCOUNTS.LEMON_CASH;
  }

  // Yape recibido propio ("Daniel Elías Diaz te envió un pago") -> el origen habitual de recarga es Lemon Cash
  if (/\bte\s+envi[oó]\s+un\s+pago\b/i.test(text) && isOwnerName(text)) {
    return SUPPORTED_ACCOUNTS.LEMON_CASH;
  }

  // Fallback por mención en la cabecera (primeras 3 líneas de la captura)
  const headerLines = text.split(/\r?\n/).slice(0, 4).join(' ');
  const headerKey = resolveAccountKeyFromHint(headerLines);
  if (headerKey) return headerKey;

  // Fallback general en todo el texto
  if (/\blemon\b/i.test(norm)) return SUPPORTED_ACCOUNTS.LEMON_CASH;
  if (/\bbbva\b/i.test(norm)) return SUPPORTED_ACCOUNTS.BBVA;
  if (/\binterbank\b/i.test(norm)) return SUPPORTED_ACCOUNTS.INTERBANK;
  if (/\byape\b/i.test(norm)) return SUPPORTED_ACCOUNTS.YAPE;

  return null;
}

/**
 * Detecta la cuenta DESTINO para una transferencia propia.
 * Por defecto asume Yape salvo que el comprobante indique explícitamente otro banco destino.
 */
export function detectDestinationAccount(rawText, originKey, explicitDestination = null) {
  const fromHint = resolveAccountKeyFromHint(explicitDestination);
  if (fromHint && fromHint !== originKey) return fromHint;

  const text = String(rawText || '');

  // Buscar líneas etiquetadas como Destino / Banco destino / Entidad destino / Cuenta destino / Hacia
  const destPatterns = [
    /(?:cuenta\s*(?:de\s*)?destino|banco\s*destino|entidad\s*destino|billetera\s*destino|destino|hacia)\s*[:\-]?\s*([^\n]{2,80})/gi
  ];

  for (const rx of destPatterns) {
    let m;
    while ((m = rx.exec(text)) !== null) {
      const candidate = resolveAccountKeyFromHint(m[1]);
      if (candidate && candidate !== originKey) {
        return candidate;
      }
    }
  }

  // Si el origen NO es Yape, asumir Yape por defecto (regla 1 del usuario)
  if (originKey !== SUPPORTED_ACCOUNTS.YAPE) {
    return SUPPORTED_ACCOUNTS.YAPE;
  }

  // Si el origen SÍ es Yape, buscar qué otro banco propio aparece en el texto
  const norm = normalizeForMatch(text).toLowerCase();
  if (norm.includes('bbva')) return SUPPORTED_ACCOUNTS.BBVA;
  if (norm.includes('interbank')) return SUPPORTED_ACCOUNTS.INTERBANK;
  if (norm.includes('lemon')) return SUPPORTED_ACCOUNTS.LEMON_CASH;

  return null;
}

/**
 * Extrae el destinatario / comercio del texto OCR de un comprobante.
 * Prioriza etiquetas explícitas de receptor ("Para", "Destino", "Enviado a", "Beneficiario", "Comercio"),
 * o la línea inmediatamente posterior al monto en comprobantes tipo Yape.
 */
export function extractRecipientFromOcr(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return { recipient: '', recipientSection: '' };

  // 1. Etiquetas explícitas en misma línea o línea siguiente
  const labeledPatterns = [
    /(?:enviado\s+a|enviaste\s+a|transferido\s+a|pagaste\s+a|pagaste\s+en|comercio|establecimiento|beneficiario|destinatario|titular\s+destino|para|a\s+favor\s+de)\s*[:\-]?\s*\n?\s*([^\n]{2,100})/i,
    /(?:destino)\s*[:\-]?\s*\n\s*([^\n]{2,100})/i,
    /(?:S\s*\/\.?|PEN)\s*[0-9.,]+\s+(?:en|a|para)\s+([^\n.!¡?]{2,100})/i
  ];

  for (const rx of labeledPatterns) {
    const m = text.match(rx);
    if (m && m[1]) {
      const candidate = cleanMerchantLine(m[1]);
      if (candidate && !isBoilerplateLine(candidate)) {
        return { recipient: candidate, recipientSection: m[0] };
      }
    }
  }

  // 2. Formato voucher Yape típico:
  //    ¡Yapeaste!
  //    S/ 18.50
  //    Pollería El Dorado
  //    02 dic. 2026 - 1:30 p. m.
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const amountLineIdx = lines.findIndex((l) => /(?:S\s*\/\.?|PEN)\s*[0-9]/i.test(l));
  if (amountLineIdx !== -1) {
    for (let i = amountLineIdx + 1; i < Math.min(lines.length, amountLineIdx + 4); i++) {
      const candidate = cleanMerchantLine(lines[i]);
      if (candidate && !isBoilerplateLine(candidate)) {
        return { recipient: candidate, recipientSection: lines[i] };
      }
    }
  }

  return { recipient: '', recipientSection: '' };
}

function cleanMerchantLine(str) {
  return String(str || '')
    .replace(/\s+(?:con\s+tu\s+(?:tarjeta|lemon\s*card|yape|cuenta)|fue\s+(?:exitos[oa]|aprobad[oa])|el\s+\d{1,2}[\/\-]\d{1,2}.*|por\s+(?:S\/|PEN).*|desde\s+tu.*|revisa\s+tu.*).*$/i, '')
    .replace(/^[\-–—•*:\s]+|[\-–—:,;.\s]+$/g, '')
    .trim()
    .substring(0, 120);
}

function isBoilerplateLine(line) {
  const norm = normalizeForMatch(line).toLowerCase();
  if (norm.length < 2) return true;
  if (/^\d{1,2}\s+(?:ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)/i.test(norm)) return true;
  if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(norm)) return true;
  if (/^(?:s\/|pen|usd|\d+[.,]\d+|\*+\d+|cci|cuenta\s+origen|n[°º]?\s*de\s*operaci|codigo\s+de\s+seguridad|compartir|volver|ir\s+al\s+inicio|operacion\s+exitosa|pago\s+exitoso|transferencia\s+exitosa|enviado|gratis|sin\s+comision|yape|plin|lemon|lemon\s+cash|bbva|interbank)$/i.test(norm)) {
    return true;
  }
  return false;
}

/**
 * Clasifica la categoría de gasto para consumos OCR.
 * Si el comercio coincide con una categoría específica (Transporte, Salud, Servicios, etc.),
 * asigna esa categoría; de lo contrario asigna POR DEFECTO "Alimentación y Supermercado".
 */
export function matchExpenseCategoryOcr(merchant, categories = [], explicitCategoryHint = null) {
  const activeExpenses = categories.filter(
    (c) => c.type === 'expense' && c.is_active !== false && !c.deleted_at
  );
  if (activeExpenses.length === 0) return null;

  if (explicitCategoryHint && typeof explicitCategoryHint === 'string') {
    const hintNorm = normalizeForMatch(explicitCategoryHint).toLowerCase();
    const direct = activeExpenses.find((c) => normalizeForMatch(c.name).toLowerCase().includes(hintNorm));
    if (direct) return direct;
  }

  const text = normalizeForMatch(merchant || '').toLowerCase();

  const specificRules = [
    {
      keywords: /uber(?!\s*eats)|indrive|cabify|didi|yango|taxi|metropolitano|linea\s*1|tren|grifo|primax|repsol|petroper|pecsa|peaje|estacionamiento|cochera|combustible|gasolina|pasaje|bus\b/i,
      catPattern: /transporte|movilidad/i
    },
    {
      keywords: /enel|pluz|luz\s*del\s*sur|sedapal|claro|movistar|entel|bitel|win|wow|internet|electricidad|agua|calidda|gas\s*natural/i,
      catPattern: /servicios\s*b[aá]sicos|servicios/i
    },
    {
      keywords: /inkafarma|mifarma|botica|farmacia|clinica|hospital|laboratorio|medic|dental|salud|farmac/i,
      catPattern: /salud|farmacia/i
    },
    {
      keywords: /netflix|spotify|disney|hbo|max|prime\s*video|youtube|cineplanet|cinemark|cinepolis|steam|playstation|xbox|nintendo|twitch|teleticket|joinnus|discoteca/i,
      catPattern: /entretenimiento|ocio/i
    },
    {
      keywords: /udemy|coursera|platzi|universidad|instituto|academia|librer|crisol|ibero|colegio|curso/i,
      catPattern: /educacion|desarrollo/i
    },
    {
      keywords: /alquiler|renta|mantenimiento\s*edificio|condominio|sodimac|promart|maestro|homecenter/i,
      catPattern: /vivienda|alquiler|hogar/i
    }
  ];

  for (const rule of specificRules) {
    if (rule.keywords.test(text)) {
      const found = activeExpenses.find((c) => rule.catPattern.test(normalizeForMatch(c.name)));
      if (found) return found;
    }
  }

  // Categoría por defecto solicitada: Alimentación y Supermercado
  return (
    activeExpenses.find((c) => /alimentaci|comida|supermercado/i.test(normalizeForMatch(c.name))) ||
    activeExpenses.find((c) => /otros\s*gastos/i.test(normalizeForMatch(c.name))) ||
    activeExpenses[0]
  );
}

/**
 * Verifica si el nombre del propietario aparece como DESTINATARIO/RECEPTOR en el comprobante OCR
 * (evitando falsos positivos si solo aparece en la sección de "Origen").
 */
function isOwnerRecipientInOcr(rawText, recipient, ownerNamePattern = null) {
  if (recipient && isOwnerName(recipient, ownerNamePattern)) {
    return true;
  }

  const text = String(rawText || '');
  // Buscar en líneas explícitas de destino / beneficiario / titular / te envió
  const recipientContextPatterns = [
    /(?:destino|beneficiario|destinatario|para|enviado\s+a|titular|a\s+favor\s+de|transferido\s+a)\s*[:\-]?\s*\n?\s*([^\n]{2,120})/gi,
    /([^\n]{2,120})\s+te\s+envi[oó]\s+un\s+pago/gi
  ];

  for (const rx of recipientContextPatterns) {
    let m;
    while ((m = rx.exec(text)) !== null) {
      if (isOwnerName(m[1], ownerNamePattern)) return true;
    }
  }

  // Si no se detectó un comercio/tercero distinto y el nombre del dueño aparece en el comprobante
  // sin estar precedido inmediatamente por "origen" / "desde"
  if (!recipient && isOwnerName(text, ownerNamePattern)) {
    const onlyInOrigin = /(?:origen|desde)\s*[:\-]?\s*[^\n]*(?:daniel\s+(?:elias\s+)?diaz)/i.test(
      normalizeForMatch(text)
    );
    if (!onlyInOrigin) return true;
  }

  return false;
}

/**
 * Parsea un payload JSON enviado desde MacroDroid.
 * Acepta ÚNICAMENTE payloads con `source === "ocr_share"`.
 */
export function parseOcrSharePayload(payload = {}, options = {}) {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, ignored: false, error: 'Payload JSON inválido.' };
  }

  // Bloquear notificaciones pasivas (Yape/Gmail/Lemon) — modo exclusivo ocr_share
  const source = typeof payload.source === 'string' ? payload.source.trim().toLowerCase() : '';
  if (source !== 'ocr_share') {
    return {
      ok: false,
      ignored: true,
      reason: 'only_ocr_share_accepted',
      message: 'Webhook en modo exclusivo OCR ("source": "ocr_share"). Las notificaciones automáticas están desactivadas.'
    };
  }

  const normalizeTextField = (v) => {
    if (Array.isArray(v)) {
      return v
        .map((item) => (typeof item === 'string' ? item : (item == null ? '' : String(item))))
        .map((s) => s.trim())
        .filter(Boolean)
        .join('\n');
    }
    return typeof v === 'string' ? v.trim() : '';
  };

  const ocrText = [payload.title, payload.text, payload.ocr_text, payload.big_text]
    .map(normalizeTextField)
    .filter((v) => v.length > 0)
    .join('\n')
    .trim();

  if (!ocrText && (payload.amount === undefined || payload.amount === null)) {
    return {
      ok: false,
      ignored: false,
      error: 'No se recibió texto OCR ni importe en el payload.'
    };
  }

  // 1. Extraer importe exacto en Soles (PEN)
  const hasExplicitAmount = payload.amount !== undefined && payload.amount !== null && String(payload.amount).trim() !== '';
  let amountCents = null;
  let nonPen = false;

  if (hasExplicitAmount) {
    amountCents = parseAmountStringToCents(payload.amount);
  } else {
    const extracted = extractPenAmountCents(ocrText);
    amountCents = extracted.amountCents;
    nonPen = extracted.nonPen;
  }

  if (nonPen) {
    return {
      ok: false,
      ignored: true,
      reason: 'currency_not_pen',
      message: 'Comprobante en moneda distinta a Soles (PEN) ignorado.'
    };
  }

  if (!amountCents || amountCents <= 0) {
    return {
      ok: false,
      ignored: true,
      reason: 'amount_not_found',
      message: 'No se pudo leer un monto válido en Soles (S/) en el texto OCR.'
    };
  }

  // 2. Identificar cuenta de origen (Lemon Cash, BBVA SUELDO, Interbank o Yape)
  const originKey = detectOriginAccount(ocrText, payload.origin_account || payload.account || payload.app);
  if (!originKey) {
    return {
      ok: false,
      ignored: true,
      reason: 'origin_account_not_detected',
      message: 'No se identificó el banco/billetera de origen (Lemon Cash, BBVA, Interbank o Yape) en la captura.'
    };
  }

  // 3. Extraer destinatario/comercio y código de operación
  const { recipient: extractedRecipient } = extractRecipientFromOcr(ocrText);
  const merchant = (typeof payload.merchant === 'string' && payload.merchant.trim())
    ? payload.merchant.trim().substring(0, 120)
    : extractedRecipient;
  const opCode = extractOperationCode(ocrText);

  // 4. Evaluar Regla 1 (Transferencia entre cuentas propias) vs Regla 2 (Gasto diario)
  const isSelfTransfer = isOwnerRecipientInOcr(ocrText, merchant, options.ownerNamePattern);

  if (isSelfTransfer) {
    const destKey = detectDestinationAccount(ocrText, originKey, payload.destination_account);
    if (!destKey || destKey === originKey) {
      return {
        ok: false,
        ignored: true,
        reason: 'destination_account_ambiguous',
        message: 'Se detectó transferencia propia, pero la cuenta origen y destino coinciden.'
      };
    }

    const originLabel = ACCOUNT_CONFIG[originKey].label;
    const destLabel = ACCOUNT_CONFIG[destKey].label;
    const dedupKey = opCode
      ? `ocr_transfer|op:${opCode}`
      : `ocr_transfer|${originKey}|${destKey}|${amountCents}`;

    return {
      ok: true,
      ignored: false,
      kind: OPERATION_KINDS.TRANSFER,
      source_account_key: originKey,
      destination_account_key: destKey,
      amount_cents: amountCents,
      merchant: merchant || 'Daniel Elías Díaz',
      operation_code: opCode,
      category_hint: null,
      description: `Transferencia ${originLabel} → ${destLabel} (OCR)`,
      dedup_key: dedupKey,
      has_op_code: Boolean(opCode)
    };
  }

  // Regla 2: Comidas y gastos diarios (expense)
  const finalMerchant = merchant || 'Consumo diario';
  const originLabel = ACCOUNT_CONFIG[originKey].label;
  const dedupKey = opCode
    ? `ocr_expense|op:${opCode}`
    : `ocr_expense|${originKey}|${amountCents}|${normalizeForMatch(finalMerchant).toLowerCase()}`;

  return {
    ok: true,
    ignored: false,
    kind: OPERATION_KINDS.EXPENSE,
    source_account_key: originKey,
    destination_account_key: null,
    amount_cents: amountCents,
    merchant: finalMerchant,
    operation_code: opCode,
    category_hint: typeof payload.category === 'string' ? payload.category.trim() : null,
    description: `${finalMerchant} (${originLabel})`.substring(0, 255),
    dedup_key: dedupKey,
    has_op_code: Boolean(opCode)
  };
}
