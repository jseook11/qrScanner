import AVFoundation
import CoreImage
import SwiftUI
import UIKit

/// 카메라에 QR을 비추면 사진을 찍지 않고 바로 인식한다 (셔터 소리 없음).
/// iOS가 넘겨주는 QR 구조(CIQRCodeDescriptor)를 그대로 돌려준다.
struct QRScanner: UIViewControllerRepresentable {
    let onFound: (CIQRCodeDescriptor, String?) -> Void
    @Environment(\.dismiss) private var dismiss

    static var isAvailable: Bool { AVCaptureDevice.default(for: .video) != nil }

    func makeUIViewController(context: Context) -> ScannerController {
        let controller = ScannerController()
        controller.onFound = { descriptor, payload in
            onFound(descriptor, payload)
            dismiss()
        }
        controller.onCancel = { dismiss() }
        return controller
    }

    func updateUIViewController(_ controller: ScannerController, context: Context) {}
}

final class ScannerController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    var onFound: ((CIQRCodeDescriptor, String?) -> Void)?
    var onCancel: (() -> Void)?

    private let session = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "qr.scanner.session")
    private let preview = AVCaptureVideoPreviewLayer()
    private let hint = UILabel()
    private var found = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        preview.videoGravity = .resizeAspectFill
        view.layer.addSublayer(preview)
        addControls()

        AVCaptureDevice.requestAccess(for: .video) { granted in
            DispatchQueue.main.async { granted ? self.configure() : self.setHint("설정에서 카메라 권한을 허용해 주세요") }
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview.frame = view.bounds
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        let session = session
        sessionQueue.async { session.stopRunning() }
    }

    private func configure() {
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
              let input = try? AVCaptureDeviceInput(device: device),
              session.canAddInput(input) else {
            setHint("카메라를 열 수 없습니다")
            return
        }
        session.addInput(input)

        let output = AVCaptureMetadataOutput()
        guard session.canAddOutput(output) else { return }
        session.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: .main)
        output.metadataObjectTypes = [.qr]

        // QR은 가까이 대고 찍으니 근거리 초점 우선
        if device.isAutoFocusRangeRestrictionSupported, (try? device.lockForConfiguration()) != nil {
            device.autoFocusRangeRestriction = .near
            device.unlockForConfiguration()
        }

        preview.session = session
        let session = session
        sessionQueue.async { session.startRunning() }
    }

    nonisolated func metadataOutput(_ output: AVCaptureMetadataOutput,
                                    didOutput metadataObjects: [AVMetadataObject],
                                    from connection: AVCaptureConnection) {
        MainActor.assumeIsolated {  // 델리게이트 큐를 .main 으로 지정했다
            guard !found,
                  let code = metadataObjects
                      .compactMap({ $0 as? AVMetadataMachineReadableCodeObject })
                      .first(where: { $0.descriptor is CIQRCodeDescriptor }),
                  let descriptor = code.descriptor as? CIQRCodeDescriptor else { return }
            found = true
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            onFound?(descriptor, code.stringValue)
        }
    }

    private func setHint(_ text: String) { hint.text = text }

    private func addControls() {
        hint.text = "QR 코드를 비춰 주세요"
        hint.textColor = .white
        hint.font = .preferredFont(forTextStyle: .subheadline)
        hint.textAlignment = .center
        hint.numberOfLines = 0

        var config = UIButton.Configuration.plain()
        config.title = "취소"
        config.baseForegroundColor = .white
        let cancel = UIButton(configuration: config, primaryAction: UIAction { [weak self] _ in self?.onCancel?() })

        for view in [hint, cancel] {
            view.translatesAutoresizingMaskIntoConstraints = false
            self.view.addSubview(view)
        }
        let guide = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            hint.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 24),
            hint.trailingAnchor.constraint(equalTo: guide.trailingAnchor, constant: -24),
            hint.topAnchor.constraint(equalTo: guide.topAnchor, constant: 24),
            cancel.centerXAnchor.constraint(equalTo: guide.centerXAnchor),
            cancel.bottomAnchor.constraint(equalTo: guide.bottomAnchor, constant: -24),
        ])
    }
}
