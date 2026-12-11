package com.etherpk.app

import android.content.ActivityNotFoundException
import android.content.ClipboardManager
import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.print.PrintManager
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import android.provider.DocumentsContract
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.etherpk.app.auth.BrowserSignIn
import com.etherpk.app.bridge.BridgeFailure
import com.etherpk.app.bridge.Failure
import com.etherpk.app.bridge.failed
import com.etherpk.app.files.OpenedDocument
import com.etherpk.app.files.SaveTarget
import com.etherpk.app.files.SavedDocument
import androidx.credentials.CreateCredentialResponse
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialException
import com.etherpk.app.web.Passkeys
import com.etherpk.app.web.WebHost
import com.etherpk.app.web.WebHostOwner
import com.etherpk.app.web.addressWithin
import com.etherpk.app.web.opensInCustomTab
import java.util.concurrent.CompletableFuture

/** The app's one screen: the WebView, and what the system asks an activity for. */
class MainActivity : ComponentActivity(), Screen, WebHostOwner {
    private lateinit var shell: Shell
    private lateinit var frame: FrameLayout
    private lateinit var documents: Asker<Intent, androidx.activity.result.ActivityResult>
    private lateinit var files: Asker<Intent, androidx.activity.result.ActivityResult>
    private lateinit var location: Asker<Array<String>, Map<String, Boolean>>
    override lateinit var signInBrowser: BrowserSignIn
        private set

    private var web: WebView? = null
    private var host: WebHost? = null
    private var fullScreen: View? = null
    private var fullScreenHidden: WebChromeClient.CustomViewCallback? = null
    private var dark = false
    /** The page's last address of the app's own, for when it is drawn again. */
    private var address = "/"
    private var knewAllFiles = false
    /** An intent that came while there was no page. */
    private var waiting: Intent? = null
    private val main = Handler(Looper.getMainLooper())
    private val rendererDeaths = ArrayDeque<Long>()

    /** On only while there is something to go back to, so that at the first page Android shows the app leaving. */
    private val back = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            if (fullScreen != null) fullScreenHidden?.onCustomViewHidden() else web?.goBack()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        shell = (application as EtherpkApp).shell
        documents = Asker(this, StartActivityForResult())
        files = Asker(this, StartActivityForResult())
        location = Asker(this, RequestMultiplePermissions())
        signInBrowser = BrowserSignIn(this)
        onBackPressedDispatcher.addCallback(this, back)

        frame = FrameLayout(this)
        setContentView(frame)
        ViewCompat.setOnApplyWindowInsetsListener(frame) { _, insets -> pad(insets) }
        setTheme(getPreferences(MODE_PRIVATE).getBoolean(DARK, resources.configuration.isNightModeActive))

        val tooOld = WebViewVersion.problem(this)
        if (tooOld != null) {
            frame.addView(NoticeView.oldWebView(this, tooOld, dark))
            return
        }
        shell.screen = this
        showPage(savedInstanceState?.getString(ADDRESS) ?: "/")
        // An activity made again, or opened from the list of recent apps, has its first intent still.
        // What was in it has been handed over.
        val old = savedInstanceState != null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        if (!old) receive(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        // With no page (it stopped, and its notice is showing), what came is kept for the next page.
        if (host != null) receive(intent) else waiting = intent
    }

    private fun showPage(start: String) {
        address = start
        val view = WebView(this)
        web = view
        view.setBackgroundColor(background())
        frame.addView(view, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        knewAllFiles = com.etherpk.app.folders.hasAllFilesAccess()
        host = WebHost(view, shell, this).also { it.load(start) }
        waiting?.let {
            waiting = null
            receive(it)
        }
    }

    /** Keeps the page clear of the system's bars, the camera's cutout and the keyboard, all in one step. */
    private fun pad(insets: WindowInsetsCompat): WindowInsetsCompat {
        val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
        if (fullScreen == null) frame.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, keyboard.bottom)) else frame.setPadding(0, 0, 0, 0)
        // The page is not told of them too, or it would make the same room again.
        return WindowInsetsCompat.CONSUMED
    }

    private fun background() = if (dark) DARK_BACKGROUND else Color.WHITE

    override fun setTheme(dark: Boolean) {
        this.dark = dark
        getPreferences(MODE_PRIVATE).edit { putBoolean(DARK, dark) }
        val style = if (dark) SystemBarStyle.dark(Color.TRANSPARENT) else SystemBarStyle.light(Color.TRANSPARENT, Color.BLACK)
        enableEdgeToEdge(style, style)
        frame.setBackgroundColor(background())
        web?.setBackgroundColor(background())
    }

    // What another app hands over

    private fun receive(intent: Intent) {
        when (val received = readIntent(intent, packageName)) {
            is Received.Link -> shell.launches.add(mapOf("kind" to "link", "url" to received.url))
            is Received.SignInReturn -> signedInElsewhere(received.address)
            is Received.Share -> receiveShare(received)
            is Received.Document -> shell.inBackground {
                val file = shell.opened.add(OpenedDocument(contentResolver, received.uri, received.type, received.writable))
                shell.launches.add(mapOf("kind" to "file", "file" to file))
            }
            Received.Nothing -> {}
        }
    }

    private fun signedInElsewhere(address: String) {
        if (!signInBrowser.returned(address)) tell(R.string.sign_in_not_waiting)
    }

    private fun receiveShare(share: Received.Share) = shell.inBackground {
        val kept = shell.shared.receive(share.streams.map { offered(contentResolver, it, share.type) })
        if (kept.missed > 0) main.post { tell(R.string.share_partly_received) }
        if (kept.files.isEmpty() && share.text.isEmpty() && share.title.isEmpty()) return@inBackground
        val infos = kept.files.map(shell.opened::add)
        shell.launches.add(mapOf("kind" to "share", "title" to share.title, "text" to share.text, "url" to "", "files" to infos))
    }

    private fun tell(message: Int) = Toast.makeText(this, message, Toast.LENGTH_LONG).show()

    // The shell's methods

    override fun pickFolder(initial: Uri?): CompletableFuture<Uri?> =
        documents.ask(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply { if (initial != null) putExtra(DocumentsContract.EXTRA_INITIAL_URI, initial) })
            .thenApply { if (it.resultCode == RESULT_OK) it.data?.data else null }

    override fun createDocument(name: String, type: String): CompletableFuture<SaveTarget> {
        val wanted = type.substringBefore(';').trim().ifEmpty { "application/octet-stream" }
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(wanted).putExtra(Intent.EXTRA_TITLE, name)
        // Off the main thread: the new document's name is a question to the app that made it.
        return documents.ask(intent).thenApplyAsync({ answer ->
            val uri = if (answer.resultCode == RESULT_OK) answer.data?.data else null
            SavedDocument(contentResolver, uri ?: throw BridgeFailure(Failure.ABORT, "The person cancelled."), name)
        }, shell.background)
    }

    override fun openExternal(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url.toUri()).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
            tell(R.string.no_app_for_link)
        } catch (_: SecurityException) {
            tell(R.string.no_app_for_link)
        }
    }

    override fun openOverApp(url: String) {
        // A Custom Tab is for web pages; a mail or phone address goes to its own app.
        if (!opensInCustomTab(url)) return openExternal(url)
        val tab = CustomTabsIntent.Builder().setShowTitle(true).build()
        // The page chose this address, so it goes out as openExternal's does: only to an activity
        // that takes addresses from the web, never one whose http filter was not meant for it.
        tab.intent.addCategory(Intent.CATEGORY_BROWSABLE)
        try {
            tab.launchUrl(this, url.toUri())
        } catch (_: ActivityNotFoundException) {
            openExternal(url)
        } catch (_: SecurityException) {
            openExternal(url)
        }
    }

    override fun print(): CompletableFuture<Unit> {
        val view = web ?: return failed(BridgeFailure(Failure.ABORT, "There is no page."))
        val title = view.title?.ifEmpty { null } ?: getString(R.string.app_name)
        val done = CompletableFuture<Unit>()
        val adapter = FinishingPrintAdapter(view.createPrintDocumentAdapter(title)) { done.complete(Unit) }
        getSystemService(PrintManager::class.java).print(title, adapter, null)
        return done
    }

    override fun clipboardItem(): android.content.ClipData.Item? =
        getSystemService(ClipboardManager::class.java).primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)

    override fun closeAnswered(allow: Boolean) {
        val asked = closing
        closing = null
        asked?.let(main::removeCallbacks)
        // Nothing was asked: the page has finished what it was doing and wants to close.
        if (asked == null && allow) moveTaskToBack(true) else pauseIfStopped()
    }

    override fun send(message: ByteArray) { host?.send(message) }

    override val activity: android.app.Activity get() = this

    override fun passkey(create: Boolean, request: String): CompletableFuture<String> {
        val answered = CompletableFuture<String>()
        val credentials = CredentialManager.create(this)
        val run = mainExecutor
        if (create) {
            credentials.createCredentialAsync(
                this, CreatePublicKeyCredentialRequest(request), null, run,
                object : CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException> {
                    override fun onResult(result: CreateCredentialResponse) {
                        val made = result as? CreatePublicKeyCredentialResponse
                        if (made == null) answered.completeExceptionally(BridgeFailure(Failure.NOT_SUPPORTED, "Credential Manager answered with no passkey."))
                        else answered.complete(made.registrationResponseJson)
                    }
                    override fun onError(e: CreateCredentialException) { answered.completeExceptionally(Passkeys.failure(e)) }
                },
            )
        } else {
            credentials.getCredentialAsync(
                // Only a passkey this phone has now: with none, Android would offer security keys and other
                // phones, which hold no protection passkey. The page hears NotFoundError instead.
                this,
                GetCredentialRequest.Builder()
                    .addCredentialOption(GetPublicKeyCredentialOption(request))
                    .setPreferImmediatelyAvailableCredentials(true)
                    .build(),
                null, run,
                object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
                    override fun onResult(result: GetCredentialResponse) {
                        val used = result.credential as? PublicKeyCredential
                        if (used == null) answered.completeExceptionally(BridgeFailure(Failure.NOT_SUPPORTED, "Credential Manager answered with no passkey."))
                        else answered.complete(used.authenticationResponseJson)
                    }
                    override fun onError(e: GetCredentialException) { answered.completeExceptionally(Passkeys.failure(e)) }
                },
            )
        }
        return answered
    }

    // The page's window

    override fun historyChanged() {
        web?.url?.let(::addressWithin)?.let { address = it }
        back.isEnabled = fullScreen != null || web?.canGoBack() == true
    }

    override fun chooseFiles(params: WebChromeClient.FileChooserParams, answer: ValueCallback<Array<Uri>>): Boolean {
        if (params.mode == WebChromeClient.FileChooserParams.MODE_SAVE) return false
        val many = params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
        val types = chooserTypes(params.acceptTypes.toList())
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, many)
        if (types.isNotEmpty()) intent.putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
        files.ask(intent).whenComplete { result, _ -> answer.onReceiveValue(result?.takeIf { it.resultCode == RESULT_OK }?.data?.let(::chosen)) }
        return true
    }

    private fun chosen(data: Intent): Array<Uri>? {
        val clip = data.clipData
        if (clip != null) return Array(clip.itemCount) { clip.getItemAt(it).uri }
        return data.data?.let { arrayOf(it) }
    }

    /** A page's `accept` as the types Android knows. Empty, for every type, when one of them has none. */
    private fun chooserTypes(accept: List<String>): List<String> {
        val types = accept.flatMap { it.split(',') }.map { it.trim().lowercase() }.filter { it.isNotEmpty() }
            .map { if (it.startsWith(".")) MimeTypeMap.getSingleton().getMimeTypeFromExtension(it.drop(1)) else it.takeIf { type -> '/' in type } }
        return if (types.any { it == null }) emptyList() else types.filterNotNull().distinct()
    }

    override fun showFullScreen(view: View, hidden: WebChromeClient.CustomViewCallback) {
        if (fullScreen != null) {
            hidden.onCustomViewHidden()
            return
        }
        fullScreen = view
        fullScreenHidden = hidden
        frame.addView(view, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        bars().hide(WindowInsetsCompat.Type.systemBars())
        bars().systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        ViewCompat.requestApplyInsets(frame)
        historyChanged()
    }

    override fun hideFullScreen() {
        val view = fullScreen ?: return
        fullScreen = null
        fullScreenHidden = null
        frame.removeView(view)
        bars().show(WindowInsetsCompat.Type.systemBars())
        ViewCompat.requestApplyInsets(frame)
        historyChanged()
    }

    private fun bars() = WindowCompat.getInsetsController(window, window.decorView)

    /**
     * The device's location for the page, which a map's Current location button asked for. Allowed
     * already, precise or approximate, it is given at once. Otherwise Android asks the person, who may
     * choose an approximate location. A refusal, or a second request while Android's dialog is open,
     * is a no.
     */
    override fun askLocation(answer: (Boolean) -> Unit) {
        if (LOCATION.any { ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED }) return answer(true)
        location.ask(LOCATION).whenComplete { granted, _ -> main.post { answer(granted?.values?.any { it } == true) } }
    }

    /** The page is drawn again where it was. One that keeps dying is not tried for ever. */
    override fun rendererGone(crashed: Boolean) {
        hideFullScreen()
        dropPage()
        val now = System.currentTimeMillis()
        rendererDeaths.addLast(now)
        while (rendererDeaths.first() < now - DEATHS_WITHIN_MS) rendererDeaths.removeFirst()
        if (rendererDeaths.size < MOST_DEATHS) {
            showPage(address)
            return
        }
        rendererDeaths.clear()
        frame.addView(NoticeView.pageStopped(this, dark) { frame.removeAllViews(); showPage("/") })
    }

    private fun dropPage() {
        frame.removeAllViews()
        host?.destroy()
        host = null
        web = null
        historyChanged()
    }

    // Coming and going

    private var closing: Runnable? = null
    private var stopped = false

    override fun onResume() {
        super.onResume()
        web?.onResume()
        signInBrowser.resumed()
        if (host != null) shell.resumed()
        val allFiles = com.etherpk.app.folders.hasAllFilesAccess()
        if (allFiles != knewAllFiles) {
            // The page learns what the shell can do when it starts.
            knewAllFiles = allFiles
            host?.putPortOnPages()
            web?.reload()
        }
    }

    override fun onPause() {
        signInBrowser.paused()
        super.onPause()
    }

    override fun onStart() {
        super.onStart()
        stopped = false
        closing?.let(main::removeCallbacks)
        closing = null
    }

    /** The app may be ended at any time from here. The page is asked to finish saving, and runs on until it has. */
    override fun onStop() {
        super.onStop()
        stopped = true
        if (host == null) return
        val limit = Runnable {
            closing = null
            pauseIfStopped()
        }
        closing = limit
        main.postDelayed(limit, CLOSE_LIMIT_MS)
        shell.emit("beforeClose", emptyMap())
    }

    private fun pauseIfStopped() { if (stopped) web?.onPause() }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(ADDRESS, address)
    }

    override fun onDestroy() {
        if (shell.screen === this) shell.screen = null
        documents.end()
        files.end()
        location.end()
        signInBrowser.close()
        closing?.let(main::removeCallbacks)
        if (host != null) dropPage()
        super.onDestroy()
    }

    private companion object {
        const val ADDRESS = "address"
        const val DARK = "dark"
        val DARK_BACKGROUND = Color.rgb(0x0f, 0x0f, 0x0f)
        /** The page answers within eight seconds. */
        const val CLOSE_LIMIT_MS = 8_500L
        const val DEATHS_WITHIN_MS = 60_000L
        const val MOST_DEATHS = 3
        /** Asked for together, so that Android 12 and later offer an approximate location. */
        val LOCATION = arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
    }
}
