/**
 * Mi Espacio 2027 - Vista de Gestión de Deudas, Préstamos y Cuotas (Subfase 1.4.3)
 * Interfaz interactiva dark-mode para administrar pasivos (por pagar), activos (por cobrar),
 * cronogramas de cuotas, pagos totales/parciales/anticipados y anulaciones atómicas.
 */

import { debtService } from '../services/debt.service.js';
import { accountService } from '../services/account.service.js';
import { categoryService } from '../services/category.service.js';
import { DEBT_TYPES, DEBT_SUBTYPES, DEBT_STATUS } from '../models/debt.model.js';
import { INSTALLMENT_STATUS } from '../models/installment.model.js';
import { CATEGORY_TYPES } from '../models/category.model.js';
import { toCents, formatPEN, centsToDecimalString } from '../../../core/money.js';
import { eventBus } from '../../../core/events.js';

const SUBTYPE_LABELS = {
  [DEBT_SUBTYPES.PERSONAL]: 'Personal / Familiar',
  [DEBT_SUBTYPES.BANK_LOAN]: 'Préstamo Bancario',
  [DEBT_SUBTYPES.CREDIT_CARD_FINANCING]: 'Financiamiento Tarjeta',
  [DEBT_SUBTYPES.COMMERCIAL]: 'Comercial / Tienda',
  [DEBT_SUBTYPES.OTHER]: 'Otro'
};

const STATUS_META = {
  [DEBT_STATUS.PENDING]: { label: 'Pendiente', badge: 'badge-projected', color: 'var(--color-projected)' },
  [DEBT_STATUS.PARTIALLY_PAID]: { label: 'Parcial', badge: 'badge-projected', color: '#38BDF8' },
  [DEBT_STATUS.PAID]: { label: 'Pagada', badge: 'badge-income', color: 'var(--color-income)' },
  [DEBT_STATUS.OVERDUE]: { label: 'Vencida', badge: 'badge-expense', color: 'var(--color-expense)' }
};

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getTodayIso() {
  return new Date().toISOString().split('T')[0];
}

function addMonthsIso(dateStr, months) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return dt.toISOString().split('T')[0];
}

export function renderDebtsSection() {
  const container = document.createElement('div');
  container.className = 'debts-section';

  let filterType = 'all'; // 'all', 'payable', 'receivable'
  let filterStatus = 'all'; // 'all', 'pending', 'partially_paid', 'overdue', 'paid'
  let expandedDebtId = null;
  let expandedDetail = null;

  // Estado de modales
  let isCreateModalOpen = false;
  let editingDebt = null;
  let paymentModalDebt = null;
  let paymentModalInstallmentId = null;
  let feedbackBanner = null; // { type: 'success'|'error', text: string }

  async function loadAndRender() {
    try {
      const today = getTodayIso();
      const [summary, allDebts, accounts, categories] = await Promise.all([
        debtService.getSummary(today),
        debtService.getDebts({ asOfDate: today }),
        accountService.getAccounts(false),
        categoryService.getCategories(false)
      ]);

      if (expandedDebtId) {
        expandedDetail = await debtService.getDebtDetail(expandedDebtId, today);
        if (!expandedDetail) expandedDebtId = null;
      } else {
        expandedDetail = null;
      }

      const filteredDebts = allDebts.filter(d => {
        if (filterType !== 'all' && d.type !== filterType) return false;
        if (filterStatus !== 'all' && d.computed_status !== filterStatus) return false;
        return true;
      });

      const expenseCategories = categories.filter(c => c.type === CATEGORY_TYPES.EXPENSE && c.is_active);
      const incomeCategories = categories.filter(c => c.type === CATEGORY_TYPES.INCOME && c.is_active);

      container.innerHTML = `
        <div style="display: flex; flex-direction: column; gap: var(--space-5);">

          <!-- Cabecera -->
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: var(--space-3);">
            <div>
              <h2 style="font-size: 1.25rem; font-weight: 600; color: var(--text-primary); margin: 0;">
                Deudas, Préstamos y Cuotas
              </h2>
              <p style="font-size: 0.85rem; color: var(--text-secondary); margin: 0;">
                Control atómico de capital, intereses, cronogramas y abonos conectados a tus cuentas reales.
              </p>
            </div>

            <button id="btn-new-debt" class="btn btn-primary btn-sm">
              <span>+ Nueva Deuda / Préstamo</span>
            </button>
          </div>

          ${feedbackBanner ? `
            <div class="card" style="padding: var(--space-3) var(--space-4); border-left: 4px solid ${feedbackBanner.type === 'error' ? 'var(--color-expense)' : 'var(--color-income)'}; display: flex; justify-content: space-between; align-items: center;">
              <span style="font-size: 0.9rem; color: var(--text-primary);">${escapeHtml(feedbackBanner.text)}</span>
              <button id="btn-close-banner" class="btn btn-secondary btn-sm" style="padding: 2px 8px;">✕</button>
            </div>
          ` : ''}

          <!-- KPIs Consolidados -->
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: var(--space-4);">
            <div class="card" style="padding: var(--space-4); border-left: 3px solid var(--color-expense);">
              <div style="font-size: 0.78rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
                Por Pagar (Pasivos)
              </div>
              <div class="money" style="font-size: 1.4rem; font-weight: 700; color: var(--color-expense); margin-top: var(--space-2);">
                ${formatPEN(summary.total_payable_remaining_cents)}
              </div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
                ${summary.active_payables_count} ${summary.active_payables_count === 1 ? 'compromiso activo' : 'compromisos activos'}
              </div>
            </div>

            <div class="card" style="padding: var(--space-4); border-left: 3px solid var(--color-income);">
              <div style="font-size: 0.78rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
                Por Cobrar (Activos)
              </div>
              <div class="money" style="font-size: 1.4rem; font-weight: 700; color: var(--color-income); margin-top: var(--space-2);">
                ${formatPEN(summary.total_receivable_remaining_cents)}
              </div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
                ${summary.active_receivables_count} ${summary.active_receivables_count === 1 ? 'préstamo otorgado' : 'préstamos otorgados'}
              </div>
            </div>

            <div class="card" style="padding: var(--space-4); border-left: 3px solid ${summary.net_debt_position_cents >= 0 ? 'var(--color-income)' : 'var(--color-expense)'};">
              <div style="font-size: 0.78rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
                Posición Neta Deudas
              </div>
              <div class="money" style="font-size: 1.4rem; font-weight: 700; color: ${summary.net_debt_position_cents >= 0 ? 'var(--color-income)' : 'var(--color-expense)'}; margin-top: var(--space-2);">
                ${formatPEN(summary.net_debt_position_cents)}
              </div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
                Por cobrar menos por pagar
              </div>
            </div>

            <div class="card" style="padding: var(--space-4); border-left: 3px solid ${summary.overdue_installments_count > 0 ? 'var(--color-expense)' : 'var(--color-primary)'};">
              <div style="font-size: 0.78rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
                Cuotas Vencidas
              </div>
              <div class="money" style="font-size: 1.4rem; font-weight: 700; color: ${summary.overdue_installments_count > 0 ? 'var(--color-expense)' : 'var(--text-primary)'}; margin-top: var(--space-2);">
                ${summary.overdue_installments_count}
              </div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
                ${summary.overdue_debts_count > 0 ? `${summary.overdue_debts_count} deuda(s) requieren atención` : 'Todo al día sin atrasos'}
              </div>
            </div>
          </div>

          <!-- Barra de Filtros -->
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: var(--space-3);">
            <div style="display: flex; gap: var(--space-2); flex-wrap: wrap;">
              <button class="btn ${filterType === 'all' ? 'btn-primary' : 'btn-secondary'} btn-sm" data-filter-type="all">Todas (${allDebts.length})</button>
              <button class="btn ${filterType === 'payable' ? 'btn-primary' : 'btn-secondary'} btn-sm" data-filter-type="payable">Por Pagar</button>
              <button class="btn ${filterType === 'receivable' ? 'btn-primary' : 'btn-secondary'} btn-sm" data-filter-type="receivable">Por Cobrar</button>
            </div>

            <select id="debt-status-filter" class="form-select" style="width: auto; padding: var(--space-2) var(--space-3); font-size: 0.85rem;">
              <option value="all" ${filterStatus === 'all' ? 'selected' : ''}>Estado: Todos</option>
              <option value="overdue" ${filterStatus === 'overdue' ? 'selected' : ''}>🚨 Vencidas</option>
              <option value="pending" ${filterStatus === 'pending' ? 'selected' : ''}>⏳ Pendientes</option>
              <option value="partially_paid" ${filterStatus === 'partially_paid' ? 'selected' : ''}>🔄 Parcialmente Pagadas</option>
              <option value="paid" ${filterStatus === 'paid' ? 'selected' : ''}>✅ Pagadas</option>
            </select>
          </div>

          <!-- Listado de Deudas -->
          ${filteredDebts.length === 0 ? `
            <div class="card" style="text-align: center; padding: var(--space-8);">
              <div style="font-size: 2.2rem; margin-bottom: var(--space-2);">🤝</div>
              <h3 style="margin: 0 0 var(--space-2) 0; color: var(--text-primary);">No hay deudas o préstamos en esta vista</h3>
              <p style="color: var(--text-secondary); font-size: 0.9rem; margin-bottom: var(--space-4);">
                Registra tus préstamos bancarios, compras en cuotas o dinero prestado a terceros para controlar cada cuota.
              </p>
              <button id="btn-empty-new-debt" class="btn btn-primary btn-sm">+ Registrar Primera Deuda</button>
            </div>
          ` : `
            <div style="display: flex; flex-direction: column; gap: var(--space-4);">
              ${filteredDebts.map(debt => renderDebtCard(debt, expandedDetail && expandedDetail.id === debt.id ? expandedDetail : null)).join('')}
            </div>
          `}

        </div>

        ${isCreateModalOpen ? renderCreateDebtModal(accounts, expenseCategories, incomeCategories) : ''}
        ${editingDebt ? renderEditDebtModal(editingDebt) : ''}
        ${paymentModalDebt ? renderPaymentModal(paymentModalDebt, paymentModalInstallmentId, accounts, expenseCategories, incomeCategories) : ''}
      `;

      bindEvents(allDebts, accounts, expenseCategories, incomeCategories);
    } catch (err) {
      console.error('[DebtsView] Error al cargar deudas:', err);
      container.innerHTML = `
        <div class="card" style="border-left: 4px solid var(--color-expense);">
          <p style="color: var(--color-expense); margin: 0;">Error al cargar el módulo de deudas: ${escapeHtml(err.message)}</p>
        </div>
      `;
    }
  }

  function renderDebtCard(debt, detail) {
    const isPayable = debt.type === DEBT_TYPES.PAYABLE;
    const statusInfo = STATUS_META[debt.computed_status] || STATUS_META.pending;
    const progressPct = debt.total_amount_cents > 0
      ? Math.min(100, Math.round((debt.paid_amount_cents / debt.total_amount_cents) * 100))
      : 0;
    const isExpanded = Boolean(detail);

    return `
      <div class="card" style="border-left: 4px solid ${statusInfo.color};">
        <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: var(--space-3);">
          <div>
            <div style="display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap;">
              <span class="badge ${isPayable ? 'badge-expense' : 'badge-income'}">
                ${isPayable ? 'Por Pagar' : 'Por Cobrar'}
              </span>
              <span class="badge ${statusInfo.badge}">${statusInfo.label}</span>
              <span style="font-size: 0.75rem; color: var(--text-muted);">
                ${SUBTYPE_LABELS[debt.subtype] || 'Otro'}
              </span>
            </div>
            <h3 style="margin: var(--space-2) 0 4px 0; font-size: 1.1rem; color: var(--text-primary);">
              ${escapeHtml(debt.title)}
            </h3>
            <div style="font-size: 0.82rem; color: var(--text-secondary);">
              ${isPayable ? 'Acreedor' : 'Deudor'}: <strong>${escapeHtml(debt.counterparty_name)}</strong>
              • Inicio: ${debt.start_date} • Vencimiento: <strong>${debt.due_date}</strong>
              • Cuotas: ${debt.installments_paid_count}/${debt.installments_total_count}
            </div>
          </div>

          <div style="text-align: right;">
            <div style="font-size: 0.72rem; text-transform: uppercase; color: var(--text-muted);">Saldo Pendiente</div>
            <div class="money" style="font-size: 1.35rem; font-weight: 700; color: ${debt.remaining_amount_cents === 0 ? 'var(--color-income)' : (isPayable ? 'var(--color-expense)' : 'var(--color-income)')};">
              ${formatPEN(debt.remaining_amount_cents)}
            </div>
            <div style="font-size: 0.75rem; color: var(--text-muted);">
              de <span class="money">${formatPEN(debt.total_amount_cents)}</span> total
            </div>
          </div>
        </div>

        <!-- Desglose Capital / Interés -->
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: var(--space-3); margin-top: var(--space-4); padding: var(--space-3); background: var(--bg-surface-elevated); border-radius: var(--radius-md); font-size: 0.8rem;">
          <div>
            <span style="color: var(--text-muted);">Capital:</span>
            <div class="money" style="font-weight: 600; color: var(--text-primary);">${formatPEN(debt.paid_principal_amount_cents || 0)} / ${formatPEN(debt.original_amount_cents)}</div>
          </div>
          <div>
            <span style="color: var(--text-muted);">Intereses:</span>
            <div class="money" style="font-weight: 600; color: var(--text-primary);">${formatPEN(debt.paid_interest_amount_cents || 0)} / ${formatPEN(debt.interest_amount_cents || 0)}</div>
          </div>
          <div>
            <span style="color: var(--text-muted);">Total Pagado:</span>
            <div class="money" style="font-weight: 600; color: var(--color-income);">${formatPEN(debt.paid_amount_cents || 0)} (${progressPct}%)</div>
          </div>
          <div>
            <span style="color: var(--text-muted);">Próximo Vencimiento:</span>
            <div style="font-weight: 600; color: var(--text-primary);">
              ${debt.next_installment ? `${debt.next_installment.due_date} (${formatPEN(debt.next_installment.remaining_amount_cents)})` : 'Completado'}
            </div>
          </div>
        </div>

        <!-- Barra de progreso -->
        <div style="width: 100%; height: 8px; background: var(--bg-surface-elevated); border-radius: var(--radius-full); overflow: hidden; margin-top: var(--space-3);">
          <div style="width: ${progressPct}%; height: 100%; background: ${progressPct === 100 ? 'var(--color-income)' : 'var(--color-primary)'}; transition: width 0.3s ease;"></div>
        </div>

        <!-- Acciones -->
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-4);">
          <button class="btn btn-secondary btn-sm btn-toggle-detail" data-debt-id="${debt.id}">
            ${isExpanded ? '▲ Ocultar Cronograma e Historial' : '▼ Ver Cronograma e Historial'}
          </button>

          <div style="display: flex; gap: var(--space-2); flex-wrap: wrap;">
            ${debt.remaining_amount_cents > 0 ? `
              <button class="btn btn-primary btn-sm btn-open-payment" data-debt-id="${debt.id}">
                💵 ${isPayable ? 'Registrar Pago' : 'Registrar Cobro'}
              </button>
            ` : ''}
            <button class="btn btn-secondary btn-sm btn-edit-debt" data-debt-id="${debt.id}">
              ✏️ Editar
            </button>
            ${(debt.paid_amount_cents || 0) === 0 ? `
              <button class="btn btn-secondary btn-sm btn-delete-debt" data-debt-id="${debt.id}" style="color: var(--color-expense);">
                🗑️ Eliminar
              </button>
            ` : ''}
          </div>
        </div>

        ${isExpanded ? renderExpandedDetail(detail) : ''}
      </div>
    `;
  }

  function renderExpandedDetail(detail) {
    const isPayable = detail.type === DEBT_TYPES.PAYABLE;

    return `
      <div style="margin-top: var(--space-5); padding-top: var(--space-4); border-top: 1px solid var(--border-subtle); display: flex; flex-direction: column; gap: var(--space-5);">
        
        <!-- Tabla de Cuotas -->
        <div>
          <h4 style="margin: 0 0 var(--space-3) 0; font-size: 0.95rem; color: var(--text-primary);">
            📅 Cronograma de Cuotas (${detail.installments.length})
          </h4>
          <div style="overflow-x: auto;">
            <table style="width: 100%; border-collapse: collapse; font-size: 0.82rem;">
              <thead>
                <tr style="text-align: left; color: var(--text-muted); border-bottom: 1px solid var(--border-subtle);">
                  <th style="padding: 8px 6px;">#</th>
                  <th style="padding: 8px 6px;">Vencimiento</th>
                  <th style="padding: 8px 6px;">Capital</th>
                  <th style="padding: 8px 6px;">Interés</th>
                  <th style="padding: 8px 6px;">Total Cuota</th>
                  <th style="padding: 8px 6px;">Pagado</th>
                  <th style="padding: 8px 6px;">Pendiente</th>
                  <th style="padding: 8px 6px;">Estado</th>
                  <th style="padding: 8px 6px; text-align: right;">Acción</th>
                </tr>
              </thead>
              <tbody>
                ${detail.installments.map(inst => {
                  const st = STATUS_META[inst.computed_status] || STATUS_META.pending;
                  return `
                    <tr style="border-bottom: 1px solid var(--border-subtle);">
                      <td style="padding: 8px 6px; font-weight: 600;">${inst.installment_number}</td>
                      <td style="padding: 8px 6px;">${inst.due_date}</td>
                      <td class="money" style="padding: 8px 6px;">${formatPEN(inst.principal_amount_cents)}</td>
                      <td class="money" style="padding: 8px 6px;">${formatPEN(inst.interest_amount_cents || 0)}</td>
                      <td class="money" style="padding: 8px 6px; font-weight: 600;">${formatPEN(inst.total_installment_cents)}</td>
                      <td class="money" style="padding: 8px 6px; color: var(--color-income);">${formatPEN(inst.paid_amount_cents || 0)}</td>
                      <td class="money" style="padding: 8px 6px; font-weight: 600;">${formatPEN(inst.remaining_amount_cents)}</td>
                      <td style="padding: 8px 6px;"><span class="badge ${st.badge}">${st.label}</span></td>
                      <td style="padding: 8px 6px; text-align: right;">
                        ${inst.remaining_amount_cents > 0 ? `
                          <button class="btn btn-primary btn-sm btn-pay-installment" data-debt-id="${detail.id}" data-inst-id="${inst.id}" style="padding: 3px 10px; font-size: 0.75rem;">
                            ${isPayable ? 'Pagar' : 'Cobrar'}
                          </button>
                        ` : `<span style="color: var(--color-income); font-size: 0.75rem;">✓ ${inst.payment_date || 'Pagada'}</span>`}
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <!-- Historial de Pagos / Cobros -->
        <div>
          <h4 style="margin: 0 0 var(--space-3) 0; font-size: 0.95rem; color: var(--text-primary);">
            🧾 Historial de ${isPayable ? 'Pagos' : 'Cobros'} (${detail.payment_history.length})
          </h4>
          ${detail.payment_history.length === 0 ? `
            <p style="font-size: 0.85rem; color: var(--text-muted); margin: 0;">Aún no se han registrado abonos para este compromiso.</p>
          ` : `
            <div style="display: flex; flex-direction: column; gap: var(--space-2);">
              ${detail.payment_history.map(pg => `
                <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: var(--space-2); padding: var(--space-3); background: var(--bg-surface-elevated); border-radius: var(--radius-md); font-size: 0.82rem;">
                  <div>
                    <div style="font-weight: 600; color: var(--text-primary);">${escapeHtml(pg.description || 'Abono registrado')}</div>
                    <div style="color: var(--text-muted); font-size: 0.75rem;">
                      Fecha: ${pg.operation_date} • Capital: <span class="money">${formatPEN(pg.principal_cents)}</span> • Interés: <span class="money">${formatPEN(pg.interest_cents)}</span>
                    </div>
                  </div>
                  <div style="display: flex; align-items: center; gap: var(--space-3);">
                    <span class="money" style="font-weight: 700; color: var(--color-income);">${formatPEN(pg.total_cents)}</span>
                    <button class="btn btn-secondary btn-sm btn-void-payment" data-debt-id="${detail.id}" data-group-id="${pg.payment_group_id}" style="color: var(--color-expense); padding: 3px 10px; font-size: 0.75rem;">
                      ↩ Anular
                    </button>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>
    `;
  }

  function renderCreateDebtModal(accounts, expenseCategories, incomeCategories) {
    const today = getTodayIso();
    const defaultDue = addMonthsIso(today, 3);

    return `
      <div class="modal-backdrop" id="modal-create-debt" style="position: fixed; inset: 0; background: rgba(0,0,0,0.72); display: flex; align-items: center; justify-content: center; z-index: 1000; padding: var(--space-4);">
        <div class="card" style="width: 100%; max-width: 560px; max-height: 90vh; overflow-y: auto;">
          <div class="card-header">
            <span class="card-title">Nueva Deuda o Préstamo</span>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-close-create-modal">✕</button>
          </div>

          <form id="form-create-debt">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3);">
              <div class="form-group">
                <label class="form-label" for="debt-type">Tipo de Compromiso</label>
                <select id="debt-type" class="form-select" required>
                  <option value="payable">Deuda Por Pagar (Pasivo)</option>
                  <option value="receivable">Préstamo Por Cobrar (Activo)</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="debt-subtype">Categoría / Subtipo</label>
                <select id="debt-subtype" class="form-select">
                  <option value="bank_loan">Préstamo Bancario</option>
                  <option value="personal">Personal / Familiar</option>
                  <option value="credit_card_financing">Financiamiento Tarjeta</option>
                  <option value="commercial">Comercial / Tienda</option>
                  <option value="other">Otro</option>
                </select>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label" for="debt-title">Título / Descripción Corta</label>
              <input type="text" id="debt-title" class="form-input" placeholder="Ej: Préstamo BCP 12 cuotas" required maxlength="120">
            </div>

            <div class="form-group">
              <label class="form-label" for="debt-counterparty">Acreedor / Deudor</label>
              <input type="text" id="debt-counterparty" class="form-input" placeholder="Ej: Banco BCP o Carlos Pérez" required maxlength="100">
            </div>

            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3);">
              <div class="form-group">
                <label class="form-label" for="debt-principal">Capital Original (S/)</label>
                <input type="text" id="debt-principal" class="form-input" placeholder="1000.00" required>
              </div>
              <div class="form-group">
                <label class="form-label" for="debt-interest">Interés Total Pactado (S/)</label>
                <input type="text" id="debt-interest" class="form-input" value="0.00">
              </div>
            </div>

            <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: var(--space-3);">
              <div class="form-group">
                <label class="form-label" for="debt-start-date">Fecha Inicio</label>
                <input type="date" id="debt-start-date" class="form-input" value="${today}" required>
              </div>
              <div class="form-group">
                <label class="form-label" for="debt-due-date">Vencimiento Final</label>
                <input type="date" id="debt-due-date" class="form-input" value="${defaultDue}" required>
              </div>
              <div class="form-group">
                <label class="form-label" for="debt-installments">N° Cuotas</label>
                <input type="number" id="debt-installments" class="form-input" min="1" max="120" value="3" required>
              </div>
            </div>

            <!-- Desembolso opcional -->
            <div style="padding: var(--space-3); background: var(--bg-surface-elevated); border-radius: var(--radius-md); margin-bottom: var(--space-4);">
              <label style="display: flex; align-items: center; gap: var(--space-2); cursor: pointer; font-size: 0.85rem; color: var(--text-primary);">
                <input type="checkbox" id="debt-register-disbursement">
                <span>Registrar desembolso inicial en una cuenta ahora (no afecta presupuesto)</span>
              </label>

              <div id="disbursement-fields" style="display: none; margin-top: var(--space-3); grid-template-columns: 1fr 1fr; gap: var(--space-3);">
                <div class="form-group" style="margin-bottom: 0;">
                  <label class="form-label" for="debt-disb-account">Cuenta</label>
                  <select id="debt-disb-account" class="form-select">
                    ${accounts.map(a => `<option value="${a.id}">${escapeHtml(a.name)} (${formatPEN(a.current_balance_cents)})</option>`).join('')}
                  </select>
                </div>
                <div class="form-group" style="margin-bottom: 0;">
                  <label class="form-label" for="debt-disb-category">Categoría</label>
                  <select id="debt-disb-category" class="form-select">
                    ${incomeCategories.map(c => `<option value="${c.id}">${c.icon || '💰'} ${escapeHtml(c.name)}</option>`).join('')}
                  </select>
                </div>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label" for="debt-notes">Notas (opcional)</label>
              <input type="text" id="debt-notes" class="form-input" placeholder="Observaciones adicionales..." maxlength="255">
            </div>

            <div id="create-debt-error" style="color: var(--color-expense); font-size: 0.85rem; margin-bottom: var(--space-3); display: none;"></div>

            <div style="display: flex; justify-content: flex-end; gap: var(--space-2);">
              <button type="button" class="btn btn-secondary" id="btn-cancel-create-debt">Cancelar</button>
              <button type="submit" class="btn btn-primary">Guardar Compromiso</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  function renderEditDebtModal(debt) {
    return `
      <div class="modal-backdrop" id="modal-edit-debt" style="position: fixed; inset: 0; background: rgba(0,0,0,0.72); display: flex; align-items: center; justify-content: center; z-index: 1000; padding: var(--space-4);">
        <div class="card" style="width: 100%; max-width: 500px; max-height: 90vh; overflow-y: auto;">
          <div class="card-header">
            <span class="card-title">Editar Compromiso</span>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-close-edit-debt">✕</button>
          </div>

          <form id="form-edit-debt">
            <div class="form-group">
              <label class="form-label" for="edit-debt-title">Título / Descripción Corta</label>
              <input type="text" id="edit-debt-title" class="form-input" value="${escapeHtml(debt.title)}" required maxlength="120">
            </div>

            <div class="form-group">
              <label class="form-label" for="edit-debt-counterparty">Acreedor / Deudor</label>
              <input type="text" id="edit-debt-counterparty" class="form-input" value="${escapeHtml(debt.counterparty_name)}" required maxlength="100">
            </div>

            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3);">
              <div class="form-group">
                <label class="form-label" for="edit-debt-subtype">Subtipo</label>
                <select id="edit-debt-subtype" class="form-select">
                  <option value="bank_loan" ${debt.subtype === 'bank_loan' ? 'selected' : ''}>Préstamo Bancario</option>
                  <option value="personal" ${debt.subtype === 'personal' ? 'selected' : ''}>Personal / Familiar</option>
                  <option value="credit_card_financing" ${debt.subtype === 'credit_card_financing' ? 'selected' : ''}>Financiamiento Tarjeta</option>
                  <option value="commercial" ${debt.subtype === 'commercial' ? 'selected' : ''}>Comercial / Tienda</option>
                  <option value="other" ${debt.subtype === 'other' ? 'selected' : ''}>Otro</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="edit-debt-due-date">Vencimiento Final</label>
                <input type="date" id="edit-debt-due-date" class="form-input" value="${debt.due_date}" required>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label" for="edit-debt-notes">Notas</label>
              <input type="text" id="edit-debt-notes" class="form-input" value="${escapeHtml(debt.notes || '')}" maxlength="255">
            </div>

            <div id="edit-debt-error" style="color: var(--color-expense); font-size: 0.85rem; margin-bottom: var(--space-3); display: none;"></div>

            <div style="display: flex; justify-content: flex-end; gap: var(--space-2);">
              <button type="button" class="btn btn-secondary" id="btn-cancel-edit-debt">Cancelar</button>
              <button type="submit" class="btn btn-primary">Guardar Cambios</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  function renderPaymentModal(debt, selectedInstId, accounts, expenseCategories, incomeCategories) {
    const isPayable = debt.type === DEBT_TYPES.PAYABLE;
    const unpaidInstallments = (debt.installments || []).filter(i => i.remaining_amount_cents > 0);
    const chosenInst = selectedInstId
      ? unpaidInstallments.find(i => i.id === selectedInstId) || unpaidInstallments[0]
      : unpaidInstallments[0];
    const defaultAmount = chosenInst ? centsToDecimalString(chosenInst.remaining_amount_cents) : centsToDecimalString(debt.remaining_amount_cents);
    const validCategories = isPayable ? expenseCategories : incomeCategories;

    return `
      <div class="modal-backdrop" id="modal-debt-payment" style="position: fixed; inset: 0; background: rgba(0,0,0,0.72); display: flex; align-items: center; justify-content: center; z-index: 1000; padding: var(--space-4);">
        <div class="card" style="width: 100%; max-width: 500px; max-height: 90vh; overflow-y: auto;">
          <div class="card-header">
            <span class="card-title">${isPayable ? 'Registrar Pago de Deuda' : 'Registrar Cobro de Préstamo'}</span>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-close-payment-modal">✕</button>
          </div>

          <div style="padding: var(--space-3); background: var(--bg-surface-elevated); border-radius: var(--radius-md); margin-bottom: var(--space-4); font-size: 0.85rem;">
            <div style="font-weight: 600; color: var(--text-primary);">${escapeHtml(debt.title)}</div>
            <div style="color: var(--text-secondary); margin-top: 2px;">
              Saldo total pendiente: <strong class="money">${formatPEN(debt.remaining_amount_cents)}</strong>
              (Capital: ${formatPEN(debt.remaining_principal_amount_cents ?? 0)} + Interés: ${formatPEN(debt.remaining_interest_amount_cents ?? 0)})
            </div>
          </div>

          ${accounts.length === 0 || validCategories.length === 0 ? `
            <p style="color: var(--color-expense); font-size: 0.9rem;">
              Necesitas al menos una cuenta activa y una categoría activa de tipo ${isPayable ? 'Gasto' : 'Ingreso'} para registrar esta operación.
            </p>
            <div style="display: flex; justify-content: flex-end;">
              <button type="button" class="btn btn-secondary" id="btn-cancel-payment">Cerrar</button>
            </div>
          ` : `
            <form id="form-debt-payment">
              <div class="form-group">
                <label class="form-label" for="pay-installment">Cuota Prioritaria</label>
                <select id="pay-installment" class="form-select">
                  ${unpaidInstallments.map(i => `
                    <option value="${i.id}" ${chosenInst && chosenInst.id === i.id ? 'selected' : ''}>
                      Cuota #${i.installment_number} — Vence ${i.due_date} (Pendiente: ${formatPEN(i.remaining_amount_cents)})
                    </option>
                  `).join('')}
                </select>
              </div>

              <div class="form-group">
                <label class="form-label" for="pay-amount">Importe a ${isPayable ? 'Pagar' : 'Cobrar'} (S/)</label>
                <div style="display: flex; gap: var(--space-2);">
                  <input type="text" id="pay-amount" class="form-input" value="${defaultAmount}" required style="flex: 1;">
                  <button type="button" id="btn-pay-full-debt" class="btn btn-secondary btn-sm" title="Liquidar saldo total de la deuda">
                    Liquidar Todo
                  </button>
                </div>
                <span style="font-size: 0.75rem; color: var(--text-muted);">
                  Puedes ingresar un abono parcial o un monto mayor (pago anticipado en cascada).
                </span>
              </div>

              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3);">
                <div class="form-group">
                  <label class="form-label" for="pay-account">Cuenta</label>
                  <select id="pay-account" class="form-select" required>
                    ${accounts.map(a => `<option value="${a.id}">${escapeHtml(a.name)} (${formatPEN(a.current_balance_cents)})</option>`).join('')}
                  </select>
                </div>
                <div class="form-group">
                  <label class="form-label" for="pay-category">Categoría (${isPayable ? 'Gasto' : 'Ingreso'})</label>
                  <select id="pay-category" class="form-select" required>
                    ${validCategories.map(c => `<option value="${c.id}">${c.icon || '💸'} ${escapeHtml(c.name)}</option>`).join('')}
                  </select>
                </div>
              </div>

              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3);">
                <div class="form-group">
                  <label class="form-label" for="pay-date">Fecha de Operación</label>
                  <input type="date" id="pay-date" class="form-input" value="${getTodayIso()}" required>
                </div>
                <div class="form-group">
                  <label class="form-label" for="pay-desc">Nota (opcional)</label>
                  <input type="text" id="pay-desc" class="form-input" placeholder="Ej: Transferencia cuota">
                </div>
              </div>

              <div id="payment-error" style="color: var(--color-expense); font-size: 0.85rem; margin-bottom: var(--space-3); display: none;"></div>

              <div style="display: flex; justify-content: flex-end; gap: var(--space-2);">
                <button type="button" class="btn btn-secondary" id="btn-cancel-payment">Cancelar</button>
                <button type="submit" class="btn btn-primary">Confirmar ${isPayable ? 'Pago' : 'Cobro'}</button>
              </div>
            </form>
          `}
        </div>
      </div>
    `;
  }

  function bindEvents(allDebts, accounts, expenseCategories, incomeCategories) {
    container.querySelector('#btn-close-banner')?.addEventListener('click', () => {
      feedbackBanner = null;
      loadAndRender();
    });

    const openCreate = () => {
      isCreateModalOpen = true;
      loadAndRender();
    };
    container.querySelector('#btn-new-debt')?.addEventListener('click', openCreate);
    container.querySelector('#btn-empty-new-debt')?.addEventListener('click', openCreate);

    container.querySelectorAll('[data-filter-type]').forEach(btn => {
      btn.addEventListener('click', () => {
        filterType = btn.dataset.filterType;
        loadAndRender();
      });
    });

    container.querySelector('#debt-status-filter')?.addEventListener('change', (e) => {
      filterStatus = e.target.value;
      loadAndRender();
    });

    container.querySelectorAll('.btn-toggle-detail').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.debtId;
        expandedDebtId = expandedDebtId === id ? null : id;
        loadAndRender();
      });
    });

    container.querySelectorAll('.btn-open-payment').forEach(btn => {
      btn.addEventListener('click', () => {
        const debt = allDebts.find(d => d.id === btn.dataset.debtId);
        if (debt) {
          paymentModalDebt = debt;
          paymentModalInstallmentId = null;
          loadAndRender();
        }
      });
    });

    container.querySelectorAll('.btn-pay-installment').forEach(btn => {
      btn.addEventListener('click', () => {
        const debt = allDebts.find(d => d.id === btn.dataset.debtId);
        if (debt) {
          paymentModalDebt = debt;
          paymentModalInstallmentId = btn.dataset.instId;
          loadAndRender();
        }
      });
    });

    container.querySelectorAll('.btn-edit-debt').forEach(btn => {
      btn.addEventListener('click', () => {
        const debt = allDebts.find(d => d.id === btn.dataset.debtId);
        if (debt) {
          editingDebt = debt;
          loadAndRender();
        }
      });
    });

    container.querySelectorAll('.btn-delete-debt').forEach(btn => {
      btn.addEventListener('click', async () => {
        const debtId = btn.dataset.debtId;
        if (!window.confirm('¿Deseas eliminar lógicamente esta deuda y su cronograma?')) return;
        try {
          await debtService.deleteDebt(debtId);
          if (expandedDebtId === debtId) expandedDebtId = null;
          feedbackBanner = { type: 'success', text: 'Deuda eliminada correctamente.' };
          loadAndRender();
        } catch (err) {
          feedbackBanner = { type: 'error', text: err.message };
          loadAndRender();
        }
      });
    });

    container.querySelectorAll('.btn-void-payment').forEach(btn => {
      btn.addEventListener('click', async () => {
        const debtId = btn.dataset.debtId;
        const groupId = btn.dataset.groupId;
        if (!window.confirm('¿Anular este abono? Se revertirá exactamente el saldo de la cuenta, cuotas y deuda.')) return;
        try {
          await debtService.voidPayment(debtId, groupId);
          feedbackBanner = { type: 'success', text: 'Abono anulado y saldos revertidos atómicamente.' };
          loadAndRender();
        } catch (err) {
          feedbackBanner = { type: 'error', text: err.message };
          loadAndRender();
        }
      });
    });

    // Eventos Modal Crear Deuda
    if (isCreateModalOpen) {
      const closeCreate = () => {
        isCreateModalOpen = false;
        loadAndRender();
      };
      container.querySelector('#btn-close-create-modal')?.addEventListener('click', closeCreate);
      container.querySelector('#btn-cancel-create-debt')?.addEventListener('click', closeCreate);

      const disbCheckbox = container.querySelector('#debt-register-disbursement');
      const disbFields = container.querySelector('#disbursement-fields');
      const debtTypeSelect = container.querySelector('#debt-type');
      const disbCatSelect = container.querySelector('#debt-disb-category');

      const syncDisbCategories = () => {
        if (!disbCatSelect || !debtTypeSelect) return;
        const list = debtTypeSelect.value === DEBT_TYPES.PAYABLE ? incomeCategories : expenseCategories;
        disbCatSelect.innerHTML = list.map(c => `<option value="${c.id}">${c.icon || '💰'} ${escapeHtml(c.name)}</option>`).join('');
      };

      debtTypeSelect?.addEventListener('change', syncDisbCategories);
      disbCheckbox?.addEventListener('change', () => {
        if (disbFields) {
          disbFields.style.display = disbCheckbox.checked ? 'grid' : 'none';
          syncDisbCategories();
        }
      });

      container.querySelector('#form-create-debt')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errBox = container.querySelector('#create-debt-error');
        try {
          const type = container.querySelector('#debt-type').value;
          const subtype = container.querySelector('#debt-subtype').value;
          const title = container.querySelector('#debt-title').value;
          const counterparty_name = container.querySelector('#debt-counterparty').value;
          const original_amount_cents = toCents(container.querySelector('#debt-principal').value);
          const interest_amount_cents = toCents(container.querySelector('#debt-interest').value || '0');
          const start_date = container.querySelector('#debt-start-date').value;
          const due_date = container.querySelector('#debt-due-date').value;
          const installment_count = parseInt(container.querySelector('#debt-installments').value, 10);
          const notes = container.querySelector('#debt-notes').value;
          const registerDisbursement = Boolean(disbCheckbox?.checked);

          const options = { registerDisbursement };
          if (registerDisbursement) {
            options.account_id = container.querySelector('#debt-disb-account')?.value;
            options.category_id = container.querySelector('#debt-disb-category')?.value;
          }

          await debtService.createDebt({
            type,
            subtype,
            title,
            counterparty_name,
            original_amount_cents,
            interest_amount_cents,
            start_date,
            due_date,
            has_installments: installment_count > 1,
            installment_count,
            notes
          }, options);

          isCreateModalOpen = false;
          feedbackBanner = { type: 'success', text: `Compromiso "${title}" registrado con ${installment_count} cuota(s).` };
          loadAndRender();
        } catch (err) {
          if (errBox) {
            errBox.textContent = err.message;
            errBox.style.display = 'block';
          }
        }
      });
    }

    // Eventos Modal Editar Deuda
    if (editingDebt) {
      const closeEdit = () => {
        editingDebt = null;
        loadAndRender();
      };
      container.querySelector('#btn-close-edit-debt')?.addEventListener('click', closeEdit);
      container.querySelector('#btn-cancel-edit-debt')?.addEventListener('click', closeEdit);

      container.querySelector('#form-edit-debt')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errBox = container.querySelector('#edit-debt-error');
        try {
          await debtService.updateDebt(editingDebt.id, {
            title: container.querySelector('#edit-debt-title').value,
            counterparty_name: container.querySelector('#edit-debt-counterparty').value,
            subtype: container.querySelector('#edit-debt-subtype').value,
            due_date: container.querySelector('#edit-debt-due-date').value,
            notes: container.querySelector('#edit-debt-notes').value
          });
          editingDebt = null;
          feedbackBanner = { type: 'success', text: 'Compromiso actualizado correctamente.' };
          loadAndRender();
        } catch (err) {
          if (errBox) {
            errBox.textContent = err.message;
            errBox.style.display = 'block';
          }
        }
      });
    }

    // Eventos Modal Pago / Cobro
    if (paymentModalDebt) {
      const closePay = () => {
        paymentModalDebt = null;
        paymentModalInstallmentId = null;
        loadAndRender();
      };
      container.querySelector('#btn-close-payment-modal')?.addEventListener('click', closePay);
      container.querySelector('#btn-cancel-payment')?.addEventListener('click', closePay);

      const instSelect = container.querySelector('#pay-installment');
      const amountInput = container.querySelector('#pay-amount');

      instSelect?.addEventListener('change', () => {
        const found = (paymentModalDebt.installments || []).find(i => i.id === instSelect.value);
        if (found && amountInput) {
          amountInput.value = centsToDecimalString(found.remaining_amount_cents);
        }
      });

      container.querySelector('#btn-pay-full-debt')?.addEventListener('click', () => {
        if (amountInput) {
          amountInput.value = centsToDecimalString(paymentModalDebt.remaining_amount_cents);
        }
      });

      container.querySelector('#form-debt-payment')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errBox = container.querySelector('#payment-error');
        try {
          const amount_cents = toCents(amountInput.value);
          const account_id = container.querySelector('#pay-account').value;
          const category_id = container.querySelector('#pay-category').value;
          const operation_date = container.querySelector('#pay-date').value;
          const installment_id = instSelect?.value || null;
          const description = container.querySelector('#pay-desc').value;

          const res = await debtService.registerPayment(paymentModalDebt.id, {
            amount_cents,
            account_id,
            category_id,
            operation_date,
            installment_id,
            description
          });

          const debtIdSaved = paymentModalDebt.id;
          paymentModalDebt = null;
          paymentModalInstallmentId = null;
          expandedDebtId = debtIdSaved;
          feedbackBanner = {
            type: 'success',
            text: `Operación registrada: Capital ${formatPEN(res.breakdown.principal_cents)} + Interés ${formatPEN(res.breakdown.interest_cents)}.`
          };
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

  const unsubDebts = eventBus.on('debts:changed', () => {
    if (document.body.contains(container)) loadAndRender();
  });

  loadAndRender();
  return container;
}
