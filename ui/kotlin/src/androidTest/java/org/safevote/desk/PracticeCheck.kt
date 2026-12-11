package org.safevote.desk

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

// Test APK only. Use the installed practice activity, never a second copy of
// the page. The probe observes Worker construction and termination, not data.
class PracticeCheck : Instrumentation() {
    private lateinit var web: WebView
    private var original: Activity? = null
    private val stopped = CountDownLatch(1)
    private val resumed = CountDownLatch(1)
    private var stage = "launch"

    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        start()
    }

    override fun callActivityOnStop(activity: Activity) {
        super.callActivityOnStop(activity)
        if (activity === original) stopped.countDown()
    }

    override fun callActivityOnResume(activity: Activity) {
        super.callActivityOnResume(activity)
        if (activity === original && stopped.count == 0L) resumed.countDown()
    }

    private fun <T> ui(action: () -> T): T {
        val task = FutureTask { action() }
        check(Handler(Looper.getMainLooper()).post(task))
        return task.get(15, TimeUnit.SECONDS)
    }

    private fun findViews(view: View): List<WebView> = when (view) {
        is WebView -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { findViews(view.getChildAt(it)) }
        else -> emptyList()
    }

    private fun evaluate(source: String): String {
        val reply = CompletableFuture<String>()
        ui { web.evaluateJavascript(source) { reply.complete(it) } }
        return reply.get(15, TimeUnit.SECONDS)
    }

    private fun waitFor(phase: String, condition: String = "true") {
        val end = SystemClock.elapsedRealtime() + 120_000
        while (SystemClock.elapsedRealtime() < end) {
            if (ui { web.hasWindowFocus() && web.isShown &&
                     web.url == "https://desk.safevote.invalid/index.html" }) {
                val status = evaluate("""
                    (() => {
                        const phase = document.querySelector('[data-status]')?.dataset.status;
                        if (phase === 'error') return 'error';
                        return !document.hidden && phase === '$phase' && ($condition);
                    })()
                """)
                if (status == "true") return
                check(status == "false")
            }
            Thread.sleep(50)
        }
        error("Timeout")
    }

    private fun click(control: String) {
        check(evaluate("""(document.querySelector('[data-testid="$control"]').click(), true)""") == "true")
    }

    private fun blank() {
        click("start")
        waitFor("choosing", """
            document.querySelector('input') && !document.querySelector('input:checked') &&
            document.querySelector('[data-testid="prepare"]').disabled && window.deskWorkers.size === 0
        """)
    }

    private fun exercise() {
        val activity = startActivitySync(Intent(Intent.ACTION_MAIN)
            .setClassName(targetContext.packageName, "org.safevote.desk.VotingDesk")
            .addCategory(Intent.CATEGORY_LAUNCHER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        web = ui {
            original = activity
            findViews(activity.window.decorView).single()
        }
        waitFor("opening")
        check(evaluate("""
            window.deskWorkers = new Set();
            window.Worker = class extends Worker {
                constructor(...args) { super(...args); window.deskWorkers.add(this); }
                terminate() { super.terminate(); window.deskWorkers.delete(this); }
            };
            true
        """) == "true")
        stage = "cancel"
        blank()
        click("toggle/city/no")
        click("prepare")
        // Check and cancel in the same JS task, before any queued worker reply.
        waitFor("preparing", """
            window.deskWorkers.size === 1 && (document.querySelector('[data-testid="cancel"]').click(), true)
        """)
        val empty = """window.deskWorkers.size === 0 && !document.querySelector('input,[data-testid^="answer/"]')"""
        waitFor("opening", empty)
        stage = "review"
        blank()
        click("toggle/city/yes")
        click("prepare")
        waitFor("review", """
            document.querySelector('[data-testid="answer/city"] strong')?.textContent === 'yes' &&
            window.deskWorkers.size === 1
        """)
        // Observe the hidden event after both application listeners. A reload
        // cannot satisfy the check because the in-page sentinel would be lost.
        check(evaluate("""
            document.addEventListener('visibilitychange', () => {
                window.deskClearedOnHide = document.hidden &&
                    !!document.querySelector('[data-status="opening"]') && ($empty);
            }, { once: true });
            true
        """) == "true")
        stage = "background"
        check(stopped.count == 1L && ui { activity.moveTaskToBack(true) })
        check(stopped.await(15, TimeUnit.SECONDS))
        stage = "return"
        sendStatus(1, Bundle().apply { putString("step", "Return to SafeVote Desk via Recents now.") })
        check(resumed.await(90, TimeUnit.SECONDS))
        stage = "reset"
        check(ui { findViews(activity.window.decorView).single() === web })
        waitFor("opening", "window.deskClearedOnHide === true && ($empty)")
        blank()
        stage = "edit"
        click("toggle/city/yes")
        click("prepare")
        waitFor("review", """document.querySelector('[data-testid="answer/city"]')?.textContent === 'yes'""")
        click("edit")
        waitFor("choosing", """document.querySelector('[data-testid="toggle/city/yes"]')?.checked""")
        click("skip/city")
        waitFor("choosing", """
            document.querySelector('[data-testid="skip/city"]')?.checked &&
            !document.querySelector('[data-testid="toggle/city/yes"]').checked
        """)
        click("prepare")
        waitFor("review", """document.querySelector('[data-testid="answer/city"]')?.textContent === 'Skipped'""")
        stage = "finish"
        click("confirm")
        waitFor("done", """document.querySelector('h1')?.textContent === 'Practice complete' && ($empty)""")
        blank()
    }

    override fun onStart() {
        val passed = runCatching { exercise() }.isSuccess
        finish(if (passed) Activity.RESULT_OK else Activity.RESULT_CANCELED, Bundle().apply {
            putString("practice", if (passed) "passed" else "failed at $stage")
        })
    }
}
