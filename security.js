// security.js
// Lean backwards-compatible facade re-exporting modular security subsystems

const { isPrivateSession, registerPrivateSession } = require('./main/sessionUtils');
const { isLocalOrPrivateHost } = require('./main/urlUtils');
const trustedDomains = require('./main/security/trustedDomains');
const blockedDomains = require('./main/security/blockedDomains');
const localDocuments = require('./main/security/localDocuments');
const pdfBridge = require('./main/security/pdfBridge');
const certificatePolicy = require('./main/security/certificatePolicy');
const requestHeaders = require('./main/security/requestHeaders');
const adblocker = require('./main/security/adblocker');
const sessionHardening = require('./main/security/sessionHardening');
const urlTracking = require('./main/security/urlTracking');

module.exports = {
    isValidPartitionName: sessionHardening.isValidPartitionName,
    isPrivateSession,
    registerPrivateSession,
    hardenSession: sessionHardening.hardenSession,
    hardenWebviewPreferences: sessionHardening.hardenWebviewPreferences,
    prepareWebviewAttach: sessionHardening.prepareWebviewAttach,
    setTrustedDomains: trustedDomains.setTrustedDomains,
    normalizeTrustedDomains: trustedDomains.normalizeTrustedDomains,
    isTrustedDomain: trustedDomains.isTrustedDomain,
    isUserTrustedDomain: trustedDomains.isUserTrustedDomain,
    isGoogleInfraHost: trustedDomains.isGoogleInfraHost,
    setBlockedDomains: blockedDomains.setBlockedDomains,
    getBlockedDomains: blockedDomains.getBlockedDomains,
    hasBlockedDomains: blockedDomains.hasBlockedDomains,
    normalizeBlockedDomainInput: blockedDomains.normalizeBlockedDomainInput,
    normalizeBlockedDomains: blockedDomains.normalizeBlockedDomains,
    isBlockedDomain: blockedDomains.isBlockedDomain,
    isBlockedUrl: blockedDomains.isBlockedUrl,
    applySpellcheckerLanguage: sessionHardening.applySpellcheckerLanguage,
    sanitiseOutgoingReferer: requestHeaders.sanitiseOutgoingReferer,
    applyWebRTCPolicy: sessionHardening.applyWebRTCPolicy,
    clearGoogleAuthCookies: sessionHardening.clearGoogleAuthCookies,
    clearDomainSiteData: sessionHardening.clearDomainSiteData,
    clearWorkspaceSiteData: sessionHardening.clearWorkspaceSiteData,
    setGoogleSignInUserAgent: requestHeaders.setGoogleSignInUserAgent,
    getGoogleSignInUserAgent: requestHeaders.getGoogleSignInUserAgent,
    isGoogleSignInRequest: requestHeaders.isGoogleSignInRequest,
    attachNetworkHandlers: adblocker.attachNetworkHandlers,
    mintPdfViewerUrl: pdfBridge.mintPdfViewerUrl,
    validatePdfAccess: pdfBridge.validatePdfAccess,
    isSafeTabUrl: sessionHardening.isSafeTabUrl,
    sanitiseTerminalCommand: sessionHardening.sanitiseTerminalCommand,
    reloadAdblocker: adblocker.reloadAdblocker,
    initialiseAdblocker: adblocker.initialiseAdblocker,
    getFilterStatus: adblocker.getFilterStatus,
    getFilterRuleCount: adblocker.getFilterRuleCount,
    getFilterCachePath: adblocker.getFilterCachePath,
    isLocalOrPrivateHost,
    setAllowLocalCertificates: certificatePolicy.setAllowLocalCertificates,
    getAllowLocalCertificates: certificatePolicy.getAllowLocalCertificates,
    setTrustedCertificates: certificatePolicy.setTrustedCertificates,
    getTrustedCertificates: certificatePolicy.getTrustedCertificates,
    addTrustedCertificate: certificatePolicy.addTrustedCertificate,
    removeTrustedCertificate: certificatePolicy.removeTrustedCertificate,
    isCertificateAllowed: certificatePolicy.isCertificateAllowed,
    setAllowLocalDocuments: localDocuments.setAllowLocalDocuments,
    getAllowLocalDocuments: localDocuments.getAllowLocalDocuments,
    validateLocalDocumentPath: localDocuments.validateLocalDocumentPath,
    isAllowedLocalDocumentUrl: localDocuments.isAllowedLocalDocumentUrl,
    ALLOWED_LOCAL_DOCUMENT_EXTENSIONS: localDocuments.ALLOWED_LOCAL_DOCUMENT_EXTENSIONS,
    isCandidateImageUrl: requestHeaders.isCandidateImageUrl,
    extractWrappedMediaUrl: requestHeaders.extractWrappedMediaUrl,
    buildErrorPageUrl: adblocker.buildErrorPageUrl,
    setUrlTrackingProtection: urlTracking.setUrlTrackingProtection,
    getUrlTrackingProtection: urlTracking.getUrlTrackingProtection,
    stripTrackingParams: urlTracking.stripTrackingParams,
    cleanTrackingUrl: urlTracking.cleanTrackingUrl
};
