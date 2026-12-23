// unit-numeric-settings.test.mjs — 全部數值設定站點之資料驅動總表(逾時、重試、延遲、併發、截止、保留、截斷、陳舊期限)
// 規格:數值設定之判讀集中一處(規則帳本 R9)。
//   ①定義期欄位(defineFetcher／defineStage／definePipeline 等建構時給定者):給了而無效 → 立即拋 ContractError;
//   ②執行期選項(runListFetch／runDetailFetch／mapLimit／createContext 等之 opt):給了而無效 → 視同未給(K3),用預設,不拋;
//   ③未給(undefined／null)＝預設(V5);0 之意義由各站定義(逾時為不限、重試為不重試……);
//   ④十進位數字字串收下並轉為數字(K7);'0x10'、Infinity、NaN、小數(整數類)、逾上限者(逾時類 2147483647)、非數字一律無效。
// 本檔只經公開面與既有模組取用,可對修前之 src 原樣重跑(先紅後綠之證據)。
// 執行:npx mocha --no-parallel test/unit-numeric-settings.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import fs from 'node:fs'
import WDataPipeline from '../src/WDataPipeline.mjs'

const {
    defineFetcher, defineStage, definePipeline, runPipeline, createContext, createFetcherRegistry,
    runListFetch, runDetailFetch, mapLimit, normalizeItem, normalizeItems, normalizeContent,
    deadlineMsOf, reserveOf, reserveMsOf, budgetOf, acquireLock, inspectLock, ContractError,
} = WDataPipeline

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const THROW = Symbol('throw')
const SANDBOX = './test/_tmp/unit-numeric-settings'

// 全部輸入類別(列名＝報告中之欄名);'over-limit' 之實際值依站點之上限類別而定
const IDS = ['not-given', 'valid-number', 'numeric-string', 'zero', 'negative', 'decimal', 'infinity', 'nan', 'hex-string', 'over-limit', 'non-numeric']
const OVER = { timer: 3e9, count: 5e9, safe: 2 ** 53 }

const inputOf = (id, s) => {
    switch (id) {
    case 'not-given': return undefined
    case 'valid-number': return s.valid
    case 'numeric-string': return String(s.valid)
    case 'zero': return 0
    case 'negative': return -5
    case 'decimal': return 1.5
    case 'infinity': return Infinity
    case 'nan': return NaN
    case 'hex-string': return '0x10'
    case 'over-limit': return OVER[s.over]
    case 'non-numeric': return 'abc'
    default: throw new Error(`unknown id ${id}`)
    }
}

// 站點之期望:ok(有效數字與其字串)、zero、notGiven、invalid(其餘無效類別),個別類別可用 by 覆寫
const wantOf = (id, s) => {
    if (s.by && Object.hasOwn(s.by, id)) return s.by[id]
    if (id === 'not-given') return s.notGiven
    if (id === 'valid-number' || id === 'numeric-string') return s.ok
    if (id === 'zero') return s.zero
    return s.invalid
}

//併發觀測:同時進行中之最大數
const makeGauge = () => ({ cur: 0, max: 0 })
const track = async (g, ms) => {
    g.cur++
    g.max = Math.max(g.max, g.cur)
    await delay(ms)
    g.cur--
}

const sources6 = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, kind: 'k' }))
const items6 = Array.from({ length: 6 }, (_, i) => ({ url: `https://example.com/d${i}`, kind: 'd' }))

// 站點表(file:line 與規則帳本 R9 之站點清單同步)
const SITES = [
    // ── 定義期(給了而無效 → ContractError)──
    {
        name: 'defineFetcher.timeoutMs',
        over: 'timer',
        valid: 30,
        run: (v) => defineFetcher({ id: 'f', fetch: () => [], timeoutMs: v }).timeoutMs,
        notGiven: 0,
        ok: 30,
        zero: 0,
        invalid: THROW,
    },
    {
        name: 'defineFetcher.retries',
        over: 'count',
        valid: 3,
        run: (v) => defineFetcher({ id: 'f', fetch: () => [], retries: v }).retries,
        notGiven: 0,
        ok: 3,
        zero: 0,
        invalid: THROW,
    },
    {
        name: 'defineFetcher.retryDelayMs',
        over: 'timer',
        valid: 30,
        run: (v) => defineFetcher({ id: 'f', fetch: () => [], retryDelayMs: v }).retryDelayMs,
        notGiven: 0,
        ok: 30,
        zero: 0,
        invalid: THROW,
    },
    {
        name: 'defineStage.timeoutMs',
        over: 'timer',
        valid: 30,
        run: (v) => defineStage({ name: 's', run: () => 1, timeoutMs: v }).timeoutMs,
        notGiven: 0,
        ok: 30,
        zero: 0,
        invalid: THROW,
    },
    {
        name: 'definePipeline.timeoutMs',
        over: 'timer',
        valid: 30,
        run: (v) => definePipeline({ name: 'p', stages: [{ name: 's', run: () => 1 }], timeoutMs: v }).timeoutMs,
        notGiven: 0,
        ok: 30,
        zero: 0,
        invalid: THROW,
    },
    {
        name: 'definePipeline.deadlineMs',
        over: 'safe',
        valid: 30000,
        run: async (v) => {
            const p = definePipeline({ name: 'p', stages: [{ name: 's', run: (ctx) => ctx.remainingMs() }], deadlineMs: v })
            const rep = await runPipeline(p)
            const left = rep.stages[0].result
            return Number.isFinite(left) && left > 0 && left <= 30000 ? 'limited' : (left === Infinity ? 'unlimited' : `odd:${left}`)
        },
        notGiven: 'unlimited',
        ok: 'limited',
        zero: 'unlimited',
        invalid: THROW,
    },

    // ── 執行期選項(無效 → 預設)──
    {
        name: 'createContext.deadlineMs',
        over: 'safe',
        valid: 30000,
        run: (v) => (createContext({ deadlineMs: v }).deadlineAt === null ? 'none' : 'set'),
        notGiven: 'none',
        ok: 'set',
        zero: 'none',
        invalid: 'none',
    },
    {
        name: 'runListFetch.concurrency',
        over: 'count',
        valid: 3,
        run: async (v) => {
            const g = makeGauge()
            const registry = createFetcherRegistry([{
                id: 'l',
                role: 'list',
                kinds: ['k'],
                fetch: async () => {
                    await track(g, 25); return []
                }
            }])
            await runListFetch({ sources: sources6, registry, concurrency: v })
            return g.max
        },
        notGiven: 1,
        ok: 3,
        zero: 1,
        invalid: 1,
        by: { 'over-limit': 1 },
    },
    {
        name: 'runListFetch.timeoutMs',
        over: 'timer',
        valid: 20,
        run: async (v) => {
            const registry = createFetcherRegistry([{
                id: 'l',
                role: 'list',
                kinds: ['k'],
                fetch: async () => {
                    await delay(120); return []
                }
            }])
            const r = await runListFetch({ sources: [{ id: 's', kind: 'k' }], registry, timeoutMs: v })
            return r.results[0].ok ? 'ok' : r.results[0].reason
        },
        notGiven: 'ok',
        ok: 'timeout',
        zero: 'ok',
        invalid: 'ok',
    },
    {
        name: 'runDetailFetch.concurrency',
        over: 'count',
        valid: 3,
        run: async (v) => {
            const g = makeGauge()
            const registry = createFetcherRegistry([{
                id: 'd',
                role: 'detail',
                kinds: ['d'],
                fetch: async () => {
                    await track(g, 25); return { ok: true, text: 'abcde' }
                }
            }])
            await runDetailFetch({ items: items6, registry, concurrency: v })
            return g.max
        },
        notGiven: 1,
        ok: 3,
        zero: 1,
        invalid: 1,
    },
    {
        name: 'runDetailFetch.timeoutMs',
        over: 'timer',
        valid: 20,
        run: async (v) => {
            const registry = createFetcherRegistry([{
                id: 'd',
                role: 'detail',
                kinds: ['d'],
                fetch: async () => {
                    await delay(120); return { ok: true, text: 'abcde' }
                }
            }])
            const r = await runDetailFetch({ items: [{ url: 'https://example.com/d', kind: 'd' }], registry, timeoutMs: v })
            return r.results[0].ok ? 'ok' : r.results[0].reason
        },
        notGiven: 'ok',
        ok: 'timeout',
        zero: 'ok',
        invalid: 'ok',
    },
    {
        name: 'runDetailFetch.minTextChars',
        over: 'count',
        valid: 5,
        run: async (v) => {
            const registry = createFetcherRegistry([{ id: 'd', role: 'detail', kinds: ['d'], fetch: async () => ({ ok: true, text: 'abc' }) }])
            const r = await runDetailFetch({ items: [{ url: 'https://example.com/d', kind: 'd' }], registry, minTextChars: v })
            return r.results[0].ok ? 'ok' : r.results[0].reason
        },
        notGiven: 'ok',
        ok: 'too-short',
        zero: 'ok',
        invalid: 'ok',
    },
    {
        name: 'mapLimit.limit',
        over: 'count',
        valid: 3,
        run: async (v) => {
            const g = makeGauge()
            await mapLimit(items6, async () => {
                await track(g, 25)
            }, { limit: v })
            return g.max
        },
        notGiven: 1,
        ok: 3,
        zero: 1,
        invalid: 1,
    },
    {
        name: 'normalizeItem.maxTextChars',
        over: 'count',
        valid: 4,
        run: (v) => normalizeItem({ url: 'https://example.com/a', summary: 'abcdefghij' }, { maxTextChars: v }).item.summary.length,
        notGiven: 10,
        ok: 4,
        zero: 10,
        invalid: 10,
    },
    {
        name: 'normalizeItems.maxItems',
        over: 'count',
        valid: 2,
        run: (v) => normalizeItems(Array.from({ length: 5 }, (_, i) => ({ url: `https://example.com/i${i}` })), { maxItems: v }).items.length,
        notGiven: 5,
        ok: 2,
        zero: 5,
        invalid: 5,
    },
    {
        name: 'normalizeContent.minTextChars',
        over: 'count',
        valid: 5,
        run: (v) => {
            const r = normalizeContent({ ok: true, text: 'abc' }, { minTextChars: v })
            return r.ok ? 'ok' : r.reason
        },
        notGiven: 'ok',
        ok: 'too-short',
        zero: 'ok',
        invalid: 'ok',
    },
    {
        name: 'deadlineMsOf.limitMin(必給)',
        over: 'none',
        valid: 20,
        run: (v) => deadlineMsOf(v),
        err: Error,
        notGiven: THROW,
        ok: 840_000,
        zero: 600_000,
        invalid: THROW,
        by: { decimal: 600_000 }, // 分鐘可為小數(1.5 分鐘 → 取下限)
    },
    {
        name: 'deadlineMsOf.marginMs',
        over: 'none',
        valid: 60_000,
        run: (v) => deadlineMsOf(20, { marginMs: v }),
        notGiven: 840_000,
        ok: 1_140_000,
        zero: 1_200_000,
        invalid: 840_000,
        by: { decimal: 1_199_999 }, // 毫秒可為小數,結果四捨五入
    },
    {
        name: 'deadlineMsOf.floorMs',
        over: 'none',
        valid: 120_000,
        run: (v) => deadlineMsOf(5, { floorMs: v }),
        notGiven: 600_000,
        ok: 120_000,
        zero: 600_000,
        invalid: 600_000,
        by: { decimal: 2 },
    },
    {
        name: 'reserveOf.reserveMs',
        over: 'none',
        valid: 900_000,
        run: (v) => reserveOf({ remainingMs: () => 2_000_000, expired: () => false }, v).remainingMs(),
        notGiven: 2_000_000,
        ok: 1_100_000,
        zero: 2_000_000,
        invalid: 2_000_000,
        by: { decimal: 1_999_998.5 },
    },
    {
        name: 'reserveMsOf.v(非函數;給了而無效 → 拋 Error)',
        over: 'none',
        valid: 900_000,
        run: (v) => reserveMsOf(v)(null),
        err: Error,
        notGiven: 0,
        ok: 900_000,
        zero: 0,
        invalid: THROW,
        by: { decimal: 1.5 }, // 毫秒可為小數
    },
    {
        name: 'reserveOf.canStart(minMs)',
        over: 'none',
        valid: 6000, // 剩餘 5000 < 6000 → false;無效門檻視為 0 → true(可辨別)
        run: (v) => reserveOf({ remainingMs: () => 5000, expired: () => false }, 0).canStart(v),
        notGiven: true,
        ok: false,
        zero: true,
        invalid: true,
    },
    {
        name: 'budgetOf.capMs(ms)',
        over: 'none',
        valid: 3000,
        run: (v) => budgetOf({ remainingMs: () => 5000, expired: () => false }).capMs(v),
        notGiven: 5000, // 無要求 → 以剩餘為上限
        ok: 3000,
        zero: 5000,
        invalid: 5000,
        by: { decimal: 1 }, // 1.5 為有效之小請求,floor 後下限 1
    },
    {
        name: 'budgetOf.capSeat(seat).budgetMs',
        over: 'none',
        valid: 3000,
        run: (v) => budgetOf({ remainingMs: () => 5000, expired: () => false }).capSeat({ use: 'a', budgetMs: v }).budgetMs,
        notGiven: 5000,
        ok: 3000,
        zero: 5000,
        invalid: 5000,
        by: { decimal: 1 },
    },
    {
        name: 'inspectLock.staleMs',
        over: 'count',
        valid: 30,
        run: (v) => inspectLock(`${SANDBOX}/never-created.lock`, { staleMs: v }).staleMs,
        notGiven: 3_600_000,
        ok: 30,
        zero: THROW, // 決定接管他人之鎖之期限(規格 §11 之心跳失效判定):給了而無效即拒絕
        invalid: THROW,
        err: Error,
    },
    {
        name: 'acquireLock.staleMs(寫入鎖檔之宣告值)',
        over: 'count',
        valid: 30,
        run: (v) => {
            const file = `${SANDBOX}/declared.lock`
            const lock = acquireLock(file, { staleMs: v })
            try {
                return JSON.parse(fs.readFileSync(file, 'utf8')).staleMs
            }
            finally {
                lock.release()
            }
        },
        notGiven: 3_600_000,
        ok: 30,
        zero: THROW,
        invalid: THROW,
        err: Error,
    },
]

describe('unit-numeric-settings', function() {

    after(function() {
        fs.rmSync(SANDBOX, { recursive: true, force: true })
    })

    for (const s of SITES) {
        describe(s.name, function() {
            for (const id of IDS) {
                if (id === 'over-limit' && s.over === 'none') continue
                it(`[${s.name}] ${id}`, async function() {
                    const v = inputOf(id, s)
                    const want = wantOf(id, s)
                    let threw = null
                    let got
                    try {
                        got = await s.run(v)
                    }
                    catch (e) {
                        threw = e
                    }
                    const label = `${s.name} ${id} (input ${typeof v === 'string' ? JSON.stringify(v) : String(v)})`
                    if (want === THROW) {
                        assert.ok(threw instanceof (s.err || ContractError), `應拋 ${(s.err || ContractError).name}:${label};實得 ${threw ? threw.constructor.name + ' ' + threw.message : JSON.stringify(got)}`)
                        // V20:訊息不回顯傳入值(以非固定詞彙之輸入為準:字串 'abc'、'0x10'、數字之文字形)
                        if (typeof v === 'string') assert.ok(!threw.message.includes(`"${v}"`) && !threw.message.includes(`: ${v}`), `訊息回顯了傳入值:${threw.message}`)
                    }
                    else {
                        assert.equal(threw, null, `不應拋錯:${label};${threw?.message}`)
                        assert.equal(got, want, label)
                    }
                })
            }
        })
    }

    describe('retries／retryDelayMs 之實際作用(attemptFetch;有效值之行為釘住)', function() {

        // 一律失敗之來源:數嘗試次數與各次之時間
        const failing = (spec) => {
            const calls = []
            const registry = createFetcherRegistry([{
                id: 'bad',
                role: 'list',
                kinds: ['k'],
                ...spec,
                fetch: async () => {
                    calls.push(Date.now())
                    throw new Error('boom')
                },
            }])
            return { calls, registry }
        }

        it('[retries] 0 或未給＝只試一次;retries:2 試 3 次;數字字串 \'2\' 同 2', async () => {
            for (const [spec, want] of [[{}, 1], [{ retries: 0 }, 1], [{ retries: 2 }, 3], [{ retries: '2' }, 3]]) {
                const { calls, registry } = failing(spec)
                const r = await runListFetch({ sources: [{ id: 's', kind: 'k' }], registry })
                assert.equal(calls.length, want, JSON.stringify(spec))
                assert.equal(r.results[0].ok, false)
                assert.equal(r.results[0].reason, 'fetch-error')
            }
        })

        it('[retryDelayMs] 重試之間確實等待所宣告之毫秒數(2 次重試各等 ≥ 60ms,只斷言下界);0 照常重試至次數用盡', async () => {
            const slow = failing({ retries: 2, retryDelayMs: 60 })
            await runListFetch({ sources: [{ id: 's', kind: 'k' }], registry: slow.registry })
            assert.equal(slow.calls.length, 3)
            // 計時器可能略早於標稱時間 1ms 之內,留 5ms 容差;只斷言下界(上界受負載影響,不斷言)
            assert.ok(slow.calls[1] - slow.calls[0] >= 55, `第 1→2 次間隔 ${slow.calls[1] - slow.calls[0]}ms`)
            assert.ok(slow.calls[2] - slow.calls[1] >= 55, `第 2→3 次間隔 ${slow.calls[2] - slow.calls[1]}ms`)
            const fast = failing({ retries: 2, retryDelayMs: 0 })
            await runListFetch({ sources: [{ id: 's', kind: 'k' }], registry: fast.registry })
            assert.equal(fast.calls.length, 3)
        })

        it('[retries] 不可能無限重試:Infinity、小數、負數、\'0x10\'、逾 count 上限(4294967295)在定義期即拒(ContractError),不會跑成永遠重試', () => {
            for (const v of [Infinity, 1.5, -1, '0x10', 5e9]) {
                assert.throws(() => createFetcherRegistry([{ id: 'x', fetch: async () => [], retries: v }]), ContractError, String(v))
            }
        })
    })

    it('[coverage] 站點表涵蓋全部 26 個數值設定站點(規則帳本 R9 之站點清單須與此表同步)', function() {
        assert.equal(SITES.length, 26)
        assert.equal(new Set(SITES.map((s) => s.name)).size, SITES.length)
    })
})
