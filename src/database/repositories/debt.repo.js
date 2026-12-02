/**
 * Mi Espacio 2027 - Repositorio de Deudas y Préstamos (IndexedDB)
 * Capa de acceso a datos y persistencia local para la entidad Debt en STORES.DEBTS.
 */

import { STORES, getById, getAll, getByIndex, putItem } from '../db.js';

export class DebtRepository {
  /**
   * @param {object} [dbOps] - Operaciones de acceso a la base de datos (por defecto db.js)
   */
  constructor(dbOps = { getById, getAll, getByIndex, putItem }) {
    this.dbOps = dbOps;
  }

  /**
   * Obtiene una deuda por su identificador único (UUID).
   * @param {string} id - Identificador de la deuda
   * @param {boolean} [includeDeleted=false] - Si incluye deudas con borrado lógico
   * @returns {Promise<object|null>}
   */
  async getById(id, includeDeleted = false) {
    if (!id) return null;
    const debt = await this.dbOps.getById(STORES.DEBTS, id);
    if (!debt) return null;
    if (!includeDeleted && debt.deleted_at !== null && debt.deleted_at !== undefined) {
      return null;
    }
    return debt;
  }

  /**
   * Obtiene todas las deudas registradas con soporte de filtros opcionales.
   * @param {object} [options={}]
   * @param {boolean} [options.includeDeleted=false]
   * @param {string|null} [options.type=null] - 'payable' o 'receivable'
   * @param {string|null} [options.status=null] - 'pending', 'partially_paid', 'paid', 'overdue'
   * @returns {Promise<object[]>} Lista de deudas ordenadas cronológicamente
   */
  async getAll({ includeDeleted = false, type = null, status = null } = {}) {
    const allRecords = await this.dbOps.getAll(STORES.DEBTS);

    return allRecords
      .filter(d => {
        if (!includeDeleted && d.deleted_at !== null && d.deleted_at !== undefined) {
          return false;
        }
        if (type && d.type !== type) {
          return false;
        }
        if (status && d.status !== status) {
          return false;
        }
        return true;
      })
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  }

  /**
   * Obtiene deudas filtradas por tipo ('payable' o 'receivable').
   * @param {string} type 
   * @param {boolean} [includeDeleted=false] 
   * @returns {Promise<object[]>}
   */
  async getByType(type, includeDeleted = false) {
    if (!type) return [];
    return await this.getAll({ includeDeleted, type });
  }

  /**
   * Obtiene deudas filtradas por estado ('pending', 'partially_paid', 'paid', 'overdue').
   * @param {string} status 
   * @param {boolean} [includeDeleted=false] 
   * @returns {Promise<object[]>}
   */
  async getByStatus(status, includeDeleted = false) {
    if (!status) return [];
    return await this.getAll({ includeDeleted, status });
  }

  /**
   * Guarda o actualiza una deuda en IndexedDB.
   * Maneja el incremento de versión y la marca de tiempo updated_at.
   * @param {object} debt 
   * @returns {Promise<object>} Deuda persistida
   */
  async save(debt) {
    if (!debt || !debt.id) {
      throw new Error('La deuda debe poseer un identificador UUID.');
    }

    const existing = await this.dbOps.getById(STORES.DEBTS, debt.id);
    const now = new Date().toISOString();

    const recordToSave = {
      ...debt,
      version: existing ? (existing.version || 1) + 1 : (debt.version || 1),
      updated_at: now
    };

    await this.dbOps.putItem(STORES.DEBTS, recordToSave);
    return recordToSave;
  }

  /**
   * Realiza un borrado lógico (soft delete) asignando deleted_at.
   * @param {string} id 
   * @returns {Promise<object>} Deuda actualizada con marca de borrado
   */
  async softDelete(id) {
    const debt = await this.getById(id, true);
    if (!debt) {
      throw new Error(`Deuda con ID "${id}" no encontrada.`);
    }

    debt.deleted_at = new Date().toISOString();
    return await this.save(debt);
  }

  /**
   * Restaura una deuda eliminada lógicamente (reestablece deleted_at a null).
   * @param {string} id 
   * @returns {Promise<object>} Deuda restaurada
   */
  async restore(id) {
    const debt = await this.getById(id, true);
    if (!debt) {
      throw new Error(`Deuda con ID "${id}" no encontrada.`);
    }

    debt.deleted_at = null;
    return await this.save(debt);
  }
}

export const debtRepository = new DebtRepository();
