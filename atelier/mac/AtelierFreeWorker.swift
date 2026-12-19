// Fenêtre Mac de l'Atelier FreeWorker : une seule app, une seule fenêtre (ni Chrome, ni Ollama, ni icône du proxy).
// Elle demande à services.sh de démarrer le proxy et le serveur en arrière-plan, puis affiche http://127.0.0.1:8090.
// Fermer la fenêtre quitte l'app ; les services restent, pour que les campagnes en cours continuent.
import Cocoa
import WebKit

let adresse = URL(string: ProcessInfo.processInfo.environment["ATELIER_URL"] ?? "http://127.0.0.1:8090")!

final class Atelier: NSObject, NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate {
  var fenetre: NSWindow!
  var web: WKWebView!
  var essais = 0

  func applicationDidFinishLaunching(_ n: Notification) {
    web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1200, height: 820), configuration: WKWebViewConfiguration())
    web.uiDelegate = self
    web.navigationDelegate = self
    web.allowsBackForwardNavigationGestures = false
    fenetre = NSWindow(contentRect: web.frame, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    fenetre.title = "Atelier FreeWorker"
    fenetre.contentMinSize = NSSize(width: 720, height: 480)
    fenetre.isReleasedWhenClosed = false
    fenetre.contentView = web
    fenetre.center()
    fenetre.setFrameAutosaveName("atelier")
    fenetre.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    demarrer()
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { true }
  func applicationShouldHandleReopen(_ a: NSApplication, hasVisibleWindows v: Bool) -> Bool { fenetre.makeKeyAndOrderFront(nil); return true }

  // ───── Services
  func demarrer() {
    essais = 0
    message("Démarrage…", "")
    if let script = Bundle.main.object(forInfoDictionaryKey: "AtelierServices") as? String {
      let p = Process()
      p.executableURL = URL(fileURLWithPath: "/bin/bash")
      p.arguments = [script]
      p.standardInput = FileHandle.nullDevice
      p.standardOutput = FileHandle.nullDevice
      p.standardError = FileHandle.nullDevice
      do { try p.run() } catch { NSLog("services.sh : \(error)") }
    }
    attendre()
  }

  func attendre() {
    var r = URLRequest(url: adresse.appendingPathComponent("sante"))
    r.timeoutInterval = 2
    r.cachePolicy = .reloadIgnoringLocalCacheData
    URLSession.shared.dataTask(with: r) { _, rep, _ in
      DispatchQueue.main.async {
        if (rep as? HTTPURLResponse)?.statusCode == 200 { self.web.load(URLRequest(url: adresse)); return }
        self.essais += 1
        if self.essais > 100 {
          self.message("L'Atelier ne démarre pas.", "Regarde ~/.atelier-freeworker/serveur.log, puis menu Présentation → Recharger.")
        } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.attendre() } }
      }
    }.resume()
  }

  func message(_ titre: String, _ detail: String) {
    web.loadHTMLString("""
      <meta charset=utf-8><style>body{margin:0;height:100vh;display:grid;place-content:center;text-align:center;font:14px -apple-system;background:#f4f4f2;color:#222}
      p{color:#777}@media(prefers-color-scheme:dark){body{background:#1b1b1b;color:#eee}}</style><div>\(titre)<p>\(detail)</p></div>
      """, baseURL: nil)
  }

  @objc func recharger(_ s: Any?) { demarrer() }
  // Les discussions d'avant vivent dans le navigateur : l'ouvrir une fois suffit, la page les confie au serveur.
  @objc func recuperer(_ s: Any?) {
    let chrome = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.google.Chrome")
    if let chrome { NSWorkspace.shared.open([adresse], withApplicationAt: chrome, configuration: NSWorkspace.OpenConfiguration()) } else { NSWorkspace.shared.open(adresse) }
  }

  // ───── Liens : l'Atelier reste dans la fenêtre, tout le reste part dans le navigateur par défaut
  func interne(_ u: URL) -> Bool { u.scheme == "about" || (u.host == adresse.host && u.port == adresse.port) }
  func dehors(_ u: URL) { if ["http", "https", "mailto"].contains(u.scheme ?? "") { NSWorkspace.shared.open(u) } }

  func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler d: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let u = a.request.url, a.targetFrame != nil, !interne(u) else { return d(.allow) }
    dehors(u); d(.cancel)
  }
  func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
    if let u = a.request.url { dehors(u) }
    return nil
  }
  func webViewWebContentProcessDidTerminate(_ w: WKWebView) { demarrer() }
  func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) {
    if (e as NSError).code != NSURLErrorCancelled && (e as NSError).domain == NSURLErrorDomain { demarrer() }
  }

  // ───── Boîtes de dialogue de la page
  func boite(_ m: String, annuler: Bool) -> NSAlert {
    let b = NSAlert(); b.messageText = m; b.addButton(withTitle: "OK")
    if annuler { b.addButton(withTitle: "Annuler") }
    return b
  }
  func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler c: @escaping () -> Void) {
    boite(m, annuler: false).beginSheetModal(for: fenetre) { _ in c() }
  }
  func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler c: @escaping (Bool) -> Void) {
    boite(m, annuler: true).beginSheetModal(for: fenetre) { c($0 == .alertFirstButtonReturn) }
  }
  func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler c: @escaping ([URL]?) -> Void) {
    let o = NSOpenPanel(); o.allowsMultipleSelection = p.allowsMultipleSelection; o.canChooseDirectories = p.allowsDirectories
    o.beginSheetModal(for: fenetre) { c($0 == .OK ? o.urls : nil) }
  }
}

// ───── Menus : sans eux, copier, coller et annuler ne marchent pas au clavier
func menus(_ cible: Atelier) -> NSMenu {
  let barre = NSMenu()
  func menu(_ titre: String, _ lignes: [(String, Selector?, String)]) {
    let m = NSMenu(title: titre)
    for (t, action, touche) in lignes {
      if t == "-" { m.addItem(.separator()); continue }
      let i = m.addItem(withTitle: t, action: action, keyEquivalent: touche)
      if let action, cible.responds(to: action), ["recharger:", "recuperer:"].contains(NSStringFromSelector(action)) { i.target = cible }
    }
    let porte = NSMenuItem(); porte.submenu = m; barre.addItem(porte)
  }
  menu("Atelier FreeWorker", [
    ("À propos de l'Atelier FreeWorker", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""), ("-", nil, ""),
    ("Récupérer les discussions de Chrome", #selector(Atelier.recuperer(_:)), ""), ("-", nil, ""),
    ("Masquer", #selector(NSApplication.hide(_:)), "h"), ("Quitter", #selector(NSApplication.terminate(_:)), "q")])
  menu("Édition", [
    ("Annuler", Selector(("undo:")), "z"), ("Rétablir", Selector(("redo:")), "Z"), ("-", nil, ""),
    ("Couper", #selector(NSText.cut(_:)), "x"), ("Copier", #selector(NSText.copy(_:)), "c"),
    ("Coller", #selector(NSText.paste(_:)), "v"), ("Tout sélectionner", #selector(NSText.selectAll(_:)), "a")])
  menu("Présentation", [("Recharger", #selector(Atelier.recharger(_:)), "r"), ("Plein écran", #selector(NSWindow.toggleFullScreen(_:)), "f")])
  menu("Fenêtre", [("Placer dans le Dock", #selector(NSWindow.performMiniaturize(_:)), "m"), ("Fermer", #selector(NSWindow.performClose(_:)), "w")])
  return barre
}

let atelier = Atelier()
NSApplication.shared.setActivationPolicy(.regular)
NSApp.delegate = atelier
NSApp.mainMenu = menus(atelier)
NSApp.run()
