import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/theme.dart';
import '../pos_reports_models.dart';

const List<Color> kReportChartPalette = [
  Color(0xFF7C3AED), // Violet
  Color(0xFF10B981), // Emerald
  Color(0xFF0EA5E9), // Sky
  Color(0xFFF59E0B), // Amber
  Color(0xFFF43F5E), // Rose
  Color(0xFF6366F1), // Indigo
  Color(0xFF14B8A6), // Teal
  Color(0xFFEC4899), // Pink
];

class PosChartItem {
  final String label;
  final double value;
  final Color? color;

  const PosChartItem({
    required this.label,
    required this.value,
    this.color,
  });
}

/// Crisp, zero-dependency animated Bar Chart (vertical & horizontal ranked modes)
/// with interactive tap tooltip readout and Light/Dark theme support.
class PosBarChart extends StatefulWidget {
  final String title;
  final String? subtitle;
  final List<PosChartItem> items;
  final bool horizontal;
  final String Function(double value)? formatValue;
  final String Function(double value)? formatAxis;
  final double height;
  final String emptyLabel;

  const PosBarChart({
    super.key,
    required this.title,
    this.subtitle,
    required this.items,
    this.horizontal = false,
    this.formatValue,
    this.formatAxis,
    this.height = 220,
    this.emptyLabel = 'No data available for this period.',
  });

  @override
  State<PosBarChart> createState() => _PosBarChartState();
}

class _PosBarChartState extends State<PosBarChart> {
  int? _selectedIdx;

  String _fmt(double v) =>
      widget.formatValue?.call(v) ?? PosFormat.inr(v.round());

  String _fmtAxis(double v) =>
      widget.formatAxis?.call(v) ?? formatCompactPaise(v);

  @override
  Widget build(BuildContext context) {
    final visible = widget.items.take(widget.horizontal ? 10 : 24).toList();
    final selected = (_selectedIdx != null &&
            _selectedIdx! >= 0 &&
            _selectedIdx! < visible.length)
        ? visible[_selectedIdx!]
        : null;

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      widget.title,
                      style: TextStyle(
                        fontSize: 13.5,
                        fontWeight: FontWeight.w800,
                        color: PosTheme.inkOf(context),
                      ),
                    ),
                    if (widget.subtitle != null && widget.subtitle!.isNotEmpty)
                      Text(
                        widget.subtitle!,
                        style: TextStyle(
                          fontSize: 11,
                          color: PosTheme.mutedInkOf(context),
                        ),
                      ),
                  ],
                ),
              ),
              if (selected != null)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: PosTheme.accentFaintOf(context),
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(color: PosTheme.accentSoftOf(context)),
                  ),
                  child: Text(
                    '${selected.label}: ${_fmt(selected.value)}',
                    style: const TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w800,
                      color: PosTheme.accentViolet,
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 14),
          if (visible.isEmpty)
            SizedBox(
              height: widget.height * 0.65,
              child: Center(
                child: Text(
                  widget.emptyLabel,
                  style: TextStyle(
                    fontSize: 12,
                    color: PosTheme.mutedInkOf(context),
                  ),
                ),
              ),
            )
          else if (widget.horizontal)
            _buildHorizontalBars(context, visible)
          else
            _buildVerticalBars(context, visible),
        ],
      ),
    );
  }

  Widget _buildHorizontalBars(BuildContext context, List<PosChartItem> visible) {
    final maxAbs = visible.fold<double>(
      1.0,
      (prev, e) => math.max(prev, e.value.abs()),
    );
    return TweenAnimationBuilder<double>(
      tween: Tween<double>(begin: 0, end: 1),
      duration: const Duration(milliseconds: 360),
      curve: Curves.easeOutCubic,
      builder: (ctx, t, _) {
        return Column(
          children: [
            for (var i = 0; i < visible.length; i++) ...[
              if (i > 0) const SizedBox(height: 9),
              InkWell(
                onTap: () => setState(() => _selectedIdx = _selectedIdx == i ? null : i),
                borderRadius: BorderRadius.circular(8),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 2, horizontal: 2),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              visible[i].label,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: _selectedIdx == i
                                    ? FontWeight.w800
                                    : FontWeight.w600,
                                color: PosTheme.inkOf(ctx),
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Text(
                            _fmt(visible[i].value),
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w800,
                              color: visible[i].value < 0
                                  ? PosTheme.rose
                                  : PosTheme.inkOf(ctx),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 5),
                      LayoutBuilder(
                        builder: (c, box) {
                          final frac = ((visible[i].value.abs() / maxAbs) * t)
                              .clamp(0.02, 1.0);
                          final barColor = visible[i].value < 0
                              ? PosTheme.rose
                              : (visible[i].color ??
                                  kReportChartPalette[i % kReportChartPalette.length]);
                          return Container(
                            height: 8,
                            decoration: BoxDecoration(
                              color: PosTheme.mutedSurfaceOf(ctx),
                              borderRadius: BorderRadius.circular(999),
                            ),
                            alignment: Alignment.centerLeft,
                            child: Container(
                              width: box.maxWidth * frac,
                              height: 8,
                              decoration: BoxDecoration(
                                color: barColor,
                                borderRadius: BorderRadius.circular(999),
                              ),
                            ),
                          );
                        },
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ],
        );
      },
    );
  }

  Widget _buildVerticalBars(BuildContext context, List<PosChartItem> visible) {
    final maxVal = visible.fold<double>(
      1.0,
      (prev, e) => math.max(prev, e.value.abs()),
    );
    final gridColor = PosTheme.borderOf(context);
    final labelColor = PosTheme.mutedInkOf(context);

    return TweenAnimationBuilder<double>(
      tween: Tween<double>(begin: 0, end: 1),
      duration: const Duration(milliseconds: 380),
      curve: Curves.easeOutCubic,
      builder: (ctx, t, _) {
        return SizedBox(
          height: widget.height,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Y-axis ticks
              SizedBox(
                width: 54,
                child: Padding(
                  padding: const EdgeInsets.only(bottom: 24, right: 6),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Text(_fmtAxis(maxVal), style: TextStyle(fontSize: 10, color: labelColor)),
                      Text(_fmtAxis(maxVal * 0.5), style: TextStyle(fontSize: 10, color: labelColor)),
                      Text(_fmtAxis(0), style: TextStyle(fontSize: 10, color: labelColor)),
                    ],
                  ),
                ),
              ),
              Expanded(
                child: LayoutBuilder(
                  builder: (c, box) {
                    return GestureDetector(
                      onTapDown: (details) {
                        if (visible.isEmpty) return;
                        final slotW = box.maxWidth / visible.length;
                        final idx = (details.localPosition.dx / slotW)
                            .floor()
                            .clamp(0, visible.length - 1);
                        setState(() => _selectedIdx = idx);
                      },
                      child: CustomPaint(
                        painter: _VerticalBarPainter(
                          items: visible,
                          maxVal: maxVal,
                          progress: t,
                          selectedIndex: _selectedIdx,
                          gridColor: gridColor,
                          labelColor: labelColor,
                        ),
                        size: Size(box.maxWidth, widget.height),
                      ),
                    );
                  },
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

class _VerticalBarPainter extends CustomPainter {
  final List<PosChartItem> items;
  final double maxVal;
  final double progress;
  final int? selectedIndex;
  final Color gridColor;
  final Color labelColor;

  _VerticalBarPainter({
    required this.items,
    required this.maxVal,
    required this.progress,
    required this.selectedIndex,
    required this.gridColor,
    required this.labelColor,
  });

  @override
  void paint(Canvas canvas, Size size) {
    const bottomPad = 24.0;
    const topPad = 6.0;
    final chartH = math.max(10.0, size.height - bottomPad - topPad);

    final gridPaint = Paint()
      ..color = gridColor
      ..strokeWidth = 1;
    for (final frac in const [0.0, 0.5, 1.0]) {
      final y = topPad + chartH * frac;
      canvas.drawLine(Offset(0, y), Offset(size.width, y), gridPaint);
    }

    if (items.isEmpty) return;
    final slotW = size.width / items.length;
    final barW = math.min(28.0, math.max(6.0, slotW * 0.58));
    final step = items.length > 10 ? (items.length / 6).ceil() : 1;

    for (var i = 0; i < items.length; i++) {
      final item = items[i];
      final ratio = (item.value.abs() / maxVal).clamp(0.0, 1.0) * progress;
      final barH = math.max(item.value == 0 ? 0.0 : 3.0, chartH * ratio);
      final cx = slotW * i + slotW / 2;
      final left = cx - barW / 2;
      final top = topPad + chartH - barH;
      final rect = RRect.fromRectAndCorners(
        Rect.fromLTWH(left, top, barW, barH),
        topLeft: const Radius.circular(6),
        topRight: const Radius.circular(6),
      );
      final isSelected = selectedIndex == i;
      final baseColor = item.value < 0
          ? PosTheme.rose
          : (item.color ?? PosTheme.accentViolet);
      final paint = Paint()
        ..color = isSelected
            ? PosTheme.heroPurple
            : (selectedIndex != null
                ? baseColor.withValues(alpha: 0.45)
                : baseColor);
      canvas.drawRRect(rect, paint);

      if (i % step == 0 || i == items.length - 1) {
        final raw = item.label.length > 10
            ? '${item.label.substring(0, 9)}…'
            : item.label;
        final tp = TextPainter(
          text: TextSpan(
            text: raw,
            style: TextStyle(
              fontSize: 9.5,
              fontWeight: isSelected ? FontWeight.w800 : FontWeight.w600,
              color: labelColor,
            ),
          ),
          textDirection: TextDirection.ltr,
          maxLines: 1,
        )..layout(maxWidth: math.max(40.0, slotW * step));
        final dx = (cx - tp.width / 2)
            .clamp(0.0, math.max(0.0, size.width - tp.width))
            .toDouble();
        tp.paint(canvas, Offset(dx, topPad + chartH + 6));
      }
    }
  }

  @override
  bool shouldRepaint(covariant _VerticalBarPainter oldDelegate) =>
      oldDelegate.items != items ||
      oldDelegate.progress != progress ||
      oldDelegate.selectedIndex != selectedIndex ||
      oldDelegate.gridColor != gridColor;
}

/// Crisp animated Donut Chart with center total readout and interactive legend.
class PosDonutChart extends StatefulWidget {
  final String title;
  final String? subtitle;
  final List<PosChartItem> items;
  final String Function(double value)? formatValue;
  final String emptyLabel;

  const PosDonutChart({
    super.key,
    required this.title,
    this.subtitle,
    required this.items,
    this.formatValue,
    this.emptyLabel = 'No breakdown data available.',
  });

  @override
  State<PosDonutChart> createState() => _PosDonutChartState();
}

class _PosDonutChartState extends State<PosDonutChart> {
  int? _selectedIdx;

  String _fmt(double v) =>
      widget.formatValue?.call(v) ?? PosFormat.inr(v.round());

  @override
  Widget build(BuildContext context) {
    final nonZero = widget.items.where((e) => e.value.abs() > 0).take(8).toList();
    final total = nonZero.fold<double>(0, (s, e) => s + e.value.abs());
    final selected = (_selectedIdx != null &&
            _selectedIdx! >= 0 &&
            _selectedIdx! < nonZero.length)
        ? nonZero[_selectedIdx!]
        : null;

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            widget.title,
            style: TextStyle(
              fontSize: 13.5,
              fontWeight: FontWeight.w800,
              color: PosTheme.inkOf(context),
            ),
          ),
          if (widget.subtitle != null && widget.subtitle!.isNotEmpty)
            Text(
              widget.subtitle!,
              style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(context)),
            ),
          const SizedBox(height: 14),
          if (nonZero.isEmpty || total <= 0)
            SizedBox(
              height: 150,
              child: Center(
                child: Text(
                  widget.emptyLabel,
                  style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                ),
              ),
            )
          else
            LayoutBuilder(
              builder: (ctx, box) {
                final sideBySide = box.maxWidth >= 340;
                final ring = SizedBox(
                  width: 148,
                  height: 148,
                  child: TweenAnimationBuilder<double>(
                    tween: Tween<double>(begin: 0, end: 1),
                    duration: const Duration(milliseconds: 420),
                    curve: Curves.easeOutCubic,
                    builder: (c, t, _) {
                      return Stack(
                        alignment: Alignment.center,
                        children: [
                          CustomPaint(
                            size: const Size(148, 148),
                            painter: _DonutRingPainter(
                              items: nonZero,
                              total: total,
                              progress: t,
                              selectedIndex: _selectedIdx,
                              trackColor: PosTheme.mutedSurfaceOf(c),
                            ),
                          ),
                          Padding(
                            padding: const EdgeInsets.all(24),
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  selected != null ? selected.label : 'Total',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 10,
                                    fontWeight: FontWeight.w700,
                                    color: PosTheme.mutedInkOf(c),
                                  ),
                                ),
                                const SizedBox(height: 2),
                                FittedBox(
                                  fit: BoxFit.scaleDown,
                                  child: Text(
                                    _fmt(selected?.value ?? total),
                                    style: TextStyle(
                                      fontSize: 13.5,
                                      fontWeight: FontWeight.w900,
                                      color: PosTheme.inkOf(c),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      );
                    },
                  ),
                );

                final legend = Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    for (var i = 0; i < nonZero.length; i++) ...[
                      if (i > 0) const SizedBox(height: 6),
                      InkWell(
                        onTap: () => setState(
                          () => _selectedIdx = _selectedIdx == i ? null : i,
                        ),
                        borderRadius: BorderRadius.circular(8),
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 4,
                          ),
                          decoration: BoxDecoration(
                            color: _selectedIdx == i
                                ? PosTheme.mutedSurfaceOf(ctx)
                                : Colors.transparent,
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Row(
                            children: [
                              Container(
                                width: 10,
                                height: 10,
                                decoration: BoxDecoration(
                                  shape: BoxShape.circle,
                                  color: nonZero[i].color ??
                                      kReportChartPalette[
                                          i % kReportChartPalette.length],
                                ),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  nonZero[i].label,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    fontWeight: FontWeight.w600,
                                    color: PosTheme.inkOf(ctx),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 6),
                              Text(
                                '${((nonZero[i].value.abs() / total) * 100).round()}%',
                                style: TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w700,
                                  color: PosTheme.mutedInkOf(ctx),
                                ),
                              ),
                              const SizedBox(width: 8),
                              Text(
                                _fmt(nonZero[i].value),
                                style: TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w800,
                                  color: PosTheme.inkOf(ctx),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ],
                );

                if (sideBySide) {
                  return Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      ring,
                      const SizedBox(width: 16),
                      Expanded(child: legend),
                    ],
                  );
                }
                return Column(
                  children: [
                    ring,
                    const SizedBox(height: 14),
                    legend,
                  ],
                );
              },
            ),
        ],
      ),
    );
  }
}

class _DonutRingPainter extends CustomPainter {
  final List<PosChartItem> items;
  final double total;
  final double progress;
  final int? selectedIndex;
  final Color trackColor;

  _DonutRingPainter({
    required this.items,
    required this.total,
    required this.progress,
    required this.selectedIndex,
    required this.trackColor,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = math.min(size.width, size.height) / 2 - 14;
    const stroke = 20.0;

    final trackPaint = Paint()
      ..color = trackColor
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke;
    canvas.drawCircle(center, radius, trackPaint);

    var startAngle = -math.pi / 2;
    final rect = Rect.fromCircle(center: center, radius: radius);
    const gap = 0.03;

    for (var i = 0; i < items.length; i++) {
      final frac = (items[i].value.abs() / total);
      final sweep = math.max(0.01, (2 * math.pi * frac * progress) - (items.length > 1 ? gap : 0));
      final color = items[i].color ?? kReportChartPalette[i % kReportChartPalette.length];
      final isSel = selectedIndex == i;
      final paint = Paint()
        ..color = selectedIndex != null && !isSel
            ? color.withValues(alpha: 0.35)
            : color
        ..style = PaintingStyle.stroke
        ..strokeCap = StrokeCap.butt
        ..strokeWidth = isSel ? stroke + 4 : stroke;
      canvas.drawArc(rect, startAngle, sweep, false, paint);
      startAngle += 2 * math.pi * frac * progress;
    }
  }

  @override
  bool shouldRepaint(covariant _DonutRingPainter oldDelegate) =>
      oldDelegate.items != items ||
      oldDelegate.progress != progress ||
      oldDelegate.selectedIndex != selectedIndex;
}
