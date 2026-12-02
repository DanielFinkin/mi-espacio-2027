import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  toCents,
  centsToDecimalString,
  formatPEN,
  addCents,
  subtractCents,
  multiplyCents,
  percentageCents,
  splitInstallments,
  MAX_CENTS,
  MIN_CENTS
} from '../../src/core/money.js';

describe('Módulo de Aritmética Monetaria (core/money.js)', () => {
  describe('Conversión a céntimos (toCents)', () => {
    it('convierte cadenas decimales con punto a céntimos enteros', () => {
      assert.equal(toCents('15.20'), 1520);
      assert.equal(toCents('0.05'), 5);
      assert.equal(toCents('1.00'), 100);
      assert.equal(toCents('1250.50'), 125050);
    });

    it('convierte cadenas decimales con coma a céntimos enteros', () => {
      assert.equal(toCents('15,20'), 1520);
      assert.equal(toCents('0,05'), 5);
      assert.equal(toCents('3,5'), 350);
    });

    it('convierte cadenas con formato de moneda peruana (S/ y S/.)', () => {
      assert.equal(toCents('S/ 15.20'), 1520);
      assert.equal(toCents('S/. 50.00'), 5000);
      assert.equal(toCents('S/1250.50'), 125050);
      assert.equal(toCents('S/. 50'), 5000);
    });

    it('convierte formatos con separadores de miles y decimales estándar', () => {
      assert.equal(toCents('1,250.00'), 125000);
      assert.equal(toCents('1.250,00'), 125000);
      assert.equal(toCents('S/ 1,250.00'), 125000);
      assert.equal(toCents('10,000.50'), 1000050);
    });

    it('documenta y rechaza ambigüedades como "1.250" sin decimales para prevenir errores contables', () => {
      // "1.250" tiene 3 dígitos tras el punto; el sistema exige "1,250.00" o "1250" para no confundirlo con decimales
      assert.throws(() => toCents('1.250'), /Demasiados decimales|Separador de miles/);
      assert.throws(() => toCents('1,250'), /Demasiados decimales|Separador de miles/);
    });

    it('maneja importes enteros sin decimales', () => {
      assert.equal(toCents('15'), 1500);
      assert.equal(toCents('100'), 10000);
      assert.equal(toCents(15), 1500);
    });

    it('maneja importes cero y vacíos', () => {
      assert.equal(toCents('0'), 0);
      assert.equal(toCents('0.00'), 0);
      assert.equal(toCents(0), 0);
      assert.equal(toCents(''), 0);
      assert.equal(toCents(null), 0);
      assert.equal(toCents(undefined), 0);
    });

    it('soporta importes negativos cuando corresponde', () => {
      assert.equal(toCents('-15.20'), -1520);
      assert.equal(toCents('-0.50'), -50);
      assert.equal(toCents('-S/ 100.00'), -10000);
    });

    it('lanza error si hay más de 2 decimales', () => {
      assert.throws(() => toCents('15.205'), /Demasiados decimales/);
    });

    it('lanza error si la cadena contiene caracteres no numéricos inválidos', () => {
      assert.throws(() => toCents('abc'), /Formato de importe no válido/);
      assert.throws(() => toCents('12.34.56'));
    });

    it('lanza error si el importe excede el límite máximo permitido', () => {
      assert.throws(() => toCents('100000000.01'), /excede el límite máximo/);
    });
  });

  describe('Formateo visual en PEN (formatPEN)', () => {
    it('formatea céntimos al estándar visual peruano en soles', () => {
      assert.equal(formatPEN(1520), 'S/ 15.20');
      assert.equal(formatPEN(5), 'S/ 0.05');
      assert.equal(formatPEN(0), 'S/ 0.00');
      assert.equal(formatPEN(100000), 'S/ 1,000.00');
    });

    it('formatea importes negativos correctamente', () => {
      assert.equal(formatPEN(-1520), '-S/ 15.20');
      assert.equal(formatPEN(-50), '-S/ 0.50');
    });

    it('permite omitir el símbolo de divisa', () => {
      assert.equal(formatPEN(1520, false), '15.20');
      assert.equal(formatPEN(-1520, false), '-15.20');
    });

    it('convierte céntimos a cadena decimal pura con centsToDecimalString', () => {
      assert.equal(centsToDecimalString(1520), '15.20');
      assert.equal(centsToDecimalString(5), '0.05');
      assert.equal(centsToDecimalString(-1520), '-15.20');
      assert.equal(centsToDecimalString(0), '0.00');
    });
  });

  describe('Operaciones Aritméticas Exactas', () => {
    it('suma céntimos sin errores de coma flotante', () => {
      // Clásico problema en JS: 0.1 + 0.2 = 0.30000000000000004
      // En céntimos enteros: 10 + 20 = 30
      assert.equal(addCents(10, 20), 30);
      assert.equal(addCents(1520, 480), 2000);
      assert.equal(addCents(0, 100), 100);
      assert.equal(addCents(-500, 200), -300);
    });

    it('resta céntimos exactamente', () => {
      assert.equal(subtractCents(2000, 480), 1520);
      assert.equal(subtractCents(100, 100), 0);
      assert.equal(subtractCents(100, 200), -100);
    });

    it('multiplica céntimos por factores con redondeo formal', () => {
      assert.equal(multiplyCents(1000, 1.5), 1500);
      assert.equal(multiplyCents(3333, 2), 6666);
      assert.equal(multiplyCents(100, 0.33333), 33);
      assert.equal(multiplyCents(100, 0.335), 34);
    });

    it('calcula porcentajes con redondeo formal', () => {
      assert.equal(percentageCents(10000, 18), 1800); // 18% de S/ 100 = S/ 18
      assert.equal(percentageCents(5000, 10), 500);   // 10% de S/ 50 = S/ 5
    });

    it('rechaza operaciones con números que no sean enteros', () => {
      assert.throws(() => addCents(15.2, 10), /debe ser un número entero/);
      assert.throws(() => subtractCents(10, 0.5), /debe ser un número entero/);
    });
  });

  describe('División en cuotas con reparto de residuos (splitInstallments)', () => {
    it('divide exactamente importes sin residuo', () => {
      const cuotas = splitInstallments(12000, 3);
      assert.deepEqual(cuotas, [4000, 4000, 4000]);
      assert.equal(cuotas.reduce((a, b) => a + b, 0), 12000);
    });

    it('divide importes con residuo repartiendo el céntimo sobrante', () => {
      // S/ 100.00 en 3 cuotas (10000 céntimos / 3 = 3333 céntimos con residuo 1)
      const cuotas = splitInstallments(10000, 3);
      assert.deepEqual(cuotas, [3334, 3333, 3333]);
      assert.equal(cuotas.reduce((a, b) => a + b, 0), 10000);
    });

    it('divide importes con residuo mayor a 1', () => {
      // S/ 10.00 en 7 cuotas (1000 céntimos / 7 = 142 céntimos con residuo 6)
      const cuotas = splitInstallments(1000, 7);
      assert.deepEqual(cuotas, [143, 143, 143, 143, 143, 143, 142]);
      assert.equal(cuotas.reduce((a, b) => a + b, 0), 1000);
    });

    it('maneja 1 sola cuota', () => {
      const cuotas = splitInstallments(5000, 1);
      assert.deepEqual(cuotas, [5000]);
    });

    it('maneja importe total cero', () => {
      const cuotas = splitInstallments(0, 3);
      assert.deepEqual(cuotas, [0, 0, 0]);
    });

    it('rechaza número de cuotas <= 0 o no entero', () => {
      assert.throws(() => splitInstallments(1000, 0), /mayor que 0/);
      assert.throws(() => splitInstallments(1000, -2), /mayor que 0/);
      assert.throws(() => splitInstallments(1000, 2.5), /número entero/);
    });

    it('rechaza importes negativos para cuotas', () => {
      assert.throws(() => splitInstallments(-1000, 3), /no puede ser negativo/);
    });
  });

  describe('Validación de Límites', () => {
    it('permite valores hasta MAX_CENTS', () => {
      assert.equal(toCents(100_000_000), MAX_CENTS);
    });

    it('permite valores negativos hasta MIN_CENTS', () => {
      assert.equal(toCents(-100_000_000), MIN_CENTS);
    });

    it('rechaza valores que exceden MAX_CENTS en operaciones', () => {
      assert.throws(() => addCents(MAX_CENTS, 1), /excede el límite máximo/);
      assert.throws(() => subtractCents(MIN_CENTS, 1), /menor al límite negativo/);
    });
  });
});
