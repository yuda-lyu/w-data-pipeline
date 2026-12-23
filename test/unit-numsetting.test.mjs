// unit-numsetting.test.mjs — 數值設定之共用判讀(src/util/numSetting.mjs;包內部件,不由 WDataPipeline.mjs 匯出)
// 規格:readNum(執行期選項:無效 → 預設,不拋)、defNum(定義期欄位:無效 → 拋,訊息 invalid <name>: must be …,不含傳入值)、needNum(必給參數)。
// 種類表以 Map 持有:種類名亦不走原型鏈查找('toString'、'__proto__' 等不是種類)。
// 執行:npx mocha --no-parallel test/unit-numsetting.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import { readNum, defNum, needNum } from '../src/util/numSetting.mjs'
import { ContractError } from '../src/core/errors.mjs'
import WDataPipeline from '../src/WDataPipeline.mjs'

// 各種類之預設與一個有效值、一個無效值(整數類之小數,浮點類之負數)
const KINDS = [
    { kind: 'timeoutMs', dflt: 0, good: 1500, bad: 3e9 },
    { kind: 'retryDelayMs', dflt: 0, good: 1500, bad: 1.5 },
    { kind: 'retries', dflt: 0, good: 3, bad: -1 },
    { kind: 'concurrency', dflt: 1, good: 4, bad: 0 },
    { kind: 'deadlineMs', dflt: 0, good: 60000, bad: 2 ** 53 },
    { kind: 'staleMs', dflt: 3_600_000, good: 120000, bad: 0 },
    { kind: 'count', dflt: 0, good: 7, bad: 1.5 },
    { kind: 'ms', dflt: 0, good: 12.5, bad: -1 },
    { kind: 'posMs', dflt: 1, good: 12.5, bad: 0 },
    { kind: 'minutes', dflt: 0, good: 12.5, bad: -1 },
]

describe('unit-numsetting', function() {

    describe('readNum(執行期選項:無效 → 預設,不拋)', function() {

        for (const { kind, dflt, good, bad } of KINDS) {
            it(`[readNum:${kind}] 未給或 null → 預設 ${dflt};有效數字與其十進位字串 → 數字;無效 → 預設;自訂預設優先於種類預設`, () => {
                assert.equal(readNum(undefined, kind), dflt)
                assert.equal(readNum(null, kind), dflt)
                assert.equal(readNum(good, kind), good)
                assert.equal(readNum(String(good), kind), good)
                assert.equal(readNum(bad, kind), dflt)
                assert.equal(readNum(bad, kind, 777), 777)
                assert.equal(readNum(undefined, kind, 777), 777)
                for (const junk of [NaN, Infinity, -Infinity, '0x10', 'abc', '', ' ', [], {}, true, false, 10n, Symbol('s')]) {
                    assert.equal(readNum(junk, kind, 777), 777, `${kind} ${String(typeof junk)}`)
                }
            })
        }

        it('[readNum] 傳入物件(Number 包裝、含 valueOf 之物件)不被轉型放行', () => {
            assert.equal(readNum(Object(5), 'count', 9), 9) // 包裝物件(等同 new Number(5))
            assert.equal(readNum({ valueOf: () => 5 }, 'count', 9), 9)
            assert.equal(readNum({ toString: () => '5' }, 'count', 9), 9)
        })
    })

    describe('defNum(定義期欄位:無效 → 拋)', function() {

        for (const { kind, dflt, good, bad } of KINDS) {
            it(`[defNum:${kind}] 未給或 null → 預設;有效 → 數字;無效 → ContractError(V19 訊息,不含傳入值)`, () => {
                assert.equal(defNum(undefined, kind, 'x.y'), dflt)
                assert.equal(defNum(null, kind, 'x.y'), dflt)
                assert.equal(defNum(good, kind, 'x.y'), good)
                assert.equal(defNum(String(good), kind, 'x.y'), good)
                const e = (() => {
                    try {
                        defNum(bad, kind, 'x.y')
                    }
                    catch (err) {
                        return err
                    }
                    return null
                })()
                assert.ok(e instanceof ContractError, kind)
                assert.match(e.message, /^invalid x\.y: must be /)
                assert.ok(!e.message.includes(String(bad)) || String(bad).length < 3, '訊息不得回顯傳入值')
            })
        }

        it('[defNum] 自訂錯誤類別與自訂預設', () => {
            class MyErr extends Error {}
            assert.throws(() => defNum('abc', 'count', 'n', undefined, MyErr), MyErr)
            assert.equal(defNum(undefined, 'count', 'n', 5), 5)
        })
    })

    describe('needNum(必給參數:未給亦拋)', function() {

        it('[needNum] 未給、null、無效 → 拋;有效 → 數字;字串 → 數字', () => {
            assert.throws(() => needNum(undefined, 'minutes', 'limitMin'), /^ContractError: invalid limitMin: must be a non-negative number \(minutes\)$|^Error: invalid limitMin/)
            assert.throws(() => needNum(null, 'minutes', 'limitMin'), ContractError)
            assert.throws(() => needNum(-1, 'minutes', 'limitMin'), ContractError)
            assert.equal(needNum(20, 'minutes', 'limitMin'), 20)
            assert.equal(needNum('20', 'minutes', 'limitMin'), 20)
            assert.throws(() => needNum('x', 'minutes', 'limitMin', RangeError), RangeError)
        })
    })

    describe('種類表之防禦(P1 同形狀:以名稱查表)', function() {

        it('[kinds] 不存在之種類(含 Object.prototype 上之名稱)一律視為內部誤用而拋,不得被當成種類', () => {
            for (const kind of ['nope', 'toString', 'valueOf', 'constructor', '__proto__', 'hasOwnProperty', '', undefined, null, 5]) {
                assert.throws(() => readNum(1, kind), /numSetting: unknown kind/, String(kind))
                assert.throws(() => defNum(1, kind, 'n'), /numSetting: unknown kind/, String(kind))
                assert.throws(() => needNum(1, kind, 'n'), /numSetting: unknown kind/, String(kind))
            }
        })

        it('[export] 不是公開函數:不由 WDataPipeline.mjs 匯出', () => {
            for (const k of ['readNum', 'defNum', 'needNum', 'numSetting']) {
                assert.equal(Object.hasOwn(WDataPipeline, k), false, k)
            }
        })
    })
})
