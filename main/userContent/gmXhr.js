// main/userContent/gmXhr.js
// Hardened GM_xmlhttpRequest execution, SSRF IP blocklist, and lazy-pinned DNS dispatch

const dns = require('node:dns');
const nodeNet = require('node:net');
const { app, net } = require('electron');

// Lazy-loaded inside createPinnedDispatcher to avoid startup RSS/latency overhead
let UndiciAgent = null;
const ALLOWED_GM_XHR_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

const blockedIPList = new nodeNet.BlockList();
// IPv4 restricted subnets
blockedIPList.addSubnet('0.0.0.0', 8, 'ipv4');
blockedIPList.addSubnet('10.0.0.0', 8, 'ipv4');
blockedIPList.addSubnet('100.64.0.0', 10, 'ipv4');
blockedIPList.addSubnet('127.0.0.0', 8, 'ipv4');
blockedIPList.addSubnet('169.254.0.0', 16, 'ipv4');
blockedIPList.addSubnet('172.16.0.0', 12, 'ipv4');
blockedIPList.addSubnet('192.168.0.0', 16, 'ipv4');
for (const [a, p] of [['192.0.0.0', 24], ['192.0.2.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) {
    blockedIPList.addSubnet(a, p, 'ipv4');
}

// IPv6 restricted subnets
blockedIPList.addSubnet('::1', 128, 'ipv6');
blockedIPList.addSubnet('::', 128, 'ipv6');
blockedIPList.addSubnet('fc00::', 7, 'ipv6');
blockedIPList.addSubnet('fe80::', 10, 'ipv6');
blockedIPList.addSubnet('64:ff9b::', 96, 'ipv6');
blockedIPList.addSubnet('64:ff9b:1::', 48, 'ipv6');
blockedIPList.addSubnet('2002::', 16, 'ipv6');
for (const [a, p] of [['ff00::', 8], ['2001:db8::', 32], ['100::', 64], ['fec0::', 10], ['2001::', 32], ['::ffff:0:0:0', 96]]) {
    blockedIPList.addSubnet(a, p, 'ipv6');
}

function normaliseIPAddress(ip) {
    if (!ip || typeof ip !== 'string') return '';
    let clean = ip.trim();
    if (clean.includes('://')) {
        try {
            clean = new URL(clean).hostname;
        } catch {
            return '';
        }
    }
    clean = clean.replace(/^\[|\]$/g, '').trim().toLowerCase();

    // Normalise decimal or integer IP representation
    if (/^\d+$/.test(clean)) {
        try {
            clean = new URL(`http://${clean}`).hostname;
        } catch {
            return '';
        }
    }

    // Normalise IPv4-mapped dotted format (e.g. ::ffff:127.0.0.1)
    if (clean.startsWith('::ffff:') && nodeNet.isIPv4(clean.slice(7))) {
        return clean.slice(7);
    }

    // Normalise IPv4-compatible dotted format (e.g. ::127.0.0.1)
    if (clean.startsWith('::') && !clean.startsWith('::ffff:') && nodeNet.isIPv4(clean.slice(2))) {
        return clean.slice(2);
    }

    // Normalise IPv4-mapped or IPv4-compatible hex format (e.g. ::ffff:7f00:1 or ::7f00:1)
    const hexMatch = clean.match(/^(?:::ffff:|::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
        const high = parseInt(hexMatch[1], 16);
        const low = parseInt(hexMatch[2], 16);
        return `${(high >> 8) & 255}.${high & 255}.${(low >> 8) & 255}.${low & 255}`;
    }

    return clean;
}

function isPrivateOrBlockedIP(ip) {
    if (!ip || typeof ip !== 'string') return true;
    const cleanIp = normaliseIPAddress(ip);
    if (!cleanIp) return true;

    if (nodeNet.isIPv4(cleanIp)) {
        return blockedIPList.check(cleanIp, 'ipv4');
    }
    if (nodeNet.isIPv6(cleanIp)) {
        return blockedIPList.check(cleanIp, 'ipv6');
    }
    return true;
}

function isHostAllowed(targetHostname, pageHostname, allowedConnects) {
    if (!targetHostname) return false;
    const target = targetHostname.toLowerCase();
    const page = (pageHostname || '').toLowerCase();

    // Same-origin and subdomains of the hosting page are implicitly permitted
    if (page && (target === page || target.endsWith('.' + page))) {
        return true;
    }

    if (!Array.isArray(allowedConnects) || allowedConnects.length === 0) {
        return false;
    }

    for (const rule of allowedConnects) {
        let pattern = String(rule || '').trim().toLowerCase();
        if (!pattern) continue;

        if (pattern.includes('://')) {
            try {
                pattern = new URL(pattern).hostname.toLowerCase();
            } catch {
                // Ignore parse errors, continue with pattern
            }
        }

        // Universal wildcard permits any public host
        if (pattern === '*') {
            return true;
        }

        // 'self' keyword explicitly matches the hosting page
        if (pattern === 'self') {
            if (page && (target === page || target.endsWith('.' + page))) {
                return true;
            }
            continue;
        }

        // Wildcard subdomain prefix (e.g. *.example.com)
        if (pattern.startsWith('*.')) {
            const root = pattern.slice(2);
            if (target === root || target.endsWith('.' + root)) {
                return true;
            }
            continue;
        }

        // Exact host match or parent domain matching all subdomains
        if (target === pattern || target.endsWith('.' + pattern)) {
            return true;
        }
    }

    return false;
}

async function validateRequestDestination(targetUrl, tokenData) {
    if (!targetUrl || typeof targetUrl !== 'string') {
        throw new Error('Valid URL string is required for request');
    }

    let parsedUrl;
    try {
        parsedUrl = new URL(targetUrl);
    } catch {
        throw new Error(`Invalid URL provided: "${targetUrl}"`);
    }

    const protocol = parsedUrl.protocol.toLowerCase();
    if (protocol !== 'http:' && protocol !== 'https:') {
        throw new Error(`Unsupported protocol "${protocol}". Only http: and https: requests are permitted`);
    }

    // Require explicit @grant declaration for GM_xmlhttpRequest (fail closed)
    if (tokenData) {
        const grants = Array.isArray(tokenData.grants) ? tokenData.grants : [];
        const hasNetGrant = grants.some(g => {
            const lower = String(g).trim().toLowerCase();
            return lower === 'gm_xmlhttprequest' || lower === 'gm.xmlhttprequest' || lower === '*' || lower === 'gm_*';
        });
        if (!hasNetGrant) {
            throw new Error('Permission denied: userscript does not declare @grant GM_xmlhttpRequest');
        }
    }

    const targetHostname = parsedUrl.hostname.toLowerCase();
    const cleanHost = targetHostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '');

    // Validate declared @connect host permissions
    const pageHostname = (tokenData && tokenData.pageHostname) || '';
    const allowedConnects = (tokenData && tokenData.connects) || [];
    if (!isHostAllowed(targetHostname, pageHostname, allowedConnects)) {
        throw new Error(`Permission denied: host "${targetHostname}" is not declared in userscript @connect directives`);
    }

    // Reject internal or local domain names unconditionally
    if (
        cleanHost === 'localhost' ||
        cleanHost.endsWith('.localhost') ||
        cleanHost.endsWith('.local') ||
        cleanHost.endsWith('.lan') ||
        cleanHost.endsWith('.internal') ||
        cleanHost.endsWith('.home.arpa')
    ) {
        throw new Error(`SSRF protection: host "${targetHostname}" is a restricted local or internal domain`);
    }

    // Direct IP address validation against restricted ranges
    if (nodeNet.isIP(cleanHost)) {
        if (isPrivateOrBlockedIP(cleanHost)) {
            throw new Error(`SSRF protection: destination IP "${cleanHost}" belongs to a private or restricted network range`);
        }
        parsedUrl.pinnedIp = cleanHost;
        parsedUrl.pinnedFamily = nodeNet.isIP(cleanHost);
        return parsedUrl;
    }

    // Resolve domain name via DNS to prevent DNS rebinding or internal IP mapping
    let addresses = [];
    try {
        addresses = await dns.promises.lookup(cleanHost, { all: true });
    } catch (dnsErr) {
        throw new Error(`DNS resolution failed for host "${targetHostname}": ${dnsErr.message}`);
    }

    if (!addresses || addresses.length === 0) {
        throw new Error(`DNS resolution returned no records for host "${targetHostname}"`);
    }

    for (const record of addresses) {
        if (isPrivateOrBlockedIP(record.address)) {
            throw new Error(`SSRF protection: host "${targetHostname}" resolved to restricted IP ${record.address}`);
        }
    }

    parsedUrl.pinnedIp = addresses[0].address;
    parsedUrl.pinnedFamily = addresses[0].family;
    return parsedUrl;
}

function createPinnedDispatcher(targetValidation) {
    if (targetValidation && targetValidation.pinnedIp && !nodeNet.isIP(targetValidation.hostname)) {
        if (!UndiciAgent) {
            try {
                UndiciAgent = require('undici').Agent;
            } catch {}
        }
        if (!UndiciAgent) {
            throw new Error('DNS pinning failed: undici is not available');
        }
        return new UndiciAgent({
            connect: {
                lookup: (hostname, opts, cb) => {
                    cb(null, [{ address: targetValidation.pinnedIp, family: targetValidation.pinnedFamily }]);
                }
            }
        });
    }
    return null;
}

function removeHeadersCaseInsensitive(headers, namesToRemove) {
    if (!headers || typeof headers !== 'object') return;
    const lowerNames = namesToRemove.map(n => n.toLowerCase());
    for (const key of Object.keys(headers)) {
        if (lowerNames.includes(key.toLowerCase())) {
            delete headers[key];
        }
    }
}

function filterCrossOriginHeaders(headers) {
    const sensitive = ['authorization', 'cookie', 'proxy-authorization'];
    const filtered = {};
    for (const [key, value] of Object.entries(headers || {})) {
        if (!sensitive.includes(key.toLowerCase())) {
            filtered[key] = value;
        }
    }
    return filtered;
}

async function readBoundedResponseBody(res, maxResponseBytes, controller) {
    const clHeader = res.headers && typeof res.headers.get === 'function'
        ? res.headers.get('content-length')
        : (res.headers && res.headers['content-length']);

    if (clHeader !== null && clHeader !== undefined && String(clHeader).trim() !== '') {
        const contentLength = Number(clHeader);
        if (!isNaN(contentLength) && contentLength > maxResponseBytes) {
            if (controller && typeof controller.abort === 'function') {
                controller.abort();
            }
            throw new Error('Response exceeds size limit');
        }
    }

    if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let text = '';
        let bytesRead = 0;
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) {
                    break;
                }
                if (value) {
                    const chunkLength = (value && typeof value.byteLength === 'number')
                        ? value.byteLength
                        : ((value && value.length) || 0);
                    bytesRead += chunkLength;
                    if (bytesRead > maxResponseBytes) {
                        if (controller && typeof controller.abort === 'function') {
                            controller.abort();
                        }
                        try {
                            await reader.cancel();
                        } catch {}
                        throw new Error('Response exceeds size limit');
                    }
                    text += decoder.decode(value, { stream: true });
                }
            }
            text += decoder.decode();
            return text;
        } catch (err) {
            try {
                await reader.cancel();
            } catch {}
            throw err;
        }
    }

    if (typeof res.text === 'function') {
        const text = await res.text();
        const byteLength = Buffer.byteLength(text, 'utf-8');
        if (byteLength > maxResponseBytes || text.length > maxResponseBytes) {
            if (controller && typeof controller.abort === 'function') {
                controller.abort();
            }
            throw new Error('Response exceeds size limit');
        }
        return text;
    }

    return '';
}

async function executeGmXmlHttpRequest(details, tokenData = null, deps = {}) {
    if (!details || typeof details !== 'object' || !details.url) {
        throw new Error('Valid URL is required for GM_xmlhttpRequest');
    }

    const method = String(details.method || 'GET').toUpperCase();
    if (!ALLOWED_GM_XHR_METHODS.has(method)) {
        throw new Error('Unsupported HTTP method');
    }

    let bodyData = undefined;
    if (details.data !== undefined && details.data !== null) {
        const serialized = typeof details.data === 'object' ? JSON.stringify(details.data) : String(details.data);
        if (serialized.length > 5 * 1024 * 1024) {
            throw new Error('Request body too large');
        }
        if (method !== 'GET' && method !== 'HEAD') {
            bodyData = serialized;
        }
    }

    let rawTimeout = Number(details.timeout);
    if (details.timeout === undefined || details.timeout === null || isNaN(rawTimeout)) {
        rawTimeout = 30000;
    }
    const timeout = Math.min(Math.max(rawTimeout, 1000), 120000);

    const actualDeps = deps || {};
    const fetchFn = actualDeps.fetchFn || ((typeof globalThis.fetch === 'function')
        ? globalThis.fetch
        : ((net && typeof net.fetch === 'function') ? net.fetch : null));
    const validate = actualDeps.validate || validateRequestDestination;
    const createDispatcher = actualDeps.createDispatcher || createPinnedDispatcher;
    const setTimeoutFn = actualDeps.setTimeoutFn || setTimeout;
    const maxResponseBytes = typeof actualDeps.maxResponseBytes === 'number'
        ? actualDeps.maxResponseBytes
        : 10 * 1024 * 1024;

    if (!fetchFn) {
        throw new Error('No fetch implementation available in runtime');
    }

    const FORBIDDEN_GM_HEADERS = new Set([
        'host', 'origin', 'referer',
        'connection', 'content-length', 'transfer-encoding', 'upgrade', 'te', 'keep-alive'
    ]);
    const headers = {};
    if (details.headers && typeof details.headers === 'object') {
        for (const [k, v] of Object.entries(details.headers)) {
            const lower = String(k).toLowerCase();
            if (FORBIDDEN_GM_HEADERS.has(lower) || lower.startsWith('sec-fetch-') || lower.startsWith('sec-ch-') || (lower.startsWith('proxy-') && lower !== 'proxy-authorization')) {
                continue;
            }
            headers[k] = v;
        }
    }
    const hasUserAgent = Object.keys(headers).some(k => k.toLowerCase() === 'user-agent');
    if (!hasUserAgent) {
        headers['User-Agent'] = actualDeps.userAgent
            || (app && app.userAgentFallback)
            || 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
    }

    const controller = new AbortController();
    const timer = setTimeoutFn(() => controller.abort(), timeout);

    const init = {
        method,
        headers,
        signal: controller.signal
    };
    if (bodyData !== undefined) {
        init.body = bodyData;
    }

    let currentUrl = details.url;
    const isManualRedirect = (details.redirect === 'manual' || details.redirect === 'error');
    const maxRedirects = 5;
    let redirectCount = 0;
    let activeDispatcher = null;

    try {
        let validated = await validate(currentUrl, tokenData);
        let res;
        while (true) {
            const reqInit = Object.assign({}, init, {
                headers: Object.assign({}, init.headers),
                redirect: 'manual'
            });
            if (activeDispatcher && typeof activeDispatcher.destroy === 'function') {
                activeDispatcher.destroy();
                activeDispatcher = null;
            }
            activeDispatcher = createDispatcher(validated);
            if (activeDispatcher) {
                reqInit.dispatcher = activeDispatcher;
            }

            res = await fetchFn(currentUrl, reqInit);

            const isRedirectStatus = [301, 302, 303, 307, 308].includes(res.status);
            if (isRedirectStatus) {
                if (details.redirect === 'error') {
                    throw new Error('Encountered unexpected redirect with redirect=error');
                }
                if (!isManualRedirect) {
                    const locationHeader = res.headers && typeof res.headers.get === 'function'
                        ? res.headers.get('location')
                        : (res.headers && res.headers.location);

                    if (locationHeader) {
                        if (redirectCount >= maxRedirects) {
                            throw new Error('Too many redirects encountered');
                        }
                        redirectCount++;
                        const nextUrl = new URL(locationHeader, currentUrl).href;
                        validated = await validate(nextUrl, tokenData);

                        if (new URL(nextUrl).origin !== new URL(currentUrl).origin) {
                            init.headers = filterCrossOriginHeaders(init.headers);
                        }

                        if (res.status === 303) {
                            if (init.method !== 'HEAD') {
                                init.method = 'GET';
                            }
                            delete init.body;
                            removeHeadersCaseInsensitive(init.headers, ['content-type', 'content-length', 'transfer-encoding']);
                        } else if ((res.status === 301 || res.status === 302) && init.method === 'POST') {
                            init.method = 'GET';
                            delete init.body;
                            removeHeadersCaseInsensitive(init.headers, ['content-type', 'content-length', 'transfer-encoding']);
                        }

                        currentUrl = nextUrl;
                        continue;
                    }
                }
            }
            break;
        }

        const responseText = await readBoundedResponseBody(res, maxResponseBytes, controller);
        let responseHeaders = '';
        if (res.headers && typeof res.headers.forEach === 'function') {
            res.headers.forEach((val, key) => {
                responseHeaders += `${key}: ${val}\r\n`;
            });
        } else if (res.headers && typeof res.headers === 'object') {
            for (const [key, val] of Object.entries(res.headers)) {
                responseHeaders += `${key}: ${val}\r\n`;
            }
        }

        return {
            status: res.status,
            statusText: res.statusText,
            readyState: 4,
            responseText,
            responseHeaders,
            finalUrl: currentUrl
        };
    } catch (err) {
        const isTimeout = err.name === 'AbortError' || err.code === 'ETIMEDOUT';
        throw {
            isTimeout,
            message: err.message || 'Request failed',
            status: isTimeout ? 0 : 0,
            statusText: isTimeout ? 'Timeout' : 'Error'
        };
    } finally {
        if (timer !== null) {
            try {
                clearTimeout(timer);
            } catch {}
        }
        if (activeDispatcher && typeof activeDispatcher.destroy === 'function') {
            activeDispatcher.destroy();
            activeDispatcher = null;
        }
    }
}

module.exports = {
    isPrivateOrBlockedIP,
    isHostAllowed,
    validateRequestDestination,
    createPinnedDispatcher,
    executeGmXmlHttpRequest
};
