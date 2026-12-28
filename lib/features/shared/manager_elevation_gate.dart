import 'dart:async';
import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/pos_toast.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';
import '../../widgets/pos_error_state.dart';

/// Returned by [ManagerElevationDialog.prompt] with an in-memory scoped
/// [PosApiClient] & elevated [PosUser] leaving the counter's paired terminal
/// token completely untouched.
class ManagerElevationSession {
  final PosApiClient api;
  final PosUser user;
  final PosSession session;

  const ManagerElevationSession({
    required this.api,
    required this.user,
    required this.session,
  });

  /// Cleanly revokes the temporary elevated Sanctum token on the backend and
  /// closes the isolated HTTP client when leaving the hub.
  void dispose() {
    unawaited(api.logout().catchError((_) {}).whenComplete(api.close));
  }
}

/// Reusable Owner / Store Manager credential elevation dialog for paired POS
/// terminals (`session.isPairedTerminal == true`). Used by Reports Hub (Wave 6),
/// Inventory Hub (Wave 7), and Retail Administration.
class ManagerElevationDialog {
  ManagerElevationDialog._();

  static Future<ManagerElevationSession?> prompt(
    BuildContext context, {
    required PosApiClient baseApi,
    required PosSession baseSession,
    required String areaName,
    List<String> requiredAnyPermissions = const ['reports.view'],
  }) async {
    final idCtrl = TextEditingController();
    final passCtrl = TextEditingController();
    String? err;
    var busy = false;
    var obscure = true;

    try {
      final result = await PosModal.show<({String token, PosUser user, DateTime? expiresAt})>(
        context: context,
        barrierDismissible: true,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'MANAGER ACCESS ELEVATION',
            title: 'Unlock $areaName',
            subtitle: 'Paired counter stays untouched — sign in once with Manager or Owner credentials.',
            icon: Icons.admin_panel_settings_rounded,
            maxWidth: 450,
            maxHeight: 460,
            onClose: busy ? null : () => Navigator.of(ctx).pop(),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                    decoration: BoxDecoration(
                      color: PosTheme.skyBgOf(ctx),
                      borderRadius: BorderRadius.circular(11),
                      border: Border.all(color: PosTheme.skyBorderOf(ctx)),
                    ),
                    child: const Row(
                      children: [
                        Icon(Icons.shield_outlined, size: 16, color: PosTheme.sky),
                        SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            'Elevated session stays in memory only and auto-locks when you leave this hub.',
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w600,
                              color: PosTheme.sky,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 14),
                  TextField(
                    key: const ValueKey('manager-elevate-identifier'),
                    controller: idCtrl,
                    autofocus: true,
                    textInputAction: TextInputAction.next,
                    decoration: const InputDecoration(
                      labelText: 'Manager Email or Mobile *',
                      prefixIcon: Icon(Icons.person_outline_rounded, size: 18),
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    key: const ValueKey('manager-elevate-password'),
                    controller: passCtrl,
                    obscureText: obscure,
                    decoration: InputDecoration(
                      labelText: 'Password *',
                      prefixIcon: const Icon(Icons.lock_outline_rounded, size: 18),
                      suffixIcon: IconButton(
                        icon: Icon(
                          obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                          size: 18,
                        ),
                        onPressed: () => setModal(() => obscure = !obscure),
                      ),
                    ),
                  ),
                  if (err != null) ...[
                    const SizedBox(height: 12),
                    PosErrorBanner(message: err!),
                  ],
                ],
              ),
            ),
            footer: Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(
                  onPressed: busy ? null : () => Navigator.of(ctx).pop(),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton.icon(
                  key: const ValueKey('manager-elevate-submit-btn'),
                  onPressed: busy
                      ? null
                      : () async {
                          final id = idCtrl.text.trim();
                          final pw = passCtrl.text;
                          if (id.isEmpty || pw.isEmpty) {
                            setModal(() => err = 'Enter both email/mobile and password.');
                            return;
                          }
                          setModal(() {
                            busy = true;
                            err = null;
                          });
                          try {
                            final res = await baseApi.directTokenLogin(
                              identifier: id,
                              password: pw,
                              deviceName: 'SelfX POS Manager Elevation ($areaName)',
                              storeId: baseSession.storeId,
                            );
                            final token = (res['token'] ?? '').toString().trim();
                            final userJson = res['user'] is Map
                                ? Map<String, dynamic>.from(res['user'] as Map)
                                : const <String, dynamic>{};
                            if (token.isEmpty || userJson.isEmpty) {
                              setModal(() {
                                busy = false;
                                err = 'Invalid response from authentication server.';
                              });
                              return;
                            }
                            final user = PosUser.fromJson(userJson);
                            if (requiredAnyPermissions.isNotEmpty &&
                                !user.canAny(requiredAnyPermissions)) {
                              setModal(() {
                                busy = false;
                                err =
                                    '${user.name} (${user.role}) does not have permission for $areaName.';
                              });
                              return;
                            }
                            final expRaw =
                                (res['expires_at'] ?? res['token_expires_at'])?.toString();
                            final exp = expRaw != null ? DateTime.tryParse(expRaw) : null;
                            if (ctx.mounted) {
                              Navigator.of(ctx).pop((token: token, user: user, expiresAt: exp));
                            }
                          } catch (e) {
                            if (ctx.mounted) {
                              setModal(() {
                                busy = false;
                                err = humanizePosError(e);
                              });
                            }
                          }
                        },
                  icon: busy
                      ? const SizedBox(
                          width: 14,
                          height: 14,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : const Icon(Icons.lock_open_rounded, size: 16),
                  label: Text(busy ? 'Verifying...' : 'Unlock Access'),
                ),
              ],
            ),
          ),
        ),
      );

      if (result == null) return null;

      final elevatedApi = PosApiClient(
        baseUrl: baseSession.baseUrl,
        token: result.token,
        storeId: baseSession.storeId,
        tokenExpiresAt: result.expiresAt,
        isPairedTerminal: false,
      );
      final elevatedSession = baseSession.copyWith(
        token: result.token,
        user: result.user,
        isPairedTerminal: false,
      );
      PosToast.success('Unlocked $areaName as ${result.user.name}.');
      return ManagerElevationSession(
        api: elevatedApi,
        user: result.user,
        session: elevatedSession,
      );
    } finally {
      idCtrl.dispose();
      passCtrl.dispose();
    }
  }
}

/// Compact top banner rendered inside paired-terminal hubs showing either an
/// "Unlock Manager Access" CTA or the active elevated Manager with 1-tap "Lock".
class ManagerElevationBanner extends StatelessWidget {
  final String areaName;
  final PosUser? elevatedUser;
  final VoidCallback onUnlock;
  final VoidCallback onLock;

  const ManagerElevationBanner({
    super.key,
    required this.areaName,
    required this.elevatedUser,
    required this.onUnlock,
    required this.onLock,
  });

  @override
  Widget build(BuildContext context) {
    final isElevated = elevatedUser != null;
    final bg = isElevated ? PosTheme.emeraldBgOf(context) : PosTheme.amberBgOf(context);
    final border = isElevated ? PosTheme.emeraldBorderOf(context) : PosTheme.amberBorderOf(context);
    final fg = isElevated ? PosTheme.emerald : PosTheme.amber;

    return Container(
      key: const ValueKey('manager-elevation-banner'),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
      decoration: BoxDecoration(
        color: bg,
        border: Border(bottom: BorderSide(color: border)),
      ),
      child: Row(
        children: [
          Icon(
            isElevated ? Icons.verified_user_rounded : Icons.admin_panel_settings_outlined,
            size: 18,
            color: fg,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              isElevated
                  ? 'Elevated Manager Session: ${elevatedUser!.name} (${elevatedUser!.role.toUpperCase()}) · Counter terminal remains unchanged'
                  : 'Paired terminal has counter-only scope. Sign in with Manager/Owner credentials to access full $areaName.',
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: fg,
              ),
            ),
          ),
          const SizedBox(width: 10),
          if (isElevated)
            OutlinedButton.icon(
              key: const ValueKey('manager-elevation-lock-btn'),
              onPressed: onLock,
              icon: const Icon(Icons.lock_outline_rounded, size: 15),
              label: const Text('Lock Session', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
              style: OutlinedButton.styleFrom(
                foregroundColor: fg,
                side: BorderSide(color: border),
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                minimumSize: const Size(0, 34),
                visualDensity: VisualDensity.standard,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
              ),
            )
          else
            ElevatedButton.icon(
              key: const ValueKey('manager-elevation-unlock-btn'),
              onPressed: onUnlock,
              icon: const Icon(Icons.lock_open_rounded, size: 15),
              label: const Text('Unlock Manager Access', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
              style: ElevatedButton.styleFrom(
                backgroundColor: PosTheme.accentViolet,
                foregroundColor: Colors.white,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                minimumSize: const Size(0, 34),
                visualDensity: VisualDensity.standard,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
              ),
            ),
        ],
      ),
    );
  }
}

/// Stateful wrapper managing in-memory manager elevation lifecycle for paired
/// terminals. Passes the active `(api, session, isElevated, promptElevation, lockElevation)`
/// down to the wrapped hub builder.
class ManagerElevationGate extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final String areaName;
  final List<String> requiredAnyPermissions;
  final Widget Function(
    BuildContext context, {
    required PosApiClient activeApi,
    required PosSession activeSession,
    required bool isElevated,
    required Future<void> Function() onPromptElevation,
    required VoidCallback onLockElevation,
  }) builder;

  const ManagerElevationGate({
    super.key,
    required this.api,
    required this.session,
    required this.areaName,
    required this.requiredAnyPermissions,
    required this.builder,
  });

  @override
  State<ManagerElevationGate> createState() => _ManagerElevationGateState();
}

class _ManagerElevationGateState extends State<ManagerElevationGate> {
  ManagerElevationSession? _elevated;

  @override
  void dispose() {
    _elevated?.dispose();
    _elevated = null;
    super.dispose();
  }

  Future<void> _promptElevation() async {
    final next = await ManagerElevationDialog.prompt(
      context,
      baseApi: widget.api,
      baseSession: widget.session,
      areaName: widget.areaName,
      requiredAnyPermissions: widget.requiredAnyPermissions,
    );
    if (next == null) return;
    if (!mounted) {
      next.dispose();
      return;
    }
    _elevated?.dispose();
    setState(() => _elevated = next);
  }

  void _lockElevation() {
    final old = _elevated;
    if (old == null) return;
    setState(() => _elevated = null);
    old.dispose();
    PosToast.info('Manager session locked. Restored paired counter scope.');
  }

  @override
  Widget build(BuildContext context) {
    final activeApi = _elevated?.api ?? widget.api;
    final activeSession = _elevated?.session ?? widget.session;
    return widget.builder(
      context,
      activeApi: activeApi,
      activeSession: activeSession,
      isElevated: _elevated != null,
      onPromptElevation: _promptElevation,
      onLockElevation: _lockElevation,
    );
  }
}
