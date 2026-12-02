/**
 * Mi Espacio 2027 - Vista de Gestión de Presupuestos Mensuales (Fase 1.3)
 * Control de límites mensuales en céntimos enteros, separación de gastos liquidados y proyectados,
 * alertas visuales al 70%, 90% y 100%, y navegación histórica de meses.
 */

import { budgetService } from '../services/budget.service.js';
import { categoryService } from '../services/category.service.js';
import { CATEGORY_TYPES } from '../models/category.model.js';
import { BUDGET_ALERT_LEVELS } from '../models/budget.model.js';
import { toCents, formatPEN, centsToDecimalString } from '../../../core/money.js';
import { eventBus } from '../../../core/events.js';

export function renderBudgetsSection() {
  const container = document.createElement('div');
  container.className = 'budgets-section';

  // Mes seleccionado (por defecto mes actual: YYYY-MM)
  let currentMonth = new Date().toISOString().substring(0, 7);
  let isModalOpen = false;
  let editingBudgetId = null;

  async function loadAndRender() {
    try {
      // 1. Cargar datos del mes seleccionado y categorías de gasto
      const [overview, allCategories] = await Promise.all([
        budgetService.getMonthlyBudgetOverview(currentMonth),
        categoryService.getCategories(true)
      ]);

      const activeExpenseCategories = allCategories.filter(
        c => c.is_active && c.type === CATEGORY_TYPES.EXPENSE && c.deleted_at === null
      );

      const budgetedCategoryIds = new Set(overview.items.map(item => item.budget.category_id));

      // Determinar clase de color global
      let overallColor = 'var(--color-income)';
      let overallBadgeClass = 'badge-income';
      let overallStatusText = 'En Rango';

      if (overview.overall_percentage >= 100) {
        overallColor = 'var(--color-expense)';
        overallBadgeClass = 'badge-expense';
        overallStatusText = '⛔ Límite Excedido';
      } else if (overview.overall_percentage >= 90) {
        overallColor = '#F97316';
        overallBadgeClass = 'badge-projected';
        overallStatusText = '🚨 Crítico (≥ 90%)';
      } else if (overview.overall_percentage >= 70) {
        overallColor = '#F59E0B';
        overallBadgeClass = 'badge-projected';
        overallStatusText = '⚠️ Alerta (≥ 70%)';
      }

      container.innerHTML = `
        <div style="display: flex; flex-direction: column; gap: var(--space-5);">
          
          <!-- Cabecera y Navegación de Mes -->
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: var(--space-3);">
            <div>
              <h2 style="font-size: 1.25rem; font-weight: 600; color: var(--text-primary); margin: 0;">
                Presupuestos Mensuales
              </h2>
              <p style="font-size: 0.85rem; color: var(--text-secondary); margin: 0;">
                Control de techos de gasto por categoría con alertas preventivas al 70%, 90% y 100%.
              </p>
            </div>
            
            <div style="display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap;">
              <!-- Selector de Mes -->
              <div style="display: flex; align-items: center; background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-md); padding: 2px;">
                <button id="btn-prev-month" class="btn btn-secondary btn-sm" style="padding: 4px 8px; border: none; background: transparent;" title="Mes anterior">
                  ◀
                </button>
                <input type="month" id="budget-month-picker" value="${currentMonth}" style="background: transparent; border: none; color: var(--text-primary); font-size: 0.9rem; font-weight: 600; padding: 2px 6px; cursor: pointer;">
                <button id="btn-next-month" class="btn btn-secondary btn-sm" style="padding: 4px 8px; border: none; background: transparent;" title="Mes siguiente">
                  ▶
                </button>
              </div>

              <button id="btn-current-month" class="btn btn-secondary btn-sm" style="font-size: 0.8rem;">
                Mes Actual
              </button>

              <button id="btn-new-budget" class="btn btn-primary btn-sm">
                <span>+ Nuevo Presupuesto</span>
              </button>
            </div>
          </div>

          <!-- Métricas Globales del Mes -->
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--space-4);">
            <!-- Total Presupuestado -->
            <div class="card" style="padding: var(--space-4);">
              <div style="font-size: 0.8rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
                Total Presupuestado
              </div>
              <div class="money" style="font-size: 1.4rem; font-weight: 700; color: var(--text-primary); margin-top: var(--space-2);">
                ${formatPEN(overview.total_budgeted_cents)}
              </div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
                ${overview.total_budgets_count} ${overview.total_budgets_count === 1 ? 'categoría asignada' : 'categorías asignadas'}
              </div>
            </div>

            <!-- Gastado Liquidado Real -->
            <div class="card" style="padding: var(--space-4); border-left: 3px solid var(--color-expense);">
              <div style="font-size: 0.8rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
                Gastado Liquidado
              </div>
              <div class="money" style="font-size: 1.4rem; font-weight: 700; color: var(--color-expense); margin-top: var(--space-2);">
                ${formatPEN(overview.total_cleared_spent_cents)}
              </div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
                Desembolsos reales confirmados
              </div>
            </div>

            <!-- Gastado Proyectado Previsto -->
            <div class="card" style="padding: var(--space-4); border-left: 3px solid var(--color-projected);">
              <div style="font-size: 0.8rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
                Gastado Proyectado
              </div>
              <div class="money" style="font-size: 1.4rem; font-weight: 700; color: var(--color-projected); margin-top: var(--space-2);">
                ${formatPEN(overview.total_projected_spent_cents)}
              </div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
                Compromisos pendientes del mes
              </div>
            </div>

            <!-- Remanente Disponible Total -->
            <div class="card" style="padding: var(--space-4); border-left: 3px solid ${overview.total_available_cents >= 0 ? 'var(--color-income)' : 'var(--color-expense)'};">
              <div style="font-size: 0.8rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
                Disponible Restante
              </div>
              <div class="money" style="font-size: 1.4rem; font-weight: 700; color: ${overview.total_available_cents >= 0 ? 'var(--color-income)' : 'var(--color-expense)'}; margin-top: var(--space-2);">
                ${formatPEN(overview.total_available_cents)}
              </div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
                ${overview.total_available_cents >= 0 ? 'Margen presupuestal a favor' : 'Déficit sobre el presupuesto general'}
              </div>
            </div>
          </div>

          <!-- Barra de Progreso Global del Mes -->
          <div class="card" style="padding: var(--space-4);">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--space-2);">
              <div style="display: flex; align-items: center; gap: var(--space-2);">
                <span style="font-size: 0.9rem; font-weight: 600; color: var(--text-primary);">
                  Consumo Presupuestal Global del Período
                </span>
                <span class="badge ${overallBadgeClass}" style="font-size: 0.75rem;">
                  ${overallStatusText}
                </span>
              </div>
              <div style="font-size: 0.95rem; font-weight: 700; color: ${overallColor};">
                ${overview.overall_percentage}%
              </div>
            </div>

            <!-- Barra de progreso -->
            <div style="width: 100%; height: 12px; background: var(--bg-surface-elevated); border-radius: var(--radius-full); overflow: hidden; position: relative;">
              <div style="width: ${Math.min(overview.overall_percentage, 100)}%; height: 100%; background: ${overallColor}; border-radius: var(--radius-full); transition: width 0.3s ease;"></div>
            </div>

            <div style="display: flex; justify-content: space-between; font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-2);">
              <span>Total gastado: <strong class="money">${formatPEN(overview.total_spent_cents)}</strong> (Liquidado: ${formatPEN(overview.total_cleared_spent_cents)} + Proy: ${formatPEN(overview.total_projected_spent_cents)})</span>
              <span>Límite total: <strong class="money">${formatPEN(overview.total_budgeted_cents)}</strong></span>
            </div>
          </div>

          <!-- Banner de Alertas Preventivas (si existen categorías >= 70%) -->
          ${overview.has_alerts ? `
            <div class="card" style="border-left: 4px solid ${overview.categories_exceeded.length > 0 ? 'var(--color-expense)' : '#F59E0B'}; background: rgba(239, 68, 68, 0.05);">
              <div style="display: flex; align-items: center; gap: var(--space-2); margin-bottom: var(--space-2);">
                <span style="font-size: 1.2rem;">⚠️</span>
                <h3 style="font-size: 1rem; font-weight: 600; color: var(--text-primary); margin: 0;">
                  Atención requerida en presupuestos de este período
                </h3>
              </div>
              <div style="display: flex; flex-direction: column; gap: var(--space-2); font-size: 0.85rem;">
                ${overview.categories_exceeded.map(item => `
                  <div style="display: flex; justify-content: space-between; align-items: center; padding: var(--space-2) var(--space-3); background: rgba(239, 68, 68, 0.15); border-radius: var(--radius-sm); border: 1px solid rgba(239, 68, 68, 0.3);">
                    <div>
                      <strong>${item.category.icon} ${escapeHtml(item.category.name)}:</strong>
                      <span style="color: var(--color-expense); font-weight: 600;"> Excedido en ${formatPEN(Math.abs(item.available_cents))} (${item.percentage_total}%)</span>
                    </div>
                    <span class="badge badge-expense">100% Excedido</span>
                  </div>
                `).join('')}

                ${overview.categories_in_critical.map(item => `
                  <div style="display: flex; justify-content: space-between; align-items: center; padding: var(--space-2) var(--space-3); background: rgba(249, 115, 22, 0.15); border-radius: var(--radius-sm); border: 1px solid rgba(249, 115, 22, 0.3);">
                    <div>
                      <strong>${item.category.icon} ${escapeHtml(item.category.name)}:</strong>
                      <span style="color: #F97316; font-weight: 600;"> Nivel crítico al ${item.percentage_total}% (Disponible: ${formatPEN(item.available_cents)})</span>
                    </div>
                    <span class="badge" style="background: rgba(249, 115, 22, 0.2); color: #F97316;">≥ 90% Crítico</span>
                  </div>
                `).join('')}

                ${overview.categories_in_warning.map(item => `
                  <div style="display: flex; justify-content: space-between; align-items: center; padding: var(--space-2) var(--space-3); background: rgba(245, 158, 11, 0.15); border-radius: var(--radius-sm); border: 1px solid rgba(245, 158, 11, 0.3);">
                    <div>
                      <strong>${item.category.icon} ${escapeHtml(item.category.name)}:</strong>
                      <span style="color: #F59E0B; font-weight: 600;"> Advertencia al ${item.percentage_total}% (Disponible: ${formatPEN(item.available_cents)})</span>
                    </div>
                    <span class="badge" style="background: rgba(245, 158, 11, 0.2); color: #F59E0B;">≥ 70% Alerta</span>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}

          <!-- Cuadrícula de Presupuestos por Categoría -->
          <div style="display: flex; flex-direction: column; gap: var(--space-3);">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <h3 style="font-size: 1.1rem; font-weight: 600; color: var(--text-primary); margin: 0;">
                Detalle por Categoría
              </h3>
              <span style="font-size: 0.8rem; color: var(--text-muted);">
                ${overview.items.length} ${overview.items.length === 1 ? 'presupuesto configurado' : 'presupuestos configurados'}
              </span>
            </div>

            ${overview.items.length > 0 ? `
              <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: var(--space-4);">
                ${overview.items.map(item => {
                  let badgeMarkup = '<span class="badge badge-income" style="font-size: 0.7rem;">Normal</span>';
                  let barColor = 'var(--color-income)';

                  if (item.alert_level === BUDGET_ALERT_LEVELS.EXCEEDED) {
                    badgeMarkup = '<span class="badge badge-expense" style="font-size: 0.7rem;">⛔ Excedido</span>';
                    barColor = 'var(--color-expense)';
                  } else if (item.alert_level === BUDGET_ALERT_LEVELS.CRITICAL) {
                    badgeMarkup = '<span class="badge" style="font-size: 0.7rem; background: rgba(249, 115, 22, 0.2); color: #F97316;">🚨 Crítico (≥90%)</span>';
                    barColor = '#F97316';
                  } else if (item.alert_level === BUDGET_ALERT_LEVELS.WARNING) {
                    badgeMarkup = '<span class="badge" style="font-size: 0.7rem; background: rgba(245, 158, 11, 0.2); color: #F59E0B;">⚠️ Alerta (≥70%)</span>';
                    barColor = '#F59E0B';
                  }

                  const isExceeded = item.available_cents < 0;

                  return `
                    <div class="card" style="padding: var(--space-4); border-left: 4px solid ${item.category.color || barColor}; display: flex; flex-direction: column; justify-content: space-between; gap: var(--space-3);">
                      
                      <!-- Cabecera de Categoría -->
                      <div>
                        <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: var(--space-2);">
                          <div style="display: flex; align-items: center; gap: var(--space-2);">
                            <span style="font-size: 1.4rem;">${item.category.icon || '🏷️'}</span>
                            <div>
                              <div style="font-size: 1rem; font-weight: 600; color: var(--text-primary);">
                                ${escapeHtml(item.category.name)}
                              </div>
                              ${!item.category.is_active ? '<span style="font-size: 0.65rem; color: var(--text-muted);">(Categoría archivada)</span>' : ''}
                            </div>
                          </div>
                          ${badgeMarkup}
                        </div>

                        <!-- Límite y Disponibilidad -->
                        <div style="display: flex; justify-content: space-between; align-items: baseline; margin-top: var(--space-2);">
                          <div>
                            <span style="font-size: 0.75rem; color: var(--text-muted); text-transform: uppercase;">Límite mensual</span>
                            <div class="money" style="font-size: 1.2rem; font-weight: 700; color: var(--text-primary);">
                              ${formatPEN(item.limit_cents)}
                            </div>
                          </div>
                          <div style="text-align: right;">
                            <span style="font-size: 0.75rem; color: var(--text-muted); text-transform: uppercase;">
                              ${isExceeded ? 'Excedido por' : 'Disponible'}
                            </span>
                            <div class="money" style="font-size: 1.15rem; font-weight: 700; color: ${isExceeded ? 'var(--color-expense)' : 'var(--color-income)'};">
                              ${isExceeded ? '-' : ''}${formatPEN(Math.abs(item.available_cents))}
                            </div>
                          </div>
                        </div>

                        <!-- Barra de Progreso de la Categoría -->
                        <div style="margin-top: var(--space-3);">
                          <div style="display: flex; justify-content: space-between; font-size: 0.75rem; margin-bottom: 4px;">
                            <span style="color: var(--text-secondary);">Consumido: <strong>${item.percentage_total}%</strong></span>
                            <span style="color: var(--text-muted);">Gasto: ${formatPEN(item.total_spent_cents)}</span>
                          </div>
                          <div style="width: 100%; height: 8px; background: var(--bg-surface-elevated); border-radius: var(--radius-full); overflow: hidden;">
                            <div style="width: ${Math.min(item.percentage_total, 100)}%; height: 100%; background: ${barColor}; border-radius: var(--radius-full); transition: width 0.3s ease;"></div>
                          </div>
                        </div>

                        <!-- Desglose Liquidado vs Proyectado -->
                        <div style="display: flex; justify-content: space-between; font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-2); padding-top: var(--space-2); border-top: 1px dashed var(--border-subtle);">
                          <span>Liquidado: <strong class="money" style="color: var(--color-expense);">${formatPEN(item.cleared_spent_cents)}</strong> (${item.percentage_cleared}%)</span>
                          <span>Proyectado: <strong class="money" style="color: var(--color-projected);">${formatPEN(item.projected_spent_cents)}</strong></span>
                        </div>

                        ${item.budget.notes ? `
                          <div style="font-size: 0.75rem; color: var(--text-secondary); margin-top: var(--space-2); font-style: italic;">
                            "${escapeHtml(item.budget.notes)}"
                          </div>
                        ` : ''}
                      </div>

                      <!-- Acciones -->
                      <div style="display: flex; justify-content: flex-end; gap: var(--space-2); border-top: 1px solid var(--border-subtle); padding-top: var(--space-2);">
                        <button class="btn btn-secondary btn-sm btn-edit-budget" data-budget-id="${item.budget.id}" style="font-size: 0.75rem; padding: 2px 8px;">
                          ✏️ Editar
                        </button>
                        <button class="btn btn-secondary btn-sm btn-delete-budget" data-budget-id="${item.budget.id}" data-category-name="${escapeHtml(item.category.name)}" style="font-size: 0.75rem; padding: 2px 8px; color: var(--color-expense);">
                          🗑️ Eliminar
                        </button>
                      </div>

                    </div>
                  `;
                }).join('')}
              </div>
            ` : `
              <div style="text-align: center; padding: var(--space-8); color: var(--text-secondary); background: var(--bg-surface); border-radius: var(--radius-md); border: 1px dashed var(--border-subtle);">
                <div style="font-size: 2rem; margin-bottom: var(--space-2);">📊</div>
                <div style="font-weight: 600; font-size: 1rem; color: var(--text-primary); margin-bottom: var(--space-1);">
                  No hay presupuestos para ${formatMonthName(currentMonth)}
                </div>
                <p style="font-size: 0.85rem; max-width: 460px; margin: 0 auto var(--space-4);">
                  Define un límite de gasto mensual para cada categoría y mantén el control de tus finanzas con alertas tempranas.
                </p>
                <button id="btn-empty-new-budget" class="btn btn-primary btn-sm">
                  <span>+ Crear Presupuesto</span>
                </button>
              </div>
            `}
          </div>

          <!-- Modal de Crear / Editar Presupuesto -->
          <div id="budget-modal" style="display: ${isModalOpen ? 'flex' : 'none'}; position: fixed; inset: 0; background: rgba(0, 0, 0, 0.75); align-items: center; justify-content: center; z-index: 1000; padding: var(--space-4);">
            <div class="card" style="width: 100%; max-width: 440px; max-height: 90vh; overflow-y: auto; background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: var(--space-6);">
              <div class="card-header" style="margin-bottom: var(--space-4);">
                <h3 style="font-size: 1.1rem; font-weight: 600; color: var(--text-primary); margin: 0;">
                  ${editingBudgetId ? 'Editar Límite Presupuestal' : 'Nuevo Presupuesto Mensual'}
                </h3>
                <button id="btn-close-budget-modal" style="background: transparent; border: none; color: var(--text-secondary); font-size: 1.25rem; cursor: pointer;">✕</button>
              </div>

              <form id="budget-form">
                <div id="budget-form-error" style="display: none; padding: var(--space-2); margin-bottom: var(--space-3); background: rgba(239, 68, 68, 0.15); border: 1px solid var(--color-expense); border-radius: var(--radius-sm); color: var(--color-expense); font-size: 0.85rem;"></div>

                <!-- Mes y Año -->
                <div class="form-group">
                  <label class="form-label" for="budget-form-month">Mes y Año (YYYY-MM) *</label>
                  <input type="month" id="budget-form-month" class="form-input" value="${currentMonth}" required ${editingBudgetId ? 'disabled' : ''}>
                </div>

                <!-- Categoría de Gasto -->
                <div class="form-group">
                  <label class="form-label" for="budget-form-category">Categoría de Gasto *</label>
                  <select id="budget-form-category" class="form-select" required ${editingBudgetId ? 'disabled' : ''}>
                    <option value="">-- Seleccionar categoría de gasto --</option>
                    ${activeExpenseCategories.map(cat => {
                      const isAlreadyBudgeted = !editingBudgetId && budgetedCategoryIds.has(cat.id);
                      return `
                        <option value="${cat.id}" ${isAlreadyBudgeted ? 'disabled' : ''}>
                          ${cat.icon || '🏷️'} ${cat.name} ${isAlreadyBudgeted ? '(Ya presupuestada este mes)' : ''}
                        </option>
                      `;
                    }).join('')}
                  </select>
                  <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 4px;">
                    Solo categorías activas de tipo Gasto. No se permiten duplicados en el mismo mes.
                  </div>
                </div>

                <!-- Límite Mensual en Soles -->
                <div class="form-group">
                  <label class="form-label" for="budget-form-limit">Límite Mensual (S/) *</label>
                  <input type="text" id="budget-form-limit" class="form-input money" placeholder="Ej. 850.00" required>
                  <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 4px;">
                    Ingresa el monto en soles. Se registrará y operará exactamente en céntimos enteros.
                  </div>
                </div>

                <!-- Notas Opcionales -->
                <div class="form-group">
                  <label class="form-label" for="budget-form-notes">Notas (Opcional)</label>
                  <input type="text" id="budget-form-notes" class="form-input" placeholder="Ej. Límite acordado para salidas" maxlength="255">
                </div>

                <div style="display: flex; justify-content: flex-end; gap: var(--space-3); margin-top: var(--space-5);">
                  <button type="button" id="btn-cancel-budget-form" class="btn btn-secondary">
                    Cancelar
                  </button>
                  <button type="submit" class="btn btn-primary">
                    ${editingBudgetId ? 'Guardar Cambios' : 'Crear Presupuesto'}
                  </button>
                </div>
              </form>
            </div>
          </div>

        </div>
      `;

      bindEvents(overview);

    } catch (err) {
      container.innerHTML = `
        <div class="card" style="border-left: 4px solid var(--color-expense);">
          <h3 style="color: var(--color-expense);">Error al cargar presupuestos</h3>
          <p style="color: var(--text-secondary);">${err.message}</p>
        </div>
      `;
    }
  }

  function bindEvents(overview) {
    // 1. Navegación de meses
    const monthPicker = container.querySelector('#budget-month-picker');
    if (monthPicker) {
      monthPicker.addEventListener('change', (e) => {
        if (e.target.value) {
          currentMonth = e.target.value;
          loadAndRender();
        }
      });
    }

    const btnPrevMonth = container.querySelector('#btn-prev-month');
    if (btnPrevMonth) {
      btnPrevMonth.addEventListener('click', () => {
        currentMonth = getShiftedMonth(currentMonth, -1);
        loadAndRender();
      });
    }

    const btnNextMonth = container.querySelector('#btn-next-month');
    if (btnNextMonth) {
      btnNextMonth.addEventListener('click', () => {
        currentMonth = getShiftedMonth(currentMonth, 1);
        loadAndRender();
      });
    }

    const btnCurrentMonth = container.querySelector('#btn-current-month');
    if (btnCurrentMonth) {
      btnCurrentMonth.addEventListener('click', () => {
        currentMonth = new Date().toISOString().substring(0, 7);
        loadAndRender();
      });
    }

    // 2. Apertura y cierre de modal
    const openModal = (budgetId = null) => {
      editingBudgetId = budgetId;
      isModalOpen = true;
      const modal = container.querySelector('#budget-modal');
      const form = container.querySelector('#budget-form');
      const errBox = container.querySelector('#budget-form-error');
      if (errBox) errBox.style.display = 'none';

      if (modal) modal.style.display = 'flex';

      if (budgetId && overview) {
        const item = overview.items.find(i => i.budget.id === budgetId);
        if (item) {
          const catSelect = container.querySelector('#budget-form-category');
          const monthInput = container.querySelector('#budget-form-month');
          const limitInput = container.querySelector('#budget-form-limit');
          const notesInput = container.querySelector('#budget-form-notes');

          if (catSelect) catSelect.value = item.budget.category_id;
          if (monthInput) monthInput.value = item.budget.month_year;
          if (limitInput) limitInput.value = centsToDecimalString(item.budget.limit_cents);
          if (notesInput) notesInput.value = item.budget.notes || '';
        }
      } else if (form) {
        form.reset();
        const monthInput = container.querySelector('#budget-form-month');
        if (monthInput) monthInput.value = currentMonth;
      }
    };

    const closeModal = () => {
      isModalOpen = false;
      editingBudgetId = null;
      const modal = container.querySelector('#budget-modal');
      if (modal) modal.style.display = 'none';
    };

    const btnNewBudget = container.querySelector('#btn-new-budget');
    if (btnNewBudget) btnNewBudget.addEventListener('click', () => openModal());

    const btnEmptyNew = container.querySelector('#btn-empty-new-budget');
    if (btnEmptyNew) btnEmptyNew.addEventListener('click', () => openModal());

    const btnCloseModal = container.querySelector('#btn-close-budget-modal');
    if (btnCloseModal) btnCloseModal.addEventListener('click', closeModal);

    const btnCancelModal = container.querySelector('#btn-cancel-budget-form');
    if (btnCancelModal) btnCancelModal.addEventListener('click', closeModal);

    // 3. Edición de presupuesto
    container.querySelectorAll('.btn-edit-budget').forEach(btn => {
      btn.addEventListener('click', () => {
        const budgetId = btn.dataset.budgetId;
        openModal(budgetId);
      });
    });

    // 4. Eliminación lógica de presupuesto
    container.querySelectorAll('.btn-delete-budget').forEach(btn => {
      btn.addEventListener('click', async () => {
        const budgetId = btn.dataset.budgetId;
        const categoryName = btn.dataset.categoryName || 'esta categoría';
        
        const confirmDelete = window.confirm(`¿Estás seguro de eliminar el presupuesto de "${categoryName}" para el mes ${currentMonth}?`);
        if (!confirmDelete) return;

        try {
          await budgetService.deleteBudget(budgetId);
          loadAndRender();
        } catch (err) {
          alert(`Error al eliminar presupuesto: ${err.message}`);
        }
      });
    });

    // 5. Envío de formulario
    const form = container.querySelector('#budget-form');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errBox = container.querySelector('#budget-form-error');

        try {
          const categoryId = container.querySelector('#budget-form-category').value;
          const monthYear = container.querySelector('#budget-form-month').value;
          const limitStr = container.querySelector('#budget-form-limit').value;
          const notes = container.querySelector('#budget-form-notes').value;

          if (!categoryId && !editingBudgetId) {
            throw new Error('Debes seleccionar una categoría de gasto.');
          }

          const limitCents = toCents(limitStr);
          if (limitCents <= 0) {
            throw new Error('El límite mensual debe ser un monto mayor a cero soles.');
          }

          if (editingBudgetId) {
            await budgetService.updateBudget(editingBudgetId, {
              limit_cents: limitCents,
              notes
            });
          } else {
            await budgetService.createBudget({
              category_id: categoryId,
              month_year: monthYear,
              limit_cents: limitCents,
              notes
            });
          }

          closeModal();
          loadAndRender();

        } catch (err) {
          if (errBox) {
            errBox.textContent = err.message;
            errBox.style.display = 'block';
          }
        }
      });
    }
  }

  function getShiftedMonth(monthStr, delta) {
    const [year, month] = monthStr.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1 + delta, 1));
    const newYear = date.getUTCFullYear();
    const newMonth = String(date.getUTCMonth() + 1).padStart(2, '0');
    return `${newYear}-${newMonth}`;
  }

  function formatMonthName(monthStr) {
    if (!monthStr) return '';
    const [year, month] = monthStr.split('-').map(Number);
    const months = [
      'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
      'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
    ];
    return `${months[month - 1]} ${year}`;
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

  // Escuchar eventos reactivos del sistema
  const onBudgetsChanged = () => loadAndRender();
  const onTransactionsChanged = () => loadAndRender();
  const onCategoriesChanged = () => loadAndRender();

  eventBus.on('budgets:changed', onBudgetsChanged);
  eventBus.on('transactions:changed', onTransactionsChanged);
  eventBus.on('categories:changed', onCategoriesChanged);

  loadAndRender();
  return container;
}
