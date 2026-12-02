/**
 * Mi Espacio 2027 - Servicio de Negocio de Presupuestos Mensuales (Fase 1.3)
 * Orquesta la creación, edición, eliminación lógica, cálculo de consumo por categoría,
 * alertas al 70%, 90% y 100%, y resúmenes para el Dashboard.
 */

import { budgetRepository } from '../../../database/repositories/budget.repo.js';
import { transactionRepository } from '../../../database/repositories/transaction.repo.js';
import { categoryService } from './category.service.js';
import { 
  validateBudget, 
  createBudgetEntity, 
  calculateBudgetStatus, 
  BUDGET_ALERT_LEVELS 
} from '../models/budget.model.js';
import { CATEGORY_TYPES } from '../models/category.model.js';
import { TRANSACTION_TYPES, TRANSACTION_STATUS } from '../models/transaction.model.js';
import { putItem, STORES } from '../../../database/db.js';
import { eventBus } from '../../../core/events.js';

export class BudgetService {
  constructor(repo = budgetRepository, txRepo = transactionRepository, catService = categoryService) {
    this.repo = repo;
    this.txRepo = txRepo;
    this.catService = catService;
  }

  /**
   * Obtiene todos los presupuestos de un mes determinado (YYYY-MM).
   * @param {string} monthYear 
   * @param {boolean} [includeDeleted=false] 
   * @returns {Promise<object[]>}
   */
  async getBudgetsByMonth(monthYear, includeDeleted = false) {
    return await this.repo.getByMonth(monthYear, includeDeleted);
  }

  /**
   * Obtiene un presupuesto por su ID.
   * @param {string} id 
   * @param {boolean} [includeDeleted=false] 
   * @returns {Promise<object|null>}
   */
  async getBudgetById(id, includeDeleted = false) {
    return await this.repo.getById(id, includeDeleted);
  }

  /**
   * Crea un nuevo presupuesto mensual para una categoría de gasto.
   * @param {object} input 
   * @returns {Promise<object>} Presupuesto registrado
   */
  async createBudget(input) {
    const validated = validateBudget(input);

    // 1. Validar que la categoría exista, sea de GASTO y esté activa
    const category = await this.catService.getCategory(validated.category_id);
    if (!category || category.deleted_at !== null) {
      throw new Error(`La categoría especificada con ID "${validated.category_id}" no existe.`);
    }
    if (category.type !== CATEGORY_TYPES.EXPENSE) {
      throw new Error(`Solo se pueden crear presupuestos para categorías de gasto. La categoría "${category.name}" es de tipo "${category.type}".`);
    }
    if (!category.is_active) {
      throw new Error(`No se puede crear un presupuesto para la categoría archivada "${category.name}".`);
    }

    // 2. Validar que no exista ya un presupuesto activo para esta categoría en este mes
    const existing = await this.repo.getByCategoryAndMonth(validated.category_id, validated.month_year, false);
    if (existing) {
      throw new Error(`Ya existe un presupuesto para la categoría "${category.name}" en el mes ${validated.month_year}.`);
    }

    // 3. Crear y persistir entidad
    const entity = createBudgetEntity(input);
    const saved = await this.repo.save(entity);

    // 4. Registrar mutación en outbox para sincronización futura
    await this._recordOutbox(saved.id, 'create', saved);

    eventBus.emit('budget:created', saved);
    eventBus.emit('budgets:changed');
    return saved;
  }

  /**
   * Actualiza un presupuesto existente (límite y notas).
   * @param {string} id 
   * @param {object} updates 
   * @returns {Promise<object>} Presupuesto actualizado
   */
  async updateBudget(id, updates) {
    const existing = await this.repo.getById(id, false);
    if (!existing) {
      throw new Error(`Presupuesto con ID "${id}" no encontrado.`);
    }

    const merged = { ...existing, ...updates };
    const validated = validateBudget(merged);

    const toSave = {
      ...existing,
      ...validated
    };

    const saved = await this.repo.save(toSave);

    await this._recordOutbox(saved.id, 'update', saved);

    eventBus.emit('budget:updated', saved);
    eventBus.emit('budgets:changed');
    return saved;
  }

  /**
   * Eliminación lógica (soft delete) de un presupuesto.
   * @param {string} id 
   * @returns {Promise<object>}
   */
  async deleteBudget(id) {
    const deleted = await this.repo.softDelete(id);

    await this._recordOutbox(deleted.id, 'delete', { id: deleted.id, deleted_at: deleted.deleted_at });

    eventBus.emit('budget:deleted', deleted);
    eventBus.emit('budgets:changed');
    return deleted;
  }

  /**
   * Registra una mutación en outbox de manera segura si IndexedDB está disponible.
   * @private
   */
  async _recordOutbox(entityId, action, payload) {
    if (typeof indexedDB === 'undefined') {
      return;
    }
    try {
      const outboxId = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `outbox-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

      await putItem(STORES.OUTBOX_MUTATIONS, {
        id: outboxId,
        entity: 'budgets',
        entity_id: entityId,
        action,
        client_timestamp: new Date().toISOString(),
        payload: { ...payload }
      });
    } catch (err) {
      console.warn('Error registrando mutación en outbox:', err);
    }
  }

  /**
   * Obtiene la vista analítica consolidada de presupuestos para un mes específico.
   * Incluye gastos liquidados, proyectados, dinero disponible y alertas visuales.
   * 
   * @param {string} monthYear - Formato YYYY-MM (ej. "2026-11")
   * @returns {Promise<object>}
   */
  async getMonthlyBudgetOverview(monthYear) {
    if (!monthYear || !/^\d{4}-(0[1-9]|1[0-2])$/.test(monthYear)) {
      throw new Error(`Mes inválido para consulta de presupuestos: "${monthYear}".`);
    }

    // 1. Obtener presupuestos del mes y categorías (incluyendo archivadas para trazabilidad)
    const [budgets, categories, allTransactions] = await Promise.all([
      this.repo.getByMonth(monthYear, false),
      this.catService.getCategories(true),
      this.txRepo.getAll({ includeDeleted: false })
    ]);

    const categoriesMap = new Map(categories.map(c => [c.id, c]));

    // 2. Filtrar transacciones estrictamente correspondientes a este mes y de tipo GASTO
    // Nota: Las transferencias tienen type='transfer' y category_id=null, por lo que quedan excluidas por diseño.
    // El campo oficial `tx.is_budgetable` es la única fuente de verdad presupuestal (metadata nunca lo contradice).
    // Movimientos anteriores sin este campo (`undefined`) se consideran presupuestables por retrocompatibilidad.
    const monthExpenses = allTransactions.filter(tx => {
      if (tx.type !== TRANSACTION_TYPES.EXPENSE) return false;
      if (!tx.operation_date || !tx.operation_date.startsWith(monthYear)) return false;
      if (tx.is_budgetable === false) return false;
      return true;
    });

    // 3. Mapear gastos agrupados por categoría (separando liquidados de proyectados)
    const categorySpendingMap = new Map();
    for (const tx of monthExpenses) {
      if (!tx.category_id) continue;
      if (!categorySpendingMap.has(tx.category_id)) {
        categorySpendingMap.set(tx.category_id, {
          cleared_spent_cents: 0,
          projected_spent_cents: 0
        });
      }

      const entry = categorySpendingMap.get(tx.category_id);
      if (tx.status === TRANSACTION_STATUS.CLEARED) {
        entry.cleared_spent_cents += tx.amount_cents;
      } else if (tx.status === TRANSACTION_STATUS.PROJECTED) {
        entry.projected_spent_cents += tx.amount_cents;
      }
    }

    // 4. Calcular métricas por cada presupuesto
    let totalBudgetedCents = 0;
    let totalClearedSpentCents = 0;
    let totalProjectedSpentCents = 0;

    const items = [];
    const warningList = [];
    const criticalList = [];
    const exceededList = [];

    for (const budget of budgets) {
      const spending = categorySpendingMap.get(budget.category_id) || {
        cleared_spent_cents: 0,
        projected_spent_cents: 0
      };

      const status = calculateBudgetStatus(budget, spending.cleared_spent_cents, spending.projected_spent_cents);
      const category = categoriesMap.get(budget.category_id) || {
        name: 'Categoría eliminada',
        icon: '🏷️',
        color: '#64748B',
        is_active: false
      };

      const item = {
        budget,
        category,
        ...status
      };

      items.push(item);

      totalBudgetedCents += status.limit_cents;
      totalClearedSpentCents += status.cleared_spent_cents;
      totalProjectedSpentCents += status.projected_spent_cents;

      if (status.alert_level === BUDGET_ALERT_LEVELS.WARNING) {
        warningList.push(item);
      } else if (status.alert_level === BUDGET_ALERT_LEVELS.CRITICAL) {
        criticalList.push(item);
      } else if (status.alert_level === BUDGET_ALERT_LEVELS.EXCEEDED) {
        exceededList.push(item);
      }
    }

    const totalSpentCents = totalClearedSpentCents + totalProjectedSpentCents;
    const totalAvailableCents = totalBudgetedCents - totalSpentCents;
    const overallPercentage = totalBudgetedCents > 0
      ? Math.round(((totalSpentCents / totalBudgetedCents) * 100) * 10) / 10
      : 0;

    return {
      month_year: monthYear,
      total_budgets_count: budgets.length,
      total_budgeted_cents: totalBudgetedCents,
      total_cleared_spent_cents: totalClearedSpentCents,
      total_projected_spent_cents: totalProjectedSpentCents,
      total_spent_cents: totalSpentCents,
      total_available_cents: totalAvailableCents,
      overall_percentage: overallPercentage,
      items: items.sort((a, b) => b.percentage_total - a.percentage_total), // Los más consumidos primero
      categories_in_warning: warningList,
      categories_in_critical: criticalList,
      categories_exceeded: exceededList,
      has_alerts: (warningList.length + criticalList.length + exceededList.length) > 0
    };
  }

  /**
   * Obtiene exclusivamente los presupuestos en alerta (>= 70%) para el Dashboard.
   * @param {string} monthYear 
   * @returns {Promise<object[]>}
   */
  async getAlertBudgets(monthYear) {
    const overview = await this.getMonthlyBudgetOverview(monthYear);
    return [
      ...overview.categories_exceeded,
      ...overview.categories_in_critical,
      ...overview.categories_in_warning
    ];
  }
}

export const budgetService = new BudgetService();
