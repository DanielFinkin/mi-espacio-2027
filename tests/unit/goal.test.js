/**
 * Mi Espacio 2027 - Pruebas Unitarias de Metas de Ahorro (Fase 1.5)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GoalRepository } from '../../src/database/repositories/goal.repo.js';
import { GoalService } from '../../src/modules/finances/services/goal.service.js';
import { GOAL_STATUS, validateGoal } from '../../src/modules/finances/models/goal.model.js';

function createMockGoalService() {
  const store = new Map();
  const dbOps = {
    getById: async (_, id) => store.has(id) ? structuredClone(store.get(id)) : null,
    getAll: async () => Array.from(store.values()).map(v => structuredClone(v)),
    putItem: async (_, item) => { store.set(item.id, structuredClone(item)); return item.id; }
  };
  return new GoalService(new GoalRepository(dbOps));
}

describe('Módulo de Metas de Ahorro (goal.model.js y goal.service.js)', () => {
  it('1. crea una meta válida y calcula avance, aportes, retiros y cumplimiento', async () => {
    const service = createMockGoalService();
    const goal = await service.createGoal({
      name: 'Fondo de Emergencia',
      target_amount_cents: 100000, // S/ 1,000.00
      saved_amount_cents: 25000    // S/ 250.00
    });

    assert.equal(goal.percentage, 25);
    assert.equal(goal.remaining_amount_cents, 75000);
    assert.equal(goal.status, GOAL_STATUS.ACTIVE);

    const afterDeposit = await service.addContribution(goal.id, { amount_cents: 75000, note: 'Bono' });
    assert.equal(afterDeposit.saved_amount_cents, 100000);
    assert.equal(afterDeposit.percentage, 100);
    assert.equal(afterDeposit.status, GOAL_STATUS.COMPLETED);

    const afterWithdraw = await service.withdrawContribution(goal.id, { amount_cents: 20000, note: 'Uso parcial' });
    assert.equal(afterWithdraw.saved_amount_cents, 80000);
    assert.equal(afterWithdraw.status, GOAL_STATUS.ACTIVE);

    const edited = await service.updateGoal(goal.id, {
      name: 'Fondo Emergencia Actualizado',
      target_amount_cents: 160000,
      icon: '🛡️'
    });
    assert.equal(edited.name, 'Fondo Emergencia Actualizado');
    assert.equal(edited.target_amount_cents, 160000);
    assert.equal(edited.percentage, 50);
  });

  it('2. rechaza importes inválidos y retiros mayores al saldo ahorrado', async () => {
    assert.throws(() => validateGoal({ name: 'Test', target_amount_cents: 0 }), /mayor a cero/);
    assert.throws(() => validateGoal({ name: '', target_amount_cents: 10000 }), /entre 1 y 100/);

    const service = createMockGoalService();
    const goal = await service.createGoal({ name: 'Viaje', target_amount_cents: 50000, saved_amount_cents: 10000 });

    await assert.rejects(
      () => service.withdrawContribution(goal.id, { amount_cents: 15000 }),
      /no puede superar el monto actualmente apartado/
    );
  });
});
