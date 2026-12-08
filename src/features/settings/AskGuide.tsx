import { useToast } from '../../components/ui';
import { DEFAULT_HANDBOOK_SOURCES } from '../../db/seed';

// Setting up 「問你喔」 (the language model behind the script) and the knowledge document for Claude (.scratch/ask/spec.md).
// The model's key goes into the script's properties by hand; it never passes through the app.

const PROPS: [string, string][] = [
  ['LLM_BASE_URL', 'https://api.banana2556.com/v1'],
  ['LLM_MODEL', 'openai/gpt-oss-20b'],
  ['LLM_API_KEY', '（你的金鑰，只貼在這裡）']
];

const handbookUrl = DEFAULT_HANDBOOK_SOURCES[0]?.url ?? '';

export const CLAUDE_INSTRUCTIONS = [
  '你是我去布拉格捷克理工大學（CTU）交換的資料查核助手。',
  '回答時只根據：(1) 專案裡的 Google 文件「CzechMate 知識庫」；(2) 需要時上網讀《捷克交換學生生存手冊》：' + handbookUrl,
  '出處規則：',
  '- 知識庫的資料：重點句尾標 [n]（n 是知識庫裡的編號），回答最後列出「[n] 資源標題（類型）＋原文網址」。',
  '- 生存手冊：標 [手冊]，最後列出那一頁的標題和網址。',
  '- 兩者都沒有答案時，直接說「你的資料裡沒有」，不要用自己的知識補充，並列出 2～4 個適合上網搜尋的關鍵字。',
  '- 不同來源說法不一致時要指出來，附上各自的日期。',
  '用繁體中文，條列、簡潔。'
].join('\n');

export function AskGuide({ supported, askReady, docUrl }: { supported: boolean; askReady: boolean; docUrl: string }) {
  const toast = useToast();
  // iOS only allows clipboard writes directly inside the tap, so nothing is awaited before writeText.
  const copy = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast(`已複製${what}。`),
      () => toast(`無法自動複製${what}，請改用長按選取。`, { ok: false })
    );

  return (
    <>
      <div className="setgroup">
        <h3>問你喔（語言模型）</h3>
        <p className="small" style={{ margin: 0 }}>
          在資源庫按「問你喔」，用你的資源庫和生存手冊回答問題，每個重點都附出處。記帳不會送出。
        </p>
        {!supported ? (
          <div className="hint warn">
            目前部署的腳本還不是最新版。請按上方「複製腳本」，到 Apps Script 全部取代並儲存，再「部署 › 管理部署作業 › 編輯 › 版本：新版本 › 部署」，然後按「測試連線」。
          </div>
        ) : askReady ? (
          <div className="hint">已設定好語言模型。</div>
        ) : (
          <>
            <ol className="small" style={{ margin: 0, paddingLeft: '1.3em', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li>在 Apps Script 編輯器左側按齒輪「專案設定」，捲到最下面「指令碼屬性」，按「新增指令碼屬性」。</li>
              <li>加入下面三個屬性（名稱要完全一樣），按「儲存指令碼屬性」。金鑰只貼在這裡，不要貼到其他地方。</li>
              <li>在編輯器上方的函式選單選「setupKnowledgeDoc」，按「執行」。授權畫面要按「全選」，確認「連線至外部服務」有勾，腳本才連得到語言模型。</li>
              <li>「部署 › 管理部署作業 › 編輯 › 版本：新版本 › 部署」，再回到這裡按「測試連線」。</li>
            </ol>
            <table className="fields">
              <tbody>
                {PROPS.map(([k, v]) => (
                  <tr key={k}>
                    <td><button type="button" className="linkbtn inline" onClick={() => copy(k, ` ${k}`)}><code>{k}</code></button></td>
                    <td>{k === 'LLM_API_KEY' ? v : <button type="button" className="linkbtn inline" onClick={() => copy(v, '值')}>{v}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        <p className="muted tiny" style={{ margin: 0 }}>
          問題和挑出的資料段落會經過這個中轉站再送到模型，所以問題裡不要寫護照號碼、地址這類個人資料。要換服務商，只要改這三個屬性。額度請在中轉站的後台設定。
        </p>
      </div>

      <div className="setgroup">
        <h3>Claude 知識庫</h3>
        <p className="small" style={{ margin: 0 }}>
          腳本每小時把「資源」工作表（含 HackMD 筆記全文，不含記帳）整理成一份 Google 文件「CzechMate 知識庫」，放在試算表旁邊。把它加進 Claude 的 Project，就能在 Claude 裡深入討論你的資料。
        </p>
        {docUrl ? (
          <a className="btn btn-secondary" href={docUrl} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>打開知識庫文件</a>
        ) : (
          supported && (
            <ol className="small" style={{ margin: 0, paddingLeft: '1.3em', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li>在 Apps Script 編輯器上方的函式選單選「setupKnowledgeDoc」，按「執行」。</li>
              <li>第一次會要求授權（建立文件、設定每小時觸發器、下載 HackMD 筆記），授權畫面按「全選」再允許。</li>
              <li>回到這裡按「測試連線」，就會出現文件連結。</li>
            </ol>
          )
        )}
        <ol className="small" style={{ margin: 0, paddingLeft: '1.3em', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <li>在 Claude 建立一個 Project，在專案知識裡選「從 Google Drive 加入」，選「CzechMate 知識庫」。</li>
          <li>按下面的按鈕複製指示，貼到 Project 的「指示」。</li>
        </ol>
        <button type="button" className="btn btn-secondary" onClick={() => copy(CLAUDE_INSTRUCTIONS, ' Project 指示')}>複製 Project 指示</button>
      </div>
    </>
  );
}
