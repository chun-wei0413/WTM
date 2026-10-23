# 測試說明

數字為 2026-10-23 實際統計與執行的結果。

## 做了哪些測試

| 類型 | 工具 | 數量 | 測什麼 |
|---|---|---|---|
| 後端單元測試 | JUnit 5、Mockito | 297 | 單一類別的規則,不啟動 Spring、不連資料庫。領域實體 45(狀態規則、加權合併)、用例 123(回報、登入、匯入去重)、轉接器 110(robots.txt、防 SSRF、限流、模型回答解析)、其他 19 |
| 後端整合測試 | Spring Boot Test、MockMvc、**Testcontainers** | 48 | 整個應用程式連**真的 PostgreSQL + pgvector 與物件儲存**:遷移、登入與鎖定、權限、模板上架流程、搜尋索引同步、收藏、回報流程。模型用模擬版 |
| 架構測試 | ArchUnit | 10 條 | 依賴方向寫成規則,違反就建置失敗:四個 context 不能碰彼此內部、不能循環依賴 |
| 前端測試 | Vitest、Testing Library | 354 | 頁面互動、文字框編輯與排版、API 客戶端、收藏、登入狀態 |
| 檢索品質評測 | 評測腳本 | 4 組題目共 768 句 | 量搜尋準確度與權重,見 [EVALUATION.zh-TW.md](EVALUATION.zh-TW.md) |
| 壓力測試 | k6(容器) | 6 種情境 | 容量、浸泡、尖峰、完整流程、搜尋加挑圖,見 [LOAD-TEST.zh-TW.md](LOAD-TEST.zh-TW.md) |

後端共 **355 個**(297 + 48 + 10),與 `mvn test` 一致,其中 1 個真向量模型評測預設略過。最近一次:後端 0 失敗,前端 354 全過。

**自動化(CI):** 每次推到 `main` 與每個 pull request 都跑後端測試、前端型別檢查與測試與建置、Docker 映像檔建置。評測與壓力測試不在 CI 裡。

## 測試放在哪裡

單元、整合、架構測試跟著各自的專案,用平常的指令就能跑:後端在 `backend/src/test/`,前端的測試檔和原始碼放在一起(`frontend/src/**/*.test.ts(x)`)。需要真實環境的放在 `tests/`:`evaluation/`(檢索評測的題目、腳本與結果)、`load/`(k6)。

## 沒有測什麼

- 沒有自動化的**端對端瀏覽器測試**,介面靠人工檢查(桌面、手機寬度、深色模式)。
- 沒有量**程式碼覆蓋率**、沒有**突變測試**、沒有**資安測試**、沒有**無障礙測試**。
- 整合測試用**模擬模型**,真的 Ollama 與 Gemini 只靠評測與手動驗證。
- 遷移只在乾淨資料庫驗證,**沒有從舊版升級的自動測試**。
- 壓力測試只量 API,沒量圖片下載;限制見壓力測試文件。

## 怎麼執行

```bash
mvn -f backend/pom.xml test                              # 後端(整合測試需要 Docker)
mvn -f backend/pom.xml test -Dtest=SearchQualityEvalTest -Dwtm.eval=true   # 用真向量模型量檢索
cd frontend && npm test && npm run typecheck             # 前端
node tests/evaluation/search.mjs --out tests/evaluation/results/baseline.json   # 端對端評測(需應用程式在跑)
tests/load/run.sh                                      # 壓力測試
```

測試資料很安全:整合測試用自己的容器;評測與壓力測試不改圖庫內容(搜尋不留紀錄,收藏先加後刪,且不動原有收藏)。
