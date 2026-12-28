import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../state/driver_state.dart';

/// Formats signed ledger amounts cleanly (`+₹55`, `-₹50`, `₹645`) and NEVER
/// emits double signs like `+-₹50` or `--₹50` for negative adjustments (F-57).
String formatSignedLedgerAmount(LedgerEntry entry) {
  final paise = entry.amountPaise;
  if (paise < 0) {
    return '-${DriverType.money(paise.abs())}';
  }
  switch (entry.entryType) {
    case 'cod_remitted':
      return paise == 0 ? DriverType.money(0) : '-${DriverType.money(paise)}';
    case 'cod_collected':
    case 'payout':
    case 'settlement_payout':
      return DriverType.money(paise);
    default:
      return paise > 0 ? '+${DriverType.money(paise)}' : DriverType.money(0);
  }
}

/// Tab 3: Earnings, 7-Day Performance Chart, COD Cash to Settle Card,
/// and Filterable `rider_earnings_ledger` History (`All | Delivery Fees | COD | Payouts`).
class EarningsCodScreen extends StatefulWidget {
  const EarningsCodScreen({super.key, required this.state});

  final DriverState state;

  @override
  State<EarningsCodScreen> createState() => _EarningsCodScreenState();
}

class _EarningsCodScreenState extends State<EarningsCodScreen> {
  final ScrollController _scrollCtrl = ScrollController();
  int _selectedBarIndex = -1;

  static const List<({String id, String label})> _ledgerFilters = [
    (id: 'all', label: 'All'),
    (id: 'delivery_fee', label: 'Delivery Fees'),
    (id: 'cod', label: 'COD'),
    (id: 'bonus', label: 'Tips / Bonus'),
    (id: 'payout', label: 'Payouts'),
  ];

  @override
  void initState() {
    super.initState();
    _scrollCtrl.addListener(_handleScroll);
  }

  void _handleScroll() {
    if (!_scrollCtrl.hasClients) return;
    final pos = _scrollCtrl.position;
    if (pos.maxScrollExtent > 0 &&
        pos.pixels >= pos.maxScrollExtent - 12 &&
        widget.state.hasMoreLedger &&
        !widget.state.loadingMoreLedger &&
        !widget.state.loadingLedger) {
      widget.state.loadMoreLedger();
    }
  }

  @override
  void dispose() {
    _scrollCtrl.removeListener(_handleScroll);
    _scrollCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final state = widget.state;
    final stats = state.statistics;
    final ledger = state.ledgerPage;
    // Trust ledger.summary.codCashInHandPaise whenever ledger has loaded —
    // including 0 after full remittance — never fall back to stale feed stats!
    final codCash = state.ledgerLoaded
        ? ledger.summary.codCashInHandPaise
        : stats.codCashInHandPaise;
    final totalEarned = state.ledgerLoaded &&
            (ledger.summary.totalEarnedPaise > 0 || stats.earningsPaise == 0)
        ? ledger.summary.totalEarnedPaise
        : stats.earningsPaise;

    final bars = stats.weeklyBars;
    final selectedIdx = bars.isEmpty
        ? -1
        : (_selectedBarIndex >= 0 && _selectedBarIndex < bars.length
            ? _selectedBarIndex
            : bars.length - 1);
    final selectedBar = selectedIdx >= 0 ? bars[selectedIdx] : null;

    return RefreshIndicator(
      color: DriverColors.brand,
      onRefresh: () async {
        await state.refreshFeed(silent: true);
        await state.loadLedger();
      },
      child: ListView(
        controller: _scrollCtrl,
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 28),
        children: [
          // 4 Tabular KPI Cards (2x2 Grid)
          Row(
            children: [
              Expanded(
                child: _KpiTile(
                  key: const Key('kpi_today_deliveries'),
                  label: "Today's Deliveries",
                  value: '${stats.deliveredTodayCount}',
                  sublabel: stats.failedCount > 0
                      ? '${stats.totalDeliveries} done · ${stats.failedCount} failed'
                      : '${stats.totalDeliveries} lifetime',
                  icon: Icons.check_circle_outline_rounded,
                  accent: DriverColors.mintBorder,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: _KpiTile(
                  key: const Key('kpi_total_earned'),
                  label: 'Total Earned',
                  value: DriverType.money(totalEarned),
                  sublabel: '${DriverType.distance(stats.totalDistanceKm)} logged',
                  icon: Icons.account_balance_wallet_outlined,
                  accent: DriverColors.brand,
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: _KpiTile(
                  key: const Key('kpi_cod_in_hand'),
                  label: 'COD Cash in Hand',
                  value: DriverType.money(codCash),
                  sublabel: '${stats.codOrdersCount} COD orders',
                  icon: Icons.payments_outlined,
                  accent: codCash > 0
                      ? DriverColors.amberBorder
                      : DriverColors.mintBorder,
                  highlightAmber: codCash > 0,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: _KpiTile(
                  key: const Key('kpi_on_time_rate'),
                  label: 'On-Time Rate',
                  value: '${stats.onTimeRatePct}%',
                  sublabel: stats.avgEtaMinutes > 0
                      ? 'Avg ${stats.avgEtaMinutes} min ETA'
                      : 'Ready for shift',
                  icon: Icons.speed_rounded,
                  accent: DriverColors.info,
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),

          // Highlighted COD Cash to Settle with Store Card
          Container(
            key: const Key('cod_settlement_card'),
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: codCash > 0 ? p.amberBg : p.mintBg,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(
                color: codCash > 0
                    ? DriverColors.amberBorder
                    : DriverColors.mintBorder,
                width: 1.2,
              ),
            ),
            child: Row(
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                    color: (codCash > 0
                            ? DriverColors.amberBorder
                            : DriverColors.mintBorder)
                        .withValues(alpha: 0.16),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Icon(
                    codCash > 0
                        ? Icons.currency_rupee_rounded
                        : Icons.verified_rounded,
                    color: codCash > 0 ? p.amberInk : p.mintInk,
                    size: 24,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'COD Cash to Settle with Store',
                        style: TextStyle(
                          fontFamily: DriverType.fontFamily,
                          fontSize: 13.5,
                          fontWeight: FontWeight.w800,
                          color: codCash > 0 ? p.amberInk : p.mintInk,
                        ),
                      ),
                      const SizedBox(height: 3),
                      Text(
                        codCash > 0
                            ? 'Hand over collected cash at ${state.driver?.storeName ?? 'store'} cashier desk at shift end.'
                            : 'All COD cash settled with store. Zero pending dues.',
                        style: TextStyle(
                          fontFamily: DriverType.fontFamily,
                          fontSize: 12,
                          color: codCash > 0 ? p.amberInk : p.mintInk,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                Text(
                  DriverType.money(codCash),
                  style: DriverType.tabular(
                    fontSize: 18,
                    fontWeight: FontWeight.w800,
                    color: codCash > 0 ? p.amberInk : p.mintInk,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),

          // Interactive 7-Day Earnings & Deliveries Bar Chart
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: p.surface,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: p.border),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        '7-Day Delivery Activity',
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                    ),
                    if (selectedBar != null)
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 4,
                        ),
                        decoration: BoxDecoration(
                          color: p.brandSoft,
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          '${selectedBar.day}: ${selectedBar.deliveries} · ${DriverType.money(selectedBar.earningsPaise)}',
                          style: DriverType.tabular(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w800,
                            color: DriverColors.brand,
                          ),
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 14),
                if (bars.isEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 20),
                    child: Center(
                      child: Text(
                        'Complete deliveries to view your 7-day chart',
                        style: Theme.of(context).textTheme.bodyMedium,
                      ),
                    ),
                  )
                else
                  Column(
                    children: [
                      SizedBox(
                        height: 124,
                        width: double.infinity,
                        child: CustomPaint(
                          key: const Key('weekly_bar_chart'),
                          painter: _WeeklyBarChartPainter(
                            bars: bars,
                            selectedIndex: selectedIdx,
                            trackColor: p.surfaceSoft,
                            gridColor: p.border,
                          ),
                        ),
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: List.generate(bars.length, (idx) {
                          final bar = bars[idx];
                          final selected = idx == selectedIdx;
                          return Expanded(
                            child: InkWell(
                              key: Key('weekly_bar_day_$idx'),
                              onTap: () =>
                                  setState(() => _selectedBarIndex = idx),
                              borderRadius: BorderRadius.circular(8),
                              child: Padding(
                                padding: const EdgeInsets.symmetric(vertical: 4),
                                child: Column(
                                  children: [
                                    Text(
                                      bar.day,
                                      style: TextStyle(
                                        fontFamily: DriverType.fontFamily,
                                        fontSize: 11.5,
                                        fontWeight: selected
                                            ? FontWeight.w800
                                            : FontWeight.w600,
                                        color: selected
                                            ? DriverColors.brand
                                            : p.muted,
                                      ),
                                    ),
                                    Text(
                                      '${bar.deliveries}',
                                      style: DriverType.tabular(
                                        fontSize: 10.5,
                                        fontWeight: FontWeight.w700,
                                        color: selected ? p.ink : p.subtle,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          );
                        }),
                      ),
                    ],
                  ),
              ],
            ),
          ),
          const SizedBox(height: 18),

          // Filterable Rider Earnings Ledger
          Row(
            children: [
              Text(
                'Earnings & COD Ledger',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const Spacer(),
              if (state.loadingLedger)
                const SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: DriverColors.brand,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 10),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: _ledgerFilters.map((f) {
                final selected = state.ledgerFilter == f.id;
                return Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: ChoiceChip(
                    key: Key('ledger_filter_${f.id}'),
                    selected: selected,
                    selectedColor: p.brandSoft,
                    backgroundColor: p.surface,
                    side: BorderSide(
                      color: selected ? DriverColors.brand : p.border,
                    ),
                    label: Text(
                      f.label,
                      style: TextStyle(
                        fontFamily: DriverType.fontFamily,
                        fontSize: 12.5,
                        fontWeight: FontWeight.w700,
                        color: selected ? DriverColors.brand : p.ink,
                      ),
                    ),
                    onSelected: (_) => state.loadLedger(type: f.id),
                  ),
                );
              }).toList(),
            ),
          ),
          const SizedBox(height: 12),

          if (ledger.items.isEmpty)
            Container(
              padding: const EdgeInsets.all(24),
              decoration: BoxDecoration(
                color: p.surface,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: p.border),
              ),
              child: Column(
                children: [
                  Icon(Icons.receipt_long_outlined, size: 34, color: p.subtle),
                  const SizedBox(height: 8),
                  Text(
                    'No ledger entries for this filter',
                    style: Theme.of(context).textTheme.titleSmall,
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Delivery fees, COD collections, and store payouts appear here automatically.',
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ),
            )
          else ...[
            ...ledger.items.map(
              (entry) => Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: _LedgerRowCard(entry: entry),
              ),
            ),
            if (state.hasMoreLedger) ...[
              const SizedBox(height: 4),
              OutlinedButton.icon(
                key: const Key('ledger_load_more_btn'),
                onPressed: state.loadingMoreLedger
                    ? null
                    : () => state.loadMoreLedger(),
                icon: state.loadingMoreLedger
                    ? const SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: DriverColors.brand,
                        ),
                      )
                    : const Icon(Icons.expand_more_rounded, size: 19),
                label: Text(
                  state.loadingMoreLedger
                      ? 'Loading more entries...'
                      : 'Load More (${ledger.items.length} of ${ledger.total})',
                ),
              ),
            ],
          ],
        ],
      ),
    );
  }
}

class _KpiTile extends StatelessWidget {
  const _KpiTile({
    super.key,
    required this.label,
    required this.value,
    required this.sublabel,
    required this.icon,
    required this.accent,
    this.highlightAmber = false,
  });

  final String label;
  final String value;
  final String sublabel;
  final IconData icon;
  final Color accent;
  final bool highlightAmber;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: highlightAmber ? p.amberBg : p.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(
          color: highlightAmber ? DriverColors.amberBorder : p.border,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(icon, size: 16, color: accent),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontFamily: DriverType.fontFamily,
                    fontSize: 11.5,
                    fontWeight: FontWeight.w700,
                    color: highlightAmber ? p.amberInk : p.muted,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            value,
            style: DriverType.tabular(
              fontSize: 21,
              fontWeight: FontWeight.w800,
              color: highlightAmber ? p.amberInk : p.ink,
            ),
          ),
          const SizedBox(height: 3),
          Text(
            sublabel,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: DriverType.tabular(
              fontSize: 11,
              fontWeight: FontWeight.w600,
              color: highlightAmber ? p.amberInk : p.subtle,
            ),
          ),
        ],
      ),
    );
  }
}

class _LedgerRowCard extends StatelessWidget {
  const _LedgerRowCard({required this.entry});

  final LedgerEntry entry;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final isNegative = entry.amountPaise < 0;
    final (IconData icon, Color bg, Color fg) = isNegative
        ? (
            Icons.remove_circle_outline_rounded,
            p.dangerBg,
            p.dangerInk,
          )
        : switch (entry.entryType) {
            'cod_collected' => (
                Icons.payments_rounded,
                p.amberBg,
                p.amberInk,
              ),
            'cod_remitted' => (
                Icons.task_alt_rounded,
                p.mintBg,
                p.mintInk,
              ),
            'payout' || 'settlement_payout' => (
                Icons.account_balance_rounded,
                p.infoBg,
                p.infoInk,
              ),
            'bonus' || 'incentive' => (
                Icons.stars_rounded,
                p.tealBg,
                p.tealInk,
              ),
            _ => (
                Icons.delivery_dining_rounded,
                p.mintBg,
                p.mintInk,
              ),
          };
    final amountText = formatSignedLedgerAmount(entry);

    return Container(
      key: Key('ledger_entry_${entry.id}'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: p.border),
      ),
      child: Row(
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(icon, size: 20, color: fg),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  entry.displayLabel,
                  style: Theme.of(context).textTheme.titleSmall,
                ),
                const SizedBox(height: 2),
                Text(
                  [
                    if (entry.reference.isNotEmpty) '#${entry.reference}',
                    if (entry.createdAt.isNotEmpty)
                      DriverType.shortDateTime(entry.createdAt),
                  ].join(' · '),
                  style: Theme.of(context).textTheme.bodySmall,
                ),
                if (entry.notes.isNotEmpty)
                  Text(
                    entry.notes,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
              ],
            ),
          ),
          const SizedBox(width: 10),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                amountText,
                style: DriverType.tabular(
                  fontSize: 15,
                  fontWeight: FontWeight.w800,
                  color: fg,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                entry.status.toUpperCase(),
                style: TextStyle(
                  fontFamily: DriverType.fontFamily,
                  fontSize: 10,
                  fontWeight: FontWeight.w700,
                  color: p.muted,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _WeeklyBarChartPainter extends CustomPainter {
  _WeeklyBarChartPainter({
    required this.bars,
    required this.selectedIndex,
    required this.trackColor,
    required this.gridColor,
  });

  final List<WeeklyBar> bars;
  final int selectedIndex;
  final Color trackColor;
  final Color gridColor;

  @override
  void paint(Canvas canvas, Size size) {
    if (bars.isEmpty) return;

    // Horizontal baseline & mid gridline
    final gridPaint = Paint()
      ..color = gridColor
      ..strokeWidth = 1;
    canvas.drawLine(
      Offset(0, size.height - 2),
      Offset(size.width, size.height - 2),
      gridPaint,
    );
    canvas.drawLine(
      Offset(0, size.height * 0.5),
      Offset(size.width, size.height * 0.5),
      gridPaint..color = gridColor.withValues(alpha: 0.6),
    );

    final maxMetric = bars.fold<int>(
      1,
      (prev, b) => math.max(prev, math.max(b.deliveries, 0)),
    );
    final slotWidth = size.width / bars.length;
    final barWidth = math.min(28.0, slotWidth * 0.52);

    for (var i = 0; i < bars.length; i++) {
      final bar = bars[i];
      final ratio = (bar.deliveries / maxMetric).clamp(0.0, 1.0);
      final left = (i * slotWidth) + (slotWidth - barWidth) / 2;
      final trackRect = RRect.fromRectAndRadius(
        Rect.fromLTWH(left, 6, barWidth, size.height - 10),
        const Radius.circular(8),
      );
      canvas.drawRRect(trackRect, Paint()..color = trackColor);

      final barHeight = math.max(bar.deliveries > 0 ? 12.0 : 4.0, (size.height - 14) * ratio);
      final top = (size.height - 4) - barHeight;
      final fillRect = RRect.fromRectAndRadius(
        Rect.fromLTWH(left, top, barWidth, barHeight),
        const Radius.circular(8),
      );
      canvas.drawRRect(
        fillRect,
        Paint()
          ..color = i == selectedIndex
              ? DriverColors.brand
              : DriverColors.brand.withValues(alpha: 0.45),
      );
    }
  }

  @override
  bool shouldRepaint(covariant _WeeklyBarChartPainter old) =>
      old.selectedIndex != selectedIndex || old.bars != bars;
}
