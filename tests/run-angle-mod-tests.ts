import { runAngleModTestSuite } from '../src/dsp/angleModTests';

const results = runAngleModTestSuite();
let failures = 0;

for (const item of results) {
  const badge = item.passed ? 'PASS' : 'FAIL';
  console.log(`[${badge}] ${item.id} | ${item.category} — ${item.name}`);
  console.log(`       Theoretical: ${item.theoretical}`);
  console.log(`       Measured:    ${item.measured}`);
  console.log(`       Error:       ${item.errorDesc}`);
  if (!item.passed) failures++;
}

if (failures > 0) {
  console.error(`\n${failures} FM/PM verification test(s) failed.`);
  process.exit(1);
} else {
  console.log(`\nAll ${results.length} FM/PM verification tests passed.`);
}
