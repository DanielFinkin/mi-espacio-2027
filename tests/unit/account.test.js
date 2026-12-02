import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCOUNT_TYPES,
  createAccount,
  validateAccount,
  calculateAvailableBalance,
  calculateNetWorth,
  calculateProjectedNetWorth
} from '../../src/modules/finances/models/account.model.js';
import { AccountService } from '../../src/modules/finances/services/account.service.js';

describe('Modelo de Dominio de Cuentas (account.model.js)', () => {
  describe('Validación y Creación', () => {
    it('crea una cuenta válida con saldo inicial en céntimos enteros', () => {
      const account = createAccount({
        name: 'Sueldo BCP',
        type: ACCOUNT_TYPES.BANK_CHECKING,
        initial_balance_cents: 250050, // S/ 2,500.50
        currency: 'PEN',
        color: '#3B82F6',
        icon: '🏦'
      });

      assert.ok(account.id, 'Debe poseer un ID');
      assert.equal(account.name, 'Sueldo BCP');
      assert.equal(account.type, ACCOUNT_TYPES.BANK_CHECKING);
      assert.equal(account.initial_balance_cents, 250050);
      assert.equal(account.current_balance_cents, 250050);
      assert.equal(account.projected_balance_cents, 250050);
      assert.equal(account.version, 1);
      assert.equal(account.is_active, true);
      assert.equal(account.deleted_at, null);
    });

    it('permite cuentas con saldo inicial cero', () => {
      const account = createAccount({
        name: 'Billetera Nueva',
        type: ACCOUNT_TYPES.CASH,
        initial_balance_cents: 0
      });
      assert.equal(account.initial_balance_cents, 0);
      assert.equal(account.current_balance_cents, 0);
    });

    it('permite cuentas con saldo negativo (ej. tarjeta con deuda inicial)', () => {
      const account = createAccount({
        name: 'Tarjeta BBVA',
        type: ACCOUNT_TYPES.CREDIT_CARD,
        initial_balance_cents: -45000, // Deuda inicial de S/ 450.00
        credit_limit_cents: 300000     // Línea de S/ 3,000.00
      });
      assert.equal(account.initial_balance_cents, -45000);
      assert.equal(account.current_balance_cents, -45000);
      assert.equal(account.credit_limit_cents, 300000);
    });

    it('rechaza nombres vacíos o que solo contienen espacios', () => {
      assert.throws(() => validateAccount({
        name: '   ',
        type: ACCOUNT_TYPES.CASH,
        initial_balance_cents: 1000
      }), /nombre de la cuenta es obligatorio/);
    });

    it('rechaza nombres con más de 100 caracteres', () => {
      const longName = 'A'.repeat(101);
      assert.throws(() => validateAccount({
        name: longName,
        type: ACCOUNT_TYPES.CASH,
        initial_balance_cents: 1000
      }), /no puede exceder los 100 caracteres/);
    });

    it('rechaza tipos de cuenta no permitidos', () => {
      assert.throws(() => validateAccount({
        name: 'Caja Fuerte',
        type: 'tipo_inexistente',
        initial_balance_cents: 1000
      }), /Tipo de cuenta inválido/);
    });

    it('rechaza saldos con decimales que no sean enteros en céntimos', () => {
      assert.throws(() => validateAccount({
        name: 'Cuenta Error',
        type: ACCOUNT_TYPES.CASH,
        initial_balance_cents: 15.50 // Error: debe ser 1550
      }), /número entero en céntimos/);
    });

    it('rechaza límite de crédito negativo', () => {
      assert.throws(() => validateAccount({
        name: 'Tarjeta Error',
        type: ACCOUNT_TYPES.CREDIT_CARD,
        initial_balance_cents: 0,
        credit_limit_cents: -500
      }), /mayor o igual a 0/);
    });
  });

  describe('Cálculo de Saldo Disponible (calculateAvailableBalance)', () => {
    it('para cuentas bancarias/efectivo, el disponible es igual al saldo actual', () => {
      const acc = {
        type: ACCOUNT_TYPES.BANK_CHECKING,
        current_balance_cents: 120000 // S/ 1,200.00
      };
      assert.equal(calculateAvailableBalance(acc), 120000);
    });

    it('para tarjetas de crédito con línea, disponible = límite + saldo (deuda negativa)', () => {
      // Línea: S/ 3,000 (300000¢) y Deuda: S/ 500 (-50000¢) -> Disponible: S/ 2,500 (250000¢)
      const tarjeta = {
        type: ACCOUNT_TYPES.CREDIT_CARD,
        credit_limit_cents: 300000,
        current_balance_cents: -50000
      };
      assert.equal(calculateAvailableBalance(tarjeta), 250000);
    });

    it('para tarjetas de crédito con saldo a favor positivo, disponible supera la línea', () => {
      // Línea: S/ 2,000 (200000¢) y saldo a favor: S/ 100 (10000¢) -> Disponible: S/ 2,100 (210000¢)
      const tarjeta = {
        type: ACCOUNT_TYPES.CREDIT_CARD,
        credit_limit_cents: 200000,
        current_balance_cents: 10000
      };
      assert.equal(calculateAvailableBalance(tarjeta), 210000);
    });
  });

  describe('Cálculo de Patrimonio Neto (Reglas Contables de Inclusión)', () => {
    // 1. Cuenta activa incluida en patrimonio neto (+S/ 1,500.00)
    const cuentaActiva = {
      id: 'acc-activa-1',
      name: 'Cuenta Sueldo',
      type: ACCOUNT_TYPES.BANK_CHECKING,
      current_balance_cents: 150000,
      projected_balance_cents: 200000,
      is_active: true,
      deleted_at: null,
      include_in_net: true
    };

    // 2. Cuenta archivada con saldo positivo incluida en neto (+S/ 3,000.00)
    const cuentaArchivadaPositiva = {
      id: 'acc-archivada-pos',
      name: 'Ahorro Plazo Fijo Archivada',
      type: ACCOUNT_TYPES.BANK_SAVINGS,
      current_balance_cents: 300000,
      projected_balance_cents: 300000,
      is_active: false, // Archivada
      deleted_at: null,
      include_in_net: true
    };

    // 3. Cuenta archivada con saldo negativo incluida en neto (-S/ 500.00)
    const cuentaArchivadaNegativa = {
      id: 'acc-archivada-neg',
      name: 'Tarjeta Antigua Deuda',
      type: ACCOUNT_TYPES.CREDIT_CARD,
      current_balance_cents: -50000,
      projected_balance_cents: -50000,
      is_active: false, // Archivada con deuda
      deleted_at: null,
      include_in_net: true
    };

    // 4. Cuenta excluida mediante include_in_net = false (+S/ 10,000.00)
    const cuentaExcluida = {
      id: 'acc-excluida',
      name: 'Fondo de Inversión Aislado',
      type: ACCOUNT_TYPES.INVESTMENT,
      current_balance_cents: 1000000,
      projected_balance_cents: 1000000,
      is_active: true,
      deleted_at: null,
      include_in_net: false // Excluida del neto
    };

    // 5. Cuenta eliminada lógicamente (+S/ 9,999.00)
    const cuentaEliminada = {
      id: 'acc-eliminada',
      name: 'Cuenta Cerrada y Eliminada',
      type: ACCOUNT_TYPES.CASH,
      current_balance_cents: 999900,
      projected_balance_cents: 999900,
      is_active: false,
      deleted_at: '2026-11-20T10:00:00.000Z', // Soft delete
      include_in_net: true
    };

    it('1. una cuenta activa incluida en patrimonio neto suma correctamente', () => {
      const net = calculateNetWorth([cuentaActiva]);
      assert.equal(net, 150000);
    });

    it('2. una cuenta archivada con saldo positivo se incluye en patrimonio neto si include_in_net = true', () => {
      // 150000 + 300000 = 450000 céntimos (S/ 4,500.00)
      const net = calculateNetWorth([cuentaActiva, cuentaArchivadaPositiva]);
      assert.equal(net, 450000);
    });

    it('3. una cuenta archivada con saldo negativo se incluye en patrimonio neto restando la deuda', () => {
      // 150000 + 300000 + (-50000) = 400000 céntimos (S/ 4,000.00)
      const net = calculateNetWorth([cuentaActiva, cuentaArchivadaPositiva, cuentaArchivadaNegativa]);
      assert.equal(net, 400000);
    });

    it('4. una cuenta con include_in_net = false se excluye del patrimonio neto independientemente de su saldo', () => {
      const netConExcluida = calculateNetWorth([cuentaActiva, cuentaExcluida]);
      assert.equal(netConExcluida, 150000, 'El millón de céntimos no debe sumarse');
    });

    it('5. una cuenta eliminada lógicamente (deleted_at) se excluye siempre del patrimonio neto', () => {
      const netConEliminada = calculateNetWorth([cuentaActiva, cuentaEliminada]);
      assert.equal(netConEliminada, 150000, 'La cuenta eliminada no debe alterar el neto');
    });

    it('6. el patrimonio neto antes y después de archivar una cuenta es idéntico', () => {
      const cuentaAArchivar = {
        id: 'acc-temp',
        name: 'Ahorro Temporal',
        type: ACCOUNT_TYPES.BANK_SAVINGS,
        current_balance_cents: 80000, // S/ 800.00
        is_active: true,
        deleted_at: null,
        include_in_net: true
      };

      const cuentasAntes = [cuentaActiva, cuentaAArchivar];
      const netoAntes = calculateNetWorth(cuentasAntes); // 150000 + 80000 = 230000

      // Simulamos archivar (is_active = false)
      const cuentasDespues = [cuentaActiva, { ...cuentaAArchivar, is_active: false }];
      const netoDespues = calculateNetWorth(cuentasDespues);

      assert.equal(netoAntes, 230000);
      assert.equal(netoDespues, 230000);
      assert.equal(netoAntes, netoDespues, 'El patrimonio neto no debe modificarse al archivar');
    });

    it('7. el patrimonio neto antes y después de restaurar una cuenta archivada es idéntico', () => {
      const cuentaARestaurar = { ...cuentaArchivadaPositiva }; // is_active: false
      const cuentasArchivadas = [cuentaActiva, cuentaARestaurar];
      const netoAntesRestaurar = calculateNetWorth(cuentasArchivadas);

      // Simulamos restaurar (is_active = true)
      const cuentasRestauradas = [cuentaActiva, { ...cuentaARestaurar, is_active: true }];
      const netoDespuesRestaurar = calculateNetWorth(cuentasRestauradas);

      assert.equal(netoAntesRestaurar, 450000);
      assert.equal(netoDespuesRestaurar, 450000);
      assert.equal(netoAntesRestaurar, netoDespuesRestaurar, 'El patrimonio neto no debe modificarse al restaurar');
    });

    it('8. el patrimonio neto proyectado incluye cuentas archivadas respetando las mismas reglas', () => {
      // Activa: 200000, Archivada Positiva: 300000, Archivada Negativa: -50000
      // Excluida: 1000000 (no suma), Eliminada: 999900 (no suma)
      // Total proyectado: 200000 + 300000 - 50000 = 450000 céntimos (S/ 4,500.00)
      const listaCompleta = [
        cuentaActiva,
        cuentaArchivadaPositiva,
        cuentaArchivadaNegativa,
        cuentaExcluida,
        cuentaEliminada
      ];

      const proyectado = calculateProjectedNetWorth(listaCompleta);
      assert.equal(proyectado, 450000);
    });

    it('9. archivar una cuenta no produce alteraciones en los saldos reales individuales', () => {
      const cuenta = {
        id: 'acc-saldo-check',
        name: 'Cuenta Prueba',
        type: ACCOUNT_TYPES.CASH,
        current_balance_cents: 77700,
        projected_balance_cents: 77700,
        is_active: true,
        deleted_at: null,
        include_in_net: true
      };

      // Archivarla
      const cuentaArchivada = { ...cuenta, is_active: false };
      assert.equal(cuentaArchivada.current_balance_cents, 77700);
      assert.equal(cuentaArchivada.projected_balance_cents, 77700);
    });
  });
});

describe('Servicio de Negocio de Cuentas (AccountService)', () => {
  // Mock simple en memoria para pruebas de repositorio
  function createMockRepository() {
    const items = new Map();
    return {
      async getAll(includeArchived = false) {
        return Array.from(items.values())
          .filter(i => !i.deleted_at && (includeArchived || i.is_active));
      },
      async getById(id) {
        const item = items.get(id);
        if (!item || item.deleted_at) return null;
        return { ...item };
      },
      async save(record) {
        const existing = items.get(record.id);
        const saved = {
          ...record,
          version: existing ? (existing.version || 1) + 1 : (record.version || 1),
          updated_at: new Date().toISOString()
        };
        items.set(saved.id, saved);
        return { ...saved };
      },
      async archive(id) {
        const item = items.get(id);
        if (!item) throw new Error('Not found');
        item.is_active = false;
        return { ...item };
      },
      async unarchive(id) {
        const item = items.get(id);
        if (!item) throw new Error('Not found');
        item.is_active = true;
        return { ...item };
      },
      async softDelete(id) {
        const item = items.get(id);
        if (!item) throw new Error('Not found');
        item.deleted_at = new Date().toISOString();
        item.is_active = false;
        return { ...item };
      }
    };
  }

  it('permite ciclo completo: crear, actualizar, archivar, desarchivar y soft delete', async () => {
    const mockRepo = createMockRepository();
    const service = new AccountService(mockRepo);

    // 1. Crear
    const created = await service.create({
      name: 'Yape Principal',
      type: ACCOUNT_TYPES.DIGITAL_WALLET,
      initial_balance_cents: 15000 // S/ 150.00
    });
    assert.ok(created.id);
    assert.equal(created.current_balance_cents, 15000);
    assert.equal(created.version, 1);

    // 2. Actualizar
    const updated = await service.update(created.id, {
      name: 'Yape Negocio',
      color: '#10B981'
    });
    assert.equal(updated.name, 'Yape Negocio');
    assert.equal(updated.color, '#10B981');
    assert.equal(updated.version, 2);

    // 3. Archivar
    await service.archive(created.id);
    const activeList = await service.getAccounts(false);
    assert.equal(activeList.length, 0, 'No debe aparecer en cuentas activas');
    const allList = await service.getAccounts(true);
    assert.equal(allList.length, 1, 'Debe aparecer si se solicita archivadas');

    // 4. Desarchivar
    await service.unarchive(created.id);
    const reactivatedList = await service.getAccounts(false);
    assert.equal(reactivatedList.length, 1, 'Vuelve a aparecer en activas');

    // 5. Soft Delete
    await service.delete(created.id);
    const listAfterDelete = await service.getAccounts(true);
    assert.equal(listAfterDelete.length, 0, 'No aparece ni en activas ni archivadas');
  });

  it('genera un resumen financiero exacto (getSummary)', async () => {
    const mockRepo = createMockRepository();
    const service = new AccountService(mockRepo);

    await service.create({
      name: 'Billetera Efectivo',
      type: ACCOUNT_TYPES.CASH,
      initial_balance_cents: 8000 // S/ 80.00
    });
    await service.create({
      name: 'Cuenta Sueldo',
      type: ACCOUNT_TYPES.BANK_CHECKING,
      initial_balance_cents: 120000 // S/ 1,200.00
    });

    const summary = await service.getSummary();
    assert.equal(summary.accounts_count, 2);
    assert.equal(summary.total_real_cents, 128000); // S/ 1,280.00
    assert.equal(summary.by_type[ACCOUNT_TYPES.CASH].total_cents, 8000);
    assert.equal(summary.by_type[ACCOUNT_TYPES.BANK_CHECKING].total_cents, 120000);
  });
});
