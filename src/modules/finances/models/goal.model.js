/**
 * Mi Espacio 2027 - Modelo de Metas de Ahorro (Fase 1.5)
 * Importes estrictos en céntimos enteros (PEN), seguimiento de aportes y retiros,
 * y cálculo de porcentaje de avance y estado dinámico.
 */

import { MAX_CENTS } from '../../../core/money.js';

export const GOAL_STATUS = {
  ACTIVE: 'active',
  COMPLETED: 'completed',
  PAUSED: 'paused'
};

export function validateGoal(data) {
  if (!data || typeof data !== 'object') {
    throw new TypeError('Los datos de la meta son obligatorios.');
  }

  const name = typeof data.name === 'string' ? data.name.trim() : '';
  if (name.length === 0 || name.length > 100) {
    throw new Error('El nombre de la meta debe tener entre 1 y 100 caracteres.');
  }

  if (!Number.isInteger(data.target_amount_cents) || data.target_amount_cents <= 0 || data.target_amount_cents > MAX_CENTS) {
    throw new RangeError('El objetivo monetario de la meta debe ser un entero en céntimos mayor a cero.');
  }

  const savedAmountCents = data.saved_amount_cents === undefined || data.saved_amount_cents === null
    ? 0
    : data.saved_amount_cents;

  if (!Number.isInteger(savedAmountCents) || savedAmountCents < 0 || savedAmountCents > MAX_CENTS) {
    throw new RangeError('El monto ahorrado debe ser un entero en céntimos mayor o igual a cero.');
  }

  const targetDate = data.target_date && typeof data.target_date === 'string'
    ? data.target_date.trim().substring(0, 10)
    : null;

  const icon = typeof data.icon === 'string' && data.icon.trim() ? data.icon.trim() : '🎯';
  const color = typeof data.color === 'string' && data.color.trim() ? data.color.trim() : '#10B981';
  const notes = typeof data.notes === 'string' ? data.notes.trim().substring(0, 255) : '';
  const linkedAccountId = data.linked_account_id && typeof data.linked_account_id === 'string'
    ? data.linked_account_id.trim()
    : null;

  const status = savedAmountCents >= data.target_amount_cents
    ? GOAL_STATUS.COMPLETED
    : (data.status === GOAL_STATUS.PAUSED ? GOAL_STATUS.PAUSED : GOAL_STATUS.ACTIVE);

  const contributions = Array.isArray(data.contributions) ? data.contributions : [];

  return {
    name,
    target_amount_cents: data.target_amount_cents,
    saved_amount_cents: savedAmountCents,
    remaining_amount_cents: Math.max(0, data.target_amount_cents - savedAmountCents),
    target_date: targetDate,
    icon,
    color,
    notes,
    linked_account_id: linkedAccountId,
    status,
    contributions
  };
}

export function calculateGoalProgress(goal) {
  const target = goal.target_amount_cents || 1;
  const saved = goal.saved_amount_cents || 0;
  const percentage = Math.min(100, Math.round((saved / target) * 1000) / 10);
  const remaining = Math.max(0, target - saved);

  return {
    percentage,
    remaining_amount_cents: remaining,
    is_completed: saved >= target
  };
}

export function createGoalEntity(input) {
  const validated = validateGoal(input);
  const now = new Date().toISOString();
  const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `goal-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

  return {
    id,
    ...validated,
    version: 1,
    created_at: now,
    updated_at: now,
    deleted_at: null
  };
}
