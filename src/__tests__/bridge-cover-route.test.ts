import { expect, it, vi } from 'vitest';
import { runBridgeLoop } from '../bridge.js';
import { finalizeCover } from '../cover-approval.js';
import { processMessage } from '../conversation.js';

vi.mock('../cover-approval.js', async importOriginal => ({
  ...await importOriginal<typeof import('../cover-approval.js')>(),
  finalizeCover: vi.fn(async () => ({ ok: true, text: '已回传' })),
}));
vi.mock('../conversation.js', () => ({
  processMessage: vi.fn(async () => ({ fileOutputs: [], responseText: 'normal', hasError: false })),
}));

it('only routes the authorized exact text to finalization and never reuploads the video', async () => {
  const inputs = [
    { text: '定稿j', chatId: 'approved' },
    { text: 'J定稿', chatId: 'other' },
    { text: '定稿J？', chatId: 'approved' },
    { text: '定稿j', chatId: 'approved', attachments: [{}] },
  ];
  let running = true;
  let finish!: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  const sendFileAsMessage = vi.fn();
  let count = 0;
  const ctx = {
    config: { agent: 'codex', autoApprove: true, coverReviewChat: 'approved', coverProjectRoot: 'example', coverDataRoot: 'sandbox' },
    store: {
      getChannelBinding: (id: string) => ({ codepilotSessionId: id, mode: 'code', active: true }),
      getSession: () => ({}),
    },
    feishu: {
      isRunning: () => running,
      consumeOne: async () => {
        if (inputs.length) return { ...inputs.shift(), timestamp: 123, messageId: String(inputs.length) };
        await done;
        running = false;
        return null;
      },
      onMessageStart: vi.fn(), onStreamText: vi.fn(), sendFileAsMessage,
      onMessageEnd: () => { if (++count === 4) finish(); },
      onStreamEnd: async () => true,
    },
  };
  await runBridgeLoop(ctx as any);
  expect(finalizeCover).toHaveBeenCalledExactlyOnceWith('approved', 'J', 123, expect.any(AbortSignal), 'example', 'sandbox');
  expect(processMessage).toHaveBeenCalledTimes(3);
  expect(sendFileAsMessage).not.toHaveBeenCalled();
});