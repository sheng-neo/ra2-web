#!/usr/bin/env swift
// Candidate B: Single solid dot on a continuous horizontal timeline ("one dose on a timeline").
// Palette from ventures/glp1/app/src/web/styles.css:
//   --bg (#f6f1ea), --chip (#f0e8de), --brand (#2f6f5e), dark-mode --brand (#6fb8a3).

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

// Background: warm light beige vertical gradient using exact tokens --bg (#f6f1ea) -> --chip (#f0e8de).
let bgColors = [rgb(0xF6F1EA), rgb(0xF0E8DE)] as CFArray
let bgLocations: [CGFloat] = [0.0, 1.0]
if let gradient = CGGradient(colorsSpace: srgb, colors: bgColors, locations: bgLocations) {
    ctx.drawLinearGradient(
        gradient,
        start: CGPoint(x: s * 0.5, y: 0),
        end: CGPoint(x: s * 0.5, y: s),
        options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
    )
}

// Continuous horizontal timeline in muted sage (dark-mode --brand #6fb8a3).
let timeline = CGMutablePath()
timeline.move(to: CGPoint(x: 168, y: 512))
timeline.addLine(to: CGPoint(x: 856, y: 512))

ctx.saveGState()
ctx.addPath(timeline)
ctx.setStrokeColor(rgb(0x6FB8A3)) // dark-mode --brand
ctx.setLineWidth(50)
ctx.setLineCap(.round)
ctx.strokePath()
ctx.restoreGState()

// Single centered solid dot in deep brand green (--brand #2f6f5e) representing one plain dose.
let dotRadius: CGFloat = 132
let dotRect = CGRect(
    x: 512 - dotRadius,
    y: 512 - dotRadius,
    width: dotRadius * 2,
    height: dotRadius * 2
)
ctx.saveGState()
ctx.setFillColor(rgb(0x2F6F5E)) // --brand
ctx.fillEllipse(in: dotRect)
ctx.restoreGState()

let outPath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "b.png"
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
