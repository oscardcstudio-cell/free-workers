// Fabrique AtelierFreeWorker.icns depuis icone.svg : swift icone.swift icone.svg AtelierFreeWorker.icns
import AppKit
let a = CommandLine.arguments
guard a.count == 3, let image = NSImage(contentsOfFile: a[1]) else { print("usage : icone.swift entrée.svg sortie.icns"); exit(2) }
let dossier = NSTemporaryDirectory() + "atelier-\(getpid()).iconset"
try FileManager.default.createDirectory(atPath: dossier, withIntermediateDirectories: true)
for t in [16, 32, 128, 256, 512] { for e in [1, 2] {
  let px = t * e
  let r = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: r)
  NSGraphicsContext.current!.imageInterpolation = .high
  image.draw(in: NSRect(x: 0, y: 0, width: px, height: px))
  try r.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(dossier)/icon_\(t)x\(t)\(e == 2 ? "@2x" : "").png"))
} }
let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil"); p.arguments = ["-c", "icns", dossier, "-o", a[2]]
try p.run(); p.waitUntilExit(); try? FileManager.default.removeItem(atPath: dossier); exit(p.terminationStatus)
