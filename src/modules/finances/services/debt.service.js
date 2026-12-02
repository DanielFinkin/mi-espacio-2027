/**
 * Mi Espacio 2027 - Servicio de Negocio y Motor Contable Atómico de Deudas y Préstamos (Subfase 1.4.2-B)
 * Orquesta operaciones ACID multi-almacén sobre:
 *   DEBTS + DEBT_INSTALLMENTS + TRANSACTIONS + ACCOUNTS + OUTBOX_MUTATIONS
 *
 * Garantías contables:
 * 1. Desglose estricto de capital e intereses en céntimos enteros.
 * 2. Segregación presupuestal: amortización de capital y desembolsos (is_budgetable = false);
 *    intereses pagados (is_budgetable = true).
 * 3. Atomicidad total y reversibilidad matemática en pagos, abonos parciales, anticipados y anulaciones.
 * 4. Cálculo dinámico consolidado de vencimientos sin depender de flags estáticos obsoletos.
 */

import { openDatabase, STORES } from '../../../database/db.js';
import { debtRepository } from '../../../database/repositories/debt.repo.js';
import { installmentRepository } from '../../../database/repositories/installment.repo.js';
import { transactionRepository } from '../../../database/repositories/transaction.repo.js';
import { categoryService } from './category.service.js';
import {
  DEBT_TYPES,
  DEBT_STATUS,
  validateDebt,
  createDebtEntity,
  calculateDebtStatus,
  normalizeDateString
} from '../models/debt.model.js';
import {
  INSTALLMENT_STATUS,
  createInstallmentEntity,
  calculateInstallmentStatus,
  generateUniformSchedule,
  validateCustomSchedule
} from '../models/installment.model.js';
import {
  TRANSACTION_TYPES,
  TRANSACTION_STATUS,
  ACCOUNTING_NATURE,
  createTransactionEntity,
  calculateAccountDeltas,
  calculateReversalDeltas
} from '../models/transaction.model.js';
import { eventBus } from '../../../core/events.js';

function generateOutboxId() {
  return (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `outbox-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}

function generateGroupId() {
  return (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `paygrp-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}

function makeOutboxMutation(entity, entityId, action, payload, timestamp) {
  return {
    id: generateOutboxId(),
    entity,
    entity_id: entityId,
    action,
    client_timestamp: timestamp,
    payload: { ...payload }
  };
}

/**
 * Lee todas las cuotas asociadas a una deuda dentro de una transacción IDB activa.
 */
function readInstallmentsInTx(storeInst, debtId, onSuccess, onError) {
  let req;
  try {
    const idx = storeInst.index('idx_installments_debt');
    req = idx.getAll(debtId);
  } catch {
    req = storeInst.getAll();
  }

  req.onerror = () => onError(req.error);
  req.onsuccess = () => {
    const raw = Array.isArray(req.result) ? req.result : [];
    const filtered = raw
      .filter(i => i && i.debt_id === debtId && (i.deleted_at === null || i.deleted_at === undefined))
      .sort((a, b) => a.installment_number - b.installment_number);
    onSuccess(filtered);
  };
}

export class DebtService {
  constructor({
    debtRepo = debtRepository,
    installmentRepo = installmentRepository,
    txRepo = transactionRepository,
    categorySvc = categoryService,
    openDbFn = openDatabase
  } = {}) {
    this.debtRepo = debtRepo;
    this.installmentRepo = installmentRepo;
    this.txRepo = txRepo;
    this.categorySvc = categorySvc;
    this.openDbFn = openDbFn;
  }

  /**
   * Lista todas las deudas activas enriquecidas con estado consolidado dinámico y resumen de cuotas.
   * @param {object} [options={}]
   * @param {string|null} [options.type=null]
   * @param {string|null} [options.status=null]
   * @param {Date|string} [options.asOfDate=new Date()]
   * @param {boolean} [options.includeDeleted=false]
   * @returns {Promise<object[]>}
   */
  async getDebts({ type = null, status = null, asOfDate = new Date(), includeDeleted = false } = {}) {
    const [debts, allInstallments] = await Promise.all([
      this.debtRepo.getAll({ includeDeleted, type }),
      this.installmentRepo.getAll({ includeDeleted })
    ]);

    const byDebt = new Map();
    for (const inst of allInstallments) {
      if (!byDebt.has(inst.debt_id)) byDebt.set(inst.debt_id, []);
      byDebt.get(inst.debt_id).push(inst);
    }

    const enriched = debts.map(debt => {
      const installments = (byDebt.get(debt.id) || [])
        .sort((a, b) => a.installment_number - b.installment_number)
        .map(inst => ({
          ...inst,
          computed_status: calculateInstallmentStatus(inst, asOfDate)
        }));

      const computedStatus = calculateDebtStatus(debt, asOfDate, installments);
      const paidCount = installments.filter(i => i.computed_status === INSTALLMENT_STATUS.PAID).length;
      const overdueCount = installments.filter(i => i.computed_status === INSTALLMENT_STATUS.OVERDUE).length;
      const nextDue = installments.find(i => i.remaining_amount_cents > 0) || null;

      return {
        ...debt,
        status: computedStatus,
        computed_status: computedStatus,
        installments,
        installments_paid_count: paidCount,
        installments_total_count: installments.length,
        installments_overdue_count: overdueCount,
        next_installment: nextDue
      };
    });

    if (status) {
      return enriched.filter(d => d.computed_status === status);
    }

    return enriched;
  }

  /**
   * Obtiene el detalle completo de una deuda con su cronograma y su historial de pagos/cobros.
   * @param {string} debtId
   * @param {Date|string} [asOfDate=new Date()]
   * @returns {Promise<object|null>}
   */
  async getDebtDetail(debtId, asOfDate = new Date()) {
    const debt = await this.debtRepo.getById(debtId, false);
    if (!debt) return null;

    const [installments, allTransactions] = await Promise.all([
      this.installmentRepo.getByDebtId(debtId, false),
      this.txRepo.getAll({ includeDeleted: false })
    ]);

    const enrichedInstallments = installments.map(inst => ({
      ...inst,
      computed_status: calculateInstallmentStatus(inst, asOfDate)
    }));

    const computedStatus = calculateDebtStatus(debt, asOfDate, enrichedInstallments);

    // Transacciones vinculadas a esta deuda mediante metadata.debt_id
    const relatedTransactions = allTransactions
      .filter(tx => tx.metadata && tx.metadata.debt_id === debtId)
      .sort((a, b) => new Date(b.operation_date) - new Date(a.operation_date));

    // Agrupar abonos (principal + interés del mismo payment_group_id) para historial claro
    const paymentGroupsMap = new Map();
    const disbursements = [];

    for (const tx of relatedTransactions) {
      if (
        tx.accounting_nature === ACCOUNTING_NATURE.DISBURSEMENT_RECEIVED ||
        tx.accounting_nature === ACCOUNTING_NATURE.DISBURSEMENT_GIVEN
      ) {
        disbursements.push(tx);
        continue;
      }

      const groupId = tx.metadata?.payment_group_id || tx.id;
      if (!paymentGroupsMap.has(groupId)) {
        paymentGroupsMap.set(groupId, {
          payment_group_id: groupId,
          operation_date: tx.operation_date,
          account_id: tx.account_id,
          category_id: tx.category_id,
          description: tx.description,
          principal_cents: 0,
          interest_cents: 0,
          total_cents: 0,
          transaction_ids: [],
          transactions: []
        });
      }

      const group = paymentGroupsMap.get(groupId);
      if (
        tx.accounting_nature === ACCOUNTING_NATURE.PRINCIPAL_AMORTIZATION ||
        tx.accounting_nature === ACCOUNTING_NATURE.PRINCIPAL_RECOVERY
      ) {
        group.principal_cents += tx.amount_cents;
      } else if (
        tx.accounting_nature === ACCOUNTING_NATURE.INTEREST_PAYMENT ||
        tx.accounting_nature === ACCOUNTING_NATURE.INTEREST_COLLECTION
      ) {
        group.interest_cents += tx.amount_cents;
      }
      group.total_cents += tx.amount_cents;
      group.transaction_ids.push(tx.id);
      group.transactions.push(tx);
    }

    return {
      ...debt,
      status: computedStatus,
      computed_status: computedStatus,
      installments: enrichedInstallments,
      disbursements,
      payment_history: Array.from(paymentGroupsMap.values())
    };
  }

  /**
   * Genera el resumen consolidado de deudas por pagar, préstamos por cobrar y vencimientos.
   * @param {Date|string} [asOfDate=new Date()]
   * @returns {Promise<object>}
   */
  async getSummary(asOfDate = new Date()) {
    const debts = await this.getDebts({ asOfDate, includeDeleted: false });

    let totalPayableRemainingCents = 0;
    let totalPayablePrincipalRemainingCents = 0;
    let totalPayableInterestRemainingCents = 0;
    let totalReceivableRemainingCents = 0;
    let totalReceivablePrincipalRemainingCents = 0;
    let totalReceivableInterestRemainingCents = 0;
    let activePayablesCount = 0;
    let activeReceivablesCount = 0;
    let overdueDebtsCount = 0;
    let overdueInstallmentsCount = 0;

    const upcomingInstallments = [];

    for (const debt of debts) {
      if (debt.computed_status === DEBT_STATUS.OVERDUE) {
        overdueDebtsCount++;
      }

      overdueInstallmentsCount += debt.installments_overdue_count;

      if (debt.remaining_amount_cents > 0) {
        if (debt.type === DEBT_TYPES.PAYABLE) {
          activePayablesCount++;
          totalPayableRemainingCents += debt.remaining_amount_cents;
          totalPayablePrincipalRemainingCents += debt.remaining_principal_amount_cents;
          totalPayableInterestRemainingCents += debt.remaining_interest_amount_cents;
        } else if (debt.type === DEBT_TYPES.RECEIVABLE) {
          activeReceivablesCount++;
          totalReceivableRemainingCents += debt.remaining_amount_cents;
          totalReceivablePrincipalRemainingCents += debt.remaining_principal_amount_cents;
          totalReceivableInterestRemainingCents += debt.remaining_interest_amount_cents;
        }
      }

      for (const inst of debt.installments) {
        if (inst.remaining_amount_cents > 0) {
          upcomingInstallments.push({
            ...inst,
            debt_title: debt.title,
            debt_type: debt.type,
            counterparty_name: debt.counterparty_name
          });
        }
      }
    }

    upcomingInstallments.sort((a, b) => a.due_date.localeCompare(b.due_date));

    return {
      total_debts_count: debts.length,
      active_payables_count: activePayablesCount,
      active_receivables_count: activeReceivablesCount,
      total_payable_remaining_cents: totalPayableRemainingCents,
      total_payable_principal_remaining_cents: totalPayablePrincipalRemainingCents,
      total_payable_interest_remaining_cents: totalPayableInterestRemainingCents,
      total_receivable_remaining_cents: totalReceivableRemainingCents,
      total_receivable_principal_remaining_cents: totalReceivablePrincipalRemainingCents,
      total_receivable_interest_remaining_cents: totalReceivableInterestRemainingCents,
      // Posición neta en deudas: Por Cobrar (activo) - Por Pagar (pasivo)
      net_debt_position_cents: totalReceivableRemainingCents - totalPayableRemainingCents,
      overdue_debts_count: overdueDebtsCount,
      overdue_installments_count: overdueInstallmentsCount,
      upcoming_installments: upcomingInstallments.slice(0, 8)
    };
  }

  /**
   * Crea una nueva deuda o préstamo junto con su cronograma de cuotas y, opcionalmente,
   * el movimiento de desembolso inicial sobre una cuenta real en una sola transacción atómica.
   *
   * @param {object} input - Datos de la deuda
   * @param {object} [options={}]
   * @param {object[]} [options.customSchedule] - Cronograma personalizado con cuotas desiguales
   * @param {boolean} [options.registerDisbursement=false] - Si registra desembolso en cuenta
   * @param {string} [options.account_id] - Cuenta donde impacta el desembolso
   * @param {string} [options.category_id] - Categoría del desembolso
   * @param {string} [options.disbursement_date] - Fecha del desembolso (por defecto start_date)
   * @param {Date|string} [options.asOfDate=new Date()]
   * @returns {Promise<{ debt: object, installments: object[], disbursementTransaction: object|null }>}
   */
  async createDebt(input, options = {}) {
    const asOfDate = options.asOfDate || new Date();
    const debtEntity = createDebtEntity(input, asOfDate);

    // 1. Generar o validar cronograma de cuotas (cuadre exacto en céntimos)
    let installments;
    if (Array.isArray(options.customSchedule) && options.customSchedule.length > 0) {
      const validatedSchedule = validateCustomSchedule(debtEntity, options.customSchedule);
      installments = validatedSchedule.map(item => createInstallmentEntity(item, asOfDate));
      debtEntity.has_installments = installments.length > 1 || debtEntity.has_installments;
      debtEntity.installment_count = installments.length;
    } else {
      installments = generateUniformSchedule(debtEntity, asOfDate);
    }

    // Recalcular estado inicial consolidado
    debtEntity.status = calculateDebtStatus(debtEntity, asOfDate, installments);

    // 2. Preparar movimiento de desembolso inicial si fue solicitado
    let disbursementTx = null;
    const registerDisbursement = Boolean(options.registerDisbursement);

    if (registerDisbursement) {
      const accountId = options.account_id || debtEntity.associated_account_id;
      const categoryId = options.category_id || debtEntity.associated_category_id;

      if (!accountId) {
        throw new Error('Se requiere una cuenta activa para registrar el desembolso inicial.');
      }
      if (!categoryId) {
        throw new Error('Se requiere una categoría activa para registrar el desembolso inicial.');
      }

      const isPayable = debtEntity.type === DEBT_TYPES.PAYABLE;
      const txType = isPayable ? TRANSACTION_TYPES.INCOME : TRANSACTION_TYPES.EXPENSE;
      const accountingNature = isPayable
        ? ACCOUNTING_NATURE.DISBURSEMENT_RECEIVED
        : ACCOUNTING_NATURE.DISBURSEMENT_GIVEN;

      const category = await this.categorySvc.getCategory(categoryId);
      if (!category || category.deleted_at !== null) {
        throw new Error(`La categoría "${categoryId}" no existe.`);
      }
      if (!category.is_active) {
        throw new Error(`No se puede usar la categoría archivada "${category.name}".`);
      }
      if (category.type !== txType) {
        throw new Error(`La categoría "${category.name}" debe ser de tipo "${txType}" para este desembolso.`);
      }

      disbursementTx = createTransactionEntity({
        type: txType,
        amount_cents: debtEntity.original_amount_cents,
        account_id: accountId,
        category_id: categoryId,
        status: TRANSACTION_STATUS.CLEARED,
        operation_date: options.disbursement_date || debtEntity.start_date,
        description: isPayable
          ? `Desembolso recibido: ${debtEntity.title} (${debtEntity.counterparty_name})`
          : `Préstamo otorgado: ${debtEntity.title} (${debtEntity.counterparty_name})`,
        accounting_nature: accountingNature,
        is_budgetable: false,
        metadata: {
          debt_id: debtEntity.id,
          debt_title: debtEntity.title,
          debt_type: debtEntity.type,
          component: 'disbursement'
        }
      });
    }

    // 3. Ejecutar persistencia atómica multi-almacén en IndexedDB
    const db = await this.openDbFn();
    const storeNames = registerDisbursement
      ? [STORES.DEBTS, STORES.DEBT_INSTALLMENTS, STORES.TRANSACTIONS, STORES.ACCOUNTS, STORES.OUTBOX_MUTATIONS]
      : [STORES.DEBTS, STORES.DEBT_INSTALLMENTS, STORES.OUTBOX_MUTATIONS];

    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite');
      const storeDebts = tx.objectStore(STORES.DEBTS);
      const storeInst = tx.objectStore(STORES.DEBT_INSTALLMENTS);
      const storeOutbox = tx.objectStore(STORES.OUTBOX_MUTATIONS);

      let isAborted = false;
      function abortWith(err) {
        if (isAborted) return;
        isAborted = true;
        const errorObj = err instanceof Error ? err : new Error(String(err));
        try { tx.abort(); } catch (_) {}
        reject(errorObj);
      }

      tx.oncomplete = () => {
        if (!isAborted) {
          eventBus.emit('debt:created', debtEntity);
          eventBus.emit('debts:changed');
          if (disbursementTx) {
            eventBus.emit('transaction:created', disbursementTx);
            eventBus.emit('transactions:changed');
            eventBus.emit('accounts:changed');
          }
          resolve({
            debt: debtEntity,
            installments,
            disbursementTransaction: disbursementTx
          });
        }
      };

      tx.onerror = (e) => {
        if (!isAborted) reject(tx.error || e.target?.error || new Error('Error en transacción de deuda.'));
      };

      tx.onabort = (e) => {
        if (!isAborted) reject(tx.error || e.target?.error || new Error('Transacción de deuda abortada.'));
      };

      function writeRecords(accountRecord) {
        try {
          const now = new Date().toISOString();

          if (disbursementTx && accountRecord) {
            const storeTx = tx.objectStore(STORES.TRANSACTIONS);
            const storeAcc = tx.objectStore(STORES.ACCOUNTS);
            const deltas = calculateAccountDeltas(disbursementTx);

            accountRecord.current_balance_cents += deltas.origin.deltaReal;
            accountRecord.projected_balance_cents += deltas.origin.deltaProjected;
            accountRecord.version = (accountRecord.version || 1) + 1;
            accountRecord.updated_at = now;

            storeAcc.put(accountRecord);
            storeTx.put(disbursementTx);
            storeOutbox.put(makeOutboxMutation('transactions', disbursementTx.id, 'create', disbursementTx, now));
          }

          storeDebts.put(debtEntity);
          storeOutbox.put(makeOutboxMutation('debts', debtEntity.id, 'create', debtEntity, now));

          for (const inst of installments) {
            storeInst.put(inst);
            storeOutbox.put(makeOutboxMutation('debt_installments', inst.id, 'create', inst, now));
          }
        } catch (err) {
          abortWith(err);
        }
      }

      if (disbursementTx) {
        const storeAcc = tx.objectStore(STORES.ACCOUNTS);
        const reqAcc = storeAcc.get(disbursementTx.account_id);
        reqAcc.onerror = () => abortWith(reqAcc.error);
        reqAcc.onsuccess = () => {
          const account = reqAcc.result;
          if (!account || account.deleted_at !== null) {
            return abortWith(new Error(`La cuenta (ID: ${disbursementTx.account_id}) no existe o fue eliminada.`));
          }
          if (!account.is_active) {
            return abortWith(new Error(`No se pueden registrar desembolsos en la cuenta archivada "${account.name}".`));
          }
          writeRecords(account);
        };
      } else {
        writeRecords(null);
      }
    });
  }

  /**
   * Registra un pago (para deudas payable) o cobro (para préstamos receivable),
   * soportando pago exacto de cuota, abono parcial o pago anticipado en cascada,
   * separando capital e intereses de forma atómica con los saldos de cuenta.
   *
   * @param {string} debtId
   * @param {object} paymentInput
   * @param {number} paymentInput.amount_cents - Importe total del pago/cobro en céntimos enteros
   * @param {string} paymentInput.account_id - Cuenta afectada
   * @param {string} paymentInput.category_id - Categoría del movimiento (expense o income)
   * @param {string} [paymentInput.operation_date] - Fecha YYYY-MM-DD (por defecto hoy)
   * @param {string} [paymentInput.installment_id] - Cuota prioritaria opcional
   * @param {number} [paymentInput.principal_cents] - Desglose manual de capital opcional
   * @param {number} [paymentInput.interest_cents] - Desglose manual de interés opcional
   * @param {string} [paymentInput.description] - Descripción personalizada
   * @returns {Promise<{ debt: object, installments: object[], transactions: object[], payment_group_id: string, breakdown: object }>}
   */
  async registerPayment(debtId, paymentInput) {
    if (!debtId) throw new Error('El ID de la deuda es obligatorio.');
    if (!paymentInput || typeof paymentInput !== 'object') {
      throw new TypeError('Los datos del pago son obligatorios.');
    }

    const {
      amount_cents,
      account_id,
      category_id,
      installment_id = null,
      principal_cents = undefined,
      interest_cents = undefined,
      description = ''
    } = paymentInput;

    if (!Number.isInteger(amount_cents) || amount_cents <= 0) {
      throw new RangeError('El importe del pago debe ser un entero en céntimos mayor a cero.');
    }
    if (!account_id || typeof account_id !== 'string') {
      throw new Error('Debe seleccionar una cuenta válida.');
    }
    if (!category_id || typeof category_id !== 'string') {
      throw new Error('Debe seleccionar una categoría válida.');
    }

    const hasExplicitBreakdown = principal_cents !== undefined || interest_cents !== undefined;
    if (hasExplicitBreakdown) {
      const p = principal_cents ?? 0;
      const i = interest_cents ?? 0;
      if (!Number.isInteger(p) || p < 0 || !Number.isInteger(i) || i < 0) {
        throw new RangeError('El desglose de capital e intereses debe consistir en enteros mayores o iguales a cero.');
      }
      if (p + i !== amount_cents) {
        throw new RangeError(`El desglose (${p}¢ capital + ${i}¢ interés = ${p + i}¢) no coincide con el total del pago (${amount_cents}¢).`);
      }
    }

    const operationDate = normalizeDateString(paymentInput.operation_date || new Date());

    // Verificar existencia de deuda y validar categoría antes de abrir la transacción IDB
    const preDebt = await this.debtRepo.getById(debtId, false);
    if (!preDebt) {
      throw new Error(`La deuda con ID "${debtId}" no existe o fue eliminada.`);
    }
    const isPayable = preDebt.type === DEBT_TYPES.PAYABLE;
    const expectedTxType = isPayable ? TRANSACTION_TYPES.EXPENSE : TRANSACTION_TYPES.INCOME;

    const category = await this.categorySvc.getCategory(category_id);
    if (!category || category.deleted_at !== null) {
      throw new Error(`La categoría con ID "${category_id}" no existe.`);
    }
    if (!category.is_active) {
      throw new Error(`No se puede usar la categoría archivada "${category.name}".`);
    }
    if (category.type !== expectedTxType) {
      throw new Error(`La categoría "${category.name}" es de tipo "${category.type}", se requiere "${expectedTxType}".`);
    }

    const db = await this.openDbFn();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(
        [STORES.DEBTS, STORES.DEBT_INSTALLMENTS, STORES.TRANSACTIONS, STORES.ACCOUNTS, STORES.OUTBOX_MUTATIONS],
        'readwrite'
      );

      const storeDebts = tx.objectStore(STORES.DEBTS);
      const storeInst = tx.objectStore(STORES.DEBT_INSTALLMENTS);
      const storeTx = tx.objectStore(STORES.TRANSACTIONS);
      const storeAcc = tx.objectStore(STORES.ACCOUNTS);
      const storeOutbox = tx.objectStore(STORES.OUTBOX_MUTATIONS);

      let finalResult = null;
      let isAborted = false;

      function abortWith(err) {
        if (isAborted) return;
        isAborted = true;
        const errorObj = err instanceof Error ? err : new Error(String(err));
        try { tx.abort(); } catch (_) {}
        reject(errorObj);
      }

      tx.oncomplete = () => {
        if (!isAborted) {
          eventBus.emit('debt:payment_registered', finalResult);
          eventBus.emit('debts:changed');
          eventBus.emit('transactions:changed');
          eventBus.emit('accounts:changed');
          resolve(finalResult);
        }
      };

      tx.onerror = (e) => {
        if (!isAborted) reject(tx.error || e.target?.error || new Error('Error al registrar pago de deuda.'));
      };

      tx.onabort = (e) => {
        if (!isAborted) reject(tx.error || e.target?.error || new Error('Transacción de pago abortada.'));
      };

      // 1. Leer deuda dentro de la transacción
      const reqDebt = storeDebts.get(debtId);
      reqDebt.onerror = () => abortWith(reqDebt.error);
      reqDebt.onsuccess = () => {
        const debt = reqDebt.result;
        if (!debt || debt.deleted_at !== null) {
          return abortWith(new Error(`Deuda con ID "${debtId}" no encontrada.`));
        }
        if (debt.remaining_amount_cents <= 0) {
          return abortWith(new Error('Esta deuda ya se encuentra completamente pagada.'));
        }
        if (amount_cents > debt.remaining_amount_cents) {
          return abortWith(new RangeError(`El pago (${amount_cents}¢) supera el saldo pendiente de la deuda (${debt.remaining_amount_cents}¢).`));
        }

        // 2. Leer cuenta dentro de la transacción
        const reqAcc = storeAcc.get(account_id);
        reqAcc.onerror = () => abortWith(reqAcc.error);
        reqAcc.onsuccess = () => {
          const account = reqAcc.result;
          if (!account || account.deleted_at !== null) {
            return abortWith(new Error(`La cuenta (ID: ${account_id}) no existe o fue eliminada.`));
          }
          if (!account.is_active) {
            return abortWith(new Error(`No se pueden registrar operaciones en la cuenta archivada "${account.name}".`));
          }

          // 3. Leer cronograma activo de cuotas
          readInstallmentsInTx(
            storeInst,
            debtId,
            (installments) => executePayment(debt, account, installments),
            abortWith
          );
        };
      };

      function executePayment(debt, account, installments) {
        try {
          // Ordenar cuotas impagas poniendo primero la cuota seleccionada si aplica
          const unpaid = installments.filter(i => i.remaining_amount_cents > 0);
          if (unpaid.length === 0) {
            return abortWith(new Error('No existen cuotas pendientes con saldo por aplicar.'));
          }

          let orderedUnpaid = [...unpaid];
          if (installment_id) {
            const targetIdx = orderedUnpaid.findIndex(i => i.id === installment_id);
            if (targetIdx === -1) {
              return abortWith(new Error(`La cuota especificada ("${installment_id}") no existe o ya está completamente pagada.`));
            }
            const [target] = orderedUnpaid.splice(targetIdx, 1);
            orderedUnpaid.unshift(target);
          }

          // Validar desglose explícito contra saldos restantes de la deuda
          const debtRemainingPrincipal = Number.isInteger(debt.remaining_principal_amount_cents)
            ? debt.remaining_principal_amount_cents
            : debt.original_amount_cents - (debt.paid_principal_amount_cents || 0);
          const debtRemainingInterest = Number.isInteger(debt.remaining_interest_amount_cents)
            ? debt.remaining_interest_amount_cents
            : (debt.interest_amount_cents || 0) - (debt.paid_interest_amount_cents || 0);

          const allocationsMap = new Map(); // inst.id -> { inst, principal_cents, interest_cents }
          let totalPrincipalApplied = 0;
          let totalInterestApplied = 0;

          if (hasExplicitBreakdown) {
            let remPrincipalToApply = principal_cents ?? 0;
            let remInterestToApply = interest_cents ?? 0;

            if (remPrincipalToApply > debtRemainingPrincipal) {
              return abortWith(new RangeError(`El capital a pagar (${remPrincipalToApply}¢) supera el capital pendiente (${debtRemainingPrincipal}¢).`));
            }
            if (remInterestToApply > debtRemainingInterest) {
              return abortWith(new RangeError(`El interés a pagar (${remInterestToApply}¢) supera el interés pendiente (${debtRemainingInterest}¢).`));
            }

            // Aplicar interés en cascada
            for (const inst of orderedUnpaid) {
              if (remInterestToApply <= 0) break;
              const instRemInt = Number.isInteger(inst.remaining_interest_amount_cents)
                ? inst.remaining_interest_amount_cents
                : (inst.interest_amount_cents || 0) - (inst.paid_interest_amount_cents || 0);
              const applyInt = Math.min(remInterestToApply, instRemInt);
              if (applyInt > 0) {
                const entry = allocationsMap.get(inst.id) || { inst, principal_cents: 0, interest_cents: 0 };
                entry.interest_cents += applyInt;
                allocationsMap.set(inst.id, entry);
                remInterestToApply -= applyInt;
                totalInterestApplied += applyInt;
              }
            }

            // Aplicar capital en cascada
            for (const inst of orderedUnpaid) {
              if (remPrincipalToApply <= 0) break;
              const instRemPrin = Number.isInteger(inst.remaining_principal_amount_cents)
                ? inst.remaining_principal_amount_cents
                : inst.principal_amount_cents - (inst.paid_principal_amount_cents || 0);
              const applyPrin = Math.min(remPrincipalToApply, instRemPrin);
              if (applyPrin > 0) {
                const entry = allocationsMap.get(inst.id) || { inst, principal_cents: 0, interest_cents: 0 };
                entry.principal_cents += applyPrin;
                allocationsMap.set(inst.id, entry);
                remPrincipalToApply -= applyPrin;
                totalPrincipalApplied += applyPrin;
              }
            }

            if (remPrincipalToApply !== 0 || remInterestToApply !== 0) {
              return abortWith(new RangeError('No fue posible asignar el desglose completo sobre el cronograma de cuotas.'));
            }
          } else {
            // Imputación automática estándar: cuota por cuota (primero interés, luego capital)
            let remainingToAllocate = amount_cents;
            for (const inst of orderedUnpaid) {
              if (remainingToAllocate <= 0) break;

              const instRemInt = Number.isInteger(inst.remaining_interest_amount_cents)
                ? inst.remaining_interest_amount_cents
                : (inst.interest_amount_cents || 0) - (inst.paid_interest_amount_cents || 0);
              const instRemPrin = Number.isInteger(inst.remaining_principal_amount_cents)
                ? inst.remaining_principal_amount_cents
                : inst.principal_amount_cents - (inst.paid_principal_amount_cents || 0);

              const applyInt = Math.min(remainingToAllocate, instRemInt);
              remainingToAllocate -= applyInt;

              const applyPrin = Math.min(remainingToAllocate, instRemPrin);
              remainingToAllocate -= applyPrin;

              if (applyInt > 0 || applyPrin > 0) {
                allocationsMap.set(inst.id, {
                  inst,
                  principal_cents: applyPrin,
                  interest_cents: applyInt
                });
                totalInterestApplied += applyInt;
                totalPrincipalApplied += applyPrin;
              }
            }

            if (remainingToAllocate !== 0) {
              return abortWith(new RangeError('El importe excede el saldo distribuible de las cuotas pendientes.'));
            }
          }

          const now = new Date().toISOString();
          const paymentGroupId = generateGroupId();
          const createdTransactions = [];
          const touchedInstallmentsList = Array.from(allocationsMap.values());
          const installmentLabels = touchedInstallmentsList
            .map(a => `#${a.inst.installment_number}`)
            .join(', ');

          const baseDesc = description && description.trim()
            ? description.trim()
            : `${isPayable ? 'Pago' : 'Cobro'} ${debt.title} (${installmentLabels})`;

          // 4. Crear transacciones contables segregadas (Capital vs Interés)
          if (totalPrincipalApplied > 0) {
            const principalAllocations = touchedInstallmentsList
              .filter(a => a.principal_cents > 0)
              .map(a => ({
                installment_id: a.inst.id,
                installment_number: a.inst.installment_number,
                principal_cents: a.principal_cents,
                interest_cents: 0
              }));

            const principalTx = createTransactionEntity({
              type: expectedTxType,
              amount_cents: totalPrincipalApplied,
              account_id,
              category_id,
              status: TRANSACTION_STATUS.CLEARED,
              operation_date: operationDate,
              description: `${baseDesc} - Capital`,
              accounting_nature: isPayable
                ? ACCOUNTING_NATURE.PRINCIPAL_AMORTIZATION
                : ACCOUNTING_NATURE.PRINCIPAL_RECOVERY,
              is_budgetable: false,
              metadata: {
                debt_id: debt.id,
                debt_title: debt.title,
                debt_type: debt.type,
                payment_group_id: paymentGroupId,
                component: 'principal',
                allocations: principalAllocations
              }
            });
            createdTransactions.push(principalTx);
          }

          if (totalInterestApplied > 0) {
            const interestAllocations = touchedInstallmentsList
              .filter(a => a.interest_cents > 0)
              .map(a => ({
                installment_id: a.inst.id,
                installment_number: a.inst.installment_number,
                principal_cents: 0,
                interest_cents: a.interest_cents
              }));

            const interestTx = createTransactionEntity({
              type: expectedTxType,
              amount_cents: totalInterestApplied,
              account_id,
              category_id,
              status: TRANSACTION_STATUS.CLEARED,
              operation_date: operationDate,
              description: `${baseDesc} - Intereses`,
              accounting_nature: isPayable
                ? ACCOUNTING_NATURE.INTEREST_PAYMENT
                : ACCOUNTING_NATURE.INTEREST_COLLECTION,
              is_budgetable: isPayable ? true : false,
              metadata: {
                debt_id: debt.id,
                debt_title: debt.title,
                debt_type: debt.type,
                payment_group_id: paymentGroupId,
                component: 'interest',
                allocations: interestAllocations
              }
            });
            createdTransactions.push(interestTx);
          }

          // 5. Aplicar deltas exactos a la cuenta
          for (const createdTx of createdTransactions) {
            const deltas = calculateAccountDeltas(createdTx);
            account.current_balance_cents += deltas.origin.deltaReal;
            account.projected_balance_cents += deltas.origin.deltaProjected;
            storeTx.put(createdTx);
            storeOutbox.put(makeOutboxMutation('transactions', createdTx.id, 'create', createdTx, now));
          }
          account.version = (account.version || 1) + 1;
          account.updated_at = now;
          storeAcc.put(account);

          // 6. Actualizar cada cuota impactada
          const updatedInstallmentsMap = new Map(installments.map(i => [i.id, i]));
          const newTxIds = createdTransactions.map(t => t.id);

          for (const alloc of touchedInstallmentsList) {
            const inst = { ...alloc.inst };
            const prevPaidPrin = inst.paid_principal_amount_cents || 0;
            const prevPaidInt = inst.paid_interest_amount_cents || 0;

            inst.paid_principal_amount_cents = prevPaidPrin + alloc.principal_cents;
            inst.paid_interest_amount_cents = prevPaidInt + alloc.interest_cents;
            inst.paid_amount_cents = inst.paid_principal_amount_cents + inst.paid_interest_amount_cents;
            inst.remaining_principal_amount_cents = inst.principal_amount_cents - inst.paid_principal_amount_cents;
            inst.remaining_interest_amount_cents = (inst.interest_amount_cents || 0) - inst.paid_interest_amount_cents;
            inst.remaining_amount_cents = inst.remaining_principal_amount_cents + inst.remaining_interest_amount_cents;

            if (inst.remaining_amount_cents === 0) {
              inst.payment_date = operationDate;
            }

            inst.status = calculateInstallmentStatus(inst, operationDate);
            inst.transaction_ids = Array.from(new Set([...(inst.transaction_ids || []), ...newTxIds]));
            inst.version = (inst.version || 1) + 1;
            inst.updated_at = now;

            updatedInstallmentsMap.set(inst.id, inst);
            storeInst.put(inst);
            storeOutbox.put(makeOutboxMutation('debt_installments', inst.id, 'update', inst, now));
          }

          const allUpdatedInstallments = Array.from(updatedInstallmentsMap.values())
            .sort((a, b) => a.installment_number - b.installment_number);

          // 7. Actualizar acumulados exactos de la deuda y estado consolidado
          const updatedDebt = { ...debt };
          updatedDebt.paid_principal_amount_cents = (debt.paid_principal_amount_cents || 0) + totalPrincipalApplied;
          updatedDebt.paid_interest_amount_cents = (debt.paid_interest_amount_cents || 0) + totalInterestApplied;
          updatedDebt.paid_amount_cents = updatedDebt.paid_principal_amount_cents + updatedDebt.paid_interest_amount_cents;
          updatedDebt.remaining_principal_amount_cents = updatedDebt.original_amount_cents - updatedDebt.paid_principal_amount_cents;
          updatedDebt.remaining_interest_amount_cents = (updatedDebt.interest_amount_cents || 0) - updatedDebt.paid_interest_amount_cents;
          updatedDebt.remaining_amount_cents = updatedDebt.remaining_principal_amount_cents + updatedDebt.remaining_interest_amount_cents;
          updatedDebt.status = calculateDebtStatus(updatedDebt, operationDate, allUpdatedInstallments);
          updatedDebt.version = (debt.version || 1) + 1;
          updatedDebt.updated_at = now;

          storeDebts.put(updatedDebt);
          storeOutbox.put(makeOutboxMutation('debts', updatedDebt.id, 'update', updatedDebt, now));

          finalResult = {
            debt: updatedDebt,
            installments: allUpdatedInstallments,
            transactions: createdTransactions,
            payment_group_id: paymentGroupId,
            breakdown: {
              principal_cents: totalPrincipalApplied,
              interest_cents: totalInterestApplied,
              total_cents: amount_cents
            }
          };
        } catch (err) {
          abortWith(err);
        }
      }
    });
  }

  /**
   * Anula atómicamente un pago o cobro de deuda (por payment_group_id o transaction_id),
   * revirtiendo saldos de cuenta, cuotas afectadas, acumulados de deuda y marcando
   * los movimientos con borrado lógico (tombstone).
   *
   * @param {string} debtId
   * @param {string} paymentGroupOrTxId
   * @param {Date|string} [asOfDate=new Date()]
   * @returns {Promise<{ debt: object, installments: object[], voidedTransactions: object[] }>}
   */
  async voidPayment(debtId, paymentGroupOrTxId, asOfDate = new Date()) {
    if (!debtId) throw new Error('El ID de la deuda es obligatorio.');
    if (!paymentGroupOrTxId) throw new Error('El identificador del pago o movimiento es obligatorio.');

    const db = await this.openDbFn();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(
        [STORES.DEBTS, STORES.DEBT_INSTALLMENTS, STORES.TRANSACTIONS, STORES.ACCOUNTS, STORES.OUTBOX_MUTATIONS],
        'readwrite'
      );

      const storeDebts = tx.objectStore(STORES.DEBTS);
      const storeInst = tx.objectStore(STORES.DEBT_INSTALLMENTS);
      const storeTx = tx.objectStore(STORES.TRANSACTIONS);
      const storeAcc = tx.objectStore(STORES.ACCOUNTS);
      const storeOutbox = tx.objectStore(STORES.OUTBOX_MUTATIONS);

      let finalResult = null;
      let isAborted = false;

      function abortWith(err) {
        if (isAborted) return;
        isAborted = true;
        const errorObj = err instanceof Error ? err : new Error(String(err));
        try { tx.abort(); } catch (_) {}
        reject(errorObj);
      }

      tx.oncomplete = () => {
        if (!isAborted) {
          eventBus.emit('debt:payment_voided', finalResult);
          eventBus.emit('debts:changed');
          eventBus.emit('transactions:changed');
          eventBus.emit('accounts:changed');
          resolve(finalResult);
        }
      };

      tx.onerror = (e) => {
        if (!isAborted) reject(tx.error || e.target?.error || new Error('Error al anular pago de deuda.'));
      };

      tx.onabort = (e) => {
        if (!isAborted) reject(tx.error || e.target?.error || new Error('Transacción de anulación abortada.'));
      };

      const reqDebt = storeDebts.get(debtId);
      reqDebt.onerror = () => abortWith(reqDebt.error);
      reqDebt.onsuccess = () => {
        const debt = reqDebt.result;
        if (!debt || debt.deleted_at !== null) {
          return abortWith(new Error(`Deuda con ID "${debtId}" no encontrada.`));
        }

        const reqAllTx = storeTx.getAll();
        reqAllTx.onerror = () => abortWith(reqAllTx.error);
        reqAllTx.onsuccess = () => {
          const allTxs = Array.isArray(reqAllTx.result) ? reqAllTx.result : [];
          const activeDebtTxs = allTxs.filter(
            t => t && t.deleted_at === null && t.metadata && t.metadata.debt_id === debtId
          );

          // Determinar el grupo objetivo
          let targetGroupId = paymentGroupOrTxId;
          const directMatch = activeDebtTxs.find(t => t.id === paymentGroupOrTxId);
          if (directMatch && directMatch.metadata?.payment_group_id) {
            targetGroupId = directMatch.metadata.payment_group_id;
          }

          const txsToVoid = activeDebtTxs.filter(
            t => t.id === paymentGroupOrTxId || t.metadata?.payment_group_id === targetGroupId
          );

          if (txsToVoid.length === 0) {
            return abortWith(new Error('No se encontraron movimientos activos asociados al pago indicado.'));
          }

          // Verificar que no sea un desembolso inicial
          const hasDisbursement = txsToVoid.some(
            t => t.accounting_nature === ACCOUNTING_NATURE.DISBURSEMENT_RECEIVED ||
                 t.accounting_nature === ACCOUNTING_NATURE.DISBURSEMENT_GIVEN
          );
          if (hasDisbursement) {
            return abortWith(new Error('No se puede anular un desembolso inicial como si fuera un abono de cuota.'));
          }

          // Cargar cuotas y cuentas afectadas
          readInstallmentsInTx(
            storeInst,
            debtId,
            (installments) => {
              const accountIds = Array.from(new Set(txsToVoid.map(t => t.account_id)));
              const accountsMap = new Map();
              let loaded = 0;

              for (const accId of accountIds) {
                const reqAcc = storeAcc.get(accId);
                reqAcc.onerror = () => abortWith(reqAcc.error);
                reqAcc.onsuccess = () => {
                  const acc = reqAcc.result;
                  if (!acc || acc.deleted_at !== null) {
                    return abortWith(new Error(`Cuenta asociada "${accId}" no encontrada para revertir.`));
                  }
                  accountsMap.set(accId, acc);
                  loaded++;
                  if (loaded === accountIds.length) {
                    applyReversal(debt, installments, txsToVoid, accountsMap);
                  }
                };
              }
            },
            abortWith
          );
        };
      };

      function applyReversal(debt, installments, txsToVoid, accountsMap) {
        try {
          const now = new Date().toISOString();
          const instMap = new Map(installments.map(i => [i.id, { ...i }]));
          const voidedIds = new Set(txsToVoid.map(t => t.id));
          let totalPrincipalReverted = 0;
          let totalInterestReverted = 0;

          for (const targetTx of txsToVoid) {
            // 1. Revertir saldo de cuenta
            const reversal = calculateReversalDeltas(targetTx);
            const acc = accountsMap.get(reversal.origin.accountId);
            acc.current_balance_cents += reversal.origin.deltaReal;
            acc.projected_balance_cents += reversal.origin.deltaProjected;

            // 2. Revertir imputaciones en cuotas
            const allocations = Array.isArray(targetTx.metadata?.allocations)
              ? targetTx.metadata.allocations
              : [];

            for (const alloc of allocations) {
              const inst = instMap.get(alloc.installment_id);
              if (!inst) continue;

              const revPrin = alloc.principal_cents || 0;
              const revInt = alloc.interest_cents || 0;

              inst.paid_principal_amount_cents = Math.max(0, (inst.paid_principal_amount_cents || 0) - revPrin);
              inst.paid_interest_amount_cents = Math.max(0, (inst.paid_interest_amount_cents || 0) - revInt);
              inst.paid_amount_cents = inst.paid_principal_amount_cents + inst.paid_interest_amount_cents;
              inst.remaining_principal_amount_cents = inst.principal_amount_cents - inst.paid_principal_amount_cents;
              inst.remaining_interest_amount_cents = (inst.interest_amount_cents || 0) - inst.paid_interest_amount_cents;
              inst.remaining_amount_cents = inst.remaining_principal_amount_cents + inst.remaining_interest_amount_cents;

              if (inst.remaining_amount_cents > 0) {
                inst.payment_date = null;
              }

              inst.transaction_ids = (inst.transaction_ids || []).filter(id => !voidedIds.has(id));
              inst.status = calculateInstallmentStatus(inst, asOfDate);
              inst.version = (inst.version || 1) + 1;
              inst.updated_at = now;
            }

            if (
              targetTx.accounting_nature === ACCOUNTING_NATURE.PRINCIPAL_AMORTIZATION ||
              targetTx.accounting_nature === ACCOUNTING_NATURE.PRINCIPAL_RECOVERY
            ) {
              totalPrincipalReverted += targetTx.amount_cents;
            } else if (
              targetTx.accounting_nature === ACCOUNTING_NATURE.INTEREST_PAYMENT ||
              targetTx.accounting_nature === ACCOUNTING_NATURE.INTEREST_COLLECTION
            ) {
              totalInterestReverted += targetTx.amount_cents;
            }

            // 3. Soft delete de la transacción
            const voidedTx = {
              ...targetTx,
              deleted_at: now,
              version: (targetTx.version || 1) + 1,
              updated_at: now
            };
            storeTx.put(voidedTx);
            storeOutbox.put(makeOutboxMutation('transactions', voidedTx.id, 'delete', voidedTx, now));
          }

          // Guardar cuentas actualizadas
          for (const acc of accountsMap.values()) {
            acc.version = (acc.version || 1) + 1;
            acc.updated_at = now;
            storeAcc.put(acc);
          }

          // Guardar cuotas actualizadas
          const allUpdatedInstallments = Array.from(instMap.values())
            .sort((a, b) => a.installment_number - b.installment_number);
          for (const inst of allUpdatedInstallments) {
            storeInst.put(inst);
            storeOutbox.put(makeOutboxMutation('debt_installments', inst.id, 'update', inst, now));
          }

          // Actualizar deuda
          const updatedDebt = { ...debt };
          updatedDebt.paid_principal_amount_cents = Math.max(0, (debt.paid_principal_amount_cents || 0) - totalPrincipalReverted);
          updatedDebt.paid_interest_amount_cents = Math.max(0, (debt.paid_interest_amount_cents || 0) - totalInterestReverted);
          updatedDebt.paid_amount_cents = updatedDebt.paid_principal_amount_cents + updatedDebt.paid_interest_amount_cents;
          updatedDebt.remaining_principal_amount_cents = updatedDebt.original_amount_cents - updatedDebt.paid_principal_amount_cents;
          updatedDebt.remaining_interest_amount_cents = (updatedDebt.interest_amount_cents || 0) - updatedDebt.paid_interest_amount_cents;
          updatedDebt.remaining_amount_cents = updatedDebt.remaining_principal_amount_cents + updatedDebt.remaining_interest_amount_cents;
          updatedDebt.status = calculateDebtStatus(updatedDebt, asOfDate, allUpdatedInstallments);
          updatedDebt.version = (debt.version || 1) + 1;
          updatedDebt.updated_at = now;

          storeDebts.put(updatedDebt);
          storeOutbox.put(makeOutboxMutation('debts', updatedDebt.id, 'update', updatedDebt, now));

          finalResult = {
            debt: updatedDebt,
            installments: allUpdatedInstallments,
            voidedTransactions: txsToVoid
          };
        } catch (err) {
          abortWith(err);
        }
      }
    });
  }

  /**
   * Actualiza metadatos editables de una deuda sin alterar su historial contable.
   * @param {string} debtId
   * @param {object} updates
   * @returns {Promise<object>}
   */
  async updateDebt(debtId, updates) {
    const existing = await this.debtRepo.getById(debtId, false);
    if (!existing) {
      throw new Error(`Deuda con ID "${debtId}" no encontrada.`);
    }

    const candidate = {
      ...existing,
      title: updates.title !== undefined ? updates.title : existing.title,
      counterparty_name: updates.counterparty_name !== undefined ? updates.counterparty_name : existing.counterparty_name,
      subtype: updates.subtype !== undefined ? updates.subtype : existing.subtype,
      due_date: updates.due_date !== undefined ? updates.due_date : existing.due_date,
      notes: updates.notes !== undefined ? updates.notes : existing.notes,
      associated_category_id: updates.associated_category_id !== undefined ? updates.associated_category_id : existing.associated_category_id
    };

    const validated = validateDebt(candidate);
    const installments = await this.installmentRepo.getByDebtId(debtId, false);
    const updatedStatus = calculateDebtStatus(validated, new Date(), installments);

    const saved = await this.debtRepo.save({
      ...existing,
      ...validated,
      status: updatedStatus
    });

    eventBus.emit('debt:updated', saved);
    eventBus.emit('debts:changed');
    return saved;
  }

  /**
   * Elimina lógicamente una deuda y sus cuotas en cascada (solo si no tiene pagos activos sin anular).
   * @param {string} debtId
   * @returns {Promise<object>}
   */
  async deleteDebt(debtId) {
    const existing = await this.debtRepo.getById(debtId, false);
    if (!existing) {
      throw new Error(`Deuda con ID "${debtId}" no encontrada.`);
    }

    if ((existing.paid_amount_cents || 0) > 0) {
      throw new Error('No se puede eliminar una deuda con pagos registrados activos. Anule primero sus pagos para preservar la integridad contable.');
    }

    await this.installmentRepo.softDeleteByDebtId(debtId);
    const deleted = await this.debtRepo.softDelete(debtId);

    eventBus.emit('debt:deleted', deleted);
    eventBus.emit('debts:changed');
    return deleted;
  }
}

export const debtService = new DebtService();
