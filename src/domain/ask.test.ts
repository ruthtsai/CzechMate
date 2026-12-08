import { describe, expect, it } from 'vitest';
import type { HandbookSection, Resource } from '../db/schema';
import { buildMessages, buildPassages, catalogLines, parseAnswer, retrieve, tokenize } from './ask';

const r = (id: string, title: string, extra: Partial<Resource> = {}): Resource => ({
  id, title, type: 'note', stage: 'any', content: '', tags: [], url: '', imageIds: [], pinned: false, createdAt: '', updatedAt: '2027-01-01', ...extra
});
const sec = (id: string, heading: string, text: string): HandbookSection => ({
  id, sourceId: 'hb', pageTitle: '抵達之後', pageUrl: 'https://hackmd.io/@x/arrive', heading, anchor: '', text, order: 0
});

describe('tokenize', () => {
  it('turns Chinese into two-character words and keeps Latin words whole', () => {
    expect(tokenize('簽證費 Visa 2025')).toEqual(['簽證', '證費', 'visa', '2025']);
    expect(tokenize('卡')).toEqual(['卡']);
  });
});

describe('retrieve', () => {
  const resources = [
    r('visa', '簽證申請流程', { content: '送件到辦事處，簽證費約 NT$1,267。', tags: ['簽證'] }),
    r('dorm', 'Masa 宿舍生活', { content: '洗衣要帶小綠卡和 60 CZK。', tags: ['宿舍'] }),
    r('bank', '捷克銀行開戶', { content: 'Raiffeisenbank 學生開戶免費。', tags: ['銀行'] })
  ];
  const passages = buildPassages(resources, [sec('hb:1', '洗衣房', '宿舍洗衣房在地下室，每次 60 CZK。')]);

  it('finds the passages that share words with the question', () => {
    const got = retrieve('宿舍洗衣要多少錢？', passages);
    expect(got.map(p => p.key).sort()).toEqual(['dorm', 'hb:1']);
    expect(got.find(p => p.key === 'hb:1')!.ref).toEqual({ kind: 'section', pageUrl: 'https://hackmd.io/@x/arrive', heading: '洗衣房' });
  });

  it('ignores question words that appear everywhere and returns nothing when nothing matches', () => {
    expect(retrieve('請問怎麼辦？', passages)).toEqual([]);
    expect(retrieve('滑雪場推薦', passages)).toEqual([]);
  });

  it('caps passages per resource and the total size', () => {
    const long = r('note', '交通筆記');
    const many = buildPassages([long], [], () => Array.from({ length: 6 }, (_, i) => ({ heading: `地鐵 ${i}`, text: '地鐵月票 130 CZK。'.repeat(20) })));
    expect(retrieve('地鐵月票', many)).toHaveLength(3);
    expect(retrieve('地鐵月票', many, { perSource: 9, maxChars: 600 })).toHaveLength(2);
  });

  it('labels note sections with the resource title and opens the resource', () => {
    const p = buildPassages([r('n', '藥局')], [], () => [{ heading: '感冒', text: 'Coldrex' }]);
    expect(p[1]).toMatchObject({ title: '藥局 › 感冒', ref: { kind: 'resource', resourceId: 'n' } });
  });
});

describe('buildMessages', () => {
  it('numbers the passages and lists the catalog', () => {
    const p = buildPassages([r('visa', '簽證申請流程', { content: '簽證費 NT$1,267' })], []);
    const [system, user] = buildMessages('簽證費多少？', p, catalogLines([r('visa', '簽證申請流程', { tags: ['簽證'] })]));
    expect(system.role).toBe('system');
    expect(user.content).toContain('[1] 簽證申請流程');
    expect(user.content).toContain('- 簽證申請流程（筆記／不分） #簽證');
    expect(user.content.endsWith('問題：簽證費多少？')).toBe(true);
  });
});

describe('parseAnswer', () => {
  it('splits citations, drops numbers that point at nothing and pulls out keywords', () => {
    const a = parseAnswer('- 簽證費約 NT$1,267 [1]\n- 也有人說 NT$1,245【2】[7]\n關鍵字：捷克簽證費、2027', 2);
    expect(a.lines[0]).toEqual([{ text: '- 簽證費約 NT$1,267 ' }, { cite: 1 }]);
    expect(a.lines[1]).toEqual([{ text: '- 也有人說 NT$1,245' }, { cite: 2 }]);
    expect(a.cited).toEqual([1, 2]);
    expect(a.keywords).toEqual(['捷克簽證費', '2027']);
    expect(a.lines).toHaveLength(2);
    expect(a.notFound).toBe(false);
  });

  it('expands [1, 2] and links resource titles in 〈〉', () => {
    const a = parseAnswer('兩篇都提到 [1, 2]，可能也看看〈Masa 宿舍生活〉和〈不存在〉', 2, new Map([['Masa 宿舍生活', 'dorm']]));
    expect(a.lines[0]).toEqual([
      { text: '兩篇都提到 ' }, { cite: 1 }, { cite: 2 }, { text: '，可能也看看' }, { title: 'Masa 宿舍生活', resourceId: 'dorm' }, { text: '和〈不存在〉' }
    ]);
  });

  it('notices when the answer says the material has nothing', () => {
    const a = parseAnswer('你的資料裡沒有滑雪的資訊。\n\n**關鍵字**：布拉格 滑雪、捷克滑雪場', 0);
    expect(a).toMatchObject({ notFound: true, cited: [], keywords: ['布拉格 滑雪', '捷克滑雪場'] });
  });
});
