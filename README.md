哈囉圓形!
# StudyVerse

企業資料通訊期末專題，目標是多人連網的線上自習室。使用原生 HTML、CSS、JavaScript、ES Modules 和 Vite。會員使用 Supabase Auth，個人資料讀寫 PostgreSQL 的 profiles。多人互動仍為本機展示，預計日後串接 Realtime 並部署至 Vercel。

## Windows 11 快速開始

建議使用與本次測試相同的 Node.js 24。用 VS Code 開啟專案根目錄，在 PowerShell 執行以下指令。使用 npm.cmd 可避開 PowerShell 對 npm.ps1 的執行限制。

~~~powershell
npm.cmd ci
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
~~~

在 VS Code 開啟根目錄的 .env.local，向組員取得同一個 Supabase 專案的 Project URL 和 Publishable Key。已有設定就保留。

~~~dotenv
VITE_SUPABASE_URL=https://你的專案代號.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_你的公開金鑰
~~~

VITE_ 變數可被瀏覽器讀取。只使用 Publishable Key，禁止填入 service_role、Secret Key 或資料庫密碼。勿提交 .env.local，也不要在 Console 印出金鑰。設定變更後請重新啟動 Vite。

~~~powershell
npm.cmd run dev
~~~

開啟終端機顯示的 Local 網址。請透過 Vite 開啟，不再直接雙擊 index.html。按 Ctrl+C 停止。初次安裝或套件鎖定檔變更時才需要重新執行 npm.cmd ci。

## 展示流程與限制

- 建立帳號時填入可收信的 Email，依信件指示完成驗證。若未取得 Session，頁面會提示驗證。請確認 Supabase Auth 的 URL Configuration 允許目前的網站根網址（含連接埠與結尾斜線），例如 http://localhost:5173/。
- 首頁與共用導覽可進入專注計時、自習室與模擬共讀、花園家具、好友、統計、每日挑戰和個人資料。保留粉彩像素插畫、五項任務、成就徽章、本週排行版型與 XP 商店。
- 個人資料可編輯簡介、主要科目、每日及每週目標，查看等級、徽章、近期紀錄，匯出本機資料或登出。
- 勾選「記住我」時 SDK 使用 localStorage，取消時使用 sessionStorage。登出只針對目前 Session。舊展示帳密與登入標記會清除，舊進度不匯入。新進度以 studyverse-state:<UUID> 分開保存，無法跨裝置同步。共用裝置上的其他使用者仍可能透過瀏覽器工具讀取本機資料。
- README.txt 是原版使用說明，啟動方式以本頁為準。

## 程式分工

| 路徑 | 用途 |
| --- | --- |
| index.html | 頁面結構與模組入口 |
| public/assets/ | 原始 PNG 插圖；程式依 Vite `base` 產生資源網址 |
| src/styles/main.css | 共用樣式、各頁外觀與響應式設定 |
| src/main.js | 事件、導覽、計時、畫面更新與本機儲存 |
| src/lib/supabase.js | 驗證環境設定、建立共用 Client、開發期測試 |
| src/services/authService.js | 註冊、登入、登出、目前使用者、Session 與狀態監聽 |
| src/services/profileService.js | 讀寫自己的 profiles，兩種目標都使用分鐘 |
| src/services/roomService.js | 預留建立、加入、離開自習室與成員查詢 |
| src/services/chatService.js | 預留傳送、歷史查詢和即時訂閱 |
| src/services/studyService.js | 預留專注起訖、紀錄及統計 |
| src/services/rankingService.js | 預留排行和累積時間計算 |
| package.json、package-lock.json | 開發指令、依賴套件與鎖定版本 |
| .env.example、.gitignore | 公開設定範本與 Git 排除規則 |

新增按鈕時可在 HTML 設定 data-action，並在 main.js 的 actions 登記函式。表單與鍵盤操作使用 addEventListener。動態產生的按鈕也由同一個點擊事件處理。

## Supabase 共用方式

日後在 src/services/ 內實作功能時，使用以下具名匯入。各服務共用同一個實例，請勿重複呼叫 createClient。

~~~js
// 從服務模組匯入共用連線
import { supabase } from '../lib/supabase.js'
~~~

執行 dev 後開啟瀏覽器 F12 → Console，依序確認環境變數已載入、Client 初始化成功、雲端 Auth API 連線成功。前兩項只代表本機設定通過。第三項會以 GET 請求 /auth/v1/settings 並檢查回應，不需要自訂資料表。若失敗，確認網址與金鑰屬於同一個專案、網路可用且專案正常運作。測試不會登入或寫入資料。

### 會員服務

- authService.js 的 signUp(email, password, name) 和 signIn(email, password) 回傳 SDK 的 data。註冊只傳 display_name，由既有 Trigger 建立 profiles。務必檢查 session，切勿輸出憑證。
- getSession() 和 getCurrentUser() 在未登入時回傳 null。onAuthStateChange(callback) 回傳取消監聽函式。signOut() 登出目前裝置。
- profileService.js 的 getProfile() 和 updateProfile(profileData) 回傳個人資料。可更新 display_name、avatar_url、bio、subject、daily_goal_minutes、weekly_goal_minutes。畫面的每週小時數在 main.js 換算。服務發生錯誤時以 try/catch 取得繁體中文訊息。
- 測試時用兩個瀏覽器分別登入，確認改名及週目標儲存後可重新載入，並檢查不同帳號的進度互不影響。若缺少個人資料，檢查 Trigger 與 RLS，不要在前端重複新增。
- 房間、聊天、讀書紀錄與排行服務仍待串接。Google 登入和忘記密碼尚未實作。

## 正式建置與預覽

~~~powershell
npm.cmd run build
npm.cmd run preview
~~~

建置輸出至 dist/，preview 用於本機驗收。正式版不執行開發連線測試。GitHub Pages 使用 `.github/workflows/deploy.yml`，每次推送到 `main` 會建置並發佈 `dist/`。請在 GitHub 儲存庫的 **Settings → Pages → Build and deployment → Source** 選擇 **GitHub Actions**。網址使用 `https://zi530.github.io/StudyVerse/`；Vite 的 `base` 已設定為 `/StudyVerse/`，HTML、CSS 與執行時插圖會使用此子路徑。

Supabase Auth 的 URL Configuration 也需將 `https://zi530.github.io/StudyVerse/` 加入允許的重新導向網址。部署至其他平台時，請另行確認其子路徑設定與 Vite `base` 相符。

GitHub Actions 建置需要 Supabase 前端設定。在儲存庫 **Settings → Secrets and variables → Actions → Variables** 新增 `VITE_SUPABASE_URL` 與 `VITE_SUPABASE_PUBLISHABLE_KEY`（僅使用 Publishable Key；此設定會編入公開前端，不可放入 Secret Key 或 service_role）。

原始 README 留言「哈囉圓形」
