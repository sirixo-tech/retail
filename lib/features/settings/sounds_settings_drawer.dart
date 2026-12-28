import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../services/sound_service.dart';

/// Opens the dedicated right-side Sounds, Audio & Alerts slide-over panel.
Future<void> showSoundsSettingsDrawer({
  required BuildContext context,
  required PosPrinterConfig config,
  required ValueChanged<PosPrinterConfig> onConfigUpdated,
}) {
  return showGeneralDialog<void>(
    context: context,
    barrierDismissible: true,
    barrierLabel: 'Close Sound Settings',
    barrierColor: Colors.black.withValues(alpha: 0.36),
    transitionDuration: const Duration(milliseconds: 220),
    pageBuilder: (ctx, _, _) => Align(
      alignment: Alignment.centerRight,
      child: SoundsSettingsDrawer(
        config: config,
        onConfigUpdated: onConfigUpdated,
      ),
    ),
    transitionBuilder: (ctx, anim, _, child) {
      final offset = Tween<Offset>(
        begin: const Offset(1, 0),
        end: Offset.zero,
      ).animate(CurvedAnimation(parent: anim, curve: Curves.easeOutCubic));
      return SlideTransition(position: offset, child: child);
    },
  );
}

class SoundsSettingsDrawer extends StatefulWidget {
  final PosPrinterConfig config;
  final ValueChanged<PosPrinterConfig> onConfigUpdated;

  const SoundsSettingsDrawer({
    super.key,
    required this.config,
    required this.onConfigUpdated,
  });

  @override
  State<SoundsSettingsDrawer> createState() => _SoundsSettingsDrawerState();
}

class _SoundsSettingsDrawerState extends State<SoundsSettingsDrawer> {
  late PosPrinterConfig _cfg;

  @override
  void initState() {
    super.initState();
    _cfg = widget.config;
  }

  void _update(PosPrinterConfig next) {
    setState(() => _cfg = next);
    widget.onConfigUpdated(next);
  }

  @override
  Widget build(BuildContext context) {
    final screenW = MediaQuery.of(context).size.width;
    final panelWidth = screenW >= 500 ? 430.0 : screenW * 0.94;

    return Material(
      color: PosTheme.canvasOf(context),
      elevation: 24,
      child: SizedBox(
        width: panelWidth,
        height: double.infinity,
        child: SafeArea(
          child: Column(
            children: [
              // Console Purple Header
              DecoratedBox(
                decoration: const BoxDecoration(gradient: PosTheme.drawerHeaderGradient),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(18, 16, 14, 16),
                  child: Row(
                    children: [
                      Container(
                        width: 38,
                        height: 38,
                        decoration: BoxDecoration(
                          color: Colors.white.withValues(alpha: 0.16),
                          borderRadius: BorderRadius.circular(11),
                          border: Border.all(color: Colors.white.withValues(alpha: 0.24)),
                        ),
                        child: const Icon(
                          Icons.volume_up_rounded,
                          color: Colors.white,
                          size: 19,
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'AUDIO & ALERTS',
                              style: TextStyle(
                                color: Colors.white.withValues(alpha: 0.84),
                                fontSize: 10,
                                fontWeight: FontWeight.w800,
                                letterSpacing: 0.8,
                              ),
                            ),
                            const Text(
                              'Sounds, Audio & Alerts',
                              style: TextStyle(
                                color: Colors.white,
                                fontSize: 16,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ],
                        ),
                      ),
                      InkWell(
                        onTap: () => Navigator.of(context).pop(),
                        borderRadius: BorderRadius.circular(999),
                        child: Container(
                          width: 34,
                          height: 34,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: Colors.white.withValues(alpha: 0.16),
                            border: Border.all(color: Colors.white.withValues(alpha: 0.24)),
                          ),
                          child: const Icon(Icons.close_rounded, color: Colors.white, size: 17),
                        ),
                      ),
                    ],
                  ),
                ),
              ),

              Expanded(
                child: ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    // Master Audio Card
                    Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(16),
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
                                      'Master POS Audio',
                                      style: TextStyle(
                                        fontSize: 14,
                                        fontWeight: FontWeight.w800,
                                        color: PosTheme.inkOf(context),
                                      ),
                                    ),
                                    Text(
                                      'Instant native audio feedback across Windows & Android',
                                      style: TextStyle(
                                        fontSize: 11.5,
                                        color: PosTheme.mutedInkOf(context),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              Switch(
                                value: _cfg.soundEnabled,
                                activeThumbColor: PosTheme.accentViolet,
                                onChanged: (v) {
                                  _update(_cfg.copyWith(soundEnabled: v));
                                  if (v) {
                                    PosSoundService.playTest(
                                      PosSoundEffect.cartAdd,
                                      _cfg.soundVolume,
                                    );
                                  }
                                },
                              ),
                            ],
                          ),
                          const Divider(height: 18),
                          Row(
                            children: [
                              Icon(
                                Icons.volume_down_rounded,
                                size: 18,
                                color: PosTheme.mutedInkOf(context),
                              ),
                              Expanded(
                                child: Slider(
                                  value: _cfg.soundVolume.clamp(0.1, 1.0),
                                  min: 0.1,
                                  max: 1.0,
                                  divisions: 9,
                                  activeColor: PosTheme.accentViolet,
                                  onChanged: _cfg.soundEnabled
                                      ? (v) => _update(_cfg.copyWith(soundVolume: v))
                                      : null,
                                  onChangeEnd: _cfg.soundEnabled
                                      ? (v) => PosSoundService.playTest(
                                            PosSoundEffect.cartAdd,
                                            v,
                                          )
                                      : null,
                                ),
                              ),
                              SizedBox(
                                width: 42,
                                child: Text(
                                  '${(_cfg.soundVolume * 100).round()}%',
                                  textAlign: TextAlign.end,
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w800,
                                    color: PosTheme.inkOf(context),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 14),
                    Text(
                      'EVENT SOUNDS',
                      style: TextStyle(
                        fontSize: 10.5,
                        fontWeight: FontWeight.w800,
                        letterSpacing: 0.8,
                        color: PosTheme.mutedInkOf(context),
                      ),
                    ),
                    const SizedBox(height: 8),

                    _eventCard(
                      icon: Icons.touch_app_rounded,
                      title: 'Tap',
                      subtitle: 'Soft chime when adding an item to the cart',
                      value: _cfg.soundOnCartAdd,
                      effect: PosSoundEffect.cartAdd,
                      onChanged: (v) => _update(_cfg.copyWith(soundOnCartAdd: v)),
                    ),
                    const SizedBox(height: 8),
                    _eventCard(
                      icon: Icons.qr_code_scanner_rounded,
                      title: 'Barcode Scan',
                      subtitle: 'Crisp high-pitch beep on barcode or Kiosk QR scan',
                      value: _cfg.scannerBeep,
                      effect: PosSoundEffect.scanBeep,
                      onChanged: (v) => _update(_cfg.copyWith(scannerBeep: v)),
                    ),
                    const SizedBox(height: 8),
                    _eventCard(
                      icon: Icons.check_circle_outline_rounded,
                      title: 'Checkout Success',
                      subtitle: 'Confirmation tone when a POS sale completes',
                      value: _cfg.soundOnPaymentSuccess,
                      effect: PosSoundEffect.paymentSuccess,
                      onChanged: (v) =>
                          _update(_cfg.copyWith(soundOnPaymentSuccess: v)),
                    ),
                    const SizedBox(height: 8),
                    _eventCard(
                      icon: Icons.error_outline_rounded,
                      title: 'Error Alert',
                      subtitle: 'Low buzz on out-of-stock, unknown SKU, or error',
                      value: _cfg.soundOnError,
                      effect: PosSoundEffect.errorBuzz,
                      onChanged: (v) => _update(_cfg.copyWith(soundOnError: v)),
                    ),
                    const SizedBox(height: 8),
                    _eventCard(
                      icon: Icons.notifications_active_outlined,
                      title: 'New Order Alert',
                      subtitle: 'Attention chime when a new online order arrives',
                      value: _cfg.soundOnNewOrder,
                      effect: PosSoundEffect.newOrderChime,
                      onChanged: (v) => _update(_cfg.copyWith(soundOnNewOrder: v)),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _eventCard({
    required IconData icon,
    required String title,
    required String subtitle,
    required bool value,
    required PosSoundEffect effect,
    required ValueChanged<bool> onChanged,
  }) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Row(
        children: [
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: PosTheme.accentViolet.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Icon(icon, size: 17, color: PosTheme.accentViolet),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: PosTheme.inkOf(context),
                  ),
                ),
                Text(
                  subtitle,
                  style: TextStyle(
                    fontSize: 11,
                    color: PosTheme.mutedInkOf(context),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 6),
          TextButton.icon(
            onPressed: () => PosSoundService.playTest(effect, _cfg.soundVolume),
            icon: const Icon(Icons.play_arrow_rounded, size: 15),
            label: const Text('Test', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
            style: TextButton.styleFrom(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              minimumSize: const Size(0, 34),
              visualDensity: VisualDensity.standard,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
            ),
          ),
          Switch(
            value: value,
            activeThumbColor: PosTheme.accentViolet,
            onChanged: _cfg.soundEnabled ? onChanged : null,
          ),
        ],
      ),
    );
  }
}
