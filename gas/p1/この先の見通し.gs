/***************************************************************
 * ★ 経過報告に「この先の見通し」を自動で入れる（災害記録連携.gs から呼ばれる）
 *
 *  【入るもの】すべて気象庁ホームページの公開データから、レポートを作るたびに取得
 *   ・福岡県の気象解説情報（大雪・大雨・台風など。36時間以内に発表されたもの）と予想される量
 *   ・早期注意情報（警報級の可能性）
 *   ・3時間ごとの天気・気温・風・降雪量（明日まで）
 *   ・積雪・降雪の予報図（雪の予想があるときだけ。大雨が心配なときは降水量の図）
 *   ・1週間の天気
 *  【入らないとき】おわりの日が過去のレポートには入れない（今の予報は関係がないため）
 *   取れなかった項目は「取得できませんでした」と書いて、レポートはそのまま使える
 *  【確認用】エディタから mitoshiTest を実行すると、内容をログに出す
 *   入れられなかったときは「動作ログ」に理由が残る
 ***************************************************************/
const MITOSHI_ = {
  jma: 'https://www.jma.go.jp/bosai/', office: '400000', area: '400010', areaName: '福岡地方',
  lat: 33.5573, lng: 130.1956, place: '糸島市役所付近',
  // 図の範囲（北西の角と大きさ。ズーム9の画素）
  map: { z: 9, lat: 34.02, lng: 129.72, w: 540, h: 420 }
};
// 図の色（気象庁の配色）と、量の区切り
const MITOSHI_COL_ = [[242,242,255],[160,210,255],[33,140,255],[0,65,255],[250,245,0],[255,153,0],[255,40,0],[180,0,104]];
const MITOSHI_LEG_ = {
  s3:    ['1cm未満','1〜3cm','3〜6cm','6cm以上','6cm以上','6cm以上','6cm以上','6cm以上'],
  r3:    ['1mm未満','1〜5mm','5〜10mm','10〜15mm','15〜20mm','20mm以上','20mm以上','20mm以上'],
  snowd: ['5cm未満','5cm未満','5〜20cm','20〜50cm','50〜100cm','100〜150cm','150〜200cm','200cm以上']
};

// 気象庁の天気コード → ことば
const MITOSHI_WX_ = {}; ('100晴 101晴時々曇 102晴一時雨 103晴時々雨 104晴一時雪 105晴時々雪 106晴一時雨か雪 107晴時々雨か雪 108晴一時雨か雷雨 110晴後時々曇 111晴後曇 112晴後一時雨 113晴後時々雨 114晴後雨 115晴後一時雪 116晴後時々雪 117晴後雪 118晴後雨か雪 119晴後雨か雷雨 120晴朝夕一時雨 121晴朝の内一時雨 122晴夕方一時雨 123晴山沿い雷雨 124晴山沿い雪 125晴午後は雷雨 126晴昼頃から雨 127晴夕方から雨 128晴夜は雨 130朝の内霧後晴 131晴明け方霧 132晴朝夕曇 140晴時々雨で雷を伴う 160晴一時雪か雨 170晴時々雪か雨 181晴後雪か雨 200曇 201曇時々晴 202曇一時雨 203曇時々雨 204曇一時雪 205曇時々雪 206曇一時雨か雪 207曇時々雨か雪 208曇一時雨か雷雨 209霧 210曇後時々晴 211曇後晴 212曇後一時雨 213曇後時々雨 214曇後雨 215曇後一時雪 216曇後時々雪 217曇後雪 218曇後雨か雪 219曇後雨か雷雨 220曇朝夕一時雨 221曇朝の内一時雨 222曇夕方一時雨 223曇日中時々晴 224曇昼頃から雨 225曇夕方から雨 226曇夜は雨 228曇昼頃から雪 229曇夕方から雪 230曇夜は雪 231曇海上海岸は霧か霧雨 240曇時々雨で雷を伴う 250曇時々雪で雷を伴う 260曇一時雪か雨 270曇時々雪か雨 281曇後雪か雨 300雨 301雨時々晴 302雨時々止む 303雨時々雪 304雨か雪 306大雨 308雨で暴風を伴う 309雨一時雪 311雨後晴 313雨後曇 314雨後時々雪 315雨後雪 316雨か雪後晴 317雨か雪後曇 320朝の内雨後晴 321朝の内雨後曇 322雨朝晩一時雪 323雨昼頃から晴 324雨夕方から晴 325雨夜は晴 326雨夕方から雪 327雨夜は雪 328雨一時強く降る 329雨一時みぞれ 340雪か雨 350雨で雷を伴う 361雪か雨後晴 371雪か雨後曇 400雪 401雪時々晴 402雪時々止む 403雪時々雨 405大雪 406風雪強い 407暴風雪 409雪一時雨 411雪後晴 413雪後曇 414雪後雨 420朝の内雪後晴 421朝の内雪後曇 422雪昼頃から雨 423雪夕方から雨 425雪一時強く降る 426雪後みぞれ 427雪一時みぞれ 450雪で雷を伴う')
  .split(' ').forEach(s => MITOSHI_WX_[s.slice(0, 3)] = s.slice(3));

/* ---------- 取得 ---------- */
function mitoshiJson_(path) {
  const r = UrlFetchApp.fetch(MITOSHI_.jma + path, { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('気象庁 HTTP ' + r.getResponseCode() + '（' + path + '）');
  return JSON.parse(r.getContentText('UTF-8'));
}
const mitoshiF_ = (d, f) => Utilities.formatDate(new Date(d), 'Asia/Tokyo', f);
const mitoshiW_ = d => '日月火水木金土'[Number(mitoshiF_(d, 'u')) % 7];
const mitoshiHan_ = s => String(s || '').replace(/[０-９．]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
/** 20261225080000（UTC）→ Date */
const mitoshiT_ = s => new Date(s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8) + 'T' + s.slice(8, 10) + ':' + s.slice(10, 12) + ':00Z');

/** 気象解説情報：36時間以内に出たもの。同じ現象は最新の号だけ、最大2件 */
function mitoshiInfo_() {
  const from = Date.now() - 36 * 36e5, seen = {};
  return mitoshiJson_('information/data/r8/information.json')
    .filter(x => (x.areaCodes || []).indexOf(MITOSHI_.office) >= 0 && /^VPF/.test(x.header || '') && new Date(x.reportDatetime).getTime() >= from)
    .sort((a, b) => new Date(b.reportDatetime) - new Date(a.reportDatetime))
    .filter(x => { const k = x.eventId || x.jsonName; if (seen[k]) return false; seen[k] = 1; return x.infoType !== '取消'; })
    .slice(0, 2).map(x => {
      const d = mitoshiJson_('information/data/r8/denbun/' + x.jsonName + '.json');
      const text = String(d.commentText || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
      const secs = text.split(/(?=^［)/m).map(s => { const m = s.match(/^［([^］]+)］\s*([\s\S]*)$/); return m && { name: m[1], body: m[2].trim() }; }).filter(Boolean);
      const amounts = []; secs.filter(s => /予想/.test(s.name)).forEach(s => { s.rows = mitoshiAmounts_(s.body); s.rows.forEach(r => amounts.push(r)); });
      return { title: d.headTitle + (d.serial ? ' 第' + d.serial + '号' : ''), at: d.reportDatetime, head: d.headlineText || '', secs: secs, amounts: amounts };
    });
}
/** 「…までに予想される…は多い所で、」の下の行から、福岡地方の分だけを表の行にする */
function mitoshiAmounts_(body) {
  const rows = []; let cur = null;
  String(body).split('\n').forEach(l => {
    const h = l.match(/^(?:その後、)?(.+?)に予想される(.+?)は、?\s*(?:いずれも)?多い所で/);
    if (h) { cur = { when: mitoshiHan_(h[1]), what: mitoshiHan_(h[2]), vals: [] }; rows.push(cur); return; }
    const v = l.match(/^[\s　]+(\S+?)[\s　]+(\S.*)$/);
    if (cur && v && v[1].indexOf(MITOSHI_.areaName) === 0) cur.vals.push((v[1].slice(MITOSHI_.areaName.length).replace(/^の/, '') || MITOSHI_.areaName) + ' ' + mitoshiHan_(v[2].trim()));
  });
  return rows.filter(r => r.vals.length);
}

/** 早期注意情報（警報級の可能性） */
function mitoshiEarly_() {
  const j = mitoshiJson_('probability/data/probability/r8/' + MITOSHI_.office + '.json');
  const s = j[0].timeSeries[0], a = s.areas.filter(x => x.code === MITOSHI_.area)[0];
  const defs = s.timeDefineArray || s.timeDefines.map(t => ({ dateTime: t, duration: 'PT6H' }));
  const kind = t => /土砂/.test(t) ? '土砂災害' : /雪の/.test(t) && !/風/.test(t) ? '大雪' : /風/.test(t) ? '暴風（雪）' : /雨/.test(t) ? '大雨' : /波/.test(t) ? '波浪' : /潮/.test(t) ? '高潮' : t;
  const cols = defs.map(d => { const h = Number((String(d.duration).match(/PT(\d+)H/) || [])[1] || 24), h0 = Number(mitoshiF_(d.dateTime, 'H')); return mitoshiF_(d.dateTime, 'd') + '日\n' + h0 + '〜' + (h0 + h) + '時'; });
  const rows = {}; a.properties.forEach(p => rows[kind(p.type)] = p.probabilities.slice());
  const n1 = cols.length, last = defs.length ? mitoshiF_(defs[defs.length - 1].dateTime, 'yyyyMMdd') : '';
  const w = j[1] && j[1].timeSeries[0];
  if (w) w.timeDefines.forEach((t, i) => {
    if (mitoshiF_(t, 'yyyyMMdd') <= last) return;
    cols.push(mitoshiF_(t, 'd') + '日');
    w.areas[0].properties.forEach(p => { const k = kind(p.type); if (!rows[k]) rows[k] = new Array(n1).fill(''); while (rows[k].length < cols.length - 1) rows[k].push(''); rows[k].push(p.probabilities[i] || ''); });
  });
  Object.keys(rows).forEach(k => { while (rows[k].length < cols.length) rows[k].push(''); });
  return { at: j[0].reportDatetime, text: a.text || '', cols: cols, rows: rows };
}

/** 3時間ごとの予報 */
function mitoshiHours_() {
  const j = mitoshiJson_('jmatile/data/wdist/VPFD/' + MITOSHI_.area + '.json'), s = j.areaTimeSeries, p = j.pointTimeSeries, temp = {};
  p.timeDefines.forEach((t, i) => temp[new Date(t.dateTime).getTime()] = p.temperature[i]);
  return { at: j.reportDateTime, point: p.pointNameJP, rows: s.timeDefines.map((t, i) => {
    const st = new Date(t.dateTime), en = new Date(st.getTime() + 3 * 36e5), w = s.wind[i] || {};
    return { start: st, end: en, weather: s.weather[i], temp: temp[st.getTime()], wind: (w.direction || '') + ' ' + String(w.range || '').replace(' ', '〜') + 'm/s', gust: Number(String(w.range || '0').split(' ')[0]) || 0 };
  }).filter(r => r.end > new Date()) };
}

/** 1週間の天気 */
function mitoshiWeek_() {
  const j = mitoshiJson_('forecast/data/forecast/' + MITOSHI_.office + '.json'), days = {}, order = [];
  const day = t => { const k = mitoshiF_(t, 'yyyyMMdd'); if (!days[k]) { days[k] = { t: t }; order.push(k); } return days[k]; };
  const s0 = j[0].timeSeries, a = s0[0].areas.filter(x => x.area.code === MITOSHI_.area)[0];
  s0[0].timeDefines.forEach((t, i) => day(t).weather = String(a.weathers[i] || '').replace(/[\s　]+/g, '').replace(/(.)所により/g, '$1　所により'));
  const pa = s0[1].areas.filter(x => x.area.code === MITOSHI_.area)[0];
  s0[1].timeDefines.forEach((t, i) => { const d = day(t); d.pop = Math.max(d.pop == null ? 0 : d.pop, Number(pa.pops[i]) || 0); });
  if (s0[2]) { const ta = s0[2].areas[0].temps; s0[2].timeDefines.forEach((t, i) => { const d = day(t), h = Number(mitoshiF_(t, 'H')); if (h === 0) d.min = ta[i]; else if (h === 9 && mitoshiF_(t, 'yyyyMMdd') !== mitoshiF_(new Date(), 'yyyyMMdd')) d.max = ta[i]; }); }
  if (j[1]) {
    const w = j[1].timeSeries;
    w[0].timeDefines.forEach((t, i) => { const d = day(t), x = w[0].areas[0]; if (!d.weather) d.weather = MITOSHI_WX_[x.weatherCodes[i]] || '－'; if (x.pops[i] !== '') d.pop = Number(x.pops[i]); });
    w[1].timeDefines.forEach((t, i) => { const d = day(t), x = w[1].areas[0]; if (x.tempsMin[i] !== '') d.min = x.tempsMin[i]; if (x.tempsMax[i] !== '') d.max = x.tempsMax[i]; });
  }
  return { at: j[0].reportDatetime, days: order.sort().map(k => days[k]) };
}

/* ---------- 予報図（地図＋気象庁の予報タイル → PNG） ---------- */
/** deflate の展開（PNGの中身を読むため） */
function mitoshiInflate_(src, size) {
  const out = new Uint8Array(size); let op = 0, ip = 2, bb = 0, bn = 0;   // 先頭2バイトは zlib の見出し
  const bits = n => { while (bn < n) { bb |= src[ip++] << bn; bn += 8; } const v = bb & ((1 << n) - 1); bb >>>= n; bn -= n; return v; };
  const tree = len => {
    const count = new Uint16Array(16), offs = new Uint16Array(16), sym = new Uint16Array(len.length);
    len.forEach(l => count[l]++); count[0] = 0;
    for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
    len.forEach((l, i) => { if (l) sym[offs[l]++] = i; });
    return { count, sym };
  };
  const dec = t => { let code = 0, first = 0, idx = 0; for (let l = 1; l < 16; l++) { code |= bits(1); const c = t.count[l]; if (code - c < first) return t.sym[idx + code - first]; idx += c; first = (first + c) << 1; code <<= 1; } throw new Error('図の読み取りに失敗'); };
  const LB = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258], LE = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
  const DB = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577], DE = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
  let end = 0;
  while (!end) {
    end = bits(1); const type = bits(2);
    if (type === 0) { bb = 0; bn = 0; const n = src[ip] | (src[ip + 1] << 8); ip += 4; out.set(src.subarray(ip, ip + n), op); op += n; ip += n; continue; }
    if (type === 3) throw new Error('図の形式が違います');
    let lt, dt;
    if (type === 1) { const l = []; for (let i = 0; i < 288; i++) l.push(i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8); lt = tree(l); dt = tree(new Array(30).fill(5)); }
    else {
      const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, cl = new Array(19).fill(0), l = [];
      for (let i = 0; i < nc; i++) cl[[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15][i]] = bits(3);
      const ct = tree(cl);
      while (l.length < nl + nd) { const s = dec(ct); if (s < 16) l.push(s); else { const v = s === 16 ? l[l.length - 1] : 0; let n = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); while (n--) l.push(v); } }
      lt = tree(l.slice(0, nl)); dt = tree(l.slice(nl));
    }
    for (;;) {
      const s = dec(lt);
      if (s < 256) out[op++] = s; else if (s === 256) break;
      else { const n = LB[s - 257] + bits(LE[s - 257]), k = dec(dt), d = DB[k] + bits(DE[k]); for (let i = 0; i < n; i++, op++) out[op] = out[op - d]; }
    }
  }
  return out;
}
/** PNG → { w, h, px(x, y) → [r, g, b, a] } */
function mitoshiPng_(bytes) {
  const b = Uint8Array.from(bytes, v => v & 255), u32 = p => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
  if (b[1] !== 80 || b[2] !== 78) throw new Error('PNGではありません');
  const w = u32(16), h = u32(20), depth = b[24], ct = b[25]; let pal = null, trns = null, n = 0; const parts = [];
  if (b[28] || depth > 8) throw new Error('対応していないPNGです');
  for (let p = 8; p < b.length;) {
    const len = u32(p), t = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]), d = b.subarray(p + 8, p + 8 + len);
    if (t === 'PLTE') pal = d; else if (t === 'tRNS') trns = d; else if (t === 'IDAT') { parts.push(d); n += len; } else if (t === 'IEND') break;
    p += 12 + len;
  }
  const z = new Uint8Array(n); let o = 0; parts.forEach(d => { z.set(d, o); o += d.length; });
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct], bpp = Math.max(1, ch * depth >> 3), row = Math.ceil(w * ch * depth / 8);
  const raw = mitoshiInflate_(z, (row + 1) * h), img = new Uint8Array(row * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)], s = y * (row + 1) + 1, q = y * row;
    for (let i = 0; i < row; i++) {
      const L = i >= bpp ? img[q + i - bpp] : 0, U = y ? img[q + i - row] : 0, C = y && i >= bpp ? img[q + i - row - bpp] : 0; let add = 0;
      if (f === 1) add = L; else if (f === 2) add = U; else if (f === 3) add = (L + U) >> 1;
      else if (f === 4) { const e = L + U - C, pa = Math.abs(e - L), pb = Math.abs(e - U), pc = Math.abs(e - C); add = pa <= pb && pa <= pc ? L : pb <= pc ? U : C; }
      img[q + i] = raw[s + i] + add;
    }
  }
  return { w: w, h: h, px: (x, y) => {
    if (ct === 3 || ct === 0) {
      const v = (img[y * row + (x * depth >> 3)] >> (8 - depth - (x * depth & 7))) & ((1 << depth) - 1);
      if (ct === 0) { const g = Math.round(v * 255 / ((1 << depth) - 1)); return [g, g, g, 255]; }
      return [pal[v * 3], pal[v * 3 + 1], pal[v * 3 + 2], trns && v < trns.length ? trns[v] : 255];
    }
    const i = y * row + x * ch;
    return ct === 4 ? [img[i], img[i], img[i], img[i + 1]] : [img[i], img[i + 1], img[i + 2], ct === 6 ? img[i + 3] : 255];
  } };
}
/** 256色の画像 → PNG の Blob */
function mitoshiEncode_(w, h, idx, pal, name) {
  const raw = new Uint8Array((w + 1) * h); for (let y = 0; y < h; y++) raw.set(idx.subarray(y * w, y * w + w), y * (w + 1) + 1);
  let a = 1, c2 = 0; for (let i = 0; i < raw.length; i++) { a = (a + raw[i]) % 65521; c2 = (c2 + a) % 65521; }
  const gz = Utilities.gzip(Utilities.newBlob(Array.from(raw, v => v > 127 ? v - 256 : v), 'application/octet-stream', 'a')).getBytes().map(v => v & 255);
  let p = 10; const fl = gz[3];   // gzip の見出しを外して中身だけ使う
  if (fl & 4) p += 2 + gz[p] + (gz[p + 1] << 8);
  if (fl & 8) { while (gz[p++]); } if (fl & 16) { while (gz[p++]); } if (fl & 2) p += 2;
  const be = v => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255], tb = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; tb[n] = c >>> 0; }
  let out = [137, 80, 78, 71, 13, 10, 26, 10];
  const chunk = (t, d) => { const body = t.split('').map(x => x.charCodeAt(0)).concat(d); let c = 0xFFFFFFFF; for (let i = 0; i < body.length; i++) c = tb[(c ^ body[i]) & 255] ^ (c >>> 8); out = out.concat(be(d.length), body, be((c ^ 0xFFFFFFFF) >>> 0)); };
  chunk('IHDR', be(w).concat(be(h), [8, 3, 0, 0, 0])); chunk('PLTE', pal);
  chunk('IDAT', [0x78, 0x9C].concat(gz.slice(p, gz.length - 8), be(((c2 << 16) | a) >>> 0))); chunk('IEND', []);
  return Utilities.newBlob(out.map(v => v > 127 ? v - 256 : v), 'image/png', name);
}
/** 緯度経度 → そのズームでの画素 */
function mitoshiXY_(lat, lng, z) {
  const n = 256 * Math.pow(2, z), r = lat * Math.PI / 180;
  return [Math.floor((lng + 180) / 360 * n), Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n)];
}
/** タイルをまとめて取得。get(x, y) はそのズームでの画素の色 */
function mitoshiTiles_(url, z, x0, y0, w, h, optional) {
  const list = [];
  for (let ty = y0 >> 8; ty <= (y0 + h - 1) >> 8; ty++) for (let tx = x0 >> 8; tx <= (x0 + w - 1) >> 8; tx++) list.push([tx, ty]);
  const res = UrlFetchApp.fetchAll(list.map(t => ({ url: url + z + '/' + t[0] + '/' + t[1] + '.png', muteHttpExceptions: true }))), m = {};
  res.forEach((r, i) => {
    if (r.getResponseCode() === 200) m[list[i].join('/')] = mitoshiPng_(r.getContent());
    else if (!optional) throw new Error('図の取得 HTTP ' + r.getResponseCode());
  });
  return (x, y) => { const t = m[(x >> 8) + '/' + (y >> 8)]; return t ? t.px(x & 255, y & 255) : [0, 0, 0, 0]; };
}
const mitoshiClass_ = c => { if (c[3] < 128) return 0; let b = 0, bd = 1e9; MITOSHI_COL_.forEach((q, i) => { const d = Math.pow(q[0] - c[0], 2) + Math.pow(q[1] - c[1], 2) + Math.pow(q[2] - c[2], 2); if (d < bd) { bd = d; b = i; } }); return b + 1; };

/** 予報の層を読む：{ any（図の範囲に色があるか）, at（施設付近の量の番号。0＝なし）, cls } */
function mitoshiLayer_(kind, base, valid, el) {
  const M = MITOSHI_.map, z = 8, o = mitoshiXY_(M.lat, M.lng, z), w = (M.w >> 1) + 1, h = (M.h >> 1) + 1;
  const get = mitoshiTiles_(MITOSHI_.jma + 'jmatile/data/' + kind + '/' + base + '/none/' + valid + '/surf/' + el + '/', z, o[0], o[1], w, h);
  const cls = new Uint8Array(w * h); let any = false, score = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = mitoshiClass_(get(o[0] + x, o[1] + y)); cls[y * w + x] = c; if (c > 1) { any = true; score += c - 1; } }
  const s = mitoshiXY_(MITOSHI_.lat, MITOSHI_.lng, z);
  return { any: any, score: score / (w * h), at: cls[(s[1] - o[1]) * w + s[0] - o[0]], cls: cls, w: w, o: o, el: el, valid: mitoshiT_(valid) };
}
/** 下地の地図（白黒にして、海岸線と県境を重ねる） */
function mitoshiBase_() {
  const M = MITOSHI_.map, o = mitoshiXY_(M.lat, M.lng, M.z), g = new Uint8Array(M.w * M.h);
  const map = mitoshiTiles_('https://cyberjapandata.gsi.go.jp/xyz/pale/', M.z, o[0], o[1], M.w, M.h);
  let edge = null; try { edge = mitoshiTiles_(MITOSHI_.jma + 'jmatile/data/map/none/none/none/surf/mask/', M.z, o[0], o[1], M.w, M.h, true); } catch (e) {}
  for (let y = 0; y < M.h; y++) for (let x = 0; x < M.w; x++) {
    const c = map(o[0] + x, o[1] + y); let v = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
    if (edge) { const e = edge(o[0] + x, o[1] + y); if (e[3] > 200 && e[0] < 100) v = 40; }
    g[y * M.w + x] = v;
  }
  return { g: g, o: o };
}
/** 地図に予報の色と施設の印を重ねて PNG にする */
function mitoshiDraw_(base, layer, name) {
  const M = MITOSHI_.map, N = 25, pal = [], idx = new Uint8Array(M.w * M.h), s = mitoshiXY_(MITOSHI_.lat, MITOSHI_.lng, M.z);
  [[255, 255, 255]].concat(MITOSHI_COL_).forEach(c => { for (let i = 0; i < N; i++) c.forEach(v => pal.push(Math.round(v * i / (N - 1)))); });
  const red = pal.length / 3; pal.push(220, 0, 0, 255, 255, 255);
  for (let y = 0; y < M.h; y++) for (let x = 0; x < M.w; x++) {
    const X = base.o[0] + x, Y = base.o[1] + y, lx = (X >> 1) - layer.o[0], ly = (Y >> 1) - layer.o[1];
    const c = layer.cls[ly * layer.w + lx] || 0, d = Math.hypot(X - s[0], Y - s[1]);
    idx[y * M.w + x] = d < 6 ? red : d < 9 ? red + 1 : d < 11 ? red : c * N + Math.round(base.g[y * M.w + x] * (N - 1) / 255);
  }
  return mitoshiEncode_(M.w, M.h, idx, pal, name + '.png');
}
/** 図と、3時間ごとの降雪量（施設付近）をそろえる。rain＝大雨が心配なとき true */
function mitoshiMaps_(rain) {
  const out = { panels: [], snow: {}, snowAt: null, err: '' }, now = Date.now(), want = [];
  const tt = mitoshiJson_('jmatile/data/wdist/targetTimes.json');
  const b = tt.map(x => x.basetime).sort().pop();
  const vt = el => tt.filter(x => x.basetime === b && x.elements.indexOf(el) >= 0 && mitoshiT_(x.validtime).getTime() > now).map(x => x.validtime).sort();
  out.at = mitoshiT_(b);
  const span = t => mitoshiF_(new Date(t.getTime() - 3 * 36e5), 'M/d H') + '〜' + mitoshiF_(new Date(t.getTime() - 1), 'H').replace(/^\d+$/, h => String(Number(h) + 1)) + '時';
  vt('s3').forEach(v => { const l = mitoshiLayer_('wdist', b, v, 's3'); out.snow[l.valid.getTime()] = l.at ? MITOSHI_LEG_.s3[l.at - 1] : '－'; if (l.any) want.push({ l: l, cap: '3時間降雪量の予想　' + span(l.valid) }); });
  try {   // 今後の雪（積雪の深さ：いまと6時間先）
    const st = mitoshiJson_('jmatile/data/snow/targetTimes.json').filter(x => x.elements.indexOf('snowd') >= 0), sb = st.map(x => x.basetime).sort().pop();
    const v = st.filter(x => x.basetime === sb).map(x => x.validtime).sort(), d = [];
    [v[0], v[v.length - 1]].forEach((t, i) => { if (i && t === v[0]) return; const l = mitoshiLayer_('snow', sb, t, 'snowd'); d.push({ l: l, cap: '積雪の深さ　' + mitoshiF_(l.valid, 'M/d H') + '時（' + (i ? '予想' : '解析') + '）' }); });
    out.snowAt = d.map(x => ({ t: x.l.valid, v: x.l.at ? MITOSHI_LEG_.snowd[x.l.at - 1] : 'なし' }));
    if (d.some(x => x.l.score > 0.003)) d.reverse().forEach(x => want.unshift(x));   // ごく一部の高い山だけなら図は省く
  } catch (e) { out.err = '積雪の深さを取得できませんでした（' + e.message + '）'; }
  if (rain) vt('r3').forEach(v => { const l = mitoshiLayer_('wdist', b, v, 'r3'); if (l.any) want.push({ l: l, cap: '3時間降水量の予想　' + span(l.valid) }); });
  // 図は、量の多い時間を優先して選ぶ（降雪6枚・降水4枚まで。並びは時間順）
  const top = (el, n) => want.filter(x => x.l.el === el).sort((a, b) => b.l.score - a.l.score).slice(0, n);
  const pick = top('snowd', 2).concat(top('s3', 6), top('r3', 4)), use = want.filter(x => pick.indexOf(x) >= 0);
  out.cut = want.length > use.length;
  if (use.length) { const base = mitoshiBase_(); use.forEach((x, i) => out.panels.push({ cap: x.cap, el: x.l.el, blob: mitoshiDraw_(base, x.l, 'yohou' + (i + 1)) })); }
  return out;
}

/* ---------- レポートに書き込む ---------- */
function mitoshiCollect_() {
  const get = f => { try { return f(); } catch (e) { return { err: e.message }; } };
  const r = { info: get(mitoshiInfo_), early: get(mitoshiEarly_), hours: get(mitoshiHours_), week: get(mitoshiWeek_) };
  const rain = (Array.isArray(r.info) && r.info.some(x => /大雨|台風|線状降水帯/.test(x.title + x.head))) || (r.early.rows && ['大雨', '土砂災害'].some(k => (r.early.rows[k] || []).some(Boolean)));
  r.maps = get(() => mitoshiMaps_(rain));
  return r;
}
/** レポート（Googleドキュメント）の「施設の対応」の前に「4. この先の見通し」を入れ、後ろの番号を1つずつ送る */
function mitoshiFill_(url, endText) {
  try {
    if (endText && Utilities.parseDate(String(endText).replace(/-/g, '/'), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') < new Date()) return;
    const R = mitoshiCollect_(), doc = DocumentApp.openByUrl(url), body = doc.getBody(), P = DocumentApp.ElementType.PARAGRAPH;
    let idx = -1; const heads = [];
    for (let i = 0; i < body.getNumChildren(); i++) {
      const el = body.getChild(i); if (el.getType() !== P) continue;
      const m = el.asParagraph().getText().match(/^([4-8])\. (施設の対応|被害の状況|振り返り)/); if (!m) continue;
      if (m[2] === '施設の対応') idx = i; heads.push([el.asParagraph(), Number(m[1])]);
    }
    if (idx < 0) throw new Error('「施設の対応」の見出しが見つかりません');
    const h1src = body.getChild(idx).asParagraph();
    heads.forEach(h => h[0].editAsText().replaceText('^' + h[1] + '\\.', (h[1] + 1) + '.'));
    const head = '#1f3864', ink = '#1f2328', F = 'BIZ UDPGothic';
    const para = (t, size, color, bold, italic) => { const p = body.insertParagraph(idx++, t); p.setHeading(DocumentApp.ParagraphHeading.NORMAL); if (t) p.editAsText().setFontFamily(F).setFontSize(size).setForegroundColor(color).setBold(!!bold).setItalic(!!italic); return p; };
    const text = t => para(t, 10, ink), note = t => para(t, 8, '#666666', false, true);
    const h2 = t => { const p = body.insertParagraph(idx++, t).setHeading(DocumentApp.ParagraphHeading.HEADING2); p.editAsText().setFontFamily(F).setItalic(false).setBold(true).setFontSize(12).setForegroundColor(ink); return p; };
    const table = (rows, widths, size, paint) => {
      const t = body.insertTable(idx++, rows.map(r => r.map(String))); t.setBorderColor('#c9d1dc');
      for (let r = 0; r < t.getNumRows(); r++) for (let c = 0; c < t.getRow(r).getNumCells(); c++) {
        const cell = t.getCell(r, c).setPaddingTop(3).setPaddingBottom(3).setPaddingLeft(5).setPaddingRight(5);
        cell.editAsText().setFontFamily(F).setItalic(false).setFontSize(size || 9).setForegroundColor(r ? ink : '#ffffff').setBold(!r);
        const bg = r ? paint && paint(r, c, rows[r][c]) : head; if (bg) cell.setBackgroundColor(bg);
      }
      (widths || []).forEach((w, i) => w && t.setColumnWidth(i, w));
      return t;
    };
    const fail = (name, e) => note(name + 'は取得できませんでした（' + e + '）。気象庁のホームページで確かめてください。');
    const at = t => mitoshiF_(t, 'M/d H:mm') + ' 発表';

    const h1 = body.insertParagraph(idx++, '4. この先の見通し'); h1.setHeading(h1src.getHeading()); h1.setSpacingBefore(16).setSpacingAfter(6);
    h1.editAsText().setFontFamily(F).setFontSize(15).setForegroundColor(head).setBold(true).setItalic(false);
    note('気象庁の予報から自動作成（' + mitoshiF_(new Date(), 'yyyy/MM/dd HH:mm') + ' 取得）。予報は変わるので、判断のときは最新の情報を確かめてください。');

    // 1) 気象解説情報
    if (R.info.err) fail('気象解説情報', R.info.err);
    else R.info.forEach(x => {
      h2(x.title + '（' + at(x.at) + '）');
      if (x.head) para(x.head, 11, '#b3261e', true);
      x.secs.forEach(s => {
        if (/補足/.test(s.name)) { const n = s.body.match(/次の情報は[^。]*。/); if (n) note(mitoshiHan_(n[0])); return; }
        para('■ ' + s.name + (s.rows && s.rows.length ? '（' + MITOSHI_.areaName + '・多い所）' : ''), 10, head, true);
        if (s.rows && s.rows.length) table([['期間', '予想', '量']].concat(s.rows.map(r => [r.when, r.what, r.vals.join('\n')])), [190, 110], 9);
        else text(s.body.replace(/\n{2,}/g, '\n'));
      });
    });

    // 2) 早期注意情報
    h2('警報級の可能性（早期注意情報・' + MITOSHI_.areaName + '）');
    if (R.early.err) fail('早期注意情報', R.early.err);
    else {
      const ks = Object.keys(R.early.rows).filter(k => R.early.rows[k].some(Boolean));
      if (R.early.text) text(mitoshiHan_(R.early.text));
      if (ks.length) table([[''].concat(R.early.cols)].concat(ks.map(k => [k].concat(R.early.rows[k].map(v => v || '－')))), [52], 8, (r, c, v) => v === '高' ? '#ff9a8d' : v === '中' ? '#ffd9cc' : null);
      else if (!R.early.text) text('警報級の可能性がある現象はありません。');
      note(at(R.early.at) + '。「高」＝警報を出す可能性が高い、「中」＝可能性は高くないが、心構えを高めておく。');
    }

    // 3) 3時間ごと
    h2('3時間ごとの予報');
    if (R.hours.err) fail('3時間ごとの予報', R.hours.err);
    else {
      const sn = R.maps.snow, hasSnow = sn && Object.keys(sn).some(k => sn[k] !== '－');
      table([['日時', '天気', '気温', '風'].concat(hasSnow ? ['降雪量'] : [])].concat(R.hours.rows.map(r => {
        const e = Number(mitoshiF_(r.end, 'H')) || 24;
        return [mitoshiF_(r.start, 'M/d') + '（' + mitoshiW_(r.start) + '） ' + mitoshiF_(r.start, 'H') + '〜' + e + '時', r.weather, r.temp == null ? '－' : r.temp + '℃', r.wind].concat(hasSnow ? [sn[r.end.getTime()] || '－'] : []);
      })), [120, 90, 50, 110], 9, (r, c, v) => c === 1 && /雪/.test(v) ? '#dcebff' : c === 2 && parseFloat(v) <= 0 ? '#dcebff' : c === 4 && v !== '－' ? '#dcebff' : c === 3 && R.hours.rows[r - 1].gust >= 10 ? '#fff3c4' : null);
      note(at(R.hours.at) + '。天気と風は' + MITOSHI_.areaName + '（風の黄色＝10m/s以上のやや強い風）、気温は' + R.hours.point + (hasSnow ? '、降雪量は' + MITOSHI_.place + 'の約5km四方の目安' : '') + '。');
    }

    // 4) 予報図
    if (R.maps.err && !R.maps.panels) { h2('積雪・降雪の予報図'); fail('予報図', R.maps.err); }
    else {
      const ps = R.maps.panels, els = {}; ps.forEach(p => els[p.el] = 1);
      h2(ps.length && !els.s3 && !els.snowd ? '降水量の予報図' : els.r3 ? '雪・雨の予報図' : '積雪・降雪の予報図');
      if (R.maps.snowAt) text(MITOSHI_.place + 'の積雪：' + R.maps.snowAt.map(x => mitoshiF_(x.t, 'M/d H') + '時 ' + x.v).join('　→　'));
      if (R.maps.err) note(R.maps.err);
      if (!els.s3 && !els.snowd) text('図の範囲（福岡・佐賀周辺）では、' + mitoshiF_(new Date(), 'M/d H:mm') + ' の時点で、明日までに1cm以上の降雪の予想はありません。');
      if (ps.length) {
        const rows = []; for (let i = 0; i < ps.length; i += 2) rows.push([ps[i].cap, ps[i + 1] ? ps[i + 1].cap : '']);
        const t = body.insertTable(idx++, rows); t.setBorderColor('#c9d1dc');
        ps.forEach((p, i) => {
          const cell = t.getCell(i >> 1, i % 2).setPaddingTop(4).setPaddingBottom(4).setPaddingLeft(4).setPaddingRight(4);
          cell.editAsText().setFontFamily(F).setItalic(false).setFontSize(9).setBold(true).setForegroundColor(ink);
          const im = cell.appendImage(p.blob); im.setWidth(316).setHeight(Math.round(316 * MITOSHI_.map.h / MITOSHI_.map.w)); im.setAltDescription(p.cap);
        });
        [['s3', '3時間降雪量'], ['snowd', '積雪の深さ'], ['r3', '3時間降水量']].filter(e => els[e[0]]).forEach(e => {
          const L = MITOSHI_LEG_[e[0]], use = [1, 2, 3, 4, 5, 6, 7].filter(i => i === 1 || L[i] !== L[i - 1]);
          let s = e[1] + '：'; const pos = []; use.forEach(i => { pos.push([s.length, i]); s += '■ ' + L[i] + '　'; });
          const tx = para(s, 9, ink).editAsText(); pos.forEach(q => tx.setForegroundColor(q[0], q[0], '#' + MITOSHI_COL_[q[1]].map(v => ('0' + v.toString(16)).slice(-2)).join('')));
        });
        note((R.maps.cut ? '図は、量の多い時間を選んで載せています。' : '') + '赤い丸＝' + MITOSHI_.place + '。予報は約5km四方の平均で、山あいなど局地的な量は表せません。出典：気象庁「天気分布予報」「今後の雪」、国土地理院「地理院タイル」を加工して作成。');
      }
    }

    // 5) 週間
    h2('1週間の天気');
    if (R.week.err) fail('週間予報', R.week.err);
    else {
      const v = (x, u) => x == null || x === '' ? '－' : x + u;
      table([['日付', '天気', '降水確率', '最低', '最高']].concat(R.week.days.map(d => [mitoshiF_(d.t, 'M/d') + '（' + mitoshiW_(d.t) + '）', d.weather || '－', v(d.pop, '%'), v(d.min, '℃'), v(d.max, '℃')])), [75, 210, 60, 50], 9, (r, c, x) => c === 1 && /雪/.test(x) ? '#dcebff' : c === 3 && parseFloat(x) <= 0 ? '#dcebff' : null);
      note(at(R.week.at) + '。3日目までの天気は' + MITOSHI_.areaName + '、その先は福岡県。気温は福岡。');
    }
    doc.saveAndClose();
  } catch (e) {
    try { appHbLog_('エラー', '経過報告', 'この先の見通しを入れられませんでした：' + e.message); } catch (x) {}
  }
}
/** 【確認用】エディタから実行：取れた内容をログに出す（レポートは作らない） */
function mitoshiTest() {
  const r = mitoshiCollect_();
  if (r.maps.panels) r.maps.panels = r.maps.panels.map(p => p.cap + '（' + p.blob.getBytes().length + 'バイト）');
  Logger.log(JSON.stringify(r, null, 1));
}
