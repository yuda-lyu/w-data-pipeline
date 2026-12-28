// unit-mutation-supplement.test.mjs — 數值設定重構之補案(對應機械變異檢查之存活者與逾時者;每案註明所殺之變異點)
// 規格:數值設定之判讀(src/util/numSetting.mjs)之訊息字面值、各種類之下界、預設值;預算介面(budgetOf／reserveOf)之邊界;
//   createContext／definePipeline／defineFetcher 之設定轉交與訊息;逾時之優先序;名單類訊息之分隔;回調引數;withCollections 之屬性描述。
// 本檔只增補斷言,不改任何行為;可對修前之 src 重跑(部分案於修前即綠,屬釘住既有行為者)。
// 執行:npx mocha --no-parallel test/unit-mutation-supplement.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import fs from 'node:fs'
import WDataPipeline from '../src/WDataPipeline.mjs'
import numSettingDefault, { readNum, defNum, needNum } from '../src/util/numSetting.mjs'

const {
    budgetOf, reserveOf, reserveMsOf, createContext, definePipeline, runPipeline, defineFetcher, createFetcherRegistry,
    runDetailFetch, runListFetch, normalizeContent, mapLimit, withCollections, inspectLock, acquireLock,
    createRunLogger, createLogger, ContractError,
} = WDataPipeline

const SANDBOX = './test/_tmp/unit-mutation-supplement'

const catchSync = (fn) => {
    try {
        fn()
    }
    catch (e) {
        return e
    }
    return null
}
const catchAsync = async (fn) => {
    try {
        await fn()
    }
    catch (e) {
        return e
    }
    return null
}

// 各種類之描述(訊息字面值)、下界(有效之最小值)與其下一格之無效值
const DESC = {
    timeoutMs: 'an integer from 0 to 2147483647 (milliseconds, 0 means no limit)',
    retryDelayMs: 'an integer from 0 to 2147483647 (milliseconds)',
    retries: 'a non-negative integer (0 means no retry)',
    concurrency: 'a positive integer',
    deadlineMs: 'a non-negative integer (milliseconds, 0 means no limit)',
    staleMs: 'a positive integer (milliseconds)',
    count: 'a non-negative integer',
    ms: 'a non-negative number (milliseconds)',
    posMs: 'a positive number (milliseconds)',
    minutes: 'a non-negative number (minutes)',
}
const LOW = { timeoutMs: 0, retryDelayMs: 0, retries: 0, concurrency: 1, deadlineMs: 0, staleMs: 1, count: 0, ms: 0, posMs: 0.001, minutes: 0 }
const BELOW = { timeoutMs: -1, retryDelayMs: -1, retries: -1, concurrency: 0, deadlineMs: -1, staleMs: 0, count: -1, ms: -0.001, posMs: 0, minutes: -0.5 }
const DFLT = { timeoutMs: 0, retryDelayMs: 0, retries: 0, concurrency: 1, deadlineMs: 0, staleMs: 3600000, count: 0, ms: 0, posMs: 1, minutes: 0 }

// 預算介面用之脈絡替身
const ctxOf = (remaining, expired = false) => ({ remainingMs: () => remaining, expired: () => expired })

describe('unit-mutation-supplement', function() {

    before(function() {
        fs.rmSync(SANDBOX, { recursive: true, force: true })
        fs.mkdirSync(SANDBOX, { recursive: true })
    })
    after(function() {
        fs.rmSync(SANDBOX, { recursive: true, force: true })
    })

    describe('numSetting:各種類之描述、下界、預設(殺 KINDS 之 desc／min／use 變異)', function() {

        for (const kind of Object.keys(DESC)) {
            it(`[msg:${kind}] defNum／needNum 之無效訊息逐字為 "invalid <name>: must be <描述>"`, () => {
                const m = `invalid x.y: must be ${DESC[kind]}`
                assert.equal(catchSync(() => defNum(BELOW[kind], kind, 'x.y')).message, m)
                assert.equal(catchSync(() => needNum(BELOW[kind], kind, 'x.y')).message, m)
                assert.equal(catchSync(() => defNum('abc', kind, 'x.y')).message, m)
            })

            it(`[bound:${kind}] 下界 ${LOW[kind]} 有效;其下一格 ${BELOW[kind]} 無效(執行期取預設 ${DFLT[kind]},定義期拋)`, () => {
                assert.equal(readNum(LOW[kind], kind, 777), LOW[kind])
                assert.equal(readNum(String(LOW[kind]), kind, 777), LOW[kind])
                assert.equal(defNum(LOW[kind], kind, 'x'), LOW[kind])
                assert.equal(needNum(LOW[kind], kind, 'x'), LOW[kind])
                assert.equal(readNum(BELOW[kind], kind, 777), 777)
                assert.equal(readNum(BELOW[kind], kind), DFLT[kind])
                assert.ok(catchSync(() => defNum(BELOW[kind], kind, 'x')) instanceof ContractError)
            })
        }

        it('[bound:deadlineMs] 上限為安全整數:2^53-1 有效、2^53 無效;[bound:timeoutMs] 上限 2147483647 有效、2147483648 無效', () => {
            assert.equal(readNum(Number.MAX_SAFE_INTEGER, 'deadlineMs', 777), Number.MAX_SAFE_INTEGER)
            assert.equal(readNum(2 ** 53, 'deadlineMs', 777), 777)
            assert.equal(readNum(2147483647, 'timeoutMs', 777), 2147483647)
            assert.equal(readNum(2147483648, 'timeoutMs', 777), 777)
        })

        it('[bound:小數] 整數類不收小數;毫秒/分鐘類(ms、posMs、minutes)收小數', () => {
            for (const kind of ['timeoutMs', 'retryDelayMs', 'retries', 'concurrency', 'deadlineMs', 'staleMs', 'count']) {
                assert.equal(readNum(2.5, kind, 777), 777, kind)
                assert.equal(readNum('2.5', kind, 777), 777, kind)
            }
            for (const kind of ['ms', 'posMs', 'minutes']) {
                assert.equal(readNum(2.5, kind, 777), 2.5, kind)
                assert.equal(readNum('2.5', kind, 777), 2.5, kind)
            }
        })

        it('[export] 預設匯出物件含 readNum／defNum／needNum 三者(與具名匯出同一函數)', () => {
            assert.deepEqual(Object.keys(numSettingDefault).sort(), ['defNum', 'needNum', 'readNum'])
            assert.equal(numSettingDefault.readNum, readNum)
            assert.equal(numSettingDefault.defNum, defNum)
            assert.equal(numSettingDefault.needNum, needNum)
        })

        it('[readNum] 未給與 null 取預設(含自訂預設),有效字串轉數字', () => {
            assert.equal(readNum(undefined, 'staleMs', 5), 5)
            assert.equal(readNum(null, 'staleMs', 5), 5)
            assert.equal(readNum(' 7 ', 'count', 5), 7)
            assert.equal(readNum('abc', 'count', 5), 5)
        })
    })

    describe('budgetOf／reserveOf 之邊界(殺 capMs／capSeat／canStart 之邊界與預設變異)', function() {

        it('[capMs] 請求 1 毫秒為有效請求(正數下界):剩餘充裕時回 1;0、負數、無效值視為無要求,改以剩餘為上限', () => {
            const b = budgetOf(ctxOf(5000))
            assert.equal(b.capMs(1), 1)
            assert.equal(b.capMs(2), 2)
            assert.equal(b.capMs(0), 5000)
            assert.equal(b.capMs(-5), 5000)
            assert.equal(b.capMs('abc'), 5000)
            assert.equal(b.capMs(99999), 5000)
        })

        it('[capSeat] budgetMs 為 1 時保持 1(正數下界);0、未給、無效值時以剩餘為預算', () => {
            const b = budgetOf(ctxOf(5000))
            assert.equal(b.capSeat({ budgetMs: 1 }).budgetMs, 1)
            assert.equal(b.capSeat({ budgetMs: 2 }).budgetMs, 2)
            assert.equal(b.capSeat({ budgetMs: 0 }).budgetMs, 5000)
            assert.equal(b.capSeat({}).budgetMs, 5000)
            assert.equal(b.capSeat({ budgetMs: 'abc' }).budgetMs, 5000)
        })

        it('[capSeat] 脈絡回報無截止(remainingMs 回 Infinity、NaN、非數字,或 createContext 未設 deadlineMs)時回原席位物件,不加 budgetMs', () => {
            const ctxs = [createContext(), createContext({ deadlineMs: 0 }), ctxOf(Infinity), ctxOf(NaN), ctxOf('abc'), {}, null]
            for (const ctx of ctxs) {
                const b = budgetOf(ctx)
                for (const seat of [{ use: 'a' }, { use: 'a', budgetMs: 0 }, { use: 'a', budgetMs: 40 }]) {
                    const keys = Object.keys(seat)
                    const out = b.capSeat(seat)
                    assert.ok(out === seat, '同一物件')
                    assert.deepEqual(Object.keys(out), keys)
                }
            }
        })

        it('[capSeat] 有截止者照舊為複本:剩餘 0 亦屬有截止,budgetMs 為 1;原物件不變(對照)', () => {
            for (const ctx of [ctxOf(0), ctxOf(5000), createContext({ deadlineMs: 60000 })]) {
                const seat = { use: 'a', budgetMs: 40 }
                const out = budgetOf(ctx).capSeat(seat)
                assert.ok(out !== seat)
                assert.equal(typeof Object.getOwnPropertyDescriptor(out, 'budgetMs').get, 'function')
                assert.deepEqual(seat, { use: 'a', budgetMs: 40 })
            }
            assert.equal(budgetOf(ctxOf(0)).capSeat({ budgetMs: 40 }).budgetMs, 1)
        })

        it('[reserveOf.canStart] 剩餘 0 且未逾期時:未給、0、負數、無效之最低毫秒數皆可開工;最低 1 毫秒則不可', () => {
            const b = reserveOf(ctxOf(0, false))
            assert.equal(b.canStart(), true)
            assert.equal(b.canStart(0), true)
            assert.equal(b.canStart(-5), true)
            assert.equal(b.canStart('abc'), true)
            assert.equal(b.canStart(1), false)
            assert.equal(b.shouldStop(), false)
            assert.equal(b.shouldStop(1), true)
        })

        it('[reserveOf.canStart] 已逾期則不可開工,不論最低毫秒數', () => {
            const b = reserveOf(ctxOf(5000, true))
            assert.equal(b.canStart(), false)
            assert.equal(b.canStart(1), false)
        })

        it('[reserveMsOf] 非函數之有效值原樣取出(含 0 與數字字串),無效者拋(訊息逐字,不含傳入值)', () => {
            assert.equal(reserveMsOf(0)(null), 0)
            assert.equal(reserveMsOf('900000')(null), 900000)
            assert.equal(reserveMsOf(12.5)(null), 12.5)
            assert.equal(catchSync(() => reserveMsOf(-1, 'opt.reserveMs')).message, 'invalid opt.reserveMs: must be a non-negative number (milliseconds)')
            assert.equal(catchSync(() => reserveMsOf('ZZ-secret-ZZ')).message, 'invalid reserveMs: must be a non-negative number (milliseconds)')
        })
    })

    describe('createContext／definePipeline 之截止設定(殺 deadlineMs 之判讀與下界變異)', function() {

        it('[createContext] deadlineMs 為 1 即設截止(deadlineAt = startedAt + 1);0、未給、負數、無效為無截止', () => {
            const c1 = createContext({ deadlineMs: 1 })
            assert.equal(c1.deadlineAt, c1.startedAt + 1)
            const c2 = createContext({ deadlineMs: 5000 })
            assert.equal(c2.deadlineAt, c2.startedAt + 5000)
            assert.ok(c2.remainingMs() > 0 && c2.remainingMs() <= 5000)
            assert.equal(c2.expired(), false)
            for (const v of [undefined, null, 0, -1, 1.5, 'abc', Infinity, NaN]) {
                const c = createContext({ deadlineMs: v })
                assert.equal(c.deadlineAt, null, String(v))
                assert.equal(c.remainingMs(), Infinity, String(v))
                assert.equal(c.expired(), false, String(v))
            }
            assert.equal(createContext({ deadlineMs: '40' }).deadlineAt !== null, true)
        })

        it('[createContext] signal 於建立時定下:其後換掉傳入之 opt.signal,ctx.signal 與 expired() 仍看原本之 signal;opt.signal 只讀一次', () => {
            const [a, b] = [new AbortController(), new AbortController()]
            const opt = { signal: a.signal }
            const ctx = createContext(opt)
            opt.signal = b.signal
            b.abort()
            assert.ok(ctx.signal === a.signal)
            assert.equal(ctx.expired(), false, '換上之 signal 不影響')
            a.abort()
            assert.equal(ctx.expired(), true)
            opt.signal = undefined
            assert.equal(ctx.expired(), true, '移除傳入之 signal 亦不影響')

            let reads = 0
            const once = createContext({
                get signal() {
                    reads++
                    return a.signal
                },
            })
            assert.equal(once.expired(), true)
            assert.equal(reads, 1)
        })

        it('[definePipeline] deadlineMs／timeoutMs 無效之訊息逐字(含管道名,不含傳入值)', () => {
            const st = [{ name: 's', run: () => 1 }]
            const e1 = catchSync(() => definePipeline({ name: 'pp1', stages: st, deadlineMs: -1 }))
            assert.ok(e1 instanceof ContractError)
            assert.equal(e1.message, 'invalid pipeline[pp1].deadlineMs: must be a non-negative integer (milliseconds, 0 means no limit)')
            const e2 = catchSync(() => definePipeline({ name: 'pp1', stages: st, timeoutMs: 1.5 }))
            assert.ok(e2 instanceof ContractError)
            assert.equal(e2.message, 'invalid pipeline[pp1].timeoutMs: must be an integer from 0 to 2147483647 (milliseconds, 0 means no limit)')
        })

        it('[definePipeline] deadlineMs 為 1 即生效(1 毫秒之預算:階段被略過(skip),或所見之剩餘為有限值),不得當成無截止', async () => {
            let seen = null
            const stage = {
                name: 's',
                run: (ctx) => {
                    seen = ctx.remainingMs()
                    return 1
                },
            }
            const p = definePipeline({ name: 'pd', deadlineMs: 1, stages: [stage] })
            const rep = await runPipeline(p)
            // 1 毫秒之預算:階段已逾期而被略過(status 'skip'),或在期限內開工而所見之剩餘為有限值;無截止則階段必跑且剩餘為 Infinity
            assert.ok(rep.stages[0].status === 'skip' || Number.isFinite(seen), `status=${rep.stages[0].status} remaining=${seen}`)
        })

        it('[definePipeline] 回傳之管道物件帶 timeoutMs(有效值原樣、未給為 0)與 __kind', () => {
            const st = [{ name: 's', run: () => 1 }]
            const p = definePipeline({ name: 'pt', stages: st, timeoutMs: 7000 })
            assert.equal(p.__kind, 'pipeline')
            assert.equal(p.timeoutMs, 7000)
            assert.equal(definePipeline({ name: 'pt2', stages: st }).timeoutMs, 0)
        })
    })

    describe('defineFetcher／抓取逾時與訊息(殺設定轉交、訊息名稱、逾時優先序變異)', function() {

        it('[defineFetcher] timeoutMs／retries／retryDelayMs 之有效值原樣出現在回傳物件', () => {
            const f = defineFetcher({ id: 'fx', fetch: () => [], timeoutMs: 5000, retries: 3, retryDelayMs: 250 })
            assert.equal(f.timeoutMs, 5000)
            assert.equal(f.retries, 3)
            assert.equal(f.retryDelayMs, 250)
            const g = defineFetcher({ id: 'fy', fetch: () => [] })
            assert.equal(g.timeoutMs, 0)
            assert.equal(g.retries, 0)
            assert.equal(g.retryDelayMs, 0)
        })

        it('[defineFetcher] timeoutMs／retries／retryDelayMs 無效之訊息逐字(含抓取器 id,不含傳入值)', () => {
            const spec = { id: 'fx', fetch: () => [] }
            assert.equal(catchSync(() => defineFetcher({ ...spec, timeoutMs: 3e9 })).message, 'invalid fetcher[fx].timeoutMs: must be an integer from 0 to 2147483647 (milliseconds, 0 means no limit)')
            assert.equal(catchSync(() => defineFetcher({ ...spec, retries: -1 })).message, 'invalid fetcher[fx].retries: must be a non-negative integer (0 means no retry)')
            assert.equal(catchSync(() => defineFetcher({ ...spec, retryDelayMs: 1.5 })).message, 'invalid fetcher[fx].retryDelayMs: must be an integer from 0 to 2147483647 (milliseconds)')
        })

        // 一個約 400 毫秒後才成功之抓取器(不理會 signal):逾時判定只看優先序
        const slowOk = () => new Promise((resolve) => setTimeout(() => resolve({ ok: true, text: 'x'.repeat(50) }), 400))

        it('[runDetailFetch 逾時優先序] 抓取器自身之 timeoutMs 優先於全域:自身 30 + 全域 5000 → 逾時', async () => {
            const registry = createFetcherRegistry([{ id: 'a', role: 'detail', match: () => true, timeoutMs: 30, fetch: slowOk }])
            const r = await runDetailFetch({ items: [{ url: 'https://example.com/a' }], registry, timeoutMs: 5000 })
            assert.equal(r.results[0].ok, false)
            assert.equal(r.results[0].reason, 'timeout')
        })

        it('[runDetailFetch 逾時優先序] 抓取器自身 5000 + 全域 30 → 以自身為準,不逾時(取回內文)', async () => {
            const registry = createFetcherRegistry([{ id: 'b', role: 'detail', match: () => true, timeoutMs: 5000, fetch: slowOk }])
            const r = await runDetailFetch({ items: [{ url: 'https://example.com/b' }], registry, timeoutMs: 30 })
            assert.equal(r.results[0].ok, true)
        })

        it('[runDetailFetch 逾時優先序] 抓取器未宣告時用全域:全域 30 → 逾時;全域未給 → 不設限', async () => {
            const registry = createFetcherRegistry([{ id: 'c', role: 'detail', match: () => true, fetch: slowOk }])
            const r1 = await runDetailFetch({ items: [{ url: 'https://example.com/c' }], registry, timeoutMs: 30 })
            assert.equal(r1.results[0].reason, 'timeout')
            const r2 = await runDetailFetch({ items: [{ url: 'https://example.com/c' }], registry })
            assert.equal(r2.results[0].ok, true)
        })

        it('[strictUnhandled 訊息] 多個未處理項目之索引以「, 」分隔(runDetailFetch 與 runListFetch)', async () => {
            const regD = createFetcherRegistry([{ id: 'd', role: 'detail', kinds: ['k'], fetch: async () => ({ ok: true, text: 'x' }) }])
            const e1 = await catchAsync(() => runDetailFetch({ items: [{ url: 'https://e.com/0', kind: 'no' }, { url: 'https://e.com/1', kind: 'k' }, { url: 'https://e.com/2', kind: 'no' }, { url: 'https://e.com/3', kind: 'no' }], registry: regD }))
            assert.equal(e1.message, 'invalid opt.items: every item must be handled by a registered detail fetcher (unhandled index: 0, 2, 3; registered: d(detail:k))')
            const regL = createFetcherRegistry([{ id: 'l', role: 'list', kinds: ['k'], fetch: async () => [] }])
            const e2 = await catchAsync(() => runListFetch({ sources: [{ id: 's0', kind: 'no' }, { id: 's1', kind: 'no' }, { id: 's2', kind: 'k' }], registry: regL }))
            assert.equal(e2.message, 'invalid opt.sources: every source must be handled by a registered fetcher (unhandled index: 0, 1; registered: l(list:k))')
        })

        it('[normalizeContent] 正文門檻預設為 1 字:1 字有效、空字串為 too-short;自訂 2 則 1 字為 too-short', () => {
            assert.equal(normalizeContent({ ok: true, text: 'a' }, {}).ok, true)
            const e = normalizeContent({ ok: true, text: '' }, {})
            assert.equal(e.ok, false)
            assert.equal(e.reason, 'too-short')
            assert.equal(normalizeContent({ ok: true, text: 'a' }, { minTextChars: 2 }).reason, 'too-short')
            assert.equal(normalizeContent({ ok: true, text: 'ab' }, { minTextChars: 2 }).ok, true)
        })
    })

    describe('mapLimit／withCollections(殺回調引數與屬性描述變異)', function() {

        it('[mapLimit] onSettled 收到 (結果, 項目, 索引) 三個引數', async () => {
            const calls = []
            await mapLimit(['a', 'b', 'c'], async (x) => x.toUpperCase(), {
                limit: 2,
                onSettled: (r, item, index) => {
                    calls.push([r.value, item, index])
                },
            })
            calls.sort((x, y) => x[2] - y[2])
            assert.deepEqual(calls, [['A', 'a', 0], ['B', 'b', 1], ['C', 'c', 2]])
        })

        it('[withCollections] cols 之各集合為可寫、可設定、可列舉之自有屬性', async () => {
            const W = ({ cl }) => ({ cl, close: async () => {} })
            let d = null
            await withCollections({ WOrm: W, path: `${SANDBOX}/wc`, db: 'd', cls: { docs: 'cd' } }, async (cols) => {
                d = Object.getOwnPropertyDescriptor(cols, 'docs')
            })
            assert.equal(d.writable, true)
            assert.equal(d.configurable, true)
            assert.equal(d.enumerable, true)
            assert.equal(d.value.cl, 'cd')
        })
    })

    describe('lock／log 之設定與訊息(殺 staleMs 判讀與路徑檢查之變異)', function() {

        it('[inspectLock] staleMs 有效值原樣、未給取預設 3600000、給了而無效即拒絕;file 無效拋 R5 既定訊息', () => {
            const f = `${SANDBOX}/none.lock`
            assert.equal(inspectLock(f, { staleMs: 120000 }).staleMs, 120000)
            assert.equal(inspectLock(f, { staleMs: '120000' }).staleMs, 120000)
            assert.equal(inspectLock(f).staleMs, 3600000)
            assert.equal(catchSync(() => inspectLock(f, { staleMs: 0 })).message, 'invalid opt.staleMs: must be a positive integer (milliseconds)')
            assert.equal(catchSync(() => inspectLock(f, { staleMs: 1.5 })).message, 'invalid opt.staleMs: must be a positive integer (milliseconds)')
            assert.equal(inspectLock(f).state, 'none')
            for (const bad of [undefined, null, '', 5, {}, 'a\0b']) {
                assert.equal(catchSync(() => inspectLock(bad)).message, 'inspectLock 需要 file（鎖檔路徑字串）')
            }
        })

        it('[acquireLock] 有效 file 取得成功並可釋放;file 無效拋 R5 既定訊息', async () => {
            const f = `${SANDBOX}/acq.lock`
            const lock = acquireLock(f, { staleMs: 120000 })
            assert.equal(lock.ok, true)
            assert.equal(inspectLock(f).state, 'self')
            await lock.release()
            assert.equal(inspectLock(f).state, 'none')
            for (const bad of [undefined, null, '', 5, {}, 'a\0b']) {
                assert.equal(catchSync(() => acquireLock(bad)).message, 'acquireLock 需要 file（鎖檔路徑字串）')
            }
        })

        it('[createRunLogger／createLogger] root／dir 無效拋既定訊息;有效者不拋', () => {
            const iso = () => '2026-12-22T00:00:00+08:00'
            for (const bad of [undefined, null, '', 5, {}, 'a\0b']) {
                assert.equal(catchSync(() => createRunLogger({ root: bad, getISO: iso })).message, 'createRunLogger 需要 root')
                assert.equal(catchSync(() => createLogger('n', { dir: bad, clock: { stamp8: () => '20261222', iso8: iso } })).message, 'createLogger 需要 { dir, clock }')
            }
            assert.equal(catchSync(() => createRunLogger({ root: `${SANDBOX}/log`, getISO: iso, echo: false })), null)
        })
    })
})
