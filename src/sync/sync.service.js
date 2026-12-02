/**
 * Mi Espacio 2027 - Motor de Sincronización Bidireccional Offline-First (Fase 2)
 * Sincroniza IndexedDB local ↔ Supabase PostgreSQL (RLS) entre celular y PC.
 *
 * Garantías:
 * 1. Resolución determinista por timestamp `updated_at` y `version` (nunca pisa datos más recientes).
 * 2. Propagación de eliminaciones lógicas mediante lápidas (`deleted_at`).
 * 3. Normalización estricta de columnas `*_cents` a enteros seguros JS.
 * 4. Auto-sincronización al editar, al volver a la pestaña, al reconectar internet y cada 15s visible.
 */

import { getAll, getById, putItem, putBatch, STORES } from '../database/db.js';
import { supabaseClient } from './supabase.client.js';
import { eventBus } from '../core/events.js';

export const SYNC_TABLES = [
  { store: STORES.ACCOUNTS, table: 'accounts', event: 'accounts:changed' },
  { store: STORES.CATEGORIES, table: 'categories', event: 'categories:changed' },
  { store: STORES.TRANSACTIONS, table: 'transactions', event: 'transactions:changed' },
  { store: STORES.BUDGETS, table: 'budgets', event: 'budgets:changed' },
  { store: STORES.DEBTS, table: 'debts', event: 'debts:changed' },
  { store: STORES.DEBT_INSTALLMENTS, table: 'debt_installments', event: 'debts:changed' },
  { store: STORES.SAVINGS_GOALS, table: 'savings_goals', event: 'goals:changed' }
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

function parseTimestampMs(iso) {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Decide deterministamente la dirección de sincronización para un registro.
 * @returns {'push' | 'pull' | 'equal'}
 */
export function decideMerge(localRecord, remoteRecord) {
  if (localRecord && !remoteRecord) return 'push';
  if (!localRecord && remoteRecord) return 'pull';
  if (!localRecord && !remoteRecord) return 'equal';

  const localTs = parseTimestampMs(localRecord.updated_at);
  const remoteTs = parseTimestampMs(remoteRecord.updated_at);
  const localVer = Number.isInteger(localRecord.version) ? localRecord.version : 1;
  const remoteVer = Number.isInteger(remoteRecord.version) ? remoteRecord.version : 1;

  if (remoteTs > localTs) return 'pull';
  if (localTs > remoteTs) return 'push';

  if (remoteVer > localVer) return 'pull';
  if (localVer > remoteVer) return 'push';

  // Desempate determinista si hubo borrado lógico en uno de los lados con idéntico timestamp
  if (remoteRecord.deleted_at && !localRecord.deleted_at) return 'pull';
  if (localRecord.deleted_at && !remoteRecord.deleted_at) return 'push';

  return 'equal';
}

/**
 * Prepara un registro local para upsert en Supabase aplicando lista blanca de columnas y user_id.
 */
export function toRemoteRow(tableName, localRecord, userId) {
  const columns = TABLE_COLUMNS[tableName];
  if (!columns) throw new Error(`Tabla de sincronización desconocida: ${tableName}`);

  const row = { user_id: userId };
  for (const col of columns) {
    if (localRecord[col] !== undefined) {
      row[col] = localRecord[col];
    }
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

export class SyncService {
  constructor({
    client = supabaseClient,
    dbOps = { getAll, getById, putItem, putBatch },
    bus = eventBus
  } = {}) {
    this.client = client;
    this.dbOps = dbOps;
    this.bus = bus;

    this.state = 'local'; // 'local' | 'offline' | 'syncing' | 'synced' | 'error'
    this.lastSyncAt = null;
    this.lastError = null;
    this._inFlight = null;
    this._debounceTimer = null;
    this._pollInterval = null;
    this._isApplyingRemote = false;
    this._started = false;
  }

  getStatus() {
    return {
      state: this.state,
      isAuthenticated: this.client.isAuthenticated(),
      user: this.client.getUser(),
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError
    };
  }

  _emitState(state, error = null) {
    this.state = state;
    this.lastError = error ? (error.message || String(error)) : null;
    this.bus.emit('sync:state', this.getStatus());
  }

  /**
   * Inicia listeners automáticos de mutaciones locales, conectividad, visibilidad y sondeo suave.
   */
  startAutoSync() {
    if (this._started) return;
    this._started = true;

    const triggerDebouncedSync = () => {
      if (this._isApplyingRemote || !this.client.isAuthenticated()) return;
      if (this._debounceTimer) clearTimeout(this._debounceTimer);
      this._debounceTimer = setTimeout(() => {
        this.syncAll().catch(() => {});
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
        if (this.client.isAuthenticated()) this.syncAll().catch(() => {});
        else this._emitState('local');
      });
      window.addEventListener('offline', () => {
        this._emitState('offline');
      });
      window.addEventListener('focus', () => {
        if (this.client.isAuthenticated() && navigator.onLine) {
          this.syncAll().catch(() => {});
        }
      });
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.client.isAuthenticated() && navigator.onLine) {
          this.syncAll().catch(() => {});
        }
      });
    }

    // Sondeo ligero cada 15 segundos solo si la pestaña está visible y hay sesión activa
    this._pollInterval = setInterval(() => {
      const isVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
      const isOnline = typeof navigator === 'undefined' || navigator.onLine;
      if (isVisible && isOnline && this.client.isAuthenticated() && !this._inFlight) {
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
   * @returns {Promise<{ pushed: number, pulled: number, skipped: boolean }>}
   */
  async syncAll() {
    if (!this.client.isAuthenticated()) {
      this._emitState('local');
      return { pushed: 0, pulled: 0, skipped: true };
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this._emitState('offline');
      return { pushed: 0, pulled: 0, skipped: true };
    }

    if (this._inFlight) {
      return await this._inFlight;
    }

    this._inFlight = this._runSyncInternal();
    try {
      return await this._inFlight;
    } finally {
      this._inFlight = null;
    }
  }

  async _runSyncInternal() {
    this._emitState('syncing');
    let totalPushed = 0;
    let totalPulled = 0;
    const changedEvents = new Set();

    try {
      const session = await this.client.ensureValidSession();
      if (!session || !session.user?.id) {
        this._emitState('local');
        return { pushed: 0, pulled: 0, skipped: true };
      }

      const userId = session.user.id;

      // 1. Sincronizar las 7 tablas financieras
      for (const entry of SYNC_TABLES) {
        const [localItems, remoteRows] = await Promise.all([
          this.dbOps.getAll(entry.store),
          this.client.fetchTable(entry.table)
        ]);

        const localMap = new Map(localItems.map(item => [item.id, item]));
        const remoteMap = new Map(remoteRows.map(row => [row.id, row]));
        const allIds = new Set([...localMap.keys(), ...remoteMap.keys()]);

        const toPush = [];
        const toPull = [];

        for (const id of allIds) {
          const localRec = localMap.get(id) || null;
          const remoteRow = remoteMap.get(id) || null;
          const decision = decideMerge(localRec, remoteRow);

          if (decision === 'push') {
            toPush.push(toRemoteRow(entry.table, localRec, userId));
          } else if (decision === 'pull') {
            toPull.push(toLocalRecord(entry.table, remoteRow));
          }
        }

        if (toPush.length > 0) {
          await this.client.upsertRows(entry.table, toPush, 'user_id,id');
          totalPushed += toPush.length;
        }

        if (toPull.length > 0) {
          await this.dbOps.putBatch(entry.store, toPull);
          totalPulled += toPull.length;
          changedEvents.add(entry.event);
        }
      }

      // 2. Sincronizar perfil del espacio (workspace_profiles)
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
      } else if (profileDecision === 'pull' && remoteProfile) {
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

      return { pushed: totalPushed, pulled: totalPulled, skipped: false };
    } catch (err) {
      console.error('[SyncService] Error de sincronización:', err);
      this._emitState('error', err);
      throw err;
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
