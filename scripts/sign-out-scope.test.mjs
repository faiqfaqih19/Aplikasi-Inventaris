import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// Akun wali dipakai bersama: signOut tanpa cakupan berarti "global" dan mengeluarkan semua wali.
test('Every sign-out only ends the session on this device', async () => {
  const source = await readFile(new URL('../src/main.tsx', import.meta.url), 'utf8');
  const calls = source.match(/auth\.signOut\([^)]*\)/g) ?? [];
  assert.ok(calls.length > 0);
  for (const call of calls) assert.equal(call, 'auth.signOut({ scope: "local" })');
});
