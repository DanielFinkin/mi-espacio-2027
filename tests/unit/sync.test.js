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
  SYNC_TABLES
} from '../../src/sync/sync.service.js';
import { STORES } from '../../src/database/schemas.js';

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
});
