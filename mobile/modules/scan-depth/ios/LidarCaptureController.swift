import ARKit
import AVFoundation
import CoreImage
import ImageIO
import SceneKit
import UIKit

// Protocolo de captura: ~30 cm (fuera de la distancia mínima de foco de la cámara principal),
// el teléfono quieto medio segundo y disparo automático con el cuadro más nítido.
private struct LidarDistanceGate {
  static let targetM = 0.30
  static let minM = 0.24
  static let maxM = 0.40
  static let holdSeconds = 0.5
  static let maximumSpanM = 0.03
  private var readings: [(time: TimeInterval, distance: Double)] = []
  var stableDuration: TimeInterval {
    guard let first = readings.first, let last = readings.last else { return 0 }
    return last.time - first.time
  }
  var spanM: Double {
    let values = readings.map { $0.distance }
    return (values.max() ?? 0) - (values.min() ?? 0)
  }
  mutating func reset() { readings.removeAll() }
  mutating func observe(_ distance: Double?, at time: TimeInterval) -> Bool {
    guard let distance, distance.isFinite, time.isFinite,
          distance >= Self.minM - 0.000001, distance <= Self.maxM + 0.000001 else {
      reset(); return false
    }
    if let last = readings.last {
      if time < last.time || time - last.time > 0.4 { reset() }
      else if time == last.time { return isStable }
    }
    readings.append((time, distance))
    readings.removeAll { time - $0.time > 0.8 }
    if spanM > Self.maximumSpanM { readings = [(time, distance)] }
    return isStable
  }
  var isStable: Bool {
    readings.count >= 4 && stableDuration >= Self.holdSeconds && spanM <= Self.maximumSpanM
  }
}

// The JPEG and metric depth always come from the same ARFrame. No GPS or
// world-space camera pose is exported. Portrait pixels are rotated clockwise.
final class LidarCaptureController: UIViewController, ARSessionDelegate {
  private let cameraView = ARSCNView()
  private let status = UILabel()
  private let captureButton = UIButton(type: .system)
  private let cancelButton = UIButton(type: .system)
  private let crosshair = UILabel()
  private let context = CIContext()
  private let processing = DispatchQueue(label: "com.rimonim.lidar.export")
  private var completion: (([String: Any]?, String?) -> Void)?
  private var finished = false
  private var lastUpdate: TimeInterval = 0
  private var distanceGate = LidarDistanceGate()
  private var exporting = false
  private var bestFrame: ARFrame?
  private var bestSharpness: Double = 0
  private var bestDistance: Double = 0
  private var sharpHistory: [Double] = []

  init(completion: @escaping ([String: Any]?, String?) -> Void) {
    self.completion = completion
    super.init(nibName: nil, bundle: nil)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }
  override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portrait }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .black
    cameraView.session.delegate = self
    view.addSubview(cameraView)
    status.numberOfLines = 0
    status.textAlignment = .center
    status.textColor = .white
    status.backgroundColor = UIColor.black.withAlphaComponent(0.75)
    status.text = "LiDAR trasero · Iniciando…\nUna granada inmóvil, de frente y con buena luz."
    captureButton.setTitle("Acercá la fruta a unos 30 cm", for: .normal)
    captureButton.backgroundColor = .systemGreen
    captureButton.setTitleColor(.black, for: .normal)
    captureButton.layer.cornerRadius = 12
    captureButton.isEnabled = false
    captureButton.addTarget(self, action: #selector(takePhoto), for: .touchUpInside)
    cancelButton.setTitle("Cancelar", for: .normal)
    cancelButton.setTitleColor(.white, for: .normal)
    cancelButton.addTarget(self, action: #selector(cancelCapture), for: .touchUpInside)
    for item in [status, captureButton, cancelButton] { view.addSubview(item) }
    crosshair.text = "+"
    crosshair.textColor = .white
    crosshair.textAlignment = .center
    crosshair.font = .systemFont(ofSize: 32, weight: .light)
    crosshair.isUserInteractionEnabled = false
    view.addSubview(crosshair)
    NotificationCenter.default.addObserver(self, selector: #selector(interrupted), name: UIApplication.willResignActiveNotification, object: nil)
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized: start()
    case .notDetermined:
      AVCaptureDevice.requestAccess(for: .video) { [weak self] allowed in
        DispatchQueue.main.async {
          if allowed { self?.start() } else { self?.finish(nil, "Permití la cámara en Ajustes del teléfono.") }
        }
      }
    default: finish(nil, "Permití la cámara en Ajustes del teléfono.")
    }
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    cameraView.frame = view.bounds
    let safe = view.safeAreaInsets
    crosshair.frame = CGRect(x: view.bounds.midX - 20, y: view.bounds.midY - 20, width: 40, height: 40)
    status.frame = CGRect(x: 16, y: safe.top + 12, width: view.bounds.width - 32, height: 145)
    captureButton.frame = CGRect(x: 24, y: view.bounds.height - safe.bottom - 114, width: view.bounds.width - 48, height: 52)
    cancelButton.frame = CGRect(x: 24, y: view.bounds.height - safe.bottom - 56, width: view.bounds.width - 48, height: 44)
  }

  private func start() {
    guard !finished else { return }
    let config = ARWorldTrackingConfiguration()
    config.frameSemantics = .sceneDepth
    config.isAutoFocusEnabled = true
    // Formato 4:3 de mayor resolución que soporte profundidad a 30 fps o más.
    let formats = ARWorldTrackingConfiguration.supportedVideoFormats.filter {
      $0.framesPerSecond >= 30 && abs($0.imageResolution.width / $0.imageResolution.height - 4.0 / 3.0) < 0.01 &&
        $0.imageResolution.width <= 2000
    }
    if let best = formats.max(by: { $0.imageResolution.width < $1.imageResolution.width }) { config.videoFormat = best }
    cameraView.session.run(config, options: [.resetTracking, .removeExistingAnchors])
  }

  func session(_ session: ARSession, didUpdate frame: ARFrame) {
    guard frame.timestamp - lastUpdate > 0.08 else { return }
    lastUpdate = frame.timestamp
    let trackingOK: Bool
    if case .normal = frame.camera.trackingState { trackingOK = true } else { trackingOK = false }
    let sharpness = Self.sharpness(frame.capturedImage)
    DispatchQueue.main.async { [weak self] in
      guard let self, !self.finished, !self.exporting else { return }
      guard trackingOK, frame.sceneDepth != nil else {
        self.resetCandidate()
        self.setButton("Preparando LiDAR…", ready: false)
        self.status.text = "Preparando LiDAR…\nMové el teléfono suavemente y buscá buena luz."
        return
      }
      guard let distance = self.centerDistance(frame) else {
        self.resetCandidate()
        self.setButton("Apuntá el + a la fruta", ready: false)
        self.status.text = "Poné el + sobre la fruta (no el fondo).\nBuena luz y la fruta quieta."
        return
      }
      self.sharpHistory.append(sharpness)
      if self.sharpHistory.count > 40 { self.sharpHistory.removeFirst() }
      let stable = self.distanceGate.observe(distance, at: frame.timestamp)
      if self.distanceGate.stableDuration == 0 { self.bestFrame = nil; self.bestSharpness = 0 }
      // Guardar el cuadro más nítido mientras el teléfono está quieto en rango
      if distance >= LidarDistanceGate.minM, distance <= LidarDistanceGate.maxM, sharpness > self.bestSharpness {
        self.bestFrame = frame; self.bestSharpness = sharpness; self.bestDistance = distance
      }
      let cm = Int((distance * 100).rounded())
      let guidance: String
      if distance < LidarDistanceGate.minM { guidance = "Alejate un poco (\(cm) cm)" }
      else if distance > LidarDistanceGate.maxM { guidance = "Acercate un poco (\(cm) cm)" }
      else if !stable { guidance = "Bien, \(cm) cm. Quedate quieto…" }
      else { guidance = "Enfocado. Tomando la foto…" }
      self.crosshair.textColor = stable ? .systemGreen : (distance >= LidarDistanceGate.minM && distance <= LidarDistanceGate.maxM ? .systemYellow : .white)
      self.status.text = "\(guidance)\nFruta entera en pantalla, de frente, con el + en el centro."
      self.setButton(stable ? "Tomar foto ahora" : "Entre 25 y 40 cm · quieto", ready: stable)
      // Disparo automático: quieto en rango y el mejor cuadro es nítido respecto de lo visto
      if stable, self.bestFrame != nil, self.focusOK() { self.export(manual: false) }
    }
  }

  private func setButton(_ title: String, ready: Bool) {
    captureButton.setTitle(title, for: .normal)
    captureButton.isEnabled = ready
    captureButton.backgroundColor = ready ? .systemGreen : .darkGray
  }
  private func resetCandidate() {
    distanceGate.reset(); bestFrame = nil; bestSharpness = 0
  }
  // El mejor cuadro del tramo quieto tiene que estar cerca del más nítido visto recientemente
  // (si la cámara todavía está enfocando, se espera).
  private func focusOK() -> Bool {
    guard sharpHistory.count >= 6 else { return false }
    let sorted = sharpHistory.sorted()
    let p90 = sorted[Int(Double(sorted.count - 1) * 0.9)]
    return bestSharpness >= p90 * 0.85
  }

  // Energía de gradiente en el centro de la imagen (canal de luminancia). Más alto = más nítido.
  private static func sharpness(_ buffer: CVPixelBuffer) -> Double {
    guard CVPixelBufferGetPlaneCount(buffer) >= 1 else { return 0 }
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddressOfPlane(buffer, 0) else { return 0 }
    let w = CVPixelBufferGetWidthOfPlane(buffer, 0), h = CVPixelBufferGetHeightOfPlane(buffer, 0)
    let stride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0)
    let px = base.assumingMemoryBound(to: UInt8.self)
    let side = min(w, h) / 3
    let x0 = w / 2 - side / 2, y0 = h / 2 - side / 2
    var sum = 0.0, n = 0.0
    var y = y0 + 1
    while y < y0 + side - 1 {
      var x = x0 + 1
      while x < x0 + side - 1 {
        let c = Int(px[y * stride + x])
        let lap = 4 * c - Int(px[y * stride + x - 1]) - Int(px[y * stride + x + 1]) - Int(px[(y - 1) * stride + x]) - Int(px[(y + 1) * stride + x])
        sum += Double(lap * lap); n += 1
        x += 2
      }
      y += 2
    }
    return n > 0 ? sum / n : 0
  }

  // Map the visible reticle through ARKit's crop/orientation transform, rather
  // than assuming the preview center is the depth grid's optical center.
  private func centerDistance(_ frame: ARFrame) -> Double? {
    guard cameraView.bounds.width > 0, cameraView.bounds.height > 0,
          let depth = frame.sceneDepth, let confidence = depth.confidenceMap else { return nil }
    let point = CGPoint(x: 0.5, y: 0.5).applying(frame.displayTransform(for: .portrait, viewportSize: cameraView.bounds.size).inverted())
    guard point.x >= 0, point.x < 1, point.y >= 0, point.y < 1 else { return nil }
    let map = depth.depthMap
    let width = CVPixelBufferGetWidth(map), height = CVPixelBufferGetHeight(map)
    guard width > 0, height > 0, CVPixelBufferGetWidth(confidence) == width,
          CVPixelBufferGetHeight(confidence) == height else { return nil }
    CVPixelBufferLockBaseAddress(map, .readOnly)
    CVPixelBufferLockBaseAddress(confidence, .readOnly)
    defer {
      CVPixelBufferUnlockBaseAddress(map, .readOnly)
      CVPixelBufferUnlockBaseAddress(confidence, .readOnly)
    }
    guard let base = CVPixelBufferGetBaseAddress(map), let levels = CVPixelBufferGetBaseAddress(confidence) else { return nil }
    let x = Int(point.x * CGFloat(width)), y = Int(point.y * CGFloat(height))
    var values: [Double] = []
    for rowIndex in max(0, y - 2)...min(height - 1, y + 2) {
      let row = base.advanced(by: rowIndex * CVPixelBufferGetBytesPerRow(map)).assumingMemoryBound(to: Float32.self)
      let conf = levels.advanced(by: rowIndex * CVPixelBufferGetBytesPerRow(confidence)).assumingMemoryBound(to: UInt8.self)
      for column in max(0, x - 2)...min(width - 1, x + 2) {
        let z = Double(row[column])
        if conf[column] == 2 && z.isFinite && z >= 0.15 && z <= 1.5 { values.append(z) }
      }
    }
    guard values.count >= 9 else { return nil }
    values.sort()
    let median = values[values.count / 2]
    // Reject a reticle straddling foreground/background rather than showing
    // a plausible but misleading average distance.
    guard values[values.count * 4 / 5] - values[values.count / 5] <= 0.04 else { return nil }
    return median
  }

  @objc private func takePhoto() { export(manual: true) }

  private func export(manual: Bool) {
    guard !finished, !exporting, distanceGate.isStable, let frame = bestFrame else { return }
    let distance = bestDistance
    exporting = true
    captureButton.isEnabled = false
    bestFrame = nil
    cameraView.session.pause()
    status.text = "Guardando foto y profundidad…"
    let captureProtocol: [String: Any] = ["id": "lidar-front-30cm-v3", "version": 3,
      "target_distance_m": LidarDistanceGate.targetM, "min_distance_m": LidarDistanceGate.minM, "max_distance_m": LidarDistanceGate.maxM,
      "auto_capture": !manual, "sharpness": bestSharpness,
      "measured_distance_m": distance, "distance_reference": "camera-plane-to-surface-at-reticle",
      "required_hold_s": LidarDistanceGate.holdSeconds, "stable_duration_s": distanceGate.stableDuration,
      "stability_span_m": distanceGate.spanM, "maximum_stability_span_m": LidarDistanceGate.maximumSpanM,
      "range_verified": true, "precision_validation": "pending-physical-comparison"]
    processing.async { [weak self] in
      guard let self else { return }
      do {
        let image = CIImage(cvPixelBuffer: frame.capturedImage).oriented(.right)
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let jpeg = self.context.jpegRepresentation(of: image, colorSpace: colorSpace, options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.92]),
              var metadata = self.depthMetadata(frame) else {
          throw NSError(domain: "lidar", code: 1, userInfo: [NSLocalizedDescriptionKey: "No se pudo registrar la profundidad. Reintentá."])
        }
        metadata["distanceM"] = distance
        metadata["capture_protocol"] = captureProtocol
        let cache = try FileManager.default.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        let url = cache.appendingPathComponent("lidar-\(UUID().uuidString).jpg")
        try jpeg.write(to: url, options: .atomic)
        DispatchQueue.main.async {
          guard !self.finished else { try? FileManager.default.removeItem(at: url); return }
          self.finish(["uri": url.absoluteString, "depthCapture": metadata], nil)
        }
      } catch { DispatchQueue.main.async { self.finish(nil, error.localizedDescription) } }
    }
  }

  private func depthMetadata(_ frame: ARFrame) -> [String: Any]? {
    guard let depth = frame.sceneDepth, let confidence = depth.confidenceMap else { return nil }
    let map = depth.depthMap
    let width = CVPixelBufferGetWidth(map), height = CVPixelBufferGetHeight(map)
    guard width > 0, height > 0, width * height <= 100000,
          CVPixelBufferGetWidth(confidence) == width,
          CVPixelBufferGetHeight(confidence) == height else { return nil }
    CVPixelBufferLockBaseAddress(map, .readOnly)
    CVPixelBufferLockBaseAddress(confidence, .readOnly)
    defer {
      CVPixelBufferUnlockBaseAddress(map, .readOnly)
      CVPixelBufferUnlockBaseAddress(confidence, .readOnly)
    }
    guard let base = CVPixelBufferGetBaseAddress(map), let confidenceBase = CVPixelBufferGetBaseAddress(confidence) else { return nil }
    var millimeters = [Int](repeating: 0, count: width * height)
    var levels = [Int](repeating: 0, count: width * height)
    for y in 0..<height {
      let row = base.advanced(by: y * CVPixelBufferGetBytesPerRow(map)).assumingMemoryBound(to: Float32.self)
      let conf = confidenceBase.advanced(by: y * CVPixelBufferGetBytesPerRow(confidence)).assumingMemoryBound(to: UInt8.self)
      for x in 0..<width {
        // (x,y) -> (height-1-y,x), matching the clockwise JPEG rotation.
        let index = x * height + height - 1 - y
        let z = row[x]
        millimeters[index] = z.isFinite && z >= 0.15 && z <= 1.5 ? Int((z * 1000).rounded()) : 0
        levels[index] = Int(conf[x])
      }
    }
    let imageWidth = Float(CVPixelBufferGetWidth(frame.capturedImage))
    let imageHeight = Float(CVPixelBufferGetHeight(frame.capturedImage))
    let k = frame.camera.intrinsics
    // Scale intrinsics to the original depth grid, then rotate the optical center.
    let fx = k.columns.0.x * Float(width) / imageWidth
    let fy = k.columns.1.y * Float(height) / imageHeight
    let cx = k.columns.2.x * Float(width) / imageWidth
    let cy = k.columns.2.y * Float(height) / imageHeight
    return ["version": 1, "source": "arkit-scene-depth", "orientation": "portrait-clockwise",
            "width": height, "height": width, "depth_mm": millimeters, "confidence": levels,
            "intrinsics": ["fx": fy, "fy": fx, "cx": Float(height - 1) - cy, "cy": cx],
            "image_width": Int(imageHeight), "image_height": Int(imageWidth),
            "captured_at": ISO8601DateFormatter().string(from: Date()), "validation": "experimental"]
  }

  func session(_ session: ARSession, didFailWithError error: Error) {
    DispatchQueue.main.async { self.finish(nil, "No se pudo iniciar LiDAR. Volvé a abrir la captura.") }
  }
  func sessionWasInterrupted(_ session: ARSession) {
    DispatchQueue.main.async { self.finish(nil, "Se interrumpió LiDAR. Volvé a abrir la captura.") }
  }
  @objc private func cancelCapture() { finish(nil, nil) }
  @objc private func interrupted() { finish(nil, "Se interrumpió la cámara. Volvé a abrir la captura.") }
  private func finish(_ result: [String: Any]?, _ error: String?) {
    guard !finished else { return }
    finished = true
    NotificationCenter.default.removeObserver(self)
    cameraView.session.pause()
    let callback = completion
    completion = nil
    dismiss(animated: true) { callback?(result, error) }
  }
}

