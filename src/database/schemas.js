/**
 * Mi Espacio 2027 - Esquemas y Definición de Versiones de IndexedDB
 * Preparado para evolución no destructiva, migraciones incrementales y sincronización.
 */

export const DB_NAME = 'MiEspacio2027_DB';
export const CURRENT_DB_VERSION = 1;

/**
 * Catálogo de almacenes de objetos (Object Stores)
 */
export const STORES = {
  ACCOUNTS: 'accounts',
  CATEGORIES: 'categories',
  TRANSACTIONS: 'transactions',
  BUDGETS: 'budgets',
  DEBTS: 'debts',
  DEBT_INSTALLMENTS: 'debt_installments',
  SAVINGS_GOALS: 'savings_goals',
  SAVINGS_CONTRIBUTIONS: 'savings_contributions',
  OUTBOX_MUTATIONS: 'outbox_mutations',
  SYNC_CONFLICTS: 'sync_conflicts',
  SYSTEM_METADATA: 'system_metadata'
};

/**
 * Matriz de migraciones por versión.
 * Permite actualizar la base de datos sin destruir datos existentes.
 */
export const MIGRATIONS = {
  1: (db) => {
    // 1. Cuentas Financieras
    if (!db.objectStoreNames.contains(STORES.ACCOUNTS)) {
      const store = db.createObjectStore(STORES.ACCOUNTS, { keyPath: 'id' });
      store.createIndex('idx_accounts_active', 'is_active', { unique: false });
      store.createIndex('idx_accounts_updated', 'updated_at', { unique: false });
    }

    // 2. Categorías
    if (!db.objectStoreNames.contains(STORES.CATEGORIES)) {
      const store = db.createObjectStore(STORES.CATEGORIES, { keyPath: 'id' });
      store.createIndex('idx_categories_type', 'type', { unique: false });
      store.createIndex('idx_categories_parent', 'parent_id', { unique: false });
      store.createIndex('idx_categories_active', 'is_active', { unique: false });
    }

    // 3. Transacciones y Movimientos Contables (Importes en céntimos enteros)
    if (!db.objectStoreNames.contains(STORES.TRANSACTIONS)) {
      const store = db.createObjectStore(STORES.TRANSACTIONS, { keyPath: 'id' });
      store.createIndex('idx_tx_date', 'operation_date', { unique: false });
      store.createIndex('idx_tx_account', 'account_id', { unique: false });
      store.createIndex('idx_tx_category', 'category_id', { unique: false });
      store.createIndex('idx_tx_status', 'status', { unique: false });
      store.createIndex('idx_tx_updated', 'updated_at', { unique: false });
      store.createIndex('idx_tx_deleted', 'deleted_at', { unique: false });
    }

    // 4. Presupuestos Mensuales
    if (!db.objectStoreNames.contains(STORES.BUDGETS)) {
      const store = db.createObjectStore(STORES.BUDGETS, { keyPath: 'id' });
      store.createIndex('idx_budgets_month', 'month_year', { unique: false });
      store.createIndex('idx_budgets_category', 'category_id', { unique: false });
    }

    // 5. Deudas y Compromisos
    if (!db.objectStoreNames.contains(STORES.DEBTS)) {
      const store = db.createObjectStore(STORES.DEBTS, { keyPath: 'id' });
      store.createIndex('idx_debts_status', 'status', { unique: false });
      store.createIndex('idx_debts_type', 'type', { unique: false });
    }

    // 6. Cuotas de Deudas
    if (!db.objectStoreNames.contains(STORES.DEBT_INSTALLMENTS)) {
      const store = db.createObjectStore(STORES.DEBT_INSTALLMENTS, { keyPath: 'id' });
      store.createIndex('idx_installments_debt', 'debt_id', { unique: false });
      store.createIndex('idx_installments_due', 'due_date', { unique: false });
      store.createIndex('idx_installments_status', 'status', { unique: false });
    }

    // 7. Metas de Ahorro
    if (!db.objectStoreNames.contains(STORES.SAVINGS_GOALS)) {
      const store = db.createObjectStore(STORES.SAVINGS_GOALS, { keyPath: 'id' });
      store.createIndex('idx_goals_status', 'status', { unique: false });
    }

    // 8. Cola de Mutaciones Locales (Outbox para sincronización remota futura)
    if (!db.objectStoreNames.contains(STORES.OUTBOX_MUTATIONS)) {
      const store = db.createObjectStore(STORES.OUTBOX_MUTATIONS, { keyPath: 'id' });
      store.createIndex('idx_outbox_timestamp', 'client_timestamp', { unique: false });
      store.createIndex('idx_outbox_entity', 'entity', { unique: false });
    }

    // 9. Registro de Conflictos de Sincronización
    if (!db.objectStoreNames.contains(STORES.SYNC_CONFLICTS)) {
      const store = db.createObjectStore(STORES.SYNC_CONFLICTS, { keyPath: 'id' });
      store.createIndex('idx_conflicts_status', 'status', { unique: false });
      store.createIndex('idx_conflicts_entity', 'entity', { unique: false });
    }

    // 10. Metadatos del Sistema (Versión de esquema, fecha de último sync, dispositivo)
    if (!db.objectStoreNames.contains(STORES.SYSTEM_METADATA)) {
      db.createObjectStore(STORES.SYSTEM_METADATA, { keyPath: 'key' });
    }
  }
};
