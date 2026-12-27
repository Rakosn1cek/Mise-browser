// userContent.js
// Lean backwards-compatible facade re-exporting modular user content subsystems

const scriptStorage = require('./main/userContent/scriptStorage');
const tokens = require('./main/userContent/tokens');
const gmXhr = require('./main/userContent/gmXhr');
const loader = require('./main/userContent/loader');
const ipcHandlers = require('./main/userContent/ipcHandlers');

module.exports = {
    initializeUserContent: ipcHandlers.initializeUserContent,
    closeWatchers: loader.closeWatchers,
    reloadScripts: loader.reloadScripts,
    reloadStyles: loader.reloadStyles,
    getMatchingUserContent: loader.getMatchingUserContent,
    getMatchingUserStyles: loader.getMatchingUserStyles,
    loadUserContentState: loader.loadUserContentState,
    isItemDisabled: loader.isItemDisabled,
    setItemEnabled: loader.setItemEnabled,
    deleteUserContentItem: loader.deleteUserContentItem,
    resolveUserContentFilePath: loader.resolveUserContentFilePath,
    getUserContentSummary: loader.getUserContentSummary,
    loadScriptStorage: scriptStorage.loadScriptStorage,
    saveScriptStorage: scriptStorage.saveScriptStorage,
    isValidStorageKey: scriptStorage.isValidStorageKey,
    sanitizeStorageObject: scriptStorage.sanitizeStorageObject,
    setScriptValue: scriptStorage.setScriptValue,
    deleteScriptValue: scriptStorage.deleteScriptValue,
    flushScriptStorage: scriptStorage.flushScriptStorage,
    generateScriptToken: tokens.generateScriptToken,
    revokeTokensForSender: tokens.revokeTokensForSender,
    validateTokenSender: tokens.validateTokenSender,
    executeGmXmlHttpRequest: gmXhr.executeGmXmlHttpRequest,
    isPrivateOrBlockedIP: gmXhr.isPrivateOrBlockedIP,
    isHostAllowed: gmXhr.isHostAllowed,
    validateRequestDestination: gmXhr.validateRequestDestination,
    createPinnedDispatcher: gmXhr.createPinnedDispatcher,
    __test_setStorageDir: scriptStorage.setStorageDir,
    __test_getStorageDir: scriptStorage.getStorageDir,
    __test_storageCache: scriptStorage.scriptStorageCache,
    __test_storageDebounceTimers: scriptStorage.storageDebounceTimers,
    __test_activeTokens: tokens.activeTokens,
    __test_TOKEN_IDLE_MS: tokens.TOKEN_IDLE_MS,
    __test_MAX_TOKENS: tokens.MAX_TOKENS,
    __test_wiredSenders: tokens.wiredSenders,
    __test_setLoadedContent: loader.setLoadedContent
};
