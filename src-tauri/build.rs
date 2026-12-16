fn main() {
    // A build script runs on the host, so check the target, not cfg!(target_os).
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        apple_llm::build();
    }
    tauri_build::build()
}

/// Compiles swift/AppleLLM.swift (Apple's on-device model, see
/// src/apple_llm.rs) and swift/Notifications.swift (reminder banners, see
/// src/notifications.rs) into a static library and links it, with
/// FoundationModels weakly linked so the app still launches where the framework
/// is missing.
mod apple_llm {
    use std::path::{Path, PathBuf};
    use std::process::Command;

    const SOURCES: [&str; 2] = ["swift/AppleLLM.swift", "swift/Notifications.swift"];
    /// Swift concurrency ships with the OS from macOS 12, so that is the floor.
    const MIN_MACOS: (u32, u32) = (12, 0);

    pub fn build() {
        for source in SOURCES {
            println!("cargo:rerun-if-changed={source}");
        }
        println!("cargo:rerun-if-env-changed=MACOSX_DEPLOYMENT_TARGET");

        let out = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR is set by cargo"));
        let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
            Ok("aarch64") => "arm64",
            Ok("x86_64") => "x86_64",
            Ok(other) => panic!("unsupported macOS architecture {other}"),
            Err(err) => panic!("CARGO_CFG_TARGET_ARCH: {err}"),
        };
        let target = format!("{arch}-apple-macosx{}", deployment_target());
        let sdk = xcrun(&["--sdk", "macosx", "--show-sdk-path"]);
        let library = out.join("libflow_apple_llm.a");

        let status = Command::new("xcrun")
            .args([
                "--sdk",
                "macosx",
                "swiftc",
                "-parse-as-library",
                "-O",
                "-static",
            ])
            .args([
                "-emit-library",
                "-module-name",
                "FlowAppleLLM",
                "-target",
                &target,
            ])
            .arg("-o")
            .arg(&library)
            .args(SOURCES)
            .status()
            .expect("could not run swiftc (install Xcode or the Command Line Tools)");
        assert!(status.success(), "swiftc failed to build {SOURCES:?}");

        println!("cargo:rustc-link-search=native={}", out.display());
        println!("cargo:rustc-link-lib=static=flow_apple_llm");
        // The Swift runtime lives in the OS; the toolchain adds the
        // compatibility shims older deployment targets need.
        println!("cargo:rustc-link-search=native={sdk}/usr/lib/swift");
        let swiftc = PathBuf::from(xcrun(&["--sdk", "macosx", "--find", "swiftc"]));
        if let Some(toolchain) = swiftc.parent().and_then(Path::parent) {
            let shims = toolchain.join("lib/swift/macosx");
            println!("cargo:rustc-link-search=native={}", shims.display());
        }
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
        println!("cargo:rustc-link-lib=framework=Foundation");
        println!("cargo:rustc-link-lib=framework=UserNotifications");
        println!("cargo:rustc-link-arg=-Wl,-weak_framework,FoundationModels");
    }

    /// MACOSX_DEPLOYMENT_TARGET (set by `tauri build` from the bundle's
    /// minimumSystemVersion), raised to MIN_MACOS.
    fn deployment_target() -> String {
        let parse = |s: &str| {
            let mut parts = s.split('.').map(|p| p.parse::<u32>().unwrap_or(0));
            (parts.next().unwrap_or(0), parts.next().unwrap_or(0))
        };
        let wanted = std::env::var("MACOSX_DEPLOYMENT_TARGET")
            .map(|s| parse(&s))
            .unwrap_or(MIN_MACOS);
        let (major, minor) = wanted.max(MIN_MACOS);
        format!("{major}.{minor}")
    }

    fn xcrun(args: &[&str]) -> String {
        let output = Command::new("xcrun")
            .args(args)
            .output()
            .expect("could not run xcrun");
        assert!(output.status.success(), "xcrun {args:?} failed");
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }
}
