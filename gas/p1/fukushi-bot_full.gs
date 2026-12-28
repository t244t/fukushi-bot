/***************************************************************
 * 福祉ボットくん 全体版（複製ファイル用 / GitHub Pages アプリ連携）
 * 複製先：1MWjSIAevZGGJaXb0NMQpsCcBgmMHXsTsPcNerfP-RAc
 *
 * 【貼り替え方】コード.gs の中身をすべてこのファイルに置き換え、
 *   app_api.gs を追加済みなら削除してください（この中に統合済み）。
 *
 * 【スクリプトプロパティ】（プロジェクトの設定 → スクリプトプロパティ）
 *   LINE_TOKEN       … LINEチャネルアクセストークン（再発行した新しいもの）
 *   SPEECH_API_KEY   … Google Speech-to-Text のAPIキー（再発行推奨）
 *   APP_KEY          … GitHubアプリの合言葉
 *   LINE_MUTE        … 1 にするとLINE送信をすべて止める（テスト中は 1 推奨）
 *   LINE_GROUP_MODE  … グループ宛てのお知らせの送り先：admin（未設定時：管理者だけ）／group／broadcast（友だち全員）／off
 *   PDF_FOLDER_OVERRIDE … 設定するとPDFを全部このフォルダIDに保存（テスト用）
 ***************************************************************/

/* ===== 共通設定・ヘルパー ===== */
// 対象のスプレッドシート：このGASが入っているスプレッドシート（スクリプトプロパティ SHEET_ID で上書き可）
// → コピーでも本番でも、同じコードをそのまま貼れば動く
const PROPS_ = PropertiesService.getScriptProperties();
function prop_(k, d) {
  const v = PROPS_.getProperty(k);
  return (v == null || v === '') ? (d === undefined ? '' : d) : v;
}
let SS_CACHE_ = null;
function getSS_() { // 1回の実行で1度だけ開く
  if (SS_CACHE_) return SS_CACHE_;
  const id = prop_('SHEET_ID');
  return (SS_CACHE_ = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet());
}

const LINE_TOKEN = prop_('LINE_TOKEN');
const LINE_CHANNEL_ACCESS_TOKEN = LINE_TOKEN;
const LINE_PUSH_URL = 'https://api.line.me/v2/bot/message/push';
const LINE_BROADCAST_URL = 'https://api.line.me/v2/bot/message/broadcast';
const LINE_NOTIFY_URL = LINE_PUSH_URL;
const LINE_GROUP_ID = 'C835909fac19acecd20b1a38d99b30082';

/** LINE送信の共通窓口（LINE_MUTE=1 で送信停止） */
let APP_PREVIEW_ = false;           // true のあいだはPDFを保存せず、LINEにも送らない（アプリのプレビュー用）
const APP_PREVIEW_PDFS_ = [];
function lineFetch_(url, body) {
  if (prop_('LINE_MUTE') === '1' || APP_PREVIEW_) {
    Logger.log('🔇 LINE送信停止中（LINE_MUTE=1）: ' + JSON.stringify(body).slice(0, 500));
    return { getResponseCode: () => 200, getContentText: () => '{"muted":true}' };
  }
  if (!LINE_TOKEN) throw new Error('スクリプトプロパティ LINE_TOKEN が未設定です');
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + LINE_TOKEN },
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) Logger.log('❌ LINE送信失敗: ' + res.getContentText());
  return res;
}
function linePush_(to, messages) { return lineFetch_(LINE_PUSH_URL, { to: to, messages: messages }); }


// メイン関数：LINEのPOSTを受信
function doPost(e) {
  try { return doPostMain_(e); }
  catch (err) {
    // LINE で話しかけたとき（打刻の返事など）のエラーも動作ログに残す
    let who = ''; try { const b = JSON.parse(e.postData.contents); who = b.app ? 'アプリ:' + b.app : 'LINE:' + ((b.events || [])[0] || {}).type + ' ' + String((((b.events || [])[0] || {}).message || {}).text || '').slice(0, 30); } catch (x) {}
    appHbLog_('エラー', 'LINEの受け答え', who + '：' + (err && err.message || err));
    throw err;
  }
}
function doPostMain_(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) {}
  // ✅ GitHub Pages アプリからの送信（写真つき・長文はPOST）
  if (body && body.app) return appApi_({ parameter: body });

  const events = body.events || [];
  const data = events[0];
  if (!data) return; // Webhook検証など

  const lineUserId = data.source.userId;
  const postMsg = data.message?.text;

  Logger.log("📥 userId: " + lineUserId);
  Logger.log("📥 postMsg: " + postMsg);

  if (!postMsg) {
    Logger.log("⚠ postMsg is undefined");
    return;
  }

  const safetyOptions = ["無事です", "怪我あり", "避難中", "連絡不可"];
  const attendancePrefixes = ["出席", "遅刻", "未定", "欠席"];

  // ✅ 安否応答
  if (safetyOptions.includes(postMsg)) {
    recordSafetyStatus(lineUserId, postMsg);
    sendTextMessage(lineUserId, `「${postMsg}」で安否を記録しました。📋ご報告ありがとうございます。`);
    return;
  }

  // ✅ 出欠応答（形式: 出席:イベントID:イベント名）
  if (attendancePrefixes.some(prefix => postMsg.startsWith(prefix))) {
    const parts = postMsg.split(":");
    if (parts.length < 3) {
      Logger.log("⚠ 不正な出欠形式: " + postMsg);
      sendTextMessage(lineUserId, "⚠ 出欠応答の形式が正しくありません。");
      return;
    }

    Logger.log("🔁 出欠応答を受信: " + postMsg);
    recordAttendanceStatus(lineUserId, postMsg); // 出欠記録
    sendTextMessage(lineUserId, `「${postMsg}」で出欠を記録しました。`);
    return;
  }
 if (kirokuHandleText_(lineUserId, postMsg)) return;
  // ✅ それ以外（未実装・今後追加）
  sendTextMessage(lineUserId, "⚠ 不明な応答です。メニューから操作してください。");
}


// 安否記録処理：スプレッドシートに記録（新しい情報を2行目に追加する版）
function recordSafetyStatus(userId, status) {
  const sheet = getSS_().getSheetByName("安否確認ログ");
  const userName = getUserNameById(userId);

  // 2行目に新しい行を挿入
  sheet.insertRowAfter(1);

  // 2行目（A2:D2）に新しいデータを書き込む
  sheet.getRange(2, 1, 1, 4).setValues([
    [new Date(), userId, userName, status]
  ]);
}


function countInjuredUsers() {
  const sheet = getSS_().getSheetByName("安否確認ログ");
  const data = sheet.getDataRange().getValues();
  const latestResponses = {};

  // 最新の回答のみ保持（LINE IDで上書き）
  for (let i = 1; i < data.length; i++) {
    const lineId = data[i][1]; // B列: LINE ID
    const status = data[i][3]; // D列: 安否状況
    const timestamp = new Date(data[i][0]); // A列: タイムスタンプ

    if (!lineId) continue;

    if (!latestResponses[lineId] || timestamp > latestResponses[lineId].timestamp) {
      latestResponses[lineId] = {
        status: status,
        timestamp: timestamp,
        name: data[i][2] // C列: 氏名
      };
    }
  }

  // 「怪我あり」件数をカウント
  const injuredList = Object.values(latestResponses).filter(r => r.status === "怪我あり");

  Logger.log("怪我人リスト:");
  injuredList.forEach(p => Logger.log(`${p.name}（${p.timestamp.toLocaleString()}）`));

  return injuredList.length;
}


function doGet(e) {
  // ✅ GitHub Pages アプリからの呼び出し
  if (e.parameter.app) return appApi_(e);

  const action = e.parameter.action;
  const eventId = e.parameter.eventId;

  if (action === "sendSafetyCheckToAll") {
    sendSafetyCheckToAll();
    return ContentService.createTextOutput("安否確認を送信しました。");
  }

  if (action === "sendAttendanceRequest" && eventId) {
    sendAttendanceRequest(eventId);
    return ContentService.createTextOutput(`イベント出欠確認（${eventId}）を送信しました。`);
  }

  if (action === "notifyAdminsOfInjuries") {
    notifyAdminsOfInjuries();
    return ContentService.createTextOutput("怪我ありの方を管理者へ通知しました。");
  }

  if (action === "resendSafetyCheckToUnanswered") {
    resendSafetyCheckToUnanswered();
    return ContentService.createTextOutput("未回答者へ再送信しました。");
  }
  return ContentService.createTextOutput("不明なアクションです。");
}


// ユーザーIDから氏名を取得（メンバーシート参照）
function getUserNameById(userId) {
  const sheet = getSS_().getSheetByName("メンバー");
  const data = sheet.getDataRange().getValues();

  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === userId) {
      return data[i][1];
    }
  }
  return "不明ユーザー";
}


// 管理者が全員に安否確認を一括送信
function sendSafetyCheckToAll() {
  const sheet = getSS_().getSheetByName("メンバー");
  const data = sheet.getDataRange().getValues();

  const userList = [];  // 送信対象者リスト

  const message = {
    type: "text",
    text: "⚠️【安否確認】現在の状況を選択してください。👇",
    quickReply: {
      items: [
        { type: "action", action: { type: "message", label: "🟢無事です", text: "無事です" }},
        { type: "action", action: { type: "message", label: "🟡怪我あり", text: "怪我あり" }},
        { type: "action", action: { type: "message", label: "🟠避難中", text: "避難中" }},
        { type: "action", action: { type: "message", label: "🔴連絡不可", text: "連絡不可" }}
      ]
    }
  };

  for (let i = 1; i < data.length; i++) {
    const userId = data[i][0];
    if (!userId) continue;

    linePush_(userId, [message]);

    const userName = getUserNameById(userId);
    userList.push({
      lineId: userId,
      name: userName
    });

    Utilities.sleep(1000); // API制限対策
  }

  const timestamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm');
  saveSendLog(userList, timestamp); // 送信ログ保存
}


function saveSendLog(userList, timestamp) {
  const sheet = getSS_().getSheetByName('安否送信ログ');

  userList.forEach(user => {
    sheet.appendRow([
      timestamp,
      user.lineId,
      user.name
    ]);
  });
}


// テキスト送信（共通関数）
function sendTextMessage(userId, message) {
  if (!message || typeof message !== 'string' || message.trim() === '') {
    console.warn("⚠ メッセージが空です。送信をスキップします");
    return;
  }

  try {
    linePush_(userId, [{ type: "text", text: message }]);
    console.log(`✅ メッセージ送信成功: ${userId}`);
  } catch (e) {
    console.error(`❌ メッセージ送信失敗 (${userId}): ${e.message}`);
  }
}


/***************************************************************
 * 未回答者に安否確認を再送信する関数
 ***************************************************************/
function resendSafetyCheckToUnanswered() {
  const ss = getSS_();
  const logSheet = ss.getSheetByName("安否確認ログ");
  const memberSheet = ss.getSheetByName("メンバー");

  const logs = logSheet.getDataRange().getValues();
  const members = memberSheet.getDataRange().getValues();

  const answeredIds = logs.slice(1).map(row => row[1]); // B列: LINE ID

  const message = {
    type: "text",
    text: "【安否確認・🔁再送信】現在の状況を教えてください。",
    quickReply: {
      items: [
        { type: "action", action: { type: "message", label: "無事です", text: "無事です" }},
        { type: "action", action: { type: "message", label: "怪我あり", text: "怪我あり" }},
        { type: "action", action: { type: "message", label: "避難中", text: "避難中" }},
        { type: "action", action: { type: "message", label: "連絡不可", text: "連絡不可" }}
      ]
    }
  };

  let count = 0;
  for (let i = 1; i < members.length; i++) {
    const userId = members[i][0];
    if (!userId || answeredIds.includes(userId)) continue;

    linePush_(userId, [message]);

    count++;
    Utilities.sleep(500);
  }

  Logger.log(`未回答者 ${count} 名に送信しました`);
}


/***************************************************************
 * 怪我ありの人を管理者にLINE通知
 ***************************************************************/
function notifyAdminsOfInjuries() {
  const logSheet = getSS_().getSheetByName("安否確認ログ");
  const data = logSheet.getDataRange().getValues();

  // ヘッダー除外
  const body = data.slice(1);

  // LINE IDごとに最新ログを抽出
  const latestLogs = {};
  body.forEach(row => {
    const timestamp = new Date(row[0]);
    const lineId = row[1];
    if (!latestLogs[lineId] || timestamp > latestLogs[lineId].timestamp) {
      latestLogs[lineId] = { row, timestamp };
    }
  });

  // 最新ログの中で「怪我あり」だけ抽出
  const injured = Object.values(latestLogs)
    .map(obj => obj.row)
    .filter(row => row[3] === "怪我あり"); // D列 = 安否状況

  if (injured.length === 0) {
    Logger.log("怪我ありの対象者はいません");
    return;
  }

  // 管理者ID（複数対応）
  const injuryAdminIds = [
    "Uf760e5551fafc369a0a2527dc30cf563", // 石橋 強
    "Uc3b5a1ef7fe10c0a58c005393a322a16", // 大原 里奈
    "Uac398f61f46456f433324de690674a99"  // 平山　奈々
  ];

  const report = injured.map(row => `🆘 ${row[2]} さん（${formatDate(row[0])}）`).join("\n");

  const message = {
    type: "text",
    text: "⚠️【怪我の報告】⚠️\n以下の方が『怪我あり』と回答しています：\n\n" + report
  };

  injuryAdminIds.forEach(userId => {
    linePush_(userId, [message]);
    Utilities.sleep(500); // API制限対策
  });
}


/***************************************************************
 * 日付フォーマット関数（yyyy/MM/dd HH:mm）
 ***************************************************************/
function formatDate(date) {
  return Utilities.formatDate(new Date(date), "Asia/Tokyo", "yyyy/MM/dd HH:mm");
}


/***************************************************************
 * イベント一覧：Row ID → イベントID（A列）へ同期
 * Row IDが存在し、A列が空欄なら、Row IDをイベントIDとしてコピー
 ***************************************************************/
function syncEventIdWithRowId() {
  const sheet = getSS_().getSheetByName("イベント一覧");
  const data = sheet.getDataRange().getValues();

  for (let i = 1; i < data.length; i++) {
    const eventId = data[i][0];     // A列：イベントID
    const rowId = data[i][8];       // I列：Row ID（Glideが自動生成）

    if (!eventId && rowId) {
      sheet.getRange(i + 1, 1).setValue(rowId); // A列へセット
      Logger.log(`✅ Row ID (${rowId}) をイベントIDにコピーしました（行 ${i + 1}）`);
    }
  }
}

function setTriggerForEventIdSync() {
  // 毎5分おきに実行するトリガーを作成
  ScriptApp.newTrigger("syncEventIdWithRowId")
    .timeBased()
    .everyMinutes(5)
    .create();
}


/***************************************************************
 * 1. イベント出欠通知送信関数（クイックリプライ形式）
 ***************************************************************/
function sendAttendanceRequest(eventId) {
  const sheet = getSS_().getSheetByName("イベント一覧");
  const data = sheet.getDataRange().getValues();

  const row = data.find((r, i) => i > 0 && r[0] === eventId);
  if (!row) {
    Logger.log("❌ イベントが見つかりません: " + eventId);
    return;
  }

  const eventName = row[1];
  const eventDate = Utilities.formatDate(new Date(row[2]), 'Asia/Tokyo', 'yyyy/MM/dd');
  const eventTime = Utilities.formatDate(new Date(row[3]), 'Asia/Tokyo', 'HH:mm');
  const venue = row[4];
  const recipients = row[5].split(','); // LINE ID（カンマ区切り）

  const messageText = `📅 イベント出欠確認\n\n` +
                      `イベント名：${eventName}\n` +
                      `日時：${eventDate} ${eventTime}\n` +
                      `会場：${venue}\n\n以下から出欠を選択してください。`;

  const quickReplyItems = [
    { type: "action", action: { type: "message", label: "✅ 出席", text: `出席:${eventId}:${eventName}` }},
    { type: "action", action: { type: "message", label: "⏰ 遅刻", text: `遅刻:${eventId}:${eventName}` }},
    { type: "action", action: { type: "message", label: "🤔 未定", text: `未定:${eventId}:${eventName}` }},
    { type: "action", action: { type: "message", label: "❌ 欠席", text: `欠席:${eventId}:${eventName}` }}
  ];

  recipients.forEach(userId => {
    try {
      linePush_(userId.trim(), [{
        type: "text",
        text: messageText,
        quickReply: { items: quickReplyItems }
      }]);
      Logger.log(`✅ 通知成功: ${userId}`);
    } catch (e) {
      Logger.log(`❌ 通知失敗: ${userId} / ${e.message}`);
    }
    Utilities.sleep(500); // レート制限対策
  });
}


function testQuickReply() {
  const testUserId = "Uf760e5551fafc369a0a2527dc30cf563"; // 管理者など
  const testEventId = "QHzEz2-mRvqt4WfZ90FAJA";
  const testMessage = "🧪 テストイベント出欠確認です。";

  sendQuickReply(testUserId, testMessage, [
    { label: "✅ 出席", text: `出席:${testEventId}` },
    { label: "⏰ 遅刻", text: `遅刻:${testEventId}` },
    { label: "🤔 未定", text: `未定:${testEventId}` },
    { label: "❌ 欠席", text: `欠席:${testEventId}` },
  ]);
}


/***************************************************************
 * sendQuickReply関数：クイックリプライ形式でメッセージ送信
 ***************************************************************/
function sendQuickReply(userId, text, items) {
  if (!text || text.trim() === "") {
    Logger.log("⚠ メッセージが空です。送信をスキップします");
    return;
  }

  try {
    const response = linePush_(userId, [{
      type: "text",
      text: text,
      quickReply: {
        items: items.map(item => ({
          type: "action",
          action: { type: "message", label: item.label, text: item.text }
        }))
      }
    }]);
    Logger.log("✅ LINE送信完了 → userId: " + userId);
    Logger.log(response.getContentText());
  } catch (err) {
    Logger.log("❌ LINE送信失敗 → userId: " + userId);
    Logger.log(err);
  }
}

/***************************************************************
 * クイックリプライ応答をログへ記録する関数
 ***************************************************************/
function recordAttendanceStatus(userId, messageText) {
  Logger.log("📩 recordAttendanceStatus called with: " + messageText);

  const parts = messageText.split(":");
  if (parts.length < 2) {
    Logger.log("⚠ メッセージの形式が不正です: " + messageText);
    return;
  }

  const status = parts[0];            // 例: 出席
  const eventId = parts[1];           // 例: QHzEz2-xxxxx
  const eventNameFromText = parts[2]; // 任意: イベント名

  const ss = getSS_();
  const eventSheet = ss.getSheetByName("イベント一覧");
  const logSheet = ss.getSheetByName("イベント出欠ログ");
  const memberSheet = ss.getSheetByName("メンバー");

  const eventData = eventSheet.getDataRange().getValues();
  // A列（イベントID）・I列（Row ID）どちらでも一致すればOK
  const eventRow = eventData.find((row, i) => i > 0 && (row[0] === eventId || row[8] === eventId));
  if (!eventRow) {
    Logger.log("⚠ イベントIDが一致しません: " + eventId);
    return;
  }

  const eventName = eventRow[1]; // B列：イベント名
  const memberData = memberSheet.getDataRange().getValues();
  const memberRow = memberData.find((row, i) => i > 0 && row[0] === userId);
  const userName = memberRow ? memberRow[1] : "不明";

  logSheet.appendRow([
    new Date(),
    userId,
    userName,
    eventId,
    eventNameFromText || eventName,
    status,
    new Date()
  ]);

  Logger.log("✅ 出欠記録完了: " + userId + " / " + eventName + " / " + status);
}


/***************************************************************
 * Glideからの実行指示をチェック（定期実行）
 ***************************************************************/
function checkMeetingTrigger() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const settingSheet = ss.getSheetByName('会議設定');

  const lastRow = settingSheet.getLastRow();
  const triggerValue = settingSheet.getRange(lastRow, 1).getValue();

  if (triggerValue === '会議実行') {
    onFormSubmit();
    settingSheet.getRange(lastRow, 1).setValue('実行済');
  }
}


/***************************************************************
 * Glideからの集計実行指示チェック関数（最終行判定版）
 ***************************************************************/
function checkAggregateTrigger() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const settingSheet = ss.getSheetByName('集計実行');

  const lastRow = settingSheet.getLastRow();
  const triggerValue = settingSheet.getRange(lastRow, 1).getValue();

  if (triggerValue === '集計実行') {
    aggregateAndSaveMonthlyData();
    settingSheet.getRange(lastRow, 1).setValue('実行済');
  }
}


/***************************************************************
 * 【通知用】グループ通知（1本に統合）
 *  従来は同名関数が2つあり、後ろの broadcast（友だち全員宛て）が使われていました。
 *  LINEの通数を使い切らないよう、既定は管理者だけ（LINE_GROUP_MODE で変えられる）。
 ***************************************************************/
function sendLineMessageToGroup(message) { return appGroupSend_([{ type: 'text', text: message }]); }
/** 「グループ宛て」のお知らせ（PDFの保存・新しい記録・発熱・JR・県の新着）の送り先
 *  LINE_GROUP_MODE＝admin（既定：管理者だけ）／group（LINEグループ）／broadcast（友だち全員）／off（送らない。アプリで見る）
 *  ※LINEの通数は「受け取った人数」で数える。broadcast は友だちの人数分、group はグループの人数分を1回で使う */
function appGroupSend_(messages) {
  const mode = prop_('LINE_GROUP_MODE', 'admin');
  if (mode === 'off') return { getResponseCode: () => 200, getContentText: () => '{"off":true}' };
  if (mode === 'group') return linePush_(LINE_GROUP_ID, messages);
  if (mode === 'broadcast') return lineFetch_(LINE_BROADCAST_URL, { messages: messages });
  let last = { getResponseCode: () => 200, getContentText: () => '{}' };
  adminIds.forEach(id => { const r = linePush_(id, messages); if (r.getResponseCode() !== 200) last = r; });
  return last;
}

// ========================================================
// シートジャンプ
// ========================================================

function jumpToSheet(sheetName) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(sheetName);
  if (sheet) {
    ss.setActiveSheet(sheet);
  } else {
    SpreadsheetApp.getUi().alert('シート "' + sheetName + '" が見つかりません。');
  }
}

function jumpToSheet1() { jumpToSheet("個別支援会議録テンプレート"); }
function jumpToSheet2() { jumpToSheet("アセスメント表テンプレート"); }
function jumpToSheet3() { jumpToSheet("個別支援計画書テンプレート"); }
function jumpToSheet4() { jumpToSheet("会議録テンプレート"); }
function jumpToSheet5() { jumpToSheet("個別支援計画モニタリング面談記録テンプレート"); }
function jumpToSheet6() { jumpToSheet("他機関連携記録テンプレート"); }
function jumpToSheet7() { jumpToSheet("相談記録テンプレート"); }
function jumpToSheet8() { jumpToSheet("支援計画作成面談表テンプレート"); }
function jumpToSheet9() { jumpToSheet("個人の強みと課題表テンプレート"); }
function jumpToSheet10() { jumpToSheet("支援経過記録テンプレート"); }
function jumpToSheet11() { jumpToSheet("ヒヤリハットテンプレート"); }
function jumpToSheet12() { jumpToSheet("感染症報告テンプレート"); }
function jumpToSheet13() { jumpToSheet("モニタリング会議録テンプレート"); }

function jumpToSheet14() { jumpToSheet("加－44－２就労移行支援体制加算テンプレート"); }
function jumpToSheet15() { jumpToSheet("【加－２】福祉専門職員配置等加算テンプレート"); }
function jumpToSheet16() { jumpToSheet("付表１７ テンプレート"); }
function jumpToSheet17() { jumpToSheet("共－２従業者の勤務の体制テンプレート"); }
function jumpToSheet18() { jumpToSheet("共－１介護給付体制等状況一覧表テンプレート"); }
function jumpToSheet19() { jumpToSheet("【加－41】送迎加算に関する届出書テンプレート"); }
function jumpToSheet20() { jumpToSheet("基－３テンプレート"); }

function jumpToSheet21() { jumpToSheet("施設外実績記録テンプレート"); }
function jumpToSheet22() { jumpToSheet("研修受講報告書テンプレート"); }
function jumpToSheet23() { jumpToSheet("利用者スキルシートテンプレート"); }
function jumpToSheet24() { jumpToSheet("面接シートテンプレート"); }
function jumpToSheet25() { jumpToSheet("欠席時対応(加算)記録表テンプレート"); }
function jumpToSheet26() { jumpToSheet("賃金工賃実績報告調査表テンプレート"); }

function createOnChangeTrigger() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (trigger.getHandlerFunction() === 'handleChange') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
  ScriptApp.newTrigger('handleChange')
    .forSpreadsheet(ss)
    .onChange()
    .create();
}

function onChange(e) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const activeSheet = ss.getActiveSheet();

  if (activeSheet.getName() !== '施設外実績記録表') return;

  const sheet = ss.getSheetByName('施設外実績記録表');
  const lastRow = sheet.getLastRow();

  const participantCell = sheet.getRange(lastRow, 10).getValue(); // J列
  if (!participantCell) return;

  transferAndSaveSisetugaizishuKiroku();
  transferToTimeSheetFromRecord();
}


function handleChange(e) {
  var sheet = e.source ? e.source.getActiveSheet() : SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var sheetName = sheet.getName();
  var lastRow = sheet.getLastRow();
  var userName = "";

  if (![
    'アセスメントシート暫定時',
    '就労アセスメント',
    '個別支援会議録',
    '個別支援計画の作成に係るアセスメント表',
    '個別支援計画書',
    '会議録',
    '個別支援計画モニタリング面談記録',
    '他機関連携記録',
    'ヒヤリハット報告書',
    '支援計画作成面談表',
    '個人の強みと課題表',
    '施設外実績記録表',
    '施設外タイムシート',
    '相談記録',
    '相談記録表',
    'モニタリング会議',
    'モニタリング会議録',
    '支援経過記録',
    '感染症報告',
    '研修受講報告書',
    '基－３基本報酬算定区分',
    '付表１７  介護給付費等算定に係る体制等に関する届出書',
    '【加－41】送迎加算に関する届出書',
    '加－44－２ 就労移行支援体制加算に関する届出書',
    '【加－２】福祉専門職員配置等加算に関する届出書',
    '共－１介護給付費等の算定に係る体制等状況一覧表',
    '利用者スキルシート',
    '面接シート',
    '欠席時対応(加算)記録表',
    '賃金工賃実績報告調査表'
  ].includes(sheetName)) return;

  if (sheetName === '支援計画作成面談表') {
    userName = sheet.getRange('B2').getValue();
  } else if (sheetName === '個別支援計画モニタリング面談記録') {
    userName = sheet.getRange('D2').getValue();
  } else if (sheetName === '個別支援会議録') {
    userName = sheet.getRange('A1').getValue();
  } else if (sheetName === '個別支援計画の作成に係るアセスメント表') {
    userName = sheet.getRange('E2').getValue();
  } else if (sheetName === '個別支援計画書') {
    userName = sheet.getRange('A2').getValue();
  } else if (sheetName === '他機関連携記録') {
    userName = sheet.getRange('A1').getValue();
  }
  switch (sheetName) {
    case '個別支援会議録':
      transferAndSaveMeetingRecord(sheet, lastRow);
      break;
    case '個別支援計画の作成に係るアセスメント表':
      transferAndSaveAssessmentData(sheet, lastRow, userName);
      break;
    case '個別支援計画書':
      transferAndSavePlanData(sheet, lastRow, userName);
      break;
    case '会議録':
      transferAndSaveMeetingNotes(sheet, lastRow);
      break;
    case '個別支援計画モニタリング面談記録':
      processSupportMeetingMonitoringRecord(sheet, lastRow, userName);
      break;
    case '他機関連携記録':
      transferAndSaveCollaborationRecord(sheet, lastRow);
      break;
    case 'ヒヤリハット報告書':
      transferAndSaveHiyariHattoReport(sheet, lastRow);
      break;
    case '支援計画作成面談表':
      transferAndSaveSupportPlanInterview(sheet, lastRow, userName);
      break;
    case '個人の強みと課題表':
      transferAndSaveToPDF(sheet, lastRow);
      break;
    case '施設外実績記録表':
      transferAndSaveSisetugaizishuKiroku();
      break;
    case '施設外タイムシート':
      transferToTimeSheetFromRecord();
      break;
    case '相談記録':
    case '相談記録表':
      transferAndSaveSoudanKiroku(sheet, lastRow);
      break;
    case 'モニタリング会議':
    case 'モニタリング会議録':
      transferAndSaveMonitaringKiroku(sheet, lastRow);
      break;
    case '支援経過記録':
      transferAndSaveShienKeikaKirokuHyou(sheet, lastRow);
      break;
    case '感染症報告':
      transferAndSaveKansenHoukoku(sheet, lastRow);
      break;
    case '研修受講報告書':
      updatetransferAndSaveKenshuHoukoku(sheet, lastRow);
      break;
    case '基－３基本報酬算定区分':
      transferAndSaveBasicCompensationRecord();
      break;
    case '付表１７  介護給付費等算定に係る体制等に関する届出書':
      transferAndSaveFuhyou17Part1();
      break;
    case '【加－41】送迎加算に関する届出書':
      transferAndSaveTransportationAddOn();
      break;
    case '加－44－２ 就労移行支援体制加算に関する届出書':
      transferAndSaveShuroIkoshienTaiseiKasan();
      break;
    case '【加－２】福祉専門職員配置等加算に関する届出書':
      transferAndSaveFukushiSenmonAdjusted();
      break;
    case '共－１介護給付費等の算定に係る体制等状況一覧表':
      transferMappingItems_C_F();
      break;
    case '利用者スキルシート':
      transferSkillSheetData();
      break;
    case '面接シート':
      transferInterviewData();
      break;
    case '就労アセスメント':
      transferAssessmentToTemplate();
      break;
    case 'アセスメントシート暫定時':
      setAssessmentTemplate();
      break;
    case '欠席時対応(加算)記録表':
      processAbsenceSupportRecord();
      break;
    case '賃金工賃実績報告調査表':
      processWagePerformanceReport();
      break;
  }
}


/**
 * transcribeAudioFromGlide
 * Glideから送信された音声URLを文字起こしし、結果をスプレッドシートに記録
 */
function transcribeAudioFromGlide() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Glide音声ログ");
  const lastRow = sheet.getLastRow();
  const audioUrl = sheet.getRange(lastRow, 5).getValue(); // E列：音声URL
  if (!audioUrl) {
    Logger.log("音声URLが空です");
    return;
  }

  try {
    const audioBlob = UrlFetchApp.fetch(audioUrl).getBlob();
    const base64Audio = Utilities.base64Encode(audioBlob.getBytes());

    const payload = {
      config: {
        encoding: "WEBM_OPUS",
        sampleRateHertz: 16000,
        languageCode: "ja-JP"
      },
      audio: { content: base64Audio }
    };

    const apiKey = prop_('SPEECH_API_KEY');
    if (!apiKey) throw new Error('スクリプトプロパティ SPEECH_API_KEY が未設定です');
    const url = `https://speech.googleapis.com/v1/speech:recognize?key=${apiKey}`;
    const options = {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    };

    const response = UrlFetchApp.fetch(url, options);
    const result = JSON.parse(response.getContentText());
    const transcript = result.results?.[0]?.alternatives?.[0]?.transcript || "文字起こし失敗";
    sheet.getRange(lastRow, 6).setValue(transcript); // F列

  } catch (e) {
    Logger.log("エラー：" + e.message);
    sheet.getRange(lastRow, 6).setValue("エラー：" + e.message);
  }
}


function fetchWeatherInfoEmails_v2() {
  const SHEET_NAME = '天候情報';
  const LABEL_NAME = '天候情報メール';
  const MAX_ROWS = 50;

  const ss = getSS_();
  const sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['受信日時', '送信元', '件名', '本文', '一意キー']);
  }

  const lastRow = sheet.getLastRow();
  const keyCount = Math.min(MAX_ROWS, lastRow - 1);
  const existingKeys = new Set();
  if (keyCount > 0) {
    const keys = sheet.getRange(lastRow - keyCount + 1, 5, keyCount, 1).getValues().flat();
    keys.forEach(key => existingKeys.add(key));
  }

  const label = GmailApp.getUserLabelByName(LABEL_NAME);
  if (!label) {
    Logger.log("❌ ラベルが存在しません: " + LABEL_NAME);
    return;
  }

  // Gmailの1日の回数を使い切らないように、未読のメールがあるスレッドだけを読む（読んだら既読にする）
  const threads = GmailApp.search('label:"' + LABEL_NAME + '" is:unread', 0, 30);
  Logger.log("✅ スレッド数: " + threads.length);

  let count = 0;

  threads.forEach(thread => {
    thread.getMessages().forEach(msg => {
      if (!msg.isUnread()) return;

      const dateStr = Utilities.formatDate(msg.getDate(), Session.getScriptTimeZone(), "yyyy/MM/dd HH:mm");
      const subject = msg.getSubject();
      const from = msg.getFrom();
      const key = `${dateStr}｜${subject}｜${from}`;

      if (!existingKeys.has(key)) {
        sheet.appendRow([dateStr, from, subject, msg.getPlainBody(), key]);
        existingKeys.add(key);
        count++;
      }
      msg.markRead();
    });
  });

  Logger.log("✅ 登録したメール数: " + count);

  const nowRow = sheet.getLastRow();
  if (nowRow > MAX_ROWS + 1) {
    const delCount = nowRow - MAX_ROWS - 1;
    sheet.deleteRows(2, delCount);
    Logger.log(`✅ ${delCount}行の古いデータを削除`);
  }
}


/**
 * Gmailラベル「【通所・施設系】障がい連絡用」の未記録メールのみ
 * スプレッドシート「障がい連絡用」に追記（メールID管理）
 */
function fetchDisabilityContactEmails_v2() {
  var SHEET_NAME  = '障がい連絡用';
  var LABEL_NAME  = '【通所・施設系】障がい連絡用';

  var ss    = getSS_();
  var sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['タイムスタンプ', '送信先', '表題', '本文', 'メールID']);
  }

  var recordedIds = new Set(
    sheet.getRange(2, 5, Math.max(1, sheet.getLastRow() - 1), 1).getValues().flat()
  );

  // Gmailの1日の回数を使い切らないように、直近14日・前回より後に届いたスレッドだけを読む
  var propKey = 'GM_SINCE_' + SHEET_NAME, since = Number(PROPS_.getProperty(propKey) || 0), started = Date.now();
  var threads = GmailApp.search('label:"' + LABEL_NAME + '" newer_than:14d', 0, 50);
  threads.forEach(function(thread) {
    if (since && thread.getLastMessageDate().getTime() < since - 10 * 60000) return;
    thread.getMessages().forEach(function(msg) {
      var msgId = msg.getId();
      if (!recordedIds.has(msgId)) {
        sheet.appendRow([msg.getDate(), msg.getTo(), msg.getSubject(), msg.getPlainBody(), msgId]);
      }
    });
  });
  PROPS_.setProperty(propKey, String(started));
}


/**
 * Gmailラベル「賃金向上センター案件」の未記録メールのみ
 * スプレッドシート「賃金向上センター」に追記（メールID管理）
 */
function fetchWageCenterEmails_v2() {
  var SHEET_NAME  = '賃金向上センター';
  var LABEL_NAME  = '賃金向上センター案件';

  var ss    = getSS_();
  var sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['タイムスタンプ', '送信元', '表題', '本文', 'メールID']);
  }

  var recordedIds = new Set(
    sheet.getRange(2, 5, Math.max(1, sheet.getLastRow() - 1), 1).getValues().flat()
  );

  // Gmailの1日の回数を使い切らないように、直近14日・前回より後に届いたスレッドだけを読む
  var propKey = 'GM_SINCE_' + SHEET_NAME, since = Number(PROPS_.getProperty(propKey) || 0), started = Date.now();
  var threads = GmailApp.search('label:"' + LABEL_NAME + '" newer_than:14d', 0, 50);
  threads.forEach(function(thread) {
    if (since && thread.getLastMessageDate().getTime() < since - 10 * 60000) return;
    thread.getMessages().forEach(function(msg) {
      var msgId = msg.getId();
      if (!recordedIds.has(msgId)) {
        sheet.appendRow([msg.getDate(), msg.getFrom(), msg.getSubject(), msg.getPlainBody(), msgId]);
      }
    });
  });
  PROPS_.setProperty(propKey, String(started));
}


function transferAssessmentToTemplate() {
  var ss = getSS_();
  var source = ss.getSheetByName('就労アセスメント');
  var target = ss.getSheetByName('就労アセスメントシートテンプレート');
  var lastRow = source.getLastRow();
  var lastCol = source.getLastColumn();

  if (lastRow < 2) {
    Logger.log("就労アセスメント：データがありません。");
    return;
  }

  var row = source.getRange(lastRow, 1, 1, lastCol).getValues()[0];

  // --- ① 必要箇所の事前クリア ---
  for (var i = 0; i < 5; i++) {
    var baseRow = 13 + i * 2;
    target.getRange("H"  + baseRow).clearContent();
    target.getRange("U"  + baseRow).clearContent();
    target.getRange("AD" + baseRow).clearContent();
    target.getRange("AJ" + baseRow).clearContent();
    target.getRange("AS" + baseRow).clearContent();
    target.getRange("BB" + baseRow).clearContent();
    target.getRange("J"  + (baseRow + 1)).clearContent();
    target.getRange("T"  + (baseRow + 1)).clearContent();
    target.getRange("AJ" + (baseRow + 1)).clearContent();
    target.getRange("AX" + (baseRow + 1)).clearContent();
  }

  target.getRange("A40:Y45").clearContent();

  target.getRange("H49").clearContent(); target.getRange("U49").clearContent();
  target.getRange("H50").clearContent(); target.getRange("U50").clearContent();
  target.getRange("H55").clearContent(); target.getRange("U55").clearContent();
  target.getRange("H56").clearContent(); target.getRange("U56").clearContent();
  target.getRange("H67").clearContent(); target.getRange("U67").clearContent();
  target.getRange("H68").clearContent(); target.getRange("U68").clearContent();

  // --- ② 通常の転記処理 ---
  target.getRangeList(["H6", "N6", "T6", "Z6", "AF6", "AL6", "AR6", "H8", "T8", "AC8", "AO8", "H10", "P10", "Z11", "AF11", "Y78", "AE78", "H79", "N79", "V79", "AD79", "AL79", "AT79", "BB79"]).clearContent();   // 前の記録の〇などが残らないように
  target.getRange("AP2").setValue(row[0]);
  target.getRange("G3").setValue(row[1]);
  target.getRange("AK3").setValue(row[2]);
  target.getRange("AY3").setValue(row[3]);
  target.getRange("G5").setValue(row[4]);
  target.getRange("T5").setValue(row[5]);
  target.getRange("Y5").setValue(row[6]);
  target.getRange("AF5").setValue(row[7]);
  target.getRange("AZ5").setValue(row[8]);

  var kubun = row[9] + "";
  if (kubun.indexOf("身体") !== -1) target.getRange("H6").setValue("〇");
  if (kubun.indexOf("知的") !== -1) target.getRange("N6").setValue("〇");
  if (kubun.indexOf("精神") !== -1) target.getRange("T6").setValue("〇");
  if (kubun.indexOf("腎臓") !== -1) target.getRange("Z6").setValue("〇");
  if (kubun.indexOf("難病") !== -1) target.getRange("AF6").setValue("〇");
  if (kubun.indexOf("発達") !== -1) target.getRange("AL6").setValue("〇");
  if (kubun.indexOf("高次脳機能障害") !== -1) target.getRange("AR6").setValue("〇");

  var techou = row[10] + "";
  if (techou.indexOf("身体障害者手帳") !== -1) target.getRange("H8").setValue("〇");
  if (techou.indexOf("療育手帳") !== -1) target.getRange("T8").setValue("〇");
  if (techou.indexOf("精神保健福祉手帳") !== -1) target.getRange("AC8").setValue("〇");
  if (techou.indexOf("主治医の意見書") !== -1) target.getRange("AO8").setValue("〇");
  target.getRange("G9").setValue(row[11]);

  var genin = row[12] + "";
  if (genin.indexOf("事故") !== -1) target.getRange("H10").setValue("〇");
  if (genin.indexOf("疾病") !== -1) target.getRange("P10").setValue("〇");
  target.getRange("AD10").setValue(row[12]);
  target.getRange("G11").setValue(row[13]);

  var hasse = row[14] + "";
  if (hasse === "あり") target.getRange("Z11").setValue("〇");
  if (hasse === "なし") target.getRange("AF11").setValue("〇");

  target.getRange("G12").setValue(row[15]);
  target.getRange("BA12").setValue(row[16]);

  for (var i = 0; i < 5; i++) {
    var idx = 17 + i * 11;
    var baseRow = 13 + i * 2;
    target.getRange("H"  + baseRow).setValue(row[idx + 0]);
    target.getRange("U"  + baseRow).setValue(row[idx + 1]);
    target.getRange("AD" + baseRow).setValue(row[idx + 2]);
    target.getRange("AJ" + baseRow).setValue(row[idx + 3]);
    target.getRange("AS" + baseRow).setValue(row[idx + 4]);
    target.getRange("BB" + baseRow).setValue(row[idx + 5]);
    target.getRange("J"  + (baseRow + 1)).setValue(row[idx + 6]);
    target.getRange("T"  + (baseRow + 1)).setValue(row[idx + 7]);
    target.getRange("AJ" + (baseRow + 1)).setValue(row[idx + 8]);
    target.getRange("AX" + (baseRow + 1)).setValue(row[idx + 9]);
  }

  target.getRange("A40").setValue(row[71]);
  target.getRange("Y40").setValue(row[72]);

  target.getRange("H47").setValue(row[73]);
  target.getRange("U47").setValue(row[74]);
  target.getRange("H48").setValue(row[75]);
  target.getRange("H53").setValue(row[76]);
  target.getRange("U53").setValue(row[77]);
  target.getRange("H54").setValue(row[78]);
  target.getRange("H67").setValue(row[79]);
  target.getRange("U67").setValue(row[80]);
  target.getRange("H68").setValue(row[81]);

  if ((row[82] + "") === "あり") target.getRange("Y78").setValue("〇");
  if ((row[82] + "") === "なし") target.getRange("AE78").setValue("〇");

  var commute = row[83] + "";
  if (commute.indexOf("電車") !== -1) target.getRange("H79").setValue("〇");
  if (commute.indexOf("バス") !== -1) target.getRange("N79").setValue("〇");
  if (commute.indexOf("マイカー") !== -1) target.getRange("V79").setValue("〇");
  if (commute.indexOf("バイク") !== -1) target.getRange("AD79").setValue("〇");
  if (commute.indexOf("自転車") !== -1) target.getRange("AL79").setValue("〇");
  if (commute.indexOf("徒歩") !== -1) target.getRange("AT79").setValue("〇");
  if (commute.indexOf("その他") !== -1) target.getRange("BB79").setValue("〇");

  target.getRange("K80").setValue(row[84]);
  target.getRange("K83").setValue(row[85]);
  target.getRange("K87").setValue(row[86]);
  target.getRange("K91").setValue(row[87]);
  target.getRange("K97").setValue(row[88]);
  target.getRange("K105").setValue(row[89]);
  target.getRange("K113").setValue(row[90]);
  target.getRange("K118").setValue(row[91]);
  target.getRange("A1").setValue(row[92]);

  generateDynamicGenogram();

  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(target, '1ITWZl0qiX6BgmqnVn-QFir5D1lEEZT69');
}


/**
 * ジェノグラム自動生成
 */
function generateDynamicGenogram() {
  var target = getSS_().getSheetByName("就労アセスメントシートテンプレート");

  function getSymbol(gender, isDeceased, isSelf) {
    if (isSelf) return gender === '女' ? '◎' : '回';
    if (isDeceased) return gender === '女' ? '●' : '■';
    return gender === '女' ? '○' : '□';
  }
  function setSymbolWithFill(cellRef, symbol, isDeceased) {
    const cell = target.getRange(cellRef);
    cell.setValue(symbol || '');
    cell.setBackground(symbol ? (isDeceased ? '#FFFFFF' : 'white') : 'white');
  }

  [
    'Y26','AE26','Y29','S29','V29','Y32','Y34','P34','J34',
    'AE29','AK29','AQ29','AH29','AN29','AB26','AB27','AB29'
  ].forEach(c => target.getRange(c).clearContent());

  var selfGender = target.getRange("T5").getValue();
  var familyMembers = [];
  for (var i = 0; i < 5; i++) {
    var baseRow = 13 + i * 2;
    var name = target.getRange("H" + baseRow).getValue();
    var relation = target.getRange("U" + baseRow).getValue();
    var gender = target.getRange("AD" + baseRow).getValue();
    var remarks = target.getRange("AX" + (baseRow + 1)).getValue();
    familyMembers.push({ name, relation, gender, remarks });
  }

  var father = familyMembers.find(m => (m.relation || '').includes('父'));
  var mother = familyMembers.find(m => (m.relation || '').includes('母'));
  setSymbolWithFill('Y26', father ? getSymbol(father.gender, father.remarks === '他界', false) : '', father?.remarks === '他界');
  setSymbolWithFill('AE26', mother ? getSymbol(mother.gender, mother.remarks === '他界', false) : '', mother?.remarks === '他界');
  if (father || mother) target.getRange('AB26').setValue('─');
  if (father || mother) target.getRange('AB27').setValue('│');

  setSymbolWithFill('AB29', getSymbol(selfGender, false, true), false);

  var siblings = (familyMembers.filter(m =>
    ['兄','弟','姉','妹','長男','次男','三男','長女','次女','三女'].some(r => (m.relation || '').includes(r))
  )) || [];
  var siblingCells = ['AH29','AN29','AT29'];
  siblings.slice(0,3).forEach((s, i) =>
    setSymbolWithFill(siblingCells[i], getSymbol(s.gender, s.remarks === '他界', false), s.remarks === '他界')
  );
  if (siblings.length > 1) target.getRange('AE29').setValue('ー');
  if (siblings.length > 2) target.getRange('AK29').setValue('ー');
  if (siblings.length > 3) target.getRange('AQ29').setValue('ー');
  if (siblings.length > 0) target.getRange('AE29').setValue('─');

  var spouse = familyMembers.find(m => ['妻','夫','配偶者'].some(r => (m.relation || '').includes(r)));
  var isDivorced = spouse && (spouse.relation && spouse.relation.includes('離婚'));
  if (spouse) {
    setSymbolWithFill('V29', getSymbol(spouse.gender, spouse.remarks === '他界', false), spouse.remarks === '他界');
    target.getRange('Y29').setValue(isDivorced ? '─//─' : '─');
  }

  var children = (familyMembers.filter(m =>
    ['子','実子','長男','次男','三男','長女','次女','三女'].some(r => (m.relation || '').includes(r))
  )) || [];
  if (children.length > 0) target.getRange('Y32').setValue('|');
  if (children.length > 1) target.getRange('V34').setValue('ー');
  if (children.length > 2) target.getRange('P34').setValue('ー');
  var childCells = ['Y34','S34','M34'];
  children.slice(0,3).forEach((c, i) =>
    setSymbolWithFill(childCells[i], getSymbol(c.gender, c.remarks === '他界', false), c.remarks === '他界')
  );
}


/**
 * 「アセスメントシート暫定時」の最新回答を
 * 「アセスメントシートテンプレート(暫定時)」へ転記
 */
function setAssessmentTemplate() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var srcSheet = ss.getSheetByName('アセスメントシート暫定時');
  var dstSheet = ss.getSheetByName('アセスメントシートテンプレート(暫定時)');

  var lastRow = srcSheet.getLastRow();
  var data = srcSheet.getRange(lastRow, 1, 1, srcSheet.getLastColumn()).getValues()[0];
  var userName = data[0];
  var belong   = data[1];
  var evaluator= data[2];
  var evalDate = data[3];
  var saveName = data[34];

  dstSheet.getRange("C3").setValue(userName);
  dstSheet.getRange("C4").setValue(belong);
  dstSheet.getRange("G3").setValue(evaluator);
  dstSheet.getRange("G4").setValue(evalDate);
  dstSheet.getRange("A1").setValue(saveName);

  var answers = [];
  for (var i = 4; i < 34; i += 3) {
    answers.push(data[i]);
  }

  for (var i = 0; i < answers.length; i++) {
    var match = String(answers[i]).match(/^([0-9]+)\./);
    var num = match ? parseInt(match[1], 10) : "";
    dstSheet.getRange(20 + i, 6).setValue(num);
  }

  var circleCols = [5, 7, 9, 11]; // E/G/I/K列
  for (var i = 0; i < answers.length; i++) circleCols.forEach(function(c) { dstSheet.getRange(8 + i, c).clearContent(); });   // 前の記録の〇が残らないように
  for (var i = 0; i < answers.length; i++) {
    var match = String(answers[i]).match(/^([0-9]+)\./);
    var num = match ? parseInt(match[1], 10) : 0;
    if (num >= 1 && num <= 4) {
      var col = circleCols[num - 1];
      dstSheet.getRange(8 + i, col).setValue("〇");
    }
  }
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(dstSheet, '11rWyIANdRVvBBwu59DObeqWNiJ5dw26z');
}


function transferAndSaveMeetingRecord() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('個別支援会議録');
  var targetSheet = ss.getSheetByName('個別支援会議録テンプレート');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange('A' + lastRow + ':AH' + lastRow).getValues()[0];
  targetSheet.getRange('B2').setValue(values[0]);
  targetSheet.getRange('D2').setValue(values[1]);
  targetSheet.getRange('H2').setValue(values[2]);
  targetSheet.getRange('B3').setValue(values[3]);
  targetSheet.getRange('D3').setValue(values[4]);
  targetSheet.getRange('H3').setValue(values[5]);
  targetSheet.getRange('B4').setValue(values[6]);
  targetSheet.getRange('D4').setValue(values[7]);
  targetSheet.getRange('H4').setValue(values[8]);
  targetSheet.getRange('B5').setValue(values[9]);
  targetSheet.getRange('B8').setValue(values[10]);
  targetSheet.getRange('C8').setValue(values[11]);
  targetSheet.getRange('F8').setValue(values[12]);
  targetSheet.getRange('H8').setValue(values[13]);
  targetSheet.getRange('B9').setValue(values[14]);
  targetSheet.getRange('C9').setValue(values[15]);
  targetSheet.getRange('F9').setValue(values[16]);
  targetSheet.getRange('H9').setValue(values[17]);
  targetSheet.getRange('B10').setValue(values[18]);
  targetSheet.getRange('C10').setValue(values[19]);
  targetSheet.getRange('F10').setValue(values[20]);
  targetSheet.getRange('H10').setValue(values[21]);
  targetSheet.getRange('B11').setValue(values[22]);
  targetSheet.getRange('C11').setValue(values[23]);
  targetSheet.getRange('F11').setValue(values[24]);
  targetSheet.getRange('H11').setValue(values[25]);
  targetSheet.getRange('B14').setValue(values[26]);
  targetSheet.getRange('B15').setValue(values[27]);
  targetSheet.getRange('B17').setValue(values[28]);
  targetSheet.getRange('B19').setValue(values[29]);
  targetSheet.getRange('B21').setValue(values[30]);
  targetSheet.getRange('B23').setValue(values[32]);
  targetSheet.getRange('A1').setValue(values[33]);
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1oZWO-u-bU4a1V3TMj7DihHQ8S7BguG6a');
}


function transferAndSaveAssessmentData() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('個別支援計画の作成に係るアセスメント表');
  var targetSheet = ss.getSheetByName('アセスメント表テンプレート');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange('A' + lastRow + ':AC' + lastRow).getValues()[0];
  targetSheet.getRange('J2').setValue(values[0]);
  targetSheet.getRange('V2').setValue(values[1]);
  targetSheet.getRange('J3').setValue(values[2]);
  targetSheet.getRange('V3').setValue(values[3]);
  targetSheet.getRange('E4').setValue(values[4]);
  targetSheet.getRange('L4').setValue(values[5]);
  targetSheet.getRange('Q4').setValue(values[6]);
  targetSheet.getRange('Y4').setValue(values[7]);
  targetSheet.getRange('E5').setValue(values[8]);
  targetSheet.getRange('G6').setValue(values[9]);
  targetSheet.getRange('G7').setValue(values[10]);
  targetSheet.getRange('G8').setValue(values[11]);
  targetSheet.getRange('Q8').setValue(values[12]);
  targetSheet.getRange('G9').setValue(values[13]);
  targetSheet.getRange('G10').setValue(values[14]);
  targetSheet.getRange('C12').setValue(values[15]);
  targetSheet.getRange('P12').setValue(values[16]);
  targetSheet.getRange('C18').setValue(values[17]);
  targetSheet.getRange('P18').setValue(values[18]);
  targetSheet.getRange('J24').setValue(values[19]);
  targetSheet.getRange('J26').setValue(values[20]);
  targetSheet.getRange('J28').setValue(values[21]);
  targetSheet.getRange('E3').setValue(values[22]);
  targetSheet.getRange('L30').setValue(values[23]);
  targetSheet.getRange('Q30').setValue(values[24]);
  targetSheet.getRange('H31').setValue(values[25]);
  targetSheet.getRange('G32').setValue(values[26]);
  targetSheet.getRange('G33').setValue(values[27]);
  targetSheet.getRange('A1').setValue(values[28]);
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1BA0s3UpNaJoatrnxJ_bjaOZBo3ZuOk4t');
}

function transferAndSavePlanData() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('個別支援計画書');
  var targetSheet = ss.getSheetByName('個別支援計画書テンプレート');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange('A' + lastRow + ':AC' + lastRow).getValues()[0];
  targetSheet.getRange('B3').setValue(values[0]);
  targetSheet.getRange('D3').setValue(values[1]);
  targetSheet.getRange('B4').setValue(values[2]);
  targetSheet.getRange('D4').setValue(values[3]);
  targetSheet.getRange('B5').setValue(values[4]);
  targetSheet.getRange('D5').setValue(values[5]);
  targetSheet.getRange('B7').setValue(values[6]);
  targetSheet.getRange('B8').setValue(values[7]);
  targetSheet.getRange('B9').setValue(values[8]);
  targetSheet.getRange('C7').setValue(values[9]);
  targetSheet.getRange('C11').setValue(values[10]);
  targetSheet.getRange('A11').setValue(values[11]);
  targetSheet.getRange('A13').setValue(values[12]);
  targetSheet.getRange('C13').setValue(values[13]);
  targetSheet.getRange('D13').setValue(values[14]);
  targetSheet.getRange('B14').setValue(values[15]);
  targetSheet.getRange('B15').setValue(values[16]);
  targetSheet.getRange('B16').setValue(values[17]);
  targetSheet.getRange('B17').setValue(values[18]);
  targetSheet.getRange('B18').setValue(values[19]);
  targetSheet.getRange('B19').setValue(values[20]);
  targetSheet.getRange('B20').setValue(values[21]);
  targetSheet.getRange('E2').setValue(values[22]);
  targetSheet.getRange('B21').setValue(values[23]);
  targetSheet.getRange('D22').setValue(values[24]);
  targetSheet.getRange('A23').setValue(values[25]);
  targetSheet.getRange('A24').setValue(values[26]);
  targetSheet.getRange('D25').setValue(values[27]);
  targetSheet.getRange('A1').setValue(values[28]);
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '10uto5dKzKvLeV-N7e867nrynbdcxt4XU');
}

function transferAndSaveMeetingNotes() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('会議録');
  var targetSheet = ss.getSheetByName('会議録テンプレート');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange('A' + lastRow + ':Q' + lastRow).getValues()[0];
  targetSheet.getRange('B2').setValue(values[0]);
  targetSheet.getRange('D2').setValue(values[1]);
  targetSheet.getRange('H2').setValue(values[2]);
  targetSheet.getRange('B5').setValue(values[3]);
  targetSheet.getRange('C5').setValue(values[4]);
  targetSheet.getRange('B6').setValue(values[5]);
  targetSheet.getRange('C6').setValue(values[6]);
  targetSheet.getRange('B7').setValue(values[7]);
  targetSheet.getRange('C7').setValue(values[8]);
  targetSheet.getRange('B8').setValue(values[9]);
  targetSheet.getRange('C8').setValue(values[10]);
  targetSheet.getRange('B10').setValue(values[11]);
  targetSheet.getRange('B11').setValue(values[12]);
  targetSheet.getRange('B12').setValue(values[13]);
  targetSheet.getRange('B14').setValue(values[14]);
  targetSheet.getRange('B18').setValue(values[15]);
  targetSheet.getRange('A1').setValue(values[16]);
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1cmBkv0wOw5h7kI0DYs82xkAd8num57Vu');
}

function transferAndSaveMonitaringKiroku() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('モニタリング会議録');
  var targetSheet = ss.getSheetByName('モニタリング会議録テンプレート');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange('A' + lastRow + ':I' + lastRow).getValues()[0];
  targetSheet.getRange('B2').setValue(values[0]);
  targetSheet.getRange('D2').setValue(values[1]);
  targetSheet.getRange('H2').setValue(values[2]);
  targetSheet.getRange('C5').setValue(values[3]);
  targetSheet.getRange('C6').setValue(values[4]);
  targetSheet.getRange('C7').setValue(values[5]);
  targetSheet.getRange('B9').setValue(values[6]);
  targetSheet.getRange('B13').setValue(values[7]);
  targetSheet.getRange('A1').setValue(values[8]);
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1X834KBp80t2D30S-MQli441T3gwbhkfB');
}

function processSupportMeetingMonitoringRecord() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('個別支援計画モニタリング面談記録');
  var targetSheet = ss.getSheetByName('個別支援計画モニタリング面談記録テンプレート');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange('A' + lastRow + ':AW' + lastRow).getValues()[0];
  targetSheet.getRange('D2').setValue(values[0]);//事業者名
  targetSheet.getRange('F2').setValue(values[1]);//サービスの種類
  targetSheet.getRange('K2').setValue(values[2]);//モニタリング実施者
  targetSheet.getRange('D3').setValue(values[3]);//利用者氏名
  targetSheet.getRange('F3').setValue(values[4]);//計画作成日
  targetSheet.getRange('K3').setValue(values[5]);//計画作成者
  targetSheet.getRange('D4').setValue(values[6]);//面談日
  targetSheet.getRange('F4').setValue(values[7]);//面談場所
  targetSheet.getRange('K4').setValue(values[8]);//利用者以外の面談参加者
  targetSheet.getRange('D7').setValue(values[9]);//心身の状態
  targetSheet.getRange('E8').setValue(values[10]);//詳細
  targetSheet.getRange('D9').setValue(values[11]);//他者とのコミュニケーション
  targetSheet.getRange('E10').setValue(values[12]);//詳細
  targetSheet.getRange('D11').setValue(values[13]);//通所の状態
  targetSheet.getRange('E12').setValue(values[14]);//詳細
  targetSheet.getRange('D13').setValue(values[15]);//訓練・作業の状況
  targetSheet.getRange('E14').setValue(values[16]);//詳細
  targetSheet.getRange('D15').setValue(values[17]);//訓練作業の内容
  targetSheet.getRange('G7').setValue(values[18]);//心身の状態
  targetSheet.getRange('K8').setValue(values[19]);//詳細
  targetSheet.getRange('G9').setValue(values[20]);//他者とのコミュニケーション
  targetSheet.getRange('K10').setValue(values[21]);//詳細
  targetSheet.getRange('G11').setValue(values[22]);//通所の状態
  targetSheet.getRange('K12').setValue(values[23]);//詳細
  targetSheet.getRange('G13').setValue(values[24]);//訓練・作業の状況
  targetSheet.getRange('K14').setValue(values[25]);//詳細
  targetSheet.getRange('J15').setValue(values[26]);//担当医関連機関の状況
  targetSheet.getRange('K15').setValue(values[27]);//備考
  targetSheet.getRange('D17').setValue(values[28]);//希望ニーズなど
  targetSheet.getRange('C20').setValue(values[29]);//短期目標
  targetSheet.getRange('H20').setValue(values[30]);//目標達成度
  targetSheet.getRange('J20').setValue(values[31]);//新しい目標(再設定時)
  targetSheet.getRange('C21').setValue(values[32]);//長期目標
  targetSheet.getRange('H21').setValue(values[33]);//目標達成度
  targetSheet.getRange('J21').setValue(values[34]);//新しい目標(再設定時)
  targetSheet.getRange('B24').setValue(values[35]);//①目標と支援の方針内容
  targetSheet.getRange('F24').setValue(values[36]);//利用者評価
  targetSheet.getRange('H24').setValue(values[37]);//事業所評価
  targetSheet.getRange('J24').setValue(values[38]);//課題現状等
  targetSheet.getRange('B25').setValue(values[39]);//②目標と支援の方針内容
  targetSheet.getRange('F25').setValue(values[40]);//利用者評価
  targetSheet.getRange('H25').setValue(values[41]);//事業所評価
  targetSheet.getRange('J25').setValue(values[42]);//課題現状等
  targetSheet.getRange('B26').setValue(values[43]);//③目標と支援の方針内容
  targetSheet.getRange('F26').setValue(values[44]);//利用者評価
  targetSheet.getRange('H26').setValue(values[45]);//事業所評価
  targetSheet.getRange('J26').setValue(values[46]);//課題現状等
  targetSheet.getRange('A29').setValue(values[47]);//特記事項
  targetSheet.getRange('A1').setValue(values[48]);//保存用名前
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1GNqZxCAqFLdqODjQSghQ1ueB8Z801WvW');
}

function transferAndSaveCollaborationRecord() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('他機関連携記録');
  var targetSheet = ss.getSheetByName('他機関連携記録テンプレート');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange('A' + lastRow + ':I' + lastRow).getValues()[0];
  targetSheet.getRange('B2').setValue(values[0]);
  targetSheet.getRange('D2').setValue(values[1]);
  targetSheet.getRange('G2').setValue(values[2]);
  targetSheet.getRange('B5').setValue(values[3]);
  targetSheet.getRange('D5').setValue(values[4]);
  targetSheet.getRange('G5').setValue(values[5]);
  targetSheet.getRange('B10').setValue(values[6]);
  targetSheet.getRange('B16').setValue(values[7]);
  targetSheet.getRange('A1').setValue(values[8]);
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1rsrrVZMEr2quqfI5vZqHp8GEZriK69oo');
}

function transferAndSaveHiyariHattoReport() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('ヒヤリハット報告書');
  var targetSheet = ss.getSheetByName('ヒヤリハットテンプレート');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange('A' + lastRow + ':K' + lastRow).getValues()[0];
  targetSheet.getRange('E4').setValue(values[0]);
  targetSheet.getRange('E5').setValue(values[1]);
  targetSheet.getRange('E6').setValue(values[2]);
  targetSheet.getRange('E7').setValue(values[3]);
  targetSheet.getRange('E8').setValue(values[4]);
  targetSheet.getRange('B11').setValue(values[5]);
  targetSheet.getRange('B16').setValue(values[6]);
  targetSheet.getRange('B21').setValue(values[7]);
  targetSheet.getRange('B26').setValue(values[8]);
  targetSheet.getRange('B31').setValue(values[9]);
  targetSheet.getRange('A1').setValue(values[10]);
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1eA52Cp14Spp9FUTOAok5tWHktf0ma7Yr');
}

function transferAndSaveSupportPlanInterview() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('支援計画作成面談表');
  var targetSheet = ss.getSheetByName('支援計画作成面談表テンプレート');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange('A' + lastRow + ':I' + lastRow).getValues()[0];
  targetSheet.getRange('S4').setValue(values[0]);
  targetSheet.getRange('S5').setValue(values[1]);
  targetSheet.getRange('S6').setValue(values[2]);
  targetSheet.getRange('B9').setValue(values[3]);
  targetSheet.getRange('B15').setValue(values[4]);
  targetSheet.getRange('B19').setValue(values[5]);
  targetSheet.getRange('B24').setValue(values[6]);
  targetSheet.getRange('B29').setValue(values[7]);
  targetSheet.getRange('A1').setValue(values[8]);
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1TfkEZw2227KqJqLX7AkpPqcF0qlMMUca');
}

function transferAndSaveToPDF(){
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('個人の強みと課題表');
  var targetSheet = ss.getSheetByName('個人の強みと課題表テンプレート');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange('A' + lastRow + ':W' + lastRow).getValues()[0];
  targetSheet.getRange('D1').setValue(values[2]);
  targetSheet.getRange('B3').setValue(values[3]);
  targetSheet.getRange('C4').setValue(values[4]);
  targetSheet.getRange('D4').setValue(values[5]);
  targetSheet.getRange('C5').setValue(values[6]);
  targetSheet.getRange('D5').setValue(values[7]);
  targetSheet.getRange('C6').setValue(values[8]);
  targetSheet.getRange('D6').setValue(values[9]);
  targetSheet.getRange('C7').setValue(values[10]);
  targetSheet.getRange('D7').setValue(values[11]);
  targetSheet.getRange('C8').setValue(values[12]);
  targetSheet.getRange('D8').setValue(values[13]);
  targetSheet.getRange('C9').setValue(values[14]);
  targetSheet.getRange('D9').setValue(values[15]);
  targetSheet.getRange('C10').setValue(values[16]);
  targetSheet.getRange('D10').setValue(values[17]);
  targetSheet.getRange('C11').setValue(values[18]);
  targetSheet.getRange('D11').setValue(values[19]);
  targetSheet.getRange('C12').setValue(values[20]);
  targetSheet.getRange('A1').setValue(values[22]);
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1yGSgqe-6oFfN3M5Zzzg9fIymsU1DEO7M');
}


function transferAndSaveSisetugaizishuKiroku() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sourceSheet = ss.getSheetByName('施設外実績記録表');
  const targetSheet = ss.getSheetByName('施設外実績記録テンプレート');
  if (!sourceSheet || !targetSheet) return;

  const lastRow = sourceSheet.getLastRow();
  const values = sourceSheet.getRange(lastRow, 1, 1, 11).getValues()[0];
  const [timestamp, company, work, rawDate, startTime, endTime, breakTimeRaw, staff, staffTimeRaw, participantsStr, workHoursRaw] = values;

  const dateObj = new Date(rawDate);
  const year = dateObj.getFullYear();
  const month = dateObj.getMonth() + 1;
  const day = dateObj.getDate();
  const date = `${year}/${month}/${day}`;
  Logger.log("📅 実施日： " + date);

  const breakTime = parseFloat(breakTimeRaw);
  const staffTime = parseFloat(staffTimeRaw);
  const participants = String(participantsStr || '').split(',').map(p => p.trim());

  // ★ 実施日の月がテンプレートの月と違うときは、その月で作り直してからPDF（月替わり対応）
  const recYm = Utilities.formatDate(dateObj, 'Asia/Tokyo', 'yyyy-MM');
  if (appJigaiMonth_(targetSheet) !== recYm) {
    appJigaiBuild_(recYm);
    SpreadsheetApp.flush();
    Utilities.sleep(1000);
    createAndSavePDF(targetSheet, '1M-35y0N_9keH5YH6Th7OM182Zg3gs5jg');
    return;
  }

  targetSheet.getRange("K17").setValue(company);
  targetSheet.getRange("K22").setValue(work);

  const dateCol = getDateColumnFromTemplate(targetSheet, date);
  if (!dateCol) return;

  // 支援員時間の記録（C40〜C44）
  const staffList = targetSheet.getRange("C40:C44").getValues().flat();
  for (let i = 0; i < staffList.length; i++) {
    if (staffList[i].toString().trim() === String(staff).trim()) {
      targetSheet.getRange(40 + i, dateCol).setValue(staffTime);
      break;
    }
  }

  // 利用者「〇」記録（K24〜K29 を基に）
  const userList = targetSheet.getRange("K24:K29").getValues().flat();
  participants.forEach(participant => {
    const name = participant.split('.')[1]?.trim(); // "B.平山" → "平山"
    if (!name) return;

    for (let i = 0; i < userList.length; i++) {
      const userCellName = userList[i].toString().trim();
      if (userCellName.includes(name)) {
        targetSheet.getRange(33 + i, dateCol).setValue("〇");
      }
    }
  });

  // 利用者「〇」の数を39行目に記録
  const userRange = targetSheet.getRange(33, dateCol, 6, 1).getValues();
  const count = userRange.filter(row => row[0] === '〇').length;
  targetSheet.getRange(39, dateCol).setValue(count);

  // 支援員合計時間（AJ列=36列）
  for (let r = 40; r <= 44; r++) {
    const row = targetSheet.getRange(r, 5, 1, 31).getValues()[0];
    const total = row.reduce((sum, val) => sum + (parseFloat(val) || 0), 0);
    targetSheet.getRange(r, 36).setValue(total);
  }

  // 利用者参加日数（Y列=25列）
  for (let r = 33; r <= 38; r++) {
    const row = targetSheet.getRange(r, 5, 1, 31).getValues()[0];
    const days = row.filter(val => val === '〇').length;
    targetSheet.getRange(r - 9, 25).setValue(days);
    targetSheet.getRange(r, 36).setValue(days);
  }

  // 全体の〇の合計を AJ39 に記録
  const dayTotals = targetSheet.getRange(39, 5, 1, 31).getValues()[0];
  const totalSum = dayTotals.reduce((sum, val) => sum + (parseInt(val) || 0), 0);
  targetSheet.getRange(39, 36).setValue(totalSum);

  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1M-35y0N_9keH5YH6Th7OM182Zg3gs5jg');
}


function getDateColumnFromTemplate(sheet, dateStr) {
  const targetDate = new Date(dateStr);
  targetDate.setHours(0, 0, 0, 0);

  const monthText = sheet.getRange("C30").getValue(); // "5月"
  Logger.log("🔍 月情報（C30）: " + monthText);

  const monthNumber = parseInt(String(monthText).replace(/[^\d]/g, ''), 10);
  const year = targetDate.getFullYear();
  const dateRow = sheet.getRange("E31:AI31").getValues()[0];
  Logger.log("🔍 日付行: " + JSON.stringify(dateRow));

  for (let i = 0; i < dateRow.length; i++) {
    const day = parseInt(dateRow[i], 10);
    if (isNaN(day)) continue;

    const colDate = new Date(`${year}/${monthNumber}/${day}`);
    colDate.setHours(0, 0, 0, 0);

    if (colDate.getTime() === targetDate.getTime()) {
      Logger.log(`✅ 実施日一致：${colDate} → 列 ${5 + i}`);
      return 5 + i;
    }
  }

  Logger.log("⚠️ 実施日がテンプレート内で見つかりませんでした: " + dateStr);
  return null;
}


function transferToTimeSheetFromRecord() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sourceSheet = ss.getSheetByName('施設外実績記録表');
  const timeSheet = ss.getSheetByName('施設外タイムシート');
  if (!sourceSheet || !timeSheet) return;

  const lastRow = sourceSheet.getLastRow();
  const values = sourceSheet.getRange(lastRow, 1, 1, 11).getValues()[0];

  const [
    timestamp, company, work, rawDate, startTimeRaw, endTimeRaw, breakMinRaw,
    staff, staffTime, participantStr, workHours
  ] = values;

  const date = new Date(rawDate);
  // ★ 実施月がタイムシートの月と違うときは、その月で作り直してからPDF（月替わり対応）
  const recYm = Utilities.formatDate(date, 'Asia/Tokyo', 'yyyy-MM');
  const c3 = timeSheet.getRange('C3').getValue();
  if (!(c3 instanceof Date) || Utilities.formatDate(c3, 'Asia/Tokyo', 'yyyy-MM') !== recYm) {
    appJigaiSheetBuild_(recYm, true);
    return;
  }
  const day = date.getDate();
  const row = 7 + day - 1;

  const participants = participantStr
    ? String(participantStr).split(',').map(s => s.trim()).filter(s => s !== '')
    : [];
  const userCount = participants.length;

  const startTime = formatTime(startTimeRaw);
  const endTime = formatTime(endTimeRaw);

  const start = new Date(`2000-01-01T${startTime}`);
  const end = new Date(`2000-01-01T${endTime}`);
  const breakMinutes = parseInt(breakMinRaw) || 0;
  const workMinutes = (end - start) / 60000 - breakMinutes;
  const workHoursValue = Math.round((workMinutes / 60) * 100) / 100;

  const hourlyWage = jigaiHourly_(date);
  const dailyWagePerPerson = Math.round(workHoursValue * hourlyWage);
  const dailyWageTotal = dailyWagePerPerson * userCount;

  timeSheet.getRange(row, 3).setValue(startTime);
  timeSheet.getRange(row, 4).setValue(endTime);
  timeSheet.getRange(row, 5).setValue(breakMinutes);
  timeSheet.getRange(row, 6).setValue(workHoursValue);
  timeSheet.getRange(row, 7).setValue(userCount);
  timeSheet.getRange(row, 9).setValue(dailyWagePerPerson);
  timeSheet.getRange(row, 10).setValue(dailyWageTotal);
  timeSheet.getRange(row, 11).setValue(participantStr);

  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(timeSheet, '1M-35y0N_9keH5YH6Th7OM182Zg3gs5jg');
}

function formatTime(value) {
  if (value instanceof Date) {
    return Utilities.formatDate(value, "Asia/Tokyo", "HH:mm");
  }
  return value.toString().slice(0, 5); // 例: "12:00:00" → "12:00"
}

function processWagePerformanceReport() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('賃金工賃実績報告調査表');
  var targetSheet = ss.getSheetByName('賃金工賃実績報告調査表テンプレート');

  if (!sourceSheet) throw new Error('「賃金工賃実績報告調査表」シートが見つかりません。');
  if (!targetSheet) throw new Error('「賃金工賃実績報告調査表テンプレート」シートが見つかりません。');

  var lastRow = sourceSheet.getLastRow();
  if (lastRow < 2) throw new Error('元データがありません。');

  var values = sourceSheet.getRange(lastRow, 1, 1, 7).getValues()[0];

  var houjinmei      = values[0];
  var jigyoushomei   = values[1];
  var tantoushamei   = values[2];
  var denwabango     = values[3];
  var mailAddress    = values[4];
  var nenkanShiharai = values[5];
  var taishoushasuu  = values[6];

  ['C4', 'C5', 'C6', 'C7', 'C8', 'C12', 'D12', 'E12', 'F12'].forEach(function(a1) {
    targetSheet.getRange(a1).clearContent();
  });

  if (houjinmei)    targetSheet.getRange('C4').setValue(houjinmei);
  if (jigyoushomei) targetSheet.getRange('C5').setValue(jigyoushomei);
  if (tantoushamei) targetSheet.getRange('C6').setValue(tantoushamei);
  if (denwabango)   targetSheet.getRange('C7').setValue(denwabango);
  if (mailAddress)  targetSheet.getRange('C8').setValue(mailAddress);

  if (nenkanShiharai !== '' && nenkanShiharai != null) {
    targetSheet.getRange('C12').setValue(nenkanShiharai);
    targetSheet.getRange('C12').setNumberFormat('#,##0');
  }

  if (taishoushasuu !== '' && taishoushasuu != null) {
    targetSheet.getRange('D12').setValue(taishoushasuu);
    targetSheet.getRange('D12').setNumberFormat('#,##0');
  }

  var total = toNumber(nenkanShiharai);
  var people = toNumber(taishoushasuu);

  if (total > 0 && people > 0) {
    var averageMonthlyWage = Math.round(total / people / 12);
    targetSheet.getRange('F12').setValue(averageMonthlyWage);
    targetSheet.getRange('F12').setNumberFormat('¥#,##0');
  } else {
    targetSheet.getRange('F12').clearContent();
  }

  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '15R1FeykG3P-bshxEBTms0MiNigYHgpba');
}


/** 数値変換（カンマ付き文字列にも対応） */
function toNumber(value) {
  if (value === null || value === '' || value === undefined) return 0;
  return Number(String(value).replace(/,/g, '').trim()) || 0;
}

function processAbsenceSupportRecord() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('欠席時対応(加算)記録表');
  var targetSheet = ss.getSheetByName('欠席時対応(加算)記録表テンプレート');

  if (!sourceSheet) throw new Error('「欠席時対応(加算)記録表」シートが見つかりません。');
  if (!targetSheet) throw new Error('「欠席時対応(加算)記録表テンプレート」シートが見つかりません。');

  var lastRow = sourceSheet.getLastRow();
  if (lastRow < 2) throw new Error('元データがありません。');

  var values = sourceSheet.getRange(lastRow, 1, 1, 22).getValues()[0];

  var uketsukeDate   = values[0];   // A:受付日付
  var youbi          = values[1];   // B:曜日
  var jikan          = values[2];   // C:時間
  var taiouHouhou    = values[3];   // D:対応方法
  var renrakusha     = values[4];   // E:連絡者
  var taiousha       = values[5];   // F:対応者
  var kessekiDate    = values[6];   // G:欠席日
  var betsubi        = values[7];   // H:別日
  var kessekiRiyuu   = values[8];   // I:欠席理由
  var taion          = values[9];   // J:体温
  var hossaJiki      = values[10];  // K:発作時期
  var hossaJoutai    = values[11];  // L:発作状態
  var taichouFuryou  = values[12];  // M:体調不良内容
  var sonota         = values[13];  // N:その他
  var soudanEnjo     = values[14];  // O:相談援助
  var byouinnado     = values[15];  // P:その他の理由
  var renrakuChousei = values[16];  // Q:連絡調整
  var riyoushaName   = values[17];  // R:利用者名
  var kansenshouType = values[18];  // S:感染症種類
  var hatsunetsu     = values[19];  // T:発熱いつから
  var byouinmei      = values[20];  // U:病院名
  var zikairiyoubi   = values[21];  // V:次回利用予定日

  var clearRanges = [
    'A1', 'R1', 'C2', 'F2', 'C3', 'D3', 'F3',
    'J2', 'L2', 'J3', 'L3', 'S2',
    'D4', 'I4', 'K4',
    'B6', 'B7', 'B8', 'B9', 'B10', 'H6',
    'D7', 'I7',
    'D8', 'F8', 'I8',
    'D9', 'G9', 'J9', 'M9', 'P9',
    'D10',
    'B11', 'D11', 'G11', 'J11', 'M11', 'P11',
    'B13', 'B17', 'P17',
    'D6', 'H17', 'K17', 'D16'   // 発熱いつから・病院に受診・病院名・次回利用予定日（前の記録が残らないように）
  ];
  clearRanges.forEach(function(a1) {
    targetSheet.getRange(a1).clearContent();
  });

  if (uketsukeDate) targetSheet.getRange('C2').setValue(formatDateJP(uketsukeDate));
  if (youbi)        targetSheet.getRange('F2').setValue(youbi);
  if (jikan)        targetSheet.getRange('C3').setValue(formatTimeJP(jikan));
  if (taiousha)     targetSheet.getRange('S2').setValue(taiousha);
  if (riyoushaName) {
    targetSheet.getRange('A1').setValue(riyoushaName);
    targetSheet.getRange('R1').setValue(riyoushaName);
  }

  if (matches(taiouHouhou, ['TEL', '電話'])) {
    targetSheet.getRange('D3').setValue('〇');
  } else if (matches(taiouHouhou, ['その他'])) {
    targetSheet.getRange('F3').setValue('〇');
  }

  if (matches(renrakusha, ['本人'])) {
    targetSheet.getRange('J2').setValue('〇');
  } else if (matches(renrakusha, ['母親'])) {
    targetSheet.getRange('L2').setValue('〇');
  } else if (matches(renrakusha, ['父親'])) {
    targetSheet.getRange('J3').setValue('〇');
  } else if (matches(renrakusha, ['その他'])) {
    targetSheet.getRange('L3').setValue('〇');
  }

  if (uketsukeDate && kessekiDate && sameDate(uketsukeDate, kessekiDate)) {
    targetSheet.getRange('D4').setValue('〇');
  }

  if (betsubi) {
    targetSheet.getRange('I4').setValue('〇');
    targetSheet.getRange('K4').setValue(formatDateJP(betsubi));
  }

  if (matches(kessekiRiyuu, ['発熱'])) {
    targetSheet.getRange('B6').setValue('〇');
  } else if (matches(kessekiRiyuu, ['発作'])) {
    targetSheet.getRange('B7').setValue('〇');
  } else if (matches(kessekiRiyuu, ['体調不良'])) {
    targetSheet.getRange('B8').setValue('〇');
  } else if (matches(kessekiRiyuu, ['感染症'])) {
    targetSheet.getRange('B9').setValue('〇');
  } else if (matches(kessekiRiyuu, ['その他'])) {
    targetSheet.getRange('B10').setValue('〇');
  }

  if (taion !== '' && taion != null) targetSheet.getRange('H6').setValue(taion);
  if (hossaJiki) targetSheet.getRange('D7').setValue(hossaJiki);
  if (hossaJoutai) targetSheet.getRange('I7').setValue(hossaJoutai);

  if (containsAny(taichouFuryou, ['不眠'])) targetSheet.getRange('D8').setValue('〇');
  if (containsAny(taichouFuryou, ['筋緊張'])) targetSheet.getRange('F8').setValue('〇');
  if (containsAny(taichouFuryou, ['その他'])) targetSheet.getRange('I8').setValue('〇');

  if (containsAny(kansenshouType, ['風邪症状'])) targetSheet.getRange('D9').setValue('〇');
  if (containsAny(kansenshouType, ['インフル', 'インフルエンザ'])) targetSheet.getRange('G9').setValue('〇');
  if (containsAny(kansenshouType, ['ノロウイルス', 'ノロ'])) targetSheet.getRange('J9').setValue('〇');
  if (containsAny(kansenshouType, ['コロナ', '新型コロナ'])) targetSheet.getRange('M9').setValue('〇');
  if (containsAny(kansenshouType, ['結膜炎'])) targetSheet.getRange('P9').setValue('〇');

  if (sonota) targetSheet.getRange('D10').setValue(sonota);

  if (containsAny(soudanEnjo, ['水分補給'])) targetSheet.getRange('B11').setValue('〇');
  if (containsAny(soudanEnjo, ['排泄'])) targetSheet.getRange('D11').setValue('〇');
  if (containsAny(soudanEnjo, ['栄養管理'])) targetSheet.getRange('G11').setValue('〇');
  if (containsAny(soudanEnjo, ['麻痺重責'])) targetSheet.getRange('J11').setValue('〇');
  if (containsAny(soudanEnjo, ['呼吸機能'])) targetSheet.getRange('M11').setValue('〇');
  if (containsAny(soudanEnjo, ['服薬管理'])) targetSheet.getRange('P11').setValue('〇');

  if (containsAny(byouinnado, ['入院'])) targetSheet.getRange('B17').setValue('〇');
  if (containsAny(byouinnado, ['病院に受診'])) targetSheet.getRange('H17').setValue('〇');
  if (containsAny(byouinnado, ['家庭にて安静'])) targetSheet.getRange('P17').setValue('〇');

  if (renrakuChousei) targetSheet.getRange('B13').setValue(renrakuChousei);
  if (hatsunetsu) targetSheet.getRange('D6').setValue(hatsunetsu);
  if (byouinmei) targetSheet.getRange('K17').setValue(byouinmei);
  if (zikairiyoubi) targetSheet.getRange('D16').setValue(zikairiyoubi);

  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1uaeULrj5B8CLrTgCPkCg0x26fXvrXMY6');
}

function matches(value, keywords) {
  if (value == null || value === '') return false;
  var str = String(value).trim();
  return keywords.some(function(keyword) { return str === keyword; });
}

function containsAny(value, keywords) {
  if (value == null || value === '') return false;
  var str = String(value);
  return keywords.some(function(keyword) { return str.indexOf(keyword) !== -1; });
}

function sameDate(date1, date2) {
  if (!date1 || !date2) return false;
  var d1 = new Date(date1);
  var d2 = new Date(date2);
  return d1.getFullYear() === d2.getFullYear() &&
         d1.getMonth() === d2.getMonth() &&
         d1.getDate() === d2.getDate();
}

function formatDateJP(value) {
  if (!value) return '';
  return Utilities.formatDate(new Date(value), Session.getScriptTimeZone(), 'yyyy/MM/dd');
}

function formatTimeJP(value) {
  if (!value) return '';
  return Utilities.formatDate(new Date(value), Session.getScriptTimeZone(), 'HH:mm');
}


function transferAndSaveShienKeikaKirokuHyou(){
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('支援経過記録');
  var targetSheet = ss.getSheetByName('支援経過記録テンプレート');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange('A' + lastRow + ':Z' + lastRow).getValues()[0];
  targetSheet.getRange('A5').setValue(values[0]);
  targetSheet.getRange('E5').setValue(values[1]);
  targetSheet.getRange('B6').setValue(values[2]);
  targetSheet.getRange('B7').setValue(values[3]);
  targetSheet.getRange('F7').setValue(values[4]);
  targetSheet.getRange('I8').setValue(values[5]);
  targetSheet.getRange('B9').setValue(values[6]);
  targetSheet.getRange('J10').setValue(values[7]);
  targetSheet.getRange('B12').setValue(values[8]);
  targetSheet.getRange('D7').setValue(values[9]);
  targetSheet.getRange('E12').setValue(values[10]);
  targetSheet.getRange('I12').setValue(values[11]);
  targetSheet.getRange('B13').setValue(values[12]);
  targetSheet.getRange('B15').setValue(values[13]);
  targetSheet.getRange('B17').setValue(values[14]);
  targetSheet.getRange('B18').setValue(values[15]);
  targetSheet.getRange('B19').setValue(values[16]);
  targetSheet.getRange('B21').setValue(values[17]);
  targetSheet.getRange('E21').setValue(values[18]);
  targetSheet.getRange('B25').setValue(values[19]);
  targetSheet.getRange('D25').setValue(values[20]);
  targetSheet.getRange('K25').setValue(values[21]);
  targetSheet.getRange('I29').setValue(values[22]);
  targetSheet.getRange('E29').setValue(values[23]);
  targetSheet.getRange('B30').setValue(values[24]);
  targetSheet.getRange('A1').setValue(values[25]);
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1-v5ytoy9yb2rGH4CDa0VgjgureOkBG6R');
}

function transferAndSaveSoudanKiroku() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('相談記録表') || ss.getSheetByName('相談記録');
  var targetSheet = ss.getSheetByName('相談記録テンプレート');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange('A' + lastRow + ':F' + lastRow).getValues()[0];
  targetSheet.getRange('E4').setValue(values[0]);
  targetSheet.getRange('E5').setValue(values[1]);
  targetSheet.getRange('E6').setValue(values[2]);
  targetSheet.getRange('E7').setValue(values[3]);
  targetSheet.getRange('B11').setValue(values[4]);
  targetSheet.getRange('A1').setValue(values[5]);
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1_h1_Ug1b6uhFngsQl9o3qxGJIVrTIUew');
}

function transferAndSaveKansenHoukoku() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('感染症報告');
  var targetSheet = ss.getSheetByName('感染症報告テンプレート');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange('A' + lastRow + ':H' + lastRow).getValues()[0];
  targetSheet.getRange('D3').setValue(values[0]);
  targetSheet.getRange('E3').setValue(values[1]);
  targetSheet.getRange('E5').setValue(values[2]);
  targetSheet.getRange('B12').setValue(values[3]);
  targetSheet.getRange('C12').setValue(values[4]);
  targetSheet.getRange('D12').setValue(values[5]);
  targetSheet.getRange('E12').setValue(values[6]);
  targetSheet.getRange('A1').setValue(values[7]);
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1S1o89zuSh8Yx2JEol2iW2YDo7GkJNXlw');
}

function updatetransferAndSaveKenshuHoukoku() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('研修受講報告書');
  var targetSheet = ss.getSheetByName('研修受講報告書テンプレート');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange('A' + lastRow + ':I' + lastRow).getValues()[0];
  targetSheet.getRange('H3').setValue(values[0]);
  targetSheet.getRange('H4').setValue(values[1]);
  targetSheet.getRange('H5').setValue(values[2]);
  targetSheet.getRange('B7').setValue(values[3]);
  targetSheet.getRange('B8').setValue(values[4]);
  targetSheet.getRange('B9').setValue(values[5]);
  targetSheet.getRange('A11').setValue(values[6]);
  targetSheet.getRange('A13').setValue(values[7]);
  targetSheet.getRange('A1').setValue(values[8]);
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1nrF3tj-OmbeZr03xenlgZY-kRKCVs0r3');
}


function transferAndSaveBasicCompensationRecord() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('基－３基本報酬算定区分');
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange(lastRow, 1, 1, 28).getValues()[0];
  var targetSheet = ss.getSheetByName('基－３テンプレート');

  var companyName = sourceSheet.getRange("A2").getValue();
  targetSheet.getRangeList(["Q9","Z9","S12","S13","S14","S15","S16","S19","S20","S21","S22","S23","S24","S25","S26"]).clearContent();   // 前の記録の〇が残らないように
  targetSheet.getRange("M7").setValue(companyName);

  targetSheet.getRange("O29").setValue(values[4]);  // 公開場所
  targetSheet.getRange("O31").setValue(values[5]);  // 公開URL
  targetSheet.getRange("P34").setValue(values[6]);  // その他

  var nin = (values[1] || "").toString().trim();
  if (nin.indexOf("Ⅰ型") !== -1) {
    targetSheet.getRange("Q9").setValue("〇");
  } else if (nin.indexOf("Ⅱ型") !== -1) {
    targetSheet.getRange("Z9").setValue("〇");
  }
  var teiinStr = (values[2] || "").toString().trim();
  if (teiinStr.indexOf("20人以下") !== -1) {
    targetSheet.getRange("S16").setValue("〇");
  } else if (teiinStr.indexOf("21人以上40人以下") !== -1) {
    targetSheet.getRange("S12").setValue("〇");
  } else if (teiinStr.indexOf("41人以上60人以下") !== -1) {
    targetSheet.getRange("S13").setValue("〇");
  } else if (teiinStr.indexOf("61人以上80人以下") !== -1) {
    targetSheet.getRange("S14").setValue("〇");
  } else if (teiinStr.indexOf("81人以上") !== -1) {
    targetSheet.getRange("S15").setValue("〇");
  }
  var avgTimeStr = (values[3] || "").toString().trim();
  if (avgTimeStr.indexOf("評価点が170点以上") !== -1) {
    targetSheet.getRange("S19").setValue("〇");
  } else if (avgTimeStr.indexOf("評価点が150点以上170点未満") !== -1) {
    targetSheet.getRange("S20").setValue("〇");
  } else if (avgTimeStr.indexOf("評価点が130点以上150点未満") !== -1) {
    targetSheet.getRange("S21").setValue("〇");
  } else if (avgTimeStr.indexOf("評価点が105点以上130点未満") !== -1) {
    targetSheet.getRange("S22").setValue("〇");
  } else if (avgTimeStr.indexOf("評価点が80点以上105点未満") !== -1) {
    targetSheet.getRange("S23").setValue("〇");
  } else if (avgTimeStr.indexOf("評価点が60点以上80点未満") !== -1) {
    targetSheet.getRange("S24").setValue("〇");
  } else if (avgTimeStr.indexOf("評価点が60点未満") !== -1) {
    targetSheet.getRange("S25").setValue("〇");
  } else if (avgTimeStr.indexOf("なし") !== -1) {
    targetSheet.getRange("S26").setValue("〇");
  }
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1GV9IQEOKWoRw2evtBvzXpimXeZz1eKPL');
}


/***************************************************************
 * 利用者スキルシート → テンプレート 転記処理
 ***************************************************************/
function transferSkillSheetData() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('利用者スキルシート');
  var targetSheet = ss.getSheetByName('利用者スキルシートテンプレート');

  if (!sourceSheet) throw new Error("ソースシートが存在しません。");
  if (!targetSheet) throw new Error("テンプレートシートが存在しません。");

  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange(lastRow, 1, 1, 46).getValues()[0];

  function fmtDate(val) {
    return val ? Utilities.formatDate(new Date(val), 'Asia/Tokyo', 'yyyy/MM/dd') : '';
  }

  function setMark(val, map) {
    for (var key in map) {
      targetSheet.getRange(map[key]).setValue(val === key ? '〇' : '');
    }
  }

  targetSheet.getRange("Q2").setValue(fmtDate(values[0]));  // A 見学日
  targetSheet.getRange("C4").setValue(values[1]);           // B 氏名
  targetSheet.getRange("E3").setValue(values[2]);           // C フリガナ
  targetSheet.getRange("M4").setValue(values[3]);           // D お住まい
  targetSheet.getRange("S4").setValue(values[5]);           // F 同居人数
  targetSheet.getRange("F6").setValue(values[6]);           // G 求人項目
  targetSheet.getRange("N6").setValue(values[7]);           // H 希望職種
  targetSheet.getRange("F9").setValue(values[8]);           // I 紹介
  targetSheet.getRange("O9").setValue(values[10]);          // K 希望店舗
  targetSheet.getRange("H13").setValue(fmtDate(values[12]));// M 受給者証手続き日
  targetSheet.getRange("N13").setValue(fmtDate(values[13]));// N 受給者証発行日
  targetSheet.getRange("I14").setValue(values[15]);         // P 事業所名
  targetSheet.getRange("I15").setValue(values[17]);         // R 開始時間
  targetSheet.getRange("K15").setValue(values[18]);         // S 終了時間
  targetSheet.getRange("O15").setValue(values[19]);         // T 勤務可能日数
  targetSheet.getRange("J18").setValue(values[21]);         // V 通院間隔
  targetSheet.getRange("L18").setValue(values[22]);         // W 通院回数
  targetSheet.getRange("N18").setValue(values[23]);         // X 曜日
  targetSheet.getRange("R22").setValue(values[28]);         // AC その他コメント
  targetSheet.getRange("R24").setValue(values[30]);         // AE その他コメント
  targetSheet.getRange("G26").setValue(values[31]);         // AF 発症時期
  targetSheet.getRange("I31").setValue(values[36]);         // 希望職種
  targetSheet.getRange("E33").setValue(values[37]);         // AL 希望日時
  targetSheet.getRange("A37").setValue(values[39]);         // AN 備考・連絡欄
  targetSheet.getRange("C46").setValue(values[41]);         // AP 体験連絡先
  targetSheet.getRange("M46").setValue(values[42]);         // AQ 連絡希望日
  targetSheet.getRange("A51").setValue(values[43]);         // AR 備考
  targetSheet.getRange("M54").setValue(values[44]);         // AS 見学対応者
  targetSheet.getRange("A1").setValue(values[45]);          // AT 保存氏名

  setMark(values[4], { 'グループホーム': 'O4', '親兄弟': 'Q4', '一人暮らし': 'O5', 'その他': 'Q5' });
  setMark(values[9], { 'A型': 'K9', 'B型': 'K11' });
  setMark(values[11], { 'なし': 'E12', 'あり': 'C12' });
  setMark(values[14], { 'あり': 'E14', 'なし': 'G14' });
  setMark(values[16], { 'なし': 'C15', 'あり': 'F15' });
  setMark(values[20], { 'なし': 'C18', 'あり': 'E18' });
  setMark(values[24], { '可能': 'Q18', '不可能': 'T18' });
  setMark(values[26], { 'あり': 'Q20', 'なし': 'S20' });
  setMark(values[32], { 'あり': 'M26', 'なし': 'O26' });
  setMark(values[33], { 'あり': 'Q27', 'なし': 'T27' });
  setMark(values[35], { 'なし': 'C31', 'あり': 'E31' });
  setMark(values[40], { '施設担当者': 'F44', '親族': 'K44', 'その他': 'P44' });

  // 複数〇対応（障害種別）
  var disabilityCells = { '身体': 'C20', '知的': 'F20', '精神': 'I20', '難病': 'K20' };
  String(values[25] || '').split(',').forEach(function(item) {
    if (disabilityCells[item.trim()]) targetSheet.getRange(disabilityCells[item.trim()]).setValue('〇');
  });

  // 複数〇対応（診断名）
  var diagnosisCells = { 'うつ': 'C22', '統合失調症': 'F22', 'てんかん': 'I22', 'その他': 'L22' };
  String(values[27] || '').split(',').forEach(function(item) {
    if (diagnosisCells[item.trim()]) targetSheet.getRange(diagnosisCells[item.trim()]).setValue('〇');
  });

  // 複数〇対応（症状）
  var symptomCells = { '幻覚聴': 'C24', '妄想': 'F24', '無気力': 'I24', '不眠症': 'K24', 'その他': 'M24' };
  targetSheet.getRangeList(['C24', 'F24', 'I24', 'K24', 'M24', 'E29', 'G29', 'I29', 'K29', 'M29', 'O29', 'Q29', 'S29', 'H33', 'J33', 'L33', 'N33', 'P33', 'R33', 'T33']).clearContent();   // 前の記録の〇が残らないように
  String(values[29] || '').split(',').forEach(function(item) {
    if (symptomCells[item.trim()]) targetSheet.getRange(symptomCells[item.trim()]).setValue('〇');
  });

  var workDayCells = ['E29', 'G29', 'I29', 'K29', 'M29', 'O29', 'Q29', 'S29'];
  String(values[34] || '').split(',').forEach(function(day) {
    var idx = ['月','火','水','木','金','土','日','祝'].indexOf(day.trim());
    if (idx !== -1) targetSheet.getRange(workDayCells[idx]).setValue('〇');
  });

  var hopeDayCells = ['H33', 'J33', 'L33', 'N33', 'P33', 'R33', 'T33'];
  String(values[38] || '').split(',').forEach(function(day) {
    var idx = ['月','火','水','木','金','土','日'].indexOf(day.trim());
    if (idx !== -1) targetSheet.getRange(hopeDayCells[idx]).setValue('〇');
  });

  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1WkhFDas0gRsWCuOs3G67vW5y75fMDseN');
}


/***************************************************************
 * 面接シート → 面接シートテンプレート 転記処理
 ***************************************************************/
function transferInterviewData() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sourceSheet = ss.getSheetByName('面接シート');
  const targetSheet = ss.getSheetByName('面接シートテンプレート');

  if (!sourceSheet) throw new Error('面接シートが見つかりません。');
  if (!targetSheet) throw new Error('面接シートテンプレートが見つかりません。');

  const lastRow = sourceSheet.getLastRow();
  const values = sourceSheet.getRange(lastRow, 1, 1, 46).getValues()[0];

  const setMark = (val, map) => {
    for (const key in map) {
      targetSheet.getRange(map[key]).setValue(val === key ? '〇' : '');
    }
  };

  const setMultiMark = (val, map) => {
    targetSheet.getRangeList(Object.values(map)).clearContent();   // 前の記録の〇が残らないように
    if (!val) return;
    String(val).split(',').forEach(v => {
      if (map[v.trim()]) targetSheet.getRange(map[v.trim()]).setValue('〇');
    });
  };

  const fmtDate = v => v ? Utilities.formatDate(new Date(v), 'Asia/Tokyo', 'yyyy/MM/dd') : '';

  targetSheet.getRange('G3').setValue(values[0]);          // 氏名
  targetSheet.getRange('G2').setValue(values[1]);          // フリガナ
  targetSheet.getRange('AA2').setValue(fmtDate(values[2])); // 面接日
  targetSheet.getRange('G5').setValue(fmtDate(values[3]));  // 生年月日
  targetSheet.getRange('AA5').setValue(values[4]);         // 性別

  setMultiMark(values[5], { 'RD': 'G8', 'Ns': 'J8', 'PHN': 'M8', 'SW': 'P8', 'PSW': 'S8' });
  setMark(values[6], { 'あり': 'AC8', 'なし': 'AL8' });

  targetSheet.getRange('G10').setValue(values[7]); // 勤務事業所

  setMark(values[8], { 'バス': 'AH10', '電車': 'AH11', 'マイカー': 'AH12' });

  targetSheet.getRangeList(['AK10', 'AK11', 'AK12']).clearContent();   // 前の記録が残らないように
  if (values[8] === 'バス') targetSheet.getRange('AK10').setValue(values[9]);
  if (values[8] === '電車') targetSheet.getRange('AK11').setValue(values[9]);
  if (values[8] === 'マイカー') targetSheet.getRange('AK12').setValue(values[9]);

  setMultiMark(values[10], {
    '月': 'G14', '火': 'K14', '水': 'O14', '木': 'S14', '金': 'W14',
    '土': 'AA14', '日': 'AE14', '祝日': 'AI14', 'イベント': 'AM14', '予定残業': 'AQ14'
  });

  targetSheet.getRange('G16').setValue(values[11] === 'フルタイム' ? '〇' : '');
  targetSheet.getRange('T16').setValue(values[11] === 'パート' ? '〇' : '');
  targetSheet.getRange('AG16').setValue(values[12]);

  setMark(values[13], { 'なし': 'H19', 'あり': 'N19' });

  targetSheet.getRange('T19').setValue(values[14]); // 試用期間
  targetSheet.getRange('G21').setValue(values[15]); // 勤務時間
  targetSheet.getRange('Z21').setValue(values[16]); // 休憩時間
  targetSheet.getRange('M24').setValue(values[17]); // 賃金基本給
  targetSheet.getRange('V24').setValue(values[18]); // 給料形態
  targetSheet.getRange('M25').setValue(values[19]); // 通勤手当上限

  ['L30', 'L32', 'L34', 'L36'].forEach(cell => targetSheet.getRange(cell).setValue('☑'));

  targetSheet.getRange('E39').setValue(values[24]);  // 服装チェック
  targetSheet.getRange('N39').setValue(values[25]);  // 髪型チェック
  targetSheet.getRange('W39').setValue(values[26]);  // 香水チェック
  targetSheet.getRange('AF39').setValue(values[27]); // 清潔感チェック
  targetSheet.getRange('E40').setValue(values[28]);  // 備考

  targetSheet.getRange('E41').setValue(values[29]);
  targetSheet.getRange('N41').setValue(values[30]);
  targetSheet.getRange('W41').setValue(values[31]);
  targetSheet.getRange('AF41').setValue(values[32]);
  targetSheet.getRange('E42').setValue(values[33]);

  targetSheet.getRange('G45').setValue(values[34]); // 前職の退職理由
  targetSheet.getRange('G47').setValue(values[35]); // 前職業務内容
  targetSheet.getRange('G49').setValue(values[36]); // 志望動機
  targetSheet.getRange('F55').setValue(values[37]); // 面接担当
  targetSheet.getRange('A1').setValue(values[38]);  // 保存氏名

  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '12ileN4LPhXmmkBDIaqPLZ17-OlIGJ_Dh');
}


function transferAndSaveFuhyou17Part1() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('付表１７  介護給付費等算定に係る体制等に関する届出書');
  if (!sourceSheet) {
    throw new Error("ソースシート「付表１７  介護給付費等算定に係る体制等に関する届出書」が見つかりません。");
  }
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange(lastRow, 1, 1, 16).getValues()[0];

  var targetSheet = ss.getSheetByName('付表１７ テンプレート');
  if (!targetSheet) {
    throw new Error("ターゲットシート「付表１７ テンプレート」が見つかりません。");
  }

  targetSheet.getRange("W7").setValue(values[0]);
  targetSheet.getRange("W9").setValue(values[1]);
  targetSheet.getRange("W11").setValue(values[2]);

  var businessNumber = values[3].toString();
  if (businessNumber.length !== 10) {
    throw new Error("事業所番号は10桁である必要があります。");
  }
  var numCells = ["H15","J15","L15","N15","P15","R15","T15","V15","X15","Z15"];
  numCells.forEach(function(a1, i) { targetSheet.getRange(a1).setValue(businessNumber.charAt(i)); });

  targetSheet.getRange("K16").setValue(values[4]);
  targetSheet.getRange("H17").setValue(values[5]);
  targetSheet.getRange("L18").setValue(values[6]);
  targetSheet.getRange("R18").setValue(values[7]);

  // 実施事業：就労継続支援（Ａ型）
  targetSheet.getRangeList(["O78","R78","V78"]).clearContent();   // 前の記録の〇が残らないように
  targetSheet.getRange("K78").setValue("〇");

  var moveType = values[9].toString().trim();
  if (moveType.charAt(0) === "1") {
    targetSheet.getRange("O78").setValue("〇");
  } else if (moveType.charAt(0) === "2") {
    targetSheet.getRange("R78").setValue("〇");
  } else if (moveType.charAt(0) === "3") {
    targetSheet.getRange("V78").setValue("〇");
  }

  var moveDate = values[10];
  if (!(moveDate instanceof Date)) {
    moveDate = new Date(moveDate);
    if (isNaN(moveDate.getTime())) {
      throw new Error("移動年月日の値が正しい日付ではありません。");
    }
  }
  var reiwaYear = moveDate.getFullYear() - 2018;
  targetSheet.getRange("AC78").setValue(reiwaYear.toString());
  targetSheet.getRange("AF78").setValue((moveDate.getMonth() + 1).toString());
  targetSheet.getRange("AI78").setValue(moveDate.getDate().toString());

  targetSheet.getRange("C106").setValue(values[11]);
  targetSheet.getRange("P106").setValue(values[12]);
  targetSheet.getRange("AA106").setValue(values[13]);
  targetSheet.getRange("S110").setValue(values[14]);
  targetSheet.getRange("AC110").setValue(values[15]);

  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1hrJ8ZOe0yJG8b2LJ7-HjpShv7Z72uQuh');
}


function transferAndSaveTransportationAddOn() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName('【加－41】送迎加算に関する届出書');
  if (!sourceSheet) {
    throw new Error("ソースシート「【加－41】送迎加算に関する届出書」が見つかりません。");
  }
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange(lastRow, 1, 1, 5).getValues()[0];
  var targetSheet = ss.getSheetByName('【加－41】送迎加算に関する届出書テンプレート');
  if (!targetSheet) {
    throw new Error("ターゲットシート「【加－41】送迎加算に関する届出書テンプレート」が見つかりません。");
  }
  targetSheet.getRange("D6").setValue(values[0]);
  var idou = (values[1] || "").toString().trim();
  targetSheet.getRangeList(["E7", "G7", "I7"]).clearContent();
  if (idou.indexOf("新規") !== -1) {
    targetSheet.getRange("E7").setValue("〇");
  } else if (idou.indexOf("変更") !== -1) {
    targetSheet.getRange("G7").setValue("〇");
  } else if (idou.indexOf("終了") !== -1) {
    targetSheet.getRange("I7").setValue("〇");
  }
  var sou1 = (values[2] || "").toString().trim();
  if (sou1 !== "") {
    targetSheet.getRange("C9").setValue("〇");
  }
  var sou2 = (values[3] || "").toString().trim();
  targetSheet.getRangeList(["C9", "C10"]).clearContent();
  if (sou2.indexOf("①") !== -1 || sou2.indexOf("1回の送迎") !== -1) {
    targetSheet.getRange("C9").setValue("〇");
  }
  if (sou2.indexOf("②") !== -1 || sou2.indexOf("週3回") !== -1) {
    targetSheet.getRange("C10").setValue("〇");
  }
  var sou3 = (values[4] || "").toString().trim();
  targetSheet.getRangeList(["C11", "C12"]).clearContent();   // 前の記録の〇が残らないように
  if (sou3 !== "") {
    targetSheet.getRange("C11").setValue("〇");
    targetSheet.getRange("C12").setValue("〇");
  }
  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1GV9IQEOKWoRw2evtBvzXpimXeZz1eKPL');
}


function transferAndSaveShuroIkoshienTaiseiKasan() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sourceSheet = ss.getSheetByName('加－44－２ 就労移行支援体制加算に関する届出書');
  const targetSheet = ss.getSheetByName('加－44－２就労移行支援体制加算テンプレート');
  if (!sourceSheet || !targetSheet) throw new Error("対象シートが存在しません");

  const lastRow = sourceSheet.getLastRow();
  const values = sourceSheet.getRange(lastRow, 1, 1, 25).getValues()[0];

  targetSheet.getRange("J1").setValue(toReiwa(values[0])); // 日付
  targetSheet.getRange("D4").setValue(values[1]);          // 事業所名称

  const moveType = values[2];
  const moveTypeMap = {1: "D5", 2: "F5", 3: "H5"};
  targetSheet.getRangeList(["D5", "F5", "H5", "E12", "E13", "E14", "E15", "E16", "E17", "E18"]).clearContent();   // 前の記録の〇が残らないように
  if (moveTypeMap[moveType]) targetSheet.getRange(moveTypeMap[moveType]).setValue("〇");

  targetSheet.getRange("E7").setValue(values[3]); // 前年度就労定着者数

  const rateType = values[4];
  if (rateType >= 1 && rateType <= 7) {
    targetSheet.getRange("E" + (11 + rateType)).setValue("〇");
  }

  let nameCount = 0;
  const baseRow = 23;

  for (let i = 0; i < 4; i++) {
    const idx = 5 + i * 5;
    const name = values[idx];
    if (name) nameCount++;

    targetSheet.getRange("B" + (baseRow + i)).setValue(name);
    targetSheet.getRange("C" + (baseRow + i)).setValue(toReiwa(values[idx + 1]));
    targetSheet.getRange("F" + (baseRow + i)).setValue(values[idx + 2]);
    targetSheet.getRange("H" + (baseRow + i)).setValue(toReiwa(values[idx + 3]));
    targetSheet.getRange("J" + (baseRow + i)).setValue(values[idx + 4]);
  }

  targetSheet.getRange("I5").setValue(nameCount + "名");

  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1GV9IQEOKWoRw2evtBvzXpimXeZz1eKPL');
}


function transferAndSaveFukushiSenmonAdjusted() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName("【加－２】福祉専門職員配置等加算に関する届出書");
  if (!sourceSheet) {
    throw new Error("ソースシート「【加－２】福祉専門職員配置等加算に関する届出書」が見つかりません。");
  }
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange(lastRow, 1, 1, 13).getValues()[0];

  var targetSheet = ss.getSheetByName("【加－２】福祉専門職員配置等加算テンプレート");
  if (!targetSheet) {
    throw new Error("ターゲットシート「【加－２】福祉専門職員配置等加算テンプレート」が見つかりません。");
  }

  targetSheet.getRangeList(["F14", "F15", "F20", "F21", "F26", "F27"]).clearContent();   // 前の記録の人数が残らないように
  targetSheet.getRange("B8").setValue(values[2]); // サービスの種類
  targetSheet.getRange("B6").setValue(values[0]); // 事業所名称

  var idou = (values[1] || "").toString().trim();
  targetSheet.getRangeList(["D7", "F7", "I7"]).clearContent();
  if (idou.indexOf("新規") !== -1) {
    targetSheet.getRange("D7").setValue("〇");
  } else if (idou.indexOf("変更") !== -1) {
    targetSheet.getRange("F7").setValue("〇");
  } else if (idou.indexOf("終了") !== -1) {
    targetSheet.getRange("I7").setValue("〇");
  }

  var todokede = (values[3] || "").toString().trim();
  targetSheet.getRangeList(["B9", "B10", "B11"]).clearContent();
  if (todokede.indexOf("福祉専門職員配置等加算(Ⅰ)") !== -1) {
    targetSheet.getRange("B9").setValue("〇");
  } else if (todokede.indexOf("福祉専門職員配置等加算(Ⅱ)") !== -1) {
    targetSheet.getRange("B10").setValue("〇");
  } else if (todokede.indexOf("福祉専門職員配置等加算(Ⅲ)") !== -1) {
    targetSheet.getRange("B11").setValue("〇");
  }

  var shakaiStatus = (values[4] || "").toString().trim();
  var numD = values[5];
  targetSheet.getRange("J12").clearContent();
  if (shakaiStatus !== "") {
    targetSheet.getRange("J12").setValue("〇");
    if (shakaiStatus.indexOf("①") !== -1) {
      targetSheet.getRange("F14").setValue(numD);
    } else if (shakaiStatus.indexOf("②") !== -1) {
      targetSheet.getRange("F15").setValue(numD);
    }
  }

  var fullTimeOption = (values[7] || "").toString().trim();
  var numG = values[8];
  targetSheet.getRange("J18").clearContent();
  if (fullTimeOption !== "") {
    targetSheet.getRange("J18").setValue("〇");
    if (fullTimeOption.indexOf("①") !== -1) {
      targetSheet.getRange("F20").setValue(numG);
    } else if (fullTimeOption.indexOf("②") !== -1) {
      targetSheet.getRange("F21").setValue(numG);
    }
  }

  var keizokuOption = (values[10] || "").toString().trim();
  var numJ = values[11];
  targetSheet.getRange("J24").clearContent();
  if (keizokuOption !== "") {
    targetSheet.getRange("J24").setValue("〇");
    if (keizokuOption.indexOf("②") !== -1) {
      targetSheet.getRange("F27").setValue(numJ);
    } else if (keizokuOption.indexOf("①") !== -1) {
      targetSheet.getRange("F26").setValue(numJ);
    }
  }

  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1jn_5Ylydm9HSQHu-78j0ZsiT9mUopUFx');
}


function transferMappingItems_C_F() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName("共－１介護給付費等の算定に係る体制等状況一覧表");
  if (!sourceSheet) throw new Error("ソースシートが見つかりません。");
  var lastRow = sourceSheet.getLastRow();
  var values = sourceSheet.getRange(lastRow, 1, 1, 30).getValues()[0];
  var targetSheet = ss.getSheetByName("共－１介護給付体制等状況一覧表テンプレート");
  if (!targetSheet) throw new Error("ターゲットシートが見つかりません。");

  targetSheet.getRange("B7").setValue(values[0]);
  targetSheet.getRange("H7").setValue(values[1]);

  var teiinKibo = (values[2] || "").toString().trim();
  targetSheet.getRangeList(["K22","K23","K24","K25","K26"]).clearContent();
  if (teiinKibo.indexOf("21人以上40人以下") !== -1) {
    targetSheet.getRange("K22").setValue("〇");
  } else if (teiinKibo.indexOf("41人以上60人以下") !== -1) {
    targetSheet.getRange("K23").setValue("〇");
  } else if (teiinKibo.indexOf("61人以上80人以下") !== -1) {
    targetSheet.getRange("K24").setValue("〇");
  } else if (teiinKibo.indexOf("81人以上") !== -1) {
    targetSheet.getRange("K25").setValue("〇");
  } else if (teiinKibo.indexOf("20人以下") !== -1) {
    targetSheet.getRange("K26").setValue("〇");
  }

  var takino = (values[3] || "").toString().trim();
  targetSheet.getRangeList(["R22","R23","R24","R25","R26"]).clearContent();
  if (takino.indexOf("21人以上40人以下") !== -1) {
    targetSheet.getRange("R22").setValue("〇");
  } else if (takino.indexOf("41人以上60人以下") !== -1) {
    targetSheet.getRange("R23").setValue("〇");
  } else if (takino.indexOf("61人以上80人以下") !== -1) {
    targetSheet.getRange("R24").setValue("〇");
  } else if (takino.indexOf("81人以上") !== -1) {
    targetSheet.getRange("R25").setValue("〇");
  } else if (takino.indexOf("20人以下") !== -1) {
    targetSheet.getRange("R26").setValue("〇");
  }

  var ninHaichi = (values[4] || "").toString().trim();
  targetSheet.getRangeList(["Y23","R24"]).clearContent();
  if (ninHaichi.indexOf("１．　Ⅰ型（7.5：1）") !== -1) {
    targetSheet.getRange("Y23").setValue("〇");
  } else if (ninHaichi.indexOf("２．　Ⅱ型（10：1）") !== -1) {
    targetSheet.getRange("R24").setValue("〇");
  }

  var chiiki = (values[5] || "").toString().trim();
  targetSheet.getRangeList(["AK5","AO5","AS5","AW5","AK6","AO6","AS6","AW6"]).clearContent();
  if (chiiki.indexOf("一級地") !== -1) {
    targetSheet.getRange("AK5").setValue("〇");
  } else if (chiiki.indexOf("二級地") !== -1) {
    targetSheet.getRange("AO5").setValue("〇");
  } else if (chiiki.indexOf("三級地") !== -1) {
    targetSheet.getRange("AS5").setValue("〇");
  } else if (chiiki.indexOf("四級地") !== -1) {
    targetSheet.getRange("AW5").setValue("〇");
  } else if (chiiki.indexOf("五級地") !== -1) {
    targetSheet.getRange("AK6").setValue("〇");
  } else if (chiiki.indexOf("六級地") !== -1) {
    targetSheet.getRange("AO6").setValue("〇");
  } else if (chiiki.indexOf("七級地") !== -1) {
    targetSheet.getRange("AS6").setValue("〇");
  } else if (chiiki.indexOf("その他") !== -1) {
    targetSheet.getRange("AW5").setValue("〇");
  }

  var hyoka = (values[6] || "").toString().trim();
  targetSheet.getRangeList(["AK7","AK8","AK9","AK10","AK11","AK12","AK13","AK14"]).clearContent();
  if (hyoka.indexOf("１．評価点が170点以上の場合") !== -1) {
    targetSheet.getRange("AK7").setValue("〇");
  } else if (hyoka.indexOf("２．評価点が150点以上170点未満の場合") !== -1) {
    targetSheet.getRange("AK8").setValue("〇");
  } else if (hyoka.indexOf("３．評価点が130点以上150点未満の場合") !== -1) {
    targetSheet.getRange("AK9").setValue("〇");
  } else if (hyoka.indexOf("４．評価点が105点以上130点未満の場合") !== -1) {
    targetSheet.getRange("AK10").setValue("〇");
  } else if (hyoka.indexOf("５．評価点が80点以上105点未満の場合") !== -1) {
    targetSheet.getRange("AK11").setValue("〇");
  } else if (hyoka.indexOf("６．評価点が60点以上80点未満の場合") !== -1) {
    targetSheet.getRange("AK12").setValue("〇");
  } else if (hyoka.indexOf("７．評価点が60点未満の場合") !== -1) {
    targetSheet.getRange("AK13").setValue("〇");
  } else if (hyoka.indexOf("８．なし（経過措置対象）") !== -1) {
    targetSheet.getRange("AK14").setValue("〇");
  }

  // なし／あり の2択項目（共通処理）
  function setYesNo(val, cellNashi, cellAri) {
    var s = (val || "").toString().trim();
    targetSheet.getRangeList([cellNashi, cellAri]).clearContent();
    if (s.indexOf("１．なし") !== -1) {
      targetSheet.getRange(cellNashi).setValue("〇");
    } else if (s.indexOf("２．あり") !== -1) {
      targetSheet.getRange(cellAri).setValue("〇");
    }
  }
  setYesNo(values[7], "AQ15", "AV15");  // 定員超過
  setYesNo(values[8], "AQ16", "AV16");  // 職員欠如
  setYesNo(values[9], "AQ17", "AV17");  // 管理者欠如

  var shintai = (values[11] || "").toString().trim();
  targetSheet.getRangeList(["AN19", "AQ19", "AX19"]).clearContent();
  if (shintai.indexOf("１．なし") !== -1) {
    targetSheet.getRange("AN19").setValue("〇");
  } else if (shintai.indexOf("２．あり（障害者支援施設以外）") !== -1) {
    targetSheet.getRange("AQ19").setValue("〇");
  } else if (shintai.indexOf("３．あり（障害者支援施設）") !== -1) {
    targetSheet.getRange("AX19").setValue("〇");
  }

  setYesNo(values[12], "AQ20", "AV20"); // 虐待
  setYesNo(values[13], "AQ21", "AV21"); // 業務継続

  var shuroA = (values[24] || "").toString().trim();
  targetSheet.getRangeList(["AP32","AT32","AY32"]).clearContent();
  if (shuroA.indexOf("１．なし") !== -1) {
    targetSheet.getRange("AP32").setValue("〇");
  } else if (shuroA.indexOf("２．減額") !== -1) {
    targetSheet.getRange("AT32").setValue("〇");
  } else if (shuroA.indexOf("３．免除") !== -1) {
    targetSheet.getRange("AY32").setValue("〇");
  }

  setYesNo(values[25], "AQ33", "AV33"); // 処遇改善

  var shorikuV = (values[26] || "").toString().trim();
  targetSheet.getRangeList(["AK34","AO34","AS34","AW34","AZ34","AK35","AO35","AS35","AW35","AZ35","AK36","AP36","AU36","AZ36"]).clearContent();
  var vMap = [
    ["１．Ｖ（１）","AK34"],["２．Ｖ（２）","AO34"],["３．Ｖ（３）","AS34"],["４．Ｖ（４）","AW34"],["５．Ｖ（５）","AZ34"],
    ["６．Ｖ（６）","AK35"],["７．Ｖ（７）","AO35"],["８．Ｖ（８）","AS35"],["９．Ｖ（９）","AW35"],["１０．Ｖ（１０）","AZ35"],
    ["１１．Ｖ（１１）","AK36"],["１２．Ｖ（１２）","AP36"],["１３．Ｖ（１３）","AU36"],["１４．Ｖ（１４）","AZ36"]
  ];
  for (var i = 0; i < vMap.length; i++) {
    if (shorikuV.indexOf(vMap[i][0]) !== -1) { targetSheet.getRange(vMap[i][1]).setValue("〇"); break; }
  }

  // 非該当／該当 の2択項目
  function setGaitou(val, cellHi, cellGai) {
    var s = (val || "").toString().trim();
    targetSheet.getRangeList([cellHi, cellGai]).clearContent();
    if (s.indexOf("１．非該当") !== -1) {
      targetSheet.getRange(cellHi).setValue("〇");
    } else if (s.indexOf("２．該当") !== -1) {
      targetSheet.getRange(cellGai).setValue("〇");
    }
  }
  setGaitou(values[27], "AQ37", "AV37"); // 指定
  setGaitou(values[28], "AQ38", "AV38"); // 地域拠点

  setYesNo(values[29], "AQ39", "AV39"); // 高次

  SpreadsheetApp.flush();
  Utilities.sleep(1000);
  createAndSavePDF(targetSheet, '1GV9IQEOKWoRw2evtBvzXpimXeZz1eKPL');
}

function toReiwa(dateStr) {
  if (!dateStr) return "";
  var d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  return "令和" + (d.getFullYear() - 2018) + "年" + (d.getMonth() + 1) + "月" + d.getDate() + "日";
}


let APP_LAST_PDFS_ = [];
function createAndSavePDF(originalSheet, folderId) {
  // まとめて送信の途中の日は PDF を作らない（同じ月の最後の日でまとめて作る）
  if (APP_BATCH_ && APP_BATCH_.skipPdf) return;
  // テスト用：PDF_FOLDER_OVERRIDE があれば保存先を差し替え
  const overrideFolder = prop_('PDF_FOLDER_OVERRIDE');
  if (overrideFolder) folderId = overrideFolder;

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return; // 同時発火ガード
  try {
    const ss = originalSheet.getParent();
    SpreadsheetApp.flush();

    // 「トップに戻る」のセルだけを一時的に空にする
    //  （以前は行ごと隠していたが、表の題名と同じ行にあるテンプレートでは題名まで消えてしまっていた）
    try { appPdfCheck_(originalSheet); } catch (e) { Logger.log('PDFの中身の点検：' + e.message); }
    appCount_('PDF');
    // 時刻だけの値（1899/12/30 11:00 のような値）が日付の書式のセルに入っていると「1899/12/30」と出るので、時刻の書式にする
    try {
      const dr = originalSheet.getDataRange(), vals = dr.getValues(), fmts = dr.getNumberFormats();
      vals.forEach((r, i) => r.forEach((v, j) => {
        if (v instanceof Date && v.getFullYear() < 1901 && !/h/i.test(fmts[i][j])) originalSheet.getRange(i + 1, j + 1).setNumberFormat('H:mm');
        else if (v instanceof Date && v.getFullYear() >= 1901 && fmts[i][j] === 'H:mm' && v.getHours() === 0 && v.getMinutes() === 0) originalSheet.getRange(i + 1, j + 1).setNumberFormat('yyyy/MM/dd');   // 前に時刻の書式にしたセルに日付が入ったとき
      }));
    } catch (e) { Logger.log('時刻の書式：' + e.message); }
    const found = originalSheet.createTextFinder('トップに戻る').findAll() || [];
    const saved = found.map(c => ({ c, f: c.getFormula(), rt: c.getRichTextValue(), v: c.getValue() }));
    saved.forEach(x => x.c.clearContent());
    SpreadsheetApp.flush();

    const url = ss.getUrl().replace(/edit$/, '') +
      'export?format=pdf' +
      '&gid=' + originalSheet.getSheetId() +
      '&size=A4' +
      '&portrait=true' +
      '&fitw=true' +
      '&top_margin=0.5' +
      '&bottom_margin=0.5' +
      '&left_margin=0.5' +
      '&right_margin=0.5' +
      '&horizontal_center=true' +
      '&sheetnames=false' +
      '&printtitle=false' +
      '&pagenum=DISABLED' +
      '&gridlines=false' +
      '&fzr=false';

    let resp;
    try {
      resp = UrlFetchApp.fetch(url, {
        headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
        muteHttpExceptions: true
      });
    } finally {
      // 「トップに戻る」を元に戻す（エクスポート直後。失敗しても必ず戻す）
      saved.forEach(x => { try { if (x.f) x.c.setFormula(x.f); else if (x.rt) x.c.setRichTextValue(x.rt); else x.c.setValue(x.v); } catch (e) { x.c.setValue(x.v); } });
    }

    if (resp.getResponseCode() !== 200) {
      throw new Error('PDFエクスポート失敗: ' + resp.getResponseCode() + ' / ' + resp.getContentText());
    }
    const blob = resp.getBlob();
    if (APP_PREVIEW_) {
      const a1 = originalSheet.getRange('A1').getDisplayValue().trim() || originalSheet.getName();
      APP_PREVIEW_PDFS_.push({ name: a1 + '_' + originalSheet.getName() + '.pdf', b64: Utilities.base64Encode(blob.getBytes()) });
      return;
    }

    // 保存先とファイル名（A1値_日付_シート名.pdf）
    let a1Value = originalSheet.getRange('A1').getDisplayValue().replace(/[\/\\:\*\?"<>\|]/g, '-').trim();
    if (!a1Value) a1Value = 'NoTitle';
    const sheetName = originalSheet.getName();
    const dateStr = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd');
    const fileName = `${a1Value}_${dateStr}_${sheetName}.pdf`;

    // 保存先：マイドライブ／福祉ボット2／帳票名／yyyy年MM月／名前（A1）
    //   PDF_LAYOUT=old にすると従来どおり（帳票ごとのフォルダ／名前／シート名）
    let itemFolder;
    if (prop_('PDF_LAYOUT') === 'old') {
      itemFolder = getOrCreateFolder(getOrCreateFolder(DriveApp.getFolderById(folderId), a1Value), sheetName);
    } else {
      const kind = sheetName.replace(/[（(]?テンプレート[）)]?\d*$/, '').trim() || sheetName;
      const ym = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy年MM月');
      itemFolder = getOrCreateFolder(getOrCreateFolder(getOrCreateFolder(appPdfRoot_(), kind), ym), a1Value);
    }
    const pdfFile      = itemFolder.createFile(blob).setName(fileName);
    const pdfUrl       = pdfFile.getUrl();
    APP_LAST_PDFS_.push({ url: pdfUrl, name: pdfFile.getName() }); // アプリへ返す用

    const kindName = sheetName.replace(/[（(]?テンプレート[）)]?\d*$/, '').trim() || sheetName;
    if (APP_BATCH_) { APP_BATCH_.lines.push('🗂️' + pdfFile.getName() + '\n🔗' + pdfUrl); (APP_BATCH_.pdfs = APP_BATCH_.pdfs || []).push({ t: kindName + '　' + a1Value, url: pdfUrl }); }
    else sendGroupFlex_('🆕新しい文書：' + kindName + '（' + a1Value + '）',
      flexCard_({ title: '新しい文書が保存されました', icon: '🆕', color: FLEX_C_.info, secs: [{ title: kindName, items: [{ t: a1Value, s: pdfFile.getName() }] }],
        buttons: [{ label: 'PDFを開く', url: pdfUrl }] }),
      '🆕【新しい文書が保存されました。】\n' + '🗂️ファイル名: ' + pdfFile.getName() + '\n' + '🔗リンク: ' + pdfUrl);

  } catch (err) {
    Logger.log('[createAndSavePDF] ' + err);
    throw err;
  } finally {
    lock.releaseLock();
  }
}


function cleanupLegacyTempSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.getSheets().forEach(sh => {
    const n = sh.getName();
    if (n.indexOf('TempPDFSheet_') === 0 || n.indexOf('Copy of ') === 0) {
      ss.deleteSheet(sh);
    }
  });
}


/** PDFの保存先の一番上（マイドライブ／福祉ボット2）。PDF_FOLDER_OVERRIDE があればそこ（テスト用） */
function appPdfRoot_() {
  const ov = prop_('PDF_FOLDER_OVERRIDE');
  if (ov) return DriveApp.getFolderById(ov);
  const id = prop_('PDF_ROOT_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = getOrCreateFolder(DriveApp.getRootFolder(), '福祉ボット2');
  PROPS_.setProperty('PDF_ROOT_ID', f.getId());
  return f;
}
function getOrCreateFolder(parentFolder, folderName) {
  var folders = parentFolder.getFoldersByName(folderName);
  return folders.hasNext() ? folders.next() : parentFolder.createFolder(folderName);
}

function getSheet(sheetName) {
  return getSS_().getSheetByName(sheetName);
}

function getFeedUrls() {
  const values = getSheet("feeds").getDataRange().getValues();
  return values.slice(1).map(row => row[1]).filter(Boolean);
}

function getSavedUrls() {
  const values = getSheet("news").getDataRange().getValues();
  return values.slice(1).map(row => row[1]).filter(Boolean);
}


function getRssData() {
  const feedUrls = getFeedUrls();
  const savedUrls = getSavedUrls();
  const dataList = [];
  feedUrls.forEach((url, fi) => {
    let r;
    try { r = UrlFetchApp.fetch(url, { muteHttpExceptions: true }); }
    catch (e) { r = { getResponseCode: () => 0, getContentText: () => '' }; }   // つながらない（時間切れなど）
    if (r.getResponseCode() !== 200) {
      // 福岡市のサイトはつながりにくい日がある。最後に読めてから3日たつまでは、失敗にせず次の回に読み直す
      let okAt = Number(PROPS_.getProperty('RSS_OK_AT') || 0);
      if (!okAt) { okAt = Date.now(); PROPS_.setProperty('RSS_OK_AT', String(okAt)); }   // 初めての失敗から数える
      if (Date.now() - okAt < 3 * 864e5) { Logger.log('RSSを読めませんでした（' + r.getResponseCode() + '）。サイトがつながりにくいようなので、次の回に読み直します：' + url); return; }
      throw new Error('RSSを3日以上読めていません（' + r.getResponseCode() + '）：' + url + '　福岡市のサイトがつながらないか、URLが変わった可能性があります。feeds シートのURLを確認してください（RSS一覧：https://www.city.fukuoka.lg.jp/sub/rss.html）');
    }
    PROPS_.setProperty('RSS_OK_AT', String(Date.now()));
    const xml = r.getContentText();
    const document = XmlService.parse(xml);
    const root = document.getRootElement();
    const channel = root.getChild("channel");
    if (!channel) {
      Logger.log("このフィードは channel タグが見つからない: " + url);
      return;
    }
    const items = channel.getChildren("item");
    items.forEach((item) => {
      const linkElement = item.getChild("link");
      if (!linkElement) return;
      const link = linkElement.getText();
      if (savedUrls.includes(link)) return;
      const titleElement = item.getChild("title");
      const title = titleElement ? titleElement.getText() : "No Title";
      const pubDateElement = item.getChild("pubDate");
      let pubDateText = pubDateElement ? pubDateElement.getText() : "";
      if (pubDateText.includes("JST")) {
        pubDateText = pubDateText.replace("JST", "+0900");
      }
      let dateObj = new Date(pubDateText);
      if (isNaN(dateObj.getTime())) {
        Logger.log("日付パース失敗: " + pubDateText + " (URL: " + link + ")");
        dateObj = new Date();
      }
      const formattedDate = Utilities.formatDate(dateObj, "JST", "yyyy-MM-dd HH:mm");
      dataList.push([title, link, dateObj.getTime(), formattedDate]);
    });
    Utilities.sleep(2000);
  });
  dataList.sort((a, b) => b[2] - a[2]);
  return dataList.map(row => [row[0], row[1], row[3]]);
}

function saveRssData() {
  const sheet = getSheet("news");
  const data = getRssData();
  if (data.length > 0) {
    sheet.insertRows(2, data.length);
    sheet.getRange(2, 1, data.length, 3).setValues(data);
  }
}

function testFetchMailBody() {
  const label = GmailApp.getUserLabelByName("熱中症予防情報メール");
  if (!label) {
    Logger.log("❌ ラベルが見つかりません");
    return;
  }

  const threads = label.getThreads(0, 1);
  if (threads.length === 0) {
    Logger.log("❌ 対象スレッドがありません");
    return;
  }

  const message = threads[0].getMessages()[0];

  let body = "";
  try {
    body = message.getPlainBody();
    if (!body) body = message.getBody();
  } catch (e) {
    Logger.log("❌ 本文取得エラー：" + e);
    return;
  }

  Logger.log(body ? "✅ 本文取得成功：\n" + body : "❌ 本文がやはり空です");
}


/***************************************************************
 * 熱中症予防情報メール → 記録＆LINE通知
 ***************************************************************/
const SHEET_NAME = "熱中症予防情報メール";
const LABEL_NAME = "熱中症予防情報メール";
const USER_IDS = [
  'Uf760e5551fafc369a0a2527dc30cf563',
  'Uc3b5a1ef7fe10c0a58c005393a322a16'
];
const MAX_ROWS = 50; // 最新50件だけ残す

function checkHeatstrokeInfoAndNotify() {
  const label = GmailApp.getUserLabelByName(LABEL_NAME);
  if (!label) {
    Logger.log("❌ ラベルが見つかりません: " + LABEL_NAME);
    return;
  }
  // Gmailの1日の回数を使い切らないように、未読のメールがあるスレッドだけを読む（読んだメールは必ず既読にする）
  const threads = GmailApp.search('label:"' + LABEL_NAME + '" is:unread', 0, 10);
  if (!threads.length) return;
  const sheet = getSS_().getSheetByName(SHEET_NAME);

  const lastRow = sheet.getLastRow();
  const keySet = new Set();
  if (lastRow > 1) {
    sheet.getRange(2, 8, lastRow - 1, 1).getValues().flat().forEach(k => keySet.add(k));
  }

  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy/MM/dd");

  let count = 0;
  for (let i = 0; i < threads.length; i++) {
    const messages = threads[i].getMessages();
    for (let j = 0; j < messages.length; j++) {
      const message = messages[j];
      if (!message.isUnread()) continue;
      message.markRead();   // 先に既読に（古い日付・記録済み・本文なしで飛ばしても、次から読み直さない）
      let body = "";
      try {
        body = message.getPlainBody();
        if (!body || body.trim() === "") body = message.getBody();
      } catch (e) {
        Logger.log("本文取得エラー: " + e);
        continue;
      }
      if (!body || body.trim() === "") {
        Logger.log("📄 本文なし：スキップ");
        continue;
      }

      const dateStr = Utilities.formatDate(message.getDate(), Session.getScriptTimeZone(), "yyyy/MM/dd HH:mm");
      const uniqueKey = `${dateStr}｜${message.getSubject()}｜${message.getFrom()}`;

      if (keySet.has(uniqueKey)) continue;

      const parsed = parseHeatstrokeMail(body);
      if (parsed) {
        if (!parsed.date.startsWith(today)) {
          Logger.log("⏭ 古い日付: " + parsed.date + " → スキップ");
          continue;
        }

        sheet.appendRow([
          new Date(), parsed.title, parsed.region, parsed.date,
          parsed.alert, parsed.latestWBGT, parsed.allWBGT, uniqueKey
        ]);
        keySet.add(uniqueKey);
        const heatText = `📢【熱中症予防情報】\n🚩地域: ${parsed.region}\n📆日時: ${parsed.date}\n🚨WBGT: ${parsed.latestWBGT}（${parsed.alert}）\n⚠️※水分・休憩を心がけてください！`;
        const al = String(parsed.alert || '');
        const hc = /危険/.test(al) ? FLEX_C_.err : /厳重/.test(al) ? '#e65100' : /警戒/.test(al) ? FLEX_C_.warn : FLEX_C_.info;
        const advice = /危険|厳重/.test(al) ? '屋外の作業は中止・短縮を。こまめに水分と塩分をとり、涼しい場所で休みましょう' : '水分・休憩をこまめにとりましょう。体調の変化に注意してください';
        sendFlex_(USER_IDS, '🌡熱中症予防情報 WBGT ' + parsed.latestWBGT + '（' + al + '）' + parsed.region,
          flexCard_({ title: '熱中症予防情報', icon: '🌡', color: hc, sub: parsed.region + '・' + parsed.date,
            nums: [{ n: parsed.latestWBGT, label: 'WBGT（暑さ指数）', c: hc }, { n: al || '-', label: '危険度', c: hc }],
            note: advice, buttons: [{ label: '熱中症の対応手順', go: 'heatman' }] }), heatText);
        Logger.log("✅ 解析＆記録＆通知成功");
        count++;
      } else {
        Logger.log("❌ 解析失敗：データ不十分");
      }
    }
  }
  Logger.log("✅ 新規登録数: " + count);

  const nowRow = sheet.getLastRow();
  if (nowRow > MAX_ROWS + 1) {
    const delCount = nowRow - MAX_ROWS - 1;
    sheet.deleteRows(2, delCount);
    Logger.log(`✅ ${delCount}行の古いデータを削除`);
  }
}

// --- メール本文の解析 ---
function parseHeatstrokeMail(body) {
  try {
    const lines = (body + "").split(/\r?\n/);

    let title = "熱中症予防情報（実況値）";
    let region = "";
    let date = "";
    let alert = "通常";
    let latestWBGT = "";
    let allWBGT = "";
    let lastWbgtLine = "";

    for (let line of lines) {
      line = line.trim();
      if (line.includes("自動通知メール")) {
        region = line.replace("* 自動通知メール", "").trim();
      }
      if (line.includes("の暑さ指数")) {
        const match = line.match(/^(\d{4}\/\d{2}\/\d{2})\s(\d{1,2})時/);
        if (match) date = `${match[1]} ${match[2]}時`;
      }
      if (line.includes("暑さ指数が28を超える")) alert = "厳重警戒";
      if (/^\d{1,2}時\s[\d\.]+/.test(line)) {
        allWBGT += line + " / ";
        lastWbgtLine = line;
      }
    }
    if (lastWbgtLine) {
      const match = lastWbgtLine.match(/^\d{1,2}時\s([\d\.]+)/);
      if (match) latestWBGT = match[1];
    }

    if (!region || !date || !latestWBGT) {
      Logger.log(`❌ 必須項目不足 region=${region}, date=${date}, latestWBGT=${latestWBGT}`);
      return null;
    }

    return { title, region, date, alert, latestWBGT, allWBGT: allWBGT.slice(0, -3) };

  } catch (e) {
    Logger.log("❌ 解析エラー：" + e);
    return null;
  }
}

// --- LINE通知送信（個人宛て） ---
function sendLineMessageToUser(userId, text) {
  try {
    const response = linePush_(userId, [{ type: "text", text: text }]);
    Logger.log("✅ LINE送信: " + response.getContentText());
  } catch (e) {
    Logger.log("❌ LINE送信エラー: " + e);
  }
}


/***************************************************************
 * 災害情報メール → 記録＆管理者通知
 ***************************************************************/
// 管理者ID（複数対応）
const adminIds = [
  "Uf760e5551fafc369a0a2527dc30cf563", // 石橋
  "Uc3b5a1ef7fe10c0a58c005393a322a16"  // 大原
];

function fetchAndNotifyDisasterInfo() {
  // 重複の見分けはメールのID（F列）で行う。
  //  以前は「本文の先頭30文字がシートにあるか」で見ていたが、本文の改行がシートでは空白になるため一致せず、
  //  同じメールが毎回送られていた（逆に、書き出しが同じ別のメールは見落としていた）。
  const labelName = '施設等災害時情報共有';
  const ss = getSS_();
  const sheet = ss.getSheetByName('災害情報ログ') || ss.insertSheet('災害情報ログ');
  if (sheet.getLastRow() === 0) sheet.appendRow(['日時', '災害名称', '施設名', 'アクセスURL', '本文抜粋', 'メールID']);
  if (String(sheet.getRange(1, 6).getValue()) !== 'メールID') sheet.getRange(1, 6).setValue('メールID');

  const label = GmailApp.getUserLabelByName(labelName);
  if (!label) { Logger.log('ラベルが見つかりません: ' + labelName); return; }

  const last = sheet.getLastRow();
  const ids = new Set(last >= 2 ? sheet.getRange(2, 6, last - 1, 1).getValues().map(r => String(r[0])).filter(Boolean) : []);
  // メールIDの列ができる前のログしかないとき（初回）は、今あるメールを記録するだけで送らない
  const seeding = ids.size === 0 && last >= 2;
  const recent = Date.now() - 3 * 864e5;   // 3日より前のメールは送らない（記録だけ）
  // IDの無い古い行は、日時が同じならその行にIDを書き足す（ログが二重にならないように）
  const noId = {};
  if (last >= 2) sheet.getRange(2, 1, last - 1, 6).getDisplayValues().forEach((r, i) => { if (!r[5] && r[0]) (noId[r[0]] = noId[r[0]] || []).push(i + 2); });

  label.getThreads(0, 20).forEach(thread => {
    thread.getMessages().forEach(msg => {
      const id = msg.getId();
      if (ids.has(id)) return;
      ids.add(id);
      const date = msg.getDate(), body = msg.getPlainBody(), subject = msg.getSubject() || '';
      const when = Utilities.formatDate(date, 'Asia/Tokyo', 'yyyy/MM/dd HH:mm');
      if (noId[when] && noId[when].length) { sheet.getRange(noId[when].shift(), 6).setValue(id); return; }   // 前に記録済み（送らない）
      const disasterMatch = body.match(/災害名称\s*[：:]\s*(.+?)\s*\n/);
      const facilityMatch = body.match(/アクセスURL\s+(.+?)\s*[：:]/);
      const urlMatch = body.match(/https:\/\/www\.wam\.go\.jp\/[^\s]+/);
      const disasterName = disasterMatch ? disasterMatch[1].trim() : (subject.replace(/^\s*【[^】]*】\s*/, '').trim() || '不明');
      const facilityName = facilityMatch ? facilityMatch[1].trim() : '不明';
      const accessUrl = urlMatch ? urlMatch[0] : '不明';
      sheet.appendRow([when, disasterName, facilityName, accessUrl,
        body.substring(0, 300).replace(/\s+/g, ' ').trim(), id]);
      if (!seeding && date.getTime() >= recent) notifyAdminsOnLine(disasterName, facilityName, accessUrl);
    });
  });
}

function notifyAdminsOnLine(disasterName, facilityName, url) {
  const message = `⚠️【災害連絡】\n📅 ${disasterName}\n🏢 ${facilityName}\n🔗 報告リンク: ${url}`;
  sendAdminFlex_('⚠️災害連絡：' + disasterName, flexCard_({ title: '災害連絡（施設等災害時情報共有）', icon: '⚠️', color: FLEX_C_.err,
    secs: [{ title: disasterName, color: FLEX_C_.err, items: [{ t: '施設：' + facilityName }] }],
    note: '被災状況の報告が求められています。報告リンクから入力してください',
    buttons: [/^https?:/.test(String(url)) ? { label: '被災状況を報告する', url: url } : null, { label: '糸島の防災情報', go: 'bosai' }, { label: '避難場所を見る', go: 'shelter' }].filter(Boolean) }), message);
}


// 日付を「2025年5月27日（火）」形式に変換
function formatJapaneseDate(dateObj) {
  const days = ["日", "月", "火", "水", "木", "金", "土"];
  return `${dateObj.getFullYear()}年${dateObj.getMonth() + 1}月${dateObj.getDate()}日（${days[dateObj.getDay()]}）`;
}


// 請負業務の当日通知（notifyTodaysTaskDaily）は「請負業務.gs」へ移動


// 管理者への通知送信
function sendToAdminLine(text) {
  if (!text || text.trim() === "") {
    Logger.log("⚠️ 通知内容が空のため、送信をスキップしました。");
    return;
  }

  adminIds.forEach(userId => {
    try {
      const response = linePush_(userId, [{ type: 'text', text: text }]);
      if (response.getResponseCode() === 200) Logger.log("✅ LINE通知送信成功: " + userId);
    } catch (e) {
      Logger.log("❗ LINE送信中にエラー発生: " + e);
    }
  });
}


function checkCovidUpdate() {
  var url = "https://www3.nhk.or.jp/news/special/infection/dashboard/";
  var html = UrlFetchApp.fetch(url).getContentText();
  var match = html.match(/福岡県.+?感染者数.+?(\d+)/);
  if (match && match[1]) {
    var currentData = match[1];
    var lastData = PROPS_.getProperty("lastCovidData");
    if (currentData !== lastData) {
      sendLineMessageToGroup("福岡県の新型コロナウイルスの感染状況が更新されました。最新の感染者数: " + currentData);
      PROPS_.setProperty("lastCovidData", currentData);
    }
  }
}

function checkJRTikuhisenStatus() {
  var url = "https://transit.yahoo.co.jp/diainfo/522/0";
  var response = UrlFetchApp.fetch(url, {
    method: "get",
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36"
    },
    muteHttpExceptions: true
  });
  var match = response.getContentText().match(/<p class="trouble">(.+?)<\/p>/);
  if (match && match[1]) {
    var currentStatus = match[1].trim();
    var lastStatus = PROPS_.getProperty("lastJRTikuhisenStatus");
    if (currentStatus !== lastStatus) {
      sendLineMessageToGroup("JR筑肥線の運行状況が更新されました。最新情報: " + currentStatus);
      PROPS_.setProperty("lastJRTikuhisenStatus", currentStatus);
    }
  }
}

function checkNishitetsuBusStatus() {
  var url = "https://www.nishitetsu.jp/bus/";
  var html = UrlFetchApp.fetch(url).getContentText();
  var match = html.match(/<p class="trouble">(.+?)<\/p>/);
  if (match && match[1]) {
    var currentStatus = match[1].trim();
    var lastStatus = PROPS_.getProperty("lastNishitetsuBusStatus");
    if (currentStatus !== lastStatus) {
      sendLineMessageToGroup("西鉄バスの運行状況が更新されました。最新情報: " + currentStatus);
      PROPS_.setProperty("lastNishitetsuBusStatus", currentStatus);
    }
  }
}

function dailyCheck() {
  checkHeatstrokeInfoAndNotify();
}

function weeklyCheck() {
  checkCovidUpdate();
}


/***************************************************************
 * 利用者管理：期限チェック・カレンダー登録
 ***************************************************************/
const CALENDAR_ID = "b2d303908e8c228ea64f346c6b9234cb60003dbb48cb0fc7edd6050d4b0e9a3b@group.calendar.google.com";
const YELLOW_COLOR = "#ffffcc";
const deadlineColumns = [6, 8, 10, 12, 14];
const deadlineNames = ["受給者証支給終了", "手帳有効期限", "暫定終了日", "計画更新月", "利用者負担適用終了"];

function checkUserDeadlines() {
  var sheet = getSS_().getSheetByName("利用者管理");
  if (!sheet) {
    Logger.log("Sheet '利用者管理' が見つかりません。");
    return;
  }
  var data = sheet.getDataRange().getValues();
  var today = new Date();
  for (var i = 1; i < data.length; i++) {
    var row = data[i];
    updateCellColor(sheet, i+1, 7, row[6], today);
    updateCellColor(sheet, i+1, 9, row[8], today);
    updateCellColor(sheet, i+1, 11, row[10], today);
    updateCellColor(sheet, i+1, 13, row[12], today);
    updateCellColor(sheet, i+1, 15, row[14], today);
    var status = "";
    if (isNearDeadline(row[6], today) ||
        isNearDeadline(row[8], today) ||
        isNearDeadline(row[10], today) ||
        isNearDeadline(row[12], today) ||
        isNearDeadline(row[14], today)) {
      status = "要注意";
    }
    sheet.getRange(i+1, 16).setValue(status);
  }
}

function updateCellColor(sheet, rowNum, colNum, dateValue, today) {
  if (!sheet) {
    Logger.log("updateCellColor: sheet is undefined");
    return;
  }
  if (!(dateValue instanceof Date)) {
    sheet.getRange(rowNum, colNum).setBackground(null);
    return;
  }
  var diffDays = Math.floor((dateValue - today) / (1000 * 3600 * 24));
  if (diffDays <= 30 && diffDays > 15) {
    sheet.getRange(rowNum, colNum).setBackground("#ffffcc");
  } else if (diffDays <= 15 && diffDays > 0) {
    sheet.getRange(rowNum, colNum).setBackground("#ffcccc");
  } else {
    sheet.getRange(rowNum, colNum).setBackground(null);
  }
}

function isNearDeadline(dateValue, today) {
  if (!(dateValue instanceof Date)) return false;
  var diffDays = Math.floor((dateValue - today) / (1000 * 3600 * 24));
  return (diffDays <= 15 && diffDays > 0);
}


function addYellowUsersToCalendarNoDup() {
  var sheet = getSS_().getSheetByName("利用者管理");
  var dataRange = sheet.getDataRange();
  var values = dataRange.getValues();
  var backgrounds = dataRange.getBackgrounds();
  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    var rowBg = backgrounds[i];
    var targetDeadlineDate = null;
    var targetDeadlineName = "";
    for (var j = 0; j < deadlineColumns.length; j++) {
      var colIndex = deadlineColumns[j];
      if (rowBg[colIndex] === YELLOW_COLOR && row[colIndex] instanceof Date) {
        targetDeadlineDate = row[colIndex];
        targetDeadlineName = deadlineNames[j];
        break;
      }
    }
    if (targetDeadlineDate) {
      var userName = row[0];
      var eventTitle = userName + " - " + targetDeadlineName;
      var eventDescription = "氏名: " + userName + "\n期限日: " + Utilities.formatDate(targetDeadlineDate, "JST", "yyyy-MM-dd");
      var calendar = CalendarApp.getCalendarById(CALENDAR_ID);
      var eventId = row[16];
      if (!eventId) {
        var newEvent = calendar.createAllDayEvent(eventTitle, targetDeadlineDate, {description: eventDescription});
        sheet.getRange(i+1, 17).setValue(newEvent.getId());
        sendLineMessageToGroup("新規イベント追加:\n" + eventTitle + "\n📆期限: " + Utilities.formatDate(targetDeadlineDate, "JST", "yyyy-MM-dd"));
      } else {
        try {
          var existingEvent = calendar.getEventById(eventId);
          if (existingEvent) {
            existingEvent.setTitle(eventTitle);
            existingEvent.setDescription(eventDescription);
            existingEvent.setAllDayDate(targetDeadlineDate);
            sendLineMessageToGroup("既存イベント更新:\n" + eventTitle + "\n📆期限: " + Utilities.formatDate(targetDeadlineDate, "JST", "yyyy-MM-dd"));
          } else {
            var reEvent = calendar.createAllDayEvent(eventTitle, targetDeadlineDate, {description: eventDescription});
            sheet.getRange(i+1, 17).setValue(reEvent.getId());
            sendLineMessageToGroup("イベント再登録:\n" + eventTitle + "\n📆期限: " + Utilities.formatDate(targetDeadlineDate, "JST", "yyyy-MM-dd"));
          }
        } catch (e) {
          Logger.log("Error updating event for row " + (i+1) + ": " + e);
        }
      }
    }
  }
}


/***************************************************************
 * スコア表試算
 ***************************************************************/
function recordAdditionalCategoryScore() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var scoreSheet = ss.getSheetByName("スコア表試算");
  if (!scoreSheet) {
    Logger.log("スコア表試算シートが見つかりません。");
    return;
  }
  var lastRow = scoreSheet.getLastRow();
  if (lastRow < 1) {
    Logger.log("スコア表試算シートにデータがありません。");
    return;
  }
  var valE = scoreSheet.getRange(lastRow, 5).getValue();
  var valF = scoreSheet.getRange(lastRow, 6).getValue();
  var valG = scoreSheet.getRange(lastRow, 7).getValue();
  var scoreK35 = (String(valE).toUpperCase() === "TRUE") ? 10 : 0;
  var scoreK40 = 0;
  var scoreK45 = (String(valG).toUpperCase() === "TRUE") ? 10 : 0;
  var styleSheet = ss.getSheetByName("スコア試算表様式");
  if (!styleSheet) {
    Logger.log("スコア試算表様式シートが見つかりません。");
    return;
  }
  if (String(valE).toUpperCase() === "TRUE") styleSheet.getRange("T35").setValue("〇"); else styleSheet.getRange("T35").clearContent();
  if (String(valF).toUpperCase() === "TRUE") styleSheet.getRange("T40").setValue("〇"); else styleSheet.getRange("T40").clearContent();
  if (String(valG).toUpperCase() === "TRUE") styleSheet.getRange("T45").setValue("〇"); else styleSheet.getRange("T45").clearContent();
  styleSheet.getRange("U35").setValue(scoreK35);
  styleSheet.getRange("U40").setValue(scoreK40);
  styleSheet.getRange("U45").setValue(scoreK45);
  var existingScore = Number(styleSheet.getRange("U12").getValue());
  styleSheet.getRange("O57").setValue(existingScore + scoreK35 + scoreK40 + scoreK45);
}

function recordLaborTimeScoreDetail() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName("スコア表試算");
  if (!sourceSheet) {
    Logger.log("スコア表試算シートが見つかりません。");
    return;
  }
  var lastRow = sourceSheet.getLastRow();
  if (lastRow < 1) {
    Logger.log("スコア表試算シートにデータがありません。");
    return;
  }
  var detail = sourceSheet.getRange(lastRow, 1).getValue().toString().trim();
  if (!detail) {
    Logger.log("スコア表試算シートのA列最終行の詳細が空です。");
    return;
  }
  var targetSheet = ss.getSheetByName("スコア試算表様式");
  if (!targetSheet) {
    Logger.log("スコア試算表様式シートが見つかりません。");
    return;
  }
  targetSheet.getRange("H12:H19").clearContent();
  targetSheet.getRange("I12").clearContent();
  var optionsValues = targetSheet.getRange("B12:B19").getValues();
  var found = false;
  for (var i = 0; i < optionsValues.length; i++) {
    if (optionsValues[i][0].toString().trim() === detail) {
      targetSheet.getRange(12 + i, 8).setValue("〇");
      targetSheet.getRange("I12").setValue(mapLaborTimeScore(detail));
      found = true;
      break;
    }
  }
  if (!found) {
    Logger.log("詳細「" + detail + "」に該当する項目がB12～B19に見つかりませんでした。");
  }
}

function mapLaborTimeScore(answer) {
  if (answer === "①1日の平均労働時間が７時間以上") return 90;
  if (answer === "②1日の平均労働時間が６時間以上７時間未満") return 80;
  if (answer === "③1日の平均労働時間が５時間以上６時間未満") return 65;
  if (answer === "④1日の平均労働時間が４時間30分以上５時間未満") return 55;
  if (answer === "⑤1日の平均労働時間が４時間以上４時間30分未満") return 40;
  if (answer === "⑥1日の平均労働時間が３時間以上４時間未満") return 30;
  if (answer === "⑦1日の平均労働時間が２時間以上３時間未満") return 20;
  if (answer === "⑧1日の平均労働時間が２時間未満") return 5;
  return 0;
}

function recordProductionScoreDetail() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName("スコア表試算");
  if (!sourceSheet) {
    Logger.log("スコア表試算シートが見つかりません。");
    return;
  }
  var lastRow = sourceSheet.getLastRow();
  if (lastRow < 1) {
    Logger.log("スコア表試算シートにデータがありません。");
    return;
  }
  var productionDetail = sourceSheet.getRange(lastRow, 2).getValue().toString().trim();
  if (!productionDetail) {
    Logger.log("スコア表試算シートのB列最終行の詳細が空です。");
    return;
  }
  var targetSheet = ss.getSheetByName("スコア試算表様式");
  if (!targetSheet) {
    Logger.log("スコア試算表様式シートが見つかりません。");
    return;
  }
  targetSheet.getRange("H22:H33").clearContent();
  targetSheet.getRange("I22").clearContent();
  var optionsValues = targetSheet.getRange("B22:B33").getValues();
  var optionRows = [0, 2, 4, 6, 8, 10];
  var found = false;
  for (var i = 0; i < optionRows.length; i++) {
    var idx = optionRows[i];
    if (optionsValues[idx][0].toString().trim() === productionDetail) {
      targetSheet.getRange(22 + idx, 8).setValue("〇");
      targetSheet.getRange("I22").setValue(mapProductionScore(productionDetail));
      found = true;
      break;
    }
  }
  if (!found) {
    Logger.log("詳細「" + productionDetail + "」に該当する項目がB22～B33に見つかりませんでした。");
  }
}

function mapProductionScore(answer) {
  if (answer === "①過去３年の生産活動収支がそれぞれ当該各年度に利用者に支払う賃金の総額以上") return 60;
  if (answer === "②過去３年の生産活動収支のうち前年度及び前々年度の各年度における生産活動収支がそれぞれ当該各年度に利用者に支払う賃金の総額以上") return 50;
  if (answer === "③過去３年の生産活動収支のうち前年度における生産活動収支のみが前年度に利用者に支払う賃金の総額以上") return 40;
  if (answer === "④過去３年の生産活動収支のうち前々年度における生産活動収支のみが前々年度に利用者に支払う賃金の総額以上") return 20;
  if (answer === "⑤過去３年の生産活動収支のうち前年度及び前々年度の各年度における生産活動収支がいずれも当該各年度に利用者に支払う賃金の総額未満") return -10;
  if (answer === "⑥過去３年の生産活動収支がいずれも当該各年度に利用者に支払う賃金の総額未満") return -20;
  return 0;
}

function recordDiversityDetail() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName("スコア表試算");
  if (!sourceSheet) {
    Logger.log("スコア表試算シートが見つかりません。");
    return;
  }
  var lastRow = sourceSheet.getLastRow();
  if (lastRow < 1) {
    Logger.log("スコア表試算シートにデータがありません。");
    return;
  }
  var detail = sourceSheet.getRange(lastRow, 3).getValue().toString().trim();
  if (!detail) {
    Logger.log("スコア表試算シートのC列最終行の詳細が空です。");
    return;
  }
  var parts = detail.split(",").map(function(s){ return s.trim(); }).filter(String);
  var targetSheet = ss.getSheetByName("スコア試算表様式");
  if (!targetSheet) {
    Logger.log("スコア試算表様式シートが見つかりません。");
    return;
  }
  targetSheet.getRange("H36:H51").clearContent();
  targetSheet.getRange("I36").clearContent();
  var rowMap = { "①": 37, "②": 39, "③": 41, "④": 43, "⑤": 45, "⑥": 47, "⑦": 49, "⑧": 51 };
  var matchCount = 0;
  for (var key in rowMap) {
    if (parts.some(function(item) { return item.indexOf(key) === 0; })) {
      targetSheet.getRange(rowMap[key], 8).setValue("〇");
      matchCount++;
    }
  }
  var score = matchCount >= 5 ? 15 : (matchCount >= 3 ? 5 : 0);
  targetSheet.getRange("I36").setValue(score);
}

function recordSupportScoreDetail() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sourceSheet = ss.getSheetByName("スコア表試算");
  if (!sourceSheet) {
    Logger.log("スコア表試算シートが見つかりません。");
    return;
  }
  var lastRow = sourceSheet.getLastRow();
  if (lastRow < 1) {
    Logger.log("スコア表試算シートにデータがありません。");
    return;
  }
  var answer = sourceSheet.getRange(lastRow, 4).getValue().toString().trim();
  if (!answer) {
    Logger.log("スコア表試算シートのD列最終行の回答が空です。");
    return;
  }
  var parts = answer.split(",").map(function(s){ return s.trim(); }).filter(String);
  var targetSheet = ss.getSheetByName("スコア試算表様式");
  if (!targetSheet) {
    Logger.log("スコア試算表様式シートが見つかりません。");
    return;
  }
  targetSheet.getRange("T12:T30").clearContent();
  targetSheet.getRange("U12").clearContent();
  var rowMap = { "①": 13, "②": 15, "③": 17, "④": 19, "⑤": 21, "⑥": 24, "⑦": 27, "⑧": 30 };
  var matchCount = 0;
  for (var key in rowMap) {
    if (parts.some(function(item) { return item.indexOf(key) === 0; })) {
      targetSheet.getRange(rowMap[key], 20).setValue("〇");
      matchCount++;
    }
  }
  var score = matchCount >= 5 ? 15 : (matchCount >= 3 ? 5 : 0);
  targetSheet.getRange("U12").setValue(score);
}

function recordTotalScoreToStyleSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var scoreSheet = ss.getSheetByName("スコア表試算");
  if (!scoreSheet) {
    Logger.log("スコア表試算シートが見つかりません。");
    return;
  }
  var styleSheet = ss.getSheetByName("スコア試算表様式");
  if (!styleSheet) {
    Logger.log("スコア試算表様式シートが見つかりません。");
    return;
  }
  var lastRow = scoreSheet.getLastRow();
  if (lastRow < 1) {
    Logger.log("スコア表試算シートにデータがありません。");
    return;
  }
  styleSheet.getRange("O57").setValue(scoreSheet.getRange(lastRow, 8).getValue());
}

function onEdit(e) {
  var sheet = e.source.getActiveSheet();
  // アプリ設定やリストを変えたら、アプリの表示用キャッシュを消す
  if (sheet.getName() === APP_OPT_SHEET || /メンバー|リスト|一覧|選択|種別|間隔|の有無|該当|作業内容|ステータス|その他の理由|説明者名|住所連絡先|事業所名番号|支援員時間|施設外参加利用者|ふりがな/.test(sheet.getName())) {
    appClearCache_();
  }
  if (sheet.getName() === "スコア表試算") {
    calculateAndRecordScore();
  }
}

function calculateAndRecordScore() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("スコア表試算");
  if (!sheet) {
    Logger.log("スコア表試算シートが見つかりません。");
    return;
  }
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    Logger.log("データがありません。");
    return;
  }
  var rowValues = sheet.getRange(lastRow, 1, 1, 7).getValues()[0];
  var scoreLaborTime = mapLaborTimeScore(rowValues[0]);
  var scoreProduction = mapProductionScore(rowValues[1]);
  var scoreDiversity = mapMultipleChoiceScore(rowValues[2], 3);
  var scoreSupport = mapMultipleChoiceScore(rowValues[3], 5);
  var scoreCommunity = (String(rowValues[4]).toUpperCase() === "TRUE") ? 10 : 0;
  var scoreManagement = 0;
  var scoreKnowledge = (String(rowValues[6]).toUpperCase() === "TRUE") ? 10 : 0;
  Logger.log("労働時間:" + scoreLaborTime + ", 生産活動:" + scoreProduction + ", 多様:" + scoreDiversity + ", 支援:" + scoreSupport + ", 地域:" + scoreCommunity + ", 経営:" + scoreManagement + ", 知識:" + scoreKnowledge);
  var totalScore = scoreLaborTime + scoreProduction + scoreDiversity + scoreSupport + scoreCommunity + scoreManagement + scoreKnowledge;
  Logger.log("算出総合点数:" + totalScore);
  sheet.getRange(lastRow, 8).setValue(totalScore);
  sendLineMessageToGroup("新しいスコア表試算が記録されました。合計点数: " + totalScore + "点です。");
}

function mapMultipleChoiceScore(text, threshold) {
  var count = 0;
  if (text) {
    count = String(text).split(",").map(function(item) { return item.trim(); }).filter(function(item) { return item.length > 0; }).length;
  }
  if (count >= 5) return 15;
  if (count >= 3) return 5;
  return 0;
}


/***************************************************************
 * 一斉送信（LINEとメールでフォーマット分離）
 ***************************************************************/
function notifyFromFormInput() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const formSheet = ss.getSheetByName('フォーム回答');
  const staffSheet = ss.getSheetByName('スタッフ一覧');
  const logSheet = ss.getSheetByName('送信ログ');
  const formData = formSheet.getDataRange().getValues();
  const headers = formData[0];
  const rows = formData.slice(1);
  const now = new Date();

  const idx = {
    timestamp: headers.indexOf('タイムスタンプ'),
    store: headers.indexOf('店舗名'),
    names: headers.indexOf('スタッフ名'),
    ids: headers.indexOf('スタッフID'),
    subject: headers.indexOf('件名（タイトル）'),
    message: headers.indexOf('メッセージ内容'),
    method: headers.indexOf('通知方法'),
    status: headers.indexOf('送信状況')
  };

  const staffData = staffSheet.getDataRange().getValues();
  const staffHeader = staffData[0];
  const staffIdx = {
    id: staffHeader.indexOf('スタッフID'),
    name: staffHeader.indexOf('スタッフ名'),
    email: staffHeader.indexOf('メールアドレス'),
    lineId: staffHeader.indexOf('LINEユーザーID'),
    enabled: staffHeader.indexOf('有効フラグ')
  };

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row[idx.status] === '送信済み') continue;

    const subject = row[idx.subject];
    const rawMessage = row[idx.message];
    const method = String(row[idx.method] || '');

    let rawIds = String(row[idx.ids] || '');
    if (rawIds.trim() === '') {
      const resolvedIds = resolveIdsFromNames(row[idx.names] || '', staffData, staffIdx);
      rawIds = resolvedIds.join(',');
      formSheet.getRange(i + 2, idx.ids + 1).setValue(rawIds);
    }

    const idList = rawIds.split(',').map(id => id.trim()).filter(id => id);

    for (const id of idList) {
      const staffRow = staffData.find(r => r[staffIdx.id] === id && r[staffIdx.enabled] === true);
      if (!staffRow) {
        logSheet.appendRow([now, '', id, method, subject, rawMessage, '送信対象なしまたは無効']);
        continue;
      }

      const name = staffRow[staffIdx.name];
      const email = staffRow[staffIdx.email];
      const lineId = staffRow[staffIdx.lineId];
      const result = [];

      if (method.includes('LINE')) {
        result.push('LINE:' + sendLineMessage(lineId, createLineMessage(name, subject, rawMessage)));
      }
      if (method.includes('メール')) {
        result.push('メール:' + sendEmailMessage(email, subject, createEmailMessage(name, subject, rawMessage)));
      }

      logSheet.appendRow([now, name, id, method, subject, rawMessage, result.join(', ')]);
    }

    formSheet.getRange(i + 2, idx.status + 1).setValue('送信済み');
  }
}

function createLineMessage(name, subject, body) {
  const date = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy年M月d日（E）');
  return (
    `📢【お知らせ】\n\n` +
    `👤 宛先：${name} さん\n` +
    `🗓️ 日付：${date}\n` +
    `📌 件名：${subject}\n\n` +
    `📝 内容：\n${body}\n\n` +
    `────────────\n` +
    `配信：福祉ボットくん`
  );
}

function createEmailMessage(name, subject, body) {
  const date = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy年M月d日（E）');
  return (
    `◤ お知らせ ◢\n\n` +
    `宛先：${name} さん\n` +
    `日付：${date}\n` +
    `件名：${subject}\n\n` +
    `────────────────\n` +
    `${body}\n` +
    `────────────────\n\n` +
    `このメールは自動送信です。ご返信は不要です。\n` +
    `送信元：福祉ボットくん`
  );
}

function resolveIdsFromNames(names, staffData, staffIdx) {
  if (!names) return [];

  const nameList = String(names).split(/[,、]/).map(n => normalizeName(n)).filter(n => n);
  const ids = [];

  Logger.log('🔍 入力スタッフ名一覧: ' + JSON.stringify(nameList));

  for (const name of nameList) {
    const row = staffData.find(r => normalizeName(r[staffIdx.name]) === name && r[staffIdx.enabled] === true);
    if (row) {
      ids.push(row[staffIdx.id]);
      Logger.log('✅ 対象一致: ' + name + ' → ' + row[staffIdx.id]);
    } else {
      Logger.log('⚠️ 一致なし: ' + name);
    }
  }

  Logger.log('✅ 補完されたID一覧: ' + JSON.stringify(ids));
  return ids;
}

function normalizeName(name) {
  if (!name) return '';
  return String(name).replace(/\s/g, '').replace(/\u3000/g, '').replace(/\u200B/g, '').trim();
}

function sendLineMessage(userId, message) {
  if (!userId) return '失敗（LINE ID未登録）';
  try {
    const code = linePush_(userId, [{ type: 'text', text: message }]).getResponseCode();
    return code === 200 ? '成功' : `失敗（HTTP ${code}）`;
  } catch (e) {
    return `失敗（${e.message}）`;
  }
}

function sendEmailMessage(email, subject, body) {
  if (!email) {
    Logger.log('❌ メール未送信：メールアドレス未登録');
    return '失敗（メールアドレス未登録）';
  }
  Logger.log('📤 メール送信先：' + email);
  try {
    GmailApp.sendEmail(email, subject, body);
    Logger.log('✅ メール送信成功');
    return '成功';
  } catch (e) {
    Logger.log('❌ メール送信エラー：' + e.message);
    return `失敗（${e.message}）`;
  }
}

function checkQuotaUsage() {
  var response = UrlFetchApp.fetch("https://api.line.me/v2/bot/message/quota/consumption", {
    headers: { Authorization: "Bearer " + LINE_TOKEN }
  });
  Logger.log("今月のメッセージ送信数：" + JSON.parse(response.getContentText()).totalUsage);
}

function listSheetNames() {
  SpreadsheetApp.getActiveSpreadsheet().getSheets().forEach(sheet => Logger.log('▶ シート名：' + sheet.getName()));
}


/***************************************************************
 * 月別集計
 ***************************************************************/
function formatMonthlySheet(targetSheet) {
  targetSheet.getRange("A1:H1").setFontWeight("bold")
             .setHorizontalAlignment("center")
             .setBackground("#d9ead3");

  const lastRow = targetSheet.getLastRow();
  if (lastRow >= 2) {
    targetSheet.getRange(2, 1, lastRow - 1, 8)
               .setBorder(true, true, true, true, true, true)
               .setHorizontalAlignment("center");
    targetSheet.getRange(2, 3, lastRow - 1).setNumberFormat("0.0");
    targetSheet.getRange(2, 8, lastRow - 1).setNumberFormat("0.0");
  }

  targetSheet.autoResizeColumns(1, 8);

  const columnWidths = [100, 80, 80, 80, 80, 80, 80, 100];
  for (let i = 0; i < columnWidths.length; i++) {
    if (targetSheet.getColumnWidth(i + 1) < columnWidths[i]) {
      targetSheet.setColumnWidth(i + 1, columnWidths[i]);
    }
  }
}

function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('集計メニュー')
    .addItem('月別集計実行', 'aggregateAndSaveMonthlyData')
    .addToUi();
  ui.createMenu('アプリ設定')
    .addItem('アプリ設定シートを作成・項目を追加', 'appSetupOptionsSheet')
    .addItem('アプリの表示を最新にする（キャッシュ削除）', 'appClearCacheMenu')
    .addSeparator()
    .addItem('動作チェック（本番切り替え前に）', 'appSetupCheck')
    .addItem('出勤簿の月替わりを毎月自動にする', 'appSetupBookTrigger')
    .addItem('印影ファイルを一人ずつのフォルダに振り分ける', 'appOrganizeStamps')
    .addItem('施設外就労の報告書を今月にする', 'appJigaiThisMonthMenu')
    .addItem('自己点検表のシートを元のスプレッドシートから取り込む', 'appTenkenImportMenu')
    .addItem('【切り替え時】定期実行（トリガー）をまとめて設定', 'appSetupTriggers')
    .addItem('LINEのリッチメニューを作る（スタッフ用・利用者用）', 'appSetupRichMenu')
    .addItem('目次シートを作る・更新する', 'appMakeIndex')
    .addItem('お知らせを今すぐ最新にする', 'appCatchUpFeeds')
    .addToUi();
}

function aggregateAndSaveMonthlyData() {
  const SOURCE_LOG_SS_ID = '1eN03USV4Qh0DGTiPi703ZceB3iQUi7ObQGdZea9SccU'; // 利用者ログのある①スプレッドシート
  const sourceSS = SpreadsheetApp.openById(SOURCE_LOG_SS_ID);
  const targetSS = SpreadsheetApp.getActiveSpreadsheet();

  const logSheet = sourceSS.getSheetByName('利用者ログ');
  const settingSheet = targetSS.getSheetByName('設定');
  const templateSheet = targetSS.getSheetByName('月別集計テンプレート');

  if (!templateSheet) {
    Logger.log('テンプレートシートが存在しません。');
    return;
  }

  const targetMonthRaw = settingSheet.getRange("A1").getValue();
  if (!targetMonthRaw) {
    Logger.log("設定シートA1に集計対象年月（例: 2025-04）を入力してください");
    return;
  }

  const targetMonth = (targetMonthRaw instanceof Date)
    ? Utilities.formatDate(targetMonthRaw, 'Asia/Tokyo', 'yyyy-MM')
    : targetMonthRaw.toString();

  const sheetName = targetMonth.replace('/', '-');
  let targetSheet = targetSS.getSheetByName(sheetName);

  if (!targetSheet) {
    targetSheet = templateSheet.copyTo(targetSS);
    targetSheet.setName(sheetName);
    targetSS.setActiveSheet(targetSheet);
    targetSS.moveActiveSheet(1);
  } else {
    const lastRow = targetSheet.getLastRow();
    if (lastRow >= 2) {
      targetSheet.getRange(2, 1, lastRow - 1, 8).clearContent();
    }
  }

  // ★ 実際の打刻時刻から集計（出勤〜退勤−離席）。送迎は片道1回（往復＝2回）
  const logData = logSheet.getDataRange().getValues();
  const kubunOf = {};
  const staffSh = targetSS.getSheetByName('スタッフ一覧');
  if (staffSh && staffSh.getLastRow() >= 2) {
    const sv = staffSh.getDataRange().getValues(), sh0 = sv[0].map(x => String(x).trim());
    const iN = sh0.indexOf('スタッフ名'), iK = sh0.indexOf('所属区分'), iL = sh0.indexOf('LINEユーザーID');
    sv.slice(1).forEach(r => { const k = String(r[iK] || '').trim(); if (r[iN]) kubunOf[String(r[iN]).trim()] = k; if (iL >= 0 && r[iL]) kubunOf[String(r[iL]).trim()] = k; });
  }
  const people = {}; // 名前 → { 日付 → ログ[] }
  logData.forEach(row => {
    const name = String(row[1] || '').trim();
    const log = String(row[2] || '').trim();
    const t = row[3] instanceof Date ? row[3] : new Date(String(row[3]).replace(' ', 'T'));
    if (!name || !log || isNaN(t.getTime())) return;
    if (Utilities.formatDate(t, 'Asia/Tokyo', 'yyyy-MM') !== targetMonth) return;
    const p = people[name] = people[name] || { id: String(row[0] || '').trim(), days: {} };
    const d = Utilities.formatDate(t, 'Asia/Tokyo', 'yyyy-MM-dd');
    (p.days[d] = p.days[d] || []).push({ log, t });
  });

  const out = [];
  let totalUserCount = 0, totalWorkTime = 0, hasMember = false;
  Object.keys(people).forEach(name => {
    const p = people[name];
    const kubun = kubunOf[p.id] || kubunOf[name] || '';
    let days = 0, minutes = 0, pickups = 0, paid = 0, absent = 0;
    const check = [];
    Object.keys(p.days).sort().forEach(d => {
      const logs = p.days[d];
      const s = appAttendSummarize_(logs, new Date(d + 'T23:59:59+09:00').getTime());
      if (logs.some(x => /有給/.test(x.log))) paid++;
      if (logs.some(x => /欠勤|欠席/.test(x.log)) && !s.inTime) absent++;
      if (!s.inTime) return;
      days++;
      const pk = s.pickup;
      pickups += pk === '往復' ? 2 : (pk === '往' || pk === '復') ? 1 : 0;
      if (!s.outTime) { check.push(d.slice(5).replace('-', '/') + ' 退勤なし'); return; }
      minutes += s.workMin;
    });
    const hours = Math.round(minutes / 6) / 10; // 0.1時間単位
    if (kubun === '利用者') { hasMember = true; }
    out.push({ name, kubun, row: [name, days, hours, pickups, paid, absent, days, hours], check });
  });
  // 利用者を先に、名前順
  out.sort((a, b) => (b.kubun === '利用者') - (a.kubun === '利用者') || a.name.localeCompare(b.name, 'ja'));
  out.forEach(o => { if (!hasMember || o.kubun === '利用者') { totalUserCount += o.row[1]; totalWorkTime += o.row[2]; } });

  if (out.length) targetSheet.getRange(2, 1, out.length, 8).setValues(out.map(o => o.row));
  const lastR = Math.max(targetSheet.getLastRow(), out.length + 1);
  if (lastR >= 2) targetSheet.getRange(2, 11, lastR - 1, 2).clearContent();
  targetSheet.getRange('K1:L1').setValues([['所属区分', '確認が必要']]);
  if (out.length) targetSheet.getRange(2, 11, out.length, 2).setValues(out.map(o => [o.kubun, o.check.join('、')]));

  targetSheet.getRange("I1").setValue(hasMember ? "延べ利用者数（利用者）" : "延べ利用者数");
  targetSheet.getRange("I2").setValue(totalUserCount);
  targetSheet.getRange("J1").setValue(hasMember ? "延べ利用時間（利用者）" : "延べ利用時間");
  targetSheet.getRange("J2").setValue(Math.round(totalWorkTime * 10) / 10);

  formatMonthlySheet(targetSheet);
}


/***************************************************************
 * Google Meet 会議作成（メール＆LINE通知）
 ***************************************************************/
function onFormSubmit(e) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('会議管理');
  const lastRow = sheet.getLastRow();
  const rowData = sheet.getRange(lastRow, 1, 1, 6).getValues()[0];

  const dateValue = rowData[0];
  const timeValue = rowData[1];
  const meetingTitle = rowData[2];
  const meetingMinutes = Number(rowData[3]) || 60;
  const emails = String(rowData[4] || '');
  const meetUrl = rowData[5];

  if (meetUrl) return;

  const date = Utilities.formatDate(new Date(dateValue), 'Asia/Tokyo', 'yyyy-MM-dd');
  const startTime = Utilities.formatDate(new Date(timeValue), 'Asia/Tokyo', 'HH:mm');

  const eventStart = new Date(`${date}T${startTime}:00+09:00`);
  const eventEnd = new Date(eventStart.getTime() + meetingMinutes * 60 * 1000);

  const event = {
    summary: meetingTitle,
    start: { dateTime: eventStart.toISOString() },
    end: { dateTime: eventEnd.toISOString() },
    attendees: emails.split(',').map(email => ({ email: email.trim() })),
    conferenceData: {
      createRequest: {
        requestId: Utilities.getUuid(),
        conferenceSolutionKey: { type: 'hangoutsMeet' }
      }
    }
  };

  const calendarId = CalendarApp.getDefaultCalendar().getId();
  const createdEvent = Calendar.Events.insert(event, calendarId, {
    conferenceDataVersion: 1,
    sendUpdates: 'all'
  });

  const meetLink = createdEvent.conferenceData.entryPoints[0].uri;
  sheet.getRange(lastRow, 6).setValue(meetLink);

  const mailBody = `
Google Meet 会議を作成しました。

【会議名】 ${meetingTitle}
【日付】 ${date}
【開始時間】 ${startTime}
【会議時間】 ${meetingMinutes} 分
【参加URL】 ${meetLink}

※このメールは自動送信です。
`;

  emails.split(',').map(e => e.trim()).filter(Boolean).forEach(email => {
    GmailApp.sendEmail(email, `【会議案内】${meetingTitle}`, mailBody);
  });

  sendLineMessageToGroup(`Google Meet 会議を作成しました。\n参加者へメールを送信しています。\nGmailを確認してください。\n${mailBody}`);
}


/***************************************************************
 * Google Meet 会議キャンセル処理（G列に「キャンセル」で実行）
 ***************************************************************/
function checkMeetingCancellation() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('会議管理');
  const data = sheet.getDataRange().getValues();

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const date = row[0];
    const startTime = row[1];
    const meetingTitle = row[2];
    const meetUrl = row[5];
    const cancelFlag = row[6];

    if (meetUrl && cancelFlag === 'キャンセル') {
      const startDate = new Date(date);
      const endDate = new Date(startDate);
      endDate.setDate(startDate.getDate() + 1);

      const events = CalendarApp.getDefaultCalendar().getEvents(startDate, endDate);
      const matchedEvent = events.find(event => event.getTitle().indexOf(meetingTitle) !== -1);

      if (matchedEvent) {
        const guestEmails = matchedEvent.getGuestList().map(guest => guest.getEmail());
        matchedEvent.deleteEvent();
        Logger.log(`イベント削除：${meetingTitle}`);

        const mailBody = `
Google Meet 会議がキャンセルされました。

【会議名】${meetingTitle}
【日付】${Utilities.formatDate(new Date(date), 'Asia/Tokyo', 'yyyy/MM/dd')}
【開始時間】${startTime}
【URL】キャンセル済み

ご確認ください。
`;

        guestEmails.forEach(email => {
          GmailApp.sendEmail(email, `【会議キャンセル連絡】${meetingTitle}`, mailBody);
        });

        sendLineMessageToGroup(`Google Meet 会議がキャンセルされました。\n\n${mailBody}`);
      }

      sheet.getRange(i + 1, 6).setValue('キャンセル済');
      sheet.getRange(i + 1, 7).setValue('');
    }
  }
}


/***************************************************************
 * ★ GitHub Pages アプリ用 API
 *   ・1行目の見出しから入力欄を自動生成 → 全帳票に対応
 *   ・送信 → 最終行に追記 → 既存の転記関数 → PDF保存 → LINE通知
 *   ・前の行に数式がある列は数式を自動コピー（保存用名前など）
 ***************************************************************/
const APP_FORMS_ = [
  // 日々の記録
  { group: '日々の記録', sheet: '支援経過記録', fn: ['transferAndSaveShienKeikaKirokuHyou'] },
  { group: '日々の記録', sheet: '相談記録表', fn: ['transferAndSaveSoudanKiroku'] },
  { group: '日々の記録', sheet: 'ヒヤリハット報告書', fn: ['transferAndSaveHiyariHattoReport'] },
  { group: '日々の記録', sheet: '感染症報告', fn: ['transferAndSaveKansenHoukoku'] },
  { group: '日々の記録', sheet: '欠席時対応(加算)記録表', fn: ['processAbsenceSupportRecord'] },
  { group: '日々の記録', sheet: '施設外実績記録表', fn: ['transferAndSaveSisetugaizishuKiroku', 'transferToTimeSheetFromRecord'] },
  { group: '日々の記録', sheet: '研修受講報告書', fn: ['updatetransferAndSaveKenshuHoukoku'] },
  { group: '日々の記録', sheet: '事故報告書', fn: [] },
  { group: '日々の記録', sheet: '家族連絡記録', fn: [] },
  { group: '日々の記録', sheet: '検温管理', fn: ['appKenonJudge_'] },
  { group: '日々の記録', sheet: '待機期間管理', fn: [] },
  { group: '日々の記録', sheet: 'アルコールチェッカー記録', fn: [] },
  { group: '日々の記録', sheet: '自動車運転日誌', fn: [] },
  { group: '日々の記録', sheet: '虐待チェックシート', fn: [] },
  // 支援計画・会議
  { group: '支援計画・会議', sheet: '個別支援計画書', fn: ['transferAndSavePlanData'] },
  { group: '支援計画・会議', sheet: '個別支援計画の作成に係るアセスメント表', fn: ['transferAndSaveAssessmentData'] },
  { group: '支援計画・会議', sheet: '支援計画作成面談表', fn: ['transferAndSaveSupportPlanInterview'] },
  { group: '支援計画・会議', sheet: '個別支援計画モニタリング面談記録', fn: ['processSupportMeetingMonitoringRecord'] },
  { group: '支援計画・会議', sheet: '個別支援会議録', fn: ['transferAndSaveMeetingRecord'] },
  { group: '支援計画・会議', sheet: 'モニタリング会議録', fn: ['transferAndSaveMonitaringKiroku'] },
  { group: '支援計画・会議', sheet: '会議録', fn: ['transferAndSaveMeetingNotes'] },
  { group: '支援計画・会議', sheet: '他機関連携記録', fn: ['transferAndSaveCollaborationRecord'] },
  { group: '支援計画・会議', sheet: '個人の強みと課題表', fn: ['transferAndSaveToPDF'] },
  { group: '支援計画・会議', sheet: 'サービス担当者会議録', fn: [] },
  // アセスメント・採用
  { group: 'アセスメント・採用', sheet: '就労アセスメント', fn: ['transferAssessmentToTemplate'] },
  { group: 'アセスメント・採用', sheet: 'アセスメントシート暫定時', fn: ['setAssessmentTemplate'] },
  { group: 'アセスメント・採用', sheet: '利用者スキルシート', fn: ['transferSkillSheetData'] },
  { group: 'アセスメント・採用', sheet: '面接シート', fn: ['transferInterviewData'] },
  // 届出・報告
  { group: '届出・報告', sheet: '賃金工賃実績報告調査表', fn: ['processWagePerformanceReport'] },
  { group: '届出・報告', sheet: '基－３基本報酬算定区分', fn: ['transferAndSaveBasicCompensationRecord'] },
  { group: '届出・報告', sheet: '付表１７  介護給付費等算定に係る体制等に関する届出書', fn: ['transferAndSaveFuhyou17Part1'] },
  { group: '届出・報告', sheet: '【加－41】送迎加算に関する届出書', fn: ['transferAndSaveTransportationAddOn'] },
  { group: '届出・報告', sheet: '加－44－２ 就労移行支援体制加算に関する届出書', fn: ['transferAndSaveShuroIkoshienTaiseiKasan'] },
  { group: '届出・報告', sheet: '【加－２】福祉専門職員配置等加算に関する届出書', fn: ['transferAndSaveFukushiSenmonAdjusted'] },
  { group: '届出・報告', sheet: '共－１介護給付費等の算定に係る体制等状況一覧表', fn: ['transferMappingItems_C_F'] },
  { group: '届出・報告', sheet: '共－２従業者の勤務の体制及び勤務形態一覧表', fn: [] },
  { group: '届出・報告', sheet: 'スコア表試算', fn: ['appRunScore_'] }
];

function appApi_(e) {
  const p = e.parameter || {};
  let res;
  try {
    // 受付端末（タブレット・PC）：端末キーで、出退勤だけを受け付ける
    if (/^kiosk(List|Punch)$/.test(String(p.app))) {
      res = appKioskApi_(p); res.ok = true;
      return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
    }
    const me = appAuth_(p);
    const admin = () => { if (me.role !== 'admin') throw new Error('この操作は管理者だけが使えます'); };
    const line = () => { if (!me.userId) throw new Error('この機能はLINEから開いたときに使えます'); };
    const body = k => (typeof p[k] === 'string' && /^[\[{]/.test(p[k])) ? JSON.parse(p[k]) : p[k];
    // 利用者（member）が使える操作は、出退勤・情報・行事の回答だけ
    const MEMBER_OK = ['ping', 'me', 'attendMe', 'attendPunch', 'book', 'views', 'view', 'events', 'eventAnswer', 'manualConf', 'manualLog', 'train'];
    if (me.role === 'member' && MEMBER_OK.indexOf(p.app) < 0) throw new Error('この機能はスタッフだけが使えます');
    if (me.role === 'member' && p.app === 'view' && (APP_VIEWS_.find(x => x.id === p.id) || {}).group === '業務') throw new Error('この機能はスタッフだけが使えます');
    switch (p.app) {
      case 'ping':   res = { message: '接続OK' }; break;
      case 'me':     res = { name: me.name, role: me.role, kubun: me.kubun || '', userId: me.userId || '', via: me.via }; break;
      // ===== 出退勤 =====
      case 'attendMe':      line(); res = appAttendMe_(me); break;
      case 'attendPunch':   line(); res = appAttendPunch_(me, body('punch') || {}); break;
      case 'attendDay':     admin(); res = appAttendDay_(p.date || ''); break;
      case 'jissekiScan':   admin(); res = appJissekiScan_(body('file') || {}, p.name || '', p.month || ''); break;
      case 'jissekiCheck':  admin(); res = appJissekiCheck_(p.name || '', p.month || '', body('rows') || [], body('meta') || {}); if (p.jb) appJissekiJobPatch_(p.jb, Number(p.ix), res); break;
      case 'jissekiQueueAdd': admin(); res = appJissekiQueueAdd_(p.jb || '', p.name || '', p.month || '', body('files') || [], Number(p.total) || 0); break;
      case 'jissekiJobs':   admin(); res = appJissekiJobs_(); break;
      case 'jissekiJob':    admin(); res = appJissekiJob_(p.jb || ''); break;
      case 'jissekiJobRetry': admin(); res = appJissekiJobRetry_(p.jb || ''); break;
      case 'jissekiJobDel': admin(); res = appJissekiJobDel_(p.jb || ''); break;
      case 'jissekiQueueNow': admin(); res = appJissekiQueueRun(true); break;
      case 'jissekiNames':  admin(); res = appJissekiNames_(); break;
      case 'voiceDraft':    res = appVoiceDraft_(p.sheet || '', body('file') || {}, me); break;
      case 'quarantine':    res = appQuarantine_(); break;
      case 'clientError':   res = appClientError_(p, me); break;
      case 'quarantineDel': if (me.role === 'member') throw new Error('スタッフだけが使えます'); res = appQuarantineDel_(Number(p.row), p.name || '', p.start || '', me); break;
      case 'books':         admin(); res = appBookList_(); break;
      case 'book':          res = appBook_(p.name || '', me); break;
      case 'bookEdit':      admin(); res = appBookEdit_(p.name || '', p.row, body('data') || {}); break;
      case 'tenken':        admin(); res = appTenkenItems_(); break;
      case 'tenkenSave':    admin(); res = appTenkenSave_(body('data') || {}, String(p.pdf) === '1', me); break;
      case 'jigaiInfo':     admin(); res = appJigaiInfo_(); break;
      case 'jigaiBuild':    admin(); res = p.kind === 'sheet' ? appJigaiSheetBuild_(p.ym || '', String(p.pdf) === '1') : appJigaiBuild_(p.ym || '', String(p.pdf) === '1'); break;
      case 'jigaiPreview':  admin(); res = appJigaiPreview_(p.ym || '', p.kind || ''); break;
      case 'jigaiSheet':    admin(); res = appJigaiSheetData_(p.ym || ''); break;
      case 'bookRollover':  admin(); res = appBookRolloverAll_(p.ym || ''); break;
      case 'bookAuto':      admin(); appSetupBookTrigger(); res = { message: '毎月1日に自動で切り替えるようにしました' }; break;
      case 'overtime':      admin(); res = appOvertime_(p.ym || ''); break;
      case 'overtimeConf':  admin(); res = otConfSave_(body('conf') || {}); break;
      case 'bookPdf':       admin(); res = appBookPdfMake_(p.name || ''); break;
      case 'attendQr':      admin(); res = appAttendQr_(String(p.reset) === '1'); break;
      case 'attendSetOffice': admin(); res = appAttendSetOffice_(Number(p.lat), Number(p.lng), Number(p.radius) || 0); break;
      // ===== 連絡・安全 =====
      case 'safety':        admin(); res = appSafetyStatus_(); break;
      case 'safetySend':    admin(); sendSafetyCheckToAll(); res = Object.assign(appSafetyStatus_(), { message: '安否確認を全員に送りました' }); break;
      case 'safetyResend':  admin(); res = appSafetyResend_(); break;
      case 'safetyNotify':  admin(); notifyAdminsOfInjuries(); res = { message: '「怪我あり」の方を管理者に通知しました' }; break;
      case 'train':         res = appTrain_(String(p.fresh) === '1'); break;
      case 'kiroku':        res = kirokuApiStatus_(); break;
      case 'kirokuReport':  admin(); res = kirokuApiReport_(p.start, p.end); break;
      case 'kirokuOptions': res = kirokuApiOptions_(); break;
      case 'kirokuAdd':     if (me.role === 'member') throw new Error('スタッフだけが使えます'); res = kirokuApiAdd_(body('data') || {}, body('files') || [], me); break;
      case 'jusetsuInfo':   admin(); res = appJusetsuInfo_(); break;
      case 'jusetsuSetup':  admin(); res = appJusetsuSetup_(body('file') || {}); break;
      case 'jusetsuMake':   admin(); res = appJusetsuMake_(body('data') || {}, body('sign') || null, me); break;
      case 'ukeoiYear':     res = appUkeoiYear_(p.fy || ''); break;
      case 'ukeoiInv':      admin(); res = appUkeoiInv_(p.ym || '', p.src || ''); break;
      case 'ukeoiInvConf':  admin(); res = appUkeoiInvConfSave_(body('conf') || {}, p.src || ''); break;
      case 'ukeoiInvMake':  admin(); res = appUkeoiInvMake_(body('data') || {}, String(p.final) === '1', me); break;
      case 'ukeoiInvSet':   admin(); res = appUkeoiInvSet_(String(p.no || ''), String(p.st || ''), String(p.paid || '')); break;
      case 'sougei':        res = appSougei_(); break;
      case 'sougeiSave':    admin(); res = appSougeiSave_(body('data') || {}); break;
      case 'sougeiDel':     admin(); res = appSougeiDel_(p.id || ''); break;
      case 'sougeiAuto':    admin(); res = appSetupSougeiTrigger(String(p.off) === '1'); break;
      case 'kioskSetup':    admin(); res = appKioskSetup_(String(p.reset) === '1'); break;
      case 'inbox':         res = appInbox_(); try { res.notes = noteHome_(me, p.as); } catch (e) {} break;   // 申し送りを使えない人には、数を返さない
      case 'notes':         res = appNotes_(me, p); break;
      case 'noteAdd':       res = appNoteAdd_(me, p, body('data') || {}, body('files') || []); break;
      case 'noteRead':      res = appNoteRead_(me, p); break;
      case 'noteTodo':      res = appNoteTodo_(me, p); break;
      case 'noteDel':       res = appNoteDel_(me, p); break;
      case 'noteImg':       res = appNoteImg_(me, p); break;
      case 'infection':     res = appInfection_(String(p.fresh) === '1'); break;
      case 'roster':        admin(); res = appRoster_(); break;
      case 'rosterRow':     admin(); res = appRosterRow_(p.rk || p.key, p.name); break;
      case 'rosterSave':    admin(); res = appRosterSave_(body('rk') || body('key'), body('name'), body('values') || {}, String(body('add')) === '1'); break;
      case 'rosterAdd':     admin(); res = appRosterAdd_(body('data') || {}); break;
      case 'eisei':         res = appEiseiDay_(p.place || '', p.date || ''); break;
      case 'eiseiSave':     res = appEiseiSave_(body('place'), body('date'), body('rows') || [], me); break;
      case 'eiseiMonth':    res = appEiseiMonth_(p.place || '', p.ym || ''); break;
      case 'shogu':         admin(); res = appShogu_(p.nendo || ''); break;
      case 'shoguSave':     admin(); res = appShoguSave_(body('nendo'), body('data') || {}, me); break;
      case 'shoguTpl':      admin(); res = appShoguTpl_(); break;
      case 'health':        admin(); res = appHealth_(); break;
      case 'healthRun':     admin(); appHealthCheck(); res = { message: '点検しました（問題があれば管理者のLINEへ送りました）' }; break;
      case 'backupNow':     admin(); res = appBackupMonthly(); break;
      case 'gimu':          admin(); res = appGimu_(); break;
      case 'gimuSave':      admin(); res = appGimuSave_(body('item'), body('date'), body('note'), me); break;
      case 'gimuDel':       admin(); res = appGimuDel_(body('row')); break;
      case 'gimuConf':      admin(); res = appGimuConfSave_(body('conf') || {}); break;
      case 'kasanConf':     admin(); res = appKasanConf_(); break;
      case 'kasanConfSave': admin(); res = appKasanConfSave_(body('conf') || {}); break;
      case 'xlsxTpl':       admin(); res = appXlsxTpl_(p.tk); break;
      case 'xlsxTplSave':   admin(); res = appXlsxTplSave_(body('tk'), body('name'), body('b64')); break;
      case 'xlsxFileSave':  admin(); res = appXlsxFileSave_(body('folder'), body('name'), body('b64')); break;
      case 'kasanSougei':   admin(); res = appKasanSougei_(p.ym || '', p.office || ''); break;
      case 'kasanKinmu':    admin(); res = appKasanKinmu_(p.ym || '', p.office || ''); break;
      case 'kasanStaffScan': admin(); res = appKasanStaffScan_(body('file') || {}, p.month || ''); break;
      case 'jissekiStoreClear': admin(); res = appJissekiStoreClear_(body('month')); break;
      case 'jissekiImport': admin(); res = appJissekiImport_(body('month'), body('dry') === true || body('dry') === '1'); break;
      case 'kasanDoc':      admin(); res = appKasanDoc_(p.dk); break;
      case 'kasanDocSave':  admin(); res = appKasanDocSave_(body('dk'), body('doc')); break;
      case 'shoguTplSave':  admin(); res = appShoguTplSave_(body('name'), body('b64')); break;
      case 'shoguFileSave': admin(); res = appShoguFileSave_(body('nendo'), body('name'), body('b64')); break;
      case 'manualConf':    res = { contacts: appManualContacts_() }; break;
      case 'manualLog':     res = appManualLog_(me, p); break;
      case 'manualLogs':    admin(); res = appManualLogs_(); break;
      case 'safetyReport':  line(); appSafetyReport_(me, p.status); res = { message: '「' + p.status + '」で報告しました' }; break;
      case 'events':        res = appEvents_(me); break;
      case 'eventCreate':   admin(); res = appEventCreate_(body('event') || {}); break;
      case 'eventSend':     admin(); sendAttendanceRequest(p.eventId); res = { message: '出欠確認をLINEで送りました' }; break;
      case 'eventAnswer':   line(); res = appEventAnswer_(me, p.eventId, p.status); break;
      case 'staffList':     admin(); res = appStaffList_(); break;
      case 'broadcast':     admin(); res = appBroadcast_(body('msg') || {}); break;
      case 'attendanceNow': admin(); res = appAttendanceNow_(); break;
      case 'meetings':      admin(); res = appMeetings_(); break;
      case 'meetingCreate': admin(); res = appMeetingCreate_(body('meeting') || {}); break;
      case 'meetingCancel': admin(); res = appMeetingCancel_(Number(p.row)); break;
      // ===== 管理 =====
      case 'deadlines':     res = Object.assign(appDeadlines_(), { calUrl: 'https://calendar.google.com/calendar/embed?src=' + encodeURIComponent(CALENDAR_ID) + '&ctz=Asia%2FTokyo' }); break;
      case 'deadlineSync':  admin(); checkUserDeadlines(); addYellowUsersToCalendarNoDup(); res = Object.assign(appDeadlines_(), { message: '期限の色分けとカレンダー登録を更新しました' }); break;
      case 'stock':         res = appStock_(); break;
      case 'bosaiCheck':    res = appBosaiCheck_(); break;
      case 'bosaiCheckSet': if (me.role === 'member') throw new Error('スタッフだけが使えます'); res = appBosaiCheckSet_(String(p.bk || ''), p.ok === 'true' || p.ok === true, me); break;
      case 'bosaiCheckDone': if (me.role === 'member') throw new Error('スタッフだけが使えます'); res = appBosaiCheckDone_(String(p.note || ''), me); break;
      case 'stockMove':     res = appStockMove_(p.name, p.dir, Number(p.qty), me); break;
      case 'monthly':       admin(); res = appMonthly_(p.month, p.run === '1'); break;
      case 'tasks':         res = appTasks_(); break;
      case 'taskAdd':       res = appTaskAdd_(body('task') || {}); break;
      case 'taskSet':       res = appTaskSet_(Number(p.row), p.status); break;
      // ===== 過去の記録 =====
      case 'records':       if (appIsPrivate_(p.sheet)) admin(); res = appRecords_(p.sheet, p.q || '', Number(p.page) || 0, p.person || ''); break;
      case 'recordPeople':  if (appIsPrivate_(p.sheet)) admin(); res = appRecordPeople_(p.sheet); break;
      case 'post':          res = appPost_(p.kind, body('data') || {}, p.files || {}, me); break;
      case 'record':        if (appIsPrivate_(p.sheet)) admin(); res = appRecord_(p.sheet, Number(p.row)); break;
      case 'lastRecord':    if (appIsPrivate_(p.sheet)) admin(); res = appLastRecord_(p.sheet, p.person || ''); break;
      case 'recordPdf':     if (appIsPrivate_(p.sheet)) admin(); res = appRecordPdf_(p.sheet, Number(p.row), String(p.save) === '1'); break;
      case 'update':        if (appIsPrivate_(p.sheet)) admin(); res = appUpdate_(p.sheet, Number(p.row), body('data') || {}, p.files || {}, String(p.regen) === 'true' || p.regen === true, me); break;
      case 'forms':  res = appCached_('forms', () => appListForms_()); break;
      case 'fields': res = appFieldsCached_(p.sheet); break;
      case 'views':  res = appViewList_(); break;
      case 'view':   if ((APP_VIEWS_.find(x => x.id === p.id) || {}).admin) admin(); res = appViewCached_(p.id); break;
      case 'formPreview': res = appFormPreview_(body('sheet'), body('data') || {}); break;
      case 'formPreviewBatch': res = appFormPreviewBatch_(body('sheet'), body('list') || []); break;
      case 'submit': res = appSubmit_(p.sheet, typeof p.data === 'string' ? JSON.parse(p.data || '{}') : (p.data || {}), p.files || {}); break;
      case 'submitBatch': res = appSubmitBatch_(p.sheet, typeof p.list === 'string' ? JSON.parse(p.list || '[]') : (p.list || [])); break;
      default: throw new Error('不明な操作です: ' + p.app);
    }
    res.ok = true;
  } catch (err) {
    res = { ok: false, error: String((err && err.message) || err) };
    try { appHbApiError_(p.app, res.error); } catch (e2) {}
  }
  return ContentService.createTextOutput(JSON.stringify(res))
    .setMimeType(ContentService.MimeType.JSON);
}

function appCheckKey_(key) {
  const k = prop_('APP_KEY');
  if (!k) throw new Error('スクリプトプロパティ APP_KEY が未設定です');
  if (key !== k) throw new Error('アプリキーが違います（設定画面で確認してください）');
}

function appSheet_(name) {
  const form = APP_FORMS_.find(f => f.sheet === name);
  if (!form) throw new Error('対象外の帳票です: ' + name);
  const sh = getSS_().getSheetByName(name);
  if (!sh) throw new Error('シートが見つかりません: ' + name);
  return { form, sh };
}

/** 過去の記録を「管理者だけ」が見られる帳票（入力は全員できる）
 *  スクリプトプロパティ PRIVATE_FORMS（カンマ区切り）で上書きできる */
function appPrivateForms_() {
  const p = prop_('PRIVATE_FORMS');
  return p ? p.split(',').map(x => x.trim()).filter(Boolean) : ['虐待チェックシート', '面接シート'];
}
const appIsPrivate_ = name => appPrivateForms_().indexOf(name) >= 0;

function appListForms_() {
  const ss = getSS_();
  return {
    forms: APP_FORMS_
      .filter(f => ss.getSheetByName(f.sheet))
      .map(f => ({ group: f.group, sheet: f.sheet, private: appIsPrivate_(f.sheet) }))
  };
}

function appGetFields_(name) {
  const { sh } = appSheet_(name);
  const lastCol = sh.getLastColumn();
  const lastRow = sh.getLastRow();
  const headers = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  const n = Math.min(50, Math.max(0, lastRow - 1));
  const vals = n > 0 ? sh.getRange(lastRow - n + 1, 1, n, lastCol).getValues() : [];
  const formulas = lastRow >= 2 ? sh.getRange(lastRow, 1, 1, lastCol).getFormulas()[0] : [];

  const settings = appLoadOptions_(name);
  const validations = lastRow >= 2 ? sh.getRange(lastRow, 1, 1, lastCol).getDataValidations()[0] : [];

  const fields = headers.map((h, i) => {
    const label = String(h || '').trim();
    const col = vals.map(r => r[i]).filter(v => v !== '' && v != null);
    const auto = !!formulas[i];
    let hidden = !label || /row\s*id/i.test(label) || auto;
    let type = appGuessType_(label, col);
    let options = [];
    let strict = false;   // true＝選択肢から選ぶだけ（自由入力なし）
    let multi = false;    // true＝複数選択（カンマ区切りで保存）
    let required = false;

    // ① 過去の入力からの候補（入力の手助け。自由入力も可）
    if (type === 'text' && col.length >= 3) {
      const uniq = [...new Set(col.map(v => String(v).trim()).filter(s => s && s.length <= 30))];
      if (uniq.length > 0 && uniq.length <= 15 && uniq.length < col.length) options = uniq;
    }

    // ② シートのプルダウン（データの入力規則）があれば、それを選択肢にする
    const dv = validations[i];
    if (dv) {
      const list = appValidationList_(dv);
      if (list.length) { options = list; strict = true; if (type === 'textarea') type = 'text'; }
    }

    // ③「アプリ設定」シートの指定が最優先
    const s = settings[name + '|' + label];
    if (s) {
      if (s.type) type = s.type;
      if (s.options.length) { options = s.options; strict = true; }
      if (s.multi) { multi = true; strict = true; }
      if (s.hidden) hidden = true;
      if (s.required) required = true;
      if (type === 'select') { type = 'text'; strict = true; }
    }

    // 感染症報告の「病名」は、よくある病名をボタンで入れられ、自由にも書ける
    if (name === '感染症報告' && label === '病名' && !(s && s.options.length)) { type = 'text'; options = APP_BYOUMEI_; strict = false; }
    // 一覧から選ぶが、一覧にない名前も入力できる欄
    const allowNew = APP_ALLOW_NEW_.indexOf(name + '|' + label) >= 0;
    return { index: i, label: label || ('列' + (i + 1)), type, options, strict, multi, required, hidden, auto, allowNew };
  });
  return { sheet: name, fields };
}

/***************************************************************
 * アプリ設定シート（選択肢・入力の種類・必須など）
 *  列：シート名 | 項目名 | 種類 | 選択肢 | 複数選択 | 非表示 | 必須
 *  種類：自動 / 選択 / 日付 / 時刻 / 数値 / 長文 / 文字
 *  選択肢：カンマ区切り（例：出勤,欠勤,遅刻,早退）
 *          または別シートの列を参照（例：=利用者管理!A　/　=スタッフ一覧!スタッフ名）
 ***************************************************************/
const APP_OPT_SHEET = 'アプリ設定';
const APP_TYPE_MAP_ = { '自動': '', '選択': 'select', '日付': 'date', '日時': 'datetime', '時刻': 'time', '数値': 'number', '長文': 'textarea', '文字': 'text', '写真': 'image', 'はい/いいえ': 'check' };
const APP_TYPE_LABEL_ = { select: '選択', date: '日付', datetime: '日時', time: '時刻', number: '数値', textarea: '長文', text: '文字', image: '写真', check: 'はい/いいえ' };

function appLoadOptions_(onlySheet) {
  const sh = getSS_().getSheetByName(APP_OPT_SHEET);
  const map = {};
  if (!sh || sh.getLastRow() < 2) return map;
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 7).getValues();
  const refCache = {};
  rows.forEach(r => {
    const sheet = String(r[0] || '').trim();
    const label = String(r[1] || '').trim();
    if (!sheet || !label) return;
    if (onlySheet && sheet !== onlySheet) return; // 開いた帳票の分だけリストを読む
    const type = APP_TYPE_MAP_[String(r[2] || '').trim()] || '';
    const optText = String(r[3] || '').trim();
    let options = [];
    if (optText.charAt(0) === '@' || optText.charAt(0) === '=') {
      if (!(optText in refCache)) refCache[optText] = appResolveRef_(optText);
      options = refCache[optText];
    } else if (optText) {
      options = optText.split(/[,、，]/).map(s => s.trim()).filter(Boolean);
    }
    map[sheet + '|' + label] = {
      type, options,
      multi: r[4] === true || String(r[4]).toUpperCase() === 'TRUE',
      hidden: r[5] === true || String(r[5]).toUpperCase() === 'TRUE',
      required: r[6] === true || String(r[6]).toUpperCase() === 'TRUE'
    };
  });
  return map;
}

/** @シート名（A列）／ @シート名!B ／ @シート名!見出し名 → その列の値（重複なし、2行目以降） */
function appResolveRef_(ref) {
  const body = ref.slice(1).trim();
  const m = body.match(/^(.+)!([^!]+)$/);
  const sheetName = (m ? m[1] : body).replace(/^'|'$/g, '').trim();
  const sh = getSS_().getSheetByName(sheetName);
  if (!sh || sh.getLastRow() < 2) return [];
  const key = m ? m[2].trim() : 'A';
  let colNo;
  if (/^[A-Z]{1,3}$/.test(key)) {
    colNo = key.split('').reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0);
  } else {
    const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    colNo = headers.findIndex(h => String(h).trim() === key) + 1;
  }
  if (colNo < 1) return [];
  const vals = sh.getRange(2, colNo, sh.getLastRow() - 1, 1).getDisplayValues().flat();
  return [...new Set(vals.map(v => String(v).trim()).filter(Boolean))];
}

/** シートのプルダウン（入力規則）から選択肢を取り出す */
function appValidationList_(dv) {
  try {
    const t = dv.getCriteriaType();
    const args = dv.getCriteriaValues();
    if (t === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) {
      return (args[0] || []).map(v => String(v).trim()).filter(Boolean);
    }
    if (t === SpreadsheetApp.DataValidationCriteria.VALUE_IN_RANGE && args[0]) {
      return [...new Set(args[0].getDisplayValues().flat().map(v => String(v).trim()).filter(Boolean))];
    }
  } catch (e) {}
  return [];
}

/** メニュー「アプリ設定」から実行：全帳票の項目を一覧に追加（既存の行は変更しない） */
function appSetupOptionsSheet() {
  const ss = getSS_();
  let sh = ss.getSheetByName(APP_OPT_SHEET);
  if (!sh) {
    sh = ss.insertSheet(APP_OPT_SHEET);
    sh.getRange(1, 1, 1, 7).setValues([['シート名', '項目名', '種類', '選択肢', '複数選択', '非表示', '必須']])
      .setFontWeight('bold').setBackground('#d9ead3');
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 220); sh.setColumnWidth(2, 200); sh.setColumnWidth(3, 70); sh.setColumnWidth(4, 360);
  }
  // 既存の行：選択肢が空（または前の仮設定）のものだけ、対応表の内容で埋める
  const existing = new Set();
  let filled = 0;
  if (sh.getLastRow() >= 2) {
    const rng = sh.getRange(2, 1, sh.getLastRow() - 1, 7);
    const rows = rng.getValues();
    rows.forEach(r => {
      const key = r[0] + '|' + r[1];
      existing.add(key);
      const p = APP_PRESET_[key];
      const opt = String(r[3] || '').trim();
      const fix = APP_PRESET_FIX_[key];
      if (p && fix && opt === fix) { r[2] = p.type; r[3] = p.options; r[4] = !!p.multi; filled++; return; }
      if (p && (!opt || opt === '=利用者管理!A')) {
        r[2] = p.type; r[3] = p.options; r[4] = !!p.multi; r[5] = !!p.hidden || r[5] === true;
        filled++;
      }
    });
    rng.setValues(rows.map(r => r.map(v => (typeof v === 'string' && v.charAt(0) === '=') ? "'" + v : v)));
  }

  const add = [];
  APP_FORMS_.forEach(f => {
    if (!ss.getSheetByName(f.sheet)) return;
    const seen = new Set();
    appGetFields_(f.sheet).fields.forEach(fd => {
      if (fd.auto || /row\s*id/i.test(fd.label) || /^列\d+$/.test(fd.label)) return;
      const key = f.sheet + '|' + fd.label;
      if (existing.has(key) || seen.has(key)) return; // 同じ見出しが複数ある項目は1行で設定
      seen.add(key);
      const g = appGuessDefault_(fd, f.sheet);
      if (String(g.options || '').charAt(0) === '@') filled++;
      add.push([f.sheet, fd.label, g.type, g.options, !!g.multi, !!g.hidden, false]);
    });
  });

  if (add.length) {
    const start = sh.getLastRow() + 1;
    sh.getRange(start, 1, add.length, 7).setValues(add);
  }
  const n = sh.getLastRow() - 1;
  if (n > 0) {
    sh.getRange(2, 3, n, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(Object.keys(APP_TYPE_MAP_), true).build());
    sh.getRange(2, 5, n, 3).insertCheckboxes();
  }
  appClearCache_();
  ss.setActiveSheet(sh);
  try {
    SpreadsheetApp.getUi().alert('アプリ設定シートに ' + add.length + ' 項目を追加し、' + filled + ' 項目にリストを設定しました。\n' +
      '選択肢は「出勤,欠勤」のようにカンマ区切り、またはリストシートを「@利用者名リスト」と書いて指定できます。');
  } catch (e) {}
}

/***************************************************************
 * 既存のリストシート（Glide用）との対応表
 *  [シート名, 項目名, 種類, 選択肢, 複数選択, 非表示]
 ***************************************************************/
const L_ = n => '@' + n;
// 以前の初期値から変更したもの（アプリ設定シートがこの値のままなら新しい値に置き換え）
const APP_PRESET_FIX_ = { '会議録|出席者': '@職員リスト' };
const APP_PRESET_ = (() => {
  const P = [];
  const add = (sheet, rows) => rows.forEach(r => P.push([sheet].concat(r)));
  const yesno = 'あり,なし';

  add('支援経過記録', [
    ['名前', '選択', L_('利用者名リスト')],
    ['出勤状況', '選択', L_('支援記録出勤状況リスト')],
    ['休憩', '数値', ''],
    ['勤務時間', '選択', L_('支援記録勤務時間リスト')],
    ['遅刻・早退', '選択', L_('支援記録遅刻早退リスト')],
    ['訪問', '選択', L_('支援記録訪問リスト')],
    ['作業内容', '選択', L_('支援記録作業内容'), true],
    ['施設外・請負作業', '選択', L_('有無しリスト')],
    ['施設外・請負作業担当', '選択', L_('職員リスト')],
    ['施設外・請負業務の内容 [銀の華]', '選択', L_('銀の華作業リスト'), true],
    ['施設外・請負業務の内容 [唐泊漁協]', '選択', L_('唐泊漁協作業リスト'), true],
    ['送迎の有無', '選択', L_('支援記録送迎の有無')],
    ['区間', '選択', L_('送迎区間リスト')],
    ['送迎担当', '選択', L_('職員リスト')],
    ['面談  相談記録表', '選択', '有り,無し']
  ]);
  add('相談記録表', [['対象者', '選択', L_('利用者名リスト')], ['担当者', '選択', L_('職員リスト')]]);
  add('ヒヤリハット報告書', [
    ['対象者', '選択', L_('対象者リスト')], ['発生場所', '選択', L_('発生場所リスト')],
    ['発生タイミング', '選択', L_('発生タイミングリスト')]
  ]);
  add('感染症報告', [['事業所名', '選択', L_('事業所名リスト')], ['職員・利用者等の別', '選択', L_('感染症職員・利用者リスト')]]);
  add('欠席時対応(加算)記録表', [
    ['曜日', '選択', L_('曜日のリスト')], ['対応方法', '選択', L_('対応リスト')],
    ['連絡者', '選択', L_('連絡者リスト')], ['対応者', '選択', L_('職員リスト')],
    ['欠席理由', '選択', L_('欠席理由リスト')], ['体温', '選択', L_('体温リスト')],
    ['体調不良内容', '選択', L_('体調不良リスト'), true], ['相談援助', '選択', L_('相談援助リスト'), true],
    ['その他(病院等)', '選択', L_('その他の理由')], ['利用者名', '選択', L_('利用者名リスト')],
    ['感染症種類', '選択', L_('感染症リスト'), true]
  ]);
  add('施設外実績記録表', [
    ['施設外就労先企業', '選択', L_('施設外先リスト')], ['作業内容', '選択', L_('施設外作業内容リスト')],
    ['配置職員', '選択', L_('施設外職員リスト')], ['支援員時間', '選択', L_('支援員時間')],
    ['参加利用者', '選択', L_('施設外参加利用者'), true], ['休憩時間', '数値', '']
  ]);
  add('研修受講報告書', [['所属', '選択', L_('所属区分リスト')], ['氏名', '選択', L_('職員リスト')]]);
  add('個別支援計画書', [
    ['利用者名', '選択', L_('利用者名リスト')], ['事業所名', '選択', L_('事業所名リスト')],
    ['サービスの種類', '選択', L_('サービス種類リスト')], ['サービス管理責任者', '選択', L_('職員リスト')],
    ['本人の希望一般就労有無', '選択', '有,無'], ['迎え(有・無)', '選択', '有,無'],
    ['事業所名番号', '選択', L_('事業所名番号')], ['事業所住所', '選択', L_('住所連絡先')],
    ['説明者', '選択', L_('説明者名')]
  ]);
  add('個別支援計画の作成に係るアセスメント表', [
    ['サービス管理責任者名', '選択', L_('職員リスト')], ['利用サービス名', '選択', L_('利用サービス名リスト')],
    ['利用者氏名', '選択', L_('利用者名リスト')], ['性別', '選択', L_('性別リスト')],
    ['居住地分類', '選択', L_('居住地分類リスト')], ['続柄', '選択', L_('続柄リスト')]
  ]);
  add('支援計画作成面談表', [['利用者名', '選択', L_('利用者名リスト')], ['面談担当者', '選択', L_('職員リスト')]]);
  add('個別支援計画モニタリング面談記録', [
    ['事業者名', '選択', L_('事業所名リスト')], ['サービスの種類', '選択', L_('サービス種類リスト')],
    ['モニタリング実施者', '選択', L_('職員リスト')], ['利用者氏名', '選択', L_('利用者名リスト')],
    ['計画作成者', '選択', L_('職員リスト')], ['面談場所', '選択', L_('モニタリング場所リスト')],
    ['心身の状態', '選択', L_('モニタリング状況リスト')], ['他者とのコミュニケーション', '選択', L_('モニタリング状況リスト')],
    ['通所の状態', '選択', L_('モニタリング状況リスト')], ['訓練・作業の状況', '選択', L_('モニタリング状況リスト')],
    ['担当医関連機関の状況', '選択', L_('担当医等状況変更の有無')], ['目標達成度', '選択', L_('利用者事業所評価リスト②')],
    ['利用者評価', '選択', L_('利用者事業所評価リスト①')], ['事業所評価', '選択', L_('利用者事業所評価リスト①')]
  ]);
  add('個別支援会議録', [
    ['利用者名', '選択', L_('利用者名リスト')], ['計画作成者', '選択', L_('職員リスト')],
    ['事業者名', '選択', L_('事業所名リスト')], ['サービスの種類', '選択', L_('サービス種類リスト')],
    ['モニタリング担当', '選択', L_('職員リスト')], ['議事録作成者', '選択', L_('職員リスト')],
    ['開催場所', '選択', L_('場所リスト')], ['所属', '選択', L_('個別支援会議所属リスト')],
    ['職種', '選択', L_('個別支援会議職種リスト')], ['氏名', '選択', L_('個別支援会議氏名リスト')]
  ]);
  add('モニタリング会議録', [['場所', '選択', L_('モニタリング場所リスト')], ['出席者', '選択', L_('モニタリング会議出席者リスト'), true]]);
  add('会議録', [['出席者', '文字', ''], ['会議の種類', '選択', L_('会議リスト')]]);
  add('他機関連携記録', [
    ['記録者', '選択', L_('職員リスト')], ['連携先機関名', '選択', L_('機関名リスト')],
    ['連携先担当者', '選択', L_('連携先担当者名リスト')], ['連携方法', '選択', L_('連携方法リスト')],
    ['トップに戻る', '自動', '', false, true]
  ]);
  add('個人の強みと課題表', [['氏名', '選択', L_('利用者名リスト')]]);

  const fam = [];
  for (let k = 1; k <= 5; k++) {
    fam.push(['家族' + k + '_続柄', '選択', L_('続柄リスト')], ['家族' + k + '_性別', '選択', L_('アセス性別リスト')],
             ['家族' + k + '_関係種類', '選択', L_('関係種類リスト')], ['家族' + k + '_同居', '選択', L_('アセス住居区分リスト')],
             ['家族' + k + '_備考', '選択', L_('アセス備考リスト')]);
  }
  add('就労アセスメント', [
    ['作成機関名', '選択', L_('作成機関名リスト')], ['作成者', '選択', L_('職員リスト')],
    ['性別', '選択', L_('アセス性別リスト')], ['障がい区分', '選択', L_('障害区分リスト'), true],
    ['手帳区分', '選択', L_('手帳区分リスト'), true], ['障がい原因', '選択', L_('障害原因リスト')],
    ['発作の有無', '選択', yesno], ['現在の状況一般希望の有無', '選択', yesno],
    ['通勤方法', '選択', L_('アセス通勤方法リスト'), true]
  ].concat(fam));

  const asse = ['1感情の安定性', '2出席・出勤状況', '3ルールの理解・遵守', '4体力', '5指示内容の理解・遵守',
                '6正確性・確実性', '7適応性', '8質問・報告・連絡・相談', '9時間の遵守', '10持続性・集中力'];
  add('アセスメントシート暫定時', [['利用者氏名', '選択', L_('利用者名リスト')], ['評価者', '選択', L_('職員リスト')]]
    .concat(asse.map((l, i) => [l, '選択', L_('アセス暫定リスト' + (i + 1))])));

  add('利用者スキルシート', [
    ['お住まい', '選択', L_('住居地区リスト')], ['住居区分', '選択', L_('住居区分リスト')],
    ['事業所', '選択', L_('事業所選択')], ['希望店舗', '選択', L_('店舗名リスト')],
    ['受給者証の有無', '選択', yesno], ['福祉施設利用経験', '選択', yesno],
    ['就業時間制限', '選択', 'なし,あり'], ['通院詳細', '選択', 'なし,あり'],
    ['通院間隔', '選択', L_('通院間隔')], ['曜日', '選択', L_('曜日リスト')],
    ['通院日時変更', '選択', L_('可能不可能リスト')], ['障害種別', '選択', L_('障害種別'), true],
    ['自立支援医療の有無', '選択', yesno], ['診断名', '選択', L_('診断名リスト'), true],
    ['症状', '選択', L_('症状リスト'), true], ['主治医意見書', '選択', yesno],
    ['ハローワーク提出', '選択', yesno], ['勤務可能日', '選択', L_('曜日リスト'), true],
    ['体験見学きぼう', '選択', 'なし,あり'], ['希望曜日', '選択', L_('曜日リスト'), true],
    ['見学同行者', '選択', L_('見学担当者リスト')], ['見学対応者', '選択', L_('職員リスト')]
  ]);
  add('面接シート', [
    ['性別', '選択', L_('アセス性別リスト')], ['資格', '選択', L_('資格リスト'), true],
    ['サビ管要件', '選択', yesno], ['勤務事業所', '選択', L_('店舗名リスト')],
    ['通勤手段', '選択', L_('通勤手段リスト')], ['勤務可能日', '選択', L_('曜日リスト'), true],
    ['勤務形態', '選択', L_('雇用形態リスト')], ['試用期間の有無', '選択', 'なし,あり'],
    ['給料形態', '選択', L_('給料形態リスト')], ['面接担当', '選択', L_('職員リスト')]
  ].concat(['服装チェック', '髪型チェック', '香水チェック', '清潔感チェック', '目線チェック', '声量チェック', '聞く態度チェック', '動作・癖チェック']
    .map(l => [l, '選択', L_('OK・NGリスト')])));

  add('賃金工賃実績報告調査表', [
    ['事業所名', '選択', L_('事業所名リスト')], ['担当者名', '選択', L_('職員リスト')],
    ['電話番号(連絡先)', '選択', L_('電話番号リスト')], ['メールアドレス', '選択', L_('メールリスト')],
    ['年間支払総額', '数値', ''], ['年間支払対象者数', '数値', '']
  ]);
  add('基－３基本報酬算定区分', [
    ['事業所名', '選択', L_('事業所名リスト')], ['人員配置区分', '選択', L_('人員配置区分リスト')],
    ['定員区分', '選択', L_('店員区分リスト')], ['評価点区分', '選択', L_('評価点リスト')]
  ]);
  add('付表１７  介護給付費等算定に係る体制等に関する届出書', [
    ['届出者所在地', '選択', L_('事業所住所リスト')], ['事業者名', '選択', L_('事業所名リスト')],
    ['事業所番号', '選択', L_('事業所番号リスト')], ['主たる事業所の名称(フリガナ)', '選択', L_('事業所フリガナリスト')],
    ['主たる事業所の名称', '選択', L_('事業所名リスト')], ['郵便番号', '選択', L_('郵便番号リスト')],
    ['主たる事業所の所在地', '選択', L_('事業所住所リスト')], ['移動の区分', '選択', L_('移動区分リスト')],
    ['記入担当者', '選択', L_('職員リスト')], ['連絡先', '選択', L_('電話番号リスト')]
  ]);
  add('【加－41】送迎加算に関する届出書', [
    ['事業所・施設の名称', '選択', L_('事業所名リスト')], ['１　異動区分', '選択', L_('送迎移動区分リスト')],
    ['２　送迎の状況①', '選択', L_('２　送迎の状況①リスト')], ['３　送迎の状況②', '選択', L_('３　送迎の状況②リスト')],
    ['４　送迎の状況③', '選択', L_('４　送迎の状況③リスト')]
  ]);
  add('加－44－２ 就労移行支援体制加算に関する届出書', [
    ['事業所の名称', '選択', L_('事業所名リスト')], ['移動区分', '選択', '1,2,3'],
    ['基本報酬の算定区分', '選択', '1,2,3,4,5,6,7'], ['届出時点の継続状況', '選択', L_('継続状況リスト')],
    ['前年度における就労定着者の数', '数値', '']
  ]);
  add('【加－２】福祉専門職員配置等加算に関する届出書', [
    ['１ 事業所・施設の名称', '選択', L_('事業所名リスト')], ['２ 異動区分', '選択', L_('福祉配置移動区分リスト')],
    ['3　サービスの種類', '選択', L_('サービス種類リスト')], ['4 届出項目', '選択', L_('福祉配置届出リスト')],
    ['5 社会福祉士等の状況', '選択', L_('社会福祉士等の状況リスト')], ['6 常勤職員の状況', '選択', L_('常勤職員の状況リスト')],
    ['7 勤続年数の状況', '選択', L_('勤続年数の状況リスト')], ['有・無', '選択', L_('福祉専門職員配置有・無リスト')],
    ['人数', '数値', '']
  ]);
  const nashiAri = L_('給付体制等状況なしありリスト');
  add('共－１介護給付費等の算定に係る体制等状況一覧表', [
    ['定員規模', '選択', L_('店員区分リスト')], ['多機能型等定員区分', '選択', L_('店員区分リスト')],
    ['人員配置区分', '選択', L_('人員配置区分リスト')], ['地域区分', '選択', L_('地域区分リスト')],
    ['評価点区分', '選択', L_('評価点リスト')], ['身体拘束廃止未実施', '選択', L_('身体拘束廃止未実施リスト')],
    ['福祉専門職員配置等', '選択', L_('福祉専門職員配置リスト')], ['視覚・聴覚等支援体制', '選択', L_('視覚・聴覚等支援体制リスト')],
    ['重度者支援体制', '選択', L_('重度者支援体制リスト')], ['送迎体制', '選択', L_('送迎体制リスト')],
    ['就労継続A型利用者負担減免', '選択', L_('就A型利用者負担減免リスト')],
    ['福祉・介護職員等処遇改善加算（Ⅴ）区分', '選択', L_('福祉・介護職員等処遇改善加算リスト')],
    ['指定管理者制度適用区分', '選択', L_('非該当・該当')], ['地域生活支援拠点等', '選択', L_('非該当・該当')]
  ].concat(['定員超過', '職員欠如', 'サービス管理責任者欠如', '自己評価結果等未公表減算', '虐待防止措置未実施',
            '業務継続計画未策定', '情報公表未報告', '福祉・介護職員等処遇改善加算対象', '高次脳機能障害者支援体制']
    .map(l => [l, '選択', nashiAri])));

  // ===== 残りの記録 =====
  add('事故報告書', [
    ['対象者', '選択', L_('事故対象者リスト')], ['発生日', '日付', ''], ['発生時刻', '時刻', ''],
    ['発生場所', '選択', L_('発生場所リスト')], ['受診の有無', '選択', L_('受診の有無リスト')],
    ['発生状況', '長文', ''], ['処置', '長文', ''], ['本人の様子', '長文', ''], ['事故原因', '長文', ''],
    ['状況写真(任意)', '写真', '']
  ]);
  add('虐待チェックシート', [['虐待分類', '選択', L_('虐待リスト')], ['発見日時', '日時', ''], ['虐待内容詳細', '長文', '']]);
  add('家族連絡記録', [
    ['利用者名', '選択', L_('利用者名リスト')], ['緊急性', '選択', L_('緊急性リスト')],
    ['事項内容', '長文', ''], ['連絡日時', '日時', ''], ['ご家族間柄', '選択', L_('家族間柄リスト')], ['連絡結果', '長文', '']
  ]);
  add('検温管理', [
    ['利用者名', '選択', L_('利用者名リスト')], ['体温', '数値', ''],
    ['高温判定', '自動', '', false, true], ['区分アイコン', '自動', '', false, true], ['タイムスタンプ', '自動', '', false, true]
  ]);
  add('待機期間管理', [['日付', '日付', ''], ['スタッフorメンバー', '選択', 'スタッフ,メンバー'], ['待機開始日', '日付', ''], ['待機終了日', '日付', '']]);
  add('アルコールチェッカー記録', [
    ['確認日時', '日時', ''], ['運転者', '選択', L_('全運転者リスト')], ['車両', '選択', L_('車両種別リスト')],
    ['確認方法', '選択', L_('確認方法リスト')], ['酒気の有無(検知結果)', '選択', '無し,有り'],
    ['画像', '写真', ''], ['指示事項等', '選択', L_('指示事項リスト')]
  ]);
  add('自動車運転日誌', [
    ['日付', '日付', ''], ['車両', '選択', L_('車両リスト')], ['使用月日', '日時', ''],
    ['天候', '選択', L_('天候リスト')], ['給油', '選択', L_('給油あり無し')], ['乗車時', '数値', ''],
    ['運転者', '選択', L_('全運転者リスト')], ['同乗者', '選択', L_('全運転者リスト'), true],
    ['用件', '選択', L_('車両要件リスト')], ['行先', '選択', L_('行先リスト')],
    ['健康状態', '選択', '良,不良'], ['免許証', '選択', '有,無'], ['点検結果', '選択', '良,不良'],
    ['法定速度', '選択', '守,否'], ['シートベルト', '選択', '着,否'], ['担当者', '選択', L_('職員リスト')]
  ]);
  add('サービス担当者会議録', [
    ['開始時間', '時刻', ''], ['終了時間', '時刻', ''], ['場所', '選択', L_('担当者会議場所リスト')],
    ['出席者', '長文', ''], ['検討項目', '長文', ''], ['検討結果', '長文', ''], ['残った課題', '長文', ''],
    ['名前', '選択', L_('利用者名リスト')]
  ]);
  add('共－２従業者の勤務の体制及び勤務形態一覧表', [
    ['サービス種類', '選択', L_('サービス種類リスト')], ['事業所・施設名', '選択', L_('事業所名リスト')],
    ['人員配置区分', '選択', L_('人員配置区分リスト')], ['定員', '数値', ''], ['前年度の平均実利用者数', '数値', ''],
    ['基準上の必要員数', '数値', ''], ['職種', '選択', L_('職種リスト')], ['勤務形態', '選択', L_('勤務形態リスト')],
    ['氏名', '選択', L_('職員リスト')]
  ]);
  add('スコア表試算', [
    ['（Ⅰ）労働時間', '選択', L_('（Ⅰ）労働時間')], ['（Ⅱ）生産活動', '選択', L_('（Ⅱ）生産活動')],
    ['（Ⅲ）多様な働き方', '選択', L_('（Ⅲ）多様な働き方'), true], ['(Ⅳ) 支援力向上', '選択', L_('（Ⅳ）支援力向上'), true],
    ['（Ⅴ）地域連携活動', 'はい/いいえ', ''], ['（Ⅵ）経営改善計画', 'はい/いいえ', ''],
    ['（Ⅶ）利用者の知識・能力向上', 'はい/いいえ', ''], ['スコア点数', '自動', '', false, true]
  ]);

  const map = {};
  P.forEach(r => { map[r[0] + '|' + r[1]] = { type: r[2], options: r[3] || '', multi: !!r[4], hidden: !!r[5] }; });
  return map;
})();

/** 初期値の推定（対応表 → よくある項目 → 過去の入力の順） */
function appGuessDefault_(fd, sheetName) {
  const p = APP_PRESET_[sheetName + '|' + fd.label];
  if (p) return p;
  if (/^(タイムスタンプ|PASS)$/.test(fd.label)) return { type: '自動', options: '', hidden: true };
  const l = fd.label;
  if (/性別/.test(l)) return { type: '選択', options: '男,女' };
  if (/有無|あり|なし/.test(l)) return { type: '選択', options: 'あり,なし' };
  if (fd.options && fd.options.length) return { type: '選択', options: fd.options.join(',') };
  return { type: APP_TYPE_LABEL_[fd.type] || '自動', options: '' };
}

function appGuessType_(h, col) {
  const last = col.length ? col[col.length - 1] : null;
  if (/画像|写真/.test(h)) return 'image';
  if (/日時$|使用月日/.test(h)) return 'datetime';
  if (/時刻|開始時間|終了時間|出勤時間|退勤時間|^時間$/.test(h)) return 'time';
  if (last instanceof Date) return last.getFullYear() < 1900 ? 'time' : 'date';
  if (typeof last === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(last)) return 'date'; // Glide のUTC文字列
  if (/曜日|日数/.test(h)) return 'text';
  if (/日付|年月日|日$/.test(h)) return 'date';
  if (/内容|記録|所感|備考|詳細|様子|経過|対応|意見|理由|課題|目標|方針|ニーズ|特記|動機|感想/.test(h)) return 'textarea';
  if (typeof last === 'number') return 'number';
  return 'text';
}

function appSubmit_(name, data, files) {
  const { form, sh } = appSheet_(name);
  // createAndSavePDF が ScriptLock を使うので、こちらは DocumentLock で排他
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const info = appFieldsCached_(name).fields;
    const lastCol = sh.getLastColumn();
    const lastRow = sh.getLastRow();
    const formulas = lastRow >= 2 ? sh.getRange(lastRow, 1, 1, lastCol).getFormulasR1C1()[0] : [];

    // 写真をDriveに保存し、そのリンクを記録する
    Object.keys(files || {}).forEach(idx => {
      const fd = info.find(f => String(f.index) === String(idx));
      if (fd && files[idx] && files[idx].b64) data[idx] = appSaveImage_(name, fd.label, files[idx]);
    });

    const row = info.map(f => {
      if (f.auto) return '';
      const v = data[f.index];
      if ((v == null || v === '') && f.label === 'タイムスタンプ') return new Date();
      if (v == null || v === '') return '';
      if (f.type === 'date') {
        const d = new Date(String(v) + 'T00:00:00+09:00');
        return isNaN(d.getTime()) ? v : d;
      }
      if (f.type === 'number') {
        const num = Number(v);
        return isNaN(num) ? v : num;
      }
      if (f.type === 'datetime') {
        const d = new Date(String(v).slice(0, 16) + ':00+09:00');
        return isNaN(d.getTime()) ? v : d;
      }
      if (f.type === 'check') return String(v).toUpperCase() === 'TRUE';
      return v;
    });

    const newRow = lastRow + 1;
    sh.getRange(newRow, 1, 1, lastCol).setValues([row]);
    formulas.forEach((fm, i) => { if (fm) sh.getRange(newRow, i + 1).setFormulaR1C1(fm); });
    SpreadsheetApp.flush();

    APP_LAST_PDFS_ = [];
    let extra = '';
    try {
      form.fn.forEach(fnName => {
        const fn = globalThis[fnName];
        if (typeof fn !== 'function') throw new Error('関数が見つかりません: ' + fnName);
        const r = fn();
        if (r && r.message) extra = r.message;
      });
    } catch (err) {
      throw new Error('記録は ' + newRow + ' 行目に保存済みですが、その後の処理でエラー：' + err.message);
    }

    // テンプレートのない記録は、LINEで内容をお知らせ
    if (!form.fn.length) {
      try {
        const lines = info.filter(f => !f.hidden && !f.auto && row[f.index] !== '' && f.type !== 'image')
          .slice(0, 5).map(f => '・' + f.label + '：' + appFmtCell_(row[f.index], f.type));
        if (APP_BATCH_) APP_BATCH_.lines.push(lines.join('\n'));
        else sendGroupFlex_('📝新しい記録：' + name, flexCard_({ title: '新しい記録：' + name, icon: '📝', color: FLEX_C_.info,
          secs: [{ title: '内容', items: lines.map(l => ({ t: l.replace(/^・/, '') })) }] }), '📝【新しい記録】' + name + '\n' + lines.join('\n'));
      } catch (e) { Logger.log('通知エラー: ' + e); }
    }
    return { row: newRow, message: '記録しました', note: extra, pdfs: APP_LAST_PDFS_ };
  } finally {
    lock.releaseLock();
  }
}


/***************************************************************
 * 初期設定チェック（エディタから1回実行して確認）
 ***************************************************************/
function checkSetup() {
  const ss = getSS_();
  Logger.log('📄 接続先: ' + ss.getName() + '（' + ss.getId() + '）');
  ['LINE_TOKEN', 'APP_KEY', 'SPEECH_API_KEY', 'LINE_MUTE', 'LINE_GROUP_MODE', 'PDF_FOLDER_OVERRIDE'].forEach(k => {
    const v = prop_(k);
    Logger.log((v ? '✅ ' : '⚠️ ') + k + '：' + (v ? (k.indexOf('KEY') !== -1 || k === 'LINE_TOKEN' ? '設定済み' : v) : '未設定'));
  });
  const forms = appListForms_().forms;
  Logger.log('📝 アプリ対象の帳票：' + forms.length + '件');
  const missing = APP_FORMS_.filter(f => !ss.getSheetByName(f.sheet)).map(f => f.sheet);
  if (missing.length) Logger.log('⚠️ シートが見つからない帳票：' + missing.join(' / '));
}


/***************************************************************
 * 表示用キャッシュ（読み込みを速くする）
 *  ・入力欄の形と選択肢を10分間ためておく
 *  ・アプリ設定シートやリストシートを編集すると自動で消える
 ***************************************************************/
const APP_CACHE_SEC_ = 600;

function appCacheKey_(k) {
  return 'app_' + Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, k, Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}

function appCached_(key, fn) {
  const cache = CacheService.getScriptCache();
  const ck = appCacheKey_(key);
  const hit = cache.get(ck);
  if (hit) { try { return JSON.parse(hit); } catch (e) {} }
  const val = fn();
  try { cache.put(ck, JSON.stringify(val), APP_CACHE_SEC_); } catch (e) {} // 100KB超は保存しない
  return val;
}

function appFieldsCached_(name) {
  return appCached_('fields|' + name, () => appGetFields_(name));
}

function appClearCache_() {
  try {
    const keys = ['forms', 'users', 'kana'].concat(APP_FORMS_.map(f => 'fields|' + f.sheet)).concat(APP_VIEWS_.map(v => 'view|' + v.id)).map(appCacheKey_);
    CacheService.getScriptCache().removeAll(keys);
  } catch (e) {}
}

function appClearCacheMenu() {
  appClearCache_();
  try { SpreadsheetApp.getUi().alert('アプリの表示を最新にしました。アプリで帳票を開き直してください。'); } catch (e) {}
}


/***************************************************************
 * 写真の保存（Drive「福祉ボット２_写真」フォルダ）
 ***************************************************************/
function appImageFolder_() {
  const id = prop_('IMAGE_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const it = DriveApp.getFoldersByName('福祉ボット２_写真');
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder('福祉ボット２_写真');
  PROPS_.setProperty('IMAGE_FOLDER_ID', folder.getId());
  return folder;
}

function appSaveImage_(sheetName, label, f) {
  const mime = f.mime || 'image/jpeg';
  const ext = mime.indexOf('png') !== -1 ? 'png' : mime.indexOf('pdf') !== -1 ? 'pdf' : 'jpg';
  const stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd_HHmmss');
  const blob = Utilities.newBlob(Utilities.base64Decode(f.b64), mime, sheetName + '_' + label + '_' + stamp + '.' + ext);
  const parent = appImageFolder_();
  const folder = getOrCreateFolder(parent, sheetName);
  return folder.createFile(blob).getUrl();
}

function appFmtCell_(v, type) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Tokyo', type === 'datetime' ? 'yyyy/MM/dd HH:mm' : 'yyyy/MM/dd');
  if (v === true) return 'はい';
  if (v === false) return 'いいえ';
  return String(v).replace(/\n/g, ' ').slice(0, 60);
}

/***************************************************************
 * 検温管理：体温から「高温判定」と「区分アイコン」を自動で入れる
 *  37.0℃未満＝発熱無し🟢 ／ 37.0〜37.4℃＝発熱疑い🟡 ／ 37.5℃以上＝発熱🔴
 ***************************************************************/
function appKenonJudge_() {
  const sh = getSS_().getSheetByName('検温管理');
  const r = sh.getLastRow();
  const temp = Number(sh.getRange(r, 1).getValue());
  if (!temp) return;
  const judge = temp >= 37.5 ? ['発熱', '🔴'] : temp >= 37.0 ? ['発熱疑い', '🟡'] : ['発熱無し', '🟢'];
  if (!sh.getRange(r, 2).getFormula()) sh.getRange(r, 2).setValue(judge[0]);
  if (!sh.getRange(r, 3).getFormula()) sh.getRange(r, 3).setValue(judge[1]);
  if (temp >= 37.5) {
    try { const who = sh.getRange(r, 5).getDisplayValue() || '';
      sendGroupFlex_('🌡発熱の記録：' + who + 'さん ' + temp + '℃', flexCard_({ title: '発熱の記録', icon: '🌡', color: FLEX_C_.err,
        nums: [{ n: temp + '℃', label: who + ' さん', c: FLEX_C_.err }], note: '体調の確認と、必要に応じて感染症報告・待機期間の設定をしてください',
        buttons: [{ label: '感染症の待機期間', go: 'quarantine' }] }), '🌡️【発熱の記録】' + who + ' さん ' + temp + '℃（' + judge[0] + '）'); } catch (e) {}
  }
  return { message: temp + '℃：' + judge[0] + ' ' + judge[1] };
}

/***************************************************************
 * スコア表試算：点数を計算して様式に転記し、点数をアプリへ返す
 ***************************************************************/
function appRunScore_() {
  calculateAndRecordScore();
  recordLaborTimeScoreDetail();
  recordProductionScoreDetail();
  recordDiversityDetail();
  recordSupportScoreDetail();
  recordTotalScoreToStyleSheet();
  const sh = getSS_().getSheetByName('スコア表試算');
  const score = sh.getRange(sh.getLastRow(), 8).getValue();
  return { message: '合計 ' + score + ' 点' };
}


/***************************************************************
 * ★ 情報を見る（シートの内容をアプリで一覧表示）
 *  kind：feed＝日付つきのお知らせ ／ links＝リンク集 ／ steps＝手順
 *        places＝避難場所 ／ heat＝熱中症予防情報（暑さ指数）
 *  cols：アプリでの役割 → シートの見出し名（noHeader のシートは列番号）
 ***************************************************************/
const APP_VIEWS_ = [
  { id: 'kansen', group: '安全', title: '感染症の流行情報（福岡県）', sheet: '感染症流行情報', kind: 'feed', limit: 20,
    cols: { date: '日時', title: '見出し', body: '内容', url: 'URL' } },
  { id: 'heat', group: '安全', title: '熱中症予防情報', sheet: '熱中症予防情報メール', kind: 'heat', limit: 40,
    cols: { date: '受信日時', title: '地域名', sub: '計測日時', alert: '警戒情報', wbgt: '直近WBGT指数', body: '各時間帯WBGT' } },
  { id: 'heatman', group: '安全', title: '熱中症の対応手順', sheet: '熱中症マニュアル', kind: 'steps',
    cols: { cat: 'カテゴリ', step: 'ステップ', title: 'タイトル', body: '説明文', img: '画像URL', cond: '条件(表示対象)' } },
  { id: 'weather', group: '安全', title: '天候・警報メール', sheet: '天候情報', kind: 'feed', limit: 30, noHeader: true,
    cols: { date: 0, title: 2, body: 3 } },
  { id: 'disaster', group: '安全', title: '災害時情報共有（WAM）', sheet: '災害情報ログ', kind: 'feed', limit: 30,
    cols: { date: '日時', title: '施設名', tag: '災害名称', body: '本文内容', url: 'アクセスURL' } },
  { id: 'shelter', group: '安全', title: '避難場所', sheet: '福岡県の避難場所', kind: 'places',
    cols: { area: '市町村名', title: '避難場所名', addr: '住所', tag: '分類', geo: '経度緯度', sub: '対象となる町会・自治会' } },
  { id: 'livecam', group: '安全', title: '災害ライブカメラ', sheet: '災害ライブカメラ', kind: 'links',
    cols: { title: 'タイトル', sub: '説明', url: 'URL' } },
  { id: 'bousai', group: '安全', title: '防災・気象サイト', sheet: '災害ニュース', kind: 'links',
    cols: { title: 'ニュースソース', url: 'URL' } },
  { id: 'video', group: '学ぶ', title: '研修動画', sheet: '研修動画', kind: 'links',
    cols: { title: 'タイトル', url: 'URL' } },
  { id: 'stress', group: '学ぶ', title: 'ストレスチェック', sheet: 'ストレスチェック', kind: 'links',
    cols: { title: 'ソース', url: 'URL' } },
  { id: 'news', group: 'お知らせ', title: '福岡市の新着情報', sheet: 'news', kind: 'feed', limit: 40,
    cols: { date: 'date', title: 'title', url: 'url', body: '概要' } },
  { id: 'pref', group: 'お知らせ', title: '福岡県 障がい福祉課の新着', sheet: '福岡県障がい福祉課の新着', kind: 'feed', limit: 40,
    cols: { date: '日付', title: '見出し', url: 'URL', body: '概要' } },
  { id: 'shogai', group: 'お知らせ', title: '障がい福祉の連絡メール', sheet: '障がい連絡用', kind: 'feed', limit: 30,
    cols: { date: 'タイムスタンプ', title: '表題', body: '本文' } },
  { id: 'chingin', group: 'お知らせ', title: '賃金向上センター', sheet: '賃金向上センター', kind: 'feed', limit: 30,
    cols: { date: 'タイムスタンプ', title: '表題', body: '本文' } },
  // 業務（Googleフォームの回答。見出しが重複・改行入りなので列番号で指定）
  { id: 'ukeoi', group: '業務', title: '請負業務報告', sheet: '請負報告', kind: 'report', limit: 60,
    form: 'https://docs.google.com/forms/d/1lvdwUg5YeIV1tZhsbySNt_RyLY1Qr-cd5UgNaO9v83M/viewform', formProp: 'FORM_UKEOI_URL',
    cols: { date: 1, title: 2, stamp: 0 },
    pairs: [[3, 4], [5, 6], [7, 8], [9, -1]] },
  { id: 'mendan', group: '業務', title: '店舗面談の記録', sheet: '各店舗面談フォーム', kind: 'report', limit: 60, admin: true,
    form: '', formProp: 'FORM_MENDAN_URL',
    cols: { date: 1, stamp: 0, staff: 2, title: 3 },
    fields: [['背景と経緯', 4], ['主な相談内容', 5], ['やりとり・対応', 6], ['感情の起伏', 7], ['体調・様子', 8], ['発言の明確さ', 9],
             ['今後の対応方針', 10], ['本部対応の要否', 11], ['備考', 12]] }
];

function appViewList_() {
  const ss = getSS_();
  return { views: APP_VIEWS_.filter(v => ss.getSheetByName(v.sheet)).map(v => ({ id: v.id, group: v.group, title: v.title, kind: v.kind, admin: !!v.admin, form: v.kind === 'report' ? (prop_(v.formProp) || v.form || '') : undefined })) };
}

function appViewCached_(id) {
  return appCached_('view|' + id, () => appView_(id));
}

function appView_(id) {
  const v = APP_VIEWS_.find(x => x.id === id);
  if (!v) throw new Error('対象外の情報です: ' + id);
  const sh = getSS_().getSheetByName(v.sheet);
  if (!sh || sh.getLastRow() < 1) return { id, title: v.title, kind: v.kind, items: [] };
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  const headers = v.noHeader ? [] : vals[0].map(h => String(h || '').replace(/\s+$/, '').trim());
  const body = v.noHeader ? vals : vals.slice(1);
  const col = key => {
    const c = v.cols[key];
    if (c === undefined) return -1;
    return typeof c === 'number' ? c : headers.indexOf(c);
  };
  const idx = {}; Object.keys(v.cols).forEach(k => idx[k] = col(k));
  const cell = (r, k) => (idx[k] >= 0 ? r[idx[k]] : '');

  let items = body.map(r => {
    const it = {};
    Object.keys(idx).forEach(k => {
      const x = cell(r, k);
      if (x instanceof Date) { it[k] = Utilities.formatDate(x, 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'); it[k + 'Ts'] = x.getTime(); }
      else it[k] = String(x == null ? '' : x).trim();
    });
    return it;
  }).filter(it => it.title || it.url);

  if (idx.date >= 0) {
    items.forEach(it => { if (!it.dateTs) { const t = Date.parse(String(it.date).replace(/\//g, '-').replace(' ', 'T')); it.dateTs = isNaN(t) ? 0 : t; } });
    items.sort((a, b) => b.dateTs - a.dateTs);
  }
  if (v.kind === 'steps') {
    items.sort((a, b) => (parseInt(String(a.step).replace(/\D/g, ''), 10) || 0) - (parseInt(String(b.step).replace(/\D/g, ''), 10) || 0));
  }
  if (v.limit) items = items.slice(0, v.limit);

  // 本文は長すぎると重くなるので整えて短くする（全文は元のメールやページで）
  items.forEach(it => {
    if (it.body && APP_INBOX_IDS_.indexOf(id) >= 0) it.sum = appFeedSum_(id, it.title, it.body, it.tag, it.date);   // ホームのお知らせに出す題名と要点
    if (it.body === FEED_SUM_NONE_) it.body = '';
    if (it.body && (id === 'shogai' || id === 'chingin')) it.body = feedMailBody_(it.body.replace(/\r\n?/g, '\n'));   // 転送の署名を外して、用件から始める
    if (it.body) it.body = it.body.replace(/[∞・]{6,}/g, '').replace(/[ \t　]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (it.body && it.body.length > 900) it.body = it.body.slice(0, 900) + '\n…（長いため、ここまで。続きは元のメールやページで）';
    delete it.dateTs;
  });

  if (v.kind === 'report') {
    // 並び替え・件数制限のあとで、元の行から明細を組み立てる
    const fmt = x => x instanceof Date ? Utilities.formatDate(x, 'Asia/Tokyo', 'yyyy/MM/dd') : String(x == null ? '' : x).trim();
    const byStamp = {};
    body.forEach(r => { const t = r[v.cols.stamp]; if (t) byStamp[t instanceof Date ? t.getTime() : String(t)] = r; });
    items.forEach(it => {
      const r = byStamp[it.stampTs || it.stamp]; delete it.stampTs;
      if (!r) return;
      if (it.date) it.date = String(it.date).slice(0, 10);
      if (v.pairs) it.lines = v.pairs.map(([a, b]) => ({ k: fmt(r[a]), v: b >= 0 ? fmt(r[b]) : '' })).filter(x => x.k && x.k !== '0');
      if (v.fields) it.fields = v.fields.map(([k, i]) => ({ k, v: fmt(r[i]) })).filter(x => x.v);
    });
  }
  if (v.kind === 'places') appAttachShelterNotes_(items);
  if (id === 'bousai') appAttachNewsReviews_(items);
  const res = { id, title: v.title, kind: v.kind, items };
  if (v.kind === 'report') res.form = prop_(v.formProp) || v.form || '';
  return res;
}

/** 避難場所に、口コミと「今必要なもの」を付ける */
function appAttachShelterNotes_(items) {
  const ss = getSS_();
  const read = (name, keyCol) => {
    const sh = ss.getSheetByName(name);
    if (!sh || sh.getLastRow() < 2) return [];
    const vals = sh.getDataRange().getValues();
    const h = vals[0].map(x => String(x || '').trim());
    return vals.slice(1).filter(r => r[h.indexOf(keyCol)]).map(r => {
      const o = {}; h.forEach((k, i) => { const x = r[i]; o[k] = x instanceof Date ? Utilities.formatDate(x, 'Asia/Tokyo', 'M/d') : String(x == null ? '' : x).trim(); });
      return o;
    });
  };
  const reviews = read('避難所への口コミ', '避難所名');
  const needs = read('今必要なもの', '避難所名');
  const comments = read('今必要なものへのコメント', '避難場所名');
  items.forEach(it => {
    it.reviews = reviews.filter(r => r['避難所名'] === it.title).map(r => ({ who: r['ニックネーム'], title: r['タイトル'], text: r['クチコミ'], date: r['日時'], img: r['画像'] })).reverse();
    it.needs = needs.filter(r => r['避難所名'] === it.title).map(r => ({ what: r['必要なもの'], level: r['緊急度'], who: r['担当者'], date: r['日時'], img: r['画像'] })).reverse();
    it.comments = comments.filter(r => r['避難場所名'] === it.title).map(r => ({ who: r['ニックネーム'], text: r['コメント'], date: r['日時'], img: r['画像'] })).reverse();
  });
}


/***************************************************************
 * ★ ログインと権限（LINE の LIFF）
 *  ・LINEから開くと IDトークンが届く → LINEに問い合わせて本人確認
 *  ・スタッフ一覧（LINEユーザーID・権限）とメンバーで本人と権限を判定
 *    権限：「スタッフ一覧」に「権限」列を作り「管理者」と書く
 *          またはスクリプトプロパティ ADMIN_LINE_IDS（カンマ区切り）
 *  ・LINE以外（PCのブラウザなど）はアプリキーで「職員」として利用
 ***************************************************************/
const LIFF_CHANNEL_ID_DEFAULT = '2012317109'; // LIFF ID の「-」より前＝LINEログインのチャネルID
const DEFAULT_ADMIN_IDS_ = [
  'Uf760e5551fafc369a0a2527dc30cf563', // 石橋
  'Uc3b5a1ef7fe10c0a58c005393a322a16', // 大原
  'Uac398f61f46456f433324de690674a99'  // 平山
];

function appAuth_(p) {
  if (p.idt) {
    const prof = appVerifyIdToken_(p.idt);
    const u = appFindUser_(prof.sub);
    if (!u) {
      throw new Error('このLINEアカウントはまだ登録されていません。管理者に次のIDを伝えて「スタッフ一覧」に登録してもらってください：' + prof.sub);
    }
    try { appEnsureRichMenu_(prof.sub, u.role); } catch (e) {}
    return { userId: prof.sub, name: u.name || prof.name, role: u.role, kubun: u.kubun || '', via: 'line' };
  }
  // パソコン用：管理者キー（スクリプトプロパティ ADMIN_KEY）なら管理者として使える
  const ak = prop_('ADMIN_KEY');
  if (ak && p.key === ak) return { userId: '', name: '管理者（PC）', role: 'admin', via: 'key' };
  appCheckKey_(p.key);
  return { userId: '', name: '', role: 'staff', via: 'key' };
}

function appVerifyIdToken_(token) {
  const cache = CacheService.getScriptCache();
  const ck = appCacheKey_('idt|' + token);
  const hit = cache.get(ck);
  if (hit) return JSON.parse(hit);
  const res = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'post',
    payload: { id_token: token, client_id: prop_('LIFF_CHANNEL_ID', LIFF_CHANNEL_ID_DEFAULT) },
    muteHttpExceptions: true
  });
  const j = JSON.parse(res.getContentText() || '{}');
  if (res.getResponseCode() !== 200 || !j.sub) {
    throw new Error('LINEのログイン確認ができませんでした（期限切れの可能性があります）。アプリを開き直してください。');
  }
  const prof = { sub: j.sub, name: j.name || '' };
  const ttl = Math.max(60, Math.min(600, (j.exp || 0) - Math.floor(Date.now() / 1000) - 30));
  cache.put(ck, JSON.stringify(prof), ttl);
  return prof;
}

/** LINEのユーザーID → { name, role }（10分キャッシュ） */
function appFindUser_(userId) {
  const users = appCached_('users', appUserMap_);
  return users[userId] || null;
}

function appUserMap_() {
  const ss = getSS_();
  const map = {};
  const adminIds = new Set(DEFAULT_ADMIN_IDS_.concat(String(prop_('ADMIN_LINE_IDS')).split(',').map(s => s.trim()).filter(Boolean)));
  const mem = ss.getSheetByName('メンバー');
  if (mem && mem.getLastRow() >= 2) {
    mem.getRange(2, 1, mem.getLastRow() - 1, 2).getValues().forEach(r => {
      if (r[0]) map[String(r[0]).trim()] = { name: String(r[1] || '').trim(), role: 'staff' };
    });
  }
  const st = ss.getSheetByName('スタッフ一覧');
  if (st && st.getLastRow() >= 2) {
    const v = st.getDataRange().getValues();
    const h = v[0].map(x => String(x).trim());
    const iId = h.indexOf('LINEユーザーID'), iName = h.indexOf('スタッフ名'), iOn = h.indexOf('有効フラグ'), iRole = h.indexOf('権限'), iKubun = h.indexOf('所属区分');
    v.slice(1).forEach(r => {
      const id = String(r[iId] || '').trim();
      if (!id || r[iOn] === false || String(r[iOn]).toUpperCase() === 'FALSE') return;
      const isAdmin = iRole >= 0 && /管理/.test(String(r[iRole]));
      const kubun = iKubun >= 0 ? String(r[iKubun] || '').trim() : '';
      // 所属区分が「利用者」の人は member（出退勤・情報だけ使える）
      const role = isAdmin ? 'admin' : (kubun === '利用者' ? 'member' : ((map[id] || {}).role || 'staff'));
      map[id] = { name: String(r[iName] || '').trim() || (map[id] || {}).name || '', role, kubun };
    });
  }
  adminIds.forEach(id => { if (map[id]) map[id].role = 'admin'; else map[id] = { name: '', role: 'admin' }; });
  return map;
}


/***************************************************************
 * ★ 安否確認
 ***************************************************************/
const SAFETY_OPTIONS_ = ['無事です', '怪我あり', '避難中', '連絡不可'];

/** 最後の一斉送信以降の、メンバーごとの最新の回答 */
function appSafetyStatus_(withIds) {
  const ss = getSS_();
  const sendSh = ss.getSheetByName('安否送信ログ');
  let lastSend = 0;
  if (sendSh && sendSh.getLastRow() >= 2) {
    sendSh.getRange(2, 1, sendSh.getLastRow() - 1, 1).getValues().forEach(r => {
      const t = r[0] instanceof Date ? r[0].getTime() : Date.parse(String(r[0]).replace(/\//g, '-').replace(' ', 'T') + ':00+09:00');
      if (!isNaN(t) && t > lastSend) lastSend = t;
    });
  }
  const members = [];
  const mem = ss.getSheetByName('メンバー');
  if (mem && mem.getLastRow() >= 2) {
    mem.getRange(2, 1, mem.getLastRow() - 1, 2).getValues().forEach(r => { if (r[0]) members.push({ id: String(r[0]).trim(), name: String(r[1] || '').trim() }); });
  }
  const latest = {};
  const log = ss.getSheetByName('安否確認ログ');
  if (log && log.getLastRow() >= 2) {
    log.getRange(2, 1, log.getLastRow() - 1, 4).getValues().forEach(r => {
      const t = r[0] instanceof Date ? r[0].getTime() : Date.parse(r[0]);
      const id = String(r[1] || '').trim();
      if (!id || isNaN(t) || t < lastSend) return;
      if (!latest[id] || t > latest[id].t) latest[id] = { t, status: String(r[3] || '') };
    });
  }
  const groups = { '無事です': [], '怪我あり': [], '避難中': [], '連絡不可': [], '未回答': [] };
  members.forEach(m => {
    const a = latest[m.id];
    const key = a && groups[a.status] ? a.status : '未回答';
    const item = { name: m.name || '（名前未登録）', time: a ? Utilities.formatDate(new Date(a.t), 'Asia/Tokyo', 'M/d HH:mm') : '' };
    if (withIds) item.id = m.id;
    groups[key].push(item);
  });
  return {
    lastSend: lastSend ? Utilities.formatDate(new Date(lastSend), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') : '',
    total: members.length,
    groups
  };
}

/** 最後の一斉送信以降に回答していない人だけに再送 */
function appSafetyResend_() {
  const st = appSafetyStatus_(true);
  if (!st.lastSend) throw new Error('まだ安否確認を一斉送信していません');
  const message = {
    type: 'text', text: '【安否確認・🔁再送信】現在の状況を教えてください。',
    quickReply: { items: SAFETY_OPTIONS_.map(o => ({ type: 'action', action: { type: 'message', label: o, text: o } })) }
  };
  let n = 0;
  st.groups['未回答'].forEach(m => { linePush_(m.id, [message]); n++; Utilities.sleep(300); });
  return { message: '未回答の ' + n + ' 名に再送しました' };
}

/** アプリから本人が安否を報告 */
function appSafetyReport_(me, status) {
  if (SAFETY_OPTIONS_.indexOf(status) === -1) throw new Error('報告の内容が正しくありません');
  recordSafetyStatus(me.userId, status);
  if (status === '怪我あり') {
    try { sendAdminFlex_('🆘安否報告：' + (me.name || '名前未登録') + 'さんが「怪我あり」', flexCard_({ title: '安否報告：怪我あり', icon: '🆘', color: FLEX_C_.err,
      secs: [{ title: (me.name || '名前未登録') + ' さん', color: FLEX_C_.err, items: [{ t: '「怪我あり」と報告しました（アプリから）' }] }], note: 'すぐに本人へ連絡し、状況を確認してください',
      buttons: [{ label: '安否確認の状況', go: 'contact' }] }), '🆘【安否報告】' + (me.name || '名前未登録') + ' さんが「怪我あり」と報告しました（アプリから）'); } catch (e) {}
  }
}


/***************************************************************
 * ★ イベントと出欠
 *  イベント一覧：A イベントID / B 名前 / C 開催日 / D 開催時刻 / E 場所 / F 対象者(LINE ID,カンマ区切り) / G メモ / H 作成日時 / I Row ID
 *  イベント出欠ログ：タイムスタンプ / LINE ID / 氏名 / イベントID / イベント名 / 出欠 / 回答日時
 ***************************************************************/
const ATTEND_OPTIONS_ = ['出席', '遅刻', '未定', '欠席'];

function appEvents_(me) {
  const ss = getSS_();
  const ev = ss.getSheetByName('イベント一覧');
  if (!ev || ev.getLastRow() < 2) return { events: [] };
  const rows = ev.getRange(2, 1, ev.getLastRow() - 1, 9).getValues();
  const users = appCached_('users', appUserMap_);

  // 出欠：イベントごと・人ごとの最新
  const ans = {};
  const lg = ss.getSheetByName('イベント出欠ログ');
  if (lg && lg.getLastRow() >= 2) {
    lg.getRange(2, 1, lg.getLastRow() - 1, 7).getValues().forEach(r => {
      const eid = String(r[3] || ''), uid = String(r[1] || '');
      if (!eid || !uid) return;
      const t = r[0] instanceof Date ? r[0].getTime() : 0;
      ans[eid] = ans[eid] || {};
      if (!ans[eid][uid] || t >= ans[eid][uid].t) ans[eid][uid] = { t, status: String(r[5] || ''), name: String(r[2] || '') };
    });
  }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const fmtD = d => d instanceof Date ? Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM/dd') : String(d || '');
  const fmtT = d => d instanceof Date ? Utilities.formatDate(d, 'Asia/Tokyo', 'HH:mm') : String(d || '');

  const events = rows.filter(r => r[0] && r[1]).map(r => {
    const id = String(r[0]);
    const date = r[2] instanceof Date ? r[2] : new Date(r[2]);
    const targets = String(r[5] || '').split(',').map(s => s.trim()).filter(Boolean);
    const a = ans[id] || {};
    const e = {
      id, name: String(r[1]), date: fmtD(r[2]), time: fmtT(r[3]), place: String(r[4] || ''), memo: String(r[6] || ''),
      upcoming: !isNaN(date) && date >= today, ts: isNaN(date) ? 0 : date.getTime(),
      isTarget: !!me.userId && targets.indexOf(me.userId) !== -1,
      my: me.userId && a[me.userId] ? a[me.userId].status : ''
    };
    if (me.role === 'admin') {
      const counts = { '出席': [], '遅刻': [], '未定': [], '欠席': [], '未回答': [] };
      targets.forEach(uid => {
        const st = a[uid] ? a[uid].status : '未回答';
        (counts[st] || counts['未回答']).push((users[uid] && users[uid].name) || (a[uid] && a[uid].name) || '（名前未登録）');
      });
      e.counts = counts; e.targetCount = targets.length;
    }
    return e;
  });
  events.sort((x, y) => (y.upcoming - x.upcoming) || (x.upcoming ? x.ts - y.ts : y.ts - x.ts));
  const visible = me.role === 'admin' ? events : events.filter(e => e.isTarget);
  return { events: visible.slice(0, 30).map(e => { delete e.ts; return e; }) };
}

function appEventCreate_(e) {
  if (!e.name || !e.date) throw new Error('イベント名と開催日を入れてください');
  const sh = getSS_().getSheetByName('イベント一覧');
  const users = appCached_('users', appUserMap_);
  const targets = e.target === 'all' || !e.targets || !e.targets.length ? Object.keys(users).filter(id => /^U[0-9a-f]{32}$/.test(id)) : e.targets;
  const id = 'EV' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyMMddHHmmss');
  const [y, m, d] = String(e.date).split('-').map(Number);
  const tm = String(e.time || '').match(/^(\d{1,2}):(\d{2})/);
  sh.appendRow([id, e.name, new Date(y, m - 1, d), tm ? new Date(1899, 11, 30, +tm[1], +tm[2]) : '', e.place || '', targets.join(','), e.memo || '', new Date(), id]);
  SpreadsheetApp.flush();
  if (e.send) sendAttendanceRequest(id);
  return { id, message: e.send ? 'イベントを作成し、' + targets.length + '名に出欠確認を送りました' : 'イベントを作成しました' };
}

function appEventAnswer_(me, eventId, status) {
  if (ATTEND_OPTIONS_.indexOf(status) === -1) throw new Error('出欠の内容が正しくありません');
  const sh = getSS_().getSheetByName('イベント一覧');
  const row = sh.getRange(2, 1, sh.getLastRow() - 1, 9).getValues().find(r => String(r[0]) === String(eventId) || String(r[8]) === String(eventId));
  if (!row) throw new Error('イベントが見つかりません');
  recordAttendanceStatus(me.userId, status + ':' + eventId + ':' + row[1]);
  return { message: '「' + status + '」で回答しました' };
}


/***************************************************************
 * ★ スタッフへの一斉連絡（フォーム回答 → notifyFromFormInput）
 ***************************************************************/
function appStaffList_() {
  const sh = getSS_().getSheetByName('スタッフ一覧');
  if (!sh || sh.getLastRow() < 2) return { staff: [], stores: [] };
  const v = sh.getDataRange().getValues();
  const h = v[0].map(x => String(x).trim());
  const c = k => h.indexOf(k);
  const staff = v.slice(1).filter(r => r[c('スタッフID')] && r[c('有効フラグ')] === true).map(r => ({
    id: String(r[c('スタッフID')]), name: String(r[c('スタッフ名')] || ''), store: String(r[c('店舗名')] || ''),
    kind: String(r[c('所属区分')] || ''), line: !!r[c('LINEユーザーID')], mail: !!r[c('メールアドレス')]
  }));
  return { staff, stores: [...new Set(staff.map(s => s.store).filter(Boolean))] };
}

function appBroadcast_(m) {
  if (!m.subject || !m.message) throw new Error('件名と内容を入れてください');
  if (!m.ids || !m.ids.length) throw new Error('送る相手を選んでください');
  const method = m.method === 'メール' ? 'メール' : m.method === '両方' ? 'LINE,メール' : 'LINE';
  const sh = getSS_().getSheetByName('フォーム回答');
  const h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(x => String(x).trim());
  const row = h.map(k => ({
    'タイムスタンプ': new Date(), '店舗名': m.store || '', 'スタッフ名': '', 'スタッフID': m.ids.join(','),
    '件名（タイトル）': m.subject, 'メッセージ内容': m.message, '通知方法': method, '送信状況': ''
  })[k] ?? '');
  sh.appendRow(row);
  SpreadsheetApp.flush();
  notifyFromFormInput();
  return { message: m.ids.length + '名に送りました（' + method.replace(',', '・') + '）' };
}


/***************************************************************
 * ★ 現在の出勤状況
 ***************************************************************/
function appAttendanceNow_() {
  const sh = getSS_().getSheetByName('現在の出勤状況一覧');
  if (!sh || sh.getLastRow() < 2) return { rows: [] };
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().filter(r => r[1]).map(r => ({
    name: String(r[1]), group: String(r[2] || ''), log: String(r[3] || ''),
    time: r[4] instanceof Date ? Utilities.formatDate(r[4], 'Asia/Tokyo', 'M/d HH:mm') : String(r[4] || '')
  }));
  return { rows };
}


/***************************************************************
 * ★ Google Meet 会議（会議管理シート）
 *  A 日付 / B 開始時間 / C 会議名 / D 会議時間(分) / E 通知先メール / F Meet URL / G キャンセル指示
 ***************************************************************/
function appMeetings_() {
  const sh = getSS_().getSheetByName('会議管理');
  if (!sh || sh.getLastRow() < 2) return { meetings: [] };
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, 7).getValues();
  const list = v.map((r, i) => ({ r, row: i + 2 })).filter(x => x.r[2] && x.r[0] instanceof Date && x.r[0] >= today && String(x.r[5]) !== 'キャンセル済')
    .map(x => ({
      row: x.row, title: String(x.r[2]),
      date: Utilities.formatDate(x.r[0], 'Asia/Tokyo', 'M/d（E）'),
      time: x.r[1] instanceof Date ? Utilities.formatDate(x.r[1], 'Asia/Tokyo', 'HH:mm') : String(x.r[1] || ''),
      minutes: x.r[3], url: String(x.r[5] || ''), ts: x.r[0].getTime()
    }))
    .sort((a, b) => a.ts - b.ts);
  list.forEach(m => delete m.ts);
  // 参加者の候補（「メールアドレスリスト」：氏名 / メールアドレス）
  const people = [];
  const ml = getSS_().getSheetByName('メールアドレスリスト');
  if (ml && ml.getLastRow() >= 2) {
    ml.getRange(2, 1, ml.getLastRow() - 1, 2).getValues().forEach(r => {
      const mail = String(r[1] || '').trim();
      if (/@/.test(mail)) people.push({ name: String(r[0] || '').trim() || mail, email: mail });
    });
  }
  return { meetings: list, people };
}

function appMeetingCreate_(m) {
  if (!m.title || !m.date || !m.time) throw new Error('会議名・日付・開始時間を入れてください');
  const emails = String(m.emails || '').split(/[,、\s]+/).map(s => s.trim()).filter(s => /@/.test(s));
  if (!emails.length) throw new Error('参加者のメールアドレスを1つ以上入れてください');
  const sh = getSS_().getSheetByName('会議管理');
  const [y, mo, d] = String(m.date).split('-').map(Number);
  const [hh, mi] = String(m.time).split(':').map(Number);
  sh.appendRow([new Date(y, mo - 1, d), new Date(1899, 11, 30, hh, mi), m.title, Number(m.minutes) || 60, emails.join(',')]);
  SpreadsheetApp.flush();
  try {
    onFormSubmit();
  } catch (e) {
    throw new Error('会議の行は追加しましたが、Meetの作成でエラー：' + e.message + '（Apps Script の「サービス」に Google Calendar API が追加されているか確認してください）');
  }
  const url = sh.getRange(sh.getLastRow(), 6).getValue();
  return { message: '会議を作成し、参加者にメールを送りました', url: String(url || '') };
}

function appMeetingCancel_(row) {
  const sh = getSS_().getSheetByName('会議管理');
  if (!row || row < 2 || row > sh.getLastRow()) throw new Error('会議が見つかりません');
  sh.getRange(row, 7).setValue('キャンセル');
  SpreadsheetApp.flush();
  checkMeetingCancellation();
  return { message: '会議をキャンセルし、参加者に連絡しました' };
}


/***************************************************************
 * ★ 利用者の期限（利用者管理）
 ***************************************************************/
const DEADLINE_COLS_ = [
  { col: 6, name: '受給者証支給終了' }, { col: 8, name: '手帳有効期限' }, { col: 10, name: '暫定終了日' },
  { col: 12, name: '計画更新月' }, { col: 14, name: '利用者負担適用終了' }
];

function appDeadlines_() {
  const sh = getSS_().getSheetByName('利用者管理');
  if (!sh || sh.getLastRow() < 2) return { people: [] };
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(15, sh.getLastColumn())).getValues();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const people = v.filter(r => r[0]).map(r => {
    const items = DEADLINE_COLS_.map(d => {
      const x = r[d.col];
      if (!(x instanceof Date)) return null;
      const days = Math.round((x - today) / 86400000);
      return { name: d.name, date: Utilities.formatDate(x, 'Asia/Tokyo', 'yyyy/M/d'), days };
    }).filter(Boolean).sort((a, b) => a.days - b.days);
    const next = items.find(i => i.days >= 0) || items[items.length - 1] || null;
    return {
      name: String(r[0]), office: String(r[2] || ''), staff: String(r[3] || ''), tel: String(r[4] || ''),
      items, soon: items.filter(i => i.days >= 0 && i.days <= 30).length, over: items.filter(i => i.days < 0).length,
      nextDays: next ? next.days : 99999
    };
  });
  people.sort((a, b) => (b.soon > 0) - (a.soon > 0) || a.nextDays - b.nextDays);
  return { people };
}


/***************************************************************
 * ★ 在庫（管理表・入出庫ログ）
 *  管理表：A 画像URL / B 在庫名 / C 入荷累計 / D 出荷累計 / E 在庫数(数式) / … / M 賞味期限・使用期限
 ***************************************************************/
const appNorm_ = s => String(s || '').replace(/\s+/g, ' ').trim();

function appStock_() {
  const sh = getSS_().getSheetByName('管理表');
  if (!sh || sh.getLastRow() < 2) return { items: [] };
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(13, sh.getLastColumn())).getValues();
  const now = new Date();
  const items = v.map((r, i) => ({ r, row: i + 2 })).filter(x => x.r[1]).map(x => {
    const exp = String(x.r[12] || '').trim();
    let expSoon = false;
    const m = exp.match(/(\d{4})\D+(\d{1,2})/);
    if (x.r[12] instanceof Date) expSoon = (x.r[12] - now) / 86400000 < 90;
    else if (m) expSoon = (new Date(+m[1], +m[2], 0) - now) / 86400000 < 90;
    return {
      row: x.row, name: appNorm_(x.r[1]), stock: Number(x.r[4]) || 0, inTotal: Number(x.r[2]) || 0, outTotal: Number(x.r[3]) || 0,
      img: String(x.r[0] || ''), exp: x.r[12] instanceof Date ? Utilities.formatDate(x.r[12], 'Asia/Tokyo', 'yyyy/MM') : exp, expSoon
    };
  });
  return { items };
}

function appStockMove_(name, dir, qty, me) {
  if (['in', 'out'].indexOf(dir) === -1) throw new Error('入庫か出庫を選んでください');
  if (!(qty > 0) || qty > 100000) throw new Error('数量を正しく入れてください');
  const lock = LockService.getDocumentLock(); lock.waitLock(20000);
  try {
    const sh = getSS_().getSheetByName('管理表');
    const v = sh.getRange(2, 2, sh.getLastRow() - 1, 1).getValues();
    const i = v.findIndex(r => appNorm_(r[0]) === appNorm_(name));
    if (i < 0) throw new Error('在庫が見つかりません：' + name);
    const row = i + 2, col = dir === 'in' ? 3 : 4;
    const cur = Number(sh.getRange(row, col).getValue()) || 0;
    if (dir === 'out') {
      const stock = Number(sh.getRange(row, 5).getValue()) || 0;
      if (qty > stock) throw new Error('在庫（' + stock + '）より多くは出庫できません');
    }
    sh.getRange(row, col).setValue(cur + qty);
    const log = getSS_().getSheetByName('入出庫ログ');
    if (log) log.appendRow([new Date(), String(v[i][0]), dir, qty, (me && me.name) || '']);
    SpreadsheetApp.flush();
    const stock = Number(sh.getRange(row, 5).getValue()) || 0;
    return { message: appNorm_(name) + 'を' + qty + (dir === 'in' ? ' 入庫' : ' 出庫') + 'しました（在庫 ' + stock + '）', stock };
  } finally { lock.releaseLock(); }
}


/***************************************************************
 * ★ 月別集計（設定!A1 に年月 → aggregateAndSaveMonthlyData → 「yyyy-MM」シート）
 ***************************************************************/
function appMonthly_(month, run) {
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) throw new Error('年月を選んでください');
  const ss = getSS_();
  if (run) {
    ss.getSheetByName('設定').getRange('A1').setNumberFormat('@').setValue(month);
    SpreadsheetApp.flush();
    try { aggregateAndSaveMonthlyData(); }
    catch (e) { throw new Error('集計でエラー：' + e.message + '（利用者ログのスプレッドシートを開けるか確認してください）'); }
  }
  const sh = ss.getSheetByName(month);
  if (!sh || sh.getLastRow() < 1) return { month, exists: false, rows: [] };
  const v = sh.getRange(1, 1, sh.getLastRow(), Math.min(10, sh.getLastColumn())).getDisplayValues();
  const head = v[0];
  const v2 = sh.getLastColumn() >= 12 ? sh.getRange(1, 11, sh.getLastRow(), 2).getDisplayValues() : [];
  const rows = v.slice(1).map((r, i) => ({ r, x: v2[i + 1] || ['', ''] })).filter(o => o.r[0]).map(o => o.r.slice(0, 8).concat([o.x[0], o.x[1]]));
  const total = { users: v[1] ? v[1][8] : '', hours: v[1] ? v[1][9] : '' };
  return { month, exists: true, head: head.slice(0, 8), rows, total, message: run ? month + ' を集計しました' : '' };
}


/***************************************************************
 * ★ やること（「イベント」シート：名前 / 内容 / 開始日 / 終了日 / ステータス）
 ***************************************************************/
function appTasks_() {
  const sh = getSS_().getSheetByName('イベント');
  if (!sh || sh.getLastRow() < 2) return { tasks: [] };
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues();
  const f = d => d instanceof Date ? Utilities.formatDate(d, 'Asia/Tokyo', 'M/d') : String(d || '');
  const tasks = v.map((r, i) => ({ r, row: i + 2 })).filter(x => x.r[0] || x.r[1]).map(x => ({
    row: x.row, who: String(x.r[0] || ''), text: String(x.r[1] || ''), start: f(x.r[2]), end: f(x.r[3]),
    endYmd: x.r[3] instanceof Date ? Utilities.formatDate(x.r[3], 'Asia/Tokyo', 'yyyy-MM-dd') : '',
    done: /完了済/.test(String(x.r[4])), endTs: x.r[3] instanceof Date ? x.r[3].getTime() : 9e15
  }));
  tasks.sort((a, b) => (a.done - b.done) || (a.endTs - b.endTs));
  tasks.forEach(t => delete t.endTs);
  return { tasks: tasks.slice(0, 60) };
}

function appTaskAdd_(t) {
  if (!t.text) throw new Error('やることの内容を入れてください');
  const sh = getSS_().getSheetByName('イベント');
  const d = s => { if (!s) return ''; const [y, m, dd] = String(s).split('-').map(Number); return new Date(y, m - 1, dd); };
  sh.appendRow([t.who || '', t.text, d(t.start), d(t.end), '未完了']);
  return { message: 'やることを追加しました' };
}

function appTaskSet_(row, status) {
  const sh = getSS_().getSheetByName('イベント');
  if (!row || row < 2 || row > sh.getLastRow()) throw new Error('見つかりません');
  sh.getRange(row, 5).setValue(status === '完了済' ? '完了済' : '未完了');
  return { message: status === '完了済' ? '完了にしました' : '未完了に戻しました' };
}


/***************************************************************
 * ★ 過去の記録（一覧・検索・詳細・修正）
 ***************************************************************/
const RECORD_PAGE_ = 30;

/** セルの値 → 画面に出す文字 */
function appShow_(v, type) {
  if (v === '' || v == null) return '';
  if (v instanceof Date) {
    if (v.getFullYear() < 1900 || type === 'time') return Utilities.formatDate(v, 'Asia/Tokyo', 'HH:mm');
    const hm = Utilities.formatDate(v, 'Asia/Tokyo', 'HH:mm');
    return Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy/MM/dd') + (type === 'datetime' || (hm !== '00:00' && type !== 'date') ? ' ' + hm : '');
  }
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) { // Glide のUTC文字列
    const d = new Date(v);
    if (!isNaN(d)) return appShow_(d, type);
  }
  if (v === true) return 'はい';
  if (v === false) return 'いいえ';
  return String(v);
}

/** セルの値 → 入力欄に入れる値 */
function appFormValue_(v, type) {
  if (v === '' || v == null) return '';
  let d = v instanceof Date ? v : (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? new Date(v) : null);
  if (d && !isNaN(d)) {
    if (type === 'time' || d.getFullYear() < 1900) return Utilities.formatDate(d, 'Asia/Tokyo', 'HH:mm');
    if (type === 'datetime') return Utilities.formatDate(d, 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm");
    if (type === 'date') return Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM-dd');
    return appShow_(d, type);
  }
  if (type === 'check') return v === true || String(v).toUpperCase() === 'TRUE' ? 'TRUE' : 'FALSE';
  return String(v);
}

function appRecords_(name, q, page, person) {
  const { sh } = appSheet_(name);
  const fields = appFieldsCached_(name).fields;
  const last = sh.getLastRow();
  if (last < 2) return { items: [], total: 0, hasMore: false };
  const vals = sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
  const vis = fields.filter(f => !f.hidden);
  const dateF = vis.find(f => f.type === 'date' || f.type === 'datetime') || fields.find(f => /タイムスタンプ/.test(f.label));
  const strong = vis.filter(f => f.type !== 'textarea' && f.type !== 'image' && f !== dateF);
  const textF = vis.find(f => f.type === 'textarea');
  const qq = String(q || '').trim();
  const pf = person ? appPersonField_(fields) : null;
  const pk = appNameKey_(person);
  let items = [];
  for (let i = vals.length - 1; i >= 0; i--) {   // 新しい行（下）から
    const r = vals[i];
    if (!r.some(c => c !== '' && c !== null)) continue;
    const shown = fields.map(f => appShow_(r[f.index], f.type));
    if (qq && shown.join(' ').indexOf(qq) === -1) continue;
    if (pf && appNameKey_(shown[pf.index]) !== pk) continue;
    const parts = strong.map(f => shown[f.index]).filter(Boolean);
    items.push({
      row: i + 2,
      date: dateF ? shown[dateF.index] : '',
      title: parts.slice(0, 2).join('　') || '（記入なし）',
      sub: (parts.slice(2, 4).join('　') + (textF && shown[textF.index] ? '　' + shown[textF.index] : '')).slice(0, 80)
    });
  }
  const total = items.length;
  items = items.slice(page * RECORD_PAGE_, (page + 1) * RECORD_PAGE_);
  return { items, total, hasMore: (page + 1) * RECORD_PAGE_ < total };
}

function appRecord_(name, row) {
  const { sh } = appSheet_(name);
  if (!row || row < 2 || row > sh.getLastRow()) throw new Error('記録が見つかりません');
  const fields = appFieldsCached_(name).fields;
  const r = sh.getRange(row, 1, 1, sh.getLastColumn()).getValues()[0];
  const values = {}, display = {};
  fields.forEach(f => { values[f.index] = appFormValue_(r[f.index], f.type); display[f.index] = appShow_(r[f.index], f.type); });
  return { row, values, display, hasPdf: appSheet_(name).form.fn.some(fn => !/^app/.test(fn)) };
}

function appUpdate_(name, row, data, files, regen, me) {
  const { form, sh } = appSheet_(name);
  if (!row || row < 2 || row > sh.getLastRow()) throw new Error('記録が見つかりません');
  const lock = LockService.getDocumentLock(); lock.waitLock(30000);
  try {
    const info = appFieldsCached_(name).fields;
    const lastCol = sh.getLastColumn();
    const rng = sh.getRange(row, 1, 1, lastCol);
    const before = rng.getValues()[0];
    const formulas = rng.getFormulas()[0];

    Object.keys(files || {}).forEach(idx => {
      const fd = info.find(f => String(f.index) === String(idx));
      if (fd && files[idx] && files[idx].b64) data[idx] = appSaveImage_(name, fd.label, files[idx]);
    });

    const changes = [];
    info.forEach(f => {
      if (f.auto || formulas[f.index]) return;           // 数式の列は触らない
      if (!(f.index in data) && !(String(f.index) in data)) return;
      const v = data[f.index];
      let nv = v;
      if (v === '' || v == null) nv = '';
      else if (f.type === 'date') { const d = new Date(String(v) + 'T00:00:00+09:00'); nv = isNaN(d) ? v : d; }
      else if (f.type === 'datetime') { const d = new Date(String(v).slice(0, 16) + ':00+09:00'); nv = isNaN(d) ? v : d; }
      else if (f.type === 'number') { const n = Number(v); nv = isNaN(n) ? v : n; }
      else if (f.type === 'check') nv = String(v).toUpperCase() === 'TRUE';
      const oldShow = appShow_(before[f.index], f.type), newShow = appShow_(nv, f.type);
      if (oldShow === newShow) return;
      sh.getRange(row, f.index + 1).setValue(nv);
      changes.push(f.label + '：「' + oldShow.slice(0, 40) + '」→「' + newShow.slice(0, 40) + '」');
    });
    SpreadsheetApp.flush();

    // 修正の記録を残す
    if (changes.length) {
      const ss = getSS_();
      const log = ss.getSheetByName('アプリ修正ログ') || ss.insertSheet('アプリ修正ログ');
      if (log.getLastRow() === 0) log.appendRow(['日時', '修正した人', 'シート', '行', '修正内容']);
      log.appendRow([new Date(), (me && me.name) || (me && me.via === 'key' ? 'アプリキー利用者' : ''), name, row, changes.join('\n')]);
    }

    // PDFの作り直し：転記関数は「最終行」を読むので、一時的に最終行へコピーして実行 → 一時行を削除
    APP_LAST_PDFS_ = [];
    const pdfFns = form.fn.filter(fn => !/^app/.test(fn));
    if (regen && pdfFns.length) {
      const tmp = sh.getLastRow() + 1;
      sh.getRange(row, 1, 1, lastCol).copyTo(sh.getRange(tmp, 1, 1, lastCol));
      SpreadsheetApp.flush();
      try {
        pdfFns.forEach(fnName => globalThis[fnName]());
      } finally {
        sh.deleteRow(tmp);
      }
    }
    return {
      message: changes.length ? changes.length + '項目を修正しました' + (regen && pdfFns.length ? '（PDFも作り直しました）' : '') : (regen && pdfFns.length ? 'PDFを作り直しました' : '変更はありませんでした'),
      changes: changes.length, pdfs: APP_LAST_PDFS_
    };
  } finally { lock.releaseLock(); }
}


/***************************************************************
 * ★ 投稿（避難所への口コミ・今必要なもの・コメント・災害ニュースへの口コミ）
 *  data のキーはシートの見出し名。日時は自動、画像は写真として保存。
 ***************************************************************/
const APP_POSTS_ = {
  shelterReview: { sheet: '避難所への口コミ',          view: 'shelter', allow: ['避難所名', 'タイトル', 'クチコミ', 'ニックネーム'], need: ['避難所名', 'クチコミ'] },
  shelterNeed:   { sheet: '今必要なもの',              view: 'shelter', allow: ['避難所名', '緊急度', '担当者', '必要なもの', '電話番号'], need: ['避難所名', '必要なもの'] },
  needComment:   { sheet: '今必要なものへのコメント',  view: 'shelter', allow: ['避難場所名', 'ニックネーム', '連絡先', 'コメント'], need: ['避難場所名', 'コメント'] },
  newsReview:    { sheet: '災害ニュースへの口コミ',    view: 'bousai',  allow: ['ニュースソース', 'タイトル', 'クチコミ', 'ニックネーム'], need: ['ニュースソース', 'クチコミ'] }
};

function appPost_(kind, data, files, me) {
  const k = APP_POSTS_[kind];
  if (!k) throw new Error('投稿の種類が正しくありません');
  k.need.forEach(n => { if (!String(data[n] || '').trim()) throw new Error('「' + n + '」を入れてください'); });
  const sh = getSS_().getSheetByName(k.sheet);
  if (!sh) throw new Error('シートが見つかりません：' + k.sheet);
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const img = files && files.image && files.image.b64 ? appSaveImage_(k.sheet, '画像', files.image) : '';
  const row = head.map(h => {
    if (h === '日時') return new Date();
    if (h === '画像') return img;
    if (k.allow.indexOf(h) !== -1) return String(data[h] == null ? '' : data[h]).slice(0, 1000);
    return '';
  });
  if ((head.indexOf('ニックネーム') !== -1) && !String(data['ニックネーム'] || '').trim()) row[head.indexOf('ニックネーム')] = (me && me.name) || '';
  sh.appendRow(row);
  try { CacheService.getScriptCache().remove(appCacheKey_('view|' + k.view)); } catch (e) {}
  if (kind === 'shelterNeed') {
    try { sendLineMessageToGroup('🆘【今必要なもの】' + data['避難所名'] + '：' + data['必要なもの'] + (data['緊急度'] ? '（緊急度' + data['緊急度'] + '）' : '')); } catch (e) {}
  }
  return { message: '投稿しました' };
}

/** 防災・気象サイトに、口コミを付ける */
function appAttachNewsReviews_(items) {
  const sh = getSS_().getSheetByName('災害ニュースへの口コミ');
  if (!sh || sh.getLastRow() < 2) { items.forEach(it => it.reviews = []); return; }
  const v = sh.getDataRange().getValues();
  const h = v[0].map(x => String(x).trim());
  const c = n => h.indexOf(n);
  const rows = v.slice(1).filter(r => r[c('ニュースソース')]);
  items.forEach(it => {
    it.reviews = rows.filter(r => String(r[c('ニュースソース')]).trim() === it.title).map(r => ({
      who: String(r[c('ニックネーム')] || ''), title: String(r[c('タイトル')] || ''), text: String(r[c('クチコミ')] || ''),
      date: r[c('日時')] instanceof Date ? Utilities.formatDate(r[c('日時')], 'Asia/Tokyo', 'M/d') : ''
    })).reverse();
  });
}


/***************************************************************
 * ★ 動作チェック（メニュー「アプリ設定」→「動作チェック」）
 *  本番切り替えの前後に実行して、設定もれを一覧で確認する
 ***************************************************************/
function appSetupCheck() {
  const ss = getSS_();
  const ok = [], warn = [], ng = [];
  const P = PROPS_.getProperties();
  // スプレッドシート
  ok.push('対象：' + ss.getName());
  // 必須のスクリプトプロパティ
  [['LINE_TOKEN', 'LINEのチャネルアクセストークン'], ['APP_KEY', 'アプリキー'], ['LIFF_CHANNEL_ID', 'LINEログインのチャネルID']]
    .forEach(([k, d]) => (P[k] ? ok : ng).push((P[k] ? '' : '未設定：') + k + '（' + d + '）'));
  if (!P.SPEECH_API_KEY) warn.push('SPEECH_API_KEY が未設定（音声入力の文字起こしが使えません）');
  // テスト用の設定が残っていないか
  if (P.LINE_MUTE === '1') warn.push('LINE_MUTE = 1（LINEの送信を止めています。本番では消してください）');
  else ok.push('LINE送信：オン');
  if (P.PDF_FOLDER_OVERRIDE) warn.push('PDF_FOLDER_OVERRIDE が設定されています（PDFがテスト用フォルダに保存されます。本番では消してください）');
  if (P.SHEET_ID && P.SHEET_ID !== SpreadsheetApp.getActiveSpreadsheet().getId()) warn.push('SHEET_ID が別のスプレッドシートを指しています');
  // LINEトークンの確認
  if (P.LINE_TOKEN) {
    try {
      const r = UrlFetchApp.fetch('https://api.line.me/v2/bot/info', { headers: { Authorization: 'Bearer ' + P.LINE_TOKEN }, muteHttpExceptions: true });
      if (r.getResponseCode() === 200) ok.push('LINEボット：' + JSON.parse(r.getContentText()).displayName);
      else ng.push('LINE_TOKEN が無効です（' + r.getResponseCode() + '）');
    } catch (e) { ng.push('LINEに接続できません：' + e.message); }
  }
  // 帳票のシート
  const missing = APP_FORMS_.filter(f => !ss.getSheetByName(f.sheet)).map(f => f.sheet);
  if (missing.length) warn.push('見つからない帳票シート：' + missing.join('、'));
  else ok.push('帳票シート：' + APP_FORMS_.length + '件すべてあり');
  // トリガー
  const tr = ScriptApp.getProjectTriggers();
  if (!tr.length) warn.push('トリガーが1つもありません（メール取り込み・毎日の通知などが自動で動きません）');
  else ok.push('トリガー ' + tr.length + '件：' + tr.map(t => t.getHandlerFunction()).join('、'));
  const missingFn = tr.map(t => t.getHandlerFunction()).filter(fn => typeof globalThis[fn] !== 'function');
  if (missingFn.length) ng.push('トリガーの関数が見つかりません：' + missingFn.join('、'));
  // ウェブアプリ
  const url = ScriptApp.getService().getUrl();
  if (url) ok.push('ウェブアプリURL：' + url); else ng.push('ウェブアプリとしてデプロイされていません');

  const html = '<div style="font:14px/1.7 sans-serif">' +
    (ng.length ? '<h3 style="color:#c62f22;margin:.2em 0">要対応</h3><ul>' + ng.map(x => '<li>' + x + '</li>').join('') + '</ul>' : '') +
    (warn.length ? '<h3 style="color:#a9741a;margin:.2em 0">確認</h3><ul>' + warn.map(x => '<li>' + x + '</li>').join('') + '</ul>' : '') +
    '<h3 style="color:#2f6b4f;margin:.2em 0">OK</h3><ul>' + ok.map(x => '<li style="word-break:break-all">' + x + '</li>').join('') + '</ul></div>';
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(560).setHeight(480), '動作チェック' + (ng.length ? '（要対応 ' + ng.length + '件）' : ''));
}


/***************************************************************
 * ★ 出退勤（アプリの打刻）＝ LINE出退勤ボットと同じ動き
 *  打刻用スプレッドシート（LINE出退勤ボットと同じもの）に、ボットと同じ書き方で記録する
 *   ・ログ（スタッフ）／利用者ログ（利用者）… userid / name / log / timestamp
 *   ・現在の出勤状況／現在の出勤状況利用者 … 出勤中・離席中の一覧
 *   ・「氏名出勤簿」シート（テンプレート1＝スタッフ／テンプレート2＝利用者）
 *       11〜41行目：A日付 B曜日 C出勤 D退勤 E勤務 F休憩 G面談 H利用 I往 J復 K欠/有 L備考 M印影
 *   ・時刻はボットと同じく15分単位（出勤は切り上げ、退勤は切り捨て）
 *   ・退勤時に出勤簿のPDFをドライブへ保存（利用者は印影も押す）
 *  位置などの詳細は、このスプレッドシートの「打刻記録」シートに残す
 *  スクリプトプロパティ：
 *    ATTEND_LOG_SS_ID … 打刻用スプレッドシートのID（未設定＝本番の出退勤スプレッドシート）
 *                        テストでは、出退勤スプレッドシートのコピーのIDを入れると安全に全部試せる
 *    （ATTEND_LOG_SS_ID が未設定で LINE_MUTE=1 のときは「打刻ログ（テスト）」にだけ書く）
 *    ATTEND_PDF_FOLDER_ID / ATTEND_STAMP_FOLDER_ID … 出勤簿PDF／印影のフォルダ（未設定＝ボットと同じ）
 *    OFFICE_GEO / OFFICE_RADIUS_M … 事業所の位置と半径
 ***************************************************************/
const ATTEND_LOG_SS_DEFAULT_ = '1eN03USV4Qh0DGTiPi703ZceB3iQUi7ObQGdZea9SccU';
const ATTEND_PDF_FOLDER_DEFAULT_ = '1Z41Qht4OEge3CTWfjJunFV-PnWJ1lGZv';
const ATTEND_STAMP_FOLDER_DEFAULT_ = '1Mjx6BfT48kkQeAvhC46m9oZD88VH-NZ_';
const ATTEND_PICKUPS_ = ['往復', '往', '復', '無し'];

function appAttendTest_() { return !prop_('ATTEND_LOG_SS_ID') && prop_('LINE_MUTE') === '1'; }
let ATT_SS_ = null;
function appPunchSS_() { return ATT_SS_ || (ATT_SS_ = SpreadsheetApp.openById(prop_('ATTEND_LOG_SS_ID', ATTEND_LOG_SS_DEFAULT_))); }

function appAttendTestSheet_() {
  const ss = getSS_();
  let sh = ss.getSheetByName('打刻ログ（テスト）');
  if (!sh) { sh = ss.insertSheet('打刻ログ（テスト）'); sh.appendRow(['userid', 'name', 'log', 'timestamp']); }
  return sh;
}
/** 読むログ（スタッフの「ログ」と「利用者ログ」の両方） */
function appAttendLogSheets_() {
  if (appAttendTest_()) return [appAttendTestSheet_()];
  const ss = appPunchSS_();
  return ['ログ', '利用者ログ'].map(n => ss.getSheetByName(n)).filter(Boolean);
}
function appAttendLogFor_(type) {
  if (appAttendTest_()) return appAttendTestSheet_();
  const sh = appPunchSS_().getSheetByName(type === '利用者' ? '利用者ログ' : 'ログ');
  if (!sh) throw new Error('打刻用スプレッドシートに「' + (type === '利用者' ? '利用者ログ' : 'ログ') + '」シートがありません');
  return sh;
}

function appAttendDetailSheet_() {
  const ss = getSS_();
  let sh = ss.getSheetByName('打刻記録');
  if (!sh) {
    sh = ss.insertSheet('打刻記録');
    sh.appendRow(['日時', 'LINEユーザーID', '氏名', '所属区分', '打刻', '緯度', '経度', '精度(m)', '事業所からの距離(m)', '判定', 'メモ']);
    sh.setFrozenRows(1);
  }
  return sh;
}

/** ログを読む（各シートの新しい方から最大 n 行） */
function appAttendReadLog_(n) {
  const out = [];
  appAttendLogSheets_().forEach(sh => {
    const last = sh.getLastRow();
    if (last < 2) return;
    const cnt = Math.min(n || 3000, last - 1);
    sh.getRange(last - cnt + 1, 1, cnt, Math.min(5, Math.max(4, sh.getLastColumn()))).getValues().forEach(r => {
      const t = r[3] instanceof Date ? r[3] : new Date(String(r[3]).replace(' ', 'T'));
      if (!isNaN(t.getTime()) && r[2]) out.push({ id: String(r[0] || '').trim(), name: String(r[1] || '').trim(), log: String(r[2]).trim(), t, src: String(r[4] || '') });
    });
  });
  return out.sort((a, b) => a.t - b.t);
}

const appYmd_ = d => Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM-dd');
const appHm_ = d => Utilities.formatDate(d, 'Asia/Tokyo', 'HH:mm');

/** 1人1日分のログ → 出勤・退勤・離席時間などにまとめる */
function appAttendSummarize_(logs, nowMs) {
  logs = logs.slice().sort((a, b) => a.t - b.t);
  const o = { in: null, out: null, pickup: '', tele: false, awayMin: 0, away: false, notes: [], logs: [] };
  let awayFrom = null;
  logs.forEach(x => {
    o.logs.push({ time: appHm_(x.t), log: x.log });
    if (/^【連絡】/.test(x.log)) { o.notes.push(x.log.replace(/^【連絡】/, '')); return; }
    if (/出勤|テレワーク/.test(x.log)) {
      if (!o.in) o.in = x.t;
      if (/テレワーク/.test(x.log)) o.tele = true;
      const m = x.log.match(/送迎[:：]([^）)]+)/); if (m) o.pickup = m[1];
      o.out = null;
    } else if (/退勤/.test(x.log)) { if (awayFrom) { o.awayMin += (x.t - awayFrom) / 60000; awayFrom = null; } o.out = x.t; }
    else if (/離席/.test(x.log)) awayFrom = x.t;
    else if (/着席/.test(x.log)) { if (awayFrom) { o.awayMin += (x.t - awayFrom) / 60000; awayFrom = null; } }
  });
  o.away = !!awayFrom && !o.out;
  if (awayFrom && !o.out) o.awayMin += ((nowMs || Date.now()) - awayFrom) / 60000;
  const end = o.out || (o.in ? new Date(nowMs || Date.now()) : null);
  o.workMin = o.in && end ? Math.max(0, Math.round((end - o.in) / 60000 - o.awayMin)) : 0;
  o.state = !o.in ? (o.notes.length ? 'notice' : 'none') : o.out ? 'out' : o.away ? 'away' : 'in';
  o.inTime = o.in ? appHm_(o.in) : ''; o.outTime = o.out ? appHm_(o.out) : '';
  o.awayMin = Math.round(o.awayMin);
  delete o.in; delete o.out;
  return o;
}

/** 打刻用スプレッドシートの「メンバー」での本人（A:LINE ID / B:氏名 / C:所属 / D:事業所名 / E:入所日） */
function appPunchMember_(me, create) {
  const fallbackType = (me.role === 'member' || me.kubun === '利用者') ? '利用者' : 'スタッフ';
  if (appAttendTest_()) return { name: me.name, type: fallbackType };
  const sh = appPunchSS_().getSheetByName('メンバー');
  if (sh && sh.getLastRow() >= 2) {
    const v = sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues();
    const r = v.find(x => String(x[0]).trim() === me.userId);
    // 利用者かスタッフかは「スタッフ一覧」の所属区分を優先（メンバーの所属が古いまま残っていても間違えない）
    if (r) return { name: String(r[1] || me.name).trim(), type: me.kubun ? fallbackType : (String(r[2] || fallbackType).trim() === '利用者' ? '利用者' : 'スタッフ') };
  }
  if (create && sh && me.userId) sh.appendRow([me.userId, me.name, fallbackType]);
  return { name: me.name, type: fallbackType };
}

/** 自分の今日の状況と、最近の記録 */
function appAttendMe_(me) {
  const pm = appPunchMember_(me, false);
  const logs = appAttendReadLog_(3000).filter(x => x.id === me.userId);
  const today = appYmd_(new Date());
  const byDay = {};
  logs.forEach(x => { const d = appYmd_(x.t); (byDay[d] = byDay[d] || []).push(x); });
  const days = Object.keys(byDay).sort().reverse().slice(0, 14).map(d => Object.assign({ date: d }, appAttendSummarize_(byDay[d])));
  const t = days[0] && days[0].date === today ? days.shift() : Object.assign({ date: today }, appAttendSummarize_([]));
  const lastPick = (logs.filter(x => /送迎[:：]/.test(x.log)).pop() || { log: '' }).log.match(/送迎[:：]([^）)]+)/);
  let book = false;
  if (!appAttendTest_()) { try { book = !!appBookSheet_(pm.name); } catch (e) {} }
  return {
    name: pm.name || me.name, kubun: me.kubun || '', member: pm.type === '利用者',
    today: t, recent: days, lastPickup: lastPick ? lastPick[1] : '往復', book,
    office: !!prop_('OFFICE_GEO'), test: appAttendTest_()
  };
}

/** 2点間の距離（m） */
function appGeoDist_(a, b) {
  const R = 6371000, rad = x => x * Math.PI / 180;
  const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

/* ---- 出勤簿シートの操作（LINE出退勤ボットと同じ） ---- */
const appRound15_ = (d, up) => { const ms = 15 * 60 * 1000; return new Date((up ? Math.ceil : Math.floor)(d.getTime() / ms) * ms); };
function appBookSheet_(name) { return appPunchSS_().getSheetByName(name + '出勤簿'); }
function appBookRow_(book, date) {
  const key = Utilities.formatDate(date, 'Asia/Tokyo', 'MM/dd');
  const dates = book.getRange('A11:A41').getValues().flat().map(d => d instanceof Date ? Utilities.formatDate(d, 'Asia/Tokyo', 'MM/dd') : String(d).trim().replace(/^(\d)\//, '0$1/').replace(/\/(\d)$/, '/0$1'));
  const i = dates.indexOf(key);
  return i >= 0 ? i + 11 : 0;
}
function appBookCreate_(name, type, userId) {
  const ss = appPunchSS_();
  const tpl = ss.getSheetByName(type === '利用者' ? 'テンプレート2' : 'テンプレート1');
  if (!tpl) return null;
  const sh = tpl.copyTo(ss);
  sh.setName(name + '出勤簿');
  sh.getRange('C3').setValue(name + ' 出勤簿');
  if (type === '利用者' && userId) {
    const m = ss.getSheetByName('メンバー');
    const r = m ? m.getDataRange().getValues().find(x => x[0] === userId) : null;
    if (r) { sh.getRange('L2').setValue(r[3] || ''); sh.getRange('K4').setValue(r[4] || ''); }
  }
  return sh;
}
function appBookStatus_(book, date) {
  const row = book ? appBookRow_(book, date) : 0;
  if (!row) return { row: 0, hasIn: false, hasOut: false };
  const v = book.getRange(row, 3, 1, 2).getValues()[0];
  return { row, hasIn: v[0] !== '' && v[0] != null, hasOut: v[1] !== '' && v[1] != null };
}
function appStatusSheet_(type) { return appPunchSS_().getSheetByName(type === '利用者' ? '現在の出勤状況利用者' : '現在の出勤状況'); }
function appStatusRow_(sh, userId) {
  if (!sh) return 0;
  const v = sh.getDataRange().getValues();
  const i = v.findIndex(r => String(r[0]).trim() === userId);
  return i >= 0 ? i + 1 : 0;
}
function appBookFormulas_(book, row) {
  book.getRange('E' + row).setFormula('=IF(AND(C' + row + '<>"", D' + row + '<>""), ROUND((D' + row + ' - C' + row + ') * 24 - F' + row + ' - G' + row + ', 2), "")');
  book.getRange('H' + row).setFormula('=IF(AND(ISNUMBER(E' + row + '), ISNUMBER(F' + row + '), ISNUMBER(G' + row + ')), E' + row + ' + F' + row + ' + G' + row + ', "")');
}
/** 利用者の退勤：印影を押し、休憩（1−面談）を入れる */
function appBookCheckoutMember_(book, row, name) {
  try {
    const parent = DriveApp.getFolderById(prop_('ATTEND_STAMP_FOLDER_ID', ATTEND_STAMP_FOLDER_DEFAULT_));
    const sub = parent.getFoldersByName(name);
    if (sub.hasNext()) {
      const fs = sub.next().getFilesByName(name + '印影.png');
      if (fs.hasNext()) book.getRange('M' + row).setFormula('=IMAGE("https://drive.google.com/uc?export=view&id=' + fs.next().getId() + '", 1)');
    }
  } catch (e) { Logger.log('印影：' + e.message); }
  let g = book.getRange('G' + row).getValue();
  if (g === '' || g == null) { g = 0; book.getRange('G' + row).setValue(0); }
  const f = book.getRange('F' + row).getValue();
  if (f === '' || f == null) book.getRange('F' + row).setValue(1.0 - Number(g));
  appBookFormulas_(book, row);
}
/** 出勤簿のPDFをドライブへ（ボットと同じフォルダ：年月 / スタッフ・利用者 / 氏名） */
function appBookPdf_(book, name, type, ym, suffix) {
  const ss = appPunchSS_();
  SpreadsheetApp.flush();
  const url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=pdf&size=A4&portrait=true&fitw=true&sheetnames=false&printtitle=false&pagenumbers=false&gridlines=false&fzr=false&gid=' + book.getSheetId();
  const now = new Date();
  const fileName = book.getName() + '_' + (suffix || Utilities.formatDate(now, 'Asia/Tokyo', 'yyyyMMdd'));
  const blob = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } }).getBlob().setName(fileName);
  const root = DriveApp.getFolderById(prop_('ATTEND_PDF_FOLDER_ID', ATTEND_PDF_FOLDER_DEFAULT_));
  const month = getOrCreateFolder(root, ym || Utilities.formatDate(now, 'Asia/Tokyo', 'yyyyMM'));
  const folder = getOrCreateFolder(getOrCreateFolder(month, type === '利用者' ? '利用者' : 'スタッフ'), name);
  const old = folder.getFilesByName(fileName); while (old.hasNext()) old.next().setTrashed(true);
  return folder.createFile(blob).getUrl();
}

/** 打刻する  punch = { kind: in|tele|out|away|back|late|absent|early|mendan, pickup, reason, hours, lat, lng, acc, qr } */
function appAttendPunch_(me, punch) {
  const kind = String(punch.kind || '');
  const reason = String(punch.reason || '').replace(/[（）()]/g, '').trim().slice(0, 40) || 'その他';
  const test = appAttendTest_();
  // 位置・QRの判定
  const lat = Number(punch.lat), lng = Number(punch.lng), acc = Math.round(Number(punch.acc) || 0);
  let dist = '', judge = '位置なし';
  const office = String(prop_('OFFICE_GEO')).split(',').map(Number);
  if (lat && lng) {
    if (office.length === 2 && office.every(x => !isNaN(x) && x)) {
      dist = appGeoDist_(office, [lat, lng]);
      const radius = Number(prop_('OFFICE_RADIUS_M', 300)) || 300;
      judge = dist <= radius + Math.min(acc, 200) ? '事業所' : '事業所の外';
    } else judge = '位置あり';
  }
  if (kind === 'tele') judge = 'テレワーク';
  if (punch.kiosk) judge = '受付端末';
  if (punch.qr) {
    const tk = prop_('OFFICE_QR_TOKEN');
    if (!tk || String(punch.qr) !== tk) throw new Error('このQRコードは使えません（新しいQRコードに替わっています）。事業所に貼ってある最新のQRコードを読み取ってください');
    judge = 'QR確認' + (judge === '事業所の外' ? '（位置は事業所の外）' : '');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  let log = '', pdf = '', msg = '';
  try {
    const pm = appPunchMember_(me, !test);
    const member = pm.type === '利用者';
    const now = new Date();
    const stamp = d => Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss');
    const logSh = appAttendLogFor_(pm.type);
    const book = test ? null : appBookSheet_(pm.name);
    if (book) appBookEnsureMonth_(book, pm.name, pm.type);
    const st = appBookStatus_(book, now);
    // テスト時は、ログから今日の状態を見る
    const todayLogs = appAttendReadLog_(300).filter(x => x.id === me.userId && appYmd_(x.t) === appYmd_(now));
    const sum = appAttendSummarize_(todayLogs);
    const hasIn = test ? !!sum.inTime : st.hasIn, hasOut = test ? sum.state === 'out' : st.hasOut;

    if (kind === 'in' || kind === 'tele') {
      if (hasOut) throw new Error('本日はすでに退勤済みのため、出勤の打刻はできません。修正が必要なときは管理者に伝えてください');
      if (hasIn) throw new Error('本日はすでに出勤の記録があります');
      const act = kind === 'tele' ? 'テレワーク' : 'オフィス出勤';
      const pk = ATTEND_PICKUPS_.indexOf(punch.pickup) >= 0 ? punch.pickup : '無し';
      const t = appRound15_(now, true);
      log = member ? act + '（送迎:' + pk + '）' : act;
      logSh.appendRow([me.userId, pm.name, log, stamp(t)]);
      if (!test) {
        const ssh = appStatusSheet_(pm.type);
        if (ssh) {
          const r = appStatusRow_(ssh, me.userId); if (r) ssh.deleteRow(r);
          ssh.appendRow([me.userId, '=IFERROR(VLOOKUP("' + me.userId + '",\'メンバー\'!A:B, 2, FALSE), "' + pm.name + '")', '', appHm_(t), '出勤中', act]);
        }
        const bk = book || appBookCreate_(pm.name, pm.type, me.userId);
        const row = bk ? appBookRow_(bk, t) : 0;
        if (row) {
          bk.getRange('C' + row).setValue(appHm_(t));
          if (member && (pk === '往復' || pk === '往')) bk.getRange(row, 9).setValue('〇');
          if (member && (pk === '往復' || pk === '復')) bk.getRange(row, 10).setValue('〇');
        }
      }
      msg = (kind === 'tele' ? 'テレワーク' : '出勤') + 'を ' + appHm_(t) + ' で記録しました';
    } else if (kind === 'out') {
      if (!hasIn) throw new Error('まだ本日の出勤の記録がありません');
      if (hasOut) throw new Error('本日はすでに退勤済みです');
      const t = appRound15_(now, false);
      log = '退勤';
      if (!test && member && book && st.row) appBookCheckoutMember_(book, st.row, pm.name);
      logSh.appendRow([me.userId, pm.name, log, stamp(t)]);
      if (!test) {
        const ssh = appStatusSheet_(pm.type);
        const r = appStatusRow_(ssh, me.userId); if (r) ssh.deleteRow(r);
        if (book && st.row) {
          book.getRange('D' + st.row).setValue(appHm_(t));
          try { pdf = appBookPdf_(book, pm.name, pm.type); } catch (e) { Logger.log('出勤簿PDF：' + e.message); }
        }
      }
      msg = '退勤を ' + appHm_(t) + ' で記録しました。おつかれさまでした';
    } else if (kind === 'away' || kind === 'back') {
      log = kind === 'away' ? '離席' : '着席';
      if (!test) {
        const ssh = appStatusSheet_(pm.type);
        const r = appStatusRow_(ssh, me.userId);
        if (!r) throw new Error('出勤中ではありません');
        ssh.getRange(r, 5).setValue(kind === 'away' ? '離席中' : '出勤中');
        ssh.getRange(r, 1, 1, ssh.getLastColumn()).setBackground(kind === 'away' ? '#C0C0C0' : null);
      }
      logSh.appendRow([me.userId, pm.name, log, stamp(now)]);
      msg = log + 'しました';
    } else if (kind === 'late' || kind === 'absent' || kind === 'early') {
      const type = { late: '遅延', absent: '欠席', early: '早退' }[kind];
      log = '【連絡】' + type + '（理由：' + reason + '）';
      logSh.appendRow([me.userId, pm.name, log, stamp(now)]);
      try {
        let sg = [];
        try { const wd = APP_WDAY_[Number(Utilities.formatDate(now, 'Asia/Tokyo', 'u')) % 7]; sg = appSougeiRows_().filter(x => x.on && x.days.indexOf(wd) >= 0 && appNameKey_(x.name) === appNameKey_(pm.name)); } catch (e) {}
        sendAdminFlex_('📢' + type + 'の連絡：' + pm.name + 'さん（' + reason + '）', flexCard_({ title: type + 'の連絡', icon: '📢', color: kind === 'absent' ? FLEX_C_.warn : FLEX_C_.info,
          secs: [{ title: pm.name + ' さん（' + pm.type + '）', items: [{ t: '理由：' + reason, s: Utilities.formatDate(now, 'Asia/Tokyo', 'M/d H:mm') + ' に連絡' }] }]
            .concat(sg.length && kind !== 'late' ? [{ title: '今日の送迎の確認を', color: FLEX_C_.warn, items: sg.map(x => ({ t: x.time + '　' + x.kind + (x.place ? '（' + x.place + '）' : ''), s: '担当：' + (x.staff || '未設定') })) }] : []),
          buttons: [{ label: '出退勤の一覧', go: 'adattend' }].concat(sg.length ? [{ label: '今日の送迎', go: 'sougei' }] : []) }),
          '📢【' + type + 'の連絡】\n' + pm.name + 'さん（' + pm.type + '）\n理由：' + reason);
      } catch (e) {}
      msg = '管理者に「' + type + '」の連絡を送りました';
    } else if (kind === 'mendan') {
      const h = Number(punch.hours);
      if ([0.25, 0.5, 0.75, 1].indexOf(h) < 0) throw new Error('面談の時間を選んでください');
      if (!test) {
        const bk = book || appBookCreate_(pm.name, pm.type, me.userId);
        const row = bk ? appBookRow_(bk, now) : 0;
        if (!row) throw new Error('出勤簿に今日の行が見つかりません');
        bk.getRange('G' + row).setValue(h);
        bk.getRange('F' + row).setValue(1.0 - h);
        appBookFormulas_(bk, row);
      }
      log = '面談 ' + h + '時間';
      msg = '面談 ' + h + '時間を記録しました';
    } else throw new Error('打刻の種類が不明です');

    if (log && kind !== 'mendan') appAttendDetailSheet_().appendRow([now, me.userId, pm.name, pm.type, log, lat || '', lng || '', acc || '', dist, judge, kind === 'late' || kind === 'absent' || kind === 'early' ? reason : '']);
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  const res = appAttendMe_(me);
  res.punched = { log, judge, dist, pdf, message: msg };
  return res;
}

/* ---- 出勤簿を見る・直す ---- */
const BOOK_COLS_ = ['日付', '曜日', '出勤', '退勤', '勤務', '休憩', '面談', '利用', '往', '復', '欠/有', '備考'];
function appBookList_() {
  if (appAttendTest_()) throw new Error('テストモード（LINE_MUTE=1）では出勤簿を表示できません。スクリプトプロパティ ATTEND_LOG_SS_ID に出退勤スプレッドシート（またはそのコピー）のIDを入れてください');
  const ss = appPunchSS_();
  const types = {};
  const m = ss.getSheetByName('メンバー');
  if (m && m.getLastRow() >= 2) m.getRange(2, 1, m.getLastRow() - 1, 3).getValues().forEach(r => { if (r[1]) types[String(r[1]).trim()] = String(r[2] || '').trim(); });
  const books = ss.getSheets().filter(sh => /出勤簿$/.test(sh.getName())).map(sh => { const name = sh.getName().replace(/出勤簿$/, '').trim(); return { name, type: types[name] === '利用者' ? '利用者' : 'スタッフ', ym: appBookMonth_(sh) }; });
  books.forEach(b => b.kana = appKana_(b.name));
  books.sort((a, b) => (a.kana || a.name).localeCompare(b.kana || b.name, 'ja'));
  return { books, month: Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM'), auto: ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'appBookMonthlyRollover') };
}
function appBook_(name, me) {
  if (me.role !== 'admin') {
    const pm = appPunchMember_(me, false);
    if (pm.name !== name) throw new Error('自分の出勤簿だけ見られます');
  }
  if (appAttendTest_()) throw new Error('テストモード（LINE_MUTE=1）では出勤簿を表示できません');
  const book = appBookSheet_(name);
  if (!book) throw new Error(name + 'さんの出勤簿はまだありません（最初の出勤で作られます）');
  const layout = appBookLayout_(book);
  const top = book.getRange('A1:N9').getDisplayValues();
  const rows = book.getRange('A11:M41').getDisplayValues();
  const fm = book.getRange(layout === 'member' ? 'M11:M41' : 'J11:J41').getFormulas().map(r => !!r[0]);
  return {
    name, layout, month: top[1][0], ym: appBookMonth_(book), title: top[2][2],
    rows: rows.map((r, i) => ({ row: i + 11, cells: r.slice(0, 12), stamp: fm[i] || !!r[layout === 'member' ? 12 : 9] })).filter(x => x.cells[0]),
    admin: me.role === 'admin'
  };
}
function appBookEdit_(name, row, data) {
  row = Number(row);
  if (row < 11 || row > 41) throw new Error('行が正しくありません');
  const book = appBookSheet_(name);
  if (!book) throw new Error('出勤簿が見つかりません');
  const member = appBookLayout_(book) === 'member';
  // 利用者（テンプレート2）と スタッフ（テンプレート1）で列が違う
  const cols = member ? { start: 'C', end: 'D', rest: 'F', mendan: 'G', ou: 'I', fuku: 'J', mark: 'K', note: 'L' }
                      : { start: 'C', end: 'D', rest: 'F', note: 'I' };
  const before = book.getRange('A' + row + ':L' + row).getDisplayValues()[0];
  Object.keys(cols).forEach(k => {
    if (!(k in data)) return;
    let v = data[k];
    if (k === 'ou' || k === 'fuku') v = v ? '〇' : '';
    if ((k === 'rest' || k === 'mendan') && v !== '' && v != null) v = Number(v);
    book.getRange(cols[k] + row).setValue(v == null ? '' : v);
  });
  if (member) appBookFormulas_(book, row);
  SpreadsheetApp.flush();
  try {
    const ss = getSS_();
    let lg = ss.getSheetByName('アプリ修正ログ');
    if (!lg) { lg = ss.insertSheet('アプリ修正ログ'); lg.appendRow(['日時', 'シート', '行', '修正前', '修正後', '修正した人']); }
    lg.appendRow([new Date(), name + '出勤簿', row, before.join(' | '), book.getRange('A' + row + ':L' + row).getDisplayValues()[0].join(' | '), '管理者']);
  } catch (e) {}
  return { message: '出勤簿を直しました' };
}

/* ---- 出勤簿の月替わり ---- */
/** 利用者用（テンプレート2：I10＝往）か、スタッフ用（テンプレート1）か */
function appBookLayout_(book) { return String(book.getRange('I10').getDisplayValue()).trim() === '往' ? 'member' : 'staff'; }
/** 出勤簿の月（A2）→ yyyy-MM */
function appBookMonth_(book) {
  const v = book.getRange('A2').getValue();
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM');
  const m = String(v).match(/(\d{4})\D+(\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) : '';
}
/** 1枚の出勤簿を、指定の月（yyyy-MM）にする。前の月の分はPDFで残してから消す */
function appBookRolloverSheet_(book, ym, name, type) {
  const old = appBookMonth_(book);
  const layout = appBookLayout_(book);
  const isTpl = /^テンプレート/.test(book.getName());
  // 前の月の出勤簿をPDFで残す（月のフォルダに「_yyyyMM月分」）
  if (!isTpl && old && old !== ym) {
    try { appBookPdf_(book, name, type, old.replace('-', ''), old.replace('-', '') + '月分'); } catch (e) { Logger.log('月末PDF：' + e.message); }
  }
  // 残業の集計用に、時刻と休憩を控えておく（残業管理.gs）
  if (!isTpl && old && old !== ym && layout === 'staff') { try { otKeep_(book, name); } catch (e) { Logger.log('残業用控え：' + e.message); } }
  const [Y, M] = ym.split('-').map(Number);
  const days = new Date(Y, M, 0).getDate();
  book.getRange('A2').setValue(new Date(Y, M - 1, 1));
  const wd = '日月火水木金土';
  const ab = [];
  for (let i = 0; i < 31; i++) {
    if (i < days) { const d = new Date(Y, M - 1, i + 1); ab.push([d, wd[d.getDay()]]); } else ab.push(['', '']);
  }
  book.getRange('A11:B41').setValues(ab);
  book.getRange('A11:A41').setNumberFormat('M/d');
  // 記入欄は、数式だけ残して空にする
  const width = layout === 'member' ? 11 : 8; // C〜M ／ C〜J
  const rng = book.getRange(11, 3, 31, width);
  rng.setValues(rng.getFormulas().map(r => r.map(f => f || '')));
  if (layout === 'member') {
    const e = [], h = [];
    for (let r = 11; r <= 41; r++) {
      e.push(['=IF(AND(C' + r + '<>"", D' + r + '<>""), ROUND((D' + r + ' - C' + r + ') * 24 - F' + r + ' - G' + r + ', 2), "")']);
      h.push(['=IF(AND(ISNUMBER(E' + r + '), ISNUMBER(F' + r + '), ISNUMBER(G' + r + ')), E' + r + ' + F' + r + ' + G' + r + ', "")']);
    }
    book.getRange('E11:E41').setFormulas(e);
    book.getRange('H11:H41').setFormulas(h);
  }
  // 上の集計欄（数式でないものだけ空に）
  (layout === 'member' ? ['C5', 'C6', 'C7', 'E5', 'E6', 'E7', 'G5', 'G6', 'G7'] : ['C6', 'C7', 'C8', 'E6', 'E7', 'E8'])
    .forEach(a => { const c = book.getRange(a); if (!c.getFormula()) c.setValue(''); });
}
/** 打刻の前に：出勤簿が前の月のままなら、今月に切り替える */
function appBookEnsureMonth_(book, name, type) {
  const cur = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM');
  const m = appBookMonth_(book);
  if (m && m < cur) appBookRolloverSheet_(book, cur, name, type);
}
/** 全員の出勤簿とテンプレートを、指定の月にする（すでにその月のものはそのまま） */
function appBookRolloverAll_(ym) {
  ym = /^\d{4}-\d{2}$/.test(ym || '') ? ym : Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM');
  if (appAttendTest_()) throw new Error('テストモード（LINE_MUTE=1）では切り替えられません。ATTEND_LOG_SS_ID を設定してください');
  const ss = appPunchSS_();
  const types = {};
  const m = ss.getSheetByName('メンバー');
  if (m && m.getLastRow() >= 2) m.getRange(2, 1, m.getLastRow() - 1, 3).getValues().forEach(r => { if (r[1]) types[String(r[1]).trim()] = String(r[2] || '').trim(); });
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  let done = 0, skip = 0;
  const t0 = Date.now();
  try {
    ss.getSheets().forEach(sh => {
      const n = sh.getName();
      if (!/出勤簿(_\d+)?$/.test(n) && n !== 'テンプレート1' && n !== 'テンプレート2') return;
      if (appBookMonth_(sh) === ym) { skip++; return; }
      if (Date.now() - t0 > 300000) return; // 実行時間の上限が近いときは、残りは次回
      const name = n.replace(/出勤簿(_\d+)?$/, '').trim();
      appBookRolloverSheet_(sh, ym, name, types[name] === '利用者' || appBookLayout_(sh) === 'member' ? '利用者' : 'スタッフ');
      done++;
    });
  } finally { lock.releaseLock(); }
  const left = ss.getSheets().filter(sh => (/出勤簿(_\d+)?$/.test(sh.getName())) && appBookMonth_(sh) !== ym).length;
  return { done, skip, left, ym, message: ym.replace('-', '年') + '月に切り替えました（' + done + '件）' + (left ? '。残り ' + left + '件はもう一度押してください' : '') };
}
/** 時間トリガー用：毎月1日に自動で今月へ */
function appBookMonthlyRollover() {
  try { appBookRolloverAll_(); } catch (e) { Logger.log('出勤簿の月替わり：' + e.message); }
  try { appJigaiBuild_(Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM')); } catch (e) { Logger.log('施設外の月替わり：' + e.message); }
  try { appJigaiSheetBuild_(Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM')); } catch (e) { Logger.log('タイムシートの月替わり：' + e.message); }
}
/** メニュー用：毎月1日 0時台に自動で切り替えるトリガーを作る */
function appSetupBookTrigger() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'appBookMonthlyRollover').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('appBookMonthlyRollover').timeBased().onMonthDay(1).atHour(0).nearMinute(10).create();
  try { SpreadsheetApp.getUi().alert('毎月1日の0時台に、出勤簿を新しい月に切り替えるように設定しました。'); } catch (e) {}
}
function appBookPdfMake_(name) {
  const book = appBookSheet_(name);
  if (!book) throw new Error('出勤簿が見つかりません');
  const types = appBookList_().books.reduce((o, b) => (o[b.name] = b.type, o), {});
  return { url: appBookPdf_(book, name, types[name] || 'スタッフ'), message: 'PDFを保存しました' };
}

/** 管理者：1日分の全員の出退勤 */
function appAttendDay_(dateStr) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : appYmd_(new Date());
  const logs = appAttendReadLog_(4000).filter(x => appYmd_(x.t) === date);
  const users = appCached_('users', appUserMap_);
  const by = {};
  logs.forEach(x => { const k = x.id || x.name; (by[k] = by[k] || { id: x.id, name: x.name, logs: [] }).logs.push(x); });
  // 打刻記録（アプリ打刻）の位置判定
  const det = appAttendDetailSheet_();
  const flags = {};
  if (det.getLastRow() >= 2) {
    const n = Math.min(1500, det.getLastRow() - 1);
    det.getRange(det.getLastRow() - n + 1, 1, n, 10).getValues().forEach(r => {
      if (!(r[0] instanceof Date) || appYmd_(r[0]) !== date) return;
      if (r[9] === '位置なし' || /事業所の外/.test(String(r[9]))) (flags[r[1]] = flags[r[1]] || []).push(appHm_(r[0]) + ' ' + r[4] + '：' + r[9] + (r[8] !== '' ? '（' + r[8] + 'm）' : ''));
    });
  }
  const today = date === appYmd_(new Date());
  const rows = Object.keys(by).map(k => {
    const u = users[by[k].id] || {};
    const s = appAttendSummarize_(by[k].logs, today ? Date.now() : new Date(date + 'T23:59:59+09:00').getTime());
    return Object.assign({ name: u.name || by[k].name, kubun: u.kubun || '', flags: flags[by[k].id] || [], noOut: !today && (s.state === 'in' || s.state === 'away') }, s);
  }).sort((a, b) => (a.kubun === '利用者') - (b.kubun === '利用者') || String(a.inTime || '99').localeCompare(String(b.inTime || '99')));
  const cnt = st => rows.filter(r => r.state === st).length;
  return { date, rows, counts: { in: cnt('in') + cnt('away'), out: cnt('out'), notice: cnt('notice') }, office: !!prop_('OFFICE_GEO'), test: appAttendTest_() };
}

/** 管理者：事業所の位置を設定（アプリで今いる場所） */
function appAttendSetOffice_(lat, lng, radius) {
  if (!lat || !lng) throw new Error('位置が取れませんでした');
  PROPS_.setProperty('OFFICE_GEO', lat.toFixed(6) + ',' + lng.toFixed(6));
  if (radius) PROPS_.setProperty('OFFICE_RADIUS_M', String(Math.round(radius)));
  return { message: '事業所の位置を設定しました' };
}


/***************************************************************
 * ★ 実績記録のチェック（紙の「就労継続支援提供実績記録」の写真 → 読み取り → 照合）
 *  ・写真を Gemini で読み取り、日ごとの開始・終了・時間・送迎・確認印を取り出す
 *  ・用紙の中の計算（利用時間＝終了−開始、勤務＝利用−休憩）と確認印の漏れを確認
 *  ・アプリの打刻（利用者ログ）と支援経過記録と突き合わせて、違う日を出す
 *  スクリプトプロパティ：
 *    GEMINI_API_KEY … Gemini API キー（課金を有効にしたプロジェクトのキー推奨）
 *    GEMINI_MODEL   … 使うモデル（既定 gemini-2.5-flash）
 *    JISSEKI_TOLERANCE_MIN … 打刻との時刻差の許容（分、既定 15）
 ***************************************************************/
const JISSEKI_PROMPT_ = [
  'この画像は日本の障害福祉サービス「就労継続支援提供実績記録」（1人1か月分）の手書き用紙です。',
  '表を1日ずつ正確に読み取り、次のJSONだけを返してください。説明文は不要です。',
  '{',
  ' "office": 事業所名, "name": 利用者名, "year": 西暦年(数値。令和8年=2026), "month": 月(数値),',
  ' "header": { "出勤": 数値|null, "欠席時": 数値|null, "短時間": 数値|null, "往路": 数値|null, "復路": 数値|null, "合計": 数値|null },',
  ' "rows": [ { "day": 日(数値), "wd": "曜日1文字", "absent": "欠"|"短"|"有"|"",',
  '   "start": "HH:MM"|"", "end": "HH:MM"|"", "work": 勤務時間(数値)|null, "rest": 休憩(数値)|null, "mendan": 面談など|null, "use": 利用時間(数値)|null,',
  '   "ou": 送迎の往に記入があるか(true/false), "fuku": 送迎の復に記入があるか(true/false),',
  '   "meal": 食事に記入があるか(true/false), "visit": 訪問支援に記入があるか(true/false), "outside": 施外就労に記入があるか(true/false),',
  '   "note": 備考の文字|"", "stamp": 利用者確認印の欄に印が押されているか(true/false), "unsure": 読み取りに自信がない項目名の配列 } ]',
  '}',
  '注意：',
  '・1日から月末まで、記入のない日も含めて全部の行を返す。「〜」だけの行は start/end を空にする。',
  '・表のいちばん上の行が1日。表の一番下に翌月の「1日」の行が印刷されていることがあるが、上の1日の行は必ず読む。',
  '・時刻は24時間表記（13:30 など）。「8:30〜13:30」は start "08:30", end "13:30"。',
  '・確認印は、いちばん右の「利用者確認印」の欄にある赤い丸い印だけを数える。表の途中（時刻や数字の上）に押された赤い印は「訂正印」なので、確認印として数えない。隣の別の用紙の印も数えない。',
  '・確認印は行からずれて、上下の行の境目にかかって押されていることが多い。印の中心がどの行の高さにあるかで日を決める。開始〜終了の記入がある日には、ふつう確認印がある。記入のある日の近くに、どの日のものとも決めていない印が残っていれば、その日の印とする（記入のない日に印を割り当てない）。',
  '・「欠/短」の欄に「有」（有給）と書かれた日は absent を "有" にする。有給の日は出勤ではない。',
  '・時刻を書き直したときは、消した数字の上や横に小さく正しい数字が書かれていることが多い。その小さい数字を読む（例：「13」を消して上に小さく「13」→ 13:30）。3 と 8 は取り違えやすいので、利用時間と合うほうを選ぶ。',
  '・二重線や横線で消してある文字は読まない。訂正した内容が行からはみ出して下の行の空いている所に書かれていることがある。その場合は元の行の値として扱い、同じ行に2つの値があって決められないときは unsure にその項目名を入れる。',
  '・数字の 0 と送迎欄の ○ を取り違えない。送迎欄の ○ は true。',
  '・「勤務時間」「休憩」「面談など」「利用時間」は、左からこの順に並んだ別々の細い欄。1つの欄に入る数は1つだけ（たいてい1桁、または 0.5 など）。',
  '  「4」と「1」が隣どうしに書かれていても「41」とは読まない。左の欄の 4 が勤務時間、右の欄の 1 が休憩。そのさらに右の欄の数が利用時間。',
  '・「面談など」の欄は空のことが多い。いちばん右の数（勤務と休憩を足した数）は「利用時間」の欄に入れる。',
  '・ふつうは 勤務時間＋休憩＋面談など＝利用時間 で、利用時間は 開始〜終了 の時間とほぼ同じになる。合わないときは、欄を1つずらして読んでいないか見直す。'
].join('\n');

/** 生成の設定。費用の大半は「考える処理（thinking）」の出力なので、flash 系は GEMINI_THINKING_BUDGET（既定 0＝考えない）で抑える。
 *  読み取りの精度が落ちたと感じたら、スクリプトプロパティ GEMINI_THINKING_BUDGET を 1024 などにする（-1 で Gemini 任せ） */
function appGemCfg_(model) {
  const cfg = { temperature: 0, responseMimeType: 'application/json', maxOutputTokens: 32768 };
  if (/flash/i.test(model) && !/gemini-(1|2\.0)/i.test(model)) {
    const b = APP_GEM_THINK_ != null ? APP_GEM_THINK_ : Number(prop_('GEMINI_THINKING_BUDGET', 0));
    cfg.thinkingConfig = { thinkingBudget: isNaN(b) ? 0 : b };
  }
  return cfg;
}
function appGemini_(parts, failMsg) {
  appCount_('GEMINI');
  const key = prop_('GEMINI_API_KEY');
  if (!key) throw new Error('スクリプトプロパティ GEMINI_API_KEY が未設定です');
  const model = prop_('GEMINI_MODEL', 'gemini-2.5-flash');
  // 混み合い（503・high demand）や一時的なエラー（500）は、少し待って読み直す。最後の1回は GEMINI_FALLBACK_MODEL があればそちらで
  const fallback = prop_('GEMINI_FALLBACK_MODEL');
  const waits = [5000, 15000, 30000];
  let res, j = {};
  let useFb = false, mainRes = null, mainJ = {};
  for (let i = 0; i <= waits.length; i++) {
    const m = (useFb || i === waits.length) && fallback ? fallback : model;
    res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent?key=' + encodeURIComponent(key), {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: appGemCfg_(m) })
    });
    try { j = JSON.parse(res.getContentText() || '{}'); } catch (e) { j = {}; }
    const code = res.getResponseCode(), msg = String((j.error && j.error.message) || '');
    const busy = code === 503 || code === 500 || /high demand|overloaded|UNAVAILABLE|try again later/i.test(msg);
    const quota = code === 429 || /quota|RESOURCE_EXHAUSTED|credits|depleted|billing/i.test(msg);
    // 予備のモデルが使えない（名前の間違い・提供終了など）ときは、いつものモデルの結果に戻して知らせる
    if (m === fallback && m !== model && code !== 200 && !busy && !quota) {
      appHbLog_('設定', 'GEMINI_FALLBACK_MODEL', '予備のモデル「' + fallback + '」が使えません：' + msg.slice(0, 200));
      if (mainRes) { res = mainRes; j = mainJ; }
      break;
    }
    if (m === model) { mainRes = res; mainJ = j; }
    if (code === 200 || i === waits.length) break;
    // 回数の上限：上限はモデルごとなので、予備のモデルがあればすぐそちらで読む（予備も上限なら諦める）
    if (quota) { if (!fallback || useFb || m === fallback) break; useFb = true; continue; }
    if (!busy) break;
    Utilities.sleep(waits[i]);
  }
  if (res.getResponseCode() !== 200) {
    const msg = String((j.error && j.error.message) || res.getResponseCode());
    throw new Error(/high demand|overloaded|UNAVAILABLE|try again later/i.test(msg) ? '読み取りに失敗しました：Geminiが混み合っています（何度か待って読み直しましたが空きませんでした）。少し時間をおいて「読めなかった分を読み直す」を押してください' : '読み取りに失敗しました：' + msg);
  }
  const text = (((j.candidates || [])[0] || {}).content || { parts: [] }).parts.map(x => x.text || '').join('');
  try { return JSON.parse(text.replace(/^```(json)?|```$/g, '').trim()); }
  catch (e) { throw new Error(failMsg || '読み取り結果を解釈できませんでした。写真を撮り直してください'); }
}

/** 利用者の名前一覧（照合先の候補） */
function appJissekiNames_() {
  const names = new Set();
  const st = getSS_().getSheetByName('スタッフ一覧');
  if (st && st.getLastRow() >= 2) {
    const v = st.getDataRange().getValues(), h = v[0].map(x => String(x).trim());
    const iN = h.indexOf('スタッフ名'), iK = h.indexOf('所属区分');
    v.slice(1).forEach(r => { if (r[iN] && String(r[iK]).trim() === '利用者') names.add(String(r[iN]).trim()); });
  }
  return { names: Array.from(names).sort((a, b) => (appKana_(a) || a).localeCompare(appKana_(b) || b, 'ja')) };
}

const appNameKey_ = s => String(s || '').replace(/[\s　]/g, '');

/** 写真を読み取って照合まで */
let APP_GEM_THINK_ = null;   // 読み取りの種類ごとに「考える処理」の量を変えるとき用
function appJissekiScan_(file, name, month, imageUrl, label) {
  if (!file.b64) throw new Error('写真がありません');
  // 年月がシートで日付に変わっていても「2026-11」の形にそろえる
  month = month instanceof Date ? Utilities.formatDate(month, 'Asia/Tokyo', 'yyyy-MM') : String(month || '').trim().replace(/^(\d{4})[\/年.](\d{1,2}).*$/, (m, y, mo) => y + '-' + ('0' + mo).slice(-2));
  // 実績記録は欄が細かく訂正も多いので、少し考えさせる（GEMINI_THINKING_JISSEKI、既定 1024。0 で考えない＝安いが読み違いが増える）
  APP_GEM_THINK_ = Number(prop_('GEMINI_THINKING_JISSEKI', 1024));
  let r;
  try { r = appGemini_([{ inline_data: { mime_type: file.mime || 'image/jpeg', data: file.b64 } }, { text: JISSEKI_PROMPT_ }]); }
  finally { APP_GEM_THINK_ = null; }
  const meta = { office: r.office || '', nameRead: r.name || '', header: r.header || {} };
  if (imageUrl) meta.image = imageUrl;
  else try { meta.image = appSaveImage_('実績記録スキャン', appNameKey_(name || r.name) || '不明', file); } catch (e) { meta.image = ''; }
  // 年月：用紙に書かれた年月を優先。ただしファイル名（R8.11 など）と画面で選んだ年月が一致するときは、そちらを信じる（用紙の「11」を「10」と読み違えることがあるため）
  const paperYm = r.year && r.month ? r.year + '-' + ('0' + r.month).slice(-2) : '';
  const lm = String(label || '').match(/R\s*(\d{1,2})[.．年](\d{1,2})/);
  const labelYm = lm ? (2018 + Number(lm[1])) + '-' + ('0' + lm[2]).slice(-2) : '';
  const trust = !!month && labelYm === month;
  const ym = trust ? month : (paperYm || month);
  if (paperYm && month && paperYm !== month) meta.monthNote = trust
    ? '用紙の年月は ' + paperYm.replace('-', '/') + ' と読めましたが、ファイル名と画面で選んだ年月（' + month.replace('-', '/') + '）に合わせました'
    : '画面で選んだ年月（' + month.replace('-', '/') + '）ではなく、用紙の年月（' + paperYm.replace('-', '/') + '）でチェックしました';
  // 読み取った名前を、登録されている利用者名に寄せる
  let nm = name || r.name || '';
  if (!name && nm) {
    const list = appJissekiNames_().names;
    const k = appNameKey_(nm);
    const hit = list.find(x => appNameKey_(x) === k) || list.find(x => k && (appNameKey_(x).indexOf(k) >= 0 || k.indexOf(appNameKey_(x)) >= 0));
    if (hit) nm = hit;
  }
  return appJissekiCheck_(nm, ym, appJissekiFixCols_(r.rows || []), meta);
}

/** 読み取った欄のずれを直す */
function appJissekiFixCols_(rows) {
  const n = v => (v === '' || v == null || isNaN(Number(v))) ? null : Number(v);
  const ok = (w, r, m, u) => u != null && Math.abs((w || 0) + (r || 0) + (m || 0) - u) < 0.01;
  const mm = t => { const q = String(t || '').match(/(\d{1,2})[:：](\d{2})/); return q ? Number(q[1]) * 60 + Number(q[2]) : null; };
  return rows.map(x => {
    const w = n(String(x.work == null ? '' : x.work).replace(/[^\d.]/g, '')), r = n(x.rest), m = n(x.mendan) || null, u = n(x.use) || null;   // 面談・利用時間の 0 は空とみなす
    // 時刻の 3 と 8 の読み違い（13:30 を 18:30 など）：入れ替えると利用時間とぴったり合うときだけ直す
    if (u != null && x.start && x.end) {
      const sw = t => String(t).replace(/^(\d)?([38])/, (a, b, c) => (b || '') + (c === '3' ? '8' : '3'));
      const fit = (a, b) => { const A = mm(a), B = mm(b); return A != null && B != null && Math.abs((B - A) / 60 - u) < 0.01; };
      if (!fit(x.start, x.end)) {
        if (fit(x.start, sw(x.end))) x = Object.assign({}, x, { end: sw(x.end) });
        else if (fit(sw(x.start), x.end)) x = Object.assign({}, x, { start: sw(x.start) });
      }
    }
    // 勤務・休憩の数字（「4 1」）が開始〜終了の欄に詰めて書かれて読み落とし、利用時間の数を勤務時間として読んだもの
    // （勤務5・休憩空・面談空・利用0または空、開始〜終了がちょうど5時間 → 勤務4・休憩1・利用5）
    if (w != null && w >= 2 && w < 10 && r == null && m == null && u == null && x.start && x.end) {
      const A = mm(x.start), B = mm(x.end);
      if (A != null && B != null && Math.abs((B - A) / 60 - w) < 0.01) return Object.assign({}, x, { work: w - 1, rest: 1, mendan: null, use: w });
    }
    // 休憩の「1.0」の 1 が細くて読めず 0 や空になったもの（勤務4・休憩0・利用5、開始〜終了も5時間 → 休憩1）
    if (w != null && u != null && w < u && (r == null || r === 0) && m == null && x.start && x.end) {
      const A = mm(x.start), B = mm(x.end), gap = Math.round((u - w) * 10) / 10;
      if (A != null && B != null && Math.abs((B - A) / 60 - u) < 0.01 && [0.5, 1, 1.5].indexOf(gap) >= 0) return Object.assign({}, x, { rest: gap });
    }
    // 勤務の「7.5」の「.5」を読み落として 7 にしたもの（勤務7・休憩1・利用8.5、開始〜終了も8.5時間 → 勤務7.5）
    if (w != null && r != null && u != null && w === Math.floor(w) && m == null && x.start && x.end && Math.abs(w + r + 0.5 - u) < 0.01) {
      const A = mm(x.start), B = mm(x.end);
      if (A != null && B != null && Math.abs((B - A) / 60 - u) < 0.01) return Object.assign({}, x, { work: w + 0.5 });
    }
    // 利用時間を「面談など」の欄の数として読んだもの（勤務4・休憩1・面談5・利用空 → 利用5）
    if (w != null && w < 10 && u == null && m != null && ok(w, r, 0, m)) return Object.assign({}, x, { mendan: null, use: m });
    if (w == null || w < 10 || w !== Math.floor(w) || w > 99) return x;     // 2桁の整数の勤務時間だけが対象（1日に10時間以上はまずない）
    if (ok(w, r, m, u)) return x;
    const w2 = Math.floor(w / 10), r2 = w % 10;
    let y = null;
    if (u == null && r != null && m == null && ok(w2, r2, 0, r)) y = { work: w2, rest: r2, mendan: null, use: r };        // 勤務41・休憩5・利用空 → 勤務4・休憩1・利用5
    else if (u == null && m != null && ok(w2, r2, r, m)) y = { work: w2, rest: r2, mendan: r, use: m };
    else if (u != null && r == null && ok(w2, r2, m, u)) y = { work: w2, rest: r2, mendan: m, use: u };                    // 勤務41・休憩空・利用5
    if (!y) return x;
    return Object.assign({}, x, y);
  });
}

const appMin_ = s => { const m = String(s || '').match(/(\d{1,2})[:：](\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const appHHMM_ = m => m == null ? '' : ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2);

/** 照合（読み取り結果を手で直したときもここを呼ぶ） */
function appJissekiCheck_(name, month, rows, meta) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('年月が読み取れませんでした。年月を選んでから、もう一度チェックしてください');
  const tol = Number(prop_('JISSEKI_TOLERANCE_MIN', 15)) || 15;
  const key = appNameKey_(name);
  const [Y, M] = month.split('-').map(Number);
  const lastDay = new Date(Y, M, 0).getDate();

  // ① アプリ・LINEの打刻
  const punches = {};
  if (key) {
    let logs = [];
    try { logs = appAttendReadLog_(6000); } catch (e) {}
    const by = {};
    logs.filter(x => appNameKey_(x.name) === key && x.src !== APP_IMPORT_MARK_ && Utilities.formatDate(x.t, 'Asia/Tokyo', 'yyyy-MM') === month)
      .forEach(x => { const d = Number(Utilities.formatDate(x.t, 'Asia/Tokyo', 'd')); (by[d] = by[d] || []).push(x); });
    Object.keys(by).forEach(d => punches[d] = appAttendSummarize_(by[d], new Date(month + '-' + ('0' + d).slice(-2) + 'T23:59:59+09:00').getTime()));
  }
  // ② 支援経過記録
  const recs = {};
  const sk = getSS_().getSheetByName('支援経過記録');
  if (sk && sk.getLastRow() >= 2 && key) {
    const v = sk.getDataRange().getValues(), h = v[0].map(x => String(x).trim());
    const c = n => h.indexOf(n);
    const tm = x => x instanceof Date ? (x.getFullYear() < 1900 ? appHHMM_(x.getHours() * 60 + x.getMinutes()) : Utilities.formatDate(x, 'Asia/Tokyo', 'HH:mm')) : String(x || '').slice(0, 5);
    v.slice(1).forEach(r => {
      const nm = appNameKey_(r[c('名前')] || r[c('氏名')]);
      if (nm !== key) return;
      const d = r[c('日付')] instanceof Date ? r[c('日付')] : new Date(String(r[c('日付')]));
      if (isNaN(d.getTime()) || Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM') !== month) return;
      recs[Number(Utilities.formatDate(d, 'Asia/Tokyo', 'd'))] = {
        status: String(r[c('出勤状況')] || ''), start: tm(r[c('利用開始時間')]), end: tm(r[c('利用終了時間')]),
        pickup: String(r[c('送迎の有無')] || ''), section: String(r[c('区間')] || '')
      };
    });
  }

    // 打刻が本格運用になるまでは照合しない（スクリプトプロパティ JISSEKI_SYS_CHECK を on にすると照合する）。on でも、記録が数日分しかない人は紙の運用とみなす
  const sysN = Object.keys(punches).length + Object.keys(recs).length;
  const paperOnly = String(prop_('JISSEKI_SYS_CHECK', '')).toLowerCase() !== 'on' || sysN < 5;
  const byDay = {};
  // 同じ日が2行あるとき（月末の下に翌月の「1日」の行がある用紙など）は、記入のある行を残す（後ろの空の行で上書きしない）
  const filled = x => !!(appMin_(x.start) != null || appMin_(x.end) != null || Number(x.use) > 0 || x.absent || x.stamp);
  (rows || []).forEach(x => { const d = Number(x.day); if (!(d >= 1 && d <= 31)) return; if (!byDay[d] || (!filled(byDay[d]) && filled(x))) byDay[d] = x; });
  try { appJissekiStore_(name, month, Object.keys(byDay).map(d => byDay[d])); } catch (e) { Logger.log('読み取り結果の保存：' + e.message); }
  const out = [];
  const tot = { paperDays: 0, sysDays: 0, ou: 0, fuku: 0, sysOu: 0, sysFuku: 0, stampMissing: 0, issues: 0 };
  for (let d = 1; d <= lastDay; d++) {
    const x = byDay[d] || {};
    const issues = [];
    const st = appMin_(x.start), en = appMin_(x.end);
    const absent = x.absent || '';
    const paperIn = absent !== '有' && (st != null || en != null || Number(x.use) > 0);   // 有給の日は出勤に数えない
    if (paperIn) tot.paperDays++;
    if (x.ou) tot.ou++;
    if (x.fuku) tot.fuku++;
    // 用紙の中の確認
    if (paperIn) {
      if (st == null || en == null) issues.push('開始・終了のどちらかが空');
      else {
        const use = (en - st) / 60;
        if (x.use == null || x.use === '') issues.push('利用時間が空（' + use + '時間のはず）');
        else if (Math.abs(Number(x.use) - use) > 0.01) issues.push('利用時間 ' + x.use + ' が開始〜終了（' + use + '時間）と合わない');
        if (x.work != null && x.work !== '' && x.rest != null && x.rest !== '' && Math.abs(Number(x.work) + Number(x.rest) - use) > 0.01) issues.push('勤務 ' + x.work + '＋休憩 ' + x.rest + ' が ' + use + '時間と合わない');
        if (x.work == null || x.work === '') issues.push('勤務時間が空');
      }
      if (!x.stamp) { issues.push('確認印がない'); tot.stampMissing++; }
    }
    // システムとの照合
    const p = punches[d], rc = recs[d];
    const sysIn = !!((p && p.inTime) || (rc && /出勤|出席/.test(rc.status)));
    if (sysIn) tot.sysDays++;
    const sysPick = p && p.inTime ? p.pickup : rc ? (/有/.test(rc.pickup) ? (rc.section || '往復') : (rc.pickup ? '無し' : '')) : '';
    if (/往復/.test(sysPick)) { tot.sysOu++; tot.sysFuku++; } else if (/往/.test(sysPick)) tot.sysOu++; else if (/復/.test(sysPick)) tot.sysFuku++;
    if (paperIn && !sysIn && !absent && !paperOnly) issues.push('用紙は出勤だが、打刻・支援経過記録がない');
        if (!paperIn && sysIn && !paperOnly) issues.push('打刻・記録は出勤だが、用紙に記入がない');
    if (paperIn && p && p.inTime && st != null && Math.abs(appMin_(p.inTime) - st) > tol) issues.push('開始 ' + appHHMM_(st) + ' と出勤の打刻 ' + p.inTime + ' がずれている');
    if (paperIn && p && p.outTime && en != null && Math.abs(appMin_(p.outTime) - en) > tol) issues.push('終了 ' + appHHMM_(en) + ' と退勤の打刻 ' + p.outTime + ' がずれている');
    if (paperIn && sysPick) {
      const want = sysPick === '往復' ? [true, true] : sysPick === '往' ? [true, false] : sysPick === '復' ? [false, true] : [false, false];
      if (!!x.ou !== want[0] || !!x.fuku !== want[1]) issues.push('送迎が違う（用紙：' + ((x.ou ? '往' : '') + (x.fuku ? '復' : '') || 'なし') + '／記録：' + sysPick + '）');
    }
    if ((x.unsure || []).length) issues.push('読み取りに自信がない：' + x.unsure.join('・'));
    if (issues.length) tot.issues++;
    out.push({
      day: d, wd: x.wd || '', absent, start: x.start || '', end: x.end || '', work: x.work, rest: x.rest, use: x.use,
      ou: !!x.ou, fuku: !!x.fuku, meal: !!x.meal, stamp: !!x.stamp, note: x.note || '', unsure: x.unsure || [],
      sys: p && p.inTime ? { src: '打刻', in: p.inTime, out: p.outTime, pickup: p.pickup } : rc ? { src: '支援経過記録', in: rc.start, out: rc.end, pickup: sysPick } : null,
      issues
    });
  }
  // 用紙上部の合計欄
  const h = (meta && meta.header) || {};
  // 上の「出勤」欄より表の出勤が少ないときだけ、読み落としの候補（印や数字があるのに開始〜終了が空の日）を知らせる
  //  （確認印は行からずれて押されることが多いので、それだけでは知らせない）
  if (h['出勤'] != null && Number(h['出勤']) > tot.paperDays) {
    out.forEach(o => {
      if (o.start || o.end || o.absent) return;
      const hint = (o.work != null && o.work !== '') || (o.use != null && o.use !== '') || o.note ? '数字や備考' : o.stamp ? '確認印' : '';
      if (!hint) return;
      if (!o.issues.length) tot.issues++;
      o.issues.push(hint + 'があるのに開始〜終了が読めていません（上の出勤欄 ' + h['出勤'] + '日より表が少ないので、読み落としかもしれません）');
    });
  }
  const headIssues = [];
  if (h['出勤'] != null && Number(h['出勤']) !== tot.paperDays) headIssues.push('上の「出勤」欄 ' + h['出勤'] + '日 と、表の出勤 ' + tot.paperDays + '日 が合わない');
  if (h['往路'] != null && Number(h['往路']) !== tot.ou) headIssues.push('上の「往路」欄 ' + h['往路'] + '回 と、表の往 ' + tot.ou + '回 が合わない');
  if (h['復路'] != null && Number(h['復路']) !== tot.fuku) headIssues.push('上の「復路」欄 ' + h['復路'] + '回 と、表の復 ' + tot.fuku + '回 が合わない');
  if (h['出勤'] == null && h['往路'] == null) headIssues.push('上の合計欄（出勤・往路・復路）が空');

  // 履歴を残す
  try {
    const ss = getSS_();
    let sh = ss.getSheetByName('実績記録チェック');
    if (!sh) { sh = ss.insertSheet('実績記録チェック'); sh.appendRow(['チェック日時', '年月', '氏名', '用紙の出勤日数', '記録の出勤日数', '往(用紙)', '復(用紙)', '確認印なし', '要確認の日数', '指摘', '写真']); sh.setFrozenRows(1); }
    sh.appendRow([new Date(), month, name, tot.paperDays, tot.sysDays, tot.ou, tot.fuku, tot.stampMissing, tot.issues,
      headIssues.concat(out.filter(o => o.issues.length).map(o => o.day + '日：' + o.issues.join('／'))).join('\n').slice(0, 4000), (meta && meta.image) || '']);
  } catch (e) {}

  return { name, month, office: (meta && meta.office) || '', nameRead: (meta && meta.nameRead) || '', header: h, image: (meta && meta.image) || '',
    rows: out, totals: tot, headIssues, hasSys: !paperOnly, monthNote: (meta && meta.monthNote) || '' };
}


/** 管理者：打刻用QRコードの合言葉（なければ作る／reset で作り直す） */
function appAttendQr_(reset) {
  let tk = prop_('OFFICE_QR_TOKEN');
  if (!tk || reset) {
    tk = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    PROPS_.setProperty('OFFICE_QR_TOKEN', tk);
  }
  return { token: tk, liffId: prop_('LIFF_ID', '2012317109-NntFQtKE'), message: reset ? '新しいQRコードを作りました。古いQRコードは使えなくなりました' : '' };
}


/***************************************************************
 * ★ 感染症の待機期間（ガントチャート表示用）
 *  「待機期間管理」：日付 / 氏名 / スタッフorメンバー / 待機開始日 / 待機終了日
 ***************************************************************/
function appQuarantine_() {
  const sh = getSS_().getSheetByName('待機期間管理');
  if (!sh || sh.getLastRow() < 2) return { items: [] };
  const v = sh.getDataRange().getValues();
  const h = v[0].map(x => String(x || '').trim());
  const c = n => h.indexOf(n);
  const iName = c('氏名'), iKind = c('スタッフorメンバー'), iS = c('待機開始日'), iE = c('待機終了日'), iD = c('日付');
  const iNote = h.findIndex(x => /感染症|病名|理由|備考/.test(x));
  const d = x => x instanceof Date ? appYmd_(x) : (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(String(x)) ? appYmd_(new Date(String(x).replace(/\//g, '-').slice(0, 10) + 'T00:00:00+09:00')) : '');
  const items = v.slice(1).map((r, i) => ({
    row: i + 2, name: String(r[iName] || '').replace(/　/g, ' ').trim(), kind: iKind >= 0 ? String(r[iKind] || '') : '',
    start: d(r[iS]), end: d(r[iE]) || d(r[iS]), date: iD >= 0 ? d(r[iD]) : '', note: iNote >= 0 ? String(r[iNote] || '') : ''
  })).filter(x => x.name && x.start);
  items.sort((a, b) => a.start < b.start ? 1 : -1);
  return { items: items.slice(0, 300), today: appYmd_(new Date()) };
}


/***************************************************************
 * ★ 面談の録音から記録の下書きを作る（Gemini）
 *  録音 → 文字起こし → 帳票の入力欄に合わせて下書き → アプリで確認して送信
 *  音声はDriveに保存しない（文字起こしだけを返す）
 ***************************************************************/
const APP_VOICE_ = {
  '相談記録表': {
    main: '相談内容',
    style: [
      '「相談内容」は、事業所の記録として残す文章にまとめる。次の見出しで、です・ます調ではなく「〜した。」「〜とのこと。」の記録調で書く：',
      '１．相談内容（誰から・どんな相談か。本人の言葉は「」で残す）',
      '２．事業所対応（その場で職員が説明・指導・調整したこと）',
      '３．今後の対応・所見（今後の方針、職員間で共有すること、様子観察など）',
      '本人の様子・反応が分かる発言があれば「本人の様子」として２と３の間に入れてよい。',
      '雑談・言いよどみ・相づちは省く。録音にない事実を作らない。聞き取れない部分は「（聞き取り不明）」とする。'
    ].join('\n')
  }
};

function appVoiceDraft_(sheet, file, me) {
  const spec = APP_VOICE_[sheet];
  if (!spec) throw new Error('この帳票は録音からの下書きに対応していません');
  if (!file.b64) throw new Error('録音がありません');
  const fields = (appFieldsCached_(sheet).fields || []).filter(f => !f.hidden && f.type !== 'image');
  const fieldText = fields.map(f => '- ' + f.label + '（' + f.type + '）' +
    ((f.options || []).length ? '：次から選ぶ［' + f.options.slice(0, 150).join('、') + '］' : '')).join('\n');
  const prompt = [
    'この音声は、障害福祉サービス事業所（就労継続支援）で職員が利用者と行った面談・相談の録音です。',
    '録音を文字起こしし、帳票「' + sheet + '」の入力欄の下書きを作ってください。',
    '入力欄：', fieldText,
    spec.style,
    '・選択肢がある欄は、録音ではっきり分かる場合だけ選択肢の中から選ぶ（分からなければ入れない）。',
    '・日付（yyyy-MM-dd）や時間（HH:MM）は録音で話されている場合だけ入れる。',
    '・面談した職員は ' + (me.name || '不明') + ' の可能性が高い。',
    '次のJSONだけを返す：{ "fields": { 入力欄の名前: 値 }, "transcript": 話者を「職員：」「本人：」などで分けた文字起こし, "points": 記録で特に確認してほしい点の配列 }'
  ].join('\n');
  const mime = file.mime || 'audio/webm';
  const bytes = Math.floor(String(file.b64).length * 0.75);
  let part;
  if (bytes < 14e6) part = { inline_data: { mime_type: mime, data: file.b64 } };
  else part = { file_data: { mime_type: mime, file_uri: appGeminiUpload_(Utilities.base64Decode(file.b64), mime) } };
  const r = appGemini_([part, { text: prompt }], '録音から下書きを作れませんでした。もう一度お試しください');
  // 帳票にない欄は捨てる
  const out = {};
  const names = fields.map(f => f.label);
  Object.keys(r.fields || {}).forEach(k => { if (names.indexOf(k) >= 0 && r.fields[k] !== '' && r.fields[k] != null) out[k] = String(r.fields[k]); });
  return { fields: out, transcript: String(r.transcript || ''), points: r.points || [], main: spec.main };
}

/** 大きい音声は Gemini の Files API に上げて使う */
function appGeminiUpload_(bytes, mime) {
  const key = prop_('GEMINI_API_KEY');
  const start = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/upload/v1beta/files?key=' + encodeURIComponent(key), {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start', 'X-Goog-Upload-Header-Content-Length': String(bytes.length), 'X-Goog-Upload-Header-Content-Type': mime },
    payload: JSON.stringify({ file: { display_name: 'mendan_' + Date.now() } })
  });
  const h = start.getHeaders();
  const url = h['x-goog-upload-url'] || h['X-Goog-Upload-URL'];
  if (!url) throw new Error('録音のアップロードを始められませんでした');
  const up = UrlFetchApp.fetch(url, { method: 'post', contentType: mime, muteHttpExceptions: true,
    headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' }, payload: bytes });
  const f = (JSON.parse(up.getContentText() || '{}').file) || {};
  if (!f.uri) throw new Error('録音のアップロードに失敗しました');
  for (let i = 0; i < 30 && f.state === 'PROCESSING'; i++) {
    Utilities.sleep(2000);
    const g = JSON.parse(UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/' + f.name + '?key=' + encodeURIComponent(key), { muteHttpExceptions: true }).getContentText() || '{}');
    f.state = g.state;
  }
  return f.uri;
}


/***************************************************************
 * ★ 印影フォルダの整理（メニュー「アプリ設定」から）
 *  印影フォルダの直下に「氏名印影.png」（またはそれをまとめたZIP）を置いて実行すると、
 *  LINE出退勤ボットと同じ「氏名」フォルダ／「氏名印影.png」の形に振り分ける
 *  すでに印影がある人は上書きしない（新しいファイルはゴミ箱へ）
 ***************************************************************/
function appOrganizeStamps() {
  const parent = DriveApp.getFolderById(prop_('ATTEND_STAMP_FOLDER_ID', ATTEND_STAMP_FOLDER_DEFAULT_));
  let moved = 0, kept = 0;
  const place = (blobOrFile, isFile) => {
    const fname = isFile ? blobOrFile.getName() : blobOrFile.getName();
    const m = String(fname).replace(/^.*\//, '').match(/^(.+?)印影\.png$/i);
    if (!m) return;
    const name = m[1].trim();
    const sub = getOrCreateFolder(parent, name);
    if (sub.getFilesByName(name + '印影.png').hasNext()) { kept++; if (isFile) blobOrFile.setTrashed(true); return; }
    if (isFile) blobOrFile.moveTo(sub);
    else sub.createFile(blobOrFile.setName(name + '印影.png').setContentType('image/png'));
    moved++;
  };
  const files = parent.getFiles();
  while (files.hasNext()) {
    const f = files.next();
    if (/\.zip$/i.test(f.getName())) {
      try { Utilities.unzip(f.getBlob().setContentType('application/zip')).forEach(b => place(b, false)); f.setTrashed(true); }
      catch (e) { Logger.log('ZIP：' + e.message); }
    } else place(f, true);
  }
  const msg = '振り分けました：' + moved + '人分' + (kept ? '（すでに印影があった ' + kept + '人分はそのまま）' : '');
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) {}
  return msg;
}


/***************************************************************
 * ★ 施設外就労実施報告書（施設外実績記録テンプレート）の月替わり・作り直し
 *  B13「令和◯年◯月」 C30「◯月」 E31:AI31 日付 E32:AI32 曜日
 *  E33:AI38 利用者A〜Fの〇 ／ 39行 利用者数 ／ E40:AI44 支援員の時間
 *  Y24:Y29 提供日数 ／ AJ33:AJ44 合計
 *  「施設外実績記録表」のその月の記録から、表を作り直す（何月でも作れる）
 ***************************************************************/
const JIGAI_TPL_ = '施設外実績記録テンプレート';
const JIGAI_PDF_FOLDER_ = '1M-35y0N_9keH5YH6Th7OM182Zg3gs5jg';

function appJigaiMonth_(t) {
  const b13 = String(t.getRange('B13').getDisplayValue());
  const m = b13.match(/令和\s*(\d+|元)\s*年\s*(\d+)\s*月/);
  if (m) return (2018 + (m[1] === '元' ? 1 : Number(m[1]))) + '-' + ('0' + m[2]).slice(-2);
  const c = parseInt(String(t.getRange('C30').getDisplayValue()).replace(/\D/g, ''), 10);
  return c ? new Date().getFullYear() + '-' + ('0' + c).slice(-2) : '';
}

function appJigaiInfo_() {
  const ts = getSS_().getSheetByName('施設外タイムシート');
  const c3 = ts ? ts.getRange('C3').getValue() : '';
  const sheetYm = c3 instanceof Date ? Utilities.formatDate(c3, 'Asia/Tokyo', 'yyyy-MM') : '';
  const ss = getSS_();
  const t = ss.getSheetByName(JIGAI_TPL_);
  if (!t) throw new Error('「' + JIGAI_TPL_ + '」シートがありません');
  const src = ss.getSheetByName('施設外実績記録表');
  const months = {};
  if (src && src.getLastRow() >= 2) {
    src.getRange(2, 4, src.getLastRow() - 1, 1).getValues().forEach(r => {
      const d = r[0] instanceof Date ? r[0] : new Date(r[0]);
      if (!isNaN(d.getTime())) { const k = Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM'); months[k] = (months[k] || 0) + 1; }
    });
  }
  return { current: appJigaiMonth_(t), sheetYm, hourly: jigaiHourly_(new Date()), months: Object.keys(months).sort().reverse().slice(0, 18).map(k => ({ ym: k, count: months[k] })) };
}

/** 指定の月（yyyy-MM）で報告書を作り直す。pdf=true ならPDFも保存 */
function appJigaiBuild_(ym, pdf) {
  ym = /^\d{4}-\d{2}$/.test(ym || '') ? ym : Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM');
  const ss = getSS_();
  const t = ss.getSheetByName(JIGAI_TPL_);
  if (!t) throw new Error('「' + JIGAI_TPL_ + '」シートがありません');
  const [Y, M] = ym.split('-').map(Number);
  const days = new Date(Y, M, 0).getDate();
  const wd = '日月火水木金土';
  const lock = LockService.getDocumentLock(); lock.waitLock(30000);
  let count = 0;
  try {
    // 見出し・日付・曜日
    t.getRange('B13').setValue('令和' + (Y - 2018) + '年' + M + '月');
    t.getRange('C30').setValue(M + '月');
    const dRow = [], wRow = [];
    for (let i = 0; i < 31; i++) {
      if (i < days) { dRow.push(i + 1); wRow.push(wd[new Date(Y, M - 1, i + 1).getDay()]); } else { dRow.push(''); wRow.push(''); }
    }
    t.getRange('E31:AI32').setValues([dRow, wRow]);
    // 記入欄を空に（数式は残す）
    const grid = t.getRange('E33:AI44');
    grid.setValues(grid.getFormulas().map(r => r.map(f => f || '')));

    // その月の記録を順に入れる
    const src = ss.getSheetByName('施設外実績記録表');
    const rows = src && src.getLastRow() >= 2 ? src.getRange(2, 1, src.getLastRow() - 1, 11).getValues() : [];
    const staffList = t.getRange('C40:C44').getValues().flat().map(x => String(x).trim());
    const userList = t.getRange('K24:K29').getValues().flat().map(x => String(x).replace(/[\s　]/g, ''));
    const g = grid.getValues();
    let company = '', work = '';
    rows.forEach(r => {
      const d = r[3] instanceof Date ? r[3] : new Date(r[3]);
      if (isNaN(d.getTime()) || Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM') !== ym) return;
      const col = Number(Utilities.formatDate(d, 'Asia/Tokyo', 'd')) - 1;
      count++;
      if (r[1]) company = r[1];
      if (r[2]) work = r[2];
      const si = staffList.indexOf(String(r[7]).trim());
      if (si >= 0 && r[8] !== '' && !isNaN(parseFloat(r[8]))) g[7 + si][col] = parseFloat(r[8]);
      String(r[9] || '').split(',').map(x => x.trim()).filter(Boolean).forEach(pp => {
        const name = (pp.split('.')[1] || pp).replace(/[\s　]/g, '');
        if (!name) return;
        userList.forEach((u, i) => { if (u && u.indexOf(name) >= 0) g[i][col] = '〇'; });
      });
    });
    // 利用者数（39行）
    for (let c = 0; c < 31; c++) g[6][c] = c < days ? g.slice(0, 6).filter(r => r[c] === '〇').length : '';
    const gf = grid.getFormulas();
    grid.setValues(g.map((r, i) => r.map((v, c) => gf[i][c] || v)));
    // 合計
    const userDays = g.slice(0, 6).map(r => r.filter(v => v === '〇').length);
    t.getRange('Y24:Y29').setValues(userDays.map(n => [n]));
    const aj = userDays.map(n => [n]);
    aj.push([g[6].reduce((a, v) => a + (Number(v) || 0), 0)]);
    g.slice(7, 12).forEach(r => aj.push([r.reduce((a, v) => a + (parseFloat(v) || 0), 0)]));
    t.getRange('AJ33:AJ44').setValues(aj);
    if (company) t.getRange('K17').setValue(company);
    if (work) t.getRange('K22').setValue(work);
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  if (pdf) { Utilities.sleep(800); createAndSavePDF(t, JIGAI_PDF_FOLDER_); }
  return { ym, count, message: ym.replace('-', '年').replace(/年0?/, '年') + '月の報告書を作りました（記録 ' + count + '件）' + (pdf ? '。PDFを保存しました' : '') };
}

function appJigaiThisMonthMenu() {
  const r = appJigaiBuild_(Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM'));
  try { SpreadsheetApp.getUi().alert(r.message); } catch (e) {}
}


/***************************************************************
 * ★ 過去の記録を「名前（あいうえお順）」から探す
 *  読みは「ふりがな」シート（A:氏名または苗字 / B:ふりがな）→ 下の初期値 の順で使う
 ***************************************************************/
const APP_KANA_DEFAULT_ = {
  '三苫':'みとま','中山':'なかやま','中村':'なかむら','中道':'なかみち','井上':'いのうえ','仲西':'なかにし','佐々木':'ささき','佐藤':'さとう',
  '八尋':'やひろ','内山':'うちやま','前田':'まえだ','加藤':'かとう','古賀':'こが','吉浦':'よしうら','吉澤':'よしざわ','吉田':'よしだ',
  '坂東':'ばんどう','大原':'おおはら','大神':'おおが','大阪':'おおさか','大鶴':'おおつる','安部':'あべ','小柳':'こやなぎ','小田':'おだ',
  '尾崎':'おざき','山下':'やました','山本':'やまもと','岩村':'いわむら','峰':'みね','市丸':'いちまる','帯田':'おびた','平山':'ひらやま',
  '平川':'ひらかわ','平田':'ひらた','木村':'きむら','本田':'ほんだ','杉本':'すぎもと','村山':'むらやま','東原':'ひがしはら','松下':'まつした',
  '松尾':'まつお','松崎':'まつざき','松川':'まつかわ','松村':'まつむら','森山':'もりやま','椋野':'むくの','横田':'よこた','永石':'ながいし',
  '永野':'ながの','池松':'いけまつ','河津':'かわづ','浦':'うら','渡口':'わたぐち','熊谷':'くまがい','田中':'たなか','白石':'しらいし',
  '矢野':'やの','石橋':'いしばし','福井':'ふくい','福田':'ふくだ','稼木':'かせぎ','羽田':'はねだ','荒金':'あらかね','萩本':'はぎもと',
  '藤田':'ふじた','西川':'にしかわ','酒井':'さかい','重富':'しげとみ','長屋':'ながや','長谷川':'はせがわ','阿比留':'あびる','阿部':'あべ','臼木':'うすき'
};
function appKanaMap_() {
  return appCached_('kana', () => {
    const map = {};
    const sh = getSS_().getSheetByName('ふりがな');
    if (sh && sh.getLastRow() >= 2) sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(r => { if (r[0] && r[1]) map[appNameKey_(r[0])] = String(r[1]).trim(); });
    return map;
  });
}
const appSurname_ = n => { const t = String(n || '').replace(/　/g, ' ').trim(); return t.indexOf(' ') > 0 ? t.split(' ')[0] : (t.length <= 2 ? t : t.slice(0, 2)); };
function appKana_(name) {
  const m = appKanaMap_();
  const k = appNameKey_(name), sn = appSurname_(name);
  if (m[k]) return m[k];
  if (m[sn]) return m[sn];
  if (APP_KANA_DEFAULT_[sn]) return APP_KANA_DEFAULT_[sn];
  for (const len of [3, 2, 1]) { const x = k.slice(0, len); if (APP_KANA_DEFAULT_[x]) return APP_KANA_DEFAULT_[x]; }
  return /^[ぁ-んァ-ヶー]/.test(k) ? k : '';
}
/** 人の名前が入る欄（対象者・氏名・名前 など） */
function appPersonField_(fields) {
  const vis = fields.filter(f => !f.hidden && f.type !== 'textarea' && f.type !== 'image');
  return vis.find(f => /^(対象者|利用者名?|利用者氏名|氏名|名前|受検者氏名|運転者|面接者氏名?|職員名|スタッフ名)$/.test(String(f.label).replace(/\s/g, '')))
      || vis.find(f => /対象者|氏名|名前|利用者/.test(f.label)) || null;
}
const APP_GYO_ = [['あ','あいうえおぁぃぅぇぉ'],['か','かきくけこがぎぐげご'],['さ','さしすせそざじずぜぞ'],['た','たちつてとだぢづでどっ'],['な','なにぬねの'],
  ['は','はひふへほばびぶべぼぱぴぷぺぽ'],['ま','まみむめも'],['や','やゆよゃゅょ'],['ら','らりるれろ'],['わ','わをん']];
function appRecordPeople_(name) {
  const { sh } = appSheet_(name);
  const fields = appFieldsCached_(name).fields;
  const pf = appPersonField_(fields);
  if (!pf) return { field: '', people: [] };
  const last = sh.getLastRow();
  if (last < 2) return { field: pf.label, people: [] };
  const dateF = fields.filter(f => !f.hidden).find(f => f.type === 'date' || f.type === 'datetime');
  const vals = sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
  const by = {};
  vals.forEach(r => {
    const nm = String(appShow_(r[pf.index], pf.type) || '').trim();
    if (!nm) return;
    const k = appNameKey_(nm);
    const o = by[k] = by[k] || { name: nm, count: 0, lastTs: 0, last: '' };
    o.count++;
    if (dateF && r[dateF.index] instanceof Date && r[dateF.index].getTime() > o.lastTs) { o.lastTs = r[dateF.index].getTime(); o.last = Utilities.formatDate(r[dateF.index], 'Asia/Tokyo', 'yyyy/MM/dd'); }
  });
  const toHira = s => String(s).replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
  const people = Object.keys(by).map(k => {
    const o = by[k]; const kana = toHira(appKana_(o.name));
    const g = (APP_GYO_.find(x => kana && x[1].indexOf(kana[0]) >= 0) || ['他'])[0];
    return { name: o.name, kana, gyo: g, count: o.count, last: o.last };
  }).sort((a, b) => (a.kana ? 0 : 1) - (b.kana ? 0 : 1) || (a.kana || a.name).localeCompare(b.kana || b.name, 'ja'));
  return { field: pf.label, people };
}


/***************************************************************
 * ★ 施設外タイムシート（企業への請求のもと）の月替わり・作り直し
 *  C3 実施月 ／ C4 企業名 ／ 7〜37行：A日付 B曜日 C開始 D終了 E休憩 F労働時間 G実務人数 I日給(1人) J日給(人数分) K備考(参加者)
 *  F38 合計労働時間 ／ J38 日給合計 ／ 時給は日付ごと（請負請求書.gs の jigaiHourly_）
 ***************************************************************/
function appJigaiSheetData_(ym) {
  ym = /^\d{4}-\d{2}$/.test(ym || '') ? ym : Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM');
  const src = getSS_().getSheetByName('施設外実績記録表');
  const rows = src && src.getLastRow() >= 2 ? src.getRange(2, 1, src.getLastRow() - 1, 11).getValues() : [];
  const tm = v => v instanceof Date ? Utilities.formatDate(v, 'Asia/Tokyo', 'HH:mm') : String(v || '').slice(0, 5);
  const byDay = {};
  let company = '';
  rows.forEach(r => {
    const d = r[3] instanceof Date ? r[3] : new Date(r[3]);
    if (isNaN(d.getTime()) || Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM') !== ym) return;
    const day = Number(Utilities.formatDate(d, 'Asia/Tokyo', 'd'));
    if (r[1]) company = String(r[1]);
    const o = byDay[day] = byDay[day] || { day, names: [] };
    o.start = tm(r[4]); o.end = tm(r[5]); o.rest = parseInt(r[6], 10) || 0;
    String(r[9] || '').split(',').map(x => x.trim()).filter(Boolean).forEach(n => { if (o.names.indexOf(n) < 0) o.names.push(n); });
  });
  const [Y, M] = ym.split('-').map(Number);
  const wd = '日月火水木金土';
  const list = Object.keys(byDay).map(Number).sort((a, b) => a - b).map(day => {
    const o = byDay[day];
    const mins = (appMin_(o.end) || 0) - (appMin_(o.start) || 0) - o.rest;
    const hours = Math.round(mins / 60 * 100) / 100;
    const per = Math.round(hours * jigaiHourly_(ym + '-' + ('0' + day).slice(-2)));
    return { day, wd: wd[new Date(Y, M - 1, day).getDay()], start: o.start, end: o.end, rest: o.rest, hours, people: o.names.length, per, total: per * o.names.length, names: o.names.join(',') };
  });
  return { ym, company, hourly: jigaiHourly_(ym + '-31'), rows: list, totalHours: Math.round(list.reduce((a, r) => a + r.hours, 0) * 100) / 100, totalYen: list.reduce((a, r) => a + r.total, 0) };
}

function appJigaiSheetBuild_(ym, pdf) {
  const data = appJigaiSheetData_(ym);
  const ts = getSS_().getSheetByName('施設外タイムシート');
  if (!ts) throw new Error('「施設外タイムシート」がありません');
  const [Y, M] = data.ym.split('-').map(Number);
  const days = new Date(Y, M, 0).getDate();
  const wd = '日月火水木金土';
  const lock = LockService.getDocumentLock(); lock.waitLock(30000);
  try {
    ts.getRange('C3').setValue(new Date(Y, M - 1, 1));
    if (data.company) ts.getRange('C4').setValue(data.company);
    const body = ts.getRange('A7:K37');
    const f = body.getFormulas();
    const v = [];
    for (let i = 0; i < 31; i++) {
      const r = data.rows.find(x => x.day === i + 1);
      const row = i < days
        ? [i + 1, wd[new Date(Y, M - 1, i + 1).getDay()], r ? r.start : '', r ? r.end : '', r ? r.rest : '', r ? r.hours : '', r ? r.people : '', '', r ? r.per : '', r ? r.total : '', r ? r.names : '']
        : ['', '', '', '', '', '', '', '', '', '', ''];
      v.push(row.map((x, c) => f[i][c] || x));
    }
    body.setValues(v);
    if (!ts.getRange('F38').getFormula()) ts.getRange('F38').setValue(data.totalHours);
    if (!ts.getRange('J38').getFormula()) ts.getRange('J38').setValue(data.totalYen);
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  if (pdf) { Utilities.sleep(800); createAndSavePDF(ts, JIGAI_PDF_FOLDER_); }
  return { ym: data.ym, message: data.ym.replace('-', '年').replace(/年0?/, '年') + '月のタイムシートを作りました（' + data.rows.length + '日・' + data.totalYen.toLocaleString() + '円）' + (pdf ? '。PDFを保存しました' : '') };
}


/***************************************************************
 * ★ 指定障害福祉サービス事業者 運営指導調書（自己点検表）
 *  テンプレート（7行目が見出し、A確認項目 B確認事項 C根拠法令 D左の結果 E関係書類）を
 *  アプリで1項目ずつ「適・否・該当なし」と関係書類の有無で点検 → テンプレートに書いてPDF
 *  シートが無ければ、元の福祉BOT記録シートから取り込む（元のシートは読むだけ）
 ***************************************************************/
const TENKEN_SHEET_ = '指定障害福祉サービス事業者 運営指導調書自己点検表';
const TENKEN_TPL_ = TENKEN_SHEET_ + 'テンプレート';
const TENKEN_ORIG_SS_ = '10hjp6vVKLrfaMsvQU3n-wqPvfl861RrItOf7ubIbUxc';
const TENKEN_PDF_FOLDER_ = '1SlXEEOJDniG5D4SrrGFg_Ypo9XYAVAEq';
const TENKEN_LOG_ = '自己点検の記録';

function appTenkenEnsure_() {
  const ss = getSS_();
  if (ss.getSheetByName(TENKEN_TPL_)) return ss.getSheetByName(TENKEN_TPL_);
  if (ss.getId() === TENKEN_ORIG_SS_) throw new Error('「' + TENKEN_TPL_ + '」シートがありません');
  const src = SpreadsheetApp.openById(prop_('TENKEN_SRC_SS_ID', TENKEN_ORIG_SS_));
  [TENKEN_TPL_, TENKEN_SHEET_].forEach(n => {
    const sh = src.getSheetByName(n);
    if (sh && !ss.getSheetByName(n)) sh.copyTo(ss).setName(n);
  });
  const t = ss.getSheetByName(TENKEN_TPL_);
  if (!t) throw new Error('元のスプレッドシートにも「' + TENKEN_TPL_ + '」が見つかりませんでした');
  return t;
}
function appTenkenImportMenu() {
  appTenkenEnsure_();
  try { SpreadsheetApp.getUi().alert('自己点検表のシートを取り込みました。'); } catch (e) {}
}

function appTenkenItems_() {
  const t = appTenkenEnsure_();
  const last = Math.min(t.getLastRow(), 400);
  const v = t.getRange(1, 1, last, 5).getDisplayValues();
  const items = [];
  let sec = '', grp = '', gap = 0;
  for (let i = 7; i < v.length; i++) {
    const [A, B, C, D, E] = v[i].map(x => String(x || '').trim());
    if (!A && !B && !C && !D && !E) { if (++gap > 20 && items.length) break; continue; }
    gap = 0;
    if (/^第\s*[０-９0-9一二三四五六七八九十]+/.test(A)) { sec = A.replace(/\s+/g, ' '); grp = ''; }
    else if (A) grp = A.replace(/\s+/g, ' ');
    if (!E) continue;
    items.push({ row: i + 1, sec, grp, text: B, law: C.replace(/\s*\n\s*/g, ' '), docs: E.split(/\n/).map(x => x.trim()).filter(Boolean), cur: D });
  }
  const meta = { office: v[2][1], checker: v[3][1], date: v[3][3] };
  // 前回の結果
  let lastRes = null;
  const lg = getSS_().getSheetByName(TENKEN_LOG_);
  if (lg && lg.getLastRow() >= 2) {
    const r = lg.getRange(lg.getLastRow(), 1, 1, 7).getValues()[0];
    try { lastRes = { at: Utilities.formatDate(r[0], 'Asia/Tokyo', 'yyyy/MM/dd'), office: r[1], checker: r[2], date: r[3] instanceof Date ? Utilities.formatDate(r[3], 'Asia/Tokyo', 'yyyy-MM-dd') : String(r[3]), results: JSON.parse(r[6] || '{}') }; } catch (e) {}
  }
  // 事業所名の候補
  const offices = new Set(['ファームパーク伊都国即売会', '唐泊ストアー']);
  const inp = getSS_().getSheetByName(TENKEN_SHEET_);
  if (inp && inp.getLastRow() >= 2) inp.getRange(2, 1, inp.getLastRow() - 1, 1).getValues().forEach(r => { if (r[0]) offices.add(String(r[0]).trim()); });
  if (meta.office) offices.add(meta.office);
  return { items, meta, last: lastRes, offices: Array.from(offices) };
}

/** data = { office, checker, date(yyyy-MM-dd), results: { 行番号: { v:'適'|'否'|'－', docs:[...], memo } } } */
function appTenkenSave_(data, pdf, me) {
  const t = appTenkenEnsure_();
  if (!data.office || !data.checker || !data.date) throw new Error('事業所名・点検者・点検年月日を入れてください');
  const res = data.results || {};
  const lock = LockService.getDocumentLock(); lock.waitLock(30000);
  let ok = 0, ng = 0, na = 0;
  try {
    const [Y, M, D] = String(data.date).split('-').map(Number);
    t.getRange('B3').setValue(data.office);
    t.getRange('B4').setValue(data.checker);
    t.getRange('D4').setValue(new Date(Y, M - 1, D));
    const items = appTenkenItems_().items;
    items.forEach(it => {
      const r = res[it.row] || {};
      const val = r.v === '適' || r.v === '否' ? r.v : r.v === '－' ? '－' : '';
      if (val === '適') ok++; else if (val === '否') ng++; else if (val === '－') na++;
      t.getRange(it.row, 4).setValue(val);
    });
    SpreadsheetApp.flush();
    const ss = getSS_();
    let lg = ss.getSheetByName(TENKEN_LOG_);
    if (!lg) { lg = ss.insertSheet(TENKEN_LOG_); lg.appendRow(['保存日時', '事業所名', '点検者', '点検年月日', '適', '否', '結果（アプリ用）', '否の項目とメモ']); lg.setFrozenRows(1); }
    const ngList = items.filter(it => (res[it.row] || {}).v === '否').map(it => '・' + (it.grp || it.sec) + ' ' + it.text.slice(0, 30) + ((res[it.row] || {}).memo ? '　→ ' + res[it.row].memo : '')).join('\n');
    lg.appendRow([new Date(), data.office, data.checker, new Date(Y, M - 1, D), ok, ng, JSON.stringify(res), ngList.slice(0, 45000)]);
  } finally { lock.releaseLock(); }
  let pdfInfo = null;
  if (pdf) {
    APP_LAST_PDFS_.length = 0;
    Utilities.sleep(800);
    createAndSavePDF(t, TENKEN_PDF_FOLDER_);
    pdfInfo = APP_LAST_PDFS_[0] || null;
  }
  return { ok, ng, na, pdf: pdfInfo, message: '保存しました（適 ' + ok + '・否 ' + ng + (na ? '・該当なし ' + na : '') + '）' + (pdfInfo ? '。PDFを保存しました' : '') };
}


/***************************************************************
 * ★ 過去の記録をテンプレートに書いた形で見る（プレビュー・印刷）
 *  save=false：PDFは保存せず、LINEにも送らず、アプリに返して画面で表示
 *  save=true ：いつもどおりドライブに保存（LINEのお知らせも）
 ***************************************************************/
/** 入力中（まだ送信していない）の内容を、書式（テンプレート）に入れてPDFで見る。シートには残さない・保存も通知もしない */
function appFormPreview_(name, data) {
  const { form, sh } = appSheet_(name);
  const pdfFns = form.fn.filter(fn => !/^app/.test(fn));
  if (!pdfFns.length) throw new Error('この帳票にはテンプレート（PDF）がありません');
  const info = appFieldsCached_(name).fields;
  const row = info.map(f => {
    if (f.auto) return '';
    const v = data[f.index];
    if ((v == null || v === '') && f.label === 'タイムスタンプ') return new Date();
    if (v == null || v === '') return '';
    if (f.type === 'date') { const d = new Date(String(v) + 'T00:00:00+09:00'); return isNaN(d.getTime()) ? v : d; }
    if (f.type === 'number') { const n = Number(v); return isNaN(n) ? v : n; }
    if (f.type === 'datetime') { const d = new Date(String(v).slice(0, 16) + ':00+09:00'); return isNaN(d.getTime()) ? v : d; }
    if (f.type === 'check') return String(v).toUpperCase() === 'TRUE';
    if (f.type === 'image') return '';
    return v;
  });
  const lock = LockService.getDocumentLock(); lock.waitLock(30000);
  APP_PREVIEW_PDFS_.length = 0;
  APP_PREVIEW_ = true;
  try {
    const lastCol = sh.getLastColumn(), lastRow = sh.getLastRow();
    const formulas = lastRow >= 2 ? sh.getRange(lastRow, 1, 1, lastCol).getFormulasR1C1()[0] : [];
    const tmp = lastRow + 1;
    sh.getRange(tmp, 1, 1, row.length).setValues([row]);
    formulas.forEach((fm, i) => { if (fm) sh.getRange(tmp, i + 1).setFormulaR1C1(fm); });
    SpreadsheetApp.flush();
    const bak = appPreviewBackup_(name);
    try { pdfFns.forEach(fnName => globalThis[fnName]()); }
    finally { sh.deleteRow(tmp); appPreviewRestore_(bak); }
  } finally { APP_PREVIEW_ = false; lock.releaseLock(); }
  if (!APP_PREVIEW_PDFS_.length) throw new Error('プレビューを作れませんでした');
  return { files: APP_PREVIEW_PDFS_.slice(0, 2) };
}
function appRecordPdf_(name, row, save) {
  const { form, sh } = appSheet_(name);
  if (!row || row < 2 || row > sh.getLastRow()) throw new Error('記録が見つかりません');
  const pdfFns = form.fn.filter(fn => !/^app/.test(fn));
  if (!pdfFns.length) throw new Error('この帳票にはテンプレート（PDF）がありません');
  const lock = LockService.getDocumentLock(); lock.waitLock(30000);
  APP_LAST_PDFS_ = [];
  APP_PREVIEW_PDFS_.length = 0;
  APP_PREVIEW_ = !save;
  try {
    const lastCol = sh.getLastColumn();
    const tmp = sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, lastCol).copyTo(sh.getRange(tmp, 1, 1, lastCol));
    SpreadsheetApp.flush();
    try { pdfFns.forEach(fnName => globalThis[fnName]()); }
    finally { sh.deleteRow(tmp); }
  } finally { APP_PREVIEW_ = false; lock.releaseLock(); }
  if (save) return { pdfs: APP_LAST_PDFS_, message: APP_LAST_PDFS_.length ? 'PDFを保存しました' : 'PDFを作れませんでした' };
  if (!APP_PREVIEW_PDFS_.length) throw new Error('プレビューを作れませんでした');
  return { files: APP_PREVIEW_PDFS_.slice(0, 2) };
}


/***************************************************************
 * ★ 緊急・対応マニュアル（アプリ版）
 *  マニュアル連絡先：A 項目 / B 内容（無ければ既定値で作る）
 *  緊急対応記録：日時 / 名前 / グループ / 種別 / 判定 / たどった内容 / 対応
 *   ・権利・福祉（ハラスメント・虐待など）は名前を残さない
 *   ・緊急・災害で「すぐ対応」になったときは管理者へLINE通知（LINE_MUTE=1 なら送らない）
 *   ・ハラスメント／カスハラは内容を送らず、HARASSMENT_TARGET_ID があればそこへ「申告があった」旨だけ
 ***************************************************************/
const APP_MANUAL_CONTACTS_ = [
  ['人権110番', 'みんなの人権110番（法務省）0570-003-110'],
  ['総合労働相談', '総合労働相談コーナー（各都道府県労働局・無料・秘密厳守）'],
  ['警察', '緊急は110／緊急でない相談は #9110'],
  ['児童相談所', '児童相談所虐待対応ダイヤル 189（いちはやく）'],
  ['虐待防止センター', '市町村の障害者虐待防止センター（連絡先を設定してください）'],
  ['苦情受付担当', '苦情受付担当者（設定してください）'],
  ['苦情解決責任者', '苦情解決責任者（設定してください）'],
  ['第三者委員', '苦情解決の第三者委員（設定してください）'],
  ['運営適正化委員会', '都道府県社協 運営適正化委員会（設定してください）']
];
function appManualContacts_() {
  const ss = getSS_();
  let sh = ss.getSheetByName('マニュアル連絡先');
  if (!sh) {
    sh = ss.insertSheet('マニュアル連絡先');
    sh.getRange(1, 1, 1, 2).setValues([['項目', '内容（アプリの対応マニュアルに表示）']]).setFontWeight('bold');
    sh.getRange(2, 1, APP_MANUAL_CONTACTS_.length, 2).setValues(APP_MANUAL_CONTACTS_);
    sh.setColumnWidth(1, 160); sh.setColumnWidth(2, 460);
  }
  const out = {};
  if (sh.getLastRow() >= 2) sh.getRange(2, 1, sh.getLastRow() - 1, 2).getDisplayValues().forEach(r => { if (r[0] && r[1]) out[String(r[0]).trim()] = String(r[1]).trim(); });
  return out;
}
function appManualSheet_() {
  const ss = getSS_();
  let sh = ss.getSheetByName('緊急対応記録');
  if (!sh) {
    sh = ss.insertSheet('緊急対応記録');
    sh.getRange(1, 1, 1, 7).setValues([['日時', '名前', 'グループ', '種別', '判定', 'たどった内容', '対応']]).setFontWeight('bold');
    sh.setFrozenRows(1); sh.setColumnWidth(6, 420); sh.setColumnWidth(7, 420);
  }
  return sh;
}
function appManualLog_(me, p) {
  const group = String(p.group || ''), cat = String(p.category || '').slice(0, 30), tone = String(p.tone || 'info');
  const summary = String(p.summary || '').slice(0, 1500), result = String(p.result || '').slice(0, 1500);
  if (!cat) throw new Error('種別がありません');
  const rights = group === '権利・福祉';
  const label = { danger: 'すぐ対応', warn: '注意して対応', ok: '対応の目安', info: '案内' }[tone] || tone;
  appManualSheet_().appendRow([new Date(), rights ? '' : (me.name || ''), group, cat, label, summary, result]);
  let notified = false;
  try {
    if (!rights && tone === 'danger') {
      sendAdminFlex_('🚨緊急対応：' + cat + '（' + (me.name || '名前未登録') + 'さん）', flexCard_({ title: '緊急対応：' + cat, icon: '🚨', color: FLEX_C_.err,
        secs: [{ title: (me.name || '名前未登録') + ' さん（アプリ）', color: FLEX_C_.err, items: [{ t: summary.slice(0, 300) }] }, { title: '対応', items: [{ t: result.slice(0, 200) }] }],
        note: '詳しくは「緊急対応記録」シートを確認してください', buttons: [{ label: '緊急・対応マニュアル', go: 'manual' }] }),
        '🚨【緊急対応】' + cat + '（' + (me.name || '名前未登録') + ' さん・アプリ）\n' + summary + '\n→ ' + result.slice(0, 200));
      notified = true;
    } else if (rights && ((p.mk || p.key) === 'har' || (p.mk || p.key) === 'cust')) {
      const to = prop_('HARASSMENT_TARGET_ID');
      if (to) { linePush_(to, [{ type: 'text', text: '🛡 アプリの対応マニュアルで「' + cat + '」の記録がありました。内容は「緊急対応記録」シートを確認してください。' }]); notified = true; }
    } else if (rights && (p.mk || p.key) === 'abuse' && tone === 'danger') {
      sendToAdminLine('🕊【虐待の疑い・緊急】アプリの対応マニュアルで記録がありました。「緊急対応記録」シートを確認してください。');
      notified = true;
    }
  } catch (e) { Logger.log('通知失敗: ' + e); }
  return { message: '記録しました', notified: notified };
}
function appManualLogs_() {
  const sh = getSS_().getSheetByName('緊急対応記録');
  if (!sh || sh.getLastRow() < 2) return { rows: [] };
  const n = Math.min(20, sh.getLastRow() - 1);
  const tone = { 'すぐ対応': 'danger', '注意して対応': 'warn', '対応の目安': 'ok', '案内': 'info' };
  const rows = sh.getRange(sh.getLastRow() - n + 1, 1, n, 7).getValues().reverse().map(r => ({
    date: r[0] instanceof Date ? Utilities.formatDate(r[0], 'Asia/Tokyo', 'M/d HH:mm') : String(r[0]),
    name: String(r[1] || ''), group: String(r[2] || ''), category: String(r[3] || ''), tone: tone[r[4]] || 'info', summary: String(r[5] || ''), result: String(r[6] || '')
  }));
  return { rows: rows };
}


/***************************************************************
 * ★ 交通の運行状況（アプリの「連絡」タブに表示）
 *  スクリプトプロパティ TRAIN_LINES で路線を変えられる（1行に「表示名|運行情報ページURL|公式ページURL」、複数は改行か ; 区切り）
 *  既定：JR筑肥線（Yahoo!路線情報）。5分キャッシュ。
 *  読み取れないときは「公式ページで確認」だけを出す（誤った「平常」は出さない）
 ***************************************************************/
const APP_TRAIN_DEFAULT_ = 'JR筑肥線|https://transit.yahoo.co.jp/diainfo/522/0|https://www.jrkyushu.co.jp/trains/info/';
function appTrainLines_() {
  return String(prop_('TRAIN_LINES') || APP_TRAIN_DEFAULT_).split(/[\n;]+/).map(x => x.trim()).filter(Boolean).map(x => {
    const a = x.split('|').map(y => y.trim());
    return { name: a[0], url: a[1] || '', link: a[2] || a[1] || '' };
  }).filter(x => x.name && x.url);
}
function appTrainParse_(html) {
  const strip = t => String(t || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const blk = (html.match(/<div[^>]+id="mdServiceStatus"[\s\S]*?<\/dl>/) || [])[0];
  if (blk) {
    const dt = strip((blk.match(/<dt[^>]*>([\s\S]*?)<\/dt>/) || [])[1]).replace(/\[[^\]]*\]/g, '').trim();
    const dd = strip((blk.match(/<dd[^>]*>([\s\S]*?)<\/dd>/) || [])[1]);
    const normal = /平常/.test(dt) || /class="normal"/.test(blk);
    if (dt || dd) return { status: dt || (normal ? '平常運転' : '運行情報あり'), detail: dd, ok: normal };
  }
  const tr = html.match(/<p class="trouble">([\s\S]*?)<\/p>/);
  if (tr) return { status: '運行情報あり', detail: strip(tr[1]), ok: false };
  return null;
}
function appTrain_(fresh) {
  const cache = CacheService.getScriptCache();
  if (!fresh) { const c = cache.get('app_train'); if (c) return JSON.parse(c); }
  const lines = appTrainLines_().map(l => {
    const out = { name: l.name, link: l.link, status: '', detail: '', ok: null };
    try {
      const res = UrlFetchApp.fetch(l.url, { muteHttpExceptions: true, followRedirects: true,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36' } });
      const r = res.getResponseCode() === 200 ? appTrainParse_(res.getContentText('UTF-8')) : null;
      if (r) Object.assign(out, r); else out.status = '取得できませんでした';
    } catch (e) { out.status = '取得できませんでした'; }
    return out;
  });
  const result = { lines: lines, at: Utilities.formatDate(new Date(), 'Asia/Tokyo', 'M/d HH:mm') };
  cache.put('app_train', JSON.stringify(result), 300);
  return result;
}
/** エディタから実行して、運行状況が読み取れるか確認する */
function appTrainTest() { Logger.log(JSON.stringify(appTrain_(true), null, 2)); }


/***************************************************************
 * ★ 重要事項説明書（タブレット・PCで署名）
 *  ひな形：Googleドキュメント（スクリプトプロパティ JUSETSU_TEMPLATE_ID）
 *   本文中の {{利用者氏名}} {{利用者住所}} {{説明日}} {{同意日}} {{医療機関名}} {{診療科}} {{主治医}}
 *   {{医療機関所在地}} {{医療機関電話}} {{緊急住所}} {{緊急電話}} {{緊急氏名}} {{緊急続柄}}
 *   {{家族住所}} {{家族氏名}} を置き換え、{{説明者署名}} {{利用者署名}} {{家族署名}} の位置に手書きの署名画像を入れる
 *  保存先：JUSETSU_FOLDER_ID（無ければ「重要事項説明書（署名済み）」フォルダを作って覚える）
 *  記録：シート「重要事項説明の記録」
 ***************************************************************/
const APP_JUSETSU_FIELDS_ = ['利用者氏名', '利用者住所', '説明日', '同意日', '医療機関名', '診療科', '主治医', '医療機関所在地', '医療機関電話',
  '緊急住所', '緊急電話', '緊急氏名', '緊急続柄', '家族住所', '家族氏名'];
function appJusetsuFolder_(name) {
  const id = prop_('JUSETSU_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  // 福祉ボット2／重要事項説明書／yyyy年MM月／利用者名
  const ym = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy年MM月');
  const f = getOrCreateFolder(getOrCreateFolder(appPdfRoot_(), '重要事項説明書'), ym);
  return name ? getOrCreateFolder(f, name) : f;
}
function appJusetsuInfo_() {
  const tid = prop_('JUSETSU_TEMPLATE_ID');
  let template = '';
  if (tid) { try { template = DriveApp.getFileById(tid).getName(); } catch (e) { template = ''; } }
  const sh = getSS_().getSheetByName('重要事項説明の記録');
  let recent = [];
  if (sh && sh.getLastRow() >= 2) {
    const n = Math.min(15, sh.getLastRow() - 1);
    recent = sh.getRange(sh.getLastRow() - n + 1, 1, n, 5).getValues().reverse().map(r => ({
      at: r[0] instanceof Date ? Utilities.formatDate(r[0], 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') : String(r[0]), name: String(r[1]), staff: String(r[2]), date: String(r[3]), url: String(r[4]) }));
  }
  return { template: template, names: appJissekiNames_().names, recent: recent };
}
function appWareki_(ymd) {
  const m = String(ymd || '').match(/(\d{4})\D(\d{1,2})\D(\d{1,2})/);
  if (!m) return '令和　　年　　月　　日';
  const y = Number(m[1]) - 2018;
  return '令和' + (y === 1 ? '元' : y) + '年' + Number(m[2]) + '月' + Number(m[3]) + '日';
}
function appJusetsuMake_(data, sign, me) {
  const tid = prop_('JUSETSU_TEMPLATE_ID');
  if (!tid) throw new Error('ひな形が未設定です（スクリプトプロパティ JUSETSU_TEMPLATE_ID にGoogleドキュメントのIDを登録してください）');
  const name = String(data['利用者氏名'] || '').trim();
  if (!name) throw new Error('利用者の氏名を入れてください');
  const final = !!(sign && sign.user);
  if (sign && !sign.user) throw new Error('利用者の署名がありません');
  const vals = {};
  APP_JUSETSU_FIELDS_.forEach(k => vals[k] = String(data[k] || '').trim());
  vals['説明日'] = appWareki_(vals['説明日']);
  vals['同意日'] = final ? appWareki_(vals['同意日'] || data['説明日']) : '令和　　年　　月　　日';
  const stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd_HHmm');
  const copy = DriveApp.getFileById(tid).makeCopy('重要事項説明書_' + name + '_' + stamp, appPdfRoot_());
  try {
    const doc = DocumentApp.openById(copy.getId());
    const parts = [doc.getBody()];
    const hd = doc.getHeader(), ft = doc.getFooter();
    if (hd) parts.push(hd); if (ft) parts.push(ft);
    parts.forEach(b => APP_JUSETSU_FIELDS_.forEach(k => b.replaceText('\\{\\{' + k + '\\}\\}', vals[k] || '')));
    const body = doc.getBody();
    [['説明者署名', 'staff'], ['利用者署名', 'user'], ['家族署名', 'family']].forEach(([k, s]) => {
      let r;
      while ((r = body.findText('\\{\\{' + k + '\\}\\}'))) {
        const t = r.getElement().asText();
        t.deleteText(r.getStartOffset(), r.getEndOffsetInclusive());
        const b64 = sign && sign[s] ? String(sign[s]).replace(/^data:image\/\w+;base64,/, '') : '';
        if (!b64) { if (!final) t.insertText(r.getStartOffset(), s === 'family' ? '' : '（署名）'); continue; }
        const para = t.getParent();
        const img = para.insertInlineImage(para.getChildIndex(t) + 1, Utilities.newBlob(Utilities.base64Decode(b64), 'image/png', k + '.png'));
        const w = 140, h = Math.round(img.getHeight() * w / img.getWidth());
        img.setWidth(w).setHeight(h);
      }
    });
    doc.saveAndClose();
    const pdf = copy.getAs('application/pdf').setName(copy.getName() + '.pdf');
    if (!final) return { files: [{ name: pdf.getName(), b64: Utilities.base64Encode(pdf.getBytes()) }] };
    const saved = appJusetsuFolder_(name).createFile(pdf);
    let sh = getSS_().getSheetByName('重要事項説明の記録');
    if (!sh) { sh = getSS_().insertSheet('重要事項説明の記録'); sh.appendRow(['日時', '利用者', '説明者', '同意日', 'PDF', '家族の署名']); sh.setFrozenRows(1); }
    sh.appendRow([new Date(), name, me.name || '', vals['同意日'], saved.getUrl(), sign.family ? 'あり' : '']);
    return { message: '署名済みのPDFを保存しました', url: saved.getUrl(), files: [{ name: pdf.getName(), b64: Utilities.base64Encode(pdf.getBytes()) }] };
  } finally {
    copy.setTrashed(true);
  }
}

/** アプリから .docx を受け取り、Googleドキュメントに変換してひな形に登録する */
function appJusetsuSetup_(file) {
  if (!file.b64) throw new Error('ファイルがありません');
  const name = '重要事項説明書（署名用ひな形）';
  const boundary = 'fb' + Utilities.getUuid().replace(/-/g, '');
  const meta = JSON.stringify({ name: name, mimeType: 'application/vnd.google-apps.document' });
  const head = Utilities.newBlob('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta +
    '\r\n--' + boundary + '\r\nContent-Type: ' + (file.mime || 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') + '\r\n\r\n').getBytes();
  const tail = Utilities.newBlob('\r\n--' + boundary + '--').getBytes();
  const payload = head.concat(Utilities.base64Decode(file.b64)).concat(tail);
  const res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name', {
    method: 'post', contentType: 'multipart/related; boundary=' + boundary, payload: payload,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error('ドライブに登録できませんでした（' + res.getResponseCode() + '）: ' + res.getContentText().slice(0, 200));
  const id = JSON.parse(res.getContentText()).id;
  const text = DocumentApp.openById(id).getBody().getText();
  const missing = ['利用者氏名', '利用者署名'].filter(k => text.indexOf('{{' + k + '}}') < 0);
  PROPS_.setProperty('JUSETSU_TEMPLATE_ID', id);
  return { message: 'ひな形を登録しました' + (missing.length ? '（注意：' + missing.map(k => '{{' + k + '}}').join('・') + ' が見つかりません）' : ''), id: id,
    url: 'https://docs.google.com/document/d/' + id + '/edit' };
}

/** 初回だけエディタから実行：Googleドキュメントを扱う権限を許可する */
function appJusetsuAuth() {
  const d = DocumentApp.create('権限確認用（削除してかまいません）');
  DriveApp.getFileById(d.getId()).setTrashed(true);
  Logger.log('Googleドキュメントの権限はOKです');
}


/***************************************************************
 * ★ 送迎アラーム（送迎の30分前に担当へLINE通知）
 *  シート「送迎予定」：ID / 利用者 / 種類（迎え・送り） / 曜日（例：月火水木金） / 時刻（HH:mm） / 場所 / 担当 / メモ / 有効
 *  ・5分ごとのトリガー appSougeiCheck が、時刻の SOUGEI_LEAD 分前（既定30分）になった予定を担当へ通知
 *  ・担当はスタッフ一覧の「スタッフ名」→「LINEユーザーID」で探す（見つからなければ管理者へ）
 *  ・その日に欠席の連絡（打刻ログの【連絡】欠席）がある人は「送迎不要」として知らせる
 *  ・LINE_MUTE=1 のあいだは送らない（ログにだけ残る）
 ***************************************************************/
const APP_SOUGEI_HEAD_ = ['ID', '利用者', '種類', '曜日', '時刻', '場所', '担当', 'メモ', '有効'];
function appSougeiSheet_() {
  const ss = getSS_();
  let sh = ss.getSheetByName('送迎予定');
  if (!sh) {
    sh = ss.insertSheet('送迎予定');
    sh.getRange(1, 1, 1, APP_SOUGEI_HEAD_.length).setValues([APP_SOUGEI_HEAD_]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('E:E').setNumberFormat('@');
  }
  return sh;
}
function appSougeiRows_() {
  const sh = appSougeiSheet_();
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, APP_SOUGEI_HEAD_.length).getValues().map((r, i) => ({
    row: i + 2, id: String(r[0] || ''), name: String(r[1] || '').trim(), kind: String(r[2] || '迎え'), days: String(r[3] || ''),
    time: r[4] instanceof Date ? Utilities.formatDate(r[4], 'Asia/Tokyo', 'HH:mm') : String(r[4] || '').trim().replace(/^(\d):/, '0$1:'),
    place: String(r[5] || ''), staff: String(r[6] || ''), memo: String(r[7] || ''), on: !(r[8] === false || String(r[8]).toUpperCase() === 'FALSE')
  })).filter(x => x.name && /^\d{2}:\d{2}$/.test(x.time));
}
const APP_WDAY_ = '日月火水木金土';
function appSougeiSentKey_() { return 'SOUGEI_SENT_' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd'); }
function appSougeiAbsent_() {
  const today = appYmd_(new Date()), out = {};
  appAttendReadLog_(800).forEach(x => { if (appYmd_(x.t) === today && /【連絡】欠席/.test(x.log)) out[appNameKey_(x.name)] = true; });
  return out;
}
function appSougei_() {
  const lead = Number(prop_('SOUGEI_LEAD', '30')) || 30;
  const all = appSougeiRows_();
  const wd = APP_WDAY_[Number(Utilities.formatDate(new Date(), 'Asia/Tokyo', 'u')) % 7];
  const sent = JSON.parse(PROPS_.getProperty(appSougeiSentKey_()) || '[]');
  let absent = {}; try { absent = appSougeiAbsent_(); } catch (e) {}
  const today = all.filter(x => x.on && x.days.indexOf(wd) >= 0).sort((a, b) => a.time.localeCompare(b.time))
    .map(x => Object.assign({}, x, { sent: sent.indexOf(x.id) >= 0, absent: !!absent[appNameKey_(x.name)] }));
  const st = getSS_().getSheetByName('スタッフ一覧');
  let staff = [];
  if (st && st.getLastRow() >= 2) {
    const v = st.getDataRange().getValues(), h = v[0].map(x => String(x).trim());
    const iN = h.indexOf('スタッフ名'), iK = h.indexOf('所属区分'), iOn = h.indexOf('有効フラグ');
    staff = v.slice(1).filter(r => r[iN] && String(r[iK]).trim() !== '利用者' && !(iOn >= 0 && (r[iOn] === false || String(r[iOn]).toUpperCase() === 'FALSE'))).map(r => String(r[iN]).trim());
  }
  return { lead: lead, wday: wd, today: today, all: all, auto: ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'appSougeiCheck'),
    muted: prop_('LINE_MUTE') === '1', users: appJissekiNames_().names, staff: staff };
}
function appSougeiSave_(d) {
  // 新しく追加するときは、選んだ利用者ごとに同じ内容の予定を作る
  if (!d.id && Array.isArray(d.names) && d.names.length > 1) {
    const names = d.names.map(n => String(n).trim()).filter(Boolean);
    names.forEach(n => appSougeiSave_(Object.assign({}, d, { names: null, name: n })));
    return { message: names.length + '人分の送迎の予定を保存しました' };
  }
  if (!d.id && Array.isArray(d.names) && d.names.length === 1) d = Object.assign({}, d, { name: d.names[0] });
  const name = String(d.name || '').trim(), time = String(d.time || '').trim().replace(/^(\d):/, '0$1:');
  if (!name) throw new Error('利用者を入れてください');
  if (!/^\d{2}:\d{2}$/.test(time)) throw new Error('時刻を入れてください');
  const days = String(d.days || '').replace(/[^日月火水木金土]/g, '');
  if (!days) throw new Error('曜日を選んでください');
  const sh = appSougeiSheet_();
  const row = [d.id || Utilities.getUuid().slice(0, 8), name, d.kind === '送り' ? '送り' : '迎え', days, time, String(d.place || ''), String(d.staff || ''), String(d.memo || ''), d.on === false ? false : true];
  const hit = d.id ? appSougeiRows_().find(x => x.id === d.id) : null;
  if (hit) sh.getRange(hit.row, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
  return { message: '保存しました' };
}
function appSougeiDel_(id) {
  const hit = appSougeiRows_().find(x => x.id === id);
  if (!hit) throw new Error('予定が見つかりません');
  appSougeiSheet_().deleteRow(hit.row);
  return { message: '削除しました' };
}
function appSetupSougeiTrigger(off) {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'appSougeiCheck').forEach(t => ScriptApp.deleteTrigger(t));
  if (off === true) return { message: '送迎アラームを止めました' };
  ScriptApp.newTrigger('appSougeiCheck').timeBased().everyMinutes(5).create();
  return { message: '送迎アラームをオンにしました（5分ごとに確認）' };
}
function appSougeiStaffIds_() {
  const st = getSS_().getSheetByName('スタッフ一覧'), map = {};
  if (!st || st.getLastRow() < 2) return map;
  const v = st.getDataRange().getValues(), h = v[0].map(x => String(x).trim());
  const iN = h.indexOf('スタッフ名'), iId = h.indexOf('LINEユーザーID');
  v.slice(1).forEach(r => { if (r[iN] && r[iId]) map[appNameKey_(r[iN])] = String(r[iId]).trim(); });
  return map;
}
/** トリガー：5分ごと */
function appSougeiCheck() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    const lead = Number(prop_('SOUGEI_LEAD', '30')) || 30;
    const now = new Date();
    const nowMin = Number(Utilities.formatDate(now, 'Asia/Tokyo', 'H')) * 60 + Number(Utilities.formatDate(now, 'Asia/Tokyo', 'm'));
    const wd = APP_WDAY_[Number(Utilities.formatDate(now, 'Asia/Tokyo', 'u')) % 7];
    const key = appSougeiSentKey_();
    const sent = JSON.parse(PROPS_.getProperty(key) || '[]');
    const due = appSougeiRows_().filter(x => {
      if (!x.on || x.days.indexOf(wd) < 0 || sent.indexOf(x.id) >= 0) return false;
      const t = Number(x.time.slice(0, 2)) * 60 + Number(x.time.slice(3, 5));
      return nowMin >= t - lead && nowMin < t;      // 30分前〜時刻まで（トリガーの遅れも拾う）
    });
    if (!due.length) return;
    let absent = {}; try { absent = appSougeiAbsent_(); } catch (e) {}
    const ids = appSougeiStaffIds_();
    const groups = {};
    due.forEach(x => {
      const to = String(x.staff || '').split(/[、,，\s]+/).map(n => ids[appNameKey_(n)]).filter(Boolean);
      const k = (to.length ? to.join(',') : 'ADMIN');
      (groups[k] = groups[k] || []).push(x);
      sent.push(x.id);
    });
    Object.keys(groups).forEach(k => {
      const lines = groups[k].map(x => (absent[appNameKey_(x.name)] ? '🚫 ' : '🚐 ') + x.time + ' ' + x.kind + '　' + x.name + ' さん' +
        (x.place ? '（' + x.place + '）' : '') + (absent[appNameKey_(x.name)] ? '\n　→ 本日欠席の連絡あり（送迎不要の確認を）' : '') + (x.memo ? '\n　メモ：' + x.memo : '') +
        (k === 'ADMIN' ? '\n　担当：' + (x.staff || '未設定') : ''));
      const text = '⏰【送迎' + lead + '分前のお知らせ】\n' + lines.join('\n');
      const items = groups[k].map(x => { const ab = absent[appNameKey_(x.name)]; return { t: (ab ? '🚫 ' : '') + x.time + '　' + x.kind + '　' + x.name + ' さん',
        s: [x.place, ab ? '本日欠席の連絡あり（送迎不要の確認を）' : '', x.memo ? 'メモ：' + x.memo : '', k === 'ADMIN' ? '担当：' + (x.staff || '未設定') : ''].filter(Boolean).join('　') }; });
      const g0 = groups[k][0];
      const card = flexCard_({ title: '送迎' + lead + '分前のお知らせ', icon: '🚐', color: groups[k].some(x => absent[appNameKey_(x.name)]) ? FLEX_C_.warn : FLEX_C_.info,
        secs: [{ title: groups[k].length + '件', items: items }], buttons: [{ label: '今日の送迎を見る', go: 'sougei' }] });
      sendFlex_(k === 'ADMIN' ? adminIds : k.split(','), '🚐送迎 ' + g0.time + ' ' + g0.kind + ' ' + g0.name + 'さん' + (groups[k].length > 1 ? ' ほか' + (groups[k].length - 1) + '件' : ''), card, text);
    });
    PROPS_.setProperty(key, JSON.stringify(sent));
    // 前日以前の送信済みキーを掃除
    Object.keys(PROPS_.getProperties()).filter(p => /^SOUGEI_SENT_/.test(p) && p !== key).forEach(p => PROPS_.deleteProperty(p));
  } finally { lock.releaseLock(); }
}


/***************************************************************
 * ★ 受付端末（事業所の入口に置くタブレット・PC）での出退勤
 *  ・LINEを使っていない利用者さんも、名前を選んで出勤・退勤・離席・着席ができる
 *  ・端末は「端末キー」（スクリプトプロパティ KIOSK_KEY）で登録。管理者がアプリから発行・作り直し
 *  ・打刻のしくみはLINEと同じ（同じログ・出勤簿・15分丸め）。判定欄は「受付端末」
 *  ・打刻用の出退勤スプレッドシート「メンバー」G列に PIN（暗証番号）があれば入力を求める
 *    KIOSK_PIN=1 にすると、PINが無い人は受付端末で打刻できない
 *  ・LINEのIDが無い人は「KIOSK_xxxx」のIDを作ってメンバーに登録する
 ***************************************************************/
function appKioskSetup_(reset) {
  let k = prop_('KIOSK_KEY');
  if (!k || reset) { k = Utilities.getUuid().replace(/-/g, '').slice(0, 20); PROPS_.setProperty('KIOSK_KEY', k); }
  return { key: k, message: reset ? '端末キーを作り直しました（今までの受付端末は使えなくなります）' : '' };
}
function appKioskPeople_() {
  const map = {};
  const sh = appPunchSS_().getSheetByName('メンバー');
  if (sh && sh.getLastRow() >= 2) {
    sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(7, Math.min(sh.getLastColumn(), 7))).getValues().forEach((r, i) => {
      const name = String(r[1] || '').trim(); if (!name) return;
      const key = appNameKey_(name);
      if (map[key] && map[key].id) return;
      map[key] = { row: i + 2, id: String(r[0] || '').trim(), name: name, type: String(r[2] || '').trim() === '利用者' ? '利用者' : 'スタッフ',
        kana: String(r[5] || '').trim(), pin: String(r[6] == null ? '' : r[6]).trim() };
    });
  }
  // スタッフ一覧の「利用者」で、メンバーに居ない人も出す
  try { appJissekiNames_().names.forEach(n => { const k = appNameKey_(n); if (!map[k]) map[k] = { row: 0, id: '', name: n, type: '利用者', kana: '', pin: '' }; }); } catch (e) {}
  Object.keys(map).forEach(k => { if (!map[k].kana) { try { map[k].kana = appKana_(map[k].name) || ''; } catch (e) {} } });
  return map;
}
function appKioskApi_(p) {
  const key = prop_('KIOSK_KEY');
  if (!key || String(p.kiosk || '') !== key) throw new Error('この端末は受付端末として登録されていません（管理者に登録してもらってください）');
  const people = appKioskPeople_();
  if (p.app === 'kioskList') {
    const today = appYmd_(new Date()), byId = {}, byName = {};
    appAttendReadLog_(1500).filter(x => appYmd_(x.t) === today).forEach(x => { (byId[x.id] = byId[x.id] || []).push(x); (byName[appNameKey_(x.name)] = byName[appNameKey_(x.name)] || []).push(x); });
    const list = Object.keys(people).map(k => {
      const x = people[k];
      const logs = (x.id && byId[x.id]) || byName[k] || [];
      const sm = appAttendSummarize_(logs);
      return { name: x.name, kana: x.kana, type: x.type, pin: !!x.pin, state: sm.state, inTime: sm.inTime, outTime: sm.outTime, pickup: sm.pickup || '' };
    }).sort((a, b) => (a.kana || a.name).localeCompare(b.kana || b.name, 'ja'));
    return { people: list, now: Utilities.formatDate(new Date(), 'Asia/Tokyo', 'HH:mm'), test: appAttendTest_(), pinRequired: prop_('KIOSK_PIN') === '1' };
  }
  // kioskPunch
  const x = people[appNameKey_(p.name)];
  if (!x) throw new Error('名前が見つかりません');
  if (x.pin) { if (String(p.pin || '') !== x.pin) throw new Error('暗証番号が違います'); }
  else if (prop_('KIOSK_PIN') === '1') throw new Error('暗証番号が登録されていません。職員に伝えてください');
  if (['in', 'out', 'away', 'back'].indexOf(String(p.kind)) < 0) throw new Error('受付端末でできるのは、出勤・退勤・離席・着席です');
  if (!x.id && appAttendTest_()) x.id = 'KIOSK_TEST_' + appNameKey_(x.name);   // テスト中は本番のメンバー表に書かない
  if (!x.id) {
    x.id = 'KIOSK_' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
    const sh = appPunchSS_().getSheetByName('メンバー');
    if (sh && x.row) sh.getRange(x.row, 1).setValue(x.id);
    else if (sh) sh.appendRow([x.id, x.name, x.type]);
  }
  const me = { userId: x.id, name: x.name, role: x.type === '利用者' ? 'member' : 'staff', kubun: x.type, via: 'kiosk' };
  const r = appAttendPunch_(me, { kind: String(p.kind), pickup: String(p.pickup || ''), kiosk: true });
  return Object.assign({}, r, { name: x.name });
}


/***************************************************************
 * ★ 運行状況が変わったらLINEで知らせる（旧 trafficCheck の代わり）
 *  アプリの「交通の運行状況」と同じ読み取り（appTrain_）を使う
 ***************************************************************/
function appTrafficCheck() {
  // 15分おきに呼ばれる。朝夕（6〜10時・16〜19時）は毎回、それ以外の時間は1時間に1回だけ確認する
  const now = new Date(), h = Number(Utilities.formatDate(now, 'Asia/Tokyo', 'H'));
  const peak = (h >= 6 && h < 10) || (h >= 16 && h < 19);
  const lastRun = Number(PROPS_.getProperty('TRAFFIC_RUN_AT') || 0);
  if (!peak && now.getTime() - lastRun < 55 * 60 * 1000) return;
  PROPS_.setProperty('TRAFFIC_RUN_AT', String(now.getTime()));
  const r = appTrain_(true);
  const last = JSON.parse(PROPS_.getProperty('TRAFFIC_LAST') || '{}');
  r.lines.forEach(l => {
    if (l.ok === null) return;                       // 読み取れなかったときは何もしない
    const key = l.ok ? 'OK' : (l.status + '|' + l.detail);
    const prev = last[l.name];
    if (prev === key || (prev === undefined && l.ok)) { last[l.name] = key; return; }
    const ttext = l.ok ? '🚃【' + l.name + '】平常運転に戻りました' : '🚃【' + l.name + '】' + l.status + '\n' + l.detail + (l.link ? '\n' + l.link : '');
    const sent = sendGroupFlex_('🚃' + l.name + '：' + (l.ok ? '平常運転に戻りました' : l.status), flexCard_({ title: l.name, icon: '🚃', color: l.ok ? FLEX_C_.ok : FLEX_C_.err,
      secs: [{ title: l.ok ? '平常運転に戻りました' : l.status, color: l.ok ? FLEX_C_.ok : FLEX_C_.err, items: l.ok ? [] : [{ t: l.detail || '詳しくは運行情報を確認してください' }] }],
      buttons: !l.ok && /^https?:/.test(String(l.link || '')) ? [{ label: '運行情報を見る', url: l.link }] : [] }), ttext);
    // 送れたときだけ「知らせ済み」にする（LINEの通数切れなどで送れなかったら、次の回にもう一度送る）
    if (sent) last[l.name] = key; else appHbLog_('LINE', '運行状況', l.name + ' の知らせを送れませんでした。次の回に送り直します');
  });
  PROPS_.setProperty('TRAFFIC_LAST', JSON.stringify(last));
}

/***************************************************************
 * ★ 定期実行（トリガー）をまとめて設定 ── 本番切り替えのときに1回だけ実行
 *  旧ボットのトリガーを整理したもの。同じ関数のトリガーは作り直す（二重にならない）
 *  ※ 旧ボットのトリガーは、同じ日に削除してください（両方動くとLINE通知やカレンダーが二重になります）
 ***************************************************************/
const APP_TRIGGERS_ = [
  // 旧ボットと同じ間隔（2026-11-04 の旧トリガー一覧より）
  // 利用者の期限
  ['checkUserDeadlines',             t => t.everyDays(1).atHour(11)],      // 旧：11時〜12時
  ['addYellowUsersToCalendarNoDup',  t => t.everyDays(1).atHour(12)],      // 旧：12時〜1時
  // 請負業務の当日通知（控えの1回。ふだんは送迎アラーム・運行状況の定期実行に相乗りして約10分おきに確認）
  ['notifyTodaysTaskDaily',          t => t.everyDays(1).atHour(13)],      // 旧：13時〜16時
  // メールの取り込み（Gmailのラベル）
  ['checkHeatstrokeInfoAndNotify',   t => t.everyMinutes(15)],             // 旧：dailyCheck 15分おき＋本体1時間おき → 15分おき1本に
  ['fetchWeatherInfoEmails_v2',      t => t.everyHours(1)],                // 旧：1時間おき
  ['fetchDisabilityContactEmails_v2',t => t.everyHours(1)],                // 旧：1時間おき
  ['fetchWageCenterEmails_v2',       t => t.everyHours(1)],                // 旧：1時間おき
  ['fetchAndNotifyDisasterInfo',     t => t.everyDays(1).atHour(9)],       // 旧：9時〜10時
  // 福岡市の新着情報・運行状況
  ['saveRssData',                    t => t.everyHours(2)],                // 旧：2時間おき
  ['appPrefNewsCheck',               t => t.everyHours(4)],                // 福岡県 障がい福祉課の新着（ページを読む）
  ['appGimuCheck',                   t => t.everyDays(1).atHour(10)],      // 減算・義務のチェック（期限が近い・過ぎたら週1回まで管理者へ）
  ['appTrafficCheck',                t => t.everyMinutes(15)],             // 朝夕（6〜10時・16〜19時）は15分おき、ほかは1時間おき（中で間引く）
  ['appInfectionCheck',              t => t.everyHours(3)],                // 感染症の流行情報をシートに残す（LINEはお知らせBotが送る）
  // 新しく加えたもの
  ['appSougeiCheck',                 t => t.everyMinutes(5)],
  ['appBookMonthlyRollover',         t => t.onMonthDay(1).atHour(0).nearMinute(10)],
  // 見守り（毎朝の点検・毎月の控え）
  ['appHealthCheck',                 t => t.everyDays(1).atHour(8)],
  ['appBackupMonthly',               t => t.onMonthDay(1).atHour(3)]
];
function appSetupTriggers() {
  const names = APP_TRIGGERS_.map(x => x[0]);
  // 定期実行は「見守り役」（T_関数名）を通して動かす：動いた時刻・成否・エラーを記録する
  ScriptApp.getProjectTriggers().filter(t => names.indexOf(t.getHandlerFunction()) >= 0 || names.indexOf(t.getHandlerFunction().replace(/^T_/, '')) >= 0).forEach(t => ScriptApp.deleteTrigger(t));
  const made = [];
  APP_TRIGGERS_.forEach(([fn, set]) => {
    if (typeof globalThis[fn] !== 'function') { Logger.log('関数がありません: ' + fn); return; }
    const h = typeof globalThis['T_' + fn] === 'function' ? 'T_' + fn : fn;
    set(ScriptApp.newTrigger(h).timeBased()).create();
    made.push(fn);
  });
  const msg = made.length + '個の定期実行を設定しました。\n旧ボットのトリガーは削除してください。\n\n' + made.join('\n');
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) {}
  return { message: msg };
}


/***************************************************************
 * ★ LINEのリッチメニュー（スタッフ用6つ・利用者用4つ）
 *  画像は GitHub Pages の richmenu_staff.png / richmenu_member.png（2500×1686）
 *  ボタンはアプリ（LIFF）の各画面を開く：https://liff.line.me/LIFF_ID?go=画面
 *  ・スタッフ用を全員の既定にし、スタッフ一覧の所属区分「利用者」の人には利用者用を付ける
 *  ・前に作った「福祉ボット2」のメニューは消してから作り直す（何度実行してもよい）
 *  ・メッセージは送らないので、LINE_MUTE=1 のテスト中でも実行してよい（新ボットだけに効く）
 ***************************************************************/
const LIFF_ID_DEFAULT_RM_ = '2012317109-NntFQtKE';
function appSetupRichMenu() {
  const liff = 'https://liff.line.me/' + prop_('LIFF_ID', LIFF_ID_DEFAULT_RM_);
  const pages = String(prop_('PAGES_URL', 'https://t244t.github.io/fukushi-bot/')).replace(/\/?$/, '/');
  const call = (method, url, payload, type) => {
    const o = { method: method, headers: { Authorization: 'Bearer ' + LINE_TOKEN }, muteHttpExceptions: true };
    if (payload !== undefined) { o.payload = payload; o.contentType = type || 'application/json'; }
    const r = UrlFetchApp.fetch(url, o);
    if (r.getResponseCode() < 200 || r.getResponseCode() >= 300) throw new Error(url.replace(/^https:\/\/[^/]+/, '') + ' : ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 200));
    return r.getContentText() ? JSON.parse(r.getContentText()) : {};
  };
  if (!LINE_TOKEN) throw new Error('LINE_TOKEN が未設定です');
  // 前のメニューを消す
  // 前に付けた別名（fb2-…）を先に外す（別名が付いたままだとメニューを消せないため）
  (call('get', 'https://api.line.me/v2/bot/richmenu/alias/list').aliases || []).filter(a => /^fb2-/.test(a.richMenuAliasId))
    .forEach(a => call('delete', 'https://api.line.me/v2/bot/richmenu/alias/' + a.richMenuAliasId));
  (call('get', 'https://api.line.me/v2/bot/richmenu/list').richmenus || []).filter(m => /^福祉ボット2/.test(m.name))
    .forEach(m => call('delete', 'https://api.line.me/v2/bot/richmenu/' + m.richMenuId));
  const grid = (cols, rows, gos) => gos.map((g, i) => {
    const w = Math.floor(2500 / cols), h = Math.floor(1686 / rows), c = i % cols, r = Math.floor(i / cols);
    return { bounds: { x: c * w, y: r * h, width: c === cols - 1 ? 2500 - c * w : w, height: r === rows - 1 ? 1686 - r * h : h }, action: { type: 'uri', uri: liff + '?go=' + g } };
  });
  const make = (name, img, cols, rows, gos) => {
    const id = call('post', 'https://api.line.me/v2/bot/richmenu', JSON.stringify({ size: { width: 2500, height: 1686 }, selected: true, name: name, chatBarText: 'メニュー', areas: grid(cols, rows, gos) })).richMenuId;
    const png = UrlFetchApp.fetch(pages + img + '?v=' + Date.now()).getBlob().getBytes();
    call('post', 'https://api-data.line.me/v2/bot/richmenu/' + id + '/content', png, 'image/png');
    return id;
  };
  // ── タブ付きのメニュー：上の帯（高さ250）がタブ、下の 3×2 がボタン。タブを押すと別名（エイリアス）のメニューへ切り替わる
  const TAB_H = 250;
  const tabbed = (name, img, tabAliases, cur, gos) => {
    const n = tabAliases.length, tw = Math.floor(2500 / n), areas = [];
    tabAliases.forEach((al, i) => areas.push({ bounds: { x: i * tw, y: 0, width: i === n - 1 ? 2500 - i * tw : tw, height: TAB_H }, action: { type: 'richmenuswitch', richMenuAliasId: al, data: 'tab=' + al } }));
    const cw = Math.floor(2500 / 3), ch = Math.floor((1686 - TAB_H) / 2);
    gos.forEach((g, i) => { const c = i % 3, r = Math.floor(i / 3);
      areas.push({ bounds: { x: c * cw, y: TAB_H + r * ch, width: c === 2 ? 2500 - c * cw : cw, height: r === 1 ? 1686 - TAB_H - ch : ch }, action: { type: 'uri', uri: liff + '?go=' + g } }); });
    const id = call('post', 'https://api.line.me/v2/bot/richmenu', JSON.stringify({ size: { width: 2500, height: 1686 }, selected: true, name: name, chatBarText: 'メニュー', areas: areas })).richMenuId;
    const png = UrlFetchApp.fetch(pages + img + '?v=' + Date.now()).getBlob().getBytes();
    call('post', 'https://api-data.line.me/v2/bot/richmenu/' + id + '/content', png, 'image/png');
    return id;
  };
  const GO_A = ['attend', 'home', 'deadlines', 'sougei', 'contact', 'records'];                 // 毎日
  const GO_B = ['manual', 'shelter', 'stock', 'eisei', 'quarantine', 'info'];                   // 安全・情報
  const GO_C = ['jisseki', 'adattend', 'kasan', 'gimu', 'roster', 'health'];                    // 管理（管理者だけ）
  const SA = ['fb2-staff-a', 'fb2-staff-b'], AA = ['fb2-admin-a', 'fb2-admin-b', 'fb2-admin-c'];
  const ids = {
    'fb2-staff-a': tabbed('福祉ボット2 スタッフ 毎日', 'richmenu_staff_a.png', SA, 0, GO_A),
    'fb2-staff-b': tabbed('福祉ボット2 スタッフ 安全・情報', 'richmenu_staff_b.png', SA, 1, GO_B),
    'fb2-admin-a': tabbed('福祉ボット2 管理者 毎日', 'richmenu_admin_a.png', AA, 0, GO_A),
    'fb2-admin-b': tabbed('福祉ボット2 管理者 安全・情報', 'richmenu_admin_b.png', AA, 1, GO_B),
    'fb2-admin-c': tabbed('福祉ボット2 管理者 管理', 'richmenu_admin_c.png', AA, 2, GO_C)
  };
  // 別名（エイリアス）を付け直す
  Object.keys(ids).forEach(al => call('post', 'https://api.line.me/v2/bot/richmenu/alias', JSON.stringify({ richMenuAliasId: al, richMenuId: ids[al] })));
  const memberId = make('福祉ボット2 利用者', 'richmenu_member.png', 2, 2, ['attend', 'mybook', 'manual', 'info']);
  call('post', 'https://api.line.me/v2/bot/user/all/richmenu/' + ids['fb2-staff-a']);
  // 利用者には利用者用、管理者には管理タブのあるメニューを付ける
  // アプリのログインと同じ見分け方（スタッフ一覧の権限・所属区分、ADMIN_LINE_IDS）＋打刻用スプレッドシートの「メンバー」（所属＝利用者）
  const um = appUserMap_(), isId = id => /^U[0-9a-f]{32}$/.test(id);
  const adminIds = Object.keys(um).filter(id => isId(id) && um[id].role === 'admin');
  const userSet = new Set(Object.keys(um).filter(id => isId(id) && um[id].role === 'member'));
  try {
    const pm = appPunchSS_().getSheetByName('メンバー');
    if (pm && pm.getLastRow() >= 2) pm.getRange(2, 1, pm.getLastRow() - 1, 3).getValues().forEach(r => {
      const id = String(r[0] || '').trim();
      if (isId(id) && String(r[2] || '').trim() === '利用者' && !(um[id] && um[id].role !== 'member')) userSet.add(id);
    });
  } catch (e) { Logger.log('打刻のメンバー：' + e.message); }
  const userIds = [...userSet];
  PROPS_.setProperties({ RM_MEMBER_ID: memberId, RM_ADMIN_ID: ids['fb2-admin-a'] });   // アプリを開いたときの自動付け替えに使う
  for (let i = 0; i < userIds.length; i += 500) call('post', 'https://api.line.me/v2/bot/richmenu/bulk/link', JSON.stringify({ richMenuId: memberId, userIds: userIds.slice(i, i + 500) }));
  if (adminIds.length) call('post', 'https://api.line.me/v2/bot/richmenu/bulk/link', JSON.stringify({ richMenuId: ids['fb2-admin-a'], userIds: adminIds }));
  const msg = 'リッチメニュー（タブ付き）を作りました。\nスタッフ用（毎日／安全・情報）：全員の既定\n管理者用（毎日／安全・情報／管理）：' + adminIds.length + '人\n利用者用：' + userIds.length + '人\n（LINEアプリを開き直すと切り替わります）';
  Logger.log(msg);
  try { SpreadsheetApp.getActive().toast(msg, 'リッチメニュー', 15); } catch (e) {}   // 待たずに終わる通知（alert だと OK を押すまで終わらない）
  return { message: msg };
}


/***************************************************************
 * ★ ホームの「新着のお知らせ」（各機関のメール・災害・福岡市の新着をまとめて新しい順）
 ***************************************************************/
const APP_INBOX_IDS_ = ['disaster', 'kansen', 'shogai', 'chingin', 'weather', 'news', 'pref'];
// 天候・災害・感染症（すぐ知りたい）と、行政・関係機関からのお知らせ（読んでおく）に分けてホームに出す
const APP_INBOX_CAT_ = { weather: 'safe', disaster: 'safe', kansen: 'safe', shogai: 'gov', chingin: 'gov', news: 'gov', pref: 'gov' };
function appInbox_() {
  const items = [], now = Date.now(), today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  const soon = Utilities.formatDate(new Date(now + 7 * 864e5), 'Asia/Tokyo', 'yyyy-MM-dd');
  APP_INBOX_IDS_.forEach(id => {
    try {
      const v = appViewCached_(id);
      const all = (v.items || []).map((it, i) => { const m = it.sum || {}; return { view: id, cat: APP_INBOX_CAT_[id] || 'gov', src: v.title, i: i, ot: String(it.title || ''), title: String(m.t || it.title || '').slice(0, 80), sum: m.s || '', due: m.due || '', k: m.k || '', prev: m.prev || '', date: it.date || '', ts: appInboxTs_(it.date) }; });
      let list = all;
      if (id === 'weather') {
        // 種類ごとに一番新しいものだけ（36時間以内。無ければ一番新しい1件）。別の名前の情報に引き継がれた古い情報も外す
        const seen = {};
        list = all.filter(x => { const k = x.k || x.ot; if (seen[k]) return false; seen[k] = 1; if (x.prev) seen[x.prev] = 1; return true; });
        const near = list.filter(x => now - x.ts < 36 * 3600e3);
        list = near.length ? near : list.slice(0, 1);
      } else if (id === 'shogai' || id === 'chingin') {
        const seen = {};   // 再送・訂正・期限延長は、新しい方だけ
        list = all.filter(x => { if (!x.k) return true; if (seen[x.k]) return false; seen[x.k] = 1; return true; });
      }
      // 新しい6件に加えて、締切が7日以内のものは少し前に届いたものでも出す
      list.filter((x, n) => n < 6 || (x.due && x.due >= today && x.due <= soon)).forEach(x => { delete x.k; delete x.prev; items.push(x); });
    } catch (e) {}
  });
  items.sort((a, b) => b.ts - a.ts);
  const isDue = x => x.due && x.due >= today && x.due <= soon;
  const gov = items.filter(x => x.cat === 'gov');
  return { items: items.filter(x => x.cat === 'safe').slice(0, 10).concat(gov.filter(isDue).slice(0, 12), gov.filter(x => !isDue(x) && !(x.due && x.due < today)).slice(0, 10)) };
}
function appInboxTs_(d) {
  const m = String(d || '').match(/(\d{4})\D(\d{1,2})\D(\d{1,2})(?:\D+(\d{1,2}):(\d{2}))?/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0)).getTime() : 0;
}


/***************************************************************
 * ★ 感染症の流行情報（福岡県感染症情報センター「県内の流行状況」）
 *  読み取り方は「Fukushi お知らせBot」の checkInfectionUpdate と同じ（Shift_JIS）
 *  ・変わったら「感染症流行情報」シートに1行残す（アプリの情報・新着・待機期間の画面に出す）
 *  ・LINEへの通知はお知らせBotが送っているので、ここでは送らない（二重にならないように）
 ***************************************************************/
const APP_INFECTION_URL_ = prop_('INFECTION_URL', 'https://www.fihes.pref.fukuoka.jp/~idsc_fukuoka/');
function appInfectionParse_(html) {
  // タグを全部外した文字で探す（見出しの途中にタグがあっても見つかるように）
  const text = String(html).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);/g, (m, d) => String.fromCharCode(Number(d)))
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/[ \t\r\n　]+/g, ' ');
  // ① 新しいページ（2026年〜）：「感染症流行状況」のカード（疾患名 数値 人/定点 [注意報] 報告数 ○人 ▲増加）
  const week = (text.match(/【週報】\s*(\d{4}年第\d+週[^発]*?)\s*発行日[:：]?\s*(\d{4}年\d+月\d+日)/) || []);
  const re = /([^\s\d▲▼→()（）※・]{2,30}?)\s+([\d.]+)\s*人\s*\/\s*定点\s*(警報継続|警報|注意報)?\s*報告数\s*([\d,]+)\s*人\s*([▲▼→])?\s*(増加|減少|横ばい|同数)?/g;
  const cards = [];
  let m;
  while ((m = re.exec(text))) cards.push({ name: m[1], value: m[2], level: m[3] ? (m[3] === '注意報' ? '注意報' : '警報') : '', count: m[4], trend: (m[5] || '') + (m[6] || '') });
  if (cards.length) {
    const seen = {};
    const items = cards.filter(c => !seen[c.name] && (seen[c.name] = 1)).map(c => ({
      name: c.name, level: c.level, value: c.value, count: c.count, trend: c.trend,
      text: c.name + '　' + c.value + '人/定点（報告数' + c.count + '人）' + (c.trend ? '　' + c.trend : '') + (c.level ? '　【' + c.level + '】' : '')
    }));
    // 注意報・警報を先に
    items.sort((x, y) => (y.level ? 1 : 0) - (x.level ? 1 : 0));
    const raw = items.map(x => x.name + x.value + x.level).join('|');
    return { raw: raw, items: items, week: week[1] ? week[1].trim() + '（発行 ' + week[2] + '）' : '' };
  }
  // ② 以前のページ：「県内の流行状況 … 詳しくは」の文章
  const old = text.match(/県\s*内\s*の\s*流\s*行\s*状\s*況([\s\S]+?)(?:詳しくは|詳細は|過去の)/);
  if (!old) return null;
  const rawOld = old[1].replace(/\s+/g, ' ').trim();
  const items = rawOld.split(/[・●■◆]/).map(x => x.trim()).filter(x => x.length > 3).map(t => {
    const level = /警報/.test(t) && !/警報.{0,6}解除/.test(t) ? '警報' : /注意報/.test(t) && !/注意報.{0,6}解除/.test(t) ? '注意報' : /解除/.test(t) ? '解除' : '';
    const name = (t.match(/^[「『]?([^のは、。「」『』\s]{2,20}?)[」』]?(?:の|は|が)/) || [])[1] || '';
    return { text: t, level: level, name: name };
  });
  return items.length ? { raw: rawOld, items: items } : null;
}
function appInfection_(fresh) {
  const cache = CacheService.getScriptCache();
  if (!fresh) { const c = cache.get('app_infection'); if (c) return JSON.parse(c); }
  let r = null, detail = '';
  try { r = appInfectionFromPortal_(); } catch (e) { detail = '新しいページ：' + e.message; Logger.log(detail); }
  if (!r) try {
    const res = UrlFetchApp.fetch(APP_INFECTION_URL_, { muteHttpExceptions: true, followRedirects: true });
    const code = res.getResponseCode();
    if (code !== 200) detail = 'ページの応答 ' + code;
    else {
      // 新しいページはUTF-8、以前のページはShift_JIS。「流行状況」が読める方を使う
      let html = res.getContentText('UTF-8');
      if (!/流行状況/.test(html)) { const sj = res.getContentText('Shift_JIS'); if (/流行状況/.test(sj)) html = sj; }
      r = appInfectionParse_(html);
      if (!r) detail = '「県内の流行状況」の部分が見つかりません';
    }
  } catch (e) { detail = e.message; Logger.log('感染症情報：' + e.message); }
  if (!r) return { items: [], error: '読み取れませんでした', detail: detail, url: APP_INFECTION_URL_ };
  if (r.raw !== PROPS_.getProperty('APP_INFECTION_LAST')) {
    const ss = getSS_();
    let sh = ss.getSheetByName('感染症流行情報');
    if (!sh) { sh = ss.insertSheet('感染症流行情報'); sh.appendRow(['日時', '見出し', '内容', 'URL']); sh.setFrozenRows(1); }
    const alerts = r.items.filter(x => x.level === '警報' || x.level === '注意報');
    const head = alerts.length ? alerts.map(x => (x.name || '感染症') + '（' + x.level + '）').join('・') + ' 発表中' : '県内の流行状況が更新されました';
    sh.insertRowAfter(1);
    sh.getRange(2, 1, 1, 4).setValues([[new Date(), head + (r.week ? '（' + r.week.replace(/（.*$/, '') + '）' : ''), r.items.map(x => '・' + x.text).join('\n'), APP_INFECTION_URL_]]);
    PROPS_.setProperty('APP_INFECTION_LAST', r.raw);
    try { appClearCache_(); } catch (e) {}
    try { appInfectionNotify_(r, alerts); } catch (e) { appHbLog_('エラー', '感染症の知らせ', e.message); }
  }
  const out = { items: r.items, week: r.week || '', at: Utilities.formatDate(new Date(), 'Asia/Tokyo', 'M/d HH:mm'), url: APP_INFECTION_URL_ };
  cache.put('app_infection', JSON.stringify(out), 3600);
  return out;
}
/** トリガー用（3時間ごと） */
function appInfectionCheck() { appInfection_(true); }

/** エディタから実行して、感染症情報が読み取れるか確認する */
function appInfectionTest() { Logger.log(JSON.stringify(appInfection_(true), null, 2)); }





/** 新しい県のページ（2026年〜）：portal-data の定点把握CSVから、県全体の最新週を読む
 *  CSV列：year,week,disease_id,level,region_id,block_id,value,alert_level,report_count
 *  level=0 が県全体、disease_id は DATA.diseases の並び（0から）、value は定点当たり報告数 */
function appInfectionFromPortal_() {
  const p = appInfectionPortal_();
  if (!p.data || !p.data.diseases) throw new Error('病名の一覧が読めません');
  const names = p.data.diseases.map(d => d.name);
  const th = p.data.alertThresholds || {};
  const rows = p.t3.split(/\r?\n/).filter(l => /^\d{4},/.test(l)).map(l => l.split(','))
    .filter(c => c[3] === '0').map(c => ({ y: +c[0], w: +c[1], id: +c[2], v: Number(c[6]), al: String(c[7] || '').trim(), n: Number(c[8] || 0) }));
  if (!rows.length) throw new Error('県全体のデータがありません');
  const key = r => r.y * 100 + r.w;
  const last = Math.max.apply(null, rows.map(key));
  const prevKey = Math.max.apply(null, rows.map(key).filter(k => k < last));
  const prev = {}; rows.filter(r => key(r) === prevKey).forEach(r => prev[r.id] = r.v);
  const lv = (r, name) => {
    const a = r.al;
    if (a) {
      if (/継続|cont/i.test(a)) return '警報継続';
      if (/警報|warn|^2$|^3$/i.test(a)) return '警報';
      if (/注意|caution|^1$/i.test(a)) return '注意報';
    }
    const t = th[name];
    if (t && r.v >= t[0]) return '警報';
    const caution = { 'インフルエンザ': 10, '水痘': 4, '流行性耳下腺炎': 3 }[name];
    if (caution && r.v >= caution) return '注意報';
    return '';
  };
  const main = { '新型コロナウイルス感染症': 1, 'インフルエンザ': 1, '急性呼吸器感染症': 1, 'ＲＳウイルス感染症': 1 };
  const items = rows.filter(r => key(r) === last).map(r => {
    const name = names[r.id] || ('疾患' + r.id);
    const level = lv(r, name);
    const pv = prev[r.id];
    const trend = pv === undefined ? '' : r.v > pv ? '▲増加' : r.v < pv ? '▼減少' : '→横ばい';
    const v = r.v.toFixed(2);
    return { name: name, level: level, value: v, count: String(r.n), trend: trend, main: !!main[name],
      text: name + '　' + v + '人/定点（報告数' + r.n + '人）' + (trend ? '　' + trend : '') + (level ? '　【' + level + '】' : '') };
  }).filter(x => x.level || x.main);
  items.sort((a, b) => (b.level ? 1 : 0) - (a.level ? 1 : 0) || (b.main ? 1 : 0) - (a.main ? 1 : 0));
  const y = Math.floor(last / 100), w = last % 100;
  // ISO週の月曜〜日曜
  const jan4 = new Date(y, 0, 4), mon = new Date(jan4.getTime() - ((jan4.getDay() + 6) % 7) * 864e5 + (w - 1) * 7 * 864e5), sun = new Date(mon.getTime() + 6 * 864e5);
  const md = d => (d.getMonth() + 1) + '/' + d.getDate();
  return { raw: items.map(x => x.name + x.value + x.level).join('|'), items: items, week: y + '年第' + w + '週（' + md(mon) + '〜' + md(sun) + '）', alertRaw: rows.filter(r => r.al).slice(-3).map(r => r.al) };
}

/** 感染症ページのデータ（portal-data の t3＝定点把握CSV）を取り出す */
function appInfectionPortal_() {
  // ページ本体が srcdoc などに入っていて &quot; や &#10; に置き換わっているので、先に元に戻す
  const h = UrlFetchApp.fetch(APP_INFECTION_URL_, { muteHttpExceptions: true }).getContentText('UTF-8')
    .replace(/&#x([0-9a-f]+);/gi, (x, c) => String.fromCharCode(parseInt(c, 16))).replace(/&#(\d+);/g, (x, c) => String.fromCharCode(Number(c)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const m = h.match(/<script[^>]*id=["']?portal-data["']?[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('portal-data が見つかりません');
  const pd = JSON.parse(m[1]);
  const dec = v => {
    if (!v) return '';
    if (!pd.gz) return String(v);
    return Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(v), 'application/x-gzip')).getDataAsString('UTF-8');
  };
  const dm = h.match(/const DATA = (\{[\s\S]*?\});\s*\n/);
  let data = null; try { data = dm ? JSON.parse(dm[1]) : null; } catch (e) {}
  return { t3: dec(pd.t3), data: data };
}


/***************************************************************
 * ★ 名簿の管理（アプリから、名簿のシートをまとめて確認・追加・修正）
 *  同じ人が「スタッフ一覧」「利用者管理」「メールアドレスリスト」「ふりがな」に分かれて載っているので、
 *  1人ずつ、どの表に載っているか・足りない項目は何かを一覧で確認できるようにする。
 *  出退勤ボットの「メンバー」は見るだけ（書き込まない）。
 ***************************************************************/
const APP_ROSTER_ = [
  { key: 'staff', sheet: 'スタッフ一覧', name: 'スタッフ名', label: 'スタッフ一覧', note: 'LINE・一斉連絡・権限' },
  { key: 'users', sheet: '利用者管理', name: 0, label: '利用者管理', note: '受給者証などの期限', only: '利用者' },
  { key: 'mail',  sheet: 'メールアドレスリスト', name: 0, label: 'メールアドレスリスト', note: '会議の招待' },
  { key: 'kana',  sheet: 'ふりがな', name: 0, label: 'ふりがな', note: 'あいうえお順の並び', head: ['氏名', 'ふりがな'] }
];
function appRosterSheet_(def, create) {
  let sh = getSS_().getSheetByName(def.sheet);
  if (!sh && create && def.head) { sh = getSS_().insertSheet(def.sheet); sh.appendRow(def.head); sh.setFrozenRows(1); }
  return sh;
}
function appRosterTable_(def) {
  const sh = appRosterSheet_(def);
  if (!sh || sh.getLastRow() < 1) return { headers: [], rows: [], nameIdx: -1 };
  const v = sh.getDataRange().getValues();
  const headers = v[0].map((h, i) => String(h || '').replace(/\s+/g, ' ').trim() || ('列' + (i + 1)));
  const nameIdx = typeof def.name === 'number' ? def.name : headers.indexOf(def.name);
  const rows = v.slice(1).map((r, i) => ({ row: i + 2, r: r })).filter(x => nameIdx >= 0 && String(x.r[nameIdx] || '').trim());
  return { sh: sh, headers: headers, rows: rows, nameIdx: nameIdx };
}
function appRoster_() {
  const people = {};
  const get = n => { const k = appNameKey_(n); return people[k] = people[k] || { name: String(n).trim(), key: k, in: {}, kubun: '', store: '', line: false, mail: false, active: true }; };
  APP_ROSTER_.forEach(def => {
    const t = appRosterTable_(def);
    const hi = h => t.headers.indexOf(h);
    t.rows.forEach(x => {
      const p = get(x.r[t.nameIdx]);
      p.in[def.key] = true;
      if (def.key === 'staff') {
        p.kubun = String(x.r[hi('所属区分')] || '').trim(); p.store = String(x.r[hi('店舗名')] || '').trim();
        p.line = !!String(x.r[hi('LINEユーザーID')] || '').trim(); if (String(x.r[hi('メールアドレス')] || '').trim()) p.mail = true;
        const f = x.r[hi('有効フラグ')]; p.active = !(f === false || String(f).toUpperCase() === 'FALSE');
      }
      if (def.key === 'mail' && /@/.test(String(x.r[1] || ''))) p.mail = true;
      if (def.key === 'users' && !p.kubun) p.kubun = '利用者';
    });
  });
  // 出退勤ボットのメンバー（見るだけ）
  try {
    const sh = appPunchSS_().getSheetByName('メンバー');
    if (sh && sh.getLastRow() >= 2) sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues().forEach(r => {
      if (!String(r[1] || '').trim()) return;
      const k = appNameKey_(r[1]); if (people[k]) people[k].in.punch = true;
      else { const p = get(r[1]); p.in.punch = true; p.kubun = String(r[2] || '').trim() === '利用者' ? '利用者' : 'スタッフ'; }
    });
  } catch (e) {}
  const list = Object.keys(people).map(k => {
    const p = people[k];
    p.kana = (people[k].in.kana ? appKanaMap_()[k] : '') || appKana_(p.name) || '';
    const user = p.kubun === '利用者';
    const miss = [];
    if (!p.in.staff) miss.push('スタッフ一覧');
    if (user && !p.in.users) miss.push('利用者管理');
    if (!user && !p.mail) miss.push('メール');
    if (!p.line) miss.push('LINE');
    if (!p.in.kana && !p.kana) miss.push('ふりがな');
    p.miss = p.active ? miss : [];
    return p;
  }).sort((a, b) => (a.kana || a.name).localeCompare(b.kana || b.name, 'ja'));
  return { people: list, sheets: APP_ROSTER_.map(d => ({ key: d.key, label: d.label, note: d.note, only: d.only || '' })) };
}
function appRosterRow_(key, name) {
  const def = APP_ROSTER_.find(d => d.key === key);
  if (!def) throw new Error('対象外の表です');
  const t = appRosterTable_(def);
  const x = t.rows.find(y => appNameKey_(y.r[t.nameIdx]) === appNameKey_(name));
  const fields = t.headers.map((h, i) => {
    const v = x ? x.r[i] : '';
    const type = v instanceof Date ? 'date' : typeof v === 'boolean' || /フラグ$/.test(h) ? 'bool' : /日$|期限|終了|開始|更新月/.test(h) ? 'date' : 'text';
    return { h: h, i: i, type: type, v: v instanceof Date ? Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd') : typeof v === 'boolean' ? v : String(v == null ? '' : v), name: i === t.nameIdx };
  });
  return { exists: !!x, fields: fields, label: def.label, sheetMissing: !t.sh };
}
function appRosterSave_(key, name, values, add) {
  const def = APP_ROSTER_.find(d => d.key === key);
  if (!def) throw new Error('対象外の表です');
  const sh = appRosterSheet_(def, true);
  if (!sh) throw new Error('「' + def.sheet + '」シートがありません');
  const t = appRosterTable_(def);
  let x = t.rows.find(y => appNameKey_(y.r[t.nameIdx]) === appNameKey_(name));
  if (!x && !add) throw new Error('この表に ' + name + ' さんの行がありません');
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const row = x ? x.row : sh.getLastRow() + 1;
    const cur = x ? x.r.slice() : t.headers.map(() => '');
    if (!x) cur[t.nameIdx] = name;
    Object.keys(values).forEach(h => {
      const i = t.headers.indexOf(h); if (i < 0) return;
      let v = values[h];
      if (v === true || v === false) {}
      else if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) { const a = String(v).split('-').map(Number); v = new Date(a[0], a[1] - 1, a[2]); }
      else v = String(v == null ? '' : v).trim();
      cur[i] = v;
    });
    if (key === 'staff' && !x) {
      const iId = t.headers.indexOf('スタッフID'), iOn = t.headers.indexOf('有効フラグ');
      if (iId >= 0 && !cur[iId]) cur[iId] = appRosterNewId_(t, iId, values['所属区分'] === '利用者' ? 'R' : 'S');
      if (iOn >= 0 && cur[iOn] === '') cur[iOn] = true;
    }
    sh.getRange(row, 1, 1, Math.max(cur.length, 1)).setValues([cur.length ? cur : [name]]);
  } finally { lock.releaseLock(); }
  try { appClearCache_(); } catch (e) {}
  return { message: def.label + 'を' + (x ? '更新' : '追加') + 'しました' };
}
function appRosterNewId_(t, iId, prefix) {
  let max = 0;
  t.rows.forEach(x => { const m = String(x.r[iId] || '').match(new RegExp('^' + prefix + '(\\d+)$')); if (m) max = Math.max(max, Number(m[1])); });
  return prefix + String(max + 1).padStart(3, '0');
}
/** 新しい人をまとめて登録（スタッフ一覧＋必要な表） */
function appRosterAdd_(d) {
  const name = String(d.name || '').trim();
  if (!name) throw new Error('氏名を入れてください');
  const exist = appRoster_().people.find(p => p.key === appNameKey_(name) && p.in.staff);
  if (exist) throw new Error(name + ' さんはもうスタッフ一覧にいます。一覧から開いて直してください');
  const kubun = String(d.kubun || 'スタッフ'), done = [];
  appRosterSave_('staff', name, { 'スタッフ名': name, '所属区分': kubun, '店舗名': d.store || '', 'メールアドレス': d.mail || '' }, true); done.push('スタッフ一覧');
  if (kubun === '利用者') { appRosterSave_('users', name, {}, true); done.push('利用者管理'); }
  if (/@/.test(String(d.mail || ''))) { const t = appRosterTable_(APP_ROSTER_[2]); appRosterSave_('mail', name, t.headers[1] ? { [t.headers[1]]: d.mail } : {}, true); done.push('メールアドレスリスト'); }
  if (d.kana) { appRosterSave_('kana', name, { 'ふりがな': d.kana }, true); done.push('ふりがな'); }
  return { message: name + ' さんを登録しました（' + done.join('・') + '）。LINEのIDは、本人がアプリかLINEで登録すると入ります。' };
}

/***************************************************************
 * ★ 目次シート（全部のシートへのリンクを種類別に並べる。メニューから何度でも作り直せる）
 ***************************************************************/
function appMakeIndex() {
  const ss = getSS_();
  let sh = ss.getSheetByName('目次');
  if (!sh) sh = ss.insertSheet('目次', 0); else sh.clear();
  const groups = [
    ['名簿・設定', /^(スタッフ一覧|利用者管理|メールアドレスリスト|ふりがな|マニュアル連絡先|送迎予定|アプリ設定|設定|管理表|待機期間管理|検温管理)$/],
    ['テンプレート', /テンプレート/],
    ['ログ・自動で記録', /ログ|送信|記録$|情報$|^news$|集計|チェック|打刻/],
  ];
  const all = ss.getSheets().filter(x => x.getName() !== '目次' && x.getName() !== 'トップ');
  const used = {};
  const out = [['福祉ボット２ 目次（' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') + ' 更新）', '', '']];
  const add = (title, list) => {
    if (!list.length) return;
    out.push(['', '', '']); out.push(['■ ' + title + '（' + list.length + '）', '', '']);
    list.forEach(x => { used[x.getName()] = 1; out.push(['=HYPERLINK("#gid=' + x.getSheetId() + '","' + x.getName().replace(/"/g, '""') + '")', x.isSheetHidden() ? '（非表示）' : '', x.getLastRow() > 1 ? (x.getLastRow() - 1) + '行' : '']); });
  };
  groups.forEach(([t, re]) => add(t, all.filter(x => !used[x.getName()] && re.test(x.getName()))));
  add('記録（帳票の入力）', all.filter(x => !used[x.getName()]));
  sh.getRange(1, 1, out.length, 3).setValues(out);
  sh.getRange(1, 1).setFontSize(14).setFontWeight('bold');
  out.forEach((r, i) => { if (/^■/.test(r[0])) sh.getRange(i + 1, 1).setFontWeight('bold').setBackground('#e4f2e6'); });
  sh.setColumnWidth(1, 360); sh.setColumnWidth(2, 90); sh.setColumnWidth(3, 80);
  ss.setActiveSheet(sh);
  try { SpreadsheetApp.getUi().alert('目次を作りました（' + all.length + 'シート）'); } catch (e) {}
}

/***************************************************************
 * ★ お知らせを今すぐ最新にする（テスト中でも実行してよいものだけ）
 *  メールを「既読」にしない取り込み・福岡市の新着・感染症情報だけを動かす。
 *  天候情報・熱中症は「未読のメールだけ取り込んで既読にする」作りなので、
 *  旧ボットが動いている間に新で実行すると旧の分を横取りしてしまう → 切り替えまで実行しない。
 ***************************************************************/
function appCatchUpFeeds() {
  const done = [];
  [['saveRssData', '福岡市の新着情報'], ['fetchDisabilityContactEmails_v2', '障がい福祉の連絡メール'],
   ['fetchWageCenterEmails_v2', '賃金向上センター'], ['appInfectionCheck', '感染症の流行情報'], ['appPrefNewsCheck', '福岡県 障がい福祉課の新着']].forEach(([fn, label]) => {
    try { globalThis[fn](); done.push('✓ ' + label); } catch (e) { done.push('✗ ' + label + '：' + e.message); }
  });
  try { appClearCache_(); } catch (e) {}
  const msg = 'お知らせを最新にしました\n' + done.join('\n');
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) {}
}


/***************************************************************
 * ★ 衛生管理の記録（店舗の衛生管理計画＝HACCP の月次記録表 ＋ 事業所の衛生・感染対策）
 *  シート
 *   衛生管理の場所 ：場所 / 区分（店舗・事業所）
 *   衛生チェック項目：区分 / 場所（全店舗・事業所・店舗名） / 項目 / 種類（check・temp） / 基準（例 <=10） / 頻度（毎日・毎週・毎月・3か月・6か月・1年） / 順番 / 有効 / 説明
 *   衛生管理記録   ：日付 / 場所 / 項目 / 結果（○・×・数値） / 記録者 / 特記事項 / 更新日時
 *  シートが無ければ、初めて開いたときに既定の内容で作る（あとはシートで自由に直してよい）
 ***************************************************************/
const APP_EISEI_PLACES_ = [['事業所', '事業所'], ['伊都国即売会', '店舗'], ['糸島ねぎぼうず', '店舗'], ['唐泊ストアー', '店舗'], ['ITOSHIMASHOP', '店舗']];
const APP_EISEI_ITEMS_ = [
  // 区分, 場所, 項目, 種類, 基準, 頻度, 説明
  ['一般衛生管理', '全店舗', '原材料・商品の受入の確認', 'check', '', '毎日', '外観・におい・包装の破れ・温度を確認'],
  ['一般衛生管理', '全店舗', '冷蔵庫・冷蔵ショーケースの温度', 'temp', '<=10', '毎日', '10℃以下（℃で記録）'],
  ['一般衛生管理', '全店舗', '冷凍庫の温度', 'temp', '<=-15', '毎日', '-15℃以下（無い店は空欄のまま）'],
  ['一般衛生管理', '全店舗', '交差汚染・二次汚染の防止', 'check', '', '毎日', '生鮮品と加工品・土付き野菜を分けて保管・陳列'],
  ['一般衛生管理', '全店舗', '器具・台・かごの洗浄・消毒', 'check', '', '毎日', '使用後に洗浄し、アルコール等で消毒'],
  ['一般衛生管理', '全店舗', 'トイレの洗浄・消毒', 'check', '', '毎日', '便座・ドアノブ・水洗レバー・手洗い'],
  ['一般衛生管理', '全店舗', '従業員の健康管理', 'check', '', '毎日', '体調・下痢や発熱・手指の傷・服装の確認'],
  ['一般衛生管理', '全店舗', '衛生的な手洗いの実施', 'check', '', '毎日', '作業前・トイレ後・汚れ物を触った後'],
  ['重要管理', '全店舗', '要冷蔵品・加工品の期限と表示の確認', 'check', '', '毎日', '消費期限・保存温度の表示、期限切れの撤去'],
  ['月次確認', '全店舗', '衛生管理計画の振り返り（月次確認）', 'check', '', '毎月', '記録表を見直し、問題があれば対策を決める'],
  ['日々の衛生', '事業所', '換気（1日2回以上）', 'check', '', '毎日', '窓開け・換気扇'],
  ['日々の衛生', '事業所', '共用部の消毒', 'check', '', '毎日', 'ドアノブ・手すり・スイッチ・机・いす'],
  ['日々の衛生', '事業所', 'トイレの清掃・消毒', 'check', '', '毎日', ''],
  ['日々の衛生', '事業所', '手洗い場・消毒液・ペーパーの補充', 'check', '', '毎日', ''],
  ['日々の衛生', '事業所', '利用者・スタッフの体調確認', 'check', '', '毎日', '検温・せき・下痢などの症状。体調不良は感染症報告へ'],
  ['日々の衛生', '事業所', 'ごみの処理・分別', 'check', '', '毎日', ''],
  ['定期点検', '事業所', '冷蔵庫・電子レンジの清掃', 'check', '', '毎週', ''],
  ['定期点検', '事業所', '嘔吐物処理セットの点検', 'check', '', '毎月', '手袋・マスク・エプロン・次亜塩素酸・袋がそろっているか'],
  ['感染対策（義務）', '事業所', '感染症対策委員会の開催', 'check', '', '3か月', '3か月に1回以上。議事は会議録に'],
  ['感染対策（義務）', '事業所', '感染症の研修', 'check', '', '6か月', '年2回以上（新しく入った人にも）'],
  ['感染対策（義務）', '事業所', '感染症の訓練（シミュレーション）', 'check', '', '6か月', '年2回以上'],
  ['感染対策（義務）', '事業所', '感染症の指針・マニュアルの見直し', 'check', '', '1年', '']
];
function appEiseiSheets_() {
  const ss = getSS_();
  let pl = ss.getSheetByName('衛生管理の場所');
  if (!pl) { pl = ss.insertSheet('衛生管理の場所'); pl.getRange(1, 1, 1, 2).setValues([['場所', '区分（店舗・事業所）']]).setFontWeight('bold'); pl.getRange(2, 1, APP_EISEI_PLACES_.length, 2).setValues(APP_EISEI_PLACES_); pl.setFrozenRows(1); }
  let it = ss.getSheetByName('衛生チェック項目');
  if (!it) {
    it = ss.insertSheet('衛生チェック項目');
    it.getRange(1, 1, 1, 9).setValues([['区分', '場所（全店舗・事業所・店舗名）', '項目', '種類（check・temp）', '基準（例 <=10）', '頻度', '順番', '有効', '説明']]).setFontWeight('bold');
    it.getRange(2, 1, APP_EISEI_ITEMS_.length, 9).setValues(APP_EISEI_ITEMS_.map((r, i) => [r[0], r[1], r[2], r[3], r[4], r[5], i + 1, true, r[6]]));
    it.setFrozenRows(1); it.setColumnWidth(3, 260); it.setColumnWidth(9, 320);
  }
  let rec = ss.getSheetByName('衛生管理記録');
  if (!rec) { rec = ss.insertSheet('衛生管理記録'); rec.getRange(1, 1, 1, 7).setValues([['日付', '場所', '項目', '結果', '記録者', '特記事項（×のときの対応）', '更新日時']]).setFontWeight('bold'); rec.setFrozenRows(1); rec.getRange('A:A').setNumberFormat('@'); rec.getRange('D:D').setNumberFormat('@'); }
  return { pl: pl, it: it, rec: rec };
}
function appEiseiConf_() {
  const { pl, it } = appEiseiSheets_();
  const places = pl.getLastRow() >= 2 ? pl.getRange(2, 1, pl.getLastRow() - 1, 2).getValues().filter(r => String(r[0]).trim()).map(r => ({ name: String(r[0]).trim(), kind: /店/.test(String(r[1])) ? '店舗' : '事業所' })) : [];
  const items = it.getLastRow() >= 2 ? it.getRange(2, 1, it.getLastRow() - 1, 9).getValues().filter(r => String(r[2]).trim() && !(r[7] === false || String(r[7]).toUpperCase() === 'FALSE'))
    .map(r => ({ group: String(r[0]), place: String(r[1]).trim(), name: String(r[2]).trim(), type: String(r[3]).trim() === 'temp' ? 'temp' : 'check', rule: String(r[4] || '').trim(), freq: String(r[5] || '毎日').trim() || '毎日', order: Number(r[6]) || 999, note: String(r[8] || '') }))
    .sort((a, b) => a.order - b.order) : [];
  return { places: places, items: items };
}
function appEiseiFor_(conf, place) {
  const p = conf.places.find(x => x.name === place) || { name: place, kind: '事業所' };
  return conf.items.filter(i => i.place === p.name || i.place === '全部' || (i.place === '全店舗' && p.kind === '店舗') || (i.place === '事業所' && p.kind === '事業所'));
}
function appEiseiRecords_(place, fromYmd, toYmd) {
  const { rec } = appEiseiSheets_();
  if (rec.getLastRow() < 2) return [];
  return rec.getRange(2, 1, rec.getLastRow() - 1, 7).getValues().map((r, i) => ({
    row: i + 2, date: r[0] instanceof Date ? Utilities.formatDate(r[0], 'Asia/Tokyo', 'yyyy-MM-dd') : String(r[0]), place: String(r[1]), item: String(r[2]), result: String(r[3]), who: String(r[4]), note: String(r[5])
  })).filter(x => (!place || x.place === place) && (!fromYmd || x.date >= fromYmd) && (!toYmd || x.date <= toYmd));
}
const APP_EISEI_DAYS_ = { '毎日': 1, '毎週': 7, '毎月': 31, '3か月': 92, '6か月': 183, '1年': 366 };
function appEiseiJudge_(item, v) {
  if (item.type !== 'temp') return v;
  const n = Number(String(v).replace(/[^\d.\-]/g, ''));
  if (String(v).trim() === '' || isNaN(n)) return v;
  const m = item.rule.match(/^(<=|>=|<|>)\s*(-?[\d.]+)/);
  if (!m) return v;
  const t = Number(m[2]), ok = m[1] === '<=' ? n <= t : m[1] === '>=' ? n >= t : m[1] === '<' ? n < t : n > t;
  return ok ? 'ok' : 'ng';
}
function appEiseiDay_(place, date) {
  const conf = appEiseiConf_();
  if (!place) place = (conf.places[0] || {}).name || '事業所';
  const d = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  const items = appEiseiFor_(conf, place);
  const since = Utilities.formatDate(new Date(new Date(d + 'T00:00:00+09:00').getTime() - 400 * 864e5), 'Asia/Tokyo', 'yyyy-MM-dd');
  const recs = appEiseiRecords_(place, since, d);
  const out = items.map(i => {
    const today = recs.find(r => r.date === d && r.item === i.name);
    const done = recs.filter(r => r.item === i.name && r.result && r.result !== '×').map(r => r.date).sort();
    const last = done.length ? done[done.length - 1] : '';
    let due = false, next = '';
    if (i.freq !== '毎日') {
      const days = APP_EISEI_DAYS_[i.freq] || 31;
      if (i.freq === '毎週') { const dt = new Date(d + 'T00:00:00+09:00'); const mon = new Date(dt.getTime() - ((dt.getUTCDay() + 6) % 7) * 864e5); due = !last || last < Utilities.formatDate(mon, 'Asia/Tokyo', 'yyyy-MM-dd'); }
      else if (i.freq === '毎月') due = !last || last.slice(0, 7) < d.slice(0, 7);
      else { const nx = last ? new Date(new Date(last + 'T00:00:00+09:00').getTime() + days * 864e5) : null; next = nx ? Utilities.formatDate(nx, 'Asia/Tokyo', 'yyyy-MM-dd') : ''; due = !last || next <= Utilities.formatDate(new Date(new Date(d + 'T00:00:00+09:00').getTime() + 14 * 864e5), 'Asia/Tokyo', 'yyyy-MM-dd'); }
    }
    return Object.assign({}, i, { result: today ? today.result : '', who: today ? today.who : '', memo: today ? today.note : '', last: last, next: next, due: due });
  });
  return { place: place, date: d, places: conf.places, items: out };
}
function appEiseiSave_(place, date, rows, me) {
  if (!place) throw new Error('場所がありません');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('日付がありません');
  const conf = appEiseiConf_(), items = appEiseiFor_(conf, place);
  const { rec } = appEiseiSheets_();
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  let n = 0;
  try {
    const exist = appEiseiRecords_(place, date, date);
    const now = new Date();
    rows.forEach(r => {
      const it = items.find(i => i.name === r.item); if (!it) return;
      const res = String(r.result == null ? '' : r.result).trim();
      if (!res) return;
      if ((res === '×' || appEiseiJudge_(it, res) === 'ng') && !String(r.note || '').trim()) throw new Error('「' + it.name + '」が×（基準外）のときは、特記事項（どう対応したか）を書いてください');
      const vals = [date, place, it.name, res, me.name || '', String(r.note || '').trim(), now];
      const hit = exist.find(x => x.item === it.name);
      if (hit) rec.getRange(hit.row, 1, 1, 7).setValues([vals]); else rec.appendRow(vals);
      n++;
    });
  } finally { lock.releaseLock(); }
  return { message: n + '項目を記録しました' };
}
function appEiseiMonth_(place, ym) {
  const conf = appEiseiConf_();
  if (!place) place = (conf.places[0] || {}).name || '事業所';
  if (!/^\d{4}-\d{2}$/.test(ym)) ym = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM');
  const items = appEiseiFor_(conf, place).filter(i => i.freq === '毎日');
  const recs = appEiseiRecords_(place, ym + '-01', ym + '-31');
  return { place: place, ym: ym, places: conf.places, items: items.map(i => ({ name: i.name, type: i.type, rule: i.rule, group: i.group })),
    records: recs.map(r => ({ date: r.date, item: r.item, result: r.result, who: r.who, note: r.note, ng: r.result === '×' || appEiseiJudge_(items.find(i => i.name === r.item) || { type: 'check' }, r.result) === 'ng' })) };
}


/***************************************************************
 * ★ 処遇改善加算 計画書の準備（届出・報告）
 *  年度ごとに、加算区分・見込額・要件のチェック・職場環境等要件の取組を「処遇改善計画」シートに保存（1年度1行・JSON）。
 *  提出そのものは、指定権者の正式な様式（別紙様式2-1〜2-3のExcel）で行う。ここはその下書き・確認用。
 ***************************************************************/
function appShoguSheet_() {
  const ss = getSS_();
  let sh = ss.getSheetByName('処遇改善計画');
  if (!sh) { sh = ss.insertSheet('処遇改善計画'); sh.getRange(1, 1, 1, 4).setValues([['年度', '更新日時', '記録者', 'データ（アプリが使う）']]).setFontWeight('bold'); sh.setFrozenRows(1); }
  return sh;
}
function appShogu_(nendo) {
  const sh = appShoguSheet_();
  const rows = sh.getLastRow() >= 2 ? sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues() : [];
  const list = rows.map(r => String(r[0]));
  const hit = rows.find(r => String(r[0]) === String(nendo));
  let data = null; try { data = hit ? JSON.parse(hit[3]) : null; } catch (e) {}
  return { nendo: nendo, data: data, years: list, tpl: appShoguTplInfo_(), updated: hit && hit[1] instanceof Date ? Utilities.formatDate(hit[1], 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') + ' ' + hit[2] : '' };
}
function appShoguSave_(nendo, data, me) {
  if (!/^\d{4}$/.test(String(nendo))) throw new Error('年度がありません');
  const sh = appShoguSheet_();
  const json = JSON.stringify(data);
  if (json.length > 45000) throw new Error('内容が長すぎます');
  const last = sh.getLastRow();
  const keys = last >= 2 ? sh.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0])) : [];
  const i = keys.indexOf(String(nendo));
  const row = [String(nendo), new Date(), me.name || '', json];
  if (i >= 0) sh.getRange(i + 2, 1, 1, 4).setValues([row]); else sh.appendRow(row);
  return { message: nendo + '年度の計画を保存しました' };
}

/* ---- 処遇改善 計画書：指定権者の Excel 様式（ひな形）を Drive に置き、記入済みファイルを保存 ----
   ひな形：福祉ボット2/処遇改善/（スクリプトプロパティ SHOGU_TEMPLATE_ID）
   記入済み：福祉ボット2/処遇改善/令和○年度/ 。セルの書き込みは画面側（ブラウザ）で行い、元の書式・数式・チェックボックスはそのまま残す */
const APP_XLSX_MIME_ = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
function appShoguFolder_() { return getOrCreateFolder(appPdfRoot_(), '処遇改善'); }
function appShoguTplInfo_() {
  const id = prop_('SHOGU_TEMPLATE_ID');
  if (!id) return null;
  try { const f = DriveApp.getFileById(id); if (f.isTrashed()) return null; return { name: f.getName(), updated: Utilities.formatDate(f.getLastUpdated(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'), url: f.getUrl() }; }
  catch (e) { return null; }
}
function appShoguTpl_() {
  const id = prop_('SHOGU_TEMPLATE_ID');
  if (!id) throw new Error('Excel のひな形がまだ登録されていません');
  const f = DriveApp.getFileById(id);
  return { name: f.getName(), b64: Utilities.base64Encode(f.getBlob().getBytes()) };
}
function appShoguTplSave_(name, b64) {
  if (!b64) throw new Error('ファイルがありません');
  name = String(name || '処遇改善計画書_ひな形.xlsx').replace(/[\\/:*?"<>|]/g, '_');
  if (!/\.xlsx$/i.test(name)) name = name.replace(/\.[^.]*$/, '') + '.xlsx';
  const blob = Utilities.newBlob(Utilities.base64Decode(b64), APP_XLSX_MIME_, 'ひな形_' + name);
  const old = prop_('SHOGU_TEMPLATE_ID');
  const f = appShoguFolder_().createFile(blob);
  PROPS_.setProperty('SHOGU_TEMPLATE_ID', f.getId());
  if (old && old !== f.getId()) { try { DriveApp.getFileById(old).setTrashed(true); } catch (e) {} }
  return { message: 'ひな形を登録しました', tpl: appShoguTplInfo_() };
}
function appShoguFileSave_(nendo, name, b64) {
  if (!b64) throw new Error('ファイルがありません');
  const y = Number(nendo) || new Date().getFullYear();
  const folder = getOrCreateFolder(appShoguFolder_(), '令和' + (y - 2018) + '年度');
  name = String(name || '処遇改善計画書.xlsx').replace(/[\\/:*?"<>|]/g, '_');
  const f = folder.createFile(Utilities.newBlob(Utilities.base64Decode(b64), APP_XLSX_MIME_, name));
  return { message: 'Drive に保存しました', url: f.getUrl(), name: f.getName() };
}

/* ---- まとめて送信（施設外実績記録表など、1枚に1か月分ある帳票）----
   一時保存した複数日を日付順に1行ずつ記録し、テンプレートへの転記も1日ずつ行う。
   PDF は「同じ月の最後の日」のときだけ作り、LINE 通知は最後に1回だけ送る。
   途中で失敗したら、それまでに記録できた日数（done）を返す（画面側はその分を一覧から外す） */
let APP_BATCH_ = null;
function appSubmitBatch_(name, list) {
  if (!Array.isArray(list) || !list.length) throw new Error('送る記録がありません');
  if (list.length > 31) throw new Error('一度に送れるのは31日分までです');
  const fd = appFieldsCached_(name).fields.find(f => !f.hidden && f.type === 'date');
  const ym = d => fd ? String((d || {})[fd.index] || '').slice(0, 7) : '';
  let done = 0, pdfs = [], note = '', error = '';
  APP_BATCH_ = { skipPdf: false, lines: [] };
  try {
    list.forEach((data, i) => {
      const next = list[i + 1];
      APP_BATCH_.skipPdf = !!next && ym(next) === ym(data);
      const r = appSubmit_(name, data || {}, {});
      done++;
      if (r.pdfs && r.pdfs.length) pdfs = pdfs.concat(r.pdfs);
      if (r.note) note = r.note;
    });
  } catch (e) {
    error = e.message;
  } finally {
    const lines = APP_BATCH_.lines, bp = APP_BATCH_.pdfs || [];
    APP_BATCH_ = null;
    if (done) {
      try {
        const text = '🆕【' + name + '】' + done + '日分をまとめて記録しました' + (lines.length ? '\n' + lines.join('\n') : '');
        sendGroupFlex_('🆕' + name + '：' + done + '日分をまとめて記録しました', flexCard_({ title: name, icon: '🆕', color: FLEX_C_.info, sub: done + '日分をまとめて記録しました',
          secs: bp.length ? [{ title: 'PDF（' + bp.length + '）', max: 12, items: bp }] : (lines.length ? [{ title: '内容', items: lines.slice(0, 6).map(l => ({ t: l.replace(/\n/g, '　').replace(/^・/, '') })) }] : []),
          note: bp.length ? '青い文字を押すとPDFが開きます' : '' }), text);
      } catch (e) { Logger.log('まとめて送信の通知：' + e.message); }
    }
  }
  if (error) return { ok: false, done: done, error: error, pdfs: pdfs };
  return { ok: true, done: done, message: done + '日分を記録しました', note: note, pdfs: pdfs };
}

/* ---- プレビュー用：1か月分を書きためるテンプレートは、プレビューの前の状態に戻す ----
   （施設外実績記録テンプレート・施設外タイムシートは日ごとに書き足すため、戻さないと本番に残ってしまう） */
const APP_PREVIEW_KEEP_ = { '施設外実績記録表': ['施設外実績記録テンプレート', '施設外タイムシート'] };
function appPreviewBackup_(name) { return appPreviewBackupSheets_(APP_PREVIEW_KEEP_[name] || []); }
function appPreviewBackupSheets_(names) {
  const ss = getSS_();
  return (names || []).map(n => {
    const sh = ss.getSheetByName(n);
    if (!sh) return null;
    const copy = sh.copyTo(ss).setName('_preview_bak_' + n.slice(0, 20) + '_' + Date.now());
    copy.hideSheet();
    return { sh: sh, copy: copy };
  }).filter(Boolean);
}
function appPreviewRestore_(bak) {
  (bak || []).forEach(b => {
    try {
      const r = b.copy.getMaxRows(), c = b.copy.getMaxColumns();
      if (b.sh.getMaxRows() < r) b.sh.insertRowsAfter(b.sh.getMaxRows(), r - b.sh.getMaxRows());
      if (b.sh.getMaxColumns() < c) b.sh.insertColumnsAfter(b.sh.getMaxColumns(), c - b.sh.getMaxColumns());
      b.sh.getRange(1, 1, b.sh.getMaxRows(), b.sh.getMaxColumns()).clearContent();
      b.copy.getRange(1, 1, r, c).copyTo(b.sh.getRange(1, 1, r, c));
    } catch (e) { Logger.log('プレビュー後の戻し：' + e.message); }
    try { getSS_().deleteSheet(b.copy); } catch (e) {}
  });
  SpreadsheetApp.flush();
}
/* まとめて送る前のプレビュー：一時保存した複数日を仮の行に書き、日ごとに転記して、
   月ごとに書式（PDF）を作って返す。終わったら仮の行とテンプレートを元に戻す（記録・通知・保存はしない） */
function appFormPreviewBatch_(name, list) {
  if (!Array.isArray(list) || !list.length) throw new Error('プレビューする記録がありません');
  if (list.length > 31) throw new Error('一度にプレビューできるのは31日分までです');
  const { form, sh } = appSheet_(name);
  const pdfFns = form.fn.filter(fn => !/^app/.test(fn));
  if (!pdfFns.length) throw new Error('この帳票にはテンプレート（PDF）がありません');
  const info = appFieldsCached_(name).fields;
  const fd = info.find(f => !f.hidden && f.type === 'date');
  const ym = d => fd ? String((d || {})[fd.index] || '').slice(0, 7) : '';
  const toRow = data => info.map(f => {
    if (f.auto) return '';
    const v = data[f.index];
    if ((v == null || v === '') && f.label === 'タイムスタンプ') return new Date();
    if (v == null || v === '') return '';
    if (f.type === 'date') { const d = new Date(String(v) + 'T00:00:00+09:00'); return isNaN(d.getTime()) ? v : d; }
    if (f.type === 'number') { const n = Number(v); return isNaN(n) ? v : n; }
    if (f.type === 'datetime') { const d = new Date(String(v).slice(0, 16) + ':00+09:00'); return isNaN(d.getTime()) ? v : d; }
    if (f.type === 'check') return String(v).toUpperCase() === 'TRUE';
    if (f.type === 'image') return '';
    return v;
  });
  const lock = LockService.getDocumentLock(); lock.waitLock(30000);
  APP_PREVIEW_PDFS_.length = 0;
  APP_PREVIEW_ = true;
  APP_BATCH_ = { skipPdf: false, lines: [] };
  const first = sh.getLastRow() + 1;
  let added = 0, bak = [];
  try {
    const lastCol = sh.getLastColumn();
    const formulas = first > 2 ? sh.getRange(first - 1, 1, 1, lastCol).getFormulasR1C1()[0] : [];
    bak = appPreviewBackup_(name);
    list.forEach((data, i) => {
      const r = first + i, row = toRow(data || {});
      sh.getRange(r, 1, 1, row.length).setValues([row]);
      formulas.forEach((fm, k) => { if (fm) sh.getRange(r, k + 1).setFormulaR1C1(fm); });
      added++;
      SpreadsheetApp.flush();
      APP_BATCH_.skipPdf = !!list[i + 1] && ym(list[i + 1]) === ym(data);
      pdfFns.forEach(fnName => globalThis[fnName]());
    });
  } finally {
    APP_BATCH_ = null;
    try { if (added) sh.deleteRows(first, added); } catch (e) { Logger.log('プレビューの仮の行：' + e.message); }
    appPreviewRestore_(bak);
    APP_PREVIEW_ = false;
    lock.releaseLock();
  }
  if (!APP_PREVIEW_PDFS_.length) throw new Error('プレビューを作れませんでした');
  return { files: APP_PREVIEW_PDFS_.slice(0, 6) };
}

/* 施設外就労：その月の実施報告書／タイムシートを、今のシートを変えずに書式（PDF）で見る（保存・通知なし） */
function appJigaiPreview_(ym, kind) {
  ym = /^\d{4}-\d{2}$/.test(ym || '') ? ym : Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM');
  const name = kind === 'sheet' ? '施設外タイムシート' : JIGAI_TPL_;
  if (!getSS_().getSheetByName(name)) throw new Error('「' + name + '」シートがありません');
  const bak = appPreviewBackupSheets_([name]);
  APP_PREVIEW_PDFS_.length = 0;
  APP_PREVIEW_ = true;
  try {
    if (kind === 'sheet') appJigaiSheetBuild_(ym, true); else appJigaiBuild_(ym, true);
  } finally {
    APP_PREVIEW_ = false;
    appPreviewRestore_(bak);
  }
  if (!APP_PREVIEW_PDFS_.length) throw new Error('プレビューを作れませんでした');
  return { files: APP_PREVIEW_PDFS_.slice(0, 2) };
}

/***************************************************************
 * ★ 加算の届出（指定権者の正式な Excel 様式）
 *  ・ひな形（.xlsx）を Drive の 福祉ボット2/加算届/ に置く（スクリプトプロパティ XLSX_TPL_<key>）
 *      pref_A … 福岡県（A型）の加算届出書　city_A … 福岡市 A型　city_B … 福岡市 B型
 *  ・法人・事業所の情報はスクリプトプロパティ KASAN_CONF（JSON）
 *  ・セルへの書き込みは画面側で行い、記入済みファイルを Drive に保存する
 *  ・送迎実績状況表（市別紙23）は打刻ログの「出勤（送迎:往復／往／復）」から作る
 ***************************************************************/
const APP_XLSX_KEYS_ = { pref_A: '福岡県（A型）加算届出書', city_A: '福岡市 A型 加算届', city_B: '福岡市 B型 加算届', shogu: '処遇改善計画書' };
function appXlsxProp_(key) {
  if (!APP_XLSX_KEYS_[key]) throw new Error('ひな形の種類が違います');
  return key === 'shogu' ? 'SHOGU_TEMPLATE_ID' : 'XLSX_TPL_' + key;
}
function appXlsxTplInfo_(key) {
  const id = prop_(appXlsxProp_(key));
  if (!id) return null;
  try { const f = DriveApp.getFileById(id); if (f.isTrashed()) return null; return { name: f.getName(), updated: Utilities.formatDate(f.getLastUpdated(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'), url: f.getUrl() }; }
  catch (e) { return null; }
}
function appXlsxTpl_(key) {
  const id = prop_(appXlsxProp_(key));
  if (!id) throw new Error('「' + APP_XLSX_KEYS_[key] + '」のひな形がまだ登録されていません');
  const f = DriveApp.getFileById(id);
  return { name: f.getName(), b64: Utilities.base64Encode(f.getBlob().getBytes()) };
}
function appXlsxTplSave_(key, name, b64) {
  const pk = appXlsxProp_(key);
  if (!b64) throw new Error('ファイルがありません');
  name = String(name || 'ひな形.xlsx').replace(/[\\/:*?"<>|]/g, '_');
  if (!/\.xlsx$/i.test(name)) name = name.replace(/\.[^.]*$/, '') + '.xlsx';
  const folder = key === 'shogu' ? appShoguFolder_() : getOrCreateFolder(appPdfRoot_(), '加算届');
  const f = folder.createFile(Utilities.newBlob(Utilities.base64Decode(b64), APP_XLSX_MIME_, 'ひな形_' + key + '_' + name));
  const old = prop_(pk);
  PROPS_.setProperty(pk, f.getId());
  if (old && old !== f.getId()) { try { DriveApp.getFileById(old).setTrashed(true); } catch (e) {} }
  return { message: 'ひな形を登録しました', tpl: appXlsxTplInfo_(key) };
}
function appXlsxFileSave_(folder, name, b64) {
  if (!b64) throw new Error('ファイルがありません');
  let dir = getOrCreateFolder(appPdfRoot_(), '加算届');
  String(folder || '').split('/').map(x => x.trim()).filter(Boolean).slice(0, 3).forEach(x => { dir = getOrCreateFolder(dir, x.replace(/[\\:*?"<>|]/g, '_')); });
  name = String(name || '届出.xlsx').replace(/[\\/:*?"<>|]/g, '_');
  const f = dir.createFile(Utilities.newBlob(Utilities.base64Decode(b64), APP_XLSX_MIME_, name));
  return { message: 'Drive に保存しました', url: f.getUrl(), name: f.getName() };
}
function appKasanConf_() {
  let conf = {};
  try { conf = JSON.parse(prop_('KASAN_CONF') || '{}'); } catch (e) { conf = {}; }
  const tpl = {};
  Object.keys(APP_XLSX_KEYS_).filter(k => k !== 'shogu').forEach(k => tpl[k] = appXlsxTplInfo_(k));
  // 事業所名リスト・店舗名（候補）
  const ss = getSS_(), names = [], stores = {};
  const ls = ss.getSheetByName('事業所名リスト');
  if (ls && ls.getLastRow() >= 1) ls.getRange(1, 1, ls.getLastRow(), 1).getValues().forEach(r => { const v = String(r[0] || '').trim(); if (v && !/^事業所名/.test(v) && names.indexOf(v) < 0) names.push(v); });
  const st = ss.getSheetByName('スタッフ一覧');
  if (st && st.getLastRow() >= 2) {
    const v = st.getDataRange().getValues(), h = v[0].map(x => String(x).trim()), iS = h.indexOf('店舗名'), iK = h.indexOf('所属区分');
    if (iS >= 0) v.slice(1).forEach(r => { if (String(r[iK] || '').trim() === '利用者' && r[iS]) String(r[iS]).split(/[,、]/).forEach(x => { x = x.trim(); if (x) stores[x] = (stores[x] || 0) + 1; }); });
  }
  return { conf: conf, tpl: tpl, names: names, stores: stores };
}
function appKasanConfSave_(conf) {
  if (typeof conf === 'string') conf = JSON.parse(conf || '{}');
  const s = JSON.stringify(conf || {});
  if (s.length > 8500) throw new Error('設定が長すぎます（メモなどを短くしてください）');
  PROPS_.setProperty('KASAN_CONF', s);
  return { message: '保存しました' };
}
/* 送迎実績：その月・その事業所の利用者ごとに、日ごとの送迎回数（往復＝2、往・復＝1） */
function appKasanSougei_(ym, officeId) {
  ym = /^\d{4}-\d{2}$/.test(ym) ? ym : Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM');
  const conf = appKasanConf_().conf || {};
  const office = (conf.offices || []).find(o => o.id === officeId) || null;
  const stores = office && office.stores ? String(office.stores).split(/[,、]/).map(x => x.trim()).filter(Boolean) : [];
  // 利用者（スタッフ一覧 所属区分＝利用者）と店舗名
  const st = getSS_().getSheetByName('スタッフ一覧'), users = {};
  if (st && st.getLastRow() >= 2) {
    const v = st.getDataRange().getValues(), h = v[0].map(x => String(x).trim());
    const iN = h.indexOf('スタッフ名'), iK = h.indexOf('所属区分'), iS = h.indexOf('店舗名'), iL = h.indexOf('LINEユーザーID');
    v.slice(1).forEach(r => {
      if (String(r[iK] || '').trim() !== '利用者' || !r[iN]) return;
      const shop = iS >= 0 ? String(r[iS] || '').split(/[,、]/).map(x => x.trim()) : [];
      users[appNameKey_(r[iN])] = { name: String(r[iN]).trim(), id: iL >= 0 ? String(r[iL] || '').trim() : '', shop: shop };
    });
  }
  const inOffice = key => !stores.length || (users[key] && users[key].shop.some(x => stores.indexOf(x) >= 0));
  const people = {};
  appAttendLogSheets_().forEach(sh => {
    const last = sh.getLastRow();
    if (last < 2) return;
    sh.getRange(2, 1, last - 1, 4).getValues().forEach(r => {
      const log = String(r[2] || ''), m = log.match(/送迎[:：]\s*(往復|往|復)/);
      if (!m || !/出勤/.test(log)) return;
      const t = r[3] instanceof Date ? r[3] : new Date(String(r[3]).replace(' ', 'T'));
      if (isNaN(t.getTime()) || Utilities.formatDate(t, 'Asia/Tokyo', 'yyyy-MM') !== ym) return;
      const key = appNameKey_(r[1]);
      if (!key || !inOffice(key)) return;
      const d = Number(Utilities.formatDate(t, 'Asia/Tokyo', 'd'));
      const p = people[key] = people[key] || { name: String(r[1]).trim(), key: key, days: {} };
      const prev = p.days[d] || { ou: false, fuku: false };
      if (m[1] === '往復' || m[1] === '往') prev.ou = true;
      if (m[1] === '往復' || m[1] === '復') prev.fuku = true;
      p.days[d] = prev;
    });
  });
  // 手書きの実績記録（読み取り結果）があれば、その人のその月は用紙の〇を使う
  appJissekiStored_(ym, ym).forEach(x => {
    if (!inOffice(x.key) || !(x.ou || x.fuku)) return;
    if (!people[x.key] || !people[x.key].paper) people[x.key] = { name: x.name, key: x.key, days: {}, paper: true };   // 用紙があれば打刻より用紙
    people[x.key].days[x.day] = { ou: !!x.ou, fuku: !!x.fuku };
  });
  const list = Object.keys(people).map(k => {
    const p = people[k], days = {};
    Object.keys(p.days).forEach(d => { days[d] = (p.days[d].ou ? 1 : 0) + (p.days[d].fuku ? 1 : 0); });
    return { name: p.name, key: k, kana: appKana_(p.name), days: days, ou: Object.keys(p.days).filter(d => p.days[d].ou).map(Number), fuku: Object.keys(p.days).filter(d => p.days[d].fuku).map(Number) };
  }).sort((a, b) => String(a.kana || a.name).localeCompare(String(b.kana || b.name), 'ja'));
  return { ym: ym, office: office, users: list, filtered: !!stores.length, paper: list.filter(u => people[u.key] && people[u.key].paper).length };
}

/* 加算の届出で使う入力（就職者の一覧など）を、事業所・年度ごとに保存する（スクリプトプロパティ KASAN_DOC_<dk>） */
function appKasanDocKey_(dk) {
  dk = String(dk || '');
  if (!/^[A-Za-z0-9_-]{1,60}$/.test(dk)) throw new Error('保存先の名前が違います');
  return 'KASAN_DOC_' + dk;
}
function appKasanDoc_(dk) {
  const v = prop_(appKasanDocKey_(dk));
  let doc = null; try { doc = v ? JSON.parse(v) : null; } catch (e) { doc = null; }
  return { doc: doc };
}
function appKasanDocSave_(dk, doc) {
  const k = appKasanDocKey_(dk);
  const s = typeof doc === 'string' ? doc : JSON.stringify(doc || {});
  if (s.length > 8500) throw new Error('入力が長すぎます（1つの届出で約8,000文字まで）');
  PROPS_.setProperty(k, s);
  return { message: '保存しました' };
}

/***************************************************************
 * ★ 福岡県 障がい福祉課の新着（RSS が無いのでページを読む）
 *  https://www.pref.fukuoka.lg.jp/soshiki/4600400/index-2.html の「新着情報」
 *  ・「2026年9月24日」のような日付のすぐ後ろのリンクを1件として拾う
 *  ・シート「福岡県障がい福祉課の新着」（日付／見出し／URL）に、新しいものを上に足す
 *  ・新しく増えたものは LINE グループへ（初回は通知しない。PREF_NEWS_NOTIFY=0 で止める）
 ***************************************************************/
const APP_PREF_NEWS_URL_ = 'https://www.pref.fukuoka.lg.jp/soshiki/4600400/index-2.html';
const APP_PREF_NEWS_SHEET_ = '福岡県障がい福祉課の新着';
function appPrefNewsFetch_() {
  const url = prop_('PREF_NEWS_URL', APP_PREF_NEWS_URL_);
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'Mozilla/5.0 (fukushi-bot)' } });
  if (res.getResponseCode() !== 200) throw new Error('県のページを読めませんでした（' + res.getResponseCode() + '）');
  let html = res.getContentText('UTF-8');
  if ((html.match(/�/g) || []).length > 20) html = res.getContentText('Shift_JIS');
  const dec = t => String(t).replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (m, c) => String.fromCharCode(Number(c))).replace(/\s+/g, ' ').trim();
  // 「新着情報」の区画から読む（見つからなければページ全体）
  let i = html.search(/id=["']news["']/);
  if (i < 0) i = html.indexOf('新着情報');
  const part = i >= 0 ? html.slice(i, i + 60000) : html;
  const base = url.replace(/^(https?:\/\/[^\/]+).*$/, '$1');
  const items = [], seen = {};
  const re = /(\d{4})年(\d{1,2})月(\d{1,2})日([\s\S]{0,600}?)<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(part))) {
    if (/\d{4}年\d{1,2}月\d{1,2}日/.test(m[4])) { re.lastIndex = m.index + 4; continue; }   // 間に別の日付＝この日付にはリンクが無い
    const title = dec(m[6]);
    if (!title || title.length < 4) continue;
    let href = m[5].trim();
    if (/^\//.test(href)) href = base + href;
    else if (!/^https?:/.test(href)) href = url.replace(/[^\/]*$/, '') + href;
    href = href.replace(/^(https?:\/\/[^\/]+)(\/.*)$/, (all, h, path) => { const out = []; path.split('/').forEach((seg, k, a) => { if (seg === '..') out.pop(); else if (seg !== '.' && (seg || k === a.length - 1)) out.push(seg); }); return h + '/' + out.join('/'); });
    if (seen[href + title]) continue;
    seen[href + title] = 1;
    items.push({ date: m[1] + '/' + ('0' + m[2]).slice(-2) + '/' + ('0' + m[3]).slice(-2), title: title, url: href });
    if (items.length >= 40) break;
  }
  return items;
}
function appPrefNewsCheck() {
  const items = appPrefNewsFetch_();
  if (!items.length) { Logger.log('県の新着が1件も読めませんでした（ページの作りが変わった可能性）'); return; }
  const ss = getSS_();
  let sh = ss.getSheetByName(APP_PREF_NEWS_SHEET_), first = false;
  if (!sh) { sh = ss.insertSheet(APP_PREF_NEWS_SHEET_); sh.getRange(1, 1, 1, 4).setValues([['日付', '見出し', 'URL', '取得日時']]); sh.setFrozenRows(1); first = true; }
  const have = {};
  if (sh.getLastRow() >= 2) sh.getRange(2, 2, sh.getLastRow() - 1, 2).getValues().forEach(r => { have[String(r[1]) + '|' + String(r[0])] = 1; have['U|' + String(r[1])] = 1; });
  if (sh.getLastRow() < 2) first = true;
  const now = new Date();
  const fresh = items.filter(it => !have[it.url + '|' + it.title] && !have['U|' + it.url]);   // 見出しだけ直されたもの（同じURL）は新着にしない
  if (!fresh.length) return;
  sh.insertRowsAfter(1, fresh.length);
  sh.getRange(2, 1, fresh.length, 4).setValues(fresh.map(it => [it.date, it.title, it.url, now]));
  if (sh.getLastRow() > 201) sh.deleteRows(202, sh.getLastRow() - 201);
  try { appClearCache_(); } catch (e) {}
  if (first || prop_('PREF_NEWS_NOTIFY', '1') === '0') return;
  // 知らせるのは、日付が30日以内のものだけ（ページの並べ替えなどで古いお知らせが出てきても知らせない）
  const ymdOf = d => { const m = String(d).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/) || String(d).match(/令和\s*(\d+|元)\D+(\d{1,2})\D+(\d{1,2})/); if (!m) return null;
    const y = /令和/.test(String(d)) ? 2018 + (m[1] === '元' ? 1 : Number(m[1])) : Number(m[1]); return new Date(y, Number(m[2]) - 1, Number(m[3])); };
  const recent = fresh.filter(it => { const d = ymdOf(it.date); return !d || now.getTime() - d.getTime() <= 30 * 864e5; });
  if (recent.length < fresh.length) Logger.log('古い日付のため知らせなかった新着：' + fresh.filter(it => recent.indexOf(it) < 0).map(it => it.date + ' ' + it.title).join(' / '));
  if (!recent.length) return;
  fresh.length = 0; recent.forEach(x => fresh.push(x));
  const lines = fresh.slice(0, 5).map(it => '・' + it.date + '　' + it.title + '\n' + it.url);
  try { sendGroupFlex_('🏛福岡県 障がい福祉課の新着 ' + fresh.length + '件：' + fresh[0].title.slice(0, 40), flexCard_({ title: '福岡県 障がい福祉課の新着', icon: '🏛', color: FLEX_C_.info,
      secs: [{ title: fresh.length + '件', items: fresh.slice(0, 5).map(it => ({ t: it.title, s: it.date, url: /^https?:/.test(String(it.url)) ? it.url : '' })) }],
      note: (fresh.length > 5 ? 'ほか' + (fresh.length - 5) + '件。' : '') + '青い文字を押すと県のページが開きます', buttons: [{ label: '新着の一覧', go: 'pref' }] }),
      '🏛【福岡県 障がい福祉課の新着】\n' + lines.join('\n') + (fresh.length > 5 ? '\nほか' + (fresh.length - 5) + '件' : '')); }
  catch (e) { Logger.log('県の新着の通知：' + e.message); }
}
/* 送らずに、読めた中身だけを確かめる */
function appPrefNewsTest() { const it = appPrefNewsFetch_(); Logger.log(it.length + '件\n' + it.slice(0, 10).map(x => x.date + ' ' + x.title + ' ' + x.url).join('\n')); }

/* 勤務形態一覧表（国標準様式４）用：
   ・その月のスタッフの日ごとの勤務分（出勤〜退勤−離席。退勤なしの日は0）と、有給の日
   ・その月に利用者が来た日（＝開所日）
   ・前年度（4月〜3月）の月ごとの利用者延べ数と開所日数 */
function appKasanKinmu_(ym, officeId) {
  ym = /^\d{4}-\d{2}$/.test(ym) ? ym : Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM');
  const conf = appKasanConf_().conf || {};
  const office = (conf.offices || []).find(o => o.id === officeId) || null;
  const stores = office && office.stores ? String(office.stores).split(/[,、]/).map(x => x.trim()).filter(Boolean) : [];
  const st = getSS_().getSheetByName('スタッフ一覧'), who = {};
  if (st && st.getLastRow() >= 2) {
    const v = st.getDataRange().getValues(), h = v[0].map(x => String(x).trim());
    const iN = h.indexOf('スタッフ名'), iK = h.indexOf('所属区分'), iS = h.indexOf('店舗名');
    v.slice(1).forEach(r => {
      if (!r[iN]) return;
      const shop = iS >= 0 ? String(r[iS] || '').split(/[,、]/).map(x => x.trim()).filter(Boolean) : [];
      who[appNameKey_(r[iN])] = { name: String(r[iN]).trim(), kubun: String(r[iK] || '').trim(), shop: shop };
    });
  }
  const inOffice = w => !stores.length || !w || !w.shop.length || w.shop.some(x => stores.indexOf(x) >= 0);
  const [Y, M] = ym.split('-').map(Number);
  const fy = M >= 4 ? Y - 1 : Y - 2;            // 前年度（例：2026-11 → 2025年度）
  const fyFrom = fy + '-04', fyTo = (fy + 1) + '-03';
  const staff = {}, usersByDay = {}, prevUse = {}, prevOpen = {};
  const byPersonDay = {};
  appAttendLogSheets_().forEach(sh => {
    const last = sh.getLastRow();
    if (last < 2) return;
    sh.getRange(2, 1, last - 1, 4).getValues().forEach(r => {
      const name = String(r[1] || '').trim(), log = String(r[2] || '').trim();
      const t = r[3] instanceof Date ? r[3] : new Date(String(r[3]).replace(' ', 'T'));
      if (!name || !log || isNaN(t.getTime())) return;
      const ymd = Utilities.formatDate(t, 'Asia/Tokyo', 'yyyy-MM-dd'), m = ymd.slice(0, 7);
      if (m !== ym && (m < fyFrom || m > fyTo)) return;
      const key = appNameKey_(name);
      (byPersonDay[key + '|' + ymd] = byPersonDay[key + '|' + ymd] || { name: name, key: key, ymd: ymd, logs: [] }).logs.push({ log: log, t: t });
    });
  });
  Object.keys(byPersonDay).forEach(k => {
    const x = byPersonDay[k], w = who[x.key] || null, m = x.ymd.slice(0, 7), d = Number(x.ymd.slice(8));
    if (!inOffice(w)) return;
    const s = appAttendSummarize_(x.logs, new Date(x.ymd + 'T23:59:59+09:00').getTime());
    const isUser = w ? w.kubun === '利用者' : false;
    if (isUser) {
      if (!s.inTime) return;
      if (m === ym) usersByDay[d] = (usersByDay[d] || 0) + 1;
      else { prevUse[m] = (prevUse[m] || 0) + 1; (prevOpen[m] = prevOpen[m] || {})[d] = 1; }
      return;
    }
    if (m !== ym || !w) return;   // スタッフ一覧にいない人は除く
    const p = staff[x.key] = staff[x.key] || { name: w.name, key: x.key, kubun: w.kubun, days: {}, paid: [] };
    if (x.logs.some(y => /有給/.test(y.log))) p.paid.push(d);
    if (s.inTime && s.outTime) p.days[d] = (p.days[d] || 0) + s.workMin;
  });
  // 手書きの実績記録（読み取り結果）の利用日も足す（同じ人・同じ日は1回）
  const seen = {};
  Object.keys(byPersonDay).forEach(k => { const x = byPersonDay[k]; seen[x.key + '|' + x.ymd] = 1; });
  appJissekiStored_(fyFrom, ym > fyTo ? ym : fyTo).forEach(x => {
    const w = who[x.key];
    if (w && !inOffice(w)) return;
    if (!x.start && !x.work) return;
    const ymd = x.ym + '-' + ('0' + x.day).slice(-2);
    if (seen[x.key + '|' + ymd]) return;
    seen[x.key + '|' + ymd] = 1;
    if (x.ym === ym) usersByDay[x.day] = (usersByDay[x.day] || 0) + 1;
    else if (x.ym >= fyFrom && x.ym <= fyTo) { prevUse[x.ym] = (prevUse[x.ym] || 0) + 1; (prevOpen[x.ym] = prevOpen[x.ym] || {})[x.day] = 1; }
  });
  const prev = [];
  for (let i = 0; i < 12; i++) {
    const mm = ((3 + i) % 12) + 1, yy = mm >= 4 ? fy : fy + 1, key = yy + '-' + ('0' + mm).slice(-2);
    prev.push({ ym: key, use: prevUse[key] || 0, open: Object.keys(prevOpen[key] || {}).length });
  }
  // 打刻がないスタッフも名簿から出す（手書きの出勤簿の事業所は、勤務パターンで作る）
  Object.keys(who).forEach(k => {
    const w = who[k];
    if (w.kubun === '利用者' || !inOffice(w) || staff[k]) return;
    staff[k] = { name: w.name, key: k, kubun: w.kubun, days: {}, paid: [], noLog: true };
  });
  const list = Object.keys(staff).map(k => staff[k]).sort((a, b) => String(appKana_(a.name) || a.name).localeCompare(String(appKana_(b.name) || b.name), 'ja'));
  return { ym: ym, fy: fy, staff: list, usersByDay: usersByDay, prev: prev, filtered: !!stores.length };
}

/* 実績記録の読み取り結果を残す（シート「実績記録の読み取り」。同じ人・同じ月は入れ替え）
   送迎実績状況表・勤務形態一覧表（前年度の延べ数）で、手書きの出勤簿の事業所でも使えるようにする */
const APP_JISSEKI_STORE_ = '実績記録の読み取り';
function appJissekiStore_(name, month, rows) {
  if (!name || !Array.isArray(rows) || !rows.length) return;
  const ss = getSS_();
  let sh = ss.getSheetByName(APP_JISSEKI_STORE_);
  if (!sh) { sh = ss.insertSheet(APP_JISSEKI_STORE_); sh.getRange(1, 1, 1, 11).setValues([['年月', '利用者名', '日', '欠', '開始', '終了', '勤務', '往', '復', '施外', '読取日時']]); sh.setFrozenRows(1); }
  const key = appNameKey_(name), last = sh.getLastRow();
  if (last >= 2) {
    const v = sh.getRange(2, 1, last - 1, 2).getDisplayValues();
    const del = [];
    for (let i = v.length - 1; i >= 0; i--) if (v[i][0] === month && appNameKey_(v[i][1]) === key) del.push(i + 2);
    appDeleteRowsBulk_(sh, del);
  }
  const now = new Date();
  const out = rows.filter(r => r && Number(r.day) >= 1 && Number(r.day) <= 31).map(r => [
    "'" + month, String(name).trim(), Number(r.day), String(r.absent || ''), String(r.start || ''), String(r.end || ''),
    r.work == null || r.work === '' ? '' : Number(r.work), r.ou ? '○' : '', r.fuku ? '○' : '', r.outside ? '○' : '', now]);
  if (out.length) sh.getRange(sh.getLastRow() + 1, 1, out.length, 11).setValues(out);
}
function appJissekiStored_(fromYm, toYm) {
  const sh = getSS_().getSheetByName(APP_JISSEKI_STORE_);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 10).getDisplayValues()
    .filter(r => r[0] >= fromYm && r[0] <= toYm && r[1])
    .map(r => ({ ym: r[0], name: r[1], key: appNameKey_(r[1]), day: Number(r[2]), absent: r[3], start: r[4], end: r[5], work: r[6], ou: !!r[7], fuku: !!r[8], outside: !!r[9] }));
}

/* スタッフの出勤簿（手書き・Excelの印刷・スキャンのPDFや写真）を読み取る → 勤務形態一覧表の日ごとの時間に使う */
const KASAN_STAFF_PROMPT_ = [
  'この画像は、日本の福祉事業所のスタッフ（職員）1人分・1か月分の出勤簿（タイムカード・勤務表）です。',
  '1日ずつ読み取り、次のJSONだけを返してください。説明文は不要です。',
  '{ "name": 職員の氏名, "year": 西暦年(数値。令和8年=2026), "month": 月(数値),',
  '  "rows": [ { "day": 日(数値), "start": "HH:MM"|"", "end": "HH:MM"|"", "rest": 休憩時間(時間・数値)|null, "work": 勤務時間(時間・数値)|null,',
  '    "kind": "有給"|"休み"|"欠勤"|"" , "note": 備考の文字|"" } ] }',
  '注意：',
  '・記入のある日だけでよい。時刻は24時間表記（13:30 など）。',
  '・勤務時間の欄があればその数値を work に。無ければ null（こちらで終了−開始−休憩を計算する）。',
  '・「有給」「有休」「年休」は kind を "有給"、「休」「公休」は "休み"。',
  '・1枚に複数人の表がある場合は、いちばん大きく写っている1人分だけを返す。'
].join('\n');
function appKasanStaffScan_(file, month) {
  if (!file.b64) throw new Error('写真・PDFがありません');
  const r = appGemini_([{ inline_data: { mime_type: file.mime || 'image/jpeg', data: file.b64 } }, { text: KASAN_STAFF_PROMPT_ }]);
  const ym = r.year && r.month ? r.year + '-' + ('0' + r.month).slice(-2) : (month || '');
  const rows = (r.rows || []).map(x => {
    const s = appMin_(x.start), e = appMin_(x.end);
    let work = x.work == null || x.work === '' ? null : Number(x.work);
    if ((work == null || isNaN(work)) && s != null && e != null) work = Math.max(0, (e - s) / 60 - (Number(x.rest) || 0));
    return { day: Number(x.day), start: x.start || '', end: x.end || '', rest: x.rest, work: work == null || isNaN(work) ? null : Math.round(work * 10) / 10, kind: String(x.kind || ''), note: String(x.note || '') };
  }).filter(x => x.day >= 1 && x.day <= 31);
  return { name: String(r.name || '').trim(), key: appNameKey_(r.name || ''), ym: ym, rows: rows };
}

/***************************************************************
 * ★ 減算にならないための「義務の実施状況」チェック
 *  ・項目ごとに「最後にやった日」を、シート「義務の実施記録」と、会議録・研修受講報告書から探す
 *  ・回数（何か月ごと）を過ぎた／近いものを表示し、毎朝確認して管理者へ（同じ週は1回だけ）
 *  ・回数は画面で変えられる（スクリプトプロパティ GIMU_CONF）
 *  根拠：令和6年度報酬改定（虐待防止措置未実施減算・身体拘束廃止未実施減算・業務継続計画未策定減算・情報公表未報告減算）
 *        と運営基準（感染症の予防及びまん延防止、業務継続計画の研修・訓練）
 ***************************************************************/
const APP_GIMU_SHEET_ = '義務の実施記録';
// id, 区分, 名前, 何か月ごと（0＝一度やれば続く／担当者などの「有無」）, 減算, 会議録・研修受講報告書から探すキーワード
const APP_GIMU_ = [
  ['gyaku_iinkai', '虐待防止', '虐待防止委員会の開催（結果を職員に周知）', 12, '虐待防止措置未実施減算（1%）', { 会議録: ['虐待防止委員会', '虐待防止'] }],
  ['gyaku_kenshu', '虐待防止', '虐待防止の研修', 12, '虐待防止措置未実施減算（1%）', { 研修受講報告書: ['虐待'], 会議録: ['虐待防止研修'] }],
  ['gyaku_tanto', '虐待防止', '虐待防止の担当者の配置', 0, '虐待防止措置未実施減算（1%）', {}],
  ['kousoku_iinkai', '身体拘束の適正化', '身体拘束適正化検討委員会の開催（結果を職員に周知）', 12, '身体拘束廃止未実施減算（1%）', { 会議録: ['身体拘束'] }],
  ['kousoku_shishin', '身体拘束の適正化', '身体拘束等の適正化のための指針の整備', 0, '身体拘束廃止未実施減算（1%）', {}],
  ['kousoku_kenshu', '身体拘束の適正化', '身体拘束等の適正化の研修', 12, '身体拘束廃止未実施減算（1%）', { 研修受講報告書: ['身体拘束'], 会議録: ['身体拘束研修'] }],
  ['bcp_sakutei', '業務継続計画（BCP）', 'BCPの策定（感染症・自然災害）と見直し', 12, '業務継続計画未策定減算（1%）', { 会議録: ['業務継続計画', 'BCP'] }],
  ['bcp_kenshu', '業務継続計画（BCP）', 'BCPの研修', 12, '（運営基準）', { 研修受講報告書: ['業務継続', 'BCP'] }],
  ['bcp_kunren', '業務継続計画（BCP）', 'BCPの訓練（シミュレーション）', 12, '（運営基準）', { 会議録: ['BCP訓練', '業務継続計画の訓練'] }],
  ['kansen_iinkai', '感染症の予防・まん延防止', '感染症対策委員会の開催', 6, '（運営基準）', { 会議録: ['感染症対策委員会', '感染対策委員会', '感染症'] }],
  ['kansen_shishin', '感染症の予防・まん延防止', '感染症の予防・まん延防止の指針の整備', 0, '（運営基準）', {}],
  ['kansen_kenshu', '感染症の予防・まん延防止', '感染症の研修', 12, '（運営基準）', { 研修受講報告書: ['感染'] }],
  ['kansen_kunren', '感染症の予防・まん延防止', '感染症の訓練', 12, '（運営基準）', { 会議録: ['感染症訓練', '感染症の訓練'] }],
  ['koukai', '情報公表', '障害福祉サービス等情報公表システムへの報告', 12, '情報公表未報告減算（5%）', {}],
  ['hinan', '非常災害対策', '避難・救出などの訓練', 12, '（運営基準）', { 会議録: ['避難訓練', '防災訓練', '消防訓練'] }],
  ['bichiku', '非常災害対策', '防災備蓄・非常用持ち出し袋の点検（アプリの「備えチェック」で記録）', 6, '（自主点検）', {}],
  ['harasu', '職場環境', 'ハラスメント防止の方針の周知・相談窓口の設置', 0, '（運営基準）', {}]
];
function appGimuConf_() { try { return JSON.parse(prop_('GIMU_CONF') || '{}'); } catch (e) { return {}; } }
function appGimuConfSave_(conf) {
  if (typeof conf === 'string') conf = JSON.parse(conf || '{}');
  PROPS_.setProperty('GIMU_CONF', JSON.stringify(conf || {}));
  return { message: '保存しました' };
}
function appGimuSheet_() {
  const ss = getSS_();
  let sh = ss.getSheetByName(APP_GIMU_SHEET_);
  if (!sh) { sh = ss.insertSheet(APP_GIMU_SHEET_); sh.getRange(1, 1, 1, 6).setValues([['実施日', '項目ID', '項目', '内容・メモ', '記録者', '記録日時']]); sh.setFrozenRows(1); }
  return sh;
}
function appGimu_() {
  const conf = appGimuConf_(), today = new Date(), tz = 'Asia/Tokyo';
  const ymdOf = d => Utilities.formatDate(d, tz, 'yyyy-MM-dd');
  // ① 手で記録したもの
  const sh = appGimuSheet_(), logs = [];
  if (sh.getLastRow() >= 2) sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().forEach((r, i) => {
    const d = r[0] instanceof Date ? r[0] : new Date(String(r[0]).replace(/\//g, '-') + 'T00:00:00+09:00');
    if (isNaN(d.getTime()) || !r[1]) return;
    logs.push({ row: i + 2, id: String(r[1]), date: ymdOf(d), note: String(r[3] || ''), who: String(r[4] || ''), src: '記録' });
  });
  // ② 会議録・研修受講報告書（日付の列と、行の文字からキーワードで探す）
  const auto = {};
  ['会議録', '研修受講報告書'].forEach(name => {
    const s2 = getSS_().getSheetByName(name);
    if (!s2 || s2.getLastRow() < 2) return;
    let fields = [];
    try { fields = appFieldsCached_(name).fields || []; } catch (e) {}
    const df = fields.find(f => !f.hidden && f.type === 'date') || fields.find(f => /日/.test(f.label) && f.type === 'datetime');
    const n = Math.min(400, s2.getLastRow() - 1);
    s2.getRange(s2.getLastRow() - n + 1, 1, n, s2.getLastColumn()).getValues().forEach(r => {
      let d = df ? r[df.index] : r.find(v => v instanceof Date);
      if (!(d instanceof Date)) d = r.find(v => v instanceof Date);
      if (!(d instanceof Date) || isNaN(d.getTime())) return;
      const text = r.map(v => v instanceof Date ? '' : String(v)).join(' ');
      APP_GIMU_.forEach(it => {
        (it[5][name] || []).some(k => {
          if (text.indexOf(k) < 0) return false;
          const ds = ymdOf(d);
          if (!auto[it[0]] || auto[it[0]].date < ds) auto[it[0]] = { id: it[0], date: ds, note: name + '：' + text.replace(/\s+/g, ' ').trim().slice(0, 60), src: name };
          return true;
        });
      });
    });
  });
  const items = APP_GIMU_.map(it => {
    const id = it[0], months = conf[id] != null && conf[id] !== '' ? Number(conf[id]) : it[3];
    const mine = logs.filter(l => l.id === id).sort((a, b) => b.date.localeCompare(a.date));
    let last = mine[0] || null;
    if (auto[id] && (!last || auto[id].date > last.date)) last = auto[id];
    let due = '', status = last ? 'ok' : 'none', left = null;
    if (last && months > 0) {
      const d = new Date(last.date + 'T00:00:00+09:00'); d.setMonth(d.getMonth() + months);
      due = ymdOf(d);
      left = Math.floor((d.getTime() - today.getTime()) / 864e5);
      status = left < 0 ? 'over' : left <= 30 ? 'soon' : 'ok';
    }
    return { id: id, group: it[1], name: it[2], months: months, base: it[3], gensan: it[4], last: last, due: due, left: left, status: status, history: mine.slice(0, 5) };
  });
  return { items: items, today: ymdOf(today) };
}
function appGimuSave_(id, date, note, me) {
  const it = APP_GIMU_.find(x => x[0] === id);
  if (!it) throw new Error('項目が違います');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw new Error('実施日を入れてください');
  const sh = appGimuSheet_();
  sh.appendRow([new Date(date + 'T00:00:00+09:00'), id, it[2], String(note || '').slice(0, 500), (me && me.name) || '', new Date()]);
  return { message: '記録しました' };
}
function appGimuDel_(row) {
  row = Number(row);
  const sh = appGimuSheet_();
  if (!(row >= 2 && row <= sh.getLastRow())) throw new Error('行が違います');
  sh.deleteRow(row);
  return { message: '消しました' };
}
/* 毎朝：期限を過ぎた・30日以内のものがあれば、管理者へ（同じ週は1回だけ） */
function appGimuCheck() {
  const r = appGimu_();
  const bad = r.items.filter(x => x.status === 'over'), soon = r.items.filter(x => x.status === 'soon');
  const never = r.items.filter(x => x.status === 'none');
  if (!bad.length && !soon.length && !never.length) return;
  const wk = Utilities.formatDate(new Date(), 'Asia/Tokyo', "YYYY-'W'ww");
  if (prop_('GIMU_SENT') === wk) return;
  const line = x => '・' + x.name + (x.due ? '（期限 ' + x.due.slice(5).replace('-', '/') + '）' : '') + (/減算/.test(x.gensan) ? '　※' + x.gensan : '');
  const msg = '📋【減算・義務のチェック】\n' +
    (bad.length ? '\n⚠️ 期限を過ぎています\n' + bad.map(line).join('\n') + '\n' : '') +
    (soon.length ? '\n⏰ 30日以内に期限\n' + soon.map(line).join('\n') + '\n' : '') +
    (never.length ? '\n❔ まだ記録がありません（' + never.length + '件）\n' + never.slice(0, 6).map(line).join('\n') + (never.length > 6 ? '\nほか' : '') + '\n' : '') +
    '\nアプリの「減算・義務のチェック」で記録できます。';
  const it2 = x => ({ t: x.name, s: [x.due ? '期限 ' + x.due.slice(5).replace('-', '/') : '', /減算/.test(x.gensan) ? x.gensan : ''].filter(Boolean).join('　') });
  const secs = [];
  if (bad.length) secs.push({ title: '期限を過ぎています（' + bad.length + '）', color: FLEX_C_.err, items: bad.map(it2) });
  if (soon.length) secs.push({ title: '30日以内に期限（' + soon.length + '）', color: FLEX_C_.warn, items: soon.map(it2) });
  if (never.length) secs.push({ title: 'まだ記録がありません（' + never.length + '）', color: FLEX_C_.sub, items: never.slice(0, 5).map(it2).concat(never.length > 5 ? [{ t: 'ほか ' + (never.length - 5) + '件' }] : []) });
  try {
    sendAdminFlex_('📋減算・義務：' + [bad.length ? '期限切れ ' + bad.length : '', soon.length ? '30日以内 ' + soon.length : '', never.length ? '記録なし ' + never.length : ''].filter(Boolean).join('・'),
      flexCard_({ title: '減算・義務のチェック', icon: '📋', color: bad.length ? FLEX_C_.err : FLEX_C_.warn, secs: secs, buttons: [{ label: '記録する', go: 'gimu' }] }), msg);
    PROPS_.setProperty('GIMU_SENT', wk);
  } catch (e) { Logger.log('義務チェックの通知：' + e.message); }
}

/***************************************************************
 * ★ 動いているかの見守り
 *  ・定期実行は T_関数名 を通して動かす → 動いた時刻・かかった時間・成否をスクリプトプロパティ HB_<関数名> に記録
 *    失敗したときは、シート「動作ログ」にエラーを残す（GASの失敗メールの代わりに、まとめて管理者へ）
 *  ・アプリ（API）のエラーも「動作ログ」へ（入力の不足など、使う人向けの案内は除く）
 *  ・毎朝 appHealthCheck：止まっている定期実行・足りないトリガー・この1日のエラー・設定の抜けを点検し、問題があれば管理者のLINEへ
 *  ・毎月1日 appBackupMonthly：スプレッドシート（と打刻のスプレッドシート）の控えを Drive の 福祉ボット2/控え/ に作り、12か月分を残す
 ***************************************************************/
function T_checkUserDeadlines() { appHbRun_('checkUserDeadlines'); }
function T_addYellowUsersToCalendarNoDup() { appHbRun_('addYellowUsersToCalendarNoDup'); }
function T_notifyTodaysTaskDaily() { appHbRun_('notifyTodaysTaskDaily'); }
function T_checkHeatstrokeInfoAndNotify() { appHbRun_('checkHeatstrokeInfoAndNotify'); }
function T_fetchWeatherInfoEmails_v2() { appHbRun_('fetchWeatherInfoEmails_v2'); }
function T_fetchDisabilityContactEmails_v2() { appHbRun_('fetchDisabilityContactEmails_v2'); }
function T_fetchWageCenterEmails_v2() { appHbRun_('fetchWageCenterEmails_v2'); }
function T_fetchAndNotifyDisasterInfo() { appHbRun_('fetchAndNotifyDisasterInfo'); }
function T_saveRssData() { appHbRun_('saveRssData'); try { appFeedSumFillAll_(); } catch (e) { Logger.log(e.message); } }
function T_appPrefNewsCheck() { appHbRun_('appPrefNewsCheck'); }
function T_appGimuCheck() { appHbRun_('appGimuCheck'); }
function T_appTrafficCheck() { appHbRun_('appTrafficCheck'); appHbRun_('notifyTodaysTaskDaily'); }
function T_appInfectionCheck() { appHbRun_('appInfectionCheck'); }
function T_appSougeiCheck() { appHbRun_('appSougeiCheck'); appHbRun_('notifyTodaysTaskDaily'); }
function T_appBookMonthlyRollover() { appHbRun_('appBookMonthlyRollover'); }
function T_appHealthCheck() { appHbRun_('appHealthCheck'); }
function T_appBackupMonthly() { appHbRun_('appBackupMonthly'); }
// 定期実行ごとの「これより長く動いていなければ止まっている」とみなす時間（分）
const APP_HB_EXPECT_ = {
  checkUserDeadlines: 1500, addYellowUsersToCalendarNoDup: 1500, notifyTodaysTaskDaily: 1500, checkHeatstrokeInfoAndNotify: 90,
  fetchWeatherInfoEmails_v2: 240, fetchDisabilityContactEmails_v2: 240, fetchWageCenterEmails_v2: 240, fetchAndNotifyDisasterInfo: 1500,
  saveRssData: 480, appPrefNewsCheck: 720, appGimuCheck: 1500, appTrafficCheck: 240, appInfectionCheck: 600, appSougeiCheck: 60,
  appBookMonthlyRollover: 46080, appHealthCheck: 1500, appBackupMonthly: 46080
};
const APP_HB_LABEL_ = {
  appJissekiQueueRun: '実績記録の預かり読み取り',
  checkUserDeadlines: '利用者の期限の通知', addYellowUsersToCalendarNoDup: '期限をカレンダーへ', notifyTodaysTaskDaily: '請負業務の当日通知',
  checkHeatstrokeInfoAndNotify: '熱中症情報', fetchWeatherInfoEmails_v2: '天候情報メール', fetchDisabilityContactEmails_v2: '障がい福祉の連絡メール',
  fetchWageCenterEmails_v2: '賃金向上センターのメール', fetchAndNotifyDisasterInfo: '災害情報（WAM）', saveRssData: '福岡市の新着',
  appPrefNewsCheck: '福岡県 障がい福祉課の新着', appGimuCheck: '減算・義務のチェック', appTrafficCheck: 'JR筑肥線の運行状況',
  appInfectionCheck: '感染症の流行情報', appSougeiCheck: '送迎アラーム', appBookMonthlyRollover: '出勤簿の月替わり',
  appHealthCheck: '毎朝の点検', appBackupMonthly: '毎月の控え'
};
const APP_HB_LOG_ = '動作ログ';
function appHbLog_(kind, name, msg) {
  try {
    const ss = getSS_();
    let sh = ss.getSheetByName(APP_HB_LOG_);
    if (!sh) { sh = ss.insertSheet(APP_HB_LOG_); sh.getRange(1, 1, 1, 4).setValues([['日時', '種類', '名前', '内容']]); sh.setFrozenRows(1); }
    sh.insertRowAfter(1);
    sh.getRange(2, 1, 1, 4).setValues([[new Date(), kind, name, String(msg || '').slice(0, 500)]]);
    if (sh.getLastRow() > 1001) sh.deleteRows(1002, sh.getLastRow() - 1001);
  } catch (e) { Logger.log('動作ログに書けません：' + e.message); }
}
function appHbRun_(fn) {
  const t0 = Date.now(), key = 'HB_' + fn;
  let st = {};
  try { st = JSON.parse(PROPS_.getProperty(key) || '{}'); } catch (e) { st = {}; }
  // 始めた時刻を先に残す（6分の制限などで途中で止まると、終わりの記録が残らないため）
  try { st.start = t0; PROPS_.setProperty(key, JSON.stringify(st)); } catch (e) {}
  try {
    globalThis[fn]();
    st.last = t0; st.ms = Date.now() - t0; st.ok = true; st.fails = 0;
  } catch (e) {
    st.last = t0; st.ms = Date.now() - t0; st.ok = false; st.fails = (st.fails || 0) + 1; st.err = String((e && e.message) || e).slice(0, 300); st.errAt = t0;
    appHbLog_('定期実行', fn, st.err);
    // 3回続けて失敗したら、その場で管理者へ（同じ関数は1日1回まで）
    if (st.fails >= 3 && st.alerted !== Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd')) {
      try { sendToAdminLine('⚠️【見守り】「' + (APP_HB_LABEL_[fn] || fn) + '」が' + st.fails + '回続けて失敗しています\n' + st.err); st.alerted = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd'); } catch (e2) {}
    }
  }
  try { PROPS_.setProperty(key, JSON.stringify(st)); } catch (e) {}
}
/* アプリのエラー：使う人への案内（入力の不足・権限など）は除いて残す */
function appHbApiError_(app, msg) {
  if (/ください|ありません|できません|使えます|管理者だけ|違います|見つかりません|登録されていません|期限が切れ|ログイン/.test(String(msg))) return;
  appHbLog_('アプリ', String(app || ''), msg);
}
function appHealth_() {
  const now = Date.now(), items = [];
  const triggers = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());
  APP_TRIGGERS_.forEach(([fn]) => {
    let st = {};
    try { st = JSON.parse(PROPS_.getProperty('HB_' + fn) || '{}'); } catch (e) {}
    const installed = triggers.indexOf('T_' + fn) >= 0 || triggers.indexOf(fn) >= 0;
    const guarded = triggers.indexOf('T_' + fn) >= 0;
    const ago = st.last ? Math.round((now - st.last) / 60000) : null;
    let status = 'ok', note = '';
    if (!installed) { status = 'ng'; note = '定期実行が設定されていません'; }
    else if (!guarded) { status = 'warn'; note = '見守りなしで動いています（「定期実行をまとめて設定」をもう一度）'; }
    else if (st.last == null) { status = 'wait'; note = 'まだ1回も動いていません'; }
    else if (st.ok === false) { status = 'ng'; note = '前回失敗：' + (st.err || ''); }
    else if (st.start && st.start > st.last && now - st.start > 7 * 60 * 1000) { status = 'ng'; note = Utilities.formatDate(new Date(st.start), 'Asia/Tokyo', 'MM/dd HH:mm') + ' に始めて、途中で止まりました（実行時間の上限＝6分を超えた可能性）'; }
    else if (ago > (APP_HB_EXPECT_[fn] || 1500)) { status = 'ng'; note = Math.round(ago / 60) + '時間動いていません'; }
    items.push({ fn: fn, label: APP_HB_LABEL_[fn] || fn, status: status, note: note, last: st.last ? Utilities.formatDate(new Date(st.last), 'Asia/Tokyo', 'MM/dd HH:mm') : '', ms: st.ms || 0, fails: st.fails || 0 });
  });
  // 設定の抜け
  const conf = [];
  if (!prop_('GEMINI_API_KEY')) conf.push('GEMINI_API_KEY が未設定（実績記録・出勤簿の読み取りが使えません）');
  if (typeof LINE_TOKEN === 'undefined' || !LINE_TOKEN) conf.push('LINE のトークンが未設定');
  if (prop_('LINE_MUTE') === '1') conf.push('LINE_MUTE=1（LINEを送らないテスト設定のまま）');
  try { const q = appLineQuota_(); if (q.limit && q.used >= q.limit) conf.push('LINEの今月の通数を使い切りました（' + q.used + '／' + q.limit + '通）。来月1日まで、LINEのお知らせは届きません');
    else if (q.limit && q.used >= q.limit * 0.8) conf.push('LINEの今月の通数が残りわずか（' + q.used + '／' + q.limit + '通）'); } catch (e) {}
  if (prop_('PDF_FOLDER_OVERRIDE')) conf.push('PDF_FOLDER_OVERRIDE が設定されたまま（テスト用の保存先）');
  // この24時間のエラー
  const errs = [];
  const sh = getSS_().getSheetByName(APP_HB_LOG_);
  if (sh && sh.getLastRow() >= 2) sh.getRange(2, 1, Math.min(200, sh.getLastRow() - 1), 4).getValues().forEach(r => {
    if (/^(取り込み|削除|お知らせ)$/.test(String(r[1]))) return;   // 取り込みの記録はお知らせ（エラーではない）
    if (r[0] instanceof Date && now - r[0].getTime() < 7 * 864e5) errs.push({ at: Utilities.formatDate(r[0], 'Asia/Tokyo', 'MM/dd HH:mm'), ts: r[0].getTime(), kind: r[1], name: APP_HB_LABEL_[r[2]] || r[2], msg: String(r[3]) });
  });
  const backups = appBackupList_();
  return { items: items, conf: conf, errors: errs, errors24: errs.filter(e => now - e.ts < 864e5).length, backups: backups };
}
const APP_HB_CATCHUP_ = ['appGimuCheck', 'appPrefNewsCheck', 'saveRssData', 'appInfectionCheck', 'checkUserDeadlines', 'appTrafficCheck'];
function appHealthCheck() {
  let h = appHealth_();
  // 動いていなかった定期実行（取りこぼし）は、点検のついでに1回動かしてみる。成功すれば知らせない
  const missed = h.items.filter(x => x.status === 'ng' && /時間動いていません/.test(x.note) && APP_HB_CATCHUP_.indexOf(x.fn) >= 0);
  if (missed.length) {
    missed.forEach(x => { appHbRun_(x.fn); appHbLog_('お知らせ', x.fn, x.note + ' → 点検のときに動かしました'); });
    h = appHealth_();
  }
  const ng = h.items.filter(x => x.status === 'ng');
  if (!ng.length && !h.conf.length && !h.errors24) {
    // 異常がない日は送らない。月曜の朝だけ、先週のまとめを送る
    if (Utilities.formatDate(new Date(), 'Asia/Tokyo', 'u') === '1') { try { appWeeklyReport_(h); } catch (e) { Logger.log('週のまとめ：' + e.message); } }
    return;
  }
  const errG = appHealthErrGroup_(h.errors.filter(e => Date.now() - e.ts < 864e5));
  const msg = '🩺【見守り：毎朝の点検】\n' +
    (ng.length ? '\n⚠️ 止まっている・失敗している定期実行\n' + ng.map(x => '・' + x.label + '：' + x.note).join('\n') + '\n' : '') +
    (h.errors24 ? '\n❗ この24時間のエラー ' + h.errors24 + '件\n' + appHealthErrGroup_(h.errors.filter(e => Date.now() - e.ts < 864e5)).slice(0, 5).map(e => '・' + e.at + ' ' + e.name + '：' + e.msg.slice(0, 60) + (e.n > 1 ? '（ほか同じエラー' + (e.n - 1) + '件）' : '')).join('\n') + '\n' : '') +
    (h.conf.length ? '\n⚙️ 設定\n' + h.conf.map(x => '・' + x).join('\n') + '\n' : '') +
    '\nアプリの「動作の見守り」で詳しく見られます。';
  const secs = [];
  if (ng.length) secs.push({ title: '止まっている・失敗している定期実行', color: FLEX_C_.err, items: ng.map(x => ({ t: x.label, s: x.note })) });
  if (h.errors24) secs.push({ title: 'この24時間のエラー ' + h.errors24 + '件', color: FLEX_C_.err, items: errG.slice(0, 5).map(e => ({ t: e.name + (e.n > 1 ? '　×' + e.n : ''), s: e.at + '　' + e.msg.slice(0, 70) })) });
  if (h.conf.length) secs.push({ title: '設定', color: FLEX_C_.warn, items: h.conf.map(x => ({ t: x })) });
  const alt = '🩺見守り：' + [ng.length ? '止まっている定期実行 ' + ng.length : '', h.errors24 ? 'エラー ' + h.errors24 + '件' : '', h.conf.length ? '設定 ' + h.conf.length : ''].filter(Boolean).join('・');
  try { sendAdminFlex_(alt, flexCard_({ title: '見守り：毎朝の点検', icon: '🩺', color: ng.length || h.errors24 ? FLEX_C_.err : FLEX_C_.warn, secs: secs, buttons: [{ label: '動作の見守りを開く', go: 'health' }] }), msg); }
  catch (e) { Logger.log(msg); }
}
/* 毎月の控え：スプレッドシートのコピーを 福祉ボット2/控え/ に作り、12か月分を残す */
function appBackupFolder_() { return getOrCreateFolder(appPdfRoot_(), '控え'); }
function appBackupMonthly() {
  const folder = appBackupFolder_(), stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  const made = [];
  const ids = [getSS_().getId()];
  try { const a = appPunchSS_(); if (a && ids.indexOf(a.getId()) < 0) ids.push(a.getId()); } catch (e) {}
  ids.forEach(id => {
    const f = DriveApp.getFileById(id);
    made.push(f.makeCopy('控え_' + stamp + '_' + f.getName(), folder).getName());
  });
  // 古い控え（13か月より前）をごみ箱へ
  const files = folder.getFiles(), limit = Date.now() - 400 * 864e5;
  while (files.hasNext()) { const f = files.next(); if (/^控え_/.test(f.getName()) && f.getDateCreated().getTime() < limit) f.setTrashed(true); }
  appHbLog_('控え', 'appBackupMonthly', made.join('、'));
  return { message: '控えを作りました：' + made.join('、') };
}
function appBackupList_() {
  try {
    const out = [], it = appBackupFolder_().getFiles();
    while (it.hasNext()) { const f = it.next(); if (/^控え_/.test(f.getName())) out.push({ name: f.getName(), url: f.getUrl(), at: f.getDateCreated().getTime() }); }
    return out.sort((a, b) => b.at - a.at).slice(0, 6).map(x => ({ name: x.name, url: x.url, date: Utilities.formatDate(new Date(x.at), 'Asia/Tokyo', 'yyyy/MM/dd') }));
  } catch (e) { return []; }
}

/* アプリを開いた人に、その人に合ったリッチメニューを付ける（利用者＝利用者用、管理者＝管理タブ付き、スタッフ＝既定）
   あとから「スタッフ一覧」や「メンバー」に登録した人も、appSetupRichMenu を実行し直さなくてよいように。6時間に1回だけ確かめる */
function appEnsureRichMenu_(userId, role) {
  if (!userId || typeof LINE_TOKEN === 'undefined' || !LINE_TOKEN) return;
  const want = role === 'member' ? prop_('RM_MEMBER_ID') : role === 'admin' ? prop_('RM_ADMIN_ID') : '';
  if ((role === 'member' || role === 'admin') && !want) return;   // まだ appSetupRichMenu を実行していない
  const ck = 'rm_' + userId, cache = CacheService.getScriptCache();
  if (cache.get(ck) === (want || 'default')) return;
  const o = { headers: { Authorization: 'Bearer ' + LINE_TOKEN }, muteHttpExceptions: true };
  const cur = UrlFetchApp.fetch('https://api.line.me/v2/bot/user/' + userId + '/richmenu', o);
  const now = cur.getResponseCode() === 200 ? (JSON.parse(cur.getContentText() || '{}').richMenuId || '') : '';
  // タブで切り替えている（同じ仲間のメニューを使っている）ときは、そのままにする
  if (now && now !== want && role !== 'member') {
    let fam = [];
    try { fam = (JSON.parse(UrlFetchApp.fetch('https://api.line.me/v2/bot/richmenu/alias/list', o).getContentText()).aliases || []).filter(a => (role === 'admin' ? /^fb2-admin-/ : /^fb2-staff-/).test(a.richMenuAliasId)).map(a => a.richMenuId); } catch (e) {}
    if (fam.indexOf(now) >= 0) { cache.put(ck, want || 'default', 21600); return; }
  }
  if (want && now !== want) UrlFetchApp.fetch('https://api.line.me/v2/bot/user/' + userId + '/richmenu/' + want, Object.assign({ method: 'post' }, o));
  if (!want && now) UrlFetchApp.fetch('https://api.line.me/v2/bot/user/' + userId + '/richmenu', Object.assign({ method: 'delete' }, o));
  cache.put(ck, want || 'default', 21600);
}

/***************************************************************
 * ★ 手書きの実績記録（出勤簿と兼用）を、打刻の記録として取り込む
 *  「実績記録のチェック」で読み取った結果（シート「実績記録の読み取り」）を、打刻用スプレッドシートの「利用者ログ」へ
 *    出勤：「オフィス出勤（送迎:往復／往／復／無し）」＋ 開始時刻　退勤：「退勤」＋ 終了時刻　（E列に「実績記録から」）
 *  ・その人のその日に、本物の打刻（LINE・QR・受付端末）があれば取り込まない
 *  ・同じ月をもう一度取り込むと、前に取り込んだ分（E列＝実績記録から）を入れ替える
 *  → 月別集計・送迎実績状況表・勤務形態一覧表（前年度の延べ数）などが、打刻と同じように使える
 ***************************************************************/
const APP_IMPORT_MARK_ = '実績記録から';
function appJissekiImport_(month, dry) {
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) throw new Error('年月を選んでください');
  const rows = appJissekiStored_(month, month);
  if (!rows.length) throw new Error(month + ' の読み取り結果がありません。先に「実績記録のチェック」で用紙を読み取ってチェックしてください');
  const logSh = appAttendLogFor_('利用者');
  const tz = 'Asia/Tokyo';
  // LINEのID（打刻用の「メンバー」A:ID B:氏名）
  const idOf = {};
  try {
    const m = appPunchSS_().getSheetByName('メンバー');
    if (m && m.getLastRow() >= 2) m.getRange(2, 1, m.getLastRow() - 1, 2).getValues().forEach(r => { if (r[1]) idOf[appNameKey_(r[1])] = String(r[0] || '').trim(); });
  } catch (e) {}
  // 今のログ：本物の打刻がある日・前に取り込んだ行
  const last = logSh.getLastRow(), real = {}, oldRows = [];
  const keys = new Set(rows.map(r => r.key));
  if (last >= 2) {
    const v = logSh.getRange(2, 1, last - 1, Math.max(5, Math.min(logSh.getLastColumn(), 5))).getValues();
    v.forEach((r, i) => {
      const t = r[3] instanceof Date ? r[3] : new Date(String(r[3]).replace(' ', 'T'));
      if (isNaN(t.getTime())) return;
      const ymd = Utilities.formatDate(t, tz, 'yyyy-MM-dd');
      if (ymd.slice(0, 7) !== month) return;
      const k = appNameKey_(r[1]);
      if (!keys.has(k)) return;
      if (String(r[4] || '') === APP_IMPORT_MARK_) oldRows.push(i + 2);
      else if (/出勤/.test(String(r[2] || ''))) real[k + '|' + ymd] = 1;
    });
  }
  const add = [], per = {};
  rows.forEach(x => {
    const p = per[x.key] = per[x.key] || { name: x.name, days: 0, skip: 0, noTime: 0, absent: 0 };
    const ymd = x.ym + '-' + ('0' + x.day).slice(-2);
    if (x.absent && !x.start) { p.absent++; return; }
    const st = String(x.start || '').match(/^(\d{1,2}):(\d{2})/);
    if (!st) { if (x.work || x.ou || x.fuku) p.noTime++; return; }
    if (real[x.key + '|' + ymd]) { p.skip++; return; }
    const pk = x.ou && x.fuku ? '往復' : x.ou ? '往' : x.fuku ? '復' : '無し';
    const hm = h => ('0' + h[1]).slice(-2) + ':' + h[2] + ':00';
    const id = idOf[x.key] || '';
    add.push([id, x.name, 'オフィス出勤（送迎:' + pk + '）', ymd + ' ' + hm(st), APP_IMPORT_MARK_]);
    const en = String(x.end || '').match(/^(\d{1,2}):(\d{2})/);
    if (en) add.push([id, x.name, '退勤', ymd + ' ' + hm(en), APP_IMPORT_MARK_]);
    p.days++;
  });
  const summary = Object.keys(per).map(k => per[k]).sort((a, b) => String(a.name).localeCompare(String(b.name), 'ja'));
  const total = summary.reduce((a, p) => a + p.days, 0);
  if (dry) return { month: month, people: summary, total: total, replace: oldRows.length };
  const lock = LockService.getScriptLock(); lock.waitLock(25000);
  try {
    appDeleteRowsBulk_(logSh, oldRows);
    if (add.length) {
      const start = logSh.getLastRow() + 1;
      logSh.getRange(start, 1, add.length, 5).setValues(add);
      logSh.getRange(start, 4, add.length, 1).setNumberFormat('yyyy-MM-dd HH:mm:ss');
    }
  } finally { lock.releaseLock(); }
  appHbLog_('取り込み', '実績記録→利用者ログ', month + '：' + summary.length + '人・' + total + '日（入れ替え ' + oldRows.length + '行）');
  return { message: month + ' の実績記録を打刻の記録に取り込みました（' + summary.length + '人・' + total + '日）', month: month, people: summary, total: total };
}

/* 間違えた年月で保存した読み取り結果を消す（その月の全員分） */
function appJissekiStoreClear_(month) {
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) throw new Error('年月を選んでください');
  const sh = getSS_().getSheetByName(APP_JISSEKI_STORE_);
  if (!sh || sh.getLastRow() < 2) return { message: '消すものはありません' };
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getDisplayValues();
  let n = 0;
  const del = [];
  for (let i = v.length - 1; i >= 0; i--) if (v[i][0] === month) { del.push(i + 2); n++; }
  appDeleteRowsBulk_(sh, del);
  return { message: month + ' の読み取り結果を ' + n + '行 消しました' };
}


/***************************************************************
 * ★ 実績記録の「預けて読み取り」（画面を閉じても裏で進む）
 *  ・画面から1ページずつ Drive の 福祉ボット2画像/実績記録の預かり/<預け番号>/ に預ける
 *  ・5分おきの定期実行 appJissekiQueueRun が、順に Gemini で読み取り・照合する（1回あたり4分まで）
 *    混み合い・回数の上限のときは時間をおいて読み直す（最大6回）
 *  ・預けた分が全部終わったら、管理者のLINEへ「読み取り完了（要確認◯人）」
 *  ・預かりがなくなったら、この定期実行は自分で消える（預けたときにまた作る）
 ***************************************************************/
const APP_JQ_SHEET_ = '実績記録の預かり';
const APP_JQ_HEAD_ = ['預け番号', '番号', 'ファイル名', '名前指定', '年月指定', 'ファイルID', '状態', '回数', '次に読む', '結果ファイルID', 'エラー', '預けた日時', '利用者', '年月', '要確認'];
const APP_JQ_ = { jb: 0, ix: 1, label: 2, name: 3, month: 4, file: 5, state: 6, tries: 7, next: 8, res: 9, err: 10, at: 11, who: 12, ym: 13, need: 14 };
function appJqSheet_() {
  const ss = getSS_();
  let sh = ss.getSheetByName(APP_JQ_SHEET_);
  if (!sh) { sh = ss.insertSheet(APP_JQ_SHEET_); sh.getRange(1, 1, 1, APP_JQ_HEAD_.length).setValues([APP_JQ_HEAD_]); sh.setFrozenRows(1); }
  return sh;
}
function appJqRows_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  // 預け番号のない行（空行など）は無視する
  return sh.getRange(2, 1, last - 1, APP_JQ_HEAD_.length).getValues().map((r, i) => ({ row: i + 2, v: r })).filter(x => /^J[\w-]{5,}$/.test(String(x.v[APP_JQ_.jb])));
}
function appJqFolder_(jb) {
  return getOrCreateFolder(getOrCreateFolder(appImageFolder_(), APP_JQ_SHEET_), jb);
}
function appJqEnsureTrigger_() {
  if (ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'T_appJissekiQueueRun')) return;
  ScriptApp.newTrigger('T_appJissekiQueueRun').timeBased().everyMinutes(5).create();
}
function T_appJissekiQueueRun() { appHbRun_('appJissekiQueueRun'); }

/** 画面から預ける（数ページずつ届く） */
function appJissekiQueueAdd_(jb, name, month, files, total) {
  if (!/^[\w-]{6,40}$/.test(jb)) throw new Error('預け番号が正しくありません');
  if (!Array.isArray(files) || !files.length) throw new Error('ファイルがありません');
  const folder = appJqFolder_(jb), sh = appJqSheet_(), now = new Date();
  const out = files.map(f => {
    const mime = f.mime || 'image/jpeg', ext = /pdf/.test(mime) ? 'pdf' : /png/.test(mime) ? 'png' : 'jpg';
    const file = folder.createFile(Utilities.newBlob(Utilities.base64Decode(f.b64), mime, ('00' + f.idx).slice(-3) + '_' + String(f.label || '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) + '.' + ext));
        return [jb, Number(f.idx), String(f.label || ''), name, "'" + month, file.getId(), '待ち', 0, 0, '', '', now, '', '', ''];
  });
  sh.getRange(sh.getLastRow() + 1, 1, out.length, APP_JQ_HEAD_.length).setValues(out);
  if (total) PROPS_.setProperty('JQ_T_' + jb, String(total));
  appJqEnsureTrigger_();
  return { saved: out.length };
}

/** 定期実行：待ちのものを順に読む */
function appJissekiQueueRun(fromApp) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return { message: 'いま読み取り中です' };
  const t0 = Date.now(), budget = fromApp ? 60 * 1000 : 3 * 60 * 1000;
  let done = 0;
  try {
    const sh = appJqSheet_();
    while (Date.now() - t0 < budget) {
      const rows = appJqRows_(sh);
      const it = rows.find(x => x.v[APP_JQ_.state] === '待ち' && Number(x.v[APP_JQ_.next] || 0) <= Date.now());
      if (!it) break;
      const v = it.v, jb = v[APP_JQ_.jb];
      let tries = Number(v[APP_JQ_.tries] || 0) + 1;
      try {
        const file = DriveApp.getFileById(v[APP_JQ_.file]);
        const blob = file.getBlob();
        const res = appJissekiScan_({ b64: Utilities.base64Encode(blob.getBytes()), mime: blob.getContentType() }, v[APP_JQ_.name] || '', v[APP_JQ_.month] || '', file.getUrl(), v[APP_JQ_.label]);
        const rf = appJqFolder_(jb).createFile(Utilities.newBlob(JSON.stringify(res), 'application/json', ('00' + v[APP_JQ_.ix]).slice(-3) + '_result.json'));
        const need = (res.totals.issues || 0) + (res.headIssues || []).length;
        sh.getRange(it.row, APP_JQ_.state + 1, 1, 9).setValues([['済', tries, 0, rf.getId(), '', v[APP_JQ_.at], res.name || '', "'" + (res.month || ''), need]]);
        done++;
      } catch (e) {
        const msg = String((e && e.message) || e);
        const busy = /混み合って|high demand|overloaded|UNAVAILABLE|quota|RESOURCE_EXHAUSTED|rate.?limit|429|Too Many|try again|credits|depleted|billing/i.test(msg);
        let state = '待ち', next = 0;
        if (busy && tries < 6) next = Date.now() + Math.min(30, 5 * tries) * 60 * 1000;
        else if (!busy && tries < 3) next = Date.now() + 2 * 60 * 1000;
        else state = '読めず';
        sh.getRange(it.row, APP_JQ_.state + 1, 1, 5).setValues([[state, tries, next, '', msg.slice(0, 300)]]);
        if (busy) break;   // 混んでいるときは、この回はここまで（次の回に読む）
      }
      SpreadsheetApp.flush();
    }
    appJqNotify_(sh);
    // 待ちが残っていなければ、定期実行を消す
    if (!appJqRows_(sh).some(x => x.v[APP_JQ_.state] === '待ち'))
      ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'T_appJissekiQueueRun').forEach(t => ScriptApp.deleteTrigger(t));
  } finally { lock.releaseLock(); }
  return { message: done + '枚読み取りました' };
}

/** 預け番号ごとに、全部終わったら1回だけLINEへ */
function appJqNotify_(sh) {
  const by = {};
  appJqRows_(sh).forEach(x => { const jb = x.v[APP_JQ_.jb]; (by[jb] = by[jb] || []).push(x.v); });
  Object.keys(by).forEach(jb => {
    const list = by[jb];
    if (list.some(v => v[APP_JQ_.state] === '待ち') || PROPS_.getProperty('JQ_N_' + jb)) return;
    const total = Number(PROPS_.getProperty('JQ_T_' + jb) || 0);
    if (total && list.length < total) return;   // まだ預け終わっていない
    const ok = list.filter(v => v[APP_JQ_.state] === '済'), ng = list.filter(v => v[APP_JQ_.state] === '読めず');
    const need = ok.filter(v => Number(v[APP_JQ_.need] || 0) > 0);
    const ym = (ok.map(v => String(v[APP_JQ_.ym])).filter(Boolean)[0] || '').replace('-', '年') + (ok.length ? '月' : '');
    const lines = ['📄【実績記録】読み取りが終わりました', (ym ? ym + '・' : '') + list.length + '枚', '・読み取り済み ' + ok.length + '枚', '・要確認の人 ' + need.length + '人' + (need.length ? '（' + need.slice(0, 8).map(v => v[APP_JQ_.who] || '名前不明').join('、') + (need.length > 8 ? ' ほか' : '') + '）' : '')];
    if (ng.length) lines.push('・読めなかった ' + ng.length + '枚（アプリで「読めなかった分を読み直す」）');
    lines.push('アプリの「実績記録のチェック」→「預けた読み取り」で確認できます');
    const card = flexCard_({
      title: '実績記録の読み取りが終わりました', icon: '📄', color: need.length || ng.length ? FLEX_C_.warn : FLEX_C_.ok, sub: (ym ? ym + '・' : '') + list.length + '枚',
      nums: [{ n: ok.length, label: '読み取り済み', c: FLEX_C_.ok }, { n: need.length, label: '要確認の人', c: need.length ? FLEX_C_.err : FLEX_C_.sub }, { n: ng.length, label: '読めなかった', c: ng.length ? FLEX_C_.warn : FLEX_C_.sub }],
      secs: need.length ? [{ title: '要確認の人', color: FLEX_C_.err, items: [{ t: need.slice(0, 10).map(v => v[APP_JQ_.who] || '名前不明').join('、') + (need.length > 10 ? ' ほか' : '') }] }] : [],
      note: ng.length ? '読めなかった分は、アプリで「今すぐ読み直す」を押してください' : '',
      buttons: [{ label: '結果を見る', go: 'jisseki' }]
    });
    try { sendAdminFlex_('📄実績記録 読み取り完了 ' + list.length + '枚・要確認' + need.length + '人' + (ng.length ? '・読めなかった' + ng.length + '枚' : ''), card, lines.join('\n')); } catch (e) { Logger.log(e.message); }
    PROPS_.setProperty('JQ_N_' + jb, String(Date.now()));
  });
}

/** 預けた一覧（新しい順） */
function appJissekiJobs_() {
  const by = {};
  appJqRows_(appJqSheet_()).forEach(x => {
    const v = x.v, jb = v[APP_JQ_.jb];
    const j = by[jb] = by[jb] || { jb, at: v[APP_JQ_.at] instanceof Date ? v[APP_JQ_.at].getTime() : 0, label: String(v[APP_JQ_.label]).replace(/（\d+\/\d+枚目）$/, ''), total: 0, done: 0, wait: 0, err: 0, need: 0, month: '', next: 0 };
    j.total++;
    const st = v[APP_JQ_.state];
    if (st === '済') { j.done++; if (Number(v[APP_JQ_.need] || 0) > 0) j.need++; if (!j.month) j.month = String(v[APP_JQ_.ym]); }
    else if (st === '待ち') { j.wait++; const n = Number(v[APP_JQ_.next] || 0); if (n && (!j.next || n < j.next)) j.next = n; }
    else j.err++;
  });
  const jobs = Object.keys(by).map(k => by[k]).sort((a, b) => b.at - a.at);
  jobs.forEach(j => { const t = Number(PROPS_.getProperty('JQ_T_' + j.jb) || 0); j.expected = t; });
  return { jobs };
}

/** 1つの預け番号の結果（一覧の形） */
function appJissekiJob_(jb) {
  const items = appJqRows_(appJqSheet_()).filter(x => x.v[APP_JQ_.jb] === jb).sort((a, b) => a.v[APP_JQ_.ix] - b.v[APP_JQ_.ix]).map(x => {
    const v = x.v, st = v[APP_JQ_.state];
    const it = { ix: Number(v[APP_JQ_.ix]), label: v[APP_JQ_.label], state: st === '済' ? 'done' : st === '待ち' ? 'wait' : 'err', err: v[APP_JQ_.err] || '', tries: Number(v[APP_JQ_.tries] || 0), next: Number(v[APP_JQ_.next] || 0) };
    if (st === '済' && v[APP_JQ_.res]) { try { it.res = JSON.parse(DriveApp.getFileById(v[APP_JQ_.res]).getBlob().getDataAsString()); } catch (e) { it.state = 'err'; it.err = '結果のファイルを開けませんでした'; } }
    return it;
  });
  if (!items.length) throw new Error('この預けた読み取りは見つかりません');
  return { jb, items };
}

/** 画面で直した結果を、預けた結果にも反映 */
function appJissekiJobPatch_(jb, ix, res) {
  const it = appJqRows_(appJqSheet_()).find(x => x.v[APP_JQ_.jb] === jb && Number(x.v[APP_JQ_.ix]) === ix);
  if (!it || !it.v[APP_JQ_.res]) return;
  try {
    DriveApp.getFileById(it.v[APP_JQ_.res]).setContent(JSON.stringify(res));
    const need = (res.totals.issues || 0) + (res.headIssues || []).length;
    appJqSheet_().getRange(it.row, APP_JQ_.who + 1, 1, 3).setValues([[res.name || '', "'" + (res.month || ''), need]]);
  } catch (e) { Logger.log('預けた結果の更新：' + e.message); }
}

/** 読めなかった分を、もう一度待ちに戻す */
function appJissekiJobRetry_(jb) {
  const sh = appJqSheet_();
  let n = 0;
  appJqRows_(sh).forEach(x => {
    if (x.v[APP_JQ_.jb] !== jb) return;
    if (x.v[APP_JQ_.state] === '読めず') { sh.getRange(x.row, APP_JQ_.state + 1, 1, 5).setValues([['待ち', 0, 0, '', '']]); n++; }
    else if (x.v[APP_JQ_.state] === '待ち' && Number(x.v[APP_JQ_.next] || 0) > Date.now()) { sh.getRange(x.row, APP_JQ_.tries + 1, 1, 2).setValues([[0, 0]]); n++; }   // 時間をおいている分も、今すぐ読む
  });
  if (!n) return { message: '読み直す分はありません（順に読み取っています）' };
  PROPS_.deleteProperty('JQ_N_' + jb);
  appJqEnsureTrigger_();
  return { message: n + '枚を、今すぐ読み直すようにしました。5分以内に読み取りを始めます' };
}

/** 預けた読み取りを一覧から消す（読み取り結果のシートや打刻はそのまま） */
function appJissekiJobDel_(jb) {
  const sh = appJqSheet_();
  const rows = appJqRows_(sh).filter(x => x.v[APP_JQ_.jb] === jb);
  appDeleteRowsBulk_(sh, rows.map(x => x.row));
  PROPS_.deleteProperty('JQ_N_' + jb); PROPS_.deleteProperty('JQ_T_' + jb);
  return { message: '一覧から消しました（読み取った内容は「実績記録の読み取り」に残っています）' };
}

/** 行をまとめて消す（続いている行はひとかたまりで消すので速い） */
function appDeleteRowsBulk_(sh, rows) {
  const r = Array.from(new Set(rows)).sort((a, b) => b - a);
  let i = 0;
  while (i < r.length) {
    let j = i;
    while (j + 1 < r.length && r[j + 1] === r[j] - 1) j++;
    sh.deleteRows(r[j], i === j ? 1 : r[i] - r[j] + 1);
    i = j + 1;
  }
}

/** 同じ内容のエラーをまとめる（新しい順のまま、1件目に件数を付ける） */
function appHealthErrGroup_(errs) {
  const out = [], idx = {};
  errs.forEach(e => {
    const k = e.name + '|' + String(e.msg).replace(/\d+/g, '#').slice(0, 50);
    if (k in idx) out[idx[k]].n++;
    else { idx[k] = out.length; out.push(Object.assign({}, e, { n: 1 })); }
  });
  return out;
}

/***************************************************************
 * ★ 感染症報告：「その他のサービス利用状況」を「病名」に差し替える（1回だけ実行）
 *  ・記録シート「感染症報告」の見出し、テンプレートの見出し、アプリ設定の項目名を「病名」に変える
 *  ・列の位置は同じなので、転記（transferAndSaveKansenHoukoku）はそのまま「病名」をテンプレートの同じ欄へ入れる
 *  ・これまでの記録のその列（サービス利用状況）は、そのまま残る
 ***************************************************************/
const APP_BYOUMEI_ = ['新型コロナウイルス感染症', 'インフルエンザ', '感染性胃腸炎（ノロウイルス等）', '溶連菌感染症', '手足口病', 'RSウイルス感染症', '流行性角結膜炎'];
function appKansenByoumeiSetup() {
  const ss = getSS_(), done = [];
  const src = ss.getSheetByName('感染症報告');
  if (src) {
    const h = src.getRange(1, 1, 1, src.getLastColumn()).getValues()[0];
    const i = h.findIndex(x => /その他のサービス|サービス利用状況/.test(String(x)));
    if (i >= 0) { src.getRange(1, i + 1).setValue('病名'); done.push('記録シートの見出し（' + String.fromCharCode(65 + i) + '列）'); }
    else if (h.indexOf('病名') >= 0) done.push('記録シートは「病名」になっています');
  }
  const tpl = ss.getSheetByName('感染症報告テンプレート');
  if (tpl) {
    // テンプレートは「その他のサービス…」の見出しがある場合だけ変える（「サービス種別」などは別の欄なので触らない）
    tpl.createTextFinder('その他のサービス').findAll().forEach(c => { c.setValue('病名'); done.push('テンプレートの見出し（' + c.getA1Notation() + '）'); });
  }
  const opt = ss.getSheetByName(APP_OPT_SHEET);
  if (opt && opt.getLastRow() >= 2) {
    const v = opt.getRange(2, 1, opt.getLastRow() - 1, 2).getValues();
    v.forEach((r, k) => { if (r[0] === '感染症報告' && /その他のサービス|サービス利用状況/.test(String(r[1]))) { opt.getRange(k + 2, 2).setValue('病名'); done.push('アプリ設定の項目名'); } });
  }
  appClearCache_();
  const msg = done.length ? '病名に差し替えました：\n・' + done.join('\n・') : '「その他のサービス利用状況」が見つかりませんでした（もう差し替え済みかもしれません）';
  Logger.log(msg);
  try { SpreadsheetApp.getActive().toast(msg, '感染症報告', 10); } catch (e) {}
  return msg;
}

/** 【1回だけ】間違えて「病名」にした D7 を「サービス種別」に戻し、テンプレートの中身をログに出す */
function appKansenTplFix() {
  const tpl = getSS_().getSheetByName('感染症報告テンプレート');
  if (String(tpl.getRange('D7').getValue()) === '病名') tpl.getRange('D7').setValue('サービス種別');
  const lines = tpl.getRange(1, 1, Math.min(tpl.getLastRow(), 20), Math.min(tpl.getLastColumn(), 10)).getDisplayValues()
    .map((r, i) => r.map((v, j) => v !== '' ? String.fromCharCode(65 + j) + (i + 1) + '＝' + v.replace(/\s+/g, '').slice(0, 20) : '').filter(Boolean).join('　'))
    .filter(Boolean);
  Logger.log('D7 を「サービス種別」に戻しました。テンプレートの中身：\n' + lines.join('\n'));
}

/***************************************************************
 * ★ 備えチェック（事業所の防災備蓄を、首相官邸「災害の『備え』チェックリスト」と照らし合わせる）
 *  ・在庫で管理している品目は、画面側で在庫と自動で突き合わせる
 *  ・在庫で管理しない品目の「ある」は、スクリプトプロパティ BOSAI_CHECK に保存（スタッフ全員で共有）
 *  ・「点検を終えた」を押すと、義務の実施記録（防災備蓄の点検・6か月ごと）に記録される
 ***************************************************************/
function appBosaiConf_() { try { return JSON.parse(prop_('BOSAI_CHECK') || '{}'); } catch (e) { return {}; } }
function appBosaiCheck_() {
  const c = appBosaiConf_();
  return { items: c.items || {}, last: c.last || null };
}
function appBosaiCheckSet_(bk, ok, me) {
  if (!/^[a-z0-9_]{1,30}$/.test(bk)) throw new Error('項目が違います');
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const c = appBosaiConf_(); c.items = c.items || {};
    if (ok) c.items[bk] = { by: (me && me.name) || '', at: Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd') };
    else delete c.items[bk];
    PROPS_.setProperty('BOSAI_CHECK', JSON.stringify(c));
    return { items: c.items, last: c.last || null };
  } finally { lock.releaseLock(); }
}
function appBosaiCheckDone_(note, me) {
  const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  const c = appBosaiConf_();
  c.last = { at: today, by: (me && me.name) || '', note: String(note || '').slice(0, 300) };
  PROPS_.setProperty('BOSAI_CHECK', JSON.stringify(c));
  try { appGimuSave_('bichiku', today, '備えチェック：' + (note || '点検済み'), me); } catch (e) { Logger.log(e.message); }
  return { message: '点検を記録しました（次は6か月後が目安です）', items: c.items || {}, last: c.last };
}

/***************************************************************
 * ★ LINE の Flex メッセージ（カード）
 *  flexCard_({ title, icon, color, sub, nums:[{n,label,c}], secs:[{title,color,items:[{t,s}]}], note, buttons:[{label, go|url}] })
 *  sendAdminFlex_(代わりの文字, カード, 文字の本文) … 管理者へ送る。Flex が送れなかったときは文字で送り直す
 *  ・通知欄・トーク一覧には「代わりの文字」が出るので、要点を入れる
 *  ・ボタンの go はアプリ（LIFF）の画面（index.html の GO_MAP と同じ名前）
 ***************************************************************/
const FLEX_C_ = { ok: '#2e7d4f', warn: '#c77700', err: '#c62828', info: '#2f5fa8', sub: '#8a8f98', ink: '#1f2328' };
function appLiffUrl_(go) { return 'https://liff.line.me/' + prop_('LIFF_ID', LIFF_ID_DEFAULT_RM_) + (go ? '?go=' + encodeURIComponent(go) : ''); }
function flexCard_(o) {
  const txt = (t, x) => Object.assign({ type: 'text', text: String(t == null ? '' : t).slice(0, 2000) || ' ', wrap: true }, x || {});
  const body = [];
  if (o.sub) body.push(txt(o.sub, { size: 'sm', color: FLEX_C_.sub }));
  if (o.nums && o.nums.length) body.push({ type: 'box', layout: 'horizontal', spacing: 'sm', margin: o.sub ? 'md' : 'none',
    contents: o.nums.map(x => ({ type: 'box', layout: 'vertical', backgroundColor: '#f4f5f7', cornerRadius: '8px', paddingAll: '8px',
      contents: [txt(x.n, { size: 'xxl', weight: 'bold', align: 'center', color: x.c || FLEX_C_.ink }), txt(x.label, { size: 'xxs', align: 'center', color: FLEX_C_.sub })] })) });
  (o.secs || []).forEach((sec, i) => {
    body.push({ type: 'separator', margin: body.length ? 'lg' : 'none' });
    body.push(txt(sec.title, { size: 'sm', weight: 'bold', color: sec.color || FLEX_C_.ink, margin: 'md' }));
    (sec.items || []).slice(0, sec.max || 8).forEach(it => body.push({ type: 'box', layout: 'vertical', margin: 'sm',
      contents: [it.url ? txt('🔗 ' + it.t, { size: 'sm', color: FLEX_C_.info, decoration: 'underline', action: { type: 'uri', label: '開く', uri: it.url } }) : txt('・' + it.t, { size: 'sm', color: FLEX_C_.ink })]
        .concat(it.s ? [txt(it.s, { size: 'xs', color: FLEX_C_.sub, margin: 'xs' })] : []) }));
  });
  if (o.note) body.push(txt(o.note, { size: 'xs', color: FLEX_C_.sub, margin: 'lg' }));
  if (!body.length) body.push(txt('お知らせはありません', { size: 'sm', color: FLEX_C_.sub }));
  const bubble = {
    type: 'bubble', size: 'mega',
    header: { type: 'box', layout: 'vertical', backgroundColor: o.color || FLEX_C_.info, paddingAll: '14px',
      contents: [txt((o.icon ? o.icon + ' ' : '') + o.title, { color: '#ffffff', weight: 'bold', size: 'md' })] },
    body: { type: 'box', layout: 'vertical', paddingAll: '14px', contents: body }
  };
  const btns = (o.buttons || []).filter(b => b.go || b.url).slice(0, 3);
  if (btns.length) bubble.footer = { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '10px',
    contents: btns.map((b, i) => ({ type: 'button', style: i ? 'secondary' : 'primary', height: 'sm', color: i ? undefined : (o.color || FLEX_C_.info),
      action: { type: 'uri', label: String(b.label).slice(0, 20), uri: b.url || appLiffUrl_(b.go) } })) };
  return bubble;
}
/** グループ（または全員）宛てのカード。送り先は sendLineMessageToGroup と同じ（LINE_GROUP_MODE） */
function sendGroupFlex_(alt, bubble, fallbackText) {
  let ok = false;
  try {
    const msg = [{ type: 'flex', altText: String(alt || fallbackText || 'お知らせ').slice(0, 400), contents: bubble }];
    const r = appGroupSend_(msg);
    ok = r.getResponseCode() === 200;
    if (!ok) appHbLog_('LINE', 'Flex', 'カードを送れなかったので文字で送ります：' + r.getContentText().slice(0, 200));
  } catch (e) { Logger.log('Flex送信エラー：' + e.message); }
  if (!ok && fallbackText) { try { const r2 = sendLineMessageToGroup(fallbackText); ok = !!(r2 && r2.getResponseCode && r2.getResponseCode() === 200); } catch (e) { Logger.log(e.message); } }
  return ok;   // 送れたか（送れなかったら呼び出し側で次の回に送り直せるように）
}
function sendAdminFlex_(alt, bubble, fallbackText) { sendFlex_(typeof adminIds !== 'undefined' ? adminIds : [], alt, bubble, fallbackText); }
function sendFlex_(ids, alt, bubble, fallbackText) {
  let n = 0;   // 送れた人数（カードか文字のどちらか）
  (ids || []).filter(Boolean).forEach(id => {
    let ok = false;
    try {
      const r = linePush_(id, [{ type: 'flex', altText: String(alt || fallbackText || 'お知らせ').slice(0, 400), contents: bubble }]);
      ok = r.getResponseCode() === 200;
      if (!ok) appHbLog_('LINE', 'Flex', 'カードを送れなかったので文字で送ります：' + r.getContentText().slice(0, 200));
    } catch (e) { Logger.log('Flex送信エラー：' + e.message); }
    if (!ok && fallbackText) try { ok = linePush_(id, [{ type: 'text', text: fallbackText }]).getResponseCode() === 200; } catch (e) { Logger.log(e.message); }
    if (ok) n++;
  });
  return n;
}
/** 【確認用】見守り・実績記録のカードを、見本として管理者に送る */
function appFlexTest() {
  sendAdminFlex_('🩺見守り：エラー 3件（見本）', flexCard_({ title: '見守り：毎朝の点検（見本）', icon: '🩺', color: FLEX_C_.err,
    secs: [{ title: 'この24時間のエラー 3件', color: FLEX_C_.err, items: [{ t: 'jissekiScan　×3', s: '11/12 14:39　読み取りに失敗しました：quota…' }] }],
    buttons: [{ label: '動作の見守りを開く', go: 'health' }] }), '見守りの見本');
  sendAdminFlex_('📄実績記録 読み取り完了 36枚・要確認6人（見本）', flexCard_({ title: '実績記録の読み取りが終わりました（見本）', icon: '📄', color: FLEX_C_.warn, sub: '2026年09月・36枚',
    nums: [{ n: 36, label: '読み取り済み', c: FLEX_C_.ok }, { n: 6, label: '要確認の人', c: FLEX_C_.err }, { n: 0, label: '読めなかった', c: FLEX_C_.sub }],
    secs: [{ title: '要確認の人', color: FLEX_C_.err, items: [{ t: '臼木 楓、山下 照美、山本 琢、加藤 紳之助 ほか' }] }],
    buttons: [{ label: '結果を見る', go: 'jisseki' }] }), '実績記録の見本');
}
/** 【確認用】熱中症・災害連絡・送迎・減算義務のカードを、見本として管理者に送る */
function appFlexTest2() {
  sendAdminFlex_('🌡熱中症予防情報 WBGT 31（厳重警戒）（見本）', flexCard_({ title: '熱中症予防情報（見本）', icon: '🌡', color: '#e65100', sub: '福岡・7/20 14:00',
    nums: [{ n: '31', label: 'WBGT（暑さ指数）', c: '#e65100' }, { n: '厳重警戒', label: '危険度', c: '#e65100' }],
    note: '屋外の作業は中止・短縮を。こまめに水分と塩分をとり、涼しい場所で休みましょう', buttons: [{ label: '熱中症の対応手順', go: 'heatman' }] }), '熱中症の見本');
  sendAdminFlex_('⚠️災害連絡（見本）', flexCard_({ title: '災害連絡（見本）', icon: '⚠️', color: FLEX_C_.err,
    secs: [{ title: '令和8年 大雨（見本）', color: FLEX_C_.err, items: [{ t: '施設：（事業所名）' }] }], note: '被災状況の報告が求められています。報告リンクから入力してください',
    buttons: [{ label: '糸島の防災情報', go: 'bosai' }, { label: '避難場所を見る', go: 'shelter' }] }), '災害連絡の見本');
  sendAdminFlex_('🚐送迎 08:30 迎え 山田さん ほか1件（見本）', flexCard_({ title: '送迎30分前のお知らせ（見本）', icon: '🚐', color: FLEX_C_.warn,
    secs: [{ title: '2件', items: [{ t: '08:30　迎え　山田 太郎 さん', s: '前原駅北口　担当：石橋' }, { t: '🚫 08:45　迎え　佐藤 花子 さん', s: '自宅　本日欠席の連絡あり（送迎不要の確認を）' }] }],
    buttons: [{ label: '今日の送迎を見る', go: 'sougei' }] }), '送迎の見本');
  sendAdminFlex_('📋減算・義務：期限切れ 1・30日以内 1（見本）', flexCard_({ title: '減算・義務のチェック（見本）', icon: '📋', color: FLEX_C_.err,
    secs: [{ title: '期限を過ぎています（1）', color: FLEX_C_.err, items: [{ t: '虐待防止の研修', s: '期限 11/01　虐待防止措置未実施減算（1%）' }] },
      { title: '30日以内に期限（1）', color: FLEX_C_.warn, items: [{ t: '感染症対策委員会の開催', s: '期限 12/05' }] }],
    buttons: [{ label: '記録する', go: 'gimu' }] }), '減算・義務の見本');
}

/** 【確認用】PDF保存・欠席連絡・発熱・JR・県の新着のカードを、見本として管理者に送る */
function appFlexTest3() {
  sendAdminFlex_('🆕新しい文書：支援経過記録（見本）', flexCard_({ title: '新しい文書が保存されました（見本）', icon: '🆕', color: FLEX_C_.info,
    secs: [{ title: '支援経過記録', items: [{ t: '山田 太郎', s: '山田太郎_20261114_支援経過記録テンプレート.pdf' }] }], buttons: [{ label: 'PDFを開く', url: 'https://drive.google.com/' }] }), '見本');
  sendAdminFlex_('📢欠席の連絡：山田太郎さん（見本）', flexCard_({ title: '欠席の連絡（見本）', icon: '📢', color: FLEX_C_.warn,
    secs: [{ title: '山田 太郎 さん（利用者）', items: [{ t: '理由：体調不良', s: '11/14 7:45 に連絡' }] }, { title: '今日の送迎の確認を', color: FLEX_C_.warn, items: [{ t: '08:30　迎え（前原駅北口）', s: '担当：石橋' }] }],
    buttons: [{ label: '出退勤の一覧', go: 'adattend' }, { label: '今日の送迎', go: 'sougei' }] }), '見本');
  sendAdminFlex_('🌡発熱の記録（見本）', flexCard_({ title: '発熱の記録（見本）', icon: '🌡', color: FLEX_C_.err, nums: [{ n: '37.8℃', label: '山田 太郎 さん', c: FLEX_C_.err }],
    note: '体調の確認と、必要に応じて感染症報告・待機期間の設定をしてください', buttons: [{ label: '感染症の待機期間', go: 'quarantine' }] }), '見本');
  sendAdminFlex_('🚃JR筑肥線：遅延（見本）', flexCard_({ title: 'JR筑肥線（見本）', icon: '🚃', color: FLEX_C_.err,
    secs: [{ title: '遅延', color: FLEX_C_.err, items: [{ t: '大雨の影響で、一部列車に遅れが出ています' }] }], buttons: [{ label: '運行情報を見る', url: 'https://www.jrkyushu.co.jp/' }] }), '見本');
  sendAdminFlex_('🏛福岡県 障がい福祉課の新着（見本）', flexCard_({ title: '福岡県 障がい福祉課の新着（見本）', icon: '🏛', color: FLEX_C_.info,
    secs: [{ title: '2件', items: [{ t: '処遇改善加算の届出について', s: '2026年11月10日', url: 'https://www.pref.fukuoka.lg.jp/' }, { t: '集団指導の資料を掲載しました', s: '2026年11月5日', url: 'https://www.pref.fukuoka.lg.jp/' }] }],
    note: '青い文字を押すと県のページが開きます', buttons: [{ label: '新着の一覧', go: 'pref' }] }), '見本');
}

/** 【1回だけ】もう読み取り済みの「預けた読み取り」の結果に、欄ずれの補正をかけて照合し直す（Gemini は使わない＝費用なし）
 *  例：勤務41・休憩5・利用空 → 勤務4・休憩1・利用5。直った日数を実行ログに出す */
function appJissekiRefixAll() {
  const sh = appJqSheet_();
  let files = 0, days = 0;
  appJqRows_(sh).forEach(x => {
    const v = x.v;
    if (v[APP_JQ_.state] !== '済' || !v[APP_JQ_.res]) return;
    try {
      const f = DriveApp.getFileById(v[APP_JQ_.res]);
      const res = JSON.parse(f.getBlob().getDataAsString());
      const fixed = appJissekiFixCols_(res.rows || []);
      const n = fixed.filter((r, i) => r !== res.rows[i]).length;
      if (!n) return;
      const meta = { office: res.office, nameRead: res.nameRead, header: res.header, image: res.image, monthNote: res.monthNote };
      const res2 = appJissekiCheck_(res.name, res.month, fixed, meta);
      f.setContent(JSON.stringify(res2));
      sh.getRange(x.row, APP_JQ_.need + 1).setValue((res2.totals.issues || 0) + (res2.headIssues || []).length);
      files++; days += n;
      Logger.log(res.name + '：' + n + '日分を補正（要確認 ' + res.totals.issues + ' → ' + res2.totals.issues + '日）');
    } catch (e) { Logger.log('補正できませんでした（' + v[APP_JQ_.label] + '）：' + e.message); }
  });
  Logger.log('合計 ' + files + '人・' + days + '日分を補正しました');
  if (!files) {   // 直せなかったときは、読み取った値の見本を出す（原因を調べるため）
    const v = appJqRows_(sh).find(x => x.v[APP_JQ_.state] === '済' && x.v[APP_JQ_.res]);
    if (v) { const res = JSON.parse(DriveApp.getFileById(v.v[APP_JQ_.res]).getBlob().getDataAsString());
      Logger.log('見本（' + res.name + '）：' + JSON.stringify((res.rows || []).filter(r => r.start).slice(0, 3).map(r => ({ day: r.day, work: r.work, rest: r.rest, use: r.use })))); }
    else Logger.log('「預けた読み取り」の結果が見つかりません（画面で読み取った分は、チェック画面で読み取り直してください）');
  }
}

/** 【必要なときだけ】いちばん新しい「預けた読み取り」を、全部もう一度読み取る（新しい読み取りの指示で読み直す。Gemini の費用がかかる：36枚で50円前後） */
function appJissekiRereadLatest() {
  const sh = appJqSheet_(), rows = appJqRows_(sh);
  if (!rows.length) { Logger.log('預けた読み取りがありません'); return; }
  const latest = rows.reduce((a, x) => (x.v[APP_JQ_.at] > a.v[APP_JQ_.at] ? x : a), rows[0]).v[APP_JQ_.jb];
  let n = 0;
  rows.filter(x => x.v[APP_JQ_.jb] === latest).forEach(x => { sh.getRange(x.row, APP_JQ_.state + 1, 1, 5).setValues([['待ち', 0, 0, x.v[APP_JQ_.res], '']]); n++; });
  PROPS_.deleteProperty('JQ_N_' + latest);
  appJqEnsureTrigger_();
  Logger.log(n + '枚を読み直しに回しました（' + latest + '）。5分以内に始まり、終わったらLINEでお知らせします');
}

/** 【確認用】預けた読み取りの状態を実行ログに出す。全部終わっていれば、お知らせ（カード）を送り直す */
function appJissekiQueueStatus() {
  const sh = appJqSheet_(), rows = appJqRows_(sh);
  const trig = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'T_appJissekiQueueRun').length;
  const by = {};
  rows.forEach(x => { const jb = x.v[APP_JQ_.jb]; const o = by[jb] = by[jb] || { 済: 0, 待ち: 0, 読めず: 0, next: 0, err: '' };
    const st = x.v[APP_JQ_.state]; o[st] = (o[st] || 0) + 1;
    if (st === '待ち') o.next = Math.max(o.next, Number(x.v[APP_JQ_.next] || 0));
    if (x.v[APP_JQ_.err]) o.err = String(x.v[APP_JQ_.err]).slice(0, 120); });
  Logger.log('5分ごとの読み取り：' + (trig ? '動いています' : '止まっています（待ちがなければ正常）'));
  Object.keys(by).forEach(jb => {
    const o = by[jb], sent = PROPS_.getProperty('JQ_N_' + jb), total = PROPS_.getProperty('JQ_T_' + jb);
    Logger.log(jb + '：済 ' + o['済'] + '・待ち ' + o['待ち'] + '・読めず ' + o['読めず'] + '（預けた枚数 ' + total + '）' +
      (o.next > Date.now() ? '・次に読むのは ' + Utilities.formatDate(new Date(o.next), 'Asia/Tokyo', 'HH:mm') : '') +
      '・お知らせ ' + (sent ? '送信済み（' + Utilities.formatDate(new Date(Number(sent)), 'Asia/Tokyo', 'M/d HH:mm') + '）' : 'まだ') + (o.err ? '・最後のエラー：' + o.err : ''));
    if (!o['待ち'] && sent) { PROPS_.deleteProperty('JQ_N_' + jb); Logger.log('→ お知らせを送り直します'); }
  });
  if (!trig && rows.some(x => x.v[APP_JQ_.state] === '待ち')) { appJqEnsureTrigger_(); Logger.log('→ 待ちが残っているので、5分ごとの読み取りを作り直しました'); }
  appJqNotify_(sh);
}

/** LINEの今月の通数（上限・使った数）。30分ごとに取り直す */
function appLineQuota_(fresh) {
  const c = CacheService.getScriptCache();
  if (!fresh) { const v = c.get('LINE_QUOTA'); if (v) return JSON.parse(v); }
  const get = u => JSON.parse(UrlFetchApp.fetch(u, { headers: { Authorization: 'Bearer ' + LINE_TOKEN }, muteHttpExceptions: true }).getContentText() || '{}');
  const q = get('https://api.line.me/v2/bot/message/quota'), u = get('https://api.line.me/v2/bot/message/quota/consumption');
  const r = { type: q.type || '', limit: q.type === 'limited' ? Number(q.value || 0) : 0, used: Number(u.totalUsage || 0) };
  c.put('LINE_QUOTA', JSON.stringify(r), 1800);
  return r;
}
/** 【確認用】LINEの今月の通数を実行ログに出す */
function appLineQuotaLog() {
  const q = appLineQuota_(true);
  Logger.log('LINE 今月の通数：' + q.used + ' 通を使用' + (q.limit ? '（上限 ' + q.limit + ' 通・残り ' + Math.max(0, q.limit - q.used) + ' 通）' : '（上限なし）'));
  Logger.log('グループ宛てのお知らせの送り先（LINE_GROUP_MODE）：' + prop_('LINE_GROUP_MODE', 'admin'));
}

/** 【1回だけ】預けた読み取りの結果を、今の照合のルールでもう一度照合する（Gemini は使わない＝費用なし） */
function appJissekiRecheckAll() {
  const sh = appJqSheet_();
  let n = 0, before = 0, after = 0;
  appJqRows_(sh).forEach(x => {
    const v = x.v;
    if (v[APP_JQ_.state] !== '済' || !v[APP_JQ_.res]) return;
    try {
      const f = DriveApp.getFileById(v[APP_JQ_.res]);
      const res = JSON.parse(f.getBlob().getDataAsString());
      const meta = { office: res.office, nameRead: res.nameRead, header: res.header, image: res.image, monthNote: res.monthNote };
      const res2 = appJissekiCheck_(res.name, res.month, appJissekiFixCols_(res.rows || []), meta);
      f.setContent(JSON.stringify(res2));
      const need = (res2.totals.issues || 0) + (res2.headIssues || []).length;
      sh.getRange(x.row, APP_JQ_.need + 1).setValue(need);
      before += Number(v[APP_JQ_.need] || 0) > 0 ? 1 : 0; after += need > 0 ? 1 : 0; n++;
    } catch (e) { Logger.log('照合し直せませんでした（' + v[APP_JQ_.label] + '）：' + e.message); }
  });
  Logger.log(n + '人を照合し直しました。要確認の人：' + before + '人 → ' + after + '人');
}

/** 【確認用】預けた読み取りの要確認を、種類ごとに数えて実行ログに出す（原因を調べるため） */
function appJissekiIssueSummary() {
  const cnt = {}, who = {};
  appJqRows_(appJqSheet_()).forEach(x => {
    const v = x.v;
    if (v[APP_JQ_.state] !== '済' || !v[APP_JQ_.res]) return;
    try {
      const res = JSON.parse(DriveApp.getFileById(v[APP_JQ_.res]).getBlob().getDataAsString());
      const add = (k, nm) => { cnt[k] = (cnt[k] || 0) + 1; (who[k] = who[k] || new Set()).add(nm); };
      (res.rows || []).forEach(r => (r.issues || []).forEach(t => add(t.replace(/[\d.:：]+/g, '#').replace(/（.*$/, '').slice(0, 40), res.name)));
      (res.headIssues || []).forEach(t => add('【上の合計欄】' + t.replace(/[\d.]+/g, '#').slice(0, 40), res.name));
    } catch (e) {}
  });
  Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]).forEach(k => Logger.log(cnt[k] + '件（' + who[k].size + '人）　' + k + '　例：' + Array.from(who[k]).slice(0, 4).join('、')));
}

/** その人の前回の記録（いちばん新しい行）。次の計画などを、前回の内容から作るとき用 */
function appLastRecord_(name, person) {
  const fields = appFieldsCached_(name).fields;
  const pf = appPersonField_(fields);
  if (!pf || !person) return { found: false, personIndex: pf ? pf.index : null };
  const r = appRecords_(name, '', 0, person);
  if (!r.items.length) return { found: false, personIndex: pf.index };
  const it = r.items[0];
  const rec = appRecord_(name, it.row);
  return { found: true, personIndex: pf.index, row: it.row, date: it.date, count: r.total, values: rec.values };
}

/** 【1回だけ】運行状況の確認を15分おきの定期実行に作り直す（ほかの定期実行はそのまま） */
function appTrafficTriggerSetup() {
  ScriptApp.getProjectTriggers().filter(t => /^(T_)?appTrafficCheck$|^trafficCheck$/.test(t.getHandlerFunction())).forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('T_appTrafficCheck').timeBased().everyMinutes(15).create();
  Logger.log('運行状況の確認を15分おき（朝夕は毎回・ほかは1時間に1回）にしました');
}

/** 待機期間の登録を1件消す（二重に登録したとき用）。行がずれていないか、名前と開始日で確かめてから消す */
function appQuarantineDel_(row, name, start, me) {
  const sh = getSS_().getSheetByName('待機期間管理');
  if (!sh || !(row >= 2) || row > sh.getLastRow()) throw new Error('消す行が見つかりません。画面を開き直してください');
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const cur = appQuarantine_().items.find(x => x.row === row);
    if (!cur || appNameKey_(cur.name) !== appNameKey_(name) || (start && cur.start !== start)) throw new Error('記録が変わっています。画面を開き直してから、もう一度お試しください');
    const vals = sh.getRange(row, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    sh.deleteRow(row);
    appHbLog_('削除', '待機期間管理', (me && me.name || '') + ' さんが削除：' + vals.join(' / '));
    try { appClearCache_(); } catch (e) {}
    return { message: name + ' さんの待機期間（' + cur.start + '〜' + cur.end + '）を消しました' };
  } finally { lock.releaseLock(); }
}

/** 【確認用】会議録・モニタリングの転記の対応（記録シートの列 → テンプレートのセル）と、最後の行の値を実行ログに出す */
function appDebugTransfer() {
  const ss = getSS_();
  const maps = {
    '会議録': ['B2', 'D2', 'H2', 'B5', 'C5', 'B6', 'C6', 'B7', 'C7', 'B8', 'C8', 'B10', 'B11', 'B12', 'B14', 'B18', 'A1'],
    'モニタリング会議録': ['B2', 'D2', 'H2', 'C5', 'C6', 'C7', 'B9', 'B13', 'A1'],
    '個別支援計画モニタリング面談記録': ['D2', 'F2', 'K2', 'D3', 'F3', 'K3', 'D4', 'F4', 'K4'],
    '個別支援会議録': ['B2', 'D2', 'H2', 'B3', 'D3', 'H3', 'B4', 'D4', 'H4', 'B5']
  };
  Object.keys(maps).forEach(name => {
    const sh = ss.getSheetByName(name), tp = ss.getSheetByName(name + 'テンプレート');
    if (!sh) { Logger.log(name + '：シートがありません'); return; }
    const last = sh.getLastRow(), n = maps[name].length;
    const head = sh.getRange(1, 1, 1, n).getDisplayValues()[0], val = sh.getRange(last, 1, 1, n).getDisplayValues()[0];
    let fs = []; try { fs = appFieldsCached_(name).fields; } catch (e) {}
    const fi = i => { const f = fs.find(x => x.index === i); return f ? '［アプリ：' + f.type + (f.hidden ? '・表示しない' : '') + (f.auto ? '・自動' : '') + (f.required ? '・必須' : '') + '］' : '［アプリに無い］'; };
    Logger.log('■' + name + '（最後の行 ' + last + '）\n' + maps[name].map((c, i) => String.fromCharCode(65 + i) + '列「' + head[i] + '」' + fi(i) + '＝' + String(val[i]).slice(0, 20) + '　→ テンプレート ' + c + (tp ? '（今：' + String(tp.getRange(c).getDisplayValue()).slice(0, 15) + '）' : '')).join('\n'));
  });
  Logger.log('■定期実行：' + ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction() + '(' + t.getEventType() + ')').join('、'));
}

/** 【1回だけ】会議録・モニタリングの入力欄の設定を直す（アプリ設定シート）
 *  ・個別支援会議録の「開催時間」を時刻に（日付になっていた）
 *  ・開催日・名前・事業者名などを「必須」に（空のままPDFにならないように） */
function appFixMeetingForms() {
  const sh = getSS_().getSheetByName(APP_OPT_SHEET);
  const want = [
    ['個別支援会議録', '会議開催日', '日付', true], ['個別支援会議録', '開催時間', '時刻', true], ['個別支援会議録', '利用者名', null, true],
    ['会議録', '会議開催日', '日付', true], ['会議録', '開始時間', '時刻', false], ['会議録', '終了時間', '時刻', false],
    ['個別支援計画モニタリング面談記録', '事業者名', null, true], ['個別支援計画モニタリング面談記録', 'サービスの種類', null, true],
    ['個別支援計画モニタリング面談記録', 'モニタリング実施者', null, true], ['個別支援計画モニタリング面談記録', '利用者氏名', null, true],
    ['個別支援計画モニタリング面談記録', '面談日', '日付', true],
    ['モニタリング会議録', '開催日時', '日付', true], ['モニタリング会議録', '保存名前', null, true]
  ];
  const v = sh.getLastRow() >= 2 ? sh.getRange(2, 1, sh.getLastRow() - 1, 7).getValues() : [];
  const done = [];
  want.forEach(([sheet, label, type, req]) => {
    const i = v.findIndex(r => String(r[0]).trim() === sheet && String(r[1]).trim() === label);
    if (i < 0) { sh.appendRow([sheet, label, type || '', '', false, false, req]); done.push(sheet + '「' + label + '」を追加'); return; }
    const row = i + 2;
    if (type && String(v[i][2]).trim() !== type) { sh.getRange(row, 3).setValue(type); done.push(sheet + '「' + label + '」の種類 → ' + type); }
    if (req && v[i][6] !== true) { sh.getRange(row, 7).setValue(true); done.push(sheet + '「' + label + '」→ 必須'); }
    if (v[i][5] === true) { sh.getRange(row, 6).setValue(false); done.push(sheet + '「' + label + '」→ 表示する'); }
  });
  appClearCache_();
  Logger.log(done.length ? '直しました：\n・' + done.join('\n・') : '直すところはありませんでした');
}

/***************************************************************
 * ★ 見守りの追加
 *  ① PDF の中身の点検：PDF を作る直前に、テンプレートの大事な欄（名前・日付など）が空でないか確かめ、空なら動作ログへ
 *  ② 画面で起きたエラー：アプリの画面で起きた予期しないエラーを動作ログへ（clientError）
 *  ③ LINE の受け答えのエラー：doPost のエラーを動作ログへ
 *  ④ 週のまとめ：月曜の朝、異常がなければ先週のエラー件数・PDF数・読み取り枚数・LINE通数を1枚のカードで
 ***************************************************************/
const APP_PDF_KEY_LABELS_ = /^(利用者名|利用者氏名|氏名|対象者|名前|会議開催日|開催日時?|開催時間|面談日|作成日|記入日|実施日|発生日|計画作成日|事業者名|事業所名)$/;
function appPdfCheck_(sh) {
  const rng = sh.getDataRange(), v = rng.getDisplayValues(), merges = rng.getMergedRanges();
  const endCol = (r, c) => { const m = merges.find(x => x.getRow() <= r && r <= x.getLastRow() && x.getColumn() <= c && c <= x.getLastColumn()); return m ? m.getLastColumn() : c; };
  const blank = [];
  v.forEach((row, i) => row.forEach((t, j) => {
    const label = String(t).replace(/\s/g, '');
    if (!APP_PDF_KEY_LABELS_.test(label)) return;
    const vc = endCol(i + 1, j + 1) + 1;   // ラベルの右隣の欄
    if (vc > v[i].length) return;
    const val = String(v[i][vc - 1] || '').trim();
    const below = v[i + 1] ? String(v[i + 1][j] || '').trim() : '';
    if (!val && below) return;   // 表の見出し（下に値が並ぶ形）は対象外
    if (!val || /^1899\/12\/30$/.test(val)) blank.push(label);
  }));
  if (!String(sh.getRange('A1').getDisplayValue()).trim()) blank.push('A1（保存用の名前）');
  if (blank.length) appHbLog_('エラー', 'PDFの中身', sh.getName().replace(/テンプレート$/, '') + '：' + Array.from(new Set(blank)).join('・') + ' が空のままPDFになりました');
}
function appClientError_(p, me) {
  const msg = String(p.msg || '').slice(0, 300);
  if (!msg) return { ok: true };
  // 同じエラーが続けて来ても、10分に1回だけ記録する
  const key = 'CE_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, msg + p.where)).slice(0, 16);
  const c = CacheService.getScriptCache();
  if (c.get(key)) return { ok: true };
  c.put(key, '1', 600);
  appHbLog_('エラー', '画面', String(p.where || '').slice(0, 60) + '：' + msg + '（' + ((me && me.name) || '') + '・' + String(p.ua || '').slice(0, 40) + '）');
  return { ok: true };
}
/** 週ごとの件数（PDF・GEMINI）を数える */
function appCount_(k) {
  try {
    const wk = Utilities.formatDate(new Date(), 'Asia/Tokyo', "YYYY-'W'ww");
    const key = 'CNT_' + k + '_' + wk;
    PROPS_.setProperty(key, String(Number(PROPS_.getProperty(key) || 0) + 1));
  } catch (e) {}
}
function appWeeklyReport_(h) {
  const last = new Date(Date.now() - 7 * 864e5), wk = Utilities.formatDate(last, 'Asia/Tokyo', "YYYY-'W'ww");
  const pdf = Number(PROPS_.getProperty('CNT_PDF_' + wk) || 0), gem = Number(PROPS_.getProperty('CNT_GEMINI_' + wk) || 0);
  const err7 = h.errors.filter(e => Date.now() - e.ts < 7 * 864e5).length;
  let q = null; try { q = appLineQuota_(true); } catch (e) {}
  const ok = h.items.filter(x => x.status === 'ok').length;
  const card = flexCard_({ title: '見守り：先週のまとめ', icon: '✅', color: FLEX_C_.ok, sub: '定期実行 ' + ok + '件すべて正常',
    nums: [{ n: pdf, label: 'PDFを作成', c: FLEX_C_.ink }, { n: gem, label: '読み取り（Gemini）', c: FLEX_C_.ink }, { n: err7, label: 'エラー（7日）', c: err7 ? FLEX_C_.warn : FLEX_C_.ok }],
    secs: q && q.limit ? [{ title: 'LINEの今月の通数', items: [{ t: q.used + '／' + q.limit + '通（残り ' + Math.max(0, q.limit - q.used) + '通）' }] }] : [],
    note: '異常がある日は、毎朝その日のうちにお知らせします', buttons: [{ label: '動作の見守りを開く', go: 'health' }] });
  sendAdminFlex_('✅見守り：先週は異常なし（PDF ' + pdf + '件・読み取り ' + gem + '枚）', card,
    '✅【見守り：先週のまとめ】定期実行はすべて正常\n・PDF作成 ' + pdf + '件\n・読み取り ' + gem + '枚\n・エラー（7日） ' + err7 + '件' + (q && q.limit ? '\n・LINE ' + q.used + '／' + q.limit + '通' : ''));
  // 古い週の数は消す
  const old = Utilities.formatDate(new Date(Date.now() - 21 * 864e5), 'Asia/Tokyo', "YYYY-'W'ww");
  Object.keys(PROPS_.getProperties()).filter(k => /^CNT_/.test(k) && k.split('_').pop() < old).forEach(k => PROPS_.deleteProperty(k));
}
/** 【確認用】週のまとめを今すぐ送ってみる */
function appWeeklyReportTest() { appWeeklyReport_(appHealth_()); }

/** 一覧から選ぶ欄のうち、一覧にない名前も入力できるもの（帳票名|項目名） */
const APP_ALLOW_NEW_ = ['検温管理|利用者名'];

/** 感染症の知らせ（LINEカード）
 *  ・注意報・警報が出た／変わった／解除されたとき：全員（熱中症と同じ送り先）
 *  ・毎週の更新：管理者だけ（主な感染症の数値と増減） */
function appInfectionNotify_(r, alerts) {
  if (prop_('INFECTION_NOTIFY', '1') === '0') return;
  const week = r.week ? r.week.replace(/（.*$/, '') : '';
  const url = APP_INFECTION_URL_;
  const now = {}; alerts.forEach(x => now[x.name] = x.level);
  let before = {}; try { before = JSON.parse(PROPS_.getProperty('APP_INFECTION_ALERTS') || '{}'); } catch (e) {}
  const changed = Object.keys(now).filter(k => before[k] !== now[k]), lifted = Object.keys(before).filter(k => !now[k]);
  PROPS_.setProperty('APP_INFECTION_ALERTS', JSON.stringify(now));
  const it = x => ({ t: x.name + '　' + x.value + '人/定点', s: [x.trend, x.level ? '【' + x.level + '】' : ''].filter(Boolean).join('　') });
  if (changed.length || lifted.length) {
    const ch = r.items.filter(x => changed.indexOf(x.name) >= 0);
    const secs = [];
    if (ch.length) secs.push({ title: '発表中', color: FLEX_C_.err, items: ch.map(it) });
    if (lifted.length) secs.push({ title: '解除されました', color: FLEX_C_.ok, items: lifted.map(n => ({ t: n + '（' + before[n] + '）' })) });
    const alt = '🦠感染症：' + [ch.map(x => x.name + '（' + x.level + '）').join('・') + (ch.length ? ' 発表' : ''), lifted.length ? lifted.join('・') + ' 解除' : ''].filter(Boolean).join('／');
    const text = alt + '\n' + r.items.filter(x => x.main || x.level).map(x => '・' + x.text).join('\n') + '\n手洗い・換気・体調の確認をお願いします';
    sendFlex_(typeof USER_IDS !== 'undefined' ? USER_IDS : adminIds, alt, flexCard_({ title: '感染症の注意報・警報', icon: '🦠', color: ch.length ? FLEX_C_.err : FLEX_C_.ok, sub: '福岡県' + (week ? '・' + week : ''),
      secs: secs, note: ch.length ? '手洗い・換気・体調の確認をお願いします。熱やせきがあるときは、出勤・通所の前に連絡を' : '引き続き、手洗い・換気を続けましょう',
      buttons: [{ label: '流行状況を見る', url: url }] }), text);
  }
  // 毎週の更新（管理者）
  const main = r.items.filter(x => x.main || x.level);
  if (main.length) sendAdminFlex_('🦠感染症の流行状況' + (week ? '（' + week + '）' : '') + '：' + main.slice(0, 2).map(x => x.name.replace('ウイルス感染症', '') + ' ' + x.value + (x.trend ? x.trend.slice(0, 1) : '')).join('・'),
    flexCard_({ title: '感染症の流行状況', icon: '🦠', color: alerts.length ? FLEX_C_.warn : FLEX_C_.info, sub: '福岡県' + (week ? '・' + week : '') + '（定点当たり報告数）',
      secs: [{ title: alerts.length ? '注意報・警報 ' + alerts.length + '件' : '主な感染症', color: alerts.length ? FLEX_C_.warn : FLEX_C_.ink, items: main.slice(0, 8).map(it) }],
      buttons: [{ label: '流行状況を見る', url: url }, { label: '感染症の待機期間', go: 'quarantine' }] }),
    '🦠【感染症の流行状況】' + week + '\n' + main.map(x => '・' + x.text).join('\n'));
}
/** 【確認用】感染症の知らせ（毎週の分）を、今の最新の情報で管理者に送ってみる */
function appInfectionNotifyTest() {
  const r = appInfectionFromPortal_();
  const alerts = r.items.filter(x => x.level === '警報' || x.level === '注意報');
  PROPS_.setProperty('APP_INFECTION_ALERTS', JSON.stringify(alerts.reduce((a, x) => (a[x.name] = x.level, a), {})));   // 今の注意報は「知らせ済み」にして、全員には送らない
  appInfectionNotify_(r, alerts);
}