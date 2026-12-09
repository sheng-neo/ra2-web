#!/usr/bin/env swift
// Candidate A: Minimal check mark over a calm log line ("log one entry").
// Palette from ventures/glp1/app/src/web/styles.css:
//   --brand (#2f6f5e; gentle vertical gradient #347866 -> #2f6f5e -> #285f50),
//   --card (#fffdf9), dark-mode --brand (#6fb8a3).

import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let size = 1024
let s = CGFloat(size)
let srgb = CGColorSpace(name: CGColorSpace.sRGB)!

func rgb(_ hex: UInt32, alpha: CGFloat = 1.0) -> CGColor {
    let r = CGFloat((hex >> 16) & 0xFF) / 255.0
    let g = CGFloat((hex >> 8) & 0xFF) / 255.0
    let b = CGFloat(hex & 0xFF) / 255.0
    return CGColor(colorSpace: srgb, components: [r, g, b, alpha])!
}

// 24-bit opaque sRGB bitmap context (noneSkipLast -> PNG written without alpha channel).
let bitmapInfo = CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue)
guard let ctx = CGContext(
    data: nil,
    width: size,
    height: size,
    bitsPerComponent: 8,
    bytesPerRow: size * 4,
    space: srgb,
    bitmapInfo: bitmapInfo.rawValue
) else {
    fputs("error: failed to create CGContext\n", stderr)
    exit(1)
}

ctx.setAllowsAntialiasing(true)
ctx.setShouldAntialias(true)

// Top-left coordinate system.
ctx.translateBy(x: 0, y: s)
ctx.scaleBy(x: 1, y: -1)

// Background: very gentle vertical gradient centered on --brand (#2f6f5e).
let bgColors = [rgb(0x347866), rgb(0x2F6F5E), rgb(0x285F50)] as CFArray
let bgLocations: [CGFloat] = [0.0, 0.5, 1.0]
if let gradient = CGGradient(colorsSpace: srgb, colors: bgColors, locations: bgLocations) {
    ctx.drawLinearGradient(
        gradient,
        start: CGPoint(x: s * 0.5, y: 0),
        end: CGPoint(x: s * 0.5, y: s),
        options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
    )
}

// Geometric checkmark ("logged"): 45-degree diagonals, 1:2 leg ratio, optically centered.
let check = CGMutablePath()
check.move(to: CGPoint(x: 280, y: 462))
check.addLine(to: CGPoint(x: 432, y: 614))
check.addLine(to: CGPoint(x: 744, y: 302))

ctx.saveGState()
ctx.addPath(check)
ctx.setStrokeColor(rgb(0xFFFDF9)) // --card
ctx.setLineWidth(88)
ctx.setLineCap(.round)
ctx.setLineJoin(.round)
ctx.strokePath()
ctx.restoreGState()

// Calm horizontal log baseline underneath ("one entry on the line").
let line = CGMutablePath()
line.move(to: CGPoint(x: 280, y: 746))
line.addLine(to: CGPoint(x: 744, y: 746))

ctx.saveGState()
ctx.addPath(line)
ctx.setStrokeColor(rgb(0x6FB8A3)) // dark-mode --brand
ctx.setLineWidth(48)
ctx.setLineCap(.round)
ctx.strokePath()
ctx.restoreGState()

let outPath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "a.png"
guard let image = ctx.makeImage(),
      let dest = CGImageDestinationCreateWithURL(
          URL(fileURLWithPath: outPath) as CFURL,
          UTType.png.identifier as CFString,
          1,
          nil
      ) else {
    fputs("error: failed to create PNG destination \(outPath)\n", stderr)
    exit(1)
}
CGImageDestinationAddImage(dest, image, nil)
guard CGImageDestinationFinalize(dest) else {
    fputs("error: failed to write \(outPath)\n", stderr)
    exit(1)
}
