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
// End-to-end benchmark of lookupUserAgent() with the cache enabled.
// It needs Node.js 18 or later and a running WURFL Microservice server (no npm install), for example:
//   docker run --rm -p 8080:80 docker.scientiamobile.com/<account>/wurfl-microservice.server
//
// WHAT IT MEASURES
// The lookups run one at a time, through the client, in two passes over the same user-agents:
//   pass 1: starts with an empty cache, so each distinct user-agent asks the server once and the
//           others are cache hits: a realistic mix of server round trips and cache hits
//   pass 2: every lookup is a cache hit, so it measures the client and its cache alone
// The server load and the network change pass 1 from run to run; pass 2 does not depend on them.
//
// HOW TO RUN IT (the examples run from src/app, but any folder works with the script path adjusted;
// --file and --cache paths are relative to the current directory)
//   node benchmarks/lookup-bench.js
//       server at WM_URL or http://localhost:8080, generated user-agents, hot key 28% of the lookups
//   node benchmarks/lookup-bench.js --url http://wm-host:8080 --file /path/to/user-agents.txt
//       another server, and the user-agents of a real traffic file, in the file order
//   node benchmarks/lookup-bench.js --cache /path/to/candidate-cache.js
//       the same lookups with another cache, to compare it with the current one. The module must export
//       the same function as cache.js: LRU(maxEntries) returning an object with the API of cache.js.
//
// OPTIONS
//   --url <url>       WURFL Microservice server (default: WM_URL, or http://localhost:8080)
//   --file <path>     user-agent file, one per line, used in its order
//                     (default: generated user-agents, one of them taking --hot percent of the lookups)
//   --lookups <n>     number of lookups per pass (default 500000)
//   --unique <n>      distinct generated user-agents, without --file (default 33000)
//   --hot <n>         hot key share in percent, without --file (default 28)
//   --size <n>        user-agent cache size (default 100000)
//   --cache <path>    cache module to use instead of ../cache.js
//
// OUTPUT, one line per pass:
//   lookups/s         lookups per second, the number to compare between two caches
//   s                 duration of the pass in seconds
//   hits, misses      cache statistics of the pass (getCacheStats): misses are the requests sent to the server
const fs = require('fs')
const path = require('path')
const wmclient = require('../wmclient')

const args = parseArgs(process.argv.slice(2))
const url = new URL(args.url || process.env.WM_URL || 'http://localhost:8080')
const LOOKUPS = intArg(args.lookups, 500000)
const UNIQUE = intArg(args.unique, 33000)
const HOT = Number(args.hot === undefined ? 28 : args.hot)
const SIZE = intArg(args.size, 100000)

async function main() {
    const userAgents = args.file
        ? fs.readFileSync(args.file, 'latin1').split('\n').filter(Boolean).slice(0, LOOKUPS)
        : skewedSequence(generatedUserAgents(UNIQUE), LOOKUPS, HOT / 100)
    const source = args.file ? path.basename(args.file) : `generated, hot key ${HOT}%`

    const client = await wmclient.create(url.protocol, url.hostname, url.port,
        url.pathname.replace(/^\/+|\/+$/g, ''))
    client.setCacheSize(SIZE)
    let cacheModule = 'cache.js'
    if (args.cache) {
        // uaCache is public: replacing it is enough to run the client with another cache
        cacheModule = path.resolve(args.cache)
        client.uaCache = require(cacheModule)(SIZE)
    }

    console.log(`Node ${process.version}, client ${client.getApiVersion()}, ` +
        `server ${url.origin} (${(await client.getInfo()).wmVersion}), cache module ${cacheModule}, cache size ${SIZE}`)
    console.log(`${userAgents.length} lookups per pass, ${source}\n`)

    for (const pass of [1, 2]) {
        // a new string object per lookup, like the header value of a new request
        const keys = userAgents.map(s => (' ' + s).slice(1))
        client.resetCacheStats()
        const start = process.hrtime.bigint()
        for (const ua of keys) {
            await client.lookupUserAgent(ua)
        }
        const seconds = Number(process.hrtime.bigint() - start) / 1e9
        const stats = client.getCacheStats()
        console.log(`pass ${pass}: ${Math.round(keys.length / seconds).toString().padStart(8)} lookups/s` +
            `   ${seconds.toFixed(2)} s   hits ${stats.userAgentCacheHits}   misses ${stats.userAgentCacheMisses}`)
    }
}

function generatedUserAgents(n) {
    const uas = []
    for (let i = 0; i < n; i++) {
        uas.push(`Mozilla/5.0 (Linux; Android ${8 + i % 7}; Device-${i}) AppleWebKit/537.36 ` +
            `(KHTML, like Gecko) Chrome/${100 + i % 30}.0.${i}.0 Mobile Safari/537.36`)
    }
    return uas
}

// share of the lookups go to uas[0], the others are uniform over all the user-agents (deterministic)
function skewedSequence(uas, n, share) {
    const random = mulberry32(12345)
    const out = new Array(n)
    for (let i = 0; i < n; i++) {
        out[i] = random() < share ? uas[0] : uas[Math.floor(random() * uas.length)]
    }
    return out
}

// small seeded pseudo-random generator, returns numbers in [0, 1)
function mulberry32(seed) {
    return function () {
        seed = (seed + 0x6d2b79f5) | 0
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

function parseArgs(argv) {
    const out = {}
    for (let i = 0; i < argv.length; i++) {
        if (!argv[i].startsWith('--') || i + 1 >= argv.length) {
            console.error(`Bad argument ${argv[i]}; see the usage at the top of ${__filename}`)
            process.exit(2)
        }
        out[argv[i].slice(2)] = argv[++i]
    }
    return out
}

function intArg(value, fallback) {
    return value === undefined ? fallback : parseInt(value, 10)
}

main().catch(error => {
    console.error(error.message)
    process.exit(1)
})
