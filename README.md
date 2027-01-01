# 📊 FB 社群成果分析報告生成工具

自動串接 Facebook 粉專，抓取指定月份貼文數據並生成精美的社群成果分析 HTML 報告。

---

## 📋 功能特色

- ✅ **自動抓取** — 透過 Meta Graph API 串接粉專，自動取得貼文數據
- ✅ **追蹤數抓取** — 自動取得粉專追蹤人數
- ✅ **指定期間** — 預設上個月，可快選本月至今、上一季或自訂日期；日期一律以台灣時間計算
- ✅ **數據分析** — 自動計算 KPI、互動率、主題分析、素材型式分析
- ✅ **HTML 報告** — 生成符合品牌規範的精美互動式報告
- ✅ **Excel 匯出** — 同步匯出 Excel 檔案供備份或其他用途
- ✅ **PPTX 匯出** — 一鍵生成符合品牌視覺的簡報報告，方便直接匯報
- ✅ **趨勢總覽** — 本期與上一期疊在同一張圖，並自動寫出最近一個完整月份的一句話結論
- ✅ **期間比較** — 任選兩段期間，列出增減，並拆解觸及差距來自發文量還是單篇觸及
- ✅ **自動洞察** — 第一屏先寫結論；內容特徵與留言洞察由 AI 歸納，沒有 AI 時改列算得出來的比較

---

## 🚀 快速開始

### 1. 安裝依賴

```bash
cd social
npm install
```

### 2. 設定環境變數

複製範例檔案並填入你的 API 憑證：

```bash
copy .env.example .env
```

編輯 `.env` 填入以下資訊：

```env
FB_PAGE_ID=你的粉專ID
FB_PAGE_ACCESS_TOKEN=你的長期權杖
FB_API_VERSION=v21.0
BRAND_NAME=洗衣精補充站
OUTPUT_DIR=./output
EXPORT_EXCEL=true
```

### 3. 執行工具 (Web 介面)
這是最推薦的使用方式，提供完整的視覺化操作與 PPTX 匯出功能。

```bash
# 啟動 Web 伺服器
npm start
```
啟動後，請在瀏覽器開啟：`http://localhost:3000`

### 4. CLI 命令列工具
適合自動化排程或快速抓取數據。

```bash
# 互動模式（會詢問月份）
npm run cli

# 指定月份
node index.js --month 2026-03

# 只抓取數據（匯出 Excel，不生成報告）
node index.js --month 2026-03 --fetch-only
```

---

## 📁 輸出檔案

執行完成後，會在 `output/` 資料夾產生：

| 檔案 | 說明 |
|------|------|
| `{品牌名}_{起日}_to_{迄日}_社群成果分析報告.html` | 完整 HTML 分析報告 |
| `{品牌名}_{起日}_to_{迄日}_貼文數據.xlsx` | Excel 原始數據（供進階分析） |
| `{品牌名}_{起日}_to_{迄日}_簡報報告.pptx` | 品牌視覺 PPTX 簡報（匯報用） |
| `{品牌代號}_{起日}_{迄日}_analysis.json` | 產生報告時的完整分析，供「歷史報告」補產 Excel／PPTX |
| `{品牌代號}_{起日}_{迄日}_metrics.json` | 趨勢與比較頁的數據快取；期間未結束時只保留一小時 |

> 請勿刪除 `_analysis.json`，否則該期間的 Excel 與 PPTX 無法補產，只能重新產生報告。

---

## 📊 報告內容

HTML 與 PPTX 的文字和數字都來自 `src/report-content.js`，兩份檔案不會各說各話。產報時可以勾選要放哪些區塊，補產的 PPTX 會沿用同一組選擇。

| 區塊 | 內容 |
|------|------|
| 結論與關鍵數字 | 觸及比上一期多或少、差在發文量還是單篇觸及；資料不完整時不比較，並寫明原因 |
| 互動率最高的貼文 | 內文與四個數字 |
| 觸及與素材型式 | 每篇貼文的觸及、前三名佔比，以及各素材型式的平均觸及與互動率 |
| 貼文明細 | 依互動率排序；PPTX 只列前 8 名 |
| 內容特徵 | 有 AI 時列 AI 歸納；沒有時比較「有／沒有」某種寫法的互動率，任一邊少於 3 篇或差距不到兩成就不下結論 |
| 留言洞察 | 有 AI 時列分類、原文與貼文方向；沒有時只寫留言總數 |
| 活動方向範本 | 預設不勾選。依節慶套用的固定句型，沒有參考本期數據 |

「留言洞察」與「內容特徵」共用 Gemini Helium（`gemini-helium`），透過 Standard `generateContent` 與各章節的 `responseSchema` 取得結構化 JSON。快速摘要不呼叫 Gemini。自訂報告只分析勾選的章節，留言不足三則或貼文不足三篇時跳過對應的呼叫。遇到限流或暫時無法服務，最多重試兩次，不會改用其他模型。

使用免費層仍需設定 `GEMINI_API_KEY`。送出前請確認金鑰所屬專案的[費率與資料使用條款](https://aistudio.google.com/docs/models/gemini-helium#pricing)。付費專案可能產生費用。使用免費層時，Google 可能將提交的貼文與留言用於改善產品。

若缺少設定，選擇「留言洞察」或「內容特徵」時就會提示。若已設定但呼叫失敗，產報完成後會顯示提示。

若 AI 分析失敗且報告已存檔，完成頁會提供對應的重試按鈕。重試只讀取該版本的存檔，保留其他章節與原始數據，不再向 Facebook 抓取資料。若分析仍失敗或報告版本已變更，系統會保留原報告。

- 「只重試留言分析」最多送出 200 則篩選後的文字供 Gemini 分類，依模型選出的編號引用留言原文。
- 「只重試內容洞察」送出依互動率排序的貼文摘要，請 Gemini 比較前三分之一和其餘貼文。系統只採用能對應到高表現貼文的編號，再從存檔取得參考貼文。

---

## 🔑 FB API 權限需求

你的 Facebook App 需要以下權限：

| 權限 | 用途 |
|------|------|
| `pages_show_list` | 列出管理的粉專 |
| `pages_read_engagement` | 讀取貼文互動數據 |
| `read_insights` | 讀取貼文觸及等洞察數據 |

### 如何取得 Page Access Token

1. 前往 [Meta for Developers](https://developers.facebook.com/)
2. 進入你的 App → 工具 → [Graph API Explorer](https://developers.facebook.com/tools/explorer/)
3. 選擇你的 App
4. 勾選 `pages_show_list`、`pages_read_engagement`、`read_insights`
5. 點擊「產生存取權杖」
6. 選擇你的粉專
7. 複製產生的 Token

> ⚠️ **注意**：短期 Token 有效期約 1 小時。建議透過 [Access Token Debugger](https://developers.facebook.com/tools/debug/accesstoken/) 延展為長期 Token（60 天）。

### 延展為長期 Token

```
GET /oauth/access_token?
  grant_type=fb_exchange_token&
  client_id={app-id}&
  client_secret={app-secret}&
  fb_exchange_token={short-lived-token}
```

---

## 📂 專案結構

```
social/
├── index.js                  # CLI 主入口
├── server.js                 # Web API 伺服器
├── package.json              # 專案設定
├── .env                      # 環境變數（需自行建立）
├── .env.example              # 環境變數範例
├── template.pptx             # PPTX 匯出範本
├── src/
│   ├── fb-api.js             # Facebook Graph API 串接
│   ├── data-analyzer.js      # 計算 KPI 與資料缺漏
│   ├── report-content.js     # 報告的文字與數字（HTML、PPTX 共用）
│   ├── content-patterns.js   # 沒有 AI 時的內容特徵比較
│   ├── plan-template.js      # 活動方向的節慶範本
│   ├── post-images.js        # 下載簡報要放的貼文圖片
│   ├── period-utils.js       # 台灣時區的日期邊界與月份計算
│   ├── analysis-cache.js     # 分析結果快取與有效期限
│   ├── period-comparison.js  # 「比上一期」的判斷（畫面、HTML、PPTX 共用）
│   ├── weekly-breakdown.js   # 期間比較的每週數據，標示不滿 7 天的週
│   ├── report-library.js     # 歷史報告分組
│   ├── progress-stream.js    # 長時間工作的進度回報
│   ├── report-generator.js   # HTML 報告排版
│   ├── excel-export.js       # Excel 匯出模組
│   └── pptx-builder.js       # PPTX 簡報排版
├── public/
│   ├── index.html            # Web 介面
│   ├── date-ranges.js        # 日期快選與比較區間
│   ├── trend-insights.js     # 趨勢圖的一句話結論
│   └── compare-summary.js    # 增減的算法與期間比較的數據摘要
├── output/                   # 報告輸出目錄
└── README.md                 # 本文件
```

---

## 🔧 自訂設定

### 品牌配色

- **HTML 報告**：每個品牌一個主色，在 `src/report-content.js` 的 `BRAND_COLORS` 修改。
- **PPTX 簡報**：依品牌規範配色，在 `src/pptx-builder.js` 的 `BRANDS` 修改。ECOCO 用藍 `#060E9F`、橘 `#FF5000`、黃 `#FFCE00`；台塑便利家用主色 `#0057B7` 與輔助色 `#D4EAED`。

顏色與字型（Noto Sans TC）寫在簡報的佈景主題裡，下載後也能在 PowerPoint 的「設計 > 變化」整份更換。

簡報會放互動率最高與觸及前三名的貼文圖片。Facebook 的圖片網址幾天後會失效，系統會用貼文編號換新網址；仍抓不到時改放貼文內文。

### API 版本

在 `.env` 中可設定 Graph API 版本：

```env
FB_API_VERSION=v21.0
```

---

## ☁️ 雲端部署與維護 (Vercel + GitHub)

### Vercel 部署

專案以 Vercel Functions 執行 Express API。報告、Excel、簡報與分析快取儲存在 **Private Vercel Blob**，並由應用程式驗證後提供下載。Vercel 部署必須設定應用程式帳號密碼；本機開發不受影響。

在 Vercel 專案設定以下環境變數（Production 與 Preview）：

| 變數 | 用途 |
|------|------|
| `APP_USERNAME`、`APP_PASSWORD` | 網頁與 API 的登入帳密（必填） |
| `FPG_PAGE_ID`、`FPG_ACCESS_TOKEN` | 台塑便利家粉專與 Meta Page Access Token |
| `ECOCO_PAGE_ID`、`ECOCO_ACCESS_TOKEN` | ECOCO 粉專與 Meta Page Access Token |
| `FB_API_VERSION` | Meta Graph API 版本，例如 `v25.0` |
| `GEMINI_API_KEY` | 選填，啟用 AI 留言與內容分析 |
| `EXPORT_EXCEL` | 選填，設為 `false` 可關閉 Excel 匯出 |

部署完成後，Meta App 的粉專權限與 Page Access Token 必須仍有效，並具有 README「FB API 權限需求」列出的權限。此專案使用 Page Access Token 呼叫 Graph API，沒有 OAuth 登入或 callback 路由需要設定。

`/api/generate`、趨勢與比較功能會即時呼叫 Meta。Vercel 函式最長執行時間受專案方案限制；大量貼文期間可能超時，請先以較短日期區間驗證。

### 設定 Gemini 與排查缺少金鑰的提示

1. 在 [Google AI Studio](https://aistudio.google.com/app/apikey) 管理 Gemini 金鑰。只將金鑰存入伺服器的環境變數，勿貼到聊天、前端或 Git。
2. 在 Vercel 專案的 **Settings → Environment Variables** 設定 `GEMINI_API_KEY`，確認套用到 **Production**。只在 Preview、Render 或本機設定不會影響正式站。
3. 儲存後，從 **Deployments** 重新部署正式版，或讓下一次 `main` 部署套用設定。本機則在專案根目錄的 `.env` 填入金鑰後重啟服務。
4. 在正式站查看 `/api/brands` 的 `geminiConfigured`。值為 `true` 代表新部署讀到了非空金鑰，無法以此判斷金鑰是否有效或配額是否足夠。此檢查不會產生報告或呼叫 Gemini。
5. 選擇至少有三篇貼文和三則有效留言的期間，產生完整報告，確認「留言洞察」與「內容特徵」有分析結果。過去的報告不會自動更新，重新產生會取代同品牌、同期間的舊檔。

### 更新正式站與 Facebook 權杖

GitHub 的 `main` 分支更新時會觸發 Vercel 正式部署。更新粉專憑證時，請在同一專案的 Production 環境修改對應品牌的 Page ID 和 Access Token，儲存後重新部署。

---

## ❓ 常見問題

### Token 過期怎麼辦？
重新至 Graph API Explorer 產生新 Token，並更新 `.env` 檔案。

### 為什麼報告沒有顯示與上一期的增減？
兩期無法公平比較時，只列出上一期數字並註明原因：期間還沒結束、部分貼文缺觸及，或上一期資料不足。用「本月至今」則會和前面同樣天數比較。

### 圖上的空心點是什麼意思？
代表那一段還沒過完（例如本月），或在期間比較中不滿 7 天的週。天數比較少，數字偏低是正常的，不代表表現下滑。

### 抓不到觸及數據？
確認 App 已申請且獲得 `read_insights` 權限。部分分享貼文可能無法取得 insights。

### 可以分析多個月份嗎？
目前一次執行分析一個月份。可透過批次腳本多次執行不同月份。
