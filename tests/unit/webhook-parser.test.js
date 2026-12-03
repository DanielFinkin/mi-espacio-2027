/**
 * Mi Espacio 2027 - Pruebas Unitarias del Parser OCR de Capturas Compartidas (source: "ocr_share")
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SUPPORTED_ACCOUNTS,
  OPERATION_KINDS,
  parseOcrSharePayload,
  matchExpenseCategoryOcr
} from '../../supabase/functions/expense-webhook/parser.js';

const MOCK_CATEGORIES = [
  { id: 'cat-food', name: 'Alimentación y Supermercado', type: 'expense', is_active: true, deleted_at: null },
  { id: 'cat-trans', name: 'Transporte y Movilidad', type: 'expense', is_active: true, deleted_at: null },
  { id: 'cat-health', name: 'Salud y Farmacia', type: 'expense', is_active: true, deleted_at: null },
  { id: 'cat-serv', name: 'Servicios Básicos (Luz, Agua, Net)', type: 'expense', is_active: true, deleted_at: null },
  { id: 'cat-other', name: 'Otros Gastos', type: 'expense', is_active: true, deleted_at: null }
];

describe('Parser OCR Exclusivo de Capturas Compartidas (source: "ocr_share")', () => {
  it('1. rechaza/ignora notificaciones pasivas de Yape/Gmail sin source="ocr_share"', () => {
    const notifYape = parseOcrSharePayload({
      package_name: 'com.bcp.innovacxion.yapeapp',
      title: 'Yape!',
      text: 'Yapeaste S/ 15.50 a Tambo+'
    });
    assert.equal(notifYape.ok, false);
    assert.equal(notifYape.ignored, true);
    assert.equal(notifYape.reason, 'only_ocr_share_accepted');

    const notifGmail = parseOcrSharePayload({
      source: 'notification',
      package_name: 'com.google.android.gm',
      title: 'Lemon Cash',
      text: 'Pagaste S/ 40.00 en Metro'
    });
    assert.equal(notifGmail.ok, false);
    assert.equal(notifGmail.ignored, true);
    assert.equal(notifGmail.reason, 'only_ocr_share_accepted');
  });

  it('2. Regla 1 (Transferencias propias): Lemon Cash, BBVA SUELDO e Interbank hacia Daniel Elías Díaz -> Transferencia a Yape', () => {
    // Caso A: Captura de Lemon Cash hacia Daniel Elías Diaz -> Lemon Cash -> Yape
    const lemonToYape = parseOcrSharePayload({
      source: 'ocr_share',
      text: `Lemon Cash
Transferencia exitosa
S/ 120.00
Destinatario: Daniel Elías Diaz
N° de operación: LEM994821`
    });
    assert.equal(lemonToYape.ok, true);
    assert.equal(lemonToYape.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(lemonToYape.source_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(lemonToYape.destination_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(lemonToYape.amount_cents, 12000);
    assert.equal(lemonToYape.operation_code, 'LEM994821');
    assert.equal(lemonToYape.has_op_code, true);

    // Caso B: Captura de BBVA SUELDO hacia Daniel Diaz (destino Yape)
    const bbvaToYape = parseOcrSharePayload({
      source: 'ocr_share',
      text: `BBVA
¡Operación exitosa!
S/ 250.50
Cuenta origen: Cuenta Sueldo
Beneficiario: DANIEL ELIAS DIAZ CHUNGA
Banco destino: Yape
Cód. de operación: 00458912`
    });
    assert.equal(bbvaToYape.ok, true);
    assert.equal(bbvaToYape.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(bbvaToYape.source_account_key, SUPPORTED_ACCOUNTS.BBVA);
    assert.equal(bbvaToYape.destination_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(bbvaToYape.amount_cents, 25050);

    // Caso C: Captura de Interbank hacia Lemon Cash (titular Daniel Diaz)
    const ibkToLemon = parseOcrSharePayload({
      source: 'ocr_share',
      text: `Interbank
Constancia de transferencia
S/ 300.00
Para: Daniel Diaz
Destino: Lemon Cash`
    });
    assert.equal(ibkToLemon.ok, true);
    assert.equal(ibkToLemon.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(ibkToLemon.source_account_key, SUPPORTED_ACCOUNTS.INTERBANK);
    assert.equal(ibkToLemon.destination_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(ibkToLemon.amount_cents, 30000);

    // Caso D: Captura de Yape propio hacia Interbank
    const yapeToIbk = parseOcrSharePayload({
      source: 'ocr_share',
      text: `¡Yapeaste!
S/ 80.00
Daniel Elías Díaz
Destino: Interbank
N° de operación: 77889911`
    });
    assert.equal(yapeToIbk.ok, true);
    assert.equal(yapeToIbk.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(yapeToIbk.source_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(yapeToIbk.destination_account_key, SUPPORTED_ACCOUNTS.INTERBANK);
    assert.equal(yapeToIbk.amount_cents, 8000);
  });

  it('3. Regla 2 (Comidas y gastos diarios): voucher Yape / Lemon Cash a comercios o terceros -> Gasto Liquidado con Alimentación por defecto', () => {
    // Voucher Yape de almuerzo/menú a persona natural -> Gasto en Yape, categoría por defecto Alimentación
    const yapeMenu = parseOcrSharePayload({
      source: 'ocr_share',
      text: `¡Yapeaste!
S/ 14.00
Rosa Quispe Mamani
02 dic. 2026 - 1:15 p. m.
Código de seguridad: 452
N° de operación: 01928374`
    });
    assert.equal(yapeMenu.ok, true);
    assert.equal(yapeMenu.kind, OPERATION_KINDS.EXPENSE);
    assert.equal(yapeMenu.source_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(yapeMenu.amount_cents, 1400);
    assert.equal(yapeMenu.merchant, 'Rosa Quispe Mamani');
    assert.equal(yapeMenu.operation_code, '01928374');
    assert.equal(matchExpenseCategoryOcr(yapeMenu.merchant, MOCK_CATEGORIES).id, 'cat-food');

    // Voucher Lemon Cash de compra en Starbucks -> Gasto en Lemon Cash -> Alimentación
    const lemonCoffee = parseOcrSharePayload({
      source: 'ocr_share',
      text: `Lemon Cash
Pagaste S/ 18.50 en Starbucks Miraflores
Con tu Lemon Card`
    });
    assert.equal(lemonCoffee.ok, true);
    assert.equal(lemonCoffee.kind, OPERATION_KINDS.EXPENSE);
    assert.equal(lemonCoffee.source_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(lemonCoffee.amount_cents, 1850);
    assert.equal(lemonCoffee.merchant, 'Starbucks Miraflores');
    assert.equal(matchExpenseCategoryOcr(lemonCoffee.merchant, MOCK_CATEGORIES).id, 'cat-food');

    // Comercio específico de otra categoría (Uber / Inkafarma) mantiene su categoría correspondiente
    assert.equal(matchExpenseCategoryOcr('Uber Trip Lima', MOCK_CATEGORIES).id, 'cat-trans');
    assert.equal(matchExpenseCategoryOcr('Inkafarma Av. Arequipa', MOCK_CATEGORIES).id, 'cat-health');
    assert.equal(matchExpenseCategoryOcr('Enel Distribución', MOCK_CATEGORIES).id, 'cat-serv');
  });

  it('4. ignora capturas en USD y genera dedup_key idéntico para la misma captura', () => {
    const usd = parseOcrSharePayload({
      source: 'ocr_share',
      text: `Lemon Cash
Pagaste USD 15.00 en Amazon`
    });
    assert.equal(usd.ok, false);
    assert.equal(usd.ignored, true);
    assert.equal(usd.reason, 'currency_not_pen');

    const shot1 = parseOcrSharePayload({
      source: 'ocr_share',
      text: `¡Yapeaste!\nS/ 12.50\nTambo+\nN° de operación: 55443322`
    });
    const shot2 = parseOcrSharePayload({
      source: 'ocr_share',
      text: `¡Yapeaste!\nS/ 12.50\nTambo+\nN° de operación: 55443322`
    });
    assert.equal(shot1.dedup_key, shot2.dedup_key);
    assert.equal(shot1.dedup_key, 'ocr_expense|op:55443322');
  });

  it('5. acepta payload.text como array de strings (MacroDroid {lvjson=texto_ocr}) uniéndolo con \\n', () => {
    const fromArrayExpense = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['¡Yapeaste!', 'S/ 16.50', 'Chifa Dragón', '02 dic. 2026 - 8:30 p. m.', 'N° de operación: 99887766']
    });
    assert.equal(fromArrayExpense.ok, true);
    assert.equal(fromArrayExpense.kind, OPERATION_KINDS.EXPENSE);
    assert.equal(fromArrayExpense.source_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(fromArrayExpense.amount_cents, 1650);
    assert.equal(fromArrayExpense.merchant, 'Chifa Dragón');
    assert.equal(fromArrayExpense.operation_code, '99887766');

    const fromArrayTransfer = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['Lemon Cash', 'Transferencia exitosa', 'S/ 90.00', 'Destinatario: Daniel Elías Diaz']
    });
    assert.equal(fromArrayTransfer.ok, true);
    assert.equal(fromArrayTransfer.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(fromArrayTransfer.source_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(fromArrayTransfer.destination_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(fromArrayTransfer.amount_cents, 9000);
  });
});
