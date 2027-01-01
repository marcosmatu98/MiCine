package com.micine.app

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.ArrayAdapter
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import android.widget.Toast
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(UnstableApi::class)
class PlayerActivity : Activity() {
    companion object {
        const val PREFS = "progress"
    }

    private var player: ExoPlayer? = null
    private lateinit var view: PlayerView
    private lateinit var banner: LinearLayout
    private lateinit var bannerTitle: TextView
    private lateinit var bannerEpg: TextView
    private lateinit var list: ListView
    private var adapter: ArrayAdapter<String>? = null

    private var url = ""
    private var title = ""
    private var live = false
    private var index = 0

    private val main = Handler(Looper.getMainLooper())
    private val hideBanner = Runnable { banner.visibility = View.GONE }
    private val zap = Runnable { startCurrent() }
    private var epgSeq = 0
    private val epgCache = HashMap<Int, Pair<Long, String>>()

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        url = intent.getStringExtra("url") ?: ""
        title = intent.getStringExtra("title") ?: ""
        val items = Playlist.items
        live = intent.getBooleanExtra("live", false) && items.isNotEmpty()
        if (live) {
            index = intent.getIntExtra("index", 0).coerceIn(0, items.size - 1)
            url = items[index].url
            title = items[index].name
        }
        if (url.isEmpty()) {
            finish()
            return
        }

        val root = FrameLayout(this)
        root.setBackgroundColor(Color.BLACK)

        view = PlayerView(this)
        view.setBackgroundColor(Color.BLACK)
        view.keepScreenOn = true
        view.setShowSubtitleButton(true)
        view.controllerShowTimeoutMs = 4000
        view.useController = !live
        root.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        // Rótulo inferior: número, nombre y guía (ahora / después)
        banner = LinearLayout(this)
        banner.orientation = LinearLayout.VERTICAL
        banner.setBackgroundColor(0xCC000000.toInt())
        banner.setPadding(dp(36), dp(16), dp(36), dp(20))
        banner.visibility = View.GONE
        bannerTitle = TextView(this)
        bannerTitle.setTextColor(Color.WHITE)
        bannerTitle.textSize = 24f
        bannerTitle.typeface = Typeface.DEFAULT_BOLD
        bannerEpg = TextView(this)
        bannerEpg.setTextColor(0xFFCFD3E0.toInt())
        bannerEpg.textSize = 16f
        bannerEpg.setPadding(0, dp(6), 0, 0)
        banner.addView(bannerTitle)
        banner.addView(bannerEpg)
        root.addView(
            banner,
            FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM)
        )

        // Lista de canales lateral (se abre con OK)
        list = ListView(this)
        list.setBackgroundColor(0xEE101218.toInt())
        list.visibility = View.GONE
        list.divider = null
        list.isFocusable = true
        list.setPadding(0, dp(12), 0, dp(12))
        if (live) {
            val names = items.mapIndexed { i, c -> "${i + 1}    ${c.name}" }
            val a = object : ArrayAdapter<String>(this@PlayerActivity, android.R.layout.simple_list_item_1, names) {
                override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                    val v = super.getView(position, convertView, parent) as TextView
                    v.setTextColor(if (position == index) 0xFFFF5A66.toInt() else Color.WHITE)
                    v.textSize = 18f
                    v.setPadding(dp(24), dp(10), dp(16), dp(10))
                    return v
                }
            }
            adapter = a
            list.adapter = a
            list.setOnItemClickListener { _, _, pos, _ ->
                list.visibility = View.GONE
                changeChannel(pos, true)
            }
        }
        root.addView(list, FrameLayout.LayoutParams(dp(460), ViewGroup.LayoutParams.MATCH_PARENT, Gravity.START))

        setContentView(root)
    }

    override fun onStart() {
        super.onStart()
        if (url.isNotEmpty()) initPlayer()
    }

    override fun onStop() {
        main.removeCallbacks(zap)
        save()
        player?.release()
        player = null
        super.onStop()
    }

    private fun buildItem(): MediaItem {
        val b = MediaItem.Builder()
            .setUri(Uri.parse(url))
            .setMediaMetadata(MediaMetadata.Builder().setTitle(title).build())
        if (url.lowercase().contains(".m3u8")) b.setMimeType(MimeTypes.APPLICATION_M3U8)
        return b.build()
    }

    private fun initPlayer() {
        val http = DefaultHttpDataSource.Factory()
            .setUserAgent(Net.UA)
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(20000)
            .setReadTimeoutMs(30000)

        val p = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(http))
            .build()
        p.setMediaItem(buildItem())

        val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
        if (!live) {
            val pos = prefs.getLong("pos:$url", 0L)
            val dur = prefs.getLong("dur:$url", 0L)
            if (pos > 30_000L && (dur <= 0L || pos < dur * 95 / 100)) {
                p.seekTo(pos)
                Toast.makeText(this, "Continuando donde lo dejaste", Toast.LENGTH_SHORT).show()
            }
        }

        p.addListener(object : Player.Listener {
            override fun onPlayerError(error: PlaybackException) {
                if (error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW) {
                    p.seekToDefaultPosition()
                    p.prepare()
                    return
                }
                val msg = if (live) "Este canal no responde ahora mismo (" + error.errorCodeName + ")"
                else "No se puede reproducir (" + error.errorCodeName + "). Prueba con el reproductor externo."
                Toast.makeText(this@PlayerActivity, msg, Toast.LENGTH_LONG).show()
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                if (!live && playbackState == Player.STATE_ENDED) {
                    prefs.edit().remove("pos:$url").remove("dur:$url").apply()
                    finish()
                }
            }
        })

        p.playWhenReady = true
        p.prepare()
        view.player = p
        view.requestFocus()
        player = p
        if (live) {
            saveLast()
            showBanner()
        }
    }

    private fun startCurrent() {
        val p = player ?: return
        p.setMediaItem(buildItem())
        p.prepare()
        p.playWhenReady = true
        saveLast()
    }

    private fun changeChannel(newIndex: Int, immediate: Boolean) {
        val items = Playlist.items
        if (items.isEmpty()) return
        val n = items.size
        index = ((newIndex % n) + n) % n
        url = items[index].url
        title = items[index].name
        adapter?.notifyDataSetChanged()
        showBanner()
        main.removeCallbacks(zap)
        main.postDelayed(zap, if (immediate) 0L else 650L)
    }

    private fun openList() {
        list.visibility = View.VISIBLE
        adapter?.notifyDataSetChanged()
        list.requestFocus()
        list.setSelection(index)
        main.post { list.setSelection(index) }
    }

    private fun showBanner() {
        bannerTitle.text = if (live) "${index + 1}   $title" else title
        banner.visibility = View.VISIBLE
        main.removeCallbacks(hideBanner)
        main.postDelayed(hideBanner, 5000)
        loadEpg(index)
    }

    private fun loadEpg(i: Int) {
        val items = Playlist.items
        val epg = if (live && i < items.size) items[i].epg else ""
        if (epg.isEmpty()) {
            bannerEpg.visibility = View.GONE
            return
        }
        val cached = epgCache[i]
        if (cached != null && System.currentTimeMillis() - cached.first < 5 * 60_000L) {
            setEpg(cached.second)
            return
        }
        bannerEpg.text = "Cargando guía…"
        bannerEpg.visibility = View.VISIBLE
        val seq = ++epgSeq
        Thread {
            val txt = try {
                parseEpg(Net.get(epg))
            } catch (e: Throwable) {
                ""
            }
            main.post {
                epgCache[i] = Pair(System.currentTimeMillis(), txt)
                if (seq == epgSeq) setEpg(txt)
            }
        }.start()
    }

    private fun setEpg(txt: String) {
        bannerEpg.text = txt
        bannerEpg.visibility = if (txt.isEmpty()) View.GONE else View.VISIBLE
    }

    private fun decode(s: String): String = try {
        String(Base64.decode(s, Base64.DEFAULT), Charsets.UTF_8)
    } catch (e: Exception) {
        s
    }

    private fun parseEpg(json: String): String {
        val arr = JSONObject(json).optJSONArray("epg_listings") ?: return ""
        val fmt = SimpleDateFormat("HH:mm", Locale.getDefault())
        val now = System.currentTimeMillis() / 1000
        val sb = StringBuilder()
        var count = 0
        for (k in 0 until arr.length()) {
            val o = arr.optJSONObject(k) ?: continue
            val start = o.optString("start_timestamp").toLongOrNull() ?: 0L
            val stop = o.optString("stop_timestamp").toLongOrNull() ?: 0L
            if (stop in 1 until now) continue
            val name = decode(o.optString("title"))
            val time = if (start > 0) {
                fmt.format(Date(start * 1000)) + (if (stop > 0) "–" + fmt.format(Date(stop * 1000)) else "")
            } else {
                val st = o.optString("start")
                if (st.length >= 16) st.substring(11, 16) else ""
            }
            if (sb.isNotEmpty()) sb.append('\n')
            sb.append(if (count == 0) "Ahora:  " else "Después:  ").append(time).append("   ").append(name)
            count++
            if (count == 2) break
        }
        return sb.toString()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (live && event.action == KeyEvent.ACTION_DOWN && list.visibility != View.VISIBLE) {
            when (event.keyCode) {
                KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_CHANNEL_DOWN -> {
                    changeChannel(index - 1, false); return true
                }
                KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_CHANNEL_UP -> {
                    changeChannel(index + 1, false); return true
                }
                KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_MENU -> {
                    openList(); return true
                }
                KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_INFO -> {
                    showBanner(); return true
                }
            }
        }
        if (live && list.visibility != View.VISIBLE && event.action == KeyEvent.ACTION_UP &&
            (event.keyCode == KeyEvent.KEYCODE_DPAD_CENTER || event.keyCode == KeyEvent.KEYCODE_ENTER)
        ) return true
        return super.dispatchKeyEvent(event)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (live && list.visibility == View.VISIBLE) {
            list.visibility = View.GONE
            view.requestFocus()
            return
        }
        finish()
    }

    private fun saveLast() {
        getSharedPreferences(PREFS, MODE_PRIVATE).edit()
            .putString("lastLive", url)
            .putInt("lastLiveIndex", index)
            .apply()
    }

    private fun save() {
        val p = player ?: return
        if (live) {
            saveLast(); return
        }
        if (p.playbackState == Player.STATE_ENDED) return
        if (p.duration > 0 && !p.isCurrentMediaItemLive) {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                .putLong("pos:$url", p.currentPosition)
                .putLong("dur:$url", p.duration)
                .apply()
        }
    }
}
