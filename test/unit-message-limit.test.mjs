// unit-message-limit.test.mjs — 外來錯誤訊息於日誌與結果之長度上限:逾上限者截斷並補 ...,未逾者不截
// spec 來源:src/core/definePipeline.mjs、src/fetch/runListFetch.mjs、runDetailFetch.mjs 之 JSDoc;規則帳本 R7、R17
// 執行:npx mocha --no-parallel test/unit-message-limit.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import WDataPipeline from '../src/WDataPipeline.mjs'
import { mkLog } from './tools/testKit.mjs'

const { definePipeline, runPipeline, createFetcherRegistry, runListFetch, runDetailFetch } = WDataPipeline

//每一字皆與前後不同(以序號組成),多截或少截一字皆看得出
const LONG = Array.from({ length: 400 }, (v, k) => String(k).padStart(3, '0')).join('')
const cut = (n) => `${LONG.slice(0, n)}...`
const throwing = (v) => () => {
    throw v
}


describe('unit-message-limit', function() {

    describe('管道之日誌', function() {

        const run = async (spec) => {
            const L = mkLog()
            const report = await runPipeline(definePipeline({ name: 'p', stages: [{ name: 'a', run: () => 1 }], ...spec }), { log: L.log })
            return { lines: [...L.of('warn'), ...L.of('error')], report }
        }

        it('[limit:管道] 鉤子、取鎖、釋放、續跑為 200 字;中止為 500 字', async () => {
            const cases = [
                [{ onStart: throwing(LONG) }, `管道[p] 生命週期鉤子[onStart] 拋錯（已忽略，不影響本次執行）：${cut(200)}`],
                [{ lock: throwing(LONG) }, `管道[p] 取得執行鎖失敗：${cut(200)}`],
                [{ lock: () => ({ ok: true, release: throwing(LONG) }) }, `管道[p] 釋放執行鎖失敗：${cut(200)}`],
                [{ stages: [{ name: 'a', onError: 'continue', run: throwing(LONG) }] }, `管道[p] 階段[a] 失敗（error），續跑後段：${cut(200)}`],
                [{ stages: [{ name: 'a', run: throwing(LONG) }] }, `管道[p] 階段[a] 失敗（error），中止：${cut(500)}`],
                [{ stages: [{ name: 'a', run: () => 1, summary: throwing(LONG) }] }, `管道[p] 階段[a] 之 summary 拋錯（已忽略，不影響本次執行）：${cut(200)}`],
            ]
            for (const [spec, want] of cases) assert.deepEqual((await run(spec)).lines, [want])
        })

        it('[limit:子管道] 子管道失敗者,父層只記其訊息(300 字)而不記堆疊;結果保留子管道之 report(對照)', async () => {
            const L = mkLog()
            const inner = definePipeline({ name: 'in', log: mkLog().log, stages: [{ name: 'a', run: throwing(LONG) }] })
            const report = await runPipeline(definePipeline({ name: 'out', stages: [inner] }), { log: L.log })
            const msg = `管道[in] 失敗：階段[a] 失敗：${LONG}`
            assert.deepEqual(L.of('error'), [`管道[out] 階段[in] 失敗（pipeline），中止：${msg.slice(0, 300)}...`])
            assert.equal(report.stages[0].result.name, 'in')
            assert.equal(report.stages[0].result.stages[0].error, LONG)
        })
    })

    describe('抓取之結果與日誌', function() {

        it('[limit:runListFetch] 結果之 message 為 300 字;日誌為 200 字;onSource 收到者與結果相同', async () => {
            const L = mkLog()
            const got = []
            const registry = createFetcherRegistry([
                { id: 'bad', kinds: ['bad'], fetch: throwing(LONG) },
                { id: 'ok', kinds: ['ok'], fetch: async () => [{ url: 'http://a.com' }] },
            ])
            const r = await runListFetch({
                sources: [{ id: 's1', kind: 'bad' }, { id: 's2', kind: 'ok' }],
                registry,
                log: L.log,
                filter: throwing(LONG),
                onSource: (x) => {
                    got.push(x.message)
                    throw LONG
                },
            })
            assert.deepEqual(r.results.map((x) => x.message), [cut(300), cut(300)])
            assert.deepEqual(got, [cut(300), cut(300)])
            assert.deepEqual(L.of('warn'), [`來源[s1] 抓取失敗（fetch-error）：${cut(200)}`, `來源[s2] 抓取失敗：${cut(200)}`])
            assert.deepEqual(L.of('error'), ['s1', 's2'].map((k) => `來源[${k}] 的 onSource 回調失敗（統計未寫回）：${cut(200)}`))
        })

        it('[limit:runDetailFetch] 結果之 message 為 300 字;日誌為 120 與 200 字;標籤為 40 字', async () => {
            const L = mkLog()
            const got = []
            const trap = {
                ok: true,
                get text() {
                    throw LONG
                }
            }
            const registry = createFetcherRegistry([
                { id: 'bad', role: 'detail', kinds: ['bad'], fetch: throwing(LONG) },
                { id: 'trap', role: 'detail', kinds: ['trap'], fetch: async () => trap },
            ])
            const r = await runDetailFetch({
                items: [{ title: LONG, kind: 'bad' }, { url: LONG, kind: 'trap' }],
                registry,
                log: L.log,
                onItem: (x) => {
                    got.push(x.message)
                    throw LONG
                },
            })
            assert.deepEqual(r.results.map((x) => x.message), [cut(300), cut(300)])
            assert.deepEqual(got, [cut(300), cut(300)])
            assert.deepEqual(L.of('warn'), [`內文[${cut(40)}] 失敗（fetch-error：${cut(120)}）`, `內文[${cut(40)}] 失敗：${cut(200)}`])
            assert.deepEqual(L.of('error'), [0, 1].map(() => `內文[${cut(40)}] 的 onItem 回調失敗（狀態未寫回）：${cut(200)}`))
        })
    })
})
