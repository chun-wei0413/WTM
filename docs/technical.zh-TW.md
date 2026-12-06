# wtm

個人的梗圖圖庫:加入梗圖,由視覺模型自動標上標籤,之後只要用自己的話描述情境,
就能找到想用的那一張。

> *「聽不懂對方剛剛在說什麼」* → 那張一臉困惑的梗圖就出現了,即使你根本不知道它叫什麼名字。

## 為什麼做這個

跟別人聊天時,有時候想用梗圖回應,但你只記得它適用的**情境**,不記得梗圖的名稱,所以找不到當下想用的那一張。
而手機裡存了一大堆梗圖,既不好找,又佔空間。wtm 把圖片集中放在一個地方,並標上它的意思與使用時機,
讓你只憑記得的情境就能找到。

[English](README.md) · **繁體中文**

**目前狀態:** 後端與網頁介面(繁體中文)都已完成並有測試涵蓋。

> 設計取捨的完整說明(英文)在 **[docs/DECISIONS.md](docs/DECISIONS.md)**。

---

## 它做什麼

**圖庫**:圖片從檔案、資料夾或貼上的網址進來,經過去重、
由視覺模型描述,再用語意與關鍵字搜尋。在它之上,使用者可以找梗圖、收藏、在自己的瀏覽器裡替收藏的梗圖加文字,
以及回報描述不貼切的梗圖。

## 運作方式

```mermaid
flowchart LR
    A[管理員<br/>檔案、網址] -->|收集、去重| L[(meme_template<br/>PostgreSQL)]
    L -->|標記佇列,SKIP LOCKED| V[視覺模型<br/>描述圖片]
    V -->|意思、標籤、文字| L
    L -->|依狀態同步索引| S[搜尋索引<br/>pgvector + BM25]
    U[使用者] -->|搜尋| S
    U -->|回報| R[(report_review<br/>佇列)]
    R --> V2[視覺模型<br/>重新看一遍]
    V2 -->|提案| AD[管理員<br/>或明確的規則]
    AD -->|採用| L
```

程式碼分成四個 bounded context(用事件風暴找出來的),每一個都採用 Clean Architecture:

```mermaid
flowchart TB
    subgraph context["Curation、Discovery、Feedback、Account 各自都是"]
        direction LR
        adapter["adapter<br/>控制器、背景工作、JDBC、模型、儲存"]
        usecase["usecase<br/>port.in(用例)· service · port.out"]
        entity["entity<br/>聚合、值物件、政策"]
        adapter --> usecase --> entity
    end
    shared["shared<br/>TemplateId、共用例外、物件儲存 port"]
    context -.-> shared
```

[![Context Map](images/context-map.drawio.png)](images/context-map.drawio.png)

在 context 內部,依賴方向只能由外向內,並且有 ArchUnit 測試,一旦違反就無法通過建置。
一個 context 只能經由另一個 context 的用例與 `shared` 使用它,同一個測試也會檢查這件事。
用到的詞彙在 [GLOSSARY.md](GLOSSARY.md)(英文)。

### 批次梗圖標註與建索引

每筆查詢透過語意與關鍵字兩路檢索同一批已核准的梗圖資料。建索引流程從取得原圖與來源資料開始，經過批次標註與核准，再把可搜尋的梗圖資料寫入索引。[WTM 梗圖搜尋與建索引流程](images/search-architecture.drawio.png)

- **語意檢索**使用 Ollama 的 BGE-M3，將查詢與梗圖標註轉成向量，再依餘弦距離找相近的梗圖。
- **關鍵字檢索**使用 BM25。
- **融合排序**使用 Convex Fusion。先將每一路的候選分數各自正規化到 0–1，再加權相加。預設權重為語意 70%、關鍵字 30%。

流程圖先交代使用者找圖的情境，再呈現搜尋如何讀取索引，以及建索引如何把核准的標註寫入同一份索引。[arc42 執行視圖](https://docs.arc42.org/section-6/) · [Google Search 的三個階段](https://developers.google.com/search/docs/fundamentals/how-search-works#introducing-the-three-stages-of-google-search)

批次標註採用 Woodpecker 的做法，先將描述拆成問題，再依圖片觀察修訂。查證採用 Chain-of-Verification 的 Two-Step 變體，分開規劃與回答，避免查證模型看到初稿。兩篇研究分別在視覺幻覺與文字任務上驗證方法，WTM 的梗圖標註準確率尚待實際量測。[Woodpecker](https://doi.org/10.1007/s11432-024-4251-x) · [Chain-of-Verification（Findings of ACL 2024）](https://aclanthology.org/2024.findings-acl.212/)

CoVe 的 2-Step 變體將規劃及作答拆成兩次獨立呼叫。規劃時讀初稿，作答時只提供查證問題。Lai 與 Huang 在 2026 年的多模態研究中測試了相近的設計。在非典型影像搭配錯誤文字的子集上，GPT‑5.1 使用兩次呼叫，讓第一輪看圖時看不到錯誤文字，正確率從 63.7% 提升到 84.2%。這項結果支持將初步看圖與後續比對分開，WTM 使用 Sol 標註梗圖的成效仍待量測。[CoVe 論文第 3 節](https://aclanthology.org/2024.findings-acl.212.pdf#page=2) · [Lai 與 Huang，Findings of EMNLP 2026](https://aclanthology.org/2026.findings-emnlp.479/)

首次查證通常使用四次 Sol 呼叫，分別負責初稿與規劃、獨立作答、修訂、整份驗收。整份標註驗收通過後，批次工具可核准新項目並同步搜尋索引。

如果第一次沒看清楚圖上的字，找到較清晰的原圖或可辨讀的局部，就回到 **Plan Verifications**，只針對那句文字再查一次。若更新的文字改變了笑點或用法，改好後重新檢查整份標註。找不到可用資料，或再查一次仍無法確認時，保留原圖和未通過原因，暫緩收錄並交人工處理。批次中重複的問題可以集中處理。

**目前批次工具的流程**

1. **Generate Baseline Response。** GPT‑6.2 Sol 讀原圖，整理畫面、原文、笑點與用法。
2. **Plan Verifications。** Sol 在同一次呼叫中列出待查類別。程式提供固定的中性問句，至少檢查圖中文字、主體、動作表情與畫面對照。
3. **Execute Verifications。** 另開一次 Sol 呼叫，只傳原圖、查證問題與來源節錄，由 Sol 回報能確認的觀察及其依據。
4. **Generate Final Verified Response。** Sol 依查證回答修訂初稿，再由另一次 Sol 呼叫依原圖與來源驗收整份標註。角色、作品或流傳背景必須有直接支持主張的引文，程式會核對引文是否逐字出現在節錄中。

[批次工具用法](annotation-batch.md)

## 技術

| | |
|---|---|
| 語言與框架 | Java 21、Spring Boot 3.5 |
| 網頁前端 | React 19、TypeScript、Vite、React Router(不使用 UI 套件) |
| 資料庫 | PostgreSQL 16,搭配 `pgvector`(語意搜尋),以 Flyway 管理遷移。關鍵字搜尋是 Apache Lucene 的 BM25,索引放在應用程式記憶體裡 |
| 物件儲存 | 任何相容 S3 的服務,透過 AWS SDK v2(Docker Compose 使用 RustFS) |
| 模型 | [Ollama](https://ollama.com):`bge-m3` 做 embedding、`qwen2.5vl:7b` 看圖;預設使用可重現的模擬模型 |
| 安全 | Spring Security Resource Server、HS256 JWT、BCrypt |
| 併發 | 標記與回報審查用的 PostgreSQL 佇列(`FOR UPDATE SKIP LOCKED`)、以虛擬執行緒執行的背景工作 |
| 測試 | JUnit 5、Mockito、Testcontainers、ArchUnit、Awaitility(後端);Vitest、Testing Library(前端) |
| CI/CD | GitHub Actions、Docker(多階段建置)、nginx、Docker Hub、Dependabot |

## 快速開始

需要 **JDK 21**、**Maven**、**Docker**。Ollama 為選用。

```powershell
# 1. 產生 .env,內含隨機產生的密碼(不會覆蓋已存在的 .env)
powershell -ExecutionPolicy Bypass -File operations/init-env.ps1

# 2. 啟動 PostgreSQL(含 pgvector)與物件儲存
docker compose --project-directory . -f deployment/compose/docker-compose.yml up -d

# 3. 執行應用程式
mvn -f backend/pom.xml spring-boot:run
```

第一位管理員會在啟動時,依 `.env` 裡的 `WTM_ADMIN_USERNAME` 與 `WTM_ADMIN_PASSWORD` 建立。
只要缺少任何必要的密碼,應用程式就會拒絕啟動。在 Linux 或 macOS 上,請參考
[`.env.example`](.env.example) 自行建立 `.env`。

預設的模型是**模擬的**:快速、結果固定,但內容是假的。要改用真正的模型:

```powershell
ollama pull bge-m3
ollama pull qwen2.5vl:7b
$env:WTM_EMBEDDING_PROVIDER = "ollama"
$env:WTM_VISION_PROVIDER = "ollama"
$env:WTM_EXPLAINER_PROVIDER = "ollama"
mvn -f backend/pom.xml spring-boot:run
```

本機的看圖模型很小,認得的梗不多,只能描述看到的東西,說不出梗的由來。圖片也可以改交給 Google 的 Gemini 描述,
它認得的梗多得多(決策 25):到 Google AI Studio 申請金鑰,放進 `.env` 的 `GEMINI_API_KEY`,再設
`WTM_VISION_PROVIDER=gemini`。這樣圖片會離開你的電腦,而且免費版 Google 可能把內容拿去改進產品,
所以只用在本來就公開的圖片上。

### 網頁介面

需要 **Node.js 20 或更新版本**。後端啟動後:

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
```

用 `.env` 裡的管理員登入,或在登入頁建立一般帳號。網頁前端對所有人有三個頁面:

- **找梗圖**:搜尋列、下方是最近熱門搜尋,再下面是隨機的梗圖。每張梗圖都有下載、收藏與回報(描述或標籤不精確時用)三個按鈕。
- **梗圖收藏**:你自己的收藏清單,之後要用不必再搜尋。
- **梗圖模板**:從收藏挑一張,在圖上畫文字框、輸入文字,再下載。圖是在瀏覽器裡畫的,不會送到伺服器,
  所以做出來的梗圖只供自己使用。

管理員另外有「圖庫收集」(加入圖片:選檔案或資料夾、貼網址,並顯示標記進度)、
「意見回報」(被回報的梗圖:用戶意見與影像模型重新分析的建議並排,由你決定採用或忽略)和
「圖庫管理」(描述、編輯並核准圖庫條目與模板)。開發伺服器會把 `/api` 轉送到 `localhost:8080`,所以瀏覽器只看到
一個來源,不需要設定 CORS。`npm run build` 會在 `frontend/dist` 產生靜態檔案,可以用任何靜態網站服務提供,
只要把 `/api` 轉送到後端即可(應用程式本身不提供這些檔案)。

### 用 `curl` 試試看

```bash
BASE=http://localhost:8080

# 以管理員登入(密碼是 .env 裡的 WTM_ADMIN_PASSWORD)
ADMIN=$(curl -s -H 'Content-Type: application/json'   -d '{"username":"admin","password":"<WTM_ADMIN_PASSWORD>"}' $BASE/api/auth/login | jq -r .token)

# 加入一張你在網路上找到的梗圖:Nick Young 一臉困惑、周圍飄著「???」
# ([docs/images/confused-nick-young.jpeg](docs/images/confused-nick-young.jpeg))。
# 圖片只會存一份(同一張圖再加一次會被認出來並略過),並排進標籤佇列
curl -s -H "Authorization: Bearer $ADMIN"   -F "files=@docs/images/confused-nick-young.jpeg" $BASE/api/admin/collection/files | jq

# 過一會兒,視覺模型就寫好標籤了:這張圖的意思、什麼時候用、情緒,以及圖上的字(「???」)
curl -s -H "Authorization: Bearer $ADMIN" $BASE/api/admin/collection/status | jq
curl -X POST -H "Authorization: Bearer $ADMIN" $BASE/api/admin/index/sync   # 或等約 15 秒

# 用描述情境的方式把它找回來
curl -s -H "Authorization: Bearer $ADMIN" -G $BASE/api/templates/search   --data-urlencode "q@-" <<'EOF' | jq '.[0]'
聽不懂對方剛剛在說什麼
EOF
```

第一筆就是上面那張圖,附有它的意思、標籤、情緒與來源。你也可以把圖片丟進資料夾的 `inbox`、貼網址
(`POST /api/admin/collection/url`)。

> **在 Windows 上要注意:** 範例用到 `curl` 與 `jq`,並在 Git Bash 這類 bash 環境執行。如果把中文直接寫在
> `curl` 的 `-d '...'` 參數裡,Windows 會用舊的系統編碼把參數交給 `curl.exe`,送出的 JSON 不是合法的 UTF-8,
> 伺服器會回 `400`。所以含中文的內容請像上面這樣用 `--data-binary @-` 從標準輸入傳入(或存成 UTF-8 檔案後用
> `--data-binary @檔名`)。

## Docker 映像檔、CI 與發布

**CI**(`.github/workflows/ci.yml`)在每次推到 `main` 和每個 pull request 時執行,三個工作並行:後端測試(`mvn verify`,
用 Testcontainers;因為模型是 mock,不需要顯示卡)、前端檢查(型別檢查、測試、建置),以及確認兩個 Docker 映像檔建得起來。
搜尋評測(`tests/evaluation/`)要用真模型和真實圖庫,所以不在 CI 裡。

**映像檔。** `deployment/backend/Dockerfile` 建置後端(Maven 編譯,再放進 Java 21 執行環境,以非 root 使用者執行);`deployment/frontend/Dockerfile`
建置前端(Vite 編譯,再放進 nginx,由 nginx 把 `/api` 轉給後端)。映像檔裡沒有任何秘密:資料庫、儲存、密碼與模型設定
都用環境變數傳入。

**發布。** 推上像 `v0.1.0` 這樣的 tag,會先再跑一次 CI,通過後把 `russellli/wtm-backend` 與 `russellli/wtm-web`
以 `0.1.0`、`0.1`、`latest` 三個標籤發布到 Docker Hub。需要在倉庫設定兩個 secret:`DOCKERHUB_USERNAME` 與
`DOCKERHUB_TOKEN`(存取權杖,不是密碼)。

**用映像檔執行。** [`deployment/compose/docker-compose.app.yml`](deployment/compose/docker-compose.app.yml) 會一次啟動前端、後端、PostgreSQL 與物件儲存,
開 http://localhost:8080 即可。Ollama 不在容器裡:請在同一台機器上執行它,或把模型維持在 `mock`。

```bash
docker compose --project-directory . -f deployment/compose/docker-compose.app.yml up -d
```

後端用容器名稱連物件儲存,但瀏覽器連不到那個名稱,所以暫時的圖片位址使用 `WTM_STORAGE_PUBLIC_ENDPOINT`
(預設 `http://localhost:9000`)。如果是從另一台機器開啟應用程式,要把它設成那台機器連得到的位址。

[`deployment/kubernetes/wtm.yaml`](deployment/kubernetes/wtm.yaml) 是同一套服務寫成 Kubernetes 的版本(學習用的練習)。它的 YAML 與用到的名稱已對照過 Compose 檔,
但**沒有在叢集上實際跑過**,也不在 CI 裡測試。

## API

| 方法與路徑 | 誰能用 | 用途 |
|---|---|---|
| `POST /api/auth/register` | 任何人 | 建立使用者帳號 |
| `POST /api/auth/login` | 任何人 | 取得 Bearer token(2 小時) |
| `GET /api/templates/search?q=&limit=` | 已登入 | 以語意與關鍵字搜尋圖庫(找得到結果的短搜尋會被計數) |
| `POST /api/templates/pick` | 已登入 | 描述一個處境(`{"situation": "..."}`,最多 300 字):回傳最接近的八張,`chosen` 是最接近的一張,`reason` 是語言模型說明它適不適合(模型連不上時沒有),其餘放在 `others`。每人每分鐘 10 次 |
| `POST /api/templates/pick/prepare` | 已登入 | 立即回傳 204。後端啟動及搜尋頁要求準備時，會在背景預載已設定的 Ollama 模型，同時抵達的請求共用同一次載入。 |
| `POST /api/templates/pick/stream` | 已登入 | 輸入、排名與頻率限制同挑圖 API。第一行 NDJSON 先傳回 `chosen`、`others` 及值為 null 的 `reason`。有首選圖時，第二行才傳回推薦理由 `reason`，產生失敗時為 null。 |
| `GET /api/library/random?limit=` | 已登入 | 隨機取得已發佈的梗圖 |
| `GET /api/library/hot-searches?limit=` | 已登入 | 最近 7 天最常被搜尋的詞 |
| `GET /api/library/{id}/image` | 已登入 | 已發佈梗圖的原圖(下載,或拿來畫在 canvas 上) |
| `GET /api/favorites` · `PUT` · `DELETE /api/favorites/{id}` | 已登入 | 自己的收藏 |
| `POST /api/reports` | 已登入 | 回報一張梗圖(`templateId`、`reason`、`comment`),並請影像模型重新看一遍 |
| `POST /api/admin/templates` | 管理員 | 上傳模板圖片(multipart:`name`、`file`) |
| `GET /api/admin/templates[?status=]`、`GET /api/admin/templates/{id}` | 管理員 | 列出 / 讀取模板 |
| `PUT /api/admin/templates/{id}/profile` | 管理員 | 含意、使用範例、情緒、別名 |
| `POST` · `PUT` · `DELETE /api/admin/templates/{id}/slots[/{n}]` | 管理員 | 新增、修改、刪除文字格(管理員的模板編輯頁使用) |
| `POST /api/admin/templates/{id}/approve` · `/retire` | 管理員 | 發佈 / 下架模板 |
| `GET /api/admin/reports` | 管理員 | 被回報的梗圖:用戶意見、目前的描述、模型的新建議 |
| `POST /api/admin/reports/{id}/apply` · `/dismiss` · `/reanalyze` | 管理員 | 採用建議、忽略回報、請模型重新分析 |
| `POST /api/admin/index/sync` | 管理員 | 立刻同步搜尋索引 |
| `GET /actuator/health` | 任何人 | 健康檢查 |

錯誤以 problem-details 的 JSON 格式回傳。已知需要等待多久時,`429` 回應會帶 `Retry-After`。

## 保護系統的限制

| 項目 | 預設值 |
|---|---|
| 同一個來源位址對同一個帳號登入失敗 | 15 分鐘內 5 次,之後鎖定 |
| 同一個來源位址登入失敗(所有帳號合計) | 15 分鐘內 30 次 |
| 同一個來源位址註冊 | 每小時 5 次 |
| 每位使用者每天可以回報的不同梗圖 | 10 張(同時未處理最多 30 則) |
| 影像模型自動重新分析前,回報者的權重合計 | 2(新帳號 1、可信的回報者 2、一再亂報的 0、管理員 2) |
| 同一張梗圖再次被模型重新分析前的間隔 | 24 小時 |
| 全站每天為回報而啟動模型的次數 | 50 次(管理員手動要求的不受限) |
| 不經管理員、直接採用模型提案所需的權重合計 | 3 |

都可以透過 `wtm.security.throttling.*` 與 `wtm.reports.*` 調整;
也可以用 `wtm.security.registration-enabled=false` 關閉註冊。

## 測試

```bash
mvn -f backend/pom.xml test
```

單元、整合與架構測試在 `backend/src/test/`(見 [TESTING.zh-TW.md](TESTING.zh-TW.md))。後端預設會執行 355 個測試(另有下面一個需要手動啟用的評測)。整合測試會用 Testcontainers 啟動真正的
PostgreSQL(含 pgvector)與相容 S3 的儲存服務,沒有開啟 Docker 時會自動跳過。

網頁前端有 354 個測試(涵蓋各頁面、文字框編輯與文字縮放的運算、API 客戶端、收藏、登入狀態):

```bash
cd frontend
npm test
npm run typecheck
```

一個評測使用**真正**的向量模型,不包含在一般建置裡:

```bash
mvn -f backend/pom.xml test -Dtest=SearchQualityEvalTest -Dwtm.eval=true   # 檢索品質 → backend/target/search-eval.txt
```

## 實測結果

**目前的數字(圖庫 1,948 張,2026-10-22;完整評測見 [EVALUATION.zh-TW.md](EVALUATION.zh-TW.md)):**
作者寫的 237 句,第 1 名正確 70%、前 10 名內有正確答案 91.6%(MRR 0.776)。由另一個模型只看梗圖名稱寫的搜尋,
前 10 名內有正確答案的比例是:留存題 134 句 84%、最新 643 張的題目 238 句 78%(後者是下限,因為有些題目太含糊,
有些正確答案其實是同一個梗的另一張圖)。圖庫每變大一次數字就略降,因為相似的梗變多;其中一部分是標答沒跟著圖庫增加。
語意排名的權重(0.7)落在平坦區間(0.5 到 1.0 分不出差別),沒有更動。

下面兩個表是**最早期**的量測,保留作為歷史紀錄:它們是在關鍵字排名換掉(pg_trgm 換成 BM25)以及圖庫變大之前量的。

使用真實的 `bge-m3`、12 個手寫模板、20 個情境查詢(由作者自己撰寫,所以絕對數字偏樂觀,
適合用來比較改動前後):

| 搜尋方式 | 第 1 名正確 | 前 3 名內 |
|---|---|---|
| 語意(向量) | 75% | 90% |
| 關鍵字 | 5% | 5% |
| 混合(應用程式採用) | 75% | 90% |

- 對「情境描述」,關鍵字搜尋沒有貢獻,它是 embedding 服務失效時的備援。用**名稱**搜尋時有效(90%)。
- 視覺模型看一張圖**約需 30 秒**(一張 RTX 4060、`qwen2.5vl:7b`),所以收集 200 張圖大約要花一個半小時才描述完。

### 在真實圖庫上

`tests/evaluation/queries/library-queries.json` 裡有 237 句有正確答案的搜尋(情境、長相、暱稱、名稱、作品與角色、經典台詞、錯字)、
8 句沒有正確答案的搜尋,以及它們該找到的梗圖。完整、最新的評測(含各種排序方式的比較、信賴區間與限制)請看
[EVALUATION.zh-TW.md](EVALUATION.zh-TW.md)。以下是最早的量測,其中 46 句、171 張圖:
`node tests/evaluation/search.mjs` 會對執行中的應用程式跑一遍,印出命中率,以及每個沒命中的查詢實際找到了什麼。
第一次量測的結果(171 張可搜尋的梗圖、`bge-m3`):

| 搜尋類型 | 句數 | 第 1 名 | 前 3 名 | 前 10 名 |
|---|---|---|---|---|
| 情境 | 17 | 76% | 82% | 94% |
| 長相 | 18 | 89% | 100% | 100% |
| 暱稱 | 6 | 67% | 83% | 100% |
| 名稱 | 5 | 100% | 100% | 100% |
| **全部** | 46 | **83%** | **91%** | **98%** |

搜尋時間中位數 117 毫秒;安靜一段時間後的第一次搜尋花了 4.4 秒(向量模型在載入)。

可信度:這些句子是建圖庫的人自己寫的,而且只問有正式名稱的知名梗圖(50 張 PTT 的圖都叫「未命名梗圖」,
沒辦法用名稱出題,所以題目裡一張都沒有)。數字請當成上限,以及比較前後改動的工具。沒命中的多半是描述寫錯,
不是搜尋的問題:*Bad Luck Brian* 被描述成「驚訝的表情」,所以任何關於倒楣的查詢都找不到它。

更詳細的內容,包括一個**沒有採用**的實驗與原因,請看
[docs/DECISIONS.md](docs/DECISIONS.md#5-hybrid-search-and-what-the-numbers-say-about-it)(英文)。

## 已知限制

- **網頁介面是用人工在瀏覽器裡檢查的,沒有自動化的瀏覽器(端對端)測試。** 模板編輯頁只在桌面寬度試過;
  其他頁面另外檢查過手機寬度與深色模式。
- **PTT 笨板曾經是不好的梗圖來源。** 它的圖大多是生活中好笑的照片、新聞和截圖,不是拿來回別人訊息的反應圖。
  發佈的 50 張裡有 41 張在人工檢視後下架,這是後來把「從網站收集」拿掉的原因之一(決策 24)。使用者可以把圖回報為「這不是梗圖」,
  這類回報一律交給管理員決定。
- **「是不是梗圖」由視覺模型判斷,而且它偏保守。** 201 張收集到的圖裡,它下架了 35 張,
  其中包含六張知名的 Imgflip 模板。被下架的圖管理員可以查看並救回來。
- **圖片是別人的作品。** 圖庫是從公開的梗圖網站匯入的,著作權仍屬原作者,只適合私人使用。
  若要公開到網路上,必須先換成有授權的圖片來源,或先建立下架流程(目前還沒有寫成設計決策)。
- **Gemini 寫的描述沒有逐張檢查。** 抽查數百張後,大約每十到二十張有一張有錯,多半是編造的人名或作品名。
  被下架的圖可以救回來,描述也可以由管理員修改。
- **同一個梗常常出現不只一次**(不同截圖、有字或沒字的版本)。重複檢查只擋「看起來幾乎一樣」的圖,
  所以搜尋會把每一張都列出來,一個梗可能佔掉前 10 名裡好幾個位置。
- **容量。** 在一台個人電腦上:每秒約 65 次搜尋;約 150 人同時使用很順,250 人仍可用但每次搜尋約 1.5 秒。過載只會變慢、不會失敗。
  「幫我挑一張」很重,會拖慢搜尋(每分鐘 9 次挑圖,搜尋 p95 就從 0.1 秒升到 7.9 秒),因為兩個模型共用一張顯示卡。
  見 [LOAD-TEST.zh-TW.md](LOAD-TEST.zh-TW.md)。
- **搜尋永遠回傳最接近的模板**,即使描述和梗圖毫無關係也一樣;相關與不相關的距離範圍重疊,
  所以沒有設定門檻。
- **登入與註冊的限流是各實例各自計算**(存在記憶體),來源位址取自 `getRemoteAddr()`。
  放在反向代理後面之前,必須先設定轉送標頭。見
  [設計決策 9](docs/DECISIONS.md#9-stateless-jwt-and-throttling-that-is-honest-about-its-limits)。
- **熱門搜尋是共用的。** 找得到結果的短詞(2 到 30 個字)會被計數,最常見的幾個會顯示給所有已登入的使用者,
  不會顯示是誰輸入的;較長的句子完全不記錄。紀錄不會自動清除,只是只讀最近 7 天。
- **模型每看一次要花約一分鐘**,所以回報能造成的花費有上限(見上面的限制):回報者權重、每張圖的冷卻、全站每日預算。
  真正的天花板是預算:不管有多少帳號,模型一天最多為回報跑 50 次。超過限制的回報仍會記錄下來給管理員。
  用 mock 模型時建議是固定文字(回報內容含 `[keep]` 時,mock 會回答「沒問題」,方便測試)。
- **回報在證據明確時可以自己改動描述:** 模型認為沒問題而且堅持的人不多時,回報會自動結案;至少三份權重合計都同意、
  而且模型提出可用的新描述時,會自動採用。涉及圖該不該放在圖庫、模型說「不是梗圖」、很多人與模型意見相反,
  以及管理員手動要求的分析,一律交給管理員。每個自動決定都會列出 7 天,可以還原。
  它的準確度取決於 7B 模型,加上回報的人。
- **梗圖模板不留任何東西。** 做好的圖只存在到你下載它或關掉分頁為止;GIF 動圖加上文字後會變成靜態圖片。
- 沒有忘記密碼、信箱驗證與登出功能。
- 沒有附上模板圖片(授權考量),評測只使用手寫的描述。

## 專案結構

第一層資料夾的名稱就是它的用途:

```
backend/       Spring Boot 應用程式(Maven 專案)
frontend/      React + TypeScript 網頁前端(Vite)
tests/         需要執行中系統的測試:evaluation/(檢索評測)、load/(k6 壓力測試)
deployment/    怎麼部署:backend/ 與 frontend/(Dockerfile、nginx)、compose/、kubernetes/
operations/    營運腳本:產生 .env、匯出與匯入資料
docs/          文件
```

後端內部:

```
backend/src/main/java/com/wtm
├── curation        核心:圖片變成有描述、已核准的模板
├── discovery       核心:搜尋、挑一張梗圖、收藏、搜尋索引
├── feedback        支援:回報與模型的第二次檢視
├── account         通用:使用者、登入、JWT、限流
│     每一個都有:
│     ├── entity          聚合、值物件與政策(不含框架程式碼)
│     ├── usecase
│     │   ├── port/in         一個用例一個檔案(command/ 與 query/),Input 與 Output 是內嵌型別
│     │   ├── port/out        用例需要的東西,依用途分組
│     │   └── service         用例的實作
│     └── adapter
│         ├── in/web          REST 控制器(in/scheduling:背景工作)
│         └── out/...         JDBC、Ollama / Gemini / 模擬模型、S3、圖片檢查、下載器
├── shared          共用核心(TemplateId、UserId、MemeProfile、Slot、Reference)、共用例外、物件儲存、限流與視覺模型的 port、S3 轉接器
└── config          依 context 組裝元件、錯誤對應與必要密碼的啟動檢查
backend/src/main/resources/db/migration    Flyway 遷移
docs/DECISIONS.md                  為什麼這樣設計(英文)
```

## 設定

密碼來自 `.env` 或真正的環境變數,**沒有任何預設值**。

| 變數 | 意義 |
|---|---|
| `DB_USERNAME`、`DB_PASSWORD` | PostgreSQL |
| `S3_ACCESS_KEY`、`S3_SECRET_KEY` | 物件儲存 |
| `WTM_JWT_SECRET` | 簽發 token 的密鑰(至少 32 個字元)。知道它的人可以偽造管理員 token |
| `WTM_ADMIN_USERNAME`、`WTM_ADMIN_PASSWORD` | 第一位管理員 |
| `WTM_VISION_PROVIDER` | `mock`(預設)、`ollama` 或 `gemini` |
| `WTM_EMBEDDING_PROVIDER`、`WTM_EXPLAINER_PROVIDER` | `mock`(預設)或 `ollama` |
| `GEMINI_API_KEY` | 只有 `WTM_VISION_PROVIDER=gemini` 時需要:Google AI Studio 的金鑰,不要 commit |

其他設定都在 [`application.yml`](backend/src/main/resources/application.yml)。
