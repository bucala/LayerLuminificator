// Debug installers also launch directly from Explorer.
#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

fn main() {
    layerluminificator_lib::run()
}
