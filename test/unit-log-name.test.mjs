// unit-log-name.test.mjs — 日誌檔名之 runId、day、name 須為單一檔名片段:不得寫出日期夾之外、不得寫進替代資料流
// spec 來源:src/log/runLogger.mjs 之 JSDoc(open、createLogger);規則帳本 R18
// 執行:npx mocha --no-parallel test/unit-log-name.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRunLogger, createLogger } from '../src/log/runLogger.mjs'

const TMP = path.resolve(`test/_tmp/log-name-${process.pid}`)
const ROOT = path.join(TMP, 'root')
const RULE = 'must be a single file or folder name (no path separators, not \'.\' or \'..\', no control characters or <>:"|?*, no trailing dot or space, not a Windows reserved device name)'
const getISO = () => '2026-01-02T03:04:05+08:00'
const clock = { stamp8: () => '20260102030405', iso8: getISO }

//ROOT 之外不得出現任何檔案
const outside = () => fs.readdirSync(TMP).filter((x) => x !== 'root')


describe('unit-log-name', function() {

    beforeEach(function() {
        fs.rmSync(TMP, { recursive: true, force: true })
        fs.mkdirSync(TMP, { recursive: true })
    })

    after(function() {
        fs.rmSync(TMP, { recursive: true, force: true })
    })

    const BAD = ['../../x', '..\\x', 'a/b', 'job:1', '..', 'a.', 'nul', 'a*b']

    it('[name:createLogger] 非單一檔名片段 → 拋固定訊息(不含傳入值),未建立任何資料夾', () => {
        for (const name of BAD) {
            assert.throws(() => createLogger(name, { dir: ROOT, clock, echo: false }), (e) => e.message === `invalid name: ${RULE}`, name)
        }
        assert.equal(fs.existsSync(ROOT), false)
        assert.deepEqual(outside(), [])
    })

    it('[name:open] runId、day、name 逐一檢查,訊息指明哪一個;不改變現行日誌檔', () => {
        const lg = createRunLogger({ root: ROOT, getISO, echo: false })
        const file = lg.open('20260102000000')
        for (const v of BAD) {
            assert.throws(() => lg.open(v, 'd'), (e) => e.message === `invalid runId: ${RULE}`, v)
            assert.throws(() => lg.open('r', v), (e) => e.message === `invalid day: ${RULE}`, v)
            assert.throws(() => lg.open('r', 'd', v), (e) => e.message === `invalid name: ${RULE}`, v)
        }
        for (const v of [undefined, null, '', 5, {}]) assert.throws(() => lg.open(v), /^Error: invalid runId: must be a non-empty string$/)
        for (const v of [5, false, {}]) {
            assert.throws(() => lg.open('r', v), /^Error: invalid day: must be a non-empty string$/)
            assert.throws(() => lg.open('r', 'd', v), /^Error: invalid name: must be a non-empty string$/)
        }
        assert.equal(lg.file, file)
        assert.deepEqual(fs.readdirSync(ROOT), ['20260102'])
        assert.deepEqual(outside(), [])
    })

    it('[name:純空白] 半形、全形空白與定位字元之 runId、day、name 皆拒,不建資料夾、不改變現行日誌檔', () => {
        const lg = createRunLogger({ root: ROOT, getISO, echo: false })
        const file = lg.open('20260102000000')
        for (const v of [' ', '   ', '　', '\t']) {
            const isBad = (name) => (e) => e.message.startsWith(`invalid ${name}: must be `) && !e.message.includes(JSON.stringify(v))
            assert.throws(() => lg.open(v, 'd'), isBad('runId'), JSON.stringify(v))
            assert.throws(() => lg.open('r', v), isBad('day'), JSON.stringify(v))
            assert.throws(() => lg.open('r', 'd', v), isBad('name'), JSON.stringify(v))
        }
        assert.throws(() => lg.open('　'), /^Error: invalid runId: must be a non-blank string$/)
        assert.equal(lg.file, file)
        assert.deepEqual(fs.readdirSync(ROOT), ['20260102'])
    })

    it('[name:有效] 未給 day 取 runId 前 8 碼;day、name 為 undefined、null、空字串皆視為未給;中文與空白可用(對照)', () => {
        const lg = createRunLogger({ root: ROOT, getISO, echo: false })
        for (const v of [undefined, null, '']) assert.equal(lg.open('20260102000000', v, v), path.join(ROOT, '20260102', '20260102000000.log'))
        assert.equal(lg.open('20260102000000', '手動', '每日 彙整'), path.join(ROOT, '手動', '20260102000000-每日 彙整.log'))
        lg.log('x')
        assert.equal(fs.readFileSync(lg.file, 'utf8'), '[2026-01-02T03:04:05+08:00] INFO  x\n')
        const a = createLogger('run', { dir: ROOT, clock, echo: false })
        assert.equal(a.file, path.join(ROOT, '20260102', '20260102030405-run.log'))
    })
})
