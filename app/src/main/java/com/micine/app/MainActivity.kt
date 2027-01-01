package com.micine.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

data class Channel(val name: String, val url: String, val epg: String)

object Playlist {
    @Volatile
    var items: List<Channel> = emptyList()
}

object Net {
    const val UA = "VLC/3.0.20 LibVLC/3.0.20"

    fun get(start: String): String {
        var url = start
        var redirects = 0
        while (true) {
            val c = URL(url).openConnection() as HttpURLConnection
            c.connectTimeout = 20000
            c.readTimeout = 90000
            c.instanceFollowRedirects = false
            c.setRequestProperty("User-Agent", UA)
            c.setRequestProperty("Accept", "*/*")
            val code = c.responseCode
            if (code in 300..399 && redirects < 8) {
                val loc = c.getHeaderField("Location")
                c.disconnect()
                if (loc == null) throw Exception("Redirección sin destino")
                url = URL(URL(url), loc).toString()
                redirects++
                continue
            }
            if (code >= 400) {
                c.disconnect()
                throw Exception("El servidor respondió HTTP $code")
            }
            return c.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        }
    }
}

class MainActivity : Activity() {
    private lateinit var web: WebView
    private val main = Handler(Looper.getMainLooper())
    private val pool = Executors.newFixedThreadPool(4)
    private val results = ConcurrentHashMap<String, String>()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        web.setBackgroundColor(0xFF0B0C10.toInt())
        setContentView(web)

        val s = web.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.databaseEnabled = true
        s.mediaPlaybackRequiresUserGesture = false
        s.loadsImagesAutomatically = true
        s.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_ALWAYS_ALLOW

        web.webViewClient = WebViewClient()
        web.webChromeClient = WebChromeClient()
        web.addJavascriptInterface(Bridge(), "Android")
        web.isFocusable = true
        web.isFocusableInTouchMode = true
        web.loadUrl("file:///android_asset/web/index.html")
        web.requestFocus()
    }

    override fun onResume() {
        super.onResume()
        if (::web.isInitialized) {
            web.evaluateJavascript("window.onAppResume && window.onAppResume()", null)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        web.evaluateJavascript("window.appBack ? window.appBack() : false") { r ->
            if (r != "true") finish()
        }
    }

    override fun onDestroy() {
        pool.shutdownNow()
        web.destroy()
        super.onDestroy()
    }

    inner class Bridge {
        @JavascriptInterface
        fun fetch(url: String, id: String) {
            pool.execute {
                var ok: Boolean
                var body: String
                try {
                    body = Net.get(url)
                    ok = true
                } catch (e: Throwable) {
                    body = e.message ?: e.toString()
                    ok = false
                }
                results[id] = body
                main.post {
                    web.evaluateJavascript("window.__nativeDone('$id', $ok)", null)
                }
            }
        }

        @JavascriptInterface
        fun take(id: String): String = results.remove(id) ?: ""

        @JavascriptInterface
        fun play(url: String, title: String) {
            main.post {
                val i = Intent(this@MainActivity, PlayerActivity::class.java)
                i.putExtra("url", url)
                i.putExtra("title", title)
                startActivity(i)
            }
        }

        @JavascriptInterface
        fun setPlaylist(json: String) {
            val a = JSONArray(json)
            val l = ArrayList<Channel>(a.length())
            for (i in 0 until a.length()) {
                val o = a.getJSONObject(i)
                l.add(Channel(o.optString("name"), o.optString("url"), o.optString("epg")))
            }
            Playlist.items = l
        }

        @JavascriptInterface
        fun playLive(index: Int) {
            main.post {
                val items = Playlist.items
                if (items.isEmpty()) return@post
                val c = items[index.coerceIn(0, items.size - 1)]
                val i = Intent(this@MainActivity, PlayerActivity::class.java)
                i.putExtra("live", true)
                i.putExtra("index", index)
                i.putExtra("url", c.url)
                i.putExtra("title", c.name)
                startActivity(i)
            }
        }

        @JavascriptInterface
        fun lastLive(): String =
            getSharedPreferences(PlayerActivity.PREFS, MODE_PRIVATE).getString("lastLive", "") ?: ""

        @JavascriptInterface
        fun playExternal(url: String, title: String) {
            main.post {
                val i = Intent(Intent.ACTION_VIEW)
                i.setDataAndType(Uri.parse(url), "video/*")
                i.putExtra("title", title)
                try {
                    startActivity(i)
                } catch (e: ActivityNotFoundException) {
                    Toast.makeText(
                        this@MainActivity,
                        "No hay reproductor externo instalado (prueba a instalar VLC)",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }

        @JavascriptInterface
        fun progress(url: String): String {
            val p = getSharedPreferences(PlayerActivity.PREFS, MODE_PRIVATE)
            return "${p.getLong("pos:$url", 0L)},${p.getLong("dur:$url", 0L)}"
        }

        @JavascriptInterface
        fun toast(msg: String) {
            main.post { Toast.makeText(this@MainActivity, msg, Toast.LENGTH_SHORT).show() }
        }
    }
}
