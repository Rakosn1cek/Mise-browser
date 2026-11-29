// modules/emailHandler.js
// Webmail URL composition and system mailto dispatch for feedback and sharing

import { openTransientShareModal } from './overlays/shareModal.js';

export function normalizeEmailHandler(handler) {
    if (!handler || typeof handler !== 'string') return 'system';
    if (handler === 'system') return 'system';
    try {
        const parsed = new URL(handler);
        const host = parsed.hostname.toLowerCase();
        if (host === 'mail.google.com') {
            if (parsed.hash.includes('compose') || parsed.searchParams.get('view') !== 'cm') {
                return 'https://mail.google.com/mail/?view=cm&fs=1&to=%t&su=%s&body=%b';
            }
        } else if (host === 'mail.zoho.eu') {
            if (parsed.searchParams.get('originalMode') === 'compose' || (!parsed.searchParams.has('ct') && !handler.includes('%m'))) {
                return 'https://mail.zoho.eu/zm/comp.do?ct=%m';
            }
        } else if (host === 'mail.zoho.com') {
            if (parsed.searchParams.get('originalMode') === 'compose' || (!parsed.searchParams.has('ct') && !handler.includes('%m'))) {
                return 'https://mail.zoho.com/zm/comp.do?ct=%m';
            }
        }
    } catch (_) {
        return handler;
    }
    return handler;
}

export function buildEmailComposeUrl(template, { to = '', subject = '', body = '' } = {}) {
    if (!template || template === 'system') return null;

    let url = normalizeEmailHandler(template);
    const encTo = encodeURIComponent(to);
    const encSubject = encodeURIComponent(subject);
    const encBody = encodeURIComponent(body);

    const rawMailto = `mailto:${to}${subject || body ? '?' : ''}${subject ? `subject=${encSubject}` : ''}${subject && body ? '&' : ''}${body ? `body=${encBody}` : ''}`;
    const encMailto = encodeURIComponent(rawMailto);

    if (url.includes('%m')) {
        url = url.replace(/%m/g, encMailto);
    }

    if (url.includes('%t')) {
        url = url.replace(/%t/g, encTo);
    } else if (url.includes('%to')) {
        url = url.replace(/%to/g, encTo);
    } else if (to && !url.includes(encTo)) {
        if (url.includes('&subject=')) {
            url = url.replace('&subject=', `&to=${encTo}&subject=`);
        } else if (url.includes('?subject=')) {
            url = url.replace('?subject=', `?to=${encTo}&subject=`);
        } else if (url.includes('&su=')) {
            url = url.replace('&su=', `&to=${encTo}&su=`);
        } else if (url.includes('?su=')) {
            url = url.replace('?su=', `?to=${encTo}&su=`);
        }
    }

    if (url.includes('%s')) {
        url = url.replace(/%s/g, encSubject);
    }

    if (url.includes('%b')) {
        url = url.replace(/%b/g, encBody);
    }

    return url;
}

export async function launchEmailComposer({
    to = 'rakosn1cek@zohomail.eu',
    subject = '[Mise Browser Feedback]',
    body = null
} = {}) {
    let appVer = '1.6.0';
    try {
        if (window.miseAPI && typeof window.miseAPI.getAppVersion === 'function') {
            const v = await window.miseAPI.getAppVersion();
            if (v) appVer = (typeof v === 'object' && v.version) ? v.version : String(v);
        }
    } catch (e) {
        appVer = '1.6.0';
    }
    if (!body) {
        body = `Hi,\n\nHere is my feedback for Mise Browser:\n\n\nEnvironment:\n- Window Manager / Desktop: \n- Mise Version: ${appVer}\n`;
    }

    let cfg = {};
    try {
        if (window.miseAPI && typeof window.miseAPI.getBrowserSettings === 'function') {
            cfg = (await window.miseAPI.getBrowserSettings()) || {};
        }
    } catch (e) {
        cfg = {};
    }

    const handler = cfg.email_handler || 'system';
    const encSubject = encodeURIComponent(subject);
    const encBody = encodeURIComponent(body);

    if (handler && handler !== 'system') {
        const composeUrl = buildEmailComposeUrl(handler, { to, subject, body });
        if (composeUrl) {
            openTransientShareModal(composeUrl);
            return;
        }
    }

    const mailtoUrl = `mailto:${to}?subject=${encSubject}&body=${encBody}`;
    let opened = false;
    if (window.miseAPI && typeof window.miseAPI.openExternal === 'function') {
        try {
            opened = await window.miseAPI.openExternal(mailtoUrl);
        } catch (e) {
            opened = false;
        }
    }

    if (!opened) {
        const composeUrl = buildEmailComposeUrl(
            'https://mail.google.com/mail/?view=cm&fs=1&to=%t&su=%s&body=%b',
            { to, subject, body }
        );
        openTransientShareModal(composeUrl);
    }
}
