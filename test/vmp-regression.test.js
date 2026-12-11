'use strict';

// Regression test for CWE-94: server-side JS injection via eval() in
// handleContributionsUpdate. We mock the DB collection so ContributionsDAO
// constructs cleanly, then invoke the handler with a malicious string that
// would only execute as code under eval(). If the string is eval()'d, our
// sentinel side-effect fires; if parseInt() is used, it becomes NaN and the
// handler renders the validation-error view instead.

const path = require('path');
const assert = require('assert');

// Stub the DAO module BEFORE requiring the route, so we never touch mongo.
const Module = require('module');
const origResolve = Module._resolve_filename || Module._resolveFilename;
const daoPath = require.resolve('../app/data/contributions-dao.js');
require.cache[daoPath] = {
    id: daoPath,
    filename: daoPath,
    loaded: true,
    exports: {
        ContributionsDAO: function ContributionsDAO(/*db*/) {
            this.update = function (userId, preTax, afterTax, roth, cb) {
                // If the handler reached here, the inputs passed validation.
                cb(null, { preTax, afterTax, roth });
            };
            this.getByUserId = function (userId, cb) { cb(null, {}); };
        }
    }
};

const ContributionsHandler = require('../app/routes/contributions.js');

// Sentinel that the eval'd payload will flip.
global.__PWNED__ = false;
const payload = "(global.__PWNED__ = true, 5)";

const handler = new ContributionsHandler({});

const req = {
    body: { preTax: payload, afterTax: payload, roth: payload },
    session: { userId: 1 }
};

let renderedView = null;
let renderedLocals = null;
let nextErr = null;

const res = {
    render: function (view, locals) {
        renderedView = view;
        renderedLocals = locals;
    }
};
function next(err) { nextErr = err; }

try {
    handler.handleContributionsUpdate(req, res, next);
} catch (e) {
    // Throwing on a malicious payload is acceptable (certainly not eval'ing).
    assert.strictEqual(global.__PWNED__, false,
        'eval() executed the payload before throwing — SSJS injection present');
    console.log('OK: handler threw without eval-ing payload');
    process.exit(0);
}

if (global.__PWNED__ === true) {
    console.error('FAIL: user-supplied string was eval()\'d (CWE-94 present).');
    process.exit(1);
}

// Under the fix, parseInt("(global.__PWNED__ = true, 5)", 10) === NaN,
// so the handler should render the "Invalid contribution percentages" view.
assert.strictEqual(renderedView, 'contributions',
    'expected contributions view to be rendered, got: ' + renderedView);
assert.ok(renderedLocals && /Invalid contribution percentages/.test(renderedLocals.updateError || ''),
    'expected validation error for non-numeric input, got locals: ' + JSON.stringify(renderedLocals));

console.log('OK: payload was not eval()\'d and was rejected as invalid.');
process.exit(0);
