import type { HandbookSection, Resource } from '../db/schema';
import { RESOURCE_TYPE_LABEL, STAGE_LABEL } from './constants';
import { normalize } from './search';

// 「問你喔」: picks the passages a question needs and reads the model's answer back.

/** A piece of the user's own material that can be sent to the model and cited. */
export interface Passage {
  key: string;
  title: string;
  text: string;
  /** What a citation opens: a resource card, or a handbook section. */
  ref: { kind: 'resource'; resourceId: string } | { kind: 'section'; pageUrl: string; heading: string };
}

/** The passages actually sent, numbered from 1 in this order. */
export type CitedRef = Passage['ref'] & { title: string };

const MAX_PASSAGE_CHARS = 1500;

/** Resources, the HackMD notes behind them (split at headings) and handbook sections. */
export function buildPassages(
  resources: Resource[],
  sections: HandbookSection[],
  noteSections: (r: Resource) => { heading: string; text: string }[] = () => []
): Passage[] {
  const out: Passage[] = [];
  for (const r of resources) {
    const meta = [RESOURCE_TYPE_LABEL[r.type], STAGE_LABEL[r.stage], r.tags.length ? `標籤：${r.tags.join('、')}` : ''].filter(Boolean).join('｜');
    const ref = { kind: 'resource' as const, resourceId: r.id };
    out.push({ key: r.id, title: r.title, text: [meta, r.url, r.content].filter(Boolean).join('\n'), ref });
    noteSections(r).forEach((s, i) => out.push({ key: `${r.id}:${i}`, title: s.heading && s.heading !== r.title ? `${r.title} › ${s.heading}` : r.title, text: s.text, ref }));
  }
  for (const s of sections) {
    out.push({ key: s.id, title: `生存手冊：${s.pageTitle} › ${s.heading}`, text: s.text, ref: { kind: 'section', pageUrl: s.pageUrl, heading: s.heading } });
  }
  return out;
}

// Words that appear in most questions and say nothing about the topic.
const STOP = new Set(['怎麼', '什麼', '甚麼', '需要', '可以', '要怎', '哪裡', '多少', '是不', '不是', '有沒', '沒有', '我要', '我的', '請問', '如果', '的話', '一下', '知道', '應該', '還是', '幾天', '要不', '時候', '這個', '那個', '哪些', '哪個']);

/** Chinese runs become overlapping two-character words; Latin and digits become whole words. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const run of normalize(text).match(/[\p{Script=Han}]+|[a-z0-9][a-z0-9.-]*/gu) ?? []) {
    if (/^[a-z0-9]/.test(run)) {
      if (run.length >= 2) out.push(run);
    } else if (run.length === 1) out.push(run);
    else for (let i = 0; i < run.length - 1; i++) out.push(run.slice(i, i + 2));
  }
  return out;
}

/**
 * The passages most likely to answer the question, best first (BM25 over the tokens above, titles counted twice).
 * At most `perSource` passages come from one resource, so one long note cannot crowd out everything else.
 */
export function retrieve(question: string, passages: Passage[], { max = 12, maxChars = 12_000, perSource = 3 } = {}): Passage[] {
  const q = [...new Set(tokenize(question))].filter(t => !STOP.has(t));
  if (!q.length || !passages.length) return [];
  const docs = passages.map(p => {
    const tf = new Map<string, number>();
    const toks = [...tokenize(p.title), ...tokenize(p.title), ...tokenize(p.text)];
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
    return { p, tf, len: toks.length };
  });
  const avg = docs.reduce((s, d) => s + d.len, 0) / docs.length || 1;
  const idf = new Map(q.map(t => {
    const n = docs.filter(d => d.tf.has(t)).length;
    return [t, Math.log(1 + (docs.length - n + 0.5) / (n + 0.5))];
  }));
  const k1 = 1.2, b = 0.75;
  const scored = docs
    .map(d => ({
      p: d.p,
      score: q.reduce((s, t) => {
        const f = d.tf.get(t) ?? 0;
        return f ? s + idf.get(t)! * (f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / avg)) : s;
      }, 0)
    }))
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score);

  const picked: Passage[] = [];
  const perRef = new Map<string, number>();
  let chars = 0;
  for (const { p } of scored) {
    if (picked.length >= max) break;
    const src = p.ref.kind === 'resource' ? p.ref.resourceId : p.ref.pageUrl;
    if ((perRef.get(src) ?? 0) >= perSource) continue;
    const len = Math.min(p.text.length, MAX_PASSAGE_CHARS) + p.title.length;
    if (picked.length && chars + len > maxChars) continue;
    picked.push(p);
    perRef.set(src, (perRef.get(src) ?? 0) + 1);
    chars += len;
  }
  return picked;
}

/** One line per resource, so the model knows what else exists without its full text. */
export const catalogLines = (resources: Resource[], max = 300) =>
  resources.slice(0, max).map(r => `- ${r.title}（${RESOURCE_TYPE_LABEL[r.type]}／${STAGE_LABEL[r.stage]}）${r.tags.length ? ` #${r.tags.join(' #')}` : ''}`);

export const SYSTEM_PROMPT = [
  '你是 CzechMate 的資料查核助手，幫一位要去布拉格捷克理工大學（CTU）交換的台灣學生確認資訊。',
  '規則：',
  '1. 只能根據「資料段落」回答，不要用你自己的知識補充，也不要猜。',
  '2. 每個重點的句尾都要標上來源段落的編號，例如 [1]、[2]；只能使用段落列出的編號。',
  '3. 段落裡沒有答案時，第一句寫「你的資料裡沒有」，再簡短說明缺了什麼。',
  '4. 「資源目錄」裡有標題看起來相關、但沒有提供段落的，可以寫「可能也看看〈完整標題〉」。',
  '5. 不同段落說法不一致時要指出來，並附上各自的日期或來源。',
  '6. 用繁體中文，條列、簡潔。',
  '7. 最後一行固定寫「關鍵字：」，接 2～4 個適合上網搜尋這個問題的關鍵字，用「、」分隔。'
].join('\n');

export function buildMessages(question: string, picked: Passage[], catalog: string[]) {
  const body = picked.map((p, i) => `[${i + 1}] ${p.title}\n${p.text.slice(0, MAX_PASSAGE_CHARS)}`).join('\n\n');
  const user = [`資料段落：\n${body || '（沒有找到相關段落）'}`, `資源目錄：\n${catalog.join('\n') || '（無）'}`, `問題：${question.trim()}`].join('\n\n');
  return [{ role: 'system' as const, content: SYSTEM_PROMPT }, { role: 'user' as const, content: user }];
}

export type AnswerPart = { text: string } | { cite: number } | { title: string; resourceId: string };

export interface ParsedAnswer {
  /** One entry per line of the answer. */
  lines: AnswerPart[][];
  keywords: string[];
  notFound: boolean;
  /** Valid citation numbers that appear in the answer. */
  cited: number[];
}

/**
 * Splits the model's text into lines of plain text, citations and resource titles.
 * Numbers outside 1..`count` are dropped, since they point at nothing that was sent.
 */
export function parseAnswer(raw: string, count: number, titles: Map<string, string> = new Map()): ParsedAnswer {
  let text = raw.replace(/\r\n/g, '\n').trim();
  let keywords: string[] = [];
  const kw = [...text.matchAll(/^\s*\**關鍵字\**\s*[:：]\s*(.+)$/gm)].at(-1);
  if (kw) {
    keywords = kw[1].split(/[、,，;；/]/).map(k => k.replace(/[*「」"]/g, '').trim()).filter(Boolean).slice(0, 4);
    text = (text.slice(0, kw.index) + text.slice(kw.index! + kw[0].length)).trim();
  }
  // 【1】 and [1, 2] become [1][2].
  text = text.replace(/【(\d+)】/g, '[$1]').replace(/\[(\d+(?:\s*[,，、]\s*\d+)+)\]/g, (_, list: string) => list.split(/[,，、]/).map(n => `[${n.trim()}]`).join(''));
  const cited = new Set<number>();
  const lines = text.split('\n').map(line => {
    const parts: AnswerPart[] = [];
    const push = (t: string) => {
      if (!t) return;
      const last = parts.at(-1);
      if (last && 'text' in last) last.text += t;
      else parts.push({ text: t });
    };
    for (const piece of line.split(/(\[\d+\]|〈[^〉]{1,80}〉)/)) {
      const n = piece.match(/^\[(\d+)\]$/);
      const t = piece.match(/^〈([^〉]+)〉$/);
      if (n) {
        const k = Number(n[1]);
        if (k >= 1 && k <= count) {
          cited.add(k);
          parts.push({ cite: k });
        }
      } else if (t && titles.has(t[1].trim())) parts.push({ title: t[1].trim(), resourceId: titles.get(t[1].trim())! });
      else push(piece);
    }
    return parts;
  });
  while (lines.length && !lines.at(-1)!.length) lines.pop();
  return { lines, keywords, notFound: /^\W*你的資料裡沒有/.test(text), cited: [...cited].sort((a, b) => a - b) };
}

export const googleSearchUrl = (q: string) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;
export const dcardSearchUrl = (q: string) => `https://www.dcard.tw/search?query=${encodeURIComponent(q)}`;
