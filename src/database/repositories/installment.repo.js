/**
 * Mi Espacio 2027 - Repositorio de Cuotas de Deudas (IndexedDB)
 * Capa de acceso a datos para la persistencia de cronogramas y cuotas en STORES.DEBT_INSTALLMENTS.
 */

import { STORES, getById, getAll, getByIndex, putItem, putBatch } from '../db.js';
import { normalizeDateString } from '../../modules/finances/models/debt.model.js';

export class InstallmentRepository {
  /**
   * @param {object} [dbOps] - Operaciones de base de datos (por defecto db.js)
   */
  constructor(dbOps = { getById, getAll, getByIndex, putItem, putBatch }) {
    this.dbOps = dbOps;
  }

  /**
   * Obtiene una cuota individual por su ID único.
   * @param {string} id 
   * @param {boolean} [includeDeleted=false] 
   * @returns {Promise<object|null>}
   */
  async getById(id, includeDeleted = false) {
    if (!id) return null;
    const installment = await this.dbOps.getById(STORES.DEBT_INSTALLMENTS, id);
    if (!installment) return null;
    if (!includeDeleted && installment.deleted_at !== null && installment.deleted_at !== undefined) {
      return null;
    }
    return installment;
  }

  /**
   * Obtiene todas las cuotas de una deuda específica ordenadas correlativamente.
   * @param {string} debtId 
   * @param {boolean} [includeDeleted=false] 
   * @returns {Promise<object[]>} Lista de cuotas ordenadas por installment_number asc
   */
  async getByDebtId(debtId, includeDeleted = false) {
    if (!debtId) return [];
    
    // Si la implementación soporta el índice, intentamos usar getByIndex; si falla o en mock, fallback a getAll
    let records = [];
    try {
      records = await this.dbOps.getByIndex(STORES.DEBT_INSTALLMENTS, 'idx_installments_debt', debtId);
    } catch {
      const all = await this.dbOps.getAll(STORES.DEBT_INSTALLMENTS);
      records = all.filter(item => item.debt_id === debtId);
    }

    return records
      .filter(i => includeDeleted || (i.deleted_at === null || i.deleted_at === undefined))
      .sort((a, b) => a.installment_number - b.installment_number);
  }

  /**
   * Obtiene todas las cuotas del almacén con filtros opcionales.
   * @param {object} [options={}]
   * @param {boolean} [options.includeDeleted=false]
   * @param {string|null} [options.status=null]
   * @returns {Promise<object[]>}
   */
  async getAll({ includeDeleted = false, status = null } = {}) {
    const allRecords = await this.dbOps.getAll(STORES.DEBT_INSTALLMENTS);

    return allRecords
      .filter(i => {
        if (!includeDeleted && i.deleted_at !== null && i.deleted_at !== undefined) {
          return false;
        }
        if (status && i.status !== status) {
          return false;
        }
        return true;
      })
      .sort((a, b) => new Date(a.due_date) - new Date(b.due_date));
  }

  /**
   * Obtiene cuotas pendientes o vencidas a una fecha determinada.
   * @param {Date|string} [asOfDate=new Date()] 
   * @param {boolean} [includeDeleted=false] 
   * @returns {Promise<object[]>}
   */
  async getDuePending(asOfDate = new Date(), includeDeleted = false) {
    const cutoffDateStr = normalizeDateString(asOfDate);
    const all = await this.getAll({ includeDeleted });

    return all.filter(i => {
      const isNotFullyPaid = (i.remaining_amount_cents || 0) > 0 || i.status !== 'paid';
      return isNotFullyPaid && i.due_date <= cutoffDateStr;
    });
  }

  /**
   * Guarda o actualiza una cuota individual.
   * @param {object} installment 
   * @returns {Promise<object>}
   */
  async save(installment) {
    if (!installment || !installment.id) {
      throw new Error('La cuota debe poseer un identificador UUID.');
    }

    const existing = await this.dbOps.getById(STORES.DEBT_INSTALLMENTS, installment.id);
    const now = new Date().toISOString();

    const recordToSave = {
      ...installment,
      version: existing ? (existing.version || 1) + 1 : (installment.version || 1),
      updated_at: now
    };

    await this.dbOps.putItem(STORES.DEBT_INSTALLMENTS, recordToSave);
    return recordToSave;
  }

  /**
   * Guarda un lote de cuotas (por ejemplo, al registrar un cronograma completo).
   * @param {object[]} installments 
   * @returns {Promise<object[]>}
   */
  async saveBatch(installments) {
    if (!Array.isArray(installments) || installments.length === 0) {
      return [];
    }

    const now = new Date().toISOString();
    const recordsToSave = [];

    for (const item of installments) {
      if (!item || !item.id) {
        throw new Error('Cada cuota en el lote debe poseer un identificador UUID.');
      }
      recordsToSave.push({
        ...item,
        version: item.version || 1,
        updated_at: now
      });
    }

    await this.dbOps.putBatch(STORES.DEBT_INSTALLMENTS, recordsToSave);
    return recordsToSave;
  }

  /**
   * Borrado lógico de una cuota individual.
   * @param {string} id 
   * @returns {Promise<object>}
   */
  async softDelete(id) {
    const installment = await this.getById(id, true);
    if (!installment) {
      throw new Error(`Cuota con ID "${id}" no encontrada.`);
    }

    installment.deleted_at = new Date().toISOString();
    return await this.save(installment);
  }

  /**
   * Borrado lógico en cascada de todas las cuotas de una deuda.
   * @param {string} debtId 
   * @returns {Promise<object[]>} Cuotas actualizadas con marca de borrado
   */
  async softDeleteByDebtId(debtId) {
    const installments = await this.getByDebtId(debtId, true);
    const now = new Date().toISOString();
    const updated = [];

    for (const item of installments) {
      item.deleted_at = now;
      updated.push(await this.save(item));
    }

    return updated;
  }

  /**
   * Restaura todas las cuotas de una deuda eliminada lógicamente.
   * @param {string} debtId 
   * @returns {Promise<object[]>} Cuotas restauradas
   */
  async restoreByDebtId(debtId) {
    const installments = await this.getByDebtId(debtId, true);
    const updated = [];

    for (const item of installments) {
      item.deleted_at = null;
      updated.push(await this.save(item));
    }

    return updated;
  }
}

export const installmentRepository = new InstallmentRepository();
