import Photos
import PhotosUI
import SwiftUI

struct ContentView: View {
    @State private var pickerItem: PhotosPickerItem?
    @State private var result: QRProcessor.Output?
    @State private var status = ""
    @State private var task: Task<Void, Never>?
    @State private var showScanner = false
    @State private var uploadStatus = ""
    @State private var runID = 0  // 늦게 끝난 이전 작업이 상태 문구를 덮어쓰지 않도록

    private static let uploadURL = URL(string: "https://qr.example.com/upload")!
    /// ASCII 영숫자와 -._~ 만 그대로 두고 나머지(한글 등)는 퍼센트 인코딩한다. 헤더 값은 ASCII여야 한다.
    private static let headerSafe = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                if let result {
                    Image(decorative: result.image, scale: 1)
                        .resizable()
                        .interpolation(.none)
                        .scaledToFit()

                    if let payload = result.payload {
                        Text(payload)
                            .font(.caption.monospaced())
                            .textSelection(.enabled)
                    }
                } else {
                    ContentUnavailableView("QR 사진을 선택하세요", systemImage: "qrcode.viewfinder")
                }

                VStack(spacing: 2) {
                    Text(status)
                    Text(uploadStatus)
                }
                .font(.footnote)
                .foregroundStyle(.secondary)

                HStack(spacing: 12) {
                    Button {
                        showScanner = true
                    } label: {
                        Label("스캔", systemImage: "qrcode.viewfinder")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(!QRScanner.isAvailable)

                    PhotosPicker(selection: $pickerItem, matching: .images) {
                        Label("사진 선택", systemImage: "photo.on.rectangle")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                    }
                    .buttonStyle(.bordered)
                }
            }
            .padding()
            .navigationTitle("QR 펴기")
            .toolbar {
                if let result {
                    ToolbarItem(placement: .topBarTrailing) {
                        ShareLink(item: SharedPNG(data: result.png),
                                  preview: SharePreview("QR 코드", image: Image(decorative: result.image, scale: 1)))
                    }
                }
            }
            .onChange(of: pickerItem) { _, item in
                guard let item else { return }
                pickerItem = nil  // 같은 사진을 다시 골라도 onChange가 불리도록 비워 둔다
                process {
                    guard let data = try? await item.loadTransferable(type: Data.self) else { return nil }
                    return QRProcessor.flatten(data)
                }
            }
            .fullScreenCover(isPresented: $showScanner) {
                QRScanner { descriptor, payload in
                    process { QRProcessor.render(descriptor, payload: payload) }
                }
                .ignoresSafeArea()
            }
        }
    }

    private func process(_ make: @escaping @Sendable () async -> QRProcessor.Output?) {
        task?.cancel()  // 이전 처리 결과가 늦게 도착해 덮어쓰지 않도록
        runID += 1
        let run = runID
        result = nil
        status = "분석 중..."
        uploadStatus = ""

        task = Task {
            let output = await Task.detached(priority: .userInitiated) {
                await make()
            }.value
            guard !Task.isCancelled else { return }

            guard let output else {
                status = "QR을 찾지 못했습니다."
                return
            }
            result = output
            status = "\(output.modules)×\(output.modules) 모듈 · 사진에 저장하는 중..."
            save(output.png, modules: output.modules, run: run)
            await upload(output, run: run)
        }
    }

    /// uploadURL 에 PNG를 올린다 (서버는 마지막 1장만 3분 보관).
    private func upload(_ output: QRProcessor.Output, run: Int) async {
        uploadStatus = "업로드 중..."
        var request = URLRequest(url: Self.uploadURL, timeoutInterval: 15)
        request.httpMethod = "PUT"
        request.setValue("image/png", forHTTPHeaderField: "Content-Type")
        if let payload = output.payload?.addingPercentEncoding(withAllowedCharacters: Self.headerSafe) {
            request.setValue(payload, forHTTPHeaderField: "X-QR-Payload")
        }

        let ok: Bool
        do {
            let (_, response) = try await URLSession.shared.upload(for: request, from: output.png)
            ok = (response as? HTTPURLResponse)?.statusCode == 200
        } catch {
            ok = false
        }
        guard run == runID else { return }
        uploadStatus = ok ? "업로드됨 · \(Self.uploadURL.host ?? "") (3분 후 삭제)" : "업로드 실패"
    }

    private func save(_ png: Data, modules: Int, run: Int) {
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { auth in
            guard auth == .authorized || auth == .limited else {
                DispatchQueue.main.async { if run == runID { status = "사진 접근 권한이 필요합니다." } }
                return
            }
            // PNG 원본 그대로 저장 (JPEG/HEIC 재압축 방지)
            PHPhotoLibrary.shared().performChanges {
                PHAssetCreationRequest.forAsset().addResource(with: .photo, data: png, options: nil)
            } completionHandler: { ok, _ in
                DispatchQueue.main.async {
                    guard run == runID else { return }
                    status = ok ? "\(modules)×\(modules) 모듈 · 사진에 저장했습니다." : "저장 실패"
                }
            }
        }
    }
}

#Preview {
    ContentView()
}

/// 공유 시트에 PNG 원본을 파일(QR.png)로 넘긴다.
private struct SharedPNG: Transferable {
    let data: Data

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(exportedContentType: .png) { $0.data }
            .suggestedFileName("QR.png")
    }
}
