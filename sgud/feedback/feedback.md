# 回饋

任務中發現之自有套件、全域技能、全域設定之調整與抽提提案;只增不改,處置結果另記一列並寫明承接哪一列.

| 日期 | 類別 | 對象 | 內容 | 依據 |
|---|---|---|---|---|
| 2026-11-19 | 全域技能 | role-coder-for-test(§1 或新增一條:差分基準／改前參考實作) | 建議補一條:以「改前實作」作前後差分基準者,基準須連其判斷／轉型／截取等依賴之 wsemi 函數一併凍結(內嵌語意或凍結副本),不得呼叫現行 wsemi;只凍結被改的那一個函數(如 `strTruncate`)仍會隨判斷函數(`isp0int` 等)之升版而漂移.並建議附驗證法:以 `npm pack <套件>@<舊版>` 取真舊版,對內嵌版逐字比對輸出(本案 2 個舊版 × 13 × 756 = 19656 格,差異 0). | wsemi 1.9.69(W-20:判斷函數只收原始值)使 `test/tools/legacyOneline.mjs` 仍呼叫之 `isp0int(new Number(5))` 轉 false,`test/unit-oneline.test.mjs:205`([unit-oneline:9])轉紅,產品無誤;修正見規則帳本 R8「改前參考須自足」 |
| 2026-12-22 | 自有套件 | wsemi `iseint`／`isenum`(字串輸入之收受範圍) | 兩函數對字串輸入以 `Number()` 轉型後再判,故收 `'1e9'`、`' 5 '`、`'+5'`、`'1.0'` 等寫法(不只純十進位整數字串);本套件之數值設定集中判讀(規則帳本 R9)因此一併收下,例如 `retries: '1e9'` 為合法計數、無次數上限。審計預期「`'1e9'` 視為 0」於此版不成立。建議 wsemi 於文件載明收下之字串形態,或另提供「只收純十進位整數字串」之選項;本輪未改、未通報,待主控裁示是否提擴充 | 本機實測 wsemi 1.9.121:`iseint('1e9', { use: 'count' })`、`iseint('1e9', { use: 'timer' })`、`iseint(' 5 ', …)`、`iseint('+5', …)`、`iseint('1.0', …)` 皆為 `true`;`isenum('1e3', { use: 'nonnegative' })` 為 `true`;`'0x10'`、`Infinity`、`NaN`、`new Number(5)` 皆 `false` |
| 2026-12-22 | 全域設定 | 變異驗證之交付規定(派工單「複製首輪 `survivors.md` 與 `result.json`〔最後一次 `--rerun` 之後〕」) | 建議改寫或補註:`mutcheck --rerun` 只把重跑結果以前綴寫回首輪 `survivors.md` 之處置欄,首輪 `result.json` 不變(仍為「存活 51、逾時 18」);重跑本身之 `result.json`(`killed 54/54`)在新的 `--out` 夾。交付時兩者都該附,並於報告說明對應,否則驗收者只看首輪 `result.json` 會以為仍有未處置之存活者 | 本輪首輪夾 `result.json` 於重跑前後位元組數與修改時間皆同(856746 位元組),重跑夾之 `result.json` 摘要為 `killed 54/54 survived 0 timeout 0` |
