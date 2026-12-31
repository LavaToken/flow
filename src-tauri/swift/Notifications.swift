// Reminder banners through Apple's UserNotifications framework.
//
// Built by build.rs into the same static library as AppleLLM.swift and called
// from src/notifications.rs. UNUserNotificationCenter needs a real .app bundle
// with a bundle identifier (it throws otherwise), so `tauri dev` builds report
// "unsupported" and the Rust side falls back to tauri-plugin-notification.
// Keep this file small: when and what to remind lives in TypeScript and Rust.

import Foundation
import UserNotifications

/// Called with `context` and a string (null for none), valid only during the call.
public typealias FlowNotifyTextCallback = @convention(c) (
    UnsafeMutableRawPointer?, UnsafePointer<CChar>?
) -> Void
/// Called with the identifier (the note's id) of a reminder the user clicked.
public typealias FlowNotifyOpenedCallback = @convention(c) (UnsafePointer<CChar>?) -> Void
/// Called with the reminder's identifier and the action pressed ("done", "snooze.1h").
public typealias FlowNotifyActionCallback = @convention(c) (
    UnsafePointer<CChar>?, UnsafePointer<CChar>?
) -> Void

/// Reminder banners carry Done and snooze buttons; the digest uses no category.
private let reminderCategory = "flow.reminder"

private func reminderActions() -> UNNotificationCategory {
    let actions = [
        UNNotificationAction(identifier: "done", title: "Done", options: []),
        UNNotificationAction(identifier: "snooze.10m", title: "Snooze 10 min", options: []),
        UNNotificationAction(identifier: "snooze.1h", title: "Snooze 1 hour", options: []),
        UNNotificationAction(
            identifier: "snooze.tomorrow", title: "Tomorrow morning", options: []),
    ]
    return UNNotificationCategory(
        identifier: reminderCategory, actions: actions, intentIdentifiers: [], options: [])
}

/// True when this process is a bundled app, where UNUserNotificationCenter works.
@_cdecl("flow_notify_supported")
public func flowNotifySupported() -> Bool {
    Bundle.main.bundleIdentifier != nil && Bundle.main.bundleURL.pathExtension == "app"
}

private final class Delegate: NSObject, UNUserNotificationCenterDelegate {
    let opened: FlowNotifyOpenedCallback
    let action: FlowNotifyActionCallback

    init(opened: FlowNotifyOpenedCallback, action: FlowNotifyActionCallback) {
        self.opened = opened
        self.action = action
    }

    /// Show the banner even while flow is the frontmost app.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) ->
            Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    /// A click on the banner opens flow on that note; the buttons mark it done or snooze it.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let id = response.notification.request.identifier
        switch response.actionIdentifier {
        case UNNotificationDefaultActionIdentifier:
            id.withCString { opened($0) }
        case UNNotificationDismissActionIdentifier:
            break
        default:
            id.withCString { idPtr in
                response.actionIdentifier.withCString { action(idPtr, $0) }
            }
        }
        completionHandler()
    }
}

/// The center keeps only a weak reference to its delegate.
nonisolated(unsafe) private var delegate: Delegate?

/// Installs the delegate (banners while in front, clicks, buttons) and
/// the reminder category. Call once at startup.
@_cdecl("flow_notify_setup")
public func flowNotifySetup(
    _ opened: FlowNotifyOpenedCallback, _ action: FlowNotifyActionCallback
) {
    guard flowNotifySupported() else { return }
    let installed = Delegate(opened: opened, action: action)
    delegate = installed
    let center = UNUserNotificationCenter.current()
    center.delegate = installed
    center.setNotificationCategories([reminderActions()])
}

private final class ContextBox: @unchecked Sendable {
    let pointer: UnsafeMutableRawPointer?
    init(_ pointer: UnsafeMutableRawPointer?) { self.pointer = pointer }
}

/// Asks for permission to show banners and play sounds. macOS only prompts the
/// first time; after that it answers with the user's choice at once. `callback`
/// gets null, or macOS's error: it refuses an app whose bundle isn't signed
/// (tauri.conf.json signs local builds ad hoc), and may when the user said no.
@_cdecl("flow_notify_request")
public func flowNotifyRequest(
    _ context: UnsafeMutableRawPointer?, _ callback: FlowNotifyTextCallback
) {
    let box = ContextBox(context)
    guard flowNotifySupported() else {
        callback(box.pointer, nil)
        return
    }
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) {
        _, error in
        if let error {
            error.localizedDescription.withCString { callback(box.pointer, $0) }
        } else {
            callback(box.pointer, nil)
        }
    }
}

/// Reports "<permission> <style>": permission is granted, denied or
/// not_determined; style (what the user picked in System Settings) is banner,
/// alert or none. "unsupported unknown" outside a bundled app.
@_cdecl("flow_notify_status")
public func flowNotifyStatus(
    _ context: UnsafeMutableRawPointer?, _ callback: FlowNotifyTextCallback
) {
    let box = ContextBox(context)
    guard flowNotifySupported() else {
        "unsupported unknown".withCString { callback(box.pointer, $0) }
        return
    }
    UNUserNotificationCenter.current().getNotificationSettings { settings in
        let permission: String
        switch settings.authorizationStatus {
        case .authorized, .provisional: permission = "granted"
        case .denied: permission = "denied"
        case .notDetermined: permission = "not_determined"
        @unknown default: permission = "granted"
        }
        let style: String
        switch settings.alertStyle {
        case .banner: style = "banner"
        case .alert: style = "alert"
        case .none: style = "none"
        @unknown default: style = "unknown"
        }
        "\(permission) \(style)".withCString { callback(box.pointer, $0) }
    }
}

/// Shows a notification now. `id` replaces any earlier one with the same id.
/// `kind` "reminder" adds the buttons. `callback` gets null on success
/// or the error's description.
@_cdecl("flow_notify_show")
public func flowNotifyShow(
    _ id: UnsafePointer<CChar>,
    _ title: UnsafePointer<CChar>,
    _ body: UnsafePointer<CChar>,
    _ kind: UnsafePointer<CChar>,
    _ context: UnsafeMutableRawPointer?,
    _ callback: FlowNotifyTextCallback
) {
    let box = ContextBox(context)
    let content = UNMutableNotificationContent()
    content.title = String(cString: title)
    content.body = String(cString: body)
    content.sound = .default
    if String(cString: kind) == "reminder" {
        content.categoryIdentifier = reminderCategory
    }
    let request = UNNotificationRequest(
        identifier: String(cString: id), content: content, trigger: nil)
    UNUserNotificationCenter.current().add(request) { error in
        if let error {
            error.localizedDescription.withCString { callback(box.pointer, $0) }
        } else {
            callback(box.pointer, nil)
        }
    }
}
