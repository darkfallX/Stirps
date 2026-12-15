package app.stirps.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject

/**
 * Monochrome Stirps countdown: the launch closing soonest (or opening
 * soonest), its fixed price, and a live countdown that ticks on the home
 * screen without waking the app (a RemoteViews Chronometer). Tapping opens
 * the launch through the app's `stirps://` deep link.
 */
class StirpsWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    val views = render(context)
    for (id in appWidgetIds) appWidgetManager.updateAppWidget(id, views)
  }

  companion object {
    private const val PREFS = "stirps_widget"
    private const val KEY_PAYLOAD = "payload"

    fun save(context: Context, json: String) {
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_PAYLOAD, json).apply()
    }

    fun placedIds(context: Context): IntArray =
      AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, StirpsWidgetProvider::class.java))

    fun refreshAll(context: Context) {
      val ids = placedIds(context)
      if (ids.isEmpty()) return
      val views = render(context)
      val manager = AppWidgetManager.getInstance(context)
      for (id in ids) manager.updateAppWidget(id, views)
    }

    private fun payload(context: Context): JSONObject? {
      val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_PAYLOAD, null) ?: return null
      return try {
        JSONObject(raw)
      } catch (e: Exception) {
        null
      }
    }

    /** Optional string: null for a missing key or a JSON null (optString would return "null"). */
    private fun JSONObject.str(key: String): String? = if (has(key) && !isNull(key)) getString(key).takeIf { it.isNotEmpty() } else null

    fun render(context: Context): RemoteViews {
      val views = RemoteViews(context.packageName, R.layout.stirps_widget)
      val data = payload(context)
      val hasLaunch = data?.optBoolean("hasLaunch", false) == true
      val address = data?.str("launchAddress")

      val uri = if (hasLaunch && address != null) "stirps://launch/$address" else "stirps://"
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uri)).apply {
        setPackage(context.packageName)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      }
      val pending = PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      views.setOnClickPendingIntent(R.id.stirps_widget_root, pending)

      if (data == null || !hasLaunch) {
        views.setTextViewText(R.id.stirps_widget_title, data?.str("title") ?: "No launches yet")
        views.setTextViewText(R.id.stirps_widget_status, data?.str("statusLabel") ?: "Tap to open Stirps")
        views.setViewVisibility(R.id.stirps_widget_symbol, View.GONE)
        views.setViewVisibility(R.id.stirps_widget_timer, View.GONE)
        views.setViewVisibility(R.id.stirps_widget_ended, View.GONE)
        views.setViewVisibility(R.id.stirps_widget_detail, View.GONE)
        return views
      }

      views.setTextViewText(R.id.stirps_widget_title, data.str("title") ?: "Stirps launch")
      val symbol = data.str("symbol")
      views.setViewVisibility(R.id.stirps_widget_symbol, if (symbol != null) View.VISIBLE else View.GONE)
      if (symbol != null) views.setTextViewText(R.id.stirps_widget_symbol, symbol)
      views.setTextViewText(R.id.stirps_widget_status, data.str("statusLabel") ?: "")
      val detail = listOfNotNull(data.str("priceLabel"), data.str("detailLabel")).joinToString(" · ")
      views.setViewVisibility(R.id.stirps_widget_detail, if (detail.isNotEmpty()) View.VISIBLE else View.GONE)
      views.setTextViewText(R.id.stirps_widget_detail, detail)

      val targetMs = data.optLong("targetUnixSec", 0L) * 1000L
      val nowMs = System.currentTimeMillis()
      if (targetMs > nowMs) {
        // Chronometer base is on the elapsedRealtime clock; it counts down to `base` (API 24+, minSdk is 24).
        views.setChronometer(R.id.stirps_widget_timer, SystemClock.elapsedRealtime() + (targetMs - nowMs), null, true)
        views.setChronometerCountDown(R.id.stirps_widget_timer, true)
        views.setViewVisibility(R.id.stirps_widget_timer, View.VISIBLE)
        views.setViewVisibility(R.id.stirps_widget_ended, View.GONE)
      } else {
        // The moment passed since the app last wrote: never count below zero.
        views.setChronometer(R.id.stirps_widget_timer, SystemClock.elapsedRealtime(), null, false)
        views.setViewVisibility(R.id.stirps_widget_timer, View.GONE)
        views.setViewVisibility(R.id.stirps_widget_ended, View.VISIBLE)
      }
      return views
    }
  }
}
