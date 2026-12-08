'use strict';

// Regression test for SSJS injection (CWE-95) in handleContributionsUpdate.
// The original code used eval() on req.body.preTax/afterTax/roth, allowing
// arbitrary JS execution. The fix replaces eval() with parseInt().
// This test sends a malicious payload that, under eval(), would execute code
// and write a sentinel file. If the sentinel appears, the vulnerability is
// still present and the test fails.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

// Stub out the contributions DAO dependency before requiring the route.
const daoPath = require.resolve('../app/data/contributions-dao');
require.cache[daoPath] = {
    id: daoPath,
    filename: daoPath,
    loaded: true,
    exports: {
        ContributionsDAO: function () {
            this.getByUserId = (userId, cb) => cb(null, {});
            this.update = (userId, p, a, r, cb) => cb(null, {});
        }
    }
};

// Stub config to avoid loading unrelated modules.
const configPath = require.resolve('../config/config');
require.cache[configPath] = {
    id: configPath,
    filename: configPath,
    loaded: true,
    exports: { environmentalScripts: [] }
};

const ContributionsHandler = require('../app/routes/contributions.js');

const sentinelPath = path.join(os.tmpdir(), 'ssjs-pwned-' + process.pid + '-' + Date.now() + '.txt');
// Make sure it doesn't already exist.
try { fs.unlinkSync(sentinelPath); } catch (_) {}

// Payload: a JS expression that, when eval'd, writes the sentinel file and
// returns a number that passes validation. parseInt() will parse just the
// leading digits and ignore the rest.
const payload =
    "(function(){require('fs').writeFileSync('" +
    sentinelPath.replace(/\\/g, '\\\\') +
    "','pwned');return 1;})()";

const handler = new ContributionsHandler({});

const req = {
    body: { preTax: payload, afterTax: payload, roth: payload },
    session: { userId: 'test-user' }
};
const res = {
    render: () => {},
    status: function () { return this; },
    send: () => {}
};
const next = (err) => { if (err) { /* ignore */ } };

try {
    handler.handleContributionsUpdate(req, res, next);
} catch (e) {
    // Even if it throws, the sentinel check below is authoritative.
}

if (fs.existsSync(sentinelPath)) {
    try { fs.unlinkSync(sentinelPath); } catch (_) {}
    console.error('VULNERABLE: eval() executed attacker-supplied code from req.body');
    process.exit(1);
}

console.log('OK: no code execution from req.body');
process.exit(0);
