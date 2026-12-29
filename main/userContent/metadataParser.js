// main/userContent/metadataParser.js
// Parsing and URL pattern matching for UserScript and UserStyle headers

const path = require('node:path');
const { pathToFileURL } = require('node:url');

const BUNDLED_ASSETS_PREFIX = pathToFileURL(path.resolve(__dirname, '..', '..', 'assets') + path.sep).href.toLowerCase();

function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function patternToRegex(pattern) {
    if (!pattern || typeof pattern !== 'string') return null;
    const trimmed = pattern.trim();
    if (!trimmed) return null;

    if (trimmed === '<all_urls>' || trimmed === '*' || trimmed === '*://*/*') {
        return /^https?:\/\/.+/i;
    }

    if (trimmed.startsWith('/') && trimmed.endsWith('/') && trimmed.length > 2) {
        try {
            return new RegExp(trimmed.slice(1, -1), 'i');
        } catch {
            return null;
        }
    }

    const matchScheme = trimmed.match(/^(\*|https?|file|ftp):\/\/(?:(\*|(?:\*\.)?[^\/]+))(\/.*)?$/i);
    if (matchScheme) {
        const scheme = matchScheme[1];
        const host = matchScheme[2];
        const pathPart = matchScheme[3] || '/*';

        const schemeRegex = (scheme === '*') ? 'https?' : escapeRegex(scheme);
        let hostRegex;
        if (host === '*') {
            hostRegex = '[^\\/]+';
        } else if (host.startsWith('*.')) {
            const rootDomain = escapeRegex(host.slice(2));
            hostRegex = `(?:[^\\/@]+\\.)?${rootDomain}`;
        } else {
            hostRegex = escapeRegex(host);
        }

        const pathRegex = escapeRegex(pathPart).replace(/\\\*/g, '.*');
        return new RegExp(`^${schemeRegex}:\\/\\/${hostRegex}${pathRegex}$`, 'i');
    }

    const escaped = escapeRegex(trimmed).replace(/\\\*/g, '.*');
    return new RegExp(`^${escaped}$`, 'i');
}

function parseUserScriptMetadata(content, filename) {
    const meta = {
        name: path.basename(filename, path.extname(filename)).replace(/\.user$/, ''),
        version: '1.0',
        description: '',
        author: '',
        namespace: '',
        homepage: '',
        matches: [],
        includes: [],
        excludes: [],
        connects: [],
        grants: [],
        requires: [],
        resources: [],
        noframes: false,
        updateUrl: '',
        downloadUrl: '',
        runAt: 'document-end',
        matchRegexes: [],
        includeRegexes: [],
        excludeRegexes: []
    };

    const blockMatch = content.match(/\/\/\s*==UserScript==([\s\S]*?)\/\/\s*==\/UserScript==/i);
    if (blockMatch) {
        const lines = blockMatch[1].split(/\r?\n/);
        for (const line of lines) {
            const matchDirective = line.match(/^\s*(?:\/\/|\*|\/\*)?\s*@([a-zA-Z0-9_-]+)(?:\s+(.*))?/);
            if (matchDirective) {
                const directive = matchDirective[1].toLowerCase();
                const value = (matchDirective[2] || '').trim();
                if (directive === 'noframes') {
                    meta.noframes = true;
                    continue;
                }
                if (!value) continue;

                if (directive === 'name') {
                    meta.name = value;
                } else if (directive === 'version') {
                    meta.version = value;
                } else if (directive === 'description') {
                    meta.description = value;
                } else if (directive === 'author') {
                    meta.author = value;
                } else if (directive === 'namespace') {
                    meta.namespace = value;
                } else if (directive === 'homepage' || directive === 'homepageurl') {
                    meta.homepage = value;
                } else if (directive === 'match') {
                    meta.matches.push(value);
                } else if (directive === 'include') {
                    meta.includes.push(value);
                } else if (directive === 'exclude') {
                    meta.excludes.push(value);
                } else if (directive === 'connect') {
                    meta.connects.push(value);
                } else if (directive === 'grant') {
                    meta.grants.push(value);
                } else if (directive === 'require') {
                    if (/^https?:\/\//i.test(value)) {
                        meta.requires.push(value);
                    }
                } else if (directive === 'resource') {
                    const resMatch = value.match(/^(\S+)\s+(https?:\/\/\S+)$/i);
                    if (resMatch) {
                        meta.resources.push({ name: resMatch[1], url: resMatch[2] });
                    }
                } else if (directive === 'updateurl') {
                    if (/^https?:\/\//i.test(value)) {
                        meta.updateUrl = value;
                    }
                } else if (directive === 'downloadurl') {
                    if (/^https?:\/\//i.test(value)) {
                        meta.downloadUrl = value;
                    }
                } else if (directive === 'run-at' || directive === 'runat') {
                    meta.runAt = value.toLowerCase();
                }
            }
        }
    }

    meta.matchRegexes = meta.matches.map(patternToRegex).filter(Boolean);
    meta.includeRegexes = meta.includes.map(patternToRegex).filter(Boolean);
    meta.excludeRegexes = meta.excludes.map(patternToRegex).filter(Boolean);

    return meta;
}

function parseUserStyleMetadata(content, filename) {
    const meta = {
        name: path.basename(filename, path.extname(filename)).replace(/\.user$/, ''),
        matches: [],
        includes: [],
        excludes: [],
        matchRegexes: [],
        includeRegexes: [],
        excludeRegexes: [],
        sections: [],
        hasMozDoc: false
    };

    const blockMatch = content.match(/(?:\/\*|\/\/)\s*==UserStyle==([\s\S]*?)(?:==\/UserStyle==\s*\*\/|\/\/\s*==\/UserStyle==)/i);
    if (blockMatch) {
        const lines = blockMatch[1].split(/\r?\n/);
        for (const line of lines) {
            const matchDirective = line.match(/^\s*(?:\/\/|\*|\/\*)?\s*@([a-zA-Z0-9_-]+)(?:\s+(.*))?/);
            if (matchDirective) {
                const directive = matchDirective[1].toLowerCase();
                const value = (matchDirective[2] || '').trim().replace(/\*\/$/, '').trim();
                if (!value) continue;

                if (directive === 'name') {
                    meta.name = value;
                } else if (directive === 'match') {
                    meta.matches.push(value);
                } else if (directive === 'include') {
                    meta.includes.push(value);
                } else if (directive === 'exclude') {
                    meta.excludes.push(value);
                }
            }
        }
    }

    meta.matchRegexes = meta.matches.map(patternToRegex).filter(Boolean);
    meta.includeRegexes = meta.includes.map(patternToRegex).filter(Boolean);
    meta.excludeRegexes = meta.excludes.map(patternToRegex).filter(Boolean);

    // Support classic @-moz-document scoping rules
    const mozDocRegex = /@-moz-document\s+([^{]+)\{([\s\S]*?)\}(?=\s*(?:@-moz-document|$))/gi;
    let match;
    while ((match = mozDocRegex.exec(content)) !== null) {
        meta.hasMozDoc = true;
        const conditionStr = match[1];
        const cssRules = match[2];
        const conditions = [];

        const fnRegex = /(domain|url-prefix|url|regexp)\(\s*["']?([^"')]+)["']?\s*\)/gi;
        let fnMatch;
        while ((fnMatch = fnRegex.exec(conditionStr)) !== null) {
            const condType = fnMatch[1].toLowerCase();
            const condValue = fnMatch[2].trim();
            const condEntry = {
                type: condType,
                value: condValue
            };
            if (condType === 'domain') {
                condEntry.lowerValue = condValue.toLowerCase();
            } else if (condType === 'regexp') {
                try {
                    condEntry.regex = new RegExp(condValue, 'i');
                } catch {
                    condEntry.regex = null;
                }
            }
            conditions.push(condEntry);
        }

        meta.sections.push({
            conditions,
            css: cssRules
        });
    }

    return meta;
}

function buildNormalizedUrlCandidates(rawUrl) {
    const candidates = [rawUrl];
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            parsed.username = '';
            parsed.password = '';
            const stripped = parsed.href;
            if (!candidates.includes(stripped)) candidates.push(stripped);

            let decodedPath = parsed.pathname;
            try {
                decodedPath = decodeURIComponent(parsed.pathname);
            } catch (_) {}
            const collapsedPath = decodedPath.replace(/\/{2,}/g, '/');
            const canonical = `${parsed.origin}${collapsedPath}${parsed.search}${parsed.hash}`;
            if (!candidates.includes(canonical)) candidates.push(canonical);
        }
    } catch (_) {}
    return candidates;
}

function urlMatchesRule(url, meta) {
    if (!url || typeof url !== 'string' || !meta || typeof meta !== 'object') return false;
    if (url.startsWith('about:') || url.startsWith('chrome:') || url.startsWith('devtools:')) {
        return false;
    }
    if (url.toLowerCase().startsWith(BUNDLED_ASSETS_PREFIX)) {
        return false;
    }

    const matchRegexes = (Array.isArray(meta.matchRegexes) && meta.matchRegexes.length > 0)
        ? meta.matchRegexes
        : (Array.isArray(meta.matches) ? meta.matches.map(patternToRegex).filter(Boolean) : []);
    const includeRegexes = (Array.isArray(meta.includeRegexes) && meta.includeRegexes.length > 0)
        ? meta.includeRegexes
        : (Array.isArray(meta.includes) ? meta.includes.map(patternToRegex).filter(Boolean) : []);
    const excludeRegexes = (Array.isArray(meta.excludeRegexes) && meta.excludeRegexes.length > 0)
        ? meta.excludeRegexes
        : (Array.isArray(meta.excludes) ? meta.excludes.map(patternToRegex).filter(Boolean) : []);

    const urlCandidates = buildNormalizedUrlCandidates(url);

    for (const regex of excludeRegexes) {
        if (!regex) continue;
        for (const candidate of urlCandidates) {
            if (regex.test(candidate)) return false;
        }
    }

    if (matchRegexes.length === 0 && includeRegexes.length === 0) {
        return false;
    }

    for (const regex of matchRegexes) {
        if (regex && regex.test(url)) return true;
    }

    for (const regex of includeRegexes) {
        if (regex && regex.test(url)) return true;
    }

    return false;
}

function matchesMozDocCondition(url, hostname, condition) {
    const type = condition.type;
    const val = condition.value;

    if (type === 'domain') {
        const lowerHost = hostname.toLowerCase();
        const lowerVal = condition.lowerValue || val.toLowerCase();
        return lowerHost === lowerVal || lowerHost.endsWith('.' + lowerVal);
    }
    if (type === 'url') {
        return url === val;
    }
    if (type === 'url-prefix') {
        return url.startsWith(val);
    }
    if (type === 'regexp') {
        if (condition.regex !== undefined) {
            return condition.regex instanceof RegExp ? condition.regex.test(url) : false;
        }
        try {
            const re = new RegExp(val, 'i');
            return re.test(url);
        } catch {
            return false;
        }
    }
    return false;
}

module.exports = {
    escapeRegex,
    patternToRegex,
    parseUserScriptMetadata,
    parseUserStyleMetadata,
    urlMatchesRule,
    matchesMozDocCondition
};
