import assert from 'node:assert/strict'
import test from 'node:test'
import { budgetState, rowsResult } from './budget.ts'
import { easternDayKey, easternLocalInputToIso, formatEasternDateTime, todayEastern } from './time.ts'

test('formats instants in America/New_York', () => {
  const formatted = formatEasternDateTime('2026-01-15T14:30:00.000Z')
  assert.match(formatted, /Jan 15, 2026/)
  assert.match(formatted, /9:30/)
  assert.match(formatted, /EST/)
  assert.equal(easternDayKey('2026-01-15T04:30:00.000Z'), '2026-01-14')
})

test('converts eastern local input to an absolute instant across standard time', () => {
  assert.equal(easternLocalInputToIso('2026-01-15T09:30'), '2026-01-15T14:30:00.000Z')
  assert.equal(easternLocalInputToIso('bad input'), null)
})

test('converts eastern local input to an absolute instant across daylight time', () => {
  assert.equal(easternLocalInputToIso('2026-07-15T09:30'), '2026-07-15T13:30:00.000Z')
})

test('today helper returns a date key', () => {
  assert.match(todayEastern(new Date('2026-01-15T12:00:00Z')), /^\d{4}-\d{2}-\d{2}$/)
})

test('budget states distinguish within, warning, exceeded and unlimited', () => {
  assert.equal(budgetState(4, 10).label, 'within')
  assert.equal(budgetState(8, 10).label, 'warning')
  assert.equal(budgetState(10, 10).label, 'exceeded')
  assert.equal(budgetState(10, 0).label, 'unlimited')
})

test('row results expose empty and populated states without fabrication', () => {
  assert.deepEqual(rowsResult([]), { status: 'empty' })
  assert.deepEqual(rowsResult([{ id: 1 }]), { status: 'ok', data: [{ id: 1 }] })
})
