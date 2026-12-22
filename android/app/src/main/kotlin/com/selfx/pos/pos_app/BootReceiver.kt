package com.selfx.pos.pos_app

import android.app.admin.DevicePolicyManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.UserManager
import android.provider.Settings
import android.util.Log

/**
 * Launches SelfX Retail POS automatically on Android boot when the operator
 * enabled "Auto-Start on Boot" (stored under [PREF_KEY_AUTO_START]).
 *
 * Hardened (F-37):
 * - Accepts ONLY the protected system [Intent.ACTION_BOOT_COMPLETED] broadcast
 *   (removed non-standard QUICKBOOT_POWERON & Direct Boot LOCKED_BOOT_COMPLETED).
 * - Guards credential-encrypted SharedPreferences behind [UserManager.isUserUnlocked].
 * - Guards Android 10+ Background Activity Launch (BAL) restrictions so unsupported
 *   consumer devices do not throw or silently fail without diagnostics.
 */
class BootReceiver : BroadcastReceiver() {
    companion object {
        private const val TAG = "SelfXBootReceiver"
        const val PREFS_NAME = "selfx_pos_native_prefs"
        const val PREF_KEY_AUTO_START = "selfx_auto_start_on_boot"
    }

    override fun onReceive(context: Context?, intent: Intent?) {
        if (context == null || intent == null) return
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return

        // Guard against Direct Boot before credential-encrypted storage is unlocked.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            val userManager = context.getSystemService(Context.USER_SERVICE) as? UserManager
            if (userManager != null && !userManager.isUserUnlocked) {
                Log.w(TAG, "Skipping POS boot auto-start: user credential storage is still locked.")
                return
            }
        }

        val enabled = try {
            val nativePrefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val flutterPrefs = context.getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE)
            nativePrefs.getBoolean(PREF_KEY_AUTO_START, false) ||
                flutterPrefs.getBoolean("flutter.$PREF_KEY_AUTO_START", false)
        } catch (e: IllegalStateException) {
            Log.w(TAG, "Unable to read auto-start preference on boot: ${e.message}")
            return
        }
        if (!enabled) return

        // Android 10+ (API 29+) restricts background activity launches from BroadcastReceivers
        // unless the app holds SYSTEM_ALERT_WINDOW or is provisioned as a kiosk Device Owner.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val canDrawOverlays = Settings.canDrawOverlays(context)
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
            val isDeviceOwner = try {
                dpm?.isDeviceOwnerApp(context.packageName) == true
            } catch (_: Exception) {
                false
            }
            if (!canDrawOverlays && !isDeviceOwner) {
                Log.w(
                    TAG,
                    "Auto-start deferred: Android 10+ BAL requires 'Display over other apps' " +
                        "or Device Owner provisioning for automatic kiosk launch on boot.",
                )
                return
            }
        }

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        try {
            context.startActivity(launchIntent)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to launch SelfX POS from boot receiver: ${e.message}")
        }
    }
}
