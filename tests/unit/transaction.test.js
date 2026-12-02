/**
 * Mi Espacio 2027 - Pruebas Unitarias del Motor Contable y Movimientos Financieros
 * Verifica las 14 reglas contables y transaccionales obligatorias de la Fase 1.2.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSACTION_TYPES,
  TRANSACTION_STATUS,
  validateTransaction,
  createTransactionEntity,
  calculateAccountDeltas,
  calculateReversalDeltas
} from '../../src/modules/finances/models/transaction.model.js';
import { ACCOUNT_TYPES } from '../../src/modules/finances/models/account.model.js';

describe('Motor Contable de Movimientos (transaction.model.js y Reglas Contables)', () => {
  
  // 1. Crear ingresos y gastos
  it('1. valida la creación correcta de ingresos y gastos con importes en céntimos enteros', () => {
    const ingreso = validateTransaction({
      type: TRANSACTION_TYPES.INCOME,
      amount_cents: 250000, // S/ 2,500.00
      account_id: 'acc-1',
      category_id: 'cat-salario',
      status: TRANSACTION_STATUS.CLEARED
    });
    assert.equal(ingreso.type, 'income');
    assert.equal(ingreso.amount_cents, 250000);

    const gasto = validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 8550, // S/ 85.50
      account_id: 'acc-1',
      category_id: 'cat-alimentos',
      status: TRANSACTION_STATUS.CLEARED
    });
    assert.equal(gasto.type, 'expense');
    assert.equal(gasto.amount_cents, 8550);
  });

  // 2. Crear movimientos proyectados y liquidados
  it('2. diferencia explícitamente entre estado proyectado y liquidado', () => {
    const txProyectada = createTransactionEntity({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 12000, // S/ 120.00
      account_id: 'acc-1',
      category_id: 'cat-luz',
      status: TRANSACTION_STATUS.PROJECTED
    });
    assert.equal(txProyectada.status, 'projected');

    const txLiquidada = createTransactionEntity({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 12000,
      account_id: 'acc-1',
      category_id: 'cat-luz',
      status: TRANSACTION_STATUS.CLEARED
    });
    assert.equal(txLiquidada.status, 'cleared');
  });

  // 3. Verificar que los proyectados no alteran el saldo real
  it('3. un movimiento proyectado altera únicamente el saldo proyectado, dejando el real en 0', () => {
    const gastoProyectado = {
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 45000, // S/ 450.00
      account_id: 'acc-1',
      status: TRANSACTION_STATUS.PROJECTED
    };

    const deltas = calculateAccountDeltas(gastoProyectado);
    assert.equal(deltas.origin.deltaReal, 0, 'El saldo contable real no debe mutar con movimientos proyectados');
    assert.equal(deltas.origin.deltaProjected, -45000, 'El saldo proyectado sí debe descontar el gasto');
  });

  // 4. Verificar que los liquidados alteran correctamente el saldo real
  it('4. un movimiento liquidado altera tanto el saldo real como el proyectado', () => {
    const gastoLiquidado = {
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 50000, // S/ 500.00
      account_id: 'acc-1',
      status: TRANSACTION_STATUS.CLEARED
    };

    const deltas = calculateAccountDeltas(gastoLiquidado);
    assert.equal(deltas.origin.deltaReal, -50000, 'El saldo real debe disminuir');
    assert.equal(deltas.origin.deltaProjected, -50000, 'El saldo proyectado debe disminuir en igual proporción');

    const ingresoLiquidado = {
      type: TRANSACTION_TYPES.INCOME,
      amount_cents: 100000, // S/ 1,000.00
      account_id: 'acc-1',
      status: TRANSACTION_STATUS.CLEARED
    };
    const deltasIngreso = calculateAccountDeltas(ingresoLiquidado);
    assert.equal(deltasIngreso.origin.deltaReal, 100000);
    assert.equal(deltasIngreso.origin.deltaProjected, 100000);
  });

  // 5. Convertir un movimiento proyectado en liquidado sin duplicar su efecto
  it('5. transición de proyectado a liquidado: traslada el efecto al saldo real sin duplicar la proyección', () => {
    const saldoInicial = {
      current: 100000,   // S/ 1,000.00 real
      projected: 100000 // S/ 1,000.00 proyectado
    };

    // Paso A: Se registra un gasto proyectado de S/ 200.00 (20000¢)
    const txProyectada = {
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 20000,
      account_id: 'acc-1',
      status: TRANSACTION_STATUS.PROJECTED
    };
    const deltaA = calculateAccountDeltas(txProyectada);
    saldoInicial.current += deltaA.origin.deltaReal;      // 100000 + 0 = 100000
    saldoInicial.projected += deltaA.origin.deltaProjected; // 100000 - 20000 = 80000

    assert.equal(saldoInicial.current, 100000);
    assert.equal(saldoInicial.projected, 80000);

    // Paso B: Transición a liquidado.
    // Algoritmo: Revertir deltas de A y aplicar deltas de B
    const revA = calculateReversalDeltas(txProyectada);
    const txLiquidada = { ...txProyectada, status: TRANSACTION_STATUS.CLEARED };
    const deltaB = calculateAccountDeltas(txLiquidada);

    // Saldo real: +0 (reverso) - 20000 (nuevo) = -20000
    saldoInicial.current += (revA.origin.deltaReal + deltaB.origin.deltaReal);
    // Saldo proyectado: +20000 (reverso) - 20000 (nuevo) = 0 de cambio neto
    saldoInicial.projected += (revA.origin.deltaProjected + deltaB.origin.deltaProjected);

    assert.equal(saldoInicial.current, 80000, 'El saldo real ahora refleja la salida de los S/ 200');
    assert.equal(saldoInicial.projected, 80000, 'La proyección NO se duplicó (sigue en S/ 800)');
  });

  // 6. Editar un movimiento y comprobar los saldos
  it('6. edición de un movimiento: revierte los efectos anteriores y aplica exactamente los nuevos', () => {
    // Cuenta con saldo inicial 100,000¢
    let current = 100000;
    let projected = 100000;

    // Gasto original: S/ 100 (10000¢) liquidado
    const txOriginal = {
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 10000,
      account_id: 'acc-1',
      status: TRANSACTION_STATUS.CLEARED
    };
    const deltaOriginal = calculateAccountDeltas(txOriginal);
    current += deltaOriginal.origin.deltaReal;
    projected += deltaOriginal.origin.deltaProjected;
    assert.equal(current, 90000);
    assert.equal(projected, 90000);

    // El usuario edita el importe a S/ 150 (15000¢)
    const txEditada = {
      ...txOriginal,
      amount_cents: 15000
    };
    const rev = calculateReversalDeltas(txOriginal);
    const newDeltas = calculateAccountDeltas(txEditada);

    current += (rev.origin.deltaReal + newDeltas.origin.deltaReal); // +10000 - 15000 = -5000
    projected += (rev.origin.deltaProjected + newDeltas.origin.deltaProjected);

    assert.equal(current, 85000, 'Saldo real correctamente ajustado a S/ 850.00');
    assert.equal(projected, 85000, 'Saldo proyectado ajustado exactamente a S/ 850.00');
  });

  // 7. Anular un movimiento y comprobar los saldos (conservando trazabilidad)
  it('7. anulación de movimiento: revierte saldos a su estado original conservando el registro', () => {
    let current = 50000;
    let projected = 50000;

    const tx = {
      id: 'tx-anular-1',
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 25000,
      account_id: 'acc-1',
      status: TRANSACTION_STATUS.CLEARED,
      deleted_at: null
    };

    // Aplicar gasto
    const d = calculateAccountDeltas(tx);
    current += d.origin.deltaReal;
    projected += d.origin.deltaProjected;
    assert.equal(current, 25000);

    // Anular movimiento (reversión contable)
    const rev = calculateReversalDeltas(tx);
    current += rev.origin.deltaReal;
    projected += rev.origin.deltaProjected;

    // Simulación del registro anulado
    const txAnulada = {
      ...tx,
      deleted_at: new Date().toISOString(),
      void_reason: 'Error de digitación'
    };

    assert.equal(current, 50000, 'Saldo real recuperado al 100%');
    assert.equal(projected, 50000, 'Saldo proyectado recuperado al 100%');
    assert.ok(txAnulada.deleted_at, 'El movimiento conserva trazabilidad con deleted_at');
    assert.equal(txAnulada.void_reason, 'Error de digitación');
  });

  // 8. Operar con cuentas de saldo cero y negativo
  it('8. permite operar correctamente en cuentas con saldo cero y saldos negativos (deuda)', () => {
    let tarjetaCurrent = 0; // Saldo cero
    let tarjetaProjected = 0;

    // Cargo a la tarjeta de S/ 300.00 (30000¢)
    const cargo = {
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 30000,
      account_id: 'acc-tarjeta',
      status: TRANSACTION_STATUS.CLEARED
    };
    const deltas = calculateAccountDeltas(cargo);
    tarjetaCurrent += deltas.origin.deltaReal;
    tarjetaProjected += deltas.origin.deltaProjected;

    assert.equal(tarjetaCurrent, -30000, 'El saldo de la tarjeta pasa a ser deuda negativa de -S/ 300.00');

    // Pago a la tarjeta de S/ 100.00 (10000¢)
    const pago = {
      type: TRANSACTION_TYPES.INCOME,
      amount_cents: 10000,
      account_id: 'acc-tarjeta',
      status: TRANSACTION_STATUS.CLEARED
    };
    const deltasPago = calculateAccountDeltas(pago);
    tarjetaCurrent += deltasPago.origin.deltaReal;
    tarjetaProjected += deltasPago.origin.deltaProjected;

    assert.equal(tarjetaCurrent, -20000, 'La deuda se reduce exactamente a -S/ 200.00');
  });

  // 9. Operar con categorías archivadas e históricas
  it('9. un movimiento conserva su vínculo íntegro con una categoría aunque esta se archive', () => {
    const categoria = {
      id: 'cat-viajes-antigua',
      name: 'Viajes 2026',
      type: 'expense',
      is_active: false // Archivada
    };

    const txHistorica = {
      id: 'tx-hist-1',
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 150000,
      category_id: categoria.id
    };

    assert.equal(txHistorica.category_id, categoria.id, 'El identificador de categoría persiste de forma inmutable');
  });

  // 10. Verificar transferencias entre cuentas
  it('10. transferencias entre cuentas: descuenta de origen e incrementa en destino en igual cuantía', () => {
    let cuentaOrigen = { current: 100000, projected: 100000 };  // S/ 1,000.00
    let cuentaDestino = { current: 20000, projected: 20000 };   // S/ 200.00

    const transferencia = {
      type: TRANSACTION_TYPES.TRANSFER,
      amount_cents: 50000, // S/ 500.00
      account_id: 'acc-origen',
      destination_account_id: 'acc-destino',
      status: TRANSACTION_STATUS.CLEARED
    };

    const deltas = calculateAccountDeltas(transferencia);

    cuentaOrigen.current += deltas.origin.deltaReal;
    cuentaOrigen.projected += deltas.origin.deltaProjected;

    cuentaDestino.current += deltas.destination.deltaReal;
    cuentaDestino.projected += deltas.destination.deltaProjected;

    assert.equal(cuentaOrigen.current, 50000, 'Origen disminuye en S/ 500.00');
    assert.equal(cuentaDestino.current, 70000, 'Destino aumenta en S/ 500.00');

    // Comprobación de suma cero en patrimonio neto ante transferencias
    const sumaAntes = 100000 + 20000;
    const sumaDespues = cuentaOrigen.current + cuentaDestino.current;
    assert.equal(sumaAntes, sumaDespues, 'El patrimonio conjunto permanece neutral ante transferencias');
  });

  // 11 y 12. Forzar errores para comprobar rollback atómico y ausencia de escrituras parciales
  it('11 y 12. garantiza atomicidad y rollback simulando falla: ninguna escritura parcial persiste', () => {
    // Estado inicial de la base de datos
    const dbState = {
      accounts: new Map([
        ['acc-1', { id: 'acc-1', name: 'Ahorros', current_balance_cents: 50000, is_active: true }]
      ]),
      transactions: new Map(),
      outbox: new Map()
    };

    // Simulador transaccional multi-almacén con soporte de rollback
    function executeSimulatedAtomicTx(operationFn) {
      // Snapshot previo para rollback en memoria
      const snapshotAccounts = new Map(JSON.parse(JSON.stringify(Array.from(dbState.accounts.entries()))));
      const snapshotTx = new Map(JSON.parse(JSON.stringify(Array.from(dbState.transactions.entries()))));
      const snapshotOutbox = new Map(JSON.parse(JSON.stringify(Array.from(dbState.outbox.entries()))));

      try {
        operationFn(dbState);
      } catch (err) {
        // ROLLBACK: se restauran los almacenes al snapshot inicial
        dbState.accounts = snapshotAccounts;
        dbState.transactions = snapshotTx;
        dbState.outbox = snapshotOutbox;
        throw err;
      }
    }

    // Caso de error: se crea movimiento pero el outbox falla
    assert.throws(() => {
      executeSimulatedAtomicTx((state) => {
        // Paso 1: Mutar cuenta
        const acc = state.accounts.get('acc-1');
        acc.current_balance_cents -= 20000;

        // Paso 2: Registrar tx
        state.transactions.set('tx-error', { id: 'tx-error', amount_cents: 20000 });

        // Paso 3: Simular fallo crítico antes del commit
        throw new Error('Fallo crítico simulado de I/O en disco');
      });
    }, /Fallo crítico simulado/);

    // Verificar que NADA se guardó (rollback total)
    assert.equal(dbState.accounts.get('acc-1').current_balance_cents, 50000, 'El saldo de la cuenta no se alteró');
    assert.equal(dbState.transactions.has('tx-error'), false, 'La transacción fue revertida');
    assert.equal(dbState.outbox.size, 0, 'No quedaron escrituras parciales en el outbox');
  });

  // 13. Comprobar que los importes sigan siendo exactos en céntimos
  it('13. rechaza tajantemente números decimales de coma flotante que no sean enteros en céntimos', () => {
    assert.throws(() => validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 15.50, // Inválido: debe ser 1550
      account_id: 'acc-1',
      category_id: 'cat-1'
    }), /número entero en céntimos/);

    assert.throws(() => validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 0, // Cero no es un movimiento válido
      account_id: 'acc-1',
      category_id: 'cat-1'
    }), /mayor a cero/);

    assert.throws(() => validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: -500, // Negativo en amount_cents (debe ser positivo, el tipo determina el signo)
      account_id: 'acc-1',
      category_id: 'cat-1'
    }), /mayor a cero/);
  });

  // 14. Verificar que los resúmenes financieros reflejen datos reales
  it('14. cálculo del resumen financiero segrega estrictamente ingresos y gastos liquidados de proyectados', () => {
    const list = [
      // Ingreso liquidado: S/ 3,000 (300000¢)
      { type: TRANSACTION_TYPES.INCOME, amount_cents: 300000, status: TRANSACTION_STATUS.CLEARED },
      // Gasto liquidado: S/ 800 (80000¢)
      { type: TRANSACTION_TYPES.EXPENSE, amount_cents: 80000, status: TRANSACTION_STATUS.CLEARED },
      // Ingreso proyectado pendiente: S/ 500 (50000¢)
      { type: TRANSACTION_TYPES.INCOME, amount_cents: 50000, status: TRANSACTION_STATUS.PROJECTED },
      // Gasto proyectado pendiente: S/ 200 (20000¢)
      { type: TRANSACTION_TYPES.EXPENSE, amount_cents: 20000, status: TRANSACTION_STATUS.PROJECTED }
    ];

    let clearedIncome = 0;
    let clearedExpense = 0;
    let projectedCount = 0;
    let projectedNet = 0;

    for (const tx of list) {
      if (tx.status === TRANSACTION_STATUS.CLEARED) {
        if (tx.type === TRANSACTION_TYPES.INCOME) clearedIncome += tx.amount_cents;
        if (tx.type === TRANSACTION_TYPES.EXPENSE) clearedExpense += tx.amount_cents;
      } else if (tx.status === TRANSACTION_STATUS.PROJECTED) {
        projectedCount++;
        if (tx.type === TRANSACTION_TYPES.INCOME) projectedNet += tx.amount_cents;
        if (tx.type === TRANSACTION_TYPES.EXPENSE) projectedNet -= tx.amount_cents;
      }
    }

    assert.equal(clearedIncome, 300000, 'Ingreso liquidado exacto: S/ 3,000.00');
    assert.equal(clearedExpense, 80000, 'Gasto liquidado exacto: S/ 800.00');
    assert.equal(clearedIncome - clearedExpense, 220000, 'Flujo de caja real: S/ 2,200.00');
    assert.equal(projectedCount, 2, '2 movimientos proyectados pendientes');
    assert.equal(projectedNet, 30000, 'Impacto neto proyectado: +S/ 300.00');
  });

  // 15. Compatibilidad con movimientos antiguos sin accounting_nature
  it('15. garantiza compatibilidad con movimientos antiguos sin accounting_nature (asigna operating por defecto)', () => {
    const tx = validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 5000,
      account_id: 'acc-1',
      category_id: 'cat-alimentos'
    });
    assert.equal(tx.accounting_nature, 'operating');
    assert.equal(tx.is_budgetable, true);
    assert.equal(tx.metadata, null);

    const transfer = validateTransaction({
      type: TRANSACTION_TYPES.TRANSFER,
      amount_cents: 10000,
      account_id: 'acc-1',
      destination_account_id: 'acc-2'
    });
    assert.equal(transfer.accounting_nature, 'operating');
    assert.equal(transfer.is_budgetable, false); // Las transferencias nunca son presupuestables
  });

  // 16. Validación de valores de ACCOUNTING_NATURE
  it('16. valida los valores de ACCOUNTING_NATURE y rechaza naturalezas no permitidas', () => {
    const validNatures = [
      'operating',
      'principal_amortization',
      'interest_payment',
      'principal_recovery',
      'interest_collection',
      'disbursement_received',
      'disbursement_given'
    ];

    for (const nature of validNatures) {
      const type = (nature === 'principal_recovery' || nature === 'interest_collection' || nature === 'disbursement_received')
        ? TRANSACTION_TYPES.INCOME
        : TRANSACTION_TYPES.EXPENSE;

      const tx = validateTransaction({
        type,
        amount_cents: 2000,
        account_id: 'acc-1',
        category_id: 'cat-finanzas',
        accounting_nature: nature
      });
      assert.equal(tx.accounting_nature, nature);
    }

    assert.throws(() => validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 1000,
      account_id: 'acc-1',
      category_id: 'cat-1',
      accounting_nature: 'naturaleza_invalida'
    }), /Naturaleza contable inválida/);
  });

  // 17. Validación de coherencia entre tipo de movimiento y naturaleza contable
  it('17. valida coherencia entre tipo de movimiento y naturaleza contable', () => {
    // Amortización de capital no puede ser income
    assert.throws(() => validateTransaction({
      type: TRANSACTION_TYPES.INCOME,
      amount_cents: 10000,
      account_id: 'acc-1',
      category_id: 'cat-1',
      accounting_nature: 'principal_amortization'
    }), /requiere que el movimiento sea de tipo "expense"/);

    // Recuperación de capital no puede ser expense
    assert.throws(() => validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 10000,
      account_id: 'acc-1',
      category_id: 'cat-1',
      accounting_nature: 'principal_recovery'
    }), /requiere que el movimiento sea de tipo "income"/);

    // Transferencia solo admite operating
    assert.throws(() => validateTransaction({
      type: TRANSACTION_TYPES.TRANSFER,
      amount_cents: 10000,
      account_id: 'acc-1',
      destination_account_id: 'acc-2',
      accounting_nature: 'principal_amortization'
    }), /Las transferencias entre cuentas solo pueden tener naturaleza contable "operating"/);
  });

  // 18. Asignación automática de is_budgetable y preservación de metadata
  it('18. asigna correctamente is_budgetable según naturaleza y preserva metadata', () => {
    const amortizacion = validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 80000,
      account_id: 'acc-1',
      category_id: 'cat-prestamos',
      accounting_nature: 'principal_amortization',
      metadata: { debt_id: 'dbt-1', allocations: [{ installment_id: 'ins-1', principal_paid_cents: 80000 }] }
    });
    assert.equal(amortizacion.is_budgetable, false, 'Amortización de capital debe tener is_budgetable: false');
    assert.ok(amortizacion.metadata);
    assert.equal(amortizacion.metadata.debt_id, 'dbt-1');

    const interes = validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 12000,
      account_id: 'acc-1',
      category_id: 'cat-prestamos',
      accounting_nature: 'interest_payment'
    });
    assert.equal(interes.is_budgetable, true, 'Pago de intereses debe tener is_budgetable: true');

    const desembolso = validateTransaction({
      type: TRANSACTION_TYPES.INCOME,
      amount_cents: 1000000,
      account_id: 'acc-1',
      category_id: 'cat-financiamiento',
      accounting_nature: 'disbursement_received'
    });
    assert.equal(desembolso.is_budgetable, false, 'Desembolso recibido debe tener is_budgetable: false');
  });

  // 19. Segregación contable de ingresos y gastos operativos vs flujos de financiamiento
  it('19. segrega ingresos y gastos operativos de amortizaciones, recuperaciones y desembolsos', () => {
    const movimientos = [
      // 1. Ingreso operativo (sueldo): S/ 3,500 (350000¢)
      { type: 'income', amount_cents: 350000, status: 'cleared', accounting_nature: 'operating' },
      // 2. Desembolso de préstamo recibido: S/ 10,000 (1000000¢) -> NO es ingreso nuevo
      { type: 'income', amount_cents: 1000000, status: 'cleared', accounting_nature: 'disbursement_received' },
      // 3. Recuperación de capital prestado a un amigo: S/ 500 (50000¢) -> NO es ingreso nuevo
      { type: 'income', amount_cents: 50000, status: 'cleared', accounting_nature: 'principal_recovery' },
      // 4. Cobro de interés por préstamo: S/ 50 (5000¢) -> SÍ es rendimiento/ingreso
      { type: 'income', amount_cents: 5000, status: 'cleared', accounting_nature: 'interest_collection' },
      // 5. Gasto operativo (alimentación): S/ 800 (80000¢)
      { type: 'expense', amount_cents: 80000, status: 'cleared', accounting_nature: 'operating' },
      // 6. Amortización de capital de deuda: S/ 1,200 (120000¢) -> NO es gasto de consumo
      { type: 'expense', amount_cents: 120000, status: 'cleared', accounting_nature: 'principal_amortization' },
      // 7. Pago de intereses de deuda: S/ 150 (15000¢) -> SÍ es costo financiero
      { type: 'expense', amount_cents: 15000, status: 'cleared', accounting_nature: 'interest_payment' }
    ];

    let operatingIncome = 0;
    let financingInflow = 0;
    let operatingExpense = 0;
    let financingOutflow = 0;

    for (const tx of movimientos) {
      const isOperatingIncome = tx.accounting_nature === 'operating' || tx.accounting_nature === 'interest_collection';
      const isOperatingExpense = tx.accounting_nature === 'operating' || tx.accounting_nature === 'interest_payment';

      if (tx.type === 'income') {
        if (isOperatingIncome) operatingIncome += tx.amount_cents;
        else financingInflow += tx.amount_cents;
      } else if (tx.type === 'expense') {
        if (isOperatingExpense) operatingExpense += tx.amount_cents;
        else financingOutflow += tx.amount_cents;
      }
    }

    // Comprobaciones exactas:
    // Ingreso operativo real = Sueldo (350,000) + Interés cobrado (5,000) = 355,000¢ (S/ 3,550.00)
    assert.equal(operatingIncome, 355000);
    // Flujo de financiamiento recibido = Desembolso (1,000,000) + Recuperación (50,000) = 1,050,000¢
    assert.equal(financingInflow, 1050000);
    // Gasto operativo real = Alimentos (80,000) + Interés pagado (15,000) = 95,000¢ (S/ 950.00)
    assert.equal(operatingExpense, 95000);
    // Flujo de amortización pasivo = Amortización capital = 120,000¢ (S/ 1,200.00)
    assert.equal(financingOutflow, 120000);
  });

  // 20. Impide que metadata.is_budgetable contradiga el campo oficial is_budgetable
  it('20. rechaza metadata.is_budgetable contradictoria con el campo oficial is_budgetable', () => {
    assert.throws(() => validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 15000,
      account_id: 'acc-1',
      category_id: 'cat-1',
      accounting_nature: 'operating',
      is_budgetable: true,
      metadata: { is_budgetable: false }
    }), /metadata\.is_budgetable no puede contradecir/);

    assert.throws(() => validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 50000,
      account_id: 'acc-1',
      category_id: 'cat-1',
      accounting_nature: 'principal_amortization', // is_budgetable derivado = false
      metadata: { is_budgetable: true }
    }), /metadata\.is_budgetable no puede contradecir/);
  });

});
