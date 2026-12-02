/**
 * Mi Espacio 2027 - Servicio de Negocio de Metas de Ahorro (Fase 1.5)
 */

import { goalRepository } from '../../../database/repositories/goal.repo.js';
import {
  GOAL_STATUS,
  validateGoal,
  createGoalEntity,
  calculateGoalProgress
} from '../models/goal.model.js';
import { eventBus } from '../../../core/events.js';

export class GoalService {
  constructor(repo = goalRepository) {
    this.repo = repo;
  }

  async getGoals({ status = null, includeDeleted = false } = {}) {
    const goals = await this.repo.getAll({ includeDeleted, status });
    return goals.map(g => ({
      ...g,
      ...calculateGoalProgress(g)
    }));
  }

  async getSummary() {
    const goals = await this.getGoals();
    let totalTargetCents = 0;
    let totalSavedCents = 0;
    let completedCount = 0;

    for (const g of goals) {
      totalTargetCents += g.target_amount_cents;
      totalSavedCents += g.saved_amount_cents;
      if (g.is_completed) completedCount++;
    }

    const overallPct = totalTargetCents > 0
      ? Math.min(100, Math.round((totalSavedCents / totalTargetCents) * 1000) / 10)
      : 0;

    return {
      total_goals_count: goals.length,
      completed_count: completedCount,
      active_count: goals.length - completedCount,
      total_target_cents: totalTargetCents,
      total_saved_cents: totalSavedCents,
      total_remaining_cents: Math.max(0, totalTargetCents - totalSavedCents),
      overall_percentage: overallPct
    };
  }

  async createGoal(input) {
    const entity = createGoalEntity(input);
    const saved = await this.repo.save(entity);
    eventBus.emit('goal:created', saved);
    eventBus.emit('goals:changed');
    return { ...saved, ...calculateGoalProgress(saved) };
  }

  async updateGoal(goalId, updates) {
    const existing = await this.repo.getById(goalId, false);
    if (!existing) throw new Error(`Meta con ID "${goalId}" no encontrada.`);

    const candidate = {
      ...existing,
      name: updates.name !== undefined ? updates.name : existing.name,
      target_amount_cents: updates.target_amount_cents !== undefined ? updates.target_amount_cents : existing.target_amount_cents,
      target_date: updates.target_date !== undefined ? updates.target_date : existing.target_date,
      icon: updates.icon !== undefined ? updates.icon : existing.icon,
      color: updates.color !== undefined ? updates.color : existing.color,
      notes: updates.notes !== undefined ? updates.notes : existing.notes,
      linked_account_id: updates.linked_account_id !== undefined ? updates.linked_account_id : existing.linked_account_id
    };

    const validated = validateGoal(candidate);
    const saved = await this.repo.save({ ...existing, ...validated });
    eventBus.emit('goal:updated', saved);
    eventBus.emit('goals:changed');
    return { ...saved, ...calculateGoalProgress(saved) };
  }

  async addContribution(goalId, { amount_cents, note = '', date = null }) {
    if (!Number.isInteger(amount_cents) || amount_cents <= 0) {
      throw new RangeError('El aporte debe ser un entero en céntimos mayor a cero.');
    }

    const existing = await this.repo.getById(goalId, false);
    if (!existing) throw new Error(`Meta con ID "${goalId}" no encontrada.`);

    const contribution = {
      id: (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `cnt-${Date.now()}`,
      type: 'deposit',
      amount_cents,
      date: date || new Date().toISOString().split('T')[0],
      note: typeof note === 'string' ? note.trim().substring(0, 120) : '',
      created_at: new Date().toISOString()
    };

    const nextSaved = (existing.saved_amount_cents || 0) + amount_cents;
    const validated = validateGoal({
      ...existing,
      saved_amount_cents: nextSaved,
      contributions: [contribution, ...(existing.contributions || [])]
    });

    const saved = await this.repo.save({ ...existing, ...validated });
    eventBus.emit('goal:updated', saved);
    eventBus.emit('goals:changed');
    return { ...saved, ...calculateGoalProgress(saved) };
  }

  async withdrawContribution(goalId, { amount_cents, note = '', date = null }) {
    if (!Number.isInteger(amount_cents) || amount_cents <= 0) {
      throw new RangeError('El retiro debe ser un entero en céntimos mayor a cero.');
    }

    const existing = await this.repo.getById(goalId, false);
    if (!existing) throw new Error(`Meta con ID "${goalId}" no encontrada.`);

    if (amount_cents > (existing.saved_amount_cents || 0)) {
      throw new RangeError('El retiro no puede superar el monto actualmente apartado en esta meta.');
    }

    const withdrawal = {
      id: (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `wdr-${Date.now()}`,
      type: 'withdrawal',
      amount_cents,
      date: date || new Date().toISOString().split('T')[0],
      note: typeof note === 'string' ? note.trim().substring(0, 120) : '',
      created_at: new Date().toISOString()
    };

    const nextSaved = (existing.saved_amount_cents || 0) - amount_cents;
    const validated = validateGoal({
      ...existing,
      saved_amount_cents: nextSaved,
      status: nextSaved >= existing.target_amount_cents ? GOAL_STATUS.COMPLETED : GOAL_STATUS.ACTIVE,
      contributions: [withdrawal, ...(existing.contributions || [])]
    });

    const saved = await this.repo.save({ ...existing, ...validated });
    eventBus.emit('goal:updated', saved);
    eventBus.emit('goals:changed');
    return { ...saved, ...calculateGoalProgress(saved) };
  }

  async deleteGoal(goalId) {
    const deleted = await this.repo.softDelete(goalId);
    eventBus.emit('goal:deleted', deleted);
    eventBus.emit('goals:changed');
    return deleted;
  }
}

export const goalService = new GoalService();
