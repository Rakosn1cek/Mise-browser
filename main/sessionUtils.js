// main/sessionUtils.js
// Non-allocating helpers for identifying the volatile MisePrivateProfile session

const PRIVATE_PARTITION = 'MisePrivateProfile';
const knownPrivateSessions = new WeakSet();

function registerPrivateSession(targetSession) {
    if (targetSession && typeof targetSession === 'object') {
        knownPrivateSessions.add(targetSession);
    }
    return targetSession;
}

function isPrivateSession(targetSession, sessionApi = null) {
    if (!targetSession || typeof targetSession !== 'object') return false;
    if (knownPrivateSessions.has(targetSession)) return true;
    if (typeof targetSession.isPersistent === 'function') {
        return !targetSession.isPersistent();
    }
    if (targetSession.partition === PRIVATE_PARTITION) return true;
    // Fallback only for plain Node unit-test mock sessions lacking isPersistent/partition
    if (!process.versions.electron && sessionApi && typeof sessionApi.fromPartition === 'function') {
        try {
            return targetSession === sessionApi.fromPartition(PRIVATE_PARTITION);
        } catch (_) {}
    }
    return false;
}

module.exports = {
    PRIVATE_PARTITION,
    registerPrivateSession,
    isPrivateSession
};
