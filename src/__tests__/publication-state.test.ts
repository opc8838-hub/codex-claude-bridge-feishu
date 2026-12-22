import { expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publicationState, publicationQuery } from '../cover-approval.js';

it('only handles short publication requests and keeps detailed instructions intact', () => {
  for (const t of ['在干嘛啊？发布啊', '启动工作流啊', '发布状态', '发布工作流']) expect(publicationQuery(t)).toBe(true);
  for (const t of ['不要发布', '发布到另一个账号', '壁纸A', '发布失败帮我查一下', '']) expect(publicationQuery(t)).toBe(false);
});

it('keeps finalized cover and independent platform receipts scoped to chat and current episode', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-publication-'));
  const time = Date.parse('2025-01-01T13:52:00Z');
  const write = (name: string, data: unknown) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), {recursive:true});
    fs.writeFileSync(file, JSON.stringify(data));
    return file;
  };
  try {
    const id = '2025-01-01-evening';
    const state = {full_manifest:path.join(root,'run/full.json'), published_version:{style:'E1'}, full_video_sha256:'abc'};
    const receipt = write('run/receipt.json', {chat_id:'ours',readback_verified:true,sha256:'abc'});
    write('run/publish/selected.json',{phase:'retired',style:'E1',delivery_receipt:receipt,published_sha256:'abc'});
    write('scheduler/episodes/'+id+'/state.json',state);
    write('social-publish/state.json',{jobs:{[id]:{requested:true,douyin:{status:'submitted',detail:'审核中'},channels:{status:'blocked',detail:'账号待核对'}}}});
    expect(publicationState('other',time,root)).toBeUndefined();
    expect(publicationState('ours',time+86400000,root)).toBeUndefined();
    const result = publicationState('ours',time,root);
    expect(result?.text).toContain('E1 已定稿');
    expect(result?.text).toContain('抖音 已提交（审核中）');
    expect(result?.text).toContain('视频号 暂停，账号待核对');
    write('run/receipt.json',{chat_id:'ours',readback_verified:false,sha256:'abc'});
    expect(publicationState('ours',time,root)).toBeUndefined();
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
