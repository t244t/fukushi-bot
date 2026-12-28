/***************************************************************
 * ★ ホームの「新着のお知らせ」に出す、題名と中身の要点
 *  ・天候・連絡メール・災害・感染症：シートに残っている本文から作る（appFeedSum_）
 *  ・福岡市・福岡県の新着：本文が無いので、リンク先のページの最初の説明文をシートの「概要」列に残す（appFeedSumFillAll_）
 *      福岡市の新着の定期実行（T_saveRssData）に相乗り。読めなかったページは次の回に読み直す
 *  ・うまく作れないときは空にして、もとの題名だけを出す（中身を作り変えない・AIは使わない）
 ***************************************************************/
const FEED_SUM_NONE_ = '－';     // 「読んだが説明文が無かった」印（何度も読みに行かないため）
const feedHalf_ = s => String(s || '').replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
const feedCut_ = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

/** { t: 題名（空ならもとの題名）, s: 要点, due: 締切, k: 同じ案件・同じ種類をまとめる鍵, prev: 引き継いだ前の情報 } */
function appFeedSum_(id, title, raw, tag, date) {
  try {
    const text = feedHalf_(raw).replace(/\r\n?/g, '\n');
    if (id === 'weather') return feedSumWeather_(title, text);
    if (id === 'shogai' || id === 'chingin') return feedSumMail_(title, text, date);
    if (id === 'disaster') {
      const name = (text.match(/災害名称[：:]\s*([^\n]+)/) || [])[1] || (tag && tag !== '不明' ? tag : '');
      return { t: name ? feedCut_(name.trim() + '　被災状況の報告', 60) : '', s: feedCut_(title + (/被害がない場合でも/.test(text) ? '。被害がない場合も報告が必要です' : ''), 110) };
    }
    if (id === 'kansen') return { t: '', s: feedCut_(text.split('\n').map(x => x.replace(/^・/, '').trim()).filter(Boolean).slice(0, 2).join('／'), 110) };
    return { t: '', s: text.trim() === FEED_SUM_NONE_ ? '' : feedCut_(text, 110) };
  } catch (e) { return { t: '', s: '' }; }
}

function feedSumWeather_(title, text) {
  text = text.split('■■■')[0];
  // 注警報メール：「■福岡地方　（継続）大雪注意報、（解除）雷注意報」
  const gai = (text.match(/■概要\s*\n([\s\S]*?)(?=\n\s*■|$)/) || [])[1];
  if (gai !== undefined) {
    const area = (title.match(/【(.+?)】/) || [])[1] || '';
    const block = area ? (text.split('■' + area)[1] || '').split('■')[0] : '';
    const on = [], off = [];
    let m; const re = /（([^（）]+)）\s*([^、。（）\s]+)/g;
    while ((m = re.exec(block))) (/解除/.test(m[1]) ? off : on).push(m[2]);
    // 特別警報・警報・注意報ごとにまとめる（重いものを先に）
    const pack = list => ['特別警報', '警報', '注意報'].map(k => { const x = list.filter(n => n.endsWith(k) && !(k === '警報' && n.endsWith('特別警報'))).map(n => n.slice(0, -k.length)); return x.length ? x.join('・') + ' ' + k : ''; })
      .concat(list.filter(n => !/(警報|注意報)$/.test(n))).filter(Boolean).join('／');
    const head = on.length ? pack(on) : off.length ? pack(off) + ' を解除' : '';
    return { k: '注警報' + area, t: head ? feedCut_(area + '：' + head, 80) : '', s: feedCut_((on.length && off.length ? '【解除】' + pack(off) + '　' : '') + gai.replace(/\n/g, ''), 130) };
  }
  // 気象情報：「福岡県気象解説情報（大雪）　第９号」→ 発表日時 → 見出し文
  const lines = text.split('\n').map(x => x.trim());
  const i = lines.findIndex(x => /第\s*\d+\s*号$/.test(x) && !/^【/.test(x));
  if (i >= 0) {
    const rest = lines.slice(i + 1), j = rest.findIndex(x => /発表$/.test(x)), body = [];
    for (const x of rest.slice(j + 1)) { if (/^[［■]/.test(x)) break; if (x) body.push(x); else if (body.length) break; }
    const kind = x => x.replace(/\s+/g, '').replace(/第\d+号$/, ''), pv = text.replace(/\n/g, '').match(/「([^「」]+)」を引き継/);
    return { k: kind(lines[i]), prev: pv ? kind(pv[1]) : '', t: feedCut_(lines[i].replace(/\s+/g, ' '), 80), s: feedCut_(body.join(''), 130) };
  }
  return { k: String(title).trim(), t: '', s: feedCut_(lines.filter(x => x && !/^【.*】|https?:|^（/.test(x)).join('　'), 110) };
}

/** 転送した人の署名・ヘッダー（Subject: まで）を外した本文 */
function feedMailBody_(text) {
  const k = text.search(/^(Subject|件名)\s*[:：]/m);
  if (k < 0) return text;
  const r = text.slice(k), e = r.search(/\n[ \t　]*\n/);
  return e >= 0 ? r.slice(e).trim() : text;
}

/** 「12/28(月)」「令和8年12月28日」「2026年12月31日」→ yyyy-MM-dd。年が無ければ、届いた日より後の一番近い年 */
function feedYmd_(s, received) {
  const m = feedHalf_(s).match(/(?:(令和|20)\s*(\d{1,2})\s*年\s*)?(\d{1,2})\s*[\/月.．]\s*(\d{1,2})/);
  const r = String(received || '').match(/(\d{4})\D(\d{1,2})\D(\d{1,2})/);
  if (!m || !r || Number(m[3]) < 1 || Number(m[3]) > 12 || Number(m[4]) < 1 || Number(m[4]) > 31) return '';
  const p = n => ('0' + Number(n)).slice(-2), md = p(m[3]) + '-' + p(m[4]);
  if (m[1]) return (m[1] === '令和' ? 2018 + Number(m[2]) : 2000 + Number(m[2])) + '-' + md;
  return (md >= p(r[2]) + '-' + p(r[3]) ? Number(r[1]) : Number(r[1]) + (Number(r[2]) - Number(m[3]) >= 6 ? 1 : 0)) + '-' + md;
}

function feedSumMail_(title, text, date) {
  const t = String(title || '').replace(/^\s*((FW|FWD|RE|転送)\s*[:：]\s*)+/i, '').trim();
  text = feedMailBody_(text);
  // 締切：題名の「12/28(月)締切」を先に見て、無ければ本文の「■締切：」から
  const DUE = /(\d{1,2}\s*[\/月.．]\s*\d{1,2}\s*日?)\s*(?:[(（][^)）]{1,4}[)）]|[㈪㈫㈬㈭㈮㈯㈰])?\s*(?:正午|午前|午後|AM|PM)?\s*(?:\d{1,2}[時:：]\d{0,2}分?)?\s*(?:まで|必着)?\s*(?:締切|締め切り|〆切|〆)/;
  const th = feedHalf_(t), dm = th.match(DUE);
  // 再送・訂正・期限延長は同じ案件とみなせるように、日付や前置きを外した題名を鍵にする
  const rest = dm ? th.slice(dm.index + dm[0].length) : th.replace(/【?(再配信|再送|再案内|訂正|急募|リマインド)[^】]*】?/g, '');
  const key = rest.replace(/[\s　*＊★※【】\[\]（）()「」|｜:：、。]/g, '');
  const start = /^[■□●○〇◎◆★☆▼▶・※【《［\[(（①-⑳\-*－―=_|｜]|^\d+[\s．.、)）]/;
  const lines = [];
  text.split('\n').map(x => x.replace(/[ \t　]+/g, ' ').trim()).forEach(x => {
    const p = lines.length - 1;
    // メールの折り返し（1行 約38字）で切れた文をつなぐ
    if (x && p >= 0 && lines[p].length >= 30 && !/[。！？!?」】]$/.test(lines[p]) && !/^(https?:|[*＊\-－―=_]{4,})/.test(lines[p]) && !start.test(x)) lines[p] += x;
    else lines.push(x);
  });
  const body = lines.filter(x => x && !/^[*＊\-－―=_]{3,}/.test(x));
  // 締切・日時・場所・工賃など
  const facts = [], got = {};
  const want = [['締切', /^(?:ご)?(?:応募|回答|申込|申込み|提出)?(?:の)?(?:締切|締め切り|〆切|期限)(?:日時|日)?(?:・方法)?/], ['日時', /^(?:開催)?日時/], ['工賃', /^工賃/], ['場所', /^(?:開催場所|場所|会場|住所)/]];
  body.forEach((x, n) => {
    const y = x.replace(/^[■□●○〇◎◆★・\s【\d．.、)）]+/, '');
    want.forEach(([name, re]) => {
      const m = y.match(re); if (!m || got[name]) return;
      let v = y.slice(m[0].length);
      if (v && !/^\s*[】：:]/.test(v)) return;                       // 「工賃向上センター…」のような文は対象外
      v = v.replace(/^[】：:\s]+/, '');
      if (!v) { v = String(body[n + 1] || ''); const w = String(body[n + 2] || ''); if (name === '工賃' && /円/.test(v) && /円/.test(w) && !start.test(w)) v += '／' + w; }
      if (name === '締切') v = v.replace(/まで.*$/, '');
      if (!v || /https?:|@/.test(v) || /^[■【]/.test(v)) return;
      got[name] = 1; facts.push([name, feedCut_(v, name === '工賃' ? 44 : 34)]);
    });
  });
  const order = want.map(x => x[0]); facts.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  // 用件の文（あいさつ・宛名・名乗り・決まり文句を飛ばした最初の文）
  const skip = /(各位|様|施設長|管理者|みなさま|皆様|皆さま)$|お世話に|平素|日頃|と申します|(センター|課|市)の[^。]{1,12}です。?$|BCC|個人情報保護|ご(理解|協力)|〒|電話|TEL|FAX|https?:|@|添付(ファイル|の)|下記に詳細|ご確認(ください|の程)|申し上げます。?$|申し訳|引用です|申し添え|注意事項|でございます。?$/;
  let main = '', hyo = '';
  for (const x of body) {
    for (const s of (x.match(/[^。！!]+[。！!]/g) || [])) {
      const y = s.trim();
      if (/^標記の件/.test(y)) { hyo = hyo || y.replace(/^標記の件(につきまして|について)[、,]?\s*/, ''); continue; }
      if (y.length < 15 || start.test(y) || skip.test(y)) continue;
      main = y; break;
    }
    if (main) break;
  }
  const df = facts.find(x => x[0] === '締切');
  const due = feedYmd_(dm ? dm[1] : df ? df[1] : '', date);
  const f = facts.slice(0, 3).map(x => x[0] + '：' + x[1]).join('　');
  return { due: due, k: key.length >= 6 ? key : th, t: t, s: [f, feedCut_(main || hyo, 80)].filter(Boolean).join('　') };
}

/* ===== 福岡市・福岡県の新着：リンク先のページの最初の説明文 ===== */
function feedPageText_(html) {
  let h = String(html).replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|nav|header|footer|form|select|details)\b[\s\S]*?<\/\1>/gi, '\n');
  for (let k = 0, b = ''; k < 10 && b !== h; k++) { b = h; h = h.replace(/<table\b(?:(?!<table\b)[\s\S])*?<\/table>/gi, '\n'); }   // 表の中の表は、内側から外す
  h = h.replace(/目次\s*(?:<\/?(?:p|div|span|strong|b|h[1-6]|br)\b[^>]*>|&nbsp;|\s)*<(ol|ul)\b[\s\S]*?<\/\1>/gi, '\n');              // 「目次」とそのすぐ下の箇条書き
  const i = h.search(/<h1\b/i);
  if (i < 0) return '';
  h = h.slice(i).replace(/^<h1\b[\s\S]*?<\/h1>/i, '').replace(/<h[1-6]\b[\s\S]*?<\/h[1-6]>/gi, '\n')
    .replace(/<(br|\/?p|\/?div|\/?li|\/?ul|\/?ol|\/?dd|\/?dt|\/?section)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (m, c) => String.fromCharCode(Number(c))).replace(/&amp;/g, '&');
  const lines = [];
  h.split('\n').map(x => x.replace(/[\s　]+/g, ' ').trim()).filter(Boolean).forEach(x => { const p = lines.length - 1; if (p >= 0 && /、$/.test(lines[p])) lines[p] += x; else lines.push(x); });
  const ng = /^[※▸]|Adobe|JavaScript|ご意見|アンケート|お問い合わせください|ダウンロードしてください|ホームページ(管理者|全体)|必ずお読みください/i;
  const hit = lines.find(x => x.length >= 18 && /。/.test(x) && !ng.test(x));
  return hit ? feedCut_(feedHalf_(hit), 160) : '';
}

/** 新しい方から8件のうち、「概要」がまだ無いものを読む（1回の実行で合わせて約1分まで） */
function appFeedSumFillAll_() {
  const t0 = Date.now(); let n = 0;
  ['news', '福岡県障がい福祉課の新着'].forEach(name => {
    try {
      const sh = getSS_().getSheetByName(name);
      if (!sh || sh.getLastRow() < 2) return;
      const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(x => String(x).trim());
      const iU = head.findIndex(x => /^url$/i.test(x)), iD = head.findIndex(x => x === 'date' || x === '日付');
      let iS = head.indexOf('概要');
      if (iU < 0 || iD < 0) return;
      if (iS < 0) { iS = head.length; if (sh.getMaxColumns() <= iS) sh.insertColumnAfter(sh.getMaxColumns()); sh.getRange(1, iS + 1).setValue('概要'); }
      const ts = d => d instanceof Date ? d.getTime() : appInboxTs_(d);
      sh.getRange(2, 1, sh.getLastRow() - 1, iS + 1).getValues().map((r, i) => ({ row: i + 2, url: String(r[iU]), ts: ts(r[iD]), sum: /※ ?必ずお読みください/.test(String(r[iS])) ? '' : String(r[iS]) }))   // 前に目次を拾ってしまったものは読み直す
       
        .sort((a, b) => b.ts - a.ts).slice(0, 8).filter(x => !x.sum && /^https?:\/\/www\.(city\.fukuoka|pref\.fukuoka)\.lg\.jp\//.test(x.url)).forEach(x => {
          if (Date.now() - t0 > 60000) return;
          try {
            const res = UrlFetchApp.fetch(x.url, { muteHttpExceptions: true, headers: { 'User-Agent': 'Mozilla/5.0 (fukushi-bot)' } });
            const code = res.getResponseCode();
            if (code !== 200 && code !== 404) return;                 // つながりにくいだけなら、次の回に読み直す
            let sum = '';
            if (code === 200 && /html/i.test(String(res.getHeaders()['Content-Type'] || 'html'))) {
              let html = res.getContentText('UTF-8');
              if ((html.match(/\uFFFD/g) || []).length > 20) html = res.getContentText('Shift_JIS');
              sum = feedPageText_(html);
            }
            sh.getRange(x.row, iS + 1).setNumberFormat('@').setValue(sum || FEED_SUM_NONE_); n++;
          } catch (e) { Logger.log('概要を読めませんでした：' + x.url + ' ' + e.message); }
        });
    } catch (e) { Logger.log('概要の取り込み：' + name + ' ' + e.message); }
  });
  if (n) appClearCache_();
  Logger.log('概要を' + n + '件取り込みました');
}
