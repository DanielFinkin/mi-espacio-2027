/**
 * Mi Espacio 2027 - Repositorio de Presupuestos Mensuales (IndexedDB)
 * Persistencia, consultas por mes y categoría, y borrado lógico.
 */

import { STORES, getById, getAll, putItem } from '../db.js';

export class BudgetRepository {
  /**
   * Obtiene todos los presupuestos de un mes específico (YYYY-MM).
   * @param {string} monthYear - Formato YYYY-MM
   * @param {boolean} [includeDeleted=false]
   * @returns {Promise<object[]>}
   */
  async getByMonth(monthYear, includeDeleted = false) {
    if (!monthYear) return [];
    const allRecords = await getAll(STORES.BUDGETS);

    return allRecords
      .filter(b => {
        if (!includeDeleted && b.deleted_at !== null && b.deleted_at !== undefined) {
          return false;
        }
        return b.month_year === monthYear;
      })
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  }

  /**
   * Obtiene el presupuesto asignado a una categoría para un mes específico.
   * @param {string} categoryId 
   * @param {string} monthYear 
   * @param {boolean} [includeDeleted=false]
   * @returns {Promise<object|null>}
   */
  async getByCategoryAndMonth(categoryId, monthYear, includeDeleted = false) {
    if (!categoryId || !monthYear) return null;
    const byMonth = await this.getByMonth(monthYear, includeDeleted);
    return byMonth.find(b => b.category_id === categoryId) || null;
  }

  /**
   * Obtiene un presupuesto por su ID.
   * @param {string} id 
   * @param {boolean} [includeDeleted=false]
   * @returns {Promise<object|null>}
   */
  async getById(id, includeDeleted = false) {
    if (!id) return null;
    const budget = await getById(STORES.BUDGETS, id);
    if (!budget) return null;
    if (!includeDeleted && budget.deleted_at !== null) {
      return null;
    }
    return budget;
  }

  /**
   * Obtiene todos los presupuestos registrados en la base de datos.
   * @param {boolean} [includeDeleted=false]
   * @returns {Promise<object[]>}
   */
  async getAll(includeDeleted = false) {
    const allRecords = await getAll(STORES.BUDGETS);
    return allRecords.filter(b => includeDeleted || (b.deleted_at === null || b.deleted_at === undefined));
  }

  /**
   * Guarda o actualiza un presupuesto en IndexedDB.
   * @param {object} budget 
   * @returns {Promise<object>}
   */
  async save(budget) {
    if (!budget || !budget.id) {
      throw new Error('El presupuesto debe contener un identificador único.');
    }

    const existing = await getById(STORES.BUDGETS, budget.id);
    const now = new Date().toISOString();

    const recordToSave = {
      ...budget,
      version: existing ? (existing.version || 1) + 1 : (budget.version || 1),
      updated_at: now
    };

    await putItem(STORES.BUDGETS, recordToSave);
    return recordToSave;
  }

  /**
   * Eliminación lógica (soft delete) de un presupuesto.
   * @param {string} id 
   * @returns {Promise<object>}
   */
  async softDelete(id) {
    const budget = await this.getById(id);
    if (!budget) {
      throw new Error(`Presupuesto con ID "${id}" no encontrado.`);
    }

    budget.deleted_at = new Date().toISOString();
    return await this.save(budget);
  }
}

export const budgetRepository = new BudgetRepository();
