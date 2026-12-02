/**
 * Mi Espacio 2027 - Servicio de Negocio de Cuentas Financieras
 * Orquesta validaciones, persistencia en IndexedDB y eventos reactivos.
 */

import { accountRepository } from '../../../database/repositories/account.repo.js';
import { 
  createAccount, 
  validateAccount, 
  calculateAvailableBalance,
  calculateNetWorth,
  calculateProjectedNetWorth,
  ACCOUNT_TYPES
} from '../models/account.model.js';
import { eventBus } from '../../../core/events.js';

export class AccountService {
  constructor(repo = accountRepository) {
    this.repo = repo;
  }

  /**
   * Crea y persiste una nueva cuenta financiera.
   * @param {object} input 
   * @returns {Promise<object>} Cuenta creada
   */
  async create(input) {
    const accountEntity = createAccount(input);
    const saved = await this.repo.save(accountEntity);

    eventBus.emit('account:created', saved);
    eventBus.emit('accounts:changed');
    return saved;
  }

  /**
   * Actualiza los datos editables de una cuenta existente.
   * @param {string} id - UUID de la cuenta
   * @param {object} updates - Datos a modificar (name, color, icon, include_in_net, credit_limit_cents)
   * @returns {Promise<object>} Cuenta actualizada
   */
  async update(id, updates) {
    const existing = await this.repo.getById(id);
    if (!existing) {
      throw new Error(`No se encontró la cuenta con ID "${id}".`);
    }

    // Validar nombre si se proporciona
    let name = existing.name;
    if (updates.name !== undefined) {
      if (typeof updates.name !== 'string' || updates.name.trim().length === 0) {
        throw new Error('El nombre de la cuenta no puede estar vacío.');
      }
      name = updates.name.trim();
    }

    // Validar límite de crédito si es tarjeta
    let creditLimitCents = existing.credit_limit_cents || 0;
    if (existing.type === ACCOUNT_TYPES.CREDIT_CARD && updates.credit_limit_cents !== undefined) {
      if (!Number.isInteger(updates.credit_limit_cents) || updates.credit_limit_cents < 0) {
        throw new Error('El límite de crédito debe ser un número entero mayor o igual a 0.');
      }
      creditLimitCents = updates.credit_limit_cents;
    }

    const updatedAccount = {
      ...existing,
      name,
      color: updates.color || existing.color,
      icon: updates.icon || existing.icon,
      include_in_net: updates.include_in_net !== undefined ? Boolean(updates.include_in_net) : existing.include_in_net,
      credit_limit_cents: creditLimitCents
    };

    const saved = await this.repo.save(updatedAccount);
    eventBus.emit('account:updated', saved);
    eventBus.emit('accounts:changed');
    return saved;
  }

  /**
   * Obtiene todas las cuentas activas (o archivadas) con saldo disponible calculado.
   * @param {boolean} [includeArchived=false] 
   * @returns {Promise<object[]>}
   */
  async getAccounts(includeArchived = false) {
    const accounts = await this.repo.getAll(includeArchived);
    return accounts.map(acc => ({
      ...acc,
      available_balance_cents: calculateAvailableBalance(acc)
    }));
  }

  /**
   * Obtiene una cuenta por su ID con saldo disponible calculado.
   * @param {string} id 
   * @returns {Promise<object|null>}
   */
  async getAccountById(id) {
    const acc = await this.repo.getById(id);
    if (!acc) return null;
    return {
      ...acc,
      available_balance_cents: calculateAvailableBalance(acc)
    };
  }

  /**
   * Archiva una cuenta (la oculta de listas activas sin borrar sus datos).
   * @param {string} id 
   * @returns {Promise<object>}
   */
  async archive(id) {
    const archived = await this.repo.archive(id);
    eventBus.emit('account:archived', archived);
    eventBus.emit('accounts:changed');
    return archived;
  }

  /**
   * Restaura una cuenta archivada.
   * @param {string} id 
   * @returns {Promise<object>}
   */
  async unarchive(id) {
    const unarchived = await this.repo.unarchive(id);
    eventBus.emit('account:unarchived', unarchived);
    eventBus.emit('accounts:changed');
    return unarchived;
  }

  /**
   * Elimina lógicamente una cuenta (soft delete).
   * @param {string} id 
   * @returns {Promise<object>}
   */
  async delete(id) {
    const deleted = await this.repo.softDelete(id);
    eventBus.emit('account:deleted', deleted);
    eventBus.emit('accounts:changed');
    return deleted;
  }

  /**
   * Obtiene el resumen financiero consolidado.
   * El patrimonio neto incluye todas las cuentas no eliminadas con include_in_net = true
   * (independientemente de si están activas o archivadas).
   * @returns {Promise<object>}
   */
  async getSummary() {
    // Obtener todas las cuentas no eliminadas lógicamente (incluyendo archivadas para patrimonio neto)
    const allAccounts = await this.repo.getAll(true);

    const totalRealCents = calculateNetWorth(allAccounts);
    const totalProjectedCents = calculateProjectedNetWorth(allAccounts);

    const activeAccounts = allAccounts.filter(acc => acc.is_active);

    // Agrupación por tipo (de cuentas activas)
    const byType = {};
    for (const type of Object.values(ACCOUNT_TYPES)) {
      byType[type] = {
        count: 0,
        total_cents: 0
      };
    }

    for (const acc of activeAccounts) {
      if (byType[acc.type]) {
        byType[acc.type].count++;
        byType[acc.type].total_cents += acc.current_balance_cents;
      }
    }

    return {
      total_real_cents: totalRealCents,
      total_projected_cents: totalProjectedCents,
      accounts_count: activeAccounts.length,
      archived_accounts_count: allAccounts.length - activeAccounts.length,
      by_type: byType
    };
  }
}

export const accountService = new AccountService();
