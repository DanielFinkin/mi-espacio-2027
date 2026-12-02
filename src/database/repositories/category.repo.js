/**
 * Mi Espacio 2027 - Repositorio de Categorías Financieras (IndexedDB)
 * Capa de persistencia local para categorías de ingresos y gastos.
 */

import { STORES, getById, getAll, putItem } from '../db.js';

export class CategoryRepository {
  /**
   * Obtiene todas las categorías no eliminadas lógicamente.
   * @param {boolean} [includeArchived=false]
   * @param {string|null} [type=null] - 'income' o 'expense'
   * @returns {Promise<object[]>}
   */
  async getAll(includeArchived = false, type = null) {
    const allRecords = await getAll(STORES.CATEGORIES);

    return allRecords
      .filter(cat => {
        if (cat.deleted_at !== null && cat.deleted_at !== undefined) {
          return false;
        }
        if (!includeArchived && !cat.is_active) {
          return false;
        }
        if (type && cat.type !== type) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  }

  /**
   * Obtiene una categoría por su ID.
   * Incluso si está archivada, la retorna para trazabilidad de movimientos históricos.
   * @param {string} id 
   * @returns {Promise<object|null>}
   */
  async getById(id) {
    if (!id) return null;
    const cat = await getById(STORES.CATEGORIES, id);
    if (!cat || cat.deleted_at !== null) {
      return null;
    }
    return cat;
  }

  /**
   * Busca si existe una categoría activa con el mismo nombre y tipo.
   * @param {string} name 
   * @param {string} type 
   * @param {string|null} [excludeId=null]
   * @returns {Promise<object|null>}
   */
  async findByNameAndType(name, type, excludeId = null) {
    const all = await this.getAll(false, type);
    const normalizedName = name.trim().toLowerCase();

    return all.find(cat => {
      if (excludeId && cat.id === excludeId) return false;
      return cat.name.trim().toLowerCase() === normalizedName;
    }) || null;
  }

  /**
   * Guarda o actualiza una categoría.
   * @param {object} category 
   * @returns {Promise<object>}
   */
  async save(category) {
    if (!category || !category.id) {
      throw new Error('La categoría debe contener un identificador único.');
    }

    const existing = await getById(STORES.CATEGORIES, category.id);
    const now = new Date().toISOString();

    const recordToSave = {
      ...category,
      version: existing ? (existing.version || 1) + 1 : (category.version || 1),
      updated_at: now
    };

    await putItem(STORES.CATEGORIES, recordToSave);
    return recordToSave;
  }

  /**
   * Archiva una categoría (is_active = false).
   * @param {string} id 
   * @returns {Promise<object>}
   */
  async archive(id) {
    const cat = await this.getById(id);
    if (!cat) {
      throw new Error(`Categoría con ID "${id}" no encontrada.`);
    }

    cat.is_active = false;
    return await this.save(cat);
  }

  /**
   * Restaura una categoría archivada (is_active = true).
   * @param {string} id 
   * @returns {Promise<object>}
   */
  async unarchive(id) {
    const cat = await getById(STORES.CATEGORIES, id);
    if (!cat || cat.deleted_at !== null) {
      throw new Error(`Categoría con ID "${id}" no encontrada.`);
    }

    cat.is_active = true;
    return await this.save(cat);
  }

  /**
   * Borrado lógico (soft delete).
   * @param {string} id 
   * @returns {Promise<object>}
   */
  async softDelete(id) {
    const cat = await getById(STORES.CATEGORIES, id);
    if (!cat) {
      throw new Error(`Categoría con ID "${id}" no encontrada.`);
    }

    cat.deleted_at = new Date().toISOString();
    cat.is_active = false;
    return await this.save(cat);
  }
}

export const categoryRepository = new CategoryRepository();
