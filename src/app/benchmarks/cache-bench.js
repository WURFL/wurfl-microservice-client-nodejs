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
// Benchmark of the LRU cache that serves the user-agent lookups.
// It needs only Node.js 18 or later: no WURFL Microservice server and no npm install.
//
// WHAT IT MEASURES
// It fills a cache with every distinct key, then times get() on a sequence of keys in which one "hot" key
// takes a given share of the accesses, as in real traffic. Each key is a new string object, like the
// header value of a new request, so that no work is shared between lookups. Every get() is a cache hit:
// the server round trip of a miss is left out (see lookup-bench.js for that).
//
// HOW TO RUN IT (the examples run from src/app, but any folder works with the script path adjusted;
// --file and --cache paths are relative to the current directory)
//   node benchmarks/cache-bench.js
//       generated user-agents, hot key 0%, 8%, 28% and 50% of the accesses
//   node benchmarks/cache-bench.js --file /path/to/user-agents.txt
//       real traffic: the user-agents of the file, in the file order
//   node benchmarks/cache-bench.js --cache /path/to/candidate-cache.js
//       the same measure with another cache, to compare it with the current one. The module must export
//       the same function as cache.js: LRU(maxEntries) returning an object with get(key) and set(key, value).
//
// OPTIONS
//   --file <path>     user-agent file, one per line: its order is used as the access sequence
//                     (default: generated user-agents, with the hot key shares below)
//   --lookups <n>     number of get() calls per run (default 500000)
//   --unique <n>      distinct generated user-agents, without --file (default 33000)
//   --hot <list>      hot key shares in percent, comma separated, without --file (default 0,8,28,50)
//   --size <n>        cache size (default 100000, as in massive_detection_example.js)
//   --cache <path>    cache module to measure instead of ../cache.js
//
// OUTPUT, one line per access sequence:
//   get   microseconds per get() of the cache, the median of 3 runs. A time that grows with the hot key
//         share is the problem of the 3.4.0 cache; a good LRU takes about the same time whatever the share.
const fs = require('fs')
const path = require('path')

const args = parseArgs(process.argv.slice(2))
const LOOKUPS = intArg(args.lookups, 500000)
const UNIQUE = intArg(args.unique, 33000)
const SIZE = intArg(args.size, 100000)
const HOT_SHARES = (args.hot || '0,8,28,50').split(',').map(Number)
const cachePath = args.cache ? path.resolve(args.cache) : path.join(__dirname, '..', 'cache.js')
const LRU = require(cachePath)
const RUNS = 3

function main() {
    console.log(`Node ${process.version}, cache module ${cachePath}`)
    console.log(`cache size ${SIZE}, ${LOOKUPS} get() calls per run, median of ${RUNS} runs\n`)
    if (args.file) {
        const sequence = fs.readFileSync(args.file, 'latin1').split('\n').filter(Boolean).slice(0, LOOKUPS)
        report(`${path.basename(args.file)} (hot key ${percent(hotShare(sequence))})`, sequence)
    } else {
        const uas = generatedUserAgents(UNIQUE)
        for (const share of HOT_SHARES) {
            report(`generated, hot key ${share}%`, skewedSequence(uas, LOOKUPS, share / 100))
        }
    }
}

function report(label, sequence) {
    const unique = [...new Set(sequence)]
    const us = median(RUNS, () => timeGets(sequence, unique))
    console.log(`${label.padEnd(36)} get ${us.toFixed(3).padStart(8)} us   (${unique.length} distinct keys)`)
}

// Microseconds per get() on a cache that holds every key
function timeGets(sequence, unique) {
    const value = { capabilities: {} }
    const cache = LRU(SIZE)
    for (const key of unique) {
        cache.set(key, value)
    }
    const keys = sequence.map(freshCopy)
    let misses = 0
    const start = process.hrtime.bigint()
    for (const key of keys) {
        if (cache.get(key) === undefined) misses++
    }
    const ns = Number(process.hrtime.bigint() - start)
    if (misses > 0 && unique.length <= SIZE) {
        throw new Error(`${misses} unexpected cache misses`)
    }
    return ns / keys.length / 1000
}

// A string with the same characters in a new object, so that no hash or comparison result is shared
function freshCopy(s) {
    return (' ' + s).slice(1)
}

function generatedUserAgents(n) {
    const uas = []
    for (let i = 0; i < n; i++) {
        uas.push(`Mozilla/5.0 (Linux; Android ${8 + i % 7}; Device-${i}) AppleWebKit/537.36 ` +
            `(KHTML, like Gecko) Chrome/${100 + i % 30}.0.${i}.0 Mobile Safari/537.36`)
    }
    return uas
}

// share of the accesses go to uas[0], the others are uniform over all the user-agents (deterministic)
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

function hotShare(sequence) {
    const counts = new Map()
    let max = 0
    for (const key of sequence) {
        const c = (counts.get(key) || 0) + 1
        counts.set(key, c)
        if (c > max) max = c
    }
    return max / sequence.length
}

function median(runs, fn) {
    const results = []
    for (let i = 0; i < runs; i++) results.push(fn())
    return results.sort((a, b) => a - b)[Math.floor(runs / 2)]
}

function percent(x) {
    return (x * 100).toFixed(1) + '%'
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

main()
