import 'dart:async';
import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';
import '../../widgets/pos_error_state.dart';

/// Fast Cashier 4-Digit PIN Switch & Non-Dismissible Terminal Hard Lock Screen.
///
/// When [isHardLock] is `true` (used by `Lock Register`, `Ctrl+L`, and the
/// inactivity `Auto Lock` timer):
///  - Wrapped in `PopScope(canPop: false)` so OS back/escape cannot bypass it.
///  - Hides the modal close (`×`) button.
///  - Must be shown with `showDialog(barrierDismissible: false, ...)`.
///  - Supports online staff PIN login / terminal PIN verification AND local
///    SHA-256 PIN fallback so cashiers can always unlock safely even if offline.
class CashierPinLockDialog extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final void Function(String newToken, PosUser newUser) onSwitched;
  final void Function(String? expiresAt)? onTokenExpiry;
  final bool isHardLock;
  final PosSecurityConfig? securityConfig;
  final VoidCallback? onUnlockedSameUser;

  const CashierPinLockDialog({
    super.key,
    required this.api,
    required this.session,
    required this.onSwitched,
    this.onTokenExpiry,
    this.isHardLock = false,
    this.securityConfig,
    this.onUnlockedSameUser,
  });

  /// Convenience helper that always launches the register lock as a strictly
  /// non-dismissible dialog (`barrierDismissible: false`).
  static Future<void> showHardLock({
    required BuildContext context,
    required PosApiClient api,
    required PosSession session,
    required void Function(String newToken, PosUser newUser) onSwitched,
    void Function(String? expiresAt)? onTokenExpiry,
    PosSecurityConfig? securityConfig,
    VoidCallback? onUnlockedSameUser,
  }) {
    return PosModal.show<void>(
      context: context,
      barrierDismissible: false,
      barrierColor: Colors.black.withValues(alpha: 0.72),
      builder: (_) => CashierPinLockDialog(
        api: api,
        session: session,
        onSwitched: onSwitched,
        onTokenExpiry: onTokenExpiry,
        isHardLock: true,
        securityConfig: securityConfig,
        onUnlockedSameUser: onUnlockedSameUser,
      ),
    );
  }

  @override
  State<CashierPinLockDialog> createState() => _CashierPinLockDialogState();
}

class _CashierPinLockDialogState extends State<CashierPinLockDialog> {
  static const int _pinLength = 4;

  String _pin = '';
  bool _busy = false;
  String? _error;

  void _tapDigit(String d) {
    if (_pin.length >= _pinLength || _busy) return;
    final nextPin = '$_pin$d';
    setState(() {
      _pin = nextPin;
      _error = null;
    });
    if (nextPin.length == _pinLength) {
      unawaited(_submit());
    }
  }

  void _backspace() {
    if (_pin.isEmpty || _busy) return;
    setState(() {
      _pin = _pin.substring(0, _pin.length - 1);
      _error = null;
    });
  }

  Future<void> _submit() async {
    if (_busy) return;
    if (_pin.length != _pinLength) {
      setState(() => _error = 'Enter your 4-digit cashier PIN');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      // 1. Primary: staff PIN switch / unlock via backend
      final res = await widget.api.staffPinLogin(
        pin: _pin,
        storeId: widget.session.storeId,
        terminalId: widget.session.terminalId,
      );
      final token = res['token'].toString();
      final user = PosUser.fromJson(Map<String, dynamic>.from(res['user'] as Map));
      final expiresAt =
          (res['expires_at'] ?? res['token_expires_at'])?.toString().trim();
      if (mounted) {
        widget.onTokenExpiry?.call(expiresAt);
        widget.onSwitched(token, user);
        Navigator.of(context).pop();
      }
      return;
    } catch (staffErr) {
      // 2. If hard-locked on a paired terminal, also try terminal PIN verification
      if (widget.isHardLock &&
          widget.session.terminalId != null &&
          widget.session.terminalId!.isNotEmpty) {
        try {
          final vRes = await widget.api.verifyTerminalPin(
            widget.session.storeId,
            widget.session.terminalId!,
            _pin,
          );
          if (vRes['valid'] == true || vRes['verified'] == true || vRes['ok'] == true) {
            if (mounted) {
              widget.onUnlockedSameUser?.call();
              Navigator.of(context).pop();
            }
            return;
          }
        } catch (_) {}
      }

      // 3. Offline / local fallback PIN hash check when hard-locked
      if (widget.isHardLock &&
          widget.securityConfig != null &&
          widget.securityConfig!.matchesLocalPin(_pin)) {
        if (mounted) {
          widget.onUnlockedSameUser?.call();
          Navigator.of(context).pop();
        }
        return;
      }

      if (mounted) {
        setState(() {
          _busy = false;
          _pin = '';
          _error = humanizePosError(staffErr);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final modal = PosGradientModal(
      eyebrow: widget.isHardLock ? 'REGISTER LOCKED' : 'CASHIER SECURITY',
      title: widget.isHardLock ? 'Terminal Locked' : 'Cashier PIN Switch',
      subtitle: widget.isHardLock
          ? 'Enter 4-digit PIN to unlock ${widget.session.storeName}'
          : 'Active: ${widget.session.user.name}',
      icon: Icons.lock_rounded,
      maxWidth: 380,
      maxHeight: 540,
      showCloseButton: !widget.isHardLock,
      body: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              widget.isHardLock
                  ? 'Enter your 4-digit POS PIN to resume'
                  : 'Enter your 4-digit cashier PIN',
              style: TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.w600,
                color: PosTheme.mutedInkOf(context),
              ),
            ),
            const SizedBox(height: 14),
            Row(
              key: const ValueKey('cashier-pin-dots-row'),
              mainAxisAlignment: MainAxisAlignment.center,
              children: List.generate(_pinLength, (i) {
                final filled = i < _pin.length;
                return AnimatedContainer(
                  key: ValueKey('cashier-pin-dot-$i'),
                  duration: const Duration(milliseconds: 120),
                  margin: const EdgeInsets.symmetric(horizontal: 8),
                  width: 16,
                  height: 16,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: filled ? PosTheme.accentViolet : PosTheme.borderOf(context),
                    border: Border.all(
                      color: filled ? PosTheme.accentViolet : PosTheme.borderOf(context),
                      width: 1.5,
                    ),
                  ),
                );
              }),
            ),
            if (_error != null) ...[
              const SizedBox(height: 10),
              Text(
                _error!,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  color: PosTheme.rose,
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
            const SizedBox(height: 16),
            GridView.count(
              shrinkWrap: true,
              crossAxisCount: 3,
              mainAxisSpacing: 8,
              crossAxisSpacing: 8,
              childAspectRatio: 1.6,
              children: [
                for (final d in ['1', '2', '3', '4', '5', '6', '7', '8', '9'])
                  OutlinedButton(
                    onPressed: _busy ? null : () => _tapDigit(d),
                    child: Text(
                      d,
                      style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
                    ),
                  ),
                OutlinedButton(
                  onPressed: _busy ? null : _backspace,
                  child: const Icon(Icons.backspace_outlined, size: 18),
                ),
                OutlinedButton(
                  onPressed: _busy ? null : () => _tapDigit('0'),
                  child: const Text(
                    '0',
                    style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
                  ),
                ),
                ElevatedButton(
                  onPressed: _busy ? null : _submit,
                  child: _busy
                      ? const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(
                            color: Colors.white,
                            strokeWidth: 2,
                          ),
                        )
                      : const Icon(Icons.check_rounded, size: 20),
                ),
              ],
            ),
          ],
        ),
      ),
    );

    if (widget.isHardLock) {
      return PopScope(canPop: false, child: modal);
    }
    return modal;
  }
}

/// 4-Digit Supervisor / Policy PIN Prompt Modal triggered automatically when
/// the backend returns HTTP `401` with `error.code == 'auth.pin_required'`
/// (e.g. manual cashier discounts, bill voids, or price overrides).
class SupervisorPinDialog extends StatefulWidget {
  final String title;
  final String subtitle;

  const SupervisorPinDialog({
    super.key,
    this.title = 'Supervisor PIN Required',
    this.subtitle = 'Enter 4-digit supervisor or POS PIN to authorize this action.',
  });

  static Future<String?> prompt(
    BuildContext context, {
    String title = 'Supervisor PIN Required',
    String subtitle = 'Enter 4-digit supervisor or POS PIN to authorize this action.',
  }) {
    return PosModal.show<String>(
      context: context,
      barrierDismissible: false,
      builder: (_) => SupervisorPinDialog(title: title, subtitle: subtitle),
    );
  }

  @override
  State<SupervisorPinDialog> createState() => _SupervisorPinDialogState();
}

class _SupervisorPinDialogState extends State<SupervisorPinDialog> {
  static const int _pinLength = 4;
  String _pin = '';

  void _tapDigit(String d) {
    if (_pin.length >= _pinLength) return;
    final next = '$_pin$d';
    setState(() => _pin = next);
    if (next.length == _pinLength) {
      Navigator.of(context).pop(next);
    }
  }

  void _backspace() {
    if (_pin.isEmpty) return;
    setState(() => _pin = _pin.substring(0, _pin.length - 1));
  }

  @override
  Widget build(BuildContext context) {
    return PosGradientModal(
      eyebrow: 'SUPERVISOR AUTHORIZATION',
      title: widget.title,
      subtitle: widget.subtitle,
      icon: Icons.verified_user_rounded,
      maxWidth: 370,
      maxHeight: 500,
      onClose: () => Navigator.of(context).pop(null),
      body: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: List.generate(_pinLength, (i) {
                final filled = i < _pin.length;
                return AnimatedContainer(
                  duration: const Duration(milliseconds: 120),
                  margin: const EdgeInsets.symmetric(horizontal: 8),
                  width: 16,
                  height: 16,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: filled ? PosTheme.accentViolet : PosTheme.borderOf(context),
                    border: Border.all(
                      color: filled ? PosTheme.accentViolet : PosTheme.borderOf(context),
                      width: 1.5,
                    ),
                  ),
                );
              }),
            ),
            const SizedBox(height: 18),
            GridView.count(
              shrinkWrap: true,
              crossAxisCount: 3,
              mainAxisSpacing: 8,
              crossAxisSpacing: 8,
              childAspectRatio: 1.6,
              children: [
                for (final d in ['1', '2', '3', '4', '5', '6', '7', '8', '9'])
                  OutlinedButton(
                    onPressed: () => _tapDigit(d),
                    child: Text(
                      d,
                      style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
                    ),
                  ),
                OutlinedButton(
                  onPressed: _backspace,
                  child: const Icon(Icons.backspace_outlined, size: 18),
                ),
                OutlinedButton(
                  onPressed: () => _tapDigit('0'),
                  child: const Text(
                    '0',
                    style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
                  ),
                ),
                ElevatedButton(
                  onPressed: _pin.length == _pinLength
                      ? () => Navigator.of(context).pop(_pin)
                      : null,
                  child: const Icon(Icons.check_rounded, size: 20),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
