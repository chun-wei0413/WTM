# 批次梗圖標註

批次工具使用 GPT‑6.2 Sol 產生初稿、獨立看圖查證、修訂和驗收。整份標註通過才可匯入。使用發布選項時，工具會透過 WTM 核准新項目並同步搜尋索引。

## 從 Wikimedia Commons 收集並發布

需要 Node.js 20.6 或更新版本、已登入的 Codex CLI，以及執行中的 WTM 後端。指定 Commons 上現有的分類，工具會從官方 API 讀取檔案和授權、下載原圖並核對指紋。作者明確且授權符合條件的 JPG 和 PNG 會加入本機待辦。目前自動接受資料完整的公有領域、CC0、CC BY 與 CC BY-SA 檔案。

~~~powershell
node --env-file=.env operations/annotate-memes.mjs --commons-category "Internet memes featuring Wikipe-tan" --limit 10 --import-url http://127.0.0.1:8080 --publish
~~~

同一指令可以重跑。工具會接續尚未完成的待辦與分類掃描，並沿用下載的原圖和已完成的查證。每次最多處理 limit 張候選圖，先處理已在待辦中的檔案。掃描只讀該分類中的檔案。

WTM 先檢查圖片格式、尺寸、內容指紋和感知雜湊。已存在、近似重複或無法匯入的圖片在這一步就會跳過。同一批完全相同的圖片也只處理一次。批次結束會顯示實際呼叫 Sol 的次數。

把指令中的 --import-url 與 --publish 換成 --stage-only，可先收圖和保存待辦。--stage-only 搭配 --import-url 時，也會檢查 WTM 圖庫是否已有這些圖片。兩種方式都會使用 0 次 Sol 呼叫。

## 以本機清單提供圖片

需要 Node.js 20.6 或更新版本，以及已登入的 Codex CLI。把清單與要分析的 JPG、PNG 放在本機，例如 Git 已忽略的 .wtm-annotations 目錄。圖片路徑以清單所在目錄為基準。

~~~json
[
  {
    "image": "images/reaction.png",
    "pageUrl": "https://example.org/original-post",
    "sourceUrl": "https://example.org/reaction.png",
    "attribution": "來源作者",
    "licenseNote": "來源列出的使用條款",
    "sources": [
      {
        "url": "https://example.org/original-post",
        "sourceName": "原始貼文",
        "excerpt": "可以直接核對角色、作品或由來的原文節錄。"
      }
    ]
  }
]
~~~

每筆需有圖片路徑。收錄外部圖片時一併填寫原始頁面、作者與授權。歷史或作品等背景可以提供來源原文，Sol 會比對主張和引文，程式再檢查引文是否確實出現在節錄中。WTM 會保留一筆主要參考來源，其餘查證資料可在本機批次紀錄查閱。

## 執行與接續

~~~powershell
node operations/annotate-memes.mjs .wtm-annotations/batch.json
~~~

重跑同一份清單會接續已完成的階段。狀態檔預設保存在 .wtm-annotations 目錄，可用 --state-dir 指定分批目錄。離線執行時使用本機指紋與進度紀錄；搭配 --import-url 時才會比對 WTM 圖庫。

- **ready** 表示整份標註通過驗收。
- **review** 表示整份標註有疑點，暫緩收錄。若有新的局部圖或資料，可在該筆加上 retryImage 或 retrySources，再重跑清單。工具會針對有證據補查的疑點再查一次，重新驗收整份標註。仍未通過的項目保留待處理。
- **skipped** 表示初步判定這張圖不符合梗圖收錄範圍。

Commons 批次的待覆核項目會留在各分類的 queue.json 中，附原圖路徑、來源和查證紀錄識別碼。補到新證據時，可以把該項整理成本機清單，沿用同一個 --state-dir 續查。

## 匯入與發布

匯入需要管理員身分。本機後端可用 --env-file=.env 自動登入，也可設定有效的 WTM_TOKEN 環境變數。只加 --import-url 會匯入草稿，加 --publish 會核准這批新匯入的項目並同步索引。圖庫已有的圖片會回報 DUPLICATE。

~~~powershell
node operations/annotate-memes.mjs .wtm-annotations/batch.json --import-url http://127.0.0.1:8080 --publish
~~~
