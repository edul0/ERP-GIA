import type { Expense, MaintenanceRecord, Truck } from '../types';
import { cents, distanceTraveled, localDateKey, tripCosts } from './finance';

// Período do painel executivo. Vale para os cards, o gráfico e a manutenção.
export type DashboardPeriod = 'month' | 'six' | 'year' | 'all';
export const dashboardPeriodLabels: Record<DashboardPeriod, string> = { month: 'Mês atual', six: 'Últimos 6 meses', year: 'Ano atual', all: 'Todo o histórico' };

// Datas no formato AAAA-MM-DD: do início do período até o fim do mês atual.
export function dashboardRange(period: DashboardPeriod, now = new Date()): { from: string; to: string } | null {
  if (period === 'all') return null;
  const first = period === 'year' ? new Date(now.getFullYear(), 0, 1) : new Date(now.getFullYear(), now.getMonth() - (period === 'six' ? 5 : 0), 1);
  return { from: localDateKey(first), to: localDateKey(new Date(now.getFullYear(), now.getMonth() + 1, 0)) };
}
export const inRange = (date: string, range: { from: string; to: string } | null) => !range || (date >= range.from && date <= range.to);

// Placa sem traço/espaço e em maiúsculas, para juntar "ABC-1234" e "abc1234".
export const plateKey = (plate: string | undefined) => (plate || '').replace(/[^a-z0-9]/gi, '').toUpperCase();

export interface VehicleResult { plate: string; trips: number; km: number; revenue: number; tripCost: number; maintenanceCost: number; result: number; }

// Resultado por veículo: fretes menos custos das viagens menos manutenção.
export function vehicleResults(expenses: Expense[], maintenance: MaintenanceRecord[], trucks: Truck[]): VehicleResult[] {
  const rows = new Map<string, { plate: string; trips: number; km: number; revenue: number; tripCost: number; maintenanceCost: number }>();
  const row = (plate: string) => {
    const key = plateKey(plate);
    if (!rows.has(key)) rows.set(key, { plate, trips: 0, km: 0, revenue: 0, tripCost: 0, maintenanceCost: 0 });
    return rows.get(key)!;
  };
  for (const expense of expenses) {
    const item = row(expense.licensePlate);
    item.trips += 1;
    item.km += Math.max(0, distanceTraveled(expense));
    item.revenue += cents(expense.freightValue);
    item.tripCost += cents(tripCosts(expense));
  }
  const plates = new Map(trucks.map(truck => [truck.id, truck.plate]));
  for (const record of maintenance) {
    const plate = plates.get(record.truckId);
    if (plate) row(plate).maintenanceCost += cents(record.cost);
  }
  return [...rows.values()]
    .map(item => ({ ...item, revenue: item.revenue / 100, tripCost: item.tripCost / 100, maintenanceCost: item.maintenanceCost / 100, result: (item.revenue - item.tripCost - item.maintenanceCost) / 100 }))
    .sort((a, b) => b.result - a.result);
}

export interface KmIndicators { tripsWithKm: number; trips: number; km: number; revenuePerKm: number; costPerKm: number; fuelPerKm: number; kmPerTrip: number; }

// Indicadores por km. Só entram fichas com hodômetro de saída maior que o de entrada.
export function kmIndicators(expenses: Expense[]): KmIndicators {
  const withKm = expenses.filter(expense => distanceTraveled(expense) > 0);
  const km = withKm.reduce((sum, expense) => sum + distanceTraveled(expense), 0);
  const total = (pick: (expense: Expense) => number | undefined) => withKm.reduce((sum, expense) => sum + cents(pick(expense)), 0) / 100;
  const per = (value: number) => (km > 0 ? value / km : 0);
  return {
    tripsWithKm: withKm.length, trips: expenses.length, km,
    revenuePerKm: per(total(expense => expense.freightValue)),
    costPerKm: per(total(tripCosts)),
    fuelPerKm: per(total(expense => expense.fueling)),
    kmPerTrip: withKm.length ? km / withKm.length : 0,
  };
}
