/**
 * Mi Espacio 2027 - Pruebas Unitarias del Parser de Notificaciones (Yape y Lemon Cash)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SUPPORTED_APPS,
  parseNotificationPayload,
  parseAmountStringToCents,
  matchExpenseCategory
} from '../../supabase/functions/expense-webhook/parser.js';

describe('Parser de Notificaciones Android (Yape y Lemon Cash)', () => {
  it('1. parsea notificaciones reales de pagos salientes de Yape', () => {
    const res1 = parseNotificationPayload({
      package_name: 'com.bcp.innovacxion.yapeapp',
      title: 'Yape!',
      text: 'Yapeaste S/ 15.50 a Tambo+ el 02/12/2026'
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.app, SUPPORTED_APPS.YAPE);
    assert.equal(res1.amount_cents, 1550);
    assert.equal(res1.merchant, 'Tambo+');

    const res2 = parseNotificationPayload({
      title: 'Yape',
      text: 'Enviaste un pago por S/ 1,250.90 a María López.'
    });
    assert.equal(res2.ok, true);
    assert.equal(res2.app, SUPPORTED_APPS.YAPE);
    assert.equal(res2.amount_cents, 125090);
    assert.equal(res2.merchant, 'María López');

    const res3 = parseNotificationPayload({
      app: 'yape',
      text: 'Tu pago de S/ 89.50 a ENEL DISTRIBUCION fue exitoso.'
    });
    assert.equal(res3.ok, true);
    assert.equal(res3.amount_cents, 8950);
    assert.equal(res3.merchant, 'ENEL DISTRIBUCION');
  });

  it('2. parsea notificaciones reales de consumos con Lemon Cash', () => {
    const res1 = parseNotificationPayload({
      package_name: 'com.lemoncash.app',
      title: 'Lemon Cash',
      text: 'Pagaste S/ 45.90 en Starbucks Perú con tu Lemon Card'
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.app, SUPPORTED_APPS.LEMON_CASH);
    assert.equal(res1.amount_cents, 4590);
    assert.equal(res1.merchant, 'Starbucks Perú');

    const res2 = parseNotificationPayload({
      app: 'lemon_cash',
      text: 'Compra aprobada por S/ 120 en PLAZA VEA SAN ISIDRO'
    });
    assert.equal(res2.ok, true);
    assert.equal(res2.app, SUPPORTED_APPS.LEMON_CASH);
    assert.equal(res2.amount_cents, 12000);
    assert.equal(res2.merchant, 'PLAZA VEA SAN ISIDRO');

    const res3 = parseNotificationPayload({
      title: 'Lemon',
      text: 'Gastaste S/ 19,90 en Rappi!'
    });
    assert.equal(res3.ok, true);
    assert.equal(res3.amount_cents, 1990);
    assert.equal(res3.merchant, 'Rappi');
  });

  it('3. ignora ingresos recibidos, cashbacks, promociones y divisas distintas a PEN', () => {
    // Yape recibido (ingreso, NO gasto)
    const incomingYape = parseNotificationPayload({
      package_name: 'com.bcp.innovacxion.yapeapp',
      title: 'Yape!',
      text: 'Juan Pérez te envió un pago por S/ 50.00'
    });
    assert.equal(incomingYape.ok, false);
    assert.equal(incomingYape.ignored, true);
    assert.equal(incomingYape.reason, 'incoming_or_non_expense');

    // Cashback de Lemon
    const cashback = parseNotificationPayload({
      package_name: 'com.lemoncash.app',
      title: 'Lemon Cash',
      text: 'Recibiste S/ 2.50 de cashback por tu compra!'
    });
    assert.equal(cashback.ok, false);
    assert.equal(cashback.ignored, true);
    assert.equal(cashback.reason, 'incoming_or_non_expense');

    // Notificación promocional
    const promo = parseNotificationPayload({
      app: 'yape',
      title: 'Yape Promos',
      text: 'Aprovecha 20% de descuento hoy en cines!'
    });
    assert.equal(promo.ok, false);
    assert.equal(promo.ignored, true);
    assert.equal(promo.reason, 'not_a_payment_notification');

    // Consumo en dólares USD (no PEN)
    const usd = parseNotificationPayload({
      app: 'lemon_cash',
      text: 'Pagaste USD 12.99 en OpenAI con tu Lemon Card'
    });
    assert.equal(usd.ok, false);
    assert.equal(usd.ignored, true);
    assert.equal(usd.reason, 'currency_not_pen');
  });

  it('4. soporta campos pre-parseados directos y autoclasificación inteligente de categorías', () => {
    const direct = parseNotificationPayload({
      app: 'yape',
      amount: '32.40',
      merchant: 'Uber Trip'
    });
    assert.equal(direct.ok, true);
    assert.equal(direct.amount_cents, 3240);
    assert.equal(direct.merchant, 'Uber Trip');

    assert.equal(parseAmountStringToCents('1.250,75'), 125075);
    assert.equal(parseAmountStringToCents('1,250.75'), 125075);

    const mockCats = [
      { id: 'c1', name: 'Alimentación y Supermercado', type: 'expense', is_active: true, deleted_at: null },
      { id: 'c2', name: 'Transporte y Movilidad', type: 'expense', is_active: true, deleted_at: null },
      { id: 'c3', name: 'Otros Gastos', type: 'expense', is_active: true, deleted_at: null }
    ];
    assert.equal(matchExpenseCategory('Uber Trip', mockCats).id, 'c2');
    assert.equal(matchExpenseCategory('Starbucks Perú', mockCats).id, 'c1');
    assert.equal(matchExpenseCategory('Ferretería Don Pepe', mockCats).id, 'c3');
  });
});
