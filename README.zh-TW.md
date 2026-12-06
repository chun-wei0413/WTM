![Where's That Meme? (WTM)](./docs/images/wtm-logo.svg)

[English](README.md) · **繁體中文**

個人的梗圖圖庫:描述情境,就找得到那張梗圖。

## 為什麼做這個

跟別人聊天時,有時候想用梗圖回應,但你只記得它適用的**情境**,不記得梗圖的**名稱**,所以找不到當下想用的那一張。
而手機裡存了一大堆梗圖,既不好找,又佔空間。

WTM(Where's That Meme?)把你的梗圖集中放在一個地方,每一張都記錄了它的意思與使用時機,
所以只要記得情境,就能找到它。

## 你可以做什麼

WTM 有三個功能,各有一個頁面。

### 1. 找梗圖

輸入你會直接說出口的話,或是直接描述這張圖本身。搜尋列下方是最近的熱門搜尋,點一下就能搜;再下面是隨機的梗圖,
可以隨便逛逛。每張梗圖都有**下載**、**收藏**和**回報**三個按鈕,覺得標籤或描述不精確時可以回報。

聊天時對方說了一句你完全聽不懂的話,你想貼那張「一臉困惑的人」的梗圖,卻不知道它叫什麼名字。
這時候你只要輸入:

> **聽不懂對方剛剛在說什麼**

適合的梗圖就出現了:

![一個笑著卻一臉困惑的男人，周圍飄著問號](./docs/images/confused-nick-young.jpeg)

你也可以直接描述**這張圖本身**,就像在跟朋友說「那個…你知道的啦」:講它的長相,或是大家都怎麼叫它。
下面任何一種說法,都找得到同一張梗圖:

> **黑人問號**
>
> **一個笑著的人,頭旁邊都是問號**

*(這是預期行為的示意;圖片是從網路上收集來的梗圖。)*

如果你不想自己挑,把搜尋列切到**幫我挑一張**,描述你遇到的處境(例如「朋友一直說我 over react,幫我挑一張回他的梗圖」)。
WTM 會先找出最接近的八張,把最接近的一張交給你,並附上語言模型對它適不適合的看法(AI 寫的,可能不準),其他幾張留在下面當備選。
它只會從圖庫裡找,不會自己編一張。

### 2. 梗圖收藏

把以後還會用到的梗圖按下收藏,它們會集中在自己的頁面。下次要用就不必再搜尋,一下就能下載。

### 3. 梗圖模板

從你的收藏挑一張,把它變成你自己的梗圖:在圖上拖曳畫出文字框、輸入文字、選擇字的樣式,最後下載。
圖是在你的瀏覽器裡畫的,不會送到伺服器,所以做出來的梗圖只屬於你自己。

## 把梗圖放進圖庫

WTM 支援從單張圖片、資料夾或圖片網址匯入梗圖。系統保留來源，並辨識內容相同或相近的圖片。
一般匯入流程會用已設定的視覺模型整理梗圖的意思、使用時機與圖中文字。

有人回報某張梗圖時,影像模型會帶著他的意見把圖重新看一遍,管理員可以並排看到兩邊
(「用戶報告:…;修改建議:…」),再決定採用或忽略。

## 架構

語意搜尋使用 BGE‑M3 產生向量，依餘弦距離找相近的梗圖。關鍵字搜尋使用 BM25。
WTM 以 Convex Fusion 合併兩路結果。原圖存放在 S3 相容的物件儲存。

[![WTM 梗圖搜尋與建索引流程](docs/images/search-architecture.drawio.png)](docs/images/search-architecture.drawio.png)

[可編輯流程圖](docs/images/search-architecture.drawio) · [英文流程圖](docs/images/search-architecture.en.drawio.png)

### 批次梗圖標註

GPT‑6.2 Sol 在一次呼叫中寫初稿並列出查證問題，再另開一次 Sol 呼叫，只提供原圖、相關來源和問題。
Sol 用查證回答修正初稿。整份標註經獨立驗收後，可以批次發布到搜尋索引。
找到可用的新證據時，系統會針對疑點再查一次。仍無法確認的項目暫緩收錄並交人工處理。

CoVe 是產生初稿、規劃查證、執行查證和修訂回答的四步方法。2-Step 是其中一種做法，
將規劃和作答分開，讓作答時只看到查證題目。WTM 將這個做法用於批次標註。
[CoVe 論文，Findings of ACL 2024](https://aclanthology.org/2024.findings-acl.212/) · [WTM 設計細節](docs/technical.zh-TW.md#批次梗圖標註與建索引) · [批次工具用法](docs/annotation-batch.md)

## 真的要用之前

- **這是個人工具,不是對外的服務。** 沒有登出與重設密碼,登入 token 存在瀏覽器的 `sessionStorage`,也沒有設定
  Content-Security-Policy,所以不要原封不動地開放到網路上。
- **圖庫要你自己填,也要自己負責。** 這個專案裡沒有任何收集來的圖片。從網址下載圖片時
  很有禮貌(遵守 `robots.txt`、請求之間會等待、會表明身分),但你放進去的仍然是別人的作品:請遵守各網站的使用條款,
  並尊重圖片的著作權。

## 授權

程式碼採用 [MIT 授權](LICENSE)。它涵蓋的是程式碼,不是倉庫裡的所有東西:`docs/images/confused-nick-young.jpeg`
這張示範圖是從網路上收集的梗圖,著作權屬於原作者。

## 用 Docker 執行

映像檔放在 Docker Hub(`russellli/wtm-backend`、`russellli/wtm-web`)。準備好專案的 `.env` 之後:

```bash
docker compose --project-directory . -f deployment/compose/docker-compose.app.yml up -d   # 然後開 http://localhost:8080
```

它會啟動什麼、怎麼發布版本,請看 [docs/technical.zh-TW.md](docs/technical.zh-TW.md)。

## 更多

怎麼執行、API、設計決策與已知限制,請看 [docs/technical.zh-TW.md](docs/technical.zh-TW.md)
與 [docs/DECISIONS.md](docs/DECISIONS.md)(英文)。在 Mac 上執行、把圖庫搬到另一台電腦(或備份),
請看 [docs/macos.zh-TW.md](docs/macos.zh-TW.md)。
