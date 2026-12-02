/**
 * Mi Espacio 2027 - Repositorio de Metas de Ahorro (IndexedDB)
 */

import { STORES, getById, getAll, putItem } from '../db.js';

export class GoalRepository {
  constructor(dbOps = { getById, getAll, putItem }) {
    this.dbOps = dbOps;
  }

  async getById(id, includeDeleted = false) {
    if (!id) return null;
    const goal = await this.dbOps.getById(STORES.SAVINGS_GOALS, id);
    if (!goal) return null;
    if (!includeDeleted && goal.deleted_at !== null && goal.deleted_at !== undefined) {
      return null;
    }
    return goal;
  }

  async getAll({ includeDeleted = false, status = null } = {}) {
    const records = await this.dbOps.getAll(STORES.SAVINGS_GOALS);
    return records
      .filter(g => {
        if (!includeDeleted && g.deleted_at !== null && g.deleted_at !== undefined) return false;
        if (status && g.status !== status) return false;
        return true;
      })
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  }

  async save(goal) {
    if (!goal || !goal.id) throw new Error('La meta debe poseer un identificador UUID.');
    const existing = await this.dbOps.getById(STORES.SAVINGS_GOALS, goal.id);
    const now = new Date().toISOString();
    const record = {
      ...goal,
      version: existing ? (existing.version || 1) + 1 : (goal.version || 1),
      updated_at: now
    };
    await this.dbOps.putItem(STORES.SAVINGS_GOALS, record);
    return record;
  }

  async softDelete(id) {
    const goal = await this.getById(id, true);
    if (!goal) throw new Error(`Meta con ID "${id}" no encontrada.`);
    goal.deleted_at = new Date().toISOString();
    return await this.save(goal);
  }
}

export const goalRepository = new GoalRepository();
