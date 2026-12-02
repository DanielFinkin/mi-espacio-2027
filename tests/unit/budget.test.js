/**
 * Mi Espacio 2027 - Pruebas Unitarias del Módulo de Presupuestos Mensuales (Fase 1.3)
 * Cobertura exhaustiva de validaciones monetarias en céntimos enteros, separación de gastos
 * liquidados vs proyectados, umbrales de alerta (70%, 90%, 100%), prevención de duplicados,
 * exclusión de transferencias y persistencia lógica.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUDGET_ALERT_LEVELS,
  validateBudget,
  createBudgetEntity,
  calculateBudgetStatus
} from '../../src/modules/finances/models/budget.model.js';
import { BudgetService } from '../../src/modules/finances/services/budget.service.js';
import { CATEGORY_TYPES } from '../../src/modules/finances/models/category.model.js';
import { TRANSACTION_TYPES, TRANSACTION_STATUS } from '../../src/modules/finances/models/transaction.model.js';
import { MAX_CENTS } from '../../src/core/money.js';

describe('Modelo de Presupuestos (budget.model.js)', () => {
  it('1. valida y normaliza un presupuesto mensual correcto en céntimos enteros', () => {
    const input = {
      category_id: 'cat-alimentos-1',
      month_year: '2026-11',
      limit_cents: 80000, // S/ 800.00
      notes: 'Límite mensual para compras'
    };

    const validated = validateBudget(input);
    assert.equal(validated.category_id, 'cat-alimentos-1');
    assert.equal(validated.month_year, '2026-11');
    assert.equal(validated.limit_cents, 80000);
    assert.equal(validated.notes, 'Límite mensual para compras');
  });

  it('2. rechaza category_id ausente, vacía o no string', () => {
    assert.throws(() => validateBudget({ month_year: '2026-11', limit_cents: 10000 }), /La categoría del presupuesto es obligatoria/);
    assert.throws(() => validateBudget({ category_id: '   ', month_year: '2026-11', limit_cents: 10000 }), /La categoría del presupuesto es obligatoria/);
    assert.throws(() => validateBudget({ category_id: null, month_year: '2026-11', limit_cents: 10000 }), /La categoría del presupuesto es obligatoria/);
  });

  it('3. rechaza formato inválido de month_year (debe ser estrictamente YYYY-MM)', () => {
    assert.throws(() => validateBudget({ category_id: 'cat-1', month_year: '2026-13', limit_cents: 50000 }), /Formato de mes y año inválido/);
    assert.throws(() => validateBudget({ category_id: 'cat-1', month_year: '2026/11', limit_cents: 50000 }), /Formato de mes y año inválido/);
    assert.throws(() => validateBudget({ category_id: 'cat-1', month_year: 'Noviembre 2026', limit_cents: 50000 }), /Formato de mes y año inválido/);
    assert.throws(() => validateBudget({ category_id: 'cat-1', month_year: '26-11', limit_cents: 50000 }), /Formato de mes y año inválido/);
    assert.throws(() => validateBudget({ category_id: 'cat-1', month_year: '', limit_cents: 50000 }), /El mes y año del presupuesto es obligatorio/);
  });

  it('4. rechaza límites monetarios decimales (coma flotante), no enteros, cero o negativos', () => {
    // Decimales en coma flotante
    assert.throws(() => validateBudget({ category_id: 'cat-1', month_year: '2026-11', limit_cents: 150.50 }), /número entero en céntimos/);
    // Strings
    assert.throws(() => validateBudget({ category_id: 'cat-1', month_year: '2026-11', limit_cents: '15000' }), /número entero en céntimos/);
    // Cero
    assert.throws(() => validateBudget({ category_id: 'cat-1', month_year: '2026-11', limit_cents: 0 }), /mayor a cero céntimos/);
    // Negativo
    assert.throws(() => validateBudget({ category_id: 'cat-1', month_year: '2026-11', limit_cents: -5000 }), /mayor a cero céntimos/);
    // Mayor a MAX_CENTS
    assert.throws(() => validateBudget({ category_id: 'cat-1', month_year: '2026-11', limit_cents: MAX_CENTS + 1 }), /excede el máximo permitido/);
  });

  it('5. crea entidad completa con ID, versión 1, timestamps y deleted_at null', () => {
    const entity = createBudgetEntity({
      category_id: 'cat-servicios-1',
      month_year: '2026-11',
      limit_cents: 35000
    });

    assert.ok(entity.id);
    assert.equal(entity.version, 1);
    assert.equal(entity.deleted_at, null);
    assert.ok(entity.created_at);
    assert.ok(entity.updated_at);
    assert.equal(entity.limit_cents, 35000);
  });
});

describe('Motor de Cálculo y Alertas de Presupuestos (calculateBudgetStatus)', () => {
  const sampleBudget = {
    id: 'bgt-1',
    category_id: 'cat-1',
    month_year: '2026-11',
    limit_cents: 100000 // S/ 1,000.00
  };

  it('6. calcula correctamente presupuesto sin gastos (0% consumido, alerta NORMAL)', () => {
    const status = calculateBudgetStatus(sampleBudget, 0, 0);

    assert.equal(status.limit_cents, 100000);
    assert.equal(status.cleared_spent_cents, 0);
    assert.equal(status.projected_spent_cents, 0);
    assert.equal(status.total_spent_cents, 0);
    assert.equal(status.available_cents, 100000);
    assert.equal(status.cleared_available_cents, 100000);
    assert.equal(status.percentage_cleared, 0);
    assert.equal(status.percentage_total, 0);
    assert.equal(status.alert_level, BUDGET_ALERT_LEVELS.NORMAL);
    assert.equal(status.is_exceeded, false);
  });

  it('7. mantiene estrictamente separados los importes liquidados de los proyectados', () => {
    // S/ 300.00 liquidado (30,000 céntimos) y S/ 200.00 proyectado (20,000 céntimos)
    const status = calculateBudgetStatus(sampleBudget, 30000, 20000);

    assert.equal(status.cleared_spent_cents, 30000);
    assert.equal(status.projected_spent_cents, 20000);
    assert.equal(status.total_spent_cents, 50000); // 50%
    assert.equal(status.available_cents, 50000); // S/ 500.00 disponible restante
    assert.equal(status.cleared_available_cents, 70000); // S/ 700.00 considerando solo liquidado
    assert.equal(status.percentage_cleared, 30.0);
    assert.equal(status.percentage_total, 50.0);
    assert.equal(status.alert_level, BUDGET_ALERT_LEVELS.NORMAL);
  });

  it('8. activa alerta WARNING exactamente al alcanzar el 70% del límite', () => {
    // 70,000 céntimos de 100,000 = 70.0%
    const status70 = calculateBudgetStatus(sampleBudget, 70000, 0);
    assert.equal(status70.percentage_total, 70.0);
    assert.equal(status70.alert_level, BUDGET_ALERT_LEVELS.WARNING);

    // 89,990 céntimos de 100,000 = 90.0% redondeado a 1 decimal
    const status85 = calculateBudgetStatus(sampleBudget, 50000, 35000); // 85%
    assert.equal(status85.percentage_total, 85.0);
    assert.equal(status85.alert_level, BUDGET_ALERT_LEVELS.WARNING);
  });

  it('9. activa alerta CRITICAL al alcanzar el 90% del límite', () => {
    // 90,000 céntimos de 100,000 = 90.0%
    const status90 = calculateBudgetStatus(sampleBudget, 60000, 30000);
    assert.equal(status90.percentage_total, 90.0);
    assert.equal(status90.alert_level, BUDGET_ALERT_LEVELS.CRITICAL);

    // 98%
    const status98 = calculateBudgetStatus(sampleBudget, 98000, 0);
    assert.equal(status98.percentage_total, 98.0);
    assert.equal(status98.alert_level, BUDGET_ALERT_LEVELS.CRITICAL);
  });

  it('10. activa alerta EXCEEDED al alcanzar o superar el 100% y genera saldo disponible negativo', () => {
    // Exactamente 100%
    const status100 = calculateBudgetStatus(sampleBudget, 100000, 0);
    assert.equal(status100.percentage_total, 100.0);
    assert.equal(status100.alert_level, BUDGET_ALERT_LEVELS.EXCEEDED);
    assert.equal(status100.available_cents, 0);
    assert.equal(status100.is_exceeded, false); // total_spent > limit_cents es false si son iguales

    // Superado al 115% (S/ 1,150.00 gastado, excede por S/ 150.00)
    const status115 = calculateBudgetStatus(sampleBudget, 80000, 35000);
    assert.equal(status115.percentage_total, 115.0);
    assert.equal(status115.alert_level, BUDGET_ALERT_LEVELS.EXCEEDED);
    assert.equal(status115.available_cents, -15000); // Saldo disponible negativo exacto
    assert.equal(status115.is_exceeded, true);
  });
});

describe('Servicio de Negocio de Presupuestos (BudgetService)', () => {
  function createMockEnvironment() {
    const budgets = new Map();
    const categories = new Map([
      ['cat-food', { id: 'cat-food', name: 'Alimentos', type: CATEGORY_TYPES.EXPENSE, is_active: true, deleted_at: null }],
      ['cat-salary', { id: 'cat-salary', name: 'Salario', type: CATEGORY_TYPES.INCOME, is_active: true, deleted_at: null }],
      ['cat-archived', { id: 'cat-archived', name: 'Antigua', type: CATEGORY_TYPES.EXPENSE, is_active: false, deleted_at: null }]
    ]);
    const transactions = [];

    const mockBudgetRepo = {
      async getByMonth(monthYear, includeDeleted = false) {
        return Array.from(budgets.values()).filter(b => {
          if (!includeDeleted && b.deleted_at) return false;
          return b.month_year === monthYear;
        });
      },
      async getByCategoryAndMonth(categoryId, monthYear, includeDeleted = false) {
        return Array.from(budgets.values()).find(b => {
          if (!includeDeleted && b.deleted_at) return false;
          return b.category_id === categoryId && b.month_year === monthYear;
        }) || null;
      },
      async getById(id, includeDeleted = false) {
        const item = budgets.get(id);
        if (!item || (!includeDeleted && item.deleted_at)) return null;
        return { ...item };
      },
      async save(budget) {
        const record = { ...budget };
        budgets.set(record.id, record);
        return record;
      },
      async softDelete(id) {
        const item = budgets.get(id);
        if (!item) throw new Error('Not found');
        item.deleted_at = new Date().toISOString();
        budgets.set(id, item);
        return item;
      }
    };

    const mockTxRepo = {
      async getAll({ includeDeleted = false } = {}) {
        return transactions.filter(tx => includeDeleted || !tx.deleted_at);
      }
    };

    const mockCatService = {
      async getCategory(id) {
        return categories.get(id) || null;
      },
      async getCategories(includeArchived = false) {
        return Array.from(categories.values()).filter(c => includeArchived || c.is_active);
      }
    };

    const service = new BudgetService(mockBudgetRepo, mockTxRepo, mockCatService);

    return { service, budgets, categories, transactions };
  }

  it('11. permite crear un presupuesto para una categoría activa de gasto', async () => {
    const { service } = createMockEnvironment();

    const created = await service.createBudget({
      category_id: 'cat-food',
      month_year: '2026-11',
      limit_cents: 60000,
      notes: 'Presupuesto mensual de comida'
    });

    assert.ok(created.id);
    assert.equal(created.category_id, 'cat-food');
    assert.equal(created.limit_cents, 60000);
    assert.equal(created.month_year, '2026-11');
  });

  it('12. rechaza asociar presupuesto a una categoría de tipo INGRESO', async () => {
    const { service } = createMockEnvironment();

    await assert.rejects(
      async () => {
        await service.createBudget({
          category_id: 'cat-salary', // Es tipo INCOME
          month_year: '2026-11',
          limit_cents: 500000
        });
      },
      /Solo se pueden crear presupuestos para categorías de gasto/
    );
  });

  it('13. rechaza asociar presupuesto a una categoría archivada o inexistente', async () => {
    const { service } = createMockEnvironment();

    // Inexistente
    await assert.rejects(
      async () => {
        await service.createBudget({
          category_id: 'cat-inexistente',
          month_year: '2026-11',
          limit_cents: 10000
        });
      },
      /no existe/
    );

    // Archivada
    await assert.rejects(
      async () => {
        await service.createBudget({
          category_id: 'cat-archived',
          month_year: '2026-11',
          limit_cents: 10000
        });
      },
      /No se puede crear un presupuesto para la categoría archivada/
    );
  });

  it('14. impide crear dos presupuestos para la misma categoría en el mismo mes (evita duplicados)', async () => {
    const { service } = createMockEnvironment();

    await service.createBudget({
      category_id: 'cat-food',
      month_year: '2026-11',
      limit_cents: 60000
    });

    // Intento de duplicado
    await assert.rejects(
      async () => {
        await service.createBudget({
          category_id: 'cat-food',
          month_year: '2026-11',
          limit_cents: 70000
        });
      },
      /Ya existe un presupuesto para la categoría/
    );
  });

  it('15. permite crear presupuestos para la misma categoría en meses diferentes (historial)', async () => {
    const { service } = createMockEnvironment();

    const b1 = await service.createBudget({
      category_id: 'cat-food',
      month_year: '2026-10',
      limit_cents: 50000
    });

    const b2 = await service.createBudget({
      category_id: 'cat-food',
      month_year: '2026-11',
      limit_cents: 60000
    });

    assert.ok(b1.id);
    assert.ok(b2.id);
    assert.notEqual(b1.id, b2.id);
  });

  it('16. permite editar el límite y notas de un presupuesto existente', async () => {
    const { service } = createMockEnvironment();

    const created = await service.createBudget({
      category_id: 'cat-food',
      month_year: '2026-11',
      limit_cents: 50000
    });

    const updated = await service.updateBudget(created.id, {
      limit_cents: 75000,
      notes: 'Límite incrementado'
    });

    assert.equal(updated.limit_cents, 75000);
    assert.equal(updated.notes, 'Límite incrementado');
  });

  it('17. realiza eliminación lógica (soft delete) y excluye el presupuesto de consultas activas', async () => {
    const { service } = createMockEnvironment();

    const created = await service.createBudget({
      category_id: 'cat-food',
      month_year: '2026-11',
      limit_cents: 50000
    });

    await service.deleteBudget(created.id);

    const activeList = await service.getBudgetsByMonth('2026-11');
    assert.equal(activeList.length, 0);

    const foundActive = await service.getBudgetById(created.id, false);
    assert.equal(foundActive, null);

    const foundDeleted = await service.getBudgetById(created.id, true);
    assert.ok(foundDeleted);
    assert.ok(foundDeleted.deleted_at);
  });

  it('18. calcula getMonthlyBudgetOverview separando liquidados de proyectados y excluyendo transferencias y otros meses', async () => {
    const { service, transactions } = createMockEnvironment();

    // Crear presupuesto de Alimentos: S/ 1,000.00 (100,000 céntimos)
    await service.createBudget({
      category_id: 'cat-food',
      month_year: '2026-11',
      limit_cents: 100000
    });

    // Movimiento 1: Gasto liquidado en Noviembre 2026 (S/ 400.00 = 40,000 céntimos)
    transactions.push({
      id: 'tx-1',
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 40000,
      category_id: 'cat-food',
      operation_date: '2026-11-05',
      status: TRANSACTION_STATUS.CLEARED,
      deleted_at: null
    });

    // Movimiento 2: Gasto proyectado en Noviembre 2026 (S/ 350.00 = 35,000 céntimos)
    transactions.push({
      id: 'tx-2',
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 35000,
      category_id: 'cat-food',
      operation_date: '2026-11-28',
      status: TRANSACTION_STATUS.PROJECTED,
      deleted_at: null
    });

    // Movimiento 3: Transferencia entre cuentas en Noviembre 2026 (S/ 500.00 = 50,000 céntimos)
    // Las transferencias NUNCA deben sumar a los gastos presupuestados
    transactions.push({
      id: 'tx-3',
      type: TRANSACTION_TYPES.TRANSFER,
      amount_cents: 50000,
      category_id: null,
      operation_date: '2026-11-10',
      status: TRANSACTION_STATUS.CLEARED,
      deleted_at: null
    });

    // Movimiento 4: Gasto de OTRO MES (Octubre 2026, S/ 200.00 = 20,000 céntimos)
    transactions.push({
      id: 'tx-4',
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 20000,
      category_id: 'cat-food',
      operation_date: '2026-10-15',
      status: TRANSACTION_STATUS.CLEARED,
      deleted_at: null
    });

    const overview = await service.getMonthlyBudgetOverview('2026-11');

    assert.equal(overview.total_budgeted_cents, 100000);
    assert.equal(overview.total_cleared_spent_cents, 40000);
    assert.equal(overview.total_projected_spent_cents, 35000);
    assert.equal(overview.total_spent_cents, 75000); // 40,000 + 35,000 = 75,000 (excluye tx-3 y tx-4)
    assert.equal(overview.total_available_cents, 25000); // 100,000 - 75,000 = 25,000
    assert.equal(overview.overall_percentage, 75.0);

    // Alerta 75% -> WARNING
    assert.equal(overview.categories_in_warning.length, 1);
    assert.equal(overview.categories_in_critical.length, 0);
    assert.equal(overview.categories_exceeded.length, 0);
    assert.equal(overview.has_alerts, true);
  });

  it('19. preserva la visualización histórica y métricas si una categoría fue archivada posteriormente', async () => {
    const { service, categories, transactions } = createMockEnvironment();

    // Creamos presupuesto para categoría activa
    await service.createBudget({
      category_id: 'cat-food',
      month_year: '2026-11',
      limit_cents: 50000
    });

    transactions.push({
      id: 'tx-food',
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 20000,
      category_id: 'cat-food',
      operation_date: '2026-11-10',
      status: TRANSACTION_STATUS.CLEARED,
      deleted_at: null
    });

    // Simulamos que la categoría pasa a estar archivada
    categories.get('cat-food').is_active = false;

    // La consulta de presupuestos debe seguir resolviendo el nombre, icono y métricas
    const overview = await service.getMonthlyBudgetOverview('2026-11');
    assert.equal(overview.items.length, 1);
    assert.equal(overview.items[0].category.name, 'Alimentos');
    assert.equal(overview.items[0].cleared_spent_cents, 20000);
    assert.equal(overview.items[0].available_cents, 30000);
  });

  it('20. excluye amortizaciones de capital y desembolsos (is_budgetable = false) del gasto presupuestado e incluye intereses pagados', async () => {
    const { service, categories, transactions } = createMockEnvironment();

    // Categoría de financiamiento / préstamos
    categories.set('cat-loans', {
      id: 'cat-loans',
      name: 'Préstamos y Financiamiento',
      type: CATEGORY_TYPES.EXPENSE,
      is_active: true,
      deleted_at: null
    });

    // Presupuesto mensual para préstamos: S/ 500.00 (50,000 céntimos)
    await service.createBudget({
      category_id: 'cat-loans',
      month_year: '2026-11',
      limit_cents: 50000
    });

    // 1. Amortización de capital: S/ 800.00 (80,000 céntimos) con is_budgetable: false
    // Esta amortización NO debe computarse como consumo presupuestal
    transactions.push({
      id: 'tx-amort-1',
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 80000,
      category_id: 'cat-loans',
      operation_date: '2026-11-15',
      status: TRANSACTION_STATUS.CLEARED,
      accounting_nature: 'principal_amortization',
      is_budgetable: false,
      deleted_at: null
    });

    // 2. Desembolso de préstamo otorgado: S/ 300.00 (30,000 céntimos) con is_budgetable: false
    // Tampoco debe computarse como gasto de consumo
    transactions.push({
      id: 'tx-disb-out',
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 30000,
      category_id: 'cat-loans',
      operation_date: '2026-11-16',
      status: TRANSACTION_STATUS.CLEARED,
      accounting_nature: 'disbursement_given',
      is_budgetable: false,
      deleted_at: null
    });

    // 3. Pago de intereses: S/ 120.00 (12,000 céntimos) con is_budgetable: true
    // Este costo financiero SÍ debe computarse en el presupuesto
    transactions.push({
      id: 'tx-interest-1',
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 12000,
      category_id: 'cat-loans',
      operation_date: '2026-11-15',
      status: TRANSACTION_STATUS.CLEARED,
      accounting_nature: 'interest_payment',
      is_budgetable: true,
      deleted_at: null
    });

    // 4. Gasto operativo corriente: S/ 80.00 (8,000 céntimos) sin flag explícito (por defecto is_budgetable: true)
    transactions.push({
      id: 'tx-service-charge',
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 8000,
      category_id: 'cat-loans',
      operation_date: '2026-11-20',
      status: TRANSACTION_STATUS.CLEARED,
      deleted_at: null
    });

    const overview = await service.getMonthlyBudgetOverview('2026-11');
    assert.equal(overview.items.length, 1);
    
    const loanItem = overview.items[0];
    assert.equal(loanItem.limit_cents, 50000, 'Límite presupuestal S/ 500.00');
    // Gasto computado = Intereses (12,000) + Gasto corriente (8,000) = 20,000 céntimos (S/ 200.00)
    // Se excluyeron los 80,000 de capital y los 30,000 de desembolso
    assert.equal(loanItem.cleared_spent_cents, 20000, 'Solo computa intereses y gastos operativos: S/ 200.00');
    assert.equal(loanItem.available_cents, 30000, 'Disponible restante S/ 300.00');
    assert.equal(loanItem.percentage_total, 40.0, '40% consumido');
    assert.equal(loanItem.alert_level, 'normal');
  });

  it('21. usa tx.is_budgetable como única fuente oficial sin contradicción con metadata y conserva retrocompatibilidad', async () => {
    const { service, transactions } = createMockEnvironment();
    await service.createBudget({
      category_id: 'cat-food',
      month_year: '2026-11',
      limit_cents: 100000 // S/ 1,000.00
    });

    // 1. tx.is_budgetable === true con metadata.is_budgetable === false -> debe incluirse (prevalece campo oficial)
    transactions.push({
      id: 'tx-official-true',
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 25000,
      category_id: 'cat-food',
      operation_date: '2026-11-05',
      status: TRANSACTION_STATUS.CLEARED,
      is_budgetable: true,
      metadata: { is_budgetable: false },
      deleted_at: null
    });

    // 2. tx.is_budgetable === false con metadata.is_budgetable === true -> debe excluirse (prevalece campo oficial)
    transactions.push({
      id: 'tx-official-false',
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 40000,
      category_id: 'cat-food',
      operation_date: '2026-11-06',
      status: TRANSACTION_STATUS.CLEARED,
      is_budgetable: false,
      metadata: { is_budgetable: true },
      deleted_at: null
    });

    // 3. Movimiento anterior sin campo is_budgetable (undefined) -> retrocompatible, se incluye en presupuesto
    transactions.push({
      id: 'tx-legacy',
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 15000,
      category_id: 'cat-food',
      operation_date: '2026-11-07',
      status: TRANSACTION_STATUS.CLEARED,
      deleted_at: null
    });

    const overview = await service.getMonthlyBudgetOverview('2026-11');
    assert.equal(overview.items.length, 1);
    const foodItem = overview.items[0];
    // Debe sumar únicamente tx-official-true (25,000) + tx-legacy (15,000) = 40,000 céntimos
    assert.equal(foodItem.cleared_spent_cents, 40000);
    assert.equal(foodItem.available_cents, 60000);
    assert.equal(foodItem.percentage_total, 40.0);
  });
});
