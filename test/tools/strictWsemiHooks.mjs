// strictWsemiHooks.mjs — strictWsemi.mjs 以 module.register 掛上之 resolve 鉤子(於載入器執行緒執行)
// 只改寫「父模組 URL 帶 ?strictWsemi=」者對 wsemi strTruncate.mjs 之解析,其餘一律交回預設解析。
// 被測模組經 wsemi strOneline.mjs 間接使用 strTruncate,故 strOneline 之解析結果沿用同一查詢字串,使其內之匯入亦被改寫。

let stubUrl = ''

export function initialize(data) {
    stubUrl = data.stubUrl
}

export async function resolve(specifier, context, nextResolve) {
    const m = /\?strictWsemi=\d+$/.exec(String(context.parentURL))
    if (m !== null && /(^|\/)strTruncate\.mjs$/.test(specifier)) {
        return { url: stubUrl, format: 'module', shortCircuit: true }
    }
    const r = await nextResolve(specifier, context)
    if (m !== null && /(^|\/)strOneline\.mjs$/.test(specifier)) {
        return { ...r, url: `${r.url}${m[0]}` }
    }
    return r
}
