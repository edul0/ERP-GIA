import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboardRange, inRange, kmIndicators, plateKey, vehicleResults } from '../lib/analytics';

test('período do painel vai do início do período até o fim do mês atual', () => {
  const now = new Date(2026, 11, 16);
  assert.deepEqual(dashboardRange('month', now), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(dashboardRange('six', now), { from: '2026-07-01', to: '2026-12-31' });
  assert.deepEqual(dashboardRange('year', now), { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(dashboardRange('all', now), null);
  assert.equal(inRange('2026-11-30', dashboardRange('month', now)), false);
  assert.equal(plateKey('cue-4f19'), 'CUE4F19');
});

test('resultado por veículo desconta viagens e manutenção, juntando placas escritas diferente', () => {
  const e = (plate: string, freightValue: number, fueling: number, entryOdometer: number, exitOdometer: number) => ({ licensePlate: plate, freightValue, fueling, entryOdometer, exitOdometer }) as any;
  const expenses = [e('CUE-4F19', 1000.1, 200.2, 100, 600), e('CUE4F19', 500, 100, 0, 0), e('FLV4I43', 300, 50, 10, 110)];
  const trucks = [{ id: 't1', plate: 'CUE4F19' }, { id: 't2', plate: 'GET0I46' }] as any;
  const rows = vehicleResults(expenses, [{ truckId: 't1', cost: 256.41 }, { truckId: 't2', cost: 1624 }, { truckId: 'x', cost: 9 }] as any, trucks);
  assert.deepEqual(rows.map(r => [r.plate, r.trips, r.km, r.revenue, r.tripCost, r.maintenanceCost, r.result]), [
    ['CUE-4F19', 2, 500, 1500.1, 300.2, 256.41, 943.49], ['FLV4I43', 1, 100, 300, 50, 0, 250], ['GET0I46', 0, 0, 0, 0, 1624, -1624]]);
  const km = kmIndicators(expenses);
  assert.equal(km.tripsWithKm, 2); assert.equal(km.km, 600); assert.equal(km.kmPerTrip, 300);
  assert.equal(km.revenuePerKm.toFixed(4), (1300.1 / 600).toFixed(4));
  assert.deepEqual(kmIndicators([]), { tripsWithKm: 0, trips: 0, km: 0, revenuePerKm: 0, costPerKm: 0, fuelPerKm: 0, kmPerTrip: 0 });
});
