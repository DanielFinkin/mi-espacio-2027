/**
 * Mi Espacio 2027 - Modelo de Dominio de Movimientos Financieros
 * Reglas de validación, estados contables (liquidado vs proyectado) y cálculo de deltas de saldo.
 */

import { MAX_CENTS } from '../../../core/money.js';

export const TRANSACTION_TYPES = {
  INCOME: 'income',
  EXPENSE: 'expense',
  TRANSFER: 'transfer'
};

export const TRANSACTION_STATUS = {
  PROJECTED: 'projected',
  CLEARED: 'cleared'
};

/**
 * Clasificación contable explícita de movimientos (Fase 1.4)
 * Permite distinguir gastos e ingresos operativos de flujos de financiamiento,
 * amortizaciones de capital y recuperaciones de activos prestados.
 */
export const ACCOUNTING_NATURE = {
  OPERATING: 'operating',                             // Ingreso o gasto operativo habitual
  PRINCIPAL_AMORTIZATION: 'principal_amortization',   // Amortización de capital de deuda (pasivo)
  INTEREST_PAYMENT: 'interest_payment',               // Pago de intereses de deuda (costo financiero)
  PRINCIPAL_RECOVERY: 'principal_recovery',           // Recuperación de capital prestado a tercero (activo)
  INTEREST_COLLECTION: 'interest_collection',         // Rendimiento/interés ganado de préstamo (ingreso)
  DISBURSEMENT_RECEIVED: 'disbursement_received',     // Préstamo recibido en cuenta (financiamiento)
  DISBURSEMENT_GIVEN: 'disbursement_given'            // Préstamo otorgado desde cuenta (financiamiento)
};

/**
 * Valida los datos de entrada para un movimiento financiero.
 * @param {object} data 
 * @returns {object} Datos validados y normalizados
 */
export function validateTransaction(data) {
  if (!data || typeof data !== 'object') {
    throw new TypeError('Los datos del movimiento son obligatorios.');
  }

  // 1. Tipo de movimiento
  if (!Object.values(TRANSACTION_TYPES).includes(data.type)) {
    throw new Error(`Tipo de movimiento inválido: "${data.type}". Permitidos: income, expense, transfer.`);
  }

  // 2. Importe en céntimos enteros estrictos
  if (data.amount_cents === undefined || data.amount_cents === null) {
    throw new TypeError('El importe del movimiento es obligatorio.');
  }
  if (!Number.isInteger(data.amount_cents)) {
    throw new TypeError('El importe del movimiento debe ser un número entero en céntimos.');
  }
  if (data.amount_cents <= 0) {
    throw new RangeError('El importe del movimiento debe ser un valor positivo mayor a cero céntimos.');
  }
  if (data.amount_cents > MAX_CENTS) {
    throw new RangeError('El importe del movimiento excede el límite máximo permitido.');
  }

  // 3. Cuenta de origen / principal
  if (!data.account_id || typeof data.account_id !== 'string' || data.account_id.trim().length === 0) {
    throw new Error('La cuenta asociada al movimiento es obligatoria.');
  }
  const accountId = data.account_id.trim();

  // 4. Cuenta de destino (exclusiva y obligatoria para transferencias)
  let destinationAccountId = null;
  if (data.type === TRANSACTION_TYPES.TRANSFER) {
    if (!data.destination_account_id || typeof data.destination_account_id !== 'string' || data.destination_account_id.trim().length === 0) {
      throw new Error('La cuenta de destino es obligatoria para transferencias.');
    }
    destinationAccountId = data.destination_account_id.trim();
    if (destinationAccountId === accountId) {
      throw new Error('La cuenta de origen y destino de una transferencia no pueden ser la misma.');
    }
  } else {
    if (data.destination_account_id) {
      throw new Error('Solo los movimientos de tipo transferencia pueden tener cuenta de destino.');
    }
  }

  // 5. Categoría (obligatoria para ingresos y gastos, nula para transferencias)
  let categoryId = null;
  if (data.type === TRANSACTION_TYPES.TRANSFER) {
    // En transferencias, no aplica categoría presupuestal
    categoryId = null;
  } else {
    if (!data.category_id || typeof data.category_id !== 'string' || data.category_id.trim().length === 0) {
      throw new Error('La categoría es obligatoria para ingresos y gastos.');
    }
    categoryId = data.category_id.trim();
  }

  // 6. Estado contable (projected o cleared)
  const status = data.status || TRANSACTION_STATUS.CLEARED;
  if (!Object.values(TRANSACTION_STATUS).includes(status)) {
    throw new Error(`Estado de movimiento inválido: "${status}". Permitidos: projected, cleared.`);
  }

  // 7. Fecha de operación
  let operationDate = data.operation_date;
  if (!operationDate || typeof operationDate !== 'string') {
    operationDate = new Date().toISOString().split('T')[0];
  } else {
    operationDate = operationDate.trim();
    // Validar formato YYYY-MM-DD o ISO
    const dateParsed = new Date(operationDate);
    if (isNaN(dateParsed.getTime())) {
      throw new Error('La fecha de operación no es válida.');
    }
  }

  // 8. Descripción o nota
  const description = data.description && typeof data.description === 'string'
    ? data.description.trim().substring(0, 255)
    : '';

  // 9. Clasificación contable explícita (accounting_nature)
  const accountingNature = data.accounting_nature || ACCOUNTING_NATURE.OPERATING;
  if (!Object.values(ACCOUNTING_NATURE).includes(accountingNature)) {
    throw new Error(`Naturaleza contable inválida: "${accountingNature}". Permitidos: ${Object.values(ACCOUNTING_NATURE).join(', ')}.`);
  }

  // Validación de coherencia entre tipo de movimiento y naturaleza contable
  if (data.type === TRANSACTION_TYPES.TRANSFER && accountingNature !== ACCOUNTING_NATURE.OPERATING) {
    throw new Error('Las transferencias entre cuentas solo pueden tener naturaleza contable "operating".');
  }
  if (accountingNature === ACCOUNTING_NATURE.PRINCIPAL_AMORTIZATION || 
      accountingNature === ACCOUNTING_NATURE.INTEREST_PAYMENT || 
      accountingNature === ACCOUNTING_NATURE.DISBURSEMENT_GIVEN) {
    if (data.type !== TRANSACTION_TYPES.EXPENSE) {
      throw new Error(`La naturaleza "${accountingNature}" requiere que el movimiento sea de tipo "expense".`);
    }
  }
  if (accountingNature === ACCOUNTING_NATURE.PRINCIPAL_RECOVERY || 
      accountingNature === ACCOUNTING_NATURE.INTEREST_COLLECTION || 
      accountingNature === ACCOUNTING_NATURE.DISBURSEMENT_RECEIVED) {
    if (data.type !== TRANSACTION_TYPES.INCOME) {
      throw new Error(`La naturaleza "${accountingNature}" requiere que el movimiento sea de tipo "income".`);
    }
  }

  // 10. Clasificación presupuestal (is_budgetable)
  let isBudgetable;
  if (data.is_budgetable !== undefined && data.is_budgetable !== null) {
    if (typeof data.is_budgetable !== 'boolean') {
      throw new TypeError('El indicador is_budgetable debe ser un valor booleano.');
    }
    isBudgetable = data.is_budgetable;
  } else {
    // Valores predeterminados compatibles
    if (data.type === TRANSACTION_TYPES.TRANSFER) {
      isBudgetable = false;
    } else if (
      accountingNature === ACCOUNTING_NATURE.PRINCIPAL_AMORTIZATION ||
      accountingNature === ACCOUNTING_NATURE.PRINCIPAL_RECOVERY ||
      accountingNature === ACCOUNTING_NATURE.DISBURSEMENT_RECEIVED ||
      accountingNature === ACCOUNTING_NATURE.DISBURSEMENT_GIVEN
    ) {
      isBudgetable = false;
    } else {
      isBudgetable = true;
    }
  }

  // 11. Metadatos adicionales (vínculos con deudas, asignaciones de cuotas, etc.)
  let metadata = null;
  if (data.metadata !== undefined && data.metadata !== null) {
    if (typeof data.metadata !== 'object' || Array.isArray(data.metadata)) {
      throw new TypeError('Los metadatos deben ser un objeto válido.');
    }
    if (
      Object.prototype.hasOwnProperty.call(data.metadata, 'is_budgetable') &&
      data.metadata.is_budgetable !== undefined &&
      data.metadata.is_budgetable !== isBudgetable
    ) {
      throw new Error('metadata.is_budgetable no puede contradecir el campo oficial is_budgetable.');
    }
    metadata = { ...data.metadata };
  }

  return {
    type: data.type,
    amount_cents: data.amount_cents,
    account_id: accountId,
    destination_account_id: destinationAccountId,
    category_id: categoryId,
    status,
    operation_date: operationDate,
    description,
    accounting_nature: accountingNature,
    is_budgetable: isBudgetable,
    metadata
  };
}

/**
 * Crea una entidad completa de movimiento lista para persistir.
 * @param {object} input 
 * @returns {object} Entidad con ID único y marcas de tiempo
 */
export function createTransactionEntity(input) {
  const validated = validateTransaction(input);
  const now = new Date().toISOString();

  const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `tx-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

  return {
    id,
    ...validated,
    version: 1,
    created_at: now,
    updated_at: now,
    deleted_at: null,
    void_reason: null
  };
}

/**
 * Calcula los deltas contables exactos que un movimiento aplica a sus cuentas asociadas.
 * 
 * Reglas:
 * - Movimiento liquidado (cleared): afecta saldo contable real (current) y saldo proyectado (projected).
 * - Movimiento proyectado (projected): afecta ÚNICAMENTE el saldo proyectado (projected). Real = 0.
 * 
 * @param {object} tx 
 * @returns {{
 *   origin: { accountId: string, deltaReal: number, deltaProjected: number },
 *   destination: { accountId: string, deltaReal: number, deltaProjected: number } | null
 * }}
 */
export function calculateAccountDeltas(tx) {
  const isCleared = tx.status === TRANSACTION_STATUS.CLEARED;
  const amount = tx.amount_cents;

  let originReal = 0;
  let originProjected = 0;
  let destReal = 0;
  let destProjected = 0;

  switch (tx.type) {
    case TRANSACTION_TYPES.INCOME:
      // Ingreso suma a la cuenta principal
      originReal = isCleared ? amount : 0;
      originProjected = amount;
      return {
        origin: { accountId: tx.account_id, deltaReal: originReal, deltaProjected: originProjected },
        destination: null
      };

    case TRANSACTION_TYPES.EXPENSE:
      // Gasto resta de la cuenta principal
      originReal = isCleared ? -amount : 0;
      originProjected = -amount;
      return {
        origin: { accountId: tx.account_id, deltaReal: originReal, deltaProjected: originProjected },
        destination: null
      };

    case TRANSACTION_TYPES.TRANSFER:
      // Transferencia resta de origen y suma a destino
      originReal = isCleared ? -amount : 0;
      originProjected = -amount;
      destReal = isCleared ? amount : 0;
      destProjected = amount;
      return {
        origin: { accountId: tx.account_id, deltaReal: originReal, deltaProjected: originProjected },
        destination: { accountId: tx.destination_account_id, deltaReal: destReal, deltaProjected: destProjected }
      };

    default:
      throw new Error(`Tipo de movimiento no soportado para cálculo contable: ${tx.type}`);
  }
}

/**
 * Calcula los deltas inversos requeridos para revertir completamente un movimiento.
 * @param {object} tx 
 * @returns {object}
 */
export function calculateReversalDeltas(tx) {
  const forward = calculateAccountDeltas(tx);
  return {
    origin: {
      accountId: forward.origin.accountId,
      deltaReal: -forward.origin.deltaReal,
      deltaProjected: -forward.origin.deltaProjected
    },
    destination: forward.destination ? {
      accountId: forward.destination.accountId,
      deltaReal: -forward.destination.deltaReal,
      deltaProjected: -forward.destination.deltaProjected
    } : null
  };
}
