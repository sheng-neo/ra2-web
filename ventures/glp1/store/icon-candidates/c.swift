#!/usr/bin/env swift
// Candidate C: Pure geometric "PD" monogram (drawn from line/arc paths; no font files or system text).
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

func drawGeometricP(
    in ctx: CGContext,
    x: CGFloat,
    topY: CGFloat,
    height: CGFloat,
    stemWidth: CGFloat,
    width: CGFloat,
    bowlHeight: CGFloat,
    color: CGColor
) {
    let outerR = bowlHeight / 2.0
    let innerR = outerR - stemWidth
    let arcCX = x + width - outerR
    let bowlCY = topY + outerR

    let p = CGMutablePath()
    // Outer contour.
    p.move(to: CGPoint(x: x, y: topY))
    p.addLine(to: CGPoint(x: arcCX, y: topY))
    p.addArc(
        center: CGPoint(x: arcCX, y: bowlCY),
        radius: outerR,
        startAngle: -.pi / 2,
        endAngle: .pi / 2,
        clockwise: false
    )
    p.addLine(to: CGPoint(x: x + stemWidth, y: topY + bowlHeight))
    p.addLine(to: CGPoint(x: x + stemWidth, y: topY + height))
    p.addLine(to: CGPoint(x: x, y: topY + height))
    p.closeSubpath()

    // Inner counter cutout.
    p.move(to: CGPoint(x: x + stemWidth, y: topY + stemWidth))
    p.addLine(to: CGPoint(x: arcCX, y: topY + stemWidth))
    p.addArc(
        center: CGPoint(x: arcCX, y: bowlCY),
        radius: innerR,
        startAngle: -.pi / 2,
        endAngle: .pi / 2,
        clockwise: false
    )
    p.addLine(to: CGPoint(x: x + stemWidth, y: topY + bowlHeight - stemWidth))
    p.closeSubpath()

    ctx.saveGState()
    ctx.addPath(p)
    ctx.setFillColor(color)
    ctx.fillPath(using: .evenOdd)
    ctx.restoreGState()
}

func drawGeometricD(
    in ctx: CGContext,
    x: CGFloat,
    topY: CGFloat,
    height: CGFloat,
    stemWidth: CGFloat,
    width: CGFloat,
    color: CGColor
) {
    let outerR = height / 2.0
    let innerR = outerR - stemWidth
    let arcCX = x + width - outerR
    let cy = topY + outerR

    let p = CGMutablePath()
    // Outer contour.
    p.move(to: CGPoint(x: x, y: topY))
    p.addLine(to: CGPoint(x: arcCX, y: topY))
    p.addArc(
        center: CGPoint(x: arcCX, y: cy),
        radius: outerR,
        startAngle: -.pi / 2,
        endAngle: .pi / 2,
        clockwise: false
    )
    p.addLine(to: CGPoint(x: x, y: topY + height))
    p.closeSubpath()

    // Inner counter cutout.
    p.move(to: CGPoint(x: x + stemWidth, y: topY + stemWidth))
    p.addLine(to: CGPoint(x: arcCX, y: topY + stemWidth))
    p.addArc(
        center: CGPoint(x: arcCX, y: cy),
        radius: innerR,
        startAngle: -.pi / 2,
        endAngle: .pi / 2,
        clockwise: false
    )
    p.addLine(to: CGPoint(x: x + stemWidth, y: topY + height - stemWidth))
    p.closeSubpath()

    ctx.saveGState()
    ctx.addPath(p)
    ctx.setFillColor(color)
    ctx.fillPath(using: .evenOdd)
    ctx.restoreGState()
}

// Shared geometric construction metrics for "PD" (Plain · Dose).
let capHeight: CGFloat = 416
let topY: CGFloat = (s - capHeight) / 2.0 // 304
let stemWidth: CGFloat = 76
let pWidth: CGFloat = 256
let pBowlHeight: CGFloat = 264
let letterGap: CGFloat = 56
let dWidth: CGFloat = 276
let totalWidth = pWidth + letterGap + dWidth // 588
let startX: CGFloat = (s - totalWidth) / 2.0 + 6 // subtle optical centering for right-curved D

drawGeometricP(
    in: ctx,
    x: startX,
    topY: topY,
    height: capHeight,
    stemWidth: stemWidth,
    width: pWidth,
    bowlHeight: pBowlHeight,
    color: rgb(0xFFFDF9) // --card
)

drawGeometricD(
    in: ctx,
    x: startX + pWidth + letterGap,
    topY: topY,
    height: capHeight,
    stemWidth: stemWidth,
    width: dWidth,
    color: rgb(0x6FB8A3) // dark-mode --brand
)

let outPath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "c.png"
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
