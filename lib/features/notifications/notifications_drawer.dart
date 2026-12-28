import 'package:flutter/material.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';

/// Opens the Right-Side Notification Slide-Over Panel backed by
/// `GET /api/v1/notifications`, `DELETE /api/v1/notifications/{id}`,
/// and `POST /api/v1/notifications/clear`.
Future<void> showPosNotificationsDrawer({
  required BuildContext context,
  required PosApiClient api,
  required ValueChanged<int> onCountChanged,
}) {
  return showGeneralDialog<void>(
    context: context,
    barrierDismissible: true,
    barrierLabel: 'Close Notifications',
    barrierColor: Colors.black.withValues(alpha: 0.36),
    transitionDuration: const Duration(milliseconds: 220),
    pageBuilder: (ctx, _, _) => Align(
      alignment: Alignment.centerRight,
      child: PosNotificationsDrawer(
        api: api,
        onCountChanged: onCountChanged,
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

class PosNotificationsDrawer extends StatefulWidget {
  final PosApiClient api;
  final ValueChanged<int> onCountChanged;

  const PosNotificationsDrawer({
    super.key,
    required this.api,
    required this.onCountChanged,
  });

  @override
  State<PosNotificationsDrawer> createState() => _PosNotificationsDrawerState();
}

class _PosNotificationsDrawerState extends State<PosNotificationsDrawer> {
  List<PosNotificationItem> _items = [];
  bool _loading = true;
  bool _clearing = false;
  String _channelFilter = 'all';
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final list = await widget.api.fetchNotifications(limit: 80);
      if (mounted) {
        setState(() {
          _items = list;
          _loading = false;
        });
        widget.onCountChanged(list.length);
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = e.toString();
        });
      }
    }
  }

  Future<void> _deleteOne(PosNotificationItem item) async {
    final prev = List<PosNotificationItem>.from(_items);
    setState(() => _items.removeWhere((x) => x.id == item.id));
    widget.onCountChanged(_items.length);
    try {
      await widget.api.deleteNotification(item.id);
    } catch (e) {
      if (mounted) {
        setState(() {
          _items = prev;
          _error = e.toString();
        });
        widget.onCountChanged(_items.length);
      }
    }
  }

  Future<void> _clearAll() async {
    if (_clearing || _items.isEmpty) return;
    setState(() => _clearing = true);
    try {
      await widget.api.clearAllNotifications();
      if (mounted) {
        setState(() {
          _items = [];
          _clearing = false;
        });
        widget.onCountChanged(0);
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _clearing = false;
          _error = e.toString();
        });
      }
    }
  }

  List<PosNotificationItem> get _filtered => _channelFilter == 'all'
      ? _items
      : _items
          .where((n) => n.channel.toLowerCase() == _channelFilter)
          .toList();

  @override
  Widget build(BuildContext context) {
    final screenW = MediaQuery.of(context).size.width;
    final panelWidth = screenW >= 500 ? 430.0 : screenW * 0.94;
    final visible = _filtered;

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
                          Icons.notifications_rounded,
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
                              'ALERTS & LOGS',
                              style: TextStyle(
                                color: Colors.white.withValues(alpha: 0.84),
                                fontSize: 10,
                                fontWeight: FontWeight.w800,
                                letterSpacing: 0.8,
                              ),
                            ),
                            Text(
                              'Notifications (${_items.length})',
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 16,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ],
                        ),
                      ),
                      IconButton(
                        tooltip: 'Refresh',
                        onPressed: _loading ? null : _load,
                        icon: const Icon(Icons.refresh_rounded, color: Colors.white, size: 19),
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

              // Channel Filter Strip + Clear All
              Container(
                padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
                decoration: BoxDecoration(
                  color: PosTheme.surfaceOf(context),
                  border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        child: Row(
                          children: [
                            for (final ch in const [
                              ('all', 'All'),
                              ('system', 'System'),
                              ('whatsapp', 'WhatsApp'),
                              ('sms', 'SMS'),
                              ('email', 'Email'),
                            ])
                              Padding(
                                padding: const EdgeInsets.only(right: 6),
                                child: ChoiceChip(
                                  label: Text(ch.$2, style: const TextStyle(fontSize: 11.5)),
                                  selected: _channelFilter == ch.$1,
                                  onSelected: (_) => setState(() => _channelFilter = ch.$1),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                    if (_items.isNotEmpty)
                      TextButton(
                        onPressed: _clearing ? null : _clearAll,
                        child: Text(
                          _clearing ? 'Clearing...' : 'Clear All',
                          style: const TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w700,
                            color: PosTheme.rose,
                          ),
                        ),
                      ),
                  ],
                ),
              ),

              if (_error != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(14, 10, 14, 0),
                  child: Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: PosTheme.roseBgOf(context),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: PosTheme.roseBorderOf(context)),
                    ),
                    child: Text(_error!, style: const TextStyle(fontSize: 12, color: PosTheme.rose)),
                  ),
                ),

              // Notification List
              Expanded(
                child: _loading
                    ? const Center(child: CircularProgressIndicator())
                    : visible.isEmpty
                        ? Center(
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(
                                  Icons.notifications_none_rounded,
                                  size: 44,
                                  color: PosTheme.mutedInkOf(context).withValues(alpha: 0.45),
                                ),
                                const SizedBox(height: 10),
                                Text(
                                  'All caught up!',
                                  style: TextStyle(
                                    fontSize: 14,
                                    fontWeight: FontWeight.w700,
                                    color: PosTheme.inkOf(context),
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  'No notifications in this filter.',
                                  style: TextStyle(
                                    fontSize: 12,
                                    color: PosTheme.mutedInkOf(context),
                                  ),
                                ),
                              ],
                            ),
                          )
                        : ListView.separated(
                            padding: const EdgeInsets.all(14),
                            itemCount: visible.length,
                            separatorBuilder: (_, _) => const SizedBox(height: 8),
                            itemBuilder: (ctx, i) {
                              final n = visible[i];
                              final failed = n.status.toLowerCase() == 'failed';
                              return Container(
                                padding: const EdgeInsets.all(12),
                                decoration: BoxDecoration(
                                  color: PosTheme.surfaceOf(context),
                                  borderRadius: BorderRadius.circular(13),
                                  border: Border.all(
                                    color: failed
                                        ? PosTheme.roseBorderOf(context)
                                        : PosTheme.borderOf(context),
                                  ),
                                ),
                                child: Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Container(
                                      width: 34,
                                      height: 34,
                                      decoration: BoxDecoration(
                                        color: failed
                                            ? PosTheme.roseBgOf(context)
                                            : PosTheme.accentFaintOf(context),
                                        borderRadius: BorderRadius.circular(10),
                                      ),
                                      child: Icon(
                                        _iconForChannel(n.channel),
                                        size: 17,
                                        color: failed
                                            ? PosTheme.rose
                                            : PosTheme.accentViolet,
                                      ),
                                    ),
                                    const SizedBox(width: 10),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Row(
                                            children: [
                                              Expanded(
                                                child: Text(
                                                  n.template.replaceAll('_', ' ').toUpperCase(),
                                                  maxLines: 1,
                                                  overflow: TextOverflow.ellipsis,
                                                  style: TextStyle(
                                                    fontSize: 11.5,
                                                    fontWeight: FontWeight.w800,
                                                    color: PosTheme.inkOf(context),
                                                  ),
                                                ),
                                              ),
                                              Text(
                                                PosFormat.timeShort(n.createdAt),
                                                style: TextStyle(
                                                  fontSize: 10,
                                                  color: PosTheme.mutedInkOf(context),
                                                ),
                                              ),
                                            ],
                                          ),
                                          if (n.detail.isNotEmpty) ...[
                                            const SizedBox(height: 3),
                                            Text(
                                              n.detail,
                                              style: TextStyle(
                                                fontSize: 12,
                                                color: PosTheme.mutedInkOf(context),
                                                height: 1.3,
                                              ),
                                            ),
                                          ],
                                          const SizedBox(height: 5),
                                          Row(
                                            children: [
                                              _tag(n.channel.toUpperCase(), PosTheme.accentViolet),
                                              const SizedBox(width: 6),
                                              _tag(
                                                n.status.toUpperCase(),
                                                failed ? PosTheme.rose : PosTheme.emerald,
                                              ),
                                            ],
                                          ),
                                        ],
                                      ),
                                    ),
                                    IconButton(
                                      tooltip: 'Dismiss',
                                      visualDensity: VisualDensity.compact,
                                      onPressed: () => _deleteOne(n),
                                      icon: Icon(
                                        Icons.delete_outline_rounded,
                                        size: 16,
                                        color: PosTheme.mutedInkOf(context),
                                      ),
                                    ),
                                  ],
                                ),
                              );
                            },
                          ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  IconData _iconForChannel(String channel) => switch (channel.toLowerCase()) {
        'sms' => Icons.sms_outlined,
        'whatsapp' => Icons.chat_bubble_outline_rounded,
        'email' => Icons.email_outlined,
        _ => Icons.notifications_active_outlined,
      };

  Widget _tag(String label, Color color) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        label,
        style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w800, color: color),
      ),
    );
  }
}
