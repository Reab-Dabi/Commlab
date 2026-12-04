import { runMathVerificationSuite } from '../src/dsp/verification';

const results = runMathVerificationSuite();
let failures = 0;

for (const item of results) {
  const badge = item.status ?? (item.passed ? 'PASS' : 'FAIL');
  console.log(`[${badge}] ${item.id} | ${item.category} — ${item.name}`);
  if (item.inputParams) {
    console.log(`       Input:       ${item.inputParams}`);
  }
  console.log(`       Theoretical: ${item.theoretical}`);
  console.log(`       Measured:    ${item.measured}`);
  console.log(`       Error:       ${item.errorDesc}`);
  if (item.acceptanceCriteria) {
    console.log(`       Acceptance:  ${item.acceptanceCriteria}`);
  }
  if (!item.passed) failures++;
}

if (failures > 0) {
  console.error(`\n${failures} test(s) failed.`);
  process.exit(1);
} else {
  console.log(`\nAll ${results.length} mathematical verification tests passed.`);
}
