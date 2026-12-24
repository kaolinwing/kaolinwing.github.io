// 互動判斷(純函式,不碰 DOM 與 three.js,可用 node --test 測)

export const TAP_SLOP = 6;      // 移動超過這麼多像素就算拖曳
export const IDLE_STOP_MS = 10000;

// 一次手勢放開時,算不算「點一下」(會觸發傳送)
// g: { button, cancelled, maxPointers, moved }
export function isTap(g) {
  return g.button === 0 && !g.cancelled && g.maxPointers === 1 && g.moved < TAP_SLOP;
}

// 滾輪要拿來縮放,還是交給頁面捲動
export function wheelMode({ ctrlKey, deltaX = 0, deltaY, scrollY, r, rMin, rMax }) {
  if (ctrlKey) return "zoom";                         // 觸控板雙指縮放
  if (Math.abs(deltaX) > Math.abs(deltaY)) return "pan"; // 觸控板雙指左右滑:平移
  if (scrollY > 0) return "page";                     // 頁面已往下捲:先讓它捲回來
  if (deltaY > 0 && r >= rMax * 0.999) return "page"; // 已拉到最遠還往外:往下捲到作品清單
  return "zoom";                                      // 其餘(含已最近還往內)都吃掉,不捲頁
}

// 觸控:沒放大時讓直向滑動捲頁面;放大後單指拖曳只轉視角
export function touchAction(r, homeR) {
  return r < homeR * 0.85 ? "none" : "pan-y";
}

// 觸控沒放大時,單指只轉水平方向(直向留給頁面捲動)
export function dragAxes(pointerType, zoomed) {
  return pointerType === "touch" && !zoomed ? { theta: true, phi: false } : { theta: true, phi: true };
}

// 鍵盤:只認沒按修飾鍵的 + − 0;方向鍵不攔(留給頁面捲動)
export function keyAction(e) {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (e.targetIsInput) return null;
  if (e.key === "+" || e.key === "=") return "in";
  if (e.key === "-" || e.key === "_") return "out";
  if (e.key === "0") return "home";
  return null;
}

// 該不該停止重畫
export function shouldStop({ now, lastInput, warping, visible, settling }) {
  if (!visible) return true;
  if (warping || settling) return false;
  return now - lastInput > IDLE_STOP_MS;
}

// 視窗大小改變:使用者沒動過視角才回全景,動過就保留(只把距離夾回範圍內)
export function viewAfterResize(goal, home, userMoved, rMin, rMax) {
  if (!userMoved) return { ...home };
  return { ...goal, r: Math.min(rMax, Math.max(rMin, goal.r)) };
}

// 立牌:名稱牌在螢幕上的高度(px)夠大,才顯示「支援」「隱私」小牌;
// 顯示與隱藏用不同門檻,縮放停在臨界值附近時才不會一直閃。
// 隱藏門檻要比手機直式全景的 28(scene.js 的 signGoal)大:放大過再回到全景才會收起來,不蓋住法術陣
export const SIGN_SHOW_PX = 30;
export const SIGN_HIDE_PX = 29;
// zoomedIn:使用者放大檢視時一律顯示(遠處的島立牌被放大成固定大小,單看像素可能永遠到不了門檻)
export function signDetail(namePx, shown, zoomedIn = false) {
  return zoomedIn || namePx >= (shown ? SIGN_HIDE_PX : SIGN_SHOW_PX);
}

// 點到東西時要做什麼。hit: { kind: "portal"|"name"|"support"|"privacy", app } 或 null;dialogApp: 對話框開著的 App 或 null
export function tapAction(hit, dialogApp) {
  if (!hit) return dialogApp ? { type: "close" } : { type: "none" };
  if (hit.kind === "portal") return { type: "warp", app: hit.app, page: "about" };   // 法術陣到介紹頁(URLS 的 about;介紹頁還沒上線的 App 暫填支援頁)
  if (hit.kind === "name") return dialogApp === hit.app ? { type: "close" } : { type: "open", app: hit.app };
  if (hit.kind === "support" || hit.kind === "privacy") return { type: "warp", app: hit.app, page: hit.kind };
  return { type: "none" };
}

// 傳送特效時間軸:點法術陣(或支援、隱私牌)後播 1.6 秒,播完才換頁。
// 回傳各效果強度:spin 轉速倍數、scale 法術陣放大、beam 光柱亮度 0→1、lift 光柱拉高倍數、
// ring 地面光環擴散進度(0→1 重複)、flash 畫面變白 0→1、go 是否換頁
export const WARP_MS = 1600;
export function warpFx(ms) {
  const w = Math.min(1, Math.max(0, ms / WARP_MS)), ease = w * w;
  return {
    spin: 1 + 14 * ease,
    scale: 1 + 0.45 * Math.min(1, w / 0.5),
    beam: Math.min(1, w / 0.4),
    lift: 1 + 3 * ease,
    ring: w < 0.85 ? (w * 2.2) % 1 : 0,
    flash: w < 0.55 ? 0 : w >= 1 ? 1 : (w - 0.55) / 0.45,   // 結尾給整數 1,浮點誤差不會留一點透明
    go: w >= 1,
  };
}

// 對話框蓋到選中的島時,畫面往上推多少 px(用鏡頭的 view offset 推,不動使用者的視角)。
// islandY:島在「沒推時」的螢幕 y;dialogTop:對話框頂端 y(沒開為 null);都以舞台左上為原點
export const DIALOG_GAP = 40;
export function dialogShift({ islandY, dialogTop, stageH }) {
  if (dialogTop == null) return 0;
  return Math.max(0, Math.min(islandY + DIALOG_GAP - dialogTop, stageH * 0.4));
}

// 觸控事件要不要 preventDefault:兩指以上一律攔(iOS Safari 不完全照 touch-action,不攔會整頁放大);
// 單指只有在放大後才攔(沒放大時讓直向滑動捲頁)
export function blockTouch(touches, zoomed) {
  return touches >= 2 || (touches === 1 && zoomed);
}

// 平移:手指(或觸控板)往右移 dxPx 像素,畫面跟著往右 —— 鏡頭目標往鏡頭的左邊移。
// theta 是鏡頭方位角(鏡頭在 target + r·(sinθ, ·, cosθ)),鏡頭的右邊是 (cosθ, 0, -sinθ);
// unitsPerPx 是一個螢幕像素在目標處等於多少世界單位。離原點(home)超過 PAN_MAX 就停在邊上。
export const PAN_MAX = 16;   // 附島在 x ≈ ±14,夠把任一座附島移到畫面中間
export function panTarget(target, home, dxPx, theta, unitsPerPx) {
  const m = dxPx * unitsPerPx;
  let x = target.x - m * Math.cos(theta), z = target.z + m * Math.sin(theta);
  const ox = x - home.x, oz = z - home.z, d = Math.hypot(ox, oz);
  if (d > PAN_MAX) { x = home.x + ox / d * PAN_MAX; z = home.z + oz / d * PAN_MAX; }
  return { x, z };
}

// 色階上色的色階圖:橫向是「面與太陽的夾角」dotNL(-1 → 1),值是拿到多少直射光(0–255)。
// 背光面、幾乎平行光線的面一律 0,跟「在陰影裡」一樣亮:這些面會被自己的陰影零碎蓋到,只要還拿得到直射光,就會出現明暗交錯的條紋
export function toonRamp(n = 16) {
  return Uint8Array.from({ length: n }, (_, i) => { const top = (i + 1) / n * 2 - 1; return top <= 0.125 ? 0 : top <= 0.5 ? 165 : 255; });
}

// 瀑布貼圖捲動:畫在 v 的是貼圖 v × repeat + offset,所以 offset 要變大,花紋才往下(v=0 那端)走
export const flowDown = (offset, dt, speed = 0.9) => (offset + dt * speed) % 1;

// 一格走多少秒(最多 0.05)。飄動的時間用它累加,不看時鐘:第一格從 0 開始,跟海報同一個位置;
// 閒置停下或切走分頁再回來,從停住的地方接著飄,不會跳
export const frameStep = (now, last) => Math.min(0.05, Math.max(0, (now - last) / 1000));

// 著色程式在背景編譯,最多等這麼久(ms)。瀏覽器一直沒回報編好就不等了,照舊直接畫:會卡一下,但不會一直停在首屏圖
export const COMPILE_WAIT_MS = 4000;
export function compiledOrTimeout(compiling, ms = COMPILE_WAIT_MS) {
  let timer;
  return Promise.race([compiling.then(() => true), new Promise((r) => { timer = setTimeout(r, ms, false); })]).finally(() => clearTimeout(timer));
}
