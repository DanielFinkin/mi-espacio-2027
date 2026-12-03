/**
 * Mi Espacio 2027 - Repositorio de Cuentas Financieras (IndexedDB)
 * Capa de acceso a datos para la persistencia local de cuentas.
 */

import { STORES, getById, getAll, putItem, deleteItem, executeTransaction } from '../db.js';

export class AccountRepository {
  /**
   * Obtiene todas las cuentas no eliminadas de la base de datos local.
   * @param {boolean} [includeArchived=false] - Si incluye cuentas con is_active = false
   * @returns {Promise<object[]>} Lista de cuentas ordenadas por fecha de creación
   */
  async getAll(includeArchived = false) {
    const allRecords = await getAll(STORES.ACCOUNTS);

    return allRecords
      .filter(acc => {
        // Excluir registros eliminados lógicamente (soft delete)
        if (acc.deleted_at !== null && acc.deleted_at !== undefined) {
          return false;
        }
        if (!includeArchived && !acc.is_active) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        // Orden cronológico de creación
        return new Date(a.created_at) - new Date(b.created_at);
      });
  }

  /**
   * Obtiene una cuenta por su identificador único (UUID).
   * @param {string} id 
   * @returns {Promise<object|null>}
   */
  async getById(id) {
    if (!id) return null;
    const account = await getById(STORES.ACCOUNTS, id);
    if (!account || account.deleted_at !== null) {
      return null;
    }
    return account;
  }

  /**
   * Guarda o actualiza una cuenta en IndexedDB.
   * Si la cuenta ya existía, incrementa el número de versión y actualiza updated_at.
   * @param {object} account 
   * @returns {Promise<object>} Cuenta guardada
   */
  async save(account) {
    if (!account || !account.id) {
      throw new Error('La cuenta debe poseer un identificador UUID.');
    }

    const existing = await getById(STORES.ACCOUNTS, account.id);
    const prevMs = existing?.updated_at ? Date.parse(existing.updated_at) : 0;
    const now = new Date(Number.isFinite(prevMs) && prevMs >= Date.now() ? prevMs + 1 : Date.now()).toISOString();

    const recordToSave = {
      ...account,
      version: existing ? (existing.version || 1) + 1 : (account.version || 1),
      updated_at: now
    };

    await putItem(STORES.ACCOUNTS, recordToSave);
    return recordToSave;
  }

  /**
   * Archiva una cuenta (cambia is_active a false sin eliminar datos).
   * @param {string} id 
   * @returns {Promise<object>} Cuenta actualizada
   */
  async archive(id) {
    const account = await this.getById(id);
    if (!account) {
      throw new Error(`Cuenta con ID "${id}" no encontrada.`);
    }

    account.is_active = false;
    return await this.save(account);
  }

  /**
   * Desarchiva una cuenta (cambia is_active a true).
   * @param {string} id 
   * @returns {Promise<object>} Cuenta actualizada
   */
  async unarchive(id) {
    // Buscar incluso si está archivada
    const account = await getById(STORES.ACCOUNTS, id);
    if (!account || account.deleted_at !== null) {
      throw new Error(`Cuenta con ID "${id}" no encontrada.`);
    }

    account.is_active = true;
    return await this.save(account);
  }

  /**
   * Realiza un borrado lógico (soft delete) registrando deleted_at.
   * @param {string} id 
   * @returns {Promise<object>} Cuenta marcada como eliminada
   */
  async softDelete(id) {
    const account = await getById(STORES.ACCOUNTS, id);
    if (!account) {
      throw new Error(`Cuenta con ID "${id}" no encontrada.`);
    }

    account.deleted_at = new Date().toISOString();
    account.is_active = false;
    return await this.save(account);
  }

  /**
   * Actualiza atómicamente los saldos de una cuenta (usado en transacciones contables).
   * @param {string} id 
   * @param {number} currentBalanceCents 
   * @param {number} projectedBalanceCents 
   * @returns {Promise<object>}
   */
  async updateBalances(id, currentBalanceCents, projectedBalanceCents) {
    if (!Number.isInteger(currentBalanceCents) || !Number.isInteger(projectedBalanceCents)) {
      throw new TypeError('Los saldos a actualizar deben ser números enteros en céntimos.');
    }

    const account = await this.getById(id);
    if (!account) {
      throw new Error(`Cuenta con ID "${id}" no encontrada.`);
    }

    account.current_balance_cents = currentBalanceCents;
    account.projected_balance_cents = projectedBalanceCents;
    return await this.save(account);
  }
}

export const accountRepository = new AccountRepository();
