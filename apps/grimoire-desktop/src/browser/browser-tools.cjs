// Public facade for the embedded browser automation modules.
const { createBrowserAutomation } = require("./cdp-actions.cjs");
const { resolveKeyPress } = require("./key-policy.cjs");

module.exports = { createBrowserAutomation, resolveKeyPress };
