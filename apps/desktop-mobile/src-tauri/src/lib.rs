#[cfg(target_os = "android")]
#[tauri::command]
async fn share_export(
    plugin: tauri::State<'_, tauri::plugin::PluginHandle<tauri::Wry>>,
    id: String,
    name: String,
) -> Result<(), String> {
    plugin
        .run_mobile_plugin_async(
            "showChooser",
            std::collections::HashMap::from([("id", id), ("name", name)]),
        )
        .await
        .map_err(|error| error.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());
    #[cfg(target_os = "android")]
    let builder = {
        use tauri::Manager;
        builder
            .plugin(
                tauri::plugin::Builder::<_, ()>::new("export-share")
                    .setup(|app, api| {
                        app.manage(api.register_android_plugin(
                            "com.bucala.layerluminificator",
                            "ExportSharePlugin",
                        )?);
                        Ok(())
                    })
                    .build(),
            )
            .invoke_handler(tauri::generate_handler![share_export])
    };
    builder
        .run(tauri::generate_context!())
        .expect("error while running LayerLuminificator");
}
