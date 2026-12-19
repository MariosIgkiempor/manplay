fn main() {
    // No commands for the page: only dubpl8's own Rust code calls this plugin.
    tauri_plugin::Builder::new(&[]).ios_path("ios").build();
}
