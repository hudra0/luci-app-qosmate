// Run with: node --test tests/ratelimits-host-hints.test.js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../htdocs/luci-static/resources/view/ratelimits.js'), 'utf8');

// Capture the host-choice helper and the unmodified LuCI view methods.
const build = new Function('view', 'form', 'ui', 'uci', 'fs', 'rpc', 'validation', 'network', '_', 'E',
    source.replace('return view.extend({', 'return { getTargetHostChoices, validateTargetField, view: view.extend({')
          .replace(/\}\);\s*$/, '}) };'));
function load(network) {
    const options = {};
    const form = {
        Map: function() {
            this.section = () => ({ tab() {}, taboption(tab, type, key) {
                return options[key] = { choices: [], value(ip, label) { this.choices.push([ip, label]); } };
            }});
            this.render = () => options;
        }
    };
    return build({ extend: v => v }, form, {}, { load: () => Promise.resolve() }, {},
        { declare() {} }, { types: { iprange() { return true; } } }, network, s => s,
        (tag, attrs, children) => children.join(''));
}

test('current API: IPv4 and IPv6, duplicates, unknown and invalid hosts', () => {
    const { getTargetHostChoices } = load({});
    assert.deepEqual(getTargetHostChoices({ getIPHints: () => [
        ['10.2.3.4', 'phone'], ['10.2.3.4', 'duplicate'],
        ['2001:db8::10', 'phone'], ['172.16.0.4', 'AA:BB:CC:DD:EE:FF'],
        ['fe80::2', 'link-local'], ['::1', 'loopback'], ['127.0.0.1', 'loopback'],
        ['300.2.3.4', 'invalid'], ['@set', 'invalid'], ['10.2.3.0/24', 'not a host']
    ] }), [['10.2.3.4', 'phone'], ['2001:db8::10', 'phone'], ['172.16.0.4', 'AA:BB:CC:DD:EE:FF']]);
});

test('older API: MAC-based fallback, hostname or MAC label', () => {
    const { getTargetHostChoices } = load({});
    const mac1 = '00:11:22:33:44:55', mac2 = '00:11:22:33:44:66';
    assert.deepEqual(getTargetHostChoices({
        getMACHints: () => [[mac1, '10.0.0.2'], [mac2, '10.0.0.3']],
        getHostnameByMACAddr: mac => mac === mac1 ? 'laptop' : null,
        getIPAddrByMACAddr: mac => mac === mac1 ? '10.0.0.2' : '10.0.0.3',
        getIP6AddrByMACAddr: mac => mac === mac1 ? '2001:db8::2' : null
    }), [['10.0.0.2', 'laptop'], ['2001:db8::2', 'laptop'], ['10.0.0.3', mac2]]);
});

test('render populates IP-valued DynamicList without replacing existing validation', async () => {
    const { view } = load({ getHostHints: async () => ({ getIPHints: () => [['10.0.0.2', 'laptop']] }) });
    const options = await view.render();
    assert.deepEqual(options.target.choices, [['10.0.0.2', 'laptop (10.0.0.2)']]);
    assert.equal(options.target.validate(null, ['10.0.0.0/24', '!=10.0.0.1', '@guests', '10.0.0.3-10.0.0.5']), true);
});

test('RPC rejection or unsupported API leaves manual input available', async () => {
    for (const network of [{ getHostHints: async () => { throw Error('denied'); } }, {}, { getHostHints: async () => ({}) }]) {
        const options = await load(network).view.render();
        assert.deepEqual(options.target.choices, []);
        assert.equal(options.target.validate(null, '10.0.0.2'), true);
    }
});
