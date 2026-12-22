import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const runFile = promisify(execFile);

export function coverStyle(text: string): string | undefined {
  const match = /^(?:定稿\s*(C|D[12]|J|G|E[1-6]|E10)|(C|D[12]|J|G|E[1-6]|E10)\s*定稿)$/.exec(text.trim().toUpperCase());
  return match?.[1] || match?.[2];
}

export async function runApproval(
  style: string, run: (...args: string[]) => Promise<string>, ready: (ticket: string) => boolean,
) {
  const reviews = JSON.parse(await run('pending'));
  if (!Array.isArray(reviews) || reviews.length !== 1) {
    return { ok: false, text: '没有唯一的待审封面，请核对期次和地点。未执行定稿。' };
  }
  const { ticket } = reviews[0];
  if (!/^\d{8}-(AM|PM)-\d{2}-[a-f0-9]{10}$/.test(ticket) || !ready(ticket)) {
    return { ok: false, text: '审核单晚于这条消息，或已有定稿记录。请核对进度，未重复执行。' };
  }
  const output = await run('finalize', '--ticket', ticket, '--style', style);
  const queued = output.includes('发布工作台已接收定稿');
  return { ok: true, text: style + ' 版已合成并回传飞书。' + (queued ? '发布工作台已接收。' : '发布队列尚待核对。') };
}

export async function finalizeCover(chat: string, style: string, timestamp: number, signal: AbortSignal, cwd: string, root: string) {
  const run = async (...args: string[]) => {
    signal.throwIfAborted();
    const proc = runFile('python', [
      '-X', 'utf8', '-B', 'pipeline/cover_review_ticket.py', '--chat-id', chat, ...args,
    ], { cwd, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    // /stop must also stop this ticket's encoder and delivery subprocesses.
    const stop = () => {
      if (proc.child.pid && proc.child.exitCode === null) {
        execFile('taskkill.exe', ['/PID', String(proc.child.pid), '/T', '/F'], { windowsHide: true });
      }
    };
    signal.addEventListener('abort', stop, { once: true });
    try {
      return (await proc).stdout;
    } finally {
      signal.removeEventListener('abort', stop);
    }
  };
  try {
    return await runApproval(style, run, ticket => {
      const file = path.join(root, 'publish-reviews', ticket + '.json');
      const review = JSON.parse(fs.readFileSync(file, 'utf8'));
      return review.chat_id === chat && review.ticket === ticket && fs.statSync(file).mtimeMs <= timestamp
        && !fs.existsSync(path.join(path.dirname(review.manifest), 'publish'));
    });
  } catch (error) {
    console.error('[cover] Failed to verify finalization:', (error as NodeJS.ErrnoException).code);
    return { ok: false, text: '未能确认定稿完成，请先核对成片和飞书回执。没有自动重试。' };
  }
}

// Finalization runs outside the conversation. Read its actual receipts before answering.
export function publicationState(chat: string, timestamp: number, root: string) {
  try {
    const day = new Date(timestamp + 8 * 3600_000).toISOString().slice(0, 10);
    const read = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));
    const dir = path.join(root, 'scheduler/episodes');
    for (const slot of ['evening', 'morning']) {
      const id = day + '-' + slot;
      const file = path.join(dir, id, 'state.json');
      if (!fs.existsSync(file)) continue;
      const state = read(file);
      const version = state.published_version;
      if (!version || !state.full_manifest) return;
      const mark = read(path.join(path.dirname(state.full_manifest), 'publish/selected.json'));
      const receipt = read(mark.delivery_receipt);
      if (mark.phase !== 'retired' || mark.style !== version.style || !mark.published_sha256 ||
          mark.published_sha256 !== state.full_video_sha256 || receipt.sha256 !== mark.published_sha256 ||
          receipt.chat_id !== chat || receipt.readback_verified !== true) return;
      const confirmed = day + (slot === 'evening' ? ' 晚场' : ' 早场') + ' ' + mark.style +
        ' 已定稿，成片已回传飞书。壁纸选择独立处理。';
      type Platform = { status?: string; detail?: string; attempted?: number };
      let job: { requested?: boolean; douyin?: Platform; channels?: Platform } | undefined;
      try { job = read(path.join(root, 'social-publish/state.json')).jobs[id]; } catch { /* keep the verified receipt */ }
      const status = (platform: 'douyin' | 'channels') => {
        const item = job?.[platform];
        if (item?.status === 'published') return '已发布';
        if (item?.status === 'submitted') return '已提交' + (item.detail ? '（' + item.detail + '）' : '');
        if (item?.attempted) return '已尝试提交，等待核对回执，请勿重复提交';
        if (item?.status === 'blocked') return '暂停，' + item.detail;
        if (item?.status === 'verify') return '已有稿件，等待核对';
        if (item?.status === 'uploading') return '上传填表中';
        if (item?.status === 'ready') return '已填表，等待提交确认';
        return job?.requested ? '排队中' : '尚未确认入队';
      };
      return {style: mark.style, queued: !!job?.requested,
        text: confirmed + '\n抖音 ' + status('douyin') + '\n视频号 ' + status('channels')};
    }
  } catch { return; }
}

export function publicationQuery(text: string) {
  return /^(?:在干嘛啊?[，,？?\s]*)?(?:启动|继续|执行|开始|马上|赶紧|快点)?(?:发布(?:的)?(?:工作流)?|内容工作流|工作流|发布进度|发布状态|发了吗)(?:啊|呢|吧|了|呀|吗|啦|没|[！!？?。，,\s])*$/.test(text.trim());
}
