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
const model = require('./model');
const LRU = require('./cache');
const http = require('./http');
const CACHE_TYPE_HEADERS = 'ua-cache'
const CACHE_TYPE_DEVICE_ID = 'dId-cache'
const API_VERSION = '3.5.0'
// Sent in the User-Agent header of every request, so that the server can tell which client it is talking to
const CLIENT_USER_AGENT = 'nodejs-wmclient-api-' + API_VERSION
const DEFAULT_HTTP_TIMEOUT = 10000 // milliseconds


/**
 * WmClient holds http connection data to server and the list capability it must return in response
 * @param scheme {string} protocol scheme (http or https)
 * @param host {string} IP of the WURFL Microservice server
 * @param port {string} port number of the WURFL Microservice server
 * @param baseURI {string} additional part of the path (if any)
 * @constructor
 */
function WmClient(scheme, host, port, baseURI) {
    this.scheme = scheme
    this.host = host
    this.port = port
    // baseURI is optional: an undefined or null value means no extra path. Leading and trailing slashes are
    // removed, as in the Go client: createPath adds them, so "/wm/" and "wm" give the same URL
    this.baseURI = isUndefinedOrNull(baseURI) ? '' : String(baseURI).replace(/^\/+|\/+$/g, '')
    this.importantHeaders = []
    this.virtualCaps = []
    this.staticCaps = []
    this.reqVCaps = []
    this.reqStaticCaps = []
    this.uaCache = undefined
    this.devIdCache = undefined
    this.httpTimeout = DEFAULT_HTTP_TIMEOUT;
    this.deviceMakesMap = new Map()
    this.deviceOsVerMap = new Map()
    // Promises of the list downloads in progress, shared by concurrent calls (see sharedListDownload)
    this.deviceMakesDownload = undefined
    this.deviceOsVerDownload = undefined
    // Incremented by each clearCaches(). A lookup result is cached only if no clear happened since its request
    // started, so a result of the old state (old capabilities, old server data) cannot enter the caches after a clear.
    this.cacheGeneration = 0
    // Cache statistics (see getCacheStats)
    this.userAgentCacheHits = 0
    this.userAgentCacheMisses = 0
    this.deviceIdCacheHits = 0
    this.deviceIdCacheMisses = 0
    this.lastResetTimestamp = nowInSeconds()
}

/**
 * lookupUserAgent - Searches WURFL device data using the given user-agent for detection
 * The returned data can be shared with the client cache and other callers: do not modify it.
 * @param {string} userAgent the user-agent string
 * @return {JSONDeviceData} a structure with the device information and capabilities
 */
WmClient.prototype.lookupUserAgent = async function (userAgent) {

    let lHeaders = {'User-Agent': userAgent};
    let reqData = new model.Request(lHeaders, this.reqStaticCaps, this.reqVCaps);
    return this.genericRequest('POST', '/v2/lookupuseragent/json', reqData, parseDevice, CACHE_TYPE_HEADERS);
}


/**
 * lookupDeviceID - Searches WURFL device data using its wurfl_id value
 * The returned data can be shared with the client cache and other callers: do not modify it.
 * @param wurflId {string} the unique id of a WURFL device
 * @return {JSONDeviceData} a structure with the device information and capabilities
 */
WmClient.prototype.lookupDeviceID = async function (wurflId) {

    const lHeaders = {}
    let reqData = new model.Request(lHeaders, this.reqStaticCaps, this.reqVCaps, wurflId);
    return this.genericRequest('POST', '/v2/lookupdeviceid/json', reqData, parseDevice, CACHE_TYPE_DEVICE_ID);
}

WmClient.prototype.createPath = function (path) {

    if (this.baseURI.length > 0) {
        return "/" + this.baseURI + path
    } else {
        return path
    }
}

/**
 * Creates the full path of the API call
 * @param {string} path path part of a URL
 * @return {string} the full URL
 */
WmClient.prototype.createFullUrl = function (path) {
    // The port is optional: without it the ':' separator is left out too
    const port = isUndefinedOrNull(this.port) || this.port === '' ? '' : ':' + this.port
    return this.scheme + '//' + this.host + port + this.createPath(path)
}

/**
 * getInfo - Returns information about the running WM server and API
 * @return {JSONInfoData} A structure holding info about WM server and the capabilities it exposes
 */
WmClient.prototype.getInfo = async function () {

    let full_url = this.createFullUrl('/v2/getinfo/json')
    let info = parseInfo(await http.get(full_url, this.httpTimeout, CLIENT_USER_AGENT))
    this.clearCachesIfNeeded(info.ltime)
    return info
}

/**
 * Creates a WMClient
 * @param scheme {string} protocol scheme: http or https, in any case, optionally followed by ":" or "://"
 * (optional: without it http is used)
 * @param host {string} IP of the WURFL Microservice server
 * @param port {string} port number of the WURFL Microservice server (optional: without it the scheme default is used)
 * @param baseURI {string} additional part of the path (optional; leading and trailing slashes are ignored)
 * @return {WmClient} the client object to use for accessing WM server
 */
async function create(scheme, host, port, baseURI) {
    // Without a host the URL would be read in a different way (http:///v2/getinfo/json has the host "v2")
    if (isUndefinedOrNull(host) || host === '') {
        throw new Error('Invalid URL: the host is empty')
    }
    const client = new WmClient(normalizeScheme(scheme), host, port, baseURI);
    let info = await client.getInfo()
    client.importantHeaders = info.importantHeaders
    client.staticCaps = info.staticCaps
    client.virtualCaps = info.virtualCaps
    client.staticCaps.sort()
    client.virtualCaps.sort()
    return client
}

// internal use only: returns the scheme as the URL needs it, "http:" or "https:". Schemes are case-insensitive,
// and the ":" or "://" that follows the name in a URL is accepted. An undefined, null or empty scheme gives http.
function normalizeScheme(scheme) {
    if (isUndefinedOrNull(scheme) || scheme === '') {
        return 'http:'
    }
    const name = String(scheme).toLowerCase().replace(/:(\/\/)?$/, '')
    if (name !== 'http' && name !== 'https') {
        throw new Error(`Unknown protocol ${scheme}`)
    }
    return name + ':'
}

const checkData = (jsonInfoData) => {
    // A server may expose only static or only virtual capabilities, but not none at all
    return jsonInfoData.wmVersion.length > 0 &&
        jsonInfoData.wurflAPIVersion.length > 0 &&
        jsonInfoData.wurflInfo.length > 0 &&
        (jsonInfoData.staticCaps.length > 0 || jsonInfoData.virtualCaps.length > 0);
}

/**
 * setRequestedCapabilities - set the given capability names to the set they belong (static or virtual).
 * It replaces both the static and the virtual selection. Invalid names are ignored: if no name is valid,
 * or the list is null or undefined, the server returns all capabilities.
 * @param caps {array} list of capabilities that you want to select from the ones exposed by the server
 * @return {void} Nothing
 *
 * @deprecated This method is deprecated and will be removed in a future version.
 */
WmClient.prototype.setRequestedCapabilities = function (caps) {

    if (isUndefinedOrNull(caps)) {
        this.reqStaticCaps = null
        this.reqVCaps = null
        this.clearCaches()
        return;
    }

    let capNames = []
    let vcapNames = []

    for (let i = 0; i < caps.length; i++) {
        let name = caps[i]
        if (this.hasStaticCapability(name)) {
            capNames.push(name)
        } else if (this.hasVirtualCapability(name)) {
            vcapNames.push(name)
        }
    }
    this.reqStaticCaps = capNames
    this.reqVCaps = vcapNames
    // cached results hold the previous capability list
    this.clearCaches()
}

/**
 * setRequestedStaticCapabilities - set the given static capability names to that the client requires to the WM server
 * @param stCaps {array} list of static capabilities that you want to select from the ones exposed by the server.
 * Non static or non existing capabilities will be ignored. If the list contains names but none is a valid
 * static capability name, the current selection is kept. An empty list empties the static selection; a null or
 * undefined list resets it. When both selections are empty, the server returns all capabilities.
 * @return {void} Nothing
 */

WmClient.prototype.setRequestedStaticCapabilities = function (stCaps) {

    if (isUndefinedOrNull(stCaps)) {
        this.reqStaticCaps = null
        this.clearCaches()
        return
    }

    let capNames = [];

    for (let i = 0; i < stCaps.length; i++) {
        let name = stCaps[i]
        if (this.hasStaticCapability(name)) {
            capNames.push(name)
        }
    }
    if (capNames.length === 0 && stCaps.length > 0) {
        // only invalid names: emptying the list could make the server return all capabilities
        return
    }
    this.reqStaticCaps = capNames
    // cached results hold the previous capability list
    this.clearCaches()
}

/**
 * setRequestedVirtualCapabilities - set the given virtual capability names to that the client requires to the WM server
 * @param vCaps {array} list of virtual capabilities that you want to select from the ones exposed by the server.
 * Non virtual or non existing capabilities will be ignored. If the list contains names but none is a valid
 * virtual capability name, the current selection is kept. An empty list empties the virtual selection; a null or
 * undefined list resets it. When both selections are empty, the server returns all capabilities.
 * @return {void} Nothing
 */
WmClient.prototype.setRequestedVirtualCapabilities = function (vCaps) {

    if (isUndefinedOrNull(vCaps)) {
        this.reqVCaps = null
        this.clearCaches()
        return;
    }

    let vcapNames = []

    for (let i = 0; i < vCaps.length; i++) {
        let name = vCaps[i]
        if (this.hasVirtualCapability(name)) {
            vcapNames.push(name)
        }
    }
    if (vcapNames.length === 0 && vCaps.length > 0) {
        // only invalid names: emptying the list could make the server return all capabilities
        return
    }
    this.reqVCaps = vcapNames
    // cached results hold the previous capability list
    this.clearCaches()
}

/**
 * lookupRequest - detects a device and returns its data in JSON format
 * The returned data can be shared with the client cache and other callers: do not modify it.
 * @param nodeReq {http.IncomingMessage|Request|Object} an HTTP request: a Node.js request (headers object with
 * lowercase names) or a Fetch API Request (Bun, Deno, edge runtimes), whose headers is a Headers object.
 * A plain object of headers is accepted too, see lookupHeaders.
 * @return {JSONDeviceData} a structure with the device information and capabilities
 */
WmClient.prototype.lookupRequest = async function (nodeReq) {
    return this.lookupHeaders(isUndefinedOrNull(nodeReq.headers) ? nodeReq : nodeReq.headers)
}

/**
 * lookupHeaders - detects a device from a map of HTTP headers and returns its data in JSON format
 * The returned data can be shared with the client cache and other callers: do not modify it.
 * @param headers {Object|Headers} header names and values. Names are matched case-insensitively, and only the
 * ones the server uses for detection (see importantHeaders) are sent. A header with several values (an array) is
 * detected from its first value, and a number is sent as text.
 * @return {JSONDeviceData} a structure with the device information and capabilities
 */
WmClient.prototype.lookupHeaders = async function (headers) {
    const getHeader = headerGetter(headers)
    // copy the headers the server needs
    let lookupHeaders = {};
    for (let i = 0; i < this.importantHeaders.length; i++) {
        const name = this.importantHeaders[i]
        const h = headerValue(getHeader(name))
        if (h !== '') {
            lookupHeaders[name] = h
        }
    }
    let wmReq = new model.Request(lookupHeaders, this.reqStaticCaps, this.reqVCaps);
    return await this.genericRequest('POST', '/v2/lookuprequest/json', wmReq, parseDevice, CACHE_TYPE_HEADERS)
}

/**
 * hasStaticCapability - returns true if the given capName exist in this client' static capability set, false otherwise
 * @param capName {string} static capability name
 * @return {boolean}
 */
WmClient.prototype.hasStaticCapability = function (capName) {
    return this.staticCaps.indexOf(capName) !== -1
};

/**
 * hasVirtualCapability - returns true if the given capName exist in this client' virtual capability set, false otherwise
 * @param vcapName {string} the virtual capability name
 * @return {boolean}
 */
WmClient.prototype.hasVirtualCapability = function (vcapName) {
    return this.virtualCaps.indexOf(vcapName) !== -1
};

/**
 * getCapabilityCount - returns the number of capabilities of a device
 * @param device {JSONDeviceData} a device returned by one of the lookup functions
 * @return {number} the number of capabilities, or 0 if the device is undefined or has no capabilities
 */
WmClient.prototype.getCapabilityCount = function (device) {
    if (isUndefinedOrNull(device) || (isUndefinedOrNull(device.capabilities))) {
        return 0;
    }
    return Object.keys(device.capabilities).length
};

/**
 * getAllDeviceMakes returns identity data for all devices in WM server
 * @return {Array} the list of the device makers
 */
WmClient.prototype.getAllDeviceMakes = async function () {
    const deviceMakesMap = await this.getDeviceMakesMap()
    return Array.from(deviceMakesMap.keys())
}

/**
 * getAllDevicesForMake Returns an array of an aggregate containing model_names + marketing_names for the given Make.
 * @param make {string} name of a device maker (eg: 'Apple')
 * @return {Array} An aggregate containing model_names + marketing_names for the given Make
 */
WmClient.prototype.getAllDevicesForMake = async function (make) {
    const deviceMakesMap = await this.getDeviceMakesMap()
    const devices = deviceMakesMap.get(make)
    if (devices === undefined) {
        throw new Error('WM server error : ' + make + ' does not exist')
    }
    // A copy, so that changes made by the caller do not reach the stored list
    return devices.map((d) => new model.JSONModelMktName(d.modelName, d.marketingName))
}

// For internal use only: returns the stored Map of brand_name -> [JSONModelMktName], downloading it on first use
// and again after a clear. The returned Map and its arrays must not be modified.
WmClient.prototype.getDeviceMakesMap = function () {
    return this.sharedListDownload('deviceMakesMap', 'deviceMakesDownload', () => this.downloadDeviceMakesMap())
}

// For internal use only: downloads the make/model list and builds its Map
WmClient.prototype.downloadDeviceMakesMap = async function () {
    const allDevices = await http.get(this.createFullUrl('/v2/alldevices/json'), this.httpTimeout, CLIENT_USER_AGENT)
    const deviceMakesMap = new Map()
    for (let i = 0; i < allDevices.length; i++) {
        const bn = allDevices[i].brand_name
        if (isUndefinedOrNull(bn) || bn === '') {
            continue
        }
        let devices = deviceMakesMap.get(bn)
        if (devices === undefined) {
            devices = []
            deviceMakesMap.set(bn, devices)
        }
        devices.push(new model.JSONModelMktName(allDevices[i].model_name, allDevices[i].marketing_name))
    }
    return deviceMakesMap
}

/**
 * getAllOSes returns of all devices device_os capabilities
 * @return {Array} list of device OSes
 */
WmClient.prototype.getAllOSes = async function () {
    const devOsVerMap = await this.getDeviceOsVerMap()
    return Array.from(devOsVerMap.keys())
}

/**
 * getAllVersionsForOS Returns an array of all devices device_os_version for a given device_os cap.
 * @param {string} device_os device OS name for which you want to get the list of versions
 */
WmClient.prototype.getAllVersionsForOS = async function (device_os) {
    const devOsVerMap = await this.getDeviceOsVerMap()
    const versions = devOsVerMap.get(device_os)
    if (versions === undefined) {
        throw new Error('WM server error : ' + device_os + ' does not exist')
    }
    // filter() strips all empty elements, and returns a new array
    return versions.filter((element) => element !== '')
}

// For internal use only: returns the stored Map of device_os -> [device_os_version], downloading it on first use
// and again after a clear. The returned Map and its arrays must not be modified.
WmClient.prototype.getDeviceOsVerMap = function () {
    return this.sharedListDownload('deviceOsVerMap', 'deviceOsVerDownload', () => this.downloadDeviceOsVerMap())
}

// For internal use only: downloads the OS/version list and builds its Map
WmClient.prototype.downloadDeviceOsVerMap = async function () {
    const allDevices = await http.get(this.createFullUrl('/v2/alldeviceosversions/json'), this.httpTimeout, CLIENT_USER_AGENT)
    const deviceOsVerMap = new Map()
    for (let i = 0; i < allDevices.length; i++) {
        const os = allDevices[i].device_os
        if (isUndefinedOrNull(os) || os === '') {
            continue
        }
        let versions = deviceOsVerMap.get(os)
        if (versions === undefined) {
            versions = []
            deviceOsVerMap.set(os, versions)
        }
        versions.push(allDevices[i].device_os_version)
    }
    return deviceOsVerMap
}

// For internal use only: returns the list stored in this[mapField], downloading it if the client has none.
// Calls made while a download is in progress share it (this[downloadField] holds its promise), so the list is
// downloaded once. A failed download is not kept: the next call downloads again. The list is stored only if the
// caches were not cleared while it was downloaded (see cacheGeneration): it can belong to the old server data.
WmClient.prototype.sharedListDownload = function (mapField, downloadField, download) {
    if (this[mapField].size > 0) {
        return Promise.resolve(this[mapField])
    }
    if (this[downloadField] !== undefined) {
        return this[downloadField]
    }
    const generation = this.cacheGeneration
    const pending = download()
        .then((map) => {
            if (generation === this.cacheGeneration) {
                this[mapField] = map
            }
            return map
        })
        .finally(() => {
            // clearCaches() may have dropped it already, and a new download may have started
            if (this[downloadField] === pending) {
                this[downloadField] = undefined
            }
        })
    this[downloadField] = pending
    return pending
}

// for internal use only
WmClient.prototype.genericRequest = async function (method, path, reqData, parseCb, cacheType) {

    // Only lookups use a cache (cacheType is undefined for the other requests, and so is the cache)
    const cache = this.getCache(cacheType)
    let cacheKey
    if (!isUndefinedOrNull(cache)) {
        // User-Agent based lookups are cached by their headers, device ID lookups by the requested ID
        cacheKey = cacheType === CACHE_TYPE_HEADERS ? this.getUserAgentCacheKey(reqData.lookup_headers) : reqData.wurfl_id
        const cachedDevice = cache.get(cacheKey)
        if (!isUndefinedOrNull(cachedDevice)) {
            this.countCacheAccess(cacheType, true)
            return cachedDevice
        }
    }
    const generation = this.cacheGeneration
    let result
    if (method === 'GET') {
        result = parseCb(await http.get(this.createFullUrl(path), this.httpTimeout, CLIENT_USER_AGENT))
    } else if (method === 'POST') {
        result = parseCb(await http.post(this.createFullUrl(path), reqData, this.httpTimeout, CLIENT_USER_AGENT))
    }
    // The server reports errors as a normal HTTP 200 response with an error message: throw it
    // for every lookup, before anything is cached.
    if (!isUndefinedOrNull(result) && !isUndefinedOrNull(result.error) && result.error.length > 0) {
        throw new Error(result.error)
    }
    this.addToCache(cacheType, cacheKey, result, generation)
    if (!isUndefinedOrNull(cache)) {
        this.countCacheAccess(cacheType, false)
    }
    return result
}

/**
 * getApiVersion, returns the client API version
 * @return {string} this client API version
 */
WmClient.prototype.getApiVersion = () => {
    return API_VERSION
}

/**
 * Clears the client caches. The cache statistics are reset too (see getCacheStats).
 */
WmClient.prototype.clearCaches = function () {
    if (!isUndefinedOrNull(this.uaCache)) {
        this.uaCache.reset()
    }

    if (!isUndefinedOrNull(this.devIdCache)) {
        this.devIdCache.reset()
    }

    this.deviceMakesMap = new Map()
    this.deviceOsVerMap = new Map()
    // Calls made from now on must not join a download of the old data
    this.deviceMakesDownload = undefined
    this.deviceOsVerDownload = undefined
    this.cacheGeneration++
    this.resetCacheStats()
};

WmClient.prototype.safePut = function (cacheType, ckey, cvalue) {
    const cache = this.getCache(cacheType)
    if (!isUndefinedOrNull(cache)) {
        cache.set(ckey, cvalue)
    }
};

// internal use only: returns the cache used by the given cache type (undefined if it has none or is not enabled)
WmClient.prototype.getCache = function (cacheType) {
    if (cacheType === CACHE_TYPE_HEADERS) {
        return this.uaCache
    }
    if (cacheType === CACHE_TYPE_DEVICE_ID) {
        return this.devIdCache
    }
    return undefined
}

// internal use only: counts a cache hit or miss for the cache statistics
WmClient.prototype.countCacheAccess = function (cacheType, hit) {
    const prefix = cacheType === CACHE_TYPE_HEADERS ? 'userAgentCache' : 'deviceIdCache'
    this[prefix + (hit ? 'Hits' : 'Misses')]++
}

/**
 * getCacheStats - returns how many lookups were served by the caches (hits) and how many had to ask the
 * server (misses), for the user-agent cache and for the device ID cache, since the statistics were last reset.
 * They are reset by resetCacheStats() and by clearCaches(), which runs when the server data changes.
 * @return {{userAgentCacheHits: number, userAgentCacheMisses: number, deviceIdCacheHits: number,
 * deviceIdCacheMisses: number, lastResetTimestamp: number}} the counters, and the time of the last reset
 * as a Unix timestamp in seconds
 */
WmClient.prototype.getCacheStats = function () {
    return {
        userAgentCacheHits: this.userAgentCacheHits,
        userAgentCacheMisses: this.userAgentCacheMisses,
        deviceIdCacheHits: this.deviceIdCacheHits,
        deviceIdCacheMisses: this.deviceIdCacheMisses,
        lastResetTimestamp: this.lastResetTimestamp,
    }
}

/**
 * resetCacheStats - sets the cache statistics to zero. The cached devices are not removed (see clearCaches).
 */
WmClient.prototype.resetCacheStats = function () {
    this.userAgentCacheHits = 0
    this.userAgentCacheMisses = 0
    this.deviceIdCacheHits = 0
    this.deviceIdCacheMisses = 0
    this.lastResetTimestamp = nowInSeconds()
}

/**
 * getActualCacheSizes - returns the number of entries in the caches
 * @return {number[]} the size of the device ID cache, then the size of the user-agent cache
 * (0 when the caches are not enabled, see setCacheSize)
 */
WmClient.prototype.getActualCacheSizes = function () {
    const deviceIdCacheSize = isUndefinedOrNull(this.devIdCache) ? 0 : this.devIdCache.itemCount
    const userAgentCacheSize = isUndefinedOrNull(this.uaCache) ? 0 : this.uaCache.itemCount
    return [deviceIdCacheSize, userAgentCacheSize]
}

/**
 * setCacheSize - creates new, empty caches: the user-agent cache with the given size, the device ID cache with a
 * fixed size of 20000 entries. As in the Go client, a negative size keeps nothing in the user-agent cache (every
 * user-agent lookup asks the server and counts as a miss), and 0 sets no limit. A string holding an integer
 * ("1000") is read as that number; any other value (undefined, null, NaN, a fraction...) sets no limit.
 * @param uaMaxEntries {int} maximum number of entries of the user-agent cache
 */
WmClient.prototype.setCacheSize = function (uaMaxEntries) {
    this.uaCache = LRU(userAgentCacheMax(uaMaxEntries))
    this.devIdCache = LRU(20000) // Device ID uses a fixed size
}

// internal use only: the LRU maximum for the size given to setCacheSize (see there)
function userAgentCacheMax(size) {
    const n = typeof size === 'string' && size.trim() !== '' ? Number(size) : size
    if (!Number.isInteger(n) || n === 0) {
        return Infinity
    }
    return n < 0 ? 0 : n
}

// internal use only
function parseInfo(data) {
    // The server may send null, or omit the field, when it has no capabilities of that kind
    let static_caps = isUndefinedOrNull(data.static_caps) ? [] : data.static_caps
    let virtual_caps = isUndefinedOrNull(data.virtual_caps) ? [] : data.virtual_caps
    let info = new model.JSONInfoData(
        data.wurfl_api_version,
        data.wurfl_info,
        data.wm_version,
        data.important_headers,
        static_caps,
        virtual_caps,
        data.ltime)
    if (!checkData(info)) {
        throw Error("server returned invalid or empty data")
    }
    return info;
}

// internal use only
function parseDevice(data) {

    return new model.JSONDeviceData(
        data.apiVersion,
        data.capabilities,
        data.error,
        data.mtime,
        data.ltime)
}

// internal use only: returns a function that reads a header value by name, ignoring the case of the names.
// headers can be a plain object (e.g. the headers of a Node.js request) or a Fetch API Headers object.
function headerGetter(headers) {
    if (typeof headers.get === 'function') {
        return (name) => headers.get(name)
    }
    const lowerCaseHeaders = {}
    for (const name of Object.keys(headers)) {
        lowerCaseHeaders[name.toLowerCase()] = headers[name]
    }
    return (name) => lowerCaseHeaders[name.toLowerCase()]
}

// internal use only: the value of a header as the server needs it, a string ('' when there is none).
// An array (a header with several values) gives its first value, as Go's http.Header.Get; a number gives its text.
function headerValue(value) {
    if (Array.isArray(value)) {
        value = value[0]
    }
    if (typeof value === 'number') {
        return String(value)
    }
    return typeof value === 'string' ? value : ''
}

// internal use only: the current time as a Unix timestamp in seconds
function nowInSeconds() {
    return Math.floor(Date.now() / 1000)
}

/**
 * isUndefinedOrNull - internal use only: tells whether a value is missing.
 * The loose comparison (==, not ===) is on purpose: value == null is true for null and for undefined, and false
 * for every other value, including 0, '', false and NaN.
 * @param value {*} any value
 * @return {boolean} true if the value is undefined or null, false otherwise
 */
function isUndefinedOrNull(value) {
    return value == null
}

/**
 * keyFieldTag - the character that marks which important header a cache key field comes from
 * @param index {int} position of the header in importantHeaders
 * @return {string} one character, code index + 1 (at most 0xfe)
 */
function keyFieldTag(index) {
    return String.fromCharCode(index >= 0xfe ? 0xfe : index + 1)
}

/**
 * getUserAgentCacheKey - returns the cache key of the given headers. Header names must be spelled as in
 * importantHeaders. Each non-empty value is stored as: one tag character (header index + 1), the value, one \0.
 * The tags and separators make the key unambiguous: "ab"+"c" and "a"+"bc" give different keys.
 * @param headers {object} map of header names and values
 * @return {string} the cache key
 */
WmClient.prototype.getUserAgentCacheKey = function (headers) {
    let cacheKey = ''
    for (let i = 0; i < this.importantHeaders.length; i++) {
        const h_val = headers[this.importantHeaders[i]]
        if (!isUndefinedOrNull(h_val) && h_val !== '') {
            cacheKey += keyFieldTag(i) + h_val + '\0'
        }
    }
    return cacheKey
}

const ANSIC_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const ANSIC_RE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) ( ?\d\d?) (\d\d):(\d\d):(\d\d) (\d{4})$/

/**
 * parseLtime - reads a load time in the server format, Go's time.ANSIC (e.g. "Thu Dec 10 08:57:48 2026",
 * the day padded with a space). The value has no time zone: it is read as UTC, which is enough to compare
 * two values of the same server.
 * @param ltime {string} the load time
 * @return {number} milliseconds since the epoch, or NaN if ltime is not in that format
 */
function parseLtime(ltime) {
    const m = typeof ltime === 'string' ? ANSIC_RE.exec(ltime) : null
    if (m === null) {
        return NaN
    }
    const month = ANSIC_MONTHS.indexOf(m[1])
    const [day, hours, minutes, seconds, year] = [m[2], m[3], m[4], m[5], m[6]].map(Number)
    const t = Date.UTC(year, month, day, hours, minutes, seconds)
    const d = new Date(t)
    // Reject out-of-range values (Feb 30, 25:00:00...), which Date.UTC would roll over
    if (d.getUTCDate() !== day || d.getUTCMonth() !== month || d.getUTCHours() !== hours ||
        d.getUTCMinutes() !== minutes || d.getUTCSeconds() !== seconds) {
        return NaN
    }
    return t
}

/**
 * clearCachesIfNeeded - clears the caches if the given load time of the server data is later than the one stored
 * in the client, and stores the new one.
 * If both values are in the server format, only a later ltime clears: an earlier one comes from a response made
 * before the last reload and is ignored. If one of them is not, any change clears.
 * @param ltime {string} load time of the WURFL data on the server. An undefined, null or empty value carries no
 * information (the server sends an empty one with its error answers): it is ignored, and the caches are kept.
 */
WmClient.prototype.clearCachesIfNeeded = function (ltime) {
    if (isUndefinedOrNull(ltime) || ltime === '' || ltime === this.ltime) {
        return
    }
    const t = parseLtime(ltime)
    const clientT = parseLtime(this.ltime)
    if (!isNaN(t) && !isNaN(clientT) && t <= clientT) {
        return
    }
    this.clearCaches()
    this.ltime = ltime
}

/**
 * addToCache - internal use only: checks the server load time of a lookup result (see clearCachesIfNeeded),
 * then adds the result to the cache of its type.
 * The result is not cached if the caches were cleared while the request was in progress (server reload or
 * capability change), because it can belong to the old state. A result whose own ltime causes the clear belongs
 * to the new state and is cached.
 * @param cacheType {string} the cache type. If different from CACHE_TYPE_HEADERS or CACHE_TYPE_DEVICE_ID it is ignored
 * @param cacheKey {string} cache key; undefined when the client has no cache for this lookup
 * @param result {JSONDeviceData} the lookup result
 * @param generation {number} the cacheGeneration read when the request started
 * @return {void} Nothing
 */
WmClient.prototype.addToCache = function (cacheType, cacheKey, result, generation) {
    // Clear cache if last load time of wurfl.xml on server has changed
    const beforeClear = this.cacheGeneration
    this.clearCachesIfNeeded(result.ltime)
    if (this.cacheGeneration !== beforeClear) {
        generation = this.cacheGeneration
    }
    // The key is the one used for the cache lookup: the header values, or the requested device ID
    if (!isUndefinedOrNull(cacheKey) && generation === this.cacheGeneration) {
        this.safePut(cacheType, cacheKey, result)
    }
}

/**
 * SetHTTPTimeout sets the timeout of every request of this client, in milliseconds.
 * Anything but a positive integer number (zero, a negative number, a string...) is not a valid timeout:
 * the default of 10000 milliseconds is used instead.
 * @param timeout {int} timeout in milliseconds
 */
WmClient.prototype.setHTTPTimeout = function (timeout) {
    this.httpTimeout = Number.isInteger(timeout) && timeout > 0 ? timeout : DEFAULT_HTTP_TIMEOUT
}

module.exports.create = create;
