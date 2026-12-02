import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DB_NAME, CURRENT_DB_VERSION, STORES, MIGRATIONS } from '../../src/database/schemas.js';

describe('Auditoría de Esquemas de IndexedDB (src/database/schemas.js)', () => {
  it('define el nombre y la versión base correcta', () => {
    assert.equal(DB_NAME, 'MiEspacio2027_DB');
    assert.equal(CURRENT_DB_VERSION, 1);
  });

  it('declara todos los almacenes de objetos requeridos por la arquitectura', () => {
    const requiredStores = [
      'accounts',
      'categories',
      'transactions',
      'budgets',
      'debts',
      'debt_installments',
      'savings_goals',
      'outbox_mutations',
      'sync_conflicts',
      'system_metadata'
    ];

    for (const name of requiredStores) {
      assert.ok(
        Object.values(STORES).includes(name),
        `El catálogo STORES debe incluir "${name}"`
      );
    }
  });

  it('ejecuta la migración v1 creando todos los almacenes e índices de forma estructurada', () => {
    const mockCreatedStores = new Map();

    const mockDb = {
      objectStoreNames: {
        contains: (name) => mockCreatedStores.has(name)
      },
      createObjectStore: (name, options) => {
        const storeData = {
          name,
          options,
          indices: new Map()
        };
        const mockStore = {
          createIndex: (indexName, keyPath, indexOptions) => {
            storeData.indices.set(indexName, { keyPath, indexOptions });
          }
        };
        mockCreatedStores.set(name, storeData);
        return mockStore;
      }
    };

    // Ejecutar migración v1
    assert.equal(typeof MIGRATIONS[1], 'function');
    MIGRATIONS[1](mockDb);

    // 1. Verificar almacén accounts
    const accStore = mockCreatedStores.get(STORES.ACCOUNTS);
    assert.ok(accStore, 'accounts store creado');
    assert.equal(accStore.options.keyPath, 'id');
    assert.ok(accStore.indices.has('idx_accounts_active'));
    assert.ok(accStore.indices.has('idx_accounts_updated'));

    // 2. Verificar almacén transactions (libro contable)
    const txStore = mockCreatedStores.get(STORES.TRANSACTIONS);
    assert.ok(txStore, 'transactions store creado');
    assert.equal(txStore.options.keyPath, 'id');
    assert.ok(txStore.indices.has('idx_tx_date'));
    assert.ok(txStore.indices.has('idx_tx_account'));
    assert.ok(txStore.indices.has('idx_tx_category'));
    assert.ok(txStore.indices.has('idx_tx_status'));
    assert.ok(txStore.indices.has('idx_tx_deleted'));

    // 3. Verificar almacenes de sincronización futura
    const outboxStore = mockCreatedStores.get(STORES.OUTBOX_MUTATIONS);
    assert.ok(outboxStore, 'outbox_mutations store creado');
    assert.equal(outboxStore.options.keyPath, 'id');
    assert.ok(outboxStore.indices.has('idx_outbox_timestamp'));

    const conflictsStore = mockCreatedStores.get(STORES.SYNC_CONFLICTS);
    assert.ok(conflictsStore, 'sync_conflicts store creado');
    assert.equal(conflictsStore.options.keyPath, 'id');

    // 4. Verificar almacén de metadatos del sistema
    const metaStore = mockCreatedStores.get(STORES.SYSTEM_METADATA);
    assert.ok(metaStore, 'system_metadata store creado');
    assert.equal(metaStore.options.keyPath, 'key');
  });

  it('garantiza idempotencia: si un almacén ya existe, no intenta recrearlo', () => {
    // Si accounts ya existe
    const mockDb = {
      objectStoreNames: {
        contains: (name) => name === STORES.ACCOUNTS
      },
      createObjectStore: (name) => {
        if (name === STORES.ACCOUNTS) {
          throw new Error('Error: Ya existe el almacén accounts');
        }
        return { createIndex: () => {} };
      }
    };

    // No debe lanzar error porque valida con contains()
    assert.doesNotThrow(() => {
      MIGRATIONS[1](mockDb);
    });
  });
});
