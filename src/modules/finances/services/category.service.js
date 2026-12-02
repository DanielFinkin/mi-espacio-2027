/**
 * Mi Espacio 2027 - Servicio de Negocio de Categorías Financieras
 * Orquesta la validación de duplicados, ciclos de vida y emisión de eventos.
 */

import { categoryRepository } from '../../../database/repositories/category.repo.js';
import { 
  validateCategory, 
  createCategoryEntity, 
  DEFAULT_SYSTEM_CATEGORIES 
} from '../models/category.model.js';
import { eventBus } from '../../../core/events.js';

export class CategoryService {
  constructor(repo = categoryRepository) {
    this.repo = repo;
  }

  /**
   * Obtiene la lista de categorías.
   * @param {boolean} [includeArchived=false]
   * @param {string|null} [type=null]
   * @returns {Promise<object[]>}
   */
  async getCategories(includeArchived = false, type = null) {
    return await this.repo.getAll(includeArchived, type);
  }

  /**
   * Obtiene una categoría por ID, preservando trazabilidad histórica.
   * @param {string} id 
   * @returns {Promise<object|null>}
   */
  async getCategory(id) {
    return await this.repo.getById(id);
  }

  /**
   * Crea una nueva categoría validando que no exista duplicado de nombre activo en el mismo tipo.
   * @param {object} input 
   * @returns {Promise<object>}
   */
  async create(input) {
    const validated = validateCategory(input);

    const duplicate = await this.repo.findByNameAndType(validated.name, validated.type);
    if (duplicate) {
      throw new Error(`Ya existe una categoría activa llamada "${validated.name}" para este tipo de movimiento.`);
    }

    const entity = createCategoryEntity(input);
    const saved = await this.repo.save(entity);

    eventBus.emit('category:created', saved);
    eventBus.emit('categories:changed');
    return saved;
  }

  /**
   * Actualiza una categoría existente.
   * @param {string} id 
   * @param {object} updates 
   * @returns {Promise<object>}
   */
  async update(id, updates) {
    const existing = await this.repo.getById(id);
    if (!existing) {
      throw new Error(`Categoría con ID "${id}" no encontrada.`);
    }

    const merged = { ...existing, ...updates };
    const validated = validateCategory(merged);

    // Si cambió el nombre o tipo, verificar que no colisione con otra categoría activa
    if (validated.name !== existing.name || validated.type !== existing.type) {
      const duplicate = await this.repo.findByNameAndType(validated.name, validated.type, id);
      if (duplicate) {
        throw new Error(`Ya existe una categoría activa llamada "${validated.name}" para este tipo.`);
      }
    }

    const toSave = {
      ...existing,
      ...validated
    };

    const saved = await this.repo.save(toSave);
    eventBus.emit('category:updated', saved);
    eventBus.emit('categories:changed');
    return saved;
  }

  /**
   * Archiva una categoría. No elimina los datos y mantiene viva la relación con transacciones pasadas.
   * @param {string} id 
   * @returns {Promise<object>}
   */
  async archive(id) {
    const archived = await this.repo.archive(id);
    eventBus.emit('category:archived', archived);
    eventBus.emit('categories:changed');
    return archived;
  }

  /**
   * Restaura una categoría archivada.
   * @param {string} id 
   * @returns {Promise<object>}
   */
  async unarchive(id) {
    const existing = await this.repo.getById(id);
    if (existing) {
      // Verificar si mientras estuvo archivada se creó otra con el mismo nombre y tipo
      const duplicate = await this.repo.findByNameAndType(existing.name, existing.type, id);
      if (duplicate) {
        throw new Error(`No se puede restaurar: ya existe una categoría activa con el nombre "${existing.name}".`);
      }
    }

    const unarchived = await this.repo.unarchive(id);
    eventBus.emit('category:unarchived', unarchived);
    eventBus.emit('categories:changed');
    return unarchived;
  }

  /**
   * Eliminación lógica de una categoría (soft delete).
   * @param {string} id 
   * @returns {Promise<object>}
   */
  async delete(id) {
    const deleted = await this.repo.softDelete(id);
    eventBus.emit('category:deleted', deleted);
    eventBus.emit('categories:changed');
    return deleted;
  }

  /**
   * Inicializa categorías sugeridas por el sistema si no hay ninguna registrada.
   * @returns {Promise<void>}
   */
  async seedDefaultsIfEmpty() {
    const all = await this.repo.getAll(true);
    if (all.length === 0) {
      for (const cat of DEFAULT_SYSTEM_CATEGORIES) {
        const entity = createCategoryEntity(cat);
        await this.repo.save(entity);
      }
      eventBus.emit('categories:changed');
    }
  }
}

export const categoryService = new CategoryService();
