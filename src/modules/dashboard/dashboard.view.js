/**
 * Mi Espacio 2027 - Vista del Panel General (Dashboard)
 * Conectado a la persistencia real de IndexedDB mediante accountService y transactionService.
 * Muestra indicadores contables reales, proyecciones a fin de mes y movimientos recientes.
 */

import { accountService } from '../finances/services/account.service.js';
import { transactionService } from '../finances/services/transaction.service.js';
import { categoryService } from '../finances/services/category.service.js';
import { budgetService } from '../finances/services/budget.service.js';
import { debtService } from '../finances/services/debt.service.js';
import { goalService } from '../finances/services/goal.service.js';
import { formatPEN } from '../../core/money.js';
import { TRANSACTION_TYPES, TRANSACTION_STATUS } from '../finances/models/transaction.model.js';
import { BUDGET_ALERT_LEVELS } from '../finances/models/budget.model.js';
import { DEBT_TYPES } from '../finances/models/debt.model.js';
import { syncService } from '../../sync/sync.service.js';
import { eventBus } from '../../core/events.js';

export function renderDashboard() {
  const container = document.createElement('div');
  container.className = 'dashboard-container';

  container.innerHTML = `
    <div style="padding: var(--space-8); text-align: center; color: var(--text-muted);">
      Cargando panel desde almacenamiento local...
    </div>
  `;

  async function loadDashboard() {
    try {
      const currentMonth = new Date().toISOString().substring(0, 7);
      const [accountSummary, accounts, txSummary, recentTxs, categories, budgetOverview, debtSummary, goalSummary] = await Promise.all([
        accountService.getSummary(),
        accountService.getAccounts(false),
        transactionService.getSummary(),
        transactionService.getRecentTransactions(6),
        categoryService.getCategories(true),
        budgetService.getMonthlyBudgetOverview(currentMonth),
        debtService.getSummary(),
        goalService.getSummary()
      ]);

      const categoriesMap = new Map(categories.map(c => [c.id, c]));
      const accountsMap = new Map(accounts.map(a => [a.id, a]));

      const hasAccounts = accountSummary.accounts_count > 0;
      const isNetPositive = accountSummary.total_real_cents >= 0;
      const isProjectedPositive = accountSummary.total_projected_cents >= 0;

      // Estado de alerta presupuestal global
      let budgetStatusColor = 'var(--color-income)';
      let budgetBadgeClass = 'badge-income';
      let budgetBadgeLabel = 'En Rango';

      if (budgetOverview.overall_percentage >= 100) {
        budgetStatusColor = 'var(--color-expense)';
        budgetBadgeClass = 'badge-expense';
        budgetBadgeLabel = '⛔ Excedido';
      } else if (budgetOverview.overall_percentage >= 90) {
        budgetStatusColor = '#F97316';
        budgetBadgeClass = 'badge-projected';
        budgetBadgeLabel = '🚨 Crítico (≥90%)';
      } else if (budgetOverview.overall_percentage >= 70) {
        budgetStatusColor = '#F59E0B';
        budgetBadgeClass = 'badge-projected';
        budgetBadgeLabel = '⚠️ Alerta (≥70%)';
      }

      const syncStatus = syncService.getStatus();

      container.innerHTML = `
        <div style="display: flex; flex-direction: column; gap: var(--space-6);">
          
          <!-- Banner de Estado de la Aplicación -->
          <div class="card" style="border-left: 4px solid ${syncStatus.isAuthenticated ? 'var(--color-income)' : 'var(--color-primary)'};">
            <div class="card-header" style="margin-bottom: var(--space-2); flex-wrap: wrap; gap: var(--space-2);">
              <span class="card-title">Mi Espacio 2027 • Plataforma Financiera</span>
              <div style="display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap;">
                <span class="badge ${syncStatus.isAuthenticated ? 'badge-income' : 'badge-projected'}">
                  ${syncStatus.isAuthenticated ? `☁️ Sincronizado (${escapeHtml(syncStatus.user?.email || '')})` : 'Local-First PWA'}
                </span>
                ${!syncStatus.isAuthenticated ? `
                  <a href="#/settings" class="btn btn-primary btn-sm" style="font-size: 0.75rem;">
                    ☁️ Conectar Celular ↔ Web
                  </a>
                ` : ''}
              </div>
            </div>
            <p style="color: var(--text-secondary); font-size: 0.95rem; margin: 0;">
              Cuentas, movimientos liquidados y proyectados, presupuestos mensuales, deudas con cuotas atómicas y metas de ahorro operando offline en IndexedDB${syncStatus.isAuthenticated ? ' con sincronización automática en la nube (Supabase)' : ''}.
            </p>
          </div>

          <!-- Métricas Principales de Patrimonio -->
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: var(--space-5);">
            <!-- Patrimonio Neto Real -->
            <div class="card">
              <div class="card-header">
                <span class="card-title">Patrimonio Neto Real</span>
                <span class="badge ${isNetPositive ? 'badge-income' : 'badge-expense'}">
                  ${isNetPositive ? 'Activo' : 'Deuda Neta'}
                </span>
              </div>
              <div class="balance-display">
                <div class="balance-amount ${isNetPositive ? 'balance-positive' : 'balance-negative'} money">
                  ${formatPEN(accountSummary.total_real_cents)}
                </div>
                <div class="balance-subtext">
                  ${hasAccounts ? `${accountSummary.accounts_count} cuentas activas en total` : 'Sin cuentas registradas'}
                </div>
              </div>
            </div>

            <!-- Patrimonio Proyectado a Fin de Mes -->
            <div class="card">
              <div class="card-header">
                <span class="card-title">Proyección a Fin de Mes</span>
                <span class="badge badge-projected">Proyectado</span>
              </div>
              <div class="balance-display">
                <div class="balance-amount money" style="color: ${isProjectedPositive ? 'var(--color-income)' : 'var(--color-expense)'};">
                  ${formatPEN(accountSummary.total_projected_cents)}
                </div>
                <div class="balance-subtext">
                  Considera movimientos proyectados previstos
                </div>
              </div>
            </div>
          </div>

          <!-- Resumen de Presupuestos Mensuales (Fase 1.3) -->
          <div class="card" style="border-left: 4px solid ${budgetStatusColor}; padding: var(--space-5);">
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: var(--space-3); margin-bottom: var(--space-3);">
              <div>
                <div style="display: flex; align-items: center; gap: var(--space-2);">
                  <span style="font-size: 1.2rem;">📊</span>
                  <h3 style="font-size: 1.1rem; font-weight: 600; color: var(--text-primary); margin: 0;">
                    Presupuesto del Mes (${currentMonth})
                  </h3>
                  ${budgetOverview.total_budgets_count > 0 ? `
                    <span class="badge ${budgetBadgeClass}" style="font-size: 0.75rem;">
                      ${budgetBadgeLabel}
                    </span>
                  ` : ''}
                </div>
                <p style="font-size: 0.85rem; color: var(--text-secondary); margin: 4px 0 0 0;">
                  ${budgetOverview.total_budgets_count > 0 
                    ? `${budgetOverview.total_budgets_count} categorías presupuestadas con seguimiento de gasto liquidado y proyectado.` 
                    : 'Aún no has configurado presupuestos para este mes.'}
                </p>
              </div>
              <a href="#/finances?tab=budgets" class="btn btn-secondary btn-sm" style="font-size: 0.75rem;">
                Ir a Presupuestos →
              </a>
            </div>

            ${budgetOverview.total_budgets_count > 0 ? `
              <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--space-4); margin-bottom: var(--space-4);">
                <div>
                  <div style="font-size: 0.75rem; text-transform: uppercase; color: var(--text-muted);">Límite Total Asignado</div>
                  <div class="money" style="font-size: 1.25rem; font-weight: 700; color: var(--text-primary); margin-top: 2px;">
                    ${formatPEN(budgetOverview.total_budgeted_cents)}
                  </div>
                </div>
                <div>
                  <div style="font-size: 0.75rem; text-transform: uppercase; color: var(--text-muted);">Gasto Liquidado</div>
                  <div class="money" style="font-size: 1.25rem; font-weight: 700; color: var(--color-expense); margin-top: 2px;">
                    ${formatPEN(budgetOverview.total_cleared_spent_cents)}
                  </div>
                </div>
                <div>
                  <div style="font-size: 0.75rem; text-transform: uppercase; color: var(--text-muted);">Gasto Proyectado</div>
                  <div class="money" style="font-size: 1.25rem; font-weight: 700; color: var(--color-projected); margin-top: 2px;">
                    ${formatPEN(budgetOverview.total_projected_spent_cents)}
                  </div>
                </div>
                <div>
                  <div style="font-size: 0.75rem; text-transform: uppercase; color: var(--text-muted);">Disponible Restante</div>
                  <div class="money" style="font-size: 1.25rem; font-weight: 700; color: ${budgetOverview.total_available_cents >= 0 ? 'var(--color-income)' : 'var(--color-expense)'}; margin-top: 2px;">
                    ${formatPEN(budgetOverview.total_available_cents)}
                  </div>
                </div>
              </div>

              <!-- Barra de Consumo Global -->
              <div>
                <div style="display: flex; justify-content: space-between; font-size: 0.8rem; margin-bottom: 4px;">
                  <span style="color: var(--text-secondary);">Consumo total (liquidado + proyectado)</span>
                  <span style="font-weight: 700; color: ${budgetStatusColor};">${budgetOverview.overall_percentage}%</span>
                </div>
                <div style="width: 100%; height: 10px; background: var(--bg-surface-elevated); border-radius: var(--radius-full); overflow: hidden;">
                  <div style="width: ${Math.min(budgetOverview.overall_percentage, 100)}%; height: 100%; background: ${budgetStatusColor}; border-radius: var(--radius-full); transition: width 0.3s ease;"></div>
                </div>
              </div>

              <!-- Alertas en Dashboard de Categorías que superan límites -->
              ${budgetOverview.has_alerts ? `
                <div style="margin-top: var(--space-4); padding-top: var(--space-3); border-top: 1px dashed var(--border-subtle); display: flex; flex-direction: column; gap: var(--space-2);">
                  <div style="font-size: 0.8rem; font-weight: 600; color: var(--text-secondary); text-transform: uppercase;">
                    Categorías que requieren atención:
                  </div>
                  <div style="display: flex; flex-wrap: wrap; gap: var(--space-2);">
                    ${budgetOverview.categories_exceeded.map(item => `
                      <span class="badge badge-expense" style="padding: 4px 8px; font-size: 0.75rem;">
                        ${item.category.icon} ${escapeHtml(item.category.name)}: 100% Excedido (${item.percentage_total}%)
                      </span>
                    `).join('')}
                    ${budgetOverview.categories_in_critical.map(item => `
                      <span class="badge" style="background: rgba(249, 115, 22, 0.2); color: #F97316; padding: 4px 8px; font-size: 0.75rem;">
                        ${item.category.icon} ${escapeHtml(item.category.name)}: ${item.percentage_total}% (Crítico)
                      </span>
                    `).join('')}
                    ${budgetOverview.categories_in_warning.map(item => `
                      <span class="badge" style="background: rgba(245, 158, 11, 0.2); color: #F59E0B; padding: 4px 8px; font-size: 0.75rem;">
                        ${item.category.icon} ${escapeHtml(item.category.name)}: ${item.percentage_total}% (Alerta)
                      </span>
                    `).join('')}
                  </div>
                </div>
              ` : ''}
            ` : `
              <div style="text-align: center; padding: var(--space-4); color: var(--text-muted); font-size: 0.85rem;">
                No hay techos presupuestales activos para este mes. <a href="#/finances" style="color: var(--color-primary); text-decoration: underline;">Configurar presupuestos</a>.
              </div>
            `}
          </div>

          <!-- Métricas de Operaciones Contables del Período -->
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--space-4);">
            <!-- Ingresos Liquidados -->
            <div class="card" style="padding: var(--space-4); border-left: 3px solid var(--color-income);">
              <div style="font-size: 0.8rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
                Total Ingresos Liquidados
              </div>
              <div class="money" style="font-size: 1.4rem; font-weight: 700; color: var(--color-income); margin-top: var(--space-2);">
                ${formatPEN(txSummary.total_cleared_income_cents)}
              </div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
                Efectivamente ingresados a cuentas
              </div>
            </div>

            <!-- Gastos Liquidados -->
            <div class="card" style="padding: var(--space-4); border-left: 3px solid var(--color-expense);">
              <div style="font-size: 0.8rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
                Total Gastos Liquidados
              </div>
              <div class="money" style="font-size: 1.4rem; font-weight: 700; color: var(--color-expense); margin-top: var(--space-2);">
                ${formatPEN(txSummary.total_cleared_expense_cents)}
              </div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
                Efectivamente desembolsados
              </div>
            </div>

            <!-- Movimientos Proyectados Pendientes -->
            <div class="card" style="padding: var(--space-4); border-left: 3px solid var(--color-projected);">
              <div style="font-size: 0.8rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
                Movimientos Proyectados
              </div>
              <div class="money" style="font-size: 1.4rem; font-weight: 700; color: var(--color-projected); margin-top: var(--space-2);">
                ${txSummary.pending_projected_count}
              </div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
                Impacto neto: ${formatPEN(txSummary.pending_projected_cents)}
              </div>
            </div>
          </div>

          <!-- Resumen de Deudas y Metas de Ahorro (Fases 1.4 y 1.5) -->
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: var(--space-5);">
            <!-- Tarjeta Resumen de Deudas y Préstamos -->
            <div class="card" style="border-left: 4px solid ${debtSummary.overdue_installments_count > 0 ? 'var(--color-expense)' : 'var(--color-primary)'};">
              <div class="card-header">
                <span class="card-title">🤝 Deudas y Préstamos</span>
                <a href="#/finances?tab=debts" class="btn btn-secondary btn-sm" style="font-size: 0.75rem;">Gestionar →</a>
              </div>
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); margin-bottom: var(--space-3);">
                <div style="padding: var(--space-3); background: var(--bg-surface-elevated); border-radius: var(--radius-md);">
                  <div style="font-size: 0.72rem; text-transform: uppercase; color: var(--text-muted);">Por Pagar</div>
                  <div class="money" style="font-size: 1.15rem; font-weight: 700; color: var(--color-expense); margin-top: 2px;">
                    ${formatPEN(debtSummary.total_payable_remaining_cents)}
                  </div>
                </div>
                <div style="padding: var(--space-3); background: var(--bg-surface-elevated); border-radius: var(--radius-md);">
                  <div style="font-size: 0.72rem; text-transform: uppercase; color: var(--text-muted);">Por Cobrar</div>
                  <div class="money" style="font-size: 1.15rem; font-weight: 700; color: var(--color-income); margin-top: 2px;">
                    ${formatPEN(debtSummary.total_receivable_remaining_cents)}
                  </div>
                </div>
              </div>
              <div style="font-size: 0.8rem; color: var(--text-secondary);">
                ${debtSummary.overdue_installments_count > 0
                  ? `<span class="badge badge-expense">🚨 ${debtSummary.overdue_installments_count} cuota(s) vencida(s)</span>`
                  : (debtSummary.upcoming_installments.length > 0
                    ? `Próximo vencimiento: <strong>${debtSummary.upcoming_installments[0].due_date}</strong> (${escapeHtml(debtSummary.upcoming_installments[0].debt_title)} — <span class="money">${formatPEN(debtSummary.upcoming_installments[0].remaining_amount_cents)}</span>)`
                    : 'Sin compromisos pendientes activos.')}
              </div>
            </div>

            <!-- Tarjeta Resumen de Metas de Ahorro -->
            <div class="card" style="border-left: 4px solid var(--color-income);">
              <div class="card-header">
                <span class="card-title">🎯 Metas de Ahorro</span>
                <a href="#/finances?tab=goals" class="btn btn-secondary btn-sm" style="font-size: 0.75rem;">Ver Metas →</a>
              </div>
              <div style="display: flex; justify-content: space-between; align-items: baseline; margin-bottom: var(--space-2);">
                <div class="money" style="font-size: 1.3rem; font-weight: 700; color: var(--color-income);">
                  ${formatPEN(goalSummary.total_saved_cents)}
                </div>
                <div style="font-size: 0.8rem; color: var(--text-muted);">
                  de <span class="money">${formatPEN(goalSummary.total_target_cents)}</span> (${goalSummary.overall_percentage}%)
                </div>
              </div>
              <div style="width: 100%; height: 10px; background: var(--bg-surface-elevated); border-radius: var(--radius-full); overflow: hidden; margin-bottom: var(--space-3);">
                <div style="width: ${goalSummary.overall_percentage}%; height: 100%; background: var(--color-income); transition: width 0.3s ease;"></div>
              </div>
              <div style="font-size: 0.8rem; color: var(--text-secondary);">
                ${goalSummary.total_goals_count > 0
                  ? `${goalSummary.active_count} meta(s) activa(s) • ${goalSummary.completed_count} lograda(s)`
                  : 'Define tu fondo de emergencia o meta anual en Finanzas → Metas.'}
              </div>
            </div>
          </div>

          <!-- Bloque de Dos Columnas: Cuentas y Movimientos Recientes -->
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: var(--space-5);">
            
            <!-- Columna 1: Saldos Reales y Proyectados por Cuenta -->
            <div class="card">
              <div class="card-header">
                <span class="card-title">Cuentas y Saldos</span>
                <a href="#/finances?tab=accounts" class="btn btn-secondary btn-sm" style="font-size: 0.75rem;">Gestionar →</a>
              </div>

              ${hasAccounts ? `
                <div style="display: flex; flex-direction: column; gap: var(--space-3); margin-top: var(--space-2);">
                  ${accounts.map(acc => `
                    <div style="display: flex; align-items: center; justify-content: space-between; padding: var(--space-3); background: var(--bg-surface-elevated); border-radius: var(--radius-md); border-left: 3px solid ${acc.color || '#3B82F6'};">
                      <div style="display: flex; align-items: center; gap: var(--space-2);">
                        <span style="font-size: 1.2rem;">${acc.icon || '💰'}</span>
                        <div>
                          <div style="font-size: 0.9rem; font-weight: 600; color: var(--text-primary);">${escapeHtml(acc.name)}</div>
                          <div style="font-size: 0.75rem; color: var(--text-muted);">
                            Proy: <span class="money">${formatPEN(acc.projected_balance_cents)}</span>
                          </div>
                        </div>
                      </div>
                      <div style="text-align: right;">
                        <span class="money" style="font-size: 0.95rem; font-weight: 700; color: ${acc.current_balance_cents >= 0 ? 'var(--color-income)' : 'var(--color-expense)'};">
                          ${formatPEN(acc.current_balance_cents)}
                        </span>
                        <div style="font-size: 0.7rem; color: var(--text-muted);">Real actual</div>
                      </div>
                    </div>
                  `).join('')}
                </div>
              ` : `
                <div style="text-align: center; padding: var(--space-6) var(--space-4);">
                  <p style="color: var(--text-secondary); margin-bottom: var(--space-4); font-size: 0.9rem;">
                    Aún no has registrado ninguna cuenta.
                  </p>
                  <a href="#/finances" class="btn btn-primary btn-sm">
                    <span>Crear Primera Cuenta</span>
                  </a>
                </div>
              `}
            </div>

            <!-- Columna 2: Movimientos Recientes -->
            <div class="card">
              <div class="card-header">
                <span class="card-title">Movimientos Recientes</span>
                <a href="#/finances" class="btn btn-secondary btn-sm" style="font-size: 0.75rem;">Ver todos →</a>
              </div>

              ${recentTxs.length > 0 ? `
                <div style="display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2);">
                  ${recentTxs.map(tx => {
                    const cat = tx.category_id ? categoriesMap.get(tx.category_id) : null;
                    const isCleared = tx.status === TRANSACTION_STATUS.CLEARED;
                    const isIncome = tx.type === TRANSACTION_TYPES.INCOME;
                    const isTransfer = tx.type === TRANSACTION_TYPES.TRANSFER;

                    return `
                      <div style="display: flex; align-items: center; justify-content: space-between; padding: var(--space-2) var(--space-3); background: var(--bg-surface-elevated); border-radius: var(--radius-sm);">
                        <div style="display: flex; align-items: center; gap: var(--space-2);">
                          <span>${isTransfer ? '🔄' : (cat ? cat.icon : '💸')}</span>
                          <div>
                            <div style="font-size: 0.85rem; font-weight: 500; color: var(--text-primary);">
                              ${isTransfer ? 'Transferencia' : (cat ? escapeHtml(cat.name) : 'Movimiento')}
                            </div>
                            <div style="font-size: 0.7rem; color: var(--text-muted);">
                              ${formatDisplayDate(tx.operation_date)} • ${isCleared ? '<span style="color: var(--color-income);">Liquidado</span>' : '<span style="color: var(--color-projected);">Proyectado</span>'}
                            </div>
                          </div>
                        </div>

                        <div class="money" style="font-size: 0.9rem; font-weight: 700; color: ${isTransfer ? 'var(--color-primary)' : (isIncome ? 'var(--color-income)' : 'var(--color-expense)')};">
                          ${isIncome ? '+' : (isTransfer ? '⇄ ' : '-')}${formatPEN(tx.amount_cents)}
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              ` : `
                <div style="text-align: center; padding: var(--space-6) var(--space-4);">
                  <p style="color: var(--text-secondary); margin-bottom: var(--space-4); font-size: 0.9rem;">
                    No hay movimientos recientes registrados.
                  </p>
                  <a href="#/finances" class="btn btn-secondary btn-sm">
                    <span>Registrar Movimiento</span>
                  </a>
                </div>
              `}
            </div>

          </div>

        </div>
      `;
    } catch (err) {
      container.innerHTML = `
        <div class="card" style="border-left: 4px solid var(--color-expense);">
          <h3 style="color: var(--color-expense);">Error al cargar panel</h3>
          <p style="color: var(--text-secondary);">${err.message}</p>
        </div>
      `;
    }
  }

  function formatDisplayDate(dateStr) {
    if (!dateStr) return '';
    const parts = dateStr.split('T')[0].split('-');
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return dateStr;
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

  // Escuchar cambios para reactualizar el dashboard en vivo
  eventBus.on('accounts:changed', () => { if (document.body.contains(container)) loadDashboard(); });
  eventBus.on('transactions:changed', () => { if (document.body.contains(container)) loadDashboard(); });
  eventBus.on('budgets:changed', () => { if (document.body.contains(container)) loadDashboard(); });
  eventBus.on('categories:changed', () => { if (document.body.contains(container)) loadDashboard(); });
  eventBus.on('debts:changed', () => { if (document.body.contains(container)) loadDashboard(); });
  eventBus.on('goals:changed', () => { if (document.body.contains(container)) loadDashboard(); });
  eventBus.on('sync:state', () => { if (document.body.contains(container)) loadDashboard(); });

  loadDashboard();
  return container;
}
