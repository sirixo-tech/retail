import 'package:flutter/material.dart';
import '../../core/formatters.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../auth/auth_screen.dart';

/// Dedicated `Account privacy` screen featuring clear privacy summary cards
/// (Data Security, Saved Addresses & Orders, GST Invoice Retention Policy)
/// plus the live backend `Request Account Deletion` / `Cancel Deletion Request`
/// controls wired to `AppState.requestAccountDeletion()` & `cancelAccountDeletion()`.
class AccountPrivacyScreen extends StatefulWidget {
  const AccountPrivacyScreen({super.key});

  @override
  State<AccountPrivacyScreen> createState() => _AccountPrivacyScreenState();
}

class _AccountPrivacyScreenState extends State<AccountPrivacyScreen> {
  bool _deletionBusy = false;

  Future<void> _handleAccountDeletion() async {
    final state = AppStateScope.of(context);
    final current = state.deletionStatus;

    if (current != null && current.pending) {
      setState(() => _deletionBusy = true);
      try {
        await state.cancelAccountDeletion();
        UserToast.success('Account deletion request cancelled');
      } catch (e) {
        UserToast.error(e.toString());
      } finally {
        if (mounted) setState(() => _deletionBusy = false);
      }
      return;
    }

    if (current != null && current.blockers.isNotEmpty) {
      UserToast.warning(current.blockers.first);
      return;
    }

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Text(
          'Request Account Deletion?',
          style: TextStyle(fontWeight: FontWeight.w800),
        ),
        content: const Text(
          'Your SelfX Shop account, saved addresses, and preferences will be scheduled for permanent deletion. You can cancel anytime before completion.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Keep Account'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: TazaColors.dealRed),
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Request Deletion'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    setState(() => _deletionBusy = true);
    try {
      await state.requestAccountDeletion(
        reason: 'Shopper requested from mobile app',
      );
      UserToast.warning('Account deletion request submitted');
    } catch (e) {
      UserToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _deletionBusy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final deletion = state.deletionStatus;

    return Scaffold(
      key: const Key('account_privacy_screen'),
      backgroundColor: taza.canvas,
      appBar: AppBar(
        backgroundColor: taza.surface,
        elevation: 0,
        leading: IconButton(
          icon: Icon(Icons.arrow_back_rounded, color: taza.ink),
          onPressed: () => Navigator.of(context).pop(),
        ),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Divider(height: 1, color: taza.border),
        ),
        title: Text(
          'Account Privacy',
          style: TazaType.sectionTitle(size: 19, color: taza.ink),
        ),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 40),
        children: [
          _PrivacyInfoCard(
            icon: Icons.verified_user_outlined,
            title: 'Data Security',
            body:
                'Your session credentials are protected with encrypted storage and transmitted strictly over secured API connections.',
          ),
          const SizedBox(height: 12),
          _PrivacyInfoCard(
            icon: Icons.location_on_outlined,
            title: 'Saved Addresses & Orders',
            body:
                'Saved addresses and order preferences are stored to speed up checkout, proximity store matching, and live order tracking.',
          ),
          const SizedBox(height: 12),
          _PrivacyInfoCard(
            icon: Icons.receipt_long_outlined,
            title: 'GST Invoice Retention Policy',
            body:
                'Completed tax invoices and payment settlement records may be retained strictly as required by statutory GST & accounting regulations.',
          ),

          const SizedBox(height: 20),

          // Live Backend Account Deletion Section
          Container(
            key: const Key('profile_account_deletion_card'),
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: taza.surface,
              borderRadius: BorderRadius.circular(18),
              border: Border.all(
                color: deletion?.pending == true
                    ? taza.brand.withValues(alpha: 0.45)
                    : taza.border,
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Container(
                      width: 38,
                      height: 38,
                      decoration: BoxDecoration(
                        color: taza.isDark
                            ? const Color(0xFF331B19)
                            : TazaColors.dealRedSoft,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Icon(
                        Icons.delete_outline_rounded,
                        color: taza.dealRed,
                        size: 20,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        'Delete Your Account',
                        style: TazaType.sectionTitle(size: 16, color: taza.ink),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                if (!state.isSignedIn) ...[
                  Text(
                    'Sign in to manage account privacy preferences or submit an account deletion request.',
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 13,
                      height: 1.45,
                      color: taza.inkMuted,
                    ),
                  ),
                  const SizedBox(height: 14),
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton(
                      onPressed: () => Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) => const AuthScreen(allowBack: true),
                        ),
                      ),
                      child: const Text('Sign In'),
                    ),
                  ),
                ] else if (deletion != null && deletion.pending) ...[
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: taza.peachSoft,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                        color: taza.brand.withValues(alpha: 0.3),
                      ),
                    ),
                    child: Text(
                      'Deletion scheduled${deletion.scheduledFor != null ? ' for ${formatServerDate(deletion.scheduledFor)}' : ''}. You can cancel anytime before completion.',
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 13,
                        height: 1.4,
                        fontWeight: FontWeight.w600,
                        color: taza.ink,
                      ),
                    ),
                  ),
                  const SizedBox(height: 14),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      key: const Key('cancel_deletion_btn'),
                      onPressed: _deletionBusy ? null : _handleAccountDeletion,
                      icon: const Icon(Icons.undo_rounded, size: 18),
                      label: const Text('Cancel Deletion Request'),
                    ),
                  ),
                ] else ...[
                  if (deletion != null && deletion.blockers.isNotEmpty)
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(12),
                      margin: const EdgeInsets.only(bottom: 12),
                      decoration: BoxDecoration(
                        color: taza.isDark
                            ? const Color(0xFF331B19)
                            : TazaColors.dealRedSoft,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text(
                        'Blockers before deletion: ${deletion.blockers.join(' · ')}',
                        style: TextStyle(
                          color: taza.dealRed,
                          fontSize: 12.5,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    )
                  else
                    Text(
                      'Request permanent deletion of your shopper profile, saved addresses, and wishlists. Active orders must finish before deletion completes.',
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 13,
                        height: 1.45,
                        color: taza.inkMuted,
                      ),
                    ),
                  const SizedBox(height: 14),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      key: const Key('request_deletion_btn'),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: taza.dealRed,
                        side: BorderSide(
                          color: taza.dealRed.withValues(alpha: 0.5),
                        ),
                      ),
                      onPressed: _deletionBusy ? null : _handleAccountDeletion,
                      icon: const Icon(Icons.delete_outline_rounded, size: 18),
                      label: const Text('Request Account Deletion'),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _PrivacyInfoCard extends StatelessWidget {
  const _PrivacyInfoCard({
    required this.icon,
    required this.title,
    required this.body,
  });

  final IconData icon;
  final String title;
  final String body;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Container(
      padding: const EdgeInsets.all(15),
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: taza.border),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: taza.peachSoft,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(icon, size: 20, color: taza.brand),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: TazaType.sectionTitle(size: 14.5, color: taza.ink),
                ),
                const SizedBox(height: 4),
                Text(
                  body,
                  style: TextStyle(
                    fontFamily: AppTheme.fontFamily,
                    fontSize: 12.5,
                    height: 1.45,
                    color: taza.inkMuted,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
