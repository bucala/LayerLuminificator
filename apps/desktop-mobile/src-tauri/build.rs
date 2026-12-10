fn main() {
    // Android 15+ devices may use 16 KB memory pages and Google Play requires
    // 16 KB-aligned native libraries; NDK r26 still links with 4 KB alignment.
    // Set here rather than in .cargo/config.toml because the Tauri mobile
    // tooling exports RUSTFLAGS, which overrides config-file rustflags.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        println!("cargo:rustc-link-arg=-Wl,-z,max-page-size=16384");
    }
    tauri_build::build()
}
