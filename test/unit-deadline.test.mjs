// unit-deadline.test.mjs — 由排程上限推導整輪截止:parseIsoDuration、deadlineMsOf(邊際、下限、取整、參數覆寫)
// 來源:自執行殼(w-task-runner)test/unit-deadline.test.mjs(5 案)逐字移植,輸入與期望值不變,只改 import 與函數所在;it 標題前綴標原檔行號
// 執行:npx mocha --no-parallel test/unit-deadline.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import { parseIsoDuration, deadlineMsOf, DEADLINE_MARGIN_MS, DEADLINE_FLOOR_MS } from '../src/budget/deadline.mjs'
import { definePipeline } from '../src/core/definePipeline.mjs'

describe('unit-deadline', function() {

    it('[unit-deadline:9] parseIsoDuration:時、分、秒三段皆認(PT1H30M 不可解成 30 分);寫錯即拋錯,訊息為 V19 形式且不含原值', () => {
        assert.equal(parseIsoDuration('PT20M'), 20)
        assert.equal(parseIsoDuration('PT55M'), 55)
        assert.equal(parseIsoDuration('PT1H30M'), 90)
        assert.equal(parseIsoDuration('PT90S'), 1.5)
        assert.equal(parseIsoDuration('PT2H'), 120)
        for (const bad of ['', 'PT', '20M', 'P1D', 'PT1.5M', 'pt20m', null, undefined, 20]) {
            assert.throws(() => parseIsoDuration(bad), /^Error: invalid duration: must be an ISO-8601 duration/, JSON.stringify(bad))
        }
        //V20:傳入值不回顯(以不會與固定詞彙相撞之值驗)
        assert.throws(() => parseIsoDuration('ZZ-secret-ZZ'), (e) => e instanceof Error && !e.message.includes('ZZ-secret-ZZ'))
    })

    it('[unit-deadline:20] deadlineMsOf:截止＝max(下限 10 分, 上限 − 6 分);整數分鐘之代表值', () => {
        assert.deepEqual([DEADLINE_MARGIN_MS, DEADLINE_FLOOR_MS], [360_000, 600_000])
        assert.equal(deadlineMsOf(20), 840_000)
        assert.equal(deadlineMsOf(55), 2_940_000)
        assert.equal(deadlineMsOf(5), 600_000, '下限')
        assert.equal(deadlineMsOf(10), 600_000, '上限 10 分減邊際為 4 分 → 取下限')
        assert.equal(deadlineMsOf(0), 600_000, '0 亦取下限(不拋)')
    })

    it('[unit-deadline:29] deadlineMsOf:回傳一律為正整數(非整數分鐘亦然)', () => {
        for (const m of [1.5, 20.0001, 7 / 60, 55.333333]) {
            const v = deadlineMsOf(m)
            assert.ok(Number.isInteger(v) && v > 0, `${m} → ${v}`)
        }
        assert.equal(deadlineMsOf(20.0001), 840_006)
    })

    it('[unit-deadline:37] deadlineMsOf:opt 覆寫邊際與下限;無效值回退預設;opt 非物件視為 {}', () => {
        assert.equal(deadlineMsOf(20, { marginMs: 60_000 }), 1_140_000)
        assert.equal(deadlineMsOf(20, { marginMs: 0 }), 1_200_000, '邊際可為 0')
        assert.equal(deadlineMsOf(5, { floorMs: 120_000 }), 120_000)
        assert.equal(deadlineMsOf(20, { marginMs: -1, floorMs: 0 }), 840_000, '無效值回退預設')
        assert.equal(deadlineMsOf(20, 'bad'), 840_000)
        assert.equal(deadlineMsOf(20, null), 840_000)
    })

    it('[unit-deadline:46] deadlineMsOf:limitMin 非非負有限數即拋錯(V19 訊息、不回顯原值);十進位數字字串收下並轉為數字(K7)', () => {
        for (const bad of [-1, NaN, Infinity, '0x10', 'abc', '', [], {}, null, undefined]) {
            assert.throws(() => deadlineMsOf(bad), /^Error: invalid limitMin: must be a non-negative number \(minutes\)$/, String(bad))
        }
        assert.equal(deadlineMsOf('20'), deadlineMsOf(20), '數字字串 → 同數字')
    })

    it('[limitMin:上限] 換算毫秒後逾安全整數者拋錯,不回 Infinity;上限本身可用,且可交給 definePipeline', () => {
        const MAX = 150119987579 // floor((2^53 − 1) / 60000)
        for (const big of [MAX + 1, MAX + 0.001, 2 ** 53, 1e305, Number.MAX_VALUE, '1e305']) {
            assert.throws(() => deadlineMsOf(big), (e) => e.constructor === Error && e.message === 'invalid limitMin: must be at most 150119987579 (minutes)', String(big))
        }
        const v = deadlineMsOf(MAX, { marginMs: 0 })
        assert.equal(v, MAX * 60_000)
        assert.ok(Number.isSafeInteger(v))
        definePipeline({ name: 'j', stages: [{ name: 'a', run: () => 1 }], deadlineMs: v })
    })

    it('[limitMin:超長時距] parseIsoDuration 之結果過大者,交給 deadlineMsOf 即拋錯', () => {
        for (const s of ['PT99999999999999H', `PT${'9'.repeat(400)}M`]) {
            assert.throws(() => deadlineMsOf(parseIsoDuration(s)), /^Error: invalid limitMin: must be /)
        }
    })

    it('[floorMs:範圍] 逾安全整數者視為未給、用預設;不足 1 毫秒者仍回 1,不回 0(0 為不設截止)', () => {
        for (const floorMs of [2 ** 53, 1e305, '1e305']) assert.equal(deadlineMsOf(5, { floorMs }), 600_000, String(floorMs))
        assert.equal(deadlineMsOf(5, { floorMs: Number.MAX_SAFE_INTEGER }), Number.MAX_SAFE_INTEGER)
        for (const floorMs of [0.3, 0.001, 0.5, 1]) assert.equal(deadlineMsOf(0, { floorMs }), 1, String(floorMs))
        assert.equal(deadlineMsOf(5, { floorMs: 1500.4 }), 1500)
    })

})
