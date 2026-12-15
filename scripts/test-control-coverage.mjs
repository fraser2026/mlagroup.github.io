import assert from 'node:assert/strict'
import { test } from 'node:test'
import { coverageBarSegments } from '../app/src/lib/controlCoverage.ts'

test('one visible segment per assigned control for small layers', () => {
  assert.deepEqual(coverageBarSegments(2, 2), [100, 100])
  assert.deepEqual(coverageBarSegments(5, 7), [100, 100, 100, 100, 100, 0, 0])
  assert.deepEqual(coverageBarSegments(0, 3), [0, 0, 0])
})

test('empty and single-control layers remain finite', () => {
  assert.deepEqual(coverageBarSegments(0, 0), [0])
  assert.deepEqual(coverageBarSegments(0, 1), [0])
  assert.deepEqual(coverageBarSegments(1, 1), [100])
})

test('large portfolios use an exact continuous bar without unbounded DOM nodes', () => {
  assert.equal(coverageBarSegments(16, 32).length, 32)
  assert.ok(Math.abs(coverageBarSegments(11, 33)[0] - 100 / 3) < 1e-10)
  assert.deepEqual(coverageBarSegments(5000, 10000), [50])
  assert.deepEqual(coverageBarSegments(10000, 10000), [100])
})

test('invalid counts cannot produce negative widths, overflow or NaN', () => {
  assert.deepEqual(coverageBarSegments(-2, 3), [0, 0, 0])
  assert.deepEqual(coverageBarSegments(9, 3), [100, 100, 100])
  assert.deepEqual(coverageBarSegments(NaN, 3), [0, 0, 0])
  assert.deepEqual(coverageBarSegments(2, Infinity), [0])
  assert.deepEqual(coverageBarSegments(1, -3), [0])
})
