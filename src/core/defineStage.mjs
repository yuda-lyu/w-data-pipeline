import { ContractError } from './errors.mjs'
import { defNum } from '../util/numSetting.mjs'

/**
 * 階段政策欄位之單一檢查（包內使用）：defineStage 與 definePipeline（作為父管道之階段時）共用，兩個入口才不會各判各的。
 *
 * 【為何給錯就拋而不退回預設】這四欄決定「失敗時要不要中止、收尾段跑不跑、這輪跑不跑」；
 *   onError 打錯字而靜默成 'abort'、always 給 'false' 而當成 true，都要到出事時才看得出來。
 *   未給（undefined、null）取預設：onError 'abort'、always false、when 與 summary 為 null。
 *
 * @param {object} spec
 * @param {string} where 定位字樣（如 stage[a]、pipeline[b]），進錯誤訊息；訊息不含傳入值
 * @returns {{onError:string, always:boolean, when:(Function|null), summary:(Function|null)}}
 * @throws {ContractError} 任一欄給了而無效時拋出
 */
export function getPolicy(spec, where) {
    const onError = spec.onError ?? 'abort'
    if (onError !== 'abort' && onError !== 'continue') {
        throw new ContractError(`invalid ${where}.onError: must be 'abort' or 'continue'`)
    }
    const always = spec.always ?? false
    if (typeof always !== 'boolean') throw new ContractError(`invalid ${where}.always: must be a boolean`)
    const when = spec.when ?? null
    if (when !== null && typeof when !== 'function') throw new ContractError(`invalid ${where}.when: must be a function`)
    const summary = spec.summary ?? null
    if (summary !== null && typeof summary !== 'function') throw new ContractError(`invalid ${where}.summary: must be a function`)
    return { onError, always, when, summary }
}

/**
 * 宣告一個管道階段：「一件事 + 它失敗時怎麼辦」。
 *
 * 重點不在把函數排成陣列，而在把散落於流程碼的容錯決策變成可宣告的欄位：
 * onError（這段掛了要中止整條管道，還是繼續下一段——例如「進料段失敗不得阻斷
 * 後續彙整段」與「任一步驟失敗即中止並發通知」兩種政策，差別只在這一個旗標）、
 * always（前面已中止時這段還要不要跑——收尾巡檢、失敗通知、關閉資源皆屬之）、
 * when（這輪要不要跑）。把這三件事宣告化，流程碼才不會退化成層層 try/catch 與旗標變數。
 *
 * 【為何定義期就檢查】漏給 run、名稱重複、onError 打錯字，都是設定錯誤而非執行期失敗，
 * 靜默容忍會讓管道「少跑了一段而沒人發現」——最難察覺的失效樣態，故一律定義期拋錯。
 *
 * @param {object} spec
 * @param {string} spec.name                     階段名（日誌與統計的識別，管道內須唯一）
 * @param {Function} spec.run  ((ctx, {signal})=>any)        實作；回傳值進 ctx.prev，
 *                                               回傳 { stop:true, reason } 可要求停止後續階段。
 *                                               signal 為本階段之 AbortSignal：本階段逾時即中止，非 always 段另於
 *                                               ctx.signal 中止時一併中止（階段結束後不再轉達）。逾時只代表管道不再等待，工作仍在執行——
 *                                               請把 signal 交給 fetch 等可中止之工作，或自帶時限；
 *                                               永不結束者會使執行鎖一直保留（見 definePipeline）
 * @param {'abort'|'continue'} [spec.onError='abort'] 失敗時中止整條管道或繼續
 * @param {boolean} [spec.always=false]          已停止／已中止時仍要執行（收尾用）；其 signal 只反映自己之逾時，
 *                                               要知道外部是否已中止者讀 ctx.signal
 * @param {Function} [spec.when]  ((ctx)=>boolean|Promise<boolean>) 條件執行（可非同步）；回 false 即跳過、true 即執行。
 *                                               其他值（含 undefined、0、1）與拋錯皆視為本階段失敗，照 onError 處理：
 *                                               漏寫 return 若當成「不跑」，整段會靜默不執行。
 *                                               不受 timeoutMs 限制，若去查資料庫或網路，時限由使用端自負
 * @param {number} [spec.timeoutMs]              本階段硬上限（毫秒，0～2147483647 之整數，0＝不設限）；未給即不設限
 * @param {Function} [spec.summary]  ((result, ctx)=>string|Promise<string>) 由回傳值組出日誌摘要字串；
 *                                               可為非同步，會等它完成，不受 timeoutMs 限制，時限自負；
 *                                               拋錯只記 warn，不影響本階段之成敗
 * @returns {object} 正規化後的階段
 * @throws {ContractError} 缺 name／run、onError 非 abort／continue、always 非布林、when／summary 非函數，或 timeoutMs 給了而非有效整數
 *   （數字字串收下並轉為數字；Infinity、NaN、小數、負數、'0x10'、逾 2147483647 者拋，訊息 invalid <名稱>: must be …，不含傳入值）時拋出
 */
export function defineStage(spec) {
    const name = String(spec?.name || '').trim()
    if (!name) throw new ContractError('階段缺少 name')
    if (typeof spec.run !== 'function') throw new ContractError(`階段[${name}] 缺少 run 函數`)

    const policy = getPolicy(spec, `stage[${name}]`)
    // 數值設定之判讀集中於 util/numSetting（規則帳本 R9）：在定義期擋下，
    // 才不會讓一個設定值的筆誤變成跑到一半才爆的執行期錯誤
    const timeoutMs = defNum(spec.timeoutMs, 'timeoutMs', `stage[${name}].timeoutMs`)

    return {
        name,
        run: spec.run,
        ...policy,
        timeoutMs,
        /** 標記為階段（供 definePipeline 辨識巢狀管道與階段） */
        __kind: 'stage',
    }
}

export default defineStage
