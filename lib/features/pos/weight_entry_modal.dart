import 'package:flutter/material.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/theme.dart';
import '../../services/scale_service.dart';

/// Exact Image 1 Match: Weighted Item Touch Keypad Modal
/// Opens automatically whenever the cashier taps a `sold_by == 'weight'` product card.
///  - Header: item name + "Enter the weight. Rate is ₹100.00 per kg."
///  - WEIGHT display box with dark segmented `kg` | `g` toggle
///  - 3x4 touch numeric keypad (`1..9`, `.`, `0`, `⌫`)
///  - Live `Use scale reading X.XXX kg` shortcut whenever a hardware serial scale is connected
///  - Dark navy summary bar (`0.000 kg × ₹100.00` | `₹0.00`)
///  - Cancel + Purple `Add to ticket`
class WeightEntryModal extends StatefulWidget {
  final PosItem item;

  const WeightEntryModal({super.key, required this.item});

  @override
  State<WeightEntryModal> createState() => _WeightEntryModalState();
}

class _WeightEntryModalState extends State<WeightEntryModal> {
  String _input = '0';
  String _unit = 'kg'; // kg | g

  double get _weightKg {
    final raw = double.tryParse(_input) ?? 0.0;
    if (raw <= 0) return 0.0;
    return _unit == 'g' ? raw / 1000.0 : raw;
  }

  int get _lineTotalPaise => (widget.item.sellingPricePaise * _weightKg).round();

  void _pressKey(String key) {
    setState(() {
      if (key == 'back') {
        _input = _input.length > 1 ? _input.substring(0, _input.length - 1) : '0';
        return;
      }
      if (key == '.') {
        if (_input.contains('.')) return;
        _input = '$_input.';
        return;
      }
      if (_input == '0') {
        _input = key;
      } else if (_input.length < 8) {
        _input = '$_input$key';
      }
    });
  }

  void _commit() {
    final kg = _weightKg;
    if (kg <= 0) return;
    Navigator.of(context).pop(double.parse(kg.toStringAsFixed(3)));
  }

  @override
  Widget build(BuildContext context) {
    final kg = _weightKg;
    final rateStr = PosFormat.inr(widget.item.sellingPricePaise);
    final totalStr = PosFormat.inr(_lineTotalPaise);
    final dark = PosTheme.isDark(context);

    return PosGradientModal(
      eyebrow: 'WEIGHTED ITEM${widget.item.plu != null && widget.item.plu!.isNotEmpty ? ' · PLU ${widget.item.plu}' : ''}',
      title: widget.item.name,
      subtitle: 'Enter the weight. Rate is $rateStr per kg.',
      icon: Icons.scale_rounded,
      maxWidth: 400,
      maxHeight: 610,
      body: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(18, 16, 18, 14),
        child: ValueListenableBuilder<PosScaleState>(
          valueListenable: PosScaleService.instance.state,
          builder: (context, scale, _) {
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // WEIGHT readout + dark `kg | g` pill toggle (Exact Image 1)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                  decoration: BoxDecoration(
                    color: PosTheme.mutedSurfaceOf(context),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: PosTheme.borderOf(context)),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'WEIGHT',
                              style: TextStyle(
                                fontSize: 10,
                                fontWeight: FontWeight.w800,
                                letterSpacing: 0.8,
                                color: PosTheme.mutedInkOf(context),
                              ),
                            ),
                            const SizedBox(height: 2),
                            Row(
                              crossAxisAlignment: CrossAxisAlignment.baseline,
                              textBaseline: TextBaseline.alphabetic,
                              children: [
                                Text(
                                  _input,
                                  style: TextStyle(
                                    fontSize: 28,
                                    fontWeight: FontWeight.w800,
                                    color: PosTheme.inkOf(context),
                                    height: 1.1,
                                  ),
                                ),
                                const SizedBox(width: 6),
                                Text(
                                  _unit,
                                  style: TextStyle(
                                    fontSize: 14.5,
                                    fontWeight: FontWeight.w600,
                                    color: PosTheme.mutedInkOf(context),
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      Container(
                        padding: const EdgeInsets.all(3),
                        decoration: BoxDecoration(
                          color: const Color(0xFF0F172A),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            _unitPill('kg'),
                            _unitPill('g'),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),

                const SizedBox(height: 12),

                // 3x4 Touch Numeric Keypad (Exact Image 1)
                GridView.count(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  crossAxisCount: 3,
                  crossAxisSpacing: 8,
                  mainAxisSpacing: 8,
                  childAspectRatio: 2.05,
                  children: [
                    for (final key in const ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'])
                      Material(
                        color: dark ? PosTheme.surfaceMutedDark : Colors.white,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                          side: BorderSide(color: PosTheme.borderOf(context)),
                        ),
                        clipBehavior: Clip.antiAlias,
                        child: InkWell(
                          onTap: () => _pressKey(key),
                          child: Center(
                            child: key == 'back'
                                ? Icon(Icons.backspace_outlined, size: 18, color: PosTheme.inkOf(context))
                                : Text(
                                    key,
                                    style: TextStyle(
                                      fontSize: 18,
                                      fontWeight: FontWeight.w700,
                                      color: PosTheme.inkOf(context),
                                    ),
                                  ),
                          ),
                        ),
                      ),
                  ],
                ),

                if (scale.connected) ...[
                  const SizedBox(height: 10),
                  SizedBox(
                    height: 38,
                    child: OutlinedButton.icon(
                      onPressed: () {
                        setState(() {
                          _unit = 'kg';
                          _input = scale.liveWeightKg.toStringAsFixed(3);
                        });
                      },
                      icon: const Icon(Icons.scale_rounded, size: 15, color: PosTheme.emerald),
                      label: Text(
                        'Use scale reading ${scale.liveWeightKg.toStringAsFixed(3)} kg',
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: PosTheme.emerald),
                      ),
                      style: OutlinedButton.styleFrom(
                        backgroundColor: PosTheme.emeraldBg,
                        side: const BorderSide(color: PosTheme.emeraldBorder),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(11)),
                      ),
                    ),
                  ),
                ],

                const SizedBox(height: 12),

                // Dark Navy Calculation Bar (Exact Image 1)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  decoration: BoxDecoration(
                    color: const Color(0xFF0F172A),
                    borderRadius: BorderRadius.circular(13),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          '${kg.toStringAsFixed(3)} kg × $rateStr',
                          style: const TextStyle(
                            color: Color(0xFFCBD5E1),
                            fontSize: 12.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      Text(
                        totalStr,
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 18,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            );
          },
        ),
      ),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('Cancel', style: TextStyle(fontWeight: FontWeight.w700)),
          ),
          const SizedBox(width: 8),
          ElevatedButton(
            onPressed: kg > 0 ? _commit : null,
            style: ElevatedButton.styleFrom(
              backgroundColor: PosTheme.accentViolet,
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 11),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(11)),
            ),
            child: const Text('Add to ticket', style: TextStyle(fontWeight: FontWeight.w700)),
          ),
        ],
      ),
    );
  }

  Widget _unitPill(String u) {
    final active = _unit == u;
    return InkWell(
      onTap: () => setState(() => _unit = u),
      borderRadius: BorderRadius.circular(7),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 5),
        decoration: BoxDecoration(
          color: active ? Colors.white : Colors.transparent,
          borderRadius: BorderRadius.circular(7),
        ),
        child: Text(
          u,
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w800,
            color: active ? const Color(0xFF0F172A) : Colors.white,
          ),
        ),
      ),
    );
  }
}
