# 家庭資訊牆 · Xiaomi Pad 6

將閒置的小米平板 6（11 吋 16:10）改造成極簡霧面深色全自動資訊看板（PWA 可安裝網頁 App）。

- **線上網址**：https://agp1p7.github.io/pad6-info-wall/
- **專屬即時報價 Worker**：https://pad6-market.agp1p7.workers.dev
- **GitHub 儲存庫**：https://github.com/agp1p7/pad6-info-wall

---

## 系統架構與六大區塊

| 區塊 | 資料來源 | 更新頻率 | 說明 |
| :--- | :--- | :--- | :--- |
| **TIME** | 本機時鐘 + 農曆換算 | 每 1 秒 | 24 小時制等寬字體＋完整天干地支農曆 |
| **WEATHER** | Open-Meteo 天氣 + Air Quality | 每 15 分鐘 | 台北即時氣溫、體感、濕度、降雨機率、AQI、未來 6 小時與 3 日預報 |
| **SCHEDULE** | Google 日曆（iframe 深色反轉）+ 本機待辦 | 手動／自動 | 支援多日曆合併檢視與觸控待辦清單切換 |
| **MARKETS** | Cloudflare Worker (`pad6-market`) + Binance | 每 5 秒 | 台美股（加權、台指期盤後/日盤、0050、00631L、2454、7769、費半）與匯率總經分頁（USD/TWD、USD/JPY、DXY、NASDAQ、10Y 美債、布蘭特原油、黃金）＋ BTC/ETH/SOL |
| **TRANSIT** | 台灣 TDX 開放平台 | 每 30 秒 | 公車（基隆長興街口 → 往捷運六張犁站：`基隆路幹線`、`1`、`254`）與 YouBike 2.0（`臺大男` 宿舍周邊站點，站點清單本機快取 24 小時） |
| **BRIEFING** | Notion 每日國際政經新聞簡報 → `news.json` | 每日自動 | GitHub Actions 每天台灣時間 `08:17 / 08:47 / 09:17 / 12:17` 自動同步最新簡報，點擊可展開全文閱讀 |

---

## 專案檔案說明

- `index.html`：主資訊牆單頁應用（16:10 滿版 `position: fixed; inset: 0`、零捲動、支援 PWA 安裝與 Wake Lock 防休眠）
- `hub.html` / `hub.webmanifest`：桌搭中控 PWA 入口，整合家庭資訊牆、一隅・咖啡角與快速白板切換
- `manifest.webmanifest` / `sw.js` / `icon-*.png`：PWA 獨立全螢幕 App 設定與 Network-First Service Worker
- `cloudflare-worker/`：Cloudflare Worker (`pad6-market`，實際入口 `cloudflare-worker/market-proxy.js`)，與 `StockWidget.apk` 同源（Yahoo 奇摩股市批次 API + 台灣期交所官方 API + Yahoo Chart 備援）
- `scripts/fetch-notion-news.mjs` & `.github/workflows/sync-notion-news.yml`：每日自動從 Notion 資料庫同步 `news.json`（使用 GitHub Repository Secret `NOTION_TOKEN`）
- `scripts/fetch-market.mjs` & `.github/workflows/sync-market.yml`：靜態備援報價 `market.json` 同步排程
- `一鍵同步.bat`：電腦端修改後雙擊一鍵推送到 GitHub Pages

---

## 平板設定與電池保護（免刷機）

### 1. 安全匯入個人設定（不把密鑰寫進公開 GitHub）
首次在新裝置的 Chrome 開啟時，透過 URL `#hash` 導入（僅在本機解析寫入 `localStorage`，並立即清除網址列）：
- 支援參數：`tdx_id`、`tdx_secret`、`tdx_city`、`tdx_routes`、`tdx_stop`、`tdx_dir`、`bike_stop`、`worker`、`cal`

### 2. TP-Link Tapo 智慧插座 ＋ MacroDroid（30%～80% 自動控電）
避免長期掛牆 24 小時滿電膨脹：
- 在 Tapo App 建立「開啟充電」「關閉充電」兩個捷徑，將 Tapo 捷徑小工具與「家庭資訊牆」圖示放在平板同一頁桌面。
- **MacroDroid 規則 1（開始充電）**：觸發 `電池 <= 30%` ＋ 條件 `未充電` → 啟動主畫面 → 等待 5 秒 → UI 互動點擊開啟按鈕 → 等待 2 秒 → UI 互動點擊 `家庭資訊牆`。
- **MacroDroid 規則 2（停止充電）**：觸發 `電池 >= 80%` ＋ 條件 `充電中` → 同上步驟點擊關閉按鈕 → 切回 `家庭資訊牆`。
- 小米平板需將 MacroDroid 設為「省電策略：無限制」＋「開啟自啟動」，並關閉螢幕鎖定密碼。

---

## 如何從電腦同步更新

- **修改前端畫面**：編輯 `index.html`（順便遞增 `BUILD_ID` 與 `sw.js` 的 `CACHE_NAME`）→ 執行 `一鍵同步.bat`（或 `git push`）→ 等約 30 秒在平板點右上角 **「更新」** 即可自動重載。
- **修改即時報價 Worker**：編輯 `cloudflare-worker/market-proxy.js`（由 `cloudflare-worker/cloudflare.config.ts` 指定為正式入口）→ 在 `cloudflare-worker/` 執行 `cf deploy`。
