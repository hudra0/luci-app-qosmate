'use strict';
'require view';
'require form';
'require ui';
'require uci';
'require fs';

var CUSTOM_FILE = '/etc/qosmate.d/custom_rules.nft';
var INLINE_FILE = '/etc/qosmate.d/inline_dscptag.nft';
var CUSTOM_CHECK_FILE = '/tmp/qosmate_custom_rules_check.nft';
var INLINE_CHECK_FILE = '/tmp/qosmate_inline_rules_check.nft';
var RESULT_FILE = '/tmp/qosmate_custom_rules_validation.txt';

function wrapTable(rules) {
    rules = rules.trim();
    return rules ? `table inet qosmate_custom {\n${rules}\n}` : '';
}

function unwrapTable(content) {
    return content.replace(/^table\s+inet\s+qosmate_custom\s*{/, '').replace(/}\s*$/, '').trim();
}

// The rules are no part of the UCI config, so LuCI does not announce a change of them. 'reload'
// does nothing if qosmate is stopped or runs with these rules already. It runs in the background,
// like the reload after a change of the config.
function reloadService() {
    return fs.exec_direct('/etc/init.d/qosmate', ['service_detached', 'reload']).then(function(res) {
        // An older backend prints its usage instead of the path of the output file
        if (res.charAt(0) !== '/')
            throw new Error(_('The backend is too old, please update it.'));
    });
}

return view.extend({
    load: function() {
        return Promise.all([
            fs.read(CUSTOM_FILE).then(unwrapTable).catch(() => ''),
            fs.read(INLINE_FILE).catch(() => ''),
            fs.read(RESULT_FILE).catch(() => '')
        ]);
    },

    // Checks the given files, or the installed ones, and shows the result
    validate: function(files) {
        return fs.exec_direct('/etc/init.d/qosmate', ['validate_custom_rules'].concat(files || []))
            .then(() => fs.read(RESULT_FILE))
            .then((result) => {
                var passed = result.includes('Overall validation: PASSED');
                this.resultNode.textContent = result;
                if (passed)
                    ui.addNotification(null, E('p', _('Rules validation successful.')), 'success');
                else
                    ui.addNotification(null, E('p', _('Rules validation failed. Please check the validation result below.')), 'warning');
                return passed;
            });
    },

    // Writes one of the two files, unless it holds this text already
    store: function(name, text) {
        if (text === this.rules[name])
            return Promise.resolve();
        return fs.write(name === 'custom' ? CUSTOM_FILE : INLINE_FILE, name === 'custom' ? wrapTable(text) : text).then(() => {
            this.rules[name] = text;
            this.stored = true;
        });
    },

    handleSave: function(ev) {
        this.stored = false;
        return this.super('handleSave', [ev]).then(() => this.stored ? this.validate() : null);
    },

    handleSaveApply: function(ev, mode) {
        return this.super('handleSave', [ev])
            .then(() => this.validate())
            .then((passed) => {
                if (!passed) {
                    ui.addNotification(null, E('p', _('The rules have been saved but not applied.')), 'warning');
                    return;
                }
                return uci.changes().then((changes) => {
                    // Applying a changed config makes QoSmate reload as well
                    return (changes.qosmate ? Promise.resolve() : reloadService()).then(() => {
                        ui.addNotification(null, E('p', _('All rules have been saved and are being applied.')), 'success');
                        if (Object.keys(changes).length)
                            ui.changes.apply(mode == '0');
                    });
                });
            })
            .catch((err) => {
                ui.addNotification(null, E('p', {}, [ _('Failed to save settings or restart QoSmate: ') + err.message ]), 'error');
            });
    },

    render: function([customRules, inlineRules, validationResult]) {
        var m, s, o;
        var view = this;

        this.rules = { custom: customRules, inline: inlineRules };
        this.resultNode = E('pre', {
            'style': 'background:rgba(255,255,255,0.1); border:1px solid rgba(128,128,128,0.3); padding:6px; margin:4px 0; border-radius:3px; font-size:11px; white-space:pre-wrap; font-family:monospace;'
        }, [ validationResult || _('No validation performed yet') ]);

        m = new form.Map('qosmate', _('QoSmate Custom Rules'),
            _('Define custom nftables rules for advanced traffic control.'));

        s = m.section(form.NamedSection, 'custom_rules', 'qosmate', _('Custom Rules'));
        s.anonymous = true;
        s.addremove = false;

        o = s.option(form.Button, '_erase', _('Erase Rules'));
        o.inputstyle = 'remove';
        o.inputtitle = _('Erase Custom Rules');
        o.onclick = function(ev) {
            return ui.showModal(_('Erase Custom Rules'), [
                E('p', _('Are you sure you want to erase all custom rules? This action cannot be undone.')),
                E('div', { 'class': 'right' }, [
                    E('button', {
                        'class': 'btn',
                        'click': ui.hideModal
                    }, _('Cancel')),
                    ' ',
                    E('button', {
                        'class': 'btn cbi-button-negative',
                        'click': ui.createHandlerFn(this, function() {
                            return view.store('custom', '')
                                .then(() => view.store('inline', ''))
                                .then(reloadService)
                                .then(() => {
                                    ui.hideModal();
                                    ui.addNotification(null, E('p', _('All rules have been erased and changes applied.')), 'success');
                                    window.setTimeout(function() {
                                        window.location.reload();
                                    }, 2000);
                                })
                                .catch((err) => {
                                    ui.hideModal();
                                    ui.addNotification(null, E('p', {}, [ _('Failed to erase custom rules or apply changes: ') + err.message ]), 'error');
                                });
                        })
                    }, _('Erase'))
                ])
            ]);
        };

        o = s.option(form.TextValue, 'custom_rules', _('Custom nftables Rules'));
        o.rows = 10;
        o.wrap = 'off';
        o.rmempty = true;
        o.monospace = true;
        o.datatype = 'string';
        o.description = _('Enter your custom nftables rules here. The "table inet qosmate_custom { ... }" wrapper will be added automatically.') +
            '<div style="margin-top: 8px;">' +
            '<button type="button" onclick="toggleExample(\'custom\')" class="btn cbi-button" style="font-size: 11px; padding: 3px 6px;">' +
            '▼ ' + _('Show Examples') + '</button>' +
            '<div id="custom-example" class="cbi-section-node" style="display: none; margin-top: 8px;">' +
            '<strong>' + _('Example (Full Table Rules):') + '</strong><br/>' +
            '<pre style="background:rgba(255,255,255,0.1); border:1px solid rgba(128,128,128,0.3); padding:6px; margin:4px 0; border-radius:3px; font-size:11px; white-space:pre-wrap; font-family:monospace;">' +
            'chain forward {\n' +
            '    type filter hook forward priority 0; policy accept;\n' +
            '    # Mark high-rate TCP traffic from specific IP\n' +
            '    ip saddr 192.168.138.100 tcp flags & (fin|syn|rst|ack) != 0\n' +
            '    limit rate over 300/second burst 300 packets\n' +
            '    counter ip dscp set cs1\n' +
            '}' +
            '</pre></div></div>';
        o.load = function(section_id) {
            return view.rules.custom;
        };
        o.write = function(section_id, formvalue) {
            return view.store('custom', formvalue.trim());
        };
        // Called instead of write when the field was emptied
        o.remove = function(section_id) {
            return view.store('custom', '');
        };

        o = s.option(form.TextValue, 'inline_rules', _('Inline Extra Rules'));
        o.rows = 10;
        o.wrap = 'off';
        o.rmempty = true;
        o.monospace = true;
        o.datatype = 'string';
        o.description = _('Statements only – run inside chain dscptag at hook $NFT_HOOK / priority $NFT_PRIORITY. Do not start with \'table\' or \'chain\'. Included only if validation passes.') +
            '<div style="margin-top: 8px;">' +
            '<button type="button" onclick="toggleExample(\'inline\')" class="btn cbi-button" style="font-size: 11px; padding: 3px 6px;">' +
            '▼ ' + _('Show Examples') + '</button>' +
            '<div id="inline-example" class="cbi-section-node" style="display: none; margin-top: 8px;">' +
            '<strong>' + _('Example (Inline Rules):') + '</strong><br/>' +
            '<pre style="background:rgba(255,255,255,0.1); border:1px solid rgba(128,128,128,0.3); padding:6px; margin:4px 0; border-radius:3px; font-size:11px; white-space:pre-wrap; font-family:monospace;">' +
            '# Mark traffic from specific IP as high priority\n' +
            'ip saddr 192.168.1.100 ip dscp set cs5 comment "Gaming PC priority"\n\n' +
            '# Rate limit and mark bulk TCP traffic\n' +
            'meta l4proto tcp limit rate 100/second ip dscp set cs1 comment "Bulk TCP limit"\n\n' +
            '# Mark VoIP traffic from specific port range\n' +
            'udp sport 5060-5070 ip dscp set ef comment "SIP/RTP VoIP traffic"' +
            '</pre></div></div>';
        o.load = function(section_id) {
            return view.rules.inline;
        };
        o.write = function(section_id, formvalue) {
            return view.store('inline', formvalue);
        };
        o.remove = function(section_id) {
            return view.store('inline', '');
        };

        o = s.option(form.DummyValue, '_validation_result', _('Validation Result'));
        o.renderWidget = function(section_id) {
            return E('div', { 'id': this.cbid(section_id), 'class': 'cbi-section-node', 'style': 'margin-top: 8px; min-width: 700px;' }, view.resultNode);
        };

        o = s.option(form.Button, '_validate', _('Validate Rules'));
        o.inputstyle = 'apply';
        o.inputtitle = _('Validate');
        o.onclick = function(ev, section_id) {
            // Checks copies: the installed files and the loaded rules stay as they are
            return fs.write(CUSTOM_CHECK_FILE, wrapTable(this.section.formvalue(section_id, 'custom_rules') || ''))
                .then(() => fs.write(INLINE_CHECK_FILE, this.section.formvalue(section_id, 'inline_rules') || ''))
                .then(() => view.validate([CUSTOM_CHECK_FILE, INLINE_CHECK_FILE]))
                .catch((err) => {
                    ui.addNotification(null, E('p', _('Error during validation: ') + err.message), 'error');
                });
        };

        // Add toggle functionality
        if (typeof window.toggleExample === 'undefined') {
            window.toggleExample = function(type) {
                var element = document.getElementById(type + '-example');
                var button = event.target;
                if (element.style.display === 'none') {
                    element.style.display = 'block';
                    button.innerHTML = '▲ ' + button.innerHTML.split(' ').slice(1).join(' ');
                } else {
                    element.style.display = 'none';
                    button.innerHTML = '▼ ' + button.innerHTML.split(' ').slice(1).join(' ');
                }
            };
        }

        return m.render();
    }
});
