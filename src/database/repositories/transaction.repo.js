/**
 * Mi Espacio 2027 - Repositorio de Movimientos Financieros (IndexedDB)
 * Métodos de lectura y consulta de transacciones con filtrado por fecha, cuenta, tipo y estado.
 */

import { STORES, getById, getAll } from '../db.js';

export class TransactionRepository {
  /**
   * Obtiene transacciones según criterios de filtrado.
   * @param {object} [filters={}]
   * @returns {Promise<object[]>} Lista de transacciones ordenadas cronológicamente (más recientes primero)
   */
  async getAll(filters = {}) {
    const {
      accountId = null,
      categoryId = null,
      status = null,
      type = null,
      startDate = null,
      endDate = null,
      includeDeleted = false
    } = filters;

    const allRecords = await getAll(STORES.TRANSACTIONS);

    return allRecords
      .filter(tx => {
        // Exclusión de eliminados / anulados si no se solicitan
        if (!includeDeleted && tx.deleted_at !== null && tx.deleted_at !== undefined) {
          return false;
        }

        // Filtro por cuenta (origen o destino en transferencias)
        if (accountId) {
          const matchOrigin = tx.account_id === accountId;
          const matchDest = tx.destination_account_id === accountId;
          if (!matchOrigin && !matchDest) return false;
        }

        // Filtro por categoría
        if (categoryId && tx.category_id !== categoryId) {
          return false;
        }

        // Filtro por estado (cleared / projected)
        if (status && tx.status !== status) {
          return false;
        }

        // Filtro por tipo (income / expense / transfer)
        if (type && tx.type !== type) {
          return false;
        }

        // Filtro por rango de fechas de operación
        if (startDate && tx.operation_date < startDate) {
          return false;
        }
        if (endDate && tx.operation_date > endDate) {
          return false;
        }

        return true;
      })
      .sort((a, b) => {
        // Orden descendente por fecha de operación, y luego por fecha de creación
        if (a.operation_date !== b.operation_date) {
          return b.operation_date.localeCompare(a.operation_date);
        }
        return new Date(b.created_at) - new Date(a.created_at);
      });
  }

  /**
   * Obtiene una transacción por su identificador único.
   * @param {string} id 
   * @param {boolean} [includeDeleted=false]
   * @returns {Promise<object|null>}
   */
  async getById(id, includeDeleted = false) {
    if (!id) return null;
    const tx = await getById(STORES.TRANSACTIONS, id);
    if (!tx) return null;
    if (!includeDeleted && tx.deleted_at !== null) {
      return null;
    }
    return tx;
  }

  /**
   * Obtiene los movimientos más recientes (no anulados) para el Dashboard.
   * @param {number} [limit=10]
   * @returns {Promise<object[]>}
   */
  async getRecent(limit = 10) {
    const list = await this.getAll({ includeDeleted: false });
    return list.slice(0, limit);
  }
}

export const transactionRepository = new TransactionRepository();
