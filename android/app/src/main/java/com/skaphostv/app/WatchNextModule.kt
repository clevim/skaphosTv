package com.skaphostv.app

import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.tvprovider.media.tv.TvContractCompat
import androidx.tvprovider.media.tv.WatchNextProgram
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONArray

/**
 * "Continuar assistindo" na tela inicial da Android TV (linha Watch Next / "Assistir
 * a seguir" do launcher). O JS manda a lista inteira a cada mudança; aqui o estado
 * do provider é reconciliado com ela: insere o que é novo, atualiza o que já existe
 * e remove o que saiu da lista (terminou de assistir, limpou o progresso).
 *
 * Só roda em TV com Android 8+ (a API não existe antes). No Fire TV e em launchers
 * sem o TvProvider a chamada falha e é engolida — o resto do app nem percebe.
 * No Google TV a linha "Continuar assistindo" só mostra apps certificados pelo
 * Google; lá os itens são gravados mas podem não aparecer.
 */
class WatchNextModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
  override fun getName() = "SkaphosWatchNext"

  private val tag = "SkaphosWatchNext"

  private fun supported(ctx: Context): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
      ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)

  @ReactMethod
  fun sync(json: String) {
    val ctx = reactApplicationContext
    if (!supported(ctx)) return
    try {
      reconcile(ctx, JSONArray(json))
    } catch (e: Exception) {
      Log.w(tag, "sync falhou: ${e.message}")
    }
  }

  private data class Existing(val rowId: Long, val browsable: Boolean)

  private fun reconcile(ctx: Context, items: JSONArray) {
    val resolver = ctx.contentResolver

    // Linhas que ESTE app já publicou (o provider só devolve as do próprio pacote)
    val existing = HashMap<String, Existing>()
    resolver.query(TvContractCompat.WatchNextPrograms.CONTENT_URI, null, null, null, null)?.use { c ->
      while (c.moveToNext()) {
        val p = WatchNextProgram.fromCursor(c)
        val key = p.internalProviderId ?: continue
        existing[key] = Existing(p.id, p.isBrowsable)
      }
    }

    val keep = HashSet<String>()
    for (i in 0 until items.length()) {
      val o = items.getJSONObject(i)
      val key = o.getString("id")
      keep.add(key)
      val prev = existing[key]
      // Usuário removeu o item da linha no launcher (browsable=false): respeita —
      // não republica até ele sair e voltar à lista por conta própria.
      if (prev != null && !prev.browsable) continue

      val isEpisode = o.optString("type") == "episode"
      val b = WatchNextProgram.Builder()
        .setType(if (isEpisode) TvContractCompat.PreviewProgramColumns.TYPE_TV_EPISODE else TvContractCompat.PreviewProgramColumns.TYPE_MOVIE)
        .setWatchNextType(TvContractCompat.WatchNextPrograms.WATCH_NEXT_TYPE_CONTINUE)
        .setTitle(o.getString("title"))
        .setInternalProviderId(key)
        .setLastEngagementTimeUtcMillis(o.optLong("lastEngagementMs", System.currentTimeMillis()))
        .setIntentUri(Uri.parse(o.getString("deepLink")))
      val duration = o.optLong("durationMs", 0L)
      val position = o.optLong("positionMs", 0L)
      if (duration > 0) b.setDurationMillis(duration.coerceAtMost(Int.MAX_VALUE.toLong()).toInt())
      if (position > 0) b.setLastPlaybackPositionMillis(position.coerceAtMost(Int.MAX_VALUE.toLong()).toInt())
      o.optString("description").takeIf { it.isNotEmpty() }?.let { b.setDescription(it) }
      o.optString("episodeTitle").takeIf { it.isNotEmpty() }?.let { b.setEpisodeTitle(it) }
      o.optString("poster").takeIf { it.startsWith("http") }?.let {
        b.setPosterArtUri(Uri.parse(it))
        b.setPosterArtAspectRatio(TvContractCompat.PreviewProgramColumns.ASPECT_RATIO_MOVIE_POSTER)
      }
      val values = b.build().toContentValues()

      if (prev != null) {
        resolver.update(TvContractCompat.buildWatchNextProgramUri(prev.rowId), values, null, null)
      } else {
        resolver.insert(TvContractCompat.WatchNextPrograms.CONTENT_URI, values)
      }
    }

    // Saiu da lista do app → sai do launcher
    for ((key, row) in existing) {
      if (key !in keep) {
        resolver.delete(ContentUris.withAppendedId(TvContractCompat.WatchNextPrograms.CONTENT_URI, row.rowId), null, null)
      }
    }
  }
}
