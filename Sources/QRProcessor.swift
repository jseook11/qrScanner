import CoreImage
import CoreImage.CIFilterBuiltins
import ImageIO
import UniformTypeIdentifiers
import Vision

/// 사진 속 QR을 찾아, Vision이 읽어낸 QR 구조(버전·마스크·ECC·코드워드)를 그대로
/// 다시 그려서 원본과 모듈 단위로 동일한 깨끗한 흑백 QR을 만든다.
enum QRProcessor {
    struct Output {
        let image: CGImage
        let png: Data
        let payload: String?
        let modules: Int
    }

    private static let context = CIContext()
    private static let quietZone = 4      // 모듈 단위 여백 (QR 표준 최소값)
    private static let targetSide = 1000  // 출력 한 변 목표 픽셀

    static func flatten(_ data: Data) -> Output? {
        // EXIF 방향을 적용해서 읽는다 (HEIC 세로 사진 등)
        guard let photo = CIImage(data: data, options: [.applyOrientationProperty: true]) else { return nil }

        let request = VNDetectBarcodesRequest()
        request.symbologies = [.qr]
        try? VNImageRequestHandler(ciImage: photo, options: [:]).perform([request])

        guard let qr = request.results?.first(where: { $0.barcodeDescriptor is CIQRCodeDescriptor }),
              let descriptor = qr.barcodeDescriptor as? CIQRCodeDescriptor else { return nil }

        return render(descriptor, payload: qr.payloadStringValue)
    }

    /// 인식된 QR 구조를 그대로 다시 그린다 (사진 분석과 실시간 스캔이 같이 쓴다).
    static func render(_ descriptor: CIQRCodeDescriptor, payload: String?) -> Output? {
        let generator = CIFilter.barcodeGenerator()
        generator.barcodeDescriptor = descriptor
        guard let code = generator.outputImage, code.extent.width > 0 else { return nil }

        // 생성기 출력은 1모듈 = 1px (+ 테두리 1모듈 여백). 정수배로 키워서 경계가 칼같이 떨어지게 한다
        let modules = 17 + 4 * descriptor.symbolVersion
        let scale = CGFloat(max(1, targetSide / (Int(code.extent.width.rounded()) + 2 * quietZone)))
        let scaled = code
            .samplingNearest()
            .transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        let canvas = scaled.extent.insetBy(dx: -CGFloat(quietZone) * scale, dy: -CGFloat(quietZone) * scale)
        let composed = scaled.composited(over: CIImage(color: .white).cropped(to: canvas))

        guard let cg = context.createCGImage(composed, from: canvas),
              let png = pngData(cg) else { return nil }

        return Output(image: cg, png: png, payload: payload, modules: modules)
    }

    private static func pngData(_ image: CGImage) -> Data? {
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, image, nil)
        return CGImageDestinationFinalize(dest) ? data as Data : nil
    }
}
