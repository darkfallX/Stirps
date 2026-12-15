package app.stirps.widget

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * JS bridge for the home-screen widget. `updateWidget(json)` stores the
 * payload built by src/lib/widget-data.ts and redraws every placed widget.
 * An Expo module: autolinked from app/modules, native to the New Architecture,
 * no MainApplication changes.
 */
class StirpsWidgetModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("StirpsWidget")

    Function("updateWidget") { json: String ->
      val context = appContext.reactContext ?: return@Function false
      StirpsWidgetProvider.save(context, json)
      StirpsWidgetProvider.refreshAll(context)
      true
    }

    Function("placedWidgetCount") {
      val context = appContext.reactContext ?: return@Function 0
      StirpsWidgetProvider.placedIds(context).size
    }
  }
}
