/***************************************************************
 * ★ 申し送りノート（スタッフ同士の連絡。画面 #/notes）
 *  ・記録は「申し送り」シート（1行＝1件。返信は「親ID」に元の書き込みのIDが入る）
 *  ・見られるのは、管理者と「スタッフ一覧」で有効なスタッフだけ（所属区分が利用者の人・共通キーだけの端末は見られない）
 *  ・「確認しました」は人ごとに時刻を残す。確認のあとに返信が付くと、また未確認にもどる
 *  ・「対応が必要」は、「対応済み」にするまでホームに出す
 *  ・LINEで知らせるのは「急ぎ」だけ。個人の情報が入るので、LINEには中身を書かず、アプリで開いてもらう
 *  ・消したものは「状態」を 削除 にするだけで、行は残す
 *  ・IDは画面側で作る。通信の都合で同じ書き込みが2回届いても、2件にならない
 ***************************************************************/
const NOTE_SHEET_ = '申し送り';
const NOTE_HEAD_ = ['ID', '日時', '親ID', '店舗', '書いた人ID', '書いた人', '内容', '対応', '急ぎ', '写真', '確認', '対応した人', '状態'];
const NOTE_ALL_ = '全店舗';

/** いつも文字として書く（「12/5」が日付に、「=」始まりが式に化けないように） */
const noteTxt_ = s => { const t = String(s == null ? '' : s); return t ? "'" + t : ''; };

/** 読める人：管理者と、有効なスタッフ */
function notePeople_() {
  const users = appCached_('users', appUserMap_), store = {};
  const sh = getSS_().getSheetByName('スタッフ一覧');
  if (sh && sh.getLastRow() >= 2) {
    const v = sh.getDataRange().getValues(), h = v[0].map(x => String(x).trim());
    const iL = h.indexOf('LINEユーザーID'), iS = h.indexOf('店舗名'), iOn = h.indexOf('有効フラグ');
    v.slice(1).forEach(r => { const id = String(r[iL] || '').trim(); if (id && String(r[iOn]).toUpperCase() === 'TRUE') store[id] = String(r[iS] || ''); });
  }
  return Object.keys(users).filter(id => { const u = users[id]; return store[id] !== undefined && u.name && (u.role === 'admin' || (u.role === 'staff' && u.kubun && u.kubun !== '利用者')); })
    .map(id => ({ id: id, name: users[id].name, role: users[id].role, store: store[id] }));
}
/** 使っている人。PCの管理者キーのときは、画面で選んだ管理者として扱う（名前に（PC）を付けて残す） */
function noteMe_(me, as, people) {
  if (me.role === 'member') throw new Error('この機能はスタッフだけが使えます');
  if (me.userId) {
    const p = people.find(x => x.id === me.userId);
    if (!p) throw new Error('申し送りは、「スタッフ一覧」で有効になっているスタッフだけが使えます');
    return { id: p.id, name: p.name, role: p.role };
  }
  if (me.role !== 'admin') throw new Error('申し送りは、だれが書いたか・読んだかを残すため、LINEから開いて使ってください');
  const p = people.find(x => x.id === as && x.role === 'admin');
  return p ? { id: p.id, name: p.name + '（PC）', role: 'admin' } : null;
}
const noteFor_ = (people, store) => people.filter(p => store === NOTE_ALL_ || p.role === 'admin' || p.store.split(/[,、]/).map(x => x.trim()).indexOf(store) >= 0);

function noteStores_() {
  const ss = getSS_(), out = [];
  const add = x => { const t = String(x || '').trim().replace(/^ファームパーク(?=伊都国即売会)/, ''); if (t && out.indexOf(t) < 0) out.push(t); };
  const a = ss.getSheetByName('店舗名リスト');
  if (a && a.getLastRow() >= 2) a.getRange(2, 1, a.getLastRow() - 1, 1).getValues().forEach(r => add(r[0]));
  const b = ss.getSheetByName('スタッフ一覧');
  if (b && b.getLastRow() >= 2) { const v = b.getDataRange().getValues(), i = v[0].map(x => String(x).trim()).indexOf('店舗名'); if (i >= 0) v.slice(1).forEach(r => String(r[i] || '').split(/[,、]/).forEach(add)); }
  return out;
}

function noteSheet_(make) {
  const ss = getSS_(); let sh = ss.getSheetByName(NOTE_SHEET_);
  if (!sh && make) {
    sh = ss.insertSheet(NOTE_SHEET_, ss.getSheets().length);
    sh.getRange(1, 1, 1, NOTE_HEAD_.length).setValues([NOTE_HEAD_]).setFontWeight('bold'); sh.setFrozenRows(1);
  }
  return sh;
}
function noteRows_() {
  const sh = noteSheet_(false);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, NOTE_HEAD_.length).getValues().map((r, i) => {
    let ok = {}; try { ok = JSON.parse(r[10] || '{}'); } catch (e) {}
    const d = r[1] instanceof Date ? r[1] : new Date(String(r[1]).replace(/-/g, '/'));
    return { row: i + 2, id: String(r[0]), ts: isNaN(d) ? 0 : d.getTime(), parent: String(r[2]), store: String(r[3]), by: String(r[4]), name: String(r[5]), text: String(r[6]),
      todo: String(r[7]), urgent: String(r[8]) === '急ぎ', photos: String(r[9]).split(',').filter(Boolean), ok: ok, doneBy: String(r[11]), del: String(r[12]) === '削除' };
  }).filter(x => x.id);
}
/** 書き込みと返信をまとめる。uid の人から見た「未確認」も付ける */
function noteThreads_(rows, uid) {
  const live = rows.filter(x => !x.del), map = {};
  live.filter(x => !x.parent).forEach(x => map[x.id] = Object.assign({}, x, { replies: [] }));
  live.filter(x => x.parent && map[x.parent]).forEach(x => map[x.parent].replies.push(x));
  return Object.keys(map).map(k => {
    const t = map[k], all = [t].concat(t.replies.sort((a, b) => a.ts - b.ts));
    t.last = Math.max.apply(null, all.map(x => x.ts));
    t.readBy = id => { const o = all.filter(x => x.by !== id).map(x => x.ts); return !o.length || ((t.ok[id] || {}).t || 0) >= Math.max.apply(null, o); };
    t.unread = uid ? !t.readBy(uid) : false;
    return t;
  }).sort((a, b) => b.last - a.last);
}

/** ホームに出す数と、対応待ちの一覧（inbox と一緒に返す） */
function noteHome_(me, as) {
  const people = notePeople_(), who = noteMe_(me, as, people);
  if (!who) return { pick: true, unread: 0, todo: [] };
  const ts = noteThreads_(noteRows_(), who.id), un = ts.filter(t => t.unread), td = ts.filter(t => t.todo === '必要');
  const line = t => ({ id: t.id, store: t.store, name: t.name, text: t.text.replace(/\s+/g, ' ').slice(0, 60), urgent: t.urgent, unread: t.unread, ts: t.ts });
  return { unread: un.length, urgent: un.filter(t => t.urgent).length, todoN: td.length, todo: td.sort((a, b) => a.ts - b.ts).slice(0, 5).map(line), fresh: un.filter(t => t.todo !== '必要').slice(0, 2).map(line) };
}

function appNotes_(me, p) {
  const people = notePeople_(), who = noteMe_(me, p.as, people);
  const admins = me.userId ? [] : people.filter(x => x.role === 'admin').map(x => ({ id: x.id, name: x.name }));
  if (!who) return { pick: admins };
  const q = String(p.q || '').normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
  const size = Math.max(20, Math.min(200, Number(p.n) || 40));
  const all = noteThreads_(noteRows_(), who.id);
  const hit = all.filter(t => {
    if (p.store && t.store !== p.store) return false;
    if (p.f === 'unread' && !t.unread) return false;
    if (p.f === 'todo' && t.todo !== '必要') return false;
    const s = [t].concat(t.replies).map(x => x.text + ' ' + x.name + ' ' + x.store).join(' ').normalize('NFKC').toLowerCase();
    return q.every(w => s.indexOf(w) >= 0);
  });
  const at = ts => Utilities.formatDate(new Date(ts), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm');
  const one = x => ({ id: x.id, at: at(x.ts), name: x.name, mine: x.by === who.id, text: x.text, photos: x.photos.length });
  return {
    who: { id: who.id, name: who.name, role: who.role }, admins: admins, stores: noteStores_(), more: hit.length > size,
    unread: all.filter(t => t.unread).length, todo: all.filter(t => t.todo === '必要').length,
    items: hit.slice(0, size).map(t => {
      const must = noteFor_(people, t.store).filter(x => x.id !== t.by);
      return Object.assign(one(t), { store: t.store, urgent: t.urgent, todo: t.todo, doneBy: t.doneBy, unread: t.unread, last: t.last,
        ok: must.filter(x => t.readBy(x.id)).map(x => ({ name: x.name, at: t.ok[x.id] ? at(t.ok[x.id].t) : '' })), ng: must.filter(x => !t.readBy(x.id)).map(x => x.name), replies: t.replies.map(one) });
    })
  };
}

function noteLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('混み合っています。少し待ってからもう一度お試しください');
  try { return fn(); } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}
const noteFind_ = id => { const x = noteRows_().find(r => r.id === id && !r.del); if (!x) throw new Error('この申し送りは見つかりません（消された可能性があります）'); return x; };
const noteWho_ = (me, p, people) => { const w = noteMe_(me, p.as, people); if (!w) throw new Error('先に、使う人の名前を選んでください'); return w; };

function appNoteAdd_(me, p, d, files) {
  const people = notePeople_(), who = noteWho_(me, p, people);
  const id = String(d.id || ''), text = String(d.text || '').trim();
  files = (files || []).filter(f => f && f.b64).slice(0, 3);
  if (!/^[a-z0-9]{10,30}$/.test(id)) throw new Error('書き込みの番号が正しくありません。画面を開き直してください');
  if (!text && !files.length) throw new Error('内容を入れてください');
  if (text.length > 2000) throw new Error('2000文字までにしてください（今 ' + text.length + '文字）');
  if (files.some(f => !/^image\/(jpeg|png)$/.test(f.mime || 'image/jpeg'))) throw new Error('付けられるのは写真だけにしてください');
  const parent = d.parent ? noteFind_(String(d.parent)) : null;
  if (parent && parent.parent) throw new Error('返信への返信はできません');
  const store = parent ? parent.store : String(d.store || '');
  if (!parent && store !== NOTE_ALL_ && noteStores_().indexOf(store) < 0) throw new Error('店舗を選んでください');
  if (noteRows_().some(r => r.id === id)) return { message: '書き込みました', dup: true };        // 送り直し（写真を二重に保存しないよう、先に見る）
  const photos = files.map((f, i) => (String(appSaveImage_(NOTE_SHEET_, '写真' + (i + 1), f)).match(/[-\w]{25,}/) || [''])[0]).filter(Boolean);
  const urgent = !parent && !!d.urgent;
  const added = noteLock_(() => {
    if (noteRows_().some(r => r.id === id)) return false;
    const sh = noteSheet_(true), now = new Date();
    sh.getRange(sh.getLastRow() + 1, 1, 1, NOTE_HEAD_.length).setValues([[noteTxt_(id), now, parent ? noteTxt_(parent.id) : '', noteTxt_(store), noteTxt_(who.id), noteTxt_(who.name), noteTxt_(text),
      !parent && d.todo ? '必要' : '', urgent ? '急ぎ' : '', photos.join(','), JSON.stringify({}), '', '']]);
    if (parent) {   // 返信した人は、そこまで読んだことにする
      const cur = noteFind_(parent.id); cur.ok[who.id] = { n: who.name, t: now.getTime() };
      sh.getRange(cur.row, 11).setValue(JSON.stringify(cur.ok));
    }
    return true;
  });
  if (!added) return { message: '書き込みました', dup: true };
  let note = '';
  if (urgent) {
    const ids = noteFor_(people, store).filter(x => x.id !== who.id).map(x => x.id);
    const alt = '🔔 急ぎの申し送り（' + store + '）' + who.name + ' さんから';
    let n = 0;
    try { n = ids.length ? sendFlex_(ids, alt, flexCard_({ title: '急ぎの申し送り', icon: '🔔', color: FLEX_C_.err, sub: store + '　' + who.name + ' さんから', note: '内容はアプリで確認してください', buttons: [{ label: '申し送りを開く', go: 'notes' }] }), alt + '\n内容はアプリの「申し送り」で確認してください。') : 0; } catch (e) { appHbLog_('LINE', '急ぎの申し送り', e.message); }
    note = !ids.length ? '（知らせる相手がいません）' : n === ids.length ? '。' + n + '人にLINEで知らせました' : '。LINEは' + ids.length + '人のうち' + n + '人にだけ届きました。電話などでも伝えてください';
  }
  return { message: (parent ? '返信しました' : '書き込みました') + note, warn: urgent && /だけ/.test(note) };
}

function appNoteRead_(me, p) {
  const who = noteWho_(me, p, notePeople_());
  return noteLock_(() => {
    const x = noteFind_(String(p.id || ''));
    if (x.parent) throw new Error('元の申し送りで確認してください');
    // 画面に出ていた時点（seen）まで読んだことにする。開いている間に付いた返信は未確認のまま残る
    const seen = Math.min(Date.now(), Number(p.seen) || 0);
    x.ok[who.id] = { n: who.name, t: Math.max(seen, (x.ok[who.id] || {}).t || 0) };
    noteSheet_().getRange(x.row, 11).setValue(JSON.stringify(x.ok));
    return { message: '確認しました' };
  });
}
function appNoteTodo_(me, p) {
  const who = noteWho_(me, p, notePeople_()), done = String(p.done) === '1';
  return noteLock_(() => {
    const x = noteFind_(String(p.id || ''));
    if (x.parent) throw new Error('元の申し送りで変えてください');
    noteSheet_().getRange(x.row, 8).setValue(done ? '済' : '必要');
    noteSheet_().getRange(x.row, 12).setValue(done ? who.name + '　' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'M/d HH:mm') : '');
    return { message: done ? '対応済みにしました' : '「対応が必要」にしました' };
  });
}
function appNoteDel_(me, p) {
  const who = noteWho_(me, p, notePeople_());
  return noteLock_(() => {
    const x = noteFind_(String(p.id || ''));
    if (x.by !== who.id && who.role !== 'admin') throw new Error('消せるのは、書いた人と管理者だけです。書いた人に頼んでください');
    noteSheet_().getRange(x.row, 13).setValue('削除');
    appHbLog_('削除', NOTE_SHEET_, who.name + ' さんが削除：ID ' + x.id);
    return { message: '消しました' };
  });
}
/** 写真は共有リンクを作らず、見られる人にだけ中身を返す */
function appNoteImg_(me, p) {
  noteWho_(me, p, notePeople_());
  const x = noteFind_(String(p.id || '')), fid = x.photos[Number(p.i) || 0];
  if (!fid) throw new Error('写真が見つかりません');
  const b = DriveApp.getFileById(fid).getBlob();
  return { mime: b.getContentType(), b64: Utilities.base64Encode(b.getBytes()) };
}
