package com.bucala.layerluminificator

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import androidx.core.content.FileProvider
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.io.File

class ExportShareProvider : FileProvider()

@InvokeArg
class ExportShareArgs {
    lateinit var id: String
    lateinit var name: String
}

@TauriPlugin
class ExportSharePlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun showChooser(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(ExportShareArgs::class.java)
            require(args.id.matches(Regex("[0-9a-f]{32}"))) { "Invalid export ID" }
            require(args.name.matches(Regex("[A-Za-z0-9_.-]{1,180}\\.(3mf|stl|zip)", RegexOption.IGNORE_CASE))) {
                "Unsupported export filename"
            }
            val root = File(activity.cacheDir, "ll-share")
            val file = File(File(root, args.id), args.name)
            require(file.isFile) { "The export is missing" }
            val expiry = System.currentTimeMillis() - 24L * 60 * 60 * 1000
            root.listFiles()?.filter { it.name != args.id && it.lastModified() < expiry }
                ?.forEach { it.deleteRecursively() }
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.exportshare", file)
            val mime = when (file.extension.lowercase()) {
                "3mf" -> "model/3mf"
                "stl" -> "model/stl"
                else -> "application/zip"
            }
            val send = Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_STREAM, uri)
                clipData = ClipData.newRawUri(file.name, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.runOnUiThread {
                try {
                    activity.startActivity(Intent.createChooser(send, "Share export"))
                    invoke.resolve()
                } catch (error: Exception) {
                    invoke.reject(error.message ?: "Could not open the Android share sheet")
                }
            }
        } catch (error: Exception) {
            invoke.reject(error.message ?: "Could not prepare the Android export")
        }
    }
}
