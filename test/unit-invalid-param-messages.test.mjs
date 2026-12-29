// unit-invalid-param-messages.test.mjs — 無效參數之處置:不外流內部 TypeError、訊息為 V19 形式(invalid <name>: must be <種類>)且不回顯傳入值(V20)
// 範圍:程式端給定之 id／名稱可入訊息;資料(來源名稱、網址、項目標題)與傳入之路徑／值不可入訊息。
// 不改者(規則帳本 R5 之字面值綁定):鎖檔與日誌之既定訊息(需要 file／root／{ dir, clock }…),於本檔以 [R5-pin] 釘住。
// 本檔只經公開面取用,可對修前之 src 原樣重跑(先紅後綠之證據)。
// 執行:npx mocha --no-parallel test/unit-invalid-param-messages.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import WDataPipeline from '../src/WDataPipeline.mjs'

const {
    defineFetcher, defineStage, definePipeline, runPipeline, createContext, createFetcherRegistry, runListFetch, runDetailFetch,
    normalizeItem, normalizeItems, normalizeContent, createSeenStore, normalizeUrl, deadlineMsOf,
    openCollection, createLogger, createRunLogger, acquireLock, inspectLock, ContractError,
} = WDataPipeline

const SANDBOX = './test/_tmp/unit-invalid-param-messages'
const SECRET = 'ZZ-secret-ZZ'

// 取拋出之錯誤(同步)
const catchSync = (fn) => {
    try {
        fn()
    }
    catch (e) {
        return e
    }
    return null
}
// 取拋出之錯誤(非同步)
const catchAsync = async (fn) => {
    try {
        await fn()
    }
    catch (e) {
        return e
    }
    return null
}

describe('unit-invalid-param-messages', function() {

    after(function() {
        fs.rmSync(SANDBOX, { recursive: true, force: true })
    })

    describe('P3-a:不外流內部 TypeError', function() {

        it('[P3-red] createLogger:clock 缺 stamp8() → 固定詞彙之 Error(不是 "clock.stamp8 is not a function" 之 TypeError)', () => {
            const e = catchSync(() => createLogger('n', { dir: `${SANDBOX}/log`, clock: { iso8: () => 'x' } }))
            assert.ok(e, '應拋錯')
            assert.equal(e.constructor, Error, `不應是 ${e.constructor.name}`)
            assert.equal(e.message, 'invalid opt.clock.stamp8: must be a function')
        })

        it('[P3-red] createLogger:stamp8() 回傳非字串 → 固定詞彙之 Error(不是 "now.slice is not a function" 之 TypeError)', () => {
            for (const bad of [123, null, undefined, {}, '']) {
                const e = catchSync(() => createLogger('n', { dir: `${SANDBOX}/log`, clock: { stamp8: () => bad, iso8: () => 'x' } }))
                assert.ok(e, `應拋錯:${String(bad)}`)
                assert.equal(e.constructor, Error, `不應是 ${e.constructor.name}:${String(bad)}`)
                assert.equal(e.message, 'invalid opt.clock.stamp8(): must return a non-empty string')
            }
        })

        it('[P3-red] createLogger:dir 非字串(如數字)→ 訊息指向 { dir, clock }(不是誤導之 createRunLogger 需要 root)', () => {
            const e = catchSync(() => createLogger('n', { dir: 123, clock: { stamp8: () => '20261222', iso8: () => 'x' } }))
            assert.ok(e)
            assert.equal(e.message, 'createLogger 需要 { dir, clock }')
        })

        it('[P3-red] mapLimit:opt 為 null 不得拋內部 TypeError(視同未給,照常處理)', async () => {
            const r = await WDataPipeline.mapLimit([1, 2], async (x) => x * 2, null)
            assert.deepEqual(r.map((x) => x.value), [2, 4])
        })

        it('[P3-red] resolveKeyOf:無原型物件(Object.create(null))→ ContractError(不是 "Cannot convert object to primitive value" 之 TypeError)', () => {
            const e = catchSync(() => WDataPipeline.resolveKeyOf(Object.create(null)))
            assert.ok(e instanceof ContractError, e && e.constructor.name)
        })
    })

    describe('P3-b:傳入之路徑／值／網址／資料不入訊息(V20),訊息為 V19 形式', function() {

        it('[P3-red] openCollection:path 非字串 → invalid opt.path;不回顯傳入值', () => {
            const WOrm = () => ({ close: async () => {} })
            for (const v of [4242, '', '   ', null, undefined, {}, `a${'\u0000'}b`]) {
                const e = catchSync(() => openCollection({ WOrm, path: v, db: 'd', cl: 'c' }))
                assert.ok(e instanceof ContractError, `path=${JSON.stringify(v)}`)
                assert.match(e.message, /^invalid opt\.path: must be a (non-empty|non-blank) string$|^invalid opt\.path: must not contain a NUL character$/, `path=${JSON.stringify(v)}:${e.message}`)
                assert.ok(!e.message.includes('4242'), '訊息回顯了傳入值')
            }
        })

        it('[P3-red] openCollection:db／cl 須為單一名稱(不含路徑分隔、不為 . 與 ..、非純空白、非空字串);訊息為 V19 且不回顯', () => {
            const WOrm = () => ({ close: async () => {} })
            for (const [key, v] of [['db', `${SECRET}/x`], ['db', `..`], ['db', '   '], ['db', ''], ['db', 7], ['cl', `a\\${SECRET}`], ['cl', '.'], ['cl', ' '], ['cl', undefined], ['cl', 'a:b']]) {
                const opt = { WOrm, path: './x', db: 'd', cl: 'c', [key]: v }
                const e = catchSync(() => openCollection(opt))
                assert.ok(e instanceof ContractError, `${key}=${JSON.stringify(v)}`)
                assert.ok(e.message.startsWith(`invalid opt.${key}: must be `), `${key}=${JSON.stringify(v)}:${e.message}`)
                assert.ok(!e.message.includes(SECRET), '訊息回顯了傳入值')
            }
        })

        it('[P3-pin] openCollection:合法之 path／db／cl 照常開啟;保留名 cl 與缺 WOrm 之既有訊息不變', () => {
            const WOrm = () => ({ close: async () => {} })
            const col = openCollection({ WOrm, path: './x', db: 'wdp', cl: 'docs' })
            assert.equal(col.cl, 'docs')
            assert.throws(() => openCollection({ WOrm, path: './x', db: 'd', cl: '__wdp_probe__' }), /保留名/)
            assert.throws(() => openCollection({ path: './x', db: 'd', cl: 'c' }), /WOrm（ORM 建構函數）必填/)
        })

        it('[P3-pin] createSeenStore:collection 與 lmdb 皆未給 → ContractError 與既有訊息,不是內部 TypeError', () => {
            for (const opt of [{}, { lmdb: null }, { collection: null, lmdb: undefined }]) {
                const e = catchSync(() => createSeenStore({ keyOf: 'raw', ...opt }))
                assert.ok(e instanceof ContractError, `${e?.name}: ${e?.message}`)
                assert.equal(e.message, 'createSeenStore 需要 collection 或 lmdb 其中之一')
            }
        })

        it('[P3-red] runListFetch(strictUnhandled):未處理來源之錯誤訊息只列索引與已註冊抓取器,不含來源名稱與網址', async () => {
            const registry = createFetcherRegistry([{ id: 'l', role: 'list', kinds: ['k'], fetch: async () => [] }])
            const sources = [
                { id: 's0', kind: 'k', name: 'ok-source' },
                { id: 's1', kind: 'nope', name: SECRET, url: `https://${SECRET}.example/x` },
            ]
            const e = await catchAsync(() => runListFetch({ sources, registry }))
            assert.ok(e instanceof ContractError)
            assert.equal(e.message, 'invalid opt.sources: every source must be handled by a registered fetcher (unhandled index: 1; registered: l(list:k))')
            assert.ok(!e.message.includes(SECRET))
        })

        it('[P3-red] runDetailFetch(strictUnhandled):未處理項目之錯誤訊息只列索引與已註冊抓取器,不含標題與網址', async () => {
            const registry = createFetcherRegistry([{ id: 'd', role: 'detail', kinds: ['k'], fetch: async () => ({ ok: true, text: 'x' }) }])
            const items = [
                { url: 'https://example.com/ok', kind: 'k' },
                { url: `https://${SECRET}.example/x`, title: SECRET, kind: 'nope' },
            ]
            const e = await catchAsync(() => runDetailFetch({ items, registry }))
            assert.ok(e instanceof ContractError)
            assert.equal(e.message, 'invalid opt.items: every item must be handled by a registered detail fetcher (unhandled index: 1; registered: d(detail:k))')
            assert.ok(!e.message.includes(SECRET))
        })

        it('[P3-red] normalizeItem:非 http(s) 網址之失敗原因不含該網址(raw 仍原樣帶回供呼叫端自行檢視)', () => {
            const raw = { url: `ftp://${SECRET}.example/x`, title: 't' }
            const r = normalizeItem(raw)
            assert.equal(r.ok, false)
            assert.equal(r.reason, 'invalid url: must be an http or https URL')
            assert.equal(r.raw, raw)
            const { invalid } = normalizeItems([raw, { url: 'https://example.com/ok' }])
            assert.equal(invalid.length, 1)
            assert.ok(!invalid[0].reason.includes(SECRET))
        })

        it('[P3-red] defineFetcher／defineStage:role／onError 無效之訊息為 V19 且不回顯傳入值;程式給定之 id／名稱可入訊息', () => {
            const e1 = catchSync(() => defineFetcher({ id: 'fx', role: `${SECRET}`, fetch: () => [] }))
            assert.ok(e1 instanceof ContractError)
            assert.equal(e1.message, 'invalid fetcher[fx].role: must be \'list\' or \'detail\'')
            const e2 = catchSync(() => defineStage({ name: 'sx', run: () => 1, onError: `${SECRET}` }))
            assert.ok(e2 instanceof ContractError)
            assert.equal(e2.message, 'invalid stage[sx].onError: must be \'abort\' or \'continue\'')
        })

        it('[P3-red] defineFetcher／defineStage:數值欄位無效之訊息為 V19 且不回顯傳入值', () => {
            const e1 = catchSync(() => defineFetcher({ id: 'fx', fetch: () => [], timeoutMs: 987654321.5 }))
            assert.ok(e1 instanceof ContractError)
            assert.equal(e1.message, 'invalid fetcher[fx].timeoutMs: must be an integer from 0 to 2147483647 (milliseconds, 0 means no limit)')
            const e2 = catchSync(() => defineStage({ name: 'sx', run: () => 1, timeoutMs: '9876abc' }))
            assert.ok(e2 instanceof ContractError)
            assert.equal(e2.message, 'invalid stage[sx].timeoutMs: must be an integer from 0 to 2147483647 (milliseconds, 0 means no limit)')
            assert.ok(!e1.message.includes('987654321') && !e2.message.includes('9876abc'))
        })
    })

    describe('P3-c:鎖檔與日誌之既定訊息(規則帳本 R5 字面值綁定,不得改動)', function() {

        it('[R5-pin] inspectLock／acquireLock:file 非有效字串 → 既定訊息(需要 file),含 NUL 之路徑同樣以此訊息拒收而不外流 fs 之內部錯誤(其訊息帶路徑)', () => {
            for (const bad of [undefined, null, '', 123, {}, `a${'\u0000'}b`]) {
                const e1 = catchSync(() => inspectLock(bad))
                assert.equal(e1 && e1.message, 'inspectLock 需要 file（鎖檔路徑字串）', JSON.stringify(bad))
                const e2 = catchSync(() => acquireLock(bad))
                assert.equal(e2 && e2.message, 'acquireLock 需要 file（鎖檔路徑字串）', JSON.stringify(bad))
            }
        })

        it('[path:純空白] 鎖檔與日誌根目錄之路徑為純空白,或其中一段為純空白者,以同一既定訊息拒收,且不建任何檔案或資料夾;名稱中間含空白者可用(對照)', () => {
            const clock = { stamp8: () => '20261222123456', iso8: () => 'T' }
            // 相對路徑以工作目錄為準:先切到專用之空夾,未擋下者只會寫在該夾內
            const base = path.resolve(`${SANDBOX}/blank`)
            fs.mkdirSync(base, { recursive: true })
            const cwd = process.cwd()
            process.chdir(base)
            let made = []
            const got = []
            const want = []
            try {
                for (const bad of [' ', '   ', '　', '\t', 'x/ /y', './　']) {
                    got.push([bad, ...[
                        () => inspectLock(bad),
                        () => acquireLock(bad).release(),
                        () => createRunLogger({ root: bad, getISO: () => 'T' }),
                        () => createLogger('n', { dir: bad, clock, echo: false }),
                    ].map((fn) => catchSync(fn)?.message)])
                    want.push([bad, 'inspectLock 需要 file（鎖檔路徑字串）', 'acquireLock 需要 file（鎖檔路徑字串）', 'createRunLogger 需要 root', 'createLogger 需要 { dir, clock }'])
                }
                made = fs.readdirSync(base)

                const lock = acquireLock('a b/ c.lock')
                assert.equal(lock.ok, true)
                assert.deepEqual(lock.release(), { ok: true, message: '' })
                assert.ok(fs.statSync(path.dirname(createLogger('n', { dir: 'log dir', clock, echo: false }).file)).isDirectory())
            }
            finally {
                process.chdir(cwd)
                // Windows 上名稱為空白者,須以 \\?\ 起首之路徑才刪得掉
                for (const x of fs.readdirSync(base)) fs.rmSync(process.platform === 'win32' ? `\\\\?\\${base}\\${x}` : path.join(base, x), { recursive: true, force: true })
            }
            assert.deepEqual(got, want)
            assert.deepEqual(made, [])
        })

        it('[R5-pin] createRunLogger／createLogger:既定訊息不變(需要 root／getISO／name／{ dir, clock });root 含 NUL 亦於建立時拒收', () => {
            assert.throws(() => createRunLogger({}), /^Error: createRunLogger 需要 root$/)
            assert.throws(() => createRunLogger({ root: 123, getISO: () => 'x' }), /^Error: createRunLogger 需要 root$/)
            assert.throws(() => createRunLogger({ root: `a${'\u0000'}b`, getISO: () => 'x' }), /^Error: createRunLogger 需要 root$/)
            assert.throws(() => createRunLogger({ root: './x' }), /^Error: createRunLogger 需要 getISO（時區錨定之時間戳函數）$/)
            assert.throws(() => createLogger(''), /^Error: createLogger 需要 name（日誌名）$/)
            assert.throws(() => createLogger('n', {}), /^Error: createLogger 需要 \{ dir, clock \}$/)
        })

        it('[R5-pin] createLogger:合法 clock 照常建立、落檔(檔名 {dir}/{day}/{stamp}-{name}.log、行首 [ISO] LEVEL)', () => {
            const lg = createLogger('run', { dir: `${SANDBOX}/log`, echo: false, clock: { stamp8: () => '20261222123456', iso8: () => '2026-12-22T12:34:56+08:00' } })
            lg.info('hello')
            lg.warn('w')
            lg.error('e')
            assert.ok(lg.file.replace(/\\/g, '/').endsWith('/20261222/20261222123456-run.log'), lg.file)
            const lines = fs.readFileSync(lg.file, 'utf8').split('\n').filter(Boolean)
            assert.deepEqual(lines, ['[2026-12-22T12:34:56+08:00] INFO  hello', '[2026-12-22T12:34:56+08:00] WARN  w', '[2026-12-22T12:34:56+08:00] ERROR e'])
        })
    })

    describe('P3-d:持鎖行程存亡之判定取 wsemi isPidAlive(無法判定一律視為存活,不把他行程之鎖當殘留而搶走)', function() {

        it('[P3-red] 他行程 pid 之存亡無法判定(process.kill 回 EACCES 之類非 ESRCH 錯誤)→ 視為存活:state held', () => {
            fs.mkdirSync(SANDBOX, { recursive: true })
            const file = `${SANDBOX}/undecidable.lock`
            fs.writeFileSync(file, JSON.stringify({ pid: 4242424, at: Date.now(), staleMs: 3_600_000, nonce: 'n' }))
            const orig = process.kill
            process.kill = (pid, sig) => {
                if (pid === 4242424) {
                    const e = new Error('simulated')
                    e.code = 'EACCES'
                    throw e
                }
                return orig.call(process, pid, sig)
            }
            try {
                const s = inspectLock(file)
                assert.equal(s.state, 'held')
                assert.equal(s.alive, true)
                const r = acquireLock(file)
                assert.equal(r.ok, false, '無法判定者不可搶走他行程之鎖')
            }
            finally {
                process.kill = orig
                fs.rmSync(file, { force: true })
            }
        })

        it('[P3-pin] 持鎖行程確定已不存在(ESRCH)→ dead,可接管;存活之他行程(父行程)→ held', () => {
            fs.mkdirSync(SANDBOX, { recursive: true })
            const file = `${SANDBOX}/pid-states.lock`
            const orig = process.kill
            try {
                fs.writeFileSync(file, JSON.stringify({ pid: 4242424, at: Date.now(), staleMs: 3_600_000, nonce: 'n' }))
                process.kill = (pid, sig) => {
                    if (pid === 4242424) {
                        const e = new Error('no such process')
                        e.code = 'ESRCH'
                        throw e
                    }
                    return orig.call(process, pid, sig)
                }
                assert.equal(inspectLock(file).state, 'dead')
                process.kill = orig
                fs.writeFileSync(file, JSON.stringify({ pid: process.ppid, at: Date.now(), staleMs: 3_600_000, nonce: 'n' }))
                assert.equal(inspectLock(file).state, 'held')
            }
            finally {
                process.kill = orig
                fs.rmSync(file, { force: true })
            }
        })
    })

    describe('P3-e:opt 須為一般物件(規格 V4):陣列、類別實例、Map 等視為未給(不讀其屬性)', function() {

        class Opts {
            constructor(o) {
                Object.assign(this, o)
            }
        }
        const nullProto = (o) => Object.assign(Object.create(null), o)
        const clock = { stamp8: () => '20261222123456', iso8: () => '2026-12-22T12:34:56+08:00' }

        it('[P3-red] inspectLock／acquireLock:類別實例、Map、陣列、字串形態之 opt 即拒絕(讀 K3 例外之 staleMs,規格 §4),不建鎖檔;undefined、null 視為未給', () => {
            fs.mkdirSync(SANDBOX, { recursive: true })
            const file = `${SANDBOX}/opt-shape-red.lock`
            for (const [label, opt] of [
                ['class-instance', new Opts({ staleMs: 30 })],
                ['map-with-prop', Object.assign(new Map(), { staleMs: 30 })],
                ['array-with-prop', Object.assign([], { staleMs: 30 })],
                ['string', 'x'],
            ]) {
                assert.equal(catchSync(() => inspectLock(file, opt)).message, 'invalid opt: must be a readable object', `inspectLock ${label}`)
                assert.equal(catchSync(() => acquireLock(file, opt)).message, 'invalid opt: must be a readable object', `acquireLock ${label}`)
                assert.equal(fs.existsSync(file), false, `acquireLock ${label}`)
            }
            for (const opt of [undefined, null]) {
                assert.equal(inspectLock(file, opt).staleMs, 3_600_000)
                const lock = acquireLock(file, opt)
                try {
                    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).staleMs, 3_600_000)
                }
                finally {
                    lock.release()
                }
            }
        })

        it('[P3-red] acquireLock:staleMs 給了而無效即拒絕,不建鎖檔、不接管既有之陳舊鎖(規格 §11 之心跳失效判定)', () => {
            fs.mkdirSync(SANDBOX, { recursive: true })
            const file = `${SANDBOX}/stale-invalid.lock`
            const old = JSON.stringify({ pid: 4242424, at: Date.now() - 10_000, nonce: 'n' }) //無宣告值之他人鎖, 以取鎖者之 staleMs 判定
            for (const bad of [0, -5, 1.5, Infinity, NaN, '0x10', '2h', 5e9, {}]) {
                fs.writeFileSync(file, old)
                assert.equal(catchSync(() => acquireLock(file, { staleMs: bad })).message, 'invalid opt.staleMs: must be a positive integer (milliseconds)', String(bad))
                assert.equal(fs.readFileSync(file, 'utf8'), old, String(bad))
            }
            fs.rmSync(file, { force: true })
        })

        it('[P3-pin] inspectLock／acquireLock:一般物件與無原型物件之 opt 照常讀取(staleMs 30)', () => {
            fs.mkdirSync(SANDBOX, { recursive: true })
            const file = `${SANDBOX}/opt-shape-pin.lock`
            for (const [label, opt] of [['plain', { staleMs: 30 }], ['null-proto', nullProto({ staleMs: 30 })]]) {
                assert.equal(inspectLock(file, opt).staleMs, 30, `inspectLock ${label}`)
                const lock = acquireLock(file, opt)
                try {
                    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).staleMs, 30, `acquireLock ${label}`)
                }
                finally {
                    lock.release()
                }
            }
        })

        it('[P3-red] createRunLogger／createLogger:類別實例形態之 opt 視為未給 → 既定訊息(R5 字面值不變)', () => {
            assert.throws(() => createRunLogger(new Opts({ root: `${SANDBOX}/r1`, getISO: () => 'x' })), /^Error: createRunLogger 需要 root$/)
            assert.throws(() => createRunLogger(Object.assign(new Map(), { root: `${SANDBOX}/r2`, getISO: () => 'x' })), /^Error: createRunLogger 需要 root$/)
            assert.throws(() => createLogger('n', new Opts({ dir: `${SANDBOX}/log-red`, clock })), /^Error: createLogger 需要 \{ dir, clock \}$/)
            assert.equal(fs.existsSync(`${SANDBOX}/log-red`), false, '被拒收者不建立任何目錄')
        })

        it('[P3-pin] createRunLogger／createLogger:一般物件與無原型物件之 opt 照常建立', () => {
            const a = createRunLogger(nullProto({ root: `${SANDBOX}/r3`, getISO: () => 'x', echo: false }))
            assert.equal(typeof a.open, 'function')
            const b = createLogger('pin', nullProto({ dir: `${SANDBOX}/log-pin`, clock, echo: false }))
            assert.ok(b.file.replace(/\\/g, '/').endsWith('/20261222/20261222123456-pin.log'), b.file)
        })

        it('[P3-red] deadlineMsOf:null、陣列、類別實例、繼承鍵之 opt 視為未給(取預設 840000);一般物件與無原型物件照讀(1140000)', () => {
            const inherited = Object.create({ marginMs: 60000 })
            for (const [label, opt] of [
                ['null', null],
                ['array-with-prop', Object.assign([], { marginMs: 60000 })],
                ['class-instance', new Opts({ marginMs: 60000 })],
                ['inherited-key', inherited],
                ['number', 7],
                ['string', 'x'],
            ]) {
                assert.equal(deadlineMsOf(20, opt), 840_000, label)
            }
            assert.equal(deadlineMsOf(20, { marginMs: 60000 }), 1_140_000, 'plain')
            assert.equal(deadlineMsOf(20, nullProto({ marginMs: 60000 })), 1_140_000, 'null-proto')
            assert.equal(deadlineMsOf(20), 840_000, '未給')
        })
    })

    describe('P3-f:opt 為 null 視同未給,不洩內部 TypeError(結果與 opt 未給相同)', function() {

        // 取一次呼叫之結局:回傳值之形狀,或拋出之錯誤類別與訊息
        const outcome = async (fn) => {
            try {
                const r = await fn()
                return `ok:${typeof r}:${r && typeof r === 'object' ? Object.keys(r).sort().join(',') : String(r)}`
            }
            catch (e) {
                return `throw:${e.constructor.name}:${e.message}`
            }
        }
        const pipe = () => definePipeline({ name: 'p', stages: [{ name: 's', run: () => 1 }] })

        const SITES = [
            ['createContext', (o) => createContext(o)],
            ['runPipeline', (o) => runPipeline(pipe(), o)],
            ['runListFetch', (o) => runListFetch(o)],
            ['runDetailFetch', (o) => runDetailFetch(o)],
            ['normalizeItem', (o) => normalizeItem({ url: 'https://example.com/a' }, o)],
            ['normalizeItems', (o) => normalizeItems([{ url: 'https://example.com/a' }], o)],
            ['normalizeContent', (o) => normalizeContent({ ok: true, text: 'abc' }, o)], // ok:true 才會走到讀 opt.minTextChars 之路徑
            ['openCollection', (o) => openCollection(o)],
            ['createSeenStore', (o) => createSeenStore(o)],
            ['normalizeUrl', (o) => normalizeUrl('https://example.com/a?utm_x=1', o)],
        ]

        for (const [name, call] of SITES) {
            it(`[P3-red] ${name}:opt 為 null → 與未給相同之結局,不是內部 TypeError`, async () => {
                const viaNull = await outcome(() => call(null))
                const viaUndefined = await outcome(() => call(undefined))
                assert.ok(!/^throw:TypeError/.test(viaNull), `null 洩出內部 TypeError:${viaNull}`)
                assert.equal(viaNull, viaUndefined, `${name}(null) 與 ${name}(undefined) 之結局須相同`)
            })
        }

        it('[P3-pin] normalizeUrl(url, null) 與 normalizeUrl(url) 之輸出逐字相同(剝追蹤參數、去 hash 之既有行為不變)', () => {
            assert.equal(normalizeUrl('https://example.com/a?utm_x=1&k=2#h', null), normalizeUrl('https://example.com/a?utm_x=1&k=2#h'))
            assert.equal(normalizeUrl('https://example.com/a?utm_x=1&k=2#h', null), 'https://example.com/a?k=2')
        })
    })
})
