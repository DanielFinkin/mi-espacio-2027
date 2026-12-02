/**
 * Mi Espacio 2027 - Vista de Gestión de Movimientos Financieros
 * Permite registrar, editar, cambiar estado (liquidado/proyectado) y anular transacciones.
 */

import { transactionService } from '../services/transaction.service.js';
import { accountService } from '../services/account.service.js';
import { categoryService } from '../services/category.service.js';
import { 
  TRANSACTION_TYPES, 
  TRANSACTION_STATUS 
} from '../models/transaction.model.js';
import { toCents, formatPEN, centsToDecimalString } from '../../../core/money.js';
import { eventBus } from '../../../core/events.js';

export function renderTransactionsSection() {
  const container = document.createElement('div');
  container.className = 'transactions-section';

  let currentTypeFilter = 'all'; // 'all', 'expense', 'income', 'transfer'
  let currentStatusFilter = 'all'; // 'all', 'cleared', 'projected'
  let currentAccountFilter = 'all';

  let isModalOpen = false;
  let editingTxId = null;

  async function loadAndRender() {
    // 1. Cargar datos necesarios
    const filters = {};
    if (currentTypeFilter !== 'all') filters.type = currentTypeFilter;
    if (currentStatusFilter !== 'all') filters.status = currentStatusFilter;
    if (currentAccountFilter !== 'all') filters.accountId = currentAccountFilter;

    const [transactions, summary, accounts, categories] = await Promise.all([
      transactionService.getTransactions(filters),
      transactionService.getSummary(),
      accountService.getAccounts(true), // Para mapear nombres incluso de cuentas archivadas
      categoryService.getCategories(true) // Para mapear categorías incluso archivadas
    ]);

    const accountsMap = new Map(accounts.map(a => [a.id, a]));
    const categoriesMap = new Map(categories.map(c => [c.id, c]));

    const activeAccounts = accounts.filter(a => a.is_active);

    container.innerHTML = `
      <div style="display: flex; flex-direction: column; gap: var(--space-5);">
        
        <!-- Cabecera de Sección -->
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: var(--space-3);">
          <div>
            <h2 style="font-size: 1.25rem; font-weight: 600; color: var(--text-primary); margin: 0;">
              Movimientos Financieros
            </h2>
            <p style="font-size: 0.85rem; color: var(--text-secondary); margin: 0;">
              Registro con doble efecto: saldos liquidados reales y proyecciones a fin de mes.
            </p>
          </div>
          <button id="btn-new-transaction" class="btn btn-primary btn-sm">
            <span>+ Nuevo Movimiento</span>
          </button>
        </div>

        <!-- Métricas Rápidas del Período -->
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--space-3);">
          <!-- Ingresos Liquidados -->
          <div class="card" style="padding: var(--space-3); border-left: 3px solid var(--color-income);">
            <div style="font-size: 0.75rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
              Ingresos Liquidados
            </div>
            <div class="money" style="font-size: 1.25rem; font-weight: 700; color: var(--color-income); margin-top: var(--space-1);">
              ${formatPEN(summary.total_cleared_income_cents)}
            </div>
          </div>

          <!-- Gastos Liquidados -->
          <div class="card" style="padding: var(--space-3); border-left: 3px solid var(--color-expense);">
            <div style="font-size: 0.75rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
              Gastos Liquidados
            </div>
            <div class="money" style="font-size: 1.25rem; font-weight: 700; color: var(--color-expense); margin-top: var(--space-1);">
              ${formatPEN(summary.total_cleared_expense_cents)}
            </div>
          </div>

          <!-- Flujo de Caja Neto -->
          <div class="card" style="padding: var(--space-3); border-left: 3px solid ${summary.net_cashflow_cents >= 0 ? 'var(--color-income)' : 'var(--color-expense)'};">
            <div style="font-size: 0.75rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
              Flujo Neto Real
            </div>
            <div class="money" style="font-size: 1.25rem; font-weight: 700; color: ${summary.net_cashflow_cents >= 0 ? 'var(--color-income)' : 'var(--color-expense)'}; margin-top: var(--space-1);">
              ${formatPEN(summary.net_cashflow_cents)}
            </div>
          </div>

          <!-- Proyecciones Pendientes -->
          <div class="card" style="padding: var(--space-3); border-left: 3px solid var(--color-projected);">
            <div style="font-size: 0.75rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">
              Proyectados Pendientes
            </div>
            <div class="money" style="font-size: 1.25rem; font-weight: 700; color: var(--color-projected); margin-top: var(--space-1);">
              ${summary.pending_projected_count} (${formatPEN(summary.pending_projected_cents)})
            </div>
          </div>
        </div>

        <!-- Barra de Filtros -->
        <div class="card" style="padding: var(--space-3); display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; justify-content: space-between;">
          <div style="display: flex; gap: var(--space-2); flex-wrap: wrap; align-items: center;">
            <span style="font-size: 0.8rem; color: var(--text-secondary); font-weight: 500;">Tipo:</span>
            <select id="filter-type" class="form-select" style="padding: var(--space-1) var(--space-2); font-size: 0.85rem;">
              <option value="all" ${currentTypeFilter === 'all' ? 'selected' : ''}>Todos los Tipos</option>
              <option value="${TRANSACTION_TYPES.EXPENSE}" ${currentTypeFilter === TRANSACTION_TYPES.EXPENSE ? 'selected' : ''}>Gastos</option>
              <option value="${TRANSACTION_TYPES.INCOME}" ${currentTypeFilter === TRANSACTION_TYPES.INCOME ? 'selected' : ''}>Ingresos</option>
              <option value="${TRANSACTION_TYPES.TRANSFER}" ${currentTypeFilter === TRANSACTION_TYPES.TRANSFER ? 'selected' : ''}>Transferencias</option>
            </select>

            <span style="font-size: 0.8rem; color: var(--text-secondary); font-weight: 500; margin-left: var(--space-2);">Estado:</span>
            <select id="filter-status" class="form-select" style="padding: var(--space-1) var(--space-2); font-size: 0.85rem;">
              <option value="all" ${currentStatusFilter === 'all' ? 'selected' : ''}>Todos los Estados</option>
              <option value="${TRANSACTION_STATUS.CLEARED}" ${currentStatusFilter === TRANSACTION_STATUS.CLEARED ? 'selected' : ''}>Liquidados (Reales)</option>
              <option value="${TRANSACTION_STATUS.PROJECTED}" ${currentStatusFilter === TRANSACTION_STATUS.PROJECTED ? 'selected' : ''}>Proyectados</option>
            </select>

            <span style="font-size: 0.8rem; color: var(--text-secondary); font-weight: 500; margin-left: var(--space-2);">Cuenta:</span>
            <select id="filter-account" class="form-select" style="padding: var(--space-1) var(--space-2); font-size: 0.85rem;">
              <option value="all" ${currentAccountFilter === 'all' ? 'selected' : ''}>Todas las Cuentas</option>
              ${activeAccounts.map(a => `
                <option value="${a.id}" ${currentAccountFilter === a.id ? 'selected' : ''}>${escapeHtml(a.name)}</option>
              `).join('')}
            </select>
          </div>

          <div style="font-size: 0.85rem; color: var(--text-secondary);">
            Mostrando <strong>${transactions.length}</strong> movimientos
          </div>
        </div>

        <!-- Listado de Movimientos -->
        <div style="display: flex; flex-direction: column; gap: var(--space-2);">
          ${transactions.length > 0 ? transactions.map(tx => {
            const originAcc = accountsMap.get(tx.account_id);
            const destAcc = tx.destination_account_id ? accountsMap.get(tx.destination_account_id) : null;
            const category = tx.category_id ? categoriesMap.get(tx.category_id) : null;
            const isCleared = tx.status === TRANSACTION_STATUS.CLEARED;

            let amountColor = 'var(--text-primary)';
            let signPrefix = '';
            if (tx.type === TRANSACTION_TYPES.INCOME) {
              amountColor = 'var(--color-income)';
              signPrefix = '+';
            } else if (tx.type === TRANSACTION_TYPES.EXPENSE) {
              amountColor = 'var(--color-expense)';
              signPrefix = '-';
            } else if (tx.type === TRANSACTION_TYPES.TRANSFER) {
              amountColor = 'var(--color-primary)';
              signPrefix = '⇄ ';
            }

            return `
              <div class="card" style="padding: var(--space-3) var(--space-4); display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--space-3); border-left: 3px solid ${category ? category.color : (tx.type === 'transfer' ? '#3B82F6' : '#64748B')};">
                
                <!-- Icono y Detalle -->
                <div style="display: flex; align-items: center; gap: var(--space-3); min-width: 240px; flex: 1;">
                  <div style="font-size: 1.5rem; width: 40px; height: 40px; border-radius: var(--radius-md); background: var(--bg-surface-elevated); display: flex; align-items: center; justify-content: center;">
                    ${tx.type === TRANSACTION_TYPES.TRANSFER ? '🔄' : (category ? category.icon : '💸')}
                  </div>
                  <div>
                    <div style="display: flex; align-items: center; gap: var(--space-2);">
                      <span style="font-weight: 600; font-size: 0.95rem; color: var(--text-primary);">
                        ${tx.type === TRANSACTION_TYPES.TRANSFER ? 'Transferencia' : (category ? escapeHtml(category.name) : 'Sin categoría')}
                      </span>
                      <span class="badge ${isCleared ? 'badge-income' : 'badge-projected'}" style="font-size: 0.65rem;">
                        ${isCleared ? 'Liquidado' : 'Proyectado'}
                      </span>
                    </div>
                    <div style="font-size: 0.85rem; color: var(--text-secondary); margin-top: 2px;">
                      ${tx.description ? `${escapeHtml(tx.description)} • ` : ''}
                      <span>${formatDisplayDate(tx.operation_date)}</span>
                      • <span style="color: var(--text-muted);">${originAcc ? escapeHtml(originAcc.name) : 'Cuenta'}</span>
                      ${destAcc ? ` ➔ <span style="color: var(--text-muted);">${escapeHtml(destAcc.name)}</span>` : ''}
                    </div>
                  </div>
                </div>

                <!-- Monto e Indicador de Saldo -->
                <div style="text-align: right; min-width: 140px;">
                  <div class="money" style="font-size: 1.15rem; font-weight: 700; color: ${amountColor};">
                    ${signPrefix}${formatPEN(tx.amount_cents)}
                  </div>
                  <div style="font-size: 0.75rem; color: var(--text-muted);">
                    ${isCleared ? 'Afectó saldo real' : 'Solo en proyección'}
                  </div>
                </div>

                <!-- Botones de Acción -->
                <div style="display: flex; align-items: center; gap: var(--space-2);">
                  <button class="btn btn-secondary btn-sm btn-toggle-status" data-tx-id="${tx.id}" data-current-status="${tx.status}" title="${isCleared ? 'Pasar a Proyectado' : 'Marcar como Liquidado'}" style="font-size: 0.8rem; padding: 4px 10px;">
                    ${isCleared ? '⏳ Proyectar' : '✔ Liquidar'}
                  </button>
                  <button class="btn btn-secondary btn-sm btn-edit-tx" data-tx-id="${tx.id}" title="Editar Movimiento" style="font-size: 0.8rem; padding: 4px 8px;">
                    ✏️
                  </button>
                  <button class="btn btn-secondary btn-sm btn-void-tx" data-tx-id="${tx.id}" title="Anular Movimiento" style="font-size: 0.8rem; padding: 4px 8px; color: var(--color-expense);">
                    🚫
                  </button>
                </div>

              </div>
            `;
          }).join('') : `
            <div class="card" style="text-align: center; padding: var(--space-8); color: var(--text-secondary); border: 1px dashed var(--border-subtle);">
              No se encontraron movimientos registrados con los filtros aplicados.
            </div>
          `}
        </div>

        <!-- Modal de Crear / Editar Movimiento -->
        <div id="tx-modal" style="display: ${isModalOpen ? 'flex' : 'none'}; position: fixed; inset: 0; background: rgba(0, 0, 0, 0.75); align-items: center; justify-content: center; z-index: 1000; padding: var(--space-4);">
          <div class="card" style="width: 100%; max-width: 500px; max-height: 90vh; overflow-y: auto; background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: var(--space-6);">
            <div class="card-header" style="margin-bottom: var(--space-4);">
              <h3 style="font-size: 1.15rem; font-weight: 600; color: var(--text-primary); margin: 0;">
                ${editingTxId ? 'Editar Movimiento' : 'Nuevo Movimiento'}
              </h3>
              <button id="btn-close-tx-modal" style="background: transparent; border: none; color: var(--text-secondary); font-size: 1.25rem; cursor: pointer;">✕</button>
            </div>

            <form id="tx-form">
              <div id="tx-form-error" style="display: none; padding: var(--space-2); margin-bottom: var(--space-3); background: rgba(239, 68, 68, 0.15); border: 1px solid var(--color-expense); border-radius: var(--radius-sm); color: var(--color-expense); font-size: 0.85rem;"></div>

              <!-- Tipo de Movimiento -->
              <div class="form-group">
                <label class="form-label" for="tx-type">Tipo de Operación *</label>
                <select id="tx-type" class="form-select" required>
                  <option value="${TRANSACTION_TYPES.EXPENSE}">Gasto (🛒 Salida de Dinero)</option>
                  <option value="${TRANSACTION_TYPES.INCOME}">Ingreso (💰 Entrada de Dinero)</option>
                  <option value="${TRANSACTION_TYPES.TRANSFER}">Transferencia (🔄 Entre Cuentas)</option>
                </select>
              </div>

              <!-- Importe -->
              <div class="form-group">
                <label class="form-label" for="tx-amount">Importe en Soles (PEN) *</label>
                <div style="position: relative;">
                  <span style="position: absolute; left: var(--space-3); top: 50%; transform: translateY(-50%); color: var(--text-muted); font-weight: 600;">S/</span>
                  <input type="text" id="tx-amount" class="form-input money" placeholder="0.00" style="padding-left: 2.2rem; font-size: 1.1rem; font-weight: 600;" required autocomplete="off">
                </div>
              </div>

              <!-- Cuentas -->
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3);" id="accounts-row">
                <div class="form-group" style="grid-column: 1 / -1;" id="origin-account-group">
                  <label class="form-label" for="tx-account" id="origin-account-label">Cuenta *</label>
                  <select id="tx-account" class="form-select" required>
                    <option value="">Selecciona una cuenta...</option>
                    ${activeAccounts.map(a => `
                      <option value="${a.id}">${escapeHtml(a.name)} (${formatPEN(a.current_balance_cents)})</option>
                    `).join('')}
                  </select>
                </div>

                <div class="form-group" id="dest-account-group" style="display: none; grid-column: 1 / -1;">
                  <label class="form-label" for="tx-dest-account">Cuenta de Destino *</label>
                  <select id="tx-dest-account" class="form-select">
                    <option value="">Selecciona cuenta receptora...</option>
                    ${activeAccounts.map(a => `
                      <option value="${a.id}">${escapeHtml(a.name)} (${formatPEN(a.current_balance_cents)})</option>
                    `).join('')}
                  </select>
                </div>
              </div>

              <!-- Categoría -->
              <div class="form-group" id="category-group">
                <label class="form-label" for="tx-category">Categoría *</label>
                <select id="tx-category" class="form-select">
                  <option value="">Selecciona una categoría...</option>
                </select>
              </div>

              <!-- Fecha y Estado -->
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3);">
                <div class="form-group">
                  <label class="form-label" for="tx-date">Fecha de Operación *</label>
                  <input type="date" id="tx-date" class="form-input" required value="${new Date().toISOString().split('T')[0]}">
                </div>

                <div class="form-group">
                  <label class="form-label" for="tx-status">Estado Contable *</label>
                  <select id="tx-status" class="form-select" required>
                    <option value="${TRANSACTION_STATUS.CLEARED}">Liquidado (Afecta Saldo Real)</option>
                    <option value="${TRANSACTION_STATUS.PROJECTED}">Proyectado (Pendiente / Futuro)</option>
                  </select>
                </div>
              </div>

              <!-- Descripción -->
              <div class="form-group">
                <label class="form-label" for="tx-desc">Nota o Descripción</label>
                <input type="text" id="tx-desc" class="form-input" placeholder="Ej. Almuerzo familiar, Pago internet..." maxlength="255">
              </div>

              <div style="display: flex; justify-content: flex-end; gap: var(--space-3); margin-top: var(--space-5);">
                <button type="button" id="btn-cancel-tx-modal" class="btn btn-secondary">Cancelar</button>
                <button type="submit" class="btn btn-primary">Guardar Movimiento</button>
              </div>
            </form>
          </div>
        </div>

      </div>
    `;

    bindEvents(accounts, categories);
  }

  function bindEvents(accounts, categories) {
    // Filtros
    const filterType = container.querySelector('#filter-type');
    const filterStatus = container.querySelector('#filter-status');
    const filterAccount = container.querySelector('#filter-account');

    if (filterType) filterType.addEventListener('change', (e) => { currentTypeFilter = e.target.value; loadAndRender(); });
    if (filterStatus) filterStatus.addEventListener('change', (e) => { currentStatusFilter = e.target.value; loadAndRender(); });
    if (filterAccount) filterAccount.addEventListener('change', (e) => { currentAccountFilter = e.target.value; loadAndRender(); });

    // Abrir modal de nuevo movimiento
    const btnNew = container.querySelector('#btn-new-transaction');
    if (btnNew) {
      btnNew.addEventListener('click', () => {
        editingTxId = null;
        isModalOpen = true;
        loadAndRender().then(() => {
          updateCategoryOptions(categories, TRANSACTION_TYPES.EXPENSE);
        });
      });
    }

    // Cerrar modal
    const btnClose = container.querySelector('#btn-close-tx-modal');
    const btnCancel = container.querySelector('#btn-cancel-tx-modal');
    [btnClose, btnCancel].forEach(b => {
      if (b) b.addEventListener('click', () => {
        isModalOpen = false;
        editingTxId = null;
        loadAndRender();
      });
    });

    // Cambio dinámico de tipo en el formulario (Gasto / Ingreso / Transferencia)
    const typeSelect = container.querySelector('#tx-type');
    if (typeSelect) {
      typeSelect.addEventListener('change', () => {
        const type = typeSelect.value;
        const catGroup = container.querySelector('#category-group');
        const destGroup = container.querySelector('#dest-account-group');
        const originLabel = container.querySelector('#origin-account-label');

        if (type === TRANSACTION_TYPES.TRANSFER) {
          if (catGroup) catGroup.style.display = 'none';
          if (destGroup) destGroup.style.display = 'block';
          if (originLabel) originLabel.textContent = 'Cuenta de Origen *';
        } else {
          if (catGroup) catGroup.style.display = 'block';
          if (destGroup) destGroup.style.display = 'none';
          if (originLabel) originLabel.textContent = 'Cuenta *';
          updateCategoryOptions(categories, type);
        }
      });
    }

    // Toggle estado: Liquidar <-> Proyectar
    container.querySelectorAll('.btn-toggle-status').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.txId;
        const current = btn.dataset.currentStatus;
        const next = current === TRANSACTION_STATUS.CLEARED 
          ? TRANSACTION_STATUS.PROJECTED 
          : TRANSACTION_STATUS.CLEARED;

        try {
          await transactionService.changeStatus(id, next);
          loadAndRender();
        } catch (err) {
          alert(`Error al actualizar estado: ${err.message}`);
        }
      });
    });

    // Editar movimiento
    container.querySelectorAll('.btn-edit-tx').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.txId;
        const tx = await transactionService.getTransaction(id);
        if (!tx) return;

        editingTxId = id;
        isModalOpen = true;
        await loadAndRender();

        const typeEl = container.querySelector('#tx-type');
        const amountEl = container.querySelector('#tx-amount');
        const accEl = container.querySelector('#tx-account');
        const destEl = container.querySelector('#tx-dest-account');
        const catEl = container.querySelector('#tx-category');
        const dateEl = container.querySelector('#tx-date');
        const statusEl = container.querySelector('#tx-status');
        const descEl = container.querySelector('#tx-desc');

        if (typeEl) typeEl.value = tx.type;
        if (amountEl) amountEl.value = centsToDecimalString(tx.amount_cents);
        if (accEl) accEl.value = tx.account_id;
        if (destEl) destEl.value = tx.destination_account_id || '';
        if (dateEl) dateEl.value = tx.operation_date;
        if (statusEl) statusEl.value = tx.status;
        if (descEl) descEl.value = tx.description || '';

        // Actualizar visibilidad de categorías y cuentas
        const catGroup = container.querySelector('#category-group');
        const destGroup = container.querySelector('#dest-account-group');
        const originLabel = container.querySelector('#origin-account-label');

        if (tx.type === TRANSACTION_TYPES.TRANSFER) {
          if (catGroup) catGroup.style.display = 'none';
          if (destGroup) destGroup.style.display = 'block';
          if (originLabel) originLabel.textContent = 'Cuenta de Origen *';
        } else {
          if (catGroup) catGroup.style.display = 'block';
          if (destGroup) destGroup.style.display = 'none';
          if (originLabel) originLabel.textContent = 'Cuenta *';
          updateCategoryOptions(categories, tx.type, tx.category_id);
        }
      });
    });

    // Anular movimiento
    container.querySelectorAll('.btn-void-tx').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.txId;
        const reason = prompt('Motivo de anulación (para auditoría contable):', 'Corrección de registro');
        if (reason !== null) {
          try {
            await transactionService.voidTransaction(id, reason);
            loadAndRender();
          } catch (err) {
            alert(`Error al anular movimiento: ${err.message}`);
          }
        }
      });
    });

    // Envío del formulario
    const form = container.querySelector('#tx-form');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errEl = container.querySelector('#tx-form-error');
        errEl.style.display = 'none';

        try {
          const type = container.querySelector('#tx-type').value;
          const rawAmount = container.querySelector('#tx-amount').value;
          const accountId = container.querySelector('#tx-account').value;
          const destAccountId = container.querySelector('#tx-dest-account').value;
          const categoryId = container.querySelector('#tx-category').value;
          const date = container.querySelector('#tx-date').value;
          const status = container.querySelector('#tx-status').value;
          const description = container.querySelector('#tx-desc').value;

          const amountCents = toCents(rawAmount);

          const payload = {
            type,
            amount_cents: amountCents,
            account_id: accountId,
            destination_account_id: type === TRANSACTION_TYPES.TRANSFER ? destAccountId : null,
            category_id: type === TRANSACTION_TYPES.TRANSFER ? null : categoryId,
            operation_date: date,
            status,
            description
          };

          if (editingTxId) {
            await transactionService.updateTransaction(editingTxId, payload);
          } else {
            await transactionService.createTransaction(payload);
          }

          isModalOpen = false;
          editingTxId = null;
          loadAndRender();
        } catch (err) {
          errEl.textContent = err.message;
          errEl.style.display = 'block';
        }
      });
    }
  }

  function updateCategoryOptions(categories, type, selectedCategoryId = null) {
    const catSelect = container.querySelector('#tx-category');
    if (!catSelect) return;

    // Solo mostrar categorías activas, salvo que una archivada coincida con la categoría histórica que se edita
    const filtered = categories.filter(c => (c.is_active || c.id === selectedCategoryId) && c.type === type);

    catSelect.innerHTML = `
      <option value="">Selecciona una categoría...</option>
      ${filtered.map(c => `
        <option value="${c.id}" ${c.id === selectedCategoryId ? 'selected' : ''}>
          ${c.icon || '🏷️'} ${escapeHtml(c.name)}${!c.is_active ? ' (Archivada)' : ''}
        </option>
      `).join('')}
    `;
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

  // Suscripción a eventos contables
  const unsub1 = eventBus.on('transactions:changed', () => loadAndRender());
  const unsub2 = eventBus.on('accounts:changed', () => loadAndRender());
  const unsub3 = eventBus.on('categories:changed', () => loadAndRender());

  loadAndRender();
  return container;
}
