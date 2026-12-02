/**
 * Mi Espacio 2027 - Modelo de Dominio de Categorías Financieras
 * Manejo tipado de categorías de Ingresos y Gastos con trazabilidad y estado activo/archivado.
 */

export const CATEGORY_TYPES = {
  INCOME: 'income',
  EXPENSE: 'expense'
};

export const DEFAULT_CATEGORY_COLORS = [
  '#3B82F6', // Azul
  '#10B981', // Esmeralda / Ingreso
  '#F59E0B', // Ámbar
  '#EF4444', // Rojo / Gasto
  '#8B5CF6', // Púrpura
  '#EC4899', // Rosa
  '#06B6D4', // Cian
  '#64748B'  // Pizarra
];

export const DEFAULT_CATEGORY_ICONS = {
  [CATEGORY_TYPES.EXPENSE]: '🛒',
  [CATEGORY_TYPES.INCOME]: '💰'
};

/**
 * Plantillas de categorías sugeridas para inicialización en primer uso.
 */
export const DEFAULT_SYSTEM_CATEGORIES = [
  // Gastos
  { name: 'Alimentación y Supermercado', type: CATEGORY_TYPES.EXPENSE, icon: '🛒', color: '#F59E0B' },
  { name: 'Transporte y Movilidad', type: CATEGORY_TYPES.EXPENSE, icon: '🚌', color: '#3B82F6' },
  { name: 'Servicios Básicos (Luz, Agua, Net)', type: CATEGORY_TYPES.EXPENSE, icon: '💡', color: '#06B6D4' },
  { name: 'Vivienda y Alquiler', type: CATEGORY_TYPES.EXPENSE, icon: '🏠', color: '#8B5CF6' },
  { name: 'Salud y Farmacia', type: CATEGORY_TYPES.EXPENSE, icon: '💊', color: '#EF4444' },
  { name: 'Entretenimiento y Ocio', type: CATEGORY_TYPES.EXPENSE, icon: '☕', color: '#EC4899' },
  { name: 'Educación y Desarrollo', type: CATEGORY_TYPES.EXPENSE, icon: '🎓', color: '#10B981' },
  { name: 'Otros Gastos', type: CATEGORY_TYPES.EXPENSE, icon: '📦', color: '#64748B' },
  // Ingresos
  { name: 'Sueldo y Salario', type: CATEGORY_TYPES.INCOME, icon: '💼', color: '#10B981' },
  { name: 'Negocios y Honorarios', type: CATEGORY_TYPES.INCOME, icon: '🤝', color: '#3B82F6' },
  { name: 'Rendimientos e Inversiones', type: CATEGORY_TYPES.INCOME, icon: '📈', color: '#8B5CF6' },
  { name: 'Otros Ingresos', type: CATEGORY_TYPES.INCOME, icon: '🎁', color: '#06B6D4' }
];

/**
 * Valida los datos de entrada para una categoría.
 * @param {object} data 
 * @returns {object} Datos validados y normalizados
 */
export function validateCategory(data) {
  if (!data || typeof data !== 'object') {
    throw new TypeError('Los datos de la categoría son obligatorios.');
  }

  // 1. Nombre
  if (!data.name || typeof data.name !== 'string') {
    throw new TypeError('El nombre de la categoría es obligatorio y debe ser texto.');
  }
  const trimmedName = data.name.trim();
  if (trimmedName.length === 0) {
    throw new Error('El nombre de la categoría no puede estar vacío.');
  }
  if (trimmedName.length > 100) {
    throw new RangeError('El nombre de la categoría no puede exceder los 100 caracteres.');
  }

  // 2. Tipo
  if (!Object.values(CATEGORY_TYPES).includes(data.type)) {
    throw new Error(`Tipo de categoría inválido: "${data.type}". Permitidos: income, expense.`);
  }

  // 3. Color
  const color = data.color && typeof data.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(data.color)
    ? data.color
    : DEFAULT_CATEGORY_COLORS[0];

  // 4. Icono
  const icon = data.icon && typeof data.icon === 'string' && data.icon.trim().length > 0
    ? data.icon.trim()
    : DEFAULT_CATEGORY_ICONS[data.type];

  // 5. Parent ID (opcional para jerarquías futuras)
  const parentId = data.parent_id && typeof data.parent_id === 'string' ? data.parent_id.trim() : null;

  // 6. Activo
  const isActive = data.is_active !== undefined ? Boolean(data.is_active) : true;

  return {
    name: trimmedName,
    type: data.type,
    color,
    icon,
    parent_id: parentId,
    is_active: isActive
  };
}

/**
 * Genera una entidad completa de categoría lista para persistir.
 * @param {object} input 
 * @returns {object} Entidad con identificador único y metadatos
 */
export function createCategoryEntity(input) {
  const validated = validateCategory(input);
  const now = new Date().toISOString();

  const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `cat-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

  return {
    id,
    ...validated,
    version: 1,
    created_at: now,
    updated_at: now,
    deleted_at: null
  };
}
