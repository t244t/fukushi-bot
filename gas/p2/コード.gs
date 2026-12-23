/***************************************************************
 * グローバル定数・変数
 ***************************************************************/
const REPLY = "https://api.line.me/v2/bot/message/reply";
const MULTICAST = "https://api.line.me/v2/bot/message/multicast"; // 管理者通知用に追加
const ACCESS_TOKEN = PropertiesService.getScriptProperties().getProperty('LINE_TOKEN'); // トークンはスクリプトプロパティ LINE_TOKEN に置く

const SHEET_ID = '1eN03USV4Qh0DGTiPi703ZceB3iQUi7ObQGdZea9SccU';
const SHEET_URL = 'https://docs.google.com/spreadsheets/d/1eN03USV4Qh0DGTiPi703ZceB3iQUi7ObQGdZea9SccU/edit?gid=0';

// 管理者IDリスト
const ADMIN_IDS = [
  "Uc3b5a1ef7fe10c0a58c005393a322a16",  // 管理者1のLINE ID
  "Uf760e5551fafc369a0a2527dc30cf563"   // 管理者2のLINE ID
];

function isAdmin(userId) {
  return ADMIN_IDS.includes(userId);
}

// スタッフ用シート群
const STAFF_ATTENDANCE_SHEET = SpreadsheetApp.openById(SHEET_ID).getSheetByName('現在の出勤状況');
const STAFF_LOG_SHEET = SpreadsheetApp.openById(SHEET_ID).getSheetByName('ログ');
const STAFF_TEMPLATE_SHEET = SpreadsheetApp.openById(SHEET_ID).getSheetByName('テンプレート1');

// 利用者用シート群
const USER_ATTENDANCE_SHEET = SpreadsheetApp.openById(SHEET_ID).getSheetByName('現在の出勤状況利用者');
const USER_LOG_SHEET = SpreadsheetApp.openById(SHEET_ID).getSheetByName('利用者ログ');
const USER_TEMPLATE_SHEET = SpreadsheetApp.openById(SHEET_ID).getSheetByName('テンプレート2');

// ユーザー情報は全て「メンバー」シートで一元管理
const MEMBER_SHEET = SpreadsheetApp.openById(SHEET_ID).getSheetByName('メンバー');

const ROOT_FOLDER_ID = '1Z41Qht4OEge3CTWfjJunFV-PnWJ1lGZv';


function jumpToSheet(sheetName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (sheet) {
    ss.setActiveSheet(sheet);
  } else {
    SpreadsheetApp.getUi().alert(`シート「${sheetName}」が見つかりません`);
  }
}

// 専用ジャンプ関数（ボタン用）
function jumpToSheet1() { jumpToSheet("石橋 強出勤簿"); }
function jumpToSheet2() { jumpToSheet("大原 里奈出勤簿"); }


function getUserGroupsByKana() {
  const data = MEMBER_SHEET.getDataRange().getValues();
  const groups = {
    "あ行": [], "か行": [], "さ行": [], "た行": [],
    "な行": [], "は行": [], "ま行": [], "や行": [],
    "ら行": [], "わ行": []
  };

  for (let i = 1; i < data.length; i++) {
    const name = data[i][1];      // B列：名前
    const role = data[i][2];      // C列：所属
    const kana = (data[i][5] || "").toString().trim(); // F列：ふりがな

    if (role !== "利用者" || !kana) continue;

    const firstChar = kana.charAt(0);
    let group = "";

    if ("あいうえおアイウエオ".includes(firstChar)) group = "あ行";
    else if ("かきくけこがぎぐげごカキクケコガギグゲゴ".includes(firstChar)) group = "か行";
    else if ("さしすせそざじずぜぞサシスセソザジズゼゾ".includes(firstChar)) group = "さ行";
    else if ("たちつてとだぢづでどタチツテトダヂヅデド".includes(firstChar)) group = "た行";
    else if ("なにぬねのナニヌネノ".includes(firstChar)) group = "な行";
    else if ("はひふへほばびぶべぼぱぴぷぺぽハヒフヘホバビブベボパピプペポ".includes(firstChar)) group = "は行";
    else if ("まみむめもマミムメモ".includes(firstChar)) group = "ま行";
    else if ("やゆよヤユヨ".includes(firstChar)) group = "や行";
    else if ("らりるれろラリルレロ".includes(firstChar)) group = "ら行";
    else if ("わをんワヲン".includes(firstChar)) group = "わ行";
    else continue;

    groups[group].push({ label: name, text: `対応:${name}` });
  }

  return groups;
}

/***************************************************************
 * 氏名からLINEユーザーIDを取得
 ***************************************************************/
function getUserIdFromName(name) {
  const data = MEMBER_SHEET.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][1] === name) {
      return data[i][0]; // A列: LINEユーザーID
    }
  }
  return null;
}

/***************************************************************
 * doPost 関数
 * LINEからのPOSTイベントを受け取り、メッセージ内容に応じた処理を行う
 ***************************************************************/
function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents).events[0];
    const lineUserId = data.source.userId;
    const replyToken = data.replyToken;
    const postMsg = data.message.text ? data.message.text.trim() : "";
    const userType = getUserType(lineUserId);

    // =========================================================
    // ▼▼▼ 追加：連絡・相談機能（2段階クイックリプライ＆テキスト入力） ▼▼▼
    // =========================================================

    // 1. テキスト入力待ち状態の処理（「その他」を選んだ場合）
    const waitingForReasonType = PropertiesService.getUserProperties().getProperty("waitingForReason_" + lineUserId);
    if (waitingForReasonType) {
      if (postMsg === "キャンセル") {
        PropertiesService.getUserProperties().deleteProperty("waitingForReason_" + lineUserId);
        sendTextMessage(replyToken, "連絡をキャンセルしました。");
        return;
      }
      // 入力されたメッセージを理由として確定処理
      PropertiesService.getUserProperties().deleteProperty("waitingForReason_" + lineUserId);
      processNotification(lineUserId, replyToken, waitingForReasonType, postMsg);
      return;
    }

    // 2. 最初のトリガー（連絡 or 相談）
    if (postMsg === "連絡" || postMsg === "相談") {
      sendQuickReply(replyToken, [
        { label: "🚫 欠席", text: "連絡:欠席" },
        { label: "⏰ 遅延・遅刻", text: "連絡:遅延" },
        { label: "🏃 早退", text: "連絡:早退" },
        { label: "❌ キャンセル", text: "キャンセル" }
      ], "どのような連絡ですか？");
      return;
    }

    // 3. 欠席の詳細理由を聞く
    if (postMsg === "連絡:欠席") {
      sendQuickReply(replyToken, [
        { label: "🤒 体調不良", text: "確定:欠席:体調不良" },
        { label: "🏠 家庭の事情", text: "確定:欠席:家庭の事情" },
        { label: "🌀 悪天候・災害", text: "確定:欠席:悪天候・災害" },
        { label: "💬 その他（入力）", text: "理由入力:欠席" },
        { label: "❌ キャンセル", text: "キャンセル" }
      ], "欠席の理由を教えてください。");
      return;
    }

    // 4. 遅延の詳細理由を聞く
    if (postMsg === "連絡:遅延") {
      sendQuickReply(replyToken, [
        { label: "🚃 電車遅延", text: "確定:遅延:電車遅延" },
        { label: "🚌 バス遅延", text: "確定:遅延:バス遅延" },
        { label: "🏥 通院のため", text: "確定:遅延:通院のため" },
        { label: "💬 その他（入力）", text: "理由入力:遅延" },
        { label: "❌ キャンセル", text: "キャンセル" }
      ], "遅延の理由を教えてください。");
      return;
    }

    // 5. 早退の詳細理由を聞く
    if (postMsg === "連絡:早退") {
      sendQuickReply(replyToken, [
        { label: "🤒 体調不良", text: "確定:早退:体調不良" },
        { label: "🏠 家庭の事情", text: "確定:早退:家庭の事情" },
        { label: "🏥 通院のため", text: "確定:早退:通院のため" },
        { label: "💬 その他（入力）", text: "理由入力:早退" },
        { label: "❌ キャンセル", text: "キャンセル" }
      ], "早退の理由を教えてください。");
      return;
    }

    // 6. 「その他」が選ばれた場合、テキスト入力を促す
    if (postMsg.startsWith("理由入力:")) {
      const type = postMsg.split(":")[1];
      PropertiesService.getUserProperties().setProperty("waitingForReason_" + lineUserId, type);
      sendTextMessage(replyToken, `「${type}」の詳細な理由をメッセージで入力して送信してください。\n（やめる場合は「キャンセル」と送信してください）`);
      return;
    }

    // 7. 理由が確定した場合（ボタンから）
    if (postMsg.startsWith("確定:")) {
      const parts = postMsg.split(":");
      const type = parts[1]; // 欠席、遅延、早退など
      const reason = parts[2]; // 体調不良など
      processNotification(lineUserId, replyToken, type, reason);
      return;
    }
    // =========================================================
    // ▲▲▲ 追加ここまで ▲▲▲
    // =========================================================

    // ★★★ここに追加：残業確認への返答処理★★★
    if (postMsg === "残業確定:はい") {
      sendTextMessage(replyToken, "遅くまでお疲れ様です！無理をなさらないでくださいね。");
      return;
    }

    if (postMsg === "残業確定:いいえ") {
      sendQuickReply(replyToken, [
        { label: "17:00", text: "退勤修正:17:00" },
        { label: "17:30", text: "退勤修正:17:30" },
        { label: "18:00", text: "退勤修正:18:00" },
        { label: "18:30", text: "退勤修正:18:30" },
        { label: "19:00", text: "退勤修正:19:00" }
      ], "実際の退勤時間を選択してください。");
      return;
    }

    if (postMsg.startsWith("退勤修正:")) {
      const fixedTime = postMsg.split(":")[1];
      const displayName = getUserDisplayName(lineUserId);
      const ss = SpreadsheetApp.openById(SHEET_ID);
      const book = ss.getSheetByName(`${displayName}出勤簿`);
      
      if (book) {
        // 出勤簿のD列（退勤時間）を上書き
        const todayStr = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'MM/dd');
        const dates = book.getRange("A11:A41").getValues().flat().map(d =>
          (d instanceof Date) ? Utilities.formatDate(d, 'Asia/Tokyo', 'MM/dd') : String(d).trim()
        );
        const index = dates.indexOf(todayStr);
        if (index >= 0) {
          book.getRange(`D${index + 11}`).setValue(fixedTime);
          // 出勤状況シートからも削除
          removeCurrentAttendance(lineUserId, targetSheetName);
          sendTextMessage(replyToken, `${fixedTime}で退勤を記録しました。お疲れ様でした！`);
          saveDailyPDFToDrive(); // 修正版でPDF保存
        }
      }
      return;
    }
    // ★★★追加ここまで★★★

    // 以下、既存の処理
    if (postMsg === "管理者メニュー") {
      if (!isAdmin(lineUserId)) {
        sendTextMessage(replyToken, "管理者メニューは管理者専用です。");
        return;
      }
      sendQuickReply(replyToken, [
        { label: "管理:🚫欠勤・🌴有給 🛠️対応", text: "対応" },
        { label: "管理:📊集計", text: "集計" },
        { label: "管理:❌キャンセル", text: "キャンセル" }
      ], "管理者メニューから選択してください");
      return;
    }

    // 集計
    if (postMsg === "集計") {
      aggregateData();
      savePDFToDrive(true);
      sendTextMessage(replyToken, "集計とPDF保存が完了しました。Googleドライブをご確認ください。");
      return;
    }

    // 管理者: ステップ① 50音分類の選択肢
    if (isAdmin(lineUserId) && postMsg === "対応") {
      sendQuickReply(replyToken, [
        { label: "あ行", text: "対応:あ行" },
        { label: "か行", text: "対応:か行" },
        { label: "さ行", text: "対応:さ行" },
        { label: "た行", text: "対応:た行" },
        { label: "な行", text: "対応:な行" },
        { label: "は行", text: "対応:は行" },
        { label: "ま行", text: "対応:ま行" },
        { label: "や行", text: "対応:や行" },
        { label: "ら行", text: "対応:ら行" },
        { label: "わ行", text: "対応:わ行" },
        { label: "キャンセル", text: "キャンセル" }
      ], "50音から選択してください");
      return;
    }

    // 管理者: ステップ② 50音分類が選択された場合
    if (isAdmin(lineUserId) && /^対応:[あ-わ]行$/.test(postMsg)) {
      const group = postMsg.slice(3);
      const groups = getUserGroupsByKana();
      const users = groups[group] || [];
      if (users.length > 0) {
        sendQuickReply(replyToken, users, `${group} の利用者を選択してください`);
      } else {
        sendTextMessage(replyToken, `${group} に該当する利用者がいませんでした`);
      }
      return;
    }

    // 管理者: ステップ③ 利用者の名前が選択された場合
    if (isAdmin(lineUserId) && postMsg.startsWith("対応:") && !/^対応:[あ-わ]行$/.test(postMsg)) {
      const name = postMsg.split(":")[1];
      PropertiesService.getUserProperties().setProperty("対応中利用者", name);
      sendQuickReply(replyToken, [
        { label: "欠勤", text: "欠勤対応" },
        { label: "有給", text: "有給対応" },
        { label: "キャンセル", text: "対応キャンセル" }
      ], `${name} さんの対応を選択してください`);
      return;
    }

    // 管理者: ステップ④ 欠勤 or 有給 の選択肢
    if (isAdmin(lineUserId) && (postMsg === "欠勤対応" || postMsg === "有給対応")) {
      const name = PropertiesService.getUserProperties().getProperty("対応中利用者");
      const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(`${name}出勤簿`);
      const todayStr = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'MM/dd');
      const dateCol = sheet.getRange("A11:A41").getValues().flat().map(d =>
        (d instanceof Date) ? Utilities.formatDate(d, 'Asia/Tokyo', 'MM/dd') : String(d).trim()
      );
      const index = dateCol.findIndex(d => d === todayStr);
      if (index >= 0) {
        const row = index + 11;
        sheet.getRange(`K${row}`).setValue(postMsg === "欠勤対応" ? "欠" : "有");
        PropertiesService.getUserProperties().setProperty("備考記入待ち", name);
        sendTextMessage(replyToken, "備考欄のコメントを記入してください");
      } else {
        sendTextMessage(replyToken, "本日の行が見つかりませんでした");
      }
      return;
    }

    // 管理者: キャンセル処理
    if (isAdmin(lineUserId) && postMsg === "対応キャンセル") {
      PropertiesService.getUserProperties().deleteProperty("対応中利用者");
      PropertiesService.getUserProperties().deleteProperty("備考記入待ち");
      sendTextMessage(replyToken, "対応をキャンセルしました。");
      return;
    }

    // 管理者: 備考コメント記入
    if (isAdmin(lineUserId)) {
      const name = PropertiesService.getUserProperties().getProperty("備考記入待ち");
      if (name) {
        const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(`${name}出勤簿`);
        const todayStr = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'MM/dd');
        const dateCol = sheet.getRange("A11:A41").getValues().flat().map(d =>
          (d instanceof Date) ? Utilities.formatDate(d, 'Asia/Tokyo', 'MM/dd') : String(d).trim()
        );
        const index = dateCol.findIndex(d => d === todayStr);
        if (index >= 0) {
          const row = index + 11;
          sheet.getRange(`L${row}`).setValue(postMsg);
          PropertiesService.getUserProperties().deleteProperty("備考記入待ち");
          sendTextMessage(replyToken, "コメントを記録しました。");
        }
        return;
      }
    }

    // 利用者が実績記録の確認をした場合（印影押印対応）
    if (postMsg === "実績記録を確認しました" && getPropertyFlag(lineUserId, "waitingForConfirmation")) {
      setPropertyFlag(lineUserId, "waitingForConfirmation", false);
      markAttendanceRecord(lineUserId, function () {
        processCheckOut(lineUserId, replyToken, "退勤");
        saveDailyPDFToDrive();
      });
      sendTextMessage(replyToken, "実績として記録しました。お疲れ様でした！");
      return;
    }

    // 面談の時間を選択した場合
    if (postMsg === "面談") {
      sendQuickReply(replyToken, [
        { label: "⏰0.25時間", text: "0.25" },
        { label: "⏰0.5時間", text: "0.5" },
        { label: "⏰0.75時間", text: "0.75" },
        { label: "⏰1.0時間", text: "1.0" },
        { label: "❌キャンセル", text: "キャンセル" }
      ]);
      return;
    }

    // 面談時間が選択された場合
    if (["0.25", "0.5", "0.75", "1.0"].includes(postMsg)) {
      recordInterviewTime(lineUserId, parseFloat(postMsg)) 
      sendTextMessage(replyToken, "面談時間を記録しました。");
      return;
    }

    // キャンセル処理（テキスト待ち状態の解除も含む）
    if (postMsg === "キャンセル") {
      setPickupWait(lineUserId, false);
      PropertiesService.getUserProperties().deleteProperty("pendingCheckIn_" + lineUserId);
      PropertiesService.getUserProperties().deleteProperty("waitingForReason_" + lineUserId); // 追加
      setInterviewWait(lineUserId, false);
      sendTextMessage(replyToken, "操作をキャンセルしました。");
      return;
    }

    const todayStatus = checkTodayAttendance(lineUserId);
    const targetSheetName = (userType === "利用者") ? USER_ATTENDANCE_SHEET.getName() : STAFF_ATTENDANCE_SHEET.getName();
    let isCurrentlyInStatusSheet = findUserInSheet(lineUserId, targetSheetName);

    if (postMsg === "退勤") {
      if (!todayStatus.hasClockIn) {
        if (isCurrentlyInStatusSheet) {
          removeCurrentAttendance(lineUserId, targetSheetName); 
        }
        sendTextMessage(replyToken, "まだ本日は出勤していません。\n※前回出勤時の退勤忘れ等による誤作動を防ぐため、状態をリセットしました。");
        return;
      }
      if (todayStatus.hasClockOut) {
        sendTextMessage(replyToken, "本日はすでに退勤済みです。お疲れ様でした！");
        return;
      }
    }

// =========================================================
    // ▼▼▼ ここに追加！：「出勤」ボタンを押したときのクイックリプライ ▼▼▼
    // =========================================================
    if (postMsg === "出勤") {
      if (todayStatus.hasClockOut) {
        sendTextMessage(replyToken, "本日はすでに退勤済み（退勤記録あり）のため、新たに出勤打刻はできません。\n※修正が必要な場合は管理者にお知らせください。");
        return;
      }
      if (todayStatus.hasClockIn) {
        sendTextMessage(replyToken, "本日はすでに出勤記録があります。");
        return;
      }

      sendQuickReply(replyToken, [
        { label: "🏢 オフィス出勤", text: "オフィス出勤" },
        { label: "💻 テレワーク", text: "テレワーク" },
        { label: "❌ キャンセル", text: "キャンセル" }
      ], "出勤形態を選択してください。");
      return;
    }
    // =========================================================
    // ▲▲▲ 追加ここまで ▲▲▲
    // =========================================================
    
    if (postMsg === "オフィス出勤" || postMsg === "テレワーク") {
      if (todayStatus.hasClockOut) {
        sendTextMessage(replyToken, "本日はすでに退勤済み（退勤記録あり）のため、新たに出勤打刻はできません。\n※修正が必要な場合は管理者にお知らせください。");
        return;
      }
      if (todayStatus.hasClockIn) {
        sendTextMessage(replyToken, "本日はすでに出勤記録があります。");
        return;
      }
      if (isCurrentlyInStatusSheet && !todayStatus.hasClockIn) {
        removeCurrentAttendance(lineUserId, targetSheetName);
      }
    }

    // 利用者：出勤指示 → 送迎確認
    if (userType === "利用者" && (postMsg === "オフィス出勤" || postMsg === "テレワーク")) {
      PropertiesService.getUserProperties().setProperty("pendingCheckIn_" + lineUserId, postMsg);
      setPickupWait(lineUserId, true);
      sendQuickReply(replyToken, [
        { label: "送迎: 🔁 往復", text: "往復" },
        { label: "送迎: ➡️ 往", text: "往" },
        { label: "送迎: ⬅️ 復", text: "復" },
        { label: "❌無し", text: "無し" }
      ], "送迎の有無を選択してください");
      return;
    }

    // 利用者：送迎選択 → 出勤確定
    if (isPickupWait(lineUserId) && ["往復", "往", "復", "無し"].includes(postMsg)) {
      setPickupWait(lineUserId, false);
      const pending = PropertiesService.getUserProperties().getProperty("pendingCheckIn_" + lineUserId) || "オフィス出勤";
      PropertiesService.getUserProperties().deleteProperty("pendingCheckIn_" + lineUserId);
      processCheckIn(lineUserId, replyToken, pending, postMsg);
      return;
    }
    
    let attendanceSheetName = (userType === "利用者") ? USER_ATTENDANCE_SHEET.getName() : STAFF_ATTENDANCE_SHEET.getName();
    const checkedInUser = findUserInSheet(lineUserId, attendanceSheetName);
    
    // 出勤処理
    if ((postMsg === "オフィス出勤" || postMsg === "テレワーク") && !checkedInUser) {
      processCheckIn(lineUserId, replyToken, postMsg);
      return;
    }

    // 退勤・離着席・その他
    if (checkedInUser) {
      if (postMsg === "退勤") {
        if (userType === "利用者") {
          setPropertyFlag(lineUserId, "waitingForConfirmation", true);
          sendQuickReply(replyToken, [
            { label: "✅はい", text: "実績記録を確認しました" }
          ], "💁‍♀️実績として記録します。⚠️よろしいですか？");
        } else {
          processCheckOut(lineUserId, replyToken, "退勤");
          saveDailyPDFToDrive();
        }
        return;
      }

      if (postMsg === "離着席") {
        userTemporarilyLeave(replyToken, lineUserId);
        return;
      }

      recordComment(checkedInUser, postMsg);
      sendTextMessage(replyToken, "コメントが記録されました。");
      return;
    }

    // フォールバック
    sendTextMessage(replyToken, "「オフィス出勤」もしくは「テレワーク」と送信ください。\n（または「連絡」と送信すると各種連絡ができます）");
    transferAttendanceData();
  } catch (error) {
    Logger.log("Error in doPost: " + error.message);
  }
}

/***************************************************************
 * 追加：連絡通知の処理と管理者へのマルチキャスト通知
 ***************************************************************/
function processNotification(userId, replyToken, type, reason) {
  const displayName = getUserDisplayName(userId);
  const userType = getUserType(userId) || "未登録";
  const logSheet = (userType === "利用者") ? USER_LOG_SHEET : STAFF_LOG_SHEET;

  // 1. スプレッドシート（ログ）に記録
  const logText = `【連絡】${type}（理由：${reason}）`;
  logSheet.appendRow([
    userId,
    displayName,
    logText,
    Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyy-MM-dd HH:mm:ss")
  ]);

  // 2. 管理者への一斉通知（プッシュ通知）
  const adminMsg = `📢【${type}の連絡】\n\n${displayName}さん（${userType}）から連絡がありました。\n\n種類：${type}\n理由：${reason}`;
  sendAdminNotification(adminMsg);

  // 3. ユーザーへの返答
  sendTextMessage(replyToken, `管理者へ「${type}」の連絡を送信しました。\n（理由：${reason}）\n状況を記録しました。お大事になさってください。`);
}

function sendAdminNotification(messageText) {
  if (!ADMIN_IDS || ADMIN_IDS.length === 0) return;
  
  const postData = {
    to: ADMIN_IDS,
    messages: [{ type: "text", text: messageText }]
  };
  
  const options = {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "Authorization": "Bearer " + ACCESS_TOKEN
    },
    payload: JSON.stringify(postData)
  };
  
  try {
    UrlFetchApp.fetch(MULTICAST, options);
    Logger.log("管理者にプッシュ通知を送信しました。");
  } catch (error) {
    Logger.log("sendAdminNotification Error: " + error.message);
  }
}

/***************************************************************
 * 状態フラグ管理用ヘルパー関数
 ***************************************************************/
function setPickupWait(userId, flag) {
  PropertiesService.getUserProperties().setProperty("pickupWait_" + userId, flag ? "true" : "false");
}

function isPickupWait(userId) {
  return PropertiesService.getUserProperties().getProperty("pickupWait_" + userId) === "true";
}

function setInterviewWait(userId, flag) {
  PropertiesService.getUserProperties().setProperty("interviewWait_" + userId, flag ? "true" : "false");
}

function setPropertyFlag(userId, key, value) {
  PropertiesService.getUserProperties().setProperty(`${key}_${userId}`, value ? "true" : "false");
}

function getPropertyFlag(userId, key) {
  return PropertiesService.getUserProperties().getProperty(`${key}_${userId}`) === "true";
}

function getUsersByGroup(group, members) {
  const groupMap = {
    "あ行": ["あ", "い", "う", "え", "お"],
    "か行": ["か", "き", "く", "け", "こ"],
    "さ行": ["さ", "し", "す", "せ", "そ"],
    "た行": ["た", "ち", "つ", "て", "と"],
    "な行": ["な", "に", "ぬ", "ね", "の"],
    "は行": ["は", "ひ", "ふ", "へ", "ほ"],
    "ま行": ["ま", "み", "む", "め", "も"],
    "や行": ["や", "ゆ", "よ"],
    "ら行": ["ら", "り", "る", "れ", "ろ"],
    "わ行": ["わ", "を", "ん"]
  };
  const initials = groupMap[group] || [];
  return members
    .filter(row => row[2] === "利用者")
    .map(row => row[1])
    .filter(name => initials.includes(name.charAt(0)));
}

/***************************************************************
 * ユーザー情報取得系
 ***************************************************************/
function getUserType(userId) {
  const data = MEMBER_SHEET.getDataRange().getValues();
  const uid = String(userId || "").trim();
  for (let i = 1; i < data.length; i++) {
    const sheetUid = String(data[i][0] || "").trim();
    if (sheetUid === uid) {
      return String(data[i][2] || "").trim();
    }
  }
  return "";
}

function getUserDisplayName(userId) {
  const data = MEMBER_SHEET.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === userId) {
      return data[i][1];
    }
  }
  return "ゲストユーザー";
}

function getUserDisplayIMG(userId) {
  if (!userId || typeof userId !== 'string' || !userId.startsWith('U')) {
    return "https://dummyimage.com/200x200/000/fff.png&text=No+Image";
  }
  const url = 'https://api.line.me/v2/bot/profile/' + userId;
  try {
    const response = UrlFetchApp.fetch(url, { headers: { 'Authorization': 'Bearer ' + ACCESS_TOKEN } });
    const result = JSON.parse(response.getContentText());
    return result.pictureUrl;
  } catch (error) {
    return "https://dummyimage.com/200x200/000/fff.png&text=Error";
  }
}

function findUserInSheet(lineUserId, sheetName) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return undefined;
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim() === String(lineUserId).trim()) {
      return data[i][1];
    }
  }
  return undefined;
}

/***************************************************************
 * 面談時間を記録し、休憩・利用時間を再計算
 ***************************************************************/
function recordInterviewTime(userId, time) {
  const displayName = getUserDisplayName(userId);
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sheet = ss.getSheetByName(`${displayName}出勤簿`);

  if (!sheet) {
    sheet = createAttendanceSheet(displayName, "利用者", userId);
  }

  const todayStr = Utilities.formatDate(new Date(), "Asia/Tokyo", "MM/dd");
  const dateRange = sheet.getRange("A11:A41").getValues().flat();
  const formattedDates = dateRange.map(d =>
    (d instanceof Date) ? Utilities.formatDate(d, "Asia/Tokyo", "MM/dd") : String(d).trim()
  );
  const index = formattedDates.findIndex(date => date === todayStr);

  if (index >= 0) {
    const row = index + 11;
    sheet.getRange(`G${row}`).setValue(time);
    const breakTime = 1.0 - time;
    sheet.getRange(`F${row}`).setValue(breakTime);
    sheet.getRange(`E${row}`).setFormula(
      `=IF(AND(C${row}<>"", D${row}<>""), ROUND((D${row} - C${row}) * 24 - F${row} - G${row}, 2), "")`
    );
    sheet.getRange(`H${row}`).setFormula(
      `=IF(AND(ISNUMBER(E${row}), ISNUMBER(F${row}), ISNUMBER(G${row})), E${row} + F${row} + G${row}, "")`
    );
  }
}

/***************************************************************
 * シートの数式（勤務・休憩・面談・利用時間）を毎月一括設定
 ***************************************************************/
function setAttendanceSheetFormulas(userSheet) {
  for (let row = 11; row <= 41; row++) {
    userSheet.getRange(row, 5).setFormula(
      `=IF(AND(C${row}<>", D${row}<>""), ROUND((D${row} - C${row}) * 24 - F${row} - G${row}, 2), "")`
    );
    userSheet.getRange(row, 8).setFormula(
      `=IF(AND(ISNUMBER(E${row}), ISNUMBER(G${row})), E${row} + G${row}, "")`
    );
  }
  userSheet.getRange("E11:E41").setNumberFormat("0.00");
  userSheet.getRange("F11:F41").setNumberFormat("0.00");
  userSheet.getRange("G11:G41").setNumberFormat("0.00");
  userSheet.getRange("H11:H41").setNumberFormat("0.00");
}

/***************************************************************
 * チェックイン処理
 ***************************************************************/
function processCheckIn(userId, replyToken, postMsg, pickupOption) {
  const actualCheckInTime = new Date();
  const adjustedCheckInTime = adjustCheckInTime(actualCheckInTime);
  const displayName = getUserDisplayName(userId);
  const userType = getUserType(userId) || "スタッフ"; 
  
  let attendanceSheet, logSheet, templateSheet;
  if (userType === "利用者") {
    attendanceSheet = USER_ATTENDANCE_SHEET;
    logSheet = USER_LOG_SHEET;
    templateSheet = USER_TEMPLATE_SHEET;
  } else {
    attendanceSheet = STAFF_ATTENDANCE_SHEET;
    logSheet = STAFF_LOG_SHEET;
    templateSheet = STAFF_TEMPLATE_SHEET;
  }
  
  const ss = SpreadsheetApp.openById(SHEET_ID);
  
  if (!findUserInSheet(userId, MEMBER_SHEET.getName())) {
    MEMBER_SHEET.appendRow([userId, displayName, userType]);
  }
  
  let logText = postMsg;
  if (userType === "利用者" && pickupOption) {
    logText += `（送迎:${pickupOption}）`;
  }
  logSheet.appendRow([
    userId,
    displayName,
    logText,
    Utilities.formatDate(adjustedCheckInTime, "Asia/Tokyo", "yyyy-MM-dd HH:mm:ss")
  ]);
  
  flexMessage(replyToken, postMsg, userId);
  userlog(postMsg, userId, adjustedCheckInTime, attendanceSheet.getName());
  
  let attendanceBook = ss.getSheetByName(`${displayName}出勤簿`);
  if (!attendanceBook) {
    attendanceBook = createAttendanceSheet(displayName, userType, userId);
  }
  
  if (attendanceBook) {
    updateAttendanceBookCheckIn(attendanceBook, adjustedCheckInTime);
    if (userType === "利用者" && pickupOption) {
      updateShuttleMarking(attendanceBook, adjustedCheckInTime, pickupOption);
    }
  }
}

/////////////////////////////// 
// markAttendanceRecord関数（印影記録）
///////////////////////////////
function markAttendanceRecord(userId, onSuccess) {
  try {
    const displayName = getUserDisplayName(userId);
    const folderId = "1Mjx6BfT48kkQeAvhC46m9oZD88VH-NZ_";
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const sheet = ss.getSheetByName(`${displayName}出勤簿`);
    if (!sheet) throw new Error("出勤簿シートが見つかりません");
    
    const parentFolder = DriveApp.getFolderById(folderId);
    const subFolders = parentFolder.getFoldersByName(displayName);
    if (!subFolders.hasNext()) throw new Error("サブフォルダが見つかりません");
    const userFolder = subFolders.next();
    
    const files = userFolder.getFilesByName(`${displayName}印影.png`);
    if (!files.hasNext()) throw new Error("印影ファイルが見つかりません");
    const file = files.next();
    const imageUrl = `https://drive.google.com/uc?export=view&id=${file.getId()}`;
    
    const todayStr = Utilities.formatDate(new Date(), "Asia/Tokyo", "MM/dd");
    const dateRange = sheet.getRange("A11:A41").getValues().flat();
    const formattedDates = dateRange.map(d =>
      (d instanceof Date) ? Utilities.formatDate(d, "Asia/Tokyo", "MM/dd") : String(d).trim()
    );
    
    const index = formattedDates.findIndex(date => date === todayStr);
    if (index < 0) throw new Error("出勤簿の日付が見つかりません");
    
    const row = index + 11;
    sheet.getRange(`M${row}`).setFormula(`=IMAGE("${imageUrl}", 1)`);
    
    if (typeof onSuccess === "function") onSuccess();
  } catch (error) {
    Logger.log("markAttendanceRecord エラー: " + error.message);
    if (typeof onSuccess === "function") onSuccess();
  }
}

/***************************************************************
 * チェックアウト処理
 ***************************************************************/
function processCheckOut(userId, replyToken, action) {
  const checkOutTime = adjustCheckOutTime(new Date());
  sendTextMessage(replyToken, "本日もお疲れ様でした！");
  const userType = getUserType(userId);
  const logSheet = (userType === "利用者") ? USER_LOG_SHEET : STAFF_LOG_SHEET;
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const displayName = getUserDisplayName(userId);
  logSheet.appendRow([
    userId,
    displayName,
    action,
    Utilities.formatDate(checkOutTime, "Asia/Tokyo", "yyyy-MM-dd HH:mm:ss")
  ]);
  userLeave(userId, checkOutTime);
  
  let attendanceBook = ss.getSheetByName(`${displayName}出勤簿`);
  if (attendanceBook) {
    updateAttendanceBookCheckOut(attendanceBook, checkOutTime);
    if (userType === "利用者") {
      setDefaultBreakAndUtilization(attendanceBook, checkOutTime);
    }
  }
}

function setDefaultBreakAndUtilization(attendanceBook, checkOutTime) {
  const todayStr = Utilities.formatDate(checkOutTime, "Asia/Tokyo", "MM/dd");
  const dateRange = attendanceBook.getRange("A11:A41").getValues().flat();
  const formattedDates = dateRange.map(d =>
    (d instanceof Date) ? Utilities.formatDate(d, "Asia/Tokyo", "MM/dd") : String(d).trim()
  );
  const index = formattedDates.indexOf(todayStr);
  if (index >= 0) {
    const row = index + 11;
    let interviewValue = attendanceBook.getRange(`G${row}`).getValue();
    if (interviewValue === "" || interviewValue === null) {
      interviewValue = 0;
      attendanceBook.getRange(`G${row}`).setValue(0);
    }
    let breakValue = attendanceBook.getRange(`F${row}`).getValue();
    if (breakValue === "" || breakValue === null) {
      breakValue = 1.0 - interviewValue;
      attendanceBook.getRange(`F${row}`).setValue(breakValue);
    }
    attendanceBook.getRange(`E${row}`).setFormula(
      `=IF(AND(C${row}<>"", D${row}<>""), ROUND((D${row} - C${row}) * 24 - F${row} - G${row}, 2), "")`
    );
    attendanceBook.getRange(`H${row}`).setFormula(
      `=IF(AND(ISNUMBER(E${row}), ISNUMBER(F${row}), ISNUMBER(G${row})), E${row} + F${row} + G${row}, "")`
    );
  }
}

/***************************************************************
 * 出勤簿更新関数群
 ***************************************************************/
function updateAttendanceBookCheckIn(attendanceBook, checkInTime) {
  if (!(checkInTime instanceof Date) || isNaN(checkInTime.getTime())) {
    checkInTime = new Date();
  }
  const todayStr = Utilities.formatDate(checkInTime, 'Asia/Tokyo', 'MM/dd');
  const dateRange = attendanceBook.getRange("A11:A41");
  const dates = dateRange.getValues().flat().map(d =>
    (d instanceof Date) ? Utilities.formatDate(d, 'Asia/Tokyo', 'MM/dd') : String(d).trim()
  );
  const index = dates.findIndex(date => date === todayStr);
  if (index >= 0) {
    const sheetRow = index + 11;
    attendanceBook.getRange(`C${sheetRow}`).setValue(Utilities.formatDate(checkInTime, 'Asia/Tokyo', 'HH:mm'));
  }
}

function updateShuttleMarking(attendanceBook, checkInTime, pickupOption) { 
  if (!(checkInTime instanceof Date) || isNaN(checkInTime.getTime())) {
    checkInTime = new Date();
  }
  const todayStr = Utilities.formatDate(checkInTime, 'Asia/Tokyo', 'MM/dd');
  const dateRange = attendanceBook.getRange("A11:A41");
  const dates = dateRange.getValues().flat().map(d =>
    (d instanceof Date) ? Utilities.formatDate(d, 'Asia/Tokyo', 'MM/dd') : String(d).trim()
  );
  const index = dates.findIndex(date => date === todayStr);
  if (index >= 0) {
    const sheetRow = index + 11;
    if (pickupOption === "往復") {
      attendanceBook.getRange(sheetRow, 9).setValue("〇");
      attendanceBook.getRange(sheetRow, 10).setValue("〇");
    } else if (pickupOption === "往") {
      attendanceBook.getRange(sheetRow, 9).setValue("〇");
    } else if (pickupOption === "復") {
      attendanceBook.getRange(sheetRow, 10).setValue("〇");
    }
  }
}

function updateAttendanceBookCheckOut(attendanceBook, checkOutTime) {
  if (!(checkOutTime instanceof Date) || isNaN(checkOutTime.getTime())) {
    checkOutTime = new Date();
  }
  const todayStr = Utilities.formatDate(checkOutTime, 'Asia/Tokyo', 'MM/dd');
  const dateRange = attendanceBook.getRange("A11:A41");
  const dates = dateRange.getValues().flat().map(d =>
    (d instanceof Date) ? Utilities.formatDate(d, 'Asia/Tokyo', 'MM/dd') : String(d).trim()
  );
  const index = dates.findIndex(date => date === todayStr);
  if (index >= 0) {
    const sheetRow = index + 11;
    attendanceBook.getRange(`D${sheetRow}`).setValue(Utilities.formatDate(checkOutTime, 'Asia/Tokyo', 'HH:mm'));
  }
}

/***************************************************************
 * メッセージ送信系関数
 ***************************************************************/
function flexMessage(replyToken, postMsg, userId) {
  try {
    const userName = getUserDisplayName(userId);
    const userIMG = getUserDisplayIMG(userId) || "https://dummyimage.com/600x400/cccccc/000000&text=No+Image";

    if (!replyToken) return;

    const postData = {
      replyToken: replyToken,
      messages: [{
        type: "flex",
        altText: "出勤完了メッセージ",
        contents: {
          type: "bubble",
          hero: {
            type: "image",
            url: userIMG,
            size: "full",
            aspectRatio: "20:13",
            aspectMode: "cover",
            action: { type: "uri", label: "Line", uri: SHEET_URL }
          },
          body: {
            type: "box",
            layout: "vertical",
            contents: [
              { type: "text", text: `${userName}さん`, size: "xl", weight: "bold" },
              { type: "box", layout: "baseline", margin: "md", contents: [
                  { type: "text", text: "出勤完了。今日も1日頑張ろう！", flex: 0, margin: "md", size: "md", color: "#000000" }
                ]
              }
            ]
          },
          footer: {
            type: "box",
            layout: "vertical",
            flex: 0,
            spacing: "sm",
            contents: [
              { type: "button", action: { type: "message", label: "離席・着席", text: "離着席" }, height: "sm", style: "link" },
              { type: "button", action: { type: "message", label: "退勤", text: "退勤" }, height: "sm", style: "link" },
              { type: "button", action: { type: "message", label: "キャンセル", text: "キャンセル" }, height: "sm", style: "link" }
            ]
          }
        }
      }]
    };
    postMessage(postData);
  } catch (error) {
    Logger.log("Error in flexMessage: " + error.message);
  }
}

function sendMessage(replyToken, messageObject) {
  const postData = {
    replyToken: replyToken,
    messages: Array.isArray(messageObject) ? messageObject : [messageObject]
  };
  postMessage(postData);
}

function sendTextMessage(replyToken, text) {
  const msg = { type: "text", text: text };
  sendMessage(replyToken, msg);
}

function sendQuickReply(replyToken, items, messageText = "選択してください。") { 
  const quickReplyItems = items.map(item => ({
    type: "action",
    action: { type: "message", label: item.label, text: item.text }
  }));
  
  const msg = {
    type: "text",
    text: messageText,
    quickReply: { items: quickReplyItems }
  };
  sendMessage(replyToken, msg);
}

function postMessage(postData) {
  const headers = {
    "Content-Type": "application/json; charset=UTF-8",
    "Authorization": "Bearer " + ACCESS_TOKEN
  };
  const options = {
    method: "POST",
    headers: headers,
    payload: JSON.stringify(postData)
  };
  return UrlFetchApp.fetch(REPLY, options);
}

/***************************************************************
 * 出退勤・ログ処理系関数
 ***************************************************************/
function userlog(postMsg, userId, checkInTime, attendanceSheetName) {
  const displayName = getUserDisplayName(userId);
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const sheet = ss.getSheetByName(attendanceSheetName);
  if (!sheet) return;
  sheet.appendRow([
    String(userId),
    `=IFERROR(VLOOKUP("${userId}",'${MEMBER_SHEET.getName()}'!A:B, 2, FALSE), "${displayName}")`,
    getUserDisplayIMG(userId),
    Utilities.formatDate(checkInTime, 'Asia/Tokyo', 'HH:mm'),
    "出勤中",
    postMsg
  ]);
}

function userLeave(userId, checkOutTime) {
  try {
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const userType = getUserType(userId);
    const sheetName = (userType === "利用者") ? USER_ATTENDANCE_SHEET.getName() : STAFF_ATTENDANCE_SHEET.getName();
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) return;
    
    const data = sheet.getDataRange().getValues();
    let foundRow = -1;
    for (let i = 0; i < data.length; i++) {
      if (String(data[i][0]).trim() === String(userId).trim()) {
        foundRow = i + 1;
        break;
      }
    }
    if (foundRow < 0) return;
    
    const formattedTime = Utilities.formatDate(checkOutTime, 'Asia/Tokyo', 'HH:mm');
    sheet.getRange(foundRow, 5).setValue(formattedTime);
    sheet.getRange(foundRow, 6).setValue('退勤');
    sheet.deleteRow(foundRow);
  } catch (error) {
    Logger.log("Error in userLeave: " + error.message);
  }
}

function logEarlyLeave(userId, action, userName, earlyLeaveTime, logSheetName) {
  if (!(earlyLeaveTime instanceof Date) || isNaN(earlyLeaveTime.getTime())) {
    earlyLeaveTime = new Date();
  }
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const logSheet = ss.getSheetByName(logSheetName);
  if (!logSheet) return;
  logSheet.appendRow([
    userId,
    userName,
    action,
    Utilities.formatDate(earlyLeaveTime, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss')
  ]);
}

function removeCurrentAttendance(userId, statusSheetName) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const sheet = ss.getSheetByName(statusSheetName);
  if (!sheet) return;
  const data = sheet.getDataRange().getValues();
  for (let i = 0; i < data.length; i++) {
    if (String(data[i][0]).trim() === String(userId).trim()) {
      sheet.deleteRow(i + 1);
      break;
    }
  }
}

function userTemporarilyLeave(replyToken, userId) {
  if (!userId) return;
  try {
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const userType = getUserType(userId);
    const sheetName = (userType === "利用者") ? USER_ATTENDANCE_SHEET.getName() : STAFF_ATTENDANCE_SHEET.getName();
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) return;
    
    const data = sheet.getDataRange().getValues();
    let rowIndex = -1;
    for (let i = 0; i < data.length; i++) {
      if (String(data[i][0]).trim() === String(userId).trim()) {
        rowIndex = i + 1;
        break;
      }
    }
    if (rowIndex < 0) return;
    
    const statusCell = sheet.getRange(rowIndex, 5);
    const status = statusCell.getValue();
    if (status === '出勤中') {
      sendTextMessage(replyToken, "離席しました。\nいってらっしゃい！");
      statusCell.setValue('離席中');
      sheet.getRange(rowIndex, 1, 1, sheet.getLastColumn()).setBackground('#C0C0C0');
      logStatusChange(userId, "離席");
    } else if (status === '離席中') {
      sendTextMessage(replyToken, "着席しました。\nお帰りなさい！");
      statusCell.setValue('出勤中');
      sheet.getRange(rowIndex, 1, 1, sheet.getLastColumn()).setBackground(null);
      logStatusChange(userId, "着席");
    } else {
      sendTextMessage(replyToken, "状態が不明です。");
    }
  } catch (error) {
    Logger.log("Error in userTemporarilyLeave: " + error.message);
  }
}

function logStatusChange(userId, statusChange) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const logSheet = (getUserType(userId) === "利用者") ? USER_LOG_SHEET : STAFF_LOG_SHEET;
  const displayName = getUserDisplayName(userId);
  const now = new Date();
  logSheet.appendRow([
    userId,
    displayName,
    statusChange,
    Utilities.formatDate(now, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss')
  ]);
}

/***************************************************************
 * PDF作成・集計系処理
 ***************************************************************/
function saveDailyPDFToDrive() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const sheets = ss.getSheets();
  const memberData = MEMBER_SHEET.getDataRange().getValues();
  const today = new Date();
  const currentMonth = Utilities.formatDate(today, Session.getScriptTimeZone(), 'yyyyMM');
  const todayStr = Utilities.formatDate(today, Session.getScriptTimeZone(), 'yyyyMMdd');
  
  const root = DriveApp.getFolderById(ROOT_FOLDER_ID);
  const monthFolder = getOrCreateFolder(root, currentMonth);

  const staffFolder = getOrCreateFolder(monthFolder, "スタッフ");
  const userFolder = getOrCreateFolder(monthFolder, "利用者");

  sheets.forEach(sheet => {
    const sheetName = sheet.getName();
    if (!sheetName.endsWith("出勤簿")) return;

    const userName = sheetName.replace("出勤簿", "").trim();
    const userType = getUserTypeFromName(userName, memberData);
    if (!userType) return;

    const personFolder = getOrCreateFolder(userType === "スタッフ" ? staffFolder : userFolder, userName);
    const fileName = `${sheetName}_${todayStr}`;

    const existingFiles = personFolder.getFilesByName(fileName);
    while (existingFiles.hasNext()) {
      let fileToDelete = existingFiles.next();
      fileToDelete.setTrashed(true);
    }

    const pdfFile = createPDF(sheet, fileName);
    pdfFile.moveTo(personFolder);
  });
}

function aggregateData() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const sheets = ss.getSheets();
  const now = new Date();
  const yearMonth = Utilities.formatDate(now, 'Asia/Tokyo', 'yyyyMM');
  const dateStamp = Utilities.formatDate(now, 'Asia/Tokyo', 'yyyyMMdd');
  const root = DriveApp.getFolderById(ROOT_FOLDER_ID);
  const monthFolder = getOrCreateFolder(root, yearMonth);

  const staffFolder = getOrCreateFolder(monthFolder, 'スタッフ');
  const userFolder = getOrCreateFolder(monthFolder, '利用者');

  const memberData = MEMBER_SHEET.getDataRange().getValues();

  sheets.forEach(sheet => {
    const sheetName = sheet.getName();
    if (!sheetName.endsWith('出勤簿')) return;

    const userName = sheetName.replace("出勤簿", "").trim();
    const userType = getUserTypeFromName(userName, memberData);
    if (!userType) return;

    const range = sheet.getRange("A11:N41").getValues();

    let count = {
      出勤日数: 0, 欠勤: 0, 遅刻: 0, 早退: 0, 公休: 0, 有給: 0,
      訪問支援: 0, 食事提供: 0, 往路: 0, 復路: 0, 施設外就労: 0
    };

    range.forEach(row => {
      const 出 = row[2], 退 = row[3], 備考 = row[11], 往 = row[8], 復 = row[9];
      if (出 || 退) count.出勤日数++;
      if (備考 === '欠勤') count.欠勤++;
      if (備考 === '早退') count.早退++;
      if (備考 === '公休') count.公休++;
      if (備考 === '有給') count.有給++;
      if (備考 === '食事提供') count.食事提供++;
      if (備考 === '施設外就労') count.施設外就労++;
      if (row[6] === '訪問支援') count.訪問支援++;
      if (往 === '〇') count.往路++;
      if (復 === '〇') count.復路++;
    });

    if (userType === "利用者") {
      sheet.getRange("C5").setValue(count.出勤日数);
      sheet.getRange("C6").setValue(count.欠勤);
      sheet.getRange("C7").setValue("0:00");
      sheet.getRange("E5").setValue(count.訪問支援);
      sheet.getRange("E6").setValue(count.食事提供);
      sheet.getRange("E7").setValue(count.施設外就労);
      sheet.getRange("G5").setValue(count.往路);
      sheet.getRange("G6").setValue(count.復路);
      sheet.getRange("G7").setValue(count.往路 + count.復路);
    } else {
      sheet.getRange("C6").setValue(count.出勤日数);
      sheet.getRange("C7").setValue(count.欠勤);
      sheet.getRange("C8").setValue(count.遅刻);
      sheet.getRange("E6").setValue(count.早退);
      sheet.getRange("E7").setValue(count.公休);
      sheet.getRange("E8").setValue(count.有給);
    }

    try {
      const pdfFile = createPDF(sheet, `${userName}_集計_${dateStamp}`);
      const destFolder = (userType === "利用者")
        ? getOrCreateFolder(userFolder, userName)
        : getOrCreateFolder(staffFolder, userName);

      const existing = destFolder.getFilesByName(pdfFile.getName());
      if (existing.hasNext()) existing.next().setTrashed(true);
        pdfFile.moveTo(destFolder);
    } catch (err) {
      Logger.log(`❌ PDF作成エラー (${sheetName}): ${err.message}`);
    }
  });
}

function savePDFToDrive(isAggregateMode) {
  if (isAggregateMode === true) {
    return;
  }
  
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const sheets = ss.getSheets();
  const memberData = MEMBER_SHEET.getDataRange().getValues();
  const today = new Date();
  const currentMonth = Utilities.formatDate(today, Session.getScriptTimeZone(), 'yyyyMM');
  const todayStr = Utilities.formatDate(today, Session.getScriptTimeZone(), 'yyyyMMdd');
  
  const root = DriveApp.getFolderById(ROOT_FOLDER_ID);
  const monthFolder = getOrCreateFolder(root, currentMonth);

  const staffFolder = getOrCreateFolder(monthFolder, "スタッフ");
  const userFolder = getOrCreateFolder(monthFolder, "利用者");

  sheets.forEach(sheet => {
    const sheetName = sheet.getName();
    if (!sheetName.endsWith("出勤簿")) return;

    const userName = sheetName.replace("出勤簿", "").trim();
    const userType = getUserTypeFromName(userName, memberData);
    if (!userType) return;

    const personFolder = getOrCreateFolder(userType === "スタッフ" ? staffFolder : userFolder, userName);
    const fileName = `${sheetName}_${todayStr}.pdf`;

    const existingFiles = personFolder.getFilesByName(fileName);
    while (existingFiles.hasNext()) {
      let fileToDelete = existingFiles.next();
      fileToDelete.setTrashed(true);
    }

    const pdfFile = createPDF(sheet, fileName);
    pdfFile.moveTo(personFolder);
  });
}

function createPDF(sheet, name) {
  if (!sheet) throw new Error("createPDF: sheet is undefined");

  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=pdf&size=A4&portrait=true&fitw=true&sheetnames=false&printtitle=false&pagenumbers=false&gridlines=false&fzr=false&gid=${sheet.getSheetId()}`;
  const options = {
    method: "GET",
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }
  };
  const blob = UrlFetchApp.fetch(url, options).getBlob().setName(name);
  return DriveApp.createFile(blob);
}

function getOrCreateFolder(parent, name) {
  const folders = parent.getFoldersByName(name);
  return folders.hasNext() ? folders.next() : parent.createFolder(name);
}

function getUserTypeFromName(name, memberData) {
  for (let i = 1; i < memberData.length; i++) {
    if (memberData[i][1] === name) {
      return memberData[i][2];
    }
  }
  return null;
}

/***************************************************************
 * 出勤簿シート作成・転記
 ***************************************************************/
function transferAttendanceData() {
  try {
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const logData = STAFF_LOG_SHEET.getDataRange().getValues();
    const userLogs = {};
    for (let i = 1; i < logData.length; i++) {
      let [userid, name, log, timestamp] = logData[i];
      if (!name) {
        name = getUserDisplayName(userid);
        if (!name) continue;
      }
      if (!userLogs[name]) {
        userLogs[name] = [];
      }
      userLogs[name].push({ log, timestamp });
    }

    for (let name in userLogs) {
      if (!name) continue;
      let userSheet = ss.getSheetByName(`${name}出勤簿`);
      if (!userSheet) {
        let userType = (name.indexOf("利用者") !== -1) ? "利用者" : "スタッフ";
        userSheet = createAttendanceSheet(name, userType);
      }
      if (userSheet) {
        const currentDate = new Date();
        const firstDayOfMonth = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
        userSheet.getRange('A2').setValue(Utilities.formatDate(firstDayOfMonth, 'Asia/Tokyo', 'yyyy/MM/dd'));
        userSheet.getRange('C3').setValue(name);

        const daysOfWeek = ['日', '月', '火', '水', '木', '金', '土'];
        for (let i = 0; i < 31; i++) {
          const date = new Date(firstDayOfMonth);
          date.setDate(firstDayOfMonth.getDate() + i);
          const day = Utilities.formatDate(date, 'Asia/Tokyo', 'M/d');
          const weekDay = daysOfWeek[date.getDay()];
          const rowIndex = 11 + i;
          userSheet.getRange(`A${rowIndex}`).setValue(day);
          userSheet.getRange(`B${rowIndex}`).setValue(weekDay);
        }

        const dateColumn = userSheet.getRange("A11:A41").getValues().flat().map(d =>
          (d instanceof Date) ? Utilities.formatDate(d, 'Asia/Tokyo', 'MM/dd') : String(d).trim()
        );
        const logs = userLogs[name];
        for (let entry of logs) {
          const { log, timestamp } = entry;
          if (timestamp) {
            let dt = (timestamp instanceof Date) ? timestamp : new Date(timestamp);
            const dateStr = Utilities.formatDate(dt, 'Asia/Tokyo', 'MM/dd');
            const timeStr = Utilities.formatDate(dt, 'Asia/Tokyo', 'HH:mm');
            const rowIndex = dateColumn.findIndex(d => d && d === dateStr) + 11;
            if (rowIndex > 10) {
              switch (log) {
                case "オフィス出勤":
                  userSheet.getRange(rowIndex, 3).setValue(timeStr);
                  break;
                case "退勤":
                  userSheet.getRange(rowIndex, 4).setValue(timeStr);
                  break;
                case "テレワーク":
                case "公休":
                case "早退":
                case "有給":
                case "欠勤":
                  userSheet.getRange(rowIndex, 9).setValue(log);
                  break;
              }
            }
          }
        }

        for (let row = 11; row <= 41; row++) {
          userSheet.getRange(row, 5).setFormula(
           `=IF(AND(C${row}<>"",D${row}<>""), ROUND((D${row}-C${row})*24 - F${row} - G${row}, 2), "")`
          );
          userSheet.getRange(row, 8).setFormula(
            `=IF(AND(ISNUMBER(E${row}), ISNUMBER(G${row})), E${row} + G${row}, "")`
          );
        }

        userSheet.getRange("E11:E41").setNumberFormat("0.00");
        userSheet.getRange("F11:F41").setNumberFormat("0.00");
        userSheet.getRange("G11:G41").setNumberFormat("0.00");
        userSheet.getRange("H11:H41").setNumberFormat("0.00");
      }
    }
  } catch (error) {
    Logger.log("Error in transferAttendanceData: " + error.message);
  }
}

function createAttendanceSheet(name, userType, userId) {
  try {
    if (!name) throw new Error("Name is undefined or null");
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const templateSheetName = (userType === "利用者") ? USER_TEMPLATE_SHEET.getName() : STAFF_TEMPLATE_SHEET.getName();
    const templateSheet = ss.getSheetByName(templateSheetName);
    if (!templateSheet) throw new Error(templateSheetName + "シートが見つかりません");
    
    let newSheetName = `${name}出勤簿`;
    let sheet = ss.getSheetByName(newSheetName);
    let count = 1;
    while (sheet !== null) {
      newSheetName = `${name}出勤簿_${count}`;
      sheet = ss.getSheetByName(newSheetName);
      count++;
    }
    const newSheet = templateSheet.copyTo(ss);
    newSheet.setName(newSheetName);
    newSheet.getRange('C3').setValue(`${name} 出勤簿`);
    
    if (userType === "利用者" && userId) {
      const facilityInfo = getUserFacilityInfo(userId);
      if (facilityInfo) {
        newSheet.getRange('L2').setValue(facilityInfo.facilityName);
        newSheet.getRange('K4').setValue(facilityInfo.admissionDate);
      }
    }
    
    return newSheet;
  } catch (error) {
    Logger.log("Error in createAttendanceSheet: " + error.message);
    return null;
  }
}

function getUserFacilityInfo(userId) {
  const data = MEMBER_SHEET.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === userId) {
      if (data[i][2] === "利用者") {
        const facilityName = data[i][3] || "";
        const admissionDate = data[i][4] || "";
        return { facilityName, admissionDate };
      }
    }
  }
  return null;
}

function cancelLog(userId) {
  try {
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const sheet = ss.getSheetByName(STAFF_ATTENDANCE_SHEET.getName());
    const data = sheet.getDataRange().getValues();
    for (let i = 0; i < data.length; i++) {
      if (String(data[i][0]).trim() === String(userId).trim()) {
        sheet.deleteRow(i + 1);
        break;
      }
    }
  } catch (error) {
    Logger.log("Error in cancelLog: " + error.message);
  }
}

/***************************************************************
 * 時刻調整・休日判定
 ***************************************************************/
function roundCheckInTime(date) {
  const msInterval = 15 * 60 * 1000;
  return new Date(Math.ceil(date.getTime() / msInterval) * msInterval);
}

function roundCheckOutTime(date) {
  const msInterval = 15 * 60 * 1000;
  return new Date(Math.floor(date.getTime() / msInterval) * msInterval);
}

function adjustCheckInTime(date) {
  if (!(date instanceof Date) || isNaN(date.getTime())) {
    date = new Date();
  }
  return roundCheckInTime(date);
}

function adjustCheckOutTime(date) {
  if (!(date instanceof Date) || isNaN(date.getTime())) {
    date = new Date();
  }
  return roundCheckOutTime(date);
}

function isHoliday(date) {
  const day = date.getDay();
  return (day === 0 || day === 6);
}

function checkTodayAttendance(userId) {
  const displayName = getUserDisplayName(userId);
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const book = ss.getSheetByName(`${displayName}出勤簿`);

  let hasClockIn = false;
  let hasClockOut = false;

  if (book) {
    const todayStr = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'MM/dd');
    const dates = book.getRange("A11:A41").getValues().flat().map(d =>
      (d instanceof Date) ? Utilities.formatDate(d, 'Asia/Tokyo', 'MM/dd') : String(d).trim()
    );

    const index = dates.indexOf(todayStr);
    if (index >= 0) {
      const row = index + 11;
      const cVal = book.getRange(`C${row}`).getValue(); 
      const dVal = book.getRange(`D${row}`).getValue(); 

      if (cVal !== "" && cVal !== null) hasClockIn = true;
      if (dVal !== "" && dVal !== null) hasClockOut = true;
    }
  }
  return { hasClockIn: hasClockIn, hasClockOut: hasClockOut };
}

/***************************************************************
 * ▼▼▼ Webアプリ用追加コード ▼▼▼
 ***************************************************************/

function doGet(e) {
  return HtmlService.createHtmlOutputFromFile('index')
      .setTitle('勤怠打刻システム')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
// 画面のプルダウン用にメンバー情報を取得
function getWebUsers() {
  const data = MEMBER_SHEET.getDataRange().getValues();
  let users = [];
  for (let i = 1; i < data.length; i++) {
    const id = String(data[i][0] || "").trim();    // A列
    const name = String(data[i][1] || "").trim();  // B列
    
    // 名前が入っていればリストに表示する
    if (name) {
      // LINE IDがない人はA列の番号を。それも空なら仮のIDを割り振り
      const effectiveId = id || "web_user_" + i; 
      users.push({ id: effectiveId, name: name });
    }
  }
  return users;
}

// 変更箇所：パスワードが合っていれば、所属（スタッフ or 利用者）も一緒に返すようにしました
function verifyPin(userId, inputPin) {
  const data = MEMBER_SHEET.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim() === userId) {
      const savedPin = String(data[i][6]).trim(); // G列
      if (savedPin === String(inputPin).trim()) {
        const userType = String(data[i][2]).trim(); // C列（所属）
        return { isValid: true, userType: userType };
      } else {
        return { isValid: false };
      }
    }
  }
  return { isValid: false };
}

// 変更箇所：pickupOption（送迎オプション）を受け取るようにしました
// Web画面のボタンが押されたときの処理（面談対応版）
function processWebAction(userId, actionType, pickupOption) {
  const todayStatus = checkTodayAttendance(userId);
  const userType = getUserType(userId);
  const targetSheetName = (userType === "利用者") ? USER_ATTENDANCE_SHEET.getName() : STAFF_ATTENDANCE_SHEET.getName();
  const isCurrentlyInStatusSheet = findUserInSheet(userId, targetSheetName);

  const replyToken = "WEB_APP";

  // --- 追加：面談の処理 ---
  if (actionType.startsWith("面談:")) {
    const time = parseFloat(actionType.split(":")[1]);
    recordInterviewTime(userId, time);
    return `面談 ${time}時間を記録しました。`;
  }

  if (actionType === "退勤") {
    if (!todayStatus.hasClockIn) {
      if (isCurrentlyInStatusSheet) removeCurrentAttendance(userId, targetSheetName);
      return "まだ出勤していません。";
    }
    if (todayStatus.hasClockOut) return "すでに退勤済みです。";
    
    if (userType === "利用者") {
      markAttendanceRecord(userId, function () {
        processCheckOut(userId, replyToken, "退勤");
        saveDailyPDFToDrive();
      });
    } else {
      processCheckOut(userId, replyToken, "退勤");
      saveDailyPDFToDrive();
    }
    return "退勤しました。お疲れ様でした！";
  }

  if (actionType === "オフィス出勤" || actionType === "テレワーク") {
    if (todayStatus.hasClockOut) return "本日は退勤済みのため打刻できません。";
    if (todayStatus.hasClockIn) return "すでに出勤記録があります。";
    if (isCurrentlyInStatusSheet && !todayStatus.hasClockIn) removeCurrentAttendance(userId, targetSheetName);

    if (userType === "利用者") {
      const pickup = pickupOption || "無し"; 
      processCheckIn(userId, replyToken, actionType, pickup);
    } else {
      processCheckIn(userId, replyToken, actionType);
    }
    return actionType + " で出勤しました。";
  }

  if (actionType === "離着席") {
    if (!isCurrentlyInStatusSheet) return "出勤中ではありません。";
    toggleLeaveStatusWeb(userId, targetSheetName);
    return "離着席の状態を変更しました。";
  }

  return "不明な操作です。";
}

function toggleLeaveStatusWeb(userId, sheetName) {
  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(sheetName);
  const data = sheet.getDataRange().getValues();
  for (let i = 0; i < data.length; i++) {
    if (String(data[i][0]).trim() === String(userId).trim()) {
      const statusCell = sheet.getRange(i + 1, 5);
      const status = statusCell.getValue();
      if (status === '出勤中') {
        statusCell.setValue('離席中');
        sheet.getRange(i + 1, 1, 1, sheet.getLastColumn()).setBackground('#C0C0C0');
        logStatusChange(userId, "離席");
      } else if (status === '離席中') {
        statusCell.setValue('出勤中');
        sheet.getRange(i + 1, 1, 1, sheet.getLastColumn()).setBackground(null);
        logStatusChange(userId, "着席");
      }
      break;
    }
  }
}

const originalSendMessage = sendMessage;
sendMessage = function(replyToken, messageObject) {
  if (replyToken === "WEB_APP") return; 
  originalSendMessage(replyToken, messageObject);
};

// ▼▼▼ ここから追記 ▼▼▼
// Web画面からの連絡・相談を受け取り、管理者へ通知する関数
function processWebNotification(userId, type, reason) {
  // 既存の連絡処理関数を流用（replyTokenに "WEB_APP" を渡すことで本人へのLINE返信のみスキップ）
  processNotification(userId, "WEB_APP", type, reason);
  return type + "の連絡を管理者に送信しました。";
}
// ▲▲▲ ここまで追記 ▲▲▲

/***************************************************************
 * ▼▼▼ 自動通知・リマインド用関数群（トリガーで実行） ▼▼▼
 ***************************************************************/

// 毎日10:05頃に実行するようトリガー設定
// 毎日10:00頃に実行するようトリガー設定
function checkMorningAttendance() {
  const staffStatus = STAFF_ATTENDANCE_SHEET.getDataRange().getValues();
  const members = MEMBER_SHEET.getDataRange().getValues();
  
  // 現在出勤中のIDリストを作成
  let attendingIds = staffStatus.map(row => String(row[0]).trim());
  
  let absentStaffNames = [];
  
  for (let i = 1; i < members.length; i++) {
    const userId = String(members[i][0]).trim();
    const name = members[i][1];
    const role = members[i][2];

    // スタッフ（管理者含む）かつ、まだ出勤打刻がない人
    if (role === "スタッフ" && !attendingIds.includes(userId)) {
      absentStaffNames.push(name);
      
      // --- 本人へクイックリプライ付きリマインドを送信 ---
      sendIndividualRemind(userId, name);
    }
  }
  
  // 管理者への一斉通知（従来通り）
  if (absentStaffNames.length > 0) {
    sendAdminNotification(`📢【未出勤アラート】\n10時現在、以下のスタッフの出勤が確認できていません。\n\n・${absentStaffNames.join('\n・')}`);
  }
}

/**
 * 個別の未出勤者へクイックリプライを送信
 */
function sendIndividualRemind(userId, userName) {
  // LINE IDが正しくない（web_user等）場合はスキップ
  if (!userId.startsWith("U")) return;

  const pushData = {
    to: userId,
    messages: [{
      type: "text",
      text: `おはようございます、${userName}さん。\n10:00を過ぎましたが、本日の打刻はお忘れではありませんか？`,
      quickReply: {
        items: [
          { type: "action", action: { type: "message", label: "🏢 オフィス出勤", text: "オフィス出勤" }},
          { type: "action", action: { type: "message", label: "💻 テレワーク", text: "テレワーク" }},
          { type: "action", action: { type: "message", label: "🌴 公休・有給", text: "連絡" }},
          { type: "action", action: { type: "message", label: "⏰ 遅刻・その他", text: "連絡" }}
        ]
      }
    }]
  };
  
  try {
    sendPushMessage(pushData);
  } catch (e) {
    Logger.log(`${userName}へのリマインド送信エラー: ${e.message}`);
  }
}

// 毎日19:00頃に実行するようトリガー設定
function checkOvertimeReminder() {
  const data = STAFF_ATTENDANCE_SHEET.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    const userId = String(data[i][0]).trim();
    const userName = data[i][1];
    
    const pushData = {
      to: userId,
      messages: [{
        type: "text",
        text: `お疲れ様です、${userName}さん。\n19時を過ぎましたが、本日は残業でしょうか？`,
        quickReply: {
          items: [
            { type: "action", action: { type: "message", label: "残業中です", text: "残業確定:はい" }},
            { type: "action", action: { type: "message", label: "すでに退勤しました", text: "残業確定:いいえ" }},
            { type: "action", action: { type: "message", label: "キャンセル", text: "キャンセル" }}
          ]
        }
      }]
    };
    sendPushMessage(pushData);
  }
}

function sendPushMessage(postData) {
  const options = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + ACCESS_TOKEN
    },
    payload: JSON.stringify(postData)
  };
  UrlFetchApp.fetch("https://api.line.me/v2/bot/message/push", options);
}