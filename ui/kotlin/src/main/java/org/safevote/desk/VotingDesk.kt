package org.safevote.desk

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout

class VotingDesk : Activity() {
    // A local secure context for WebCrypto. No server, bridge or network permission.
    private val index = "https://desk.safevote.invalid/index.html"
    private lateinit var web: WebView

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        web = WebView(this)
        web.settings.apply {
            javaScriptEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            blockNetworkLoads = true
            cacheMode = WebSettings.LOAD_NO_CACHE
            domStorageEnabled = false
        }
        web.webViewClient = object : WebViewClient() {
            private fun isIndex(request: WebResourceRequest): Boolean =
                request.isForMainFrame && request.method == "GET" && request.url.toString() == index

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                !isIndex(request)

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                if (!isIndex(request))
                    return WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), null)
                return WebResourceResponse("text/html", "UTF-8", assets.open("index.html"))
            }
        }
        val frame = FrameLayout(this)
        frame.setBackgroundColor(Color.WHITE)
        frame.addView(web, FrameLayout.LayoutParams(-1, -1))
        frame.setOnApplyWindowInsetsListener { v, insets ->
            @Suppress("DEPRECATION")
            v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop,
                insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            insets
        }
        setContentView(frame)
        web.loadUrl(index)
    }

    override fun onDestroy() {
        (web.parent as? FrameLayout)?.removeView(web)
        web.destroy()
        super.onDestroy()
    }
}
