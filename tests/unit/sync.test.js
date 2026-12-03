/**
 * Mi Espacio 2027 - Pruebas Unitarias del Motor de Sincronización Bidireccional (Fase 2)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SyncService,
  decideMerge,
  toRemoteRow,
  toLocalRecord,
  SYNC_TABLES,
  ALL_CLOUD_TABLES,
  PENDING_DELETES_STORAGE_KEY
} from '../../src/sync/sync.service.js';
import { SupabaseClient } from '../../src/sync/supabase.client.js';
import { STORES } from '../../src/database/schemas.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
    keys() { return Array.from(map.keys()); }
  };
}

function createMockBus() {
  const listeners = new Map();
  const emitted = [];
  return {
    emitted,
    on(ev, cb) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(cb);
    },
    emit(ev, payload) {
      emitted.push({ ev, payload });
      for (const cb of (listeners.get(ev) || [])) cb(payload);
    }
  };
}

describe('Motor de Sincronización Bidireccional (sync.service.js)', () => {
  it('1. decideMerge resuelve correctamente push, pull, equal, versiones y lápidas (deleted_at)', () => {
    assert.equal(decideMerge({ id: '1', updated_at: '2026-12-01T10:00:00Z', version: 1 }, null), 'push');
    assert.equal(decideMerge(null, { id: '1', updated_at: '2026-12-01T10:00:00Z', version: 1 }), 'pull');

    // Remoto más reciente gana (pull)
    assert.equal(
      decideMerge(
        { id: '1', updated_at: '2026-12-01T10:00:00Z', version: 1 },
        { id: '1', updated_at: '2026-12-01T10:05:00Z', version: 2 }
      ),
      'pull'
    );

    // Local más reciente gana (push)
    assert.equal(
      decideMerge(
        { id: '1', updated_at: '2026-12-01T12:00:00Z', version: 3 },
        { id: '1', updated_at: '2026-12-01T10:05:00Z', version: 2 }
      ),
      'push'
    );

    // Mismo timestamp, mayor versión gana
    assert.equal(
      decideMerge(
        { id: '1', updated_at: '2026-12-01T10:00:00Z', version: 2 },
        { id: '1', updated_at: '2026-12-01T10:00:00Z', version: 3 }
      ),
      'pull'
    );

    // Estado idéntico -> equal
    assert.equal(
      decideMerge(
        { id: '1', updated_at: '2026-12-01T10:00:00Z', version: 2, deleted_at: null },
        { id: '1', updated_at: '2026-12-01T10:00:00Z', version: 2, deleted_at: null }
      ),
      'equal'
    );
  });

  it('2. toRemoteRow aplica lista blanca de columnas y toLocalRecord normaliza enteros *_cents', () => {
    const localAccount = {
      id: 'acc-1',
      name: 'BCP',
      type: 'bank_checking',
      currency: 'PEN',
      initial_balance_cents: 100000,
      current_balance_cents: 120000,
      projected_balance_cents: 120000,
      credit_limit_cents: 0,
      include_in_net: true,
      is_active: true,
      version: 2,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-02T00:00:00Z',
      deleted_at: null,
      // Campo solo de UI que NO debe enviarse a Postgres
      available_balance_cents: 120000
    };

    const remote = toRemoteRow('accounts', localAccount, 'user-uuid-1');
    assert.equal(remote.user_id, 'user-uuid-1');
    assert.equal('available_balance_cents' in remote, false);
    assert.equal(remote.current_balance_cents, 120000);

    // Simular retorno de Postgres con bigint serializado como string o número
    const backToLocal = toLocalRecord('accounts', { ...remote, current_balance_cents: '120000', version: '2' });
    assert.equal('user_id' in backToLocal, false);
    assert.equal(Number.isInteger(backToLocal.current_balance_cents), true);
    assert.equal(backToLocal.current_balance_cents, 120000);
    assert.equal(backToLocal.version, 2);
  });

  it('3. syncAll converge bidireccionalmente datos creados en celular y PC sin sobrescribir cambios más recientes', async () => {
    // Base local (PC) tiene cuenta A más reciente y gasto local tx-pc
    const localStores = new Map();
    for (const t of SYNC_TABLES) localStores.set(t.store, new Map());
    localStores.set(STORES.SYSTEM_METADATA, new Map());

    localStores.get(STORES.ACCOUNTS).set('acc-1', {
      id: 'acc-1',
      name: 'BCP Editado en PC',
      type: 'bank_checking',
      currency: 'PEN',
      initial_balance_cents: 50000,
      current_balance_cents: 75000,
      projected_balance_cents: 75000,
      credit_limit_cents: 0,
      include_in_net: true,
      is_active: true,
      version: 3,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-02T15:00:00Z',
      deleted_at: null
    });

    // Base remota (Celular ya subió) tiene cuenta A más antigua y cuenta B nueva creada en celular
    const remoteTables = new Map();
    for (const t of SYNC_TABLES) remoteTables.set(t.table, new Map());
    remoteTables.set('workspace_profiles', new Map());

    remoteTables.get('accounts').set('acc-1', {
      user_id: 'usr-1',
      id: 'acc-1',
      name: 'BCP Antiguo',
      type: 'bank_checking',
      currency: 'PEN',
      initial_balance_cents: 50000,
      current_balance_cents: 50000,
      projected_balance_cents: 50000,
      credit_limit_cents: 0,
      include_in_net: true,
      is_active: true,
      version: 1,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-02T10:00:00Z',
      deleted_at: null
    });
    remoteTables.get('accounts').set('acc-mobile', {
      user_id: 'usr-1',
      id: 'acc-mobile',
      name: 'Yape Celular',
      type: 'digital_wallet',
      currency: 'PEN',
      initial_balance_cents: 20000,
      current_balance_cents: 20000,
      projected_balance_cents: 20000,
      credit_limit_cents: 0,
      include_in_net: true,
      is_active: true,
      version: 1,
      created_at: '2026-12-02T14:00:00Z',
      updated_at: '2026-12-02T14:00:00Z',
      deleted_at: null
    });

    const dbOps = {
      getAll: async (store) => Array.from(localStores.get(store).values()),
      getById: async (store, key) => localStores.get(store).get(key) || null,
      putItem: async (store, item) => { localStores.get(store).set(item.key || item.id, item); },
      putBatch: async (store, items) => {
        for (const item of items) localStores.get(store).set(item.id, item);
      }
    };

    const mockClient = {
      isAuthenticated: () => true,
      getUser: () => ({ id: 'usr-1', email: 'daniel@test.com' }),
      ensureValidSession: async () => ({ access_token: 'jwt', user: { id: 'usr-1', email: 'daniel@test.com' } }),
      fetchTable: async (table) => Array.from(remoteTables.get(table).values()),
      upsertRows: async (table, rows) => {
        for (const r of rows) remoteTables.get(table).set(r.id || r.user_id, r);
      }
    };

    const bus = createMockBus();
    const sync = new SyncService({ client: mockClient, dbOps, bus });

    const res = await sync.syncAll();
    assert.equal(res.pushed, 1, 'Debe subir acc-1 editada más recientemente en PC');
    assert.equal(res.pulled, 1, 'Debe bajar acc-mobile creada en el celular');

    // Verificar convergencia total en ambos lados
    assert.equal(remoteTables.get('accounts').get('acc-1').name, 'BCP Editado en PC');
    assert.equal(remoteTables.get('accounts').get('acc-1').current_balance_cents, 75000);
    assert.equal(localStores.get(STORES.ACCOUNTS).get('acc-mobile').name, 'Yape Celular');
    assert.equal(localStores.get(STORES.ACCOUNTS).get('acc-mobile').current_balance_cents, 20000);
    assert.equal(sync.getStatus().state, 'synced');
  });

  it('4. Eliminación individual envía DELETE inmediato a Supabase y jamás resucita en pulls posteriores (incluso con clock skew)', async () => {
    const localStores = new Map();
    for (const t of SYNC_TABLES) localStores.set(t.store, new Map());
    localStores.set(STORES.SYSTEM_METADATA, new Map());

    const remoteTables = new Map();
    for (const t of SYNC_TABLES) remoteTables.set(t.table, new Map());
    remoteTables.set('workspace_profiles', new Map());

    // Registro remoto con reloj adelantado (+10 min) para simular clock skew del servidor
    const txRemote = {
      user_id: 'usr-1',
      id: 'tx-del-1',
      type: 'expense',
      amount_cents: 1500,
      account_id: 'acc-1',
      destination_account_id: null,
      category_id: 'cat-1',
      status: 'cleared',
      operation_date: '2026-12-02',
      description: 'Pollo a la brasa',
      accounting_nature: 'operating',
      is_budgetable: true,
      metadata: null,
      version: 1,
      created_at: '2026-12-02T10:00:00Z',
      updated_at: '2026-12-02T10:10:00Z',
      deleted_at: null
    };
    remoteTables.get('transactions').set('tx-del-1', txRemote);

    // Local ya fue marcado con deleted_at (con reloj local más antiguo)
    localStores.get(STORES.TRANSACTIONS).set('tx-del-1', {
      ...txRemote,
      updated_at: '2026-12-02T10:01:00Z',
      deleted_at: '2026-12-02T10:01:00Z',
      version: 2
    });

    // También probamos cuenta y deuda + cuota
    remoteTables.get('accounts').set('acc-del', { user_id: 'usr-1', id: 'acc-del', name: 'Temporal', type: 'cash', currency: 'PEN', initial_balance_cents: 0, current_balance_cents: 0, projected_balance_cents: 0, credit_limit_cents: 0, include_in_net: true, is_active: true, version: 1, created_at: '2026-12-02T10:00:00Z', updated_at: '2026-12-02T10:00:00Z', deleted_at: null });
    localStores.get(STORES.ACCOUNTS).set('acc-del', { id: 'acc-del', name: 'Temporal', deleted_at: '2026-12-02T10:01:00Z', updated_at: '2026-12-02T10:01:00Z', version: 2 });

    const deletedCalls = [];
    const dbOps = {
      getAll: async (store) => Array.from(localStores.get(store).values()),
      getById: async (store, key) => localStores.get(store).get(key) || null,
      putItem: async (store, item) => { localStores.get(store).set(item.key || item.id, item); },
      putBatch: async (store, items) => { for (const item of items) localStores.get(store).set(item.id, item); }
    };

    const mockClient = {
      isAuthenticated: () => true,
      getUser: () => ({ id: 'usr-1' }),
      ensureValidSession: async () => ({ access_token: 'jwt', user: { id: 'usr-1' } }),
      fetchTable: async (table) => Array.from(remoteTables.get(table).values()),
      upsertRows: async (table, rows) => { for (const r of rows) remoteTables.get(table).set(r.id || r.user_id, r); },
      deleteRowsByIds: async (table, ids) => {
        deletedCalls.push({ table, ids: [...ids] });
        for (const id of ids) remoteTables.get(table).delete(id);
      }
    };

    const storage = createMemoryStorage();
    const bus = createMockBus();
    const sync = new SyncService({ client: mockClient, dbOps, bus, storage });

    // Verificar decideMerge: borrado local nunca devuelve pull
    assert.equal(decideMerge(localStores.get(STORES.TRANSACTIONS).get('tx-del-1'), txRemote), 'delete_remote');

    // Simular eliminación inmediata
    await sync.deleteRemoteRecords('transactions', ['tx-del-1']);
    await sync.deleteRemoteRecords('accounts', ['acc-del']);

    assert.equal(remoteTables.get('transactions').has('tx-del-1'), false, 'Debe haberse borrado en Supabase inmediatamente');
    assert.equal(remoteTables.get('accounts').has('acc-del'), false, 'La cuenta debe haberse borrado en Supabase inmediatamente');
    assert.equal(sync.getPendingDeletes().length, 0, 'La cola debe quedar vacía tras confirmar DELETE');

    // Ejecutar el siguiente ciclo de pull (15s) -> NO debe resucitar ni re-subir el registro
    const res = await sync.syncAll();
    assert.equal(res.pushed, 0, 'No debe volver a subir registros eliminados');
    assert.equal(res.pulled, 0, 'No debe volver a descargar registros eliminados');
    assert.equal(remoteTables.get('transactions').has('tx-del-1'), false);
    assert.equal(deletedCalls.length >= 2, true);
  });

  it('5. Cola persistente pending_deletes impide el pull si DELETE falla y borra ANTES del pull al recuperarse', async () => {
    const localStores = new Map();
    for (const t of SYNC_TABLES) localStores.set(t.store, new Map());
    localStores.set(STORES.SYSTEM_METADATA, new Map());

    const remoteTables = new Map();
    for (const t of SYNC_TABLES) remoteTables.set(t.table, new Map());
    remoteTables.set('workspace_profiles', new Map());

    remoteTables.get('budgets').set('b-1', {
      user_id: 'usr-1',
      id: 'b-1',
      category_id: 'cat-1',
      month_year: '2026-12',
      limit_cents: 50000,
      notes: '',
      version: 1,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-02T12:00:00Z',
      deleted_at: null
    });

    let failDelete = true;
    let fetchCalls = 0;

    const dbOps = {
      getAll: async (store) => Array.from(localStores.get(store).values()),
      getById: async (store, key) => localStores.get(store).get(key) || null,
      putItem: async (store, item) => { localStores.get(store).set(item.key || item.id, item); },
      putBatch: async (store, items) => { for (const item of items) localStores.get(store).set(item.id, item); }
    };

    const mockClient = {
      isAuthenticated: () => true,
      getUser: () => ({ id: 'usr-1' }),
      ensureValidSession: async () => ({ access_token: 'jwt', user: { id: 'usr-1' } }),
      fetchTable: async (table) => {
        fetchCalls++;
        return Array.from(remoteTables.get(table).values());
      },
      upsertRows: async () => {},
      deleteRowsByIds: async (table, ids) => {
        if (failDelete) throw new Error('Red caída');
        for (const id of ids) remoteTables.get(table).delete(id);
      }
    };

    const storage = createMemoryStorage();
    const bus = createMockBus();
    const sync = new SyncService({ client: mockClient, dbOps, bus, storage });

    // Intento 1: DELETE falla -> queda persistido en storage
    await sync.deleteRemoteRecords('budgets', ['b-1']);
    assert.equal(sync.getPendingDeletes().length, 1);
    assert.ok(storage.getItem(PENDING_DELETES_STORAGE_KEY), 'La cola debe persistirse en localStorage');

    // Un pull mientras DELETE sigue fallando debe abortarse ANTES de llamar fetchTable
    await assert.rejects(() => sync.syncAll(), /Red caída/);
    assert.equal(fetchCalls, 0, 'No debe hacer pull mientras haya DELETE pendientes sin confirmar');
    assert.equal(localStores.get(STORES.BUDGETS).has('b-1'), false);

    // Intento 2: vuelve la red -> syncAll vacía el DELETE primero y luego hace pull limpio
    failDelete = false;
    const res = await sync.syncAll();
    assert.equal(res.deleted, 1);
    assert.equal(res.pulled, 0);
    assert.equal(remoteTables.get('budgets').has('b-1'), false);
    assert.equal(localStores.get(STORES.BUDGETS).has('b-1'), false);
    assert.equal(storage.getItem(PENDING_DELETES_STORAGE_KEY), null);
  });

  it('6. clearAllData borra todas las tablas en Supabase, vacía IndexedDB y limpia localStorage dejando 0 registros al recargar', async () => {
    const localStores = new Map();
    for (const t of SYNC_TABLES) localStores.set(t.store, new Map());
    localStores.set(STORES.SYSTEM_METADATA, new Map());

    const remoteTables = new Map();
    for (const table of ALL_CLOUD_TABLES) remoteTables.set(table, new Map());

    // Poblar datos en local y remoto
    localStores.get(STORES.ACCOUNTS).set('acc-1', { id: 'acc-1', name: 'Yape' });
    localStores.get(STORES.TRANSACTIONS).set('tx-1', { id: 'tx-1', description: 'Café' });
    remoteTables.get('accounts').set('acc-1', { user_id: 'usr-1', id: 'acc-1', name: 'Yape' });
    remoteTables.get('transactions').set('tx-1', { user_id: 'usr-1', id: 'tx-1', description: 'Café' });
    remoteTables.get('savings_goals').set('goal-1', { user_id: 'usr-1', id: 'goal-1', name: 'Viaje' });
    remoteTables.get('workspace_profiles').set('usr-1', { user_id: 'usr-1', title: 'Mi Espacio' });

    const deletedTablesOrder = [];
    const dbOps = {
      getAll: async (store) => Array.from(localStores.get(store).values()),
      getById: async (store, key) => localStores.get(store).get(key) || null,
      putItem: async (store, item) => { localStores.get(store).set(item.key || item.id, item); },
      putBatch: async (store, items) => { for (const item of items) localStores.get(store).set(item.id, item); },
      clearAllStores: async () => {
        for (const map of localStores.values()) map.clear();
      }
    };

    const mockClient = {
      isAuthenticated: () => true,
      getUser: () => ({ id: 'usr-1' }),
      ensureValidSession: async () => ({ access_token: 'jwt', user: { id: 'usr-1' } }),
      fetchTable: async (table) => Array.from(remoteTables.get(table).values()),
      upsertRows: async () => {},
      deleteRowsByIds: async () => {},
      deleteAllUserRows: async (table) => {
        deletedTablesOrder.push(table);
        remoteTables.get(table).clear();
      }
    };

    const storage = createMemoryStorage({
      mi_espacio_2027_supabase_session: JSON.stringify({ access_token: 'jwt', user: { id: 'usr-1' } }),
      mi_espacio_2027_pending_deletes: JSON.stringify([{ table: 'transactions', id: 'tx-old' }]),
      custom_residual_key: 'should-be-cleared'
    });

    const bus = createMockBus();
    const sync = new SyncService({ client: mockClient, dbOps, bus, storage });

    const wipeRes = await sync.clearAllData({ preserveSession: true });
    assert.equal(wipeRes.cloudCleared, true);
    assert.deepEqual(deletedTablesOrder, ALL_CLOUD_TABLES);

    // Verificar 0 registros en remoto y local
    for (const table of ALL_CLOUD_TABLES) {
      assert.equal(remoteTables.get(table).size, 0, `Tabla remota ${table} debe quedar vacía`);
    }
    for (const [store, map] of localStores.entries()) {
      assert.equal(map.size, 0, `Store local ${store} debe quedar vacío`);
    }

    // Verificar localStorage limpiado (conservando solo la sesión activa)
    assert.equal(storage.getItem('custom_residual_key'), null);
    assert.equal(storage.getItem(PENDING_DELETES_STORAGE_KEY), null);
    assert.ok(storage.getItem('mi_espacio_2027_supabase_session'));

    // Simular recarga de página: nuevo SyncService hace syncAll() -> 0 pushed, 0 pulled, 100% vacío
    const reloadedSync = new SyncService({ client: mockClient, dbOps, bus: createMockBus(), storage });
    const afterReload = await reloadedSync.syncAll();
    assert.equal(afterReload.pushed, 0);
    assert.equal(afterReload.pulled, 0);
    assert.equal(localStores.get(STORES.TRANSACTIONS).size, 0);
    assert.equal(localStores.get(STORES.ACCOUNTS).size, 0);
  });

  it('7. SupabaseClient envía peticiones HTTP DELETE exactas con filtro user_id para deleteRow, deleteRowsByIds y deleteAllUserRows', async () => {
    const requests = [];
    const mockFetch = async (url, init) => {
      requests.push({ url, method: init.method, headers: init.headers });
      return { ok: true, status: 204, json: async () => null };
    };

    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const storage = createMemoryStorage({
      mi_espacio_2027_supabase_session: JSON.stringify({
        access_token: 'test-jwt',
        refresh_token: 'test-refresh',
        expires_at: futureExp,
        user: { id: 'user-uuid-99' }
      })
    });

    const client = new SupabaseClient({
      url: 'https://demo.supabase.co',
      publishableKey: 'pk_test',
      fetchFn: mockFetch,
      storage
    });

    await client.deleteRow('transactions', 'tx-123');
    await client.deleteRowsByIds('debt_installments', ['inst-1', 'inst-2']);
    await client.deleteAllUserRows('accounts');

    assert.equal(requests.length, 3);
    assert.equal(requests[0].method, 'DELETE');
    assert.equal(requests[0].url, 'https://demo.supabase.co/rest/v1/transactions?id=eq.tx-123&user_id=eq.user-uuid-99');
    assert.equal(requests[0].headers.Authorization, 'Bearer test-jwt');

    assert.equal(requests[1].method, 'DELETE');
    assert.equal(requests[1].url, 'https://demo.supabase.co/rest/v1/debt_installments?id=in.(inst-1,inst-2)&user_id=eq.user-uuid-99');

    assert.equal(requests[2].method, 'DELETE');
    assert.equal(requests[2].url, 'https://demo.supabase.co/rest/v1/accounts?user_id=eq.user-uuid-99');
  });

  it('8. Al anular una transferencia (transaction:voided), revierte ambos saldos (+origen, -destino) y los sube a Supabase antes del pull (incluso con clock skew)', async () => {
    const localStores = new Map();
    for (const t of SYNC_TABLES) localStores.set(t.store, new Map());
    localStores.set(STORES.SYSTEM_METADATA, new Map());

    const remoteTables = new Map();
    for (const t of SYNC_TABLES) remoteTables.set(t.table, new Map());
    remoteTables.set('workspace_profiles', new Map());

    // Estado post-transferencia (Yape -> Lemon Cash por S/ 1.00 = 100¢) con reloj del servidor adelantado (+5 min)
    const futureServerTs = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const monotonicAfterVoidTs = new Date(Date.parse(futureServerTs) + 1).toISOString();

    // En Supabase todavía están los saldos antes de la anulación y la transferencia activa
    remoteTables.get('accounts').set('acc-yape', {
      user_id: 'usr-1', id: 'acc-yape', name: 'Yape', type: 'digital_wallet', currency: 'PEN',
      initial_balance_cents: 236, current_balance_cents: 136, projected_balance_cents: 136, credit_limit_cents: 0,
      include_in_net: true, is_active: true, version: 5, created_at: '2026-12-01T00:00:00Z', updated_at: futureServerTs, deleted_at: null
    });
    remoteTables.get('accounts').set('acc-lemon', {
      user_id: 'usr-1', id: 'acc-lemon', name: 'Lemon Cash', type: 'digital_wallet', currency: 'PEN',
      initial_balance_cents: 30450, current_balance_cents: 30550, projected_balance_cents: 30550, credit_limit_cents: 0,
      include_in_net: true, is_active: true, version: 5, created_at: '2026-12-01T00:00:00Z', updated_at: futureServerTs, deleted_at: null
    });
    remoteTables.get('transactions').set('tx-tr-1', {
      user_id: 'usr-1', id: 'tx-tr-1', type: 'transfer', amount_cents: 100,
      account_id: 'acc-yape', destination_account_id: 'acc-lemon', category_id: null,
      status: 'cleared', operation_date: '2026-12-02', description: 'Transferencia Yape → Lemon Cash (OCR)',
      accounting_nature: 'operating', is_budgetable: false, metadata: null,
      version: 1, created_at: futureServerTs, updated_at: futureServerTs, deleted_at: null
    });

    // Local ya aplicó voidTransaction (Yape: 136 + 100 = 236; Lemon Cash: 30550 - 100 = 30450)
    localStores.get(STORES.ACCOUNTS).set('acc-yape', {
      id: 'acc-yape', name: 'Yape', type: 'digital_wallet', currency: 'PEN',
      initial_balance_cents: 236, current_balance_cents: 236, projected_balance_cents: 236, credit_limit_cents: 0,
      include_in_net: true, is_active: true, version: 6, created_at: '2026-12-01T00:00:00Z', updated_at: monotonicAfterVoidTs, deleted_at: null
    });
    localStores.get(STORES.ACCOUNTS).set('acc-lemon', {
      id: 'acc-lemon', name: 'Lemon Cash', type: 'digital_wallet', currency: 'PEN',
      initial_balance_cents: 30450, current_balance_cents: 30450, projected_balance_cents: 30450, credit_limit_cents: 0,
      include_in_net: true, is_active: true, version: 6, created_at: '2026-12-01T00:00:00Z', updated_at: monotonicAfterVoidTs, deleted_at: null
    });
    localStores.get(STORES.TRANSACTIONS).set('tx-tr-1', {
      id: 'tx-tr-1', type: 'transfer', amount_cents: 100,
      account_id: 'acc-yape', destination_account_id: 'acc-lemon', category_id: null,
      status: 'cleared', operation_date: '2026-12-02', description: 'Transferencia Yape → Lemon Cash (OCR)',
      accounting_nature: 'operating', is_budgetable: false, metadata: null,
      version: 2, created_at: futureServerTs, updated_at: monotonicAfterVoidTs, deleted_at: monotonicAfterVoidTs
    });

    const callOrder = [];
    const dbOps = {
      getAll: async (store) => Array.from(localStores.get(store).values()),
      getById: async (store, key) => localStores.get(store).get(key) || null,
      putItem: async (store, item) => { localStores.get(store).set(item.key || item.id, item); },
      putBatch: async (store, items) => { for (const item of items) localStores.get(store).set(item.id, item); }
    };

    const mockClient = {
      isAuthenticated: () => true,
      getUser: () => ({ id: 'usr-1' }),
      ensureValidSession: async () => ({ access_token: 'jwt', user: { id: 'usr-1' } }),
      fetchTable: async (table) => {
        callOrder.push(`fetch:${table}`);
        return Array.from(remoteTables.get(table).values());
      },
      upsertRows: async (table, rows) => {
        callOrder.push(`upsert:${table}:${rows.map(r => r.id).sort().join(',')}`);
        for (const r of rows) remoteTables.get(table).set(r.id || r.user_id, r);
      },
      deleteRowsByIds: async (table, ids) => {
        callOrder.push(`delete:${table}:${ids.join(',')}`);
        for (const id of ids) remoteTables.get(table).delete(id);
      }
    };

    const bus = createMockBus();
    const storage = createMemoryStorage();
    const sync = new SyncService({ client: mockClient, dbOps, bus, storage });

    // Ejecutar exactamente lo que dispara el listener transaction:voided
    await sync.deleteRemoteRecords('transactions', ['tx-tr-1'], {
      pushAccounts: ['acc-yape', 'acc-lemon'],
      syncAfter: true
    });

    // Verificar orden estricto: DELETE tx -> UPSERT ambas cuentas -> luego pull/sync
    assert.equal(callOrder[0], 'delete:transactions:tx-tr-1');
    assert.equal(callOrder[1], 'upsert:accounts:acc-lemon,acc-yape');

    // Verificar que AMBAS cuentas quedaron exactamente revertidas tanto en Supabase como en IndexedDB
    assert.equal(remoteTables.get('transactions').has('tx-tr-1'), false);
    assert.equal(remoteTables.get('accounts').get('acc-yape').current_balance_cents, 236);
    assert.equal(remoteTables.get('accounts').get('acc-lemon').current_balance_cents, 30450);
    assert.equal(localStores.get(STORES.ACCOUNTS).get('acc-yape').current_balance_cents, 236);
    assert.equal(localStores.get(STORES.ACCOUNTS).get('acc-lemon').current_balance_cents, 30450);

    // Patrimonio neto intacto: 236 + 30450 = 30686 (idéntico al estado previo a la transferencia: 136 + 30550 = 30686)
    const netRemote = remoteTables.get('accounts').get('acc-yape').current_balance_cents +
      remoteTables.get('accounts').get('acc-lemon').current_balance_cents;
    assert.equal(netRemote, 30686);
  });
});
