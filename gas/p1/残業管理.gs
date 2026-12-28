/***************************************************************
 * ★ 残業の見える化（管理者だけ。画面 #/admin/overtime）
 *  ・新しい入力はなし。スタッフの打刻から、法定の時間外（1日8時間・週40時間を超えた分）を計算する
 *  ・もとにするデータ（上が優先）
 *      1. 「氏名出勤簿」シート（今月分。管理者が直した時刻・休憩も反映される）
 *      2. 「残業用控え」シート（月替わりで出勤簿を空にする前に、ここへ写しておく）
 *      3. 打刻の「ログ」シート（控えができる前の月。出勤簿で直した内容は入らない）
 *  ・休憩が空の日は、6時間を超えたときだけ標準の休憩（設定。既定60分）を引く
 *  ・日付をまたいだ退勤（朝5時まで）は、前の日の退勤として数える
 *  ・設定はスクリプトプロパティ OT_CONF（画面の「設定」から保存する）
 ***************************************************************/
const OT_KEEP_ = '残業用控え';
const OT_KEEP_HEAD_ = ['日付', '氏名', '出勤', '退勤', '休憩', '控えた日時'];
const OT_CONF_DEFAULT_ = { month: 45, year: 360, week: 40, rest: 60, hol: -1, ex: [] };

const otKey_ = s => String(s || '').replace(/[\s　]/g, '');
const otJstYmd_ = t => new Date(t.getTime() + 9 * 3600000).toISOString().slice(0, 10);
const otShiftYm_ = (ym, n) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
const otShiftDay_ = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const otWday_ = d => new Date(d + 'T00:00:00Z').getUTCDay();
/** 「9:05」「09:05:00」→ 分。時刻でなければ null */
function otMin_(s) { const m = String(s == null ? '' : s).trim().match(/^(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; }
/** 休憩：「1.00」「0.75」（時間）・「1:00」・「60」（分）→ 分。空なら null */
function otRest_(s) {
  const t = String(s == null ? '' : s).trim();
  if (!t) return null;
  if (/^\d{1,2}:\d{2}/.test(t)) return otMin_(t);
  const n = parseFloat(t);
  return isNaN(n) || n < 0 ? null : Math.round(n >= 10 ? n : n * 60);
}

function otConf_() {
  let c = {};
  try { c = JSON.parse(prop_('OT_CONF', '{}')) || {}; } catch (e) {}
  return Object.assign({}, OT_CONF_DEFAULT_, c);
}
function otConfSave_(c) {
  const num = (v, lo, hi, name) => { const n = Number(v); if (v === '' || v == null || isNaN(n) || n < lo || n > hi) throw new Error(name + 'は ' + lo + '〜' + hi + ' で入れてください'); return n; };
  const o = {
    month: num(c.month, 1, 45, '月の上限'), year: num(c.year, 1, 360, '年の上限'),
    week: Number(c.week) === 44 ? 44 : 40, rest: num(c.rest, 0, 180, '標準の休憩'),
    hol: num(c.hol, -1, 6, '法定休日'), ex: (Array.isArray(c.ex) ? c.ex : []).map(String).slice(0, 200)
  };
  PROPS_.setProperty('OT_CONF', JSON.stringify(o));
  return { message: '設定を保存しました' };
}

/** 日付をまたいだ退勤を、前の日につなぐ。days = { 'yyyy-MM-dd': { in, out, rest, away, src } }（時刻は分） */
function otJoinNight_(days) {
  Object.keys(days).sort().forEach(d => {
    const x = days[d];
    if (x.in != null || x.out == null || x.out > 300) return;
    const p = days[otShiftDay_(d, -1)];
    if (p && p.in != null && p.out == null) { p.out = x.out + 1440; delete days[d]; }
  });
  return days;
}

/** 1人分の計算（日ごと）。時間はすべて分 */
function otCalc_(days, conf, today) {
  const out = [];
  let wk = '', base = 0;
  Object.keys(days).sort().forEach(d => {
    const x = days[d], w = otWday_(d), week = otShiftDay_(d, -w); // 週は日曜はじまり
    if (week !== wk) { wk = week; base = 0; }
    const r = { d, in: x.in, out: x.out, rest: 0, work: 0, ot: 0, hol: 0, src: x.src };
    if (x.in == null && x.out == null) return;
    if (x.in == null || x.out == null) { r.miss = d === today && x.in != null ? 'now' : 'miss'; out.push(r); return; }
    const end = x.out < x.in ? x.out + 1440 : x.out, span = end - x.in;
    r.rest = x.rest != null ? x.rest : Math.max(span > 360 ? conf.rest : 0, x.away || 0);
    r.work = Math.max(0, span - r.rest);
    if (w === conf.hol) r.hol = r.work;
    else {
      const daily = Math.max(0, r.work - 480), normal = r.work - daily;
      const over = Math.max(0, base + normal - Math.max(base, conf.week * 60));
      base += normal;
      r.ot = daily + over; r.wk = over;
    }
    out.push(r);
  });
  return out;
}

/** 出勤簿（スタッフ用の書式）の行を読む → { ym, rows:[{ d, in, out, rest }] }。利用者用の書式なら null */
function otBookRows_(sh) {
  const rg = sh.getRange('A2:I41'), v = rg.getDisplayValues(), top = sh.getRange('A2').getValue();
  if (String(v[8][8]).trim() === '往') return null;
  let ym = '';
  if (top instanceof Date) ym = otJstYmd_(top).slice(0, 7);
  else { const m = String(top).match(/(\d{4})\D+(\d{1,2})/); if (m) ym = m[1] + '-' + ('0' + m[2]).slice(-2); }
  if (!ym) return { ym: '', rows: [] };
  const rows = [];
  v.slice(9).forEach(r => {
    const m = String(r[0]).match(/(\d{1,2})\D*$/);
    if (!m) return;
    const o = { d: ym + '-' + ('0' + m[1]).slice(-2), in: otMin_(r[2]), out: otMin_(r[3]), rest: otRest_(r[5]), rawIn: r[2], rawOut: r[3], rawRest: r[5] };
    if (o.in != null || o.out != null) rows.push(o);
  });
  return { ym, rows };
}

/** 月替わりで出勤簿を空にする前に、時刻と休憩を控えておく（appBookRolloverSheet_ から呼ぶ） */
function otKeep_(book, name) {
  const b = otBookRows_(book);
  if (!b || !b.rows.length) return;
  const ss = getSS_();
  let sh = ss.getSheetByName(OT_KEEP_);
  if (!sh) {
    sh = ss.insertSheet(OT_KEEP_, ss.getSheets().length);
    sh.getRange(1, 1, 1, OT_KEEP_HEAD_.length).setValues([OT_KEEP_HEAD_]).setFontWeight('bold'); sh.setFrozenRows(1);
  }
  const at = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm');
  sh.getRange(sh.getLastRow() + 1, 1, b.rows.length, 6).setNumberFormat('@').setValues(b.rows.map(r => [r.d, name, r.rawIn, r.rawOut, r.rawRest, at]));
}

/** 管理者：指定した月の一覧（年度の月別と、平均を出すための前の6か月も返す） */
function appOvertime_(ym) {
  if (appAttendTest_()) throw new Error('テストモード（LINE_MUTE=1）では表示できません。スクリプトプロパティ ATTEND_LOG_SS_ID を設定してください');
  const today = otJstYmd_(new Date()), now = today.slice(0, 7);
  ym = /^\d{4}-\d{2}$/.test(ym || '') && ym <= now ? ym : now;
  const fy = Number(ym.slice(5, 7)) >= 4 ? Number(ym.slice(0, 4)) : Number(ym.slice(0, 4)) - 1;
  const from = otShiftYm_(fy + '-04', -6), start = otShiftDay_(from + '-01', -7);
  const conf = otConf_(), ss = appPunchSS_();

  // だれがスタッフか：「スタッフ一覧」の所属区分を優先し、なければ打刻側の「メンバー」
  const users = appCached_('users', appUserMap_), nameOf = {}, memberKey = {};
  const ms = ss.getSheetByName('メンバー');
  if (ms && ms.getLastRow() >= 2) ms.getRange(2, 1, ms.getLastRow() - 1, 3).getValues().forEach(r => {
    const id = String(r[0] || '').trim(), n = String(r[1] || '').trim(), u = users[id] || {};
    if (!n) return;
    if (id) nameOf[id] = n;
    memberKey[otKey_(n)] = u.kubun ? u.kubun === '利用者' : String(r[2] || '').trim() === '利用者';
  });
  const ppl = {};
  const person = n => { const k = otKey_(n); if (!k || memberKey[k]) return null; return ppl[k] || (ppl[k] = { name: n, days: {} }); };

  // 3. 打刻ログ
  const lg = ss.getSheetByName('ログ');
  if (lg && lg.getLastRow() >= 2) {
    const last = lg.getLastRow(), cnt = Math.min(30000, last - 1), by = {};
    lg.getRange(last - cnt + 1, 1, cnt, 4).getValues().forEach(r => {
      const t = r[3] instanceof Date ? r[3] : new Date(String(r[3]).trim().replace(' ', 'T') + (/[Z+]/.test(String(r[3])) ? '' : '+09:00'));
      if (isNaN(t.getTime()) || !r[2]) return;
      const d = otJstYmd_(t);
      if (d < start) return;
      const p = person(nameOf[String(r[0] || '').trim()] || String(r[1] || '').trim());
      if (!p) return;
      const k = otKey_(p.name) + '|' + d;
      (by[k] = by[k] || { p, d, logs: [] }).logs.push({ t, log: String(r[2]).trim() });
    });
    Object.keys(by).forEach(k => {
      const x = by[k], s = appAttendSummarize_(x.logs);
      if (s.inTime || s.outTime) x.p.days[x.d] = { in: otMin_(s.inTime), out: otMin_(s.outTime), rest: null, away: s.outTime ? s.awayMin : 0, src: 'log' };
    });
  }
  // 2. 控え
  const kp = getSS_().getSheetByName(OT_KEEP_);
  if (kp && kp.getLastRow() >= 2) kp.getRange(2, 1, kp.getLastRow() - 1, 5).getDisplayValues().forEach(r => {
    if (r[0] < start) return;
    const p = person(r[1]);
    if (p) p.days[r[0]] = { in: otMin_(r[2]), out: otMin_(r[3]), rest: otRest_(r[4]), src: 'keep' };
  });
  // 1. 今の出勤簿
  ss.getSheets().forEach(sh => {
    const n = sh.getName();
    if (!/出勤簿$/.test(n)) return;
    const p = person(n.replace(/出勤簿$/, '').trim());
    if (!p) return;
    const b = otBookRows_(sh);
    if (!b) { delete ppl[otKey_(p.name)]; return; } // 利用者用の書式の人は数えない
    b.rows.forEach(r => { if (r.d >= start) p.days[r.d] = { in: r.in, out: r.out, rest: r.rest, src: 'book' }; });
  });

  const people = Object.keys(ppl).map(k => {
    const list = otCalc_(otJoinNight_(ppl[k].days), conf, today), m = {};
    list.forEach(r => {
      const q = r.d.slice(0, 7);
      if (q < from) return;
      const s = m[q] = m[q] || { ot: 0, hol: 0, work: 0, days: 0, miss: 0 };
      s.ot += r.ot; s.hol += r.hol; s.work += r.work; s.days++; if (r.miss === 'miss') s.miss++;
    });
    return { name: ppl[k].name, m, days: list.filter(r => r.d.slice(0, 7) === ym) };
  }).filter(p => Object.keys(p.m).length).sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  return { ym, fy, today, conf, people };
}
