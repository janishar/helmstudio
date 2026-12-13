// pipersr: PiperSR 2x (ModelPiper, weights CC BY 4.0) on the Neural Engine, frame by frame (plan 82). Our own caller:
// none of PiperSR's (AGPL) code. The I/O is the model card's: `input` float32 NCHW in [0, 1] at one of the video
// model's shapes (640x360, 854x480, 1280x720 and portrait), `clip_0` 2x.
//
//   pipersr <PiperSR_2x_video_720p.mlpackage> <width> <height> <frames>
//
// stdin: raw RGB24 frames of width x height; stdout: the same frames at 2x. A frame that fits a shape is padded to the
// smallest one (edges repeated) and cropped back; a bigger one goes in tiles of the largest shape of its orientation,
// overlapping by OVERLAP px, each tile's border dropped. stderr: `upscale <n>/<frames>` per frame, `pipersr: <why>` on
// failure (exit 1). Build: make -C runner_service pipersr (swiftc -O).
import CoreML
import Foundation

let OVERLAP = 16

func fail(_ why: String) -> Never {
    FileHandle.standardError.write("pipersr: \(why)\n".data(using: .utf8)!)
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 5, let w = Int(args[2]), let h = Int(args[3]), let total = Int(args[4]), w > 0, h > 0 else {
    fail("usage: pipersr <model.mlpackage> <width> <height> <frames>")
}
let model: MLModel
do {
    let config = MLModelConfiguration()
    config.computeUnits = .cpuAndNeuralEngine  // the model card: .all moves ANE ops to the GPU, slower
    model = try MLModel(contentsOf: try MLModel.compileModel(at: URL(fileURLWithPath: args[1])), configuration: config)
} catch {
    fail("cannot load the model (\(error.localizedDescription))")
}
guard let shapes = model.modelDescription.inputDescriptionsByName["input"]?.multiArrayConstraint?.shapeConstraint
    .enumeratedShapes.map({ ($0[3].intValue, $0[2].intValue) }), !shapes.isEmpty
else { fail("the model has no `input` shapes") }

// the tile: the smallest shape holding the frame, else the largest of the frame's orientation
let (tw, th) = shapes.filter { $0.0 >= w && $0.1 >= h }.min { $0.0 * $0.1 < $1.0 * $1.1 }
    ?? shapes.filter { ($0.0 >= $0.1) == (w >= h) }.max { $0.0 * $0.1 < $1.0 * $1.1 }!

// tile origins along an axis of n px: one at 0 when it fits, else every t - 2 * OVERLAP, the last one flush
func origins(_ n: Int, _ t: Int) -> [Int] {
    n <= t ? [0] : Array(stride(from: 0, to: n - t, by: t - 2 * OVERLAP)) + [n - t]
}
let xs = origins(w, tw), ys = origins(h, th)

let input: MLMultiArray
do { input = try MLMultiArray(shape: [1, 3, NSNumber(value: th), NSNumber(value: tw)], dataType: .float32) } catch {
    fail("cannot make the input (\(error.localizedDescription))")
}
let src = UnsafeMutablePointer<UInt8>.allocate(capacity: w * h * 3)
let dst = UnsafeMutablePointer<UInt8>.allocate(capacity: 4 * w * h * 3)
let plane = tw * th

func readFrame() -> Bool {
    var got = 0
    while got < w * h * 3 {
        let n = fread(src + got, 1, w * h * 3 - got, stdin)
        if n == 0 { break }
        got += n
    }
    if got != 0 && got != w * h * 3 { fail("a frame was cut short (\(got) bytes)") }
    return got != 0
}

func upscaleTile(_ x0: Int, _ y0: Int, first: (Bool, Bool), last: (Bool, Bool)) throws {
    let p = input.dataPointer.assumingMemoryBound(to: Float32.self)
    for y in 0..<th {
        let row = src + min(y0 + y, h - 1) * w * 3
        for x in 0..<tw {
            let s = row + min(x0 + x, w - 1) * 3
            let i = y * tw + x
            p[i] = Float32(s[0]) / 255
            p[plane + i] = Float32(s[1]) / 255
            p[2 * plane + i] = Float32(s[2]) / 255
        }
    }
    let out = try model.prediction(from: try MLDictionaryFeatureProvider(dictionary: ["input": input]))
    guard let y = out.featureValue(for: "clip_0")?.multiArrayValue else { fail("the model gave no clip_0") }
    let cs = y.strides[1].intValue, rs = y.strides[2].intValue
    // this tile's part of the frame: its core (the overlap dropped where another tile covers it), clipped to 2w x 2h
    let ox0 = first.0 ? 0 : 2 * (x0 + OVERLAP), oy0 = first.1 ? 0 : 2 * (y0 + OVERLAP)
    let ox1 = min(2 * w, last.0 ? 2 * (x0 + tw) : 2 * (x0 + tw - OVERLAP))
    let oy1 = min(2 * h, last.1 ? 2 * (y0 + th) : 2 * (y0 + th - OVERLAP))
    func put<T: BinaryFloatingPoint>(_ q: UnsafeMutablePointer<T>) {
        for oy in oy0..<oy1 {
            let r = (oy - 2 * y0) * rs, d = dst + oy * 2 * w * 3
            for ox in ox0..<ox1 {
                let k = r + ox - 2 * x0
                for c in 0..<3 {
                    let v = Float(q[c * cs + k]) * 255
                    d[ox * 3 + c] = UInt8(max(0, min(255, v.rounded())))
                }
            }
        }
    }
    switch y.dataType {
    case .float16: put(y.dataPointer.assumingMemoryBound(to: Float16.self))
    case .float32: put(y.dataPointer.assumingMemoryBound(to: Float32.self))
    default: fail("clip_0 is not float16 or float32")
    }
}

var n = 0
while readFrame() {
    do {
        for (j, y0) in ys.enumerated() {
            for (i, x0) in xs.enumerated() {
                try upscaleTile(x0, y0, first: (i == 0, j == 0), last: (i == xs.count - 1, j == ys.count - 1))
            }
        }
    } catch {
        fail("prediction failed (\(error.localizedDescription))")
    }
    if fwrite(dst, 1, 4 * w * h * 3, stdout) != 4 * w * h * 3 { fail("cannot write a frame") }
    n += 1
    FileHandle.standardError.write("upscale \(min(n, total))/\(total)\n".data(using: .utf8)!)
}
fflush(stdout)
