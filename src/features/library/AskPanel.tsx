import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { db, getSetting } from '../../db';
import { addToTodo, askMonth, askQuestion, deleteAsk, type AskEntry } from '../../db/ask';
import { dcardSearchUrl, googleSearchUrl, parseAnswer, type CitedRef } from '../../domain/ask';
import { Sheet, useToast } from '../../components/ui';
import { IconAlert } from '../../components/Icons';
import { useResourceEditors } from './ResourceEditors';
import { useHandbookReader } from './HandbookReader';
import { useSheetsLinkStatus } from '../sync/useSheetsLinkStatus';
import { requestSheetsSync } from '../sync/SyncManager';
import { useOpenSettings } from '../../components/PageHeader';

// 「問你喔」: one question at a time, answered from the user's own material (.scratch/ask/spec.md).

const when = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

function Answer({ entry, titles, onOpen }: { entry: AskEntry; titles: Map<string, string>; onOpen: (ref: CitedRef | { kind: 'resource'; resourceId: string }) => void }) {
  const toast = useToast();
  const a = useMemo(() => parseAnswer(entry.answer, entry.refs.length, titles), [entry, titles]);
  const [todo, setTodo] = useState(false);

  async function saveTodo() {
    try {
      const r = await addToTodo(entry.question, a.keywords);
      setTodo(true);
      if (r.toSheet) requestSheetsSync();
      toast(r.toSheet ? '已加入待查，正在寫入試算表。' : '已加入待查。');
    } catch {
      toast('暫時無法儲存，請稍後再試。', { ok: false });
    }
  }

  return (
    <div className="ask-answer">
      {a.lines.map((line, i) => (
        <p key={i}>
          {line.map((part, j) =>
            'cite' in part ? (
              <button key={j} type="button" className="cite" aria-label={`出處 ${part.cite}：${entry.refs[part.cite - 1].title}`} onClick={() => onOpen(entry.refs[part.cite - 1])}>{part.cite}</button>
            ) : 'resourceId' in part ? (
              <button key={j} type="button" className="linkbtn inline" onClick={() => onOpen({ kind: 'resource', resourceId: part.resourceId })}>〈{part.title}〉</button>
            ) : (
              <span key={j}>{part.text}</span>
            )
          )}
        </p>
      ))}
      {!a.notFound && !a.cited.length && (
        <div className="hint warn"><IconAlert width={14} height={14} /> 這個回答沒有附出處，請自行確認。</div>
      )}
      {a.cited.length > 0 && (
        <ol className="ask-refs">
          {a.cited.map(n => (
            <li key={n} value={n}>
              <button type="button" className="linkbtn inline" onClick={() => onOpen(entry.refs[n - 1])}>{entry.refs[n - 1].title}</button>
            </li>
          ))}
        </ol>
      )}
      {a.notFound && (
        <div className="inset">
          <span className="small">你的資料裡還沒有答案。可以上網找找，看到好文章就用分享捷徑存進來：</span>
          {a.keywords.map(k => (
            <div key={k} className="ask-kw">
              <span className="chip">{k}</span>
              <a className="mini" href={googleSearchUrl(k)} target="_blank" rel="noopener noreferrer">Google</a>
              <a className="mini" href={dcardSearchUrl(k)} target="_blank" rel="noopener noreferrer">Dcard</a>
            </div>
          ))}
          <button type="button" className="btn btn-secondary" disabled={todo} onClick={saveTodo}>{todo ? '已加入待查' : '加入待查'}</button>
        </div>
      )}
    </div>
  );
}

export function AskPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const { openResource } = useResourceEditors();
  const openReader = useHandbookReader();
  const openSettings = useOpenSettings();
  const link = useSheetsLinkStatus();
  const history = useLiveQuery(() => getSetting<AskEntry[]>('askHistory', []), [], []);
  const month = useLiveQuery(askMonth, [], null);
  const titles = useLiveQuery(async () => new Map((await db.resources.toArray()).map(r => [r.title.trim(), r.id])), [], new Map<string, string>());
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);

  const supported = !!link?.scriptFeatures.includes('ask');
  const thisMonth = new Date().toISOString().slice(0, 7);

  function openRef(ref: CitedRef | { kind: 'resource'; resourceId: string }) {
    if (ref.kind === 'resource') openResource(ref.resourceId);
    else openReader({ pageUrl: ref.pageUrl, heading: ref.heading });
  }

  async function submit() {
    if (!q.trim() || busy) return;
    if (!navigator.onLine) {
      toast('需要網路才能提問。', { ok: false });
      return;
    }
    setBusy(true);
    try {
      await askQuestion(q);
      setQ('');
    } catch (e) {
      toast(e instanceof Error ? e.message : '暫時無法回答，請稍後再試。', { ok: false, sticky: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} labelledBy="ask-title">
      <div className="sheet-h">
        <button type="button" onClick={onClose}>關閉</button>
        <h2 id="ask-title" style={{ flex: 1, textAlign: 'center', fontSize: 17, margin: 0 }}>問你喔</h2>
        <span style={{ width: 44 }} />
      </div>
      <div className="detail">
        {!link?.linked ? (
          <div className="hint">要先在設定連結 Google 試算表，才能使用「問你喔」。</div>
        ) : !supported ? (
          <div className="hint warn">
            雲端的腳本還沒更新。請到設定 › Google 試算表按「複製腳本」，到 Apps Script 全部取代並部署新版本，再按「測試連線」。
            <button type="button" className="linkbtn" onClick={() => { onClose(); openSettings('sheets'); }}>前往設定</button>
          </div>
        ) : (
          <>
            <textarea
              aria-label="你的問題"
              placeholder="例如：簽證保險一定要買 PVZP 嗎？"
              value={q}
              onChange={e => setQ(e.target.value)}
              rows={3}
              disabled={busy}
              style={{ width: '100%', fontSize: 16, padding: 10, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)', color: 'inherit', resize: 'vertical' }}
            />
            <button type="button" className="btn btn-primary" onClick={submit} disabled={busy || !q.trim()}>{busy ? '查你的資料中…' : '問問看'}</button>
            <p className="muted tiny" style={{ margin: 0 }}>
              只根據你的資源庫和生存手冊回答，記帳不會送出。問題會經過語言模型的中轉站，請不要寫護照號碼、地址這類個人資料。
              {month?.month === thisMonth && ` 本月已問 ${month.count} 題。`}
            </p>
          </>
        )}

        {history.map(e => (
          <section key={e.id} className="card ask-item">
            <div className="ask-q">
              <b>{e.question}</b>
              <span className="muted tiny">{when(e.askedAt)}</span>
              <button type="button" className="linkbtn" aria-label="刪除這題" onClick={() => deleteAsk(e.id)}>刪除</button>
            </div>
            <Answer entry={e} titles={titles} onOpen={openRef} />
          </section>
        ))}
      </div>
    </Sheet>
  );
}
