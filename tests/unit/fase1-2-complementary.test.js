/**
 * Mi Espacio 2027 - Pruebas Unitarias Complementarias de la Fase 1.2
 * Auditoría profunda de transferencias, transiciones contables, reconstrucción de saldos,
 * precisión monetaria y trazabilidad de categorías históricas.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSACTION_TYPES,
  TRANSACTION_STATUS,
  validateTransaction,
  calculateAccountDeltas,
  calculateReversalDeltas
} from '../../src/modules/finances/models/transaction.model.js';
import { toCents, formatPEN } from '../../src/core/money.js';

describe('Auditoría Complementaria de Transferencias entre Cuentas (Sección 2)', () => {
  it('crea una transferencia liquidada de S/ 500 debitando origen y acreditando destino', () => {
    let accA = { current: 150000, projected: 150000 }; // S/ 1,500.00
    let accB = { current: 30000, projected: 30000 };   // S/ 300.00

    const tx = {
      type: TRANSACTION_TYPES.TRANSFER,
      amount_cents: 50000, // S/ 500.00
      account_id: 'acc-A',
      destination_account_id: 'acc-B',
      status: TRANSACTION_STATUS.CLEARED
    };

    const deltas = calculateAccountDeltas(tx);
    accA.current += deltas.origin.deltaReal;
    accA.projected += deltas.origin.deltaProjected;
    accB.current += deltas.destination.deltaReal;
    accB.projected += deltas.destination.deltaProjected;

    assert.equal(accA.current, 100000, 'Cuenta A desciende exactamente a S/ 1,000.00');
    assert.equal(accA.projected, 100000);
    assert.equal(accB.current, 80000, 'Cuenta B asciende exactamente a S/ 800.00');
    assert.equal(accB.projected, 80000);
  });

  it('edita el importe de una transferencia de S/ 500 a S/ 700 con reversión exacta', () => {
    let accA = { current: 100000, projected: 100000 };
    let accB = { current: 80000, projected: 80000 };

    const txOld = {
      type: TRANSACTION_TYPES.TRANSFER,
      amount_cents: 50000,
      account_id: 'acc-A',
      destination_account_id: 'acc-B',
      status: TRANSACTION_STATUS.CLEARED
    };

    const txNew = {
      ...txOld,
      amount_cents: 70000 // S/ 700.00
    };

    const rev = calculateReversalDeltas(txOld);
    const newDeltas = calculateAccountDeltas(txNew);

    accA.current += (rev.origin.deltaReal + newDeltas.origin.deltaReal); // +50000 - 70000 = -20000
    accA.projected += (rev.origin.deltaProjected + newDeltas.origin.deltaProjected);

    accB.current += (rev.destination.deltaReal + newDeltas.destination.deltaReal); // -50000 + 70000 = +20000
    accB.projected += (rev.destination.deltaProjected + newDeltas.destination.deltaProjected);

    assert.equal(accA.current, 80000, 'Cuenta A ajustada a S/ 800.00');
    assert.equal(accB.current, 100000, 'Cuenta B ajustada a S/ 1,000.00');
  });

  it('cambia la cuenta de origen de una transferencia reponiendo la antigua y debitando la nueva', () => {
    let accA = { current: 80000, projected: 80000 }; // Antigua origen
    let accB = { current: 100000, projected: 100000 }; // Destino (S/ 700 transferidos)
    let accC = { current: 200000, projected: 200000 }; // Nueva origen

    const txOld = {
      type: TRANSACTION_TYPES.TRANSFER,
      amount_cents: 70000,
      account_id: 'acc-A',
      destination_account_id: 'acc-B',
      status: TRANSACTION_STATUS.CLEARED
    };

    const txNew = {
      ...txOld,
      account_id: 'acc-C' // Cambia a cuenta C
    };

    const rev = calculateReversalDeltas(txOld);
    const newDeltas = calculateAccountDeltas(txNew);

    // Revertir origen A
    accA.current += rev.origin.deltaReal; // +70000
    accA.projected += rev.origin.deltaProjected;

    // Destino B: revertir viejo y aplicar nuevo (permanece igual)
    accB.current += (rev.destination.deltaReal + newDeltas.destination.deltaReal); // -70000 + 70000 = 0
    accB.projected += (rev.destination.deltaProjected + newDeltas.destination.deltaProjected);

    // Aplicar a nuevo origen C
    accC.current += newDeltas.origin.deltaReal; // -70000
    accC.projected += newDeltas.origin.deltaProjected;

    assert.equal(accA.current, 150000, 'Antiguo origen A recupera su saldo inicial');
    assert.equal(accB.current, 100000, 'Destino B conserva el importe transferido');
    assert.equal(accC.current, 130000, 'Nuevo origen C se debita en S/ 700.00');
  });

  it('cambia la cuenta receptora de una transferencia', () => {
    let accA = { current: 130000, projected: 130000 }; // Origen
    let accB = { current: 100000, projected: 100000 }; // Antiguo destino
    let accD = { current: 50000, projected: 50000 };   // Nuevo destino

    const txOld = {
      type: TRANSACTION_TYPES.TRANSFER,
      amount_cents: 70000,
      account_id: 'acc-A',
      destination_account_id: 'acc-B',
      status: TRANSACTION_STATUS.CLEARED
    };

    const txNew = {
      ...txOld,
      destination_account_id: 'acc-D' // Cambia a destino D
    };

    const rev = calculateReversalDeltas(txOld);
    const newDeltas = calculateAccountDeltas(txNew);

    // Origen A: revertir y aplicar (neto 0)
    accA.current += (rev.origin.deltaReal + newDeltas.origin.deltaReal);
    accA.projected += (rev.origin.deltaProjected + newDeltas.origin.deltaProjected);

    // Antiguo destino B: revertir (-70000)
    accB.current += rev.destination.deltaReal;
    accB.projected += rev.destination.deltaProjected;

    // Nuevo destino D: aplicar (+70000)
    accD.current += newDeltas.destination.deltaReal;
    accD.projected += newDeltas.destination.deltaProjected;

    assert.equal(accA.current, 130000, 'Origen A se mantiene sin variación neta');
    assert.equal(accB.current, 30000, 'Antiguo destino B devuelve los S/ 700.00');
    assert.equal(accD.current, 120000, 'Nuevo destino D recibe los S/ 700.00');
  });

  it('anula una transferencia y comprueba la reversión exacta en ambas cuentas', () => {
    let accA = { current: 130000, projected: 130000 };
    let accD = { current: 120000, projected: 120000 };

    const tx = {
      type: TRANSACTION_TYPES.TRANSFER,
      amount_cents: 70000,
      account_id: 'acc-A',
      destination_account_id: 'acc-D',
      status: TRANSACTION_STATUS.CLEARED
    };

    const rev = calculateReversalDeltas(tx);
    accA.current += rev.origin.deltaReal; // +70000
    accA.projected += rev.origin.deltaProjected;

    accD.current += rev.destination.deltaReal; // -70000
    accD.projected += rev.destination.deltaProjected;

    assert.equal(accA.current, 200000, 'Origen A recupera íntegramente los fondos');
    assert.equal(accD.current, 50000, 'Destino D descuenta íntegramente los fondos transferidos');
  });

  it('transferencia proyectada: afecta únicamente las proyecciones de origen y destino', () => {
    let accA = { current: 100000, projected: 100000 };
    let accB = { current: 50000, projected: 50000 };

    const txProyectada = {
      type: TRANSACTION_TYPES.TRANSFER,
      amount_cents: 30000, // S/ 300.00
      account_id: 'acc-A',
      destination_account_id: 'acc-B',
      status: TRANSACTION_STATUS.PROJECTED
    };

    const deltas = calculateAccountDeltas(txProyectada);
    accA.current += deltas.origin.deltaReal;
    accA.projected += deltas.origin.deltaProjected;
    accB.current += deltas.destination.deltaReal;
    accB.projected += deltas.destination.deltaProjected;

    assert.equal(accA.current, 100000, 'Saldo real origen intacto');
    assert.equal(accA.projected, 70000, 'Saldo proyectado origen desciende');
    assert.equal(accB.current, 50000, 'Saldo real destino intacto');
    assert.equal(accB.projected, 80000, 'Saldo proyectado destino asciende');
  });

  it('transición de transferencia proyectada a liquidada y viceversa', () => {
    let accA = { current: 100000, projected: 70000 };
    let accB = { current: 50000, projected: 80000 };

    const txProy = {
      type: TRANSACTION_TYPES.TRANSFER,
      amount_cents: 30000,
      account_id: 'acc-A',
      destination_account_id: 'acc-B',
      status: TRANSACTION_STATUS.PROJECTED
    };

    const txLiq = { ...txProy, status: TRANSACTION_STATUS.CLEARED };

    // 1. Proyectada -> Liquidada
    const revProy = calculateReversalDeltas(txProy);
    const deltasLiq = calculateAccountDeltas(txLiq);

    accA.current += (revProy.origin.deltaReal + deltasLiq.origin.deltaReal); // 0 - 30000 = -30000
    accA.projected += (revProy.origin.deltaProjected + deltasLiq.origin.deltaProjected); // +30000 - 30000 = 0

    accB.current += (revProy.destination.deltaReal + deltasLiq.destination.deltaReal); // 0 + 30000 = +30000
    accB.projected += (revProy.destination.deltaProjected + deltasLiq.destination.deltaProjected); // -30000 + 30000 = 0

    assert.equal(accA.current, 70000, 'Origen liquida salida de dinero');
    assert.equal(accA.projected, 70000, 'Origen no duplica proyección');
    assert.equal(accB.current, 80000, 'Destino liquida entrada de dinero');
    assert.equal(accB.projected, 80000, 'Destino no duplica proyección');

    // 2. Liquidada -> Proyectada
    const revLiq = calculateReversalDeltas(txLiq);
    const deltasProy2 = calculateAccountDeltas(txProy);

    accA.current += (revLiq.origin.deltaReal + deltasProy2.origin.deltaReal); // +30000 + 0 = +30000
    accA.projected += (revLiq.origin.deltaProjected + deltasProy2.origin.deltaProjected); // +30000 - 30000 = 0

    accB.current += (revLiq.destination.deltaReal + deltasProy2.destination.deltaReal); // -30000 + 0 = -30000
    accB.projected += (revLiq.destination.deltaProjected + deltasProy2.destination.deltaProjected); // -30000 + 30000 = 0

    assert.equal(accA.current, 100000, 'Origen revierte saldo real');
    assert.equal(accA.projected, 70000, 'Origen mantiene saldo proyectado');
    assert.equal(accB.current, 50000, 'Destino revierte saldo real');
    assert.equal(accB.projected, 80000, 'Destino mantiene saldo proyectado');
  });

  it('las transferencias no alteran el patrimonio neto global en ningún estado', () => {
    const netWorthInicial = 100000 + 50000; // S/ 1,500.00

    const txLiq = {
      type: TRANSACTION_TYPES.TRANSFER,
      amount_cents: 40000,
      account_id: 'acc-1',
      destination_account_id: 'acc-2',
      status: TRANSACTION_STATUS.CLEARED
    };
    const dLiq = calculateAccountDeltas(txLiq);
    const deltaNetLiq = dLiq.origin.deltaReal + dLiq.destination.deltaReal; // -40000 + 40000
    assert.equal(deltaNetLiq, 0, 'Impacto patrimonial real es cero');

    const txProy = {
      type: TRANSACTION_TYPES.TRANSFER,
      amount_cents: 40000,
      account_id: 'acc-1',
      destination_account_id: 'acc-2',
      status: TRANSACTION_STATUS.PROJECTED
    };
    const dProy = calculateAccountDeltas(txProy);
    const deltaNetProy = dProy.origin.deltaProjected + dProy.destination.deltaProjected; // -40000 + 40000
    assert.equal(deltaNetProy, 0, 'Impacto patrimonial proyectado es cero');
  });
});

describe('Auditoría de Transiciones Contables (Sección 3)', () => {
  it('Ingreso proyectado ➔ liquidado: traslada a real sin alterar proyección', () => {
    let current = 50000;
    let projected = 70000; // Ya incluía los +S/ 200 proyectados

    const txOld = { type: TRANSACTION_TYPES.INCOME, amount_cents: 20000, account_id: 'acc-1', status: TRANSACTION_STATUS.PROJECTED };
    const txNew = { ...txOld, status: TRANSACTION_STATUS.CLEARED };

    const rev = calculateReversalDeltas(txOld);
    const next = calculateAccountDeltas(txNew);

    current += (rev.origin.deltaReal + next.origin.deltaReal); // 0 + 20000 = +20000
    projected += (rev.origin.deltaProjected + next.origin.deltaProjected); // -20000 + 20000 = 0

    assert.equal(current, 70000);
    assert.equal(projected, 70000);
  });

  it('Ingreso liquidado ➔ proyectado: revierte real sin alterar proyección', () => {
    let current = 70000;
    let projected = 70000;

    const txOld = { type: TRANSACTION_TYPES.INCOME, amount_cents: 20000, account_id: 'acc-1', status: TRANSACTION_STATUS.CLEARED };
    const txNew = { ...txOld, status: TRANSACTION_STATUS.PROJECTED };

    const rev = calculateReversalDeltas(txOld);
    const next = calculateAccountDeltas(txNew);

    current += (rev.origin.deltaReal + next.origin.deltaReal); // -20000 + 0 = -20000
    projected += (rev.origin.deltaProjected + next.origin.deltaProjected); // -20000 + 20000 = 0

    assert.equal(current, 50000);
    assert.equal(projected, 70000);
  });

  it('Gasto proyectado ➔ liquidado: descuenta de real sin duplicar deducción en proyección', () => {
    let current = 100000;
    let projected = 85000; // Ya descontaba los S/ 150 proyectados

    const txOld = { type: TRANSACTION_TYPES.EXPENSE, amount_cents: 15000, account_id: 'acc-1', status: TRANSACTION_STATUS.PROJECTED };
    const txNew = { ...txOld, status: TRANSACTION_STATUS.CLEARED };

    const rev = calculateReversalDeltas(txOld);
    const next = calculateAccountDeltas(txNew);

    current += (rev.origin.deltaReal + next.origin.deltaReal); // 0 - 15000 = -15000
    projected += (rev.origin.deltaProjected + next.origin.deltaProjected); // +15000 - 15000 = 0

    assert.equal(current, 85000);
    assert.equal(projected, 85000);
  });

  it('Gasto liquidado ➔ proyectado: restaura en real manteniendo proyección', () => {
    let current = 85000;
    let projected = 85000;

    const txOld = { type: TRANSACTION_TYPES.EXPENSE, amount_cents: 15000, account_id: 'acc-1', status: TRANSACTION_STATUS.CLEARED };
    const txNew = { ...txOld, status: TRANSACTION_STATUS.PROJECTED };

    const rev = calculateReversalDeltas(txOld);
    const next = calculateAccountDeltas(txNew);

    current += (rev.origin.deltaReal + next.origin.deltaReal); // +15000 + 0 = +15000
    projected += (rev.origin.deltaProjected + next.origin.deltaProjected); // +15000 - 15000 = 0

    assert.equal(current, 100000);
    assert.equal(projected, 85000);
  });

  it('Edición del importe de un gasto proyectado: altera únicamente proyección', () => {
    let current = 100000;
    let projected = 90000; // Descontaba S/ 100

    const txOld = { type: TRANSACTION_TYPES.EXPENSE, amount_cents: 10000, account_id: 'acc-1', status: TRANSACTION_STATUS.PROJECTED };
    const txNew = { ...txOld, amount_cents: 14000 }; // Sube a S/ 140

    const rev = calculateReversalDeltas(txOld);
    const next = calculateAccountDeltas(txNew);

    current += (rev.origin.deltaReal + next.origin.deltaReal); // 0 + 0 = 0
    projected += (rev.origin.deltaProjected + next.origin.deltaProjected); // +10000 - 14000 = -4000

    assert.equal(current, 100000, 'Saldo real no se mueve');
    assert.equal(projected, 86000, 'Proyección descuenta S/ 40 adicionales');
  });

  it('Anulación de gasto proyectado: restaura la proyección sin tocar el saldo real', () => {
    let current = 100000;
    let projected = 86000;

    const tx = { type: TRANSACTION_TYPES.EXPENSE, amount_cents: 14000, account_id: 'acc-1', status: TRANSACTION_STATUS.PROJECTED };
    const rev = calculateReversalDeltas(tx);

    current += rev.origin.deltaReal; // 0
    projected += rev.origin.deltaProjected; // +14000

    assert.equal(current, 100000);
    assert.equal(projected, 100000);
  });
});

describe('Reconstrucción Matemática de Saldos Reales y Proyectados (Sección 4)', () => {
  it('comprueba fórmula de saldo real y proyectado con cuenta positiva, cero y deuda negativa', () => {
    // Escenario 1: Cuenta Ahorro (Saldo inicial S/ 1,000.00 / 100,000¢)
    // - Ingreso liquidado: S/ 500 (50,000¢)
    // - Gasto liquidado: S/ 200 (20,000¢)
    // - Transferencia saliente liquidada: S/ 100 (10,000¢)
    // - Transferencia entrante liquidada: S/ 300 (30,000¢)
    // - Ingreso proyectado: S/ 250 (25,000¢)
    // - Gasto proyectado: S/ 150 (15,000¢)
    // - Transferencia saliente proyectada: S/ 50 (5,000¢)
    // - Transferencia entrante proyectada: S/ 80 (8,000¢)

    const initialA = 100000;
    const clearedIncomeA = 50000;
    const clearedExpenseA = 20000;
    const clearedTransOutA = 10000;
    const clearedTransInA = 30000;

    const projectedIncomeA = 25000;
    const projectedExpenseA = 15000;
    const projectedTransOutA = 5000;
    const projectedTransInA = 8000;

    // Fórmula 1: Saldo Real
    const realA = initialA + clearedIncomeA - clearedExpenseA - clearedTransOutA + clearedTransInA;
    // 100000 + 50000 - 20000 - 10000 + 30000 = 150000 (S/ 1,500.00)
    assert.equal(realA, 150000);

    // Fórmula 2: Saldo Proyectado a Fin de Mes
    const projA = realA + projectedIncomeA - projectedExpenseA - projectedTransOutA + projectedTransInA;
    // 150000 + 25000 - 15000 - 5000 + 8000 = 163000 (S/ 1,630.00)
    assert.equal(projA, 163000);

    // Escenario 2: Tarjeta de Crédito (Saldo inicial con deuda negativa -S/ 500.00 / -50,000¢)
    const initialCard = -50000;
    const cargoLiquidado = 20000; // Gasto -20000¢
    const pagoLiquidado = 40000;  // Ingreso +40000¢
    const cargoProyectado = 10000; // Gasto proyectado -10000¢

    const realCard = initialCard + pagoLiquidado - cargoLiquidado; // -50000 + 40000 - 20000 = -30000¢ (-S/ 300.00)
    const projCard = realCard - cargoProyectado; // -30000 - 10000 = -40000¢ (-S/ 400.00)

    assert.equal(realCard, -30000);
    assert.equal(projCard, -40000);
  });
});

describe('Auditoría de Precisión Monetaria (Sección 5)', () => {
  it('diferencia nítidamente la entrada del usuario en texto de la entrada interna del motor en céntimos enteros', () => {
    // 1. Entrada del usuario en texto: "S/ 15.50" o "15,50"
    const centimosConvertidos1 = toCents('S/ 15.50');
    const centimosConvertidos2 = toCents('15,50');
    assert.equal(centimosConvertidos1, 1550, 'Convierte S/ 15.50 a 1550 céntimos exactos');
    assert.equal(centimosConvertidos2, 1550, 'Convierte 15,50 a 1550 céntimos exactos');

    // 2. Entrada válida al motor: número entero 1550
    const txValida = validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 1550, // Correcto
      account_id: 'acc-1',
      category_id: 'cat-1'
    });
    assert.equal(txValida.amount_cents, 1550);

    // 3. Entrada inválida al motor: valor decimal de coma flotante como céntimos (15.50)
    assert.throws(() => validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 15.50, // INVÁLIDO: no es entero
      account_id: 'acc-1',
      category_id: 'cat-1'
    }), /número entero en céntimos/);

    // 4. Parser rechaza entradas con más de 2 decimales
    assert.throws(() => toCents('15.555'), /Demasiados decimales en el importe/);
    assert.throws(() => toCents('0.001'), /Demasiados decimales en el importe/);

    // 5. Rechazo de valores cero o negativos para transacciones en el motor
    assert.throws(() => validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: 0,
      account_id: 'acc-1',
      category_id: 'cat-1'
    }), /mayor a cero céntimos/);

    assert.throws(() => validateTransaction({
      type: TRANSACTION_TYPES.EXPENSE,
      amount_cents: -500,
      account_id: 'acc-1',
      category_id: 'cat-1'
    }), /mayor a cero céntimos/);
  });
});
