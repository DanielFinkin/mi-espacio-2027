/**
 * Mi Espacio 2027 - Motor Contable y Servicio de Movimientos Financieros
 * Orquesta transacciones atómicas multi-almacén (TRANSACTIONS + ACCOUNTS + OUTBOX)
 * garantizando atomicidad ACID, reversibilidad matemática y trazabilidad completa.
 */

import { openDatabase, STORES } from '../../../database/db.js';
import { transactionRepository } from '../../../database/repositories/transaction.repo.js';
import { categoryService } from './category.service.js';
import {
  TRANSACTION_TYPES,
  TRANSACTION_STATUS,
  validateTransaction,
  createTransactionEntity,
  calculateAccountDeltas,
  calculateReversalDeltas
} from '../models/transaction.model.js';
import { eventBus } from '../../../core/events.js';

/**
 * Garantiza que cada mutación local avance estrictamente el timestamp `updated_at`
 * respecto a los registros previos (inmune a clock skew entre navegador y servidor Supabase).
 */
function nextMonotonicTimestamp(...previousIsos) {
  let maxMs = Date.now();
  for (const iso of previousIsos) {
    if (!iso) continue;
    const parsed = Date.parse(iso);
    if (Number.isFinite(parsed) && parsed >= maxMs) {
      maxMs = parsed + 1;
    }
  }
  return new Date(maxMs).toISOString();
}

export class TransactionService {
  constructor(repo = transactionRepository) {
    this.repo = repo;
  }

  /**
   * Obtiene movimientos según filtros.
   * @param {object} [filters={}]
   * @returns {Promise<object[]>}
   */
  async getTransactions(filters = {}) {
    return await this.repo.getAll(filters);
  }

  /**
   * Obtiene un movimiento por ID.
   * @param {string} id 
   * @param {boolean} [includeDeleted=false]
   * @returns {Promise<object|null>}
   */
  async getTransaction(id, includeDeleted = false) {
    return await this.repo.getById(id, includeDeleted);
  }

  /**
   * Obtiene los movimientos más recientes para el dashboard.
   * @param {number} [limit=10]
   * @returns {Promise<object[]>}
   */
  async getRecentTransactions(limit = 10) {
    return await this.repo.getRecent(limit);
  }

  /**
   * Registra un nuevo movimiento financiero dentro de una transacción atómica multi-almacén.
   * Actualiza los saldos de la cuenta asociada y registra la mutación en la bandeja de salida (outbox).
   * 
   * @param {object} input 
   * @returns {Promise<object>} Movimiento registrado
   */
  async createTransaction(input) {
    // 1. Validación de entrada (lanza sincrónicamente antes de abrir transacción)
    const entity = createTransactionEntity(input);

    // 2. Validación de categoría activa (si no es transferencia)
    if (entity.category_id) {
      const category = await categoryService.getCategory(entity.category_id);
      if (!category || category.deleted_at !== null) {
        throw new Error(`La categoría especificada con ID "${entity.category_id}" no existe.`);
      }
      if (!category.is_active) {
        throw new Error(`No se puede asignar la categoría archivada "${category.name}" a un nuevo movimiento.`);
      }
      if (category.type !== entity.type) {
        throw new Error(`La categoría "${category.name}" es de tipo "${category.type}" y no coincide con el movimiento de tipo "${entity.type}".`);
      }
    }

    const db = await openDatabase();

    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORES.TRANSACTIONS, STORES.ACCOUNTS, STORES.OUTBOX_MUTATIONS], 'readwrite');
      const storeTx = tx.objectStore(STORES.TRANSACTIONS);
      const storeAcc = tx.objectStore(STORES.ACCOUNTS);
      const storeOutbox = tx.objectStore(STORES.OUTBOX_MUTATIONS);

      let finalResult = null;
      let isAborted = false;

      function abortWith(err) {
        if (isAborted) return;
        isAborted = true;
        const errorObj = err instanceof Error ? err : new Error(String(err));
        try {
          tx.abort();
        } catch (_) {}
        reject(errorObj);
      }

      tx.oncomplete = () => {
        if (!isAborted) {
          eventBus.emit('transaction:created', finalResult);
          eventBus.emit('transactions:changed');
          eventBus.emit('accounts:changed');
          resolve(finalResult);
        }
      };

      tx.onerror = (e) => {
        if (!isAborted) {
          reject(tx.error || e.target?.error || new Error('Error en transacción de IndexedDB.'));
        }
      };

      tx.onabort = (e) => {
        if (!isAborted) {
          reject(tx.error || e.target?.error || new Error('Transacción abortada.'));
        }
      };

      // 2. Leer cuenta de origen dentro de la transacción
      const reqOrigin = storeAcc.get(entity.account_id);
      reqOrigin.onerror = () => abortWith(reqOrigin.error);

      reqOrigin.onsuccess = () => {
        const originAccount = reqOrigin.result;
        if (!originAccount || originAccount.deleted_at !== null) {
          return abortWith(new Error(`La cuenta de origen (ID: ${entity.account_id}) no existe o fue eliminada.`));
        }
        if (!originAccount.is_active) {
          return abortWith(new Error(`No se pueden registrar movimientos en la cuenta archivada "${originAccount.name}".`));
        }

        // Si es transferencia, leer también la cuenta de destino
        if (entity.type === TRANSACTION_TYPES.TRANSFER) {
          const reqDest = storeAcc.get(entity.destination_account_id);
          reqDest.onerror = () => abortWith(reqDest.error);

          reqDest.onsuccess = () => {
            const destAccount = reqDest.result;
            if (!destAccount || destAccount.deleted_at !== null) {
              return abortWith(new Error(`La cuenta de destino (ID: ${entity.destination_account_id}) no existe o fue eliminada.`));
            }
            if (!destAccount.is_active) {
              return abortWith(new Error(`No se pueden realizar transferencias a la cuenta archivada "${destAccount.name}".`));
            }

            executeAtomicWrite(originAccount, destAccount);
          };
        } else {
          executeAtomicWrite(originAccount, null);
        }
      };

      function executeAtomicWrite(accOrigin, accDest) {
        try {
          const deltas = calculateAccountDeltas(entity);
          const now = nextMonotonicTimestamp(accOrigin.updated_at, accDest?.updated_at);

          // Mutación de cuenta origen
          accOrigin.current_balance_cents = Math.trunc(Number(accOrigin.current_balance_cents || 0)) + deltas.origin.deltaReal;
          accOrigin.projected_balance_cents = Math.trunc(Number(accOrigin.projected_balance_cents || 0)) + deltas.origin.deltaProjected;
          accOrigin.version = (accOrigin.version || 1) + 1;
          accOrigin.updated_at = now;
          storeAcc.put(accOrigin);

          // Mutación de cuenta destino (si aplica transferencia)
          if (accDest && deltas.destination) {
            accDest.current_balance_cents = Math.trunc(Number(accDest.current_balance_cents || 0)) + deltas.destination.deltaReal;
            accDest.projected_balance_cents = Math.trunc(Number(accDest.projected_balance_cents || 0)) + deltas.destination.deltaProjected;
            accDest.version = (accDest.version || 1) + 1;
            accDest.updated_at = now;
            storeAcc.put(accDest);
          }

          // Inserción del movimiento
          storeTx.put(entity);

          // Inserción en outbox mutations para sincronización futura
          const outboxId = (typeof crypto !== 'undefined' && crypto.randomUUID)
            ? crypto.randomUUID()
            : `outbox-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

          const mutation = {
            id: outboxId,
            entity: 'transactions',
            entity_id: entity.id,
            action: 'create',
            client_timestamp: now,
            payload: { ...entity }
          };
          storeOutbox.put(mutation);

          finalResult = entity;
        } catch (err) {
          abortWith(err);
        }
      }
    });
  }

  /**
   * Actualiza un movimiento existente aplicando la reversión matemática de saldos anteriores
   * y la asignación de los nuevos deltas dentro de una única transacción atómica.
   * 
   * @param {string} id 
   * @param {object} updates 
   * @returns {Promise<object>} Movimiento actualizado
   */
  async updateTransaction(id, updates) {
    if (!id) throw new Error('El identificador del movimiento es obligatorio.');

    // Validar categoría si se proporciona una nueva
    if (updates && updates.category_id) {
      const category = await categoryService.getCategory(updates.category_id);
      if (!category || category.deleted_at !== null) {
        throw new Error(`La categoría especificada con ID "${updates.category_id}" no existe.`);
      }
      if (!category.is_active) {
        throw new Error(`No se puede reasignar un movimiento a la categoría archivada "${category.name}".`);
      }
    }

    const db = await openDatabase();

    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORES.TRANSACTIONS, STORES.ACCOUNTS, STORES.OUTBOX_MUTATIONS], 'readwrite');
      const storeTx = tx.objectStore(STORES.TRANSACTIONS);
      const storeAcc = tx.objectStore(STORES.ACCOUNTS);
      const storeOutbox = tx.objectStore(STORES.OUTBOX_MUTATIONS);

      let finalResult = null;
      let isAborted = false;

      function abortWith(err) {
        if (isAborted) return;
        isAborted = true;
        const errorObj = err instanceof Error ? err : new Error(String(err));
        try {
          tx.abort();
        } catch (_) {}
        reject(errorObj);
      }

      tx.oncomplete = () => {
        if (!isAborted) {
          eventBus.emit('transaction:updated', finalResult);
          eventBus.emit('transactions:changed');
          eventBus.emit('accounts:changed');
          resolve(finalResult);
        }
      };

      tx.onerror = (e) => {
        if (!isAborted) {
          reject(tx.error || e.target?.error || new Error('Error en transacción de IndexedDB.'));
        }
      };

      tx.onabort = (e) => {
        if (!isAborted) {
          reject(tx.error || e.target?.error || new Error('Transacción abortada.'));
        }
      };

      // 1. Leer movimiento existente
      const reqTx = storeTx.get(id);
      reqTx.onerror = () => abortWith(reqTx.error);

      reqTx.onsuccess = () => {
        const existingTx = reqTx.result;
        if (!existingTx) {
          return abortWith(new Error(`Movimiento con ID "${id}" no encontrado.`));
        }
        if (existingTx.deleted_at !== null) {
          return abortWith(new Error('No se puede editar un movimiento que ha sido anulado.'));
        }

        // 2. Fusionar y validar
        let merged;
        try {
          const mergedData = { ...existingTx, ...updates };
          const validated = validateTransaction(mergedData);
          merged = {
            ...existingTx,
            ...validated,
            version: (existingTx.version || 1) + 1,
            updated_at: new Date().toISOString()
          };
        } catch (valErr) {
          return abortWith(valErr);
        }

        // 3. Recopilar todas las cuentas involucradas (antiguas y nuevas)
        const accountIdsToFetch = new Set();
        accountIdsToFetch.add(existingTx.account_id);
        if (existingTx.destination_account_id) accountIdsToFetch.add(existingTx.destination_account_id);
        accountIdsToFetch.add(merged.account_id);
        if (merged.destination_account_id) accountIdsToFetch.add(merged.destination_account_id);

        const accountsMap = new Map();
        const idsArray = Array.from(accountIdsToFetch);
        let loadedCount = 0;

        for (const accId of idsArray) {
          const reqAcc = storeAcc.get(accId);
          reqAcc.onerror = () => abortWith(reqAcc.error);
          reqAcc.onsuccess = () => {
            const accRecord = reqAcc.result;
            if (!accRecord || accRecord.deleted_at !== null) {
              return abortWith(new Error(`Cuenta asociada con ID "${accId}" no existe o fue eliminada.`));
            }
            accountsMap.set(accId, accRecord);
            loadedCount++;

            if (loadedCount === idsArray.length) {
              applyUpdate(existingTx, merged, accountsMap);
            }
          };
        }
      };

      function applyUpdate(oldTx, newTx, accountsMap) {
        try {
          // Verificar que si se reasignó cuenta de origen, la nueva sea activa
          if (newTx.account_id !== oldTx.account_id) {
            const newAcc = accountsMap.get(newTx.account_id);
            if (!newAcc || !newAcc.is_active) {
              return abortWith(new Error(`No se puede reasignar el movimiento a la cuenta archivada "${newAcc ? newAcc.name : newTx.account_id}".`));
            }
          }

          // Verificar que si se reasignó cuenta de destino en transferencia, la nueva sea activa
          if (newTx.destination_account_id && newTx.destination_account_id !== oldTx.destination_account_id) {
            const newDestAcc = accountsMap.get(newTx.destination_account_id);
            if (!newDestAcc || !newDestAcc.is_active) {
              return abortWith(new Error(`No se puede reasignar la transferencia a la cuenta archivada "${newDestAcc ? newDestAcc.name : newTx.destination_account_id}".`));
            }
          }

          const now = nextMonotonicTimestamp(
            oldTx.updated_at,
            ...Array.from(accountsMap.values()).map((a) => a.updated_at)
          );
          newTx.updated_at = now;

          // A. Revertir efecto del movimiento anterior
          const oldReversal = calculateReversalDeltas(oldTx);
          const oldOriginAcc = accountsMap.get(oldReversal.origin.accountId);
          oldOriginAcc.current_balance_cents += oldReversal.origin.deltaReal;
          oldOriginAcc.projected_balance_cents += oldReversal.origin.deltaProjected;

          if (oldReversal.destination) {
            const oldDestAcc = accountsMap.get(oldReversal.destination.accountId);
            oldDestAcc.current_balance_cents += oldReversal.destination.deltaReal;
            oldDestAcc.projected_balance_cents += oldReversal.destination.deltaProjected;
          }

          // B. Aplicar efecto del nuevo movimiento
          const newDeltas = calculateAccountDeltas(newTx);
          const newOriginAcc = accountsMap.get(newDeltas.origin.accountId);
          newOriginAcc.current_balance_cents += newDeltas.origin.deltaReal;
          newOriginAcc.projected_balance_cents += newDeltas.origin.deltaProjected;

          if (newDeltas.destination) {
            const newDestAcc = accountsMap.get(newDeltas.destination.accountId);
            newDestAcc.current_balance_cents += newDeltas.destination.deltaReal;
            newDestAcc.projected_balance_cents += newDeltas.destination.deltaProjected;
          }

          // C. Guardar todas las cuentas modificadas
          for (const acc of accountsMap.values()) {
            acc.version = (acc.version || 1) + 1;
            acc.updated_at = now;
            storeAcc.put(acc);
          }

          // D. Guardar movimiento actualizado
          storeTx.put(newTx);

          // E. Registrar mutación en outbox
          const outboxId = (typeof crypto !== 'undefined' && crypto.randomUUID)
            ? crypto.randomUUID()
            : `outbox-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

          const mutation = {
            id: outboxId,
            entity: 'transactions',
            entity_id: newTx.id,
            action: 'update',
            client_timestamp: now,
            payload: { ...newTx }
          };
          storeOutbox.put(mutation);

          finalResult = newTx;
        } catch (err) {
          abortWith(err);
        }
      }
    });
  }

  /**
   * Cambia el estado contable de un movimiento (ej. proyectado -> liquidado).
   * @param {string} id 
   * @param {'projected'|'cleared'} newStatus 
   * @returns {Promise<object>}
   */
  async changeStatus(id, newStatus) {
    if (!Object.values(TRANSACTION_STATUS).includes(newStatus)) {
      throw new Error(`Estado no permitido: "${newStatus}".`);
    }
    return await this.updateTransaction(id, { status: newStatus });
  }

  /**
   * Anula un movimiento financiero (soft delete contable).
   * Revierte íntegramente los saldos reales y proyectados sin eliminar el registro histórico.
   * 
   * @param {string} id 
   * @param {string} [reason='Anulado por el usuario'] 
   * @returns {Promise<object>} Movimiento anulado
   */
  async voidTransaction(id, reason = 'Anulado por el usuario') {
    if (!id) throw new Error('El identificador del movimiento es obligatorio.');

    const db = await openDatabase();

    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORES.TRANSACTIONS, STORES.ACCOUNTS, STORES.OUTBOX_MUTATIONS], 'readwrite');
      const storeTx = tx.objectStore(STORES.TRANSACTIONS);
      const storeAcc = tx.objectStore(STORES.ACCOUNTS);
      const storeOutbox = tx.objectStore(STORES.OUTBOX_MUTATIONS);

      let finalResult = null;
      let isAborted = false;

      function abortWith(err) {
        if (isAborted) return;
        isAborted = true;
        const errorObj = err instanceof Error ? err : new Error(String(err));
        try {
          tx.abort();
        } catch (_) {}
        reject(errorObj);
      }

      tx.oncomplete = () => {
        if (!isAborted) {
          eventBus.emit('transaction:voided', finalResult);
          eventBus.emit('transactions:changed');
          eventBus.emit('accounts:changed');
          resolve(finalResult);
        }
      };

      tx.onerror = (e) => {
        if (!isAborted) {
          reject(tx.error || e.target?.error || new Error('Error en transacción de IndexedDB.'));
        }
      };

      tx.onabort = (e) => {
        if (!isAborted) {
          reject(tx.error || e.target?.error || new Error('Transacción abortada.'));
        }
      };

      const reqTx = storeTx.get(id);
      reqTx.onerror = () => abortWith(reqTx.error);

      reqTx.onsuccess = () => {
        const txRecord = reqTx.result;
        if (!txRecord) {
          return abortWith(new Error(`Movimiento con ID "${id}" no encontrado.`));
        }
        if (txRecord.deleted_at !== null) {
          return abortWith(new Error('El movimiento ya ha sido anulado previamente.'));
        }

        const normalizedTx = {
          ...txRecord,
          amount_cents: Math.trunc(Number(txRecord.amount_cents))
        };
        const reversalDeltas = calculateReversalDeltas(normalizedTx);

        // Leer cuenta origen (y cuenta destino si es transferencia) antes de aplicar la reversión atómica
        const reqOrigin = storeAcc.get(normalizedTx.account_id);
        reqOrigin.onerror = () => abortWith(reqOrigin.error);

        reqOrigin.onsuccess = () => {
          const originAcc = reqOrigin.result;
          if (!originAcc) {
            return abortWith(new Error('Cuenta de origen asociada no encontrada.'));
          }

          if (reversalDeltas.destination && reversalDeltas.destination.accountId) {
            const reqDest = storeAcc.get(reversalDeltas.destination.accountId);
            reqDest.onerror = () => abortWith(reqDest.error);

            reqDest.onsuccess = () => {
              const destAcc = reqDest.result;
              if (!destAcc) {
                return abortWith(new Error('Cuenta de destino asociada no encontrada.'));
              }

              const now = nextMonotonicTimestamp(normalizedTx.updated_at, originAcc.updated_at, destAcc.updated_at);

              // Reversión exacta de transferencia: devolver al origen (+monto) y descontar del destino (-monto)
              originAcc.current_balance_cents = Math.trunc(Number(originAcc.current_balance_cents || 0)) + reversalDeltas.origin.deltaReal;
              originAcc.projected_balance_cents = Math.trunc(Number(originAcc.projected_balance_cents || 0)) + reversalDeltas.origin.deltaProjected;
              originAcc.version = (originAcc.version || 1) + 1;
              originAcc.updated_at = now;
              storeAcc.put(originAcc);

              destAcc.current_balance_cents = Math.trunc(Number(destAcc.current_balance_cents || 0)) + reversalDeltas.destination.deltaReal;
              destAcc.projected_balance_cents = Math.trunc(Number(destAcc.projected_balance_cents || 0)) + reversalDeltas.destination.deltaProjected;
              destAcc.version = (destAcc.version || 1) + 1;
              destAcc.updated_at = now;
              storeAcc.put(destAcc);

              finalizeVoid(normalizedTx, now);
            };
          } else {
            const now = nextMonotonicTimestamp(normalizedTx.updated_at, originAcc.updated_at);

            originAcc.current_balance_cents = Math.trunc(Number(originAcc.current_balance_cents || 0)) + reversalDeltas.origin.deltaReal;
            originAcc.projected_balance_cents = Math.trunc(Number(originAcc.projected_balance_cents || 0)) + reversalDeltas.origin.deltaProjected;
            originAcc.version = (originAcc.version || 1) + 1;
            originAcc.updated_at = now;
            storeAcc.put(originAcc);

            finalizeVoid(normalizedTx, now);
          }
        };
      };

      function finalizeVoid(record, now) {
        try {
          record.deleted_at = now;
          record.void_reason = reason;
          record.version = (record.version || 1) + 1;
          record.updated_at = now;

          storeTx.put(record);

          const outboxId = (typeof crypto !== 'undefined' && crypto.randomUUID)
            ? crypto.randomUUID()
            : `outbox-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

          const mutation = {
            id: outboxId,
            entity: 'transactions',
            entity_id: record.id,
            action: 'void',
            client_timestamp: now,
            payload: { id: record.id, deleted_at: now, void_reason: reason }
          };
          storeOutbox.put(mutation);

          finalResult = record;
        } catch (err) {
          abortWith(err);
        }
      }
    });
  }

  /**
   * Resumen analítico de ingresos, gastos y movimientos proyectados.
   * @param {object} [options={}]
   * @returns {Promise<object>}
   */
  async getSummary(options = {}) {
    const all = await this.repo.getAll({ includeDeleted: false });

    let totalClearedIncomeCents = 0;
    let totalClearedExpenseCents = 0;
    let pendingProjectedCount = 0;
    let pendingProjectedCents = 0;

    for (const tx of all) {
      if (tx.status === TRANSACTION_STATUS.CLEARED) {
        if (tx.type === TRANSACTION_TYPES.INCOME) {
          totalClearedIncomeCents += tx.amount_cents;
        } else if (tx.type === TRANSACTION_TYPES.EXPENSE) {
          totalClearedExpenseCents += tx.amount_cents;
        }
      } else if (tx.status === TRANSACTION_STATUS.PROJECTED) {
        pendingProjectedCount++;
        if (tx.type === TRANSACTION_TYPES.INCOME) {
          pendingProjectedCents += tx.amount_cents;
        } else if (tx.type === TRANSACTION_TYPES.EXPENSE) {
          pendingProjectedCents -= tx.amount_cents;
        }
      }
    }

    const netCashflowCents = totalClearedIncomeCents - totalClearedExpenseCents;

    return {
      total_cleared_income_cents: totalClearedIncomeCents,
      total_cleared_expense_cents: totalClearedExpenseCents,
      net_cashflow_cents: netCashflowCents,
      pending_projected_count: pendingProjectedCount,
      pending_projected_cents: pendingProjectedCents,
      total_transactions_count: all.length
    };
  }

  /**
   * Reconstruye auditadamente el saldo de una cuenta desde su saldo inicial y movimientos históricos.
   * @param {string} accountId 
   * @param {number} initialBalanceCents 
   * @returns {Promise<object>}
   */
  async reconstructAccountBalance(accountId, initialBalanceCents) {
    const transactions = await this.repo.getAll({ accountId, includeDeleted: false });

    let clearedIncome = 0;
    let clearedExpense = 0;
    let clearedTransferOut = 0;
    let clearedTransferIn = 0;

    let projectedIncome = 0;
    let projectedExpense = 0;
    let projectedTransferOut = 0;
    let projectedTransferIn = 0;

    for (const tx of transactions) {
      const isCleared = tx.status === TRANSACTION_STATUS.CLEARED;
      const isOrigin = tx.account_id === accountId;
      const isDest = tx.destination_account_id === accountId;

      if (tx.type === TRANSACTION_TYPES.INCOME && isOrigin) {
        if (isCleared) {
          clearedIncome += tx.amount_cents;
        } else {
          projectedIncome += tx.amount_cents;
        }
      } else if (tx.type === TRANSACTION_TYPES.EXPENSE && isOrigin) {
        if (isCleared) {
          clearedExpense += tx.amount_cents;
        } else {
          projectedExpense += tx.amount_cents;
        }
      } else if (tx.type === TRANSACTION_TYPES.TRANSFER) {
        if (isOrigin) {
          if (isCleared) {
            clearedTransferOut += tx.amount_cents;
          } else {
            projectedTransferOut += tx.amount_cents;
          }
        }
        if (isDest) {
          if (isCleared) {
            clearedTransferIn += tx.amount_cents;
          } else {
            projectedTransferIn += tx.amount_cents;
          }
        }
      }
    }

    // Fórmula 1: Saldo Real Contable
    const calculatedReal = initialBalanceCents + clearedIncome - clearedExpense - clearedTransferOut + clearedTransferIn;

    // Fórmula 2: Saldo Proyectado a Fin de Mes
    const calculatedProjected = calculatedReal + projectedIncome - projectedExpense - projectedTransferOut + projectedTransferIn;

    return {
      accountId,
      initial_balance_cents: initialBalanceCents,
      reconstructed_real_cents: calculatedReal,
      reconstructed_projected_cents: calculatedProjected,
      breakdown: {
        cleared_income_cents: clearedIncome,
        cleared_expense_cents: clearedExpense,
        cleared_transfer_out_cents: clearedTransferOut,
        cleared_transfer_in_cents: clearedTransferIn,
        projected_income_cents: projectedIncome,
        projected_expense_cents: projectedExpense,
        projected_transfer_out_cents: projectedTransferOut,
        projected_transfer_in_cents: projectedTransferIn
      },
      transactions_analyzed: transactions.length
    };
  }
}

export const transactionService = new TransactionService();
