/**
 * Mi Espacio 2027 - Módulo de Aritmética Monetaria Exacta
 * Representación en céntimos enteros (BIGINT / Integer)
 * 
 * Reglas:
 * - 1 Sol (PEN) = 100 céntimos.
 * - S/ 15.20 = 1520 céntimos.
 * - S/ 0.05  = 5 céntimos.
 * - Se erradica por completo la aritmética de coma flotante binaria en balances y transacciones.
 */

export const MAX_CENTS = 10_000_000_000; // S/ 100,000,000.00 (100 millones de soles)
export const MIN_CENTS = -10_000_000_000;

/**
 * Convierte una entrada (texto o número) a céntimos enteros seguros.
 * Soporta separadores punto y coma, espacios y formato de moneda.
 * 
 * @param {string|number|null|undefined} input - Valor a convertir (ej. "15.20", "15,20", 15.2)
 * @returns {number} Céntimos enteros
 * @throws {Error} Si el formato es inválido o excede los límites
 */
export function toCents(input) {
  if (input === null || input === undefined || input === '') {
    return 0;
  }

  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new TypeError('El importe numérico debe ser finito.');
    }
    // Si ya es un entero puro
    if (Number.isInteger(input)) {
      const total = input * 100;
      validateLimits(total);
      return total;
    }
    // Si es decimal, convertir a string para parseo de caracteres exacto sin flotantes
    return toCents(input.toString());
  }

  if (typeof input !== 'string') {
    throw new TypeError('El valor de entrada debe ser una cadena o número.');
  }

  let sanitized = input.trim();

  // Detectar signo negativo inicial (ej. -S/ 100.00 o -15.20)
  let isNegative = false;
  if (sanitized.startsWith('-')) {
    isNegative = true;
    sanitized = sanitized.substring(1);
  } else if (sanitized.startsWith('+')) {
    sanitized = sanitized.substring(1);
  }

  // Limpiar prefijo de moneda peruana (S/, S/., etc.) o dólares
  sanitized = sanitized.trim().replace(/^S\/?\.?\s*/i, '').replace(/[\$\s]/g, '');

  // Detectar signo negativo después de la moneda (ej. S/ -100.00)
  if (sanitized.startsWith('-')) {
    isNegative = true;
    sanitized = sanitized.substring(1);
  } else if (sanitized.startsWith('+')) {
    sanitized = sanitized.substring(1);
  }

  if (sanitized === '') {
    return 0;
  }

  // Detectar formato no numérico con caracteres extraños
  if (!/^[\d.,]+$/.test(sanitized)) {
    throw new Error(`Formato de importe no válido: "${input}"`);
  }

  // Contar apariciones de comas y puntos
  const dotCount = (sanitized.match(/\./g) || []).length;
  const commaCount = (sanitized.match(/,/g) || []).length;

  let solesStr = sanitized;
  let centsStr = '00';

  if (dotCount > 0 || commaCount > 0) {
    // Si hay ambos separadores (ej. 1,250.50 o 1.250,50)
    if (dotCount > 0 && commaCount > 0) {
      const lastDot = sanitized.lastIndexOf('.');
      const lastComma = sanitized.lastIndexOf(',');
      
      if (lastDot > lastComma) {
        // Formato 1,250.50 (coma es miles, punto es decimal)
        const parts = sanitized.split('.');
        if (parts.length > 2) throw new Error(`Formato de importe no válido: "${input}"`);
        const thousands = parts[0].split(',');
        for (let i = 1; i < thousands.length; i++) {
          if (thousands[i].length !== 3) throw new Error(`Separador de miles incorrecto en: "${input}"`);
        }
        solesStr = parts[0].replace(/,/g, '');
        centsStr = parts[1];
      } else {
        // Formato 1.250,50 (punto es miles, coma es decimal)
        const parts = sanitized.split(',');
        if (parts.length > 2) throw new Error(`Formato de importe no válido: "${input}"`);
        const thousands = parts[0].split('.');
        for (let i = 1; i < thousands.length; i++) {
          if (thousands[i].length !== 3) throw new Error(`Separador de miles incorrecto en: "${input}"`);
        }
        solesStr = parts[0].replace(/\./g, '');
        centsStr = parts[1];
      }
    } else if (dotCount > 1) {
      // Múltiples puntos: solo válido si todos son miles (ej. 1.000.000)
      const parts = sanitized.split('.');
      for (let i = 1; i < parts.length; i++) {
        if (parts[i].length !== 3) throw new Error(`Separador de miles incorrecto en: "${input}"`);
      }
      solesStr = sanitized.replace(/\./g, '');
      centsStr = '00';
    } else if (commaCount > 1) {
      // Múltiples comas: solo válido si todos son miles (ej. 1,000,000)
      const parts = sanitized.split(',');
      for (let i = 1; i < parts.length; i++) {
        if (parts[i].length !== 3) throw new Error(`Separador de miles incorrecto en: "${input}"`);
      }
      solesStr = sanitized.replace(/,/g, '');
      centsStr = '00';
    } else {
      // Exactamente un separador decimal (punto o coma)
      const sep = dotCount === 1 ? '.' : ',';
      const parts = sanitized.split(sep);
      solesStr = parts[0] === '' ? '0' : parts[0];
      centsStr = parts[1];
    }

    if (centsStr.length > 2) {
      throw new Error(`Demasiados decimales en el importe: "${input}". Máximo permitido: 2 decimales.`);
    }
    centsStr = centsStr.padEnd(2, '0');
  }

  if (!/^\d+$/.test(solesStr) || !/^\d{2}$/.test(centsStr)) {
    throw new Error(`Formato de importe no válido: "${input}"`);
  }

  const soles = parseInt(solesStr, 10);
  const cents = parseInt(centsStr, 10);

  let totalCents = (soles * 100) + cents;
  if (isNegative) {
    totalCents = -totalCents;
  }

  validateLimits(totalCents);
  return totalCents;
}

/**
 * Convierte céntimos enteros a cadena decimal normalizada (ej. 1520 -> "15.20", -50 -> "-0.50").
 * 
 * @param {number} cents - Céntimos enteros
 * @returns {string} Cadena decimal con exactamente 2 decimales
 */
export function centsToDecimalString(cents) {
  validateInteger(cents);
  const isNegative = cents < 0;
  const abs = Math.abs(cents);
  const soles = Math.floor(abs / 100);
  const remainder = abs % 100;
  return `${isNegative ? '-' : ''}${soles}.${remainder.toString().padStart(2, '0')}`;
}

/**
 * Formatea céntimos enteros al estándar visual peruano en soles.
 * 
 * @param {number} cents - Céntimos enteros
 * @param {boolean} [showSymbol=true] - Si incluye el prefijo "S/ "
 * @returns {string} Cadena formateada (ej. "S/ 1,250.50", "-S/ 45.00")
 */
export function formatPEN(cents, showSymbol = true) {
  validateInteger(cents);
  const isNegative = cents < 0;
  const abs = Math.abs(cents);
  const soles = Math.floor(abs / 100);
  const remainder = abs % 100;

  const solesFormatted = soles.toLocaleString('es-PE');
  const centsFormatted = remainder.toString().padStart(2, '0');
  const symbol = showSymbol ? 'S/ ' : '';

  return `${isNegative ? '-' : ''}${symbol}${solesFormatted}.${centsFormatted}`;
}

/**
 * Suma exacta de céntimos enteros.
 * @param {number} a 
 * @param {number} b 
 * @returns {number}
 */
export function addCents(a, b) {
  validateInteger(a);
  validateInteger(b);
  const result = a + b;
  validateLimits(result);
  return result;
}

/**
 * Resta exacta de céntimos enteros.
 * @param {number} a 
 * @param {number} b 
 * @returns {number}
 */
export function subtractCents(a, b) {
  validateInteger(a);
  validateInteger(b);
  const result = a - b;
  validateLimits(result);
  return result;
}

/**
 * Multiplica céntimos por un factor escalar (ej. tasa, cantidad) con redondeo formal al céntimo.
 * @param {number} cents 
 * @param {number} factor 
 * @returns {number} Céntimos resultantes redondeados
 */
export function multiplyCents(cents, factor) {
  validateInteger(cents);
  if (typeof factor !== 'number' || !Number.isFinite(factor)) {
    throw new TypeError('El factor multiplicador debe ser un número finito.');
  }
  const result = Math.round((cents * factor) + Number.EPSILON);
  validateLimits(result);
  return result;
}

/**
 * Calcula un porcentaje de un importe en céntimos con redondeo formal.
 * @param {number} cents 
 * @param {number} percent - Porcentaje (ej. 18 para 18%)
 * @returns {number} Céntimos
 */
export function percentageCents(cents, percent) {
  validateInteger(cents);
  if (typeof percent !== 'number' || !Number.isFinite(percent)) {
    throw new TypeError('El porcentaje debe ser un número finito.');
  }
  return multiplyCents(cents, percent / 100);
}

/**
 * Divide un importe en céntimos en N cuotas exactas repartiendo los residuos.
 * Garantiza que la suma de todas las cuotas dé exactamente el totalCents original.
 * 
 * @param {number} totalCents - Importe total a dividir (debe ser >= 0)
 * @param {number} count - Número de cuotas (entero > 0)
 * @returns {number[]} Array con los céntimos de cada cuota
 */
export function splitInstallments(totalCents, count) {
  validateInteger(totalCents);
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error('El número de cuotas debe ser un número entero mayor que 0.');
  }
  if (totalCents < 0) {
    throw new Error('El importe a dividir en cuotas no puede ser negativo.');
  }

  const baseCents = Math.floor(totalCents / count);
  const remainder = totalCents % count;

  const installments = [];
  for (let i = 0; i < count; i++) {
    // Los primeros 'remainder' cuotas reciben 1 céntimo adicional para cuadrar exactamente
    installments.push(i < remainder ? baseCents + 1 : baseCents);
  }

  return installments;
}

/**
 * Valida que un número sea un entero seguro.
 * @param {number} value 
 */
function validateInteger(value) {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new TypeError(`El valor debe ser un número entero en céntimos: ${value}`);
  }
}

/**
 * Valida que el importe esté dentro de los límites del sistema.
 * @param {number} value 
 */
function validateLimits(value) {
  if (value > MAX_CENTS) {
    throw new RangeError(`El importe excede el límite máximo permitido de S/ 100,000,000.00 (${MAX_CENTS} céntimos).`);
  }
  if (value < MIN_CENTS) {
    throw new RangeError(`El importe es menor al límite negativo permitido (-S/ 100,000,000.00).`);
  }
}
