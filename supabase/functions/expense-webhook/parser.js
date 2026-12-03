/**
 * Mi Espacio 2027 - Parser OCR de Comprobantes Compartidos desde MacroDroid ("source": "ocr_share")
 *
 * Modo exclusivo OCR (notificaciones automáticas de Yape/Gmail desactivadas):
 *  1. Cuenta Origen: detectada por encabezado/logo del comprobante (Interbank, ¡Yapeaste!/Yape, BBVA, Lemon).
 *  2. Transferencias entre cuentas propias (destinatario = Daniel Elías Díaz Chunga / variantes):
 *     • Número terminado en 892 (ej. *** *** 892 + Plin o Interbank) -> destino Interbank
 *     • Número terminado en 707 + Yape (ej. ... ... 707 - Yape)      -> destino Yape
 *     • Número terminado en 707 + Lemon / Dale                       -> destino Lemon Cash
 *     • Número terminado en 707 + Plin o BBVA (sin Yape ni Lemon/Dale) -> destino BBVA SUELDO
 *  3. Comidas y gastos diarios (expense):
 *     Destinatario comercio/tercero -> Gasto Liquidado desde cuenta emisora con categoría
 *     Alimentación y Supermercado por defecto (o categoría del comercio) y antiduplicado.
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

// Variantes del nombre del propietario sin tildes:
// Daniel Elías Díaz Chunga, Daniel Elias Diaz Chunga, Daniel E Diaz C, Daniel Diaz, etc.
const DEFAULT_OWNER_NAME_REGEX =
  /\b(?:daniel\s+(?:elias\s+|e\.?\s+)?diaz(?:\s+(?:chunga|c\.?))?|diaz\s+(?:chunga\s+)?daniel(?:\s+(?:elias|e\.?))?|d\.?\s*elias\s*diaz)\b/i;

// Patrones de números celulares enmascarados o completos terminados en 892 y 707
const PHONE_892_REGEX =
  /(?:[*•·xX.\-_]{2,}[\s*•·xX.\-_]*892|9\d{2}[\s\-]*\d{3}[\s\-]*892|(?:celular|tel[eé]fono|n[uú]mero|n[°º]?\s*de\s*celular)\s*[:\-]?\s*[^\n]{0,18}892)(?!\d)/i;

const PHONE_707_REGEX =
  /(?:[*•·xX.\-_]{2,}[\s*•·xX.\-_]*707|9\d{2}[\s\-]*\d{3}[\s\-]*707|(?:celular|tel[eé]fono|n[uú]mero|n[°º]?\s*de\s*celular)\s*[:\-]?\s*[^\n]{0,18}707)(?!\d)/i;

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
 * Soporta enteros ("1", "12", "1,000") y decimales con punto o coma ("1.00", "11.50", "34,50", "1.250,50").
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
 * Extrae el monto en céntimos PEN desde el texto OCR.
 * Acepta enteros (S/ 1, S/ 12, S/ 1,000) y decimales con punto o coma (S/ 1.00, S/ 11.50, S/ 34,50).
 */
export function extractPenAmountCents(fullText) {
  if (!fullText || typeof fullText !== 'string') return { amountCents: null, nonPen: false };

  const penPatterns = [
    /(?:S\s*\/\.?|PEN)\s*([0-9]{1,3}(?:[.,][0-9]{3})+(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)/i,
    /([0-9]{1,3}(?:[.,][0-9]{3})+(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)\s*(?:soles|PEN)\b/i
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
 * Extrae TODOS los códigos/números literales de operación o transacción del comprobante OCR:
 *  - Interbank / BBVA: "Código de operación:", "Cód. de operación:"
 *  - Yape: "Nro. de operación", "N° de operación", "Número de operación"
 *  - Lemon Cash: "N° de operación" (26+ dígitos), "ID de la transacción" (UUID con guiones),
 *    "ID:", "ID de operación", "Operación:", "Referencia:"
 * Soporta salto de línea entre etiqueta y código, códigos largos (hasta 64 chars / UUIDs)
 * y exige al menos un dígito para no capturar palabras como "EXITOSA".
 */
export function extractOperationCodes(text) {
  if (!text || typeof text !== 'string') return [];

  const patterns = [
    /(?:c[oó]d(?:igo)?\.?\s*(?:de\s*)?operaci[oó]n|n(?:ro\.?|[uú]mero|\.?[°ºo.])?\s*(?:de\s*)?operaci[oó]n|id\s*(?:de\s*(?:la\s+|el\s+)?)?(?:operaci[oó]n|transacci[oó]n|pago|comprobante|env[ií]o)|referencia)\s*[:#\-]?\s*(?:\r?\n\s*){0,2}([A-Z0-9][A-Z0-9\-_]{3,63})/gi,
    /(?:^|[\n|•·])\s*(?:id|operaci[oó]n)\s*[:#\-]\s*(?:\r?\n\s*){0,2}([A-Z0-9][A-Z0-9\-_]{3,63})/gi,
    /(?:^|\n)\s*(?:id|operaci[oó]n)\s+([A-Z0-9][A-Z0-9\-_]{3,63})/gi
  ];

  const found = [];
  const seen = new Set();

  for (const rx of patterns) {
    let m;
    while ((m = rx.exec(text)) !== null) {
      const candidate = (m[1] || '').trim().toUpperCase();
      // Exigir al menos un dígito y mínimo 4 caracteres para descartar palabras como "EXITOSA"
      if (candidate.length >= 4 && /\d/.test(candidate) && !seen.has(candidate)) {
        seen.add(candidate);
        found.push(candidate);
      }
    }
  }

  // Fallback para OCR en 2 columnas (Android ML Kit lee primero todas las etiquetas y luego los valores):
  // 1) UUIDs de transacción (Lemon Cash) en cualquier línea
  const uuidRegex = /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/gi;
  let um;
  while ((um = uuidRegex.exec(text)) !== null) {
    const u = um[1].toUpperCase();
    if (!seen.has(u)) {
      seen.add(u);
      found.push(u);
    }
  }

  // 2) Números largos de operación (16-32 dígitos en línea propia, ej. Lemon Cash 26 dígitos)
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (/^\d{16,32}$/.test(line) && !seen.has(line)) {
      seen.add(line);
      found.push(line);
    }
  }

  // 3) Si hay etiqueta "Nro. de operación" / "Código de operación" pero el valor cayó 2-5 líneas después por 2 columnas
  if (found.length === 0) {
    const opLabelIdx = lines.findIndex((l) =>
      /(?:c[oó]d(?:igo)?\.?\s*(?:de\s*)?operaci[oó]n|n(?:ro\.?|[uú]mero|\.?[°ºo.])?\s*(?:de\s*)?operaci[oó]n)/i.test(l)
    );
    if (opLabelIdx !== -1) {
      for (let i = opLabelIdx + 1; i < Math.min(lines.length, opLabelIdx + 6); i++) {
        const line = lines[i];
        if (/^\d{6,14}$/.test(line) && !/^9\d{8}$/.test(line) && !seen.has(line)) {
          seen.add(line);
          found.push(line);
          break;
        }
      }
    }
  }

  return found;
}

export function extractOperationCode(text) {
  const codes = extractOperationCodes(text);
  return codes.length > 0 ? codes[0] : null;
}

export function resolveAccountKeyFromHint(hint) {
  if (!hint || typeof hint !== 'string') return null;
  const low = normalizeForMatch(hint).toLowerCase();
  if (low.includes('lemon') || /\bdale\b/i.test(low)) return SUPPORTED_ACCOUNTS.LEMON_CASH;
  if (low.includes('bbva') || low.includes('lukita')) return SUPPORTED_ACCOUNTS.BBVA;
  if (low.includes('interbank')) return SUPPORTED_ACCOUNTS.INTERBANK;
  if (low.includes('yape')) return SUPPORTED_ACCOUNTS.YAPE;
  return null;
}

/**
 * Regla 1: Detecta la Cuenta Origen priorizando el encabezado/logo del comprobante
 * (Interbank, ¡Yapeaste!/Yape, BBVA o Lemon).
 */
export function detectOriginAccount(rawText, explicitOrigin = null) {
  const fromHint = resolveAccountKeyFromHint(explicitOrigin);
  if (fromHint) return fromHint;

  const text = String(rawText || '');
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // Construir índices de líneas de Destino (incluyendo la línea siguiente si la etiqueta viene sola, ej. "Destino\nYape")
  const destIdx = new Set();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/(?:cuenta\s*(?:de\s*)?destino|banco\s*destino|entidad\s*destino|billetera\s*destino|destino|hacia)/i.test(line)) {
      destIdx.add(i);
      if (/^(?:cuenta\s*(?:de\s*)?destino|banco\s*destino|entidad\s*destino|billetera\s*destino|destino|hacia)\s*[:\-]?$/i.test(line) && i + 1 < lines.length) {
        destIdx.add(i + 1);
      }
    }
    if (PHONE_892_REGEX.test(line) || PHONE_707_REGEX.test(line)) {
      destIdx.add(i);
    }
  }

  const nonDestLines = lines.filter((_, idx) => !destIdx.has(idx));
  const nonDestText = normalizeForMatch(nonDestLines.join(' ')).toLowerCase();

  // 1. PRIORIDAD ABSOLUTA a señales de Lemon Cash ("Constancia de envío", "Persona destinataria", "Enviado por", logo LEMON fuera de destino)
  //    Nunca confundir "Destino: Yape" con origen Yape cuando el comprobante es de Lemon Cash.
  const isOutgoingYapeReceipt = /(?:¡?\s*yapeaste!?|c[oó0]d[ií1]g[oó0]{1,2}\s+de\s+segur[ií1]dad|comprobante\s+yape)/i.test(text);
  const hasLemonBrandOutsideDest = /\blemon(?:\s*cash|\s*card|\s*per[uú])?\b/i.test(nonDestText);
  const hasLemonVoucherMarkers =
    /constancia\s+(?:de\s+)?env[ií]o|persona\s+destinataria/i.test(text) ||
    (/\benviado\s+por\b/i.test(text) && !/\b(?:interbank|bbva)\b/i.test(nonDestText));

  if (!isOutgoingYapeReceipt && (hasLemonVoucherMarkers || hasLemonBrandOutsideDest)) {
    return SUPPORTED_ACCOUNTS.LEMON_CASH;
  }

  // 2. Señal explícita de cuenta origen en el comprobante
  const originLineMatch = text.match(
    /(?:cuenta\s*(?:de\s*)?origen|desde\s+(?:tu\s+)?cuenta|enviado\s*desde|pagado\s*con|banco\s*origen)\s*[:\-]?\s*([^\n]{2,80})/i
  );
  if (originLineMatch && originLineMatch[1]) {
    const key = resolveAccountKeyFromHint(originLineMatch[1]);
    if (key) return key;
  }

  // 3. Señal inequívoca de voucher Yape saliente ("¡Yapeaste!", "Código de seguridad")
  if (isOutgoingYapeReceipt) {
    return SUPPORTED_ACCOUNTS.YAPE;
  }

  // 4. Prioridad al encabezado/logo (primeras 5 líneas no vacías), ignorando líneas de destino y sus valores
  const headerCandidates = lines
    .slice(0, 5)
    .filter((_, idx) => !destIdx.has(idx));

  for (const line of headerCandidates) {
    const normLine = normalizeForMatch(line).toLowerCase();
    if (/\binterbank\b|\bcuenta\s+simple\b/i.test(normLine)) return SUPPORTED_ACCOUNTS.INTERBANK;
    if (/\bbbva\b|\bcuenta\s+sueldo\b|\blukita\b/i.test(normLine)) return SUPPORTED_ACCOUNTS.BBVA;
    if (/\blemon(?:\s*cash|\s*card)?\b|\bdale\b/i.test(normLine)) return SUPPORTED_ACCOUNTS.LEMON_CASH;
    if (/\byape\b/i.test(normLine)) return SUPPORTED_ACCOUNTS.YAPE;
  }

  // 5. Escaneo del cuerpo excluyendo líneas etiquetadas como destino, sus valores o teléfonos de destino

  if (/\binterbank\b|\bcuenta\s+simple\b/i.test(nonDestText)) return SUPPORTED_ACCOUNTS.INTERBANK;
  if (/\bbbva\b|\bcuenta\s+sueldo\b/i.test(nonDestText)) return SUPPORTED_ACCOUNTS.BBVA;
  if (/\blemon(?:\s*cash|\s*card)?\b|\bdale\b/i.test(nonDestText)) return SUPPORTED_ACCOUNTS.LEMON_CASH;
  if (/\byape\b/i.test(nonDestText)) return SUPPORTED_ACCOUNTS.YAPE;

  // Yape recibido propio ("Daniel Elías Diaz te envió un pago") -> origen Lemon Cash por defecto
  if (/\bte\s+envi[oó]\s+un\s+pago\b/i.test(text) && isOwnerName(text)) {
    return SUPPORTED_ACCOUNTS.LEMON_CASH;
  }

  return null;
}

/**
 * Extrae el contexto de destino del comprobante (líneas alrededor de los teléfonos 892/707
 * y líneas etiquetadas como Destino/Banco destino/Billetera, excluyendo el encabezado origen).
 */
function extractDestinationContext(rawText) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const selectedIndices = new Set();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (PHONE_892_REGEX.test(line) || PHONE_707_REGEX.test(line)) {
      selectedIndices.add(i);
      if (i > 0) selectedIndices.add(i - 1);
      if (i + 1 < lines.length) selectedIndices.add(i + 1);
      if (i + 2 < lines.length) selectedIndices.add(i + 2);
    }

    if (/(?:cuenta\s*(?:de\s*)?destino|banco\s*destino|entidad\s*destino|billetera\s*destino|destino|hacia|enviado\s+a|para|beneficiario|destinatario|plin)/i.test(line)) {
      selectedIndices.add(i);
      if (i + 1 < lines.length) selectedIndices.add(i + 1);
    }
  }

  // Excluir líneas inequívocas del logo/encabezado de origen (ej. "¡Yapeaste!" o "Cuenta origen: ...")
  const contextLines = Array.from(selectedIndices)
    .sort((a, b) => a - b)
    .map((idx) => ({ idx, line: lines[idx] }))
    .filter(({ idx, line }) => {
      if (/(?:¡?\s*yapeaste!?|cuenta\s*(?:de\s*)?origen|banco\s*origen|desde\s*tu\s*cuenta)/i.test(line)) {
        return false;
      }
      // Evitar que la línea 0 (logo puro del banco origen, ej. "BBVA", "Interbank", "Lemon Cash" o "Dale") contamine el destino
      if (idx === 0 && /^(?:interbank|bbva|lemon(?:\s*cash)?|dale|yape!?)$/i.test(normalizeForMatch(line))) {
        return false;
      }
      return true;
    })
    .map(({ line }) => line);

  return contextLines.join('\n');
}

/**
 * Regla 2: Detecta la Cuenta Destino para transferencias propias aplicando el mapa exacto de celulares:
 *  • Terminado en 892 (ej. *** *** 892 + Plin o Interbank) -> Interbank
 *  • Terminado en 707 + Yape                               -> Yape
 *  • Terminado en 707 + Lemon                              -> Lemon Cash
 *  • Terminado en 707 + Plin o BBVA (sin Yape ni Lemon)    -> BBVA SUELDO
 */
export function detectDestinationAccount(rawText, originKey, explicitDestination = null) {
  const fromHint = resolveAccountKeyFromHint(explicitDestination);
  if (fromHint && fromHint !== originKey) return fromHint;

  const text = String(rawText || '');
  const destContext = extractDestinationContext(text);
  const destNorm = normalizeForMatch(destContext).toLowerCase();
  const fullNorm = normalizeForMatch(text).toLowerCase();

  const has892 = PHONE_892_REGEX.test(text);
  const has707 = PHONE_707_REGEX.test(text);

  // 1. Regla exacta de número terminado en 892 -> Interbank
  if (has892 && originKey !== SUPPORTED_ACCOUNTS.INTERBANK) {
    return SUPPORTED_ACCOUNTS.INTERBANK;
  }

  // 2. Regla exacta de número terminado en 707
  if (has707) {
    const mentionsLemonInDest =
      /\b(?:lemon|dale)\b/i.test(destNorm) ||
      (originKey !== SUPPORTED_ACCOUNTS.LEMON_CASH && /\bdale\b/i.test(fullNorm));
    const mentionsYapeInDest = /\byape\b/i.test(destNorm);
    const mentionsPlinOrBbvaInDest = /\b(?:plin|bbva)\b/i.test(destNorm);

    // 707 + Lemon / Dale -> Lemon Cash
    if (mentionsLemonInDest && originKey !== SUPPORTED_ACCOUNTS.LEMON_CASH) {
      return SUPPORTED_ACCOUNTS.LEMON_CASH;
    }

    // 707 + Yape -> Yape
    if (mentionsYapeInDest && originKey !== SUPPORTED_ACCOUNTS.YAPE) {
      return SUPPORTED_ACCOUNTS.YAPE;
    }

    // 707 + Plin o BBVA (sin mencionar Yape ni Lemon/Dale en destino) -> BBVA SUELDO
    if (mentionsPlinOrBbvaInDest && !mentionsYapeInDest && !mentionsLemonInDest && originKey !== SUPPORTED_ACCOUNTS.BBVA) {
      return SUPPORTED_ACCOUNTS.BBVA;
    }

    // Fallback si 707 apareció con Plin en el cuerpo general sin Yape ni Lemon/Dale en destino
    if (/\bplin\b/i.test(fullNorm) && !mentionsYapeInDest && !mentionsLemonInDest && originKey !== SUPPORTED_ACCOUNTS.BBVA) {
      return SUPPORTED_ACCOUNTS.BBVA;
    }
  }

  // 3. Si no apareció 892 ni 707, buscar banco explícito en etiquetas de destino
  const destLabelRegex = /(?:cuenta\s*(?:de\s*)?destino|banco\s*destino|entidad\s*destino|billetera\s*destino|destino|hacia)\s*[:\-]?\s*([^\n]{2,80})/gi;
  let m;
  while ((m = destLabelRegex.exec(text)) !== null) {
    const candidate = resolveAccountKeyFromHint(m[1]);
    if (candidate && candidate !== originKey) {
      return candidate;
    }
  }

  // 4. Si el origen NO es Yape, asumir Yape por defecto
  if (originKey !== SUPPORTED_ACCOUNTS.YAPE) {
    return SUPPORTED_ACCOUNTS.YAPE;
  }

  // 5. Si el origen SÍ es Yape, buscar qué otro banco aparece en contexto destino (o "Dale" en cualquier parte del comprobante Yape)
  if (/\b(?:lemon|dale)\b/i.test(destNorm) || /\bdale\b/i.test(fullNorm)) return SUPPORTED_ACCOUNTS.LEMON_CASH;
  if (/\binterbank\b/i.test(destNorm)) return SUPPORTED_ACCOUNTS.INTERBANK;
  if (/\bbbva\b|\bplin\b/i.test(destNorm)) return SUPPORTED_ACCOUNTS.BBVA;

  return null;
}

/**
 * Elimina el bloque de remitente ("Enviado por", "Remitente", "Ordenante") para que el nombre
 * del propio usuario como emisor jamás se confunda con el destinatario.
 */
function stripSenderSection(rawText) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^(?:enviado\s+por|remitente|ordenante|cuenta\s*(?:de\s*)?origen|titular\s*(?:de\s*)?origen)\s*[:\-]?\s*.*$/i.test(line)) {
      // Si la línea es solo la etiqueta ("Enviado por" o "Enviado por:"), omitir también la línea siguiente (el nombre del remitente)
      if (/^(?:enviado\s+por|remitente|ordenante|cuenta\s*(?:de\s*)?origen|titular\s*(?:de\s*)?origen)\s*[:\-]?$/i.test(line)) {
        i++;
      }
      continue;
    }
    kept.push(line);
  }
  return kept.join('\n');
}

/**
 * Extrae el destinatario / comercio del texto OCR de un comprobante.
 * Prioriza "Persona destinataria / Nombre" y excluye estrictamente "Enviado por" (remitente).
 */
export function extractRecipientFromOcr(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return { recipient: '', recipientSection: '' };

  const textNoSender = stripSenderSection(text);

  const labeledPatterns = [
    // Lemon Cash: "Persona destinataria\nNombre\nRodrigo Silvano Zapata Pinedo" o "Persona destinataria\nNombre: ..."
    /persona\s+destinataria\s*[:\-]?\s*(?:\r?\n\s*)?(?:nombre(?:\s+completo)?\s*[:\-]?\s*(?:\r?\n\s*)?)?([^\n]{2,100})/i,
    /(?:enviado\s+a|enviaste\s+a|transferido\s+a|pagaste\s+a|pagaste\s+en|comercio|establecimiento|beneficiario|destinatario|titular\s+destino|para|a\s+favor\s+de)\s*[:\-]?\s*(?:\r?\n\s*)?(?:nombre(?:\s+completo)?\s*[:\-]?\s*(?:\r?\n\s*)?)?([^\n]{2,100})/i,
    /(?:destino)\s*[:\-]?\s*\r?\n\s*([^\n]{2,100})/i,
    /(?:S\s*\/\.?|PEN)\s*[0-9.,]+\s+(?:en|a|para)\s+([^\n.!¡?]{2,100})/i
  ];

  for (const rx of labeledPatterns) {
    const m = textNoSender.match(rx);
    if (m && m[1]) {
      const candidate = cleanMerchantLine(m[1]);
      if (candidate && !isBoilerplateLine(candidate)) {
        return { recipient: candidate, recipientSection: m[0] };
      }
    }
  }

  const lines = textNoSender
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const isYapeReceipt = /(?:¡?\s*yapeaste!?|c[oó]digo\s+de\s+seguridad|comprobante\s+yape)/i.test(text);
  const amountLineIdx = lines.findIndex((l) => /(?:S\s*\/\.?|PEN)\s*[0-9]/i.test(l));
  if (amountLineIdx !== -1) {
    for (let i = amountLineIdx + 1; i < Math.min(lines.length, amountLineIdx + 6); i++) {
      // En Yape, todo lo que va después de la línea de fecha/hora es la nota o datos técnicos, nunca el destinatario
      if (isYapeReceipt && isDateOrTimeLine(lines[i])) break;
      if (isBoilerplateLine(lines[i])) continue;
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

function isDateOrTimeLine(line) {
  const norm = normalizeForMatch(line).toLowerCase();
  if (/^\d{1,2}\s+(?:de\s+)?(?:ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)\.?[\s,|\-]+\d{2,4}/i.test(norm)) return true;
  if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(norm)) return true;
  if (/^\d{1,2}:\d{2}\s*(?:a\.?\s*m\.?|p\.?\s*m\.?)?$/i.test(norm)) return true;
  return false;
}

const YAPE_NOTE_STOP_REGEX =
  /(?:c[oó0]d[ií1]g[oó0]{1,2}\s*(?:de\s*)?segur[ií1]dad|\bc[oó0]d[ií1]g[oó0]{1,2}\b|\bsegur[ií1]dad\b|datos\s+de\s+la\s+(?:transacci[oó0]n|operaci[oó0]n)|nro\.?\s*(?:de\s*)?(?:celular|operaci[oó0]n)|n[°º]?\s*(?:de\s*)?(?:celular|operaci[oó0]n)|\bdestino\b)/i;

function stripYapeStopMarkers(line) {
  const s = String(line || '');
  const m = s.match(YAPE_NOTE_STOP_REGEX);
  if (m && typeof m.index === 'number') {
    return s.slice(0, m.index).trim();
  }
  return s;
}

function cleanNoteLine(line, { stripYapeMarkers = false } = {}) {
  const base = stripYapeMarkers ? stripYapeStopMarkers(line) : String(line || '');
  let cleaned = base
    // Quitar emojis e íconos sueltos al inicio y al final (ej. "💬 PAPEL HIGIENICO" -> "PAPEL HIGIENICO"), conservando paréntesis (ej. "personal ( camisa)", "personal(teclado)")
    .replace(/^[^\p{L}\p{N}(]+/gu, '')
    .replace(/[^\p{L}\p{N}!?.)]+$/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Limpiar carácter suelto al inicio por ícono OCR mal leído (ej. "F aseo (papel toalla)" -> "aseo (papel toalla)")
  // Conserva preposición "a"/"A", conjunción "y"/"Y" y cantidades numéricas ("2 panes").
  cleaned = cleaned
    .replace(/^(?:[B-XZbcdfghjklmnpqrstvwxz]\s+)+/, '')
    .replace(/^[^\p{L}\p{N}(]+/gu, '')
    .trim();

  return cleaned.substring(0, 120);
}

function isCurrencyAmountLine(line) {
  const norm = normalizeForMatch(line).toLowerCase();
  if (/^(?:s\s*\/\.?|pen|usd|us\$|\$|ars|eur)\s*\d+(?:[.,\s]\d+)*$/i.test(norm)) return true;
  if (/^\d+(?:[.,\s]\d+)*\s*(?:soles|pen|usd|ars|eur)$/i.test(norm)) return true;
  return false;
}

function isValidNoteCandidate(rawLine, { stripYapeMarkers = false, merchant = null } = {}) {
  if (!rawLine || typeof rawLine !== 'string') return false;
  const candidateBase = stripYapeMarkers ? stripYapeStopMarkers(rawLine) : rawLine;
  if (!candidateBase.trim()) return false;
  if (isCurrencyAmountLine(candidateBase) || isBoilerplateLine(candidateBase) || isDateOrTimeLine(candidateBase)) {
    return false;
  }
  const cleaned = cleanNoteLine(candidateBase, { stripYapeMarkers });
  if (!cleaned || cleaned.length < 2) return false;
  if (isCurrencyAmountLine(cleaned) || isBoilerplateLine(cleaned) || isDateOrTimeLine(cleaned)) return false;
  // Exigir al menos 2 letras y no ser solo números/UUID/CCI
  if (!/[\p{L}]{2,}/u.test(cleaned)) return false;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleaned)) return false;
  if (/^\d{6,}$/.test(cleaned)) return false;
  if (merchant && normalizeForMatch(cleaned).toLowerCase() === normalizeForMatch(merchant).toLowerCase()) {
    return false;
  }
  return true;
}

/**
 * Extrae el mensaje/nota del comprobante OCR:
 *  - Lemon Cash: valor de la etiqueta "Mensaje" (entre CCI y N° de operación), en la misma línea,
 *    línea siguiente o en formato 2 columnas (ignorando montos como "PEN 0.20", titular y destinatario).
 *  - Yape: texto libre ubicado entre la línea de fecha/hora (ej. "03 dic. 2026 | 07:53 a. m.")
 *    y "CÓDIGO DE SEGURIDAD" (limpiando íconos/caracteres sueltos como "F " y recortando desde CÓDIGO/SEGURIDAD).
 */
export function extractNoteFromOcr(rawText, originKey = null, merchant = null) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // 1. Etiqueta explícita "Mensaje" (Lemon Cash u otros comprobantes)
  const msgLabelIdx = lines.findIndex((l) => /^mensaje\b/i.test(normalizeForMatch(l)));
  if (msgLabelIdx !== -1) {
    const labelLine = lines[msgLabelIdx];
    const inlineMatch = labelLine.match(/^mensaje(?:\s*[:\-]\s*|\s+)(.+)$/i);
    if (inlineMatch && inlineMatch[1] && isValidNoteCandidate(inlineMatch[1], { merchant })) {
      return cleanNoteLine(inlineMatch[1]);
    }

    // Buscar en la línea siguiente (formato 1 columna: "Mensaje\njabón" o "Mensaje\npersonal(teclado)")
    if (msgLabelIdx + 1 < lines.length && isValidNoteCandidate(lines[msgLabelIdx + 1], { merchant })) {
      return cleanNoteLine(lines[msgLabelIdx + 1]);
    }

    // Fallback 2 columnas: "CCI\nMensaje\nN° de operación\n<cci>\npersonal(teclado)\n<opCode>"
    for (let i = msgLabelIdx + 1; i < Math.min(lines.length, msgLabelIdx + 16); i++) {
      const candidate = lines[i];
      if (/^lemon(?:\s*cash|\s*per[uú])?$/i.test(normalizeForMatch(candidate))) break;
      if (isValidNoteCandidate(candidate, { merchant }) && !isOwnerName(candidate)) {
        return cleanNoteLine(candidate);
      }
    }

    // Último recurso si ML Kit leyó la celda de valor justo una línea antes de "Mensaje"
    if (
      msgLabelIdx > 0 &&
      isValidNoteCandidate(lines[msgLabelIdx - 1], { merchant }) &&
      !isOwnerName(lines[msgLabelIdx - 1])
    ) {
      return cleanNoteLine(lines[msgLabelIdx - 1]);
    }
  }

  // 2. Comprobantes Yape: texto entre la línea de fecha/hora y "CÓDIGO DE SEGURIDAD"
  const isYape =
    originKey === SUPPORTED_ACCOUNTS.YAPE ||
    /(?:¡?\s*yapeaste!?|c[oó0]d[ií1]g[oó0]{1,2}\s+de\s+segur[ií1]dad|comprobante\s+yape)/i.test(text);

  if (isYape) {
    const dateIdx = lines.findIndex((l) => isDateOrTimeLine(l));
    if (dateIdx !== -1) {
      let startIdx = dateIdx + 1;
      // Si fecha y hora vinieron en líneas consecutivas separadas, avanzar también la línea de hora
      if (startIdx < lines.length && isDateOrTimeLine(lines[startIdx])) {
        startIdx++;
      }

      const noteLines = [];
      for (let i = startIdx; i < Math.min(lines.length, startIdx + 8); i++) {
        const rawLine = lines[i];
        const stopMatch = rawLine.match(YAPE_NOTE_STOP_REGEX);
        if (stopMatch) {
          const beforeStop = rawLine.slice(0, stopMatch.index).trim();
          if (beforeStop && isValidNoteCandidate(beforeStop, { stripYapeMarkers: true, merchant })) {
            noteLines.push(cleanNoteLine(beforeStop, { stripYapeMarkers: true }));
          }
          break;
        }
        if (isValidNoteCandidate(rawLine, { stripYapeMarkers: true, merchant })) {
          noteLines.push(cleanNoteLine(rawLine, { stripYapeMarkers: true }));
        }
      }

      if (noteLines.length > 0) {
        return cleanNoteLine(noteLines.join(' '), { stripYapeMarkers: true });
      }
    }
  }

  return null;
}

function isBoilerplateLine(line) {
  const norm = normalizeForMatch(line).toLowerCase();
  if (norm.length < 2) return true;
  if (isCurrencyAmountLine(line)) return true;
  if (/^\d{1,2}\s+(?:de\s+)?(?:ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)/i.test(norm)) return true;
  if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(norm)) return true;
  if (/^\d{1,2}:\d{2}/.test(norm)) return true;
  if (/^\d+(?:[.,\s\-]\d+)*$/.test(norm)) return true;
  if (PHONE_892_REGEX.test(line) || PHONE_707_REGEX.test(line)) return true;
  if (/^(?:s\/|pen|usd|\d+[.,]\d+|\*+\d+|cci|mensaje|monto|importe|total|subtotal|moneda|cuenta\s+origen|destino|enviado\s+por|remitente|persona\s+destinataria|destinatario|nombre|nombre\s+completo|constancia\s+de\s+envio|fecha\s+y\s+hora|comision|tipo\s+de\s+operacion|datos\s+de\s+la\s+(?:operacion|transaccion)|id\s+de\s+(?:la\s+)?transaccion|id\s+de\s+operacion|n(?:ro\.?|[uú]mero|\.?[°ºo.])?\s*(?:de\s*)?(?:operaci|celular|telefono|cuenta|comprobante|transacci).*|c[oó0]d[ií1]g[oó0]{1,2}\s+(?:de\s+)?(?:operaci|segur).*|segur[ií1]dad|compartir|volver|ir\s+al\s+inicio|operacion\s+exitosa|pago\s+exitoso|transferencia\s+exitosa|enviado|enviaste|gratis|sin\s+comision|yape|yapeaste!?|¡yapeaste!?|plin|lemon|lemon\s+cash|dale|bbva|interbank)$/i.test(norm)) {
    return true;
  }
  return false;
}

export function matchExpenseCategoryOcr(merchant, categories = [], explicitCategoryHint = null, note = null) {
  const activeExpenses = categories.filter(
    (c) => c.type === 'expense' && c.is_active !== false && !c.deleted_at
  );
  if (activeExpenses.length === 0) return null;

  if (explicitCategoryHint && typeof explicitCategoryHint === 'string') {
    const hintNorm = normalizeForMatch(explicitCategoryHint).toLowerCase();
    const direct = activeExpenses.find((c) => normalizeForMatch(c.name).toLowerCase().includes(hintNorm));
    if (direct) return direct;
  }

  const noteNorm = normalizeForMatch(note || '').toLowerCase();
  const gustosCatPattern = /gustos(?:\s*y\s*otros)?|gastos?\s*personales|(?<![a-z])personal(?![a-z])/i;

  // Prioridad directa cuando la nota empieza explícitamente por "personal", "gusto(s)" o "extra(s)"
  // (soporta "personal(teclado)", "personal ( camisa)", "gusto: café", "extra(regalo)", etc.)
  if (/^(?:personal|gustos?|extras?)(?![a-z])/i.test(noteNorm)) {
    const gustosCat = activeExpenses.find((c) => gustosCatPattern.test(normalizeForMatch(c.name)));
    if (gustosCat) return gustosCat;
  }

  const text = normalizeForMatch(`${note || ''} ${merchant || ''}`).toLowerCase();

  const specificRules = [
    {
      keywords: /jabon|papel\s*higienico|papel\s*toalla|shampoo|champu|detergente|lavanderia|aseo|suavizante|lejia|desinfectante|pasta\s*dental|cepillo|desodorante|limpieza|escoba|trapeador|esponja/i,
      catPattern: /aseo|lavander|limpieza/i
    },
    {
      keywords: /(?<![a-z])(?:personal|gustos?|extras?|ropa|camisas?|antojos?|pantalon(?:es)?|polos?|zapatillas?|zapatos?|casacas?|prendas?|caprichos?)(?![a-z])/i,
      catPattern: gustosCatPattern
    },
    {
      keywords: /uber(?!\s*eats)|indrive|cabify|didi|yango|taxi|metropolitano|linea\s*1|tren|grifo|primax|repsol|petroper|pecsa|peaje|estacionamiento|cochera|combustible|gasolina|pasaje|bus\b/i,
      catPattern: /transporte|movilidad/i
    },
    {
      keywords: /enel|pluz|luz\s*del\s*sur|sedapal|claro|movistar|entel|bitel|win|wow|internet|electricidad|agua|calidda|gas\s*natural/i,
      catPattern: /servicios\s*b[aá]sicos|servicios|internet|telefonia/i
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

  return (
    activeExpenses.find((c) => /alimentaci|comida|supermercado/i.test(normalizeForMatch(c.name))) ||
    activeExpenses.find((c) => /otros\s*gastos/i.test(normalizeForMatch(c.name))) ||
    activeExpenses[0]
  );
}

function isOwnerRecipientInOcr(rawText, recipient, ownerNamePattern = null) {
  // Si ya identificamos explícitamente el destinatario/comercio, manda estrictamente si coincide o no con el titular
  // (evita que "Enviado por: Daniel Elías Díaz" convierta un pago a terceros en transferencia propia)
  if (recipient) {
    return isOwnerName(recipient, ownerNamePattern);
  }

  const textNoSender = stripSenderSection(rawText);
  const recipientContextPatterns = [
    /persona\s+destinataria\s*[:\-]?\s*(?:\r?\n\s*)?(?:nombre(?:\s+completo)?\s*[:\-]?\s*(?:\r?\n\s*)?)?([^\n]{2,120})/gi,
    /(?:destino|beneficiario|destinatario|para|enviado\s+a|titular\s+destino|a\s+favor\s+de|transferido\s+a)\s*[:\-]?\s*(?:\r?\n\s*)?([^\n]{2,120})/gi,
    /([^\n]{2,120})\s+te\s+envi[oó]\s+un\s+pago/gi
  ];

  for (const rx of recipientContextPatterns) {
    let m;
    while ((m = rx.exec(textNoSender)) !== null) {
      if (isOwnerName(m[1], ownerNamePattern)) return true;
    }
  }

  // Si aparece el nombre del titular FUERA del bloque de remitente junto con uno de sus números afiliados (892 o 707) -> transferencia propia
  if ((PHONE_892_REGEX.test(textNoSender) || PHONE_707_REGEX.test(textNoSender)) && isOwnerName(textNoSender, ownerNamePattern)) {
    return true;
  }

  if (isOwnerName(textNoSender, ownerNamePattern)) {
    const onlyInOrigin = /(?:origen|desde)\s*[:\-]?\s*[^\n]*(?:daniel\s+(?:elias\s+|e\.?\s+)?diaz)/i.test(
      normalizeForMatch(textNoSender)
    );
    if (!onlyInOrigin) return true;
  }

  return false;
}

export function parseOcrSharePayload(payload = {}, options = {}) {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, ignored: false, error: 'Payload JSON inválido.' };
  }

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

  const originKey = detectOriginAccount(ocrText, payload.origin_account || payload.account || payload.app);
  if (!originKey) {
    return {
      ok: false,
      ignored: true,
      reason: 'origin_account_not_detected',
      message: 'No se identificó el banco/billetera de origen (Lemon Cash, BBVA, Interbank o Yape) en la captura.'
    };
  }

  const { recipient: extractedRecipient } = extractRecipientFromOcr(ocrText);
  const merchant = (typeof payload.merchant === 'string' && payload.merchant.trim())
    ? payload.merchant.trim().substring(0, 120)
    : extractedRecipient;
  const explicitNote = (typeof payload.note === 'string' && payload.note.trim())
    ? cleanNoteLine(payload.note)
    : null;
  const note = explicitNote || extractNoteFromOcr(ocrText, originKey, merchant);
  const opCodes = extractOperationCodes(ocrText);
  const opCode = opCodes[0] || null;
  const dedupKey = opCodes.length > 0 ? `op:${opCodes.join('|')}` : null;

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
    const transferDesc = note
      ? `Transferencia ${originLabel} → ${destLabel} — ${note}`
      : `Transferencia ${originLabel} → ${destLabel} (OCR)`;

    return {
      ok: true,
      ignored: false,
      kind: OPERATION_KINDS.TRANSFER,
      source_account_key: originKey,
      destination_account_key: destKey,
      amount_cents: amountCents,
      merchant: merchant || 'Daniel Elías Díaz Chunga',
      note,
      operation_code: opCode,
      operation_codes: opCodes,
      category_hint: null,
      description: transferDesc.substring(0, 255),
      dedup_key: dedupKey,
      has_op_code: opCodes.length > 0
    };
  }

  const finalMerchant = merchant || 'Consumo diario';
  const originLabel = ACCOUNT_CONFIG[originKey].label;
  const primaryLabel = note || finalMerchant;

  return {
    ok: true,
    ignored: false,
    kind: OPERATION_KINDS.EXPENSE,
    source_account_key: originKey,
    destination_account_key: null,
    amount_cents: amountCents,
    merchant: finalMerchant,
    note,
    operation_code: opCode,
    operation_codes: opCodes,
    category_hint: typeof payload.category === 'string' ? payload.category.trim() : null,
    description: `${primaryLabel} (${originLabel})`.substring(0, 255),
    dedup_key: dedupKey,
    has_op_code: opCodes.length > 0
  };
}
