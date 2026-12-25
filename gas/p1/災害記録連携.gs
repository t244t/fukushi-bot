/***************************************************************
 * ★ 災害情報記録簿との連携（福祉ボットくんに追加するファイル）
 *
 *  【スクリプトプロパティ】（プロジェクトの設定 → スクリプトプロパティ）
 *   KIROKU_API_URL … 記録簿のウェブアプリのURL（https://script.google.com/macros/s/…/exec）
 *   KIROKU_API_KEY … 記録簿のスクリプトプロパティと同じ合言葉
 *
 *  【できること】
 *   ・LINEで「災害状況」と送る → 今の警報・雨量・筑肥線を返す（だれでも）
 *   ・LINEで「災害レポート」と送る → 今日0時から今までの経過報告を作ってURLを返す（管理者だけ）
 *       「災害レポート 2026/12/05」→ 12/5 0時から今まで
 *       「災害レポート 2026/12/05 2026/12/06」→ 12/5 0時から12/6 23:59まで
 *   ・kirokuWatch（10分ごと）→ 最大警戒レベルが変わったら管理者にカードで知らせる
 *   ・アプリの「糸島の防災情報」から、状況を記録できる（写真つき）→ 記録簿の「記録」タブに入る
 *       appApi_ の switch に次の2行を足してください（'kiroku' の case の近く）：
 *         case 'kirokuOptions': res = kirokuApiOptions_(); break;
 *         case 'kirokuAdd':     if (me.role === 'member') throw new Error('スタッフだけが使えます'); res = kirokuApiAdd_(body('data') || {}, body('files') || [], me); break;
 *       kirokuSetupWatch をエディタから1回実行すると、10分ごとのトリガーが入ります
 ***************************************************************/

function kirokuCall_(params) {
  const url = prop_('KIROKU_API_URL'), key = prop_('KIROKU_API_KEY');
  if (!url || !key) throw new Error('スクリプトプロパティ KIROKU_API_URL / KIROKU_API_KEY が未設定です');
  const q = Object.keys(params).map(k => k + '=' + encodeURIComponent(params[k] == null ? '' : params[k])).join('&');
  const res = UrlFetchApp.fetch(url + '?key=' + encodeURIComponent(key) + '&' + q, { muteHttpExceptions: true, followRedirects: true });
  let j;
  try { j = JSON.parse(res.getContentText()); } catch (e) {
    const head = res.getContentText().replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150);
    throw new Error('記録簿から正しい応答がありません（HTTP ' + res.getResponseCode() + '）：' + head);
  }
  if (!j.ok) throw new Error(j.error || '記録簿でエラーが起きました');
  return j;
}

/** LINEの文字を見て、災害記録の操作なら返事をして true を返す（doPostMain_ から呼ぶ） */
function kirokuHandleText_(userId, text) {
  const t = String(text || '').trim();
  if (/^(災害状況|災害情報|今の状況)$/.test(t)) {
    let msg;
    try { msg = kirokuCall_({ action: 'status' }).text; }
    catch (e) { msg = '⚠ 災害情報を取得できませんでした：' + e.message; }
    sendTextMessage(userId, msg);
    return true;
  }
  if (/^災害レポート/.test(t)) {
    if (adminIds.indexOf(userId) < 0) { sendTextMessage(userId, '⚠ レポートの作成は管理者だけが使えます。'); return true; }
    const p = kirokuReportPeriod_(t);
    try {
      const r = kirokuCall_({ action: 'report', start: p.start, end: p.end });
      kirokuFillFacility_(r.url, p.start, p.end);
      mitoshiFill_(r.url, p.end);
      sendTextMessage(userId, '📄 災害対応の経過報告を作りました（' + p.start + ' ～ ' + (p.end || '現在') + '）\n' +
        '内容を確認して、必要なところを直してください。\n' + r.url);
    } catch (e) {
      sendTextMessage(userId, '⚠ レポートを作れませんでした：' + e.message);
    }
    return true;
  }
  return false;
}

/** 「災害レポート [開始日] [終了日]」から期間を決める */
function kirokuReportPeriod_(t) {
  const d = (String(t).match(/\d{4}\/\d{1,2}\/\d{1,2}/g) || []);
  const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd');
  return { start: (d[0] || today) + ' 00:00', end: d[1] ? d[1] + ' 23:59' : '' };
}

/** 最大警戒レベルが変わったら管理者に知らせる（10分ごとのトリガーで実行） */
function kirokuWatch() {
  let s;
  try { s = kirokuCall_({ action: 'status' }); } catch (e) { Logger.log('災害記録：' + e.message); return; }
  const props = PropertiesService.getScriptProperties();
  const prev = props.getProperty('KIROKU_LAST_LEVEL');
  const now = String(s.maxLevel || 0);
  props.setProperty('KIROKU_LAST_LEVEL', now);
  if (prev === null || prev === now) return;   // 初回は覚えるだけ
  const lv = Number(now), up = lv > Number(prev);
  const color = lv >= 5 ? '#000000' : lv === 4 ? '#8e24aa' : lv === 3 ? FLEX_C_.err : lv === 2 ? FLEX_C_.warn : FLEX_C_.ok;
  const title = lv ? '警戒レベル' + lv + (up ? 'に上がりました' : 'に下がりました') : '警戒レベルの付く情報が解除されました';
  const secs = s.areas.map(a => ({ title: a.name + (a.level ? '（' + a.level + '）' : ''), color: a.level ? color : FLEX_C_.ink,
    items: [{ t: a.warnings, s: (a.rain1h !== '' && a.rain1h != null ? '1時間雨量 ' + a.rain1h + 'mm・24時間 ' + a.rain24h + 'mm　' : '') + (a.reportAt ? '気象庁発表 ' + a.reportAt : '') }] }));
  if (s.line) secs.push({ title: s.line.name, items: [{ t: s.line.status }] });
  sendAdminFlex_('⚠️' + title, flexCard_({ title: title, icon: '⚠️', color: color, secs: secs,
    note: '施設の体制と対応を、災害情報記録簿の「記録」タブに残してください',
    buttons: [{ label: '記録簿を開く', url: s.sheetUrl }, { label: '糸島の防災情報', go: 'bosai' }] }), s.text);
}

/** エディタから1回実行：kirokuWatch を10分ごとに動かす */
function kirokuSetupWatch() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'kirokuWatch').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('kirokuWatch').timeBased().everyMinutes(10).create();
  kirokuWatch();
}

/** GitHub Pages アプリ用（appApi_ の switch に case を足したときに使う） */
function kirokuApiStatus_() { return kirokuCall_({ action: 'status' }); }
function kirokuApiReport_(start, end) {
  const r = kirokuCall_({ action: 'report', start: start || '', end: end || '' });
  kirokuFillFacility_(r.url, start, end);
  mitoshiFill_(r.url, end);   // この先の見通し（気象庁の予報・積雪の図）
  return r;
}

/***************************************************************
 * ★ 経過報告の「4. 施設の対応」に、福祉ボットの記録を自動で入れる
 *   ・出勤・通所の状況（日ごと：スタッフ・利用者の人数、欠席・遅刻・早退の連絡）
 *   ・安否確認の回答（期間内の最後の回答で数える。無事以外は名前も）
 *   ・送迎の予定（日ごとの件数と、欠席の連絡があった人）
 *  入れられなかったときもレポートはそのまま使える（動作ログに残す）
 ***************************************************************/
function kirokuFillFacility_(url, startText, endText) {
  try {
    const tz = 'Asia/Tokyo';
    const parse = t => t ? Utilities.parseDate(String(t).replace(/-/g, '/'), tz, 'yyyy/MM/dd HH:mm') : new Date();
    const start = parse(startText), end = endText ? parse(endText) : new Date();
    const ymd = d => Utilities.formatDate(d, tz, 'yyyy-MM-dd'), md = d => Utilities.formatDate(d, tz, 'M/d') + '（' + '日月火水木金土'[Number(Utilities.formatDate(d, tz, 'u')) % 7] + '）';
    // 日の一覧（最大14日）
    const days = [];
    for (let d = new Date(start); d <= end && days.length < 14; d = new Date(d.getTime() + 864e5)) days.push(new Date(d));
    // 打刻（スタッフ＝「ログ」、利用者＝「利用者ログ」）
    const per = {}; days.forEach(d => per[ymd(d)] = { staff: {}, member: {}, notes: [] });
    appAttendLogSheets_().forEach(sh => {
      const member = /利用者/.test(sh.getName()), last = sh.getLastRow();
      if (last < 2) return;
      const n = Math.min(4000, last - 1);
      sh.getRange(last - n + 1, 1, n, 4).getValues().forEach(r => {
        const t = r[3] instanceof Date ? r[3] : new Date(String(r[3]).replace(' ', 'T'));
        if (isNaN(t.getTime()) || t < start || t > end) return;
        const o = per[ymd(t)]; if (!o) return;
        const name = String(r[1] || '').trim(), log = String(r[2] || '');
        if (/^【連絡】/.test(log)) o.notes.push(Utilities.formatDate(t, tz, 'H:mm') + ' ' + name + '：' + log.replace(/^【連絡】/, ''));
        else if (/出勤|テレワーク/.test(log)) (member ? o.member : o.staff)[name] = 1;
      });
    });
    // 安否確認（期間内の各人の最後の回答）
    const safe = {};
    const sl = getSS_().getSheetByName('安否確認ログ');
    if (sl && sl.getLastRow() >= 2) sl.getRange(2, 1, Math.min(2000, sl.getLastRow() - 1), 4).getValues().forEach(r => {
      const t = r[0] instanceof Date ? r[0] : null; if (!t || t < start || t > end) return;
      const k = String(r[2] || r[1]); if (!safe[k] || safe[k].t < t) safe[k] = { t, st: String(r[3] || '') };
    });
    // 送迎の予定
    let sg = []; try { sg = appSougeiRows_().filter(x => x.on); } catch (e) {}

    const doc = DocumentApp.openByUrl(url), body = doc.getBody();
    let idx = -1;
    for (let i = 0; i < body.getNumChildren(); i++) { const el = body.getChild(i); if (el.getType() === DocumentApp.ElementType.PARAGRAPH && /^4\. 施設の対応/.test(el.asParagraph().getText())) { idx = i + 1; break; } }
    if (idx < 0) return;
    const head = '#1f3864', ink = '#1f2328';
    const h2 = t => { const p = body.insertParagraph(idx++, t).setHeading(DocumentApp.ParagraphHeading.HEADING2); p.editAsText().setItalic(false).setBold(true).setFontSize(12).setForegroundColor(ink); return p; };
    const note = t => { const p = body.insertParagraph(idx++, t); p.editAsText().setItalic(true).setFontSize(8).setForegroundColor('#666666'); return p; };
    const table = (rows, widths) => {
      const t = body.insertTable(idx++, rows); t.setBorderColor('#c9d1dc');
      for (let r = 0; r < t.getNumRows(); r++) for (let c = 0; c < t.getRow(r).getNumCells(); c++) {
        const cell = t.getCell(r, c).setPaddingTop(4).setPaddingBottom(4).setPaddingLeft(6).setPaddingRight(6);
        cell.editAsText().setItalic(false).setFontSize(9).setForegroundColor(r ? ink : '#ffffff').setBold(!r);
        if (!r) cell.setBackgroundColor(head);
      }
      (widths || []).forEach((w, i) => w && t.setColumnWidth(i, w));
      return t;
    };
    h2('出勤・通所の状況（福祉ボットの打刻から）');
    table([['日付', 'スタッフ', '利用者', '欠席・遅刻・早退などの連絡']].concat(days.map(d => {
      const o = per[ymd(d)];
      return [md(d), Object.keys(o.staff).length + '人', Object.keys(o.member).length + '人', o.notes.length ? o.notes.join('\n') : 'なし'];
    })), [80, 60, 60]);
    note('手書きの出勤簿で運用している日は、打刻がないため0人と出ます。');
    const names = Object.keys(safe);
    if (names.length) {
      h2('安否確認の回答（福祉ボット）');
      const by = {}; names.forEach(n => (by[safe[n].st] = by[safe[n].st] || []).push(n));
      const order = ['怪我あり', '連絡不可', '避難中', '無事です'].concat(Object.keys(by).filter(k => ['怪我あり', '連絡不可', '避難中', '無事です'].indexOf(k) < 0));
      const t = table([['回答', '人数', '名前']].concat(order.filter(k => by[k]).map(k => [k, by[k].length + '人', k === '無事です' ? '（省略）' : by[k].join('、')])), [80, 50]);
      for (let r = 1; r < t.getNumRows(); r++) if (/怪我|連絡不可/.test(t.getCell(r, 0).getText())) t.getRow(r).getCell(0).setBackgroundColor('#ffe0db');
      note('期間内に回答した人の、最後の回答で数えています。');
    }
    if (sg.length) {
      h2('送迎の予定（福祉ボット）');
      table([['日付', '送迎の予定', '欠席の連絡があった人']].concat(days.map(d => {
        const wd = '日月火水木金土'[Number(Utilities.formatDate(d, tz, 'u')) % 7];
        const list = sg.filter(x => x.days.indexOf(wd) >= 0);
        const ab = list.filter(x => per[ymd(d)].notes.some(nt => nt.indexOf(x.name) >= 0 && /欠席/.test(nt))).map(x => x.name);
        return [md(d), list.length ? list.length + '件（迎え' + list.filter(x => x.kind === '迎え').length + '・送り' + list.filter(x => x.kind === '送り').length + '）' : 'なし', ab.length ? Array.from(new Set(ab)).join('、') : '－'];
      })), [80, 150]);
    }
    try { body.editAsText().setFontFamily('BIZ UDPGothic'); } catch (e) {}
    doc.saveAndClose();
  } catch (e) {
    try { appHbLog_('エラー', '経過報告', '施設の対応を入れられませんでした：' + e.message); } catch (x) {}
  }
}

/** 【確認用】エディタから実行して、記録簿とつながるか確かめる */
function kirokuTest() { Logger.log(JSON.stringify(kirokuCall_({ action: 'status' }), null, 2)); }

/** 記録簿へPOST（写真つきの記録など） */
function kirokuPost_(payload) {
  const url = prop_('KIROKU_API_URL'), key = prop_('KIROKU_API_KEY');
  if (!url || !key) throw new Error('スクリプトプロパティ KIROKU_API_URL / KIROKU_API_KEY が未設定です');
  const res = UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', payload: JSON.stringify(Object.assign({ key: key }, payload)), muteHttpExceptions: true, followRedirects: true });
  let j;
  try { j = JSON.parse(res.getContentText()); } catch (e) { throw new Error('記録簿から正しい応答がありません（HTTP ' + res.getResponseCode() + '）。記録簿のGASを「新しいデプロイ」したか確かめてください'); }
  if (!j.ok) throw new Error(j.error || '記録簿でエラーが起きました');
  return j;
}
/** アプリの入力画面用：選択肢と最近の記録 */
function kirokuApiOptions_() { return kirokuCall_({ action: 'options' }); }
/** アプリからの記録（data は記録タブの見出し名がキー、files は [{b64, mime}]） */
function kirokuApiAdd_(data, files, me) {
  // 直す・消す・報告書を消すも、この窓口でまとめて受ける（_op で切り替え）
  const op = data && data._op;
  if (op === 'delete') {
    if (me.role !== 'admin' && String(data._who || '') !== String(me.name || '')) throw new Error('消せるのは、記録した本人か管理者だけです');
    return kirokuPost_({ action: 'delete', no: data._no });
  }
  if (op === 'trashReport') { if (me.role !== 'admin') throw new Error('報告書を消せるのは管理者だけです'); return kirokuPost_({ action: 'trashReport', url: data._url }); }
  if (op === 'update') {
    const u = Object.assign({}, data); delete u._op; delete u._no; delete u._keep;
    const r0 = kirokuPost_({ action: 'update', no: data._no, data: u, files: (files || []).slice(0, 6), keep: data._keep || [] });
    return { message: r0.message, no: r0.no };
  }
  const d = Object.assign({}, data);
  if (!d['記録者']) d['記録者'] = (me && me.name) || '';
  if (!d['情報源']) d['情報源'] = '現地での目視';
  const r = kirokuPost_({ action: 'add', data: d, files: (files || []).slice(0, 6) });
  return { message: r.message, no: r.no };
}