import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resourceLimits } from '../src/environment.js';
import { memoryLimits } from '../src/monitoring.js';

test('memory limits of prod and monitoring fit the measured host once dev is stopped', () => {
  const { prod, reservedMiB, hostMemoryMiB } = resourceLimits();
  const containers = Object.values(prod).reduce(
    (sum, { memoryMiB }) => sum + memoryMiB,
    0,
  );
  const monitoring = Object.values(memoryLimits).reduce(
    (sum, value) => sum + Number.parseInt(value, 10),
    0,
  );
  const total =
    containers + monitoring + reservedMiB.coolify + reservedMiB.system;
  assert.ok(total <= hostMemoryMiB, `${total} MiB > ${hostMemoryMiB} MiB`);
});
