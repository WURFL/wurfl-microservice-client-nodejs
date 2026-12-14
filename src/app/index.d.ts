// Type definitions for wmclient, the WURFL Microservice client for Node.js.

/** Information about the WURFL Microservice server, from getInfo(). */
export interface JSONInfoData {
    wurflAPIVersion: string;
    wurflInfo: string;
    wmVersion: string;
    /** Header names the server uses for detection. */
    importantHeaders: string[];
    staticCaps: string[];
    virtualCaps: string[];
    /** Load time of the WURFL data on the server. */
    ltime: string;
}

/** A detected device. Capability values are strings, e.g. "true" or "Smartphone". */
export interface JSONDeviceData {
    APIVersion: string;
    capabilities: Record<string, string>;
    error: string;
    mtime: number;
    ltime: string;
}

export interface JSONModelMktName {
    modelName: string;
    marketingName: string;
}

/** A request to detect from: a Node.js request (lowercase header names) or a Fetch API Request. */
export interface LookupRequest {
    headers: Record<string, string | string[] | undefined> | { get(name: string): string | null };
}

/** The cache behind uaCache and devIdCache (the lru-cache 4.x API subset it keeps). */
export interface DeviceCache {
    get(key: string): JSONDeviceData | undefined;
    set(key: string, value: JSONDeviceData): boolean;
    has(key: string): boolean;
    del(key: string): void;
    reset(): void;
    keys(): string[];
    readonly itemCount: number;
    readonly length: number;
}

/** Cache hits and misses, see WmClient.getCacheStats(). */
export interface CacheStats {
    userAgentCacheHits: number;
    userAgentCacheMisses: number;
    deviceIdCacheHits: number;
    deviceIdCacheMisses: number;
    lastResetTimestamp: number;
}

export interface WmClient {
    scheme: string;
    host: string;
    port: string;
    baseURI: string;
    importantHeaders: string[];
    staticCaps: string[];
    virtualCaps: string[];
    /** @internal Client bookkeeping, not part of the API: it may change or be hidden in a future release. */
    reqStaticCaps: string[] | null;
    /** @internal Client bookkeeping, not part of the API: it may change or be hidden in a future release. */
    reqVCaps: string[] | null;
    /** @internal Client bookkeeping, not part of the API: it may change or be hidden in a future release. */
    uaCache: DeviceCache | undefined;
    /** @internal Client bookkeeping, not part of the API: it may change or be hidden in a future release. */
    devIdCache: DeviceCache | undefined;
    /** HTTP timeout in milliseconds (default 10000). */
    httpTimeout: number;
    /** @internal Client bookkeeping, not part of the API: it may change or be hidden in a future release. */
    ltime?: string;

    getInfo(): Promise<JSONInfoData>;
    /** The returned data can be shared with the client cache and other callers: do not modify it. */
    lookupRequest(request: LookupRequest | Record<string, string | string[] | undefined>): Promise<JSONDeviceData>;
    /**
     * Detects from a map of headers (names are case-insensitive) or a Fetch API Headers object.
     * A header with several values (an array) is detected from its first value.
     * The returned data can be shared with the client cache and other callers: do not modify it.
     */
    lookupHeaders(headers: Record<string, string | string[] | undefined> | { get(name: string): string | null }): Promise<JSONDeviceData>;
    /** The returned data can be shared with the client cache and other callers: do not modify it. */
    lookupUserAgent(userAgent: string): Promise<JSONDeviceData>;
    /** The returned data can be shared with the client cache and other callers: do not modify it. */
    lookupDeviceID(wurflId: string): Promise<JSONDeviceData>;

    /** @deprecated Use setRequestedStaticCapabilities and setRequestedVirtualCapabilities. */
    setRequestedCapabilities(caps: string[] | null | undefined): void;
    /** If the list has names but none is a valid static capability, the current selection is kept. */
    setRequestedStaticCapabilities(caps: string[] | null | undefined): void;
    /** If the list has names but none is a valid virtual capability, the current selection is kept. */
    setRequestedVirtualCapabilities(caps: string[] | null | undefined): void;
    hasStaticCapability(capName: string): boolean;
    hasVirtualCapability(capName: string): boolean;
    getCapabilityCount(device: JSONDeviceData | undefined): number;

    getAllDeviceMakes(): Promise<string[]>;
    getAllDevicesForMake(make: string): Promise<JSONModelMktName[]>;
    getAllOSes(): Promise<string[]>;
    getAllVersionsForOS(deviceOs: string): Promise<string[]>;

    /**
     * Enables the device caches, replacing the current ones with new, empty ones: uaMaxEntries for lookups by
     * headers, 20000 for lookups by WURFL ID. A negative size keeps nothing in the user-agent cache, 0 sets no limit.
     */
    setCacheSize(uaMaxEntries: number): void;
    /** Empties the caches and resets the cache statistics. */
    clearCaches(): void;
    /** @internal Client bookkeeping, not part of the API: it may change or be hidden in a future release. */
    clearCachesIfNeeded(ltime: string | undefined): void;
    /** Hits and misses of the caches since the last reset, and when that was (Unix time, in seconds). */
    getCacheStats(): CacheStats;
    /** Sets the cache statistics to zero; the cached devices are kept. */
    resetCacheStats(): void;
    /** Number of entries in the caches: [device ID cache, user-agent cache]. */
    getActualCacheSizes(): [number, number];
    /** A positive integer, in milliseconds. Any other value sets the default (10000). */
    setHTTPTimeout(timeout: number): void;
    getApiVersion(): string;
}

/**
 * Creates a client and loads the server info.
 * @param scheme "http" or "https", in any case, optionally followed by ":" or "://"; empty, null or undefined means http
 * @param port the port number; empty or omitted for the default one of the scheme
 * @param baseURI extra path in front of the API paths (optional; leading and trailing slashes are ignored)
 */
export function create(scheme: string | null | undefined, host: string, port?: string, baseURI?: string): Promise<WmClient>;
