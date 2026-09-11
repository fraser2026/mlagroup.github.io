/**
 * Tests model (Phase 6 scaffold).
 * Rules = desired behaviour (policies). Controls = safeguards.
 * Tests assert Rules in Build (pre-prod) or Operate (live).
 */

export type TestRunContext = 'build' | 'operate'

export type TestDefinition = {
  id: string
  assetId: string
  name: string
  description?: string
  /** Policy / rule ids this test asserts */
  ruleIds: string[]
  context: TestRunContext
  status: 'draft' | 'ready' | 'archived'
  thresholdLabel?: string
  createdAt?: string
}

export type TestSuiteSummary = {
  assetId: string
  context: TestRunContext
  tests: TestDefinition[]
}

/** Local empty suite until persistence exists. */
export function emptyTestSuite(assetId: string, context: TestRunContext): TestSuiteSummary {
  return { assetId, context, tests: [] }
}

export function testSuiteStatusLabel(suite: TestSuiteSummary): string {
  if (!suite.tests.length) return 'Not configured'
  const ready = suite.tests.filter((t) => t.status === 'ready').length
  return `${ready} of ${suite.tests.length} ready`
}
