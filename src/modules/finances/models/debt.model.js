/**
 * Mi Espacio 2027 - Modelo de Dominio de Deudas y Préstamos (Fase 1.4)
 * Representa compromisos financieros pasivos (por pagar) y activos (por cobrar).
 * 
 * Reglas de diseño e integridad contable:
 * 1. Moneda estricta en PEN con importes en céntimos enteros (BIGINT / Integer).
 * 2. Clara separación entre datos originales y valores derivados/acumulados.
 * 3. Cálculo dinámico de vencimientos (overdue) a partir de la fecha de referencia.
 * 4. Preparado para la distinción contable entre amortización de capital e intereses.
 */

import { MAX_CENTS } from '../../../core/money.js';

/**
 * Tipos principales de deuda
 */
export const DEBT_TYPES = {
  PAYABLE: 'payable',       // Pasivo: dinero que el usuario debe pagar a un acreedor
  RECEIVABLE: 'receivable'  // Activo: dinero que el usuario prestó y debe cobrar a un deudor
};

/**
 * Subtipos de deudas y préstamos
 */
export const DEBT_SUBTYPES = {
  PERSONAL: 'personal',                       // Préstamos informales entre personas/familiares
  BANK_LOAN: 'bank_loan',                     // Préstamo bancario o entidad financiera formal
  CREDIT_CARD_FINANCING: 'credit_card_financing', // Financiación o compras en cuotas con tarjeta
  COMMERCIAL: 'commercial',                   // Deudas comerciales, servicios o tiendas por departamentos
  OTHER: 'other'                              // Otros compromisos
};

/**
 * Estados del ciclo de vida de una deuda
 */
export const DEBT_STATUS = {
  PENDING: 'pending',               // Sin pagos o saldo intacto, dentro del plazo de vencimiento
  PARTIALLY_PAID: 'partially_paid', // Amortizada parcialmente, dentro del plazo de vencimiento
  PAID: 'paid',                     // Totalmente liquidada (saldo remanente = 0)
  OVERDUE: 'overdue'                // Vencida: fecha límite superada y saldo pendiente > 0
};

/**
 * Tipos de operaciones contables preparadas para la Subfase 1.4.2:
 * - PRINCIPAL_AMORTIZATION: Reduce pasivo exigible en balance, NO es gasto operativo de consumo.
 * - INTEREST_PAYMENT: Costo financiero real, sí constituye gasto presupuestable.
 * - PRINCIPAL_RECOVERY: Recuperación de activo prestado, NO es ingreso nuevo ni ganancia.
 * - INTEREST_COLLECTION: Ingreso financiero generado por el dinero prestado.
 */
export const DEBT_ACCOUNTING_TYPES = {
  PRINCIPAL_AMORTIZATION: 'principal_amortization',
  INTEREST_PAYMENT: 'interest_payment',
  PRINCIPAL_RECOVERY: 'principal_recovery',
  INTEREST_COLLECTION: 'interest_collection'
};

/**
 * Normaliza una fecha a formato estándar YYYY-MM-DD.
 * @param {Date|string} dateInput 
 * @returns {string} Fecha en formato YYYY-MM-DD
 */
export function normalizeDateString(dateInput) {
  if (!dateInput) {
    return new Date().toISOString().split('T')[0];
  }
  if (dateInput instanceof Date) {
    if (isNaN(dateInput.getTime())) {
      throw new Error('La fecha proporcionada no es un objeto Date válido.');
    }
    return dateInput.toISOString().split('T')[0];
  }
  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    if (/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(trimmed)) {
      return trimmed;
    }
    // Si viene en formato ISO completo
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      return parsed.toISOString().split('T')[0];
    }
  }
  throw new Error(`Formato de fecha inválido: "${dateInput}". Debe ser YYYY-MM-DD.`);
}

/**
 * Valida los datos de entrada para la creación o actualización de una deuda.
 * Distingue explícitamente entre datos originales y valores derivados.
 * 
 * @param {object} data - Datos de entrada
 * @returns {object} Datos saneados, validados y normalizados con valores derivados calculados
 */
export function validateDebt(data) {
  if (!data || typeof data !== 'object') {
    throw new TypeError('Los datos de la deuda son obligatorios.');
  }

  // 1. Tipo de deuda (payable o receivable)
  if (!data.type || !Object.values(DEBT_TYPES).includes(data.type)) {
    throw new Error(`Tipo de deuda inválido: "${data.type}". Permitidos: payable, receivable.`);
  }

  // 2. Subtipo de deuda
  const subtype = data.subtype || DEBT_SUBTYPES.PERSONAL;
  if (!Object.values(DEBT_SUBTYPES).includes(subtype)) {
    throw new Error(`Subtipo de deuda inválido: "${subtype}". Permitidos: ${Object.values(DEBT_SUBTYPES).join(', ')}.`);
  }

  // 3. Título o concepto descriptivo
  if (!data.title || typeof data.title !== 'string' || data.title.trim().length === 0) {
    throw new Error('El título o descripción de la deuda es obligatorio.');
  }
  const title = data.title.trim().substring(0, 100);

  // 4. Nombre de la contraparte (acreedor o deudor)
  if (!data.counterparty_name || typeof data.counterparty_name !== 'string' || data.counterparty_name.trim().length === 0) {
    const roleName = data.type === DEBT_TYPES.PAYABLE ? 'acreedor' : 'deudor';
    throw new Error(`El nombre del ${roleName} (contraparte) es obligatorio.`);
  }
  const counterpartyName = data.counterparty_name.trim().substring(0, 100);

  // 5. Capital original (original_amount_cents) en céntimos enteros estrictos
  if (data.original_amount_cents === undefined || data.original_amount_cents === null) {
    throw new TypeError('El importe original en céntimos es obligatorio.');
  }
  if (!Number.isInteger(data.original_amount_cents)) {
    throw new TypeError('El importe original debe ser un número entero en céntimos.');
  }
  if (data.original_amount_cents <= 0) {
    throw new RangeError('El importe original debe ser un valor positivo mayor a cero céntimos.');
  }
  if (data.original_amount_cents > MAX_CENTS) {
    throw new RangeError('El importe original excede el límite máximo permitido.');
  }

  // 6. Interés total pactado (interest_amount_cents) en céntimos enteros (>= 0)
  let interestAmountCents = 0;
  if (data.interest_amount_cents !== undefined && data.interest_amount_cents !== null) {
    if (!Number.isInteger(data.interest_amount_cents)) {
      throw new TypeError('El importe de intereses debe ser un número entero en céntimos.');
    }
    if (data.interest_amount_cents < 0) {
      throw new RangeError('El importe de intereses no puede ser negativo.');
    }
    if (data.interest_amount_cents > MAX_CENTS) {
      throw new RangeError('El importe de intereses excede el límite máximo permitido.');
    }
    interestAmountCents = data.interest_amount_cents;
  }

  // 7. Cálculo de total financiado (valor derivado exacto)
  const totalAmountCents = data.original_amount_cents + interestAmountCents;
  if (totalAmountCents > MAX_CENTS) {
    throw new RangeError('El importe total consolidado excede el límite máximo permitido.');
  }

  // 8. Desglose contable de importes amortizados/pagados
  let paidPrincipalCents = 0;
  let paidInterestCents = 0;

  if (data.paid_principal_amount_cents !== undefined && data.paid_principal_amount_cents !== null) {
    if (!Number.isInteger(data.paid_principal_amount_cents)) {
      throw new TypeError('El capital pagado debe ser un número entero en céntimos.');
    }
    if (data.paid_principal_amount_cents < 0) {
      throw new RangeError('El capital pagado no puede ser negativo.');
    }
    if (data.paid_principal_amount_cents > data.original_amount_cents) {
      throw new RangeError(`El capital pagado (${data.paid_principal_amount_cents}¢) no puede superar el capital original (${data.original_amount_cents}¢).`);
    }
    paidPrincipalCents = data.paid_principal_amount_cents;
  }

  if (data.paid_interest_amount_cents !== undefined && data.paid_interest_amount_cents !== null) {
    if (!Number.isInteger(data.paid_interest_amount_cents)) {
      throw new TypeError('Los intereses pagados deben ser un número entero en céntimos.');
    }
    if (data.paid_interest_amount_cents < 0) {
      throw new RangeError('Los intereses pagados no pueden ser negativos.');
    }
    if (data.paid_interest_amount_cents > interestAmountCents) {
      throw new RangeError(`Los intereses pagados (${data.paid_interest_amount_cents}¢) no pueden superar los intereses pactados (${interestAmountCents}¢).`);
    }
    paidInterestCents = data.paid_interest_amount_cents;
  }

  // Compatibilidad: si solo se suministró paid_amount_cents global sin desglose explícito
  if (data.paid_amount_cents !== undefined && data.paid_amount_cents !== null) {
    if (!Number.isInteger(data.paid_amount_cents)) {
      throw new TypeError('El importe pagado debe ser un número entero en céntimos.');
    }
    if (data.paid_amount_cents < 0) {
      throw new RangeError('El importe pagado no puede ser negativo.');
    }
    if (data.paid_amount_cents > totalAmountCents) {
      throw new RangeError(`El importe pagado (${data.paid_amount_cents}¢) no puede superar el total de la deuda (${totalAmountCents}¢).`);
    }

    if (data.paid_principal_amount_cents === undefined && data.paid_interest_amount_cents === undefined) {
      // Imputación por defecto: si no hay intereses, todo es capital; si hay, primero intereses pactados
      const interestToCover = Math.min(data.paid_amount_cents, interestAmountCents);
      paidInterestCents = interestToCover;
      paidPrincipalCents = data.paid_amount_cents - interestToCover;
      if (paidPrincipalCents > data.original_amount_cents) {
        throw new RangeError('El importe pagado excede el capital original amortizable.');
      }
    } else {
      if (data.paid_amount_cents !== (paidPrincipalCents + paidInterestCents)) {
        throw new RangeError(`El importe pagado (${data.paid_amount_cents}¢) es incoherente con la suma de capital e intereses pagados (${paidPrincipalCents + paidInterestCents}¢).`);
      }
    }
  }

  // 9. Valores derivados consolidados e invariantes exactas
  const paidAmountCents = paidPrincipalCents + paidInterestCents;
  const remainingPrincipalCents = data.original_amount_cents - paidPrincipalCents;
  const remainingInterestCents = interestAmountCents - paidInterestCents;
  const remainingAmountCents = remainingPrincipalCents + remainingInterestCents;

  // 10. Fechas de inicio y vencimiento
  const startDate = normalizeDateString(data.start_date || new Date());
  const dueDate = normalizeDateString(data.due_date || data.start_date || new Date());

  if (dueDate < startDate) {
    throw new Error(`La fecha de vencimiento (${dueDate}) no puede ser anterior a la fecha de inicio (${startDate}).`);
  }

  // 11. Cuotas (has_installments e installment_count)
  const hasInstallments = Boolean(data.has_installments);
  let installmentCount = 1;
  if (hasInstallments) {
    if (data.installment_count === undefined || data.installment_count === null) {
      throw new TypeError('El número de cuotas es obligatorio cuando la deuda está dividida en cuotas.');
    }
    if (!Number.isInteger(data.installment_count) || data.installment_count <= 0) {
      throw new RangeError('El número de cuotas debe ser un número entero mayor a cero.');
    }
    installmentCount = data.installment_count;
  }

  // 12. Metadatos complementarios y vinculaciones opcionales
  const associatedAccountId = data.associated_account_id && typeof data.associated_account_id === 'string'
    ? data.associated_account_id.trim()
    : null;

  const associatedCategoryId = data.associated_category_id && typeof data.associated_category_id === 'string'
    ? data.associated_category_id.trim()
    : null;

  const notes = data.notes && typeof data.notes === 'string'
    ? data.notes.trim().substring(0, 500)
    : '';

  return {
    // Datos originales persistidos
    type: data.type,
    subtype,
    title,
    counterparty_name: counterpartyName,
    original_amount_cents: data.original_amount_cents,
    interest_amount_cents: interestAmountCents,
    paid_principal_amount_cents: paidPrincipalCents,
    paid_interest_amount_cents: paidInterestCents,
    currency: 'PEN',
    start_date: startDate,
    due_date: dueDate,
    has_installments: hasInstallments,
    installment_count: installmentCount,
    associated_account_id: associatedAccountId,
    associated_category_id: associatedCategoryId,
    notes,
    // Valores derivados y acumulados
    total_amount_cents: totalAmountCents,
    paid_amount_cents: paidAmountCents,
    remaining_principal_amount_cents: remainingPrincipalCents,
    remaining_interest_amount_cents: remainingInterestCents,
    remaining_amount_cents: remainingAmountCents
  };
}

/**
 * Calcula dinámicamente el estado contable de una deuda según su saldo pendiente, fecha de corte y cuotas hijas.
 * Garantiza que la condición 'overdue' se active si la fecha final expiró O si existe al menos una cuota impaga vencida.
 * 
 * @param {object} debt - Objeto de deuda o datos validados
 * @param {Date|string} [asOfDate=new Date()] - Fecha de corte para evaluar el vencimiento
 * @param {object[]} [installments=[]] - Cuotas asociadas a la deuda (opcional)
 * @returns {string} Estado ('pending', 'partially_paid', 'paid', 'overdue')
 */
export function calculateDebtStatus(debt, asOfDate = new Date(), installments = []) {
  if (!debt || typeof debt !== 'object') {
    throw new TypeError('Se requiere un objeto de deuda válido para calcular su estado.');
  }

  const remaining = Number.isInteger(debt.remaining_amount_cents)
    ? debt.remaining_amount_cents
    : (debt.total_amount_cents || 0) - (debt.paid_amount_cents || 0);

  // 1. Si el saldo restante es cero (o menor por protección), está totalmente pagada
  if (remaining <= 0) {
    return DEBT_STATUS.PAID;
  }

  const cutoffDateStr = normalizeDateString(asOfDate);
  const dueDateStr = normalizeDateString(debt.due_date);

  // 2. Si la fecha final contractual ya expiró y aún hay saldo pendiente -> OVERDUE
  if (cutoffDateStr > dueDateStr) {
    return DEBT_STATUS.OVERDUE;
  }

  // 3. Resolución de estado consolidado: si existe AL MENOS UNA cuota activa vencida e impaga -> OVERDUE
  if (Array.isArray(installments) && installments.length > 0) {
    const hasOverdueInstallment = installments.some(inst => {
      if (!inst || inst.deleted_at) return false;

      let instRemaining;
      if (Number.isInteger(inst.remaining_amount_cents)) {
        instRemaining = inst.remaining_amount_cents;
      } else if (Number.isInteger(inst.total_installment_cents)) {
        instRemaining = inst.total_installment_cents - (Number.isInteger(inst.paid_amount_cents) ? inst.paid_amount_cents : 0);
      } else {
        instRemaining = inst.status === 'paid' ? 0 : 1;
      }

      if (instRemaining <= 0) return false;
      return cutoffDateStr > normalizeDateString(inst.due_date);
    });

    if (hasOverdueInstallment) {
      return DEBT_STATUS.OVERDUE;
    }
  }

  // 4. Dentro de plazo: si se ha realizado algún pago es 'partially_paid', sino 'pending'
  const paid = Number.isInteger(debt.paid_amount_cents) ? debt.paid_amount_cents : 0;
  if (paid > 0) {
    return DEBT_STATUS.PARTIALLY_PAID;
  }

  return DEBT_STATUS.PENDING;
}

export const calculateDebtConsolidatedStatus = calculateDebtStatus;

/**
 * Crea una entidad de deuda completa lista para persistir en IndexedDB.
 * 
 * @param {object} input - Datos del formulario o servicio
 * @param {Date|string} [asOfDate=new Date()] - Fecha para evaluar el estado inicial
 * @returns {object} Entidad con identificador UUID, versión y timestamps de auditoría
 */
export function createDebtEntity(input, asOfDate = new Date()) {
  const validated = validateDebt(input);
  const status = calculateDebtStatus(validated, asOfDate);
  const now = new Date().toISOString();

  const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `dbt-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

  return {
    id,
    ...validated,
    status,
    version: 1,
    created_at: now,
    updated_at: now,
    deleted_at: null
  };
}
