/**
 * Mi Espacio 2027 - Pruebas Unitarias de Deudas, Cuotas y Repositorios (Subfase 1.4.1)
 * Cobertura completa de modelos, cálculos de saldos, generación de cronogramas,
 * estados dinámicos de vencimiento, validaciones monetarias y repositorios.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEBT_TYPES,
  DEBT_SUBTYPES,
  DEBT_STATUS,
  DEBT_ACCOUNTING_TYPES,
  validateDebt,
  createDebtEntity,
  calculateDebtStatus,
  calculateDebtConsolidatedStatus,
  normalizeDateString
} from '../../src/modules/finances/models/debt.model.js';
import {
  INSTALLMENT_STATUS,
  validateInstallment,
  createInstallmentEntity,
  calculateInstallmentStatus,
  generateUniformSchedule,
  validateCustomSchedule,
  generateScheduleDueDates
} from '../../src/modules/finances/models/installment.model.js';
import { DebtRepository } from '../../src/database/repositories/debt.repo.js';
import { InstallmentRepository } from '../../src/database/repositories/installment.repo.js';
import { MAX_CENTS } from '../../src/core/money.js';

describe('Modelo de Deudas y Préstamos (debt.model.js)', () => {
  it('1. valida y normaliza una deuda por pagar (payable) con intereses en céntimos enteros', () => {
    const input = {
      type: DEBT_TYPES.PAYABLE,
      subtype: DEBT_SUBTYPES.BANK_LOAN,
      title: 'Préstamo Personal BCP',
      counterparty_name: 'Banco de Crédito del Perú',
      original_amount_cents: 1000000, // S/ 10,000.00
      interest_amount_cents: 150000,  // S/ 1,500.00
      start_date: '2026-11-01',
      due_date: '2027-11-01',
      has_installments: true,
      installment_count: 12,
      notes: 'Crédito efectivo con tasa fija'
    };

    const validated = validateDebt(input);

    assert.equal(validated.type, 'payable');
    assert.equal(validated.subtype, 'bank_loan');
    assert.equal(validated.title, 'Préstamo Personal BCP');
    assert.equal(validated.counterparty_name, 'Banco de Crédito del Perú');
    assert.equal(validated.original_amount_cents, 1000000);
    assert.equal(validated.interest_amount_cents, 150000);
    assert.equal(validated.total_amount_cents, 1150000); // 1,000,000 + 150,000
    assert.equal(validated.paid_amount_cents, 0);
    assert.equal(validated.remaining_amount_cents, 1150000);
    assert.equal(validated.currency, 'PEN');
    assert.equal(validated.has_installments, true);
    assert.equal(validated.installment_count, 12);
  });

  it('2. valida y normaliza un préstamo otorgado por cobrar (receivable) sin intereses', () => {
    const input = {
      type: DEBT_TYPES.RECEIVABLE,
      subtype: DEBT_SUBTYPES.PERSONAL,
      title: 'Préstamo a Carlos Pérez',
      counterparty_name: 'Carlos Pérez',
      original_amount_cents: 50000, // S/ 500.00
      interest_amount_cents: 0,
      start_date: '2026-11-15',
      due_date: '2026-12-15',
      has_installments: false
    };

    const validated = validateDebt(input);

    assert.equal(validated.type, 'receivable');
    assert.equal(validated.subtype, 'personal');
    assert.equal(validated.original_amount_cents, 50000);
    assert.equal(validated.interest_amount_cents, 0);
    assert.equal(validated.total_amount_cents, 50000);
    assert.equal(validated.remaining_amount_cents, 50000);
    assert.equal(validated.has_installments, false);
    assert.equal(validated.installment_count, 1);
  });

  it('3. rechaza tipos y subtipos de deuda no válidos', () => {
    assert.throws(() => validateDebt({
      type: 'invalido',
      title: 'Deuda',
      counterparty_name: 'Acreedor',
      original_amount_cents: 10000
    }), /Tipo de deuda inválido/);

    assert.throws(() => validateDebt({
      type: DEBT_TYPES.PAYABLE,
      subtype: 'inexistente',
      title: 'Deuda',
      counterparty_name: 'Acreedor',
      original_amount_cents: 10000
    }), /Subtipo de deuda inválido/);
  });

  it('4. rechaza importes monetarios decimales (flotantes), cadenas, ceros o negativos', () => {
    // Decimales en coma flotante
    assert.throws(() => validateDebt({
      type: DEBT_TYPES.PAYABLE,
      title: 'Test',
      counterparty_name: 'Test',
      original_amount_cents: 100.50
    }), /número entero en céntimos/);

    // Strings
    assert.throws(() => validateDebt({
      type: DEBT_TYPES.PAYABLE,
      title: 'Test',
      counterparty_name: 'Test',
      original_amount_cents: '10000'
    }), /número entero en céntimos/);

    // Cero
    assert.throws(() => validateDebt({
      type: DEBT_TYPES.PAYABLE,
      title: 'Test',
      counterparty_name: 'Test',
      original_amount_cents: 0
    }), /mayor a cero céntimos/);

    // Negativo
    assert.throws(() => validateDebt({
      type: DEBT_TYPES.PAYABLE,
      title: 'Test',
      counterparty_name: 'Test',
      original_amount_cents: -5000
    }), /mayor a cero céntimos/);

    // Interés negativo
    assert.throws(() => validateDebt({
      type: DEBT_TYPES.PAYABLE,
      title: 'Test',
      counterparty_name: 'Test',
      original_amount_cents: 50000,
      interest_amount_cents: -100
    }), /no puede ser negativo/);

    // Límite máximo excedido
    assert.throws(() => validateDebt({
      type: DEBT_TYPES.PAYABLE,
      title: 'Test',
      counterparty_name: 'Test',
      original_amount_cents: MAX_CENTS + 1
    }), /excede el límite máximo/);
  });

  it('5. valida coherencia cronológica (due_date no puede ser anterior a start_date)', () => {
    assert.throws(() => validateDebt({
      type: DEBT_TYPES.PAYABLE,
      title: 'Test',
      counterparty_name: 'Test',
      original_amount_cents: 50000,
      start_date: '2026-11-20',
      due_date: '2026-11-10' // Anterior a inicio
    }), /no puede ser anterior a la fecha de inicio/);
  });

  it('6. calcula correctamente saldos acumulados (paid_amount_cents y remaining_amount_cents)', () => {
    const validated = validateDebt({
      type: DEBT_TYPES.PAYABLE,
      title: 'Tarjeta de Crédito en Cuotas',
      counterparty_name: 'BBVA',
      original_amount_cents: 30000, // S/ 300.00
      interest_amount_cents: 3000,  // S/ 30.00 -> Total S/ 330.00
      paid_amount_cents: 11000      // Ya se pagaron S/ 110.00
    });

    assert.equal(validated.total_amount_cents, 33000);
    assert.equal(validated.paid_amount_cents, 11000);
    assert.equal(validated.remaining_amount_cents, 22000); // 33,000 - 11,000 = 22,000
  });

  it('7. crea entidad completa con UUID, versión 1, timestamps y estado inicial', () => {
    const entity = createDebtEntity({
      type: DEBT_TYPES.PAYABLE,
      title: 'Préstamo Familiar',
      counterparty_name: 'Hermano',
      original_amount_cents: 20000,
      due_date: '2026-12-31'
    });

    assert.ok(entity.id);
    assert.equal(entity.version, 1);
    assert.equal(entity.deleted_at, null);
    assert.ok(entity.created_at);
    assert.ok(entity.updated_at);
    assert.equal(entity.status, DEBT_STATUS.PENDING);
  });

  it('8. calcula dinámicamente el estado: PENDING, PARTIALLY_PAID, PAID y OVERDUE según fecha de corte', () => {
    const debt = {
      total_amount_cents: 100000,
      paid_amount_cents: 0,
      remaining_amount_cents: 100000,
      due_date: '2026-11-20'
    };

    // Caso A: Sin pagos, antes de la fecha de vencimiento -> PENDING
    assert.equal(calculateDebtStatus(debt, '2026-11-10'), DEBT_STATUS.PENDING);

    // Caso B: Con pagos parciales, antes de la fecha de vencimiento -> PARTIALLY_PAID
    const partialDebt = { ...debt, paid_amount_cents: 30000, remaining_amount_cents: 70000 };
    assert.equal(calculateDebtStatus(partialDebt, '2026-11-10'), DEBT_STATUS.PARTIALLY_PAID);

    // Caso C: Fecha de corte posterior al vencimiento con saldo pendiente -> OVERDUE
    assert.equal(calculateDebtStatus(debt, '2026-11-25'), DEBT_STATUS.OVERDUE);
    assert.equal(calculateDebtStatus(partialDebt, '2026-11-25'), DEBT_STATUS.OVERDUE);

    // Caso D: Saldo pendiente igual a cero -> PAID (incluso si la fecha venció)
    const paidDebt = { ...debt, paid_amount_cents: 100000, remaining_amount_cents: 0 };
    assert.equal(calculateDebtStatus(paidDebt, '2026-11-10'), DEBT_STATUS.PAID);
    assert.equal(calculateDebtStatus(paidDebt, '2026-11-25'), DEBT_STATUS.PAID);
  });

  it('8b. valida desglose granular de capital e intereses acumulados y sus invariantes matemáticas en la deuda', () => {
    const debt = validateDebt({
      type: DEBT_TYPES.PAYABLE,
      title: 'Crédito Vehicular',
      counterparty_name: 'Banco Santander',
      original_amount_cents: 5000000, // S/ 50,000.00
      interest_amount_cents: 600000,  // S/ 6,000.00 -> Total S/ 56,000.00
      paid_principal_amount_cents: 1500000, // S/ 15,000.00 pagados de capital
      paid_interest_amount_cents: 200000    // S/ 2,000.00 pagados de intereses
    });

    assert.equal(debt.original_amount_cents, 5000000);
    assert.equal(debt.interest_amount_cents, 600000);
    assert.equal(debt.total_amount_cents, 5600000);

    // Desglose pagado y saldo derivado
    assert.equal(debt.paid_principal_amount_cents, 1500000);
    assert.equal(debt.paid_interest_amount_cents, 200000);
    assert.equal(debt.paid_amount_cents, 1700000); // 1,500,000 + 200,000

    assert.equal(debt.remaining_principal_amount_cents, 3500000); // 5,000,000 - 1,500,000
    assert.equal(debt.remaining_interest_amount_cents, 400000);   // 600,000 - 200,000
    assert.equal(debt.remaining_amount_cents, 3900000);           // 3,500,000 + 400,000

    // Invariante exacta
    assert.equal(
      debt.total_amount_cents,
      debt.paid_amount_cents + debt.remaining_amount_cents
    );
    assert.equal(
      debt.paid_amount_cents,
      debt.paid_principal_amount_cents + debt.paid_interest_amount_cents
    );
    assert.equal(
      debt.remaining_amount_cents,
      debt.remaining_principal_amount_cents + debt.remaining_interest_amount_cents
    );
  });

  it('8c. rechaza pagos acumulados superiores al capital o intereses originales y relaciones incoherentes', () => {
    // Exceso de capital pagado
    assert.throws(() => validateDebt({
      type: DEBT_TYPES.PAYABLE,
      title: 'Error Capital',
      counterparty_name: 'Banco',
      original_amount_cents: 100000,
      interest_amount_cents: 10000,
      paid_principal_amount_cents: 100001,
      paid_interest_amount_cents: 0
    }), /no puede superar el capital original/);

    // Exceso de interés pagado
    assert.throws(() => validateDebt({
      type: DEBT_TYPES.PAYABLE,
      title: 'Error Interés',
      counterparty_name: 'Banco',
      original_amount_cents: 100000,
      interest_amount_cents: 10000,
      paid_principal_amount_cents: 50000,
      paid_interest_amount_cents: 10001
    }), /intereses pactados/);

    // Incoherencia entre paid_amount_cents y desglose
    assert.throws(() => validateDebt({
      type: DEBT_TYPES.PAYABLE,
      title: 'Error Desglose',
      counterparty_name: 'Banco',
      original_amount_cents: 100000,
      interest_amount_cents: 10000,
      paid_amount_cents: 60000,
      paid_principal_amount_cents: 40000,
      paid_interest_amount_cents: 10000 // suma 50000 !== 60000
    }), /incoherente con la suma de capital e intereses/);

    // Valores negativos
    assert.throws(() => validateDebt({
      type: DEBT_TYPES.PAYABLE,
      title: 'Error Negativo',
      counterparty_name: 'Banco',
      original_amount_cents: 100000,
      paid_principal_amount_cents: -500
    }), /no puede ser negativo/);
  });

  it('8d. calcula el estado consolidado de la deuda evaluando cuotas vencidas intermedias', () => {
    const debt = {
      id: 'dbt-12meses',
      total_amount_cents: 120000,
      paid_amount_cents: 20000,
      remaining_amount_cents: 100000,
      due_date: '2027-11-01' // Vence en 1 año
    };

    const installments = [
      {
        id: 'inst-1',
        debt_id: 'dbt-12meses',
        installment_number: 1,
        due_date: '2026-11-01',
        remaining_amount_cents: 0,
        status: INSTALLMENT_STATUS.PAID
      },
      {
        id: 'inst-2',
        debt_id: 'dbt-12meses',
        installment_number: 2,
        due_date: '2026-11-15',
        remaining_amount_cents: 10000, // Cuota pendiente impaga
        status: INSTALLMENT_STATUS.PENDING
      },
      {
        id: 'inst-3',
        debt_id: 'dbt-12meses',
        installment_number: 3,
        due_date: '2026-12-15',
        remaining_amount_cents: 10000,
        status: INSTALLMENT_STATUS.PENDING
      }
    ];

    // Al 2026-11-10: la cuota 1 está pagada, la cuota 2 vence el 15 -> PARTIALLY_PAID
    assert.equal(
      calculateDebtStatus(debt, '2026-11-10', installments),
      DEBT_STATUS.PARTIALLY_PAID
    );

    // Al 2026-11-20: la cuota 2 ya venció el 15 y sigue impaga -> OVERDUE consolidado, aunque la deuda vence en 2027
    assert.equal(
      calculateDebtStatus(debt, '2026-11-20', installments),
      DEBT_STATUS.OVERDUE
    );
    // Probamos también con el alias explícito
    assert.equal(
      calculateDebtConsolidatedStatus(debt, '2026-11-20', installments),
      DEBT_STATUS.OVERDUE
    );

    // Si la cuota 2 se paga y se evalúa al 2026-11-20:
    const installmentsAfterPayment = [
      installments[0],
      { ...installments[1], remaining_amount_cents: 0, status: INSTALLMENT_STATUS.PAID },
      installments[2]
    ];
    assert.equal(
      calculateDebtStatus(debt, '2026-11-20', installmentsAfterPayment),
      DEBT_STATUS.PARTIALLY_PAID
    );

    // Si la deuda entera está pagada (remaining_amount_cents === 0):
    const fullyPaidDebt = { ...debt, paid_amount_cents: 120000, remaining_amount_cents: 0 };
    assert.equal(
      calculateDebtStatus(fullyPaidDebt, '2026-11-20', installments),
      DEBT_STATUS.PAID
    );
  });

  it('8e. escenario específico: una cuota vencida con saldo pendiente marca la deuda como OVERDUE', () => {
    const debt = {
      id: 'dbt-esc-1',
      total_amount_cents: 30000,
      paid_amount_cents: 4000,
      remaining_amount_cents: 26000,
      due_date: '2027-02-01'
    };

    // Cuota 1 venció el 2026-11-10 y tiene abono parcial (aún tiene saldo pendiente de 6,000¢)
    const installments = [
      {
        id: 'inst-1',
        debt_id: 'dbt-esc-1',
        installment_number: 1,
        due_date: '2026-11-10',
        total_installment_cents: 10000,
        paid_amount_cents: 4000,
        remaining_amount_cents: 6000,
        status: INSTALLMENT_STATUS.PARTIALLY_PAID,
        deleted_at: null
      },
      {
        id: 'inst-2',
        debt_id: 'dbt-esc-1',
        installment_number: 2,
        due_date: '2026-12-10',
        total_installment_cents: 10000,
        paid_amount_cents: 0,
        remaining_amount_cents: 10000,
        status: INSTALLMENT_STATUS.PENDING,
        deleted_at: null
      }
    ];

    assert.equal(calculateDebtStatus(debt, '2026-11-15', installments), DEBT_STATUS.OVERDUE);
  });

  it('8f. escenario específico: una cuota vencida completamente pagada NO marca la deuda como OVERDUE', () => {
    const debt = {
      id: 'dbt-esc-2',
      total_amount_cents: 30000,
      paid_amount_cents: 10000,
      remaining_amount_cents: 20000,
      due_date: '2027-02-01'
    };

    // Cuota 1 tiene fecha pasada (2026-11-10), pero su saldo pendiente es 0 (incluso con status desactualizado)
    const installments = [
      {
        id: 'inst-1',
        debt_id: 'dbt-esc-2',
        installment_number: 1,
        due_date: '2026-11-10',
        total_installment_cents: 10000,
        paid_amount_cents: 10000,
        remaining_amount_cents: 0,
        status: INSTALLMENT_STATUS.PENDING, // Estado persistido obsoleto a propósito
        deleted_at: null
      },
      {
        id: 'inst-2',
        debt_id: 'dbt-esc-2',
        installment_number: 2,
        due_date: '2026-12-10',
        total_installment_cents: 20000,
        paid_amount_cents: 0,
        remaining_amount_cents: 20000,
        status: INSTALLMENT_STATUS.PENDING,
        deleted_at: null
      }
    ];

    assert.equal(calculateDebtStatus(debt, '2026-11-20', installments), DEBT_STATUS.PARTIALLY_PAID);
  });

  it('8g. escenario específico: una deuda con todas sus cuotas pagadas retorna PAID incluso tras el vencimiento', () => {
    const debt = {
      id: 'dbt-esc-3',
      total_amount_cents: 20000,
      paid_amount_cents: 20000,
      remaining_amount_cents: 0,
      due_date: '2026-11-15'
    };

    const installments = [
      {
        id: 'inst-1',
        debt_id: 'dbt-esc-3',
        installment_number: 1,
        due_date: '2026-10-15',
        total_installment_cents: 10000,
        paid_amount_cents: 10000,
        remaining_amount_cents: 0,
        status: INSTALLMENT_STATUS.PAID,
        deleted_at: null
      },
      {
        id: 'inst-2',
        debt_id: 'dbt-esc-3',
        installment_number: 2,
        due_date: '2026-11-15',
        total_installment_cents: 10000,
        paid_amount_cents: 10000,
        remaining_amount_cents: 0,
        status: INSTALLMENT_STATUS.PAID,
        deleted_at: null
      }
    ];

    // Antes y después de la fecha de vencimiento contractual
    assert.equal(calculateDebtStatus(debt, '2026-11-01', installments), DEBT_STATUS.PAID);
    assert.equal(calculateDebtStatus(debt, '2027-01-10', installments), DEBT_STATUS.PAID);
  });

  it('8h. escenario específico: una cuota eliminada lógicamente (deleted_at) no debe afectar el estado', () => {
    const debt = {
      id: 'dbt-esc-4',
      total_amount_cents: 20000,
      paid_amount_cents: 0,
      remaining_amount_cents: 20000,
      due_date: '2027-03-01'
    };

    const installments = [
      {
        id: 'inst-deleted-overdue',
        debt_id: 'dbt-esc-4',
        installment_number: 1,
        due_date: '2026-10-01', // Fecha vencida hace más de un mes
        total_installment_cents: 10000,
        paid_amount_cents: 0,
        remaining_amount_cents: 10000,
        status: INSTALLMENT_STATUS.OVERDUE,
        deleted_at: '2026-10-05T12:00:00.000Z' // Eliminada lógicamente
      },
      {
        id: 'inst-active-future',
        debt_id: 'dbt-esc-4',
        installment_number: 2,
        due_date: '2026-12-15', // Aún dentro de plazo
        total_installment_cents: 20000,
        paid_amount_cents: 0,
        remaining_amount_cents: 20000,
        status: INSTALLMENT_STATUS.PENDING,
        deleted_at: null
      }
    ];

    // Al 2026-11-20, la cuota vencida está eliminada y la activa aún no vence -> PENDING
    assert.equal(calculateDebtStatus(debt, '2026-11-20', installments), DEBT_STATUS.PENDING);
  });

  it('8i. escenario específico: deuda con vencimiento contractual y cuotas en fechas diferentes', () => {
    // Caso 1: Vencimiento contractual lejano (2027-06-01), cuotas en fechas intermedias distintas
    const debtLongContract = {
      id: 'dbt-esc-5a',
      total_amount_cents: 30000,
      paid_amount_cents: 10000,
      remaining_amount_cents: 20000,
      due_date: '2027-06-01'
    };
    const installmentsMixed = [
      {
        id: 'inst-a1',
        due_date: '2026-11-05',
        total_installment_cents: 10000,
        paid_amount_cents: 10000,
        remaining_amount_cents: 0,
        deleted_at: null
      },
      {
        id: 'inst-a2',
        due_date: '2026-12-20',
        total_installment_cents: 10000,
        paid_amount_cents: 0,
        remaining_amount_cents: 10000,
        deleted_at: null
      },
      {
        id: 'inst-a3',
        due_date: '2027-03-10',
        total_installment_cents: 10000,
        paid_amount_cents: 0,
        remaining_amount_cents: 10000,
        deleted_at: null
      }
    ];

    // Al 2026-12-01: cuota 1 pagada, cuota 2 vence el 20 de dic, contrato en junio 2027 -> PARTIALLY_PAID
    assert.equal(calculateDebtStatus(debtLongContract, '2026-12-01', installmentsMixed), DEBT_STATUS.PARTIALLY_PAID);
    // Al 2026-12-25: cuota 2 venció aunque el contrato vence recién en junio 2027 -> OVERDUE
    assert.equal(calculateDebtStatus(debtLongContract, '2026-12-25', installmentsMixed), DEBT_STATUS.OVERDUE);

    // Caso 2: Vencimiento contractual anterior (2026-11-30) mientras una cuota reprogramada tiene fecha posterior (2026-12-30)
    const debtShortContract = {
      id: 'dbt-esc-5b',
      total_amount_cents: 20000,
      paid_amount_cents: 10000,
      remaining_amount_cents: 10000,
      due_date: '2026-11-30'
    };
    const installmentsLaterDue = [
      {
        id: 'inst-b1',
        due_date: '2026-11-10',
        total_installment_cents: 10000,
        paid_amount_cents: 10000,
        remaining_amount_cents: 0,
        deleted_at: null
      },
      {
        id: 'inst-b2',
        due_date: '2026-12-30',
        total_installment_cents: 10000,
        paid_amount_cents: 0,
        remaining_amount_cents: 10000,
        deleted_at: null
      }
    ];

    // Al 2026-11-25 (antes del contrato y de la cuota 2): PARTIALLY_PAID
    assert.equal(calculateDebtStatus(debtShortContract, '2026-11-25', installmentsLaterDue), DEBT_STATUS.PARTIALLY_PAID);
    // Al 2026-12-05 (venció el contrato el 30 nov con saldo pendiente, aunque cuota 2 dice 30 dic): OVERDUE
    assert.equal(calculateDebtStatus(debtShortContract, '2026-12-05', installmentsLaterDue), DEBT_STATUS.OVERDUE);
  });
});

describe('Modelo de Cuotas y Cronogramas (installment.model.js)', () => {
  it('9. valida una cuota individual con capital, intereses y saldos derivados', () => {
    const input = {
      debt_id: 'dbt-12345',
      installment_number: 1,
      due_date: '2026-12-05',
      principal_amount_cents: 80000, // S/ 800.00
      interest_amount_cents: 12000,  // S/ 120.00
      paid_amount_cents: 0
    };

    const validated = validateInstallment(input);

    assert.equal(validated.debt_id, 'dbt-12345');
    assert.equal(validated.installment_number, 1);
    assert.equal(validated.due_date, '2026-12-05');
    assert.equal(validated.principal_amount_cents, 80000);
    assert.equal(validated.interest_amount_cents, 12000);
    assert.equal(validated.total_installment_cents, 92000);
    assert.equal(validated.remaining_amount_cents, 92000);
  });

  it('10. calcula el estado dinámico de una cuota (pending, partially_paid, paid, overdue)', () => {
    const inst = {
      due_date: '2026-11-15',
      total_installment_cents: 50000,
      paid_amount_cents: 0,
      remaining_amount_cents: 50000
    };

    assert.equal(calculateInstallmentStatus(inst, '2026-11-10'), INSTALLMENT_STATUS.PENDING);
    assert.equal(calculateInstallmentStatus(inst, '2026-11-20'), INSTALLMENT_STATUS.OVERDUE);

    const partial = { ...inst, paid_amount_cents: 20000, remaining_amount_cents: 30000 };
    assert.equal(calculateInstallmentStatus(partial, '2026-11-10'), INSTALLMENT_STATUS.PARTIALLY_PAID);
    assert.equal(calculateInstallmentStatus(partial, '2026-11-20'), INSTALLMENT_STATUS.OVERDUE);

    const paid = { ...inst, paid_amount_cents: 50000, remaining_amount_cents: 0 };
    assert.equal(calculateInstallmentStatus(paid, '2026-11-20'), INSTALLMENT_STATUS.PAID);
  });

  it('10b. valida desglose granular de capital e intereses en cuotas individuales y sus saldos', () => {
    const inst = validateInstallment({
      debt_id: 'dbt-test',
      installment_number: 1,
      due_date: '2026-12-01',
      principal_amount_cents: 40000, // S/ 400.00
      interest_amount_cents: 8000,   // S/ 80.00 -> Total S/ 480.00
      paid_principal_amount_cents: 20000, // S/ 200.00 abonados a capital
      paid_interest_amount_cents: 8000    // S/ 80.00 abonados a interés (interés cancelado)
    });

    assert.equal(inst.principal_amount_cents, 40000);
    assert.equal(inst.interest_amount_cents, 8000);
    assert.equal(inst.total_installment_cents, 48000);

    assert.equal(inst.paid_principal_amount_cents, 20000);
    assert.equal(inst.paid_interest_amount_cents, 8000);
    assert.equal(inst.paid_amount_cents, 28000);

    assert.equal(inst.remaining_principal_amount_cents, 20000);
    assert.equal(inst.remaining_interest_amount_cents, 0);
    assert.equal(inst.remaining_amount_cents, 20000);

    // Invariante de suma de cuota
    assert.equal(
      inst.total_installment_cents,
      inst.paid_amount_cents + inst.remaining_amount_cents
    );
  });

  it('10c. rechaza cuotas con pagos incoherentes o importes negativos', () => {
    // Exceso de capital pagado en cuota
    assert.throws(() => validateInstallment({
      debt_id: 'dbt-test',
      installment_number: 1,
      due_date: '2026-12-01',
      principal_amount_cents: 40000,
      interest_amount_cents: 5000,
      paid_principal_amount_cents: 40001,
      paid_interest_amount_cents: 0
    }), /supera el capital de la cuota/);

    // Exceso de interés pagado en cuota
    assert.throws(() => validateInstallment({
      debt_id: 'dbt-test',
      installment_number: 1,
      due_date: '2026-12-01',
      principal_amount_cents: 40000,
      interest_amount_cents: 5000,
      paid_principal_amount_cents: 20000,
      paid_interest_amount_cents: 5001
    }), /superan los intereses de la cuota/);

    // Incoherencia de suma
    assert.throws(() => validateInstallment({
      debt_id: 'dbt-test',
      installment_number: 1,
      due_date: '2026-12-01',
      principal_amount_cents: 40000,
      interest_amount_cents: 5000,
      paid_amount_cents: 30000,
      paid_principal_amount_cents: 20000,
      paid_interest_amount_cents: 5000 // 25000 !== 30000
    }), /incoherente con la suma de capital e intereses/);

    // Importe negativo en capital pagado
    assert.throws(() => validateInstallment({
      debt_id: 'dbt-test',
      installment_number: 1,
      due_date: '2026-12-01',
      principal_amount_cents: 40000,
      paid_principal_amount_cents: -100
    }), /no puede ser negativo/);
  });

  it('11. genera cronograma uniforme de 1 cuota cuadrando exactamente', () => {
    const debt = {
      id: 'dbt-1cuota',
      original_amount_cents: 10000,
      interest_amount_cents: 1000,
      installment_count: 1,
      start_date: '2026-11-01',
      due_date: '2026-12-01'
    };

    const schedule = generateUniformSchedule(debt);
    assert.equal(schedule.length, 1);
    assert.equal(schedule[0].installment_number, 1);
    assert.equal(schedule[0].principal_amount_cents, 10000);
    assert.equal(schedule[0].interest_amount_cents, 1000);
    assert.equal(schedule[0].total_installment_cents, 11000);
    assert.equal(schedule[0].due_date, '2026-12-01');
  });

  it('12. genera cronograma de 3 cuotas con reparto exacto de residuo de céntimos', () => {
    // S/ 100.00 capital (10,000 céntimos) entre 3 = 3,333.33...
    // Reparto: 3334, 3333, 3333 (suma exacta = 10,000)
    // S/ 10.00 interés (1,000 céntimos) entre 3 = 333.33...
    // Reparto: 334, 333, 333 (suma exacta = 1,000)
    const debt = {
      id: 'dbt-3cuotas',
      original_amount_cents: 10000,
      interest_amount_cents: 1000,
      installment_count: 3,
      start_date: '2026-11-01',
      due_date: '2027-02-01'
    };

    const schedule = generateUniformSchedule(debt);
    assert.equal(schedule.length, 3);

    // Cuota 1 recibe el céntimo adicional de residuo
    assert.equal(schedule[0].principal_amount_cents, 3334);
    assert.equal(schedule[0].interest_amount_cents, 334);
    assert.equal(schedule[0].total_installment_cents, 3668);

    assert.equal(schedule[1].principal_amount_cents, 3333);
    assert.equal(schedule[1].interest_amount_cents, 333);
    assert.equal(schedule[1].total_installment_cents, 3666);

    assert.equal(schedule[2].principal_amount_cents, 3333);
    assert.equal(schedule[2].interest_amount_cents, 333);
    assert.equal(schedule[2].total_installment_cents, 3666);

    // Comprobación de suma total idéntica
    const sumPrincipal = schedule.reduce((acc, c) => acc + c.principal_amount_cents, 0);
    const sumInterest = schedule.reduce((acc, c) => acc + c.interest_amount_cents, 0);
    const sumTotal = schedule.reduce((acc, c) => acc + c.total_installment_cents, 0);

    assert.equal(sumPrincipal, 10000);
    assert.equal(sumInterest, 1000);
    assert.equal(sumTotal, 11000);
  });

  it('13. genera cronogramas de 6 y 12 cuotas cuadrando exactamente el último céntimo', () => {
    // 6 cuotas con capital impar
    const debt6 = {
      id: 'dbt-6cuotas',
      original_amount_cents: 50005, // 50,005 céntimos
      interest_amount_cents: 2503,  // 2,503 céntimos
      installment_count: 6,
      start_date: '2026-11-01',
      due_date: '2027-05-01'
    };
    const schedule6 = generateUniformSchedule(debt6);
    assert.equal(schedule6.length, 6);
    const sumP6 = schedule6.reduce((acc, c) => acc + c.principal_amount_cents, 0);
    const sumI6 = schedule6.reduce((acc, c) => acc + c.interest_amount_cents, 0);
    assert.equal(sumP6, 50005);
    assert.equal(sumI6, 2503);

    // 12 cuotas bancarias
    const debt12 = {
      id: 'dbt-12cuotas',
      original_amount_cents: 1200000, // S/ 12,000.00
      interest_amount_cents: 180050,  // S/ 1,800.50
      installment_count: 12,
      start_date: '2026-11-01',
      due_date: '2027-11-01'
    };
    const schedule12 = generateUniformSchedule(debt12);
    assert.equal(schedule12.length, 12);
    const sumP12 = schedule12.reduce((acc, c) => acc + c.principal_amount_cents, 0);
    const sumI12 = schedule12.reduce((acc, c) => acc + c.interest_amount_cents, 0);
    assert.equal(sumP12, 1200000);
    assert.equal(sumI12, 180050);
  });

  it('14. valida cronogramas con cuotas personalizadas y desiguales correctamente', () => {
    const debt = {
      id: 'dbt-custom',
      original_amount_cents: 100000, // S/ 1,000.00
      interest_amount_cents: 10000,  // S/ 100.00
      total_amount_cents: 110000,
      installment_count: 3,
      start_date: '2026-11-01',
      due_date: '2027-02-01'
    };

    // Cronograma desigual: Cuota 1 mayor (S/ 500), Cuota 2 menor (S/ 300), Cuota 3 (S/ 300)
    const customInstallments = [
      {
        installment_number: 1,
        due_date: '2026-12-01',
        principal_amount_cents: 45000,
        interest_amount_cents: 5000
      },
      {
        installment_number: 2,
        due_date: '2027-01-01',
        principal_amount_cents: 28000,
        interest_amount_cents: 2000
      },
      {
        installment_number: 3,
        due_date: '2027-02-01',
        principal_amount_cents: 27000,
        interest_amount_cents: 3000
      }
    ];

    const validated = validateCustomSchedule(customInstallments, debt);
    assert.equal(validated.length, 3);
    assert.equal(validated[0].total_installment_cents, 50000);
    assert.equal(validated[1].total_installment_cents, 30000);
    assert.equal(validated[2].total_installment_cents, 30000);
  });

  it('15. rechaza cronogramas personalizados que no cuadren con la deuda en céntimos', () => {
    const debt = {
      id: 'dbt-custom-fail',
      original_amount_cents: 100000,
      interest_amount_cents: 10000,
      total_amount_cents: 110000,
      installment_count: 2,
      start_date: '2026-11-01',
      due_date: '2027-01-01'
    };

    // Falla por 1 céntimo en capital
    const customFails = [
      {
        installment_number: 1,
        due_date: '2026-12-01',
        principal_amount_cents: 50001, // 1 céntimo más
        interest_amount_cents: 5000
      },
      {
        installment_number: 2,
        due_date: '2027-01-01',
        principal_amount_cents: 50000,
        interest_amount_cents: 5000
      }
    ];

    assert.throws(
      () => validateCustomSchedule(customFails, debt),
      /Descuadre en amortización de capital/
    );
  });
});

describe('Repositorio de Deudas (DebtRepository)', () => {
  function createMockDbOps() {
    const storage = new Map();

    return {
      storage,
      async getById(store, id) {
        const item = storage.get(id);
        return item ? { ...item } : null;
      },
      async getAll(store) {
        return Array.from(storage.values()).map(item => ({ ...item }));
      },
      async getByIndex(store, indexName, value) {
        return Array.from(storage.values())
          .filter(item => item[indexName.replace('idx_', '').replace('debts_', '').replace('installments_', '')] === value)
          .map(item => ({ ...item }));
      },
      async putItem(store, item) {
        storage.set(item.id, { ...item });
        return item.id;
      },
      async putBatch(store, items) {
        for (const item of items) {
          storage.set(item.id, { ...item });
        }
      }
    };
  }

  it('16. guarda, incrementa versión y recupera deudas por ID y filtros', async () => {
    const mockOps = createMockDbOps();
    const repo = new DebtRepository(mockOps);

    const debt1 = createDebtEntity({
      type: DEBT_TYPES.PAYABLE,
      title: 'Deuda BCP',
      counterparty_name: 'BCP',
      original_amount_cents: 50000
    });

    const debt2 = createDebtEntity({
      type: DEBT_TYPES.RECEIVABLE,
      title: 'Préstamo Amigo',
      counterparty_name: 'Juan',
      original_amount_cents: 30000
    });

    // Guardar
    await repo.save(debt1);
    await repo.save(debt2);

    // Recuperar por ID
    const found1 = await repo.getById(debt1.id);
    assert.ok(found1);
    assert.equal(found1.title, 'Deuda BCP');
    assert.equal(found1.version, 1);

    // Actualizar e incrementar versión
    found1.notes = 'Nota actualizada';
    const updated = await repo.save(found1);
    assert.equal(updated.version, 2);

    // Filtro por tipo
    const payables = await repo.getByType(DEBT_TYPES.PAYABLE);
    assert.equal(payables.length, 1);
    assert.equal(payables[0].id, debt1.id);

    const receivables = await repo.getByType(DEBT_TYPES.RECEIVABLE);
    assert.equal(receivables.length, 1);
    assert.equal(receivables[0].id, debt2.id);
  });

  it('17. realiza borrado lógico (softDelete) y restauración lógica (restore)', async () => {
    const mockOps = createMockDbOps();
    const repo = new DebtRepository(mockOps);

    const debt = createDebtEntity({
      type: DEBT_TYPES.PAYABLE,
      title: 'Deuda a Eliminar',
      counterparty_name: 'Acreedor',
      original_amount_cents: 10000
    });

    await repo.save(debt);

    // Borrado lógico
    await repo.softDelete(debt.id);

    // Búsqueda ordinaria excluye borrados
    const notFound = await repo.getById(debt.id, false);
    assert.equal(notFound, null);

    const listActive = await repo.getAll({ includeDeleted: false });
    assert.equal(listActive.length, 0);

    // Registro físico permanece en DB con deleted_at
    const physicalRecord = await repo.getById(debt.id, true);
    assert.ok(physicalRecord);
    assert.ok(physicalRecord.deleted_at);

    // Restauración lógica
    await repo.restore(debt.id);
    const restored = await repo.getById(debt.id, false);
    assert.ok(restored);
    assert.equal(restored.deleted_at, null);
  });
});

describe('Repositorio de Cuotas (InstallmentRepository)', () => {
  function createMockDbOps() {
    const storage = new Map();

    return {
      storage,
      async getById(store, id) {
        const item = storage.get(id);
        return item ? { ...item } : null;
      },
      async getAll(store) {
        return Array.from(storage.values()).map(item => ({ ...item }));
      },
      async getByIndex(store, indexName, value) {
        return Array.from(storage.values())
          .filter(item => item.debt_id === value)
          .map(item => ({ ...item }));
      },
      async putItem(store, item) {
        storage.set(item.id, { ...item });
        return item.id;
      },
      async putBatch(store, items) {
        for (const item of items) {
          storage.set(item.id, { ...item });
        }
      }
    };
  }

  it('18. persiste lote de cuotas (saveBatch) y las recupera ordenadas por cuota asc', async () => {
    const mockOps = createMockDbOps();
    const repo = new InstallmentRepository(mockOps);

    const debtId = 'dbt-test-batch';
    const schedule = generateUniformSchedule({
      id: debtId,
      original_amount_cents: 30000,
      interest_amount_cents: 3000,
      installment_count: 3,
      start_date: '2026-11-01',
      due_date: '2027-02-01'
    });

    await repo.saveBatch(schedule);

    const retrieved = await repo.getByDebtId(debtId);
    assert.equal(retrieved.length, 3);
    assert.equal(retrieved[0].installment_number, 1);
    assert.equal(retrieved[1].installment_number, 2);
    assert.equal(retrieved[2].installment_number, 3);
  });

  it('19. recupera cuotas pendientes vencidas a una fecha con getDuePending', async () => {
    const mockOps = createMockDbOps();
    const repo = new InstallmentRepository(mockOps);

    const debtId = 'dbt-vencidas';
    const inst1 = createInstallmentEntity({
      debt_id: debtId,
      installment_number: 1,
      due_date: '2026-11-10',
      principal_amount_cents: 10000
    });
    const inst2 = createInstallmentEntity({
      debt_id: debtId,
      installment_number: 2,
      due_date: '2026-12-10',
      principal_amount_cents: 10000
    });

    await repo.save(inst1);
    await repo.save(inst2);

    // Consulta al 2026-11-20 (la cuota 1 está vencida/exigible, la 2 aún no)
    const duePending = await repo.getDuePending('2026-11-20');
    assert.equal(duePending.length, 1);
    assert.equal(duePending[0].id, inst1.id);
  });

  it('20. realiza borrado lógico y restauración en cascada por debt_id', async () => {
    const mockOps = createMockDbOps();
    const repo = new InstallmentRepository(mockOps);

    const debtId = 'dbt-cascada';
    const schedule = generateUniformSchedule({
      id: debtId,
      original_amount_cents: 20000,
      installment_count: 2,
      start_date: '2026-11-01',
      due_date: '2027-01-01'
    });

    await repo.saveBatch(schedule);

    // Borrado en cascada
    await repo.softDeleteByDebtId(debtId);

    const active = await repo.getByDebtId(debtId, false);
    assert.equal(active.length, 0);

    const allPhysical = await repo.getByDebtId(debtId, true);
    assert.equal(allPhysical.length, 2);
    assert.ok(allPhysical[0].deleted_at);
    assert.ok(allPhysical[1].deleted_at);

    // Restauración en cascada
    await repo.restoreByDebtId(debtId);
    const restored = await repo.getByDebtId(debtId, false);
    assert.equal(restored.length, 2);
    assert.equal(restored[0].deleted_at, null);
    assert.equal(restored[1].deleted_at, null);
  });
});
