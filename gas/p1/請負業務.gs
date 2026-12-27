/***************************************************************
 * ★ 請負業務の月別管理と、当日のLINE通知
 *  ・もとのデータ：「請負報告」シート（Googleフォーム「請負業務報告」の回答）。このシートには書き込まない
 *  ・月別：アプリの「請負業務」画面（#/info/ukeoi）→ appUkeoiYear_
 *  ・通知：当日が業務日の報告が入ったら、管理者のLINEへ → notifyTodaysTaskDaily
 *      送迎アラーム（5分ごと）と運行状況（15分ごと）の定期実行に相乗りして、約10分おきに確認する
 *      （以前は13時に1回・最終行だけ見ていたため、夕方に入る報告が知らされていなかった）
 ***************************************************************/
const UKEOI_SHEET_ = '請負報告';
const UKEOI_PAIRS_ = [[3, 4], [5, 6], [7, 8]];          // [請負内容, 数量・金額] の列（0始まり）
// 単価の目安（円）。内容が空欄のときの推定と、金額の書きまちがいの確認に使う
const UKEOI_UNIT_ = [['野菜カット提供', 280, 280], ['冷凍食材袋詰め', 10, 10], ['レモン提供', 90, 100]];

/** 「10P・2,800円」「４０ｐ　１１２００円」「10p 2.800円」「420　4200」などを { qty, unit, amount } に */
function ukeoiParse_(s) {
  const t = String(s == null ? '' : s).normalize('NFKC').replace(/(\d)\s*[.,、，]\s*(?=\d{3}(?!\d))/g, '$1');
  if (!t.trim() || /^[\s0]*$/.test(t)) return null;
  const nums = [...t.matchAll(/(\d+)\s*(円|[A-Za-z]+|個|袋|本|枚|通|件|パック|ケース)?/g)].map(m => ({ n: Number(m[1]), u: m[2] || '' }));
  if (!nums.length) return { qty: null, unit: '', amount: null };
  const yen = nums.filter(x => x.u === '円');
  let amount = null, rest = nums;
  if (yen.length) { amount = /計/.test(t) ? yen[yen.length - 1].n : yen.reduce((a, x) => a + x.n, 0); rest = nums.filter(x => x.u !== '円'); }
  else if (nums.length === 2 && !nums[1].u) { amount = nums[1].n; rest = [nums[0]]; }
  const unit = (rest[0] || {}).u || '';
  return { qty: rest.length ? rest.reduce((a, x) => a + x.n, 0) : null, unit: /^p$/i.test(unit) ? 'P' : unit, amount: amount };
}

/** 1行（報告1件）を読みやすい形に。業務日が空欄・年の書きまちがいのときは、送信した日を業務日とみなす */
function ukeoiRow_(r) {
  const toD = x => { if (x instanceof Date) return x; const d = new Date(String(x || '').replace(/-/g, '/')); return x && !isNaN(d) ? d : null; };
  const ymd = d => Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM-dd');
  const stamp = toD(r[0]); let day = toD(r[1]);
  const notes = [];
  if (!day && stamp) { day = stamp; notes.push('業務日が空欄（送信日で集計）'); }
  else if (day && stamp && Math.abs(day - stamp) > 180 * 86400000) { day = stamp; notes.push('業務日の年が違う（送信日で集計）'); }
  if (!day) return null;
  const lines = [];
  UKEOI_PAIRS_.forEach(([a, b]) => {
    let name = String(r[a] == null ? '' : r[a]).trim(); const raw = String(r[b] == null ? '' : r[b]).trim();
    const p = ukeoiParse_(raw);
    if (!name && !p) return;
    const u = p && p.qty && p.amount != null ? p.amount / p.qty : null;
    let guess = false, check = '';
    if (!name) { const g = u != null && UKEOI_UNIT_.find(x => u >= x[1] && u <= x[2]); name = g ? g[0] : '内容の記入なし'; guess = !!g; }
    const std = UKEOI_UNIT_.find(x => x[0] === name);
    if (!p) check = '数量・金額の記入なし';
    else if (p.amount == null) check = '金額が読み取れません';
    else if (u != null && std && (u < std[1] || u > std[2])) check = '単価がいつもと違います（1つ' + Math.round(u * 10) / 10 + '円）';
    lines.push({ name: name, raw: raw, qty: p ? p.qty : null, unit: p ? p.unit : '', amount: p ? p.amount : null, guess: guess, check: check });
  });
  if (!lines.length) notes.push('請負内容の記入なし');
  return { day: ymd(day), stamp: stamp ? Utilities.formatDate(stamp, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss') : '', store: String(r[2] || '').trim(), lines: lines, amount: lines.reduce((s, l) => s + (l.amount || 0), 0), notes: notes };
}

function ukeoiAll_() {
  const sh = getSS_().getSheetByName(UKEOI_SHEET_);
  if (!sh) throw new Error('「' + UKEOI_SHEET_ + '」シートがありません');
  if (sh.getLastRow() < 2) return [];
  const list = sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(9, Math.min(10, sh.getLastColumn()))).getValues().map(ukeoiRow_).filter(Boolean);
  // 同じ日・同じ店舗・同じ内容の報告が2件あれば（フォームの二重送信）、2件目に dup の印を付けて、合計・請求書・通知から外す（一覧には残す）
  const seen = {};
  list.filter(x => x.lines.length).forEach(x => { const k = [x.day, x.store].concat(x.lines.map(l => l.name + '|' + (l.qty == null && l.amount == null ? l.raw : l.qty + '|' + l.amount))).join('/'); if (seen[k]) { x.dup = true; x.amount = 0; x.notes.push('同じ内容の報告がもう1件あるため、合計に入れていません'); } seen[k] = 1; });
  return list;
}

const ukeoiFy_ = ymd => { const y = Number(ymd.slice(0, 4)); return Number(ymd.slice(5, 7)) >= 4 ? y : y - 1; };

/** アプリ用：1年度分（4月〜翌3月）の報告。月ごとの合計は画面側で出す */
function appUkeoiYear_(fy) {
  const all = ukeoiAll_();
  const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  const y = /^\d{4}$/.test(String(fy || '')) ? Number(fy) : ukeoiFy_(today);
  const years = [...new Set(all.map(x => ukeoiFy_(x.day)).concat([ukeoiFy_(today)]))].sort((a, b) => b - a);
  return { fy: y, years: years, today: today, reports: all.filter(x => ukeoiFy_(x.day) === y).sort((a, b) => (b.day + b.stamp).localeCompare(a.day + a.stamp)),
    form: prop_('FORM_UKEOI_URL') || (APP_VIEWS_.find(v => v.id === 'ukeoi') || {}).form || '' };
}

/***************************************************************
 * 当日の請負業務をLINEで知らせる（何度動いても、同じ報告は1回だけ）
 *  ・LINEの通数を使いすぎないよう、まだ知らせていない分は1通にまとめる
 *  ・送れなかったとき（月の通数切れなど）は「知らせ済み」にせず、1時間後にもう一度送る
 ***************************************************************/
function notifyTodaysTaskDaily() {
  const now = Date.now(), today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  const hour = Number(Utilities.formatDate(new Date(), 'Asia/Tokyo', 'H'));
  if (hour < 7 || hour >= 22) return;
  if (now < Number(prop_('UKEOI_NEXT', '0'))) return;                // 前の確認から約10分たつまでは何もしない
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    if (now < Number(PROPS_.getProperty('UKEOI_NEXT') || 0)) return;  // 待っている間に、もう片方の定期実行が確認した
    PROPS_.setProperty('UKEOI_NEXT', String(now + 9 * 60000));
    let sent = {}; try { sent = JSON.parse(prop_('UKEOI_SENT') || '{}'); } catch (e) {}
    if (sent.day !== today) sent = { day: today, keys: [] };
    const all = ukeoiAll_();
    const key = x => x.stamp + '|' + x.store;
    const unsent = all.filter(x => x.day === today && sent.keys.indexOf(key(x)) < 0);
    const fresh = unsent.filter(x => !x.dup);                          // 二重送信の2件目は知らせない
    if (!fresh.length) {
      // 2件目も「知らせ済み」にしておく（あとでシートの1件目を消しても、もう一度知らせないように）
      if (unsent.length) { sent.keys = sent.keys.concat(unsent.map(key)); PROPS_.setProperty('UKEOI_SENT', JSON.stringify(sent)); }
      return;
    }
    const m = ukeoiMessage_(fresh, all.filter(x => x.day.slice(0, 7) === today.slice(0, 7)), today);
    if (sendFlex_(adminIds, m.alt, m.bubble, m.text) > 0) {
      sent.keys = sent.keys.concat(unsent.map(key));
      PROPS_.setProperty('UKEOI_SENT', JSON.stringify(sent));
    } else {
      PROPS_.setProperty('UKEOI_NEXT', String(now + 60 * 60000));
      appHbLog_('LINE', '請負業務の当日通知', '送れませんでした。1時間後に送り直します');
    }
  } finally { lock.releaseLock(); }
}

function ukeoiMessage_(fresh, month, today) {
  const yen = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '円';
  const d = new Date(today.replace(/-/g, '/') + ' 12:00:00 +0900');
  const dayText = Number(today.slice(5, 7)) + '月' + Number(today.slice(8)) + '日（' + '日月火水木金土'[Number(Utilities.formatDate(d, 'Asia/Tokyo', 'u')) % 7] + '）';
  const total = fresh.reduce((s, x) => s + x.amount, 0), mTotal = month.reduce((s, x) => s + x.amount, 0);
  const mDays = new Set(month.filter(x => x.lines.length).map(x => x.day)).size, mon = Number(today.slice(5, 7));
  const lineText = l => l.name + (l.raw ? '　' + l.raw : '');
  const alt = '📄 請負業務（' + dayText + '）' + [...new Set(fresh.map(x => x.store).filter(Boolean))].join('・') + '　' + yen(total);
  const text = '📄 本日の請負業務\n📅 ' + dayText + '\n' + fresh.map(x => '\n🏪 ' + (x.store || '店舗の記入なし') + '\n' + x.lines.map(l => '・' + lineText(l) + (l.check ? '\n　⚠️' + l.check : '')).join('\n')).join('\n') +
    '\n\n本日 ' + yen(total) + '\n' + mon + '月の累計 ' + yen(mTotal) + '（' + mDays + '日）';
  const bubble = flexCard_({ title: '本日の請負業務', icon: '📄', color: FLEX_C_.ok, sub: dayText,
    nums: [{ n: yen(total), label: '本日' }, { n: yen(mTotal), label: mon + '月の累計（' + mDays + '日）' }],
    secs: fresh.map(x => ({ title: '🏪 ' + (x.store || '店舗の記入なし'), items: x.lines.map(l => ({ t: lineText(l), s: l.check ? '⚠️ ' + l.check : '' })) })),
    buttons: [{ label: '月別で見る', go: 'ukeoi' }] });
  return { alt: alt, text: text, bubble: bubble };
}
