/**
 * Mi Espacio 2027 - Pruebas Unitarias del Servicio Atómico de Deudas (Subfase 1.4.2-B)
 * Valida creación con cronogramas, desembolsos, pagos totales, parciales, anticipados,
 * desglose de capital/interés, exclusión presupuestal, reversión/anulación y rollback atómico.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DebtService } from '../../src/modules/finances/services/debt.service.js';
import { DebtRepository } from '../../src/database/repositories/debt.repo.js';
import { InstallmentRepository } from '../../src/database/repositories/installment.repo.js';
import { TransactionRepository } from '../../src/database/repositories/transaction.repo.js';
import { STORES } from '../../src/database/schemas.js';
import { DEBT_TYPES, DEBT_SUBTYPES, DEBT_STATUS } from '../../src/modules/finances/models/debt.model.js';
import { INSTALLMENT_STATUS } from '../../src/modules/finances/models/installment.model.js';
import { ACCOUNTING_NATURE, TRANSACTION_TYPES } from '../../src/modules/finances/models/transaction.model.js';

/**
 * Simulador transaccional ACID de IndexedDB en memoria con rollback real en abort().
 */
function createTransactionalMockEnv({ failOnOutboxPut = false } = {}) {
  const stores = {
    [STORES.DEBTS]: new Map(),
    [STORES.DEBT_INSTALLMENTS]: new Map(),
    [STORES.TRANSACTIONS]: new Map(),
    [STORES.ACCOUNTS]: new Map(),
    [STORES.OUTBOX_MUTATIONS]: new Map()
  };

  const categories = new Map([
    ['cat-exp-debt', { id: 'cat-exp-debt', name: 'Deudas y Préstamos', type: 'expense', is_active: true, deleted_at: null }],
    ['cat-inc-debt', { id: 'cat-inc-debt', name: 'Cobros y Financiamiento', type: 'income', is_active: true, deleted_at: null }],
    ['cat-archived', { id: 'cat-archived', name: 'Archivada', type: 'expense', is_active: false, deleted_at: null }]
  ]);

  // Cuenta bancaria inicial con S/ 5,000.00 (500,000 céntimos)
  stores[STORES.ACCOUNTS].set('acc-bcp', {
    id: 'acc-bcp',
    name: 'Cuenta BCP Soles',
    type: 'bank',
    current_balance_cents: 500000,
    projected_balance_cents: 500000,
    is_active: true,
    deleted_at: null,
    version: 1
  });

  stores[STORES.ACCOUNTS].set('acc-archived', {
    id: 'acc-archived',
    name: 'Cuenta Cerrada',
    type: 'bank',
    current_balance_cents: 10000,
    projected_balance_cents: 10000,
    is_active: false,
    deleted_at: null,
    version: 1
  });

  const dbOps = {
    getById: async (store, key) => {
      const val = stores[store]?.get(key);
      return val ? structuredClone(val) : null;
    },
    getAll: async (store) => Array.from(stores[store]?.values() || []).map(v => structuredClone(v)),
    getByIndex: async (store, indexName, query) => {
      const all = Array.from(stores[store]?.values() || []);
      if (indexName === 'idx_installments_debt') {
        return all.filter(i => i.debt_id === query).map(v => structuredClone(v));
      }
      return all.map(v => structuredClone(v));
    },
    putItem: async (store, item) => {
      stores[store].set(item.id, structuredClone(item));
      return item.id;
    },
    putBatch: async (store, items) => {
      for (const item of items) {
        stores[store].set(item.id, structuredClone(item));
      }
    }
  };

  function createFakeDb() {
    return {
      transaction(storeNames, mode) {
        // Snapshot para rollback completo si se llama tx.abort()
        const snapshot = new Map();
        for (const name of storeNames) {
          snapshot.set(name, new Map(
            Array.from(stores[name].entries()).map(([k, v]) => [k, structuredClone(v)])
          ));
        }

        let aborted = false;
        let pendingOps = 0;
        let scheduledFinish = false;

        const txObj = {
          error: null,
          oncomplete: null,
          onerror: null,
          onabort: null,
          abort() {
            if (aborted) return;
            aborted = true;
            // Restaurar snapshot exacto (rollback ACID)
            for (const [name, map] of snapshot.entries()) {
              stores[name] = map;
            }
            queueMicrotask(() => {
              if (typeof txObj.onabort === 'function') txObj.onabort({ target: txObj });
            });
          },
          objectStore(storeName) {
            if (!storeNames.includes(storeName)) {
              throw new Error(`Almacén "${storeName}" no incluido en esta transacción.`);
            }
            const scheduleComplete = () => {
              if (scheduledFinish || aborted) return;
              scheduledFinish = true;
              const check = () => {
                if (aborted) return;
                if (pendingOps === 0) {
                  if (typeof txObj.oncomplete === 'function') txObj.oncomplete({ target: txObj });
                } else {
                  setTimeout(check, 0);
                }
              };
              setTimeout(check, 0);
            };

            return {
              get(key) {
                const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                pendingOps++;
                queueMicrotask(() => {
                  if (aborted) { pendingOps--; return; }
                  const item = stores[storeName].get(key);
                  req.result = item ? structuredClone(item) : undefined;
                  pendingOps--;
                  if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
                  scheduleComplete();
                });
                return req;
              },
              getAll() {
                const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                pendingOps++;
                queueMicrotask(() => {
                  if (aborted) { pendingOps--; return; }
                  req.result = Array.from(stores[storeName].values()).map(v => structuredClone(v));
                  pendingOps--;
                  if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
                  scheduleComplete();
                });
                return req;
              },
              put(item) {
                if (failOnOutboxPut && storeName === STORES.OUTBOX_MUTATIONS) {
                  throw new Error('Falla simulada en escritura de Outbox.');
                }
                stores[storeName].set(item.id, structuredClone(item));
                scheduleComplete();
                return {};
              },
              index(indexName) {
                return {
                  getAll(query) {
                    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                    pendingOps++;
                    queueMicrotask(() => {
                      if (aborted) { pendingOps--; return; }
                      const all = Array.from(stores[storeName].values());
                      req.result = all
                        .filter(i => indexName === 'idx_installments_debt' ? i.debt_id === query : true)
                        .map(v => structuredClone(v));
                      pendingOps--;
                      if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
                      scheduleComplete();
                    });
                    return req;
                  }
                };
              }
            };
          }
        };

        return txObj;
      }
    };
  }

  const debtRepo = new DebtRepository(dbOps);
  const installmentRepo = new InstallmentRepository(dbOps);
  const txRepo = new TransactionRepository(dbOps);
  const categorySvc = { getCategory: async (id) => categories.get(id) || null };

  const service = new DebtService({
    debtRepo,
    installmentRepo,
    txRepo,
    categorySvc,
    openDbFn: async () => createFakeDb()
  });

  return { service, stores, dbOps };
}

describe('Servicio Atómico de Deudas y Préstamos (debt.service.js)', () => {
  it('1. crea una deuda con cronograma de 3 cuotas y registra desembolso inicial afectando la cuenta', async () => {
    const { service, stores } = createTransactionalMockEnv();

    const result = await service.createDebt(
      {
        type: DEBT_TYPES.PAYABLE,
        subtype: DEBT_SUBTYPES.BANK_LOAN,
        title: 'Préstamo BCP 2027',
        counterparty_name: 'BCP',
        original_amount_cents: 300000, // S/ 3,000.00
        interest_amount_cents: 30000,  // S/ 300.00
        start_date: '2026-11-01',
        due_date: '2027-02-01',
        has_installments: true,
        installment_count: 3
      },
      {
        registerDisbursement: true,
        account_id: 'acc-bcp',
        category_id: 'cat-inc-debt',
        asOfDate: '2026-11-01'
      }
    );

    assert.equal(result.installments.length, 3);
    assert.ok(result.disbursementTransaction);
    assert.equal(result.disbursementTransaction.type, TRANSACTION_TYPES.INCOME);
    assert.equal(result.disbursementTransaction.accounting_nature, ACCOUNTING_NATURE.DISBURSEMENT_RECEIVED);
    assert.equal(result.disbursementTransaction.is_budgetable, false);

    // La cuenta pasó de 500,000¢ a 800,000¢ por el ingreso del préstamo recibido
    const acc = stores[STORES.ACCOUNTS].get('acc-bcp');
    assert.equal(acc.current_balance_cents, 800000);
    assert.equal(acc.projected_balance_cents, 800000);
  });

  it('2. registra pago exacto de cuota segregando capital (no presupuestable) e interés (presupuestable)', async () => {
    const { service, stores } = createTransactionalMockEnv();

    const created = await service.createDebt(
      {
        type: DEBT_TYPES.PAYABLE,
        title: 'Préstamo Cuotas',
        counterparty_name: 'Interbank',
        original_amount_cents: 300000,
        interest_amount_cents: 30000,
        start_date: '2026-11-01',
        due_date: '2027-02-01',
        has_installments: true,
        installment_count: 3
      },
      { asOfDate: '2026-11-01' }
    );

    const cuota1 = created.installments[0]; // 100,000 capital + 10,000 interés = 110,000 total
    assert.equal(cuota1.total_installment_cents, 110000);

    const payment = await service.registerPayment(created.debt.id, {
      amount_cents: 110000,
      account_id: 'acc-bcp',
      category_id: 'cat-exp-debt',
      installment_id: cuota1.id,
      operation_date: '2026-11-28'
    });

    assert.equal(payment.breakdown.principal_cents, 100000);
    assert.equal(payment.breakdown.interest_cents, 10000);
    assert.equal(payment.transactions.length, 2);

    const txPrincipal = payment.transactions.find(t => t.accounting_nature === ACCOUNTING_NATURE.PRINCIPAL_AMORTIZATION);
    const txInterest = payment.transactions.find(t => t.accounting_nature === ACCOUNTING_NATURE.INTEREST_PAYMENT);

    assert.ok(txPrincipal);
    assert.equal(txPrincipal.amount_cents, 100000);
    assert.equal(txPrincipal.is_budgetable, false);

    assert.ok(txInterest);
    assert.equal(txInterest.amount_cents, 10000);
    assert.equal(txInterest.is_budgetable, true);

    // Saldo cuenta: 500,000 - 110,000 = 390,000
    assert.equal(stores[STORES.ACCOUNTS].get('acc-bcp').current_balance_cents, 390000);

    // Estado de deuda y cuota 1
    assert.equal(payment.debt.paid_principal_amount_cents, 100000);
    assert.equal(payment.debt.paid_interest_amount_cents, 10000);
    assert.equal(payment.debt.remaining_amount_cents, 220000);
    assert.equal(payment.debt.status, DEBT_STATUS.PARTIALLY_PAID);
    assert.equal(payment.installments[0].status, INSTALLMENT_STATUS.PAID);
    assert.equal(payment.installments[0].remaining_amount_cents, 0);
  });

  it('3. soporta abonos parciales y pagos anticipados en cascada sobre múltiples cuotas', async () => {
    const { service } = createTransactionalMockEnv();

    const created = await service.createDebt(
      {
        type: DEBT_TYPES.PAYABLE,
        title: 'Financiamiento Laptop',
        counterparty_name: 'Tienda Tech',
        original_amount_cents: 200000,
        interest_amount_cents: 20000,
        start_date: '2026-11-01',
        due_date: '2027-01-01',
        has_installments: true,
        installment_count: 2
      },
      { asOfDate: '2026-11-01' }
    );

    // Pago parcial de S/ 500.00 (50,000¢): cubre primero 10,000¢ de interés + 40,000¢ de capital de cuota 1
    const partial = await service.registerPayment(created.debt.id, {
      amount_cents: 50000,
      account_id: 'acc-bcp',
      category_id: 'cat-exp-debt',
      operation_date: '2026-11-15'
    });

    assert.equal(partial.breakdown.interest_cents, 10000);
    assert.equal(partial.breakdown.principal_cents, 40000);
    assert.equal(partial.installments[0].status, INSTALLMENT_STATUS.PARTIALLY_PAID);
    assert.equal(partial.installments[0].remaining_amount_cents, 60000);

    // Pago anticipado total del saldo restante (170,000¢): liquida cuota 1 (60,000 capital) + cuota 2 (10,000 interés + 100,000 capital)
    const advance = await service.registerPayment(created.debt.id, {
      amount_cents: 170000,
      account_id: 'acc-bcp',
      category_id: 'cat-exp-debt',
      operation_date: '2026-11-20'
    });

    assert.equal(advance.breakdown.interest_cents, 10000);
    assert.equal(advance.breakdown.principal_cents, 160000);
    assert.equal(advance.debt.remaining_amount_cents, 0);
    assert.equal(advance.debt.status, DEBT_STATUS.PAID);
    assert.equal(advance.installments[0].status, INSTALLMENT_STATUS.PAID);
    assert.equal(advance.installments[1].status, INSTALLMENT_STATUS.PAID);
  });

  it('4. anula atómicamente un pago (voidPayment) revirtiendo cuenta, cuotas y deuda al estado exacto anterior', async () => {
    const { service, stores } = createTransactionalMockEnv();

    const created = await service.createDebt(
      {
        type: DEBT_TYPES.PAYABLE,
        title: 'Préstamo Reversible',
        counterparty_name: 'BBVA',
        original_amount_cents: 100000,
        interest_amount_cents: 10000,
        start_date: '2026-11-01',
        due_date: '2027-01-01',
        has_installments: true,
        installment_count: 2
      },
      { asOfDate: '2026-11-01' }
    );

    const payment = await service.registerPayment(created.debt.id, {
      amount_cents: 55000,
      account_id: 'acc-bcp',
      category_id: 'cat-exp-debt',
      operation_date: '2026-11-15'
    });

    // Cuenta bajó a 445,000¢
    assert.equal(stores[STORES.ACCOUNTS].get('acc-bcp').current_balance_cents, 445000);

    // Anulamos el pago por su payment_group_id
    const voided = await service.voidPayment(created.debt.id, payment.payment_group_id, '2026-11-15');

    // Cuenta regresa exactamente a 500,000¢
    assert.equal(stores[STORES.ACCOUNTS].get('acc-bcp').current_balance_cents, 500000);
    // Deuda regresa exactamente a 0 pagado y 110,000 restante
    assert.equal(voided.debt.paid_amount_cents, 0);
    assert.equal(voided.debt.paid_principal_amount_cents, 0);
    assert.equal(voided.debt.paid_interest_amount_cents, 0);
    assert.equal(voided.debt.remaining_amount_cents, 110000);
    assert.equal(voided.debt.status, DEBT_STATUS.PENDING);
    // Cuota 1 vuelve a pendiente con saldo íntegro
    assert.equal(voided.installments[0].paid_amount_cents, 0);
    assert.equal(voided.installments[0].remaining_amount_cents, 55000);
    assert.equal(voided.installments[0].status, INSTALLMENT_STATUS.PENDING);
    assert.equal(voided.installments[0].payment_date, null);
  });

  it('5. soporta préstamos otorgados (receivable) con desembolso y cobros (principal_recovery + interest_collection)', async () => {
    const { service, stores } = createTransactionalMockEnv();

    const loan = await service.createDebt(
      {
        type: DEBT_TYPES.RECEIVABLE,
        subtype: DEBT_SUBTYPES.PERSONAL,
        title: 'Préstamo a Luis',
        counterparty_name: 'Luis Ramos',
        original_amount_cents: 100000,
        interest_amount_cents: 5000,
        start_date: '2026-11-01',
        due_date: '2026-12-01',
        has_installments: false
      },
      {
        registerDisbursement: true,
        account_id: 'acc-bcp',
        category_id: 'cat-exp-debt',
        asOfDate: '2026-11-01'
      }
    );

    // Desembolso otorgado redujo la cuenta de 500,000 a 400,000
    assert.equal(stores[STORES.ACCOUNTS].get('acc-bcp').current_balance_cents, 400000);
    assert.equal(loan.disbursementTransaction.accounting_nature, ACCOUNTING_NATURE.DISBURSEMENT_GIVEN);
    assert.equal(loan.disbursementTransaction.is_budgetable, false);

    // Luis paga la totalidad (105,000¢)
    const collection = await service.registerPayment(loan.debt.id, {
      amount_cents: 105000,
      account_id: 'acc-bcp',
      category_id: 'cat-inc-debt',
      operation_date: '2026-11-25'
    });

    // Cuenta sube a 505,000¢ (+5,000¢ de interés ganado)
    assert.equal(stores[STORES.ACCOUNTS].get('acc-bcp').current_balance_cents, 505000);
    assert.equal(collection.debt.status, DEBT_STATUS.PAID);
    assert.ok(collection.transactions.some(t => t.accounting_nature === ACCOUNTING_NATURE.PRINCIPAL_RECOVERY));
    assert.ok(collection.transactions.some(t => t.accounting_nature === ACCOUNTING_NATURE.INTEREST_COLLECTION));
  });

  it('6. garantiza rollback ACID completo ante falla durante una transacción de pago', async () => {
    const env = createTransactionalMockEnv({ failOnOutboxPut: false });
    const created = await env.service.createDebt(
      {
        type: DEBT_TYPES.PAYABLE,
        title: 'Prueba Atomicidad',
        counterparty_name: 'Banco Test',
        original_amount_cents: 100000,
        interest_amount_cents: 0,
        start_date: '2026-11-01',
        due_date: '2026-12-01'
      },
      { asOfDate: '2026-11-01' }
    );

    // Ahora creamos un servicio conectado a un entorno que falla al escribir en Outbox
    const failEnv = createTransactionalMockEnv({ failOnOutboxPut: true });
    // Copiamos los registros creados al almacén de failEnv
    failEnv.stores[STORES.DEBTS].set(created.debt.id, structuredClone(created.debt));
    for (const inst of created.installments) {
      failEnv.stores[STORES.DEBT_INSTALLMENTS].set(inst.id, structuredClone(inst));
    }

    await assert.rejects(
      () => failEnv.service.registerPayment(created.debt.id, {
        amount_cents: 50000,
        account_id: 'acc-bcp',
        category_id: 'cat-exp-debt',
        operation_date: '2026-11-15'
      }),
      /Falla simulada/
    );

    // Verificar rollback íntegro: cuenta, deuda y cuotas permanecen inalteradas
    assert.equal(failEnv.stores[STORES.ACCOUNTS].get('acc-bcp').current_balance_cents, 500000);
    assert.equal(failEnv.stores[STORES.DEBTS].get(created.debt.id).paid_amount_cents, 0);
    assert.equal(failEnv.stores[STORES.TRANSACTIONS].size, 0);
  });

  it('7. bloquea borrado de deuda si tiene pagos activos y permite editar metadatos y calcular resumen', async () => {
    const { service } = createTransactionalMockEnv();

    const created = await service.createDebt({
      type: DEBT_TYPES.PAYABLE,
      title: 'Crédito Inicial',
      counterparty_name: 'Entidad X',
      original_amount_cents: 100000,
      start_date: '2026-11-01',
      due_date: '2026-12-01'
    }, { asOfDate: '2026-11-01' });

    const edited = await service.updateDebt(created.debt.id, { title: 'Crédito Actualizado' });
    assert.equal(edited.title, 'Crédito Actualizado');

    await service.registerPayment(created.debt.id, {
      amount_cents: 25000,
      account_id: 'acc-bcp',
      category_id: 'cat-exp-debt',
      operation_date: '2026-11-10'
    });

    await assert.rejects(
      () => service.deleteDebt(created.debt.id),
      /pagos registrados activos/
    );

    const summary = await service.getSummary('2026-11-10');
    assert.equal(summary.active_payables_count, 1);
    assert.equal(summary.total_payable_remaining_cents, 75000);
    assert.equal(summary.net_debt_position_cents, -75000);
  });
});
