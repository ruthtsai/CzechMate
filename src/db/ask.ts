import { db, getSetting, setSetting } from './index';
import { saveResource } from './resources';
import { getSheetsConfig, queueForSheet } from './sheetsSync';
import { buildMessages, buildPassages, catalogLines, retrieve, type CitedRef } from '../domain/ask';
import { askModel, SheetsError, type SheetsConfig } from '../io/sheetsClient';
import { canonicalNoteUrl, isHackmdNote, splitSections } from '../io/hackmd';

// 「問你喔」: asks the language model about the user's own material (.scratch/ask/spec.md).
// The ledger is never read here, so it is never sent.

export interface AskEntry {
  id: string;
  question: string;
  askedAt: string;
  answer: string;
  /** What [1], [2]… in the answer open, in order. */
  refs: CitedRef[];
  model: string;
}

export const ASK_HISTORY_MAX = 10;

export const askHistory = () => getSetting<AskEntry[]>('askHistory', []);

/** This month's question count as the script last reported it. */
export const askMonth = () => getSetting<{ month: string; count: number } | null>('askMonth', null);

export async function askQuestion(question: string, cfg?: SheetsConfig | null): Promise<AskEntry> {
  const q = question.trim();
  if (!q) throw new Error('請先輸入問題。');
  cfg ??= await getSheetsConfig();
  if (!cfg) throw new SheetsError('config', '要先連結 Google 試算表，才能使用「問你喔」。');
  const [resources, sections, notes] = await Promise.all([db.resources.toArray(), db.handbookSections.toArray(), db.noteCache.toArray()]);
  const noteByUrl = new Map(notes.map(n => [n.url, n.markdown]));
  const passages = buildPassages(resources, sections, r => {
    const key = isHackmdNote(r.url) ? canonicalNoteUrl(r.url) : null;
    const md = key ? noteByUrl.get(key) : undefined;
    return md ? splitSections(md, { title: r.title, url: key! }, 'note', 0) : [];
  });
  const picked = retrieve(q, passages);
  const r = await askModel(cfg, buildMessages(q, picked, catalogLines(resources)));
  const entry: AskEntry = {
    id: crypto.randomUUID(),
    question: q,
    askedAt: new Date().toISOString(),
    answer: r.answer,
    refs: picked.map(p => ({ ...p.ref, title: p.title })),
    model: r.model
  };
  const history = await askHistory();
  await setSetting('askHistory', [entry, ...history].slice(0, ASK_HISTORY_MAX));
  await setSetting('askMonth', { month: r.month, count: r.monthCount });
  return entry;
}

export async function deleteAsk(id: string) {
  await setSetting('askHistory', (await askHistory()).filter(e => e.id !== id));
}

/** Saves an unanswered question as a note tagged 待查; with a linked sheet it goes to the sheet like any new resource. */
export async function addToTodo(question: string, keywords: string[]): Promise<{ id: string; toSheet: boolean }> {
  const toSheet = !!(await getSheetsConfig());
  const content = [`問題：${question}`, keywords.length ? `建議搜尋：${keywords.join('、')}` : ''].filter(Boolean).join('\n');
  const id = await saveResource(
    { title: `待查：${question.length > 40 ? `${question.slice(0, 40)}…` : question}`, type: 'note', stage: 'any', url: '', content, tags: ['待查'], pinned: false },
    { source: toSheet ? 'pending' : undefined }
  );
  if (toSheet) await queueForSheet([id]);
  return { id, toSheet };
}
