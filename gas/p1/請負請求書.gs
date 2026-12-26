/***************************************************************
 * ★ 請負業務の請求書（管理者だけ）
 *  ・もとのデータ：「請負報告」シート（請負業務.gs の ukeoiAll_）。月ごと・請求先ごとに、内容と単価でまとめる
 *  ・画面：#/admin/ukeoi-inv → 内容を確かめて直す → プレビュー → 発行
 *  ・発行：番号 U年月-連番 を付け、PDFを 福祉ボット2／請求書／yyyy年MM月 に保存し、「請負請求書」シートに1行残す
 *  ・同じ月・同じ請求先は1通だけ。出し直すときは、前の分を取り消してから（番号・PDF・行は残す）
 *  ・発行者・振込先・請求先・消費税の設定はスクリプトプロパティ UKEOI_INV_CONF（公開リポジトリに書かない）
 ***************************************************************/
const UKEOI_INV_SHEET_ = '請負請求書';
const UKEOI_INV_HEAD_ = ['請求書番号', '対象月', '請求先ID', '請求先', '発行日', '支払期限', '税抜額', '消費税', '請求額（税込）', '報告の合計', '状態', '入金日', 'PDF', '明細', '発行した人', '発行日時'];
const ukeoiInvTxt_ = s => "'" + String(s == null ? '' : s);         // 数式・日付に化けないように、文字として書く
const ukeoiInvYen_ = n => (n < 0 ? '-' : '') + '¥' + String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const ukeoiInvYmd_ = v => v instanceof Date ? Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd') : String(v == null ? '' : v).trim();
const ukeoiInvJp_ = ymd => { const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? m[1] + '年' + Number(m[2]) + '月' + Number(m[3]) + '日' : ''; };

function ukeoiInvConf_() {
  try { return JSON.parse(prop_('UKEOI_INV_CONF') || 'null'); } catch (e) { return null; }
}

/** 設定の保存。請負内容の割り当ては、二重請求にならない形だけを受け付ける */
function appUkeoiInvConfSave_(c) {
  const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n || 100);
  const is = c.issuer || {};
  const regNo = s(is.regNo).normalize('NFKC').toUpperCase().replace(/[^T0-9]/g, '');
  const out = {
    issuer: { name: s(is.name), rep: s(is.rep), zip: s(is.zip, 10), addr: s(is.addr), tel: s(is.tel, 20), regNo: regNo, tanto: s(is.tanto, 30) },
    bank: s(c.bank, 300), note: s(c.note, 300), tax: c.tax === 'ex' ? 'ex' : c.tax === 'in' ? 'in' : '',
    due: ['1-31', '1-10', '1-15', '1-20', '1-25', '2-31', ''].indexOf(c.due) >= 0 ? c.due : '1-31',
    clients: (c.clients || []).slice(0, 20).map((x, i) => ({ id: s(x.id, 20) || 'c' + Date.now().toString(36) + i, name: s(x.name), hon: x.hon === '様' ? '様' : '御中', zip: s(x.zip, 10), addr: s(x.addr), kinds: (x.kinds || []).map(k => s(k)).filter(Boolean) })).filter(x => x.name)
  };
  if (!out.issuer.name) throw new Error('請求元の名称を入れてください');
  if (out.issuer.regNo && !/^T\d{13}$/.test(out.issuer.regNo)) throw new Error('登録番号は T と13桁の数字です（今は数字 ' + out.issuer.regNo.replace(/\D/g, '').length + '桁）');
  if (!out.tax) throw new Error('報告の金額が「税込」か「税抜」かを選んでください');
  if (!out.clients.length) throw new Error('請求先を1つ以上入れてください');
  if (new Set(out.clients.map(x => x.id)).size !== out.clients.length) throw new Error('請求先のデータが重なっています。画面を開き直してください');
  if (out.clients.filter(x => !x.kinds.length).length > 1) throw new Error('請求先が2つ以上あるときは、どの請負内容をどこに請求するかを選んでください（選ばなくてよいのは1つだけです）');
  const seen = {};
  out.clients.forEach(x => x.kinds.forEach(k => { if (seen[k]) throw new Error('「' + k + '」が2つの請求先に入っています'); seen[k] = 1; }));
  const json = JSON.stringify(out);
  if (json.length > 8000) throw new Error('設定が長すぎます');
  PROPS_.setProperty('UKEOI_INV_CONF', json);
  return { message: '請求書の設定を保存しました', conf: out };
}

function ukeoiInvList_() {
  const sh = getSS_().getSheetByName(UKEOI_INV_SHEET_);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, UKEOI_INV_HEAD_.length).getValues().map((r, i) => ({
    row: i + 2, no: String(r[0]).trim(), ym: ukeoiInvYmd_(r[1]).slice(0, 7), clientId: String(r[2]), client: String(r[3]), date: ukeoiInvYmd_(r[4]), due: ukeoiInvYmd_(r[5]),
    net: Number(r[6]) || 0, tax: Number(r[7]) || 0, total: Number(r[8]) || 0, raw: Number(r[9]) || 0, st: String(r[10]), paid: ukeoiInvYmd_(r[11]), url: String(r[12])
  })).filter(x => x.no);
}

/** 支払期限：'1-31' ＝ 翌月末、'1-10' ＝ 翌月10日、'2-31' ＝ 翌々月末 */
function ukeoiInvDue_(ym, rule) {
  const m = String(rule || '').match(/^(\d)-(\d+)$/);
  if (!m) return '';
  const y = Number(ym.slice(0, 4)), mo = Number(ym.slice(5, 7)) - 1 + Number(m[1]);
  const last = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, mo, Math.min(Number(m[2]), last))).toISOString().slice(0, 10);
}

/** 1か月分の報告を、請求先ごとの明細案にする */
function ukeoiInvDrafts_(reports, conf) {
  const drafts = conf.clients.map(c => ({ client: c, map: {}, raw: 0, days: {}, notes: [] }));
  const rest = drafts.find(d => !d.client.kinds.length);
  const left = {};
  reports.slice().sort((a, b) => a.day.localeCompare(b.day)).forEach(r => {
    const hit = [];
    r.lines.forEach(l => {
      const d = drafts.find(x => x.client.kinds.indexOf(l.name) >= 0) || rest;
      if (!d) { left[l.name] = (left[l.name] || 0) + (l.amount || 0); return; }
      if (hit.indexOf(d) < 0) hit.push(d);
      if (l.amount == null) { d.notes.push({ day: r.day, t: l.name + '：金額が分からないため、請求に入っていません（記入：' + (l.raw || '空欄') + '）' }); return; }
      if (l.check) d.notes.push({ day: r.day, t: l.name + '：' + l.check });
      else if (l.guess) d.notes.push({ day: r.day, t: l.name + '：内容が空欄のため、単価から推定しています' });
      const price = l.qty ? Math.round(l.amount / l.qty * 100) / 100 : '';
      const k = l.name + '|' + price;
      const g = d.map[k] = d.map[k] || { name: l.name, qty: 0, price: price, amount: 0, units: {} };
      g.qty += l.qty || 0; g.amount += l.amount; g.units[l.unit] = (g.units[l.unit] || 0) + 1;
      d.raw += l.amount; d.days[r.day] = 1;
    });
    r.notes.filter(n => n !== '請負内容の記入なし').forEach(n => hit.forEach(d => d.notes.push({ day: r.day, t: n })));
  });
  return { left: Object.keys(left).map(k => ({ name: k, amount: left[k] })), drafts: drafts.map(d => ({
    clientId: d.client.id, raw: d.raw, days: Object.keys(d.days).length, notes: d.notes,
    lines: Object.keys(d.map).map(k => d.map[k]).sort((a, b) => b.amount - a.amount).map(g => {
      const unit = Object.keys(g.units).filter(Boolean).sort((a, b) => g.units[b] - g.units[a])[0] || '';
      const ok = g.price !== '' && Math.round(g.qty * g.price) === g.amount;   // 数量×単価が合わないときは、単価を書かず金額だけにする
      return { name: g.name, qty: g.qty || '', unit: g.qty ? unit : '', price: ok ? g.price : '', amount: g.amount, rate: 10 };
    })
  })) };
}

/** 画面用：設定・その月の明細案・これまでの請求書 */
function appUkeoiInv_(ym) {
  const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym))) ym = today.slice(0, 7);
  const all = ukeoiAll_(), conf = ukeoiInvConf_();
  const kinds = {}; all.forEach(r => r.lines.forEach(l => kinds[l.name] = 1));
  let corp = {}; try { corp = (JSON.parse(prop_('KASAN_CONF') || '{}').corp) || {}; } catch (e) {}
  const res = { ym: ym, today: today, conf: conf, kinds: Object.keys(kinds), corp: { name: corp.name || '', rep: corp.rep || '', addr: corp.addr || '', tel: corp.tel || '' },
    invoices: ukeoiInvList_().reverse(), drafts: [], left: [] };
  if (conf) {
    const d = ukeoiInvDrafts_(all.filter(r => r.day.slice(0, 7) === ym), conf);
    const end = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);
    res.drafts = d.drafts; res.left = d.left; res.date = end < today ? end : today; res.due = ukeoiInvDue_(ym, conf.due);
  }
  return res;
}

/** 消費税：税率ごとに1回だけ端数処理（切り捨て）。税込・税抜のどちらでも */
function ukeoiInvCalc_(lines, mode) {
  const by = {};
  lines.forEach(l => by[l.rate] = (by[l.rate] || 0) + l.amount);
  const cut = n => n < 0 ? Math.ceil(n) : Math.floor(n);
  const rates = Object.keys(by).map(Number).sort((a, b) => b - a).map(r => {
    const tax = mode === 'ex' ? cut(by[r] * r / 100) : cut(by[r] * r / (100 + r));
    return { rate: r, sum: by[r], tax: tax };
  });
  const sum = lines.reduce((a, l) => a + l.amount, 0), tax = rates.reduce((a, x) => a + x.tax, 0);
  return { rates: rates, sum: sum, tax: tax, net: mode === 'ex' ? sum : sum - tax, total: mode === 'ex' ? sum + tax : sum };
}

function ukeoiInvClean_(d, conf) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(d.ym))) throw new Error('対象の月が正しくありません');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.date))) throw new Error('発行日を入れてください');
  if (d.due && !/^\d{4}-\d{2}-\d{2}$/.test(String(d.due))) throw new Error('支払期限の日付が正しくありません');
  if (d.due && d.due < d.date) throw new Error('支払期限が発行日より前になっています');
  const client = conf.clients.find(c => c.id === d.clientId);
  if (!client) throw new Error('請求先が見つかりません。画面を開き直してください');
  const num = v => v === '' || v == null ? '' : Number(v);
  const lines = (d.lines || []).slice(0, 40).map(l => {
    const o = { name: String(l.name || '').trim().slice(0, 60), qty: num(l.qty), unit: String(l.unit || '').trim().slice(0, 6), price: num(l.price), amount: num(l.amount), rate: Number(l.rate) };
    if (o.qty !== '' && o.price !== '') o.amount = Math.round(o.qty * o.price);
    return o;
  }).filter(l => l.name || l.amount);
  if (!lines.length) throw new Error('明細がありません');
  lines.forEach(l => {
    if (!l.name) throw new Error('品目が空欄の行があります');
    if (l.amount === '' || !isFinite(l.amount) || (l.qty !== '' && !isFinite(l.qty)) || (l.price !== '' && !isFinite(l.price))) throw new Error('「' + l.name + '」の数量・単価・金額を確認してください');
    l.amount = Math.round(l.amount);
    if ([10, 8, 0].indexOf(l.rate) < 0) throw new Error('「' + l.name + '」の税率を確認してください');
  });
  const calc = ukeoiInvCalc_(lines, conf.tax);
  if (calc.total <= 0) throw new Error('請求額が0円以下です');
  return { ym: d.ym, date: d.date, due: d.due || '', note: String(d.note || '').trim().slice(0, 300), client: client, lines: lines, calc: calc };
}

/** 発行（final）またはプレビュー */
function appUkeoiInvMake_(d, final, me) {
  const conf = ukeoiInvConf_();
  if (!conf) throw new Error('先に請求書の設定を保存してください');
  const v = ukeoiInvClean_(d, conf);
  if (!final) {
    const b = ukeoiInvPdf_(v, conf, '（プレビュー）').setName('請求書_プレビュー.pdf');
    return { files: [{ name: b.getName(), b64: Utilities.base64Encode(b.getBytes()) }] };
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('ほかの処理と重なりました。少し待ってからもう一度お試しください');
  try {
    const list = ukeoiInvList_();
    const cur = list.find(x => x.ym === v.ym && x.clientId === v.client.id && x.st !== '取消');
    if (cur) throw new Error('この月の請求書は発行済みです（' + cur.no + '）。出し直すときは、先に取り消してください');
    const pre = 'U' + v.ym.replace('-', '') + '-';
    const no = pre + ('0' + (list.filter(x => x.no.indexOf(pre) === 0).reduce((a, x) => Math.max(a, Number(x.no.slice(pre.length)) || 0), 0) + 1)).slice(-2);
    // 発行時点の報告の合計を残し、あとから報告が増えた・直されたときに画面で気づけるようにする
    const raw = ukeoiInvDrafts_(ukeoiAll_().filter(r => r.day.slice(0, 7) === v.ym), conf).drafts.find(x => x.clientId === v.client.id).raw;
    const blob = ukeoiInvPdf_(v, conf, no).setName('請求書_' + no + '_' + v.client.name.replace(/[\\/:*?"<>|]/g, '_') + '.pdf');
    const dir = getOrCreateFolder(getOrCreateFolder(appPdfRoot_(), '請求書'), v.ym.slice(0, 4) + '年' + v.ym.slice(5, 7) + '月');
    const file = dir.createFile(blob);
    try {
      const ss = getSS_();
      let sh = ss.getSheetByName(UKEOI_INV_SHEET_);
      if (!sh) { sh = ss.insertSheet(UKEOI_INV_SHEET_, ss.getSheets().length); sh.getRange(1, 1, 1, UKEOI_INV_HEAD_.length).setValues([UKEOI_INV_HEAD_]).setFontWeight('bold'); sh.setFrozenRows(1); }
      const T = ukeoiInvTxt_;
      sh.getRange(sh.getLastRow() + 1, 1, 1, UKEOI_INV_HEAD_.length).setValues([[T(no), T(v.ym), T(v.client.id), T(v.client.name), T(v.date), T(v.due), v.calc.net, v.calc.tax, v.calc.total, raw,
        '発行済', '', file.getUrl(), T(JSON.stringify(v.lines)), T(me.name || ''), T(Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm'))]]);
      SpreadsheetApp.flush();
    } catch (e) { file.setTrashed(true); throw e; }
    return { message: '請求書 ' + no + ' を発行しました', no: no, url: file.getUrl(), files: [{ name: blob.getName(), b64: Utilities.base64Encode(blob.getBytes()) }] };
  } finally { lock.releaseLock(); }
}

/** 状態の変更：入金済／発行済（入金の取り消し）／取消 */
function appUkeoiInvSet_(no, st, paid) {
  if (['発行済', '入金済', '取消'].indexOf(st) < 0) throw new Error('状態が正しくありません');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('ほかの処理と重なりました。少し待ってからもう一度お試しください');
  try {
    const x = ukeoiInvList_().find(i => i.no === no);
    if (!x) throw new Error('請求書が見つかりません：' + no);
    if (x.st === '取消') throw new Error('この請求書は取り消し済みです');
    if (st === '取消' && x.st === '入金済') throw new Error('入金済みの請求書は取り消せません。先に「入金を取り消す」を押してください');
    if (st === '入金済' && !/^\d{4}-\d{2}-\d{2}$/.test(String(paid))) throw new Error('入金日を入れてください');
    getSS_().getSheetByName(UKEOI_INV_SHEET_).getRange(x.row, 11, 1, 2).setValues([[st, st === '入金済' ? ukeoiInvTxt_(paid) : '']]);
    if (st === '取消') { try { const f = DriveApp.getFileById((x.url.match(/[-\w]{25,}/) || [])[0]); f.setName('【取消】' + f.getName()); } catch (e) { Logger.log('PDFの名前：' + e.message); } }
    return { message: st === '入金済' ? no + ' を入金済みにしました' : st === '取消' ? no + ' を取り消しました' : no + ' の入金を取り消しました' };
  } finally { lock.releaseLock(); }
}

/** 請求書のPDF。一時スプレッドシートに書いて書き出し、すぐに捨てる */
function ukeoiInvPdf_(v, conf, no) {
  const ss = SpreadsheetApp.create('請求書_作成中_' + Date.now());
  try {
    const sh = ss.getSheets()[0];
    const rows = ukeoiInvDraw_(sh, v, conf, no);
    SpreadsheetApp.flush();
    const url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=pdf&size=A4&portrait=true&scale=' + (rows > 38 ? 4 : 2) +
      '&sheetnames=false&printtitle=false&pagenumbers=false&gridlines=false&fzr=false&horizontal_alignment=CENTER&top_margin=0.6&bottom_margin=0.5&left_margin=0.6&right_margin=0.6&gid=' + sh.getSheetId();
    const r = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (r.getResponseCode() !== 200 || !/pdf/i.test(String(r.getBlob().getContentType()))) throw new Error('PDFを作れませんでした（' + r.getResponseCode() + '）。少し待ってからもう一度お試しください');
    return r.getBlob();
  } finally { try { DriveApp.getFileById(ss.getId()).setTrashed(true); } catch (e) { Logger.log('一時ファイル：' + e.message); } }
}

function ukeoiInvDraw_(sh, v, conf, no) {
  const T = ukeoiInvTxt_, yen = ukeoiInvYen_, is = conf.issuer, ink = '#222222', line = '#888888', pale = '#eef2ee';
  const split = (s, n) => { const o = []; s = String(s || ''); while (s) { o.push(s.slice(0, n)); s = s.slice(n); } return o; };
  const has8 = v.lines.some(l => l.rate === 8), monthText = v.ym.slice(0, 4) + '年' + Number(v.ym.slice(5, 7)) + '月分';
  [270, 60, 50, 90, 110, 60].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  sh.setHiddenGridlines(true);
  const put = (r, c, n, text, o) => {
    o = o || {}; const g = sh.getRange(r, c, 1, n);
    if (n > 1) g.merge();
    g.setValue(T(text)).setFontSize(o.size || 10).setFontWeight(o.bold ? 'bold' : 'normal').setHorizontalAlignment(o.al || 'left').setVerticalAlignment('middle').setFontColor(ink);
    if (o.bg) g.setBackground(o.bg);
    if (o.under) g.setBorder(null, null, true, null, null, null, ink, SpreadsheetApp.BorderStyle.SOLID);
    return g;
  };
  put(1, 1, 6, '請　求　書', { size: 20, bold: true, al: 'center' }); sh.setRowHeight(1, 46);
  // 左：請求先・件名・金額　右：番号・日付・請求元
  const L = [], R = [];
  if (v.client.zip) L.push(['〒' + v.client.zip.replace(/^〒/, '')]);
  split(v.client.addr, 28).forEach(x => L.push([x]));
  split(v.client.name, 20).forEach((x, i, a) => L.push([x + (i === a.length - 1 ? '　' + v.client.hon : ''), { size: 14, bold: true, under: i === a.length - 1 }]));
  L.push(['']); L.push(['件名：請負業務（' + monthText + '）', { size: 11 }]); L.push(['下記のとおりご請求申し上げます。']);
  R.push(['請求書番号：' + no]); R.push(['発行日：' + ukeoiInvJp_(v.date)]); R.push(['']);
  split(is.name, 19).forEach(x => R.push([x, { size: 11, bold: true }]));
  if (is.rep) split(is.rep, 21).forEach(x => R.push([x]));
  if (is.zip) R.push(['〒' + is.zip.replace(/^〒/, '')]);
  split(is.addr, 21).forEach(x => R.push([x]));
  if (is.tel) R.push(['TEL：' + is.tel]);
  if (is.regNo) R.push(['登録番号：' + is.regNo]);
  if (is.tanto) R.push(['担当：' + is.tanto]);
  let r = 2;
  const n = Math.max(L.length, R.length);
  for (let i = 0; i < n; i++) { if (L[i]) put(r + i, 1, 2, L[i][0], L[i][1]); if (R[i]) put(r + i, 4, 3, R[i][0], R[i][1]); sh.setRowHeight(r + i, L[i] && L[i][1] && L[i][1].size === 14 ? 30 : 21); }
  r += n;
  sh.setRowHeight(r, 10); r++;
  put(r, 1, 1, 'ご請求金額（税込）', { size: 12, bold: true, bg: pale }); put(r, 2, 3, yen(v.calc.total) + ' -', { size: 17, bold: true, al: 'center', bg: pale });
  put(r, 5, 2, v.due ? 'お支払期限\n' + ukeoiInvJp_(v.due) : '', { al: 'center', bg: pale }).setWrap(true);
  sh.getRange(r, 1, 1, 6).setBorder(true, null, true, null, null, null, ink, SpreadsheetApp.BorderStyle.SOLID); sh.setRowHeight(r, 42); r++;
  sh.setRowHeight(r, 12); r++;
  // 明細
  const top = r;
  ['品目', '数量', '単位', '単価', conf.tax === 'ex' ? '金額（税抜）' : '金額（税込）', '税率'].forEach((h, i) => put(r, i + 1, 1, h, { bold: true, al: 'center', bg: pale }));
  sh.setRowHeight(r, 26); r++;
  const num = x => x === '' ? '' : String(x).replace(/^(-?\d+)/, m => m.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
  const body = v.lines.map(l => [l.name + (l.rate === 8 ? ' ※' : ''), num(l.qty), l.unit, l.price === '' ? '' : num(l.price), num(l.amount), l.rate ? l.rate + '%' : '対象外']);
  while (body.length < 8) body.push(['', '', '', '', '', '']);
  body.forEach(b => { b.forEach((x, i) => put(r, i + 1, 1, x, { al: ['left', 'right', 'center', 'right', 'right', 'center'][i] })); sh.getRange(r, 1).setWrap(true); sh.setRowHeight(r, b[0].length > 20 ? 36 : 25); r++; });
  sh.getRange(top, 1, r - top, 6).setBorder(true, true, true, true, true, true, line, SpreadsheetApp.BorderStyle.SOLID);
  // 合計（税率ごとの対象額と消費税）
  const tot = [], c = v.calc;
  if (conf.tax === 'ex') tot.push(['小計（税抜）', yen(c.sum)]);
  c.rates.forEach(x => {
    if (!x.rate) { tot.push(['対象外', yen(x.sum)]); return; }
    tot.push([x.rate + '%対象（' + (conf.tax === 'ex' ? '税抜' : '税込') + '）', yen(x.sum)]);
    tot.push([(conf.tax === 'ex' ? '' : 'うち') + '消費税（' + x.rate + '%）', yen(x.tax)]);
  });
  tot.push(['合計（税込）', yen(c.total), true]);
  const t0 = r;
  tot.forEach(x => { put(r, 3, 2, x[0], { bold: x[2], bg: x[2] ? pale : '' }); put(r, 5, 2, x[1], { al: 'right', bold: x[2], bg: x[2] ? pale : '' }); sh.setRowHeight(r, 24); r++; });
  sh.getRange(t0, 3, r - t0, 4).setBorder(true, true, true, true, true, true, line, SpreadsheetApp.BorderStyle.SOLID);
  if (has8) { put(r, 1, 6, '※は軽減税率（8%）の対象です。', { size: 9 }); r++; }
  sh.setRowHeight(r, 12); r++;
  const box = (h, text) => {
    if (!text) return;
    put(r, 1, 6, h, { bold: true, bg: pale }); r++;
    String(text).split(/\r?\n/).reduce((a, x) => a.concat(x ? split(x, 46) : ['']), []).forEach(x => { put(r, 1, 6, x); sh.setRowHeight(r, 20); r++; });
  };
  box('お振込先', conf.bank); box('備考', v.note);
  if (sh.getMaxRows() > r) sh.deleteRows(r + 1, sh.getMaxRows() - r);
  if (sh.getMaxColumns() > 6) sh.deleteColumns(7, sh.getMaxColumns() - 6);
  return r;
}
