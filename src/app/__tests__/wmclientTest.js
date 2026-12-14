/*
   Copyright 2019 ScientiaMobile Inc. http://www.scientiamobile.com

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

   http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
 */
'use strict'
const wmClient = require('../wmclient')

// These tests need a running WURFL Microservice server: WM_URL (default http://localhost:8080).
// test-setup.js checks it is reachable and sets WM_LIVE; otherwise the suite is skipped.
const wmUrl = new URL(process.env.WM_URL || 'http://localhost:8080')
const WM = {
    scheme: wmUrl.protocol,
    host: wmUrl.hostname,
    port: wmUrl.port || (wmUrl.protocol === 'https:' ? '443' : '80'),
    baseURI: wmUrl.pathname.replace(/^\/+|\/+$/g, ''),
}
const createLiveClient = () => wmClient.create(WM.scheme, WM.host, WM.port, WM.baseURI)
// lookupRequest only reads the request's headers: Node lowercases their names
const nodeRequest = (headers) => ({ headers })
const describeLive = process.env.WM_LIVE === '1' ? describe : describe.skip
// Make and OS names that do not exist, including names of the properties every JavaScript object has
const UNKNOWN_NAMES = ['NotExists', 'constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']

let client;
describeLive("Wm client", () => {
    beforeAll(async () => {
        console.log('Running on node v ' + process.version)
        client = await createLiveClient()
        expect(client !== undefined)
    })

    test('client Create successful', async () => {
        try {


            let wm = await createLiveClient()
            expect(wm.importantHeaders.length).toBeGreaterThan(0)
            expect(wm.virtualCaps.length).toBeGreaterThan(0)
            expect(wm.staticCaps.length).toBeGreaterThan(0)
        }
        catch (error){
            fail(error.message)
        }
    })

    // The scheme can be given without the colon, in any case (URL schemes are case-insensitive), and with "://"
    // as copied from a URL: the client builds the same URL as with the plain scheme
    const schemeName = WM.scheme.replace(':', '')
    test.each([schemeName, schemeName.toUpperCase(), schemeName.toUpperCase() + ':', schemeName + '://', schemeName.toUpperCase() + '://'])(
        'create client should work when the scheme is given as %p', async (scheme) => {
            let wm = await wmClient.create(scheme, WM.host, WM.port, WM.baseURI)
            expect(wm.importantHeaders.length).toBeGreaterThan(0)
            expect(wm.virtualCaps.length).toBeGreaterThan(0)
            expect(wm.staticCaps.length).toBeGreaterThan(0)
            expect(wm.createFullUrl('/v2/getinfo/json')).toBe((await createLiveClient()).createFullUrl('/v2/getinfo/json'))
        })

    // The default scheme is http, so this needs a plain http server
    const testHttpOnly = WM.scheme === 'http:' ? test : test.skip
    testHttpOnly.each(['', undefined, null])('create client should pass when the scheme is %p, defaulting to http', async (scheme) => {
        let wm = await wmClient.create(scheme, WM.host, WM.port, WM.baseURI)
        expect(wm.createFullUrl('/v2/getinfo/json')).toMatch(/^http:\/\//)
        expect(wm.importantHeaders.length).toBeGreaterThan(0)
        expect(wm.virtualCaps.length).toBeGreaterThan(0)
        expect(wm.staticCaps.length).toBeGreaterThan(0)
    })
    // Only http and https: a scheme that merely starts with "http" is rejected too, by create(), before any request
    test.each(['smtp', 'ftp', 'httpx', 'https2', 'http-proxy'])('client create should throw error when protocol %p is not supported', async (scheme) => {
        await expect(wmClient.create(scheme, WM.host, WM.port, WM.baseURI)).rejects.toThrow(`Unknown protocol ${scheme}`)
    })
    test('should throw error when schema, host and port are all empty', async () => {
        let exc = false
        try {
            await wmClient.create('', '', '', '')
        } catch (error) {
            exc = true
            expect(error.message).toContain('Invalid URL')
        }
        expect(exc).toBeTruthy()
    })
    test('should throw error when port is wrong', async () => {
        let exc = false
        try {
            await wmClient.create('http:', 'localhost', '8089', '')
        } catch (error) {
            exc = true
            expect(error.message).toContain('ECONNREFUSED')
        }
        expect(exc).toBeTruthy()

    })
    test('hasStaticCapability should return true when capability is exposed by the WM server, false otherwise', async () => {
        // Now we start using the client created in beforeAll function, to save client creation time
        expect(client.hasStaticCapability('brand_name')).toBeTruthy()
        expect(client.hasStaticCapability('model_name')).toBeTruthy()
        expect(client.hasStaticCapability('is_smarttv')).toBeTruthy()
        // this is a virtual capability, so it shouldn't be returned
        expect(client.hasStaticCapability('is_app')).toBeFalsy()
        // This doesn't exist
        expect(client.hasStaticCapability('nonexisting_cap')).toBeFalsy()
    })
    test('should return true when a virtual capability is exposed by the WM server, false otherwise', async () => {
        expect(client.hasVirtualCapability('is_robot')).toBeTruthy()
        expect(client.hasVirtualCapability('is_smartphone')).toBeTruthy()
        expect(client.hasVirtualCapability('form_factor')).toBeTruthy()
        // this is a static capability, so it shouldn't be returned
        expect(client.hasVirtualCapability('brand_name')).toBeFalsy()
        expect(client.hasVirtualCapability('nonexisting_vcap')).toBeFalsy()
    })
    test('getInfo should return WM server info when called', async () => {

        let info = await client.getInfo()
        expect(info).toBeDefined()
        expect(info.wurflAPIVersion).toBeDefined()
        expect(info.importantHeaders.length).toBeGreaterThan(0)
        expect(info.staticCaps.length).toBeGreaterThan(0)
        expect(info.virtualCaps.length).toBeGreaterThan(0)
        expect(info.ltime).toBeDefined()
        // this is something that can be specified later, so now they are undefined
        expect(info.reqStaticCaps).toBeUndefined()
        expect(info.reqVCaps).toBeUndefined()
    })
    test('lookupDeviceID should return device data with all the available capabilities', async () => {
        let device = await client.lookupDeviceID('nokia_generic_series40')
        expect(device).toBeDefined()
        expect(device.capabilities['brand_name']).toBe('Nokia')
        expect(device.capabilities['is_robot']).toBe('false')
        expect(device.capabilities['form_factor']).toBe('Feature Phone')
        expect(client.getCapabilityCount(device)).toBeGreaterThan(0)
        expect(device.ltime).toBeDefined()
    })
    test('lookupDeviceID should return device data with the selected capability values', async () => {

        client.setRequestedStaticCapabilities(['brand_name', 'model_name'])
        client.setRequestedVirtualCapabilities(['is_robot', 'is_full_desktop'])
        let device = await client.lookupDeviceID('nokia_generic_series40')
        expect(device).toBeDefined()
        expect(device.capabilities['brand_name']).toBe('Nokia')
        expect(device.capabilities['is_robot']).toBe('false')
        // capability not selected
        expect(device.capabilities['resolution_width']).toBeUndefined()
        expect(client.getCapabilityCount(device)).toBe(5)
        // reset these values
        client.setRequestedStaticCapabilities([])
        client.setRequestedVirtualCapabilities([])
        expect(device.ltime).toBeDefined()
    })
    test('lookupDeviceID should throw an error with message if device does not exist in server', async () => {
        let error
        let device
        try {
            device = await client.lookupDeviceID('google_unexisting_id')
        } catch (e) {
            error = e
        }
        expect(client.getCapabilityCount(device)).toBe(0)
        expect(device).toBeUndefined()
        expect(error).toBeInstanceOf(Error)
        // The server answers with capabilities: null and an error message. The client must report
        // that message, not fail with a TypeError while reading the missing capabilities.
        expect(error).not.toBeInstanceOf(TypeError)
        expect(error.message).toContain('device is missing')
    })
    test('getCapabilityCount should return the number of capabilities loaded in device', async () => {

        let device = await client.lookupDeviceID('nokia_generic_series40')
        expect(device).toBeDefined()
        let capCount = client.getCapabilityCount(device)
        expect(capCount).toBeGreaterThan(0)
    })
    test('getCapabilityCount should return zero when device is undefined', () => {
        expect(client.getCapabilityCount(undefined)).toBe(0)
    })
    test('getCapabilityCount should return zero when device capabilities property is undefined', () => {
        let device = {'property': 'test'};
        expect(client.getCapabilityCount(device)).toBe(0)
    })
    test('lookupUserAgent should return device data with all the available capabilities', async () => {

        let device = await client.lookupUserAgent('Mozilla/5.0 (Linux; Android 6.0; ASUS_Z017D Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/52.0.2743.98 Mobile Safari/537.36')
        expect(device).toBeDefined()
        expect(device.capabilities['brand_name']).toBe('Asus')
        expect(device.capabilities['is_robot']).toBe('false')
        expect(device.capabilities['model_name']).toBe('Z017D')
        expect(device.capabilities['wurfl_id']).toBe('asus_z017d_ver1')
        expect(client.getCapabilityCount(device)).toBeGreaterThan(0)
        expect(device.ltime).toBeDefined()
        expect(device.mtime).toBeGreaterThan(0)
    })
    test('lookupUserAgent should return device data with the set of chosen capabilities', async () => {

        client.setRequestedStaticCapabilities(['brand_name', 'model_name'])
        client.setRequestedVirtualCapabilities(['is_robot', 'form_factor'])
        let device = await client.lookupUserAgent('Mozilla/5.0 (Linux; Android 6.0; ASUS_Z017D Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/52.0.2743.98 Mobile Safari/537.36')
        expect(device.capabilities['brand_name']).toBe('Asus')
        expect(device.capabilities['is_robot']).toBe('false')
        expect(device.capabilities['model_name']).toBe('Z017D')
        expect(device.capabilities['form_factor']).toBe('Feature Phone')
        expect(client.getCapabilityCount(device)).toBe(5)

        // These caps have not been defined
        expect(device.capabilities['resolution_width']).toBeUndefined()
        expect(device.capabilities['is_app_webview']).toBeUndefined()
        expect(device.mtime).toBeGreaterThan(0)
        expect(device.APIVersion).toBeDefined()
        client.setRequestedStaticCapabilities([]);
        client.setRequestedVirtualCapabilities([]);
    })
    test('lookupRequest should return a device with all the available capabilities', async () => {

        // In order to emulate node js behaviour we must lowercase (see: https://nodejs.org/docs/latest-v0.10.x/api/http.html) "Keys are lowercased. Values are not modified"
        let hs = {
            'content-Type': 'application/json',
            'user-agent': 'Mozilla/5.0 (Linux; Android 6.0; ASUS_Z017D Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/52.0.2743.98 Mobile Safari/539.36',
            'accept-encoding': 'gzip, deflate'
        }

        let req = nodeRequest(hs)
        let device = await client.lookupRequest(req)
        expect(device).toBeDefined()
        expect(client.getCapabilityCount(device)).toBeGreaterThan(0)
        expect(device.capabilities['wurfl_id']).toBe('asus_z017d_ver1')
        expect(device.capabilities['brand_name']).toBe('Asus')
        expect(device.capabilities['is_robot']).toBe('false')
        expect(device.capabilities['is_full_desktop']).toBe('false')
        expect(device.APIVersion).toBeDefined()
        expect(device.mtime).toBeGreaterThan(0)
    })
    test('lookupRequest should return a device with a set of selected capabilities', async () => {

        client.setRequestedStaticCapabilities(['brand_name', 'model_name'])
        client.setRequestedVirtualCapabilities(['is_robot', 'form_factor'])
        // In order to emulate node js behaviour we must lowercase (see: https://nodejs.org/docs/latest-v0.10.x/api/http.html) "Keys are lowercased. Values are not modified"
        let hs = {
            'content-type': 'application/json',
            'user-agent': 'Mozilla/5.0 (Linux; Android 6.0; ASUS_Z017D Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/52.0.2743.98 Mobile Safari/537.36',
            'accept-encoding': 'gzip, deflate'
        }

        let req = nodeRequest(hs)
        let device = await client.lookupRequest(req)
        expect(device).toBeDefined()
        expect(client.getCapabilityCount(device)).toBeGreaterThan(0)
        expect(device.capabilities['wurfl_id']).toBe('asus_z017d_ver1')
        expect(device.capabilities['brand_name']).toBe('Asus')
        expect(device.capabilities['model_name']).toBe('Z017D')
        expect(device.capabilities['is_robot']).toBe('false')
        expect(device.capabilities['form_factor']).toBe('Feature Phone')
        expect(device.APIVersion).toBeDefined()
        expect(device.mtime).toBeGreaterThan(0)
        // This capability is not included in the filter
        expect(device.capabilities['is_ios']).toBeUndefined()
        //  Reset capability filters to return them all
        client.setRequestedStaticCapabilities([])
        client.setRequestedVirtualCapabilities([])
    })
    test('should return an error is server is not available', async () => {

        // A local port nothing listens on
        const { scheme, host, port } = client
        client.scheme = 'http:'
        client.host = 'localhost'
        client.port = '8089'

        // In order to emulate node js behaviour we must lowercase (see: https://nodejs.org/docs/latest-v0.10.x/api/http.html) "Keys are lowercased. Values are not modified"
        let hs = {
            'content-type': 'application/json',
            'user-agent': 'Mozilla/5.0 (Linux; Android 6.0; ASUS_Z017D Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/52.0.2743.98 Mobile Safari/537.36',
            'accept-encoding': 'gzip, deflate'
        }
        let req = nodeRequest(hs)
        let exc = false
        let device
        try {
            device = await client.lookupRequest(req)
        } catch (error) {
            exc = true
        }
        expect(device).toBeUndefined()
        expect(exc).toBeTruthy()
        Object.assign(client, { scheme, host, port })
    })
    test('setRequestedCapabilities assign each capability in the given array to the proper specific array of static or virtual capabilities', async () => {
        client.setRequestedCapabilities(["is_full_desktop", "marketing_name", "brand_name", "model_name", "form_factor", "is_robot", "is_tablet"]);
        expect(client.reqStaticCaps).toStrictEqual(['marketing_name', 'brand_name', 'model_name', 'is_tablet'])
        expect(client.reqVCaps).toStrictEqual(['is_full_desktop', 'form_factor', 'is_robot'])
        //  Reset capability filters to return them all
        client.setRequestedStaticCapabilities([])
        client.setRequestedVirtualCapabilities([])
    })
    test('setRequestedStaticCapabilities should discard non existing capability names when setting the required capabilities arrays', async () => {
        client.setRequestedStaticCapabilities(['brand_name', 'model_name', 'marketing_name', 'wrong_cap'])
        let device = await client.lookupDeviceID('nokia_generic_series40')
        expect(device).toBeDefined()
        let capCount = client.getCapabilityCount(device)
        expect(capCount).toBe(4) // 3 static caps chose + wurfl_id
        // resets static cap filter, allowing all caps to be returned
        client.setRequestedStaticCapabilities(undefined)
        device = await client.lookupDeviceID('nokia_generic_series40')
        capCount = client.getCapabilityCount(device)
        expect(capCount).toBeGreaterThan(20)
        //  Reset capability filters to return them all
        client.setRequestedStaticCapabilities([])
        client.setRequestedVirtualCapabilities([])
    })
    test('setRequestedVirtualCapabilities should discard non existing capability names when setting the required capabilities arrays', async () => {
        client.setRequestedVirtualCapabilities(['is_robot', 'wrong_vcap', 'wrong_vcap 2'])
        let device = await client.lookupDeviceID('nokia_generic_series40')
        expect(device).toBeDefined()
        let capCount = client.getCapabilityCount(device)
        expect(capCount).toBe(2) // 1 vcap + wurfl_id
        client.setRequestedVirtualCapabilities(undefined)
        device = await client.lookupDeviceID('nokia_generic_series40')
        capCount = client.getCapabilityCount(device)
        expect(capCount).toBeGreaterThan(20)
        //  Reset capability filters to return them all
        client.setRequestedVirtualCapabilities([])
    })
    test('setCacheSize should create the caches with the given size for storing devices', async () => {
        client.setCacheSize(1000)
        let device = await client.lookupUserAgent('Mozilla/5.0 (Linux; Android 6.0; ASUS_Z017D Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/52.0.2743.98 Mobile Safari/537.36')
        expect(device).toBeDefined()
        expect(client.uaCache.itemCount).toBe(1)
        device = await client.lookupDeviceID('google_pixel_xl_ver1')
        expect(device).toBeDefined()
        expect(client.devIdCache.itemCount).toBe(1)
        // This should NOT reset cache because ltime has not changed
        client.clearCachesIfNeeded(device.ltime, client);
        expect(client.uaCache.itemCount).toBe(1)
        expect(client.devIdCache.itemCount).toBe(1)

        client.clearCachesIfNeeded("2199-12-31", client);
        // Now ltime has changed, so caches are cleared
        expect(client.uaCache.itemCount).toBe(0)
        expect(client.devIdCache.itemCount).toBe(0)
    })
    test('should remove all elements from both caches', async () => {
        let device = await client.lookupDeviceID('google_pixel_xl_ver1')
        expect(device).toBeDefined()
        expect(client.devIdCache.itemCount).toBe(1)

        client.clearCaches();
        expect(client.uaCache.itemCount).toBe(0)
        expect(client.devIdCache.itemCount).toBe(0)
    })
    // Changing the requested capabilities must not leave stale results in the caches.
    // A fresh client is used, so the result does not depend on the state left by other tests.
    describe('changing the requested capabilities invalidates cached results', () => {
        const ASUS_UA = 'Mozilla/5.0 (Linux; Android 6.0; ASUS_Z017D Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/52.0.2743.98 Mobile Safari/537.36'
        const ASUS_ID = 'asus_z017d_ver1'
        // Each setter selects model_name + is_smartphone; the server adds wurfl_id: 3 capabilities in total
        const setters = [
            ['setRequestedStaticCapabilities + setRequestedVirtualCapabilities', (c) => {
                c.setRequestedStaticCapabilities(['model_name'])
                c.setRequestedVirtualCapabilities(['is_smartphone'])
            }],
            ['setRequestedCapabilities', (c) => c.setRequestedCapabilities(['model_name', 'is_smartphone'])],
        ]

        test.each(setters)('%s: a cached user agent returns the new capabilities', async (name, change) => {
            const c = await createLiveClient()
            c.setCacheSize(10)
            const before = await c.lookupUserAgent(ASUS_UA)
            expect(c.getCapabilityCount(before)).toBeGreaterThan(3)
            change(c)
            const after = await c.lookupUserAgent(ASUS_UA)
            expect(c.getCapabilityCount(after)).toBe(3)
            expect(Object.keys(after.capabilities).sort()).toEqual(['is_smartphone', 'model_name', 'wurfl_id'])
        })

        test.each(setters)('%s: a cached device ID returns the new capabilities', async (name, change) => {
            const c = await createLiveClient()
            c.setCacheSize(10)
            const before = await c.lookupDeviceID(ASUS_ID)
            expect(c.getCapabilityCount(before)).toBeGreaterThan(3)
            change(c)
            const after = await c.lookupDeviceID(ASUS_ID)
            expect(c.getCapabilityCount(after)).toBe(3)
            expect(Object.keys(after.capabilities).sort()).toEqual(['is_smartphone', 'model_name', 'wurfl_id'])
        })

        // A lookup sent before the change answers with the old capabilities, and may return them, but it must
        // not cache them: the change has already cleared the cache, and the next lookup would get the old result.
        const lookups = [
            ['user agent', (c) => c.lookupUserAgent(ASUS_UA)],
            ['device ID', (c) => c.lookupDeviceID(ASUS_ID)],
        ]
        const inFlightCases = lookups.flatMap(([what, lookup]) => setters.map(([name, change]) => [what, name, lookup, change]))

        test.each(inFlightCases)('%s, %s: a lookup in flight during the change does not cache the old capabilities', async (what, name, lookup, change) => {
            const c = await createLiveClient()
            c.setCacheSize(10)
            const inFlight = lookup(c) // sent to the server with all capabilities, not awaited yet
            change(c)
            const old = await inFlight
            expect(c.getCapabilityCount(old)).toBeGreaterThan(3)
            const after = await lookup(c)
            expect(Object.keys(after.capabilities).sort()).toEqual(['is_smartphone', 'model_name', 'wurfl_id'])
        })
    })

    test('clearCachesIfNeeded, on lookup methods, should remove all elements from both caches only if the server\'s load time changes', async () => {
        let device = await client.lookupUserAgent('Mozilla/5.0 (Linux; Android 6.0; ASUS_Z017D Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/52.0.2743.98 Mobile Safari/537.36')
        expect(client.uaCache.itemCount).toBe(1)
        device = await client.lookupDeviceID('google_pixel_xl_ver1')
        expect(client.devIdCache.itemCount).toBe(1)
        // This should NOT reset cache because ltime is not changed
        client.clearCachesIfNeeded(device.ltime)
        expect(client.uaCache.itemCount).toBe(1)
        expect(client.devIdCache.itemCount).toBe(1)
        client.clearCachesIfNeeded("2199-12-31");
        // Now ltime has changed, so caches are cleared
        expect(client.uaCache.itemCount).toBe(0)
        expect(client.devIdCache.itemCount).toBe(0)
    })
    test('when getInfo method is called, client should remove all elements from both caches only if server\'s load time changes', async () => {
        await client.lookupDeviceID('google_pixel_xl_ver1')
        expect(client.devIdCache.itemCount).toBe(1)
        client.ltime = "1999-12-31"; // force client ltime to trigger cache reset
        let info = await client.getInfo()
        expect(info).toBeDefined()
        // getInfo will have real ltime from server, so cache should have been reset
        expect(client.devIdCache.itemCount).toBe(0)
    })
    test('getAllDeviceMakes should retrieve a json array holding all device makes', async () => {
        let deviceMakes = await client.getAllDeviceMakes()
        expect(deviceMakes).toBeDefined()
        expect(deviceMakes.length).toBeGreaterThan(0)
        expect(deviceMakes[0]).toBeDefined()
        // deviceMakesMap cache has been set
        expect(client.deviceMakesMap.size).toBeGreaterThan(2000)
    })
    test('getAllDevicesForMake should retrieve an array of an aggregate containing model_names + marketing_names for the given Make', async () => {
        let modelMktName = await client.getAllDevicesForMake("Nokia")
        expect(modelMktName).toBeDefined()
        expect(modelMktName.length).toBeGreaterThan(0)
        expect(modelMktName[0].modelName).toBeDefined()
        expect(modelMktName[0].modelName.length).toBeGreaterThan(0)
        expect(modelMktName.length).toBeGreaterThan(700)
    })
    // Names of the properties every JavaScript object has are unknown names like any other
    test.each(UNKNOWN_NAMES)('getAllDevicesForMake should throw an error for the given Make %p if not exists', async (make) => {
        await expect(client.getAllDevicesForMake(make)).rejects.toThrow(`WM server error : ${make} does not exist`)
    })
    test('getAllOSes should retrieve a json array holding all devices device_os capabilities', async () => {
        let oses = await client.getAllOSes()
        expect(oses).toBeDefined()
        expect(oses.length).toBeGreaterThan(30)
        expect(oses[0]).toBeDefined()
        // deviceOsVerMap cache has been set
        expect(client.deviceOsVerMap.size).toBeGreaterThan(30)
    })
    test('getAllVersionsForOS should retrieve an array of all devices device_os_version for a given device_os cap', async () => {
        let versionsForOS = await client.getAllVersionsForOS("Android")
        expect(versionsForOS).toBeDefined()
        expect(versionsForOS.length).toBeGreaterThan(30)
        // The client must strip empty OS versions from array
        expect(versionsForOS.includes('')).toBeFalsy()
    })
    test.each(UNKNOWN_NAMES)('getAllVersionsForOS should throw an error for the given Os %p if not exists', async (os) => {
        await expect(client.getAllVersionsForOS(os)).rejects.toThrow(`WM server error : ${os} does not exist`)
    })
    test('setHTTPTimeout should change internal HTTP timeout ', async () => {
        client.setHTTPTimeout(-1)
        // Doesn't set a negative timeout
        expect(client.httpTimeout).toBe(10000)

        client.setHTTPTimeout(10001)
        expect(client.httpTimeout).toBe(10001)


    })
    test('should show that cache usage is at least one order of magnitude faster than detection without cache',
        async () => {
            let tclient = await createLiveClient()
            let ua = 'Mozilla/5.0 (Linux; Android 6.0; ASUS_Z017D Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/52.0.2743.98 Mobile Safari/537.36'
            let detectionCount = 10000
            let startTime = process.hrtime.bigint()
            for (let i = 0; i < detectionCount; i++) {
                await tclient.lookupUserAgent(ua)
            }
            let totalDetectionTime = process.hrtime.bigint() - startTime
            // let's add the cache and fill it
            tclient.setCacheSize(1000)
            await tclient.lookupUserAgent(ua)
            expect(tclient.uaCache.itemCount).toBe(1)
            startTime = process.hrtime.bigint()
            for (let i = 0; i < detectionCount; i++) {
                await tclient.lookupUserAgent(ua)
            }
            let totalCacheTime = process.hrtime.bigint() - startTime
            let avgDetectionTime = totalDetectionTime / BigInt(detectionCount)
            let avgCacheTime = totalCacheTime / BigInt(detectionCount)
            let passed = avgDetectionTime > avgCacheTime * BigInt(10)
            expect(passed).toBeTruthy()
        }, 1200000)
    })


// Where the expected API is not specified, the tests assume:
//  - getCacheStats() -> { userAgentCacheHits, userAgentCacheMisses, deviceIdCacheHits, deviceIdCacheMisses, lastResetTimestamp }
//  - getActualCacheSizes() -> [deviceIdCacheSize, userAgentCacheSize] (device-id cache first)
//  - lookupHeaders(map) -> JSONDeviceData, header names matched case-insensitively
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
describeLive('Client arguments, cache statistics, header lookups and caching', () => {
    describe('create() arguments', () => {
        test('baseURI is optional', async () => {
            const client = await wmClient.create(WM.scheme, WM.host, WM.port)
            expect((await client.lookupUserAgent(IPHONE_UA)).capabilities.wurfl_id).toBe('apple_iphone_ver17')
        })

        // Leading and trailing slashes of baseURI are removed, as in the Go client: "/" is no base path
        test.each([undefined, null, '/', '//'])('baseURI %p behaves like an empty one', async (baseURI) => {
            const client = await wmClient.create(WM.scheme, WM.host, WM.port, baseURI)
            const plain = await wmClient.create(WM.scheme, WM.host, WM.port, '')
            expect(client.createFullUrl('/v2/getinfo/json')).toBe(plain.createFullUrl('/v2/getinfo/json'))
            expect((await client.lookupUserAgent(IPHONE_UA)).capabilities.wurfl_id).toBe('apple_iphone_ver17')
        })

        test('an empty port does not leave a dangling colon in the URL', async () => {
            const client = await createLiveClient()
            client.port = ''
            expect(client.createFullUrl('/v2/getinfo/json')).not.toContain(WM.host + ':')
            client.port = undefined
            expect(client.createFullUrl('/v2/getinfo/json')).not.toContain(WM.host + ':')
        })
    })

    describe('setHTTPTimeout', () => {
        test('accepts values under 10 s', async () => {
            const client = await createLiveClient()
            client.setHTTPTimeout(2500)
            expect(client.httpTimeout).toBe(2500)
            expect((await client.lookupUserAgent(IPHONE_UA)).capabilities.wurfl_id).toBe('apple_iphone_ver17')
        })
    })

    describe('cache statistics, cache sizes and header lookups', () => {
        test('getCacheStats counts user-agent hits and misses, resetCacheStats zeroes them', async () => {
            const client = await createLiveClient()
            client.setCacheSize(100)
            expect(typeof client.getCacheStats).toBe('function')
            expect(typeof client.resetCacheStats).toBe('function')
            client.resetCacheStats()
            await client.lookupUserAgent(IPHONE_UA) // miss
            await client.lookupUserAgent(IPHONE_UA) // hit
            await client.lookupUserAgent(IPHONE_UA) // hit
            let stats = client.getCacheStats()
            expect(stats.userAgentCacheMisses).toBe(1)
            expect(stats.userAgentCacheHits).toBe(2)
            expect(stats.deviceIdCacheHits).toBe(0)
            expect(stats.deviceIdCacheMisses).toBe(0)
            const before = Math.floor(Date.now() / 1000)
            client.resetCacheStats()
            stats = client.getCacheStats()
            expect(stats.userAgentCacheHits).toBe(0)
            expect(stats.userAgentCacheMisses).toBe(0)
            expect(stats.lastResetTimestamp).toBeGreaterThanOrEqual(before - 1)
            // statistics reset does not clear the cache itself
            expect(client.getActualCacheSizes()[1]).toBe(1)
        })

        test('getCacheStats counts device-id hits and misses', async () => {
            const client = await createLiveClient()
            client.setCacheSize(100)
            client.resetCacheStats()
            await client.lookupDeviceID('apple_iphone_ver17') // miss
            await client.lookupDeviceID('apple_iphone_ver17') // hit
            const stats = client.getCacheStats()
            expect(stats.deviceIdCacheMisses).toBe(1)
            expect(stats.deviceIdCacheHits).toBe(1)
        })

        test('getActualCacheSizes returns [deviceId, userAgent] sizes', async () => {
            const client = await createLiveClient()
            expect(client.getActualCacheSizes()).toEqual([0, 0]) // no cache set
            client.setCacheSize(100)
            await client.lookupUserAgent(IPHONE_UA)
            await client.lookupDeviceID('apple_iphone_ver17')
            await client.lookupDeviceID('generic')
            expect(client.getActualCacheSizes()).toEqual([2, 1])
            client.clearCaches()
            expect(client.getActualCacheSizes()).toEqual([0, 0])
        })

        // Same as the Go client: a negative size keeps nothing in the user-agent cache (every user-agent lookup
        // asks the server and counts as a miss), 0 sets no limit. The device ID cache has a fixed size either way.
        test.each([-1, -5])('setCacheSize(%p) keeps nothing in the user-agent cache', async (size) => {
            const client = await createLiveClient()
            client.setCacheSize(size)
            await client.lookupUserAgent(IPHONE_UA)
            await client.lookupUserAgent(IPHONE_UA)
            await client.lookupDeviceID('apple_iphone_ver17')
            await client.lookupDeviceID('apple_iphone_ver17')
            expect(client.getActualCacheSizes()).toEqual([1, 0])
            const stats = client.getCacheStats()
            expect(stats.userAgentCacheHits).toBe(0)
            expect(stats.userAgentCacheMisses).toBe(2)
            expect(stats.deviceIdCacheHits).toBe(1)
            expect(stats.deviceIdCacheMisses).toBe(1)
        })

        test('setCacheSize(0) sets no limit on the user-agent cache', async () => {
            const client = await createLiveClient()
            client.setCacheSize(0)
            const OTHER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            await client.lookupUserAgent(IPHONE_UA)
            await client.lookupUserAgent(OTHER_UA)
            await client.lookupUserAgent(IPHONE_UA)
            expect(client.getActualCacheSizes()).toEqual([0, 2])
            expect(client.getCacheStats().userAgentCacheHits).toBe(1)
        })

        test('lookupHeaders accepts a plain map with mixed-case names', async () => {
            const client = await createLiveClient()
            expect(typeof client.lookupHeaders).toBe('function')
            const device = await client.lookupHeaders({ 'User-Agent': IPHONE_UA })
            expect(device.capabilities.wurfl_id).toBe('apple_iphone_ver17')
            const lower = await client.lookupHeaders({ 'user-agent': IPHONE_UA })
            expect(lower.capabilities.wurfl_id).toBe('apple_iphone_ver17')
        })

        test('lookupHeaders ignores headers that are not important ones', async () => {
            const client = await createLiveClient()
            const device = await client.lookupHeaders({ 'USER-AGENT': IPHONE_UA, 'X-Not-Important': 'zzz' })
            expect(device.capabilities.wurfl_id).toBe('apple_iphone_ver17')
        })

        test('lookupRequest also accepts a plain map with lower-case names', async () => {
            const client = await createLiveClient()
            const device = await client.lookupRequest({ 'user-agent': IPHONE_UA })
            expect(device.capabilities.wurfl_id).toBe('apple_iphone_ver17')
        })
    })

    // The make and OS names come from the caller: names of the properties every JavaScript object has
    // must be unknown names like any other, not data of the client
    // Same rules as the Go client: a single-list setter given no valid name keeps the current selection (it does
    // not empty the list, which would make the server return all capabilities) and keeps the caches;
    // setRequestedCapabilities replaces both lists, so with no valid name the server returns all capabilities.
    describe('requested capabilities with invalid names', () => {
        const capNames = (device) => Object.keys(device.capabilities).sort()

        test('setRequestedStaticCapabilities with no valid name keeps the current selection', async () => {
            const c = await createLiveClient()
            c.setRequestedStaticCapabilities(['model_name'])
            expect(capNames(await c.lookupUserAgent(IPHONE_UA))).toEqual(['model_name', 'wurfl_id'])

            c.setRequestedStaticCapabilities(['bogus_cap', 'is_smartphone']) // is_smartphone is virtual

            expect(capNames(await c.lookupUserAgent(IPHONE_UA))).toEqual(['model_name', 'wurfl_id'])
        })

        test('setRequestedVirtualCapabilities with no valid name keeps the current selection', async () => {
            const c = await createLiveClient()
            c.setRequestedVirtualCapabilities(['is_smartphone'])
            expect(capNames(await c.lookupUserAgent(IPHONE_UA))).toEqual(['is_smartphone', 'wurfl_id'])

            c.setRequestedVirtualCapabilities(['bogus_vcap', 'model_name']) // model_name is static

            expect(capNames(await c.lookupUserAgent(IPHONE_UA))).toEqual(['is_smartphone', 'wurfl_id'])
        })

        // Unlike the Go client, where only nil resets: an empty list has always cleared the selection here
        test('an empty list still empties the selection', async () => {
            const c = await createLiveClient()
            const all = capNames(await c.lookupUserAgent(IPHONE_UA))
            c.setRequestedStaticCapabilities(['model_name'])
            expect(capNames(await c.lookupUserAgent(IPHONE_UA))).toEqual(['model_name', 'wurfl_id'])

            c.setRequestedStaticCapabilities([])

            expect(capNames(await c.lookupUserAgent(IPHONE_UA))).toEqual(all)
        })

        test('a single-list setter with no valid name keeps the caches', async () => {
            const c = await createLiveClient()
            c.setRequestedStaticCapabilities(['model_name'])
            c.setCacheSize(10)
            await c.lookupUserAgent(IPHONE_UA)
            await c.lookupDeviceID('apple_iphone_ver17')

            c.setRequestedStaticCapabilities(['bogus_cap'])
            c.setRequestedVirtualCapabilities(['bogus_vcap'])

            expect(c.getActualCacheSizes()).toEqual([1, 1])
        })

        test('setRequestedCapabilities with no valid name selects all capabilities', async () => {
            const c = await createLiveClient()
            c.setRequestedCapabilities(['model_name', 'is_smartphone'])
            expect(capNames(await c.lookupUserAgent(IPHONE_UA))).toEqual(['is_smartphone', 'model_name', 'wurfl_id'])

            c.setRequestedCapabilities(['bogus_cap'])

            // the same capabilities as a client with no selection
            const all = await (await createLiveClient()).lookupUserAgent(IPHONE_UA)
            expect(capNames(all).length).toBeGreaterThan(3)
            expect(capNames(await c.lookupUserAgent(IPHONE_UA))).toEqual(capNames(all))
        })
    })

    // index.d.ts accepts string[] values. A header with several values is detected from its first value,
    // as the Go client does (http.Header.Get), and shares the cache entry of that single value.
    describe('header values that are arrays', () => {
        const OTHER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

        test('lookupHeaders detects from the first value', async () => {
            const c = await createLiveClient()
            const device = await c.lookupHeaders({ 'User-Agent': [IPHONE_UA, OTHER_UA] })
            expect(device.capabilities.wurfl_id).toBe('apple_iphone_ver17')
        })

        test('lookupRequest detects from the first value', async () => {
            const c = await createLiveClient()
            const device = await c.lookupRequest(nodeRequest({ 'user-agent': [IPHONE_UA, OTHER_UA] }))
            expect(device.capabilities.wurfl_id).toBe('apple_iphone_ver17')
        })

        test('an array and its first value share the cache entry', async () => {
            const c = await createLiveClient()
            c.setCacheSize(10)
            await c.lookupHeaders({ 'User-Agent': IPHONE_UA })
            const device = await c.lookupHeaders({ 'User-Agent': [IPHONE_UA, OTHER_UA] })
            expect(device.capabilities.wurfl_id).toBe('apple_iphone_ver17')
            expect(c.getCacheStats().userAgentCacheHits).toBe(1)
            expect(c.getActualCacheSizes()[1]).toBe(1)
        })
    })

    // The make/model and OS lists are large downloads: concurrent calls on a client that has not got them yet must
    // share one download, as in the Go client. The server counts the downloads in /v2/status/json.
    describe('concurrent make and OS calls share one download', () => {
        const serverStatus = async () => {
            const response = await fetch(new URL('v2/status/json', wmUrl.href.replace(/\/?$/, '/')))
            return response.json()
        }

        test('getAllDeviceMakes and getAllDevicesForMake', async () => {
            const c = await createLiveClient()
            const before = (await serverStatus()).make_model_requests
            const results = await Promise.all([
                c.getAllDeviceMakes(), c.getAllDeviceMakes(), c.getAllDeviceMakes(),
                c.getAllDevicesForMake('Apple'), c.getAllDevicesForMake('Samsung'),
            ])
            expect((await serverStatus()).make_model_requests - before).toBe(1)
            expect(results[1]).toEqual(results[0])
            expect(results[2]).toEqual(results[0])
            expect(results[3].length).toBeGreaterThan(0)
            expect(results[4].length).toBeGreaterThan(0)
        })

        test('getAllOSes and getAllVersionsForOS', async () => {
            const c = await createLiveClient()
            const before = (await serverStatus()).device_os_versions_requests
            const results = await Promise.all([
                c.getAllOSes(), c.getAllOSes(), c.getAllOSes(),
                c.getAllVersionsForOS('Android'), c.getAllVersionsForOS('iOS'),
            ])
            expect((await serverStatus()).device_os_versions_requests - before).toBe(1)
            expect(results[1]).toEqual(results[0])
            expect(results[2]).toEqual(results[0])
            expect(results[3].length).toBeGreaterThan(0)
            expect(results[4].length).toBeGreaterThan(0)
        })
    })

    describe('device makes and models', () => {
        test('changes to a returned list do not reach the client', async () => {
            const c = await createLiveClient()
            const devices = await c.getAllDevicesForMake('Apple')
            const first = devices[0].modelName
            devices[0].modelName = 'changed'
            devices.push({ modelName: 'added', marketingName: '' })
            const again = await c.getAllDevicesForMake('Apple')
            expect(again[0].modelName).toBe(first)
            expect(again.length).toBe(devices.length - 1)

            const versions = await c.getAllVersionsForOS('Android')
            versions.push('added')
            expect(await c.getAllVersionsForOS('Android')).not.toContain('added')
        })

        test('names of Object properties are not listed by getAllDeviceMakes and getAllOSes', async () => {
            const c = await createLiveClient()
            const makes = await c.getAllDeviceMakes()
            const oses = await c.getAllOSes()
            for (const name of UNKNOWN_NAMES) {
                expect(makes).not.toContain(name)
                expect(oses).not.toContain(name)
            }
        })

        // The server leaves marketing_name out when a device has none: it must be an empty string, not undefined
        test('marketingName is always a string, empty when the device has none', async () => {
            const client = await createLiveClient()
            const devices = await client.getAllDevicesForMake('Apple')
            expect(devices.length).toBeGreaterThan(0)
            for (const device of devices) {
                expect(typeof device.modelName).toBe('string')
                expect(typeof device.marketingName).toBe('string')
            }
        })
    })

    describe('empty ltime', () => {
        // An empty ltime carries no information about the server data (the server sends it with its error answers)
        test('clearCachesIfNeeded ignores an empty ltime: caches and client ltime are kept', async () => {
            const client = await createLiveClient()
            client.setCacheSize(100)
            await client.lookupUserAgent(IPHONE_UA)
            await client.lookupDeviceID('apple_iphone_ver17')
            const ltime = client.ltime
            expect(ltime).toBeTruthy()
            expect(client.getActualCacheSizes()).toEqual([1, 1])

            client.clearCachesIfNeeded('')

            expect(client.getActualCacheSizes()).toEqual([1, 1])
            expect(client.ltime).toBe(ltime)
        })
    })

    describe('older ltime', () => {
        // ltime is in Go's time.ANSIC format, e.g. "Fri Dec 11 08:19:31 2026" (the day is padded with a space)
        const toAnsic = (d) => {
            const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
            const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
            const p2 = (n) => String(n).padStart(2, '0')
            return `${days[d.getUTCDay()]} ${months[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, ' ')} ` +
                `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())} ${d.getUTCFullYear()}`
        }
        const shift = (ltime, days) => toAnsic(new Date(Date.parse(ltime.replace(/ +/g, ' ') + ' UTC') + days * 86400000))

        // An ltime older than the client one comes from a response made before the last server reload:
        // it must not clear the caches, nor move the client ltime back (the next response would clear them again)
        test('clearCachesIfNeeded ignores an ltime older than the client one', async () => {
            const client = await createLiveClient()
            client.setCacheSize(100)
            await client.lookupUserAgent(IPHONE_UA)
            await client.lookupDeviceID('apple_iphone_ver17')
            const ltime = client.ltime
            expect(shift(ltime, 0)).toBe(ltime) // the helper reproduces the server format
            expect(client.getActualCacheSizes()).toEqual([1, 1])

            client.clearCachesIfNeeded(shift(ltime, -1))

            expect(client.getActualCacheSizes()).toEqual([1, 1])
            expect(client.ltime).toBe(ltime)
        })

        test('clearCachesIfNeeded clears the caches for an ltime later than the client one', async () => {
            const client = await createLiveClient()
            client.setCacheSize(100)
            await client.lookupUserAgent(IPHONE_UA)
            const later = shift(client.ltime, 1)

            client.clearCachesIfNeeded(later)

            expect(client.getActualCacheSizes()).toEqual([0, 0])
            expect(client.ltime).toBe(later)
        })
    })

    describe('caching design', () => {
        test('device-id lookups never touch the user-agent cache key code path', async () => {
            const client = await createLiveClient()
            client.setCacheSize(100)
            const original = client.getUserAgentCacheKey
            let calls = 0
            client.getUserAgentCacheKey = function (...args) { calls++; return original.apply(this, args) }
            await client.lookupDeviceID('apple_iphone_ver17')
            expect(calls).toBe(0)
        })

        // The user-agent cache key must tell apart header sets whose values only join into the same string:
        // here the first set splits the text between Device-Stock-UA and User-Agent, the second one has it
        // all in User-Agent. The server detects different devices for them.
        test('header sets whose values join into the same string get their own detection', async () => {
            const WIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            const split = { 'Device-Stock-UA': 'Mozilla/5.0 (iPhone', 'User-Agent': WIN_UA }
            const joined = { 'User-Agent': 'Mozilla/5.0 (iPhone' + WIN_UA }

            // What the server detects for each set, without a cache
            const noCache = await createLiveClient()
            const splitId = (await noCache.lookupHeaders(split)).capabilities.wurfl_id
            const joinedId = (await noCache.lookupHeaders(joined)).capabilities.wurfl_id
            expect(splitId).not.toBe(joinedId)

            const client = await createLiveClient()
            client.setCacheSize(100)
            expect((await client.lookupHeaders(split)).capabilities.wurfl_id).toBe(splitId)
            expect((await client.lookupHeaders(joined)).capabilities.wurfl_id).toBe(joinedId)
            expect(client.getActualCacheSizes()[1]).toBe(2)
        })
    })
})
