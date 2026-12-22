import { expect, it, vi } from 'vitest';
import { coverStyle, runApproval } from '../cover-approval.js';

it('recognizes only an explicit selection', () => {
  expect(coverStyle('定稿j')).toBe('J');
  expect(coverStyle(' E10 定稿 ')).toBe('E10');
  for (const text of ['J', '定稿', '别定稿J', '定稿J？', '定稿E7', 'J或C定稿', 'J 定稿失败']) {
    expect(coverStyle(text)).toBeUndefined();
  }
});
const ticket = '20250101-PM-02-0123456789';
it('passes the unique reviewed ticket exactly once and never retries a failed delivery', async () => {
  const run = vi.fn().mockResolvedValueOnce(JSON.stringify([{ ticket }])).mockRejectedValueOnce(new Error('failed'));
  await expect(runApproval('J', run, () => true)).rejects.toThrow('failed');
  expect(run.mock.calls).toEqual([['pending'], ['finalize', '--ticket', ticket, '--style', 'J']]);
});
it('blocks missing, ambiguous, stale or already started reviews', async () => {
  for (const items of [[], [{ ticket }, { ticket }], [{ ticket }]]) {
    const run = vi.fn().mockResolvedValue(JSON.stringify(items));
    await runApproval('J', run, () => false);
    expect(run).toHaveBeenCalledTimes(1);
  }
});