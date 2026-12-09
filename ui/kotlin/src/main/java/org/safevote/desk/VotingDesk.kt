package org.safevote.desk

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import android.widget.FrameLayout
import org.json.JSONArray
import org.json.JSONObject
import org.safevote.SafeVote
import java.util.concurrent.Executors

class VotingDesk : Activity() {
    private val origin = "desk.safevote.invalid"
    private val executor = Executors.newSingleThreadExecutor()
    private val nativeReady = runCatching { System.loadLibrary("safevote_jni") }.isSuccess
    private lateinit var web: WebView
    private var selected: ValueCallback<Array<Uri>>? = null
    private var evidenceToSave: ByteArray? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.allowFileAccess = false
        web.settings.domStorageEnabled = false
        web.addJavascriptInterface(Bridge(), "SafeVoteAndroid")
        val assetsAllowed = setOf("index.html", "desk.css", "desk.js", "example.js", "verifier.js",
            "practice.js", "fonts/source-sans-3.woff2", "fonts/stix-two-text.woff2")
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                request.url.scheme != "https" || request.url.host != origin || request.url.path != "/index.html"

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                val path = request.url.path.orEmpty().removePrefix("/")
                if (request.url.scheme != "https" || request.url.host != origin || path !in assetsAllowed)
                    return WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), null)
                val mime = when (path.substringAfterLast('.')) {
                    "js" -> "text/javascript"
                    "css" -> "text/css"
                    "woff2" -> "font/woff2"
                    else -> "text/html"
                }
                return WebResourceResponse(mime, if (mime == "font/woff2") null else "UTF-8", assets.open(path))
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>,
                                           params: FileChooserParams): Boolean {
                selected?.onReceiveValue(null)
                selected = callback
                startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "application/json"
                }, 1)
                return true
            }
        }
        val frame = FrameLayout(this)
        frame.setBackgroundColor(Color.rgb(255, 255, 255))
        frame.addView(web, FrameLayout.LayoutParams(-1, -1))
        frame.setOnApplyWindowInsetsListener { v, insets ->
            @Suppress("DEPRECATION")
            v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop,
                insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            insets
        }
        setContentView(frame)
        web.loadUrl("https://$origin/index.html")
    }

    private inner class Bridge {
        @JavascriptInterface fun available(): Boolean = nativeReady
        @JavascriptInterface fun submit(id: Int, request: String) {
            executor.execute {
                val bytes = request.toByteArray(Charsets.UTF_8)
                val answer = runCatching {
                    require(nativeReady && bytes.size <= 1_048_576)
                    String(SafeVote.evaluate(bytes), Charsets.UTF_8)
                }.getOrDefault("""{"version":1,"ok":false,"error":"native-verifier-unavailable"}""")
                runOnUiThread { if (!isDestroyed) web.evaluateJavascript(
                    "window.safeVoteReply($id,${JSONObject.quote(answer)})", null) }
            }
        }
        @JavascriptInterface fun saveEvidence(text: String) {
            val bytes = text.toByteArray(Charsets.UTF_8)
            if (bytes.size > 1_048_576) return
            val request = runCatching { JSONArray(text) }.getOrNull() ?: return
            if (request.length() != 4 || request.optString(0) != "safevote-1") return
            val filename = when (request.optString(1)) {
                "remote-receipt" -> "safevote-receipt.json"
                "remote-prefix" -> "safevote-closing-history.json"
                else -> return
            }
            runOnUiThread {
                evidenceToSave = bytes
                startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "application/json"
                    putExtra(Intent.EXTRA_TITLE, filename)
                }, 2)
            }
        }
    }

    @Deprecated("Retained for the platform Activity document picker")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data?.takeIf { resultCode == RESULT_OK }
        if (requestCode == 1) {
            selected?.onReceiveValue(uri?.let { arrayOf(it) })
            selected = null
        } else if (requestCode == 2) {
            val evidence = evidenceToSave
            evidenceToSave = null
            if (uri != null && evidence != null) executor.execute {
                val saved = runCatching {
                    requireNotNull(contentResolver.openOutputStream(uri)).use { it.write(evidence) }
                }.isSuccess
                runOnUiThread { Toast.makeText(this, if (saved) "File saved" else "Could not save file",
                    Toast.LENGTH_SHORT).show() }
            }
        }
    }

    override fun onDestroy() {
        selected?.onReceiveValue(null)
        web.removeJavascriptInterface("SafeVoteAndroid")
        web.destroy()
        executor.shutdown()
        super.onDestroy()
    }
}
