import type { DataResult } from './types.ts'

export function numericAmount(value: string | number | null | undefined): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'string') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

export type BudgetState = {
  spend: number
  limit: number
  fraction: number
  label: 'within' | 'warning' | 'exceeded' | 'unlimited'
}

export function budgetState(spendInput: number, limitInput: number, softAlertFraction = 0.8): BudgetState {
  const spend = Math.max(0, spendInput)
  const limit = Math.max(0, limitInput)
  if (limit <= 0) return { spend, limit, fraction: 0, label: 'unlimited' }
  const fraction = spend / limit
  const label = fraction >= 1 ? 'exceeded' : fraction >= softAlertFraction ? 'warning' : 'within'
  return { spend, limit, fraction, label }
}

export function formatUsd(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value)
}

export function rowsResult<T>(rows: T[]): DataResult<T[]> {
  return rows.length > 0 ? { status: 'ok', data: rows } : { status: 'empty' }
}

export function unavailableResult<T>(reason: string): DataResult<T> {
  return { status: 'unavailable', reason }
}
