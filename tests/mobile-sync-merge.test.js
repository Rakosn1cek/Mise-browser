const assert = require('node:assert/strict');

const { sha256Hex } = require('../main/sync/crypto');
const {
    MAX_SYNC_HISTORY_ITEMS,
    canonicaliseBookmarkUrl,
    mergeBookmarks,
    mergeNotes,
    mergeReminders,
    buildDesktopTabsSnapshot,
    buildDesktopHistorySnapshot,
    buildDesktopBlockedSitesSnapshot,
    buildSearchConfigSnapshot,
    mergeSyncPayload
} = require('../main/sync/mergeEngine');

// 1. Bookmarks canonicalisation, credential scrubbing, LWW, and tombstones
{
    assert.equal(canonicaliseBookmarkUrl('https://user:secret@example.com/path?a=1'), 'https://example.com/path?a=1');
    assert.equal(canonicaliseBookmarkUrl('javascript:alert(1)'), null);
    assert.equal(canonicaliseBookmarkUrl('file:///etc/passwd'), null);

    const res = mergeBookmarks({
        desktopBookmarks: [
            { url: 'https://a.example/', title: 'A Old', updatedAt: 100 },
            { url: 'https://delete.example/', title: 'Delete Me', updatedAt: 100 },
            { url: 'https://readd.example/', title: 'Re-added', updatedAt: 300 }
        ],
        mobileBookmarks: [
            { url: 'https://a.example/', title: 'A New', updatedAt: 200 },
            { url: 'https://b.example/', title: 'B Mobile', updatedAt: 150 }
        ],
        desktopTombstones: {
            'https://readd.example/': 200
        },
        mobileTombstones: {
            'https://delete.example/': 250
        }
    });

    const byUrl = new Map(res.merged.map(b => [b.url, b]));
    assert.equal(byUrl.get('https://a.example/').title, 'A New');
    assert.equal(byUrl.get('https://b.example/').title, 'B Mobile');
    assert.equal(byUrl.has('https://delete.example/'), false);
    assert.equal(byUrl.get('https://readd.example/').title, 'Re-added');
    assert.equal(res.tombstones['https://delete.example/'], 250);
    assert.equal(Object.hasOwn(res.tombstones, 'https://readd.example/'), false);
}

// 2. Notes: path traversal rejection, fast-forward, dual-edit conflict copy, edit-wins-over-delete
{
    const baseText = '# Base\nLine 1\n';
    const baseHash = sha256Hex(baseText);
    const fixedNow = Date.UTC(2026, 11, 25, 12, 0, 0);

    const res = mergeNotes({
        desktopNotes: [
            { filename: '../evil.md', content: 'bad', mtimeMs: 100 },
            { filename: 'FastForward.md', content: baseText, mtimeMs: 100 },
            { filename: 'Conflict.md', content: 'Desktop edit\n', mtimeMs: 200, baseSha256: baseHash },
            { filename: 'EditVsDelete.md', content: 'Updated writing\n', mtimeMs: 300 },
            { filename: 'CleanDelete.md', content: 'Old note\n', mtimeMs: 100 }
        ],
        mobileNotes: [
            { filename: 'FastForward.md', content: '# Base\nMobile addition\n', mtimeMs: 150, baseSha256: baseHash },
            { filename: 'Conflict.md', content: 'Mobile edit\n', mtimeMs: 250, baseSha256: baseHash }
        ],
        mobileTombstones: {
            'EditVsDelete.md': { deletedAt: 250, sha256: sha256Hex('Original before edit\n') },
            'CleanDelete.md': { deletedAt: 250, sha256: sha256Hex('Old note\n') }
        },
        nowMs: fixedNow
    });

    const byName = new Map(res.merged.map(n => [n.filename, n]));
    assert.equal(byName.has('../evil.md'), false);
    assert.equal(byName.get('FastForward.md').content, '# Base\nMobile addition\n');
    assert.equal(byName.get('Conflict.md').content, 'Desktop edit\n');
    assert.equal(byName.get('Conflict (Mobile Conflict 2026-12-25).md').content, 'Mobile edit\n');
    assert.deepEqual(res.conflictsCreated, ['Conflict (Mobile Conflict 2026-12-25).md']);

    // Edit wins over deletion
    assert.equal(byName.get('EditVsDelete.md').content, 'Updated writing\n');
    assert.equal(Object.hasOwn(res.tombstones, 'EditVsDelete.md'), false);

    // Unedited note matching deleted hash is cleanly deleted
    assert.equal(byName.has('CleanDelete.md'), false);
    assert.ok(res.tombstones['CleanDelete.md']);
}

// 3. Reminders merge and tombstones
{
    const res = mergeReminders({
        desktopReminders: [
            {
                id: 'rem_1',
                title: 'Old Title',
                message: '',
                triggerAt: '2026-12-26T10:00:00.000Z',
                status: 'pending',
                updatedAt: '2026-12-25T10:00:00.000Z'
            },
            {
                id: 'rem_del',
                title: 'To Delete',
                message: '',
                triggerAt: '2026-12-26T11:00:00.000Z',
                status: 'pending',
                updatedAt: '2026-12-25T10:00:00.000Z'
            }
        ],
        mobileReminders: [
            {
                id: 'rem_1',
                title: 'Updated Title',
                message: 'Check logs',
                triggerAt: '2026-12-26T10:00:00.000Z',
                status: 'done',
                updatedAt: '2026-12-25T12:00:00.000Z'
            }
        ],
        mobileTombstones: {
            rem_del: Date.parse('2026-12-25T12:00:00.000Z')
        }
    });

    assert.equal(res.merged.length, 1);
    assert.equal(res.merged[0].title, 'Updated Title');
    assert.equal(res.merged[0].status, 'done');
    assert.ok(res.tombstones.rem_del);
}

// 4. Desktop tabs snapshot omits Private, preserves visuals and custom titles, scrubs credentials
{
    const tabs = buildDesktopTabsSnapshot({
        workspaces: {
            Work: ['https://user:pass@portal.example/app', 'file:///etc/shadow'],
            Private: ['https://secret.example/']
        },
        tab_titles: {
            Work: ['Portal']
        },
        tab_custom_titles: {
            Work: ['My Custom Portal']
        },
        workspace_visuals: {
            Work: { color: '#7aa2f7', glyph: 'W' },
            Private: { color: '#ff0000', glyph: 'P' }
        }
    });

    assert.equal(tabs.length, 1);
    assert.equal(tabs[0].name, 'Work');
    assert.deepEqual(tabs[0].visual, { color: '#7aa2f7', glyph: 'W' });
    assert.equal(tabs[0].tabs.length, 1);
    assert.equal(tabs[0].tabs[0].url, 'https://portal.example/app');
    assert.equal(tabs[0].tabs[0].customTitle, 'My Custom Portal');
}

// 5. History opt-in gating and 500-entry cap
{
    const items = Array.from({ length: 650 }, (_, idx) => ({
        url: `https://example.com/${idx}`,
        title: `Page ${idx}`,
        timestamp: 1000 + idx
    }));

    assert.deepEqual(buildDesktopHistorySnapshot(items, { mobile_sync_history: false, keep_history: true }), []);
    assert.deepEqual(buildDesktopHistorySnapshot(items, { mobile_sync_history: true, keep_history: false }), []);

    const synced = buildDesktopHistorySnapshot(items, { mobile_sync_history: true, keep_history: true });
    assert.equal(synced.length, MAX_SYNC_HISTORY_ITEMS);
    assert.equal(synced[0].url, 'https://example.com/649');
    assert.equal(synced[synced.length - 1].url, 'https://example.com/150');
}

// 6. Blocked sites, search config, and full mergeSyncPayload
{
    const cfg = {
        blocked_domains: ['Example.COM', 'ads.test', 'example.com'],
        search_engine: 'https://kagi.com/search?q=%s',
        custom_search_aliases: { m: 'https://mise.example/?q=%s' },
        mobile_sync_history: true,
        keep_history: true
    };
    assert.deepEqual(buildDesktopBlockedSitesSnapshot(cfg), ['example.com', 'ads.test']);
    assert.equal(buildSearchConfigSnapshot(cfg).search_engine, 'https://kagi.com/search?q=%s');

    const full = mergeSyncPayload({
        desktopState: {
            bookmarks: [{ url: 'https://mise.example/', title: 'Mise', updatedAt: 100.75 }],
            quickmarks: { m: { url: 'https://mise.example/', title: 'Mise' } },
            notes: [{ filename: 'Quick Notes.md', content: 'Hello', mtimeMs: 1798158752318.839 }],
            reminders: [],
            sessionData: { workspaces: { Default: ['https://mise.example/'], Private: ['https://hidden.example/'] } },
            history: [{ url: 'https://mise.example/', title: 'Mise', timestamp: 500.42 }]
        },
        mobilePayload: {},
        config: cfg,
        nowMs: 1000.9
    });

    assert.equal(full.responsePayload.desktopTabs.length, 1);
    assert.deepEqual(full.responsePayload.blockedSites, ['example.com', 'ads.test']);
    assert.equal(full.responsePayload.history.length, 1);
    assert.equal(Number.isInteger(full.responsePayload.syncedAt), true);
    assert.equal(Number.isInteger(full.responsePayload.notes[0].mtimeMs), true);
    assert.equal(Number.isInteger(full.responsePayload.bookmarks[0].updatedAt), true);
    assert.equal(Number.isInteger(full.responsePayload.history[0].timestamp), true);
}

console.log('mobile-sync-merge.test.js: all assertions passed');
