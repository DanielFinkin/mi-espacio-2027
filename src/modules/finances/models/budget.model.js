/**
 * Mi Espacio 2027 - Modelo de Dominio de Presupuestos Mensuales (Fase 1.3)
 * Definición de límites mensuales en céntimos enteros, seguimiento de gasto liquidado y proyectado,
 * cálculo de remanente disponible y alertas visuales al 70%, 90% y 100%.
 */

import { MAX_CENTS } from '../../../core/money.js';

export const BUDGET_ALERT_LEVELS = {
  NORMAL: 'normal',       // < 70%
  WARNING: 'warning',     // 70% a 89.99%
  CRITICAL: 'critical',   // 90% a 99.99%
  EXCEEDED: 'exceeded'    // >= 100%
};

export const BUDGET_ALERT_THRESHOLDS = {
  WARNING: 70,
  CRITICAL: 90,
  EXCEEDED: 100
};

/**
 * Valida los datos de entrada para un presupuesto mensual.
 * @param {object} data 
 * @returns {object} Datos validados y normalizados
 */
export function validateBudget(data) {
  if (!data || typeof data !== 'object') {
    throw new TypeError('Los datos del presupuesto son obligatorios.');
  }

  // 1. Categoría obligatoria
  if (!data.category_id || typeof data.category_id !== 'string' || data.category_id.trim().length === 0) {
    throw new Error('La categoría del presupuesto es obligatoria.');
  }
  const categoryId = data.category_id.trim();

  // 2. Mes y Año en formato YYYY-MM
  if (!data.month_year || typeof data.month_year !== 'string') {
    throw new Error('El mes y año del presupuesto es obligatorio (formato YYYY-MM).');
  }
  const monthYear = data.month_year.trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthYear)) {
    throw new Error(`Formato de mes y año inválido: "${monthYear}". Debe ser YYYY-MM (ej. 2026-11).`);
  }

  // 3. Límite presupuestal en céntimos enteros estrictos
  if (data.limit_cents === undefined || data.limit_cents === null) {
    throw new TypeError('El límite presupuestal en céntimos es obligatorio.');
  }
  if (!Number.isInteger(data.limit_cents)) {
    throw new TypeError('El límite presupuestal debe ser un número entero en céntimos.');
  }
  if (data.limit_cents <= 0) {
    throw new RangeError('El límite presupuestal debe ser un valor positivo mayor a cero céntimos.');
  }
  if (data.limit_cents > MAX_CENTS) {
    throw new RangeError('El límite presupuestal excede el máximo permitido.');
  }

  // 4. Notas opcionales
  const notes = data.notes && typeof data.notes === 'string'
    ? data.notes.trim().substring(0, 255)
    : '';

  return {
    category_id: categoryId,
    month_year: monthYear,
    limit_cents: data.limit_cents,
    notes
  };
}

/**
 * Crea una entidad completa de presupuesto lista para persistir.
 * @param {object} input 
 * @returns {object} Entidad con identificador UUID y marcas de auditoría
 */
export function createBudgetEntity(input) {
  const validated = validateBudget(input);
  const now = new Date().toISOString();

  const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `bgt-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

  return {
    id,
    ...validated,
    version: 1,
    created_at: now,
    updated_at: now,
    deleted_at: null
  };
}

/**
 * Calcula métricas contables, porcentaje consumido y nivel de alerta de un presupuesto.
 * Mantiene estrictamente separados los importes liquidados de los proyectados.
 * 
 * @param {object} budget - Entidad de presupuesto con limit_cents
 * @param {number} clearedSpentCents - Total de gastos liquidados en la categoría (céntimos enteros >= 0)
 * @param {number} projectedSpentCents - Total de gastos proyectados pendientes en la categoría (céntimos enteros >= 0)
 * @returns {object} Métricas y estado del presupuesto
 */
export function calculateBudgetStatus(budget, clearedSpentCents = 0, projectedSpentCents = 0) {
  if (!budget || !Number.isInteger(budget.limit_cents)) {
    throw new TypeError('Presupuesto inválido para cálculo de estado.');
  }

  const limitCents = budget.limit_cents;
  const cleared = Number.isInteger(clearedSpentCents) && clearedSpentCents >= 0 ? clearedSpentCents : 0;
  const projected = Number.isInteger(projectedSpentCents) && projectedSpentCents >= 0 ? projectedSpentCents : 0;
  const totalSpentCents = cleared + projected;

  // Remanente disponible (positivo = dinero por gastar, negativo = exceso sobre el límite)
  const availableCents = limitCents - totalSpentCents;
  const clearedAvailableCents = limitCents - cleared;

  // Porcentaje consumido exacto
  const percentageCleared = limitCents > 0 ? (cleared / limitCents) * 100 : 0;
  const percentageTotal = limitCents > 0 ? (totalSpentCents / limitCents) * 100 : 0;

  // Determinación de nivel de alerta visual
  let alertLevel = BUDGET_ALERT_LEVELS.NORMAL;
  if (percentageTotal >= BUDGET_ALERT_THRESHOLDS.EXCEEDED) {
    alertLevel = BUDGET_ALERT_LEVELS.EXCEEDED;
  } else if (percentageTotal >= BUDGET_ALERT_THRESHOLDS.CRITICAL) {
    alertLevel = BUDGET_ALERT_LEVELS.CRITICAL;
  } else if (percentageTotal >= BUDGET_ALERT_THRESHOLDS.WARNING) {
    alertLevel = BUDGET_ALERT_LEVELS.WARNING;
  }

  return {
    limit_cents: limitCents,
    cleared_spent_cents: cleared,
    projected_spent_cents: projected,
    total_spent_cents: totalSpentCents,
    available_cents: availableCents,
    cleared_available_cents: clearedAvailableCents,
    percentage_cleared: Math.round(percentageCleared * 10) / 10,
    percentage_total: Math.round(percentageTotal * 10) / 10,
    alert_level: alertLevel,
    is_exceeded: totalSpentCents > limitCents,
    is_cleared_exceeded: cleared > limitCents
  };
}
