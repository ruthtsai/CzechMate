import { describe, expect, it } from 'vitest';
import { askModel, ping, SheetsError } from './sheetsClient';
import { linkedSheet, makeEnv } from './scriptRunner.testkit';

const setUpModel = (env: ReturnType<typeof makeEnv>) => {
  env.props.set('LLM_BASE_URL', 'https://relay.example/v1/');
  env.props.set('LLM_MODEL', 'test-model');
  env.props.set('LLM_API_KEY', 'sk-test');
};
const messages = [{ role: 'system' as const, content: '規則' }, { role: 'user' as const, content: '問題：簽證費？' }];

describe('ask', () => {
  it('says what to set up when the model is not configured', async () => {
    const { env, cfg } = linkedSheet();
    await expect(askModel(cfg, messages)).rejects.toMatchObject({ code: 'llm', message: expect.stringContaining('LLM_API_KEY') });
    expect(env.posts).toEqual([]);
    expect(await ping(cfg)).toMatchObject({ askReady: false, features: expect.arrayContaining(['ask', 'knowledgeDoc']) });
  });

  it('forwards the messages with the key from the script properties and counts questions per month', async () => {
    const { env, cfg } = linkedSheet();
    setUpModel(env);
    env.setModel(() => ({ code: 200, body: JSON.stringify({ choices: [{ message: { content: '約 NT$1,267 [1]' } }], usage: { total_tokens: 99 } }) }));
    const r = await askModel(cfg, messages);
    expect(r).toMatchObject({ answer: '約 NT$1,267 [1]', model: 'test-model', monthCount: 1 });
    expect((await askModel(cfg, messages)).monthCount).toBe(2);
    expect(env.posts[0]).toMatchObject({
      url: 'https://relay.example/v1/chat/completions',
      headers: { Authorization: 'Bearer sk-test' },
      body: { model: 'test-model', temperature: 0.2, messages }
    });
    expect(await ping(cfg)).toMatchObject({ askReady: true });
  });

  it('turns model errors into a message without the key', async () => {
    const { env, cfg } = linkedSheet();
    setUpModel(env);
    env.setModel(() => ({ code: 429, body: '{"error":"quota"}' }));
    const err = (await askModel(cfg, messages).catch(e => e)) as SheetsError;
    expect(err).toBeInstanceOf(SheetsError);
    expect(err.message).toContain('429');
    expect(err.message).toContain('額度');
    expect(err.message).not.toContain('sk-test');
  });

  it('says how to grant the missing permission when the script may not reach outside services', async () => {
    const { env, cfg } = linkedSheet();
    setUpModel(env);
    env.setModel(() => { throw new Error('你沒有呼叫「UrlFetchApp.fetch」的權限。必要權限：https://www.googleapis.com/auth/script.external_request'); });
    const err = (await askModel(cfg, messages).catch(e => e)) as SheetsError;
    expect(err.message).toContain('setupKnowledgeDoc');
    expect(err.message).toContain('全部勾選');
  });

  it('still needs the right secret', () => {
    const env = makeEnv('right');
    setUpModel(env);
    expect(env.post({ secret: 'wrong', action: 'ask', messages })).toMatchObject({ ok: false, error: 'secret' });
    expect(env.posts).toEqual([]);
  });
});

describe('knowledge document', () => {
  const fill = (env: ReturnType<typeof makeEnv>) => {
    env.post({ action: 'ping' });
    const sh = env.sheet('資源');
    sh.appendRow(['r1', '簽證流程', '網站', '出發前', 'https://example.com/visa', '簽證費 NT$1,267', '簽證;保險', '', '', '']);
    sh.appendRow(['r2', '藥局筆記', '筆記', '抵達後', 'https://hackmd.io/@me/drugs?view', 'Dr.Max', '醫療', '', '', '']);
    env.pages['https://hackmd.io/@me/drugs/download'] = '# 感冒\nColdrex';
  };

  it('writes every resource and the HackMD note text into a document next to the sheet, hourly', () => {
    const env = makeEnv('s');
    fill(env);
    const r = env.api.setupKnowledgeDoc();
    expect(r).toMatchObject({ changed: true, entries: 2, url: 'https://docs.google.com/document/d/doc-1/edit' });
    expect(env.triggers).toEqual(['updateKnowledgeDoc']);
    const doc = env.docs[0];
    expect(doc).toMatchObject({ name: 'CzechMate 知識庫', folder: 'CzechMate' });
    const text = doc.paragraphs.map(p => p.text);
    expect(text).toContain('[1] 簽證流程');
    expect(text).toContain('網站｜出發前｜標籤：簽證、保險');
    expect(text).toContain('原文網址：https://example.com/visa');
    expect(text).toContain('# 感冒\nColdrex');
    expect(env.api.setupKnowledgeDoc()).toMatchObject({ changed: true });
    expect(env.triggers).toEqual(['updateKnowledgeDoc']);
  });

  it('leaves the document alone when nothing changed, and rewrites it when a row changes', () => {
    const env = makeEnv('s');
    fill(env);
    env.api.updateKnowledgeDoc();
    expect(env.api.updateKnowledgeDoc()).toMatchObject({ changed: false });
    env.sheet('資源').appendRow(['r3', '宿舍', '網站', '抵達後', '', 'Masa', '', '', '', '']);
    expect(env.api.updateKnowledgeDoc()).toMatchObject({ changed: true, entries: 3 });
    expect(env.docs).toHaveLength(1);
  });

  it('reports each HackMD download, so a failing one shows in the execution log', () => {
    const env = makeEnv('s');
    fill(env);
    env.sheet('資源').appendRow(['r3', '被擋的筆記', '筆記', '抵達後', 'https://hackmd.io/@me/blocked', '摘要', '', '', '', '']);
    const r = env.api.updateKnowledgeDoc();
    expect(r.notes).toEqual([
      'HackMD 200（12 字）：https://hackmd.io/@me/drugs/download',
      'HackMD 404：https://hackmd.io/@me/blocked/download → '
    ]);
    expect(env.docs[0].paragraphs.map(p => p.text)).toContain('摘要');
  });

  it('reports the document link in ping', async () => {
    const { env, cfg } = linkedSheet();
    fill(env);
    expect((await ping(cfg)).knowledgeDocUrl).toBe('');
    env.api.updateKnowledgeDoc();
    expect((await ping(cfg)).knowledgeDocUrl).toContain('/document/d/doc-1/');
  });
});
