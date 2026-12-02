/**
 * Mi Espacio 2027 - Vista de Metas de Ahorro (Fase 1.5)
 */

import { goalService } from '../services/goal.service.js';
import { accountService } from '../services/account.service.js';
import { toCents, formatPEN, centsToDecimalString } from '../../../core/money.js';
import { eventBus } from '../../../core/events.js';

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderGoalsSection() {
  const container = document.createElement('div');
  container.className = 'goals-section';

  let isCreateOpen = false;
  let editingGoal = null;
  let actionModal = null; // { goal, mode: 'deposit' | 'withdrawal' }
  let banner = null;

  async function loadAndRender() {
    try {
      const [summary, goals, accounts] = await Promise.all([
        goalService.getSummary(),
        goalService.getGoals(),
        accountService.getAccounts(false)
      ]);

      const accountsMap = new Map(accounts.map(a => [a.id, a]));

      container.innerHTML = `
        <div style="display: flex; flex-direction: column; gap: var(--space-5);">

          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: var(--space-3);">
            <div>
              <h2 style="font-size: 1.25rem; font-weight: 600; color: var(--text-primary); margin: 0;">
                Metas de Ahorro
              </h2>
              <p style="font-size: 0.85rem; color: var(--text-secondary); margin: 0;">
                Apartados virtuales en céntimos exactos para fondo de emergencia, viajes, proyectos o inversión.
              </p>
            </div>

            <button id="btn-new-goal" class="btn btn-primary btn-sm">
              <span>+ Nueva Meta</span>
            </button>
          </div>

          ${banner ? `
            <div class="card" style="padding: var(--space-3) var(--space-4); border-left: 4px solid ${banner.type === 'error' ? 'var(--color-expense)' : 'var(--color-income)'}; display: flex; justify-content: space-between; align-items: center;">
              <span style="font-size: 0.9rem;">${escapeHtml(banner.text)}</span>
              <button id="btn-close-goal-banner" class="btn btn-secondary btn-sm" style="padding: 2px 8px;">✕</button>
            </div>
          ` : ''}

          <!-- KPIs de Metas -->
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--space-4);">
            <div class="card" style="padding: var(--space-4); border-left: 3px solid var(--color-income);">
              <div style="font-size: 0.78rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">Total Ahorrado</div>
              <div class="money" style="font-size: 1.4rem; font-weight: 700; color: var(--color-income); margin-top: var(--space-2);">
                ${formatPEN(summary.total_saved_cents)}
              </div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
                Avance global: ${summary.overall_percentage}%
              </div>
            </div>

            <div class="card" style="padding: var(--space-4);">
              <div style="font-size: 0.78rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">Objetivo Acumulado</div>
              <div class="money" style="font-size: 1.4rem; font-weight: 700; color: var(--text-primary); margin-top: var(--space-2);">
                ${formatPEN(summary.total_target_cents)}
              </div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
                ${summary.total_goals_count} meta(s) • ${summary.completed_count} completada(s)
              </div>
            </div>

            <div class="card" style="padding: var(--space-4); border-left: 3px solid var(--color-primary);">
              <div style="font-size: 0.78rem; text-transform: uppercase; color: var(--text-secondary); font-weight: 600;">Restante por Alcanzar</div>
              <div class="money" style="font-size: 1.4rem; font-weight: 700; color: var(--text-primary); margin-top: var(--space-2);">
                ${formatPEN(summary.total_remaining_cents)}
              </div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
                ${summary.active_count} meta(s) en progreso
              </div>
            </div>
          </div>

          ${goals.length === 0 ? `
            <div class="card" style="text-align: center; padding: var(--space-8);">
              <div style="font-size: 2.2rem; margin-bottom: var(--space-2);">🎯</div>
              <h3 style="margin: 0 0 var(--space-2) 0;">Aún no tienes metas de ahorro</h3>
              <p style="color: var(--text-secondary); font-size: 0.9rem; margin-bottom: var(--space-4);">
                Crea tu fondo de emergencia, ahorro para equipamiento o meta anual y registra cada aporte.
              </p>
              <button id="btn-empty-new-goal" class="btn btn-primary btn-sm">+ Crear Primera Meta</button>
            </div>
          ` : `
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(310px, 1fr)); gap: var(--space-4);">
              ${goals.map(goal => {
                const linkedAcc = goal.linked_account_id ? accountsMap.get(goal.linked_account_id) : null;
                return `
                  <div class="card" style="border-left: 4px solid ${goal.color || 'var(--color-income)'}; display: flex; flex-direction: column; gap: var(--space-3);">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start;">
                      <div style="display: flex; align-items: center; gap: var(--space-2);">
                        <span style="font-size: 1.5rem;">${goal.icon || '🎯'}</span>
                        <div>
                          <h3 style="margin: 0; font-size: 1.05rem; color: var(--text-primary);">${escapeHtml(goal.name)}</h3>
                          <div style="font-size: 0.75rem; color: var(--text-muted);">
                            ${goal.target_date ? `Fecha objetivo: ${goal.target_date}` : 'Sin fecha límite'}
                            ${linkedAcc ? ` • Cuenta ref: ${escapeHtml(linkedAcc.name)}` : ''}
                          </div>
                        </div>
                      </div>
                      <span class="badge ${goal.is_completed ? 'badge-income' : 'badge-projected'}">
                        ${goal.is_completed ? 'Lograda' : `${goal.percentage}%`}
                      </span>
                    </div>

                    <div style="display: flex; justify-content: space-between; font-size: 0.85rem;">
                      <span class="money" style="font-weight: 700; color: var(--color-income);">${formatPEN(goal.saved_amount_cents)}</span>
                      <span class="money" style="color: var(--text-secondary);">Meta: ${formatPEN(goal.target_amount_cents)}</span>
                    </div>

                    <div style="width: 100%; height: 10px; background: var(--bg-surface-elevated); border-radius: var(--radius-full); overflow: hidden;">
                      <div style="width: ${goal.percentage}%; height: 100%; background: ${goal.color || 'var(--color-income)'}; transition: width 0.3s ease;"></div>
                    </div>

                    <div style="font-size: 0.78rem; color: var(--text-muted);">
                      ${goal.is_completed ? '¡Objetivo alcanzado!' : `Faltan ${formatPEN(goal.remaining_amount_cents)} para completar esta meta.`}
                    </div>

                    <div style="display: flex; justify-content: space-between; align-items: center; gap: var(--space-2); margin-top: auto; padding-top: var(--space-2); border-top: 1px solid var(--border-subtle);">
                      <div style="display: flex; gap: var(--space-2);">
                        <button class="btn btn-primary btn-sm btn-goal-deposit" data-goal-id="${goal.id}">+ Aportar</button>
                        ${goal.saved_amount_cents > 0 ? `
                          <button class="btn btn-secondary btn-sm btn-goal-withdraw" data-goal-id="${goal.id}">- Retirar</button>
                        ` : ''}
                      </div>
                      <div style="display: flex; gap: var(--space-2);">
                        <button class="btn btn-secondary btn-sm btn-goal-edit" data-goal-id="${goal.id}" title="Editar Meta">✏️ Editar</button>
                        <button class="btn btn-secondary btn-sm btn-goal-delete" data-goal-id="${goal.id}" style="color: var(--color-expense);" title="Eliminar Meta">🗑️</button>
                      </div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>

        ${(isCreateOpen || editingGoal) ? `
          <div style="position: fixed; inset: 0; background: rgba(0,0,0,0.72); display: flex; align-items: center; justify-content: center; z-index: 1000; padding: var(--space-4);">
            <div class="card" style="width: 100%; max-width: 480px;">
              <div class="card-header">
                <span class="card-title">${editingGoal ? 'Editar Meta de Ahorro' : 'Nueva Meta de Ahorro'}</span>
                <button type="button" class="btn btn-secondary btn-sm" id="btn-close-create-goal">✕</button>
              </div>
              <form id="form-create-goal">
                <div class="form-group">
                  <label class="form-label" for="goal-name">Nombre de la Meta</label>
                  <input type="text" id="goal-name" class="form-input" placeholder="Ej: Fondo de Emergencia 2027" value="${editingGoal ? escapeHtml(editingGoal.name) : ''}" required maxlength="100">
                </div>
                <div style="display: grid; grid-template-columns: ${editingGoal ? '1fr' : '1fr 1fr'}; gap: var(--space-3);">
                  <div class="form-group">
                    <label class="form-label" for="goal-target">Monto Objetivo (S/)</label>
                    <input type="text" id="goal-target" class="form-input" placeholder="5000.00" value="${editingGoal ? centsToDecimalString(editingGoal.target_amount_cents) : ''}" required>
                  </div>
                  ${!editingGoal ? `
                    <div class="form-group">
                      <label class="form-label" for="goal-initial">Ahorro Inicial (S/)</label>
                      <input type="text" id="goal-initial" class="form-input" value="0.00">
                    </div>
                  ` : ''}
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: var(--space-3);">
                  <div class="form-group">
                    <label class="form-label" for="goal-date">Fecha Meta</label>
                    <input type="date" id="goal-date" class="form-input" value="${editingGoal?.target_date || ''}">
                  </div>
                  <div class="form-group">
                    <label class="form-label" for="goal-icon">Ícono</label>
                    <input type="text" id="goal-icon" class="form-input" value="${editingGoal ? escapeHtml(editingGoal.icon || '🎯') : '🎯'}" maxlength="4">
                  </div>
                  <div class="form-group">
                    <label class="form-label" for="goal-color">Color</label>
                    <input type="color" id="goal-color" class="form-input" value="${editingGoal?.color || '#10B981'}" style="height: 44px; padding: 4px;">
                  </div>
                </div>
                <div class="form-group">
                  <label class="form-label" for="goal-account">Cuenta de Referencia (opcional)</label>
                  <select id="goal-account" class="form-select">
                    <option value="">Sin vincular (apartado virtual)</option>
                    ${accounts.map(a => `<option value="${a.id}" ${editingGoal?.linked_account_id === a.id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
                  </select>
                </div>
                <div id="create-goal-error" style="color: var(--color-expense); font-size: 0.85rem; margin-bottom: var(--space-3); display: none;"></div>
                <div style="display: flex; justify-content: flex-end; gap: var(--space-2);">
                  <button type="button" class="btn btn-secondary" id="btn-cancel-create-goal">Cancelar</button>
                  <button type="submit" class="btn btn-primary">${editingGoal ? 'Guardar Cambios' : 'Crear Meta'}</button>
                </div>
              </form>
            </div>
          </div>
        ` : ''}

        ${actionModal ? `
          <div style="position: fixed; inset: 0; background: rgba(0,0,0,0.72); display: flex; align-items: center; justify-content: center; z-index: 1000; padding: var(--space-4);">
            <div class="card" style="width: 100%; max-width: 420px;">
              <div class="card-header">
                <span class="card-title">${actionModal.mode === 'deposit' ? 'Aportar a Meta' : 'Retirar de Meta'}</span>
                <button type="button" class="btn btn-secondary btn-sm" id="btn-close-action-goal">✕</button>
              </div>
              <p style="font-size: 0.85rem; color: var(--text-secondary); margin-top: 0;">
                ${actionModal.goal.icon || '🎯'} <strong>${escapeHtml(actionModal.goal.name)}</strong> • Ahorrado actual: <strong class="money">${formatPEN(actionModal.goal.saved_amount_cents)}</strong>
              </p>
              <form id="form-action-goal">
                <div class="form-group">
                  <label class="form-label" for="goal-action-amount">Importe (S/)</label>
                  <input type="text" id="goal-action-amount" class="form-input" placeholder="100.00" required>
                </div>
                <div class="form-group">
                  <label class="form-label" for="goal-action-note">Nota (opcional)</label>
                  <input type="text" id="goal-action-note" class="form-input" placeholder="Ej: Ahorro quincenal">
                </div>
                <div id="action-goal-error" style="color: var(--color-expense); font-size: 0.85rem; margin-bottom: var(--space-3); display: none;"></div>
                <div style="display: flex; justify-content: flex-end; gap: var(--space-2);">
                  <button type="button" class="btn btn-secondary" id="btn-cancel-action-goal">Cancelar</button>
                  <button type="submit" class="btn btn-primary">${actionModal.mode === 'deposit' ? 'Registrar Aporte' : 'Registrar Retiro'}</button>
                </div>
              </form>
            </div>
          </div>
        ` : ''}
      `;

      bindEvents(goals);
    } catch (err) {
      console.error('[GoalsView] Error:', err);
      container.innerHTML = `<div class="card"><p style="color: var(--color-expense);">Error: ${escapeHtml(err.message)}</p></div>`;
    }
  }

  function bindEvents(goals) {
    container.querySelector('#btn-close-goal-banner')?.addEventListener('click', () => { banner = null; loadAndRender(); });
    const openCreate = () => { isCreateOpen = true; loadAndRender(); };
    container.querySelector('#btn-new-goal')?.addEventListener('click', openCreate);
    container.querySelector('#btn-empty-new-goal')?.addEventListener('click', openCreate);

    container.querySelectorAll('.btn-goal-deposit').forEach(btn => {
      btn.addEventListener('click', () => {
        const goal = goals.find(g => g.id === btn.dataset.goalId);
        if (goal) { actionModal = { goal, mode: 'deposit' }; loadAndRender(); }
      });
    });

    container.querySelectorAll('.btn-goal-withdraw').forEach(btn => {
      btn.addEventListener('click', () => {
        const goal = goals.find(g => g.id === btn.dataset.goalId);
        if (goal) { actionModal = { goal, mode: 'withdrawal' }; loadAndRender(); }
      });
    });

    container.querySelectorAll('.btn-goal-edit').forEach(btn => {
      btn.addEventListener('click', () => {
        const goal = goals.find(g => g.id === btn.dataset.goalId);
        if (goal) { editingGoal = goal; isCreateOpen = false; loadAndRender(); }
      });
    });

    container.querySelectorAll('.btn-goal-delete').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!window.confirm('¿Deseas eliminar lógicamente esta meta de ahorro?')) return;
        await goalService.deleteGoal(btn.dataset.goalId);
        banner = { type: 'success', text: 'Meta eliminada.' };
        loadAndRender();
      });
    });

    if (isCreateOpen || editingGoal) {
      const close = () => { isCreateOpen = false; editingGoal = null; loadAndRender(); };
      container.querySelector('#btn-close-create-goal')?.addEventListener('click', close);
      container.querySelector('#btn-cancel-create-goal')?.addEventListener('click', close);
      container.querySelector('#form-create-goal')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errBox = container.querySelector('#create-goal-error');
        try {
          const payload = {
            name: container.querySelector('#goal-name').value,
            target_amount_cents: toCents(container.querySelector('#goal-target').value),
            target_date: container.querySelector('#goal-date').value || null,
            icon: container.querySelector('#goal-icon').value || '🎯',
            color: container.querySelector('#goal-color').value || '#10B981',
            linked_account_id: container.querySelector('#goal-account').value || null
          };

          if (editingGoal) {
            await goalService.updateGoal(editingGoal.id, payload);
            editingGoal = null;
            banner = { type: 'success', text: 'Meta de ahorro actualizada correctamente.' };
          } else {
            payload.saved_amount_cents = toCents(container.querySelector('#goal-initial').value || '0');
            await goalService.createGoal(payload);
            isCreateOpen = false;
            banner = { type: 'success', text: 'Meta de ahorro creada correctamente.' };
          }
          loadAndRender();
        } catch (err) {
          if (errBox) { errBox.textContent = err.message; errBox.style.display = 'block'; }
        }
      });
    }

    if (actionModal) {
      const close = () => { actionModal = null; loadAndRender(); };
      container.querySelector('#btn-close-action-goal')?.addEventListener('click', close);
      container.querySelector('#btn-cancel-action-goal')?.addEventListener('click', close);
      container.querySelector('#form-action-goal')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errBox = container.querySelector('#action-goal-error');
        try {
          const amount_cents = toCents(container.querySelector('#goal-action-amount').value);
          const note = container.querySelector('#goal-action-note').value;
          if (actionModal.mode === 'deposit') {
            await goalService.addContribution(actionModal.goal.id, { amount_cents, note });
            banner = { type: 'success', text: `Aporte de ${formatPEN(amount_cents)} registrado.` };
          } else {
            await goalService.withdrawContribution(actionModal.goal.id, { amount_cents, note });
            banner = { type: 'success', text: `Retiro de ${formatPEN(amount_cents)} registrado.` };
          }
          actionModal = null;
          loadAndRender();
        } catch (err) {
          if (errBox) { errBox.textContent = err.message; errBox.style.display = 'block'; }
        }
      });
    }
  }

  eventBus.on('goals:changed', () => {
    if (document.body.contains(container)) loadAndRender();
  });

  loadAndRender();
  return container;
}
