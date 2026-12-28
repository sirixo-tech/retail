import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';

/// Dedicated POS Security Popup synced with Web Console POS Terminals
/// (`GET/PATCH /api/v1/pos/terminals/{terminal}/security`, gracefully falling back
/// to local `PosSecurityStore` persistence if unpaired or offline):
///  - `Lock Register`: triggers the NON-DISMISSIBLE hard lock screen (`barrierDismissible: false`, `PopScope(canPop: false)`)
///  - `Auto Lock`: ON/OFF toggle displaying exact synced timeout from Web Console
///  - `Change POS PIN`: 4-digit numeric PIN form syncing immediately with backend
class PosSecuritySettingsModal extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final PosSecurityConfig initialConfig;
  final ValueChanged<PosSecurityConfig> onConfigUpdated;
  final VoidCallback onLockRegisterNow;

  const PosSecuritySettingsModal({
    super.key,
    required this.api,
    required this.session,
    required this.initialConfig,
    required this.onConfigUpdated,
    required this.onLockRegisterNow,
  });

  @override
  State<PosSecuritySettingsModal> createState() => _PosSecuritySettingsModalState();
}

class _PosSecuritySettingsModalState extends State<PosSecuritySettingsModal> {
  late PosSecurityConfig _cfg;
  final _newPinCtrl = TextEditingController();
  final _confirmPinCtrl = TextEditingController();
  bool _syncing = false;
  bool _savingPin = false;
  String? _banner;
  bool _bannerError = false;

  bool get _hasTerminal =>
      widget.session.terminalId != null && widget.session.terminalId!.isNotEmpty;

  @override
  void initState() {
    super.initState();
    _cfg = widget.initialConfig;
    if (_hasTerminal) {
      _pullRemoteSecurity();
    }
  }

  @override
  void dispose() {
    _newPinCtrl.dispose();
    _confirmPinCtrl.dispose();
    super.dispose();
  }

  Future<void> _pullRemoteSecurity() async {
    setState(() => _syncing = true);
    try {
      final data = await widget.api.fetchTerminalSecurity(widget.session.terminalId!);
      final synced = _cfg.copyWith(
        autoLockEnabled: data['auto_lock_enabled'] is bool
            ? data['auto_lock_enabled'] as bool
            : _cfg.autoLockEnabled,
        autoLockMinutes: (data['auto_lock_minutes'] as num?)?.toInt() ?? _cfg.autoLockMinutes,
        hasPin: data['has_pin'] == true || _cfg.hasPin,
      );
      await PosSecurityStore.save(widget.session.storeId, widget.session.terminalId, synced);
      widget.onConfigUpdated(synced);
      if (mounted) {
        setState(() {
          _cfg = synced;
          _syncing = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _syncing = false);
    }
  }

  Future<void> _toggleAutoLock(bool enabled) async {
    final next = _cfg.copyWith(autoLockEnabled: enabled);
    setState(() {
      _cfg = next;
      _banner = null;
    });
    await PosSecurityStore.save(widget.session.storeId, widget.session.terminalId, next);
    widget.onConfigUpdated(next);

    if (_hasTerminal) {
      try {
        final remote = await widget.api.updateTerminalSecurity(
          widget.session.terminalId!,
          storeId: widget.session.storeId,
          autoLockEnabled: enabled,
          autoLockMinutes: next.autoLockMinutes,
        );
        final reconciled = next.copyWith(
          autoLockEnabled: remote['auto_lock_enabled'] is bool
              ? remote['auto_lock_enabled'] as bool
              : enabled,
          autoLockMinutes:
              (remote['auto_lock_minutes'] as num?)?.toInt() ?? next.autoLockMinutes,
        );
        await PosSecurityStore.save(
          widget.session.storeId,
          widget.session.terminalId,
          reconciled,
        );
        widget.onConfigUpdated(reconciled);
        if (mounted) {
          setState(() {
            _cfg = reconciled;
            _bannerError = false;
            _banner = enabled
                ? 'Auto Lock enabled (${reconciled.autoLockMinutes} min) & synced with Web Console.'
                : 'Auto Lock disabled & synced with Web Console.';
          });
        }
      } catch (_) {
        if (mounted) {
          setState(() {
            _bannerError = false;
            _banner = enabled
                ? 'Auto Lock enabled locally (${next.autoLockMinutes} min).'
                : 'Auto Lock disabled locally.';
          });
        }
      }
    }
  }

  Future<void> _updateAutoLockMinutes(int minutes) async {
    final next = _cfg.copyWith(autoLockMinutes: minutes);
    setState(() => _cfg = next);
    await PosSecurityStore.save(widget.session.storeId, widget.session.terminalId, next);
    widget.onConfigUpdated(next);
    if (_hasTerminal) {
      try {
        await widget.api.updateTerminalSecurity(
          widget.session.terminalId!,
          storeId: widget.session.storeId,
          autoLockEnabled: next.autoLockEnabled,
          autoLockMinutes: minutes,
        );
      } catch (_) {}
    }
  }

  Future<void> _saveNewPin() async {
    final pin = _newPinCtrl.text.trim();
    final confirm = _confirmPinCtrl.text.trim();
    if (!RegExp(r'^\d{4}$').hasMatch(pin)) {
      setState(() {
        _bannerError = true;
        _banner = 'POS PIN must be exactly 4 numeric digits.';
      });
      return;
    }
    if (pin != confirm) {
      setState(() {
        _bannerError = true;
        _banner = 'PIN entries do not match.';
      });
      return;
    }

    setState(() {
      _savingPin = true;
      _banner = null;
    });

    final localHash = PosSecurityConfig.hashPin(pin);
    var syncedRemote = false;

    if (_hasTerminal) {
      try {
        await widget.api.updateTerminalSecurity(
          widget.session.terminalId!,
          storeId: widget.session.storeId,
          pin: pin,
        );
        syncedRemote = true;
      } catch (e) {
        if (mounted) {
          setState(() {
            _bannerError = false;
            _banner = 'PIN saved locally on this register (sync pending: $e).';
          });
        }
      }
    }

    final updated = _cfg.copyWith(hasPin: true, localPinHash: localHash);
    await PosSecurityStore.save(widget.session.storeId, widget.session.terminalId, updated);
    widget.onConfigUpdated(updated);

    if (mounted) {
      _newPinCtrl.clear();
      _confirmPinCtrl.clear();
      setState(() {
        _cfg = updated;
        _savingPin = false;
        if (syncedRemote || !_hasTerminal) {
          _bannerError = false;
          _banner = syncedRemote
              ? '4-digit POS PIN updated & synced with Web Terminal!'
              : '4-digit POS PIN saved for this register.';
        }
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return PosGradientModal(
      eyebrow: 'TERMINAL SECURITY',
      title: 'Security & Register Lock',
      subtitle: _syncing
          ? 'Syncing terminal security from Web Console...'
          : (_hasTerminal
              ? 'Synced with Web Console · Terminal ${widget.session.terminalCode ?? ''}'
              : 'Local register security profile'),
      icon: Icons.shield_outlined,
      maxWidth: 490,
      maxHeight: 680,
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (_banner != null) ...[
              Container(
                margin: const EdgeInsets.only(bottom: 12),
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                decoration: BoxDecoration(
                  color: _bannerError ? PosTheme.roseBgOf(context) : PosTheme.emeraldBgOf(context),
                  borderRadius: BorderRadius.circular(11),
                  border: Border.all(
                    color: _bannerError ? PosTheme.roseBorderOf(context) : PosTheme.emeraldBorderOf(context),
                  ),
                ),
                child: Text(
                  _banner!,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: _bannerError ? PosTheme.rose : PosTheme.emerald,
                  ),
                ),
              ),
            ],

            // 1. Lock Register Card
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: PosTheme.surfaceOf(context),
                borderRadius: BorderRadius.circular(15),
                border: Border.all(color: PosTheme.borderOf(context)),
              ),
              child: Row(
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: PosTheme.accentViolet.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(11),
                    ),
                    child: const Icon(
                      Icons.lock_rounded,
                      color: PosTheme.accentViolet,
                      size: 20,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Lock Register',
                          style: TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                        Text(
                          'Immediately lock screen (Ctrl+L) until 4-digit PIN is entered.',
                          style: TextStyle(
                            fontSize: 11.5,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 10),
                  ElevatedButton.icon(
                    key: const ValueKey('security-lock-register-btn'),
                    onPressed: () {
                      Navigator.of(context).pop();
                      widget.onLockRegisterNow();
                    },
                    icon: const Icon(Icons.lock_outline_rounded, size: 15),
                    label: const Text('Lock Now', style: TextStyle(fontWeight: FontWeight.w700)),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: PosTheme.accentViolet,
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),

            // 2. Auto Lock Toggle + Timeout Display
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: PosTheme.surfaceOf(context),
                borderRadius: BorderRadius.circular(15),
                border: Border.all(color: PosTheme.borderOf(context)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Auto Lock',
                              style: TextStyle(
                                fontSize: 13.5,
                                fontWeight: FontWeight.w800,
                                color: PosTheme.inkOf(context),
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              'Auto-locks after ${_cfg.autoLockMinutes} min of inactivity — configured in Web Console → POS Terminals',
                              style: TextStyle(
                                fontSize: 11.5,
                                color: PosTheme.mutedInkOf(context),
                                height: 1.3,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 10),
                      Switch(
                        key: const ValueKey('security-auto-lock-switch'),
                        value: _cfg.autoLockEnabled,
                        activeThumbColor: PosTheme.accentViolet,
                        onChanged: _toggleAutoLock,
                      ),
                    ],
                  ),
                  if (_cfg.autoLockEnabled) ...[
                    const Divider(height: 18),
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          'Idle timeout:',
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w700,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                        for (final mins in const [1, 3, 5, 10, 15, 30])
                          ChoiceChip(
                            label: Text('$mins min', style: const TextStyle(fontSize: 11)),
                            selected: _cfg.autoLockMinutes == mins,
                            onSelected: (_) => _updateAutoLockMinutes(mins),
                          ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 12),

            // 3. Change POS PIN
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: PosTheme.surfaceOf(context),
                borderRadius: BorderRadius.circular(15),
                border: Border.all(color: PosTheme.borderOf(context)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.pin_outlined, size: 18, color: PosTheme.accentViolet),
                      const SizedBox(width: 8),
                      Text(
                        'Change POS PIN',
                        style: TextStyle(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w800,
                          color: PosTheme.inkOf(context),
                        ),
                      ),
                      const Spacer(),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                        decoration: BoxDecoration(
                          color: _cfg.hasPin ? PosTheme.emeraldBgOf(context) : PosTheme.amberBgOf(context),
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          _cfg.hasPin ? 'PIN Active' : 'Not Set',
                          style: TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.w800,
                            color: _cfg.hasPin ? PosTheme.emerald : PosTheme.amber,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Set a 4-digit numeric PIN. Changes sync with Web Console POS Terminals.',
                    style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          key: const ValueKey('security-new-pin-field'),
                          controller: _newPinCtrl,
                          obscureText: true,
                          maxLength: 4,
                          keyboardType: TextInputType.number,
                          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                          decoration: const InputDecoration(
                            labelText: 'New 4-digit PIN',
                            counterText: '',
                            isDense: true,
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          key: const ValueKey('security-confirm-pin-field'),
                          controller: _confirmPinCtrl,
                          obscureText: true,
                          maxLength: 4,
                          keyboardType: TextInputType.number,
                          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                          decoration: const InputDecoration(
                            labelText: 'Confirm PIN',
                            counterText: '',
                            isDense: true,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  ElevatedButton.icon(
                    key: const ValueKey('security-save-pin-btn'),
                    onPressed: _savingPin ? null : _saveNewPin,
                    icon: _savingPin
                        ? const SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Icon(Icons.save_outlined, size: 16),
                    label: Text(
                      _savingPin ? 'Updating PIN...' : 'Update POS PIN',
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
