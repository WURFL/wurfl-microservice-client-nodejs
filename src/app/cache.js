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

/**
 * LRUCache - a fixed size, least recently used cache.
 * Replaces the lru-cache 4.x dependency and keeps the part of its API the client
 * exposes through uaCache and devIdCache (get, set, has, del, reset, keys, itemCount, length).
 * A Map finds the entries, a doubly linked list keeps them in use order: head is the most
 * recently used entry, tail the least recently used one. A hit only relinks its node, the Map
 * is not written. Moving an entry with Map delete+set on every hit gets slower the more often
 * the same keys are hit.
 * @param max {number} maximum number of entries; 0 keeps nothing. Infinity, or anything that is not a number
 * of 0 or more, sets no limit.
 * @constructor
 */
function LRUCache(max) {
    if (!(this instanceof LRUCache)) {
        return new LRUCache(max)
    }
    this.max = typeof max === 'number' && max >= 0 ? max : Infinity
    this.map = new Map()
    this.head = null
    this.tail = null
}

function Node(key, value) {
    this.key = key
    this.value = value
    this.prev = null
    this.next = null
}

LRUCache.prototype.unlink = function (node) {
    if (node.prev !== null) {
        node.prev.next = node.next
    } else {
        this.head = node.next
    }
    if (node.next !== null) {
        node.next.prev = node.prev
    } else {
        this.tail = node.prev
    }
    node.prev = null
    node.next = null
}

LRUCache.prototype.pushFront = function (node) {
    node.next = this.head
    if (this.head !== null) {
        this.head.prev = node
    }
    this.head = node
    if (this.tail === null) {
        this.tail = node
    }
}

LRUCache.prototype.get = function (key) {
    const node = this.map.get(key)
    if (node === undefined) {
        return undefined
    }
    if (node !== this.head) {
        this.unlink(node)
        this.pushFront(node)
    }
    return node.value
}

LRUCache.prototype.set = function (key, value) {
    let node = this.map.get(key)
    if (node !== undefined) {
        node.value = value
        if (node !== this.head) {
            this.unlink(node)
            this.pushFront(node)
        }
        return true
    }
    node = new Node(key, value)
    this.map.set(key, node)
    this.pushFront(node)
    while (this.map.size > this.max) {
        const lru = this.tail
        this.unlink(lru)
        this.map.delete(lru.key)
    }
    return true
}

LRUCache.prototype.has = function (key) {
    return this.map.has(key)
}

LRUCache.prototype.del = function (key) {
    const node = this.map.get(key)
    if (node !== undefined) {
        this.unlink(node)
        this.map.delete(key)
    }
}

LRUCache.prototype.reset = function () {
    this.map.clear()
    this.head = null
    this.tail = null
}

LRUCache.prototype.keys = function () {
    // Most recently used first, as lru-cache 4.x returns them
    const keys = []
    for (let node = this.head; node !== null; node = node.next) {
        keys.push(node.key)
    }
    return keys
}

Object.defineProperty(LRUCache.prototype, 'itemCount', {
    get: function () {
        return this.map.size
    }
})

Object.defineProperty(LRUCache.prototype, 'length', {
    get: function () {
        return this.map.size
    }
})

module.exports = LRUCache
