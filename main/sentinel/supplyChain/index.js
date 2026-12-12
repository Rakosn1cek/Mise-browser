// main/sentinel/supplyChain/index.js
// Supply-chain and package-install defence barrel export

'use strict';

const manifestParser = require('./manifestParser');
const typosquat = require('./typosquat');
const registryCheck = require('./registryCheck');

module.exports = {
    ...manifestParser,
    ...typosquat,
    ...registryCheck
};
