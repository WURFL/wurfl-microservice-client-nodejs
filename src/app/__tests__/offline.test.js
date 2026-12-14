'use strict'
// Runs without a WURFL Microservice: a stub server answers the endpoints the client uses.
const http = require('http')
const wmClient = require('../wmclient')
const LRUCache = require('../cache')

const UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36'

let server
let port
let stub

function resetStub() {
    stub = {
        ltime: '2026-10-01 00:00:00',
        calls: {},
        bodies: [],
        fail: false,
        delayMs: 0,
        // Send the headers and part of the body, then wait this long before the rest.
        stallBodyMs: 0,
        // Replaces the getinfo answer when set
        info: null,
        // User-Agent header of every request received
        userAgents: [],
        // Set by holdNext(): the next request to that endpoint is answered with the data of the moment it arrives,
        // but the answer is sent only when the test releases it
        hold: null,
        // When set, every request gets HTTP 200 with this text as an HTML page instead of the JSON answer
        htmlBody: null,
    }
}

// Holds the next request to the given endpoint (e.g. 'POST /v2/lookupuseragent/json'), see stub.hold.
// arrived resolves when the request reaches the stub; release() sends the answer.
function holdNext(key) {
    let arrived
    let release
    const hold = {
        key,
        arrived: new Promise((resolve) => { arrived = resolve }),
        released: new Promise((resolve) => { release = resolve }),
    }
    hold.markArrived = arrived
    stub.hold = hold
    return { arrived: hold.arrived, release }
}

function device(wurflId) {
    return {
        apiVersion: '1.13.3.0',
        capabilities: { wurfl_id: wurflId, brand_name: 'Samsung', model_name: 'SM-S928B', form_factor: 'Smartphone' },
        error: '',
        mtime: 1793400000,
        ltime: stub.ltime,
    }
}

// A lookup that carries this User-Agent makes the stub answer with a server error (see serverError below).
// This trigger exists only in the stub. The real server would return the generic device for this User-Agent:
// it reports an error only when the request body is malformed, which this client can never send.
const BAD_UA = 'bad-ua'
const isBadUA = (body) => body.lookup_headers['User-Agent'] === BAD_UA

// Shape of a WURFL Microservice 2.20.0 error (checked with curl on a malformed body): HTTP 200,
// capabilities null, an error message. The real server also sends ltime: ''; the stub keeps the normal
// ltime on purpose, so tests using it do not depend on the empty-ltime behaviour.
function serverError() {
    return { apiVersion: '2.20.0', capabilities: null, error: 'Error unmarshalling json request body', mtime: 1793400000, ltime: stub.ltime }
}

function defaultInfo() {
    return {
        wurfl_api_version: '1.13.3.0',
        wurfl_info: 'Root:/data/wurfl.zip:for API 1.13.3.0, db.scientiamobile.com - 2026-10-28 10:00:00',
        wm_version: '2.4.0',
        important_headers: ['User-Agent', 'Sec-CH-UA', 'Sec-CH-UA-Model', 'Sec-CH-UA-Platform-Version'],
        static_caps: ['brand_name', 'model_name'],
        virtual_caps: ['form_factor', 'is_robot'],
        ltime: stub.ltime,
    }
}

const routes = {
    'GET /v2/getinfo/json': () => stub.info || defaultInfo(),
    'POST /v2/lookuprequest/json': (body) => isBadUA(body) ? serverError() : device('samsung_sm_s928b_ver1'),
    'POST /v2/lookupuseragent/json': (body) => isBadUA(body) ? serverError() : device('samsung_sm_s928b_ver1'),
    'POST /v2/lookupdeviceid/json': (body) => {
        if (body.wurfl_id === 'unknown') {
            // Shape the real WURFL Microservice 2.20.0 returns for an unknown device ID.
            return { apiVersion: '2.20.0', capabilities: null, error: 'Error getting device using WURFL device ID specified device is missing', mtime: 1793400000, ltime: '' }
        }
        return device(body.wurfl_id)
    },
    'GET /v2/alldevices/json': () => [
        { brand_name: 'Samsung', model_name: 'SM-S928B', marketing_name: 'Galaxy S24 Ultra' },
        { brand_name: 'Apple', model_name: 'iPhone', marketing_name: '' },
        { brand_name: '', model_name: 'generic' },
    ],
    'GET /v2/alldeviceosversions/json': () => [
        { device_os: 'Android', device_os_version: '14' },
        { device_os: 'Android', device_os_version: '' },
        { device_os: 'iOS', device_os_version: '18.1' },
    ],
}

beforeAll(async () => {
    resetStub()
    server = http.createServer((req, res) => {
        let raw = ''
        req.on('data', (chunk) => { raw += chunk })
        req.on('end', () => {
            const key = `${req.method} ${req.url}`
            stub.calls[key] = (stub.calls[key] || 0) + 1
            stub.userAgents.push(req.headers['user-agent'])
            const body = raw ? JSON.parse(raw) : undefined
            if (body) {
                stub.bodies.push(body)
            }
            const route = routes[key]
            if (stub.htmlBody !== null) {
                res.writeHead(200, { 'Content-Type': 'text/html' })
                res.end(stub.htmlBody)
                return
            }
            if (stub.hold && stub.hold.key === key && route) {
                const hold = stub.hold
                stub.hold = null
                const json = JSON.stringify(route(body))
                hold.markArrived()
                hold.released.then(() => {
                    res.writeHead(200, { 'Content-Type': 'application/json' })
                    res.end(json)
                })
                return
            }
            setTimeout(() => {
                if (stub.fail || !route) {
                    res.writeHead(stub.fail ? 500 : 404, { 'Content-Type': 'application/json' })
                    res.end(JSON.stringify({ error: 'stub failure' }))
                    return
                }
                res.writeHead(200, { 'Content-Type': 'application/json' })
                const json = JSON.stringify(route(body))
                if (stub.stallBodyMs > 0) {
                    res.write(json.slice(0, 10))
                    setTimeout(() => res.end(json.slice(10)), stub.stallBodyMs)
                    return
                }
                res.end(json)
            }, stub.delayMs)
        })
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    port = String(server.address().port)
})

afterAll(() => new Promise((resolve) => server.close(resolve)))

beforeEach(resetStub)

const create = () => wmClient.create('http:', '127.0.0.1', port, '')

describe('create and getInfo', () => {
    test('loads the server info', async () => {
        const client = await create()
        expect(client.importantHeaders).toContain('Sec-CH-UA-Model')
        expect(client.staticCaps).toEqual(['brand_name', 'model_name'])
        expect(client.virtualCaps).toEqual(['form_factor', 'is_robot'])
        const info = await client.getInfo()
        expect(info.wurflAPIVersion).toBe('1.13.3.0')
        expect(info.wmVersion).toBe('2.4.0')
    })

    test('reports a refused connection like axios did', async () => {
        const unused = http.createServer()
        await new Promise((resolve) => unused.listen(0, '127.0.0.1', resolve))
        const closedPort = String(unused.address().port)
        await new Promise((resolve) => unused.close(resolve))
        await expect(wmClient.create('http:', '127.0.0.1', closedPort, '')).rejects.toThrow('ECONNREFUSED')
    })

    test('rejects a malformed address with Invalid URL', async () => {
        await expect(wmClient.create('', '', '', '')).rejects.toThrow('Invalid URL')
    })

    // The live server has no base path: the stub shows the path the client asks for (it answers 404 to it).
    // Leading and trailing slashes of baseURI are removed, as in the Go client.
    test.each(['wm', '/wm', 'wm/', '/wm/', '//wm//'])('the baseURI %p asks for /wm/v2/getinfo/json', async (baseURI) => {
        await expect(wmClient.create('http:', '127.0.0.1', port, baseURI)).rejects.toThrow('status code 404')
        expect(Object.keys(stub.calls)).toEqual(['GET /wm/v2/getinfo/json'])
    })

    test('does not leak globals', async () => {
        await create()
        expect(globalThis.checkData).toBeUndefined()
    })
})

describe('lookupRequest', () => {
    test('reads a Node.js request headers object (lowercase names)', async () => {
        const client = await create()
        const result = await client.lookupRequest({ headers: { 'user-agent': UA, 'sec-ch-ua-model': '"SM-S928B"', 'accept': 'text/html' } })
        expect(result.capabilities.wurfl_id).toBe('samsung_sm_s928b_ver1')
        expect(stub.bodies[0].lookup_headers).toEqual({ 'User-Agent': UA, 'Sec-CH-UA-Model': '"SM-S928B"' })
    })

    test('reads a Fetch API Request', async () => {
        const client = await create()
        const request = new Request('https://example.com/', {
            headers: { 'User-Agent': UA, 'Sec-CH-UA-Platform-Version': '"14.0.0"', 'Accept': 'text/html' },
        })
        await client.lookupRequest(request)
        expect(stub.bodies[0].lookup_headers).toEqual({ 'User-Agent': UA, 'Sec-CH-UA-Platform-Version': '"14.0.0"' })
    })

    // The live server can't show which value it received: the stub records the request body.
    // A number is not dropped: it is sent as text, as the HTTP header would carry it.
    test('a number header value is sent as text', async () => {
        const client = await create()
        await client.lookupHeaders({ 'User-Agent': UA, 'Sec-CH-UA-Platform-Version': 14 })
        expect(stub.bodies[0].lookup_headers).toEqual({ 'User-Agent': UA, 'Sec-CH-UA-Platform-Version': '14' })
    })

    test('an array header value is sent as its first value', async () => {
        const client = await create()
        await client.lookupHeaders({ 'User-Agent': [UA, 'other'] })
        expect(stub.bodies[0].lookup_headers).toEqual({ 'User-Agent': UA })
    })

    test('sends the requested capabilities', async () => {
        const client = await create()
        client.setRequestedStaticCapabilities(['brand_name', 'unknown_cap'])
        client.setRequestedVirtualCapabilities(['form_factor'])
        await client.lookupUserAgent(UA)
        expect(stub.bodies[0].requested_caps).toEqual(['brand_name'])
        expect(stub.bodies[0].requested_vcaps).toEqual(['form_factor'])
    })
})

// A server that is not the WM server (a proxy error page, a web server on the wrong port or base URI) can answer
// HTTP 200 with a page that is not JSON. The live WM server always answers JSON, so these use the stub.
// Every method must reject with an error that names the request, and nothing may be cached.
describe('HTTP 200 answers that are not JSON', () => {
    const PAGE = '<html><body>Welcome to nginx!</body></html>'
    const notJson = (where) => new RegExp(`^${where}: .*not JSON`)

    test('create rejects with a clear error, not a TypeError', async () => {
        stub.htmlBody = PAGE
        const error = await create().then(() => undefined, (e) => e)
        expect(error).toBeInstanceOf(Error)
        expect(error).not.toBeInstanceOf(TypeError)
        expect(error.message).toMatch(notJson('GET /v2/getinfo/json'))
    })

    test('getInfo rejects', async () => {
        const client = await create()
        stub.htmlBody = PAGE
        await expect(client.getInfo()).rejects.toThrow(notJson('GET /v2/getinfo/json'))
    })

    test('lookupUserAgent rejects and caches nothing', async () => {
        const client = await create()
        client.setCacheSize(10)
        stub.htmlBody = PAGE
        await expect(client.lookupUserAgent(UA)).rejects.toThrow(notJson('POST /v2/lookupuseragent/json'))
        expect(client.getActualCacheSizes()).toEqual([0, 0])
    })

    test('lookupHeaders rejects', async () => {
        const client = await create()
        stub.htmlBody = PAGE
        await expect(client.lookupHeaders({ 'User-Agent': UA })).rejects.toThrow(notJson('POST /v2/lookuprequest/json'))
    })

    test('lookupDeviceID rejects and caches nothing', async () => {
        const client = await create()
        client.setCacheSize(10)
        stub.htmlBody = PAGE
        await expect(client.lookupDeviceID('samsung_sm_s928b_ver1')).rejects.toThrow(notJson('POST /v2/lookupdeviceid/json'))
        expect(client.getActualCacheSizes()).toEqual([0, 0])
    })

    test('getAllDeviceMakes and getAllDevicesForMake reject', async () => {
        const client = await create()
        stub.htmlBody = PAGE
        await expect(client.getAllDeviceMakes()).rejects.toThrow(notJson('GET /v2/alldevices/json'))
        await expect(client.getAllDevicesForMake('Samsung')).rejects.toThrow(notJson('GET /v2/alldevices/json'))
    })

    test('getAllOSes and getAllVersionsForOS reject', async () => {
        const client = await create()
        stub.htmlBody = PAGE
        await expect(client.getAllOSes()).rejects.toThrow(notJson('GET /v2/alldeviceosversions/json'))
        await expect(client.getAllVersionsForOS('Android')).rejects.toThrow(notJson('GET /v2/alldeviceosversions/json'))
    })
})

describe('errors and timeouts', () => {
    test('a non-2xx response throws with the status, and keeps error.response', async () => {
        const client = await create()
        stub.fail = true
        const error = await client.lookupUserAgent(UA).catch((e) => e)
        expect(error.message).toContain('Request failed with status code 500')
        expect(error.response.status).toBe(500)
        expect(error.response.data).toEqual({ error: 'stub failure' })
    })

    test('requests time out after httpTimeout', async () => {
        const client = await create()
        client.httpTimeout = 50
        stub.delayMs = 500
        const error = await client.lookupUserAgent(UA).catch((e) => e)
        expect(error.message).toContain('timeout of 50ms exceeded')
        expect(error.code).toBe('ECONNABORTED')
    })

    test('a body that stalls after the headers times out the same way', async () => {
        const client = await create()
        client.httpTimeout = 50
        stub.stallBodyMs = 500
        const error = await client.lookupUserAgent(UA).catch((e) => e)
        expect(error.message).toContain('timeout of 50ms exceeded')
        expect(error.code).toBe('ECONNABORTED')
    })
})

describe('unknown device ID (real server error shape: capabilities null)', () => {
    const MSG = 'specified device is missing'

    test('rejects with the server message, not a TypeError, without a cache', async () => {
        const client = await create()
        const err = await client.lookupDeviceID('unknown').then(() => null, (e) => e)
        expect(err).toBeInstanceOf(Error)
        expect(err).not.toBeInstanceOf(TypeError)
        expect(err.message).toContain(MSG)
    })

    test('rejects with the server message, not a TypeError, with a cache', async () => {
        const client = await create()
        client.setCacheSize(10)
        const err = await client.lookupDeviceID('unknown').then(() => null, (e) => e)
        expect(err).toBeInstanceOf(Error)
        expect(err).not.toBeInstanceOf(TypeError)
        expect(err.message).toContain(MSG)
    })
})

describe('server error in header-based lookups (capabilities null)', () => {
    const MSG = 'Error unmarshalling json request body'
    const badRequest = { headers: { 'user-agent': BAD_UA } }

    test('lookupUserAgent rejects with the server message', async () => {
        const client = await create()
        await expect(client.lookupUserAgent(BAD_UA)).rejects.toThrow(MSG)
    })

    test('lookupRequest rejects with the server message', async () => {
        const client = await create()
        await expect(client.lookupRequest(badRequest)).rejects.toThrow(MSG)
    })

    test('lookupUserAgent does not cache the error: the next lookup asks the server again', async () => {
        const client = await create()
        client.setCacheSize(10)
        await expect(client.lookupUserAgent(BAD_UA)).rejects.toThrow(MSG)
        await expect(client.lookupUserAgent(BAD_UA)).rejects.toThrow(MSG)
        expect(stub.calls['POST /v2/lookupuseragent/json']).toBe(2)
    })

    test('lookupRequest does not cache the error: the next lookup asks the server again', async () => {
        const client = await create()
        client.setCacheSize(10)
        await expect(client.lookupRequest(badRequest)).rejects.toThrow(MSG)
        await expect(client.lookupRequest(badRequest)).rejects.toThrow(MSG)
        expect(stub.calls['POST /v2/lookuprequest/json']).toBe(2)
    })
})

describe('caches', () => {
    test('a cached user agent does not call the server again', async () => {
        const client = await create()
        client.setCacheSize(10)
        await client.lookupUserAgent(UA)
        await client.lookupUserAgent(UA)
        expect(stub.calls['POST /v2/lookupuseragent/json']).toBe(1)
        expect(client.uaCache.itemCount).toBe(1)
    })

    test('a changed server load time clears the caches', async () => {
        const client = await create()
        client.setCacheSize(10)
        await client.lookupUserAgent(UA)
        await client.lookupDeviceID('samsung_sm_s928b_ver1')
        expect(client.uaCache.itemCount).toBe(1)
        expect(client.devIdCache.itemCount).toBe(1)
        stub.ltime = '2026-10-02 00:00:00'
        await client.getInfo()
        expect(client.uaCache.itemCount).toBe(0)
        expect(client.devIdCache.itemCount).toBe(0)
    })

    // A reload on demand and a response that arrives late can't be produced with the live server.
    // A response from before a reload that arrives after it must not move the client back to the old ltime,
    // must not clear the caches, and must not be cached.
    test('a late response from before a reload is returned but changes nothing', async () => {
        const T1 = 'Thu Oct  1 10:00:00 2026'
        const T2 = 'Fri Oct  2 10:00:00 2026'
        const OTHER_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
        const UA_PATH = 'POST /v2/lookupuseragent/json'
        stub.ltime = T1
        const client = await create()
        client.setCacheSize(10)

        const held = holdNext(UA_PATH)
        const late = client.lookupUserAgent(UA)
        await held.arrived // the server answered with T1, the answer is not delivered yet

        stub.ltime = T2 // server reload
        await client.getInfo()
        expect(client.ltime).toBe(T2)
        await client.lookupUserAgent(OTHER_UA)
        expect(client.uaCache.itemCount).toBe(1)

        held.release()
        expect((await late).ltime).toBe(T1)

        expect(client.ltime).toBe(T2) // not moved back
        expect(client.uaCache.itemCount).toBe(1) // not cleared, and the late result not cached
        const calls = stub.calls[UA_PATH]
        expect((await client.lookupUserAgent(UA)).ltime).toBe(T2)
        expect(stub.calls[UA_PATH]).toBe(calls + 1) // asked the server again
    })

    // A failed download can't be produced on demand with the live server. The calls that share it all reject,
    // and the failure is not kept: the next call downloads again.
    test('a failed shared list download rejects every caller, and the next call downloads again', async () => {
        const client = await create()
        stub.fail = true
        const results = await Promise.allSettled([client.getAllDeviceMakes(), client.getAllDevicesForMake('Samsung')])
        expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected'])
        expect(stub.calls['GET /v2/alldevices/json']).toBe(1)

        stub.fail = false
        expect(await client.getAllDeviceMakes()).toEqual(['Samsung', 'Apple'])
        expect(stub.calls['GET /v2/alldevices/json']).toBe(2)
    })

    // A reload on demand can't be produced with the live server. A list downloaded before a clear of the
    // caches (server reload, capability change) and arriving after it must not be kept by the client.
    test.each([
        ['makes', 'GET /v2/alldevices/json', (c) => c.getAllDeviceMakes()],
        ['OSes', 'GET /v2/alldeviceosversions/json', (c) => c.getAllOSes()],
    ])('a %s list downloaded across a clear of the caches is returned but not kept', async (name, path, list) => {
        const client = await create()
        const held = holdNext(path)
        const first = list(client)
        await held.arrived
        client.clearCaches()
        held.release()
        expect((await first).length).toBeGreaterThan(0)

        await list(client)
        expect(stub.calls[path]).toBe(2) // downloaded again
    })

    // Only reads the limit setCacheSize gives the user-agent cache: no server answer is involved.
    // Integers follow the Go client (negative keeps nothing, 0 no limit); a string holding an integer is read
    // as that number; anything else sets no limit.
    test.each([
        [-1, 0], [-5, 0], [0, Infinity], [100, 100],
        ['100', 100], [' 100 ', 100], ['-1', 0], ['0', Infinity],
        [undefined, Infinity], [null, Infinity], [NaN, Infinity], [Infinity, Infinity], [1.5, Infinity],
        ['', Infinity], ['abc', Infinity], [true, Infinity],
    ])('setCacheSize(%p) limits the user-agent cache to %p entries', async (size, max) => {
        const client = await create()
        client.setCacheSize(size)
        expect(client.uaCache.max).toBe(max)
        expect(client.devIdCache.max).toBe(20000)
    })

    test('device makes and OS versions are fetched once', async () => {
        const client = await create()
        expect(await client.getAllDeviceMakes()).toEqual(['Samsung', 'Apple'])
        expect((await client.getAllDevicesForMake('Samsung'))[0].marketingName).toBe('Galaxy S24 Ultra')
        await expect(client.getAllDevicesForMake('Nokia')).rejects.toThrow('does not exist')
        expect(stub.calls['GET /v2/alldevices/json']).toBe(1)

        expect(await client.getAllOSes()).toEqual(['Android', 'iOS'])
        expect(await client.getAllVersionsForOS('Android')).toEqual(['14'])
        expect(stub.calls['GET /v2/alldeviceosversions/json']).toBe(1)
    })

    test('getAllDeviceMakes rejects when the server fails', async () => {
        const client = await create()
        stub.fail = true
        await expect(client.getAllDeviceMakes()).rejects.toThrow('status code 500')
    })
})

describe('create accepts servers that expose only virtual capabilities', () => {
    test('static_caps null and virtual caps present', async () => {
        stub.info = { ...defaultInfo(), static_caps: null }
        const client = await create()
        expect(client.staticCaps).toEqual([])
        expect(client.virtualCaps).toEqual(['form_factor', 'is_robot'])
    })

    test('static_caps field missing and virtual caps present (no TypeError)', async () => {
        const info = defaultInfo()
        delete info.static_caps
        stub.info = info
        const client = await create()
        expect(client.virtualCaps).toEqual(['form_factor', 'is_robot'])
    })

    test('static caps present and virtual_caps field missing', async () => {
        const info = defaultInfo()
        delete info.virtual_caps
        stub.info = info
        const client = await create()
        expect(client.staticCaps).toEqual(['brand_name', 'model_name'])
    })

    test('a server with no capabilities at all is still rejected', async () => {
        stub.info = { ...defaultInfo(), static_caps: null, virtual_caps: null }
        await expect(create()).rejects.toThrow('server returned invalid or empty data')
    })
})

describe('setHTTPTimeout', () => {
    test('stores 500 ms', async () => {
        const client = await create()
        client.setHTTPTimeout(500)
        expect(client.httpTimeout).toBe(500)
    })

    test('a 300 ms timeout aborts a 1 s answer', async () => {
        const client = await create()
        client.setHTTPTimeout(300)
        stub.delayMs = 1000
        await expect(client.lookupUserAgent('x')).rejects.toThrow(/timeout|aborted/i)
    })

    // JavaScript callers may pass a string (e.g. read from an env var). Only numbers are valid timeouts:
    // any string, numeric or not, is an invalid value and resets the timeout to the default, like zero or a negative number.
    test.each(['500', '15000', 'abc', ''])('the string %p is invalid and resets the timeout to the default', async (value) => {
        const client = await create()
        client.setHTTPTimeout(20000)
        expect(client.httpTimeout).toBe(20000)
        client.setHTTPTimeout(value)
        expect(client.httpTimeout).toBe(10000)
    })

    test('a string timeout never reaches fetch: lookups still work (no AbortSignal TypeError)', async () => {
        const client = await create()
        client.setHTTPTimeout('15000')
        expect(typeof client.httpTimeout).toBe('number')
        await expect(client.lookupUserAgent('x')).resolves.toBeDefined()
    })

    // zero or a negative number resets the timeout to the default instead of being ignored
    test('zero and negative values reset the timeout to the default (10 s)', async () => {
        const client = await create()
        client.setHTTPTimeout(500)
        expect(client.httpTimeout).toBe(500)
        client.setHTTPTimeout(0)
        expect(client.httpTimeout).toBe(10000)
        client.setHTTPTimeout(500)
        client.setHTTPTimeout(-5)
        expect(client.httpTimeout).toBe(10000)
    })
})

describe('client identification in the User-Agent header', () => {
    // lookup (POST) requests identify the client; the getinfo GET is not checked
    test('lookup requests carry a wmclient User-Agent, not the fetch default', async () => {
        const client = await create()
        stub.userAgents.length = 0 // forget the getinfo call made by create()
        await client.lookupUserAgent('x')
        expect(stub.userAgents).toHaveLength(1)
        expect(stub.userAgents[0]).toMatch(/wmclient/i)
        expect(stub.userAgents[0]).toContain(client.getApiVersion())
    })
})

describe('error messages', () => {
    test('an HTTP error message names the endpoint that failed', async () => {
        const client = await create()
        stub.fail = true
        await expect(client.lookupUserAgent('x')).rejects.toThrow(/lookupuseragent/)
    })

    test('an unreachable server error names the endpoint and keeps the cause', async () => {
        const unused = http.createServer()
        await new Promise((resolve) => unused.listen(0, '127.0.0.1', resolve))
        const closedPort = String(unused.address().port)
        await new Promise((resolve) => unused.close(resolve))
        const err = await wmClient.create('http:', '127.0.0.1', closedPort, '').catch((e) => e)
        expect(err).toBeInstanceOf(Error)
        expect(err.message).toMatch(/getinfo/)
        expect(err.message).toMatch(/ECONNREFUSED/)
    })
})

describe('empty ltime', () => {
    // A successful answer with an empty ltime tells nothing about the server data: the caches must be kept
    test('a successful lookup answer with an empty ltime does not clear the caches', async () => {
        const client = await create()
        client.setCacheSize(10)
        await client.lookupUserAgent(UA)
        const ltime = client.ltime
        expect(client.getActualCacheSizes()).toEqual([0, 1])

        stub.ltime = ''
        await client.lookupUserAgent(UA + ' another')

        expect(client.getActualCacheSizes()).toEqual([0, 2])
        expect(client.ltime).toBe(ltime)
    })
})

describe('LRUCache', () => {
    test('evicts the least recently used entry', () => {
        const cache = LRUCache(2)
        cache.set('a', 1)
        cache.set('b', 2)
        expect(cache.get('a')).toBe(1)
        cache.set('c', 3)
        expect(cache.has('b')).toBe(false)
        expect(cache.keys()).toEqual(['c', 'a'])
        expect(cache.itemCount).toBe(2)
        cache.del('a')
        expect(cache.length).toBe(1)
        cache.reset()
        expect(cache.itemCount).toBe(0)
    })
})
