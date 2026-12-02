/**
 * Mi Espacio 2027 - Pruebas Unitarias del Parser de Notificaciones (Yape, Lemon Cash y Gmail)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SUPPORTED_APPS,
  OPERATION_KINDS,
  parseNotificationPayload,
  parseAmountStringToCents,
  matchExpenseCategory,
  matchIncomeCategory
} from '../../supabase/functions/expense-webhook/parser.js';

describe('Parser de Notificaciones Android (Yape, Lemon Cash y Gmail)', () => {
  it('1. parsea notificaciones reales de pagos salientes de Yape como gastos', () => {
    const res1 = parseNotificationPayload({
      package_name: 'com.bcp.innovacxion.yapeapp',
      title: 'Yape!',
      text: 'Yapeaste S/ 15.50 a Tambo+ el 02/12/2026'
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.kind, OPERATION_KINDS.EXPENSE);
    assert.equal(res1.source_app, SUPPORTED_APPS.YAPE);
    assert.equal(res1.amount_cents, 1550);
    assert.equal(res1.merchant, 'Tambo+');

    const res2 = parseNotificationPayload({
      title: 'Yape',
      text: 'Enviaste un pago por S/ 1,250.90 a María López.'
    });
    assert.equal(res2.ok, true);
    assert.equal(res2.kind, OPERATION_KINDS.EXPENSE);
    assert.equal(res2.amount_cents, 125090);
    assert.equal(res2.merchant, 'María López');

    const res3 = parseNotificationPayload({
      app: 'yape',
      text: 'Tu pago de S/ 89.50 a ENEL DISTRIBUCION fue exitoso.'
    });
    assert.equal(res3.ok, true);
    assert.equal(res3.kind, OPERATION_KINDS.EXPENSE);
    assert.equal(res3.amount_cents, 8950);
    assert.equal(res3.merchant, 'ENEL DISTRIBUCION');
  });

  it('2. Yape propio ("Daniel Elías Diaz te envió un pago") -> Transferencia Lemon Cash hacia Yape', () => {
    const self1 = parseNotificationPayload({
      package_name: 'com.bcp.innovacxion.yapeapp',
      title: 'Confirmación de Pago',
      text: 'Yape! Daniel Elías Diaz te envió un pago por S/ 100.00'
    });
    assert.equal(self1.ok, true);
    assert.equal(self1.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(self1.source_app, SUPPORTED_APPS.LEMON_CASH);
    assert.equal(self1.destination_app, SUPPORTED_APPS.YAPE);
    assert.equal(self1.amount_cents, 10000);

    // También funciona sin tildes o con apellido completo
    const self2 = parseNotificationPayload({
      package_name: 'com.bcp.innovacxion.yapeapp',
      title: 'Yape!',
      text: 'Daniel Diaz Chunga te envió un pago por S/ 45.50'
    });
    assert.equal(self2.ok, true);
    assert.equal(self2.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(self2.source_app, SUPPORTED_APPS.LEMON_CASH);
    assert.equal(self2.destination_app, SUPPORTED_APPS.YAPE);
    assert.equal(self2.amount_cents, 4550);
  });

  it('3. Yape recibido de otra persona ("te envió un pago") -> Ingreso liquidado en Yape', () => {
    const thirdParty = parseNotificationPayload({
      package_name: 'com.bcp.innovacxion.yapeapp',
      title: 'Confirmación de Pago',
      text: 'Yape! Juan Pérez te envió un pago por S/ 50.00'
    });
    assert.equal(thirdParty.ok, true);
    assert.equal(thirdParty.kind, OPERATION_KINDS.INCOME);
    assert.equal(thirdParty.source_app, SUPPORTED_APPS.YAPE);
    assert.equal(thirdParty.destination_app, null);
    assert.equal(thirdParty.amount_cents, 5000);
    assert.equal(thirdParty.merchant, 'Juan Pérez');
    assert.equal(thirdParty.description, 'Yape recibido de Juan Pérez');
  });

  it('4. parsea consumos de la app Lemon Cash y correos de Gmail (com.google.android.gm) de Lemon Cash', () => {
    // App Lemon Cash directa
    const appLemon = parseNotificationPayload({
      package_name: 'com.lemoncash.app',
      title: 'Lemon Cash',
      text: 'Pagaste S/ 45.90 en Starbucks Perú con tu Lemon Card'
    });
    assert.equal(appLemon.ok, true);
    assert.equal(appLemon.kind, OPERATION_KINDS.EXPENSE);
    assert.equal(appLemon.source_app, SUPPORTED_APPS.LEMON_CASH);
    assert.equal(appLemon.amount_cents, 4590);
    assert.equal(appLemon.merchant, 'Starbucks Perú');

    // Gmail: comprobante de pago de Lemon Cash
    const gmailPay = parseNotificationPayload({
      package_name: 'com.google.android.gm',
      title: 'Lemon Cash',
      text: 'Comprobante de pago',
      big_text: 'Pagaste S/ 32.50 en Plaza Vea con tu Lemon Card'
    });
    assert.equal(gmailPay.ok, true);
    assert.equal(gmailPay.channel, 'gmail');
    assert.equal(gmailPay.kind, OPERATION_KINDS.EXPENSE);
    assert.equal(gmailPay.source_app, SUPPORTED_APPS.LEMON_CASH);
    assert.equal(gmailPay.amount_cents, 3250);
    assert.equal(gmailPay.merchant, 'Plaza Vea');

    // Gmail: comprobante de transferencia a un tercero -> gasto en Lemon Cash
    const gmailTransferOther = parseNotificationPayload({
      package_name: 'com.google.android.gm',
      title: 'Lemon',
      text: 'Comprobante de transferencia',
      big_text: 'Transferiste S/ 80.00 a Carlos Mendoza'
    });
    assert.equal(gmailTransferOther.ok, true);
    assert.equal(gmailTransferOther.kind, OPERATION_KINDS.EXPENSE);
    assert.equal(gmailTransferOther.source_app, SUPPORTED_APPS.LEMON_CASH);
    assert.equal(gmailTransferOther.amount_cents, 8000);
    assert.equal(gmailTransferOther.merchant, 'Carlos Mendoza');

    // Gmail: transferencia de Lemon a Daniel Elías Díaz -> misma dedup_key que Yape propio (evita doble descuento!)
    const gmailSelf = parseNotificationPayload({
      package_name: 'com.google.android.gm',
      title: 'Lemon Cash',
      text: 'Comprobante de transferencia',
      big_text: 'Transferiste S/ 100.00 a Daniel Elías Diaz'
    });
    const yapeSelf = parseNotificationPayload({
      package_name: 'com.bcp.innovacxion.yapeapp',
      title: 'Yape!',
      text: 'Daniel Elías Diaz te envió un pago por S/ 100.00'
    });
    assert.equal(gmailSelf.ok, true);
    assert.equal(gmailSelf.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(gmailSelf.dedup_key, yapeSelf.dedup_key);
  });

  it('5. ignora correos Gmail que no son de Lemon Cash, cashbacks, promociones y USD', () => {
    const randomGmail = parseNotificationPayload({
      package_name: 'com.google.android.gm',
      title: 'LinkedIn',
      text: 'Tienes 3 nuevos mensajes de reclutadores'
    });
    assert.equal(randomGmail.ok, false);
    assert.equal(randomGmail.ignored, true);
    assert.equal(randomGmail.reason, 'gmail_not_lemon_cash');

    const cashback = parseNotificationPayload({
      package_name: 'com.lemoncash.app',
      title: 'Lemon Cash',
      text: 'Recibiste S/ 2.50 de cashback por tu compra!'
    });
    assert.equal(cashback.ok, false);
    assert.equal(cashback.ignored, true);
    assert.equal(cashback.reason, 'incoming_or_non_expense');

    const promo = parseNotificationPayload({
      app: 'yape',
      title: 'Yape Promos',
      text: 'Aprovecha 20% de descuento hoy en cines!'
    });
    assert.equal(promo.ok, false);
    assert.equal(promo.ignored, true);
    assert.equal(promo.reason, 'not_a_payment_notification');

    const usd = parseNotificationPayload({
      app: 'lemon_cash',
      text: 'Pagaste USD 12.99 en OpenAI con tu Lemon Card'
    });
    assert.equal(usd.ok, false);
    assert.equal(usd.ignored, true);
    assert.equal(usd.reason, 'currency_not_pen');
  });

  it('6. soporta campos pre-parseados directos y autoclasificación de gastos e ingresos', () => {
    const direct = parseNotificationPayload({
      app: 'yape',
      amount: '32.40',
      merchant: 'Uber Trip'
    });
    assert.equal(direct.ok, true);
    assert.equal(direct.kind, OPERATION_KINDS.EXPENSE);
    assert.equal(direct.amount_cents, 3240);

    assert.equal(parseAmountStringToCents('1.250,75'), 125075);
    assert.equal(parseAmountStringToCents('1,250.75'), 125075);

    const mockCats = [
      { id: 'c1', name: 'Alimentación y Supermercado', type: 'expense', is_active: true, deleted_at: null },
      { id: 'c2', name: 'Transporte y Movilidad', type: 'expense', is_active: true, deleted_at: null },
      { id: 'c3', name: 'Otros Gastos', type: 'expense', is_active: true, deleted_at: null },
      { id: 'i1', name: 'Otros Ingresos', type: 'income', is_active: true, deleted_at: null }
    ];
    assert.equal(matchExpenseCategory('Uber Trip', mockCats).id, 'c2');
    assert.equal(matchExpenseCategory('Starbucks Perú', mockCats).id, 'c1');
    assert.equal(matchExpenseCategory('Ferretería Don Pepe', mockCats).id, 'c3');
    assert.equal(matchIncomeCategory(mockCats).id, 'i1');
  });
});
