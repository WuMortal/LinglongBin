fn main() {
    // 应用内联插件 android-installer：命令由 Android 端 Kotlin 实现，
    // 自动生成 allow-install 与 default 权限供 capabilities 引用。
    tauri_build::try_build(
        tauri_build::Attributes::new().plugin(
            "android-installer",
            tauri_build::InlinedPlugin::new()
                .commands(&["install"])
                .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
        ),
    )
    .expect("failed to run tauri-build");
}
