/**
 * Mi Espacio 2027 - Motor de Sincronización Bidireccional Offline-First (Fase 2)
 * Sincroniza IndexedDB local ↔ Supabase PostgreSQL (RLS) entre celular y PC.
 *
 * Garantías:
 * 1. Resolución determinista por timestamp `updated_at` y `version` (nunca pisa datos más recientes).
 * 2. Eliminaciones inmediatas mediante HTTP DELETE a Supabase + cola persistente (`pending_deletes`)
 *    que se vacía SIEMPRE antes de permitir cualquier pull (cero resurrecciones tras 15s).
 * 3. Normalización estricta de columnas `*_cents` a enteros seguros JS y esquema uniforme por lote.
 * 4. Limpieza integral (`clearAllData`) que borra las 8 tablas en Supabase, IndexedDB y localStorage.
 */

import { getAll, getById, putItem, putBatch, openDatabase, STORES } from '../database/db.js';
import { supabaseClient } from './supabase.client.js';
import { eventBus } from '../core/events.js';

export const PENDING_DELETES_STORAGE_KEY = 'mi_espacio_2027_pending_deletes';
const SESSION_STORAGE_KEY = 'mi_espacio_2027_supabase_session';

export const SYNC_TABLES = [
  { store: STORES.ACCOUNTS, table: 'accounts', event: 'accounts:changed' },
  { store: STORES.CATEGORIES, table: 'categories', event: 'categories:changed' },
  { store: STORES.TRANSACTIONS, table: 'transactions', event: 'transactions:changed' },
  { store: STORES.BUDGETS, table: 'budgets', event: 'budgets:changed' },
  { store: STORES.DEBTS, table: 'debts', event: 'debts:changed' },
  { store: STORES.DEBT_INSTALLMENTS, table: 'debt_installments', event: 'debts:changed' },
  { store: STORES.SAVINGS_GOALS, table: 'savings_goals', event: 'goals:changed' }
];

export const ALL_CLOUD_TABLES = [
  'transactions',
  'debt_installments',
  'debts',
  'budgets',
  'savings_goals',
  'accounts',
  'categories',
  'workspace_profiles'
];

export const ALL_LOCAL_STORES = [
  STORES.ACCOUNTS,
  STORES.CATEGORIES,
  STORES.TRANSACTIONS,
  STORES.BUDGETS,
  STORES.DEBTS,
  STORES.DEBT_INSTALLMENTS,
  STORES.SAVINGS_GOALS,
  STORES.OUTBOX_MUTATIONS,
  STORES.SYNC_CONFLICTS,
  STORES.SYSTEM_METADATA
];

export const TABLE_COLUMNS = Object.freeze({
  accounts: [
    'id', 'name', 'type', 'currency',
    'initial_balance_cents', 'current_balance_cents', 'projected_balance_cents', 'credit_limit_cents',
    'color', 'icon', 'include_in_net', 'is_active',
    'version', 'created_at', 'updated_at', 'deleted_at'
  ],
  categories: [
    'id', 'name', 'type', 'parent_id', 'icon', 'color', 'is_active', 'is_system',
    'version', 'created_at', 'updated_at', 'deleted_at'
  ],
  transactions: [
    'id', 'type', 'amount_cents', 'account_id', 'destination_account_id', 'category_id',
    'status', 'operation_date', 'description', 'accounting_nature', 'is_budgetable', 'metadata',
    'version', 'created_at', 'updated_at', 'deleted_at'
  ],
  budgets: [
    'id', 'category_id', 'month_year', 'limit_cents', 'notes',
    'version', 'created_at', 'updated_at', 'deleted_at'
  ],
  debts: [
    'id', 'type', 'subtype', 'title', 'counterparty_name', 'currency',
    'original_amount_cents', 'interest_amount_cents', 'total_amount_cents',
    'paid_principal_amount_cents', 'paid_interest_amount_cents', 'paid_amount_cents',
    'remaining_principal_amount_cents', 'remaining_interest_amount_cents', 'remaining_amount_cents',
    'start_date', 'due_date', 'has_installments', 'installment_count',
    'associated_account_id', 'associated_category_id', 'status', 'notes',
    'version', 'created_at', 'updated_at', 'deleted_at'
  ],
  debt_installments: [
    'id', 'debt_id', 'installment_number', 'due_date',
    'principal_amount_cents', 'interest_amount_cents', 'total_installment_cents',
    'paid_principal_amount_cents', 'paid_interest_amount_cents', 'paid_amount_cents',
    'remaining_principal_amount_cents', 'remaining_interest_amount_cents', 'remaining_amount_cents',
    'status', 'payment_date', 'transaction_ids', 'notes',
    'version', 'created_at', 'updated_at', 'deleted_at'
  ],
  savings_goals: [
    'id', 'name', 'target_amount_cents', 'saved_amount_cents', 'remaining_amount_cents',
    'target_date', 'icon', 'color', 'notes', 'linked_account_id', 'status', 'contributions',
    'version', 'created_at', 'updated_at', 'deleted_at'
  ]
});

function getDefaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function defaultColumnValue(col) {
  if (col.endsWith('_cents')) return 0;
  if (col === 'version' || col === 'installment_number' || col === 'installment_count') return 1;
  if (col === 'notes' || col === 'description') return '';
  if (col === 'currency') return 'PEN';
  if (col === 'accounting_nature') return 'operating';
  if (col === 'is_budgetable' || col === 'is_active' || col === 'include_in_net') return true;
  if (col === 'is_system' || col === 'has_installments') return false;
  if (col === 'transaction_ids' || col === 'contributions') return [];
  return null;
}

function parseTimestampMs(iso) {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Decide deterministamente la dirección de sincronización para un registro.
 * @returns {'push' | 'pull' | 'delete_remote' | 'equal'}
 */
export function decideMerge(localRecord, remoteRecord) {
  // Si el registro fue eliminado localmente, jamás se resucita ni se vuelve a subir
  if (localRecord && localRecord.deleted_at) {
    return remoteRecord ? 'delete_remote' : 'equal';
  }

  if (localRecord && !remoteRecord) return 'push';
  if (!localRecord && remoteRecord) {
    return remoteRecord.deleted_at ? 'equal' : 'pull';
  }
  if (!localRecord && !remoteRecord) return 'equal';

  // Propagar borrado lógico proveniente de otro dispositivo
  if (remoteRecord.deleted_at && !localRecord.deleted_at) return 'pull';

  const localTs = parseTimestampMs(localRecord.updated_at);
  const remoteTs = parseTimestampMs(remoteRecord.updated_at);
  const localVer = Number.isInteger(localRecord.version) ? localRecord.version : 1;
  const remoteVer = Number.isInteger(remoteRecord.version) ? remoteRecord.version : 1;

  if (remoteTs > localTs) return 'pull';
  if (localTs > remoteTs) return 'push';

  if (remoteVer > localVer) return 'pull';
  if (localVer > remoteVer) return 'push';

  return 'equal';
}

/**
 * Prepara un registro local para upsert en Supabase aplicando lista blanca uniforme de columnas y user_id.
 * Garantiza que todas las filas de un mismo lote tengan exactamente las mismas claves (evita PGRST102).
 */
export function toRemoteRow(tableName, localRecord, userId) {
  const columns = TABLE_COLUMNS[tableName];
  if (!columns) throw new Error(`Tabla de sincronización desconocida: ${tableName}`);

  const row = { user_id: userId };
  for (const col of columns) {
    row[col] = localRecord[col] !== undefined ? localRecord[col] : defaultColumnValue(col);
  }
  return row;
}

/**
 * Normaliza una fila remota de Postgres para persistencia en IndexedDB:
 * remueve user_id y convierte todos los campos *_cents / version a enteros seguros.
 */
export function toLocalRecord(tableName, remoteRow) {
  const columns = TABLE_COLUMNS[tableName];
  if (!columns) throw new Error(`Tabla de sincronización desconocida: ${tableName}`);

  const record = {};
  for (const col of columns) {
    let val = remoteRow[col];
    if (val === undefined) val = null;

    if (val !== null && (col.endsWith('_cents') || col === 'version' || col === 'installment_number' || col === 'installment_count')) {
      val = Math.trunc(Number(val));
    }
    record[col] = val;
  }
  return record;
}

async function defaultClearAllLocalStores() {
  const db = await openDatabase();
  const existingStores = ALL_LOCAL_STORES.filter((s) => db.objectStoreNames.contains(s));
  if (existingStores.length === 0) return;

  await new Promise((resolve, reject) => {
    const tx = db.transaction(existingStores, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = (ev) => reject(ev.target.error);
    tx.onabort = (ev) => reject(ev.target.error || new Error('Transacción de limpieza abortada.'));
    for (const store of existingStores) {
      tx.objectStore(store).clear();
    }
  });
}

export class SyncService {
  constructor({
    client = supabaseClient,
    dbOps = { getAll, getById, putItem, putBatch, clearAllStores: defaultClearAllLocalStores },
    bus = eventBus,
    storage = getDefaultStorage()
  } = {}) {
    this.client = client;
    this.dbOps = {
      ...dbOps,
      clearAllStores: dbOps.clearAllStores || defaultClearAllLocalStores
    };
    this.bus = bus;
    this.storage = storage;

    this.state = 'local'; // 'local' | 'offline' | 'syncing' | 'synced' | 'error'
    this.lastSyncAt = null;
    this.lastError = null;
    this._inFlight = null;
    this._deleteChain = Promise.resolve();
    this._debounceTimer = null;
    this._pollInterval = null;
    this._isApplyingRemote = false;
    this._isClearing = false;
    this._pendingSyncAfterFlight = false;
    this._localMutationEpoch = 0;
    this._started = false;
    this._pendingDeletes = this._loadPendingDeletes();
  }

  _loadPendingDeletes() {
    if (!this.storage) return [];
    try {
      const raw = this.storage.getItem(PENDING_DELETES_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((item) => item && typeof item.table === 'string' && typeof item.id === 'string')
        : [];
    } catch {
      return [];
    }
  }

  _savePendingDeletes() {
    if (!this.storage) return;
    try {
      if (this._pendingDeletes.length === 0) {
        this.storage.removeItem(PENDING_DELETES_STORAGE_KEY);
      } else {
        this.storage.setItem(PENDING_DELETES_STORAGE_KEY, JSON.stringify(this._pendingDeletes));
      }
    } catch (_) {}
  }

  getPendingDeletes() {
    return [...this._pendingDeletes];
  }

  isPendingDelete(tableName, id) {
    return this._pendingDeletes.some((item) => item.table === tableName && item.id === id);
  }

  enqueuePendingDeletes(tableName, ids) {
    const cleanIds = Array.from(new Set((ids || []).filter(Boolean)));
    if (cleanIds.length === 0) return;

    const now = new Date().toISOString();
    let changed = false;
    for (const id of cleanIds) {
      if (!this.isPendingDelete(tableName, id)) {
        this._pendingDeletes.push({ table: tableName, id, queued_at: now });
        changed = true;
      }
    }
    if (changed) {
      this._localMutationEpoch++;
      this._savePendingDeletes();
    }
  }

  _removePendingDeletes(tableName, ids) {
    const idSet = new Set(ids);
    this._pendingDeletes = this._pendingDeletes.filter(
      (item) => !(item.table === tableName && idSet.has(item.id))
    );
    this._savePendingDeletes();
  }

  /**
   * Envía inmediatamente todas las peticiones DELETE pendientes a Supabase antes de cualquier pull.
   */
  async flushPendingDeletes() {
    if (this._pendingDeletes.length === 0) {
      return { deleted: 0, remaining: 0 };
    }
    if (!this.client.isAuthenticated()) {
      return { deleted: 0, remaining: this._pendingDeletes.length };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('Sin conexión a internet para confirmar eliminaciones pendientes.');
    }

    const snapshot = [...this._pendingDeletes];
    const byTable = new Map();
    for (const item of snapshot) {
      if (!byTable.has(item.table)) byTable.set(item.table, []);
      byTable.get(item.table).push(item.id);
    }

    let deletedCount = 0;
    for (const [tableName, ids] of byTable.entries()) {
      await this.client.deleteRowsByIds(tableName, ids);
      this._removePendingDeletes(tableName, ids);
      deletedCount += ids.length;
    }

    return { deleted: deletedCount, remaining: this._pendingDeletes.length };
  }

  /**
   * Sube inmediatamente a Supabase un subconjunto específico de registros locales (ej. cuentas revertidas tras anular una transferencia)
   * ANTES de permitir cualquier pull, evitando que relojes desfasados pisen los saldos recién corregidos.
   */
  async pushLocalRecordsByIds(storeName, tableName, ids) {
    const uniqueIds = Array.from(new Set((ids || []).filter(Boolean)));
    if (uniqueIds.length === 0 || !this.client.isAuthenticated()) return 0;

    const session = await this.client.ensureValidSession();
    if (!session || !session.user?.id) return 0;

    const userId = session.user.id;
    const rowsToPush = [];
    for (const id of uniqueIds) {
      const localRec = await this.dbOps.getById(storeName, id);
      if (localRec && !localRec.deleted_at) {
        rowsToPush.push(toRemoteRow(tableName, localRec, userId));
      }
    }

    if (rowsToPush.length > 0) {
      await this.client.upsertRows(tableName, rowsToPush, 'user_id,id');
    }
    return rowsToPush.length;
  }

  /**
   * Encola y ejecuta inmediatamente el DELETE en Supabase para uno o más registros eliminados.
   * Opcionalmente sube de inmediato las cuentas afectadas (ej. ambos lados de una transferencia anulada)
   * antes de permitir el siguiente pull.
   */
  deleteRemoteRecords(tableName, ids, { syncAfter = false, pushAccounts = [] } = {}) {
    const cleanIds = Array.from(new Set((ids || []).filter(Boolean)));
    if (cleanIds.length === 0) return Promise.resolve({ deleted: 0 });

    const cleanAccountIds = Array.from(new Set((pushAccounts || []).filter(Boolean)));

    this.enqueuePendingDeletes(tableName, cleanIds);

    if (this._debounceTimer) {
      clearTimeout(this._debounceTimer);
      this._debounceTimer = null;
    }

    const deleteTask = this._deleteChain
      .catch(() => {})
      .then(async () => {
        if (this._isClearing || !this.client.isAuthenticated()) {
          return { deleted: 0, queued: cleanIds.length };
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          this._emitState('offline');
          return { deleted: 0, queued: cleanIds.length };
        }
        try {
          const res = await this.flushPendingDeletes();
          // Subir de inmediato los saldos revertidos (ej. origen y destino de una transferencia anulada) antes de cualquier pull
          if (cleanAccountIds.length > 0 && !this._isClearing) {
            await this.pushLocalRecordsByIds(STORES.ACCOUNTS, 'accounts', cleanAccountIds);
          }
          return res;
        } catch (err) {
          console.error('[SyncService] Error enviando DELETE inmediato a Supabase:', err);
          this._emitState('error', err);
          return { deleted: 0, queued: this._pendingDeletes.length, error: err };
        }
      });

    this._deleteChain = deleteTask;

    if (syncAfter) {
      return deleteTask.then(async (res) => {
        if (!res?.error && !this._isClearing && this.client.isAuthenticated()) {
          if (this._inFlight) {
            this._pendingSyncAfterFlight = true;
          } else {
            await this.syncAll();
          }
        }
        return res;
      });
    }

    return deleteTask;
  }

  getStatus() {
    return {
      state: this.state,
      isAuthenticated: this.client.isAuthenticated(),
      user: this.client.getUser(),
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
      pendingDeletesCount: this._pendingDeletes.length
    };
  }

  _emitState(state, error = null) {
    this.state = state;
    this.lastError = error ? (error.message || String(error)) : null;
    this.bus.emit('sync:state', this.getStatus());
  }

  /**
   * Inicia listeners automáticos de mutaciones locales, eliminaciones inmediatas, conectividad y sondeo.
   */
  startAutoSync() {
    if (this._started) return;
    this._started = true;

    // 1. Listeners de eliminación inmediata (HTTP DELETE en Supabase + push de saldos revertidos antes de cualquier pull)
    this.bus.on('transaction:voided', (tx) => {
      if (this._isApplyingRemote || this._isClearing || !tx?.id) return;
      const affectedAccountIds = [tx.account_id, tx.destination_account_id].filter(Boolean);
      this.deleteRemoteRecords('transactions', [tx.id], {
        pushAccounts: affectedAccountIds,
        syncAfter: true
      });
    });

    this.bus.on('account:deleted', (acc) => {
      if (this._isApplyingRemote || this._isClearing || !acc?.id) return;
      this.deleteRemoteRecords('accounts', [acc.id]);
    });

    this.bus.on('budget:deleted', (budget) => {
      if (this._isApplyingRemote || this._isClearing || !budget?.id) return;
      this.deleteRemoteRecords('budgets', [budget.id]);
    });

    this.bus.on('goal:deleted', (goal) => {
      if (this._isApplyingRemote || this._isClearing || !goal?.id) return;
      this.deleteRemoteRecords('savings_goals', [goal.id]);
    });

    this.bus.on('category:deleted', (cat) => {
      if (this._isApplyingRemote || this._isClearing || !cat?.id) return;
      this.deleteRemoteRecords('categories', [cat.id]);
    });

    this.bus.on('debt:deleted', (debt) => {
      if (this._isApplyingRemote || this._isClearing || !debt?.id) return;
      this.enqueuePendingDeletes('debts', [debt.id]);
      this.dbOps.getAll(STORES.DEBT_INSTALLMENTS)
        .then((allInst) => {
          const instIds = allInst
            .filter((i) => i && i.debt_id === debt.id)
            .map((i) => i.id);
          if (instIds.length > 0) {
            this.enqueuePendingDeletes('debt_installments', instIds);
          }
          return this.deleteRemoteRecords('debts', [debt.id]);
        })
        .catch(() => {
          this.deleteRemoteRecords('debts', [debt.id]);
        });
    });

    this.bus.on('debt:payment_voided', (res) => {
      if (this._isApplyingRemote || this._isClearing) return;
      const voided = res?.voidedTransactions || [];
      const txIds = voided.map((t) => t?.id).filter(Boolean);
      const affectedAccountIds = voided.flatMap((t) => [t?.account_id, t?.destination_account_id]).filter(Boolean);
      if (txIds.length > 0) {
        this.deleteRemoteRecords('transactions', txIds, {
          pushAccounts: affectedAccountIds,
          syncAfter: true
        });
      }
    });

    // 2. Listeners generales de mutaciones locales (creación / edición)
    const triggerDebouncedSync = () => {
      if (this._isApplyingRemote || this._isClearing) return;
      this._localMutationEpoch++;

      if (!this.client.isAuthenticated()) return;
      if (this._inFlight) {
        this._pendingSyncAfterFlight = true;
        return;
      }
      if (this._debounceTimer) clearTimeout(this._debounceTimer);
      this._debounceTimer = setTimeout(() => {
        this._debounceTimer = null;
        if (!this._isClearing) {
          this.syncAll().catch(() => {});
        }
      }, 750);
    };

    const watchedEvents = [
      'accounts:changed',
      'categories:changed',
      'transactions:changed',
      'budgets:changed',
      'debts:changed',
      'goals:changed',
      'profile:changed'
    ];
    for (const ev of watchedEvents) {
      this.bus.on(ev, triggerDebouncedSync);
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        if (this.client.isAuthenticated() && !this._isClearing) this.syncAll().catch(() => {});
        else if (!this.client.isAuthenticated()) this._emitState('local');
      });
      window.addEventListener('offline', () => {
        this._emitState('offline');
      });
      window.addEventListener('focus', () => {
        if (this.client.isAuthenticated() && navigator.onLine && !this._isClearing) {
          this.syncAll().catch(() => {});
        }
      });
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.client.isAuthenticated() && navigator.onLine && !this._isClearing) {
          this.syncAll().catch(() => {});
        }
      });
    }

    // Sondeo ligero cada 15 segundos solo si la pestaña está visible y hay sesión activa
    this._pollInterval = setInterval(() => {
      const isVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
      const isOnline = typeof navigator === 'undefined' || navigator.onLine;
      if (isVisible && isOnline && this.client.isAuthenticated() && !this._inFlight && !this._isClearing) {
        this.syncAll().catch(() => {});
      }
    }, 15000);

    // Primera sincronización al iniciar si ya había sesión guardada
    if (this.client.isAuthenticated()) {
      const isOnline = typeof navigator === 'undefined' || navigator.onLine;
      if (isOnline) {
        this.syncAll().catch(() => {});
      } else {
        this._emitState('offline');
      }
    } else {
      this._emitState('local');
    }
  }

  /**
   * Ejecuta una sincronización bidireccional completa entre IndexedDB y Supabase.
   * @returns {Promise<{ pushed: number, pulled: number, deleted: number, skipped: boolean }>}
   */
  async syncAll() {
    if (this._isClearing) {
      return { pushed: 0, pulled: 0, deleted: 0, skipped: true };
    }

    if (!this.client.isAuthenticated()) {
      this._emitState('local');
      return { pushed: 0, pulled: 0, deleted: 0, skipped: true };
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this._emitState('offline');
      return { pushed: 0, pulled: 0, deleted: 0, skipped: true };
    }

    if (this._inFlight) {
      return await this._inFlight;
    }

    this._inFlight = this._runSyncInternal();
    try {
      return await this._inFlight;
    } finally {
      this._inFlight = null;
      if (this._pendingSyncAfterFlight && !this._isClearing) {
        this._pendingSyncAfterFlight = false;
        setTimeout(() => {
          if (!this._isClearing) this.syncAll().catch(() => {});
        }, 50);
      }
    }
  }

  async _runSyncInternal() {
    this._emitState('syncing');
    let totalPushed = 0;
    let totalPulled = 0;
    let totalDeleted = 0;
    const changedEvents = new Set();

    try {
      const session = await this.client.ensureValidSession();
      if (!session || !session.user?.id) {
        this._emitState('local');
        return { pushed: 0, pulled: 0, deleted: 0, skipped: true };
      }

      const userId = session.user.id;

      // FASE 0 (Barrera obligatoria): esperar borrados inmediatos y vaciar cola DELETE antes de cualquier pull
      await this._deleteChain.catch(() => {});
      if (this._isClearing) {
        return { pushed: 0, pulled: 0, deleted: 0, skipped: true };
      }

      const flushRes = await this.flushPendingDeletes();
      totalDeleted += flushRes.deleted;

      if (this._pendingDeletes.length > 0) {
        throw new Error('Existen eliminaciones pendientes que aún no se confirman en Supabase.');
      }

      const startEpoch = this._localMutationEpoch;

      // FASE 1: Sincronizar las 7 tablas financieras
      for (const entry of SYNC_TABLES) {
        if (this._isClearing) {
          return { pushed: totalPushed, pulled: totalPulled, deleted: totalDeleted, skipped: true };
        }

        const [localItems, remoteRows] = await Promise.all([
          this.dbOps.getAll(entry.store),
          this.client.fetchTable(entry.table)
        ]);

        if (this._isClearing) {
          return { pushed: totalPushed, pulled: totalPulled, deleted: totalDeleted, skipped: true };
        }

        const localMap = new Map(localItems.map(item => [item.id, item]));
        const remoteMap = new Map(remoteRows.map(row => [row.id, row]));
        const allIds = new Set([...localMap.keys(), ...remoteMap.keys()]);

        const toPush = [];
        const toPull = [];
        const toDeleteRemote = [];

        for (const id of allIds) {
          // Si este registro entró en cola de borrado mientras corría el fetch, nunca resucitarlo
          if (this.isPendingDelete(entry.table, id)) {
            if (remoteMap.has(id)) toDeleteRemote.push(id);
            continue;
          }

          const localRec = localMap.get(id) || null;
          const remoteRow = remoteMap.get(id) || null;
          const decision = decideMerge(localRec, remoteRow);

          if (decision === 'delete_remote') {
            toDeleteRemote.push(id);
          } else if (decision === 'push') {
            toPush.push(toRemoteRow(entry.table, localRec, userId));
          } else if (decision === 'pull') {
            toPull.push(toLocalRecord(entry.table, remoteRow));
          }
        }

        if (toDeleteRemote.length > 0) {
          await this.client.deleteRowsByIds(entry.table, toDeleteRemote);
          this._removePendingDeletes(entry.table, toDeleteRemote);
          totalDeleted += toDeleteRemote.length;
        }

        if (toPush.length > 0) {
          await this.client.upsertRows(entry.table, toPush, 'user_id,id');
          totalPushed += toPush.length;
        }

        if (toPull.length > 0) {
          let safeToPull = toPull;

          // Protección contra pulls obsoletos si el usuario editó o borró algo durante el fetch
          if (this._localMutationEpoch !== startEpoch) {
            safeToPull = [];
            for (const candidate of toPull) {
              if (this.isPendingDelete(entry.table, candidate.id)) continue;
              const freshLocal = await this.dbOps.getById(entry.store, candidate.id);
              if (freshLocal && decideMerge(freshLocal, candidate) !== 'pull') {
                continue;
              }
              safeToPull.push(candidate);
            }
          }

          if (safeToPull.length > 0 && !this._isClearing) {
            await this.dbOps.putBatch(entry.store, safeToPull);
            totalPulled += safeToPull.length;
            changedEvents.add(entry.event);
          }
        }
      }

      if (this._isClearing) {
        return { pushed: totalPushed, pulled: totalPulled, deleted: totalDeleted, skipped: true };
      }

      // FASE 2: Sincronizar perfil del espacio (workspace_profiles)
      const [localProfile, remoteProfiles] = await Promise.all([
        this.dbOps.getById(STORES.SYSTEM_METADATA, 'workspace_profile'),
        this.client.fetchTable('workspace_profiles')
      ]);
      const remoteProfile = Array.isArray(remoteProfiles) && remoteProfiles.length > 0
        ? remoteProfiles[0]
        : null;

      const profileDecision = decideMerge(localProfile, remoteProfile);
      if (profileDecision === 'push' && localProfile) {
        await this.client.upsertRows('workspace_profiles', [{
          user_id: userId,
          title: localProfile.title || 'Mi Espacio',
          subtitle: localProfile.subtitle || '2027 • Sincronizado',
          icon_letter: localProfile.icon_letter || 'E',
          updated_at: localProfile.updated_at || new Date().toISOString()
        }], 'user_id');
        totalPushed++;
      } else if (profileDecision === 'pull' && remoteProfile && !this._isClearing) {
        await this.dbOps.putItem(STORES.SYSTEM_METADATA, {
          key: 'workspace_profile',
          title: remoteProfile.title || 'Mi Espacio',
          subtitle: remoteProfile.subtitle || '2027 • Sincronizado',
          icon_letter: remoteProfile.icon_letter || 'E',
          updated_at: remoteProfile.updated_at || new Date().toISOString()
        });
        totalPulled++;
        changedEvents.add('profile:changed');
      }

      this.lastSyncAt = new Date().toISOString();
      this._emitState('synced');

      // Refrescar vistas locales si llegaron registros remotos (sin disparar eco de push)
      if (changedEvents.size > 0) {
        this._isApplyingRemote = true;
        try {
          for (const ev of changedEvents) {
            this.bus.emit(ev);
          }
        } finally {
          this._isApplyingRemote = false;
        }
      }

      return { pushed: totalPushed, pulled: totalPulled, deleted: totalDeleted, skipped: false };
    } catch (err) {
      console.error('[SyncService] Error de sincronización:', err);
      this._emitState('error', err);
      throw err;
    }
  }

  /**
   * Borra TODOS los datos del usuario en Supabase (todas las tablas), IndexedDB y localStorage,
   * garantizando que al recargar la página quede 100% vacío.
   *
   * @param {{ preserveSession?: boolean }} [options={}]
   * @returns {Promise<{ cloudCleared: boolean, tablesCleared: string[] }>}
   */
  async clearAllData({ preserveSession = true } = {}) {
    this._isClearing = true;
    this._pendingSyncAfterFlight = false;
    this._localMutationEpoch++;

    if (this._debounceTimer) {
      clearTimeout(this._debounceTimer);
      this._debounceTimer = null;
    }

    try {
      // 1. Esperar a que cualquier sync o delete en vuelo termine antes de limpiar
      await Promise.allSettled([
        this._inFlight || Promise.resolve(),
        this._deleteChain || Promise.resolve()
      ]);

      // 2. Borrar todos los registros del usuario en todas las tablas de Supabase
      const tablesCleared = [];
      let cloudCleared = false;

      if (this.client.isAuthenticated()) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          throw new Error('Sin conexión a internet. Conéctate para borrar también tus datos en Supabase o cierra sesión primero.');
        }

        const session = await this.client.ensureValidSession();
        if (session && session.user?.id) {
          for (const tableName of ALL_CLOUD_TABLES) {
            await this.client.deleteAllUserRows(tableName);
            tablesCleared.push(tableName);
          }
          cloudCleared = true;
        }
      }

      // 3. Limpiar todos los almacenes de IndexedDB
      await this.dbOps.clearAllStores();

      // 4. Limpiar cola de borrados pendientes y localStorage (+ sessionStorage)
      this._pendingDeletes = [];
      if (this.storage) {
        const savedSessionRaw = preserveSession ? this.storage.getItem(SESSION_STORAGE_KEY) : null;
        if (typeof this.storage.clear === 'function') {
          this.storage.clear();
        } else {
          this.storage.removeItem(PENDING_DELETES_STORAGE_KEY);
          if (!preserveSession) {
            this.storage.removeItem(SESSION_STORAGE_KEY);
          }
        }
        if (preserveSession && savedSessionRaw) {
          this.storage.setItem(SESSION_STORAGE_KEY, savedSessionRaw);
        }
      }
      try {
        if (typeof sessionStorage !== 'undefined') sessionStorage.clear();
      } catch (_) {}

      if (!preserveSession && typeof this.client._saveSession === 'function') {
        this.client._saveSession(null);
      }

      this.lastSyncAt = cloudCleared ? new Date().toISOString() : null;
      this._emitState(this.client.isAuthenticated() ? 'synced' : 'local');

      // 5. Refrescar vistas locales sin disparar eco de sincronización
      this._isApplyingRemote = true;
      try {
        this.bus.emit('accounts:changed');
        this.bus.emit('categories:changed');
        this.bus.emit('transactions:changed');
        this.bus.emit('budgets:changed');
        this.bus.emit('debts:changed');
        this.bus.emit('goals:changed');
        this.bus.emit('profile:changed');
      } finally {
        this._isApplyingRemote = false;
      }

      return { cloudCleared, tablesCleared };
    } finally {
      this._isClearing = false;
    }
  }

  async signUp(email, password) {
    const res = await this.client.signUp(email, password);
    if (res.session) {
      await this.syncAll();
    }
    return res;
  }

  async signIn(email, password) {
    const session = await this.client.signIn(email, password);
    await this.syncAll();
    return session;
  }

  async signOut() {
    await this.client.signOut();
    this._emitState('local');
  }
}

export const syncService = new SyncService();
