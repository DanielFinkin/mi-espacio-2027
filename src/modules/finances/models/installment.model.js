/**
 * Mi Espacio 2027 - Modelo de Dominio de Cuotas de Deudas y Cronogramas (Fase 1.4)
 * Representa cada cuota o amortización programada de una deuda o préstamo.
 * 
 * Reglas de diseño e integridad contable:
 * 1. Aritmética estricta en céntimos enteros (BIGINT / Integer).
 * 2. Cuadre matemático exacto: la suma de las cuotas debe ser idéntica al total financiado.
 * 3. Soporte de cronogramas uniformes (con reparto de residuos) y cronogramas personalizados desiguales.
 * 4. Distinción explícita entre amortización de capital e intereses para la futura Subfase 1.4.2.
 * 5. Evaluación dinámica del estado 'overdue' según la fecha de corte.
 */

import { MAX_CENTS, splitInstallments } from '../../../core/money.js';
import { normalizeDateString } from './debt.model.js';

/**
 * Estados del ciclo de vida de una cuota
 */
export const INSTALLMENT_STATUS = {
  PENDING: 'pending',               // Cuota pendiente de pago, no vencida
  PARTIALLY_PAID: 'partially_paid', // Cuota con abonos parciales registrados, no vencida
  PAID: 'paid',                     // Cuota totalmente cancelada
  OVERDUE: 'overdue'                // Cuota vencida: fecha límite superada y saldo restante > 0
};

/**
 * Valida los datos de entrada para una cuota individual.
 * 
 * @param {object} data - Datos de la cuota
 * @returns {object} Cuota validada y normalizada
 */
export function validateInstallment(data) {
  if (!data || typeof data !== 'object') {
    throw new TypeError('Los datos de la cuota son obligatorios.');
  }

  // 1. Identificador de la deuda vinculada
  if (!data.debt_id || typeof data.debt_id !== 'string' || data.debt_id.trim().length === 0) {
    throw new Error('El identificador de la deuda asociada (debt_id) es obligatorio.');
  }
  const debtId = data.debt_id.trim();

  // 2. Número correlativo de cuota (1, 2, ..., N)
  if (data.installment_number === undefined || data.installment_number === null) {
    throw new TypeError('El número correlativo de cuota es obligatorio.');
  }
  if (!Number.isInteger(data.installment_number) || data.installment_number <= 0) {
    throw new RangeError('El número de cuota debe ser un entero positivo mayor a cero.');
  }
  const installmentNumber = data.installment_number;

  // 3. Fecha de vencimiento de la cuota
  const dueDate = normalizeDateString(data.due_date);

  // 4. Amortización a capital (principal_amount_cents)
  if (data.principal_amount_cents === undefined || data.principal_amount_cents === null) {
    throw new TypeError('El importe de capital de la cuota es obligatorio.');
  }
  if (!Number.isInteger(data.principal_amount_cents)) {
    throw new TypeError('El importe de capital debe ser un número entero en céntimos.');
  }
  if (data.principal_amount_cents < 0) {
    throw new RangeError('El importe de capital no puede ser negativo.');
  }
  if (data.principal_amount_cents > MAX_CENTS) {
    throw new RangeError('El importe de capital excede el límite máximo permitido.');
  }

  // 5. Interés de la cuota (interest_amount_cents)
  let interestAmountCents = 0;
  if (data.interest_amount_cents !== undefined && data.interest_amount_cents !== null) {
    if (!Number.isInteger(data.interest_amount_cents)) {
      throw new TypeError('El importe de intereses de la cuota debe ser un número entero en céntimos.');
    }
    if (data.interest_amount_cents < 0) {
      throw new RangeError('El importe de intereses no puede ser negativo.');
    }
    if (data.interest_amount_cents > MAX_CENTS) {
      throw new RangeError('El importe de intereses excede el límite máximo permitido.');
    }
    interestAmountCents = data.interest_amount_cents;
  }

  // 6. Total de la cuota (valor derivado)
  const totalInstallmentCents = data.principal_amount_cents + interestAmountCents;
  if (totalInstallmentCents <= 0) {
    throw new RangeError('El importe total de la cuota debe ser mayor a cero céntimos.');
  }
  if (totalInstallmentCents > MAX_CENTS) {
    throw new RangeError('El importe total de la cuota excede el límite máximo permitido.');
  }

  // 7. Desglose contable de importes amortizados/pagados de la cuota
  let paidPrincipalCents = 0;
  let paidInterestCents = 0;

  if (data.paid_principal_amount_cents !== undefined && data.paid_principal_amount_cents !== null) {
    if (!Number.isInteger(data.paid_principal_amount_cents)) {
      throw new TypeError('El capital pagado de la cuota debe ser un número entero en céntimos.');
    }
    if (data.paid_principal_amount_cents < 0) {
      throw new RangeError('El capital pagado de la cuota no puede ser negativo.');
    }
    if (data.paid_principal_amount_cents > data.principal_amount_cents) {
      throw new RangeError(`El capital pagado (${data.paid_principal_amount_cents}¢) supera el capital de la cuota (${data.principal_amount_cents}¢).`);
    }
    paidPrincipalCents = data.paid_principal_amount_cents;
  }

  if (data.paid_interest_amount_cents !== undefined && data.paid_interest_amount_cents !== null) {
    if (!Number.isInteger(data.paid_interest_amount_cents)) {
      throw new TypeError('Los intereses pagados de la cuota deben ser un número entero en céntimos.');
    }
    if (data.paid_interest_amount_cents < 0) {
      throw new RangeError('Los intereses pagados de la cuota no pueden ser negativos.');
    }
    if (data.paid_interest_amount_cents > interestAmountCents) {
      throw new RangeError(`Los intereses pagados (${data.paid_interest_amount_cents}¢) superan los intereses de la cuota (${interestAmountCents}¢).`);
    }
    paidInterestCents = data.paid_interest_amount_cents;
  }

  // Compatibilidad: si solo se suministró paid_amount_cents global en la cuota
  if (data.paid_amount_cents !== undefined && data.paid_amount_cents !== null) {
    if (!Number.isInteger(data.paid_amount_cents)) {
      throw new TypeError('El importe pagado de la cuota debe ser un número entero en céntimos.');
    }
    if (data.paid_amount_cents < 0) {
      throw new RangeError('El importe pagado no puede ser negativo.');
    }
    if (data.paid_amount_cents > totalInstallmentCents) {
      throw new RangeError(`El importe pagado (${data.paid_amount_cents}¢) supera el total de la cuota (${totalInstallmentCents}¢).`);
    }

    if (data.paid_principal_amount_cents === undefined && data.paid_interest_amount_cents === undefined) {
      const interestToCover = Math.min(data.paid_amount_cents, interestAmountCents);
      paidInterestCents = interestToCover;
      paidPrincipalCents = data.paid_amount_cents - interestToCover;
    } else {
      if (data.paid_amount_cents !== (paidPrincipalCents + paidInterestCents)) {
        throw new RangeError(`El importe pagado de la cuota (${data.paid_amount_cents}¢) es incoherente con la suma de capital e intereses (${paidPrincipalCents + paidInterestCents}¢).`);
      }
    }
  }

  // 8. Valores derivados consolidados de la cuota
  const paidAmountCents = paidPrincipalCents + paidInterestCents;
  const remainingPrincipalCents = data.principal_amount_cents - paidPrincipalCents;
  const remainingInterestCents = interestAmountCents - paidInterestCents;
  const remainingAmountCents = remainingPrincipalCents + remainingInterestCents;

  // 9. Fecha efectiva de pago (si ya fue pagada)
  const paymentDate = data.payment_date ? normalizeDateString(data.payment_date) : null;

  // 10. IDs de movimientos financieros vinculados
  const transactionIds = Array.isArray(data.transaction_ids)
    ? data.transaction_ids.filter(id => typeof id === 'string' && id.trim().length > 0)
    : [];

  const notes = data.notes && typeof data.notes === 'string'
    ? data.notes.trim().substring(0, 255)
    : '';

  return {
    debt_id: debtId,
    installment_number: installmentNumber,
    due_date: dueDate,
    principal_amount_cents: data.principal_amount_cents,
    interest_amount_cents: interestAmountCents,
    paid_principal_amount_cents: paidPrincipalCents,
    paid_interest_amount_cents: paidInterestCents,
    total_installment_cents: totalInstallmentCents,
    paid_amount_cents: paidAmountCents,
    remaining_principal_amount_cents: remainingPrincipalCents,
    remaining_interest_amount_cents: remainingInterestCents,
    remaining_amount_cents: remainingAmountCents,
    payment_date: paymentDate,
    transaction_ids: transactionIds,
    notes
  };
}

/**
 * Calcula dinámicamente el estado contable de una cuota según su saldo y una fecha de corte.
 * Garantiza que la condición 'overdue' no dependa exclusivamente de un valor persistido estático.
 * 
 * @param {object} installment 
 * @param {Date|string} [asOfDate=new Date()] 
 * @returns {string} Estado ('pending', 'partially_paid', 'paid', 'overdue')
 */
export function calculateInstallmentStatus(installment, asOfDate = new Date()) {
  if (!installment || typeof installment !== 'object') {
    throw new TypeError('Se requiere un objeto de cuota válido para calcular su estado.');
  }

  const remaining = Number.isInteger(installment.remaining_amount_cents)
    ? installment.remaining_amount_cents
    : (installment.total_installment_cents || 0) - (installment.paid_amount_cents || 0);

  // 1. Totalmente pagada
  if (remaining <= 0) {
    return INSTALLMENT_STATUS.PAID;
  }

  // 2. Vencida si la fecha de corte superó la fecha de vencimiento de la cuota
  const cutoffDateStr = normalizeDateString(asOfDate);
  const dueDateStr = normalizeDateString(installment.due_date);

  if (cutoffDateStr > dueDateStr) {
    return INSTALLMENT_STATUS.OVERDUE;
  }

  // 3. Dentro de plazo
  const paid = Number.isInteger(installment.paid_amount_cents) ? installment.paid_amount_cents : 0;
  if (paid > 0) {
    return INSTALLMENT_STATUS.PARTIALLY_PAID;
  }

  return INSTALLMENT_STATUS.PENDING;
}

/**
 * Crea una entidad de cuota completa lista para persistir.
 * 
 * @param {object} input 
 * @param {Date|string} [asOfDate=new Date()] 
 * @returns {object} Entidad con identificador UUID y marcas de tiempo
 */
export function createInstallmentEntity(input, asOfDate = new Date()) {
  const validated = validateInstallment(input);
  const status = calculateInstallmentStatus(validated, asOfDate);
  const now = new Date().toISOString();

  const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `ins-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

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

/**
 * Genera un cronograma de cuotas uniforme repartiendo exactamente los residuos de céntimos.
 * Garantiza que la suma de todas las cuotas coincida al 100% con el total de la deuda.
 * 
 * @param {object} debt - Objeto de deuda validado (con id, original_amount_cents, interest_amount_cents, installment_count, start_date, due_date)
 * @param {object} [options={}] - Opciones adicionales (ej. asOfDate)
 * @returns {object[]} Lista de entidades de cuotas listas para persistir
 */
export function generateUniformSchedule(debt, options = {}) {
  if (!debt || !debt.id) {
    throw new Error('La deuda debe poseer un identificador válido para generar su cronograma.');
  }

  const count = debt.installment_count || 1;
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error('El número de cuotas debe ser un número entero mayor a cero.');
  }

  const asOfDate = options.asOfDate || new Date();

  // 1. Desglose exacto de capital e intereses en céntimos usando splitInstallments
  const principalParts = splitInstallments(debt.original_amount_cents, count);
  const interestParts = splitInstallments(debt.interest_amount_cents || 0, count);

  // 2. Generación de fechas de vencimiento escalonadas
  const scheduleDueDates = generateScheduleDueDates(debt.start_date, debt.due_date, count);

  // 3. Construir entidades de cuota
  const installments = [];
  for (let i = 0; i < count; i++) {
    const installmentNumber = i + 1;
    const principalCents = principalParts[i];
    const interestCents = interestParts[i];
    const dueDate = scheduleDueDates[i];

    const entity = createInstallmentEntity({
      debt_id: debt.id,
      installment_number: installmentNumber,
      due_date: dueDate,
      principal_amount_cents: principalCents,
      interest_amount_cents: interestCents,
      notes: `Cuota ${installmentNumber} de ${count}`
    }, asOfDate);

    installments.push(entity);
  }

  return installments;
}

/**
 * Valida un cronograma con cuotas personalizadas o desiguales contra la deuda asociada.
 * Verifica rigurosamente que la suma de capital, intereses y totales coincida exactamente con la deuda.
 * 
 * @param {object[]} installmentsInput - Array de cuotas propuestas
 * @param {object} debt - Deuda asociada
 * @returns {object[]} Cuotas validadas
 */
export function validateCustomSchedule(installmentsInput, debt) {
  if (!Array.isArray(installmentsInput) || installmentsInput.length === 0) {
    throw new Error('El cronograma personalizado debe contener al menos una cuota.');
  }
  if (!debt || !debt.id) {
    throw new Error('La deuda asociada es requerida para validar el cronograma.');
  }

  if (installmentsInput.length !== debt.installment_count) {
    throw new Error(`El número de cuotas provisto (${installmentsInput.length}) no coincide con el pactado en la deuda (${debt.installment_count}).`);
  }

  let totalPrincipal = 0;
  let totalInterest = 0;
  let totalInstallments = 0;
  let previousDueDate = debt.start_date;

  const validatedInstallments = [];

  for (let i = 0; i < installmentsInput.length; i++) {
    const raw = installmentsInput[i];
    const expectedNumber = i + 1;

    if (raw.installment_number !== expectedNumber) {
      throw new Error(`Secuencia de cuotas incorrecta: se esperaba la cuota #${expectedNumber}, pero se recibió #${raw.installment_number}.`);
    }

    const validated = validateInstallment({
      ...raw,
      debt_id: debt.id
    });

    // Validar orden cronológico de fechas
    if (validated.due_date < previousDueDate) {
      throw new Error(`La fecha de la cuota #${expectedNumber} (${validated.due_date}) no puede ser anterior a la cuota previa o inicio (${previousDueDate}).`);
    }
    previousDueDate = validated.due_date;

    totalPrincipal += validated.principal_amount_cents;
    totalInterest += validated.interest_amount_cents;
    totalInstallments += validated.total_installment_cents;

    validatedInstallments.push(validated);
  }

  // Verificación estricta de cuadre de céntimos
  if (totalPrincipal !== debt.original_amount_cents) {
    const diff = totalPrincipal - debt.original_amount_cents;
    throw new Error(`Descuadre en amortización de capital: la suma de cuotas (${totalPrincipal}¢) difiere del capital de la deuda (${debt.original_amount_cents}¢) por ${diff}¢.`);
  }

  if (totalInterest !== debt.interest_amount_cents) {
    const diff = totalInterest - debt.interest_amount_cents;
    throw new Error(`Descuadre en intereses: la suma de intereses (${totalInterest}¢) difiere de los intereses de la deuda (${debt.interest_amount_cents}¢) por ${diff}¢.`);
  }

  if (totalInstallments !== debt.total_amount_cents) {
    const diff = totalInstallments - debt.total_amount_cents;
    throw new Error(`Descuadre en total financiado: la suma de cuotas (${totalInstallments}¢) difiere del total de la deuda (${debt.total_amount_cents}¢) por ${diff}¢.`);
  }

  return validatedInstallments;
}

/**
 * Calcula las fechas de vencimiento para N cuotas entre una fecha de inicio y una fecha final.
 * Si las fechas no cubren suficientes meses, incrementa mes a mes a partir de startDate.
 * 
 * @param {string} startDateStr - YYYY-MM-DD
 * @param {string} dueDateStr - YYYY-MM-DD
 * @param {number} count - Número de cuotas
 * @returns {string[]} Lista de fechas en formato YYYY-MM-DD
 */
export function generateScheduleDueDates(startDateStr, dueDateStr, count) {
  if (count === 1) {
    return [dueDateStr];
  }

  const [startYear, startMonth, startDay] = startDateStr.split('-').map(Number);
  const dates = [];

  for (let i = 1; i <= count; i++) {
    // Si es la última cuota y dueDateStr es posterior, garantizar que termine exactamente en dueDateStr
    if (i === count) {
      dates.push(dueDateStr);
      continue;
    }

    // Incrementar i meses a partir de startDate manteniendo el día (ajustando para fin de mes)
    const targetDate = new Date(Date.UTC(startYear, startMonth - 1 + i, startDay));
    // Corrección para meses con menos días (ej. febrero o meses de 30 días)
    const expectedMonthIndex = (startMonth - 1 + i) % 12;
    if (targetDate.getUTCMonth() !== expectedMonthIndex) {
      // Se pasó de mes: ajustar al último día del mes deseado
      targetDate.setUTCDate(0);
    }

    dates.push(targetDate.toISOString().split('T')[0]);
  }

  return dates;
}
