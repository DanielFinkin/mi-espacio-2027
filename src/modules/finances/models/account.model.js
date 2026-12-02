/**
 * Mi Espacio 2027 - Modelo de Dominio de Cuentas Financieras
 * Manejo estricto de importes en céntimos enteros (BIGINT / Integer)
 */

import { MAX_CENTS, MIN_CENTS } from '../../../core/money.js';

export const ACCOUNT_TYPES = {
  CASH: 'cash',
  BANK_CHECKING: 'bank_checking',
  BANK_SAVINGS: 'bank_savings',
  CREDIT_CARD: 'credit_card',
  DIGITAL_WALLET: 'digital_wallet',
  INVESTMENT: 'investment'
};

export const ACCOUNT_TYPE_LABELS = {
  [ACCOUNT_TYPES.CASH]: 'Efectivo',
  [ACCOUNT_TYPES.BANK_CHECKING]: 'Cuenta Corriente / Sueldo',
  [ACCOUNT_TYPES.BANK_SAVINGS]: 'Cuenta de Ahorros',
  [ACCOUNT_TYPES.CREDIT_CARD]: 'Tarjeta de Crédito',
  [ACCOUNT_TYPES.DIGITAL_WALLET]: 'Billetera Digital (Yape / Plin)',
  [ACCOUNT_TYPES.INVESTMENT]: 'Inversión / Otros'
};

export const DEFAULT_COLORS = [
  '#10B981', // Esmeralda
  '#3B82F6', // Azul
  '#6366F1', // Índigo
  '#8B5CF6', // Violeta
  '#EC4899', // Rosa
  '#F59E0B', // Ámbar
  '#06B6D4', // Cian
  '#64748B'  // Pizarra
];

export const DEFAULT_ICONS = {
  [ACCOUNT_TYPES.CASH]: '💵',
  [ACCOUNT_TYPES.BANK_CHECKING]: '🏦',
  [ACCOUNT_TYPES.BANK_SAVINGS]: '🪙',
  [ACCOUNT_TYPES.CREDIT_CARD]: '💳',
  [ACCOUNT_TYPES.DIGITAL_WALLET]: '📱',
  [ACCOUNT_TYPES.INVESTMENT]: '📈'
};

/**
 * Valida la estructura y los datos de una cuenta financiera.
 * @param {object} data 
 * @returns {object} Datos saneados
 * @throws {Error} Si algún campo es inválido
 */
export function validateAccount(data) {
  if (!data || typeof data !== 'object') {
    throw new TypeError('Los datos de la cuenta deben ser un objeto válido.');
  }

  // 1. Nombre
  if (!data.name || typeof data.name !== 'string' || data.name.trim().length === 0) {
    throw new Error('El nombre de la cuenta es obligatorio.');
  }
  const trimmedName = data.name.trim();
  if (trimmedName.length > 100) {
    throw new Error('El nombre de la cuenta no puede exceder los 100 caracteres.');
  }

  // 2. Tipo de cuenta
  const validTypes = Object.values(ACCOUNT_TYPES);
  if (!data.type || !validTypes.includes(data.type)) {
    throw new Error(`Tipo de cuenta inválido. Opciones permitidas: ${validTypes.join(', ')}.`);
  }

  // 3. Saldo inicial en céntimos enteros
  if (data.initial_balance_cents === undefined || data.initial_balance_cents === null) {
    throw new Error('El saldo inicial en céntimos es obligatorio.');
  }
  if (!Number.isInteger(data.initial_balance_cents)) {
    throw new TypeError(`El saldo inicial debe ser un número entero en céntimos: ${data.initial_balance_cents}`);
  }
  if (data.initial_balance_cents > MAX_CENTS || data.initial_balance_cents < MIN_CENTS) {
    throw new RangeError(`El saldo inicial está fuera de los límites permitidos (±S/ 100,000,000.00).`);
  }

  // 4. Límite de crédito opcional (solo para tarjetas de crédito)
  let creditLimitCents = 0;
  if (data.type === ACCOUNT_TYPES.CREDIT_CARD && data.credit_limit_cents !== undefined) {
    if (!Number.isInteger(data.credit_limit_cents) || data.credit_limit_cents < 0) {
      throw new Error('El límite de crédito debe ser un número entero mayor o igual a 0 céntimos.');
    }
    if (data.credit_limit_cents > MAX_CENTS) {
      throw new RangeError('El límite de crédito excede el máximo permitido.');
    }
    creditLimitCents = data.credit_limit_cents;
  }

  // 5. Moneda (solo PEN en esta fase)
  const currency = data.currency ? String(data.currency).trim().toUpperCase() : 'PEN';
  if (currency !== 'PEN') {
    throw new Error('La moneda predeterminada debe ser "PEN" (Soles peruanos).');
  }

  // 6. Color e Icono
  const color = data.color && typeof data.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(data.color)
    ? data.color
    : DEFAULT_COLORS[0];
  const icon = data.icon && typeof data.icon === 'string' && data.icon.trim().length > 0
    ? data.icon.trim()
    : DEFAULT_ICONS[data.type] || '💰';

  // 7. Flags
  const includeInNet = data.include_in_net !== undefined ? Boolean(data.include_in_net) : true;
  const isActive = data.is_active !== undefined ? Boolean(data.is_active) : true;

  return {
    name: trimmedName,
    type: data.type,
    initial_balance_cents: data.initial_balance_cents,
    credit_limit_cents: creditLimitCents,
    currency,
    color,
    icon,
    include_in_net: includeInNet,
    is_active: isActive
  };
}

/**
 * Crea una nueva entidad de cuenta financiera lista para persistir.
 * @param {object} input 
 * @returns {object} Entidad completa con id, versiones y marcas de tiempo
 */
export function createAccount(input) {
  const validated = validateAccount(input);
  const now = new Date().toISOString();

  // El id se genera en cliente mediante crypto.randomUUID() o fallback compatible
  const id = (typeof crypto !== 'undefined' && crypto.randomUUID) 
    ? crypto.randomUUID() 
    : `acc-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

  return {
    id,
    ...validated,
    // Al crearse, el saldo actual y proyectado inician en el saldo inicial
    current_balance_cents: validated.initial_balance_cents,
    projected_balance_cents: validated.initial_balance_cents,
    version: 1,
    created_at: now,
    updated_at: now,
    deleted_at: null
  };
}

/**
 * Calcula el saldo disponible para gastar de una cuenta.
 * - Cuentas corrientes/ahorros/efectivo/billeteras: disponible = current_balance_cents.
 * - Tarjetas de crédito: disponible = credit_limit_cents + current_balance_cents (donde el balance es saldo a favor o negativo por deuda).
 * 
 * @param {object} account 
 * @returns {number} Céntimos enteros disponibles
 */
export function calculateAvailableBalance(account) {
  if (!account) return 0;

  if (account.type === ACCOUNT_TYPES.CREDIT_CARD) {
    const limit = account.credit_limit_cents || 0;
    // Si la tarjeta tiene saldo negativo (deuda de 500 soles = -50000¢) y límite de 3000 soles (300000¢):
    // disponible = 300000 + (-50000) = 250000¢ (S/ 2,500.00)
    return limit + (account.current_balance_cents || 0);
  }

  return account.current_balance_cents || 0;
}

/**
 * Calcula el patrimonio neto real.
 * Suma saldos liquidados de todas las cuentas no eliminadas marcadas con include_in_net = true.
 * Las cuentas archivadas permanecen incluidas en el patrimonio si include_in_net = true.
 * @param {object[]} accounts 
 * @returns {number} Céntimos enteros
 */
export function calculateNetWorth(accounts) {
  if (!Array.isArray(accounts)) return 0;
  return accounts
    .filter(acc => acc && !acc.deleted_at && acc.include_in_net)
    .reduce((sum, acc) => sum + (acc.current_balance_cents || 0), 0);
}

/**
 * Calcula el patrimonio neto proyectado a fin de mes.
 * Respeta exactamente las mismas reglas de inclusión patrimonial que el neto real.
 * @param {object[]} accounts 
 * @returns {number} Céntimos enteros
 */
export function calculateProjectedNetWorth(accounts) {
  if (!Array.isArray(accounts)) return 0;
  return accounts
    .filter(acc => acc && !acc.deleted_at && acc.include_in_net)
    .reduce((sum, acc) => sum + (acc.projected_balance_cents || 0), 0);
}
