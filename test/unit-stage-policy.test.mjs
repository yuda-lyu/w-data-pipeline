// unit-stage-policy.test.mjs — 階段政策:when 之判讀(只認 true／false,非同步與拋錯)、summary 拋錯、定義期檢查(getPolicy)、
//   略過與失敗之原因(rec.reason)、總耗時、父管道時間用盡後之子管道、非 Error 拋出值之訊息
// spec 來源:src/core/definePipeline.mjs 與 defineStage.mjs 之 JSDoc;規則帳本 R9(預算)、R12(布林)、R14(政策欄位)、R17(拋出值之訊息)
// 執行:npx mocha --no-parallel test/unit-stage-policy.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import WDataPipeline from '../src/WDataPipeline.mjs'
import { mkLog, errOf, runInline } from './tools/testKit.mjs'

const { definePipeline, runPipeline, defineStage, ContractError, StageError } = WDataPipeline

const WHEN_MSG = 'invalid return value of stage[s1].when: must be a boolean'

//以指定之 when 跑「s1(受測)、s2(一般段)、s3(always 段)」,記錄各段是否執行與 onStageEnd 收到者
async function runWhen(when, s1 = {}) {
    const ran = []
    const ended = []
    let released = 0
    const p = definePipeline({
        name: 'p',
        lock: () => ({
            ok: true,
            message: '',
            release: () => {
                released++
            }
        }),
        onStageEnd: (info) => {
            ended.push(`${info.name}:${info.status}`)
        },
        stages: [
            { name: 's1', when, run: () => ran.push('s1'), ...s1 },
            { name: 's2', run: () => ran.push('s2') },
            { name: 's3', always: true, run: () => ran.push('s3') },
        ],
    })
    const report = await runPipeline(p)
    return { report, ran, ended, released, rec: report.stages[0] }
}


describe('unit-stage-policy', function() {

    describe('when 只認 true／false(R12)', function() {

        it('[when:async-false] 非同步回 false → skip「條件未成立」,run 未呼叫,不呼叫 onStageEnd', async () => {
            const r = await runWhen(async () => false)
            assert.equal(r.rec.status, 'skip')
            assert.equal(r.rec.reason, '條件未成立')
            assert.equal(r.rec.error, null)
            assert.deepEqual(r.ran, ['s2', 's3'])
            assert.deepEqual(r.ended, ['s2:ok', 's3:ok'])
            assert.equal(r.report.ok, true)
        })

        it('[when:true] 同步與非同步回 true → 照跑(對照)', async () => {
            for (const when of [() => true, async () => true]) {
                const r = await runWhen(when)
                assert.equal(r.rec.status, 'ok')
                assert.deepEqual(r.ran, ['s1', 's2', 's3'])
                assert.equal(r.report.stages.length, 3)
            }
        })

        it('[when:sync-false] 同步回 false → skip,每段恰一筆紀錄(對照)', async () => {
            const r = await runWhen(() => false)
            assert.deepEqual(r.report.stages.map((s) => `${s.step}:${s.name}:${s.status}`), ['1:s1:skip', '2:s2:ok', '3:s3:ok'])
        })

        for (const [label, v] of [['undefined', undefined], ['null', null], ['0', 0], ['1', 1], [`'y'`, 'y'], ['{}', {}]]) {

            it(`[when:非布林 ${label}] onError:'abort' → 本段 fail(contract),後段 skip,always 段照跑,鎖已釋放`, async () => {
                const r = await runWhen(() => v)
                assert.equal(r.rec.status, 'fail')
                assert.equal(r.rec.reason, 'contract')
                assert.ok(r.rec.error instanceof ContractError)
                assert.equal(r.rec.error.message, WHEN_MSG)
                assert.deepEqual(r.ran, ['s3'])
                assert.equal(r.report.stages[1].status, 'skip')
                assert.equal(r.report.stages[1].reason, '前段中止')
                assert.equal(r.report.ok, false)
                assert.ok(r.report.error instanceof StageError)
                assert.equal(r.report.error.message, `階段[s1] 失敗：${WHEN_MSG}`)
                assert.deepEqual(r.ended, ['s1:fail', 's3:ok'])
                assert.equal(r.released, 1)
            })

            it(`[when:非布林 ${label}] onError:'continue' → 本段 fail,後段照跑,report.ok 為 true`, async () => {
                const r = await runWhen(async () => v, { onError: 'continue' })
                assert.equal(r.rec.status, 'fail')
                assert.equal(r.rec.error.message, WHEN_MSG)
                assert.deepEqual(r.ran, ['s2', 's3'])
                assert.equal(r.report.ok, true)
            })
        }

        for (const [kind, boom] of [
            ['同步拋錯', () => {
                throw Object.assign(new Error('db-down'), { code: 'EX' })
            }],
            ['非同步拋錯', async () => {
                throw Object.assign(new Error('db-down'), { code: 'EX' })
            }],
        ]) {

            it(`[when:${kind}] onError:'abort' → runPipeline 不 reject,本段 fail(取錯誤之 code),always 段照跑,鎖已釋放,onStageEnd 收到本段`, async () => {
                const r = await runWhen(boom)
                assert.equal(r.rec.status, 'fail')
                assert.equal(r.rec.reason, 'ex')
                assert.equal(r.rec.error.message, 'db-down')
                assert.deepEqual(r.ran, ['s3'])
                assert.deepEqual(r.ended, ['s1:fail', 's3:ok'])
                assert.equal(r.report.aborted, true)
                assert.equal(r.released, 1)
            })

            it(`[when:${kind}] onError:'continue' → 後段照跑,report.ok 為 true`, async () => {
                const r = await runWhen(boom, { onError: 'continue' })
                assert.equal(r.rec.reason, 'ex')
                assert.deepEqual(r.ran, ['s2', 's3'])
                assert.equal(r.report.ok, true)
            })
        }

        it('[when:always 段之 when 拋錯] 只影響本段,其後之 always 段仍執行', async () => {
            const ran = []
            const report = await runPipeline(definePipeline({
                name: 'p',
                stages: [
                    { name: 'a', always: true, when: () => 'x', run: () => ran.push('a') },
                    { name: 'b', always: true, run: () => ran.push('b') },
                ],
            }))
            assert.deepEqual(ran, ['b'])
            assert.equal(report.stages[0].reason, 'contract')
        })

        it('[when:rejection] 非同步拋錯不留下未處理之 rejection(子行程離開碼 0、標準錯誤為空)', async () => {
            const r = await runInline(`
                const p = WDP.definePipeline({ name: 'p', stages: [{ name: 's1', when: async () => { throw new Error('x') }, run: () => 1 }] })
                const report = await WDP.runPipeline(p)
                await new Promise((r) => setImmediate(r))
                console.log(report.stages[0].status)
            `)
            assert.equal(r.err, '')
            assert.equal(r.code, 0)
            assert.equal(r.out.trim(), 'fail')
        })

        it('[when:次序] 已逾時間預算者仍先評估 when:回 false 者原因為「條件未成立」,回 true 者為「逾時間預算」(對照)', async () => {
            const spin = () => {
                const t = Date.now()
                while (Date.now() - t < 5) { /* 用盡 1 毫秒之預算 */ }
            }
            const report = await runPipeline(definePipeline({
                name: 'p',
                deadlineMs: 1,
                stages: [
                    { name: 'a', always: true, run: spin },
                    { name: 'b', when: () => false, run: () => 1 },
                    { name: 'c', when: () => true, run: () => 1 },
                ],
            }))
            assert.deepEqual(report.stages.map((s) => s.reason), ['', '條件未成立', '逾時間預算'])
        })

        it('[when:已停止] 前段要求停止後,一般段之 when 不評估(對照)', async () => {
            let asked = 0
            const report = await runPipeline(definePipeline({
                name: 'p',
                stages: [
                    { name: 'a', run: () => ({ stop: true, reason: '無新增' }) },
                    {
                        name: 'b',
                        when: () => {
                            asked++
                            return true
                        },
                        run: () => 1
                    },
                ],
            }))
            assert.equal(asked, 0)
            assert.equal(report.stages[1].reason, '已停止：無新增')
        })

        it('[when:this 與引數] 以階段物件為 this、ctx 為引數;評估當下 ctx.stage 尚為前一段(對照)', async () => {
            let got = null
            const st = defineStage({
                name: 'b',
                when: function(ctx) {
                    got = { self: this, stage: ctx.stage, prev: ctx.prev }
                    return true
                },
                run: (ctx) => ctx.stage
            })
            const report = await runPipeline(definePipeline({ name: 'p', stages: [{ name: 'a', run: () => 7 }, st] }))
            assert.equal(got.self, st)
            assert.equal(got.stage, 'a')
            assert.equal(got.prev, 7)
            assert.equal(report.stages[1].result, 'b')
        })

        it('[when:耗時] when 不受 timeoutMs 限制,亦不計入 rec.ms(對照);when 失敗者 rec.ms 為 when 之耗時', async () => {
            const slow = (v) => () => new Promise((resolve) => setTimeout(() => resolve(v), 120))
            const ok = await runPipeline(definePipeline({ name: 'p', stages: [{ name: 'a', timeoutMs: 60, when: slow(true), run: () => 1 }] }))
            assert.equal(ok.stages[0].status, 'ok')
            assert.ok(ok.stages[0].ms < 100, `rec.ms=${ok.stages[0].ms}`)
            const bad = await runPipeline(definePipeline({ name: 'p', stages: [{ name: 'a', when: slow('x'), run: () => 1 }] }))
            assert.equal(bad.stages[0].reason, 'contract')
            assert.ok(bad.stages[0].ms >= 100, `rec.ms=${bad.stages[0].ms}`)
        })

        it('[when:等待中外部中止] when 等待期間外部中止者,回 true 仍以「已中止」略過(對照)', async () => {
            const ac = new AbortController()
            let ran = 0
            const report = await runPipeline(definePipeline({
                name: 'p',
                stages: [{
                    name: 'a',
                    when: async () => {
                        ac.abort()
                        return true
                    },
                    run: () => {
                        ran++
                    }
                }],
            }), { signal: ac.signal })
            assert.equal(ran, 0)
            assert.equal(report.stages[0].reason, '已中止')
        })
    })

    describe('summary 拋錯只記 warn', function() {

        for (const [kind, summary] of [
            ['同步拋錯', () => {
                throw new Error('sum\nboom')
            }],
            ['reject', async () => {
                throw new Error('sum\nboom')
            }],
        ]) {
            it(`[summary:${kind}] 階段維持 ok,後段照跑且 ctx.prev 不變,warn 一則(單行),完成日誌不帶摘要`, async () => {
                const L = mkLog()
                const report = await runPipeline(definePipeline({
                    name: 'p',
                    stages: [{ name: 'a', run: () => 5, summary }, { name: 'b', run: (ctx) => ctx.prev }],
                }), { log: L.log })
                assert.deepEqual(report.stages.map((s) => s.status), ['ok', 'ok'])
                assert.equal(report.stages[1].result, 5)
                assert.equal(report.ok, true)
                assert.deepEqual(L.of('warn'), ['管道[p] 階段[a] 之 summary 拋錯（已忽略，不影響本次執行）：sum boom'])
                assert.equal(L.of('info').filter((m) => /^步驟1 a 完成（\d+\.\ds）$/.test(m)).length, 1)
            })
        }

        it('[summary:截斷] 錯誤訊息逾 200 字者截斷並補 ...', async () => {
            const L = mkLog()
            await runPipeline(definePipeline({
                name: 'p',
                stages: [{
                    name: 'a',
                    run: () => 5,
                    summary: () => {
                        throw new Error('x'.repeat(300))
                    }
                }]
            }), { log: L.log })
            assert.ok(L.of('warn')[0].endsWith(`：${'x'.repeat(200)}...`))
        })

        it('[summary:無法轉字串] 回傳 Symbol 者記 warn,不使階段失敗', async () => {
            const L = mkLog()
            const report = await runPipeline(definePipeline({ name: 'p', stages: [{ name: 'a', run: () => 5, summary: () => Symbol('x') }] }), { log: L.log })
            assert.equal(report.stages[0].status, 'ok')
            assert.equal(L.of('warn').length, 1)
        })

        it('[summary:正常] 同步、非同步、回傳值自帶 summary 者日誌字面不變;空摘要不帶冒號(對照)', async () => {
            const L = mkLog()
            await runPipeline(definePipeline({
                name: 'p',
                stages: [
                    { name: 'a', run: () => 5, summary: (r, ctx) => `得 ${r}/${ctx.stage}` },
                    { name: 'b', run: () => 6, summary: async (r) => `得 ${r}` },
                    { name: 'c', run: () => ({ summary: '自帶' }) },
                    { name: 'd', run: () => 7, summary: () => '' },
                    { name: 'e', run: () => undefined },
                ],
            }), { log: L.log })
            const got = L.of('info').filter((m) => m.startsWith('步驟')).map((m) => m.replace(/（\d+\.\ds）$/, ''))
            assert.deepEqual(got, ['步驟1 a 完成：得 5/a', '步驟2 b 完成：得 6', '步驟3 c 完成：自帶', '步驟4 d 完成', '步驟5 e 完成'])
            assert.deepEqual(L.of('warn'), [])
        })

        it('[summary:onStageEnd] 給 onStageEnd 者不呼叫 summary(對照)', async () => {
            let n = 0
            await runPipeline(definePipeline({
                name: 'p',
                onStageEnd: () => {},
                stages: [{
                    name: 'a',
                    run: () => 5,
                    summary: () => {
                        n++
                    }
                }]
            }))
            assert.equal(n, 0)
        })

        it('[summary:子管道] 預設為「n/m 段完成」,自訂者收到子管道之 report(對照)', async () => {
            const L = mkLog()
            const stages = [{ name: 'x', run: () => 1 }, { name: 'y', when: () => false, run: () => 1 }]
            await runPipeline(definePipeline({
                name: 'p',
                stages: [
                    definePipeline({ name: 'in1', log: mkLog().log, stages }),
                    definePipeline({ name: 'in2', log: mkLog().log, stages, summary: (r) => `${r.name}:${r.stages.length}` }),
                ],
            }), { log: L.log })
            const got = L.of('info').filter((m) => m.startsWith('步驟')).map((m) => m.replace(/（\d+\.\ds）$/, ''))
            assert.deepEqual(got, ['步驟1 in1 完成：1/2 段完成', '步驟2 in2 完成：in2:2'])
        })
    })

    describe('定義期檢查:defineStage 與 definePipeline 同一份(R14)', function() {

        const entries = [
            ['defineStage', 'stage[x]', (over) => defineStage({ name: 'x', run: () => 1, ...over })],
            ['definePipeline', 'pipeline[x]', (over) => definePipeline({ name: 'x', stages: [{ name: 'a', run: () => 1 }], ...over })],
        ]
        const BAD = {
            onError: [['contine', '', 0, false, 1, 'x', {}, true], `must be 'abort' or 'continue'`],
            always: [['contine', '', 0, 'false', 1, 'x', {}], 'must be a boolean'],
            when: [['contine', '', 0, 'false', 1, 'x', {}, false], 'must be a function'],
            summary: [['contine', '', 0, 'false', 1, 'x', {}, false], 'must be a function'],
        }

        for (const [fnName, where, make] of entries) {

            for (const [field, [values, rule]] of Object.entries(BAD)) {
                it(`[policy:${fnName}.${field}] 無效值 ${values.length} 種皆拋 ContractError,訊息逐字且不含傳入值`, () => {
                    for (const v of values) {
                        assert.throws(() => make({ [field]: v }), (e) => {
                            assert.ok(e instanceof ContractError)
                            assert.equal(e.message, `invalid ${where}.${field}: ${rule}`)
                            return true
                        }, `${field}=${JSON.stringify(v)}`)
                    }
                })
            }

            it(`[policy:${fnName}] undefined 與 null 皆取預設`, () => {
                for (const v of [undefined, null]) {
                    const st = make({ onError: v, always: v, when: v, summary: v })
                    assert.equal(st.onError, 'abort')
                    assert.equal(st.always, false)
                    assert.equal(st.when, null)
                    if (fnName === 'defineStage') assert.equal(st.summary, null)
                    else assert.equal(st.summary({ stages: [{ status: 'ok' }, { status: 'skip' }] }), '1/2 段完成')
                }
            })

            it(`[policy:${fnName}] 有效值原樣(對照)`, () => {
                const when = () => true
                const summary = () => 's'
                const st = make({ onError: 'continue', always: true, when, summary })
                assert.equal(st.onError, 'continue')
                assert.equal(st.always, true)
                assert.equal(st.when, when)
                assert.equal(st.summary, summary)
                assert.equal(make({ onError: 'abort', always: false }).always, false)
            })
        }
    })

    describe('父管道時間用盡後之子管道(R9)', function() {

        const useUp = () => {
            const t = Date.now()
            while (Date.now() - t < 5) { /* 用盡 1 毫秒之預算 */ }
        }

        it('[deadline:always 子管道] 剩餘為 0 而非不設限:其非 always 段以「逾時間預算」略過,always 段照跑', async () => {
            const seen = []
            const inner = definePipeline({
                name: 'in',
                always: true,
                stages: [
                    { name: 'work', run: () => seen.push('work') },
                    { name: 'tidy', always: true, run: (ctx) => seen.push(`tidy:${ctx.remainingMs()}:${ctx.expired()}`) },
                ],
            })
            const report = await runPipeline(definePipeline({ name: 'p', deadlineMs: 1, stages: [{ name: 'a', always: true, run: useUp }, inner] }))
            assert.deepEqual(seen, ['tidy:0:true'])
            assert.equal(report.stages[1].result.stages[0].reason, '逾時間預算')
        })

        it('[deadline:自訂較長] 子管道自訂較長預算者亦不得放寬父管道之 0', async () => {
            let left = null
            const inner = definePipeline({
                name: 'in',
                always: true,
                deadlineMs: 60000,
                stages: [{
                    name: 'tidy',
                    always: true,
                    run: (ctx) => {
                        left = ctx.remainingMs()
                    }
                }]
            })
            await runPipeline(definePipeline({ name: 'p', deadlineMs: 1, stages: [{ name: 'a', always: true, run: useUp }, inner] }))
            assert.equal(left, 0)
        })

        it('[deadline:略過之紀錄] 時間用盡與外部中止而略過者各記一則 warn,字面逐字;兩者並存時原因為「已中止」', async () => {
            const run = async (abort, spend) => {
                const L = mkLog()
                const ac = new AbortController()
                const report = await runPipeline(definePipeline({
                    name: 'p',
                    deadlineMs: spend ? 1 : 0,
                    stages: [
                        {
                            name: 'a',
                            always: true, // 預算只有 1 毫秒:一般段可能於開工前即已用盡而被略過,便不會執行 abort,且多一則警告
                            run: () => {
                                if (abort) ac.abort()
                                if (spend) useUp()
                            }
                        },
                        { name: 'b', run: () => 1 },
                    ]
                }), { log: L.log, signal: ac.signal })
                return [report.stages[1].status, report.stages[1].reason, L.of('warn')]
            }
            assert.deepEqual(await run(false, true), ['skip', '逾時間預算', ['管道[p] 階段[b] 略過：逾時間預算']])
            assert.deepEqual(await run(true, false), ['skip', '已中止', ['管道[p] 階段[b] 略過：已中止']])
            assert.deepEqual(await run(true, true), ['skip', '已中止', ['管道[p] 階段[b] 略過：已中止']])
            assert.deepEqual(await run(false, false), ['ok', '', []])
        })

        it('[deadline:0 為不設限] 公開之 deadlineMs 給 0(頂層選項、管道、父皆未設)仍為不設限(對照)', async () => {
            const left = []
            const inner = definePipeline({ name: 'in', deadlineMs: 0, stages: [{ name: 'x', run: (ctx) => left.push(ctx.remainingMs()) }] })
            await runPipeline(definePipeline({ name: 'p', deadlineMs: 0, stages: [{ name: 'a', run: (ctx) => left.push(ctx.remainingMs()) }, inner] }), { deadlineMs: 0 })
            assert.deepEqual(left, [Infinity, Infinity])
        })
    })

    describe('階段紀錄之 reason 與 ms', function() {

        const reasonOf = async (run, opt = {}) => {
            const report = await runPipeline(definePipeline({ name: 'p', stages: [{ name: 'a', run, ...opt.stage }] }), { signal: opt.signal })
            return report.stages[0].reason
        }
        const fail = (o) => () => {
            throw o
        }

        it('[reason:中止] 拋出 name 為 AbortError 者為 aborted:throwIfAborted()、timers/promises、自製 AbortError(code 為數字或字串皆同)', async () => {
            const ac = new AbortController()
            assert.equal(await reasonOf((ctx, { signal }) => {
                ac.abort()
                signal.throwIfAborted()
            }, { signal: ac.signal }), 'aborted')
            const dead = AbortSignal.abort()
            assert.equal(await reasonOf(() => sleep(1000, null, { signal: dead })), 'aborted')
            assert.equal(await reasonOf(fail(Object.assign(new Error('x'), { name: 'AbortError' }))), 'aborted')
        })

        it('[reason:code] 逾時為 timeout;code 為非空字串者取其小寫;code 為數字、空字串、物件或沒有者為 error', async () => {
            assert.equal(await reasonOf(() => new Promise(() => {}), { stage: { timeoutMs: 10 } }), 'timeout')
            assert.equal(await reasonOf(fail(Object.assign(new Error('x'), { code: 'TIMEOUT', name: 'AbortError' }))), 'timeout')
            assert.equal(await reasonOf(fail(Object.assign(new Error('x'), { code: 'ECONNRESET' }))), 'econnreset')
            for (const code of [429, 0, '', {}, null, undefined]) assert.equal(await reasonOf(fail(Object.assign(new Error('x'), { code }))), 'error')
            for (const v of ['text', undefined, null, 5]) assert.equal(await reasonOf(fail(v)), 'error')
        })

        it('[reason:日誌] 數字 code 之失敗照常記錄並跑完 always 段', async () => {
            const L = mkLog()
            const report = await runPipeline(definePipeline({
                name: 'p',
                stages: [{ name: 'a', onError: 'continue', run: fail(Object.assign(new Error('busy'), { code: 429 })) }, { name: 'b', always: true, run: () => 1 }]
            }), { log: L.log })
            assert.deepEqual(L.of('warn'), ['管道[p] 階段[a] 失敗（error），續跑後段：busy'])
            assert.deepEqual(report.stages.map((x) => x.status), ['fail', 'ok'])
            assert.equal(report.ok, true)
        })

        it('[ms] report.ms 大於 0 且不小於各段 ms 之和;onEnd 收到者即為最後值', async () => {
            let atEnd = null
            const report = await runPipeline(definePipeline({
                name: 'p',
                onEnd: (r) => {
                    atEnd = r.ms
                },
                stages: [{ name: 'a', run: () => sleep(15) }, { name: 'b', onError: 'continue', run: () => sleep(15).then(fail(new Error('x'))) }]
            }))
            const sum = report.stages.reduce((a, x) => a + x.ms, 0)
            assert.ok(sum > 0)
            assert.ok(report.ms >= sum, `${report.ms} < ${sum}`)
            assert.equal(atEnd, report.ms)
        })
    })

    describe('非 Error 之拋出值不遺失訊息(R17)', function() {

        const throwing = (v) => () => {
            throw v
        }

        it('[message:階段] throw 字串、數字、物件、undefined、無原型物件:rec.error 為原值,StageError 與日誌皆有文字', async () => {
            const cases = [
                ['HTTP 429', 'HTTP 429'],
                [429, '429'],
                [{ message: 'm1' }, 'm1'],
                [{ code: 'Z' }, '{"code":"Z"}'],
                [undefined, 'undefined'],
                [new Error(''), 'Error'],
                [Object.assign(Object.create(null), { message: '' }), '未知原因'],
            ]
            for (const [v, text] of cases) {
                const L = mkLog()
                const report = await runPipeline(definePipeline({ name: 'p', stages: [{ name: 'a', run: throwing(v) }] }), { log: L.log })
                assert.equal(report.stages[0].error, v)
                assert.equal(report.error.message, `階段[a] 失敗：${text}`)
                assert.equal(L.of('error').length, 1)
            }
        })

        it('[message:日誌] throw 字串者:中止與續跑兩則日誌、鉤子拋錯、取鎖失敗、釋放失敗皆帶原文', async () => {
            const run = async (spec) => {
                const L = mkLog()
                await runPipeline(definePipeline({ name: 'p', stages: [{ name: 'a', run: () => 1 }], ...spec }), { log: L.log })
                return [...L.of('warn'), ...L.of('error')]
            }
            assert.deepEqual(await run({ stages: [{ name: 'a', run: throwing('T1') }] }), ['管道[p] 階段[a] 失敗（error），中止：T1'])
            assert.deepEqual(await run({ stages: [{ name: 'a', onError: 'continue', run: throwing('T2') }] }), ['管道[p] 階段[a] 失敗（error），續跑後段：T2'])
            assert.deepEqual(await run({ onStart: throwing('T3') }), ['管道[p] 生命週期鉤子[onStart] 拋錯（已忽略，不影響本次執行）：T3'])
            assert.deepEqual(await run({ lock: throwing('T4') }), ['管道[p] 取得執行鎖失敗：T4'])
            assert.deepEqual(await run({ lock: () => ({ ok: true, release: throwing('T5') }) }), ['管道[p] 釋放執行鎖失敗：T5'])
        })

        it('[message:Error 照舊] 拋 Error 者:日誌含堆疊(對照)', async () => {
            const L = mkLog()
            await runPipeline(definePipeline({ name: 'p', stages: [{ name: 'a', run: throwing(new Error('E1')) }] }), { log: L.log })
            assert.match(L.of('error')[0], /^管道\[p\] 階段\[a\] 失敗（error），中止：Error: E1 at /)
        })
    })

    describe('runPipeline 直接執行單一階段', function() {

        it('[single] 第二參數帶 signal(可解構);給 AbortSignal 者為該 signal,未給或非 AbortSignal 者為未中止之 AbortSignal;失敗照拋,不套 when', async () => {
            const ac = new AbortController()
            const st = defineStage({ name: 'a', when: () => false, run: (ctx, { signal }) => signal })
            assert.equal(await runPipeline(st, { signal: ac.signal }), ac.signal)
            for (const opt of [undefined, null, { signal: { aborted: true } }]) {
                const s = await runPipeline(st, opt)
                assert.ok(s instanceof AbortSignal)
                assert.equal(s.aborted, false)
            }
            const err = new Error('T6')
            const bad = defineStage({
                name: 'a',
                run: () => {
                    throw err
                }
            })
            assert.equal(await errOf(() => runPipeline(bad)), err)
        })
    })
})
