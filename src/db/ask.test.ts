import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { linkedSheet } from '../io/scriptRunner.testkit';
import type { SheetsConfig } from '../io/sheetsClient';
import { db, setSetting } from './index';
import { saveResource } from './resources';
import { saveExpense } from './ledger';
import { addToTodo, askHistory, askMonth, askQuestion, ASK_HISTORY_MAX } from './ask';

let env: ReturnType<typeof linkedSheet>['env'];
let cfg: SheetsConfig;

beforeEach(async () => {
  await db.delete();
  await db.open();
  ({ env, cfg } = linkedSheet());
  env.props.set('LLM_BASE_URL', 'https://relay.example/v1');
  env.props.set('LLM_MODEL', 'm');
  env.props.set('LLM_API_KEY', 'k');
  env.setModel(() => ({ code: 200, body: JSON.stringify({ choices: [{ message: { content: '洗衣 60 CZK [1]\n關鍵字：Masa 洗衣' } }] }) }));
});

const sentText = () => env.posts.at(-1)!.body.messages!.map(m => m.content).join('\n');

describe('askQuestion', () => {
  it('sends the matching passages, keeps what [n] opens and records the month count', async () => {
    const dorm = await saveResource({ title: 'Masa 宿舍', type: 'web', stage: 'after', content: '洗衣要帶小綠卡和 60 CZK', tags: ['宿舍'], url: '', pinned: false });
    await saveResource({ title: '簽證流程', type: 'web', stage: 'before', content: '簽證費 NT$1,267', tags: [], url: '', pinned: false });
    await db.noteCache.put({ url: 'https://hackmd.io/@me/laundry', markdown: '# 洗衣\n地下室洗衣房，洗加烘大約三小時。', fetchedAt: '' });
    const note = await saveResource({ title: '洗衣筆記', type: 'note', stage: 'after', content: '', tags: [], url: 'https://hackmd.io/@me/laundry', pinned: false });

    const e = await askQuestion('宿舍洗衣要多少錢', cfg);
    expect(e.answer).toContain('[1]');
    expect(e.refs.map(r => r.kind === 'resource' && r.resourceId)).toEqual(expect.arrayContaining([dorm, note]));
    expect(e.refs.find(r => r.title === '洗衣筆記 › 洗衣')).toBeTruthy();
    expect(sentText()).toContain('地下室洗衣房');
    expect(sentText()).toContain('- 簽證流程（網站／出發前）');
    expect(await askHistory()).toHaveLength(1);
    expect(await askMonth()).toMatchObject({ count: 1 });
  });

  it('never sends the ledger', async () => {
    await saveExpense({ date: '2027-01-25', mode: 'daily', categoryId: 'cat-daily-food', amount: 4321, currency: 'CZK', paymentId: 'pay-cash', itemName: '宿舍洗衣', place: 'Masa', note: '洗衣' });
    await setSetting('budgetMonthly', 15000);
    await askQuestion('宿舍洗衣', cfg);
    expect(sentText()).not.toContain('4321');
    expect(sentText()).not.toContain('15000');
  });

  it('keeps only the latest questions', async () => {
    for (let i = 0; i < ASK_HISTORY_MAX + 2; i++) await askQuestion(`問題 ${i}`, cfg);
    const h = await askHistory();
    expect(h).toHaveLength(ASK_HISTORY_MAX);
    expect(h[0].question).toBe(`問題 ${ASK_HISTORY_MAX + 1}`);
  });

  it('needs a linked sheet', async () => {
    await expect(askQuestion('簽證', null)).rejects.toThrow('Google 試算表');
  });
});

describe('addToTodo', () => {
  it('saves a 待查 note and queues it for the sheet when linked', async () => {
    await setSetting('gsUrl', cfg.url);
    await setSetting('gsSecret', cfg.secret);
    const { id, toSheet } = await addToTodo('布拉格哪裡可以滑雪', ['捷克 滑雪場']);
    expect(toSheet).toBe(true);
    expect(await db.resources.get(id)).toMatchObject({ title: '待查：布拉格哪裡可以滑雪', tags: ['待查'], content: '問題：布拉格哪裡可以滑雪\n建議搜尋：捷克 滑雪場', source: 'pending' });
    expect(await db.outbox.get(id)).toBeTruthy();
  });

  it('keeps it on the phone without a sheet', async () => {
    const { id, toSheet } = await addToTodo('滑雪', []);
    expect(toSheet).toBe(false);
    expect((await db.resources.get(id))!.source).toBe('app');
  });
});
