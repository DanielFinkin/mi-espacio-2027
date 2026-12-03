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
    assert.equal(shot1.dedup_key, 'op:55443322');
  });

  it('7. extrae códigos de operación de Yape (Nro. de operación), Interbank/BBVA (Código de operación) y Lemon Cash (ID/Operación) y deja dedup_key=null si no hay código', () => {
    // Yape con "Nro. de operación" en línea siguiente
    const yapeNro = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['¡Yapeaste!', 'S/ 8.00', 'Bodega Don Lucho', 'Nro. de operación', '04829173']
    });
    assert.equal(yapeNro.ok, true);
    assert.equal(yapeNro.operation_code, '04829173');
    assert.equal(yapeNro.dedup_key, 'op:04829173');

    // Interbank / BBVA con "Código de operación:" y frase "Operación exitosa" (no debe capturar EXITOSA)
    const ibkCode = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['Interbank', '¡Operación exitosa!', 'S/ 25.00', 'Daniel E Diaz C', '... ... 707 - Yape', 'Código de operación: 00918273']
    });
    assert.equal(ibkCode.ok, true);
    assert.equal(ibkCode.operation_code, '00918273');
    assert.equal(ibkCode.dedup_key, 'op:00918273');

    // Lemon Cash con "ID:" o "Operación:"
    const lemonId = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['Lemon Cash', 'Pagaste S/ 19.90 en Rappi', 'ID: LEM-774411']
    });
    assert.equal(lemonId.ok, true);
    assert.equal(lemonId.operation_code, 'LEM-774411');
    assert.equal(lemonId.dedup_key, 'op:LEM-774411');

    const lemonOp = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['Lemon Cash', 'Pagaste S/ 12.00 en Starbucks', 'Operación: 88332211']
    });
    assert.equal(lemonOp.ok, true);
    assert.equal(lemonOp.operation_code, '88332211');
    assert.equal(lemonOp.dedup_key, 'op:88332211');

    // Sin código de operación (pago en la calle): operation_code y dedup_key deben ser null (sin bloqueo por tiempo)
    const noCode = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['¡Yapeaste!', 'S/ 5.00', 'Puesto de Jugos', '¡Operación exitosa!']
    });
    assert.equal(noCode.ok, true);
    assert.equal(noCode.operation_code, null);
    assert.equal(noCode.has_op_code, false);
    assert.equal(noCode.dedup_key, null);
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

  it('6. aplica mapa exacto de celulares afiliados (892 -> Interbank, 707+Yape -> Yape, 707+Lemon -> Lemon Cash, 707+Plin/BBVA -> BBVA SUELDO) y montos enteros/decimales', () => {
    // A. *** *** 892 + Plin desde Yape -> Transferencia Yape -> Interbank (monto entero S/ 1)
    const yapeTo892 = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['¡Yapeaste!', 'S/ 1', 'Daniel E Diaz C', '*** *** 892', 'Destino: Plin', 'N° de operación: 11002233']
    });
    assert.equal(yapeTo892.ok, true);
    assert.equal(yapeTo892.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(yapeTo892.source_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(yapeTo892.destination_account_key, SUPPORTED_ACCOUNTS.INTERBANK);
    assert.equal(yapeTo892.amount_cents, 100);

    // B. ... ... 707 - Yape desde Interbank -> Transferencia Interbank -> Yape (monto S/ 12 entero)
    const ibkTo707Yape = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['Interbank', '¡Pago exitoso!', 'S/ 12', 'Daniel Elías Díaz Chunga', '... ... 707 - Yape']
    });
    assert.equal(ibkTo707Yape.ok, true);
    assert.equal(ibkTo707Yape.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(ibkTo707Yape.source_account_key, SUPPORTED_ACCOUNTS.INTERBANK);
    assert.equal(ibkTo707Yape.destination_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(ibkTo707Yape.amount_cents, 1200);

    // C. *** *** 707 + Lemon desde BBVA -> Transferencia BBVA SUELDO -> Lemon Cash (monto S/ 34,50 con coma)
    const bbvaTo707Lemon = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['BBVA', 'Transferencia exitosa', 'S/ 34,50', 'Daniel Elias Diaz Chunga', '*** *** 707', 'Destino: Lemon']
    });
    assert.equal(bbvaTo707Lemon.ok, true);
    assert.equal(bbvaTo707Lemon.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(bbvaTo707Lemon.source_account_key, SUPPORTED_ACCOUNTS.BBVA);
    assert.equal(bbvaTo707Lemon.destination_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(bbvaTo707Lemon.amount_cents, 3450);

    // D. *** *** 707 + Plin (sin mencionar Yape ni Lemon en destino) desde Yape -> Transferencia Yape -> BBVA SUELDO (monto S/ 11.50)
    const yapeTo707PlinBbva = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['¡Yapeaste!', 'S/ 11.50', 'Daniel Diaz', '*** *** 707', 'Destino: Plin']
    });
    assert.equal(yapeTo707PlinBbva.ok, true);
    assert.equal(yapeTo707PlinBbva.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(yapeTo707PlinBbva.source_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(yapeTo707PlinBbva.destination_account_key, SUPPORTED_ACCOUNTS.BBVA);
    assert.equal(yapeTo707PlinBbva.amount_cents, 1150);

    // E. *** *** 707 + Plin desde Interbank -> Transferencia Interbank -> BBVA SUELDO (monto S/ 1.00)
    const ibkTo707PlinBbva = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['Interbank', 'Constancia Plin', 'S/ 1.00', 'Para: Daniel E Diaz C', '*** *** 707', 'Plin']
    });
    assert.equal(ibkTo707PlinBbva.ok, true);
    assert.equal(ibkTo707PlinBbva.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(ibkTo707PlinBbva.source_account_key, SUPPORTED_ACCOUNTS.INTERBANK);
    assert.equal(ibkTo707PlinBbva.destination_account_key, SUPPORTED_ACCOUNTS.BBVA);
    assert.equal(ibkTo707PlinBbva.amount_cents, 100);

    // F. Monto en miles entero (S/ 1,000) desde Lemon Cash hacia *** *** 892 -> Interbank
    const lemonTo892Thousand = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['Lemon', 'Envío exitoso', 'S/ 1,000', 'Daniel Elías Díaz Chunga', '*** *** 892', 'Interbank']
    });
    assert.equal(lemonTo892Thousand.ok, true);
    assert.equal(lemonTo892Thousand.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(lemonTo892Thousand.source_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(lemonTo892Thousand.destination_account_key, SUPPORTED_ACCOUNTS.INTERBANK);
    assert.equal(lemonTo892Thousand.amount_cents, 100000);
  });

  it('8. trata Dale como sinónimo exacto de Lemon Cash tanto en destino (Yape -> Dale / 707) como en origen', () => {
    // A. Comprobante Yape hacia Dale (multilínea real de Yape Perú con *** *** 707) -> Transferencia Yape -> Lemon Cash
    const yapeToDaleMultiline = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        '¡Yapeaste!',
        'S/ 50',
        'Daniel Elías Díaz Chunga',
        '02 dic. 2026 - 11:02 p. m.',
        'Nro. de celular',
        '*** *** 707',
        'Destino',
        'Dale',
        'Nro. de operación',
        '09871234'
      ]
    });
    assert.equal(yapeToDaleMultiline.ok, true);
    assert.equal(yapeToDaleMultiline.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(yapeToDaleMultiline.source_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(yapeToDaleMultiline.destination_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(yapeToDaleMultiline.amount_cents, 5000);
    assert.equal(yapeToDaleMultiline.operation_code, '09871234');
    assert.equal(yapeToDaleMultiline.description, 'Transferencia Yape → Lemon Cash (OCR)');

    // B. Comprobante Yape hacia Destino: Dale en una sola línea -> Transferencia Yape -> Lemon Cash
    const yapeToDaleInline = parseOcrSharePayload({
      source: 'ocr_share',
      text: '¡Yapeaste!\nS/ 25.50\nDaniel E Diaz C\nNro. de celular: *** *** 707\nDestino: Dale\nNro. de operación: 09871235'
    });
    assert.equal(yapeToDaleInline.ok, true);
    assert.equal(yapeToDaleInline.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(yapeToDaleInline.source_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(yapeToDaleInline.destination_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(yapeToDaleInline.amount_cents, 2550);

    // C. Comprobante con origen Dale hacia Yape (*** *** 707) -> Transferencia Lemon Cash -> Yape
    const daleOriginToYape = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['Dale', 'Transferencia exitosa', 'S/ 30.00', 'Para: Daniel Elías Díaz Chunga', '*** *** 707 - Yape']
    });
    assert.equal(daleOriginToYape.ok, true);
    assert.equal(daleOriginToYape.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(daleOriginToYape.source_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(daleOriginToYape.destination_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(daleOriginToYape.amount_cents, 3000);

    // D. Comprobante con origen Dale hacia comercio -> Gasto en Lemon Cash
    const daleOriginExpense = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['Dale', 'Pago exitoso', 'S/ 14.90', 'Comercio: Tambo+']
    });
    assert.equal(daleOriginExpense.ok, true);
    assert.equal(daleOriginExpense.kind, OPERATION_KINDS.EXPENSE);
    assert.equal(daleOriginExpense.source_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(daleOriginExpense.amount_cents, 1490);
    assert.equal(daleOriginExpense.merchant, 'Tambo+');

    // E. No confundir subcadenas como "Magdalena" con Dale
    const magdalenaExpense = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['¡Yapeaste!', 'S/ 12.00', 'Panadería Magdalena']
    });
    assert.equal(magdalenaExpense.ok, true);
    assert.equal(magdalenaExpense.kind, OPERATION_KINDS.EXPENSE);
    assert.equal(magdalenaExpense.source_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(magdalenaExpense.merchant, 'Panadería Magdalena');
  });

  it('9. comprobante real Lemon Cash ("Constancia de envío" + Destino: Yape + Enviado por Daniel -> Persona destinataria tercero + códigos largos/UUID)', () => {
    // A. Envío real desde Lemon Cash al Yape de un tercero (PEN 2.00)
    const lemonToThirdParty = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        'Constancia de envío',
        'PEN 2.00',
        '02/12/2026 - 23:15',
        'Destino',
        'Yape',
        'Enviado por',
        'Daniel Elías Diaz',
        'Persona destinataria',
        'Nombre',
        'Rodrigo Silvano Zapata Pinedo',
        'N° de operación',
        '2026120223151709224152845260',
        'ID de la transacción',
        'f47ac10b-58cc-4372-a567-0e02b2c3d479',
        'LEMON'
      ]
    });

    assert.equal(lemonToThirdParty.ok, true);
    assert.equal(lemonToThirdParty.kind, OPERATION_KINDS.EXPENSE, 'Debe ser Gasto, NO transferencia propia');
    assert.equal(lemonToThirdParty.source_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH, 'Origen debe ser Lemon Cash (ignorando Destino: Yape)');
    assert.equal(lemonToThirdParty.destination_account_key, null);
    assert.equal(lemonToThirdParty.amount_cents, 200);
    assert.equal(lemonToThirdParty.merchant, 'Rodrigo Silvano Zapata Pinedo');
    assert.equal(lemonToThirdParty.operation_code, '2026120223151709224152845260');
    assert.deepEqual(lemonToThirdParty.operation_codes, [
      '2026120223151709224152845260',
      'F47AC10B-58CC-4372-A567-0E02B2C3D479'
    ]);
    assert.equal(
      lemonToThirdParty.dedup_key,
      'op:2026120223151709224152845260|F47AC10B-58CC-4372-A567-0E02B2C3D479'
    );

    // B. Envío real desde Lemon Cash hacia el propio Yape de Daniel -> SÍ es transferencia propia Lemon Cash -> Yape
    const lemonSelfTransfer = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        'Constancia de envío',
        'PEN 45.00',
        'Destino: Yape',
        'Enviado por: Daniel Elías Diaz',
        'Persona destinataria',
        'Nombre',
        'Daniel Elías Díaz Chunga',
        'N° de operación',
        '2026120223180000112233445566',
        'LEMON'
      ]
    });

    assert.equal(lemonSelfTransfer.ok, true);
    assert.equal(lemonSelfTransfer.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(lemonSelfTransfer.source_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(lemonSelfTransfer.destination_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(lemonSelfTransfer.amount_cents, 4500);
    assert.equal(lemonSelfTransfer.operation_code, '2026120223180000112233445566');
  });

  it('10. prioridad absoluta de Lemon Cash sobre Destino: Yape en transferencia propia PEN 1.00 (Yape arriba y LEMON al pie)', () => {
    // Caso real donde "Yape" aparece arriba y "LEMON" aparece al final (con "Constancia de envío" / "Enviado por" / "Persona destinataria")
    const lemonToYape1Pen = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        'PEN 1.00',
        'Destino: Yape',
        'Enviado por: Daniel Elías Diaz',
        'Persona destinataria',
        'Daniel Elias Diaz Chunga',
        'N° de operación',
        '2026120223350011223344556677',
        'Constancia de envío',
        'LEMON'
      ]
    });

    assert.equal(lemonToYape1Pen.ok, true);
    assert.equal(lemonToYape1Pen.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(lemonToYape1Pen.source_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH, 'Origen SIEMPRE debe ser Lemon Cash');
    assert.equal(lemonToYape1Pen.destination_account_key, SUPPORTED_ACCOUNTS.YAPE, 'Destino SIEMPRE debe ser Yape');
    assert.equal(lemonToYape1Pen.amount_cents, 100);
    assert.equal(lemonToYape1Pen.description, 'Transferencia Lemon Cash → Yape (OCR)');

    // Variante donde incluso hay texto con "desde" antes de Yape y el logo "LEMON PERU" está al pie
    const lemonLogoBottom = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        'Envío realizado desde tu billetera a Yape',
        'PEN 1.00',
        'Destino',
        'Yape',
        'Enviado por',
        'Daniel Elías Diaz',
        'Persona destinataria',
        'Nombre',
        'Daniel Elias Diaz Chunga',
        'LEMON PERU'
      ]
    });

    assert.equal(lemonLogoBottom.ok, true);
    assert.equal(lemonLogoBottom.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(lemonLogoBottom.source_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(lemonLogoBottom.destination_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(lemonLogoBottom.amount_cents, 100);
  });

  it('11. comprobante real Yape -> Dale en orden OCR de 2 columnas (Destino seguido de Nro. de operación, luego *** *** 707, Dale y código)', () => {
    const yapeToDaleTwoCols = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        '¡Yapeaste!',
        'S/ 1',
        'Daniel Elías Diaz',
        '03 dic. 2026 - 04:01 a. m.',
        'Nro. de celular',
        'Destino',
        'Nro. de operación',
        '*** *** 707',
        'Dale',
        '04829173'
      ]
    });

    assert.equal(yapeToDaleTwoCols.ok, true);
    assert.equal(yapeToDaleTwoCols.kind, OPERATION_KINDS.TRANSFER, 'Debe ser Transferencia Liquidada, NO gasto');
    assert.equal(yapeToDaleTwoCols.source_account_key, SUPPORTED_ACCOUNTS.YAPE, 'Origen debe ser Yape');
    assert.equal(yapeToDaleTwoCols.destination_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH, 'Destino debe ser Lemon Cash (Dale)');
    assert.equal(yapeToDaleTwoCols.amount_cents, 100);
    assert.equal(yapeToDaleTwoCols.operation_code, '04829173');
    assert.equal(yapeToDaleTwoCols.description, 'Transferencia Yape → Lemon Cash (OCR)');

    // Variante donde Daniel aparece antes del monto y sin código de operación visible
    const yapeToDaleNoOp = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        '¡Yapeaste!',
        'Daniel Elías Diaz',
        'S/ 1',
        'Nro. de celular',
        'Destino',
        'Nro. de operación',
        '*** *** 707',
        'Dale'
      ]
    });

    assert.equal(yapeToDaleNoOp.ok, true);
    assert.equal(yapeToDaleNoOp.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(yapeToDaleNoOp.source_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(yapeToDaleNoOp.destination_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(yapeToDaleNoOp.amount_cents, 100);
    assert.equal(yapeToDaleNoOp.operation_code, null);
  });

  it('12. extrae notas/mensajes en Lemon Cash (Mensaje) y Yape (entre fecha/hora y CÓDIGO DE SEGURIDAD), soporta payload.note y asigna Aseo y lavandería', () => {
    const userCategories = [
      { id: 'cat-food', name: 'Alimentación y Supermercado', type: 'expense', is_active: true, deleted_at: null },
      { id: 'cat-clean', name: 'Aseo y lavandería', type: 'expense', is_active: true, deleted_at: null },
      { id: 'cat-net', name: 'Pago de internet', type: 'expense', is_active: true, deleted_at: null }
    ];

    // A. Lemon Cash real (-S/ 0.20) con "Mensaje\njabón" entre CCI y N° de operación
    const lemonSoap = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        'Constancia de envío',
        'PEN 0.20',
        'Destino',
        'Yape',
        'Enviado por',
        'Daniel Elías Diaz',
        'Persona destinataria',
        'N° de teléfono',
        '987654321',
        'CCI',
        '00219100123456789012',
        'Mensaje',
        'jabón',
        'N° de operación',
        '2026120308002109224152697676',
        'ID de la transacción',
        '730b3903-9ef2-44e5-93a9-56ad25f8ec58',
        'LEMON'
      ]
    });
    assert.equal(lemonSoap.ok, true);
    assert.equal(lemonSoap.kind, OPERATION_KINDS.EXPENSE);
    assert.equal(lemonSoap.source_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(lemonSoap.amount_cents, 20);
    assert.equal(lemonSoap.note, 'jabón');
    assert.equal(lemonSoap.description, 'jabón (Lemon Cash)');
    const soapCat = matchExpenseCategoryOcr(lemonSoap.merchant, userCategories, lemonSoap.category_hint, lemonSoap.note);
    assert.equal(soapCat.id, 'cat-clean', 'Debe asignar Aseo y lavandería por la nota "jabón"');

    // B. Yape real (-S/ 0.10) con nota entre fecha/hora ("03 dic. 2026 | 07:53 a. m.") y "CÓDIGO DE SEGURIDAD" + ícono suelto
    const yapePaper = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        '¡Yapeaste!',
        'S/ 0.10',
        'Alberto Tor*',
        '03 dic. 2026 | 07:53 a. m.',
        '💬',
        'PAPEL HIGIENICO',
        'CÓDIGO DE SEGURIDAD',
        '4',
        '8',
        '2',
        'Nro. de operación',
        '05512233'
      ]
    });
    assert.equal(yapePaper.ok, true);
    assert.equal(yapePaper.kind, OPERATION_KINDS.EXPENSE);
    assert.equal(yapePaper.source_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(yapePaper.amount_cents, 10);
    assert.equal(yapePaper.merchant, 'Alberto Tor*');
    assert.equal(yapePaper.note, 'PAPEL HIGIENICO');
    assert.equal(yapePaper.description, 'PAPEL HIGIENICO (Yape)');
    const paperCat = matchExpenseCategoryOcr(yapePaper.merchant, userCategories, yapePaper.category_hint, yapePaper.note);
    assert.equal(paperCat.id, 'cat-clean', 'Debe asignar Aseo y lavandería por la nota "PAPEL HIGIENICO"');

    // C. Campo opcional "note" enviado desde MacroDroid
    const macroNote = parseOcrSharePayload({
      source: 'ocr_share',
      text: ['¡Yapeaste!', 'S/ 15.00', 'Bodega Doña Rosa', '03 dic. 2026 | 08:10 a. m.'],
      note: 'Shampoo y detergente'
    });
    assert.equal(macroNote.ok, true);
    assert.equal(macroNote.note, 'Shampoo y detergente');
    assert.equal(macroNote.description, 'Shampoo y detergente (Yape)');
    const macroCat = matchExpenseCategoryOcr(macroNote.merchant, userCategories, macroNote.category_hint, macroNote.note);
    assert.equal(macroCat.id, 'cat-clean');

    // D. Transferencia propia Yape -> Dale (*** *** 707) incluso con nota entre fecha y CÓDIGO DE SEGURIDAD
    const yapeToDaleWithNote = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        '¡Yapeaste!',
        'Daniel Elías Diaz',
        'S/ 1',
        '03 dic. 2026 | 08:15 a. m.',
        '💬 Recarga Lemon',
        'CÓDIGO DE SEGURIDAD',
        'Nro. de celular',
        'Destino',
        'Nro. de operación',
        '*** *** 707',
        'Dale',
        '09998877'
      ]
    });
    assert.equal(yapeToDaleWithNote.ok, true);
    assert.equal(yapeToDaleWithNote.kind, OPERATION_KINDS.TRANSFER);
    assert.equal(yapeToDaleWithNote.source_account_key, SUPPORTED_ACCOUNTS.YAPE);
    assert.equal(yapeToDaleWithNote.destination_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(yapeToDaleWithNote.note, 'Recarga Lemon');
  });

  it('13. asigna Gustos y Otros para notas con personal, gusto(s), extra, ropa, camisa o antojo conservando el texto completo (ej. personal ( camisa))', () => {
    const categoriesWithGustos = [
      { id: 'cat-food', name: 'Alimentación y Supermercado', type: 'expense', is_active: true, deleted_at: null },
      { id: 'cat-clean', name: 'Aseo y lavandería', type: 'expense', is_active: true, deleted_at: null },
      { id: 'cat-gustos', name: 'Gustos y Otros', type: 'expense', is_active: true, deleted_at: null }
    ];

    // A. Yape con nota "personal ( camisa)"
    const yapePersonal = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        '¡Yapeaste!',
        'S/ 45.00',
        'Tienda Central',
        '03 dic. 2026 | 08:30 a. m.',
        '💬 personal ( camisa)',
        'CÓDIGO DE SEGURIDAD',
        'Nro. de operación',
        '07788991'
      ]
    });
    assert.equal(yapePersonal.ok, true);
    assert.equal(yapePersonal.note, 'personal ( camisa)');
    assert.equal(yapePersonal.description, 'personal ( camisa) (Yape)');
    const catPersonal = matchExpenseCategoryOcr(
      yapePersonal.merchant,
      categoriesWithGustos,
      yapePersonal.category_hint,
      yapePersonal.note
    );
    assert.equal(catPersonal.id, 'cat-gustos', 'Debe asignar Gustos y Otros para "personal ( camisa)"');

    // B. Lemon Cash con Mensaje "antojo de helado" y variantes (gusto, gustos, extra, ropa, camisa)
    const lemonAntojo = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        'Constancia de envío',
        'PEN 12.50',
        'Destino',
        'Yape',
        'Enviado por',
        'Daniel Elías Diaz',
        'Persona destinataria',
        'Heladería Sol',
        'Mensaje',
        'antojo de helado',
        'N° de operación',
        '2026120308350011223344556677',
        'LEMON'
      ]
    });
    assert.equal(lemonAntojo.ok, true);
    assert.equal(lemonAntojo.note, 'antojo de helado');
    assert.equal(lemonAntojo.description, 'antojo de helado (Lemon Cash)');
    assert.equal(
      matchExpenseCategoryOcr(lemonAntojo.merchant, categoriesWithGustos, null, lemonAntojo.note).id,
      'cat-gustos'
    );

    for (const kw of ['gusto', 'gustos del finde', 'gasto extra', 'ropa de verano', 'camisa blanca']) {
      const cat = matchExpenseCategoryOcr('Comercio Varios', categoriesWithGustos, null, kw);
      assert.equal(cat.id, 'cat-gustos', `Debe asignar Gustos y Otros para nota "${kw}"`);
    }

    // C. Si Gustos y Otros no existe en las categorías del usuario, hace fallback sin fallar
    const categoriesWithoutGustos = categoriesWithGustos.filter((c) => c.id !== 'cat-gustos');
    const fallbackCat = matchExpenseCategoryOcr('Tienda Central', categoriesWithoutGustos, null, 'personal ( camisa)');
    assert.equal(fallbackCat.id, 'cat-food');
  });

  it('14. casos reales en vivo: Lemon Cash Mensaje personal(teclado) ignorando PEN 0.20/destinatario y Yape limpiando "F " + "cÓDIGOo DE SEGURIDAD"', () => {
    const userCategories = [
      { id: 'cat-food', name: 'Alimentación y Supermercado', type: 'expense', is_active: true, deleted_at: null },
      { id: 'cat-clean', name: 'Aseo y lavandería', type: 'expense', is_active: true, deleted_at: null },
      { id: 'cat-gustos', name: 'Gustos y Otros', type: 'expense', is_active: true, deleted_at: null }
    ];

    // A. Lemon Cash real PEN 0.20 en 2 columnas donde PEN 0.20 y el destinatario aparecen entre Mensaje y personal(teclado)
    const lemonLive2Col = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        'Constancia de envío',
        'Enviado por',
        'Daniel Elías Diaz',
        'Persona destinataria',
        'Nombre',
        'Alberto Precentacion Torres Saldivar',
        'Destino',
        'Yape',
        'CCI',
        '00219100123456789012',
        'Mensaje',
        'Monto',
        'PEN 0.20',
        'Alberto Precentacion Torres Saldivar',
        'personal(teclado)',
        'N° de operación',
        '2026120308505709224152372825',
        'ID de la transacción',
        'F3AE1B95-D6DB-41A8-BAE8-4EF44A52E5BF',
        'LEMON'
      ]
    });
    assert.equal(lemonLive2Col.ok, true);
    assert.equal(lemonLive2Col.amount_cents, 20);
    assert.equal(lemonLive2Col.source_account_key, SUPPORTED_ACCOUNTS.LEMON_CASH);
    assert.equal(lemonLive2Col.note, 'personal(teclado)', 'No debe capturar PEN 0.20 ni el destinatario como nota');
    assert.equal(lemonLive2Col.description, 'personal(teclado) (Lemon Cash)');
    assert.equal(
      matchExpenseCategoryOcr(lemonLive2Col.merchant, userCategories, null, lemonLive2Col.note).id,
      'cat-gustos',
      'Debe asignar Gustos y Otros cuando la nota empieza por personal(teclado)'
    );

    // B. Lemon Cash inline "Mensaje: personal (teclado)" y soporte de categoría alternativa "Gastos personales"
    const lemonInline = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        'Constancia de envío',
        'PEN 0.20',
        'Enviado por',
        'Daniel Elías Diaz',
        'Persona destinataria',
        'Alberto Precentacion Torres Saldivar',
        'Mensaje: personal (teclado)',
        'LEMON'
      ]
    });
    assert.equal(lemonInline.note, 'personal (teclado)');
    assert.equal(lemonInline.description, 'personal (teclado) (Lemon Cash)');
    const altCategories = [
      { id: 'cat-food', name: 'Alimentación y Supermercado', type: 'expense', is_active: true, deleted_at: null },
      { id: 'cat-personal', name: 'Gastos personales', type: 'expense', is_active: true, deleted_at: null }
    ];
    assert.equal(
      matchExpenseCategoryOcr(lemonInline.merchant, altCategories, null, lemonInline.note).id,
      'cat-personal'
    );

    // C. Yape real S/ 0.10 con "F aseo (papel toalla) cÓDIGOo DE SEGURIDAD" en una sola línea
    const yapeOneLine = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        '¡Yapeaste!',
        'S/ 0.10',
        'Alberto Tor*',
        '03 dic. 2026 | 08:48 a. m.',
        'F aseo (papel toalla) cÓDIGOo DE SEGURIDAD',
        '4',
        '8',
        '2'
      ]
    });
    assert.equal(yapeOneLine.ok, true);
    assert.equal(yapeOneLine.note, 'aseo (papel toalla)');
    assert.equal(yapeOneLine.description, 'aseo (papel toalla) (Yape)');
    assert.equal(
      matchExpenseCategoryOcr(yapeOneLine.merchant, userCategories, null, yapeOneLine.note).id,
      'cat-clean'
    );

    // D. Yape real con "F aseo (papel toalla)" y "cÓDIGOo DE SEGURIDAD" en líneas separadas
    const yapeTwoLines = parseOcrSharePayload({
      source: 'ocr_share',
      text: [
        '¡Yapeaste!',
        'S/ 0.10',
        'Alberto Tor*',
        '03 dic. 2026 | 08:48 a. m.',
        'F aseo (papel toalla)',
        'cÓDIGOo DE SEGURIDAD',
        '4',
        '8',
        '2',
        'Nro. de operación',
        '09911223'
      ]
    });
    assert.equal(yapeTwoLines.ok, true);
    assert.equal(yapeTwoLines.note, 'aseo (papel toalla)');
    assert.equal(yapeTwoLines.description, 'aseo (papel toalla) (Yape)');
    assert.equal(
      matchExpenseCategoryOcr(yapeTwoLines.merchant, userCategories, null, yapeTwoLines.note).id,
      'cat-clean'
    );
  });
});
