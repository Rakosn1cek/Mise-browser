// modules/userScriptShim.js
// Userscript execution wrapper and GM_* API shim for Mise Browser

export function buildUserScriptWrapper(item, appVersion = '') {
    const token = item.token || '';
    const scriptId = item.scriptId || item.name || 'script';
    const initialStorage = item.storage || {};
    const meta = item.meta || { name: item.name || scriptId };

    const tokenJson = JSON.stringify(token);
    const scriptIdJson = JSON.stringify(scriptId);
    const storageEntriesJson = JSON.stringify(
        initialStorage && typeof initialStorage === 'object' ? Object.entries(initialStorage) : []
    );
    const metaJson = JSON.stringify(meta);
    const resourcesJson = JSON.stringify(
        item.pinnedResources && typeof item.pinnedResources === 'object' ? item.pinnedResources : {}
    );
    const appVersionJson = JSON.stringify(appVersion || '1.0.0');
    const sourceUrlName = encodeURIComponent((item.name || scriptId).replace(/\s+/g, '_'));
    const pinnedRequiresCode = Array.isArray(item.pinnedRequires) && item.pinnedRequires.length > 0
        ? item.pinnedRequires.join('\n;\n') + '\n'
        : '';

    return `(function(__gm_token__, __gm_script_id__, __gm_initial_entries__, __gm_meta__, __gm_resources__, __gm_version__) {
    'use strict';

    var __gm_bridge = window.__miseGMBridge;
    var __gm_hasSafeReq = Boolean(__gm_bridge && typeof __gm_bridge.requestSafe === 'function');
    var __gm_request = __gm_bridge && (__gm_hasSafeReq ? __gm_bridge.requestSafe : __gm_bridge.request);
    var __gm_setStorageValue = __gm_bridge && (__gm_bridge.setStorageValueSafe || __gm_bridge.setStorageValue);
    var __gm_deleteStorageValue = __gm_bridge && (__gm_bridge.deleteStorageValueSafe || __gm_bridge.deleteStorageValue);

    var __gm_registry_key = Symbol.for('__miseInjectedScripts__');
    var __gm_injected = null;
    try {
        __gm_injected = window[__gm_registry_key];
    } catch (_) {}

    if (!__gm_injected || !(__gm_injected instanceof Set) || !__gm_injected.__mise_valid__) {
        __gm_injected = new Set();
        try {
            Object.defineProperty(__gm_injected, '__mise_valid__', {
                value: true,
                writable: false,
                configurable: false,
                enumerable: false
            });
            Object.defineProperty(window, __gm_registry_key, {
                value: __gm_injected,
                writable: false,
                configurable: true,
                enumerable: false
            });
        } catch (e) {
            try { window[__gm_registry_key] = __gm_injected; } catch (_) {}
        }
    }

    try {
        if (!window.__miseInjectedScripts || !(window.__miseInjectedScripts instanceof Set)) {
            Object.defineProperty(window, '__miseInjectedScripts', {
                value: __gm_injected,
                writable: false,
                configurable: true,
                enumerable: false
            });
        }
    } catch (_) {}

    var __gm_injected_map = __gm_injected.__mise_map__;
    if (!__gm_injected_map) {
        __gm_injected_map = { __proto__: null };
        try {
            Object.defineProperty(__gm_injected, '__mise_map__', {
                value: __gm_injected_map,
                writable: false,
                configurable: false,
                enumerable: false
            });
        } catch (_) {}
    }

    if ((__gm_script_id__ in __gm_injected_map) || __gm_injected.has(__gm_script_id__)) {
        return;
    }
    __gm_injected_map[__gm_script_id__] = true;
    __gm_injected.add(__gm_script_id__);

    var __gm_store = { __proto__: null };
    if (Array.isArray(__gm_initial_entries__)) {
        for (var __gm_i = 0; __gm_i < __gm_initial_entries__.length; __gm_i++) {
            var __gm_pair = __gm_initial_entries__[__gm_i];
            if (Array.isArray(__gm_pair) && __gm_pair.length >= 2) {
                var __gm_k = String(__gm_pair[0]);
                if (__gm_k !== '__proto__' && __gm_k !== 'constructor' && __gm_k !== 'prototype') {
                    __gm_store[__gm_k] = __gm_pair[1];
                }
            }
        }
    }
    var __gm_listeners = new Map();
    var __gm_listener_id = 1;

    var GM_getValue = function(key, defaultValue) {
        if (key === undefined || key === null) return defaultValue;
        var k = String(key);
        return (k in __gm_store) ? __gm_store[k] : defaultValue;
    };

    var GM_setValue = function(key, value) {
        if (key === undefined || key === null) return;
        var k = String(key);
        var oldVal = __gm_store[k];
        __gm_store[k] = value;
        for (var pair of __gm_listeners.entries()) {
            var listener = pair[1];
            if (listener.key === k) {
                try { listener.fn(k, oldVal, value, false); } catch (e) {}
            }
        }
        if (__gm_setStorageValue && typeof __gm_setStorageValue === 'function') {
            var __setRes = __gm_setStorageValue(__gm_token__, __gm_script_id__, k, value);
            if (__setRes && typeof __setRes.catch === 'function') {
                __setRes.catch(function() {});
            }
        }
    };

    var GM_deleteValue = function(key) {
        if (key === undefined || key === null) return;
        var k = String(key);
        var oldVal = __gm_store[k];
        delete __gm_store[k];
        for (var pair of __gm_listeners.entries()) {
            var listener = pair[1];
            if (listener.key === k) {
                try { listener.fn(k, oldVal, undefined, false); } catch (e) {}
            }
        }
        if (__gm_deleteStorageValue && typeof __gm_deleteStorageValue === 'function') {
            var __delRes = __gm_deleteStorageValue(__gm_token__, __gm_script_id__, k);
            if (__delRes && typeof __delRes.catch === 'function') {
                __delRes.catch(function() {});
            }
        }
    };

    var GM_listValues = function() {
        return Object.keys(__gm_store);
    };

    var GM_addValueChangeListener = function(name, callback) {
        var id = __gm_listener_id++;
        __gm_listeners.set(id, { key: String(name), fn: callback });
        return id;
    };

    var GM_removeValueChangeListener = function(id) {
        __gm_listeners.delete(id);
    };

    var GM_xmlhttpRequest = function(details) {
        if (!details || typeof details !== 'object') {
            throw new Error('GM_xmlhttpRequest requires an options object');
        }
        if (!details.url) {
            throw new Error('GM_xmlhttpRequest requires a url property');
        }

        var isAborted = false;

        if (typeof details.onreadystatechange === 'function') {
            try { details.onreadystatechange({ readyState: 1 }); } catch (e) {}
        }

        if (!__gm_request || typeof __gm_request !== 'function') {
            var bridgeErr = { isTimeout: false, message: 'Mise GM bridge unavailable', status: 0, statusText: 'Error' };
            if (typeof details.onerror === 'function') details.onerror(bridgeErr);
            return { abort: function() {} };
        }

        var payload = {
            method: (details.method || 'GET').toUpperCase(),
            url: details.url,
            headers: details.headers || {},
            data: details.data || details.body || null,
            timeout: Number(details.timeout) || 30000
        };

        var handleResponse = function(res) {
            if (isAborted) return;

            var parsedResponse = res.responseText;
            if (details.responseType === 'json') {
                try {
                    parsedResponse = JSON.parse(res.responseText);
                } catch (e) {
                    parsedResponse = null;
                }
            }

            var responseXML = null;
            if (details.responseType === 'document' || !details.responseType) {
                try {
                    responseXML = new DOMParser().parseFromString(res.responseText, 'text/html');
                } catch (e) {}
            }

            var fullResponse = {
                status: res.status,
                statusText: res.statusText,
                readyState: 4,
                responseText: res.responseText,
                response: parsedResponse,
                responseXML: responseXML,
                responseHeaders: res.responseHeaders || '',
                finalUrl: res.finalUrl || details.url,
                context: details.context,
                getResponseHeader: function(headerName) {
                    if (!headerName || !this.responseHeaders) return null;
                    var escaped = headerName.replace(/[-/\\\\^$*+?.()|[\\]{}]/g, '\\\\$&');
                    var re = new RegExp('^' + escaped + ':\\\\s*(.*)$', 'im');
                    var match = this.responseHeaders.match(re);
                    return match ? match[1].trim() : null;
                },
                getAllResponseHeaders: function() {
                    return this.responseHeaders || '';
                }
            };

            if (typeof details.onreadystatechange === 'function') {
                try { details.onreadystatechange(fullResponse); } catch (e) {}
            }
            if (typeof details.onload === 'function') {
                try { details.onload(fullResponse); } catch (e) {}
            }
            if (typeof details.onloadend === 'function') {
                try { details.onloadend(fullResponse); } catch (e) {}
            }
        };

        var handleError = function(err) {
            if (isAborted) return;
            var errObj = {
                status: (err && err.status) || 0,
                statusText: (err && err.statusText) || 'Error',
                readyState: 4,
                responseText: '',
                response: null,
                context: details.context,
                error: (err && err.message) || 'Request failed'
            };

            if (err && err.isTimeout) {
                if (typeof details.ontimeout === 'function') {
                    try { details.ontimeout(errObj); } catch (e) {}
                }
            } else {
                if (typeof details.onerror === 'function') {
                    try { details.onerror(errObj); } catch (e) {}
                }
            }
            if (typeof details.onloadend === 'function') {
                try { details.onloadend(errObj); } catch (e) {}
            }
        };

        if (__gm_hasSafeReq) {
            __gm_request(__gm_token__, payload, handleResponse, handleError);
        } else {
            __gm_request(__gm_token__, payload).then(handleResponse, handleError);
        }

        return {
            abort: function() {
                isAborted = true;
                if (typeof details.onabort === 'function') {
                    try { details.onabort({ readyState: 0, status: 0, statusText: 'Aborted' }); } catch (e) {}
                }
            }
        };
    };

    var GM_addStyle = function(css) {
        if (!css || typeof css !== 'string') return null;
        var style = document.createElement('style');
        style.setAttribute('type', 'text/css');
        style.textContent = css;
        var target = document.head || document.documentElement || document.body;
        if (target) {
            target.appendChild(style);
        }
        return style;
    };

    var __gm_menu_key = Symbol.for('__miseMenuCommands__');
    var __gm_menu_registry = null;
    try { __gm_menu_registry = window[__gm_menu_key]; } catch (_) {}
    if (!__gm_menu_registry || !(__gm_menu_registry instanceof Map)) {
        __gm_menu_registry = new Map();
        try {
            Object.defineProperty(window, __gm_menu_key, {
                value: __gm_menu_registry,
                writable: false,
                configurable: true,
                enumerable: false
            });
        } catch (_) {}
    }

    var __gm_menu_commands = new Map();
    var __gm_menu_id = 1;

    var GM_registerMenuCommand = function(caption, onClick, accessKey) {
        var id = __gm_menu_id++;
        var key = __gm_script_id__ + ':' + id;
        __gm_menu_commands.set(id, { caption: caption, onClick: onClick, accessKey: accessKey });
        if (typeof onClick === 'function') {
            __gm_menu_registry.set(key, onClick);
        }
        if (__gm_bridge && typeof __gm_bridge.registerMenuCommand === 'function') {
            try { __gm_bridge.registerMenuCommand(__gm_token__, __gm_script_id__, id, String(caption || ''), String(accessKey || '')); } catch (_) {}
        }
        return id;
    };

    var GM_unregisterMenuCommand = function(id) {
        __gm_menu_commands.delete(id);
        __gm_menu_registry.delete(__gm_script_id__ + ':' + id);
        if (__gm_bridge && typeof __gm_bridge.unregisterMenuCommand === 'function') {
            try { __gm_bridge.unregisterMenuCommand(__gm_token__, __gm_script_id__, id); } catch (_) {}
        }
    };

    var GM_getResourceText = function(name) {
        var key = String(name || '');
        var entry = __gm_resources__ && Object.prototype.hasOwnProperty.call(__gm_resources__, key) ? __gm_resources__[key] : null;
        return entry && typeof entry.text === 'string' ? entry.text : '';
    };

    var GM_getResourceURL = function(name) {
        var key = String(name || '');
        var entry = __gm_resources__ && Object.prototype.hasOwnProperty.call(__gm_resources__, key) ? __gm_resources__[key] : null;
        return entry && typeof entry.dataUrl === 'string' ? entry.dataUrl : '';
    };

    var GM_setClipboard = function(data) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(String(data)).catch(function() {});
        }
    };

    var GM_log = function() {
        var args = Array.prototype.slice.call(arguments);
        args.unshift('[Mise UserScript: ' + (__gm_meta__.name || __gm_script_id__) + ']');
        console.log.apply(console, args);
    };

    var GM_openInTab = function(url) {
        return window.open(url, '_blank');
    };

    var GM_notification = function(textOrOptions, title, image, onclick) {
        var opts = {};
        if (typeof textOrOptions === 'object' && textOrOptions !== null) {
            opts = textOrOptions;
        } else {
            opts = { text: String(textOrOptions || ''), title: title || '', image: image || '', onclick: onclick };
        }
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            try {
                var notif = new Notification(opts.title || (__gm_meta__.name || 'Mise UserScript'), {
                    body: opts.text || '',
                    icon: opts.image || undefined
                });
                if (typeof opts.onclick === 'function') {
                    notif.onclick = opts.onclick;
                }
                return notif;
            } catch (e) {}
        }
        console.log('[Mise UserScript Notification]', opts.title || '', opts.text || '');
        return null;
    };

    var GM_info = {
        script: {
            name: __gm_meta__.name || __gm_script_id__,
            version: __gm_meta__.version || '1.0',
            description: __gm_meta__.description || '',
            author: __gm_meta__.author || '',
            matches: __gm_meta__.matches || [],
            includes: __gm_meta__.includes || [],
            excludes: __gm_meta__.excludes || [],
            connects: __gm_meta__.connects || [],
            grants: __gm_meta__.grants || [],
            runAt: __gm_meta__.runAt || 'document-end'
        },
        scriptHandler: 'Mise Browser',
        version: __gm_version__
    };

    var unsafeWindow = window;

    var GM = {
        info: GM_info,
        getValue: function(key, defaultValue) { return Promise.resolve(GM_getValue(key, defaultValue)); },
        setValue: function(key, value) { GM_setValue(key, value); return Promise.resolve(); },
        deleteValue: function(key) { GM_deleteValue(key); return Promise.resolve(); },
        listValues: function() { return Promise.resolve(GM_listValues()); },
        xmlHttpRequest: function(details) {
            return new Promise(function(resolve, reject) {
                var d = Object.assign({}, details, {
                    onload: function(res) {
                        if (details && typeof details.onload === 'function') details.onload(res);
                        resolve(res);
                    },
                    onerror: function(err) {
                        if (details && typeof details.onerror === 'function') details.onerror(err);
                        reject(err);
                    },
                    ontimeout: function(err) {
                        if (details && typeof details.ontimeout === 'function') details.ontimeout(err);
                        reject(err);
                    }
                });
                GM_xmlhttpRequest(d);
            });
        },
        addStyle: function(css) { return Promise.resolve(GM_addStyle(css)); },
        registerMenuCommand: function(caption, onClick, accessKey) { return Promise.resolve(GM_registerMenuCommand(caption, onClick, accessKey)); },
        unregisterMenuCommand: function(id) { GM_unregisterMenuCommand(id); return Promise.resolve(); },
        getResourceText: function(name) { return Promise.resolve(GM_getResourceText(name)); },
        getResourceUrl: function(name) { return Promise.resolve(GM_getResourceURL(name)); },
        setClipboard: function(data, info) { return Promise.resolve(GM_setClipboard(data, info)); },
        openInTab: function(url, options) { return Promise.resolve(GM_openInTab(url, options)); },
        notification: function(options) { return Promise.resolve(GM_notification(options)); }
    };

    try {
        (function() {
${pinnedRequiresCode}${item.code}
        }).call(window);
    } catch (err) {
        console.error('[Mise UserScript: ' + (__gm_meta__.name || __gm_script_id__) + ']', err);
    }
})(${tokenJson}, ${scriptIdJson}, ${storageEntriesJson}, ${metaJson}, ${resourcesJson}, ${appVersionJson});
//# sourceURL=mise-userscript://${sourceUrlName}.user.js`;
}
