/***************************************************************
 * ★ 請負業務・施設外就労の請求書（管理者だけ）
 *  ・もとのデータ（src）
 *      ukeoi …「請負報告」シート（請負業務.gs の ukeoiAll_）。請求先ごとに、内容と単価でまとめる
 *      jigai …「施設外実績記録表」シート。就労先ごとに、時間 × 人数 × 時給 で計算し、日ごとの内訳を2枚目に付ける
 *  ・画面：#/admin/ukeoi-inv・#/admin/jigai-inv → 内容を確かめて直す → プレビュー → 発行
 *  ・発行：番号（請負 U年月-連番、施設外 S年月-連番）を付け、PDFを 福祉ボット2／請求書／yyyy年MM月 に保存し、「請負請求書」シートに1行残す
 *  ・同じ月・同じ請求先は1通だけ。出し直すときは、前の分を取り消してから（番号・PDF・行は残す）
 *  ・発行者・振込先・請求先・消費税の設定はスクリプトプロパティ UKEOI_INV_CONF（公開リポジトリに書かない）
 ***************************************************************/
const UKEOI_INV_SHEET_ = '請負請求書';
const UKEOI_INV_HEAD_ = ['請求書番号', '対象月', '請求先ID', '請求先', '発行日', '支払期限', '税抜額', '消費税', '請求額（税込）', '報告の合計', '状態', '入金日', 'PDF', '明細', '発行した人', '発行日時'];
const ukeoiInvTxt_ = s => "'" + String(s == null ? '' : s);         // 数式・日付に化けないように、文字として書く
const ukeoiInvYen_ = n => (n < 0 ? '-' : '') + '¥' + String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const ukeoiInvYmd_ = v => v instanceof Date ? Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd') : String(v == null ? '' : v).trim();
const ukeoiInvJp_ = ymd => { const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? m[1] + '年' + Number(m[2]) + '月' + Number(m[3]) + '日' : ''; };

const UKEOI_INV_SRC_ = { ukeoi: { pre: 'U', title: '請負業務' }, jigai: { pre: 'S', title: '施設外就労' } };
const ukeoiInvSrc_ = s => UKEOI_INV_SRC_[s] ? s : 'ukeoi';
/** 保存してある設定そのまま。請負の請求先・税は一番上、施設外は jigai の中。請求元・振込先・期限は共通 */
function ukeoiInvRaw_() {
  try { return JSON.parse(prop_('UKEOI_INV_CONF') || 'null'); } catch (e) { return null; }
}
/** その種類で使う設定（まだなら null） */
function ukeoiInvConf_(src) {
  const c = ukeoiInvRaw_(), own = c && (src === 'jigai' ? c.jigai : c);
  if (!own || !(own.clients || []).length) return null;
  return { issuer: c.issuer, bank: c.bank, note: c.note, due: c.due, tax: own.tax, clients: own.clients };
}

/** 設定の保存。請負内容の割り当ては、二重請求にならない形だけを受け付ける */
function appUkeoiInvConfSave_(c, src) {
  src = ukeoiInvSrc_(src);
  const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n || 100);
  const is = c.issuer || {};
  const regNo = s(is.regNo).normalize('NFKC').toUpperCase().replace(/[^T0-9]/g, '');
  const out = {
    issuer: { name: s(is.name), rep: s(is.rep), zip: s(is.zip, 10), addr: s(is.addr), tel: s(is.tel, 20), regNo: regNo, tanto: s(is.tanto, 30) },
    bank: s(c.bank, 300), note: s(c.note, 300), tax: c.tax === 'ex' ? 'ex' : c.tax === 'in' ? 'in' : '',
    due: ['1-31', '1-10', '1-15', '1-20', '1-25', '2-31', ''].indexOf(c.due) >= 0 ? c.due : '1-31',
    clients: (c.clients || []).slice(0, 20).map((x, i) => ({ id: s(x.id, 20) || 'c' + Date.now().toString(36) + i, name: s(x.name), hon: x.hon === '様' ? '様' : '御中', zip: s(x.zip, 10), addr: s(x.addr), kinds: (x.kinds || []).map(k => s(k)).filter(Boolean), company: s(x.company) })).filter(x => x.name)
  };
  if (!out.issuer.name) throw new Error('請求元の名称を入れてください');
  if (out.issuer.regNo && !/^T\d{13}$/.test(out.issuer.regNo)) throw new Error('登録番号は T と13桁の数字です（今は数字 ' + out.issuer.regNo.replace(/\D/g, '').length + '桁）');
  if (!out.tax) throw new Error((src === 'jigai' ? '時給' : '報告の金額') + 'が「税込」か「税抜」かを選んでください');
  if (!out.clients.length) throw new Error('請求先を1つ以上入れてください');
  if (new Set(out.clients.map(x => x.id)).size !== out.clients.length) throw new Error('請求先のデータが重なっています。画面を開き直してください');
  if (src === 'jigai') {
    const co = {};
    out.clients.forEach(x => {
      delete x.kinds;
      if (!x.company) throw new Error('「' + x.name + '」の、記録に書いている企業名を入れてください');
      const k = jigaiInvCo_(x.company); if (co[k]) throw new Error('企業名「' + x.company + '」が2つの請求先に入っています'); co[k] = 1;
    });
  } else out.clients.forEach(x => { delete x.company; });
  if (src === 'ukeoi' && out.clients.filter(x => !x.kinds.length).length > 1) throw new Error('請求先が2つ以上あるときは、どの請負内容をどこに請求するかを選んでください（選ばなくてよいのは1つだけです）');
  const seen = {};
  if (src === 'ukeoi') out.clients.forEach(x => x.kinds.forEach(k => { if (seen[k]) throw new Error('「' + k + '」が2つの請求先に入っています'); seen[k] = 1; }));
  // もう片方の種類の設定は、そのまま残す
  const old = ukeoiInvRaw_() || {}, all = { issuer: out.issuer, bank: out.bank, note: out.note, due: out.due, tax: old.tax || '', clients: old.clients || [], jigai: old.jigai || null };
  if (src === 'jigai') all.jigai = { tax: out.tax, clients: out.clients }; else { all.tax = out.tax; all.clients = out.clients; }
  const json = JSON.stringify(all);
  if (json.length > 8000) throw new Error('設定が長すぎます');
  const rates = src === 'jigai' && c.rates ? jigaiRatesClean_(c.rates) : null;
  PROPS_.setProperty('UKEOI_INV_CONF', json);
  if (rates) { PROPS_.setProperty('JIGAI_RATES', JSON.stringify(rates)); JIGAI_RATES_CACHE_ = null; }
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
      if (r.dup) { if (d && hit.indexOf(d) < 0) hit.push(d); return; }   // 二重送信の2件目は請求に入れない（注意書きだけ出す）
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

/* ===== 施設外就労 ===== */
/**
 * 1人1時間あたりの金額。[この日から, 円] を新しい順に。タイムシートと請求書の両方で使う
 *  設定画面で直すとスクリプトプロパティ JIGAI_RATES に入り、そちらを使う（下は最初の値＝福岡県の最低賃金の改定日と額）
 *  日付で持つのは、時給が変わっても、変わる前の月を作り直したときに金額が変わらないようにするため
 */
const JIGAI_RATES_DEF_ = [['2026-10-04', 1114], ['2025-11-16', 1057], ['2000-01-01', 992]];
let JIGAI_RATES_CACHE_ = null;
function jigaiRates_() {
  if (JIGAI_RATES_CACHE_) return JIGAI_RATES_CACHE_;
  let r = null; try { r = JSON.parse(prop_('JIGAI_RATES') || 'null'); } catch (e) {}
  return (JIGAI_RATES_CACHE_ = r && r.length ? r : JIGAI_RATES_DEF_);
}
/** その日（Date か yyyy-MM-dd）の時給 */
function jigaiHourly_(d) {
  const day = d instanceof Date ? Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM-dd') : String(d), r = jigaiRates_();
  return (r.find(x => day >= x[0]) || r[r.length - 1])[1];
}
function jigaiRatesClean_(list) {
  const out = (list || []).map(x => [String(x[0] || '').trim(), Number(String(x[1] == null ? '' : x[1]).normalize('NFKC').replace(/[,円\s]/g, ''))]).filter(x => x[0] || x[1]);
  if (!out.length) throw new Error('時給を1つ以上入れてください');
  out.forEach(x => { if (!/^\d{4}-\d{2}-\d{2}$/.test(x[0])) throw new Error('時給の「いつから」の日付を入れてください'); if (!(x[1] > 0 && x[1] < 100000)) throw new Error('時給の金額を確認してください'); });
  if (new Set(out.map(x => x[0])).size !== out.length) throw new Error('時給の「いつから」に同じ日付が2つあります');
  return out.sort((a, b) => b[0].localeCompare(a[0])).slice(0, 20);
}
/** 企業名の書き方のちがい（㈱・株式会社・空白）をそろえる */
function jigaiInvCo_(s) { return String(s || '').normalize('NFKC').replace(/\(株\)|株式会社|\s/g, ''); }

/** 「施設外実績記録表」のその月の記録。A日時 B企業 C作業 D実施日 E開始 F終了 G休憩 H職員 I職員時間 J参加者 K就業時間 */
function jigaiInvRecs_(ym) {
  const sh = getSS_().getSheetByName('施設外実績記録表');
  if (!sh) throw new Error('「施設外実績記録表」シートがありません');
  if (sh.getLastRow() < 2) return [];
  const day = v => { if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd'); const m = String(v || '').match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/); return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : ''; };
  const min = v => { const t = v instanceof Date ? Utilities.formatDate(v, 'Asia/Tokyo', 'HH:mm') : String(v || ''); const m = t.match(/(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  return sh.getRange(2, 1, sh.getLastRow() - 1, 11).getValues().map(r => ({
    company: String(r[1] || '').trim(), work: String(r[2] || '').trim(), day: day(r[3]), start: min(r[4]), end: min(r[5]), rest: r[6] === '' || r[6] == null ? 0 : Number(r[6]),
    names: [...new Set(String(r[9] || '').split(/[,、]/).map(x => x.trim().replace(/^[A-Za-zＡ-Ｚ]\s*[.．]/, '').replace(/[\s　]/g, '')).filter(Boolean))].sort(), said: Number(r[10]) || 0
  })).filter(x => x.day && (!ym || x.day.slice(0, 7) === ym));
}

/** 就労先ごとの明細案。金額＝1日ごとに（時間×その日の時給を四捨五入）×人数（タイムシートと同じ計算） */
function jigaiInvDrafts_(ym, conf) {
  const hm = m => Math.floor(m / 60) + ':' + ('0' + m % 60).slice(-2);
  const left = {}, recs = jigaiInvRecs_(ym).sort((a, b) => a.day.localeCompare(b.day));   // 同じ日の中は、シートの上から順のまま
  const drafts = conf.clients.map(c => ({ client: c, notes: [], slots: {} }));
  recs.forEach(r => {
    let d = r.company ? drafts.find(x => jigaiInvCo_(x.client.company) === jigaiInvCo_(r.company)) : null;
    if (!r.company && drafts.length === 1) { d = drafts[0]; d.notes.push({ day: r.day, t: '企業名が空欄です（' + d.client.name + 'の分として計算）' }); }
    if (!d) { const k = r.company || '企業名の記入なし'; left[k] = (left[k] || 0) + 1; return; }
    const k = r.day + '|' + r.start + '|' + r.end;
    (d.slots[k] = d.slots[k] || []).push(r);
  });
  return { left: Object.keys(left).map(k => ({ name: k, count: left[k] })), drafts: drafts.map(d => {
    const days = {}, detail = [], map = {}; let same = 0;
    // 作業内容が空欄の日は、その月のほかの記録と同じ作業とみなす
    const usual = ([].concat(...Object.keys(d.slots).map(k => d.slots[k])).find(x => x.work) || {}).work || '施設外就労';
    Object.keys(d.slots).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).forEach(k => {
      const g = d.slots[k], r = g[g.length - 1], note = t => d.notes.push({ day: r.day, t: t });
      // 同じ日・同じ時間の記録が重なっていたら、1回分だけ請求する（最後の記録を使う）
      if (g.length > 1) { if (g.some(x => x.names.join() !== r.names.join())) note('同じ時間の記録が' + g.length + '件あり、参加者が違います（最後の記録の「' + r.names.join('・') + '」' + r.names.length + '人で計算）'); else same += g.length - 1; }
      if (days[r.day]) note('同じ日に、時間の違う記録があります（両方を足しています）');
      days[r.day] = 1;
      if (r.start == null || r.end == null || r.end <= r.start) { note('開始・終了の時間が正しくないため、請求に入っていません'); return; }
      if (!r.names.length) { note('参加者が空欄のため、請求に入っていません'); return; }
      let h = (r.end - r.start) / 60;
      // 休憩は「0.5」＝時間、「30」＝分 と読む。それ以外は書きまちがいとみなす
      if (r.rest) {
        const q = r.rest > 0 && r.rest <= 1.5 ? r.rest : r.rest >= 10 && r.rest <= 120 ? r.rest / 60 : 0;
        if (q && q < h) h -= q; else note('休憩時間の記入「' + r.rest + '」が正しくないようです（休憩なしで計算）');
      }
      h = Math.round(h * 100) / 100;
      if (r.said && Math.abs(r.said - h) > 0.06) note('記録の就業時間（' + r.said + '時間）と、開始・終了からの計算（' + h + '時間）が違います');
      const n = r.names.length, rate = jigaiHourly_(r.day), per = Math.round(h * rate), amount = per * n, work = r.work || usual;
      detail.push({ day: r.day, start: hm(r.start), end: hm(r.end), hours: h, people: n, rate: rate, amount: amount });
      // 1日の時間ごとに「1人分の日給 × 延べ人数」の行にする（端数が出ず、タイムシートの日給と同じになる）
      const mk = work + '|' + h + '|' + per, m = map[mk] = map[mk] || { name: work + '（1日' + h + '時間）', qty: 0, price: per, amount: 0 };
      m.qty += n; m.amount += amount;
    });
    if (same) d.notes.push({ day: '', t: '同じ内容の記録が' + same + '件重なっています（1回分だけ計算）' });
    const raw = detail.reduce((a, x) => a + x.amount, 0);
    if (drafts.length === 1 && detail.length) {
      const ts = appJigaiSheetData_(ym).totalYen;
      if (ts !== raw) d.notes.push({ day: '', t: '「施設外タイムシート」の合計（' + ts.toLocaleString() + '円）と違います。タイムシートも渡すときは、記録を直してそろえてください' });
    }
    return { clientId: d.client.id, raw: raw, days: Object.keys(detail.reduce((o, x) => { o[x.day] = 1; return o; }, {})).length, notes: d.notes, detail: detail,
      lines: Object.keys(map).map(k => map[k]).map(m => ({ name: m.name, qty: m.qty, unit: '人', price: m.price, amount: m.amount, rate: 10 })) };
  }) };
}

function ukeoiInvDraftsOf_(src, ym, conf) {
  return src === 'jigai' ? jigaiInvDrafts_(ym, conf) : ukeoiInvDrafts_(ukeoiAll_().filter(r => r.day.slice(0, 7) === ym), conf);
}

/** 画面用：設定・その月の明細案・これまでの請求書 */
function appUkeoiInv_(ym, src) {
  src = ukeoiInvSrc_(src);
  const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym))) ym = today.slice(0, 7);
  const conf = ukeoiInvConf_(src), old = ukeoiInvRaw_(), kinds = {};
  if (src === 'jigai') jigaiInvRecs_('').forEach(r => { if (r.company) kinds[r.company] = 1; });
  else ukeoiAll_().forEach(r => r.lines.forEach(l => kinds[l.name] = 1));
  let corp = {}; try { corp = (JSON.parse(prop_('KASAN_CONF') || '{}').corp) || {}; } catch (e) {}
  const res = { src: src, ym: ym, today: today, conf: conf, base: old ? { issuer: old.issuer, bank: old.bank, note: old.note, due: old.due } : null, rates: jigaiRates_(), kinds: Object.keys(kinds), corp: { name: corp.name || '', rep: corp.rep || '', addr: corp.addr || '', tel: corp.tel || '' },
    invoices: ukeoiInvList_().filter(x => x.no.charAt(0) === UKEOI_INV_SRC_[src].pre).reverse(), drafts: [], left: [] };
  if (conf) {
    const d = ukeoiInvDraftsOf_(src, ym, conf);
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
  const src = ukeoiInvSrc_(d.src), conf = ukeoiInvConf_(src);
  if (!conf) throw new Error('先に請求書の設定を保存してください');
  const v = ukeoiInvClean_(d, conf);
  v.title = UKEOI_INV_SRC_[src].title;
  // 発行時点の記録の合計を残し、あとから記録が増えた・直されたときに画面で気づけるようにする
  const dr = ukeoiInvDraftsOf_(src, v.ym, conf).drafts.find(x => x.clientId === v.client.id), raw = dr.raw;
  if (dr.detail && v.calc.sum === raw) v.detail = dr.detail;      // 金額を手で直したときは、合わない内訳を付けない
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
    const pre = UKEOI_INV_SRC_[src].pre + v.ym.replace('-', '') + '-';
    const no = pre + ('0' + (list.filter(x => x.no.indexOf(pre) === 0).reduce((a, x) => Math.max(a, Number(x.no.slice(pre.length)) || 0), 0) + 1)).slice(-2);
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
    if (v.detail) ukeoiInvDetail_(ss.insertSheet('内訳'), v, conf, no);
    SpreadsheetApp.flush();
    const url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=pdf&size=A4&portrait=true&scale=' + (rows > 38 ? 4 : 2) +
      '&sheetnames=false&printtitle=false&pagenumbers=false&gridlines=false&fzr=false&horizontal_alignment=CENTER&top_margin=0.6&bottom_margin=0.5&left_margin=0.6&right_margin=0.6' + (v.detail ? '' : '&gid=' + sh.getSheetId());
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
  L.push(['']); L.push(['件名：' + v.title + '（' + monthText + '）', { size: 11 }]); L.push(['下記のとおりご請求申し上げます。']);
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

/** 2枚目：日ごとの内訳（施設外就労）。利用者の名前は載せず、人数だけにする */
function ukeoiInvDetail_(sh, v, conf, no) {
  const T = ukeoiInvTxt_, al = ['left', 'center', 'right', 'right', 'right', 'right'], n = v.detail.length;
  [130, 150, 70, 90, 80, 110].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  sh.setHiddenGridlines(true);
  const put = (r, vals, bold, bg) => vals.forEach((x, i) => { const g = sh.getRange(r, i + 1); g.setValue(T(x)).setFontSize(10).setFontWeight(bold ? 'bold' : 'normal').setHorizontalAlignment(al[i]).setVerticalAlignment('middle'); if (bg) g.setBackground(bg); });
  sh.getRange(1, 1, 1, 6).merge(); sh.getRange(1, 1).setValue(T('内訳　' + v.title + '（' + v.ym.slice(0, 4) + '年' + Number(v.ym.slice(5, 7)) + '月分）')).setFontSize(14).setFontWeight('bold').setHorizontalAlignment('left').setVerticalAlignment('middle');
  sh.setRowHeight(1, 34);
  sh.getRange(2, 1, 1, 6).merge(); sh.getRange(2, 1).setValue(T('請求書番号：' + no + '　　' + v.client.name + '　' + v.client.hon + '　　金額は' + (conf.tax === 'ex' ? '税抜' : '税込'))).setFontSize(10).setFontWeight('normal').setHorizontalAlignment('left').setVerticalAlignment('middle');
  put(4, ['実施日', '就業時間', '時間', '時給', '人数', '金額'], true, '#eef2ee');
  v.detail.forEach((x, i) => { const w = '日月火水木金土'[new Date(x.day + 'T00:00:00Z').getUTCDay()]; put(5 + i, [Number(x.day.slice(5, 7)) + '月' + Number(x.day.slice(8)) + '日（' + w + '）', x.start + ' 〜 ' + x.end, x.hours, ukeoiInvYen_(x.rate), x.people + '人', ukeoiInvYen_(x.amount)]); sh.setRowHeight(5 + i, 23); });
  const sum = f => Math.round(v.detail.reduce((a, x) => a + f(x), 0) * 100) / 100;
  put(5 + n, ['合計', n + '回', sum(x => x.hours), '', '延べ' + sum(x => x.people) + '人', ukeoiInvYen_(sum(x => x.amount))], true, '#eef2ee');
  sh.getRange(4, 1, n + 2, 6).setBorder(true, true, true, true, true, true, '#888888', SpreadsheetApp.BorderStyle.SOLID);
  if (sh.getMaxRows() > n + 6) sh.deleteRows(n + 7, sh.getMaxRows() - n - 6);
  if (sh.getMaxColumns() > 6) sh.deleteColumns(7, sh.getMaxColumns() - 6);
}
