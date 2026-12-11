package com.etherpk.app.update

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.provider.Settings
import androidx.core.content.IntentCompat
import androidx.core.net.toUri
import com.etherpk.app.BuildConfig
import com.etherpk.app.EtherpkApp
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.security.DigestOutputStream
import java.security.MessageDigest

/**
 * The build downloaded from the release page reads the signed feed, and installs what it names
 * through Android's own installer (ADR 0233). Android installs it only when it is signed with the
 * same key as the app on the phone, and only when it is newer.
 */
fun appUpdates(parts: UpdateParts): AppUpdates = Updates(
    BuildConfig.UPDATE_FEED,
    parts.keys,
    BuildConfig.VERSION_NAME,
    File(parts.context.filesDir, "update-sequence"),
    parts.http,
    parts.changed,
    parts.log,
    download = ReleaseDownload(File(parts.context.cacheDir, "updates"), UrlConnectionFetch())::get,
    installer = PackageApkInstaller(parts.context.applicationContext),
)

/** Android's PackageInstaller. Android asks the person to confirm, except where it lets an app update itself silently. */
class PackageApkInstaller(private val context: Context) : ApkInstaller {
    override fun allowed(): Boolean = context.packageManager.canRequestPackageInstalls()

    override fun askToAllow() {
        context.startActivity(
            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, "package:${context.packageName}".toUri())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }

    override fun install(file: File, release: Release) {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setSize(release.size)
            // From Android 12, an app that installed itself last time updates without asking again.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
            try {
                // The bytes are checked as they go in, so nothing that changed the file after it was
                // fetched and checked can reach the installer.
                val digest = MessageDigest.getInstance("SHA-512")
                session.openWrite("etherpk.apk", 0, release.size).use { out ->
                    FileInputStream(file).use { it.copyTo(DigestOutputStream(out, digest)) }
                    session.fsync(out)
                }
                val written = digest.digest().joinToString("") { "%02x".format(it) }
                if (written != release.sha512) throw IOException("The file changed after it was checked.")
                val ended = Intent(context, UpdateInstallReceiver::class.java).setPackage(context.packageName)
                // Mutable, because the installer adds how it ended. The intent names this app's own receiver.
                val sender = PendingIntent.getBroadcast(context, id, ended, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
                session.commit(sender.intentSender)
            } catch (error: Exception) {
                session.abandon()
                throw error
            }
        }
    }
}

/** Hears how an install the app asked for went: a question for the person, or its end. Not exported. */
class UpdateInstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val updates = (context.applicationContext as EtherpkApp).shell.updates
        when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            // Android's own screen asks the person whether to install the update.
            PackageInstaller.STATUS_PENDING_USER_ACTION ->
                IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)
                    ?.let { context.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                    ?: updates.installEnded(InstallOutcome.Failed("The installer asked nothing."))
            // The app is replaced, which normally ends this process before it hears.
            PackageInstaller.STATUS_SUCCESS -> Unit
            PackageInstaller.STATUS_FAILURE_ABORTED -> updates.installEnded(InstallOutcome.Cancelled)
            else -> updates.installEnded(InstallOutcome.Failed("$status ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}"))
        }
    }
}
