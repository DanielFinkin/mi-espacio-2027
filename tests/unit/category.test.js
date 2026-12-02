/**
 * Mi Espacio 2027 - Pruebas Unitarias del Módulo de Categorías Financieras
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { 
  CATEGORY_TYPES, 
  validateCategory, 
  createCategoryEntity 
} from '../../src/modules/finances/models/category.model.js';
import { CategoryService } from '../../src/modules/finances/services/category.service.js';

describe('Modelo de Categorías (category.model.js)', () => {
  it('valida y normaliza una categoría de gasto válida', () => {
    const valid = validateCategory({
      name: '  Alimentación  ',
      type: CATEGORY_TYPES.EXPENSE,
      color: '#EF4444',
      icon: '🛒'
    });

    assert.equal(valid.name, 'Alimentación');
    assert.equal(valid.type, 'expense');
    assert.equal(valid.color, '#EF4444');
    assert.equal(valid.icon, '🛒');
    assert.equal(valid.is_active, true);
  });

  it('valida una categoría de ingreso válida', () => {
    const valid = validateCategory({
      name: 'Sueldo Mensual',
      type: CATEGORY_TYPES.INCOME
    });

    assert.equal(valid.name, 'Sueldo Mensual');
    assert.equal(valid.type, 'income');
    assert.equal(valid.icon, '💰');
    assert.equal(valid.is_active, true);
  });

  it('rechaza nombres vacíos o solo con espacios', () => {
    assert.throws(() => validateCategory({
      name: '   ',
      type: CATEGORY_TYPES.EXPENSE
    }), /no puede estar vacío/);
  });

  it('rechaza tipos de categoría inválidos', () => {
    assert.throws(() => validateCategory({
      name: 'Venta',
      type: 'invalido'
    }), /Tipo de categoría inválido/);
  });

  it('crea entidad completa con id, versión y marcas de tiempo', () => {
    const entity = createCategoryEntity({
      name: 'Transporte',
      type: CATEGORY_TYPES.EXPENSE
    });

    assert.ok(entity.id);
    assert.equal(entity.version, 1);
    assert.equal(entity.deleted_at, null);
    assert.ok(entity.created_at);
  });
});

describe('Servicio de Negocio de Categorías (CategoryService)', () => {
  function createMockRepo() {
    const items = new Map();
    return {
      async getAll(includeArchived = false, type = null) {
        return Array.from(items.values())
          .filter(c => !c.deleted_at && (includeArchived || c.is_active) && (!type || c.type === type));
      },
      async getById(id) {
        const item = items.get(id);
        if (!item || item.deleted_at) return null;
        return { ...item };
      },
      async findByNameAndType(name, type, excludeId = null) {
        const normalized = name.trim().toLowerCase();
        return Array.from(items.values()).find(c => {
          if (c.deleted_at || !c.is_active) return false;
          if (excludeId && c.id === excludeId) return false;
          return c.type === type && c.name.trim().toLowerCase() === normalized;
        }) || null;
      },
      async save(item) {
        const existing = items.get(item.id);
        const saved = {
          ...item,
          version: existing ? (existing.version || 1) + 1 : (item.version || 1),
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

  it('evita crear categorías activas duplicadas con el mismo nombre y tipo', async () => {
    const service = new CategoryService(createMockRepo());

    await service.create({
      name: 'Supermercado',
      type: CATEGORY_TYPES.EXPENSE
    });

    await assert.rejects(async () => {
      await service.create({
        name: 'supermercado', // Diferente mayúscula, mismo nombre normalizado
        type: CATEGORY_TYPES.EXPENSE
      });
    }, /Ya existe una categoría activa llamada/);
  });

  it('permite mismo nombre si los tipos son distintos (ingreso vs gasto)', async () => {
    const service = new CategoryService(createMockRepo());

    const c1 = await service.create({ name: 'Inversiones', type: CATEGORY_TYPES.EXPENSE });
    const c2 = await service.create({ name: 'Inversiones', type: CATEGORY_TYPES.INCOME });

    assert.ok(c1.id);
    assert.ok(c2.id);
    assert.notEqual(c1.id, c2.id);
  });

  it('archiva una categoría y la excluye de la lista activa sin perder trazabilidad por ID', async () => {
    const service = new CategoryService(createMockRepo());

    const cat = await service.create({ name: 'Antigua', type: CATEGORY_TYPES.EXPENSE });
    await service.archive(cat.id);

    const activeList = await service.getCategories(false);
    assert.equal(activeList.length, 0, 'No debe aparecer en categorías activas para nuevos movimientos');

    // Trazabilidad histórica: getCategory por ID aún debe recuperarla
    const historical = await service.getCategory(cat.id);
    assert.ok(historical, 'Debe existir para movimientos históricos');
    assert.equal(historical.is_active, false);
  });
});
