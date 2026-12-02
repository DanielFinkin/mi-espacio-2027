/**
 * Mi Espacio 2027 - Vista de Gestión de Categorías Financieras
 * Permite listar, crear, editar, archivar y desarchivar categorías.
 */

import { categoryService } from '../services/category.service.js';
import { 
  CATEGORY_TYPES, 
  DEFAULT_CATEGORY_COLORS 
} from '../models/category.model.js';
import { eventBus } from '../../../core/events.js';

export function renderCategoriesSection() {
  const container = document.createElement('div');
  container.className = 'categories-section';

  let currentFilter = 'all'; // 'all', 'expense', 'income', 'archived'
  let isModalOpen = false;
  let editingCategoryId = null;

  async function loadAndRender() {
    // Inicializar sugeridas si no hay ninguna
    await categoryService.seedDefaultsIfEmpty();

    const includeArchived = currentFilter === 'archived';
    const filterType = (currentFilter === 'income' || currentFilter === 'expense') ? currentFilter : null;
    
    // Si el filtro es 'archived', pedimos todas y filtramos las que tengan is_active: false
    let categories;
    if (currentFilter === 'archived') {
      const all = await categoryService.getCategories(true);
      categories = all.filter(c => !c.is_active);
    } else {
      categories = await categoryService.getCategories(includeArchived, filterType);
    }

    container.innerHTML = `
      <div style="display: flex; flex-direction: column; gap: var(--space-4);">
        
        <!-- Cabecera de Sección -->
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: var(--space-3);">
          <div>
            <h2 style="font-size: 1.25rem; font-weight: 600; color: var(--text-primary); margin: 0;">
              Categorías
            </h2>
            <p style="font-size: 0.85rem; color: var(--text-secondary); margin: 0;">
              Organiza tus ingresos y gastos. Las categorías archivadas conservan su historial sin aparecer en nuevos registros.
            </p>
          </div>
          <button id="btn-new-category" class="btn btn-primary btn-sm">
            <span>+ Nueva Categoría</span>
          </button>
        </div>

        <!-- Filtros Rápidos -->
        <div style="display: flex; gap: var(--space-2); overflow-x: auto; padding-bottom: var(--space-1);">
          <button class="btn btn-secondary btn-sm ${currentFilter === 'all' ? 'active' : ''}" data-cat-filter="all" style="${currentFilter === 'all' ? 'border-color: var(--color-primary); background: var(--bg-surface-elevated);' : ''}">
            Todas las Activas
          </button>
          <button class="btn btn-secondary btn-sm ${currentFilter === 'expense' ? 'active' : ''}" data-cat-filter="expense" style="${currentFilter === 'expense' ? 'border-color: var(--color-expense); background: var(--bg-surface-elevated);' : ''}">
            🛒 Gastos
          </button>
          <button class="btn btn-secondary btn-sm ${currentFilter === 'income' ? 'active' : ''}" data-cat-filter="income" style="${currentFilter === 'income' ? 'border-color: var(--color-income); background: var(--bg-surface-elevated);' : ''}">
            💰 Ingresos
          </button>
          <button class="btn btn-secondary btn-sm ${currentFilter === 'archived' ? 'active' : ''}" data-cat-filter="archived" style="${currentFilter === 'archived' ? 'border-color: var(--border-focus); background: var(--bg-surface-elevated);' : ''}">
            📦 Archivadas
          </button>
        </div>

        <!-- Lista de Categorías -->
        <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: var(--space-3);">
          ${categories.length > 0 ? categories.map(cat => `
            <div class="card" style="padding: var(--space-3); border-left: 3px solid ${cat.color || '#3B82F6'}; display: flex; flex-direction: column; justify-content: space-between; gap: var(--space-2);">
              <div style="display: flex; align-items: center; justify-content: space-between;">
                <div style="display: flex; align-items: center; gap: var(--space-2);">
                  <span style="font-size: 1.25rem;">${cat.icon || '🏷️'}</span>
                  <div>
                    <div style="font-weight: 500; font-size: 0.95rem; color: var(--text-primary);">
                      ${escapeHtml(cat.name)}
                    </div>
                    <span class="badge ${cat.type === CATEGORY_TYPES.INCOME ? 'badge-income' : 'badge-expense'}" style="font-size: 0.7rem;">
                      ${cat.type === CATEGORY_TYPES.INCOME ? 'Ingreso' : 'Gasto'}
                    </span>
                  </div>
                </div>
                ${!cat.is_active ? '<span class="badge" style="background: rgba(148, 163, 184, 0.15); color: #94A3B8; font-size: 0.65rem;">Archivada</span>' : ''}
              </div>

              <!-- Acciones -->
              <div style="display: flex; justify-content: flex-end; gap: var(--space-2); margin-top: var(--space-1); border-top: 1px solid var(--border-subtle); padding-top: var(--space-2);">
                <button class="btn btn-secondary btn-sm btn-edit-category" data-cat-id="${cat.id}" style="font-size: 0.75rem; padding: 2px 8px;">
                  ✏️ Editar
                </button>
                ${cat.is_active ? `
                  <button class="btn btn-secondary btn-sm btn-archive-category" data-cat-id="${cat.id}" style="font-size: 0.75rem; padding: 2px 8px; color: var(--color-expense);">
                    📦 Archivar
                  </button>
                ` : `
                  <button class="btn btn-secondary btn-sm btn-unarchive-category" data-cat-id="${cat.id}" style="font-size: 0.75rem; padding: 2px 8px; color: var(--color-income);">
                    ↩️ Restaurar
                  </button>
                `}
              </div>
            </div>
          `).join('') : `
            <div style="grid-column: 1 / -1; text-align: center; padding: var(--space-8); color: var(--text-secondary); background: var(--bg-surface); border-radius: var(--radius-md); border: 1px dashed var(--border-subtle);">
              No hay categorías en esta vista.
            </div>
          `}
        </div>

        <!-- Modal de Crear / Editar Categoría -->
        <div id="category-modal" style="display: ${isModalOpen ? 'flex' : 'none'}; position: fixed; inset: 0; background: rgba(0, 0, 0, 0.75); align-items: center; justify-content: center; z-index: 1000; padding: var(--space-4);">
          <div class="card" style="width: 100%; max-width: 440px; max-height: 90vh; overflow-y: auto; background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: var(--space-6);">
            <div class="card-header" style="margin-bottom: var(--space-4);">
              <h3 style="font-size: 1.1rem; font-weight: 600; color: var(--text-primary); margin: 0;">
                ${editingCategoryId ? 'Editar Categoría' : 'Nueva Categoría'}
              </h3>
              <button id="btn-close-category-modal" style="background: transparent; border: none; color: var(--text-secondary); font-size: 1.25rem; cursor: pointer;">✕</button>
            </div>

            <form id="category-form">
              <div id="category-form-error" style="display: none; padding: var(--space-2); margin-bottom: var(--space-3); background: rgba(239, 68, 68, 0.15); border: 1px solid var(--color-expense); border-radius: var(--radius-sm); color: var(--color-expense); font-size: 0.85rem;"></div>

              <div class="form-group">
                <label class="form-label" for="cat-name">Nombre de la Categoría *</label>
                <input type="text" id="cat-name" class="form-input" placeholder="Ej. Restaurantes, Telefonía..." required maxlength="100">
              </div>

              <div class="form-group">
                <label class="form-label" for="cat-type">Tipo de Movimiento *</label>
                <select id="cat-type" class="form-select" ${editingCategoryId ? 'disabled' : ''}>
                  <option value="${CATEGORY_TYPES.EXPENSE}">Gasto (🛒)</option>
                  <option value="${CATEGORY_TYPES.INCOME}">Ingreso (💰)</option>
                </select>
              </div>

              <div class="form-group">
                <label class="form-label" for="cat-icon">Icono (Emoji)</label>
                <input type="text" id="cat-icon" class="form-input" value="🏷️" maxlength="4">
              </div>

              <div class="form-group">
                <label class="form-label">Color Distintivo</label>
                <div style="display: flex; gap: var(--space-2); flex-wrap: wrap;">
                  ${DEFAULT_CATEGORY_COLORS.map(c => `
                    <label style="cursor: pointer;">
                      <input type="radio" name="cat-color" value="${c}" style="display: none;">
                      <span class="color-swatch" data-color="${c}" style="display: inline-block; width: 28px; height: 28px; border-radius: 50%; background: ${c}; border: 2px solid transparent; transition: transform 0.15s;"></span>
                    </label>
                  `).join('')}
                </div>
              </div>

              <div style="display: flex; justify-content: flex-end; gap: var(--space-3); margin-top: var(--space-5);">
                <button type="button" id="btn-cancel-cat-modal" class="btn btn-secondary">Cancelar</button>
                <button type="submit" class="btn btn-primary">Guardar Categoría</button>
              </div>
            </form>
          </div>
        </div>

      </div>
    `;

    bindEvents();
  }

  function bindEvents() {
    // Filtros
    container.querySelectorAll('[data-cat-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        currentFilter = btn.dataset.catFilter;
        loadAndRender();
      });
    });

    // Abrir modal nueva categoría
    const btnNew = container.querySelector('#btn-new-category');
    if (btnNew) {
      btnNew.addEventListener('click', () => {
        editingCategoryId = null;
        isModalOpen = true;
        loadAndRender().then(() => {
          setSelectedColor(DEFAULT_CATEGORY_COLORS[0]);
        });
      });
    }

    // Cerrar modal
    const btnClose = container.querySelector('#btn-close-category-modal');
    const btnCancel = container.querySelector('#btn-cancel-cat-modal');
    [btnClose, btnCancel].forEach(btn => {
      if (btn) {
        btn.addEventListener('click', () => {
          isModalOpen = false;
          editingCategoryId = null;
          loadAndRender();
        });
      }
    });

    // Editar categoría
    container.querySelectorAll('.btn-edit-category').forEach(btn => {
      btn.addEventListener('click', async () => {
        const catId = btn.dataset.catId;
        const cat = await categoryService.getCategory(catId);
        if (!cat) return;

        editingCategoryId = catId;
        isModalOpen = true;
        await loadAndRender();

        const nameInput = container.querySelector('#cat-name');
        const typeSelect = container.querySelector('#cat-type');
        const iconInput = container.querySelector('#cat-icon');

        if (nameInput) nameInput.value = cat.name;
        if (typeSelect) typeSelect.value = cat.type;
        if (iconInput) iconInput.value = cat.icon || '🏷️';
        setSelectedColor(cat.color || DEFAULT_CATEGORY_COLORS[0]);
      });
    });

    // Archivar
    container.querySelectorAll('.btn-archive-category').forEach(btn => {
      btn.addEventListener('click', async () => {
        const catId = btn.dataset.catId;
        if (confirm('¿Deseas archivar esta categoría? Los movimientos históricos conservarán su trazabilidad, pero la categoría no se mostrará para nuevos registros.')) {
          await categoryService.archive(catId);
          loadAndRender();
        }
      });
    });

    // Restaurar
    container.querySelectorAll('.btn-unarchive-category').forEach(btn => {
      btn.addEventListener('click', async () => {
        const catId = btn.dataset.catId;
        try {
          await categoryService.unarchive(catId);
          loadAndRender();
        } catch (err) {
          alert(err.message);
        }
      });
    });

    // Selector de color
    container.querySelectorAll('.color-swatch').forEach(swatch => {
      swatch.addEventListener('click', () => {
        setSelectedColor(swatch.dataset.color);
      });
    });

    // Envío del formulario
    const form = container.querySelector('#category-form');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errEl = container.querySelector('#category-form-error');
        errEl.style.display = 'none';

        const name = container.querySelector('#cat-name').value;
        const type = container.querySelector('#cat-type').value;
        const icon = container.querySelector('#cat-icon').value;
        const selectedColorRadio = container.querySelector('input[name="cat-color"]:checked');
        const color = selectedColorRadio ? selectedColorRadio.value : DEFAULT_CATEGORY_COLORS[0];

        try {
          if (editingCategoryId) {
            await categoryService.update(editingCategoryId, {
              name,
              icon,
              color
            });
          } else {
            await categoryService.create({
              name,
              type,
              icon,
              color
            });
          }

          isModalOpen = false;
          editingCategoryId = null;
          loadAndRender();
        } catch (err) {
          errEl.textContent = err.message;
          errEl.style.display = 'block';
        }
      });
    }
  }

  function setSelectedColor(color) {
    container.querySelectorAll('.color-swatch').forEach(swatch => {
      if (swatch.dataset.color === color) {
        swatch.style.borderColor = '#FFFFFF';
        swatch.style.transform = 'scale(1.2)';
        const radio = swatch.parentElement.querySelector('input');
        if (radio) radio.checked = true;
      } else {
        swatch.style.borderColor = 'transparent';
        swatch.style.transform = 'scale(1)';
      }
    });
  }

  function escapeHtml(str) {
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // Escuchar eventos globales de categorías
  const unsubscribe = eventBus.on('categories:changed', () => {
    loadAndRender();
  });

  loadAndRender();
  return container;
}
